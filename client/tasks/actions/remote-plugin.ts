import { registerRemotePlugin } from "./card-actions";
import type { PaseoApi } from "@getpaseo/client";
import { useMemo, useSyncExternalStore } from "react";
import { useHostRpc } from "../../debug/use-rpc";
import { tasksCapabilitiesRpc, tasksReadRpc, tasksUnreadRpc, tasksUnreadClearRpc, tasksSyncRpc, tasksRenameRpc } from "../../../shared/tasks-rpc";
import { titleUpdateRpc, titleUndoRpc } from "../../../shared/title-generation";
import { beginRemoteMarks } from "../data";
import { hostApi, setHostApi } from "../data/route-owner";
import { resolveTasksLanguage } from "../i18n";
import type { TaskHost } from "../model";
import { createTitleUpdateControl, watchReply } from "./title-update";

interface Remote {
  host: TaskHost;
  api: PaseoApi;
}

function useCalls() {
  const sync = useHostRpc(tasksSyncRpc);
  const capabilities = useHostRpc(tasksCapabilitiesRpc);
  const read = useHostRpc(tasksReadRpc);
  const unread = useHostRpc(tasksUnreadRpc);
  const clear = useHostRpc(tasksUnreadClearRpc);
  const title = useHostRpc(titleUpdateRpc);
  const undo = useHostRpc(titleUndoRpc);
  const rename = useHostRpc(tasksRenameRpc);
  return useMemo(() => sync && capabilities && read && unread && clear && title && undo && rename
    ? { sync, capabilities, read, unread, clear, title, undo, rename } : null,
  [sync, capabilities, read, unread, clear, title, undo, rename]);
}

function createService(remote: Remote, rpc: NonNullable<ReturnType<typeof useCalls>>) {
  const { host, api } = remote;
  const server = host.id;
  const listeners = new Set<() => void>();
  let current = remote;
  let epoch = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const assertCurrent = () => {
    if (!listeners.size || current === remote) throw new Error("Remote plugin is unavailable");
  };
  const titles = (mode: "apply" | "preview") => createTitleUpdateControl(
    async (input) => {
      assertCurrent();
      return rpc.title(server, { ...input, mode, ...(input.action === "start" && { language: resolveTasksLanguage() }) });
    },
    (id, chunk) => watchReply(hostApi(host)!, id, chunk),
    mode === "apply" ? async (input) => {
      assertCurrent();
      return rpc.undo(server, input);
    } : undefined,
  );
  async function refresh() {
    if (!listeners.size) return false;
    const run = epoch;
    const apply = beginRemoteMarks(api);
    const snapshot = await rpc.sync(server, {});
    if (run !== epoch || !listeners.size) return false;
    return apply(snapshot);
  }
  const actions = {
    titles: titles("apply"),
    preview: () => titles("preview"),
    refresh,
    async rename(agentId: string, title: string) {
      assertCurrent();
      return rpc.rename(server, { agentId, title });
    },
    async read(agentId: string) {
      assertCurrent();
      return rpc.read(server, { agentIds: [agentId] });
    },
    async unread(agentId: string) {
      assertCurrent();
      return rpc.unread(server, { agentIds: [agentId] });
    },
    async clear(agentId: string) {
      assertCurrent();
      const result = await rpc.clear(server, { agentIds: [agentId] });
      if (!result.ok) throw new Error(result.error ?? "Could not clear unread mark");
      await refresh();
    },
  };
  function publish(next: Remote) {
    if (next === current) return;
    current = next;
    for (const listener of listeners) listener();
  }
  async function poll() {
    const run = epoch;
    try {
      const [caps] = await Promise.all([rpc.capabilities(server, {}), refresh()]);
      if (run !== epoch || (current !== remote && current.host.pluginRead === !!caps.read)) return;
      const ready = { ...host, pluginRead: !!caps.read };
      setHostApi(ready, hostApi(host)!);
      registerRemotePlugin(ready, actions);
      publish({ api, host: ready });
    } catch (error) {
      if (run !== epoch) return;
      publish(remote);
      if (!String(error).includes("is unavailable on host")) console.warn("Could not sync remote task actions", error);
    } finally {
      if (run === epoch) timer = setTimeout(() => void poll(), 15_000);
    }
  }
  return {
    actions,
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        void poll();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        clearTimeout(timer);
        epoch++;
        current = remote;
      };
    },
  };
}

type Service = ReturnType<typeof createService>;
export type RemoteActions = Service["actions"];

export function useRemotePlugins(remotes: readonly Remote[]) {
  const rpc = useCalls();
  const cache = useMemo(() => new WeakMap<TaskHost, Service>(), [rpc]);
  const store = useMemo(() => {
    const entries = remotes.map((remote) => {
      if (!rpc || !remote.host.online || remote.host.writable === false) return;
      let entry = cache.get(remote.host);
      if (!entry) {
        entry = createService(remote, rpc);
        cache.set(remote.host, entry);
      }
      return entry;
    });
    let snapshot = remotes;
    return {
      read() {
        const next = remotes.map((remote, index) => entries[index]?.read() ?? remote);
        if (next.some((item, i) => item !== snapshot[i])) snapshot = next;
        return snapshot;
      },
      subscribe(listener: () => void) {
        const release = entries.map((entry) => entry?.subscribe(listener));
        return () => release.forEach((stop) => stop?.());
      },
    };
  }, [cache, remotes, rpc]);
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}
