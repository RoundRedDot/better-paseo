/**
 * Tool calls the reader leaves to Paseo and other plugins
 * (`EnhancerPreferences.passThroughTools`).
 *
 * Paseo hands a timeline item to the first plugin transformer that returns a
 * result, and the tool transformer claims every call. A plugin that draws its
 * own row for one of its tools (an inline video player, an interactive card)
 * therefore never sees that call while this plugin is installed ahead of it.
 * The host does not say which plugin a tool belongs to, so the reader names
 * the tools to let through.
 */

/** The entries of the setting: trimmed, split on commas and new lines, blanks dropped. */
export function parsePassThroughTools(text: string): string[] {
  return text.split(/[\n,]/).map((entry) => entry.trim()).filter(Boolean);
}

/**
 * Whether a call is let through. An entry matches the tool's full name, or
 * names an MCP server and matches every tool on it, as Claude names them
 * (`mcp__<server>__<tool>`) and as Codex does (`<server>.<tool>`).
 */
export function isPassThroughTool(name: string, entries: readonly string[]): boolean {
  return entries.some((entry) => name === entry || name.startsWith(`mcp__${entry}__`) || name.startsWith(`${entry}.`));
}
