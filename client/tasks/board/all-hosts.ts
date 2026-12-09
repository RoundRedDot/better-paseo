import { useMemo } from "react";
import type { PaseoApi } from "@getpaseo/client";
import * as pluginClient from "@getpaseo/plugin/client";
import type { TaskHost } from "../model";
import { markRemoteTasksApi, routeAgentsApi, useHostsTasks, type TasksHandle, type TasksOptions } from "../data";
import { mergeHosts, ownerOf, type HostPart } from "../data/all-hosts";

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

/**
 * Each host's borrowed API, kept while its connection holds: a host that went
 * offline keeps its last API, so its store keeps its last cards. A reconnect
 * hands out a new API, and with it a new store.
 */
const borrowed = new Map<string, PaseoApi>();

function borrow(serverId: string, online: boolean): PaseoApi | undefined {
  const get = hostsApi.getPaseoClient;
  if (online && get) {
    try {
      const api = get(serverId);
      if (borrowed.get(serverId) !== api) {
        markRemoteTasksApi(api);
        borrowed.set(serverId, api);
      }
      return api;
    } catch {
      // Not connected after all: the last API, if any.
    }
  }
  return borrowed.get(serverId);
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
}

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
  const othersKey = JSON.stringify(others.map((host) => [host.serverId, host.label, host.status === "online"]));
  const remotes = useMemo<Remote[]>(() => {
    if (!on || !canShowAllHosts()) return [];
    const out: Remote[] = [];
    for (const host of others) {
      const online = host.status === "online";
      const api = borrow(host.serverId, online);
      if (api) out.push({ host: hostObject(host.serverId, host.label || host.serverId, false, online), api });
    }
    return out;
  }, [on, othersKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const apis = useMemo(() => remotes.map((remote) => remote.api), [remotes]);
  const remoteTasks = useHostsTasks(apis, options, beforeRelease);
  const ownHost = hostObject(own.id, own.label, true, true);
  const parts = useMemo<HostPart[] | null>(
    () => (remotes.length === 0 || remoteTasks.length !== remotes.length ? null : [
      { host: ownHost, tasks },
      ...remotes.map((remote, index) => ({ host: remote.host, tasks: remoteTasks[index]! })),
    ]),
    [ownHost, tasks, remotes, remoteTasks],
  );
  // Agent handles follow the newest parts: an action on a card reaches the host the card came from.
  const route = useMemo(() => ({ parts: null as HostPart[] | null }), []);
  route.parts = parts;
  const routed = useMemo(() => {
    if (remotes.length === 0) return paseo;
    return routeAgentsApi(paseo, (agentId) => {
      const current = route.parts;
      if (!current) return undefined;
      const owner = ownerOf(current, agentId);
      if (!owner || owner.host.local) return undefined;
      return remotes.find((remote) => remote.host.id === owner.host.id)?.api;
    });
  }, [paseo, remotes, route]);
  const merged = useMemo(() => (parts ? mergeHosts(parts) : tasks), [parts, tasks]);
  return { tasks: merged, paseo: routed, merged: parts !== null, hosts: others };
}
