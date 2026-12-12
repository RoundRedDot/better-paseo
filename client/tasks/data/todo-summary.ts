import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { PaseoApi, PaseoAgentTimelineHandle } from "@getpaseo/client";

import { timelineRewind } from "../../state/agent-timeline-page-reader";
import { firstPromptStoreFor, type PromptChange } from "./first-prompt";
import { invalidateLastHumanMessage } from "./last-human-message";
import { invalidateIdleReply } from "./last-message";
import type { TodoTask } from "../../state/todo-timeline";

export interface TodoSummary { completed: number; total: number; items: readonly TodoTask[]; source?: "plan" }

type Timeline = Pick<PaseoAgentTimelineHandle, "refetch" | "subscribe">;
type Api = { agents: { ref(id: string): { timeline: Timeline } } };
type Cursor = NonNullable<Parameters<Timeline["refetch"]>[0]>["cursor"];
type Todo = { type: "todo"; items: readonly TodoTask[] };

export function summarizeTodo(item: Todo): TodoSummary | null {
  if (!item.items.length) return null;
  return { completed: item.items.filter((entry) => entry.completed).length, total: item.items.length, items: item.items };
}

export function summarizePlan(text: string): TodoSummary | null {
  const items: TodoTask[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const match = line.match(/^\s*(?:[-*+]\s+|\d+\.\s+)(?:\[([ xX])\]\s+)?(.+?)\s*$/);
    if (match) items.push({ text: match[2]!, completed: match[1]?.toLowerCase() === "x" });
  }
  if (!items.length) return null;
  return { source: "plan", completed: items.filter((item) => item.completed).length, total: items.length, items: items.slice(0, 12) };
}

type MessageChange = PromptChange | { type: "observation_retried" };
type PlanIdentity = { callId: string; turnId?: string | null };

export function createTodoSummaryStore(api: Api, onPromptChange?: (id: string, event: MessageChange) => void) {
  const entries = new Map<string, { value: TodoSummary | null; seq?: number; epoch?: string; plan?: PlanIdentity; listeners: Set<() => void>; release?: (() => void) & { ready: Promise<void> }; interrupted?: boolean; backfill?: () => void; revision: number; watchers: number; historyWatchers: number }>();
  const entryFor = (id: string) => {
    let entry = entries.get(id);
    if (!entry) { entry = { value: null, listeners: new Set(), revision: 0, watchers: 0, historyWatchers: 0 }; entries.set(id, entry); }
    return entry;
  };
  const set = (id: string, value: TodoSummary | null, seq?: number, epoch?: string, plan?: PlanIdentity) => {
    const entry = entryFor(id);
    entry.seq = seq;
    entry.epoch = epoch;
    entry.plan = plan;
    if (entry.value === null && value === null) return;
    if (entry.value && value && JSON.stringify(entry.value) === JSON.stringify(value)) return;
    entry.value = value;
    for (const listener of entry.listeners) listener();
  };
  const allowHistory = (id: string) => {
    const entry = entryFor(id);
    if (++entry.historyWatchers === 1) entry.backfill?.();
    return () => { entry.historyWatchers -= 1; };
  };
  const ensureReady = (id: string) => {
    const entry = entryFor(id);
    if (entry.release) return entry.release.ready;
    const timeline = api.agents.ref(id).timeline;
    let active = true;
    let ready = false;
    let request = 0;
    const refresh = async () => {
      if (!ready || !active || !entry.historyWatchers) return;
      const ticket = ++request;
      const revision = entry.revision;
      const canContinue = () => active && entry.historyWatchers > 0 && ticket === request && entry.revision === revision;
      let cursor: Cursor;
      for (let pageNumber = 0; pageNumber < 25 && canContinue(); pageNumber += 1) {
        const page = await timeline.refetch({ direction: cursor ? "before" : "tail", projection: "projected", limit: 40, ...(cursor ? { cursor } : {}) });
        if (!canContinue() || page.error || page.reset && cursor) return;
        const row = [...page.entries].reverse().find((candidate) => candidate.item.type === "todo" || candidate.item.type === "tool_call" && candidate.item.detail?.type === "plan");
        if (row) {
          if (row.item.type === "todo") set(id, summarizeTodo(row.item), row.seqStart, page.epoch);
          else if (row.item.type === "tool_call" && row.item.detail?.type === "plan") set(id, summarizePlan(row.item.detail.text), row.seqStart, page.epoch, { callId: row.item.callId, turnId: row.turnId });
          return;
        }
        if (!page.hasOlder) { set(id, null); return; }
        if (!page.startCursor || cursor && (cursor.epoch !== page.startCursor.epoch || page.startCursor.seq >= cursor.seq)) return;
        cursor = page.startCursor;
      }
      if (canContinue()) set(id, null);
    };
    const backfill = () => { void refresh().catch(() => {}); };
    // The SDK releases failed observations. The next reader establishes a new one.
    const failed = () => {
      if (!active) return;
      active = false;
      entry.interrupted = true;
      entry.release = undefined;
      entry.backfill = undefined;
    };
    const subscription = timeline.subscribe((update) => {
      if (update.event.type === "error") {
        if (!active) return;
        failed();
        // Initial failures reject ready. A later failure must also retire cached hits.
        if (ready) onPromptChange?.(id, update.event);
        return;
      }
      const rewind = timelineRewind(update.event);
      if (rewind) {
        entry.revision++;
        if (entry.epoch !== rewind.epoch || entry.seq === undefined ||
            (entry.seq >= rewind.retireFromSeq && entry.seq < rewind.seq)) set(id, null);
        onPromptChange?.(id, rewind);
        backfill();
        return;
      }
      if (update.event.type === "subscription_restored") ready = true;
      if (update.event.type === "subscription_restored" || update.event.type === "replacement") {
        onPromptChange?.(id, update.event);
        backfill();
        return;
      }
      if (update.event.type !== "timeline") return;
      const item = update.event.item;
      if (item.type === "user_message") onPromptChange?.(id, item);
      if (item.type !== "todo" && !(item.type === "tool_call" && item.detail?.type === "plan")) return;
      entry.revision += 1;
      const seq = "seq" in update ? update.seq : undefined;
      const epoch = "epoch" in update ? update.epoch : undefined;
      if (item.type === "todo") set(id, summarizeTodo(item), seq, epoch);
      else if (item.type === "tool_call" && item.detail?.type === "plan") {
        // A later prompt can dismiss this plan. Projection keeps the original tool row's anchor.
        const plan = { callId: item.callId, turnId: update.event.turnId };
        const samePlan = entry.epoch === epoch && entry.plan && entry.plan.callId === plan.callId && entry.plan.turnId === plan.turnId;
        // A late approval outcome is not a new proposal. Only a projected read can locate
        // its original row if the watch missed it, and cold cards must not start that read.
        if (!samePlan && item.name === "plan_approval" && item.status !== "running") return backfill();
        set(id, summarizePlan(item.detail.text), samePlan ? entry.seq : seq, epoch, plan);
      }
    });
    entry.release = Object.assign(() => { active = false; subscription(); }, { ready: subscription.ready });
    entry.backfill = backfill;
    void subscription.ready.then(() => {
      if (!active) return;
      ready = true;
      if (entry.interrupted) {
        entry.interrupted = false;
        onPromptChange?.(id, { type: "observation_retried" });
      }
      backfill();
    }, failed);
    return subscription.ready;
  };
  return {
    read: (id: string) => entryFor(id).value,
    subscribe(id: string, listener: () => void) {
      const entry = entryFor(id);
      entry.listeners.add(listener);
      return () => { entry.listeners.delete(listener); };
    },
    allowHistory,
    watch(id: string, history = true) {
      const entry = entryFor(id);
      entry.watchers += 1;
      const disallow = history ? allowHistory(id) : undefined;
      const unwatch = () => {
        disallow?.();
        if (--entry.watchers > 0) return;
        entry.release?.();
        entry.release = undefined;
        entry.backfill = undefined;
      };
      ensureReady(id);
      return Object.assign(unwatch, { ready: () => ensureReady(id) });
    },
  };
}

const stores = new WeakMap<object, ReturnType<typeof createTodoSummaryStore>>();
const emptySubscribe = () => () => {};
const emptyRead = () => null;

function updateMessages(api: PaseoApi, id: string, event: MessageChange) {
  // A pending head retry already waits on this new subscription. The tails do not.
  const prompts = firstPromptStoreFor(api);
  if (event.type !== "observation_retried") prompts.onPromptChange(id, event);
  else if (prompts.read(id).state !== "loading") prompts.onPromptChange(id, { type: "reopen" });
  if (event.type === "user_message" || event.type === "error") return;
  invalidateIdleReply(api, id);
  invalidateLastHumanMessage(api, id);
}

/** Attach before the details' layout effects send history requests on the same connection. */
export function useDetailTimeline(api: PaseoApi, id: string, shown: boolean): TodoSummary | null {
  useLayoutEffect(() => {
    if (!shown) return;
    const release = watchPrompts(api, id, true);
    // Either tail can be cached even if the independent head read failed.
    invalidateIdleReply(api, id, true);
    invalidateLastHumanMessage(api, id, true);
    return release;
  }, [api, id, shown]);
  return useTodoSummary(api, id, shown, false);
}

function storeFor(api: PaseoApi) {
  let store = stores.get(api);
  if (!store) {
    store = createTodoSummaryStore(api, (agentId, event) => updateMessages(api, agentId, event));
    stores.set(api, store);
  }
  return store;
}

/** A card mounting for a search hit must not invalidate that hit. Only details and search own head reads. */
function watchPrompts(api: PaseoApi, id: string, history: boolean) {
  const watch = storeFor(api).watch(id, history);
  const release = firstPromptStoreFor(api).observe(id, watch.ready);
  return () => { release(); watch(); };
}

export function watchSearchPrompt(api: PaseoApi, id: string) {
  return watchPrompts(api, id, false);
}

export function useTodoSummary(api: PaseoApi | undefined, id: string, enabled: boolean, watch = true, history = true): TodoSummary | null {
  const store = api && storeFor(api);
  const summary = useSyncExternalStore(store && enabled ? (listener) => store.subscribe(id, listener) : emptySubscribe,
    store && enabled ? () => store.read(id) : emptyRead, emptyRead);
  useEffect(() => store && enabled && watch ? store.watch(id, false) : undefined, [store, id, enabled, watch]);
  useLayoutEffect(() => store && enabled && watch && history ? store.allowHistory(id) : undefined, [store, id, enabled, watch, history]);
  return summary;
}
