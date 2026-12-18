import { useEffect, useMemo, useSyncExternalStore } from "react";
import { usePaseo } from "@getpaseo/plugin/client";
import { useRpc } from "../debug/use-rpc";
import { homeDirectoryRpc } from "../../shared/file-rpc";

function createStore() {
  let home: string | undefined;
  let pending = false;
  const listeners = new Set<() => void>();
  return {
    get: () => home,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load(read: () => Promise<{ home?: string } | null | undefined> | undefined) {
      if (home !== undefined || pending) return;
      pending = true;
      Promise.resolve().then(() => read()).then((result) => {
        if (typeof result?.home !== "string") return;
        home = result.home;
        for (const listener of listeners) listener();
      }).catch((error: unknown) => console.error("Could not read daemon home directory", error))
        .finally(() => { pending = false; });
    },
  };
}

type HomeStore = ReturnType<typeof createStore>;
const stores = new WeakMap<object, HomeStore>();
const NOOP_SUBSCRIBE = () => () => {};
const NO_HOME = () => undefined;

export function useHomeDirectory(enabled = true): string | undefined {
  const host = usePaseo();
  const read = useRpc(homeDirectoryRpc);
  const store = useMemo(() => {
    if (!enabled || !host) return null;
    let current = stores.get(host);
    if (!current) { current = createStore(); stores.set(host, current); }
    return current;
  }, [enabled, host]);
  const home = useSyncExternalStore(store ? store.subscribe : NOOP_SUBSCRIBE, store ? store.get : NO_HOME, store ? store.get : NO_HOME);
  useEffect(() => { store?.load(() => read({})); }, [store, read]);
  return home;
}
