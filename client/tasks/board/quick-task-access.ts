import { AppState, Platform } from "react-native";
import type { PaseoApi, PaseoWorkspace } from "@getpaseo/client";
import type { tasksAccessRpc } from "../../../shared/tasks-rpc";
import type { useRpc } from "../../debug/use-rpc";
import { canCarryAcrossConnections, ownsBoard } from "./access";
import { onlineConnection, type ConfiguredHost } from "./all-hosts";
import type { quickTaskCarry } from "./carry";
import { tasksEnabled, tasksStartupRead } from "./enabled";
import type { Target } from "./quick-task-form";

export function supported(api: PaseoApi | undefined): api is PaseoApi {
  return !!api && typeof api.workspaces?.list === "function" && typeof api.workspaces.ref === "function"
    && typeof api.providers?.waitForReady === "function";
}

export function transportOf(host?: ConfiguredHost) {
  return JSON.stringify([host?.activeConnection?.type, host?.activeConnection?.address]);
}

export interface Session {
  run?: object;
  scoped?: boolean;
  account?: string;
  unidentifiedConnection?: PaseoApi;
  carry?: ReturnType<typeof quickTaskCarry>;
  sent?: { prompt: string };
  prompt: string;
}

type Access = ReturnType<typeof useRpc<typeof tasksAccessRpc.input, typeof tasksAccessRpc.output>>;

export const ownerChanged = new Error("Quick task owner changed");
export const verificationFailed = new Error("Could not verify quick task owner");

/** A grant covers exactly one read or create, never the next asynchronous boundary. */
export function authorization(session: Session, run: object, host: ConfiguredHost, local: boolean,
  api: PaseoApi, connection: PaseoApi, transport: string, access: Access) {
  function check() {
    if (session.run !== run || !supported(api) || !host?.serverId || host.status !== "online" || transportOf(host) !== transport
      || !connection || onlineConnection(host.serverId) !== connection || (!local && api !== connection)
      || tasksStartupRead() !== "done" || tasksEnabled() !== true || (local && !ownsBoard())
      || (Platform.OS === "web" ? typeof document !== "undefined" && document.visibilityState === "hidden"
        : AppState.currentState && AppState.currentState !== "active")) throw session.account ? verificationFailed : new Error();
  }
  return async () => {
    check();
    let result;
    try { result = await access({}); }
    catch { throw verificationFailed; }
    check();
    if (result.status !== "ready" || typeof result.scoped !== "boolean" || result.values.enabled !== true) throw verificationFailed;
    if (result.access !== "owner") {
      if (session.account || (!local && session.scoped !== undefined)) throw ownerChanged;
      throw new Error();
    }
    if ((local && result.scoped === canCarryAcrossConnections())
      || (session.scoped !== undefined && session.scoped !== result.scoped)) throw ownerChanged;
    session.scoped = result.scoped;
    if (result.scoped) {
      // Clients without an identity API may launch locally, but cannot carry a draft.
      const client = api as PaseoApi & { access?: { status(): Promise<{ currentAccount: { id: string } }> } };
      if (session.unidentifiedConnection && (session.unidentifiedConnection !== connection || typeof client.access?.status === "function")) {
        throw ownerChanged;
      }
      if (typeof client.access?.status !== "function") {
        if (session.account || !local) throw verificationFailed;
        session.unidentifiedConnection = connection;
        return;
      }
      let currentAccount;
      try { ({ currentAccount } = await client.access.status()); }
      catch { throw verificationFailed; }
      check();
      if (!currentAccount?.id) throw verificationFailed;
      if (session.account && session.account !== currentAccount.id) throw ownerChanged;
      session.account = currentAccount.id;
    }
  };
}

function ready(item: PaseoWorkspace): item is Target {
  // Plugin workspace refs with a hostId can route away from the pinned SDK client.
  return !("hostId" in item) && !!item.id.trim() && !!item.workspaceDirectory?.trim() && !item.internal && !item.background
    && item.archivingAt == null && (item.setupStatus == null || item.setupStatus === "completed");
}

/** Caller has just authorized page one. Each post-read check also guards the following page. */
export async function workspaces(api: PaseoApi, authorize: () => Promise<void>, target?: Target) {
  const result = new Map<string, Target>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const { entries, pageInfo } = await api.workspaces.list({
      ...(target ? { filter: { idPrefix: target.id } } : {}), page: { limit: 200, cursor },
    });
    await authorize();
    for (const entry of entries) if (ready(entry)) result.set(entry.id, entry);
    if (!pageInfo.hasMore) return [...result.values()];
    if (!pageInfo.nextCursor || seen.has(pageInfo.nextCursor)) throw new Error();
    cursor = pageInfo.nextCursor;
    seen.add(cursor);
  }
}

export async function providers(api: PaseoApi, target: Target, authorize: () => Promise<void>) {
  const { entries, cwd } = await api.providers.waitForReady({ cwd: target.workspaceDirectory });
  await authorize();
  if (cwd !== undefined && cwd !== target.workspaceDirectory) throw new Error();
  return entries.filter((p) => p.enabled && p.status === "ready" && p.provider.trim() && !p.provider.includes("/"))
    .map((p) => ({ ...p, models: p.models?.filter((m) => m.provider === p.provider && m.isSelectable !== false && m.id.trim()) }))
    .filter((p) => p.models?.length);
}
