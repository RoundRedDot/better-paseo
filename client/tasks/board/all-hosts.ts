import { useMemo, useRef } from "react";
import type { PaseoApi } from "@getpaseo/client";
import * as pluginClient from "@getpaseo/plugin/client";
import type { TaskHost } from "../model";
import { markRemoteTasksApi, routeAgentsApi, useHostsTasks, type TasksHandle, type TasksOptions } from "../data";
import { hostCalls, mergeHosts, ownerOf, type HostPart } from "../data/all-hosts";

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
 * A borrowed API throws as soon as it is called on a host that went offline,
 * a connection Paseo replaced, or a released borrow ("Paseo host is
 * disconnected"). The board's own API never does, and nothing that reads an
 * agent (a card's todo, its details, a permission answer) expects it: thrown
 * in an effect, it would take the whole board down. So every call on another
 * host's API goes through this guard: a subscription that cannot start does
 * nothing (and says so through its `onError`, when it takes one), a snapshot
 * read returns null, and any other call rejects, as a failed request does.
 */
const SYNC_RESULTS: Record<string, () => unknown> = {
  subscribe: () => () => {},
  current: () => null,
};

const guards = new WeakMap<object, object>();

/** The guard on its own, for tests. */
export function guardBorrowedApi<T>(value: T): T {
  return guard(value);
}

function guard<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  // What a request resolves to (a list and its subscription) is guarded too: closing that subscription calls the API.
  if (typeof (value as { then?: unknown }).then === "function") return (value as unknown as Promise<unknown>).then(guard) as T;
  const hit = guards.get(value);
  if (hit) return hit as T;
  const wrapped = new Proxy(value, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      // A frozen value must come back as itself (a proxy's invariant).
      const own = Reflect.getOwnPropertyDescriptor(target, key);
      if (own && !own.configurable && "value" in own && !own.writable) return member;
      if (typeof member !== "function") return guard(member);
      return (...args: unknown[]) => {
        try {
          return guard(Reflect.apply(member, target, args));
        } catch (error) {
          const name = typeof key === "string" ? key : "";
          const sync = SYNC_RESULTS[name];
          if (sync) {
            const options = args[1] as { onError?: (error: unknown) => void } | undefined;
            if (name === "subscribe") options?.onError?.(error);
            return sync();
          }
          const failed = Promise.reject(error);
          // Rejects for a caller that waits on it; one that does not (closing a subscription) gets no unhandled-rejection warning.
          failed.catch(() => {});
          return failed;
        }
      };
    },
  });
  guards.set(value, wrapped);
  return wrapped as T;
}

/**
 * Each host's borrowed API, guarded, kept while its connection holds: a host
 * that went offline keeps its last API, so its store keeps its last cards. A
 * reconnect hands out a new API, and with it a new store.
 */
const borrowed = new Map<string, { raw: PaseoApi; api: PaseoApi }>();

function borrow(serverId: string, online: boolean): PaseoApi | undefined {
  const get = hostsApi.getPaseoClient;
  if (online && get) {
    try {
      const raw = get(serverId);
      const was = borrowed.get(serverId);
      if (was?.raw === raw) return was.api;
      const api = guard(raw);
      markRemoteTasksApi(api);
      borrowed.set(serverId, { raw, api });
      return api;
    } catch {
      // Not connected after all: the last API, if any.
    }
  }
  return borrowed.get(serverId)?.api;
}

/** One object per host state, so a card tagged with it keeps its identity (`tagHost`). */
const hostObjects = new Map<string, TaskHost>();

function hostObject(id: string, label: string, local: boolean, online: boolean): TaskHost {
  const key = JSON.stringify([id, label, local, online]);
  let host = hostObjects.get(key);
  if (!host) {
    host = { id, label, local, online };
    hostObjects.set(key, host);
  }
  return host;
}

interface Remote {
  host: TaskHost;
  api: PaseoApi;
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
      if (api) next.push({ host: hostObject(host.serverId, host.label || host.serverId, false, online), api });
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
  const ownHost = hostObject(own.id, own.label, true, true);
  const parts = useMemo<HostPart[] | null>(
    () => (remotes.length === 0 || remoteTasks.length !== remotes.length ? null : [
      { host: ownHost, tasks },
      ...remotes.map((remote, index) => ({ host: remote.host, tasks: remoteTasks[index]! })),
    ]),
    [ownHost, tasks, remotes, remoteTasks],
  );
  // Routing and the merged handle's calls read the newest parts, so they keep
  // their identity across snapshots and host renames: only the set of hosts
  // changes them.
  const route = useRef<{ parts: HostPart[] | null; remotes: readonly Remote[] }>({ parts: null, remotes: NO_REMOTES });
  route.current = { parts, remotes };
  const merging = parts !== null;
  const routed = useMemo(() => {
    if (!merging) return paseo;
    return routeAgentsApi(paseo, (agentId) => {
      const current = route.current.parts;
      const owner = current ? ownerOf(current, agentId) : undefined;
      if (!owner || owner.host.local) return undefined;
      return route.current.remotes.find((remote) => remote.host.id === owner.host.id)?.api;
    });
  }, [paseo, merging]);
  const calls = useMemo(() => (merging ? hostCalls(() => route.current.parts ?? []) : null), [merging, apis]); // eslint-disable-line react-hooks/exhaustive-deps
  const merged = useMemo(() => (parts && calls ? mergeHosts(parts, calls) : tasks), [parts, calls, tasks]);
  const hostOf = useMemo(() => (agentId: string): TaskHost | undefined => {
    const current = route.current.parts;
    const host = current ? ownerOf(current, agentId)?.host : undefined;
    return host && !host.local ? host : undefined;
  }, []);
  return { tasks: merged, paseo: routed, merged: merging, hosts: others, hostOf };
}
