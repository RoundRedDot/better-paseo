import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { isAssistantPlaceholder } from "../assistant-text";
import type { EnhancerPreferences } from "../preferences";
import { transformToolCallAt } from "./transform";

type Preferences = Pick<EnhancerPreferences, "chatEnabled" | "timelineLevel" | "assistantMarkdown">;

/**
 * Whether the plugin's timeline transformers take this item out of the host's
 * list (`index.client.tsx`): the level's hidden reasoning, checklists and
 * compactions, the calls the level hides or the work card folds, and a
 * placeholder reply. The host never lays such an item out, so it is not the
 * row its turn footer hangs under.
 */
export function hostDropsItem(item: AgentTimelineItem, preferences: Preferences): boolean {
  if (!preferences.chatEnabled) return false;
  switch (item.type) {
    case "reasoning": return preferences.timelineLevel !== "detailed";
    case "todo":
    case "compaction": return preferences.timelineLevel === "simple";
    case "tool_call": return transformToolCallAt({ item, phase: "complete" }, preferences)?.items.length === 0;
    case "assistant_message": return preferences.assistantMarkdown && isAssistantPlaceholder(item.text);
    default: return false;
  }
}
