import type { PluginTurnOutcome } from "@getpaseo/plugin/server";
import { isClaudeErrorReply } from "../shared/error-reply";

export interface TurnItem {
  type: string;
  text?: unknown;
}

/** Why a turn stopped short, or undefined when it finished its work. */
export function turnError(provider: string, outcome: PluginTurnOutcome, timeline: readonly TurnItem[]): string | undefined {
  if (outcome.kind === "failed") return outcome.error?.message?.trim() || undefined;
  if (outcome.kind !== "completed" || provider !== "claude") return undefined;
  const last = timeline.at(-1);
  if (last?.type !== "assistant_message" || typeof last.text !== "string") return undefined;
  const text = last.text.trim();
  return isClaudeErrorReply(text) ? text : undefined;
}
