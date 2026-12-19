import type { PaseoAgentOperationData } from "../../shared/contracts";
import { readPaseoResult } from "./paseo-result";

export const AGENT_OPERATIONS = {
  get_agent_status: "Agent status",
  get_agent_activity: "Agent activity",
  list_agents: "Agents",
  subscribe_agent: "Subscribe",
  unsubscribe_agent: "Unsubscribe",
  list_agent_subscriptions: "Agent subscriptions",
  cancel_agent: "Cancel agent run",
  archive_agent: "Archive agent",
  kill_agent: "Close agent",
  update_agent: "Update agent",
  set_agent_mode: "Agent mode",
  list_pending_permissions: "Pending permissions",
  respond_to_permission: "Permission response",
} as const;

export function readAgentOperation(tool: keyof typeof AGENT_OPERATIONS, input: Record<string, unknown>, output: unknown,
  outputText: string | undefined, status: string): PaseoAgentOperationData {
  const result = readPaseoResult(output, outputText);
  const snapshot = record(result?.snapshot);
  const error = status === "failed" || record(output)?.isError === true;
  const canceled = status === "canceled";
  const running = status === "running";
  const success = result?.success;
  const label = error ? "Request failed" : canceled ? "Request canceled" : running ? "Request in progress" :
    success === false ? tool === "cancel_agent" ? "No run canceled" : "Not applied" :
    success === true ? "Request acknowledged" : text(result?.status) ?? (result ? "Result received" : "No result reported");
  const facts: PaseoAgentOperationData["facts"] = [];
  const add = (label: string, value: unknown) => {
    if (typeof value === "string" && value || typeof value === "number") facts.push({ label, value: String(value) });
  };
  const subscription = tool === "subscribe_agent" ? record(result?.subscription) : undefined;
  if (tool === "subscribe_agent" || tool === "unsubscribe_agent") {
    add("Server", subscription?.serverId ?? result?.serverId ?? input.serverId);
    add("Waiting on", result?.targetWaitingOn);
    if (typeof subscription?.boundToParent === "boolean") add("Bound to parent", subscription.boundToParent ? "Yes" : "No");
    if (typeof result?.unsubscribed === "boolean") add("Subscription", result.unsubscribed ? "Removed" : "Already unsubscribed");
  }
  add("Provider", snapshot?.provider);
  add("Model", snapshot?.model);
  add("Directory", snapshot?.cwd);
  add("Mode", result?.newMode ?? result?.currentModeId ?? snapshot?.currentModeId);
  add("Updates", result?.updateCount);
  add("Request", input.requestId);
  const response = record(input.response);
  add("Decision", response?.behavior);
  add("Action", response?.selectedActionId);
  // A question's answers, keyed by its header ("Question 1"), are what was decided.
  for (const [header, answer] of Object.entries(record(record(response?.updatedInput)?.answers) ?? {})) add(header, answer);
  if (response?.behavior === "deny") add("Message", response.message);
  // update_agent says what it changed; the result is only `success`.
  if (tool === "update_agent") {
    add("Name", input.name);
    const settings = record(input.settings);
    add("Model", settings?.model);
    add("Mode", settings?.modeId);
    add("Thinking", settings?.thinkingOptionId);
    for (const [key, value] of Object.entries(record(input.labels) ?? {})) add(`Label ${key}`, value);
    for (const [key, value] of Object.entries(record(settings?.features) ?? {})) add(key, typeof value === "boolean" ? value ? "on" : "off" : value);
  }
  const subscriptions = tool === "list_agent_subscriptions";
  const rows = subscriptions ? result?.subscriptions : result?.agents;
  const agents = Array.isArray(rows) ? rows.flatMap((value) => {
    const agent = record(value);
    // list_agents switched from id to agentId in 0.20.3.
    const id = text(agent?.agentId) ?? text(agent?.id);
    if (!id) return [];
    return [{ id, title: text(agent?.title) ?? id, serverId: text(agent?.serverId),
      status: text(subscriptions ? agent?.targetStatus : agent?.status), provider: text(agent?.provider), cwd: text(agent?.cwd) }];
  }) : undefined;
  const totalAgents = tool === "list_agents" && result?.hasMore === true && typeof result.totalCount === "number"
    ? result.totalCount : undefined;
  const permissions = Array.isArray(result?.permissions) ? result.permissions.flatMap((value) => {
    const item = record(value);
    const request = record(item?.request);
    const agentId = text(item?.agentId);
    const requestId = text(request?.id);
    return agentId && requestId ? [{ agentId, requestId, title: text(request?.title) ?? text(request?.name) ?? requestId,
      description: text(request?.description), status: text(item?.status), request }] : [];
  }) : undefined;
  return {
    title: text(snapshot?.title) ?? AGENT_OPERATIONS[tool], label,
    agentId: text(subscription?.agentId) ?? (tool === "unsubscribe_agent" ? text(result?.agentId) : undefined) ?? text(input.agentId),
    agentTitle: text(snapshot?.title), agentStatus: text(result?.targetStatus) ?? text(result?.status) ?? text(snapshot?.status),
    tone: error ? "danger" : canceled ? "neutral" : running ? "active" : success === false ? "warning" : success === true ? "success" : "neutral",
    facts, agents, totalAgents, permissions, content: text(result?.content) ?? (subscription ? text(result?.guidance) : undefined), arguments: input, result: output,
  };
}

function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
