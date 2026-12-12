import { mcpIdentity } from "./mcp-identity";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { readMcpName } from "./classify";
import { normalizeForeignTool } from "./normalize";

const BOTS_CARD = /^(?:mcp__)?bots(?:__|\.|_| \/ )(?:propose_skill|propose_routine|propose_changes|connect_app|show_card)$/;

/** Leave known Bots cards and configured calls to the host's next transformer. */
export function leavesToolToOtherPlugins(item: ToolCallTimelineItem, configured: string | undefined): boolean {
  const mcp = mcpIdentity(item);
  if (mcp) {
    const server = mcp.server.toLowerCase();
    const tool = mcp.tool.toLowerCase();
    if (server === "bots" && BOTS_CARD.test(`bots.${tool}`)) return true;
    if (!configured) return false;
    const names = [item.name.toLowerCase(), server, `${server}.${tool}`, `${server} / ${tool}`, `mcp__${server}__${tool}`];
    return configured.split(/[,\uFF0C\n]/).some((value) => {
      const entry = value.trim().toLowerCase();
      return entry !== "" && names.includes(entry);
    });
  }
  const { detail } = item;
  // Use the request's identity so the decision cannot change when results arrive.
  const name = detail.type === "unknown"
    ? normalizeForeignTool({ name: item.name, status: item.status, detail: { type: detail.type, input: detail.input } }).name
    : item.name;
  const normalizedName = name.toLowerCase();
  if (BOTS_CARD.test(normalizedName)) return true;
  if (!configured) return false;
  const reportedName = item.name.toLowerCase();
  // The renderer needs to recognise an MCP response. An explicit handoff only needs its name.
  const server = readMcpName(normalizedName, detail.type, undefined)?.server;
  return configured.split(/[,\uFF0C\n]/).some((value) => {
    const entry = value.trim().toLowerCase();
    return entry !== "" && (entry === reportedName || entry === normalizedName || entry === server);
  });
}
