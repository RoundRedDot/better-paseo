import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useSyncExternalStore } from "react";
import { isHistoryLane, LANE_ORDER, type LaneId } from "../model";
import { rememberCollapsed, rememberedCollapsed } from "./params";
import type { BoardController } from "./use-board";

type Observation = Partial<Record<LaneId, "empty" | "occupied" | "loading">>;

type State = {
  manual: LaneId[];
  empty: LaneId[];
  waiting: LaneId[];
  until: Partial<Record<LaneId, number>>;
  observation: Observation;
};
type Action =
  | { type: "observe"; observation: Observation }
  | { type: "edit"; update: (current: LaneId[]) => LaneId[]; now: number }
  | { type: "landed" }
  | { type: "expire"; now: number };

function folded(state: State) {
  return [...state.manual, ...state.empty.filter((id) => !state.waiting.includes(id) && !state.until[id] && !state.manual.includes(id))];
}

function reduce(state: State, action: Action): State {
  const until = { ...state.until };
  if (action.type === "observe") {
    // Unknown counts retain their last settled state. A hidden lane stops participating.
    const empty: LaneId[] = [];
    let manual = state.manual;
    LANE_ORDER.forEach((id) => {
      const count = action.observation[id];
      const wasEmpty = state.empty.includes(id);
      if (count === "empty" || (count === "loading" && wasEmpty)) empty.push(id);
      else delete until[id];
      if (count === "occupied" && wasEmpty && manual.includes(id)) manual = manual.filter((lane) => lane !== id);
    });
    // Keep the source list mounted for the commit that measures the card's destination.
    const waiting = empty.filter((id) => state.waiting.includes(id) || (!state.empty.includes(id) && state.observation[id] !== undefined));
    return { observation: action.observation, manual, empty, waiting, until };
  }
  if (action.type === "landed") return { ...state, waiting: [] };
  if (action.type === "expire") {
    for (const id of state.empty) {
      if (state.observation[id] === "empty" && until[id] !== undefined && until[id] <= action.now) delete until[id];
    }
    return { ...state, until };
  }
  const current = folded(state);
  const next = action.update(current);
  // Only explicit changes belong in the session's remembered folds.
  const manual = state.manual.filter((id) => next.includes(id));
  for (const id of next) {
    if (!current.includes(id)) {
      manual.push(id);
      delete until[id];
    }
  }
  for (const id of state.empty) {
    if (current.includes(id) && !next.includes(id)) until[id] = action.now + 5_000;
  }
  return { ...state, manual, until };
}

const noSearch = () => () => {};
export function useLaneCollapse(board: BoardController) {
  const { hostId, tasks, lanes, laneOrder, autoCollapseEmptyLanes: enabled } = board;
  const search = enabled && board.params.query.trim() && !board.searchCancelled ? board.searchStatus : null;
  const pending = useSyncExternalStore(search?.subscribe ?? noSearch, () => !!search && search.read().pending > 0, () => false);
  const ready = tasks.ready && tasks.settled !== false && !tasks.error;
  const observation: Observation = {};
  for (const id of enabled ? laneOrder : []) {
    const lane = lanes[id];
    // An arrival proves occupancy even while other lists are still loading.
    if (lane.cards.length) {
      observation[id] = "occupied";
      continue;
    }
    const loading = !ready || lane.initialLoading || lane.loading || (isHistoryLane(id) && tasks.historyError);
    const searching = pending || board.searchHistoryLoading;
    observation[id] = loading || searching ? "loading" : "empty";
  }
  const [state, dispatch] = useReducer(reduce, hostId, (host): State => ({
    manual: rememberedCollapsed(host), empty: [], waiting: [], until: {}, observation: {},
  }));
  if (LANE_ORDER.some((id) => observation[id] !== state.observation[id])) dispatch({ type: "observe", observation });
  useLayoutEffect(() => {
    // A remount loses the empty-to-occupied transition. Only carry manual folds outside auto-folded lanes.
    rememberCollapsed(hostId, state.manual.filter((id) => !state.empty.includes(id)));
  }, [hostId, state.manual, state.empty]);
  const deadline = Math.min(...state.empty.map((id) => state.observation[id] === "empty" ? state.until[id] ?? Infinity : Infinity));
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(() => dispatch({ type: "expire", now: Math.max(deadline, Date.now()) }), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);
  const setCollapsed = useCallback((update: (current: LaneId[]) => LaneId[]) => {
    dispatch({ type: "edit", update, now: Date.now() });
  }, []);
  const collapsedState = useMemo(() => folded(state), [state]);
  const finishWaiting = useCallback(() => dispatch({ type: "landed" }), []);
  return { collapsedState, setCollapsed, deadlines: state.until, finishWaiting: state.waiting.length ? finishWaiting : null };
}
