/**
 * Errors Claude Code writes as a synthetic assistant reply (its JSONL marks
 * them `isApiErrorMessage`). The SDK can report such a turn as `success` with
 * `is_error: true`, so both turn-error detection and timeline styling match the
 * same prefixes.
 */
const CLAUDE_SYNTHETIC_ERROR_REPLY =
  /^(?:You've hit your [^\n]*limit|You're out of extra usage|Claude AI usage limit reached|API Error:|Credit balance is too low|Prompt is too long|Invalid API key)/;

// The timeline can show a streaming prefix. Only complete provider messages
// with a reset duration count as failed turns on the board.
const ANTIGRAVITY_QUOTA_PREFIX =
  /^(?:\u26A0\s*)?(?:(Individual quota reached)\. Please upgrade your subscription to increase your limits\.|5-hour third-party usage limit reached\. Switch to Gemini models or wait for your limit to reset\.)/i;

export function antigravityQuota(text: string) {
  const message = text.trim();
  const prefix = ANTIGRAVITY_QUOTA_PREFIX.exec(message);
  if (!prefix) return undefined;
  const reset = /^ Resets in ([\dhms]+)\.$/i.exec(message.slice(prefix[0].length))?.[1];
  if (!reset) return undefined;
  return { kind: prefix[1] ? "individual" : "third-party", reset } as const;
}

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
    ANTIGRAVITY_QUOTA_PREFIX.test(trimmed)
  );
}
