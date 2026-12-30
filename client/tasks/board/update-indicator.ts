import { Platform } from "react-native";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRpc } from "../../debug/use-rpc";
import { hasUpdate, updateCheckRpc, type ReleaseDetails, type UpdateCheckState } from "../../../shared/update-check";
import { hasAgentUpdate } from "../../../shared/agent-updates";
import { ownsBoard, subscribeBoardAccess } from "./access";
import { useAgentUpdates } from "../../agent-updates";

type Available = { version: string; build: number; details?: ReleaseDetails };
const IDLE_POLL_MS = 5 * 60_000;
const updates = new Map<string, Available>();
const dismissed = new Map<string, number>();
const listeners = new Set<() => void>();

export function resetUpdateIndicatorsForTests() { updates.clear(); dismissed.clear(); }

function subscribe(listener: () => void) {
  listeners.add(listener);
  const unsubscribe = subscribeBoardAccess(listener);
  return () => { listeners.delete(listener); unsubscribe(); };
}

function apply(hostId: string, value: Available | undefined) {
  if (value) updates.set(hostId, value);
  else if (!updates.delete(hostId)) return;
  for (const listener of listeners) listener();
}

export function dismissRelease(hostId: string, build: number) {
  dismissed.set(hostId, build);
  for (const listener of listeners) listener();
}

export function usePendingRelease(hostId: string) {
  return useSyncExternalStore(subscribe, () => {
    if (!ownsBoard()) return undefined;
    const update = updates.get(hostId);
    return update && update.build !== dismissed.get(hostId) ? update : undefined;
  }, () => undefined);
}

export function recordPluginUpdate(hostId: string, state: UpdateCheckState) {
  if (state.state === "local" || state.state === "unsupported") return apply(hostId, undefined);
  if (state.state !== "done") return;
  if (state.matches) return apply(hostId, undefined);
  if (state.versions.status !== "available" || state.versions.current === null || state.versions.latest === null || state.versions.currentBuild === null || state.versions.latestBuild === null) return;
  if (!hasUpdate(state)) return apply(hostId, undefined);
  const { latest: version, latestBuild: build } = state.versions;
  const release = state.notes.status === "available" ? state.notes.releases.find(item => item.version === version) : undefined;
  apply(hostId, { version, build, details: release?.details });
}

export function useKnownPluginUpdate(hostId: string) {
  return useSyncExternalStore(subscribe, () => ownsBoard() && updates.has(hostId), () => false);
}

/** Only the desktop board polls for plugin updates. */
export function usePluginUpdateIndicator(hostId: string, visible: boolean): boolean {
  const check = useRpc(updateCheckRpc);
  const latest = useRef(check);
  latest.current = check;
  const update = useKnownPluginUpdate(hostId);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const result = await latest.current({ action: "status" });
        if (!active) return;
        recordPluginUpdate(hostId, result);
        timer = setTimeout(() => void refresh(), result.state === "checking" ? 2000 : IDLE_POLL_MS);
      } catch {
        if (!active) return;
        timer = setTimeout(() => void refresh(), IDLE_POLL_MS);
      }
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [hostId, visible]);
  return update;
}

export function desktopUpdateSurface(): boolean {
  if (Platform.OS !== "web") return false;
  if (typeof navigator === "undefined") return true;
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    && !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function useUpdateIndicator(hostId: string, visible: boolean, desktop = false): boolean {
  const active = visible && ownsBoard();
  const agents = useAgentUpdates(hostId, active);
  const update = usePluginUpdateIndicator(hostId, active && desktop);
  return (desktop && update) || hasAgentUpdate(agents.state);
}
