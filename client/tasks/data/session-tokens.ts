import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { tasksSessionTokensWatch, type SessionTokens } from "../../../shared/tasks-rpc";

/**
 * The tokens a running task's whole session has used, for the details card's
 * running turn. The plugin server reads them from the provider's session
 * files. While a card shows a running task the server pushes each change
 * (`tasks.session-tokens.watch`, Paseo 0.16+); where the host refuses that,
 * the card asks again every few seconds (`tasks.session-tokens`).
 */
export type SessionTokensLoader = (agentId: string) => Promise<SessionTokens | null>;

/**
 * Subscribes to `agentId`'s figure; returns the release. `onEnd` runs once if
 * the subscription ends on its own: `refused` when the host never took it.
 */
export type SessionTokensWatcher = (
  agentId: string,
  onTokens: (tokens: SessionTokens | null) => void,
  onEnd: (refused: boolean) => void,
) => () => void;

let loader: SessionTokensLoader | null = null;
let watcher: SessionTokensWatcher | null = null;
/** A subscription was refused: this host serves none, so later cards poll at once. */
let watchRefused = false;
/** Releases of the subscriptions open now. */
const openWatches = new Set<() => void>();

export function setSessionTokensLoader(next: SessionTokensLoader | null): void {
  loader = next;
}

/** Null where the host has no subscriptions. Setting it releases the open ones. */
export function setSessionTokensWatcher(next: SessionTokensWatcher | null): void {
  watcher = next;
  watchRefused = false;
  const open = [...openWatches];
  openWatches.clear();
  for (const release of open) release();
}

/** How often a running task's figure is read again. */
const POLL_MS = 5_000;

/** The last figure by agent, so a card opened again shows it at once. */
const known = new Map<string, SessionTokens>();
const listeners = new Map<string, Set<() => void>>();
/** One feed (push or poll) per agent, however many cards show it. */
const polls = new Map<string, { holders: number; stop(): void }>();

const same = (a: SessionTokens | null, b: SessionTokens | null) => a === b || (!!a && !!b && a.total === b.total && a.cached === b.cached);

export function readSessionTokens(agentId: string): SessionTokens | null {
  return known.get(agentId) ?? null;
}

function publish(agentId: string, next: SessionTokens | null): void {
  if (same(readSessionTokens(agentId), next)) return;
  if (next) known.set(agentId, next);
  else known.delete(agentId);
  for (const listener of listeners.get(agentId) ?? []) listener();
}

export function subscribeSessionTokens(agentId: string, listener: () => void): () => void {
  let set = listeners.get(agentId);
  if (!set) listeners.set(agentId, set = new Set());
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(agentId);
  };
}

function startPoll(agentId: string): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const read = () => {
    const load = loader;
    if (!load) return;
    load(agentId)
      .then((next) => { if (live) publish(agentId, next); })
      .catch(() => {
        // An older server without `tasks.session-tokens`, or a failed read: no figure.
      })
      .finally(() => {
        if (live) timer = setTimeout(read, POLL_MS);
      });
  };
  read();
  return () => {
    live = false;
    if (timer !== null) clearTimeout(timer);
  };
}

/** Takes the server's pushes; polls instead once the subscription is refused or ends. */
function startWatch(agentId: string, watch: SessionTokensWatcher): () => void {
  let live = true;
  let ended = false;
  let release: (() => void) | null = null;
  let stopPoll: (() => void) | null = null;
  const releaseWatch = () => {
    const current = release;
    release = null;
    if (!current) return;
    openWatches.delete(current);
    current();
  };
  const end = (refused: boolean) => {
    if (!live || ended) return;
    ended = true;
    if (refused) watchRefused = true;
    releaseWatch();
    stopPoll = startPoll(agentId);
  };
  try {
    const opened = watch(agentId, (tokens) => {
      if (live && !ended) publish(agentId, tokens);
    }, end);
    let released = false;
    const once = () => {
      if (released) return;
      released = true;
      opened();
    };
    // Ended before it returned: nothing to keep open.
    if (ended || !live) once();
    else {
      release = once;
      openWatches.add(once);
    }
  } catch {
    end(true);
  }
  return () => {
    live = false;
    releaseWatch();
    stopPoll?.();
  };
}

function startFeed(agentId: string): () => void {
  const watch = watcher;
  return watch && !watchRefused ? startWatch(agentId, watch) : startPoll(agentId);
}

/** Keeps the agent's figure fresh while anyone holds it. */
export function retainSessionTokens(agentId: string): () => void {
  const poll = polls.get(agentId) ?? { holders: 0, stop: startFeed(agentId) };
  polls.set(agentId, poll);
  poll.holders += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    poll.holders -= 1;
    if (poll.holders > 0) return;
    poll.stop();
    if (polls.get(agentId) === poll) polls.delete(agentId);
  };
}

/** Null until read, when not active, or when the server has no figure. */
export function useSessionTokens(agentId: string, active: boolean): SessionTokens | null {
  const id = active && agentId ? agentId : null;
  useEffect(() => (id === null ? undefined : retainSessionTokens(id)), [id]);
  const subscribe = useCallback((listener: () => void) => (id === null ? () => {} : subscribeSessionTokens(id, listener)), [id]);
  const get = useCallback(() => (id === null ? null : readSessionTokens(id)), [id]);
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * The watcher over `client.subscribe`, or null on a host without it (before
 * Paseo 0.16). A daemon before 0.16 refuses the subscription; so does a
 * plugin server without `tasks.session-tokens.watch`.
 */
export function sessionTokensWatcher(client: Partial<Pick<PluginClientContext, "subscribe">>): SessionTokensWatcher | null {
  if (typeof client.subscribe !== "function") return null;
  const host = client as Pick<PluginClientContext, "subscribe">;
  return (agentId, onTokens, onEnd) => {
    let over = false;
    let acknowledged = false;
    const finish = (refused: boolean) => {
      if (over) return;
      over = true;
      onEnd(refused);
    };
    const handle = host.subscribe(tasksSessionTokensWatch, { agentId }, (event) => onTokens(event.tokens), {
      // Closed before the host acknowledged it: refused.
      onClosed: () => finish(!acknowledged),
    });
    handle.ready.then(() => { acknowledged = true; }, () => finish(true));
    return () => {
      over = true;
      handle();
    };
  };
}
