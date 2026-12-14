import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PaseoApi } from "@getpaseo/client";
import { type FirstPrompt, batchFirstPromptChanges, firstPromptStoreFor, firstPromptsVersion, notifyFirstPrompts, subscribeFirstPrompts } from "./first-prompt";
import { requestSubagentFirstPrompt, subagentFirstPrompts } from "./subagent-timeline";
import { watchSearchPrompt } from "./todo-summary";
import { cardApi } from "./route-owner";
import { LANE_ORDER, remoteCard, sameHost, taskKey, type LaneId, type LaneModel, type TaskCard } from "../model";

/**
 * Where a card's first prompt is kept: a provider subagent's with the
 * subagents', another's with the daemon that runs it. On the all-hosts board
 * an id is unique per daemon only, so a prompt read from one host never
 * stands for a same-id card of another.
 */
function promptsFor(api: PaseoApi, card: TaskCard) {
  return card.subagent ? subagentFirstPrompts : firstPromptStoreFor(cardApi(api, card));
}

const pendingPrompt: FirstPrompt = { state: "idle" };
// A stopped board keeps already published hits for the same query, including in the sidebar.
// Match the prompt object itself: a same-id task on a different host must never inherit the hit.
const pausedSearches = new WeakMap<PaseoApi, { query: string; hits: WeakSet<FirstPrompt> }>();

/** A rewind can go unseen between readers. Cold tasks and provider subagents have no live head watch. */
export function searchPromptFor(api: PaseoApi, card: TaskCard, pausedQuery?: string): FirstPrompt {
  const store = promptsFor(api, card);
  const prompt = store.read(card.id);
  if (prompt.state !== "ready" || card.subagent || !card.autoReadTimeline || card.closed || store.isObserved(card.id)) return prompt;
  const paused = pausedQuery && pausedSearches.get(cardApi(api, undefined));
  return paused && paused.query === pausedQuery && paused.hits.has(prompt) ? prompt : pendingPrompt;
}

/**
 * The store a card's prompt is read into, for the read queue: a card that
 * changed host is read again, and so is one whose host came back on the same
 * connection (its cards read through a new API, so a new store).
 */
const storeIds = new WeakMap<object, number>();
let lastStoreId = 0;

function storeKey(api: PaseoApi, card: TaskCard): number {
  const store = promptsFor(api, card);
  let id = storeIds.get(store);
  if (id === undefined) storeIds.set(store, (id = ++lastStoreId));
  return id;
}

export interface SearchCoverage {
  /** Tasks whose read is still running. */
  pending: number;
  /** Tasks whose first message (or conversation) has been read: "ready" and "none" both finish a read. */
  loaded: number;
}

export function searchTimelineEligible(card: TaskCard | undefined, cardById: (id: string) => TaskCard | undefined): boolean {
  if (!card?.autoReadTimeline || card.closed) return false;
  if (!card.subagent) return true;
  // A provider subagent's timeline is read by this plugin's server, which knows its own host's agents only.
  if (remoteCard(card)) return false;
  const parent = card.parent && cardById(card.parent.id);
  return parent?.autoReadTimeline === true && !parent.closed;
}

function timelineParent(card: TaskCard): string | undefined {
  return card.subagent ? card.parent?.id : undefined;
}

/** Whether a read started for `card` still reads what the board shows: the same task, on the same host, into the same store. */
function canContinueSearchRead(api: PaseoApi, card: TaskCard, cardById: (id: string) => TaskCard | undefined): boolean {
  const current = cardById(card.id);
  return current !== undefined && sameHost(card, current) && promptsFor(api, card) === promptsFor(api, current) && timelineParent(card) === timelineParent(current) && searchTimelineEligible(current, cardById);
}

/**
 * First-message search reads timelines only with positive snapshot evidence.
 * A warm hit needs continuous observation. Clearing search stops queued work.
 */
export function useSearchFirstPrompts(api: PaseoApi, lanes: Record<LaneId, LaneModel>, query: string, enabled = true) {
  // Any store this search asked, released together when it ends.
  const used = useRef(new Set<ReturnType<typeof promptsFor>>());
  const promptsOf = (card: TaskCard) => {
    const prompts = promptsFor(api, card);
    used.current.add(prompts);
    return prompts;
  };
  const active = Boolean(query.trim());
  const owner = useRef({}).current;
  useEffect(() => {
    if (!active) return;
    return () => {
      for (const prompts of used.current) prompts.release(owner);
      subagentFirstPrompts.release(owner);
      used.current = new Set();
      // Their reads give up their slots too: the next search (or the new API's) starts with all four.
      requests.current = new Map();
    };
  }, [active, api, owner]);
  const subscribe = useMemo(() => (listener: () => void) => (active ? subscribeFirstPrompts(listener) : () => {}), [active]);
  const snapshot = () => active ? `${firstPromptsVersion()}` : "";
  const revision = useSyncExternalStore(subscribe, snapshot, snapshot);
  const nextCards = useMemo(() => LANE_ORDER.flatMap((id) => lanes[id].cards), [lanes]);
  const cardsRef = useRef(nextCards);
  if (cardsRef.current.length !== nextCards.length || nextCards.some((card, index) => card !== cardsRef.current[index])) cardsRef.current = nextCards;
  const cards = cardsRef.current;
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  // The counts read during render: this render's cards and search.
  const latestCards = useRef({ cards, byId });
  latestCards.current = { cards, byId };
  const renderActive = useRef(active && enabled);
  renderActive.current = active && enabled;
  // What reads in flight continue, give up or queue again by: the cards and
  // search on screen (the last commit), not a render React may still drop,
  // where another host's task may hold the id.
  const shownCards = useRef(byId);
  const cardById = (id: string) => shownCards.current.get(id);
  const latestActive = useRef(active && enabled);
  const shownApi = useRef(api);
  const searching = active && enabled;
  useInsertionEffect(() => {
    shownCards.current = byId;
    latestActive.current = searching;
    shownApi.current = api;
  });
  const pausedQuery = active && !enabled ? query : undefined;
  useLayoutEffect(() => {
    if (!pausedQuery) return;
    const home = cardApi(api, undefined);
    const paused = { query: pausedQuery, hits: new WeakSet<FirstPrompt>() };
    for (const card of shownCards.current.values()) {
      const prompt = searchPromptFor(api, card);
      if (prompt.state === "ready") paused.hits.add(prompt);
    }
    pausedSearches.set(home, paused);
    return () => {
      if (pausedSearches.get(home) !== paused) return;
      pausedSearches.delete(home);
      notifyFirstPrompts();
    };
  }, [api, pausedQuery]);
  // A card's Retry: the card pressed, checked against the cards on screen and read through the API they were read with.
  const retryCard = useCallback((card: TaskCard) => retrySearchPrompt(shownApi.current, card, (id) => shownCards.current.get(id)), []);
  // The reads under way, each with the store it reads into: at most four take a slot.
  const requests = useRef(new Map<Promise<void>, object>());
  const enqueue = useRef<((cards: readonly TaskCard[]) => void) | null>(null);
  const wake = useRef<((invalidated?: TaskCard) => void) | null>(null);
  // Card identities also change on token updates. Only eligibility or a new prompt
  // should restart the queue (a previously empty timeline may now have a message).
  const requestKey = useMemo(() => JSON.stringify(cards.map((card) => [card.id, storeKey(api, card), searchTimelineEligible(card, (id) => byId.get(id)), timelineParent(card), card.timing.lastUserMessageAt])), [api, cards, byId]);
  useEffect(() => {
    if (!active) return;
    // A store no card reads into any more (its host gone, or back on a new API) lets go of this search's claims.
    // Its reads under way give up their slots now: a late answer is the store's own, and the store dropped it.
    const reading = new Set<object>(cards.map((card) => promptsFor(api, card)));
    let freed = false;
    for (const prompts of [...used.current]) {
      if (reading.has(prompts)) continue;
      prompts.release(owner);
      used.current.delete(prompts);
      for (const [request, store] of [...requests.current]) {
        if (store !== prompts) continue;
        requests.current.delete(request);
        freed = true;
      }
    }
    if (freed) wake.current?.();
    // Each retained callback needs its own binding in the Hermes bundle.
    cards.forEach((card) => {
      const prompts = promptsOf(card);
      prompts.claim(card.id, owner, () => latestActive.current && canContinueSearchRead(api, card, cardById));
      if (!card.subagent && prompts.read(card.id).state === "idle") wake.current?.(card);
    });
  }, [active, cards, revision, api, owner]);
  useEffect(() => {
    if (!active || !enabled) return;
    let live = true;
    let started = false;
    const queue = new Map<string, TaskCard>();
    const seen = new Map<string, string>();
    const watches = new Map<string, { api: PaseoApi; release: () => void }>();
    const eligible = (card: TaskCard | undefined) => searchTimelineEligible(card, cardById);
    const startRead = (id: string, card: TaskCard) => {
      const canRead = () => live && latestActive.current && canContinueSearchRead(api, card, cardById);
      if (!canRead()) { seen.delete(id); return; }
      if (!card.subagent && !watches.has(id)) {
        const host = cardApi(api, card);
        watches.set(id, { api: host, release: watchSearchPrompt(host, id) });
      }
      const prompts = promptsOf(card);
      if (prompts.read(id).state === "ready") return;
      const request = card.subagent ? requestSubagentFirstPrompt(id, card.parent!.id, canRead, owner) : prompts.request(id, canRead, owner);
      requests.current.set(request, prompts);
      void request.finally(() => {
        requests.current.delete(request);
        if (live && prompts.read(id).state === "idle") {
          const current = cardById(id);
          seen.delete(id);
          if (current && eligible(current)) queue.set(id, current);
        }
        wake.current?.();
      });
    };
    const work = () => {
      while (live && started && queue.size && requests.current.size < 4) {
        const [id, card] = queue.entries().next().value!;
        queue.delete(id);
        startRead(id, card);
      }
    };
    wake.current = (invalidated) => {
      // A missed rewind invalidates a cached prompt even if the card's timestamps do not change.
      if (invalidated) {
        if (watches.get(invalidated.id)?.api !== cardApi(api, invalidated) || queue.has(invalidated.id) || !eligible(invalidated)) return;
        queue.set(invalidated.id, invalidated);
      }
      work();
    };
    const releaseWatches = () => batchFirstPromptChanges(() => {
      for (const [id, watch] of watches) {
        const card = shownCards.current.get(id);
        if (live && card && !card.subagent && eligible(card) && watch.api === cardApi(api, card)) continue;
        watch.release();
        watches.delete(id);
      }
    });
    enqueue.current = (next) => {
      releaseWatches();
      for (const id of seen.keys()) if (!eligible(shownCards.current.get(id))) {
        seen.delete(id);
        queue.delete(id);
      }
      for (const card of next) {
        if (!eligible(card)) continue;
        const key = JSON.stringify([storeKey(api, card), timelineParent(card), card.timing.lastUserMessageAt]);
        if (seen.get(card.id) === key) continue;
        seen.set(card.id, key);
        queue.set(card.id, card);
      }
      work();
    };
    const timer = setTimeout(() => { started = true; work(); }, 200);
    return () => {
      live = false;
      enqueue.current = null;
      wake.current = null;
      clearTimeout(timer);
      releaseWatches();
    };
  }, [api, active, enabled, owner]);
  useEffect(() => { enqueue.current?.(cards); }, [requestKey, api, active, enabled]);

  const status = useMemo(() => createSearchCoverage(api, () => latestCards.current.cards, () => renderActive.current, (id) => latestCards.current.byId.get(id), pausedQuery), [api, pausedQuery]);
  const nextMessages = useMemo(() => {
    const messages = new Map<string, string>();
    if (active) for (const card of cards) {
      const prompt = searchPromptFor(api, card, pausedQuery);
      if (prompt.state === "ready") messages.set(taskKey(card), prompt.text);
    }
    return messages;
  }, [api, cards, active, pausedQuery, revision]);
  // Loading/error count changes update leaf subscribers, not the lane filter.
  const messages = useRef(nextMessages);
  if (messages.current.size !== nextMessages.size || [...nextMessages].some(([id, text]) => messages.current.get(id) !== text)) messages.current = nextMessages;
  return { messages: messages.current, status, retryCard };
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
  const canRead = () => active() && canContinueSearchRead(api, card, cardById);
  if (!ownerId || !canRead()) return Promise.resolve();
  return card.subagent
    ? requestSubagentFirstPrompt(card.id, ownerId, canRead, owner)
    : promptsFor(api, card).request(card.id, canRead, owner);
}

/** Leaf subscribers observe counts directly; a loading tick does not invalidate the board. */
export function createSearchCoverage(api: PaseoApi, getCards: () => readonly TaskCard[], isActive: () => boolean, cardById: (id: string) => TaskCard | undefined, pausedQuery?: string): SearchCoverageControl {
  let snapshot: SearchCoverage = { pending: 0, loaded: 0 };
  let countedCards: readonly TaskCard[] | undefined;
  let countedVersion = -1;
  const unavailable: FirstPrompt = { state: "error", unavailable: true };
  return {
    prompt(card) {
      const prompt = searchPromptFor(api, card, pausedQuery);
      if (!searchTimelineEligible(card, cardById)) {
        return prompt.state === "idle" || prompt.state === "error" ? unavailable : prompt;
      }
      return prompt.state === "loading" || prompt.state === "idle" ? pendingPrompt : prompt;
    },
    subscribe: subscribeFirstPrompts,
    read() {
      // The input, announcement and coverage badge all request the same snapshot.
      const cards = isActive() ? getCards() : undefined;
      const version = firstPromptsVersion();
      if (countedCards === cards && countedVersion === version) return snapshot;
      const next: SearchCoverage = { pending: 0, loaded: 0 };
      if (cards) for (const card of cards) {
        const prompt = searchPromptFor(api, card);
        if (prompt.state === "ready" || prompt.state === "none") { next.loaded++; continue; }
        // Failed and ineligible reads are neither pending nor loaded.
        if (prompt.state === "error") continue;
        if (!searchTimelineEligible(card, cardById)) continue;
        next.pending++;
      }
      countedCards = cards;
      countedVersion = version;
      if (next.pending !== snapshot.pending || next.loaded !== snapshot.loaded) snapshot = next;
      return snapshot;
    },
  };
}
