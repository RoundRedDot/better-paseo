import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import type { ConversationCursor, ConversationSearchInput, ConversationSearchPage } from "../../../shared/conversation-search";
import { LANE_ORDER, remoteCard, searchMessageKey, type LaneId, type LaneModel, type TaskCard } from "../model";
import { taskSearchText } from "./search";
import { searchTimelineEligible, type SearchCoverageControl, type SearchPrompt } from "./search-first-prompts";

type Loader = (input: ConversationSearchInput) => Promise<ConversationSearchPage>;
let loader: Loader | null = null;
export function setConversationSearchLoader(next: Loader | null): void { loader = next; }

const IDLE: SearchPrompt = { state: "idle", field: "conversation" };
const UNAVAILABLE: SearchPrompt = { state: "error", unavailable: true, field: "conversation" };
const EMPTY_MESSAGES = new Map<string, string>();
type RecordState = { key: string; prompt: SearchPrompt; cursor?: ConversationCursor; retrying: boolean };

/** Only the current query's statuses, cursors and one bounded excerpt per task survive a page. */
export function createConversationSearch(load: Loader): SearchCoverageControl & {
  configure(cards: readonly TaskCard[], query: string): void;
  messages(): ReadonlyMap<string, string>;
  query(): string;
  version(): number;
  retryCard(card: TaskCard): Promise<void>;
  setPaused(paused: boolean): void;
} {
  let query = "";
  let paused = false;
  let generation = 0;
  let cards = new Map<string, TaskCard>();
  const records = new Map<string, RecordState>();
  const queue = new Set<string>();
  const inflight = new Set<Promise<void>>();
  const listeners = new Set<() => void>();
  let revision = 0;
  let matches: ReadonlyMap<string, string> = EMPTY_MESSAGES;
  let counts = { pending: 0, loaded: 0 };
  const publish = () => {
    revision++;
    const next = { pending: 0, loaded: 0 };
    for (const record of records.values()) {
      if (record.prompt.state === "loading") next.pending++;
      else if (record.prompt.state === "ready" || record.prompt.state === "none") next.loaded++;
    }
    if (next.pending !== counts.pending || next.loaded !== counts.loaded) counts = next;
    for (const listener of listeners) listener();
  };
  const eligible = (card: TaskCard) => {
    const owner = card.subagent ? cards.get(card.parent?.id ?? "") : card;
    return searchTimelineEligible(card, (id) => cards.get(id)) && !owner?.availability?.blocked.read && !card.availability?.blocked.read;
  };
  const startPage = (slotKey: string) => {
    queue.delete(slotKey);
    const record = records.get(slotKey)!;
    const card = cards.get(slotKey)!;
    if (!eligible(card)) { record.prompt = UNAVAILABLE; record.retrying = false; publish(); return; }
    const currentQuery = query;
    const run = generation;
    const request = Promise.resolve().then(() => {
      if (generation !== run || query !== currentQuery || records.get(slotKey) !== record) return null;
      const remaining = currentQuery.split(/\s+/).filter((word) => !taskSearchText(card).includes(word)).join(" ");
      return load({ agentId: card.id, ...(card.subagent ? { parentAgentId: card.parent!.id } : {}), query: remaining || currentQuery, ...(record.cursor ? { cursor: record.cursor } : {}) });
    }).then((page) => {
      if (!page) return;
      if (generation !== run || query !== currentQuery || records.get(slotKey) !== record) return;
      if (!eligible(cards.get(slotKey)!)) record.prompt = UNAVAILABLE;
      else if (page.unavailable) record.prompt = UNAVAILABLE;
      else if (page.error) record.prompt = { state: "error", field: "conversation" };
      else if (page.match !== null) {
        record.prompt = { state: "ready", text: page.match, field: "conversation" };
        matches = new Map(matches).set(slotKey, page.match);
      } else if (page.nextCursor) {
        record.cursor = page.nextCursor;
        queue.add(slotKey);
        return;
      } else record.prompt = { state: "none", field: "conversation" };
      record.retrying = false;
      publish();
    }, () => {
      if (generation !== run || query !== currentQuery || records.get(slotKey) !== record) return;
      record.prompt = { state: "error", field: "conversation" };
      record.retrying = false;
      publish();
    }).finally(() => { inflight.delete(request); pump(); });
    inflight.add(request);
  };
  const pump = () => {
    while (query && !paused && inflight.size < 2 && queue.size) {
      startPage(queue.values().next().value!);
    }
  };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const retry = async (slotKeys: string[]) => {
    const batch = slotKeys.flatMap((slotKey) => {
      const record = records.get(slotKey);
      const card = cards.get(slotKey);
      if (!query || !card || !record || record.prompt.state !== "error" || record.prompt.unavailable || !eligible(card)) return [];
      record.prompt = { state: "loading", field: "conversation" };
      record.cursor = undefined;
      record.retrying = true;
      queue.add(slotKey);
      return [{ slotKey, record }];
    });
    if (!batch.length) return;
    publish();
    await new Promise<void>((resolve) => {
      const release = subscribe(() => { if (batch.every(({ slotKey, record }) => !record.retrying || records.get(slotKey) !== record)) { release(); resolve(); } });
      pump();
    });
  };
  return {
    subscribe,
    read: () => counts,
    // This plugin's server reads its own host's conversations: another host's card under an id has no record here.
    prompt: (card) => (remoteCard(card) ? UNAVAILABLE : records.get(searchMessageKey(card))?.prompt ?? IDLE),
    messages: () => matches,
    query: () => query,
    version: () => revision,
    retryCard: (card) => (remoteCard(card) ? Promise.resolve() : retry([searchMessageKey(card)])),
    setPaused(next) {
      if (paused === next) return;
      paused = next;
      generation++;
      if (!paused) for (const [slotKey, record] of records) if (record.prompt.state === "loading") queue.add(slotKey);
      pump();
    },
    configure(nextCards, nextQuery) {
      const normalized = nextQuery.trim().toLowerCase();
      if (query !== normalized) { records.clear(); queue.clear(); matches = EMPTY_MESSAGES; }
      query = normalized;
      cards = new Map((query ? nextCards : []).map((card) => [searchMessageKey(card), card]));
      for (const slotKey of records.keys()) if (!query || !cards.has(slotKey)) {
        records.delete(slotKey); queue.delete(slotKey);
        if (matches.has(slotKey)) { const next = new Map(matches); next.delete(slotKey); matches = next; }
      }
      if (query) for (const [slotKey, card] of cards) {
        const owner = card.subagent ? cards.get(card.parent?.id ?? "") : card;
        const key = JSON.stringify([card.parent?.id, card.closed, owner?.closed, card.autoReadTimeline, owner?.autoReadTimeline, card.timing.lastUserMessageAt, card.timing.lastTurnEndedAt, card.availability?.blocked.read?.code, owner?.availability?.blocked.read?.code]);
        if (records.get(slotKey)?.key === key) continue;
        const known = records.get(slotKey);
        if (known?.prompt.state === "ready") { known.key = key; continue; }
        if (matches.has(slotKey)) { const next = new Map(matches); next.delete(slotKey); matches = next; }
        records.set(slotKey, { key, prompt: eligible(card) ? { state: "loading", field: "conversation" } : UNAVAILABLE, retrying: false });
        if (eligible(card)) queue.add(slotKey);
        else queue.delete(slotKey);
      }
      publish();
      pump();
    },
  };

}

const stores = new WeakMap<object, ReturnType<typeof createConversationSearch>>();
export function conversationSearchFor(api: PaseoApi) {
  let store = stores.get(api);
  if (!store) {
    store = createConversationSearch((input) => {
      if (!loader) return Promise.reject(new Error("No conversation search loader."));
      return loader(input);
    });
    stores.set(api, store);
  }
  return store;
}

export function useSearchConversations(api: PaseoApi, lanes: Record<LaneId, LaneModel>, query: string, enabled = true) {
  const store = conversationSearchFor(api);
  const cards = useMemo(() => LANE_ORDER.flatMap((id) => lanes[id].cards), [lanes]);
  const key = JSON.stringify(cards.map((card) => [card.id, card.closed, card.autoReadTimeline, card.parent?.id, card.timing.lastUserMessageAt, card.timing.lastTurnEndedAt, card.availability?.blocked.read?.code]));
  const latestCards = useRef(cards);
  useLayoutEffect(() => { latestCards.current = cards; }, [cards]);
  useEffect(() => { store.setPaused(!enabled); }, [store, enabled]);
  useEffect(() => {
    if (!query.trim()) { store.configure([], ""); return; }
    const timer = setTimeout(() => store.configure(latestCards.current, query), 200);
    return () => { clearTimeout(timer); store.configure([], ""); };
  }, [store, query]);
  useLayoutEffect(() => {
    if (query.trim() && store.query() === query.trim().toLowerCase()) store.configure(cards, query);
  }, [store, key, query]);
  const messages = useSyncExternalStore(store.subscribe, store.messages, store.messages);
  return { messages: store.query() === query.trim().toLowerCase() ? messages : EMPTY_MESSAGES, status: store };
}
