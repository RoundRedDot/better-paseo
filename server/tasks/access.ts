import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "../paseo-types";
import { workspaceApi } from "./provider-subagents";

// 0.23 checks fetch_agent_request against the session scope before its
// plugin client filters projectless workspaces. Denials reject and must
// propagate. Only a successful null result can need the opted-in client.
export async function callerAgent(paseo: PaseoApi, agentId: string) {
  const source = await paseo.agents.ref(agentId).refresh();
  if (source) return { api: paseo, source };
  return projectlessAgent(paseo, agentId);
}

// Only after a successful scoped lookup returned null.
export async function projectlessAgent(paseo: PaseoApi, agentId: string) {
  const api = await workspaceApi(paseo);
  if (api !== paseo) {
    const found = await api.agents.ref(agentId).refresh();
    if (found && found.agent.id === agentId && found.project === null) return { api, source: found };
  }
  return { api: paseo, source: null };
}

// These management RPCs can use the daemon's local files or CLI. The host
// checks daemon.manage, which does not itself grant workspace access.
export function requireTaskRead(context: PluginHandlerContext) {
  const account = (context as { account?: { id: string; permissions: readonly string[] } } | undefined)?.account;
  if (account && !account.permissions.includes("workspace.read")) throw new Error("This action requires workspace.read");
  return account;
}

export function requireTaskWrite(context: PluginHandlerContext) {
  const account = requireTaskRead(context);
  if (account && !account.permissions.includes("workspace.write")) {
    throw new Error("This action requires workspace.read and workspace.write");
  }
  return account;
}
