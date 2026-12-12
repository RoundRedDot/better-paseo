// The pinned protocol predates structured identities on tool calls and permission requests.
export interface McpName {
  server: string;
  tool: string;
}

export function mcpIdentity(item: object): McpName | undefined {
  const { mcp } = item as { mcp?: McpName };
  return typeof mcp?.server === "string" && mcp.server && typeof mcp.tool === "string" && mcp.tool ? mcp : undefined;
}

export function mcpLabel(item: object): string | undefined {
  const name = mcpIdentity(item);
  return name && `${name.server} / ${name.tool}`;
}
