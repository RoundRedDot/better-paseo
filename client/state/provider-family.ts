import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { usePaseo } from "@getpaseo/plugin/client";
import { useRpc } from "../debug/use-rpc";
import { providerFamilyRpc } from "../../shared/provider-family-rpc";

const builtins = new Set(["claude", "copilot", "opencode", "pi", "omp", "antigravity"]);
const REFRESH_MS = 5 * 60_000;
type ReadFamily = (input: { provider: string }) => Promise<{ codex: boolean; claude?: boolean }>;
type FamilyFlags = { codex: boolean; claude: boolean };

function connectionInterrupted(error: unknown): boolean {
  if (error && typeof error === "object") {
    const { name, code } = error as { name?: unknown; code?: unknown };
    if (name === "DaemonConnectionError" || code === "DAEMON_CONNECTION_LOST" || code === "DAEMON_REQUEST_TIMEOUT") return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /^(?:Transport (?:closed|not connected)(?:\s*\([^)]+\))?|Connection lost|Daemon client closed)$/.test(message);
}

export function createProviderFamilyStore() {
  const values = new Map<string, FamilyFlags>();
  const pending = new Map<string, Promise<void>>();
  const failed = new Map<string, Set<"connection" | "server">>();
  const watches = new Map<string, { count: number; active: boolean; timer?: ReturnType<typeof setTimeout>; read: ReadFamily }>();
  const listeners = new Set<() => void>();
  return {
    get(provider: string): boolean | undefined { return values.get(provider)?.codex; },
    getClaude(provider: string): boolean | undefined { return values.get(provider)?.claude; },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load(provider: string, read: ReadFamily, refresh = false): Promise<void> {
      const existing = pending.get(provider);
      if (existing) return existing;
      if (!refresh && values.has(provider)) return Promise.resolve();
      const request = read({ provider }).then((result) => {
        failed.delete(provider);
        const next: FamilyFlags = { codex: result.codex, claude: result.claude === true };
        const previous = values.get(provider);
        if (!previous || previous.codex !== next.codex || previous.claude !== next.claude) {
          values.set(provider, next);
          for (const listener of listeners) listener();
        }
      }).catch((error: unknown) => {
        const kind = connectionInterrupted(error) ? "connection" : "server";
        const seen = failed.get(provider) ?? new Set<"connection" | "server">();
        if (seen.has(kind)) return;
        failed.set(provider, seen.add(kind));
        if (kind === "connection") console.warn("Provider family lookup interrupted by daemon connection.");
        else console.error("Could not determine provider family.");
      }).finally(() => { pending.delete(provider); });
      pending.set(provider, request);
      return request;
    },
    watch(provider: string, read: ReadFamily) {
      let entry = watches.get(provider);
      if (!entry) {
        entry = { count: 0, active: true, read };
        watches.set(provider, entry);
        const current = entry;
        const refresh = (force: boolean) => {
          void this.load(provider, current.read, force).then(() => {
            if (current.active) current.timer = setTimeout(() => refresh(true), REFRESH_MS);
          });
        };
        refresh(false);
      }
      entry.count++;
      entry.read = read;
      const current = entry;
      return () => {
        current.count--;
        if (current.count === 0) {
          current.active = false;
          if (current.timer) clearTimeout(current.timer);
          watches.delete(provider);
        }
      };
    },
  };
}

const stores = new WeakMap<object, ReturnType<typeof createProviderFamilyStore>>();
const fallbackHost = {};
function storeFor(host: unknown) {
  const key = host !== null && (typeof host === "object" || typeof host === "function") ? host : fallbackHost;
  let store = stores.get(key);
  if (!store) { store = createProviderFamilyStore(); stores.set(key, store); }
  return store;
}

function useProviderFamily(
  provider: string | null | undefined,
  family: "codex" | "claude",
  local: boolean,
): boolean {
  const host = usePaseo();
  const read = useRpc(providerFamilyRpc);
  const store = useMemo(() => storeFor(host), [host]);
  const snapshot = useCallback(() => provider ? (family === "codex" ? store.get(provider) : store.getClaude(provider)) : undefined,
    [provider, family, store]);
  const result = useSyncExternalStore(store.subscribe, snapshot, snapshot);
  useEffect(() => {
    const builtin = provider === "codex" || provider === "claude" || builtins.has(provider ?? "");
    if (local && provider && !builtin) return store.watch(provider, read);
  }, [local, provider, read, store]);
  return provider === family || (local && result === true);
}

/** Built-ins resolve immediately; custom provider ancestry is read on the daemon. */
/**
 * `local`: false for another host's task. Its custom providers are that
 * host's, which this plugin's server does not know: only the built-in
 * `codex` counts, and anything else keeps its text as written.
 */
export function useCodexProvider(provider: string | null | undefined, local = true): boolean {
  return useProviderFamily(provider, "codex", local);
}

/**
 * Claude Code, including custom providers that extend it. `local` follows
 * the same rule as `useCodexProvider`: only the built-in `claude` counts for
 * another host's task.
 */
export function useClaudeProvider(provider: string | null | undefined, local = true): boolean {
  return useProviderFamily(provider, "claude", local);
}
