import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import { type FirstPrompt, firstPromptStoreFor } from "./first-prompt";
import { requestSubagentFirstPrompt, subagentFirstPrompts } from "./subagent-timeline";
import { LANE_ORDER, type LaneId, type LaneModel, type TaskCard } from "../model";

export interface SearchCoverage {
  /** Tasks whose read is still running. */
  pending: number;
  /** Tasks whose first message (or conversation) has been read: "ready" and "none" both finish a read. */
  loaded: number;
}

export function searchTimelineEligible(card: TaskCard | undefined, cardById: (id: string) => TaskCard | undefined): boolean {
  if (!card?.autoReadTimeline || card.closed) return false;
  if (!card.subagent) return true;
  const parent = card.parent && cardById(card.parent.id);
  return parent?.autoReadTimeline === true && !parent.closed;
}

/**
 * First-message search reads timelines only with positive snapshot evidence.
 * Cached messages still participate. Clearing search stops queued work.
 */
export function useSearchFirstPrompts(api: PaseoApi, lanes: Record<LaneId, LaneModel>, query: string, enabled = true) {
  const store = firstPromptStoreFor(api);
  const active = Boolean(query.trim());
  const owner = useRef({}).current;
  useEffect(() => {
    if (!active) return;
    return () => { store.release(owner); subagentFirstPrompts.release(owner); };
  }, [active, store, owner]);
  const subscribe = useMemo(() => (listener: () => void) => {
    if (!active) return () => {};
    const own = store.subscribe(listener);
    const subs = subagentFirstPrompts.subscribe(listener);
    return () => { own(); subs(); };
  }, [store, active]);
  const snapshot = () => active ? `${store.version()}:${subagentFirstPrompts.version()}` : "";
  const revision = useSyncExternalStore(subscribe, snapshot, snapshot);
  const nextCards = useMemo(() => LANE_ORDER.flatMap((id) => lanes[id].cards), [lanes]);
  const cardsRef = useRef(nextCards);
  if (cardsRef.current.length !== nextCards.length || nextCards.some((card, index) => card !== cardsRef.current[index])) cardsRef.current = nextCards;
  const cards = cardsRef.current;
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const latestCards = useRef(byId);
  latestCards.current = byId;
  const latestActive = useRef(active);
  latestActive.current = active && enabled;
  const requests = useRef(new Set<Promise<void>>());
  const enqueue = useRef<((cards: readonly TaskCard[]) => void) | null>(null);
  const wake = useRef<(() => void) | null>(null);
  // Card identities also change on token updates. Only eligibility or a new prompt
  // should restart the queue (a previously empty timeline may now have a message).
  const requestKey = useMemo(() => JSON.stringify(cards.map((card) => [card.id, searchTimelineEligible(card, (id) => byId.get(id)), card.parent?.id, card.timing.lastUserMessageAt])), [cards, byId]);
  useEffect(() => {
    if (!active) return;
    for (const card of cards) {
      const prompts = card.subagent ? subagentFirstPrompts : store;
      prompts.claim(card.id, owner, () => latestActive.current && searchTimelineEligible(latestCards.current.get(card.id), (id) => latestCards.current.get(id)));
    }
  }, [active, cards, revision, store, owner]);
  useEffect(() => {
    if (!active || !enabled) return;
    let live = true;
    let started = false;
    const queue = new Map<string, TaskCard>();
    const seen = new Map<string, string>();
    const eligible = (card: TaskCard | undefined) => searchTimelineEligible(card, (id) => latestCards.current.get(id));
    const work = () => {
      while (live && started && queue.size && requests.current.size < 4) {
        const [id, card] = queue.entries().next().value!;
        queue.delete(id);
        const prompts = card.subagent ? subagentFirstPrompts : store;
        const state = prompts.read(id).state;
        if (state === "ready") continue;
        const canRead = () => {
          const current = latestCards.current.get(id);
          return live && latestActive.current && current?.parent?.id === card.parent?.id && eligible(current);
        };
        if (!canRead()) { seen.delete(id); continue; }
        const request = card.subagent ? requestSubagentFirstPrompt(id, card.parent!.id, canRead, owner) : store.request(id, canRead, owner);
        requests.current.add(request);
        void request.finally(() => {
          requests.current.delete(request);
          if (live && prompts.read(id).state === "idle") {
            const current = latestCards.current.get(id);
            seen.delete(id);
            if (current && eligible(current)) queue.set(id, current);
          }
          wake.current?.();
        });
      }
    };
    wake.current = work;
    enqueue.current = (next) => {
      for (const id of seen.keys()) if (!eligible(latestCards.current.get(id))) {
        seen.delete(id);
        queue.delete(id);
      }
      for (const card of next) {
        if (!eligible(card)) continue;
        const key = JSON.stringify([card.parent?.id, card.timing.lastUserMessageAt]);
        if (seen.get(card.id) === key) continue;
        seen.set(card.id, key);
        queue.set(card.id, card);
      }
      work();
    };
    const timer = setTimeout(() => { started = true; work(); }, 200);
    return () => { live = false; enqueue.current = null; wake.current = null; clearTimeout(timer); };
  }, [store, active, enabled, owner]);
  useEffect(() => { enqueue.current?.(cards); }, [requestKey, store, active, enabled]);

  const status = useMemo(() => createSearchCoverage(api, () => [...latestCards.current.values()], () => latestActive.current, (id) => latestCards.current.get(id)), [api]);
  const nextMessages = useMemo(() => {
    const messages = new Map<string, string>();
    if (active) for (const card of cards) {
      const prompt = (card.subagent ? subagentFirstPrompts : store).read(card.id);
      if (prompt.state === "ready") messages.set(card.id, prompt.text);
    }
    return messages;
  }, [store, cards, active, revision]);
  // Loading/error count changes update leaf subscribers, not the lane filter.
  const messages = useRef(nextMessages);
  if (messages.current.size !== nextMessages.size || [...nextMessages].some(([id, text]) => messages.current.get(id) !== text)) messages.current = nextMessages;
  const coverage = status.read();
  return { messages: messages.current, coverage: { pending: coverage.pending, loaded: coverage.loaded }, status };
}

export interface SearchCoverageControl {
  subscribe(listener: () => void): () => void;
  read(): SearchCoverage;
  prompt(card: TaskCard): SearchPrompt;
}

export type SearchPrompt = FirstPrompt & { field?: "conversation" };

/** Shared by a card's retry and the board-wide failed batch. Recheck before every page. */
export function retrySearchPrompt(api: PaseoApi, card: TaskCard, cardById: (id: string) => TaskCard | undefined, owner?: object, active = () => true): Promise<void> {
  const ownerId = card.subagent ? card.parent?.id : card.id;
  const canRead = () => {
    const current = cardById(card.id);
    return active() && current?.parent?.id === card.parent?.id && searchTimelineEligible(current, cardById);
  };
  if (!ownerId || !canRead()) return Promise.resolve();
  return card.subagent
    ? requestSubagentFirstPrompt(card.id, ownerId, canRead, owner)
    : firstPromptStoreFor(api).request(card.id, canRead, owner);
}

/** Leaf subscribers observe counts directly; a loading tick does not invalidate the board. */
export function createSearchCoverage(api: PaseoApi, getCards: () => readonly TaskCard[], isActive: () => boolean, cardById: (id: string) => TaskCard | undefined): SearchCoverageControl {
  const store = firstPromptStoreFor(api);
  const listeners = new Set<() => void>();
  let snapshot: SearchCoverage = { pending: 0, loaded: 0 };
  const pendingPrompt: FirstPrompt = { state: "idle" };
  const unavailable: FirstPrompt = { state: "error", unavailable: true };
  return {
    prompt(card) {
      const prompt = (card.subagent ? subagentFirstPrompts : store).read(card.id);
      if (prompt.state !== "ready" && prompt.state !== "none" && !searchTimelineEligible(card, cardById)) return unavailable;
      return prompt.state === "loading" || prompt.state === "idle" ? pendingPrompt : prompt;
    },
    subscribe(listener) {
      listeners.add(listener);
      const own = store.subscribe(listener);
      const sub = subagentFirstPrompts.subscribe(listener);
      return () => { listeners.delete(listener); own(); sub(); };
    },
    read() {
      const next: SearchCoverage = { pending: 0, loaded: 0 };
      if (isActive()) for (const card of getCards()) {
        const prompt = (card.subagent ? subagentFirstPrompts : store).read(card.id);
        if (prompt.state === "ready" || prompt.state === "none") { next.loaded++; continue; }
        // Failed and ineligible reads are neither pending nor loaded.
        if (prompt.state === "error") continue;
        if (!searchTimelineEligible(card, cardById)) continue;
        next.pending++;
      }
      if (next.pending !== snapshot.pending || next.loaded !== snapshot.loaded) snapshot = next;
      return snapshot;
    },
  };
}
