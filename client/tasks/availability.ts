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

/** Unchanged cards retain their identity when a periodic check returns the same facts. */
export function withTaskAvailability(tasks: TasksHandle, states: ReadonlyMap<string, TaskAvailability>, cache: WeakMap<TaskCard, TaskCard>): TasksHandle {
  const decorate = (card: TaskCard) => {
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
  const versions = new Map<string, Map<string, number>>();
  let clock = 0;
  const listeners = new Set<() => void>();
  return {
    get: (hostId: string) => hosts.get(hostId) ?? NONE,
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
    apply(hostId: string, entries: Array<{ agentId: string; availability: TaskAvailability }>) {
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
  const store = availabilityStore(usePaseo());
  const get = useCallback(() => store.get(hostId), [store, hostId]);
  const states = useSyncExternalStore(store.subscribe, get, get);
  const cache = useMemo(() => new WeakMap<TaskCard, TaskCard>(), []);
  const polling = useRef<{ update(key: string): void } | null>(null);
  const cards = new Map(tasks.byId);
  for (const lane of LANE_ORDER) for (const card of tasks.lanes[lane].cards) cards.set(card.id, card);
  const key = JSON.stringify([...cards.values()].map((card) => [card.id, card.location.cwd, card.location.workspaceId, card.provider, card.model, card.archived]));
  const apply = useCallback((entries: Array<{ agentId: string; availability: TaskAvailability }>) => store.apply(hostId, entries), [store, hostId]);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let generation = 0;
    let current = new Map<string, string>();
    let pending: Array<{ id: string; roundId: string | undefined; stamp: number }> = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let refreshDue = false;
    const enqueue = (ids: string[], roundId?: string) => {
      const stamp = store.stamp();
      pending.push(...ids.map((id) => ({ id, roundId, stamp })));
    };
    const periodic = () => {
      const ids = [...current.keys()];
      const roundId = ids.length >= TASK_AVAILABILITY_LIST_MIN ? `${Date.now()}-${Math.random().toString(36).slice(2)}` : undefined;
      enqueue(ids, roundId);
      running = true;
      void drain(generation);
    };
    const drain = async (run: number) => {
      while (pending.length && !cancelled && generation === run) {
        const first = pending[0]!;
        let size = 0;
        while (size < 100 && size < pending.length && pending[size]!.roundId === first.roundId && pending[size]!.stamp === first.stamp) size++;
        const selected = pending.splice(0, size);
        const batch = selected.map((entry) => entry.id);
        const stamp = first.stamp;
        try {
          const result = await latest.current(first.roundId ? { agentIds: batch, roundId: first.roundId } : { agentIds: batch });
          if (!cancelled && generation === run) apply(result.entries.filter(({ agentId }) => store.version(hostId, agentId) <= stamp));
        } catch (error) {
          if (!cancelled && generation === run) {
            console.error("Task availability batch failed", error);
            apply(batch.filter((agentId) => !store.get(hostId).has(agentId) && store.version(hostId, agentId) <= stamp).map((agentId) => ({ agentId, availability: UNREACHABLE })));
          }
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
      const onlyAdded = [...current].every(([id, value]) => next.get(id) === value);
      const added = [...next.keys()].filter((id) => !current.has(id));
      current = next;
      if (!onlyAdded) {
        generation += 1;
        pending = [];
        running = false;
        refreshDue = false;
        clearTimeout(timer);
        timer = undefined;
        enqueue([...next.keys()]);
      } else if (added.length) {
        enqueue(added);
      } else return;
      if (!running && pending.length) {
        running = true;
        void drain(generation);
      }
    } };
    return () => { cancelled = true; clearTimeout(timer); polling.current = null; };
  }, [visible, apply, store, hostId]);
  useEffect(() => { if (visible) polling.current?.update(key); }, [key, visible, store, hostId]);
  const check = useCallback(async (agentId: string, operation: TaskOperation) => {
    store.advance(hostId, agentId);
    try {
      const result = await latest.current({ agentIds: [agentId] });
      apply(result.entries);
      if (scope.current !== hostId) return UNREACHABLE.issue!;
      return result.entries.find((entry) => entry.agentId === agentId)?.availability.blocked[operation];
    } catch {
      apply([{ agentId, availability: UNREACHABLE }]);
      return UNREACHABLE.issue!;
    }
  }, [apply, hostId, store]);
  return { tasks: useMemo(() => withTaskAvailability(tasks, states, cache), [tasks, tasks.lanes, tasks.byId, states, cache]), check };
}
