import { useEffect, useRef } from "react";
import type { SearchStore, TasksHandle } from "../data";

/** One store's hold on the search. `alive` turns false once the store leaves it: a page it still reads then lands nothing, nor its error. */
interface Session {
  end: (owner: object) => void;
  alive: boolean;
}

const noEnd = () => {};

/** The stores a search covers: each shown host's on the all-hosts board (`searchStores`), else the board's one. */
function storesOf(tasks: TasksHandle): readonly SearchStore[] {
  return tasks.searchStores ?? [{ tasks, online: true }];
}

/** A store's identity across its snapshots: its search calls are its own and keep their identity. */
function keyOf(store: SearchStore): unknown {
  return store.tasks.endHistorySearch ?? store.tasks;
}

/** Whether a store can read the search's next page now. */
function canPage(store: SearchStore): boolean {
  const tasks = store.tasks;
  const lane = tasks.lanes.done;
  return store.online && tasks.ready && !tasks.historyError && !tasks.historyBlocked && lane.hasMore && lane.loading !== true;
}

/** One store's next page, for the search run `run`. A function of its own: on Hermes a closure made in a loop body sees the loop's last value. */
function pageOn(store: SearchStore, session: Session, alive: () => boolean): void {
  store.tasks.loadMoreSearch?.(() => session.alive && alive());
}

/**
 * Reads older done tasks while a query is typed, until each store has no more.
 * Each store holds the search on its own: it begins when the store joins the
 * search (the query typed, or its host picked by the host filter), and ends
 * when it leaves (the query cleared, its host left out, the board gone),
 * which gives back the pages it read and its place in the list. One store's
 * paging, failure or slow first read does not hold another's.
 */
export function useSearchHistory(tasks: TasksHandle, query: string, visible: boolean, cancelled = false) {
  const owner = useRef({}).current;
  const current = useRef({ query, cancelled });
  if (current.current.query !== query || current.current.cancelled !== cancelled) current.current = { query, cancelled };
  const run = current.current;
  const mounted = useRef(false);
  const searching = Boolean(query.trim());
  const stores = storesOf(tasks);
  // The stores by identity, kept while the same ones are in the same order, so an effect keyed on them runs for a change of stores only.
  const keys = stores.map(keyOf);
  const lastKeys = useRef<readonly unknown[]>(keys);
  if (keys.length !== lastKeys.current.length || keys.some((key, index) => key !== lastKeys.current[index])) lastKeys.current = keys;
  const membership = lastKeys.current;
  const sessions = useRef(new Map<unknown, Session>()).current;
  const storesRef = useRef(stores);
  storesRef.current = stores;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const session of sessions.values()) {
        session.alive = false;
        session.end(owner);
      }
      sessions.clear();
    };
  }, [sessions, owner]);

  // Run before the paging effect below: a store joins the search before it pages.
  useEffect(() => {
    const joined = new Set<unknown>();
    if (searching) {
      for (const store of storesRef.current) {
        const key = keyOf(store);
        joined.add(key);
        if (sessions.has(key)) continue;
        store.tasks.beginHistorySearch?.(owner);
        sessions.set(key, { end: store.tasks.endHistorySearch ?? noEnd, alive: true });
      }
    }
    for (const [key, session] of [...sessions]) {
      if (joined.has(key)) continue;
      session.alive = false;
      session.end(owner);
      sessions.delete(key);
    }
  }, [searching, membership, sessions, owner]);

  useEffect(() => { tasks.clearHistoryError?.(); }, [query, tasks.clearHistoryError]);

  // Each store's paging state: the effect runs again when any of them changes.
  const pagingKey = stores.map((store) => {
    const lane = store.tasks.lanes.done;
    return `${Number(store.online)}${Number(store.tasks.ready)}${Number(Boolean(store.tasks.historyError))}${Number(store.tasks.historyBlocked === true)}${Number(lane.hasMore)}${Number(lane.loading === true)}`;
  }).join(",");
  useEffect(() => {
    if (!searching || cancelled || !visible) return;
    const alive = () => mounted.current && current.current === run;
    for (const store of storesRef.current) {
      const session = sessions.get(keyOf(store));
      if (session && canPage(store)) pageOn(store, session, alive);
    }
  }, [run, searching, cancelled, visible, pagingKey, membership, sessions]);

  return searching && !cancelled && visible && stores.some((store) => {
    const lane = store.tasks.lanes.done;
    return store.online && !store.tasks.historyError && (lane.loading === true || lane.hasMore || store.tasks.historyBlocked === true);
  });
}
