import { remoteCancel } from "./route-owner";
import { labelKey } from "../label-colors";
import { LANE_ORDER, hostKeyOf, type BoardCounts, type LaneId, type LaneModel, type TaskCard, type TaskHost, type TaskLabel } from "../model";
import { laneCompare, subagentCardsOf, summarizeCountLanes, type CountLanesSnapshot, type CountScope, type SidebarCounts, type TasksHandle, type TasksRefreshResult, type WorkspaceOption } from "./index";

/**
 * The all-hosts board: each host's store reads its own daemon as the board
 * always has (`useTasks`, `useHostsTasks`), and this file only lays the
 * snapshots side by side. Nothing here is asynchronous: every subscription,
 * page and hold stays inside the one store that owns it.
 */
export interface HostPart {
  host: TaskHost;
  tasks: TasksHandle;
  /**
   * The board's own host while the host filter leaves it out. Its store
   * stays (this plugin's server keeps its marks and stops), but none of its
   * cards, options, reads or searches join the board, and no action routes
   * to it.
   */
  hidden?: boolean;
}

/** The parts whose cards the board shows. */
function shownParts(parts: readonly HostPart[]): readonly HostPart[] {
  return parts[0]?.hidden ? parts.slice(1) : parts;
}

/** A task's card on one host (`hostKeyOf`), on any board: the merged one asks each host's store, a one-host board has its own host's only. */
export function cardOnHost(tasks: Pick<TasksHandle, "byId" | "cardOn">, agentId: string, host: string | null): TaskCard | undefined {
  if (tasks.cardOn) return tasks.cardOn(agentId, host);
  return host === null ? tasks.byId.get(agentId) : undefined;
}

const tagged = new WeakMap<TaskCard, { host: TaskHost; card: TaskCard }>();

/**
 * A remote task can only use capabilities reported by its own host.
 * Kept by identity while the card and the host hold, so a snapshot that left
 * a card alone draws it again as the same object.
 */
export function tagHost(card: TaskCard, host: TaskHost): TaskCard {
  const hit = tagged.get(card);
  if (hit && hit.host === host) return hit.card;
  const next: TaskCard = host.local ? { ...card, host } : {
    ...card, host,
    stoppable: card.stoppable && card.lane === "running" && !card.subagent && !!remoteCancel(host, card.id),
    readable: card.readable === true && host.pluginRead === true && !card.subagent,
    location: keyedOn(card.location, host),
  };
  tagged.set(card, { host, card: next });
  return next;
}

/**
 * A remote project's colour key. Paseo colours a project without a
 * `projectKey` by `[hostId, projectId]`; the board's own host id would give
 * another host's project this machine's colour, so the key names its host.
 */
function keyedOn<T extends { projectId?: string | null; projectKey?: string | null }>(place: T, host: TaskHost): T {
  return place.projectKey || !place.projectId ? place : { ...place, projectKey: JSON.stringify([host.id, place.projectId]) };
}

/**
 * Which part runs the agent: the first part whose board has it (the board's
 * own host comes first, and `mergeHosts` shows that part's card for an id two
 * hosts share), else the first whose card names it as a parent.
 */
export function ownerOf(parts: readonly HostPart[], agentId: string): HostPart | undefined {
  // A hidden part's copy of an id is not on the board: the shown host's task under it is the one acted on.
  const shown = shownParts(parts);
  for (const part of shown) if (part.tasks.byId.has(agentId)) return part;
  for (const part of shown) {
    for (const card of part.tasks.byId.values()) if (card.parent?.id === agentId) return part;
  }
  return undefined;
}

/**
 * Whether the board is ready: when its own host is, or, while that host is
 * offline with nothing read yet, when another host has cards to show (one
 * that went offline since shows its last, marked offline). With the own host
 * left out, as soon as one picked host has read its cards, an offline one's
 * last read included (at once with none to read): a host slow to answer adds
 * its cards later, its lanes loading meanwhile (`mergeLanes`), as another
 * host does beside the own one.
 */
function boardReady(parts: readonly HostPart[]): boolean {
  const [own] = parts;
  if (!own) return false;
  if (own.hidden) {
    const shown = parts.slice(1);
    return shown.length === 0 || shown.some((part) => part.tasks.ready);
  }
  if (own.tasks.ready || own.host.online) return own.tasks.ready;
  return parts.some((part) => part.tasks.ready);
}

function mergeLanes(parts: readonly HostPart[], shown: ReadonlyMap<string, HostPart>): Record<LaneId, LaneModel> {
  const lanes = {} as Record<LaneId, LaneModel>;
  const [own] = parts;
  const hidden = own?.hidden === true;
  // The own host's skeletons, unless it is offline and has nothing: then the board waits on the hosts online.
  const ownLeads = own !== undefined && !hidden && (own.host.online || own.tasks.ready);
  const ready = boardReady(parts);
  for (const id of LANE_ORDER) {
    const cards: TaskCard[] = [];
    let hasMore = false;
    let loading = false;
    // With the own host left out: whether a picked host online has not read this lane yet.
    let shownInitial = false;
    for (const part of shownParts(parts)) {
      const lane = part.tasks.lanes[id];
      // An id two hosts share (a restored backup) is drawn once, from the part `ownerOf` routes it to.
      for (const card of lane.cards) if (shown.get(card.id) === part) cards.push(tagHost(card, part.host));
      // An offline host's cards stay as last read, but it has no more to load: it must not keep a search paging.
      if (!part.host.online) continue;
      // A store not ready may have read this lane's list but not the one that brings its running or waiting cards.
      shownInitial ||= lane.initialLoading === true || !part.tasks.ready;
      hasMore ||= lane.hasMore;
      loading ||= lane.loading === true;
    }
    cards.sort(laneCompare(id));
    // Skeletons wait for the board's own host only: another host that is slow to answer adds its cards later.
    // With the own host left out, a lane waits for each picked host online that has not read it.
    const initialLoading = hidden
      ? shownInitial
      : ownLeads ? own.tasks.lanes[id].initialLoading === true : !ready;
    lanes[id] = { id, cards, hasMore, initialLoading, loading: initialLoading || loading };
  }
  return lanes;
}

function mergeResults(results: TasksRefreshResult[]): TasksRefreshResult {
  if (results.includes("failed")) return "failed";
  if (results.includes("superseded")) return "superseded";
  return "done";
}

/** The merged handle's calls. They read the newest parts, so they keep their identity while the snapshots change. */
export type HostCalls = Pick<
  TasksHandle,
  | "clearHistoryError"
  | "refresh"
  | "loadMoreDone"
  | "resolveParent"
  | "refreshParent"
  | "refreshReads"
  | "refreshUnreads"
  | "refreshSubagentArchives"
  | "refreshMarks"
  | "requestProjectIcon"
>;

/**
 * Each call sent to the host it concerns, reading the newest parts from
 * `current`. Made once per set of hosts: the history search's error reset
 * runs in an effect keyed on these calls (`useSearchHistory`). The search
 * itself is not here: it runs on each host's store (`searchStores`).
 */
export function hostCalls(current: () => readonly HostPart[]): HostCalls {
  const own = () => current()[0]!;
  const online = () => shownParts(current()).filter((part) => part.host.online);
  const owner = (agentId: string) => (ownerOf(current(), agentId) ?? own()).tasks;
  return {
    // The search's hosts only: a host the filter leaves out keeps its error, which another board may be showing.
    clearHistoryError: () => { for (const part of shownParts(current())) part.tasks.clearHistoryError?.(); },
    // An offline host is not asked: its store keeps its last cards and has nothing to read.
    refresh: () => Promise.all(online().map((part) => part.tasks.refresh())).then(mergeResults),
    loadMoreDone: () => { for (const part of online()) part.tasks.loadMoreDone(); },
    // A card names the host of its parent (`via`): that host's store reads it, or none while the host is off the board. No `via` is the board's own host.
    resolveParent: (agentId, via) => {
      const parts = shownParts(current());
      const part = !via || via.local ? parts.find((each) => each.host.local) : parts.find((each) => !each.host.local && each.host.id === via.id);
      // One task per id on the board: once another host's task shows under the id, this host's copy is hidden, and not read.
      const shower = parts.find((each) => each.tasks.byId.has(agentId));
      if (shower && shower !== part) return;
      part?.tasks.resolveParent(agentId);
    },
    refreshParent: (agentId) => owner(agentId).refreshParent(agentId),
    // Marks live on this plugin's server, which only the board's own host has.
    refreshReads: () => own().tasks.refreshReads(),
    refreshUnreads: () => own().tasks.refreshUnreads(),
    refreshSubagentArchives: () => own().tasks.refreshSubagentArchives?.(),
    refreshMarks: (scope) => own().tasks.refreshMarks ? own().tasks.refreshMarks!(scope) : Promise.resolve(true),

    requestProjectIcon: (projectId, card) => {
      const parts = shownParts(current());
      if (card) {
        // A card's project is its host's: a project id says nothing of the host another daemon would look it up on.
        const via = card.host;
        const part = !via || via.local ? parts.find((each) => each.host.local) : parts.find((each) => !each.host.local && each.host.id === via.id);
        part?.tasks.requestProjectIcon(projectId);
        return;
      }
      // A filter menu's project: the hosts that list it, by a workspace or a card of theirs. None asks no host.
      const holders = parts.filter((part) => part.tasks.workspaces.some((workspace) => workspace.projectId === projectId)
        || [...part.tasks.byId.values()].some((each) => each.location.projectId === projectId));
      holders.forEach((part) => part.tasks.requestProjectIcon(projectId));
    },
  };
}

/**
 * One handle over every host's: lanes merged in each lane's own order, the
 * filter options pooled, and each call sent to the host it concerns. `parts`
 * starts with the board's own host. `calls` are the board's stable ones
 * (`hostCalls`); without them, calls over these parts.
 */
export function mergeHosts(parts: readonly HostPart[], calls: HostCalls = hostCalls(() => parts)): TasksHandle {
  const [own] = parts;
  if (!own) throw new Error("mergeHosts needs the board's own host");
  const visible = shownParts(parts);
  const shown = new Map<string, HostPart>();
  for (const part of visible) for (const id of part.tasks.byId.keys()) if (!shown.has(id)) shown.set(id, part);
  const lanes = mergeLanes(parts, shown);
  const byId = new Map<string, TaskCard>();
  for (const [id, part] of shown) byId.set(id, tagHost(part.tasks.byId.get(id)!, part.host));
  const extraProviderParents: TaskCard[] = [];
  const seenExtra = new Set<string>(byId.keys());
  for (const part of visible) {
    for (const parent of part.tasks.extraProviderParents ?? []) {
      if (seenExtra.has(parent.id)) continue;
      seenExtra.add(parent.id);
      extraProviderParents.push(tagHost(parent, part.host));
    }
  }
  const counts: BoardCounts = {
    needsInput: lanes.needs_input.cards.length,
    running: lanes.running.cards.length,
    review: lanes.review.cards.length,
    done: lanes.done.cards.length,
    archived: lanes.archived.cards.length,
  };
  // Hosts that share a project path share its ids: one option, which filters to both hosts' cards.
  const workspaces = new Map<string, WorkspaceOption>();
  const providers = new Map<string, string>();
  const labels = new Map<string, TaskLabel>();
  for (const part of visible) {
    for (const workspace of part.tasks.workspaces) if (!workspaces.has(workspace.id)) workspaces.set(workspace.id, part.host.local ? workspace : { ...keyedOn(workspace, part.host), foreign: true });
    for (const provider of part.tasks.providers) if (!providers.has(provider.id)) providers.set(provider.id, provider.label);
    for (const label of part.tasks.labels) {
      const key = labelKey(label.name);
      if (key && !labels.has(key)) labels.set(key, label);
    }
  }
  // An offline host's pill says so already; its failed reads are not the board's error.
  const remoteError = parts.slice(1).find((part) => part.host.online && part.tasks.error);
  const error = (own.host.online && !own.hidden ? own.tasks.error : null) ?? (remoteError ? `${remoteError.host.label}: ${remoteError.tasks.error}` : null);
  return {
    lanes,
    counts,
    byId,
    ...(extraProviderParents.length > 0 ? { extraProviderParents } : null),
    historyWindowMs: own.tasks.historyWindowMs,
    showArchived: own.tasks.showArchived,
    workspaces: [...workspaces.values()],

    providers: [...providers].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    labels: [...labels.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ready: boardReady(parts),
    // Whether every shown host online has read its lists, its done and archived history included: only then is an empty board empty.
    settled: visible.every((part) => !part.host.online || (part.tasks.ready && LANE_ORDER.every((id) => part.tasks.lanes[id].initialLoading !== true))),
    // One task per id on the board: an id two hosts share is the task drawn for it (`byId`), and the other host's copy is not on the board.
    cardOn: (agentId, host) => {
      const card = byId.get(agentId);
      return card && hostKeyOf(card) === host ? card : undefined;
    },
    // A selection waits for its own host's cards, not the board's first: the board shows as soon as one host has read.
    readyOn: (host) => {
      const part = host === null ? (own.hidden ? undefined : own) : visible.find((each) => !each.host.local && each.host.id === host);
      // Off the board, or offline with nothing read: no card of it is coming.
      return !part || part.tasks.ready || !part.host.online;
    },
    error,
    // An offline host neither blocks nor fails the history search: its pages are not read.
    historyBlocked: visible.some((part) => part.host.online && part.tasks.historyBlocked === true),
    historyError: visible.filter((part) => part.host.online).map((part) => part.tasks.historyError).find((value) => value) ?? null,
    // The search pages each host's store on its own, while that host is on the board (`useSearchHistory`).
    searchStores: visible.map((part) => ({ tasks: part.tasks, online: part.host.online })),
    ...calls,
  };
}

/** One host's unfiltered active count lanes for the sidebar's all-hosts tally. */
export interface CountHostPart {
  host: TaskHost;
  counts: CountLanesSnapshot;
  /** The sidebar's own host while the host filter leaves it out. */
  hidden?: boolean;
}

const ACTIVE_COUNT_LANES = ["needs_input", "running", "review"] as const;

/**
 * Merge real agent cards across `subset` using `mergeHosts`'s `byId` ownership
 * (host precedence order, including `knownIds` from loaded history / background
 * descendants), then expand provider subagents from the surviving parents so a
 * provider subagent never shadows a real agent id on another host.
 */
function mergeCountSubset(subset: readonly CountHostPart[]): Record<LaneId, LaneModel> {
  const lanes = {} as Record<LaneId, LaneModel>;
  for (const id of LANE_ORDER) lanes[id] = { id, cards: [], hasMore: false, loading: false };
  const ownerById = new Map<string, CountHostPart>();
  for (const part of subset) {
    for (const id of part.counts.knownIds) {
      if (!ownerById.has(id)) ownerById.set(id, part);
    }
    for (const laneId of ACTIVE_COUNT_LANES) {
      for (const card of part.counts.lanes[laneId].cards) {
        if (!ownerById.has(card.id)) ownerById.set(card.id, part);
      }
    }
  }
  for (const part of subset) {
    for (const parent of part.counts.providerParents) {
      if (!ownerById.has(parent.id)) ownerById.set(parent.id, part);
    }
  }
  const extraParents: TaskCard[] = [];
  for (const part of subset) {
    for (const laneId of ACTIVE_COUNT_LANES) {
      for (const card of part.counts.lanes[laneId].cards) {
        if (ownerById.get(card.id) === part) lanes[laneId].cards.push(tagHost(card, part.host));
      }
    }
    for (const parent of part.counts.providerParents) {
      if (ownerById.get(parent.id) === part) extraParents.push(tagHost(parent, part.host));
    }
  }
  // Expand each parent using its own host's `reviewKnown`, so one host with reviewKnown=true
  // never emits another host's review-lane provider subagent before that host's review is ready.
  const reviewKnownByHost = new Map(subset.map((part) => [part.host, part.counts.reviewKnown]));
  const expanded = {} as Record<LaneId, LaneModel>;
  for (const id of LANE_ORDER) expanded[id] = { ...lanes[id], cards: [...lanes[id].cards] };
  const expandHostParent = (parent: TaskCard) => {
    if (parent.lane === "archived" || !parent.children.some((child) => child.kind === "provider")) return;
    const reviewKnown = parent.host ? reviewKnownByHost.get(parent.host) === true : false;
    for (const sub of subagentCardsOf(parent)) {
      if (sub.lane === "needs_input" || sub.lane === "running" || (sub.lane === "review" && reviewKnown)) expanded[sub.lane].cards.push(sub);
    }
  };
  for (const id of ACTIVE_COUNT_LANES) for (const card of lanes[id].cards) expandHostParent(card);
  for (const parent of extraParents) expandHostParent(parent);
  return expanded;
}

/**
 * Merge active count lanes across configured hosts using the board's own host
 * precedence, deduplication and readiness rules (`mergeHosts`, `boardReady`),
 * then apply `scope` to produce the sidebar counts, hidden tasks and questions.
 */
export function mergeHostCounts(
  parts: readonly CountHostPart[],
  scope?: CountScope,
  previous?: SidebarCounts | null,
  previousQuestions?: readonly TaskCard[],
): SidebarCounts {
  const [own] = parts;
  if (!own) return { needsInput: 0, running: 0, review: 0, ready: false, questions: [] };
  const hostFilter = scope?.filters.hosts ?? null;
  const hostIncluded = (part: CountHostPart) => {
    if (part.hidden) return false;
    if (!hostFilter) return true;
    return part.host.local ? hostFilter.own : hostFilter.remote.includes(part.host.id);
  };
  const visible = parts.filter(hostIncluded);
  const ready = own.hidden || (hostFilter !== null && !hostFilter.own)
    ? visible.length === 0 || visible.some((part) => part.counts.ready)
    : own.counts.ready || own.host.online
      ? own.counts.ready
      : visible.some((part) => part.counts.ready);
  // Compute shown lanes from the currently picked hosts and baseline lanes from
  // all hosts (what "Clear filters" would show) independently, so ownership in
  // both views matches `mergeHosts` exactly.
  const shownLanes = mergeCountSubset(visible);
  const baselineLanes = visible.length === parts.length ? shownLanes : mergeCountSubset(parts);
  const { counts, questions } = summarizeCountLanes(shownLanes, ready, scope, previous, baselineLanes);
  const stableQuestions =
    previousQuestions &&
    previousQuestions.length === questions.length &&
    questions.every((card, index) => previousQuestions[index] === card)
      ? previousQuestions as TaskCard[]
      : questions;
  if (previous && previous === counts && previous.questions === stableQuestions) return previous;
  return { ...counts, questions: stableQuestions };
}
