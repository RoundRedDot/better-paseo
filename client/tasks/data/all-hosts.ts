import { LANE_ORDER, type BoardCounts, type LaneId, type LaneModel, type TaskCard, type TaskHost, type TaskLabel } from "../model";
import { laneCompare, type TasksHandle, type TasksRefreshResult, type WorkspaceOption } from "./index";

/**
 * The all-hosts board: each host's store reads its own daemon as the board
 * always has (`useTasks`, `useHostsTasks`), and this file only lays the
 * snapshots side by side. Nothing here is asynchronous: every subscription,
 * page and hold stays inside the one store that owns it.
 */
export interface HostPart {
  host: TaskHost;
  tasks: TasksHandle;
}

const tagged = new WeakMap<TaskCard, { host: TaskHost; card: TaskCard }>();

/**
 * The card with its host. Another host's card has no Stop and no Mark read:
 * both go through this plugin's server, which only knows its own daemon.
 * Kept by identity while the card and the host hold, so a snapshot that left
 * a card alone draws it again as the same object.
 */
export function tagHost(card: TaskCard, host: TaskHost): TaskCard {
  const hit = tagged.get(card);
  if (hit && hit.host === host) return hit.card;
  const next: TaskCard = host.local ? { ...card, host } : { ...card, host, stoppable: false, readable: false };
  tagged.set(card, { host, card: next });
  return next;
}

/** Which part runs the agent: the part whose board has it, else the one whose card names it as a parent. */
export function ownerOf(parts: readonly HostPart[], agentId: string): HostPart | undefined {
  for (const part of parts) if (part.tasks.byId.has(agentId)) return part;
  for (const part of parts) {
    for (const card of part.tasks.byId.values()) if (card.parent?.id === agentId) return part;
  }
  return undefined;
}

function mergeLanes(parts: readonly HostPart[]): Record<LaneId, LaneModel> {
  const lanes = {} as Record<LaneId, LaneModel>;
  const [own] = parts;
  for (const id of LANE_ORDER) {
    const cards: TaskCard[] = [];
    let hasMore = false;
    let loading = false;
    for (const part of parts) {
      const lane = part.tasks.lanes[id];
      for (const card of lane.cards) cards.push(tagHost(card, part.host));
      hasMore ||= lane.hasMore;
      loading ||= lane.loading === true;
    }
    cards.sort(laneCompare(id));
    // Skeletons wait for the board's own host only: another host that is slow to answer adds its cards later.
    const initialLoading = own?.tasks.lanes[id].initialLoading === true;
    lanes[id] = { id, cards, hasMore, initialLoading, loading: initialLoading || loading };
  }
  return lanes;
}

function mergeResults(results: TasksRefreshResult[]): TasksRefreshResult {
  if (results.includes("failed")) return "failed";
  if (results.includes("superseded")) return "superseded";
  return "done";
}

/**
 * One handle over every host's: lanes merged in each lane's own order, the
 * filter options pooled, and each call sent to the host it concerns. `parts`
 * starts with the board's own host.
 */
export function mergeHosts(parts: readonly HostPart[]): TasksHandle {
  const [own] = parts;
  if (!own) throw new Error("mergeHosts needs the board's own host");
  const lanes = mergeLanes(parts);
  const byId = new Map<string, TaskCard>();
  for (const part of parts) for (const card of part.tasks.byId.values()) byId.set(card.id, tagHost(card, part.host));
  const counts: BoardCounts = {
    needsInput: lanes.needs_input.cards.length,
    running: lanes.running.cards.length,
    review: lanes.review.cards.length,
    done: lanes.done.cards.length,
    archived: lanes.archived.cards.length,
  };
  const workspaces: WorkspaceOption[] = parts.flatMap((part) => part.tasks.workspaces);
  const providers = new Map<string, string>();
  const labels = new Map<string, TaskLabel>();
  for (const part of parts) {
    for (const provider of part.tasks.providers) if (!providers.has(provider.id)) providers.set(provider.id, provider.label);
    for (const label of part.tasks.labels) if (!labels.has(label.name)) labels.set(label.name, label);
  }
  const remoteError = parts.slice(1).find((part) => part.tasks.error)?.host;
  const error = own.tasks.error ?? (remoteError ? `${remoteError.label}: ${parts.find((part) => part.host === remoteError)!.tasks.error}` : null);
  const each = (call: (tasks: TasksHandle) => void) => { for (const part of parts) call(part.tasks); };
  const owner = (agentId: string) => (ownerOf(parts, agentId) ?? own).tasks;
  return {
    lanes,
    counts,
    byId,
    workspaces,
    providers: [...providers].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    labels: [...labels.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ready: own.tasks.ready,
    error,
    historyBlocked: parts.some((part) => part.tasks.historyBlocked === true),
    historyError: parts.map((part) => part.tasks.historyError).find((value) => value) ?? null,
    clearHistoryError: () => each((tasks) => tasks.clearHistoryError?.()),
    loadMoreSearch: (current) => each((tasks) => tasks.loadMoreSearch?.(current)),
    beginHistorySearch: (holder) => each((tasks) => tasks.beginHistorySearch?.(holder)),
    endHistorySearch: (holder) => each((tasks) => tasks.endHistorySearch?.(holder)),
    refresh: () => Promise.all(parts.map((part) => part.tasks.refresh())).then(mergeResults),
    loadMoreDone: () => each((tasks) => tasks.loadMoreDone()),
    resolveParent: (agentId) => owner(agentId).resolveParent(agentId),
    refreshParent: (agentId) => owner(agentId).refreshParent(agentId),
    // Marks live on this plugin's server, which only the board's own host has.
    refreshReads: () => own.tasks.refreshReads(),
    refreshUnreads: () => own.tasks.refreshUnreads(),
    requestProjectIcon: (projectId) => {
      const holders = parts.filter((part) => part.tasks.workspaces.some((workspace) => workspace.projectId === projectId));
      for (const part of holders.length > 0 ? holders : [own]) part.tasks.requestProjectIcon(projectId);
    },
  };
}
