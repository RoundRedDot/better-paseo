import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { tasksAvailabilityRpc, unavailableTask, type TaskAvailability, type TaskIssue, type TaskOperation } from "../../shared/task-availability";
import type { TasksHandle } from "./data";
import { LANE_ORDER, type TaskCard } from "./model";

const CHECKING = unavailableTask({ code: "checking", detail: null });
const UNREACHABLE = unavailableTask({ code: "host_unavailable", detail: null });
export const TASK_AVAILABILITY_REFRESH_MS = 30_000;
// The measured first batch held 50 cards; smaller boards avoid a full daemon scan.
export const TASK_AVAILABILITY_LIST_MIN = 50;

/** The card and menu share the same reason, including operation-specific failures. */
export function taskOperationIssue(card: TaskCard, operation: TaskOperation): TaskIssue | undefined {
  return card.availability?.blocked[operation];
}

const REMOTE_ISSUE: TaskIssue = { code: "unsupported", detail: null };

/**
 * A remote card's daemon-local writes go through this host's plugin RPC or
 * CLI, which cannot reach the other daemon. They are blocked here, without a
 * visible warning: the card still opens on its own host. Permission answers
 * are not blocked; those already use the owning host's client.
 */
const REMOTE_BLOCKED: TaskAvailability = {
  issue: null,
  blocked: { rename: REMOTE_ISSUE, autoTitle: REMOTE_ISSUE, unarchive: REMOTE_ISSUE, archive: REMOTE_ISSUE, read: REMOTE_ISSUE },
};

/** Unchanged cards retain their identity when a periodic check returns the same facts. */
export function withTaskAvailability(tasks: TasksHandle, states: ReadonlyMap<string, TaskAvailability>, cache: WeakMap<TaskCard, TaskCard>, hostId?: string): TasksHandle {
  const decorate = (card: TaskCard) => {
    if (hostId && card.hostId && card.hostId !== hostId) {
      const previous = cache.get(card);
      const next = previous?.availability === REMOTE_BLOCKED ? previous : { ...card, availability: REMOTE_BLOCKED };
      cache.set(card, next);
      return next;
    }
    const availability = states.get(card.id) ?? CHECKING;
    const previous = cache.get(card);
    const next = availability.issue === null && Object.keys(availability.blocked).length === 0 ? card : previous?.availability === availability ? previous : { ...card, availability };
    cache.set(card, next);
    return next;
  };
  const byId = new Map([...tasks.byId].map(([id, card]) => [id, decorate(card)]));
  const lanes = { ...tasks.lanes };
  for (const id of LANE_ORDER) lanes[id] = { ...lanes[id], cards: lanes[id].cards.map(decorate) };
  return { ...tasks, byId, lanes };
}

type AvailabilityEntries = ReadonlyMap<string, TaskAvailability>;
const NONE: AvailabilityEntries = new Map();

/**
 * The last availability each host reported, per client, so a board mounted
 * again shows it at once. A late answer lands in its own host's entries and
 * never in the selected host's.
 */
function createAvailabilityStore() {
  const hosts = new Map<string, AvailabilityEntries>();
  const successful = new Map<string, Set<string>>();
  const versions = new Map<string, Map<string, number>>();
  let clock = 0;
  const listeners = new Set<() => void>();
  return {
    get: (hostId: string) => hosts.get(hostId) ?? NONE,
    hasSuccess: (hostId: string, agentId: string) => successful.get(hostId)?.has(agentId) ?? false,
    stamp: () => clock,
    version(hostId: string, agentId: string) { return versions.get(hostId)?.get(agentId) ?? 0; },
    advance(hostId: string, agentId: string) {
      let host = versions.get(hostId);
      if (!host) versions.set(hostId, host = new Map());
      host.set(agentId, ++clock);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    apply(hostId: string, entries: Array<{ agentId: string; availability: TaskAvailability }>, success = true) {
      if (success && entries.length) {
        let ids = successful.get(hostId);
        if (!ids) successful.set(hostId, ids = new Set());
        for (const entry of entries) ids.add(entry.agentId);
      }
      const current = hosts.get(hostId) ?? NONE;
      let next: Map<string, TaskAvailability> | null = null;
      for (const entry of entries) {
        if (JSON.stringify(current.get(entry.agentId)) === JSON.stringify(entry.availability)) continue;
        next ??= new Map(current);
        next.set(entry.agentId, entry.availability);
      }
      if (!next) return;
      hosts.set(hostId, next);
      for (const listener of listeners) listener();
    },
  };
}

const stores = new WeakMap<PaseoApi, ReturnType<typeof createAvailabilityStore>>();

function availabilityStore(paseo: PaseoApi) {
  let store = stores.get(paseo);
  if (!store) stores.set(paseo, store = createAvailabilityStore());
  return store;
}

/** Only an open, visible board probes its host; no timer or filesystem work per card. */
export function useTaskAvailability(tasks: TasksHandle, visible: boolean, hostId: string) {
  const load = useRpc(tasksAvailabilityRpc);
  const latest = useRef(load);
  latest.current = load;
  const scope = useRef(hostId);
  scope.current = hostId;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const store = availabilityStore(usePaseo());
  const get = useCallback(() => store.get(hostId), [store, hostId]);
  const states = useSyncExternalStore(store.subscribe, get, get);
  const cache = useMemo(() => new WeakMap<TaskCard, TaskCard>(), []);
  const polling = useRef<{ update(key: string): void } | null>(null);
  // The probe reads this board's own daemon: only the cards it owns are batched.
  const localCards = new Map<string, TaskCard>();
  for (const lane of LANE_ORDER) for (const card of tasks.lanes[lane].cards) {
    if (!card.hostId || card.hostId === hostId) localCards.set(card.id, card);
  }
  for (const [id, card] of tasks.byId) {
    if ((!card.hostId || card.hostId === hostId) && !localCards.has(id)) localCards.set(id, card);
  }
  const localCardList = [...localCards.values()];
  const key = JSON.stringify(localCardList.map((card) => [card.id, card.location.cwd, card.location.workspaceId, card.provider, card.model, card.archived]));
  const apply = useCallback((entries: Array<{ agentId: string; availability: TaskAvailability }>, success = true) => store.apply(hostId, entries, success), [store, hostId]);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let generation = 0;
    let current = new Map<string, string>();
    let pending: Array<{ id: string; roundId: string | undefined; stamp: number; periodic: boolean }> = [];
    const inFlight = new Map<number, boolean>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let refreshDue = false;
    const enqueue = (ids: string[], roundId?: string, priority = false, periodic = false) => {
      const stamp = store.stamp();
      const entries = ids.map((id) => ({ id, roundId, stamp, periodic }));
      const index = priority ? pending.findIndex((entry) => entry.periodic) : -1;
      if (index >= 0) pending.splice(index, 0, ...entries);
      else pending.push(...entries);
    };
    const periodic = () => {
      const ids = [...current.keys()];
      const roundId = ids.length >= TASK_AVAILABILITY_LIST_MIN ? `${Date.now()}-${Math.random().toString(36).slice(2)}` : undefined;
      enqueue(ids, roundId, false, true);
      running = true;
      void drain(generation);
    };
    const drain = async (run: number) => {
      while (pending.length && !cancelled && generation === run) {
        const first = pending[0]!;
        let size = 0;
        while (size < 100 && size < pending.length && pending[size]!.roundId === first.roundId && pending[size]!.stamp === first.stamp && pending[size]!.periodic === first.periodic) size++;
        const selected = pending.splice(0, size);
        const batch = selected.map((entry) => entry.id);
        const stamp = first.stamp;
        inFlight.set(run, first.periodic);
        try {
          const result = await latest.current(first.roundId ? { agentIds: batch, roundId: first.roundId } : { agentIds: batch });
          if (!cancelled && generation === run) apply(result.entries.filter(({ agentId }) => store.version(hostId, agentId) <= stamp));
        } catch (error) {
          if (!cancelled && generation === run) {
            console.error("Task availability batch failed", error);
            apply(batch.filter((agentId) => !store.get(hostId).has(agentId) && store.version(hostId, agentId) <= stamp).map((agentId) => ({ agentId, availability: UNREACHABLE })), false);
          }
        } finally {
          inFlight.delete(run);
        }
      }
      if (cancelled || generation !== run) return;
      running = false;
      if (refreshDue) {
        refreshDue = false;
        periodic();
        return;
      }
      if (current.size && !timer) timer = setTimeout(() => {
        timer = undefined;
        if (running) { refreshDue = true; return; }
        periodic();
      }, TASK_AVAILABILITY_REFRESH_MS);
    };
    polling.current = { update(nextKey) {
      const next = new Map((JSON.parse(nextKey) as string[][]).map((entry) => [entry[0]!, JSON.stringify(entry)]));
      const invalidated = [...current].some(([id, value]) => next.get(id) !== value);
      const changed = [...next].filter(([id, value]) => current.get(id) !== value).map(([id]) => id);
      const changedIds = new Set(changed);
      const unread = invalidated ? [...next.keys()].filter((id) => !changedIds.has(id) && !store.hasSuccess(hostId, id)) : [];
      current = next;
      if (invalidated) {
        if (inFlight.get(generation) || pending.some((entry) => entry.periodic)) refreshDue = true;
        generation += 1;
        pending = [];
        running = false;
      }
      if (!next.size) {
        clearTimeout(timer);
        timer = undefined;
        refreshDue = false;
        return;
      }
      if (changed.length || unread.length) enqueue([...changed, ...unread], undefined, true);
      if (!running && (pending.length || invalidated)) {
        running = true;
        void drain(generation);
      }
    } };
    return () => { cancelled = true; clearTimeout(timer); polling.current = null; };
  }, [visible, apply, store, hostId]);
  useEffect(() => { if (visible) polling.current?.update(key); }, [key, visible, store, hostId]);
  const check = useCallback(async (agentId: string, operation: TaskOperation) => {
    let card: TaskCard | undefined;
    for (const lane of LANE_ORDER) {
      card = tasksRef.current.lanes[lane].cards.find((candidate) =>
        candidate.id === agentId && (!candidate.hostId || candidate.hostId === hostId),
      );
      if (card) break;
    }
    card ??= tasksRef.current.byId.get(agentId);
    if (!card || card.hostId && card.hostId !== hostId) return undefined;
    store.advance(hostId, agentId);
    try {
      const result = await latest.current({ agentIds: [agentId] });
      apply(result.entries);
      if (scope.current !== hostId) return UNREACHABLE.issue!;
      return result.entries.find((entry) => entry.agentId === agentId)?.availability.blocked[operation];
    } catch {
      apply([{ agentId, availability: UNREACHABLE }], false);
      return UNREACHABLE.issue!;
    }
  }, [apply, hostId, store]);
  return { tasks: useMemo(() => withTaskAvailability(tasks, states, cache, hostId), [tasks, tasks.lanes, tasks.byId, states, cache, hostId]), check };
}
