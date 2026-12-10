import { LANE_ORDER, hostKeyOf, type BoardCounts, type LaneId, type LaneModel, type TaskCard, type TaskHost, type TaskLabel } from "../model";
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
 * The card with its host. Another host's card has no Stop and no Mark read:
 * both go through this plugin's server, which only knows its own daemon.
 * Kept by identity while the card and the host hold, so a snapshot that left
 * a card alone draws it again as the same object.
 */
export function tagHost(card: TaskCard, host: TaskHost): TaskCard {
  const hit = tagged.get(card);
  if (hit && hit.host === host) return hit.card;
  const next: TaskCard = host.local ? { ...card, host } : { ...card, host, stoppable: false, readable: false, location: keyedOn(card.location, host) };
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
      shownInitial ||= lane.initialLoading === true;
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
  | "loadMoreSearch"
  | "beginHistorySearch"
  | "endHistorySearch"
  | "refresh"
  | "loadMoreDone"
  | "resolveParent"
  | "refreshParent"
  | "refreshReads"
  | "refreshUnreads"
  | "requestProjectIcon"
>;

/**
 * Each call sent to the host it concerns, reading the newest parts from
 * `current`. Made once per set of hosts: the history search's holders and its
 * error reset run in effects keyed on these calls (`useSearchHistory`), so a
 * new function per snapshot would end and begin the search on every update.
 */
export function hostCalls(current: () => readonly HostPart[]): HostCalls {
  const own = () => current()[0]!;
  const online = () => shownParts(current()).filter((part) => part.host.online);
  const each = (call: (tasks: TasksHandle) => void) => { for (const part of current()) call(part.tasks); };
  const owner = (agentId: string) => (ownerOf(current(), agentId) ?? own()).tasks;
  // Each search holder ends on the stores it began on, whatever the board holds by then.
  const searches = new Map<object, ((holder: object) => void)[]>();
  // One host's next search page, kept while that host stays on the board. A function of its own: Hermes shares a loop body's bindings across its closures.
  const pageSearch = (part: HostPart, alive: () => boolean) => {
    const page = part.tasks.loadMoreSearch;
    page?.(() => alive() && shownParts(current()).some((each) => each.host.id === part.host.id && each.tasks.loadMoreSearch === page));
  };
  // Begins the holder's search on each shown store that does not hold it yet.
  const join = (holder: object) => {
    const ends = searches.get(holder) ?? [];
    for (const part of shownParts(current())) {
      const end = part.tasks.endHistorySearch;
      if (!part.tasks.beginHistorySearch || !end || ends.includes(end)) continue;
      part.tasks.beginHistorySearch(holder);
      ends.push(end);
    }
    searches.set(holder, ends);
  };
  return {
    clearHistoryError: () => each((tasks) => tasks.clearHistoryError?.()),
    // A host the host filter picked after the search began joins it before it pages: its pages end with the search, and its cursor comes back.
    // A page lands only while its host is still on the board: one the host filter left out since drops its page, or its error.
    loadMoreSearch: (alive) => {
      for (const holder of searches.keys()) join(holder);
      online().forEach((part) => pageSearch(part, alive));
    },
    // Every store holds the search, an offline one too: it reads nothing until
    // its host is back, and then pages under the search it began with, which
    // ends with the rest (`loadMoreSearch` asks the online ones only).
    beginHistorySearch: join,
    endHistorySearch: (holder) => {
      const ends = searches.get(holder);
      searches.delete(holder);
      for (const end of ends ?? []) end(holder);
    },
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
 * Whether a search can read another page, per host: a host with more to
 * read pages while another still reads its first (`useSearchHistory`).
 * Empty while none can; else each online host's state, so the key changes
 * whenever one of them does.
 */
function searchPaging(visible: readonly HostPart[]): string {
  const online = visible.filter((part) => part.host.online);
  const can = online.some((part) => part.tasks.ready && part.tasks.lanes.done.hasMore && part.tasks.lanes.done.loading !== true);
  if (!can) return "";
  return online.map((part) => {
    const done = part.tasks.lanes.done;
    return `${part.host.id}:${Number(part.tasks.ready)}${Number(done.hasMore)}${Number(done.loading === true)}`;
  }).join(",");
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
    for (const label of part.tasks.labels) if (!labels.has(label.name)) labels.set(label.name, label);
  }
  // An offline host's pill says so already; its failed reads are not the board's error.
  const remoteError = parts.slice(1).find((part) => part.host.online && part.tasks.error);
  const error = (own.host.online && !own.hidden ? own.tasks.error : null) ?? (remoteError ? `${remoteError.host.label}: ${remoteError.tasks.error}` : null);
  return {
    lanes,
    counts,
    byId,
    workspaces: [...workspaces.values()],
    providers: [...providers].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    labels: [...labels.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ready: boardReady(parts),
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
    searchPaging: searchPaging(visible),
    ...calls,
  };
}
