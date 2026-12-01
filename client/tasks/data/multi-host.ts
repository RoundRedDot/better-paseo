/**
 * One Tasks board over several hosts.
 *
 * Each online host keeps its own `TaskStore` (subscriptions, caches, live
 * updates); this merges their snapshots into the single `TasksHandle` the
 * board draws. Cards keep the host they came from (`hostId`, `hostLabel`), so
 * the host filter can narrow the merged lanes and a later action can route
 * back to the daemon that owns the agent.
 *
 * Progressive: the merged board is `ready` once the local host is, rather
 * than waiting for the slowest remote; `error` is null while any host still
 * answers.
 */
import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import { getPaseoClient, useHosts, type PluginHostSummary } from "@getpaseo/plugin/client";
import { LANE_ORDER, workspaceKey, type LaneId, type LaneModel, type TaskCard, type TaskLabel } from "../model";
import {
  getRemoteStore,
  getStore,
  laneCompare,
  type TasksHandle,
  type TasksOptions,
  type TasksRefreshResult,
  type TaskStore,
  type WorkspaceOption,
} from "./index";

export interface HostTarget {
  serverId: string;
  label: string;
}

/** Where the merged handle sends a call: every host's store, so one call site serves the board. */
export interface MultiHostControls {
  refresh(): Promise<TasksRefreshResult>;
  loadMoreDone(): void;
  resolveParent(agentId: string, hostId?: string): void;
  refreshParent(agentId: string, hostId?: string): Promise<boolean | null>;
  refreshReads(): void;
  refreshUnreads(): void;
  /** `hostId` names the daemon that owns the project; without one, every host is asked. */
  requestProjectIcon(projectId: string, hostId?: string): void;
}

/** The local host's label until `useHosts` names it. */
export const DEFAULT_LOCAL_LABEL = "This host";

/**
 * The hosts a multi-host board reads: every online host, the local one first,
 * and the local host even when `useHosts` does not know it yet. A non-empty
 * `selectedHostIds` narrows the list; an unknown id selects nothing.
 */
export function multiHostTargets(
  hosts: readonly PluginHostSummary[] | null | undefined,
  currentHostId: string,
  selectedHostIds?: readonly string[],
): HostTarget[] {
  const online = (hosts ?? []).filter((host) => host.status === "online");
  const local = (hosts ?? []).find((host) => host.serverId === currentHostId);
  const targets: HostTarget[] = [{ serverId: currentHostId, label: local?.label ?? DEFAULT_LOCAL_LABEL }];
  for (const host of online) {
    if (host.serverId === currentHostId) continue;
    targets.push({ serverId: host.serverId, label: host.label });
  }
  const selected = selectedHostIds && selectedHostIds.length > 0 ? new Set(selectedHostIds) : null;
  return selected ? targets.filter((target) => selected.has(target.serverId)) : targets;
}

export interface MergeInput {
  host: HostTarget;
  snapshot: TasksHandle;
}

/** The same card object tagged the same way, so a host's card keeps its identity while the board lives. */
const taggedCards = new WeakMap<TaskCard, Map<string, TaskCard>>();

function tagCard(card: TaskCard, host: HostTarget): TaskCard {
  let byHost = taggedCards.get(card);
  if (!byHost) {
    byHost = new Map();
    taggedCards.set(card, byHost);
  }
  const key = `${host.serverId}\u0000${host.label}`;
  let tagged = byHost.get(key);
  if (!tagged) {
    tagged = { ...card, hostId: host.serverId, hostLabel: host.label };
    byHost.set(key, tagged);
  }
  return tagged;
}

/** One host's workspaces, tagged so two hosts with the same workspace id stay apart. */
export type HostWorkspaceOption = WorkspaceOption & { hostId: string };

interface MergeCache {
  inputs: readonly MergeInput[];
  localId: string;
  controls: MultiHostControls;
  handle: TasksHandle;
}

let mergeCache: MergeCache | null = null;

function sameInputs(left: readonly MergeInput[], right: readonly MergeInput[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((input, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      input.snapshot === other.snapshot &&
      input.host.serverId === other.host.serverId &&
      input.host.label === other.host.label
    );
  });
}

/**
 * The hosts' snapshots as one board. Memoized: the same per-host snapshots
 * (and controls) give the same handle, so `useSyncExternalStore` sees no
 * change while a host streams.
 *
 * `ready` follows the local host, so a slow remote does not hold the board
 * back; `error` appears only once every host has failed.
 */
export function mergeTasksSnapshots(
  inputs: readonly MergeInput[],
  localId: string,
  controls: MultiHostControls,
): TasksHandle {
  if (mergeCache && mergeCache.localId === localId && mergeCache.controls === controls && sameInputs(mergeCache.inputs, inputs)) {
    return mergeCache.handle;
  }

  const lanes = {} as Record<LaneId, LaneModel>;
  const byId = new Map<string, TaskCard>();
  for (const lane of LANE_ORDER) {
    const cards: TaskCard[] = [];
    let hasMore = false;
    let loading = false;
    let initialLoading = false;
    for (const { host, snapshot } of inputs) {
      const model = snapshot.lanes[lane];
      for (const card of model.cards) cards.push(tagCard(card, host));
      hasMore = hasMore || model.hasMore;
      loading = loading || model.loading;
      initialLoading = initialLoading || model.initialLoading === true;
    }
    cards.sort(laneCompare(lane));
    lanes[lane] = { id: lane, cards, hasMore, loading, initialLoading };
  }
  // First host wins an id collision: the local host is first, so a remote
  // agent named like a local one never replaces the local card.
  for (const lane of LANE_ORDER) for (const card of lanes[lane].cards) if (!byId.has(card.id)) byId.set(card.id, card);

  const workspaces: HostWorkspaceOption[] = [];
  const seenWorkspaces = new Set<string>();
  const providers = new Map<string, string>();
  const labels = new Map<string, TaskLabel>();
  for (const { host, snapshot } of inputs) {
    for (const workspace of snapshot.workspaces) {
      const key = `${host.serverId}\u0000${workspace.id}`;
      if (seenWorkspaces.has(key)) continue;
      seenWorkspaces.add(key);
      workspaces.push({ ...workspace, id: workspaceKey(host.serverId, workspace.id), hostId: host.serverId });
    }
    for (const provider of snapshot.providers) if (!providers.has(provider.id)) providers.set(provider.id, provider.label);
    for (const label of snapshot.labels) if (!labels.has(label.name)) labels.set(label.name, label);
  }

  const local = inputs.find((input) => input.host.serverId === localId);
  const failed = inputs.filter((input) => input.snapshot.error !== null);
  const error =
    inputs.length > 0 && failed.length === inputs.length
      ? failed.map((input) => input.snapshot.error).join("; ")
      : null;

  const handle: TasksHandle = {
    lanes,
    counts: {
      needsInput: lanes.needs_input.cards.length,
      running: lanes.running.cards.length,
      review: lanes.review.cards.length,
      done: lanes.done.cards.length,
      archived: lanes.archived.cards.length,
    },
    byId,
    workspaces,
    providers: [...providers].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    labels: [...labels.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ready: local ? local.snapshot.ready : inputs.some((input) => input.snapshot.ready),
    error,
    refresh: controls.refresh,
    loadMoreDone: controls.loadMoreDone,
    resolveParent: controls.resolveParent,
    refreshParent: controls.refreshParent,
    refreshReads: controls.refreshReads,
    refreshUnreads: controls.refreshUnreads,
    requestProjectIcon: controls.requestProjectIcon,
  };
  mergeCache = { inputs: [...inputs], localId, controls, handle };
  return handle;
}

/** One host's store, when the caller knows the daemon that owns the id. */
function storeForHost(stores: readonly { host: HostTarget; store: TaskStore }[], hostId?: string): TaskStore | null {
  if (!hostId) return null;
  return stores.find((entry) => entry.host.serverId === hostId)?.store ?? null;
}

/** The store a card belongs to; every store is asked, so a call after a relayout still finds it. */
function storeOfCard(stores: readonly { store: TaskStore }[], options: TasksOptions, agentId: string): TaskStore | null {
  for (const { store } of stores) if (store.getSnapshot(options).byId.has(agentId)) return store;
  return null;
}

/**
 * The board over every online host (`useHosts`) plus the local one, narrowed
 * by `selectedHostIds`. Each host keeps its own store and subscriptions.
 */
export function useMultiHostTasks(
  paseo: PaseoApi,
  currentHostId: string,
  options: TasksOptions,
  selectedHostIds?: readonly string[],
  beforeRelease?: (paseo: PaseoApi) => void,
): TasksHandle {
  const hosts = useHosts();
  // A caller passing an inline array must not re-subscribe every render.
  const selectionKey = selectedHostIds?.join("\u0000") ?? "";
  const hostKey = (hosts ?? []).map((host) => `${host.serverId}:${host.status}:${host.label}`).join("|");
  const targets = useMemo(
    () => multiHostTargets(hosts, currentHostId, selectedHostIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hostKey, currentHostId, selectionKey],
  );
  const clients = useMemo(() => {
    const out: Array<{ host: HostTarget; client: PaseoApi }> = [];
    for (const host of targets) {
      if (host.serverId === currentHostId) {
        out.push({ host, client: paseo });
        continue;
      }
      // The host list may be a moment stale: a client that cannot be borrowed
      // is left out of this board, never replaced by another host's.
      try {
        out.push({ host, client: getPaseoClient(host.serverId) });
      } catch {
        // Back on the next host-list change, when `targets` is rebuilt.
      }
    }
    return out;
  }, [targets, currentHostId, paseo]);
  const stores = useMemo(
    () => clients.map(({ host, client }) => ({ host, client, store: host.serverId === currentHostId ? getStore(client) : getRemoteStore(client) })),
    [clients, currentHostId],
  );

  const archived = options.includeDone && options.includeArchived === true;
  useLayoutEffect(() => {
    for (const { store } of stores) store.setArchivedLane(archived);
  }, [stores, archived]);
  // Before the subscription, as `useTasks` does: a first board reads its done
  // list once, and a window switch on any host scans its history again.
  const windowOwner = useMemo(() => ({}), [stores]);
  useLayoutEffect(() => {
    for (const { store } of stores) store.setHistoryWindow(windowOwner, options.includeDone ? options.doneWindow : undefined);
    return () => {
      for (const { store } of stores) store.setHistoryWindow(windowOwner, undefined);
    };
  }, [stores, windowOwner, options.doneWindow, options.includeDone]);

  const includeDone = options.includeDone;
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const releases = stores.map(({ store }) => store.subscribe(listener, { board: true, done: includeDone, historyScan: "board" }));
      return () => {
        // The linger is this installation's: taking it on a borrowed client
        // would open a plugin-enabled store for a daemon it does not serve.
        beforeRelease?.(paseo);
        for (const release of releases) release();
      };
    },
    [stores, includeDone, beforeRelease, paseo],
  );

  const controls = useMemo<MultiHostControls>(() => ({
    async refresh() {
      const results = await Promise.all(stores.map(({ store }) => store.refresh()));
      if (results.includes("failed")) return "failed";
      if (results.includes("superseded")) return "superseded";
      return "done";
    },
    loadMoreDone() {
      for (const { store } of stores) {
        if (store.getSnapshot(options).lanes.done.hasMore) store.loadMoreDone(options.doneWindow);
      }
    },
    resolveParent(agentId, hostId) {
      // An owner miss is not another host's permission: a disconnected daemon's
      // same-id parent must stay unread until that daemon is back.
      if (hostId) {
        storeForHost(stores, hostId)?.resolveParent(agentId);
        return;
      }
      const store = storeOfCard(stores, options, agentId);
      if (store) store.resolveParent(agentId);
      else for (const entry of stores) entry.store.resolveParent(agentId);
    },
    async refreshParent(agentId, hostId) {
      if (hostId) return storeForHost(stores, hostId)?.refreshParent(agentId) ?? null;
      const store = storeOfCard(stores, options, agentId);
      if (store) return store.refreshParent(agentId);
      const results = await Promise.all(stores.map((entry) => entry.store.refreshParent(agentId)));
      return results.find((result) => result !== null) ?? null;
    },
    refreshReads() {
      for (const { store } of stores) store.refreshReads();
    },
    refreshUnreads() {
      for (const { store } of stores) store.refreshUnreads();
    },
    requestProjectIcon(projectId, hostId) {
      // The project belongs to one daemon: an owner miss is not another
      // host's permission, so a disconnected host fetches nothing here.
      if (hostId) {
        storeForHost(stores, hostId)?.requestProjectIcon(projectId);
        return;
      }
      for (const { store } of stores) store.requestProjectIcon(projectId);
    },
  }), [stores, options.doneWindow, options.includeDone, options.includeArchived]);

  const getSnapshot = useMemo(
    () => () =>
      mergeTasksSnapshots(
        stores.map(({ host, store }) => ({ host, snapshot: store.getSnapshot(options) })),
        currentHostId,
        controls,
      ),
    // `options` is read whole, so its fields are the dependencies a new object would change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stores, currentHostId, controls, options.doneWindow, options.includeDone, options.includeArchived],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
