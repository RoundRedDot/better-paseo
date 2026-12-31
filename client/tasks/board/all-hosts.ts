import { useInsertionEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import * as pluginClient from "@getpaseo/plugin/client";
import type { HostScope, TaskHost, TaskHostBadge, TaskHostConnection } from "../model";
import { markRemoteTasksApi, revokeRemoteTasksApi, routeAgentsApi, useHostsCountSummary, useHostsTasks, useTaskCounts, type CountLanesSnapshot, type CountScope, type SidebarCounts, type TasksHandle, type TasksOptions } from "../data";
import { hostCalls, mergeHostCounts, mergeHosts, ownerOf, type CountHostPart, type HostPart } from "../data/all-hosts";
import { freshRemoteApi, remoteApi } from "../data/remote-api";
import { hostApi, setHostApi } from "../data/route-owner";
import { useRemotePlugins } from "../actions/remote-plugin";
import { hostBadgeOf, useHostBadges } from "./host-badges";

export interface ConfiguredHost {
  readonly serverId: string;
  readonly label: string;
  readonly status: string;
  readonly activeConnection?: TaskHostConnection | null;
  /** How Paseo draws the host's badge, where Paseo hands it to plugins; read from its storage otherwise (`host-badges.ts`). */
  readonly appearance?: unknown;
}

interface HostsApi {
  useHosts(): readonly ConfiguredHost[];
  getPaseoClient(serverId: string): PaseoApi;
}

let hostsApi: HostsApi = pluginClient;

export function setHostsApiForTests(next: HostsApi | null): void {
  hostsApi = next ?? pluginClient;
  sharedSeen.clear();
  offlineGrants.clear();
  sharedOnlineCommitSeq = 0;
}

export function useConfiguredHosts(): readonly ConfiguredHost[] {
  return hostsApi.useHosts();
}

/** Identity only: a connection can change without a new host summary. */
export function onlineConnection(id: string): PaseoApi | undefined {
  try { return hostsApi.getPaseoClient(id); }
  catch { return undefined; }
}

// --- Borrowed APIs ------------------------------------------------------------

/**
 * Each host's borrowed API behind the remote facade (`remoteApi`), kept while
 * its connection holds: a host that went offline keeps its last API, so its
 * store keeps its last cards. A replaced connection hands out a new API, and
 * with it a new store.
 */
const borrowed = new Map<string, { raw: PaseoApi; api: PaseoApi }>();
/**
 * Committed remote connections held by mounted observers (sidebar / board),
 * keyed by `serverId` -> `Map<observer, { api, commitSeq }>`. Each online
 * commit increments `sharedOnlineCommitSeq`, so if one observer (e.g. the
 * board) commits a newer reconnected API B while another (e.g. the sidebar)
 * still held an older API A before the host went offline again, both resolve
 * to the latest committed connection B as long as a holder still retains it.
 */
const sharedSeen = new Map<string, Map<object, { api: PaseoApi; commitSeq: number }>>();
let sharedOnlineCommitSeq = 0;

function latestCommittedSharedApi(serverId: string): PaseoApi | undefined {
  const holders = sharedSeen.get(serverId);
  if (!holders || holders.size === 0) return undefined;
  let best: { api: PaseoApi; commitSeq: number } | undefined;
  for (const entry of holders.values()) {
    if (!best || entry.commitSeq > best.commitSeq) best = entry;
  }
  return best?.api;
}

function recordSharedSeen(observer: object, serverId: string, api: PaseoApi, online: boolean): void {
  let holders = sharedSeen.get(serverId);
  if (!holders) sharedSeen.set(serverId, (holders = new Map()));
  const existing = holders.get(observer);
  if (online) {
    // Re-use commitSeq when re-committing the exact same API already recorded at the head,
    // otherwise stamp a new monotonic sequence so newer online connections win.
    const already = [...holders.values()].find((entry) => entry.api === api);
    const commitSeq = already ? already.commitSeq : ++sharedOnlineCommitSeq;
    holders.set(observer, { api, commitSeq });
  } else if (!existing || existing.api !== api) {
    const inherited = [...holders.values()].find((entry) => entry.api === api);
    holders.set(observer, { api, commitSeq: inherited?.commitSeq ?? 0 });
  }
}

function releaseSharedSeen(observer: object): void {
  for (const [serverId, holders] of [...sharedSeen]) {
    holders.delete(observer);
    if (holders.size === 0) {
      sharedSeen.delete(serverId);
      // A sidebar and board can hand off during the same commit.
      queueMicrotask(() => {
        if (!sharedSeen.has(serverId)) rememberGrant(serverId, undefined);
      });
    }
  }
}

/**
 * `seen`: each host this observer (or another still-mounted observer) has shown
 * committed online. While offline, prefer the latest online-committed API still
 * held by any mounted observer so sidebar and board stay on the same snapshot
 * even if only one of them observed a reconnect before the host dropped again.
 */
function borrow(serverId: string, online: boolean, seen: ReadonlyMap<string, PaseoApi>) {
  if (online) {
    try {
      const raw = hostsApi.getPaseoClient(serverId);
      const was = borrowed.get(serverId);
      if (was?.raw === raw) return { api: was.api, online };
      const api = remoteApi(raw);
      markRemoteTasksApi(api);
      borrowed.set(serverId, { raw, api });
      return { api, online };
    } catch {
      // The connection can close before the host list reports it offline.
    }
  }
  return { api: latestCommittedSharedApi(serverId) ?? seen.get(serverId), online: false };
}

/**
 * The API a host's cards read through. A host that drops and comes back on the
 * same connection keeps its board API (and its store), but its cards get a new
 * facade: what one subscribed while the host was away got an idle
 * subscription, and a store keyed on the new facade subscribes again.
 */
interface CardApi {
  board: PaseoApi;
  /** What the screen shows: whether the host was online, and the API its cards read through. Written at commit (`commitCardApis`). */
  online: boolean;
  api: PaseoApi;
  /** The new facade a render made for the host's return, kept until a commit shows it, so every render until then hands out the same. */
  next?: PaseoApi;
}

const cardApis = new Map<string, CardApi>();

function cardsApi(serverId: string, board: PaseoApi, online: boolean): PaseoApi {
  const was = cardApis.get(serverId);
  if (was?.board !== board) {
    // A new connection: its board API is new, and so is every store on it.
    const entry: CardApi = { board, online, api: board };
    cardApis.set(serverId, entry);
    return board;
  }
  const raw = borrowed.get(serverId)?.raw;
  if (!online || was.online || !raw) return was.api;
  if (!was.next) {
    was.next = freshRemoteApi(raw);
    markRemoteTasksApi(was.next);
  }
  return was.next;
}

/** The hosts as the screen now shows them: a render React drops changes nothing. */
function commitCardApis(remotes: readonly Remote[]): void {
  remotes.forEach((remote) => {
    const entry = cardApis.get(remote.host.id);
    const api = hostApi(remote.host);
    if (!entry || entry.board !== remote.api || !api) return;
    entry.online = remote.host.online;
    entry.api = api;
    if (entry.next === api) entry.next = undefined;
  });
}

/**
 * One object per host state, so a card tagged with it keeps its identity
 * (`tagHost`). Another host's object names the API its cards read through
 * (`cardApi`), so a card carries its daemon with it.
 */
const hostObjects = new WeakMap<object, Map<string, TaskHost>>();
const OWN_HOST = {};

function hostObject(id: string, label: string, local: boolean, online: boolean, badge: TaskHostBadge, connection: TaskHostConnection | null | undefined, api?: PaseoApi, writable?: boolean): TaskHost {
  const scope = api ?? OWN_HOST;
  let known = hostObjects.get(scope);
  if (!known) hostObjects.set(scope, (known = new Map()));
  const activeConnection = online ? connection ?? undefined : undefined;
  const key = JSON.stringify([id, label, local, online, badge.color, badge.glyph, badge.display, activeConnection?.type, activeConnection?.address, writable]);
  let host = known.get(key);
  if (!host) {
    host = { id, label, local, online, badge, activeConnection, writable };
    known.set(key, host);
    if (api) setHostApi(host, api);
  }
  return host;
}

interface Remote {
  host: TaskHost;
  api: PaseoApi;
}

/** A host taken off the configuration: its borrowed API and its cards' facades go, so one added back under its id starts anew. */
function forgetRemovedHosts(configured: readonly ConfiguredHost[]): void {
  const ids = new Set(configured.map((host) => host.serverId));
  for (const id of offlineGrants.keys()) if (!ids.has(id)) rememberGrant(id, undefined);
  for (const id of [...borrowed.keys()]) if (!ids.has(id)) borrowed.delete(id);
  for (const id of [...cardApis.keys()]) if (!ids.has(id)) cardApis.delete(id);
  for (const id of [...sharedSeen.keys()]) if (!ids.has(id)) sharedSeen.delete(id);
}

interface RouteState {
  parts: HostPart[];
  remotes: readonly Remote[];
}

export interface AllHostsBoard {
  tasks: TasksHandle;
  /** Every configured host merged without the host filter, computed only when `includeUnscoped` is requested. */
  unscopedTasks: TasksHandle;
  remoteHosts: readonly Remote[];
  /** The board's API with each agent's handle on the host that runs it (`routeAgentsApi`). */
  paseo: PaseoApi;
  /** More than one host on the board: cards show their host. */
  merged: boolean;
  /** The other configured hosts, for the host menu: whether each is connected. */
  hosts: readonly ConfiguredHost[];
  /** Whether the board's own host is connected, as Paseo says (true when it says nothing): a board of that host alone searches by it too. */
  ownOnline: boolean;
  /**
   * The hosts read but left off the board by the host filter, each with its
   * own store: the host menu counts their cards from it.
   */
  offBoard: readonly OffBoardHost[];
}

/** A host the host filter leaves out, still read: its cards are counted, not shown. */
export interface OffBoardHost {
  id: string;
  tasks: TasksHandle;
}

const NO_OFF_BOARD: readonly OffBoardHost[] = [];

const sameRemote = (a: Remote, b: Remote) => a.api === b.api && a.host === b.host;
const sameShown = (a: { remote: Remote; tasks: TasksHandle }, b: { remote: Remote; tasks: TasksHandle }) => sameRemote(a.remote, b.remote) && a.tasks === b.tasks;

/**
 * The list the last committed render handed back while each item is the same
 * as `list`'s: memoized values keyed on it change only when it does, and a
 * render React drops leaves nothing behind.
 */
function useSameList<T>(list: readonly T[] | null, same: (a: T, b: T) => boolean): readonly T[] | null {
  const committed = useRef<readonly T[] | null>(null);
  const prev = committed.current;
  const value = list !== null && prev !== null && prev.length === list.length && list.every((item, index) => same(item, prev[index]!)) ? prev : list;
  useInsertionEffect(() => {
    committed.current = value;
  });
  return value;
}

// The 0.23 client also exposes access.status() for connections to older daemons,
// which explicitly report unsupported_capability. Other failures keep writes off.
type AccountApi = PaseoApi & { access?: { status(): Promise<{ currentAccount: { permissions: string[]; id: string } }> } };

// Borrowed APIs have no account-change subscription. The sidebar and all
// boards share one check per live connection until its last observer leaves.
interface RemoteAccess {
  account: string;
  writable: boolean;
  api: PaseoApi;
}
interface AccessWatch {
  // Undefined is pending or interrupted. Null revokes the offline grant.
  current?: RemoteAccess | null;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval>;
}
const accessWatches = new WeakMap<AccountApi, AccessWatch>();
// Only the last authorized store may remain visible offline. Never reuse
// it on a new connection, or after a denied status on the old connection.
type OfflineGrant = { connection: PaseoApi; api: PaseoApi; account: string };
const offlineGrants = new Map<string, OfflineGrant>();
const revocationListeners = new Set<() => void>();
let revocations = 0;

function rememberGrant(id: string, grant: OfflineGrant | undefined) {
  const previous = offlineGrants.get(id)?.api;
  if (previous === grant?.api) return;
  if (grant) offlineGrants.set(id, grant);
  else offlineGrants.delete(id);
  if (previous) queueMicrotask(() => revokeRemoteTasksApi(previous));
}

function observeAccess(api: AccountApi, listener: () => void) {
  let watch = accessWatches.get(api);
  if (!watch) {
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      // A late answer may retire only the snapshot this probe actually checked.
      const checked = [...offlineGrants].filter(([, grant]) => grant.connection === api);
      let account: string | null | undefined = null;
      let writable = false;
      try {
        const { currentAccount } = await api.access!.status();
        if (currentAccount.permissions.includes("workspace.read")) account = currentAccount.id;
        writable = currentAccount.permissions.includes("workspace.write");
      } catch (error) {
        const code = (error as { code?: string })?.code;
        // The host checks a borrowed client before the daemon SDK runs.
        const disconnected = code === undefined && error instanceof Error && /^Paseo host is disconnected(?::|$)/.test(error.message);
        if (disconnected || code === "DAEMON_CONNECTION_LOST" || code === "DAEMON_REQUEST_TIMEOUT") {
          account = undefined;
        } else if (code === "unsupported_capability") {
          account = "legacy";
          writable = true;
        } else if (accessWatches.get(api) === watch) console.warn("Could not read workspace access", error);
      } finally {
        pending = false;
      }
      // The host can go offline before the denial lands, after the last
      // access listener detached. A transport failure is not a denial.
      for (const [id, grant] of checked) {
        if (account === undefined || account === grant.account || offlineGrants.get(id) !== grant) continue;
        rememberGrant(id, undefined);
        revocations++;
        queueMicrotask(() => { for (const notify of revocationListeners) notify(); });
      }
      if (!watch || accessWatches.get(api) !== watch) return;
      const previous = watch.current;
      if (account == null) {
        if (previous === account) return;
        watch.current = account;
      } else {
        if (previous && previous.account === account && previous.writable === writable) return;
        // A re-grant starts with a clean task store, never the old account's cards.
        const data = previous && previous.account === account ? previous.api : freshRemoteApi(api);
        markRemoteTasksApi(data);
        watch.current = { account, writable, api: data };
      }
      for (const notify of watch.listeners) notify();
    };
    watch = { listeners: new Set(), timer: setInterval(refresh, 15_000) };
    accessWatches.set(api, watch);
    void refresh();
  }
  const current = watch;
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
    if (current.listeners.size) return;
    // React re-subscribes to the whole host list in one commit. A retained
    // connection must keep its task store while a different host drops.
    queueMicrotask(() => {
      if (current.listeners.size || accessWatches.get(api) !== current) return;
      clearInterval(current.timer);
      accessWatches.delete(api);
    });
  };
}

function useRemoteAccess(targets: readonly AccountApi[]) {
  const store = useMemo(() => {
    let snapshot = new Map<AccountApi, RemoteAccess | null | undefined>();
    let seen = revocations;
    return {
      subscribe(listener: () => void) {
        revocationListeners.add(listener);
        const releases = targets.map((api) => observeAccess(api, listener));
        return () => {
          revocationListeners.delete(listener);
          releases.forEach((release) => release());
        };
      },
      read() {
        const current = (api: AccountApi) => accessWatches.get(api)?.current;
        if (seen !== revocations || targets.some((api) => current(api) !== snapshot.get(api))) {
          seen = revocations;
          snapshot = new Map(targets.map((api) => [api, current(api)]));
        }
        return snapshot;
      },
    };
  }, [targets]);
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}

function useRemotes(others: readonly ConfiguredHost[], seen: ReadonlyMap<string, PaseoApi>, badges: ReturnType<typeof useHostBadges>) {
  const sources = others.flatMap((host) => {
    const { api, online } = borrow(host.serverId, host.status === "online", seen);
    if (!api) return [];
    // Account-aware hosts get their fresh card facade from the access watch.
    const cards: AccountApi = (api as AccountApi).access ? api : cardsApi(host.serverId, api, online);
    return [{ host, online, api, cards }];
  });
  // A fresh card API on reconnect invalidates the previous account's result.
  const targets = useSameList(sources.flatMap(({ cards, online }) => online && cards.access ? [cards] : []), Object.is)!;
  const access = useRemoteAccess(targets);
  useInsertionEffect(() => {
    for (const { host, online, cards } of sources) {
      if (!online) continue;
      const grant = access.get(cards);
      // A probe interrupted by another disconnect may keep the same connection's
      // read-only snapshot. It must never supply cards while the host is online.
      if (grant === undefined && offlineGrants.get(host.serverId)?.connection === cards) continue;
      rememberGrant(host.serverId, grant ? { connection: cards, api: grant.api, account: grant.account } : undefined);
    }
  });
  const next = sources.flatMap(({ host, online, api, cards }) => {
    const grant = access.get(cards);
    if (cards.access && !grant && (online || offlineGrants.get(host.serverId)?.api !== api)) return [];
    return [{
      host: hostObject(host.serverId, host.label || host.serverId, false, online, hostBadgeOf(badges, host.serverId, host),
        host.activeConnection, grant?.api ?? cards, !online && cards.access ? false : grant?.writable),
      api: grant?.api ?? api,
    }];
  });
  return useRemotePlugins(useSameList(next, sameRemote)!);
}

/**
 * The board's own tasks, joined with the other hosts' the host filter picks
 * (`scope`; null picks every host). With no other host picked and the own
 * host picked, it hands back the board's own handle and API untouched. Every
 * configured host's store runs, picked or not: the host menu counts each
 * host's cards, and a host picked again shows what was read at once. A host
 * left out joins none of the board's cards, reads or searches: another host's
 * through `offBoard` only, the own host's as a hidden part
 * (`HostPart.hidden`), since this plugin's server keeps its marks and stops.
 */
export function useAllHostsBoard(
  own: { id: string; label: string },
  paseo: PaseoApi,
  tasks: TasksHandle,
  options: TasksOptions,
  scope: HostScope | null,
  beforeRelease?: (paseo: PaseoApi) => void,
  offOptions: TasksOptions = options,
  includeUnscoped = false,
  sharedSeenMap?: Map<string, PaseoApi>,
): AllHostsBoard {
  const picked = scope?.remote ?? null;
  const ownHidden = scope !== null && !scope.own;
  const configured = useConfiguredHosts();
  const others = useMemo(() => configured.filter((host) => host.serverId !== own.id), [configured, own.id]);
  // Borrowed on every render: Paseo hands back the same API while the
  // connection holds, and a new one after it replaced the connection, which
  // the host list alone does not always show.
  const observer = useRef({}).current;
  const localSeen = useRef(new Map<string, PaseoApi>()).current;
  const seen = sharedSeenMap ?? localSeen;
  const badges = useHostBadges(others.length > 0);
  const remotes = useRemotes(others, seen, badges);
  // The stores follow the APIs only: a renamed or offline host keeps its store.
  const apis = useSameList(remotes.map((remote) => remote.api), Object.is)!;
  // The hosts the filter picks join the board; the others are only counted,
  // in their usual window (`offOptions`): a search reads no history of theirs.
  const on = (remote: Remote) => picked === null || picked.includes(remote.host.id);
  const shownRemotes = useSameList(remotes.filter(on), sameRemote)!;
  const shownApis = useSameList(shownRemotes.map((remote) => remote.api), Object.is)!;
  const offApis = useSameList(remotes.filter((remote) => !on(remote)).map((remote) => remote.api), Object.is)!;
  const remoteTasks = useHostsTasks(apis, options, beforeRelease, offApis.length ? { apis: offApis, options: offOptions } : undefined);
  const ready = remoteTasks.length === remotes.length;
  // Held by identity, so a store left off the board changing redraws nothing on it.
  const shown = useSameList(ready ? remotes.flatMap((remote, index) => (on(remote) ? [{ remote, tasks: remoteTasks[index]! }] : [])) : null, sameShown);
  const off = useMemo(() => (ready ? remotes.flatMap((remote, index) => (on(remote) ? [] : [{ id: remote.host.id, tasks: remoteTasks[index]! }])) : []), [ready, remotes, remoteTasks, offApis]); // eslint-disable-line react-hooks/exhaustive-deps
  // The board's own host can drop too: its cards stay, and the merged refresh and paging go on without it.
  const ownSummary = configured.find((host) => host.serverId === own.id);
  const ownHost = hostObject(own.id, own.label, true, ownSummary?.status === undefined || ownSummary.status === "online", hostBadgeOf(badges, own.id, ownSummary), ownSummary?.activeConnection);
  // A host whose connection Paseo replaced has a new store, which reads its
  // cards afresh: until it has, they are off the board, and a selected one
  // closes (`selectedCard`).
  const allRemotes = useSameList(includeUnscoped && scope !== null && ready ? remotes.map((remote, index) => ({ remote, tasks: remoteTasks[index]! })) : null, sameShown);
  const parts = useMemo<HostPart[] | null>(
    () => (!shown || (shown.length === 0 && !ownHidden) ? null : [
      { host: ownHost, tasks, ...(ownHidden ? { hidden: true } : null) },
      ...shown.map(({ remote, tasks: hostTasks }) => ({ host: remote.host, tasks: hostTasks })),
    ]),
    [ownHost, tasks, shown, ownHidden],
  );
  const allParts = useMemo<HostPart[] | null>(
    () => (!allRemotes || allRemotes.length === 0 ? null : [
      { host: ownHost, tasks },
      ...allRemotes.map(({ remote, tasks: hostTasks }) => ({ host: remote.host, tasks: hostTasks })),
    ]),
    [ownHost, tasks, allRemotes],
  );
  const offBoard = useMemo<readonly OffBoardHost[]>(() => {
    const all = [...(ownHidden ? [{ id: own.id, tasks }] : []), ...off];
    return all.length ? all : NO_OFF_BOARD;
  }, [ownHidden, own.id, tasks, off]);
  useInsertionEffect(() => () => releaseSharedSeen(observer), [observer]);
  useInsertionEffect(() => {
    commitCardApis(remotes);
    remotes.forEach((remote) => {
      seen.set(remote.host.id, remote.api);
      recordSharedSeen(observer, remote.host.id, remote.api, remote.host.online);
    });
  }, [observer, remotes, seen]);
  useInsertionEffect(() => {
    forgetRemovedHosts(configured);
    const ids = new Set(configured.map((host) => host.serverId));
    for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id);
  }, [configured, seen]);
  // Routing and the merged handle's calls read the parts the screen shows: a
  // state per set of hosts on the board (the own host's too), written once a render commits (a
  // render React drops never moves an action), and left as it was once a
  // host on the board is picked off or its API is replaced, so a read
  // already under way keeps its daemons to the end. A host off the board
  // changing touches none of it.
  // Written in insertion effects, which run before any layout effect of the
  // commit: a card's own layout effect, which runs before its board's, already
  // finds the cards it was drawn with.
  const merging = parts !== null;
  const routing = useMemo(() => {
    if (!merging) return null;
    const state: RouteState = { parts: parts!, remotes: shownRemotes };
    const api = routeAgentsApi(paseo, (agentId) => {
      const owner = ownerOf(state.parts, agentId);
      if (!owner || owner.host.local) return undefined;
      return state.remotes.find((remote) => remote.host.id === owner.host.id)?.api;
    });
    return { state, api, calls: hostCalls(() => state.parts) };
  }, [paseo, merging, ownHidden, shownApis]); // eslint-disable-line react-hooks/exhaustive-deps
  useInsertionEffect(() => {
    if (!routing || !parts) return;
    routing.state.parts = parts;
    routing.state.remotes = shownRemotes;
  }, [routing, parts, shownRemotes]);
  const merged = useMemo(() => (parts && routing ? mergeHosts(parts, routing.calls) : tasks), [parts, routing, tasks]);
  const unscopedTasks = useMemo(() => {
    if (!includeUnscoped || !scope) return merged;
    return allParts ? mergeHosts(allParts) : tasks;
  }, [includeUnscoped, scope, merged, allParts, tasks]);
  return { tasks: merged, remoteHosts: shownRemotes, unscopedTasks, paseo: routing?.api ?? paseo, merged: merging, hosts: others, ownOnline: ownHost.online, offBoard };
}

const NO_API_LIST: readonly PaseoApi[] = [];

/**
 * The sidebar's counts across every configured host, mirroring `useAllHostsBoard`:
 * - When Paseo has no other configured host,
 *   falls back directly to `useTaskCounts(paseo, review, scope, true)` without extra subscriptions.
 * - When other hosts exist, subscribes to every host's active count lanes with lightweight
 *   sidebar demand (`board: false, done: false, attention: review`), merges them with the same
 *   host precedence and deduplication as `mergeHosts`, and applies `scope` (including `scope.filters.hosts`).
 */
export function useAllHostsCounts(
  own: { id: string; label: string },
  paseo: PaseoApi,
  review: boolean,
  scope: CountScope,
  beforeRelease?: (paseo: PaseoApi) => void,
  sharedSeenMap?: Map<string, PaseoApi>,
): SidebarCounts {
  const configured = useConfiguredHosts();
  const others = useMemo(() => configured.filter((host) => host.serverId !== own.id), [configured, own.id]);
  const observer = useRef({}).current;
  const localSeen = useRef(new Map<string, PaseoApi>()).current;
  const seen = sharedSeenMap ?? localSeen;
  const badges = useHostBadges(others.length > 0);
  const remotes = useRemotes(others, seen, badges);
  const ownHidden = scope.filters.hosts != null && !scope.filters.hosts.own;
  const merging = remotes.length > 0 || ownHidden;
  const allApis = useSameList(merging ? [paseo, ...remotes.map((remote) => remote.api)] : NO_API_LIST, Object.is)!;
  const ownSummary = configured.find((host) => host.serverId === own.id);
  const ownHost = hostObject(own.id, own.label, true, ownSummary?.status === undefined || ownSummary.status === "online", hostBadgeOf(badges, own.id, ownSummary), ownSummary?.activeConnection);
  const project = useMemo(() => (snapshots: readonly CountLanesSnapshot[], previous: SidebarCounts | null): SidebarCounts | null => {
    if (!merging) return null;
    const ownSnapshot = snapshots[0];
    if (!ownSnapshot || snapshots.length !== remotes.length + 1) return null;
    const parts: CountHostPart[] = [
      { host: ownHost, counts: ownSnapshot, ...(ownHidden ? { hidden: true } : null) },
      ...remotes.map((remote, index) => ({ host: remote.host, counts: snapshots[index + 1]! })),
    ];
    return mergeHostCounts(parts, scope, previous, previous?.questions);
  }, [merging, ownHost, ownHidden, remotes, scope]);
  const laneOptions = useMemo(() => ({ doneWindow: scope.doneWindow, showArchived: scope.showArchived }), [scope.doneWindow, scope.showArchived]);
  // Keep own host's subscription continuously active across single <-> multi-host
  // transitions (`useTaskCounts` keeps the subscription alive even while `readSnapshot`
  // is false during merging) so removing the last remote host never drops own store's
  // consumer count to 0 (preserving cached cards if own is offline) and never triggers
  // redundant re-renders while merging.
  const singleCounts = useTaskCounts(paseo, review, scope, true, !merging, beforeRelease);
  const merged = useHostsCountSummary<SidebarCounts | null>(allApis, review, project, laneOptions, beforeRelease);

  useInsertionEffect(() => () => releaseSharedSeen(observer), [observer]);
  useInsertionEffect(() => {
    commitCardApis(remotes);
    remotes.forEach((remote) => {
      seen.set(remote.host.id, remote.api);
      recordSharedSeen(observer, remote.host.id, remote.api, remote.host.online);
    });
  }, [observer, remotes, seen]);
  useInsertionEffect(() => {
    forgetRemovedHosts(configured);
    const ids = new Set(configured.map((host) => host.serverId));
    for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id);
  }, [configured, seen]);
  return merged ?? singleCounts;
}
