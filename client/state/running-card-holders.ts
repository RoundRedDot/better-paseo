/**
 * Which of an agent's timeline rows draw its running work card right now
 * (`TailTurnWork`, `PromptTurnWork`, a reply taking it over). The chat footer
 * (`chat-footer-work.tsx`) draws the card only while no row does: at the
 * standard level a turn of reads and commands can leave no plugin row to hang
 * it under.
 *
 * Rows hold in layout effects. When the card passes from one row to the next
 * in one commit, the old row lets go before the new one takes it; listeners
 * hear about it a microtask later, by which time the count is back up, so
 * nothing re-renders for the handover.
 */
import { useLayoutEffect, useSyncExternalStore } from "react";

const counts = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const pending = new Set<string>();

function notify(agentId: string): void {
  if (pending.has(agentId)) return;
  pending.add(agentId);
  queueMicrotask(() => {
    pending.delete(agentId);
    for (const listener of [...(listeners.get(agentId) ?? [])]) listener();
  });
}

function change(agentId: string, by: number): void {
  const next = (counts.get(agentId) ?? 0) + by;
  if (next > 0) counts.set(agentId, next);
  else counts.delete(agentId);
  notify(agentId);
}

/** Marks one row as drawing the agent's running card; the returned call lets go. */
export function holdRunningCard(agentId: string): () => void {
  change(agentId, 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    change(agentId, -1);
  };
}

/** Whether any row draws the agent's running card. */
export function runningCardHeld(agentId: string): boolean {
  return (counts.get(agentId) ?? 0) > 0;
}

function subscribe(agentId: string, listener: () => void): () => void {
  const set = listeners.get(agentId) ?? new Set<() => void>();
  listeners.set(agentId, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(agentId) === set) listeners.delete(agentId);
  };
}

/** Holds the agent's running card while `drawing` is true. */
export function useHoldRunningCard(agentId: string, drawing: boolean): void {
  useLayoutEffect(() => (drawing ? holdRunningCard(agentId) : undefined), [agentId, drawing]);
}

/** Whether any row draws the agent's running card, kept current. */
export function useRunningCardHeld(agentId: string): boolean {
  return useSyncExternalStore(
    (listener) => subscribe(agentId, listener),
    () => runningCardHeld(agentId),
    () => runningCardHeld(agentId),
  );
}
