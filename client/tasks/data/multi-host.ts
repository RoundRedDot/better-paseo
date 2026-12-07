import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import * as pluginClient from "@getpaseo/plugin/client";
import type { PluginHostSummary } from "@getpaseo/plugin/client";
import { LANE_ORDER, type BoardCounts, type LaneId, type LaneModel, type TaskCard, type TaskLabel } from "../model";
import { qualifyHostKey, splitHostKey } from "../host-keys";
import {
  getTaskStore,
  laneCompare,
  useTaskCounts,
  useTasks,
  type CountScope,
  type SidebarCounts,
  type TaskStore,
  type TasksHandle,
  type TasksOptions,
  type TasksRefreshResult,
  type WorkspaceOption,
} from "./index";

export type HostSummary = PluginHostSummary;

export interface AvailableHosts {
  /** All known app hosts, including offline hosts, with the current host guaranteed present. */
  hosts: readonly HostSummary[];
  /** True when the host app exposes both `useHosts()` and `getPaseoClient(serverId)`. */
  supported: boolean;
}

export interface OnlineHostTarget {
  host: HostSummary;
  api: PaseoApi;
  own: boolean;
}

export interface HostSnapshotEntry {
  hostId: string;
  hostLabel: string;
  own: boolean;
  snapshot: TasksHandle;
}

function safeClientFn<T>(key: "useHosts" | "getPaseoClient"): T | null {
  try {
    const value = (pluginClient as Record<string, unknown>)[key];
    return typeof value === "function" ? (value as T) : null;
  } catch {
    return null;
  }
}

function readUseHosts(): (() => PluginHostSummary[]) | null {
  return safeClientFn<() => PluginHostSummary[]>("useHosts");
}

function readGetPaseoClient(): ((serverId: string) => PaseoApi) | null {
  return safeClientFn<(serverId: string) => PaseoApi>("getPaseoClient");
}

function validHostList(value: unknown): readonly HostSummary[] | null {
  if (!Array.isArray(value)) return null;
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const candidate = entry as { serverId?: unknown; label?: unknown; status?: unknown };
    if (typeof candidate.serverId !== "string" || typeof candidate.label !== "string" || typeof candidate.status !== "string") {
      return null;
    }
  }
  return value as readonly HostSummary[];
}

function normalizeHosts(raw: readonly HostSummary[], current: { id: string; label: string }): readonly HostSummary[] {
  let hasCurrent = false;
  const out: HostSummary[] = [];
  for (const host of raw) {
    const label = host.label.trim() || (host.serverId === current.id ? current.label : host.serverId);
    if (host.serverId === current.id) hasCurrent = true;
    out.push(label === host.label ? host : { ...host, label });
  }
  if (!hasCurrent) out.unshift({ serverId: current.id, label: current.label || current.id, status: "online" });
  return out;
}

/**
 * Reads all hosts known to the Paseo app. On older hosts without `useHosts` or
 * `getPaseoClient` (or under non-array test/Hermes stubs), falls back to the
 * single active host with `supported: false`.
 */
export function useAvailableHosts(current: { id: string; label: string }): AvailableHosts {
  const useHostsHook = readUseHosts();
  const getClientFn = readGetPaseoClient();
  const raw = useHostsHook && getClientFn ? useHostsHook() : null;
  const valid = validHostList(raw);
  const key = valid ? JSON.stringify(valid.map((host) => [host.serverId, host.label, host.status])) : "";
  return useMemo(() => {
    if (!valid) {
      return {
        hosts: [{ serverId: current.id, label: current.label || current.id, status: "online" }],
        supported: false,
      };
    }
    return { hosts: normalizeHosts(valid, current), supported: true };
  }, [key, current.id, current.label]); // eslint-disable-line react-hooks/exhaustive-deps
}

function isUsablePaseoApi(value: unknown): value is PaseoApi {
  if (!value || typeof value !== "object") return false;
  const agents = (value as { agents?: unknown }).agents;
  return Boolean(agents && typeof (agents as { list?: unknown }).list === "function");
}

/** Safely borrows another online host's `PaseoApi` from the app connection pool. */
export function tryGetHostClient(
  serverId: string,
  ownHostId: string,
  ownPaseo: PaseoApi,
  borrow?: (id: string) => PaseoApi,
): PaseoApi | null {
  if (serverId === ownHostId) return ownPaseo;
  const resolve = borrow ?? readGetPaseoClient();
  if (typeof resolve !== "function") return null;
  try {
    const api = resolve(serverId);
    return isUsablePaseoApi(api) ? api : null;
  } catch {
    return null;
  }
}

const NO_OFFLINE_HOSTS: readonly HostSummary[] = [];

/** Resolves online host targets and records any non-online hosts for UI status hints. */
export function resolveHostTargets(
  hosts: readonly HostSummary[],
  ownHostId: string,
  ownPaseo: PaseoApi,
  borrow?: (id: string) => PaseoApi,
): { online: OnlineHostTarget[]; offline: readonly HostSummary[]; apiByHost: ReadonlyMap<string, PaseoApi> } {
  const online: OnlineHostTarget[] = [];
  const offline: HostSummary[] = [];
  const apiByHost = new Map<string, PaseoApi>();
  for (const host of hosts) {
    if (host.serverId === ownHostId) {
      online.push({ host, api: ownPaseo, own: true });
      apiByHost.set(host.serverId, ownPaseo);
      continue;
    }
    if (host.status !== "online") {
      offline.push(host);
      continue;
    }
    const api = tryGetHostClient(host.serverId, ownHostId, ownPaseo, borrow);
    if (!api) {
      offline.push(host);
      continue;
    }
    online.push({ host, api, own: false });
    apiByHost.set(host.serverId, api);
  }
  if (!apiByHost.has(ownHostId)) {
    const own = hosts.find((host) => host.serverId === ownHostId) ?? { serverId: ownHostId, label: ownHostId, status: "online" as const };
    online.unshift({ host: own, api: ownPaseo, own: true });
    apiByHost.set(ownHostId, ownPaseo);
  }
  return { online, offline, apiByHost };
}

// Keep qualified cards referentially stable while the source card and host label stay the same.
const qualifiedCards = new WeakMap<TaskCard, { hostId: string; hostLabel: string; card: TaskCard }>();

export function qualifyCardForHost(card: TaskCard, hostId: string, hostLabel: string): TaskCard {
  const cached = qualifiedCards.get(card);
  if (cached && cached.hostId === hostId && cached.hostLabel === hostLabel) return cached.card;
  const rawId = card.rawId ?? card.id;
  const location = card.location;
  const rawProjectId = location.projectId;
  const qualified: TaskCard = {
    ...card,
    id: qualifyHostKey(hostId, rawId),
    rawId,
    hostId,
    hostLabel,
    location: {
      ...location,
      workspaceId: location.workspaceId ? qualifyHostKey(hostId, location.workspaceId) : null,
      projectId: rawProjectId ? qualifyHostKey(hostId, rawProjectId) : null,
      // Preserve the daemon-local project key so generated avatar colours match Paseo's sidebar.
      projectKey: location.projectKey ?? (rawProjectId ? JSON.stringify([hostId, rawProjectId]) : null),
    },
    parent: card.parent ? { ...card.parent, id: qualifyHostKey(hostId, card.parent.id) } : null,
    children: card.children.length
      ? card.children.map((child) => ({ ...child, id: qualifyHostKey(hostId, child.id) }))
      : card.children,
  };
  qualifiedCards.set(card, { hostId, hostLabel, card: qualified });
  return qualified;
}

const qualifiedWorkspaces = new WeakMap<WorkspaceOption, { hostId: string; hostLabel: string; option: WorkspaceOption }>();

export function qualifyWorkspaceForHost(workspace: WorkspaceOption, hostId: string, hostLabel: string): WorkspaceOption {
  const cached = qualifiedWorkspaces.get(workspace);
  if (cached && cached.hostId === hostId && cached.hostLabel === hostLabel) return cached.option;
  const option: WorkspaceOption = {
    ...workspace,
    id: qualifyHostKey(hostId, workspace.id),
    projectId: workspace.projectId ? qualifyHostKey(hostId, workspace.projectId) : "",
    projectKey: workspace.projectKey ?? (workspace.projectId ? JSON.stringify([hostId, workspace.projectId]) : null),
    hostId,
    hostLabel,
  };
  qualifiedWorkspaces.set(workspace, { hostId, hostLabel, option });
  return option;
}

function mergeRefreshResults(results: readonly TasksRefreshResult[]): TasksRefreshResult {
  if (results.includes("failed")) return "failed";
  if (results.length > 0 && results.every((result) => result === "superseded")) return "superseded";
  return "done";
}

/** Pure merger of per-host `TasksHandle` snapshots into one cross-host `TasksHandle`. */
export function mergeHostSnapshots(entries: readonly HostSnapshotEntry[]): TasksHandle {
  const lanes = {} as Record<LaneId, LaneModel>;
  const byId = new Map<string, TaskCard>();
  const byHost = new Map<string, HostSnapshotEntry>();
  for (const entry of entries) byHost.set(entry.hostId, entry);

  for (const laneId of LANE_ORDER) {
    const cards: TaskCard[] = [];
    let hasMore = false;
    let loading = false;
    let initialLoadingCount = 0;
    let initialLoadingPresent = false;
    for (const entry of entries) {
      const lane = entry.snapshot.lanes[laneId];
      if (lane.hasMore) hasMore = true;
      if (lane.loading) loading = true;
      if (lane.initialLoading !== undefined) {
        initialLoadingPresent = true;
        if (lane.initialLoading) initialLoadingCount += 1;
      }
      for (const card of lane.cards) {
        const qualified = qualifyCardForHost(card, entry.hostId, entry.hostLabel);
        cards.push(qualified);
      }
    }
    cards.sort(laneCompare(laneId));
    lanes[laneId] = {
      id: laneId,
      cards,
      hasMore,
      loading,
      ...(initialLoadingPresent ? { initialLoading: entries.length > 0 && initialLoadingCount === entries.length } : null),
    };
  }

  for (const entry of entries) {
    for (const card of entry.snapshot.byId.values()) {
      const qualified = qualifyCardForHost(card, entry.hostId, entry.hostLabel);
      byId.set(qualified.id, qualified);
    }
  }

  const counts: BoardCounts = {
    needsInput: lanes.needs_input.cards.length,
    running: lanes.running.cards.length,
    review: lanes.review.cards.length,
    done: lanes.done.cards.length,
    archived: lanes.archived.cards.length,
  };

  const workspaces: WorkspaceOption[] = [];
  const providerMap = new Map<string, { id: string; label: string }>();
  const labelMap = new Map<string, TaskLabel>();
  const errors: string[] = [];
  const historyErrors: string[] = [];
  let ready = false;
  let historyBlocked = false;

  for (const entry of entries) {
    const snapshot = entry.snapshot;
    if (snapshot.ready) ready = true;
    if (snapshot.historyBlocked) historyBlocked = true;
    if (snapshot.error) {
      const message = entries.length > 1 ? `${entry.hostLabel}: ${snapshot.error}` : snapshot.error;
      if (!errors.includes(message)) errors.push(message);
    }
    if (snapshot.historyError) {
      const message = entries.length > 1 ? `${entry.hostLabel}: ${snapshot.historyError}` : snapshot.historyError;
      if (!historyErrors.includes(message)) historyErrors.push(message);
    }
    for (const workspace of snapshot.workspaces) {
      workspaces.push(qualifyWorkspaceForHost(workspace, entry.hostId, entry.hostLabel));
    }
    for (const provider of snapshot.providers) {
      if (!providerMap.has(provider.id)) providerMap.set(provider.id, provider);
    }
    for (const label of snapshot.labels) {
      const existing = labelMap.get(label.name);
      if (!existing || (!existing.color && label.color)) labelMap.set(label.name, label);
    }
  }

  const ownEntry = entries.find((entry) => entry.own);

  return {
    lanes,
    counts,
    byId,
    workspaces,
    providers: [...providerMap.values()],
    labels: [...labelMap.values()],
    ready,
    error: errors.length ? errors.join("; ") : null,
    historyBlocked,
    historyError: historyErrors.length ? historyErrors.join("; ") : null,
    clearHistoryError() {
      for (const entry of entries) entry.snapshot.clearHistoryError?.();
    },
    loadMoreSearch(current: () => boolean) {
      for (const entry of entries) entry.snapshot.loadMoreSearch?.(current);
    },
    beginHistorySearch(owner: object) {
      for (const entry of entries) entry.snapshot.beginHistorySearch?.(owner);
    },
    endHistorySearch(owner: object) {
      for (const entry of entries) entry.snapshot.endHistorySearch?.(owner);
    },
    refresh() {
      return Promise.all(entries.map((entry) => entry.snapshot.refresh())).then(mergeRefreshResults);
    },
    loadMoreDone() {
      for (const entry of entries) {
        if (entry.snapshot.lanes.done.hasMore || entry.snapshot.lanes.archived.hasMore) {
          entry.snapshot.loadMoreDone();
        }
      }
    },
    resolveParent(qualifiedId: string) {
      const parsed = splitHostKey(qualifiedId);
      if (!parsed) {
        ownEntry?.snapshot.resolveParent(qualifiedId);
        return;
      }
      byHost.get(parsed.hostId)?.snapshot.resolveParent(parsed.rawId);
    },
    refreshParent(qualifiedId: string) {
      const parsed = splitHostKey(qualifiedId);
      if (!parsed) return ownEntry ? ownEntry.snapshot.refreshParent(qualifiedId) : Promise.resolve(null);
      const entry = byHost.get(parsed.hostId);
      return entry ? entry.snapshot.refreshParent(parsed.rawId) : Promise.resolve(null);
    },
    refreshReads() {
      ownEntry?.snapshot.refreshReads();
    },
    refreshUnreads() {
      ownEntry?.snapshot.refreshUnreads();
    },
    requestProjectIcon(qualifiedProjectId: string) {
      const parsed = splitHostKey(qualifiedProjectId);
      if (!parsed) {
        ownEntry?.snapshot.requestProjectIcon(qualifiedProjectId);
        return;
      }
      byHost.get(parsed.hostId)?.snapshot.requestProjectIcon(parsed.rawId);
    },
  };
}

/** Builds a daemon-local `CountScope` for one host from an aggregated board's `CountScope`. */
export function scopeForHost(
  scope: CountScope | undefined,
  hostId: string,
  hostLabel: string,
): { excluded: boolean; scope?: CountScope } {
  if (!scope) return { excluded: false, scope: undefined };
  const hostIds = scope.filters.hostIds;
  if (hostIds && hostIds.length > 0 && !hostIds.includes(hostId)) {
    return { excluded: true };
  }
  const selectedWorkspaces = scope.filters.workspaceIds;
  let hostWorkspaces: string[] = [];
  if (selectedWorkspaces.length > 0) {
    for (const id of selectedWorkspaces) {
      const parsed = splitHostKey(id);
      if (parsed) {
        if (parsed.hostId === hostId) hostWorkspaces.push(parsed.rawId);
      } else {
        hostWorkspaces.push(id);
      }
    }
    if (hostWorkspaces.length === 0) return { excluded: true };
  }
  const readMessage = scope.firstMessage;
  return {
    excluded: false,
    scope: {
      home: scope.home,
      filters: {
        ...scope.filters,
        hostIds: [],
        workspaceIds: hostWorkspaces,
      },
      firstMessage: readMessage ? (card) => readMessage(qualifyCardForHost(card, hostId, hostLabel)) : undefined,
    },
  };
}

export interface HostCountsEntry {
  hostId: string;
  hostLabel: string;
  counts: SidebarCounts;
  /** True when host or workspace filters hid every active card of this host. */
  allHidden?: boolean;
}

/** Merges sidebar counts across online hosts into one `SidebarCounts` summary. */
export function mergeHostCounts(entries: readonly HostCountsEntry[]): SidebarCounts {
  let needsInput = 0;
  let running = 0;
  let review = 0;
  let ready = false;
  const hidden: TaskCard[] = [];
  const questions: TaskCard[] = [];
  for (const entry of entries) {
    const value = entry.counts;
    if (value.ready) ready = true;
    if (!entry.allHidden) {
      needsInput += value.needsInput;
      running += value.running;
      review += value.review;
      for (const card of value.questions ?? []) questions.push(qualifyCardForHost(card, entry.hostId, entry.hostLabel));
    }
    for (const card of value.hidden ?? []) hidden.push(qualifyCardForHost(card, entry.hostId, entry.hostLabel));
  }
  return {
    needsInput,
    running,
    review,
    ready,
    ...(hidden.length ? { hidden } : null),
    ...(questions.length ? { questions } : null),
  };
}

function sameSidebarCounts(left: SidebarCounts | null, right: SidebarCounts): boolean {
  if (!left) return false;
  if (left.ready !== right.ready || left.needsInput !== right.needsInput || left.running !== right.running || left.review !== right.review) return false;
  const lh = left.hidden ?? [];
  const rh = right.hidden ?? [];
  if (lh.length !== rh.length || lh.some((card, index) => card !== rh[index])) return false;
  const lq = left.questions ?? [];
  const rq = right.questions ?? [];
  if (lq.length !== rq.length || lq.some((card, index) => card !== rq[index])) return false;
  return true;
}

export interface MultiHostTasksResult {
  tasks: TasksHandle;
  /** All known app hosts (including offline). */
  hosts: readonly HostSummary[];
  /** Non-online hosts while aggregating all hosts. */
  offlineHosts: readonly HostSummary[];
  /** True when the host app supports cross-host client borrowing. */
  multiHostSupported: boolean;
  /** True when the board is actively aggregating across hosts (`allHosts && multiHostSupported && hosts.length > 1`). */
  aggregating: boolean;
  /** Map of online `hostId` -> `PaseoApi`, for actions, details and search. */
  apiByHost: ReadonlyMap<string, PaseoApi>;
  /** Synchronously switch the archived lane across every active host store. */
  setArchivedLane(on: boolean): void;
}

/**
 * Board tasks hook that supports both single-host (active host only) and
 * multi-host ("all" scope) aggregation over Paseo's `useHosts()` +
 * `getPaseoClient(serverId)`.
 */
export function useMultiHostTasks(input: {
  ownHost: { id: string; label: string };
  ownPaseo: PaseoApi;
  allHosts: boolean;
  options: TasksOptions;
  beforeRelease?: (paseo: PaseoApi) => void;
  borrowClient?: (serverId: string) => PaseoApi;
}): MultiHostTasksResult {
  const { ownHost, ownPaseo, allHosts, options, beforeRelease, borrowClient } = input;
  const available = useAvailableHosts(ownHost);
  const aggregating = allHosts && available.supported && available.hosts.length > 1;
  // Bump when a remote host connection changes so borrowed clients are reacquired cleanly.
  const [retryTick, setRetryTick] = useState(0);
  const hostsSignature = available.hosts.map((host) => `${host.serverId}:${host.status}:${host.label}`).join("|");

  const resolved = useMemo(() => {
    if (!aggregating) {
      const single = new Map<string, PaseoApi>([[ownHost.id, ownPaseo]]);
      return {
        online: [{ host: { serverId: ownHost.id, label: ownHost.label, status: "online" as const }, api: ownPaseo, own: true }],
        offline: [] as HostSummary[],
        apiByHost: single as ReadonlyMap<string, PaseoApi>,
      };
    }
    return resolveHostTargets(available.hosts, ownHost.id, ownPaseo, borrowClient);
  }, [aggregating, available.hosts, ownHost.id, ownHost.label, ownPaseo, borrowClient, hostsSignature, retryTick]);

  // If a remote host just came online but borrowing threw transiently, retry once shortly after.
  useEffect(() => {
    if (!aggregating) return;
    const onlineButMissing = resolved.offline.some((host) => host.status === "online");
    if (!onlineButMissing) return;
    const timer = setTimeout(() => setRetryTick((value) => value + 1), 1_000);
    return () => clearTimeout(timer);
  }, [aggregating, resolved.offline]);

  const targets = useMemo(
    () =>
      resolved.online.map((target) => ({
        ...target,
        store: getTaskStore(target.api, { useServerRpc: target.own }),
      })),
    [resolved.online],
  );

  // Always call `useTasks` unconditionally when single-host; in multi-host mode,
  // drive all host stores through one aggregated external-store subscription so
  // React hook counts never vary with the number of hosts.
  const singleTasks = useTasks(ownPaseo, options, beforeRelease);

  const archived = options.includeDone && options.includeArchived === true;
  const windowOwner = useMemo(() => ({}), []);
  useLayoutEffect(() => {
    if (!aggregating) return;
    for (const target of targets) {
      if (target.own) continue;
      target.store.setHistoryWindow(windowOwner, options.includeDone ? options.doneWindow : undefined);
    }
    return () => {
      for (const target of targets) {
        if (target.own) continue;
        target.store.setHistoryWindow(windowOwner, undefined);
      }
    };
  }, [aggregating, targets, windowOwner, options.doneWindow, options.includeDone]);

  useLayoutEffect(() => {
    if (!aggregating) return;
    for (const target of targets) {
      if (target.own) continue;
      target.store.setArchivedLane(archived);
    }
  }, [aggregating, targets, archived]);

  const subscribe = useMemo(() => {
    if (!aggregating) return () => () => {};
    return (listener: () => void) => {
      const releases = targets
        .filter((target) => !target.own)
        .map((target) => {
          const release = target.store.subscribe(listener, { board: true, done: options.includeDone, historyScan: "board" });
          return () => {
            beforeRelease?.(target.api);
            release();
          };
        });
      return () => {
        for (const release of releases) release();
      };
    };
  }, [aggregating, targets, options.includeDone, beforeRelease]);

  const cacheRef = useRef<{
    key: string;
    snapshots: TasksHandle[];
    merged: TasksHandle;
  } | null>(null);

  const getMergedSnapshot = useMemo(() => {
    if (!aggregating) return () => singleTasks;
    const targetKey = `${options.doneWindow}:${options.includeDone}:${options.includeArchived === true}:${targets.map((target) => `${target.host.serverId}=${target.host.label}`).join("|")}`;
    return () => {
      const snapshots = targets.map((target) => (target.own ? singleTasks : target.store.getSnapshot(options)));
      const cached = cacheRef.current;
      if (
        cached &&
        cached.key === targetKey &&
        cached.snapshots.length === snapshots.length &&
        cached.snapshots.every((snapshot, index) => snapshot === snapshots[index])
      ) {
        return cached.merged;
      }
      const merged = mergeHostSnapshots(
        targets.map((target, index) => ({
          hostId: target.host.serverId,
          hostLabel: target.host.label,
          own: target.own,
          snapshot: snapshots[index]!,
        })),
      );
      cacheRef.current = { key: targetKey, snapshots, merged };
      return merged;
    };
  }, [aggregating, singleTasks, targets, options.doneWindow, options.includeDone, options.includeArchived]);

  const mergedTasks = useSyncExternalStore(subscribe, getMergedSnapshot, getMergedSnapshot);

  const setArchivedLane = useMemo(
    () => (on: boolean) => {
      for (const target of targets) target.store.setArchivedLane(on);
    },
    [targets],
  );

  return {
    tasks: aggregating ? mergedTasks : singleTasks,
    hosts: available.hosts,
    offlineHosts: aggregating && resolved.offline.length ? resolved.offline : NO_OFFLINE_HOSTS,
    multiHostSupported: available.supported,
    aggregating,
    apiByHost: resolved.apiByHost,
    setArchivedLane,
  };
}

/**
 * Sidebar counts hook across either the active host or every online host.
 */
export function useMultiHostTaskCounts(input: {
  ownHost: { id: string; label: string };
  ownPaseo: PaseoApi;
  allHosts: boolean;
  review: boolean;
  scope?: CountScope;
  questions?: boolean;
  borrowClient?: (serverId: string) => PaseoApi;
}): { counts: SidebarCounts; apiByHost: ReadonlyMap<string, PaseoApi>; aggregating: boolean } {
  const { ownHost, ownPaseo, allHosts, review, scope, questions = false, borrowClient } = input;
  const available = useAvailableHosts(ownHost);
  const aggregating = allHosts && available.supported && available.hosts.length > 1;
  const hostsSignature = available.hosts.map((host) => `${host.serverId}:${host.status}:${host.label}`).join("|");

  const resolved = useMemo(() => {
    if (!aggregating) {
      return {
        online: [{ host: { serverId: ownHost.id, label: ownHost.label, status: "online" as const }, api: ownPaseo, own: true }],
        apiByHost: new Map<string, PaseoApi>([[ownHost.id, ownPaseo]]) as ReadonlyMap<string, PaseoApi>,
      };
    }
    return resolveHostTargets(available.hosts, ownHost.id, ownPaseo, borrowClient);
  }, [aggregating, available.hosts, ownHost.id, ownHost.label, ownPaseo, borrowClient, hostsSignature]);

  const targets = useMemo(
    () =>
      resolved.online.map((target) => ({
        ...target,
        store: getTaskStore(target.api, { useServerRpc: target.own }),
      })),
    [resolved.online],
  );

  const ownPerHost = useMemo(
    () => (aggregating ? scopeForHost(scope, ownHost.id, ownHost.label) : { excluded: false, scope }),
    [aggregating, scope, ownHost.id, ownHost.label],
  );

  // When host filters exclude the active host itself, read its unfiltered hidden
  // list via a sentinel scope so its active tasks still surface in HiddenCount.
  const ownScopeForHook = useMemo<CountScope | undefined>(() => {
    if (!aggregating) return scope;
    if (!ownPerHost.excluded) return ownPerHost.scope;
    return {
      home: scope?.home,
      filters: { ...scope!.filters, hostIds: [], workspaceIds: ["__excluded_host__"] },
    };
  }, [aggregating, scope, ownPerHost]);

  const ownCounts = useTaskCounts(ownPaseo, review, ownScopeForHook, questions);

  const subscribe = useMemo(() => {
    if (!aggregating) return () => () => {};
    return (listener: () => void) => {
      const releases = targets
        .filter((target) => !target.own)
        .map((target) => target.store.subscribe(listener, { board: false, done: false, attention: review }));
      return () => {
        for (const release of releases) release();
      };
    };
  }, [aggregating, targets, review]);

  const cacheRef = useRef<SidebarCounts | null>(null);
  const getSnapshot = useMemo(() => {
    if (!aggregating) return () => ownCounts;
    return () => {
      const entries: HostCountsEntry[] = targets.map((target) => {
        if (target.own) {
          return {
            hostId: target.host.serverId,
            hostLabel: target.host.label,
            counts: ownCounts,
            allHidden: ownPerHost.excluded,
          };
        }
        const perHost = scopeForHost(scope, target.host.serverId, target.host.label);
        const hostScope = perHost.excluded
          ? { home: scope?.home, filters: { ...scope!.filters, hostIds: [], workspaceIds: ["__excluded_host__"] } }
          : perHost.scope;
        const counts = questions ? target.store.getQuestionCounts(hostScope) : target.store.getCounts(hostScope);
        return {
          hostId: target.host.serverId,
          hostLabel: target.host.label,
          counts,
          allHidden: perHost.excluded,
        };
      });
      const next = mergeHostCounts(entries);
      if (sameSidebarCounts(cacheRef.current, next)) return cacheRef.current!;
      cacheRef.current = next;
      return next;
    };
  }, [aggregating, ownCounts, ownPerHost.excluded, targets, scope, questions]);

  const merged = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    counts: aggregating ? merged : ownCounts,
    apiByHost: resolved.apiByHost,
    aggregating,
  };
}
