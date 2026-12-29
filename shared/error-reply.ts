/**
 * Errors Claude Code writes as a synthetic assistant reply (its JSONL marks
 * them `isApiErrorMessage`). The SDK can report such a turn as `success` with
 * `is_error: true`, so both turn-error detection and timeline styling match the
 * same prefixes.
 */
const CLAUDE_SYNTHETIC_ERROR_REPLY =
  /^(?:You've hit your [^\n]*limit|You're out of extra usage|Claude AI usage limit reached|API Error:|Credit balance is too low|Prompt is too long|Invalid API key)/;

/**
 * Other provider-synthetic assistant replies that arrive without Paseo's
 * `[System Error]` prefix and are specific enough not to match normal prose.
 */
const PROVIDER_SYNTHETIC_ERROR_REPLY =
  /^(?:\u26A0\s*)?Individual quota reached\. Please upgrade your subscription to increase your limits\./i;

/** Paseo appends `turn_failed` messages as `assistant_message` items with this prefix. */
const SYSTEM_ERROR_PREFIX = /^\[System Error\]\s*\S/;

export function isClaudeErrorReply(text: string): boolean {
  return CLAUDE_SYNTHETIC_ERROR_REPLY.test(text.trimStart());
}

export function isSystemErrorReply(text: string): boolean {
  const trimmed = text.trimStart();
  return (
    SYSTEM_ERROR_PREFIX.test(trimmed) ||
    CLAUDE_SYNTHETIC_ERROR_REPLY.test(trimmed) ||
    PROVIDER_SYNTHETIC_ERROR_REPLY.test(trimmed)
  );
}
