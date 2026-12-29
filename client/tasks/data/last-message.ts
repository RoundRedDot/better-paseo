import { readTimelineTail } from "./timeline-tail";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { PaseoAgentTimelineEvent, PaseoAgentTimelineHandle, PaseoApi } from "@getpaseo/client";
import { timelineRewind } from "../../state/agent-timeline-page-reader";
import { isAssistantPlaceholder } from "../../assistant-text";
import type { FirstPrompt } from "./first-prompt";
import { turnRunning, type LaneId } from "../model";

/**
 * The agent's latest reply, for the details card under the first prompt: the
 * last `assistant_message` of the timeline's tail (the projected rows merge a
 * reply's chunks into one).
 *
 * Unlike the first prompt it moves, so each read is tied to a version the
 * caller derives from the card (a turn starting or ending, the lane); a new
 * version reads the tail again and keeps the old text up until it lands.
 * `auto` false waits for `load()`. Reading a closed agent resumes it.
 */
export type LastMessage = FirstPrompt;

type Api = { agents: { ref(id: string): { timeline: Pick<PaseoAgentTimelineHandle, "refetch"> } } };
type Timeline = Pick<PaseoAgentTimelineHandle, "refetch">;
/** How a versioned store reads its value off an agent's timeline. */
export type TimelineRead<V extends Value = LastMessage> = (timeline: Timeline, current: () => boolean) => Promise<V>;
/** What a versioned store holds: a read's states, plus whatever its reader adds. */
type Value = LastMessage | { state: string };

/** The tail rows read: tool rows can follow the last reply, the projection folding each call into one. */
const TAIL_LIMIT = 40;

const IDLE: LastMessage = { state: "idle" };
const LOADING: LastMessage = { state: "loading" };
/** Read once for its version: asked again only when the version moves. */
const SETTLED = new Set(["ready", "loading", "first"]);

/** Whether a request for `version` asks nothing: that version's read is in flight or done. */
function settledFor(entry: { version: string; value: Value; pending?: boolean } | undefined, version: string): boolean {
  return entry !== undefined && entry.version === version && (entry.pending === true || SETTLED.has(entry.value.state));
}

/** Keep a settled result visible while a newer read is in flight. */
function shownWhileLoading<V extends Value>(value: V | undefined): V {
  return value?.state === "ready" || value?.state === "none" ? value : (LOADING as V);
}

interface Entry<V> {
  version: string;
  value: V;
  pending: boolean;
  /** Bumped on each read, so a slower stale read cannot land over a newer one. */
  ticket: number;
}

interface Store<V extends Value = LastMessage> {
  invalidate(agentId: string, reopening?: boolean): void;
  read(agentId: string): V;
  /** What `read` returns right after `request(agentId, version)`: the same object, without reading or changing anything. */
  readRequested(agentId: string, version: string): V;
  request(agentId: string, version: string): void;
  subscribe(listener: () => void): () => void;
}

/** The latest reply: the last assistant message among the tail rows. */
const hasReply = (page: Awaited<ReturnType<Timeline["refetch"]>>) => lastReplyMessage(page.entries) !== null;
const readLastReply: TimelineRead = (timeline, current) =>
  readTimelineTail(timeline, TAIL_LIMIT, current, hasReply).then((page) => {
    if (page.error || page.historyFailed) return { state: "error" };
    return lastReplyMessage(page.entries, page.epoch) ?? { state: "none" };
  });

/** A value read off a timeline once per version; `readValue` is the latest reply unless given another. */
export function createLastMessageStore<V extends Value = LastMessage>(api: Api, readValue: TimelineRead<V> = readLastReply as TimelineRead<V>): Store<V> {
  const entries = new Map<string, Entry<V>>();
  const listeners = new Set<() => void>();
  let tickets = 0;
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    invalidate(agentId, reopening = false) {
      const entry = entries.get(agentId);
      // Empty results already retry on open. Keep them visible until that read finishes.
      if (reopening && entry?.value.state === "none" && !entry.pending) return;
      if (entries.delete(agentId)) notify();
    },
    read: (agentId) => entries.get(agentId)?.value ?? (IDLE as V),
    readRequested(agentId, version) {
      const known = entries.get(agentId);
      return settledFor(known, version) ? known!.value : shownWhileLoading(known?.value);
    },
    request(agentId, version) {
      const known = entries.get(agentId);
      if (settledFor(known, version)) return;
      const ticket = ++tickets;
      // A newer read keeps showing the settled result until the tail answers.
      const value = shownWhileLoading(known?.value);
      entries.set(agentId, { version, value, ticket, pending: true });
      if (value !== known?.value) notify();
      const land = (next: V) => {
        if (entries.get(agentId)?.ticket !== ticket) return;
        entries.set(agentId, { version, value: next, ticket, pending: false });
        notify();
      };
      readValue(api.agents.ref(agentId).timeline, () => entries.get(agentId)?.ticket === ticket)
        .then(land)
        .catch(() => land({ state: "error" } as V));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The last nonempty assistant message and its own timestamp among a timeline's tail rows. */
export function lastReplyMessage(entries: readonly { timestamp?: string; seqStart?: number; item: { type: string; text?: string } }[], epoch?: string): Extract<LastMessage, { state: "ready" }> | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const { item, timestamp, seqStart } = entries[index]!;
    if (item.type !== "assistant_message") continue;
    const text = item.text?.trim();
    if (text && !isAssistantPlaceholder(text)) return { state: "ready", text, timestamp, ...(epoch !== undefined && seqStart !== undefined ? { position: { epoch, seq: seqStart } } : {}) };
  }
  return null;
}

/**
 * What the latest reply is read again on: a running card's turn start, else
 * its lane and last update (a turn ending, an answer, a resume).
 */
export function lastMessageVersion(card: { lane: LaneId; waitingOnSubtasks?: boolean; timing: { updatedAt: string; turnStartedAt: string | null } }): string {
  return turnRunning(card) ? `running|${card.timing.turnStartedAt ?? ""}` : `${card.lane}|${card.timing.updatedAt}`;
}

type LiveApi = { agents: { ref(id: string): { timeline: Pick<PaseoAgentTimelineHandle, "refetch" | "subscribe"> } } };
type Stream = { seq?: number; epoch?: string; timestamp: string; event: Extract<PaseoAgentTimelineEvent["event"], { type: "timeline" }> };
type Tail = { type: string; seqStart: number; seqEnd: number; turnId?: string; messageId?: string };

interface LiveEntry {
  value: LastMessage;
  version: string;
  ticket: number;
  cursor: { epoch: string; seq: number } | null;
  tail: Tail | null;
  raw: string;
  pending: boolean;
  buffered: Stream[];
  observers: number;
  unsubscribe?: () => void;
  ready?: Promise<void>;
}

/** The projected tail seeds the reply; canonical live rows extend it without another RPC per chunk. */
export function createLiveLastMessageStore(api: LiveApi) {
  const entries = new Map<string, LiveEntry>();
  const listeners = new Set<() => void>();
  const entryFor = (id: string) => {
    let entry = entries.get(id);
    if (!entry) {
      entry = { value: IDLE, version: "", ticket: 0, cursor: null, tail: null, raw: "", pending: false, buffered: [], observers: 0 };
      entries.set(id, entry);
    }
    return entry;
  };
  const notify = () => { for (const listener of listeners) listener(); };
  const apply = (entry: LiveEntry, update: Stream): boolean => {
    // Timeline rows carry canonical identity; other stream events do not.
    if (update.seq === undefined || update.epoch === undefined) return false;
    if (!entry.cursor || entry.cursor.epoch !== update.epoch) return false;
    if (update.seq <= entry.cursor.seq) return true;
    if (update.seq !== entry.cursor.seq + 1) return false;
    const event = update.event;
    const append = event.item.type === "assistant_message" && entry.tail?.type === "assistant_message" &&
      entry.tail.seqEnd + 1 === update.seq && entry.tail.turnId === event.turnId &&
      (event.item.messageId === undefined || event.item.messageId === entry.tail.messageId);
    const seqStart = append ? entry.tail!.seqStart : update.seq;
    if (event.item.type === "assistant_message") {
      entry.raw = append ? entry.raw + event.item.text : event.item.text;
      const text = entry.raw.trim();
      if (text && !isAssistantPlaceholder(text)) entry.value = { state: "ready", text, timestamp: update.timestamp, position: { epoch: update.epoch, seq: seqStart } };
    }
    entry.tail = { type: event.item.type, seqStart, seqEnd: update.seq, turnId: event.turnId,
      messageId: event.item.type === "assistant_message" ? append ? entry.tail?.messageId : event.item.messageId : undefined };
    entry.cursor = { epoch: update.epoch, seq: update.seq };
    return true;
  };
  const refresh = (id: string, buffered: Stream[] = []) => {
    const entry = entryFor(id);
    const ticket = ++entry.ticket;
    entry.pending = true;
    entry.buffered = buffered;
    if (shownWhileLoading(entry.value) === LOADING) {
      entry.value = LOADING;
      notify();
    }
    readTimelineTail(api.agents.ref(id).timeline, TAIL_LIMIT, () => entry.ticket === ticket, hasReply).then((page) => {
      if (entry.ticket !== ticket) return;
      entry.pending = false;
      if (page.error) {
        entry.value = { state: "error" };
        notify();
        return;
      }
      entry.value = page.historyFailed ? { state: "error" } : lastReplyMessage(page.entries, page.epoch) ?? { state: "none" };
      const tail = page.entries.at(-1);
      entry.raw = tail?.item.type === "assistant_message" ? tail.item.text : "";
      entry.tail = tail ? { type: tail.item.type, seqStart: tail.seqStart, seqEnd: tail.seqEnd, turnId: tail.turnId, messageId: tail.item.type === "assistant_message" ? tail.item.messageId : undefined } : null;
      entry.cursor = { epoch: page.epoch, seq: page.endCursor?.seq ?? page.window.nextSeq - 1 };
      const pending = entry.buffered;
      entry.buffered = [];
      for (const update of pending) {
        if (update.epoch !== page.epoch) continue;
        if (!apply(entry, update)) {
          refresh(id, pending);
          return;
        }
      }
      notify();
    }).catch(() => {
      if (entry.ticket !== ticket) return;
      entry.pending = false;
      entry.value = { state: "error" };
      notify();
    });
  };
  return {
    invalidateIdle(id: string, reopening = false) {
      const entry = entries.get(id);
      if (!entry || entry.observers) return;
      if (reopening && entry.value.state === "none" && !entry.pending) return;
      entry.ticket++;
      entries.delete(id);
      notify();
    },
    read: (id: string) => entryFor(id).value,
    /** What `read` returns right after `request(id, version)` (not forced): the same object, without reading or changing anything. */
    readRequested(id: string, version: string): LastMessage {
      const entry = entries.get(id) ?? { version: "", value: IDLE };
      return settledFor(entry, version) ? entry.value : shownWhileLoading(entry.value);
    },
    request(id: string, version: string, force = false) {
      const entry = entryFor(id);
      if (!force && settledFor(entry, version)) return;
      entry.version = version;
      refresh(id);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    watch(id: string) {
      const entry = entryFor(id);
      entry.observers += 1;
      if (entry.observers === 1) {
        const subscription = api.agents.ref(id).timeline.subscribe((update) => {
          const event = update.event;
          if (event.type === "timeline") {
            const row = update as Stream;
            if (entry.pending) entry.buffered.push(row);
            if (!apply(entry, row)) {
              if (!entry.pending) refresh(id, [row]);
              return;
            }
            notify();
            return;
          }
          if (timelineRewind(event)) {
            entry.value = IDLE;
            entry.cursor = null;
            entry.tail = null;
            entry.raw = "";
            refresh(id);
            return;
          }
          if (event.type === "subscription_restored" || event.type === "replacement" ||
              event.type === "turn_completed" || event.type === "turn_failed" || event.type === "turn_canceled") refresh(id);
          if (event.type === "error") {
            entry.value = { state: "error" };
            notify();
          }
        });
        entry.unsubscribe = subscription;
        entry.ready = subscription.ready;
        subscription.ready.catch(() => {
          entry.value = { state: "error" };
          notify();
        });
      }
      return Object.assign(() => {
        entry.observers -= 1;
        if (entry.observers === 0) {
          entry.unsubscribe?.();
          entry.unsubscribe = undefined;
        }
      }, { ready: entry.ready! });
    },
  };
}

const stores = new WeakMap<object, ReturnType<typeof createLiveLastMessageStore>>();

function storeFor(api: PaseoApi) {
  let store = stores.get(api);
  if (!store) stores.set(api, (store = createLiveLastMessageStore(api)));
  return store;
}

export function invalidateIdleReply(api: PaseoApi, id: string, reopening = false) {
  stores.get(api)?.invalidateIdle(id, reopening);
}

/** The visible running reply observes live chunks. Otherwise `auto` reads the tail once, including an agent the daemon has not loaded. */
export function useLastMessage(api: PaseoApi, agentId: string, version: string, auto: boolean, live = false): { prompt: LastMessage; load(): void } {
  const store = storeFor(api);
  // Until this commit's tail read runs, an auto read shows what it will. A live reply waits for its subscription, so it shows what is held.
  const asked = useRef<{ store: typeof store; agentId: string; version: string } | null>(null);
  const snapshot = () => (auto && !live && (asked.current?.store !== store || asked.current.agentId !== agentId || asked.current.version !== version) ? store.readRequested(agentId, version) : store.read(agentId));
  const prompt = useSyncExternalStore(store.subscribe, snapshot, snapshot);
  useEffect(() => {
    if (!live || !agentId) return;
    const release = store.watch(agentId);
    let watching = true;
    // Establish observation before reading history so no chunk falls between them.
    release.ready.then(() => {
      if (watching) store.request(agentId, version, true);
    }, () => {});
    return () => { watching = false; release(); };
  }, [store, agentId, live, version]);
  useLayoutEffect(() => {
    if (auto && !live) store.request(agentId, version);
    asked.current = auto && !live ? { store, agentId, version } : null;
  }, [store, agentId, version, auto, live, prompt === IDLE]);
  return { prompt, load: () => store.request(agentId, version) };
}
