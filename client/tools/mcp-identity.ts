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

const CODEX_APPS = [
  { prefix: "github_", name: "GitHub", icon: "brand:GitHub" },
  { prefix: "gmail_", name: "Gmail", icon: "brand:gmail" },
  { prefix: "google_calendar_", name: "Google Calendar", icon: "brand:google-calendar" },
] as const;

/** Only the display layer splits this shared server into apps. */
export function codexApp(server: string, tool: string) {
  if (server !== "codex_apps") return undefined;
  // Paseo reports github.get_pr_diff; tool catalogs also use github_get_pr_diff.
  const key = tool.replace(".", "_");
  const app = CODEX_APPS.find(({ prefix }) => key.startsWith(prefix) && key.length > prefix.length);
  return app && { ...app, key };
}
