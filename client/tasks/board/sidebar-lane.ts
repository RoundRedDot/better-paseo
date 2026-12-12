import { useEffect, useSyncExternalStore } from "react";
import type { LaneId } from "../model";

// A mounted screen keeps its original route. Deliver clicks to it or the next mount once.
const pending = new Map<string, { lane: LaneId }>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function requestSidebarLane(hostId: string, lane?: LaneId) {
  if (lane) pending.set(hostId, { lane });
  else pending.delete(hostId);
  for (const listener of listeners) listener();
}

export function useSidebarLane(hostId: string, ready: boolean, lanes: readonly LaneId[], select: (lane: LaneId) => void) {
  const request = useSyncExternalStore(subscribe, () => pending.get(hostId));
  useEffect(() => {
    if (!ready || !request || pending.get(hostId) !== request) return;
    requestSidebarLane(hostId);
    if (lanes.includes(request.lane)) select(request.lane);
  }, [hostId, ready, request, lanes, select]);
}
