/**
 * Shell tool descriptions for rows whose provider does not send one.
 *
 * Claude Code's Bash calls carry a `description` written by the model next to
 * the command. Paseo's `shell` detail drops it, so the plugin server reads it
 * from the provider's session file (`server/tool-descriptions.ts`) and answers
 * `tools.descriptions` by call ID. Rows ask through this store; requests from
 * every mounted row of one agent are batched into one RPC, and a running
 * command asks again until its description shows up or the row settles.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useAgent } from "@getpaseo/plugin/client";
import { toolDescriptionsRpc } from "../../shared/tool-description-rpc";
import { useRpc } from "../debug/use-rpc";
import { useClaudeProvider } from "../state/provider-family";

type RequestDescriptions = (input: { agentId: string; callIds: string[] }) => Promise<{ descriptions: Record<string, string> }>;

/** Rows mounting together ask in one request. */
const BATCH_MS = 25;
/** Well under the RPC's limit; a larger batch runs again after the first. */
const MAX_BATCH = 400;
/** A call asked for a moment ago is not asked again (two rows draw it, or it just settled). */
const RECENT_MS = 300;
/** A live shell row asks again this often until its description shows up or the row settles. */
const RETRY_MS = 2_000;
const RETRY_LIMIT = 30;
/** An agent's descriptions are kept this long after its last row unmounts. */
const IDLE_MS = 60_000;

/** Claude's Bash tool, under the names its session files use. */
export function isShellToolName(name: string | undefined): boolean {
  const lower = name?.toLowerCase();
  return lower === "bash" || lower === "shell";
}

interface AgentStore {
  descriptions: Map<string, string>;
  /** Call IDs a successful answer covered, present or absent. */
  answered: Set<string>;
  /** Call IDs already asked for, and when. */
  askedAt: Map<string, number>;
  pending: Set<string>;
  /** Fresh asks held back by the recent-ask gap or an in-flight batch. */
  deferred: Set<string>;
  deferredTimer: ReturnType<typeof setTimeout> | null;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
  rpc: RequestDescriptions | null;
}

/**
 * The client-side store for one plugin instance. Kept a factory so tests can
 * drive batching, retries and cleanup with fake timers.
 */
export function createToolDescriptions() {
  const stores = new Map<string, AgentStore>();

  function storeFor(agentId: string): AgentStore {
    let store = stores.get(agentId);
    if (!store) {
      store = {
        descriptions: new Map(), answered: new Set(), askedAt: new Map(), pending: new Set(),
        deferred: new Set(), deferredTimer: null, listeners: new Set(), timer: null, idleTimer: null,
        inFlight: false, rpc: null,
      };
      stores.set(agentId, store);
    }
    if (store.idleTimer !== null) {
      clearTimeout(store.idleTimer);
      store.idleTimer = null;
    }
    return store;
  }

  function notify(store: AgentStore): void {
    for (const listener of store.listeners) listener();
  }

  async function flush(agentId: string, store: AgentStore): Promise<void> {
    if (store.inFlight) return;
    const ids = [...store.pending].slice(0, MAX_BATCH);
    if (ids.length === 0) return;
    for (const id of ids) {
      store.pending.delete(id);
      store.askedAt.set(id, Date.now());
    }
    const rpc = store.rpc;
    if (!rpc) return;
    store.inFlight = true;
    try {
      const { descriptions } = await rpc({ agentId, callIds: ids });
      let changed = false;
      for (const id of ids) {
        store.answered.add(id);
        const value = descriptions[id];
        if (typeof value === "string" && value.length > 0 && store.descriptions.get(id) !== value) {
          store.descriptions.set(id, value);
          changed = true;
        }
      }
      if (changed) notify(store);
    } catch {
      // Without an answer the rows keep showing their commands; the IDs stay
      // unanswered, so a remount after the recent-ask gap asks again.
    } finally {
      store.inFlight = false;
      if (store.pending.size > 0) schedule(agentId, store);
    }
  }

  function schedule(agentId: string, store: AgentStore): void {
    if (store.timer !== null || store.inFlight) return;
    store.timer = setTimeout(() => {
      store.timer = null;
      void flush(agentId, store);
    }, BATCH_MS);
  }

  /** Hold a fresh ask for one more pass after the recent-ask gap passes. */
  function defer(agentId: string, store: AgentStore, callId: string): void {
    if (store.descriptions.has(callId)) return;
    store.deferred.add(callId);
    if (store.deferredTimer !== null) return;
    store.deferredTimer = setTimeout(() => {
      store.deferredTimer = null;
      const ids = [...store.deferred];
      store.deferred.clear();
      for (const id of ids) {
        if (!store.descriptions.has(id) && !store.pending.has(id)) store.pending.add(id);
      }
      if (store.pending.size > 0) schedule(agentId, store);
    }, RECENT_MS);
  }

  function request(agentId: string, callId: string, rpc: RequestDescriptions, fresh: boolean): void {
    const store = storeFor(agentId);
    store.rpc = rpc;
    if (store.descriptions.has(callId)) return;
    if (store.pending.has(callId)) {
      if (fresh) defer(agentId, store, callId);
      return;
    }
    const askedAt = store.askedAt.get(callId);
    if (askedAt !== undefined && Date.now() - askedAt < RECENT_MS) {
      // Two rows of one call mount together: ask once for both. A fresh ask
      // (a row that just settled) comes back once the gap has passed.
      if (fresh) defer(agentId, store, callId);
      return;
    }
    if (!fresh && store.answered.has(callId)) return;
    store.pending.add(callId);
    schedule(agentId, store);
  }

  function subscribe(agentId: string, listener: () => void): () => void {
    const store = storeFor(agentId);
    store.listeners.add(listener);
    return () => {
      store.listeners.delete(listener);
      if (store.listeners.size > 0 || store.idleTimer !== null) return;
      store.idleTimer = setTimeout(() => {
        store.idleTimer = null;
        if (store.listeners.size === 0 && stores.get(agentId) === store) stores.delete(agentId);
      }, IDLE_MS);
    };
  }

  function get(agentId: string, callId: string): string | undefined {
    return stores.get(agentId)?.descriptions.get(callId);
  }

  /** Drop timers and cached state; used when tests end. */
  function dispose(): void {
    for (const store of stores.values()) {
      if (store.timer !== null) clearTimeout(store.timer);
      if (store.deferredTimer !== null) clearTimeout(store.deferredTimer);
      if (store.idleTimer !== null) clearTimeout(store.idleTimer);
    }
    stores.clear();
  }

  return { request, subscribe, get, dispose };
}

const defaultStore = createToolDescriptions();

/**
 * The description of one shell tool call when its provider writes one into
 * the session file, else undefined. Undefined until the answer arrives, so
 * the caller keeps showing the command meanwhile.
 */
export function useToolDescription(
  agentId: string | undefined,
  callId: string | undefined,
  options?: { live?: boolean },
): string | undefined {
  const rpc = useRpc(toolDescriptionsRpc);
  const provider = useAgent(agentId ?? "", (agent) => agent.provider);
  const claude = useClaudeProvider(provider);
  const supported = Boolean(agentId && callId) && claude;
  const live = options?.live === true;
  const subscribe = useCallback((listener: () => void) => (
    agentId && callId ? defaultStore.subscribe(agentId, listener) : () => {}
  ), [agentId, callId]);
  const getSnapshot = useCallback(() => (
    agentId && callId ? defaultStore.get(agentId, callId) : undefined
  ), [agentId, callId]);
  const description = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const wasLive = useRef(false);
  useEffect(() => {
    const settled = wasLive.current && !live;
    wasLive.current = live;
    if (description || !supported || !agentId || !callId) return;
    // A running row, or one that just settled, asks even after the session was read.
    defaultStore.request(agentId, callId, rpc, live || settled);
  }, [description, supported, agentId, callId, rpc, live]);

  // While the command runs, keep asking until the description arrives.
  useEffect(() => {
    if (description || !supported || !live || !agentId || !callId) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > RETRY_LIMIT) { clearInterval(timer); return; }
      defaultStore.request(agentId, callId, rpc, true);
    }, RETRY_MS);
    return () => clearInterval(timer);
  }, [description, supported, live, agentId, callId, rpc]);

  return description;
}
