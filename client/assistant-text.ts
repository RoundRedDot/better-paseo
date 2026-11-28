/**
 * oh-my-pi gives an assistant message that carries tool calls only a single
 * "." text block, because some providers reject empty content. The transport
 * filler is not the model's reply, so the timeline and reply summaries skip it.
 */
export function isAssistantPlaceholder(text: string): boolean {
  return text.trim() === ".";
}

/**
 * Paseo appends failed turns (`turn_failed`) to the timeline as an
 * `assistant_message` prefixed with `[System Error]` (`agent-manager.ts`).
 * Claude Code also writes synthetic API/limit error replies as ordinary
 * assistant messages. These render in the warning text tone so they stand out
 * from model prose without turning into a separate notice card.
 */
const SYSTEM_ERROR_REPLY = /^\s*(?:\[System Error\]\s*\S|(?:You've hit your [^\n]*limit|You're out of extra usage|Claude AI usage limit reached|API Error:|Credit balance is too low|Prompt is too long|Invalid API key))/;

export function isSystemErrorReply(text: string): boolean {
  return SYSTEM_ERROR_REPLY.test(text);
}
