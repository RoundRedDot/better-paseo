import { useInsertionEffect, useMemo, useRef } from "react";
import type { PaseoApi } from "@getpaseo/client";
import * as pluginClient from "@getpaseo/plugin/client";
import type { TaskHost } from "../model";
import { markRemoteTasksApi, routeAgentsApi, useHostsTasks, type TasksHandle, type TasksOptions } from "../data";
import { hostCalls, mergeHosts, ownerOf, type HostPart } from "../data/all-hosts";
import { freshRemoteApi, remoteApi } from "../data/remote-api";
import { hostApi, setHostApi } from "../data/route-owner";

/**
 * The all-hosts board's hosts. Paseo hands a plugin its configured hosts and
 * borrows another host's API (`useHosts`, `getPaseoClient`); an older Paseo
 * has neither, and the board stays on its own host.
 */
export interface ConfiguredHost {
  readonly serverId: string;
  readonly label: string;
  readonly status: string;
}

interface HostsApi {
  useHosts?: () => readonly ConfiguredHost[];
  getPaseoClient?: (serverId: string) => PaseoApi;
}

/** Read each export on its own: an older Paseo, or a test's module mock, may not have it (a mock throws on a missing one). */
function exported<T>(name: keyof HostsApi): T | undefined {
  try {
    const value = (pluginClient as unknown as Record<string, unknown>)[name];
    return typeof value === "function" ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

function hostApiOfClient(): HostsApi {
  return { useHosts: exported("useHosts"), getPaseoClient: exported("getPaseoClient") };
}

let hostsApi: HostsApi = hostApiOfClient();

/** Tests stand in for the host's hosts. */
export function setHostsApiForTests(next: HostsApi | null): void {
  hostsApi = next ?? hostApiOfClient();
}

const NO_HOSTS: readonly ConfiguredHost[] = [];

/** Whether this Paseo lets the board read other hosts. */
export function canShowAllHosts(): boolean {
  return typeof hostsApi.useHosts === "function" && typeof hostsApi.getPaseoClient === "function";
}

/** The configured hosts, or none on a Paseo without them. Called on every render, so the hook count holds. */
export function useConfiguredHosts(): readonly ConfiguredHost[] {
  const use = hostsApi.useHosts;
  return use ? use() : NO_HOSTS;
}

// --- Borrowed APIs ------------------------------------------------------------

/**
 * Each host's borrowed API behind the remote facade (`remoteApi`), kept while
 * its connection holds: a host that went offline keeps its last API, so its
 * store keeps its last cards. A replaced connection hands out a new API, and
 * with it a new store.
 */
const borrowed = new Map<string, { raw: PaseoApi; api: PaseoApi }>();

function borrow(serverId: string, online: boolean): PaseoApi | undefined {
  const get = hostsApi.getPaseoClient;
  if (online && get) {
    try {
      const raw = get(serverId);
      const was = borrowed.get(serverId);
      if (was?.raw === raw) return was.api;
      const api = remoteApi(raw);
      markRemoteTasksApi(api);
      borrowed.set(serverId, { raw, api });
      return api;
    } catch {
      // Not connected after all: the last API, if any.
    }
  }
  return borrowed.get(serverId)?.api;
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

function hostObject(id: string, label: string, local: boolean, online: boolean, api?: PaseoApi): TaskHost {
  const scope = api ?? OWN_HOST;
  let known = hostObjects.get(scope);
  if (!known) hostObjects.set(scope, (known = new Map()));
  const key = JSON.stringify([id, label, local, online]);
  let host = known.get(key);
  if (!host) {
    host = { id, label, local, online };
    known.set(key, host);
    if (api) setHostApi(host, api);
  }
  return host;
}

interface Remote {
  host: TaskHost;
  api: PaseoApi;
}

/** The cards a host last showed, without its store's methods (those would keep a replaced store alive). */
type ShownCards = Pick<TasksHandle, "lanes" | "byId" | "workspaces" | "providers" | "labels">;

/**
 * A store still reading its first snapshot, shown with the cards `last`
 * showed for its host, as the board's own host carries its cards across a
 * reconnect (`useCarriedTasks`). Its calls are its own, and it pages nothing
 * until it is ready: the old lanes' paging is the replaced store's.
 */
export function standIn(fresh: TasksHandle, last: ShownCards | undefined): TasksHandle {
  if (fresh.ready || !last) return fresh;
  const lanes = {} as TasksHandle["lanes"];
  for (const id of Object.keys(last.lanes) as (keyof TasksHandle["lanes"])[]) lanes[id] = { ...last.lanes[id], hasMore: false, loading: false, initialLoading: false };
  return { ...fresh, lanes, byId: last.byId, workspaces: last.workspaces, providers: last.providers, labels: last.labels, ready: true };
}

interface RouteState {
  parts: HostPart[];
  remotes: readonly Remote[];
}

export interface AllHostsBoard {
  tasks: TasksHandle;
  /** The board's API with each agent's handle on the host that runs it (`routeAgentsApi`). */
  paseo: PaseoApi;
  /** More than one host on the board: cards show their host. */
  merged: boolean;
  /** The other configured hosts, for the host menu: whether each is connected. */
  hosts: readonly ConfiguredHost[];
  /** The host that runs an agent the board knows of (its card, or a card naming it as parent); undefined on the own host or off. */
  hostOf(agentId: string): TaskHost | undefined;
}

const NO_REMOTES: readonly Remote[] = [];

/**
 * The board's own tasks, joined with every other host's when `on`. Off, or
 * with no other host, it hands back the board's own handle and API untouched.
 */
export function useAllHostsBoard(
  own: { id: string; label: string },
  paseo: PaseoApi,
  tasks: TasksHandle,
  options: TasksOptions,
  on: boolean,
  beforeRelease?: (paseo: PaseoApi) => void,
): AllHostsBoard {
  const configured = useConfiguredHosts();
  const others = useMemo(() => configured.filter((host) => host.serverId !== own.id), [configured, own.id]);
  // Borrowed on every render: Paseo hands back the same API while the
  // connection holds, and a new one after it replaced the connection, which
  // the host list alone does not always show.
  const next: Remote[] = [];
  if (on && canShowAllHosts()) {
    for (const host of others) {
      const online = host.status === "online";
      const api = borrow(host.serverId, online);
      if (api) next.push({ host: hostObject(host.serverId, host.label || host.serverId, false, online, cardsApi(host.serverId, api, online)), api });
    }
  }
  const last = useRef<readonly Remote[]>(NO_REMOTES);
  const same = next.length === last.current.length && next.every((remote, index) => remote.api === last.current[index]!.api && remote.host === last.current[index]!.host);
  if (!same) last.current = next.length === 0 ? NO_REMOTES : next;
  const remotes = last.current;
  // The stores follow the APIs only: a renamed or offline host keeps its store.
  const apisKey = remotes.map((remote) => remote.api);
  const lastApis = useRef<readonly PaseoApi[]>([]);
  if (apisKey.length !== lastApis.current.length || apisKey.some((api, index) => api !== lastApis.current[index])) lastApis.current = apisKey;
  const apis = lastApis.current;
  const remoteTasks = useHostsTasks(apis, options, beforeRelease);
  // The board's own host can drop too: its cards stay, and the merged refresh and paging go on without it.
  const ownStatus = configured.find((host) => host.serverId === own.id)?.status;
  const ownHost = hostObject(own.id, own.label, true, ownStatus === undefined || ownStatus === "online");
  // A host whose connection Paseo replaced has a new store, which reads its
  // first snapshot: until it has, the last cards the screen showed for that
  // host stand in (they act through the new connection), so a selected card
  // does not vanish for a moment.
  const shownTasks = useRef(new Map<string, ShownCards>());
  const parts = useMemo<HostPart[] | null>(
    () => (remotes.length === 0 || remoteTasks.length !== remotes.length ? null : [
      { host: ownHost, tasks },
      ...remotes.map((remote, index) => ({ host: remote.host, tasks: standIn(remoteTasks[index]!, shownTasks.current.get(remote.host.id)) })),
    ]),
    [ownHost, tasks, remotes, remoteTasks],
  );
  useInsertionEffect(() => {
    commitCardApis(remotes);
    const shown = new Map<string, ShownCards>();
    for (const part of parts?.slice(1) ?? []) {
      const { lanes, byId, workspaces, providers, labels } = part.tasks;
      // A host no longer on the board is forgotten: added back later, it starts from its own reads.
      if (part.tasks.ready) shown.set(part.host.id, { lanes, byId, workspaces, providers, labels });
    }
    shownTasks.current = shown;
  }, [remotes, parts]);
  // Routing and the merged handle's calls read the parts the screen shows: a
  // state per routed API, written once a render commits (a render React
  // drops never moves an action), and left as it was once that API is
  // replaced, so a read already under way keeps its daemon to the end.
  // Written in insertion effects, which run before any layout effect of the
  // commit: a card's own layout effect, which runs before its board's, already
  // finds the cards it was drawn with.
  const merging = parts !== null;
  const routing = useMemo(() => {
    if (!merging) return null;
    const state: RouteState = { parts: parts!, remotes };
    const api = routeAgentsApi(paseo, (agentId) => {
      const owner = ownerOf(state.parts, agentId);
      if (!owner || owner.host.local) return undefined;
      return state.remotes.find((remote) => remote.host.id === owner.host.id)?.api;
    });
    return { state, api, calls: hostCalls(() => state.parts) };
  }, [paseo, merging, apis]); // eslint-disable-line react-hooks/exhaustive-deps
  useInsertionEffect(() => {
    if (!routing || !parts) return;
    routing.state.parts = parts;
    routing.state.remotes = remotes;
  }, [routing, parts, remotes]);
  const merged = useMemo(() => (parts && routing ? mergeHosts(parts, routing.calls) : tasks), [parts, routing, tasks]);
  const committed = useRef<RouteState | null>(null);
  useInsertionEffect(() => {
    committed.current = routing?.state ?? null;
  }, [routing]);
  const hostOf = useMemo(() => (agentId: string): TaskHost | undefined => {
    const state = committed.current;
    const host = state ? ownerOf(state.parts, agentId)?.host : undefined;
    return host && !host.local ? host : undefined;
  }, []);
  return { tasks: merged, paseo: routing?.api ?? paseo, merged: merging, hosts: others, hostOf };
}
