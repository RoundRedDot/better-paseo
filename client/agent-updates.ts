import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRpc } from "./debug/use-rpc";
import { agentUpdatesRpc, retainAgentUpdates, type AgentUpdates } from "../shared/agent-updates";

const IDLE_POLL_MS = 5 * 60_000;
const empty: AgentUpdates = { state: "idle", entries: [], error: null };
const hosts = new Map<string, AgentUpdates>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function apply(hostId: string, result: AgentUpdates) {
  hosts.set(hostId, retainAgentUpdates(hosts.get(hostId) ?? empty, result));
  for (const listener of listeners) listener();
}
export function resetAgentUpdatesForTests() { hosts.clear(); }
export function useAgentUpdates(hostId: string, visible = true) {
  const check = useRpc(agentUpdatesRpc);
  const latest = useRef(check);
  latest.current = check;
  const state = useSyncExternalStore(subscribe, () => hosts.get(hostId) ?? empty, () => empty);
  const manual = useRef<(() => Promise<void>) | undefined>(undefined);
  useEffect(() => {
    if (!visible) return;
    let request = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh(action: "status" | "check") {
      const current = ++request;
      clearTimeout(timer);
      if (action === "check") apply(hostId, { ...(hosts.get(hostId) ?? empty), state: "checking", error: null });
      try {
        const result = await latest.current({ action });
        if (current !== request) return;
        apply(hostId, result);
        timer = setTimeout(() => void refresh("status"), result.state === "checking" ? 2000 : IDLE_POLL_MS);
      } catch {
        if (current !== request) return;
        apply(hostId, { ...(hosts.get(hostId) ?? empty), state: "failed", error: action === "check" ? "check_failed" : "status_failed" });
        timer = setTimeout(() => void refresh("status"), IDLE_POLL_MS);
      }
    }
    manual.current = () => refresh("check");
    void refresh("status");
    return () => { request++; manual.current = undefined; clearTimeout(timer); };
  }, [hostId, visible]);
  async function run() { await manual.current?.(); }
  return { state, run };
}
