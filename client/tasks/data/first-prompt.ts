import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { PaseoAgentTimelineHandle, PaseoApi } from "@getpaseo/client";
import { attachedUploadImages, type UploadedImageRef } from "../../../shared/upload-images";
import type { Rewind } from "../../state/agent-timeline-page-reader";

/**
 * The prompt a task started from, for the details card. The snapshot carries
 * only the title (the prompt's first line, cut short); the full text is the
 * first `user_message` of the agent's timeline, read once from its head.
 *
 * Reading a timeline makes the daemon load the agent, and a closed one
 * resumes. `auto` reads as soon as the caller shows the card; otherwise
 * the read waits for `load()`.
 */
export type FirstPrompt =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; text: string; images?: readonly UploadedImageRef[]; timestamp?: string; position?: { epoch: string; seq: number } }
  /** The timeline's head holds no prompt (or the daemon dropped it). */
  | { state: "none" }
  | { state: "error"; unavailable?: true };

type Api = { agents: { ref(id: string): { timeline: Pick<PaseoAgentTimelineHandle, "refetch"> } } };

/** The head rows read: a prompt is the first row, or follows a few of the harness's. */
const HEAD_LIMIT = 8;

const IDLE: FirstPrompt = { state: "idle" };
const LOADING: FirstPrompt = { state: "loading" };

export type PromptChange = Rewind | { type: "error"; error: string } | { type: "user_message" | "subscription_restored" | "replacement" | "reopen" };

interface Store {
  read(agentId: string): FirstPrompt;
  /** Details keep the last empty result visible while a retry is in flight. */
  readForDetails(agentId: string): FirstPrompt;
  readRequestedForDetails(agentId: string): FirstPrompt;
  /** What `read` returns right after `request(agentId)`: the same object, without reading or changing anything. */
  readRequested(agentId: string): FirstPrompt;
  isObserved(agentId: string): boolean;
  observe(agentId: string, ready: () => Promise<void>): () => void;
  request(agentId: string, canRead?: () => boolean, owner?: object): Promise<void>;
  onPromptChange(agentId: string, event: PromptChange): void;
  claim(agentId: string, owner: object, canRead: () => boolean): void;
  release(owner: object): void;
  retain(agentId: string): void;
  subscribe(listener: () => void): () => void;
  version(): number;
}

/** Every store's changes, for a reader of cards whose prompts live in several stores (one per host on the all-hosts board). */
const anyListeners = new Set<() => void>();
let anyRevision = 0;

let batching = false;

/** Releasing a queue drops many watches in one commit. Publish only its final snapshot. */
export function batchFirstPromptChanges(change: () => void): void {
  if (batching) return change();
  const before = anyRevision;
  batching = true;
  try {
    change();
  } finally {
    batching = false;
    if (before !== anyRevision) for (const listener of [...anyListeners]) listener();
  }
}

export function notifyFirstPrompts(): void {
  anyRevision += 1;
  if (batching) return;
  for (const listener of [...anyListeners]) listener();
}

export function subscribeFirstPrompts(listener: () => void): () => void {
  anyListeners.add(listener);
  return () => { anyListeners.delete(listener); };
}

export function firstPromptsVersion(): number {
  return anyRevision;
}

export function createFirstPromptStore(api: Api): Store {
  const prompts = new Map<string, FirstPrompt>();
  const anchors = new WeakMap<FirstPrompt, number>();
  const empty = new Map<string, FirstPrompt>();
  const listeners = new Set<() => void>();
  const observations = new Map<string, { ready: () => Promise<void>; readers: number }>();
  const pending = new Map<string, Promise<void>>();
  const owners = new Map<string, Map<object, () => boolean>>();
  const epochs = new Map<string, object>();
  let revision = 0;
  // Keep a found prompt until it is retired. Retry a miss or failure on the next open.
  const starts = (agentId: string) => prompts.get(agentId)?.state !== "ready" && !pending.has(agentId);
  const set = (agentId: string, value: FirstPrompt) => {
    prompts.set(agentId, value);
    if (value.state === "none") empty.set(agentId, value);
    else if (value.state !== "loading") empty.delete(agentId);
    revision += 1;
    for (const listener of [...listeners]) listener();
    notifyFirstPrompts();
  };
  const read = async (agentId: string, canRead: (() => boolean) | undefined, epoch: object, interrupted: FirstPrompt, observed?: () => Promise<void>) => {
    const save = (value: FirstPrompt) => { if (epochs.get(agentId) === epoch) set(agentId, value); };
    try {
      // Live events are not replayed. Start the head read only once observation is established.
      if (observed) await observed();
      let cursor: NonNullable<Parameters<PaseoAgentTimelineHandle["refetch"]>[0]>["cursor"];
      // One handle for every page: a cursor is one daemon's, and a routed API
      // could send a later page to another host once the card has left it.
      let timeline: Pick<PaseoAgentTimelineHandle, "refetch"> | undefined;
      for (;;) {
        if (epochs.get(agentId) !== epoch) return;
        if (canRead && !canRead()) return save(interrupted);
        timeline ??= api.agents.ref(agentId).timeline;
        const page = await timeline.refetch({
          direction: "after", projection: "projected", limit: HEAD_LIMIT, ...(cursor ? { cursor } : {}),
        });
        if (epochs.get(agentId) !== epoch) return;
        if (canRead && !canRead()) return save(interrupted);
        if (page.error) return save(firstPromptError(page.error));
        if (page.reset && cursor) return save({ state: "error" });
        // An empty first user message is still the first; never substitute a later prompt.
        const first = page.entries.find((entry) => entry.item.type === "user_message");
        if (first) {
          const prompt = firstPromptMessage([first]) ?? { state: "none" as const };
          anchors.set(prompt, first.seqStart);
          return save(prompt);
        }
        if (!page.hasNewer) return save({ state: "none" });
        const next = page.endCursor;
        if (!next || cursor && (next.epoch !== cursor.epoch || next.seq <= cursor.seq)) return save({ state: "error" });
        cursor = next;
      }
    } catch (error) {
      if (canRead && !canRead()) return save(interrupted);
      save(firstPromptError(error instanceof Error ? error.message : String(error)));
    }
  };
  return {
    read: (agentId) => prompts.get(agentId) ?? IDLE,
    readForDetails: (agentId) => {
      const value = prompts.get(agentId);
      return value?.state === "loading" ? empty.get(agentId) ?? value : value ?? IDLE;
    },
    readRequestedForDetails: (agentId) => {
      const value = prompts.get(agentId);
      if (value?.state === "none" || value?.state === "loading" && empty.has(agentId)) return empty.get(agentId)!;
      return starts(agentId) ? LOADING : value ?? IDLE;
    },
    readRequested: (agentId) => (starts(agentId) ? LOADING : prompts.get(agentId) ?? IDLE),
    onPromptChange(agentId, event) {
      const prompt = prompts.get(agentId);
      if (!prompt) return;
      const seq = anchors.get(prompt);
      if (event.type === "user_message") {
        // A new question can become the first while an empty head read is still in flight.
        if (seq !== undefined || (prompt.state !== "none" && prompt.state !== "loading")) return;
      }
      if (event.type === "rewind" && seq !== undefined && (seq < event.retireFromSeq || seq >= event.seq)) return;
      epochs.delete(agentId);
      pending.delete(agentId);
      if (event.type === "error") return set(agentId, firstPromptError(event.error));
      // Only a witnessed retirement proves the head is empty. A gap needs a fresh read.
      set(agentId, event.type === "rewind" && seq !== undefined ? { state: "none" } : IDLE);
    },
    claim(agentId, owner, canRead) { owners.get(agentId)?.set(owner, canRead); },
    isObserved: (agentId) => observations.has(agentId),
    observe(agentId, ready) {
      const observation = observations.get(agentId) ?? { ready, readers: 0 };
      if (++observation.readers === 1) {
        observations.set(agentId, observation);
        // A page sent during the previous visit can still be in flight after a missed rewind.
        const state = prompts.get(agentId)?.state;
        if (state === "ready" || state === "loading") this.onPromptChange(agentId, { type: "reopen" });
      }
      return () => {
        if (--observation.readers > 0) return;
        observations.delete(agentId);
        // A queued search can no longer trust the details hit. Details still own their cache.
        if (prompts.get(agentId)?.state === "ready") notifyFirstPrompts();
      };
    },
    request(agentId, canRead, owner) {
      if (!owner) owners.delete(agentId);
      if (owner && canRead) owners.get(agentId)?.set(owner, canRead);
      const previous = prompts.get(agentId);
      if (!starts(agentId)) return previous?.state === "ready" ? Promise.resolve() : pending.get(agentId)!;
      if (owner && !prompts.has(agentId)) owners.set(agentId, new Map([[owner, canRead ?? (() => true)]]));
      set(agentId, LOADING);
      const epoch = {};
      epochs.set(agentId, epoch);
      const canContinue = owner && owners.get(agentId)?.has(owner) && canRead ? () => !owners.has(agentId) || [...owners.get(agentId)!.values()].some((allowed) => allowed()) : canRead;
      const interrupted = owner ? previous ?? IDLE : { state: "error" as const };
      const request = read(agentId, canContinue, epoch, interrupted, observations.get(agentId)?.ready).finally(() => { if (pending.get(agentId) === request) { pending.delete(agentId); epochs.delete(agentId); } });
      pending.set(agentId, request);
      return request;
    },
    retain(agentId) { owners.delete(agentId); },
    release(owner) {
      let changed = false;
      for (const [id, held] of owners) if (held.delete(owner) && held.size === 0) {
        owners.delete(id);
        prompts.delete(id);
        empty.delete(id);
        pending.delete(id);
        epochs.delete(id);
        changed = true;
      }
      if (changed) { revision++; for (const listener of [...listeners]) listener(); notifyFirstPrompts(); }
    },
    version: () => revision,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The daemon cannot load these sessions; retrying cannot repair their prerequisites. */
function firstPromptError(message: string): Extract<FirstPrompt, { state: "error" }> {
  return /^(Working directory does not exist: |Agent \S+ references unavailable provider ')/.test(message)
    ? { state: "error", unavailable: true }
    : { state: "error" };
}

/** The first user message and its own timestamp among a timeline's head rows. */
export function firstPromptMessage(entries: readonly { timestamp?: string; item: { type: string; text?: string; images?: unknown } }[]): Extract<FirstPrompt, { state: "ready" }> | null {
  for (const entry of entries) {
    if (entry.item.type !== "user_message") continue;
    const text = entry.item.text?.trim() ?? "";
    const images = attachedUploadImages(entry.item.images);
    if (!text && !images.length) return null;
    return { state: "ready", text, ...(images.length ? { images } : {}), timestamp: entry.timestamp };
  }
  return null;
}


const stores = new WeakMap<object, Store>();

export function firstPromptStoreFor(api: PaseoApi | Api): Store {
  let store = stores.get(api);
  if (!store) stores.set(api, (store = createFirstPromptStore(api as Api)));
  return store;
}

/**
 * A card's first prompt. `auto` reads it as soon as the card shows;
 * otherwise it waits for `load()`. Reading a closed agent resumes it.
 */
export function useFirstPrompt(api: PaseoApi, agentId: string, auto: boolean): { prompt: FirstPrompt; load(): void } {
  const store = firstPromptStoreFor(api);
  useLayoutEffect(() => { if (auto) store.retain(agentId); }, [store, agentId, auto]);
  // Until this commit's request runs, an auto read shows what it will: no draw of the state it replaces at once.
  const asked = useRef<{ store: Store; agentId: string } | null>(null);
  const snapshot = () => (auto && (asked.current?.store !== store || asked.current.agentId !== agentId) ? store.readRequestedForDetails(agentId) : store.readForDetails(agentId));
  const prompt = useSyncExternalStore(store.subscribe, snapshot, snapshot);
  useLayoutEffect(() => {
    if (auto) store.request(agentId);
    asked.current = auto ? { store, agentId } : null;
  }, [store, agentId, auto, prompt === IDLE]);
  return { prompt, load: () => store.request(agentId) };
}
