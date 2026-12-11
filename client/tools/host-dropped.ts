import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { isAssistantPlaceholder } from "../assistant-text";
import { transformToolCallAt, type ToolTimelinePreferences } from "./transform";

/**
 * Whether the plugin's timeline transformers take this item out of the host's
 * list (`index.client.tsx`): the level's hidden reasoning, checklists and
 * compactions, the calls the level hides or the work card folds, and a
 * placeholder reply. The host never lays such an item out, so it is not the
 * row its turn footer hangs under.
 */
export function hostDropsItem(item: AgentTimelineItem, preferences: ToolTimelinePreferences): boolean {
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

let previousTodo: string | null = null;
let forgetting = false;

/**
 * Whether the host's item being transformed is a copy of the todo update
 * transformed just before it, which the plugin's transformers then take out.
 *
 * Paseo splits one todo update into an item per change, each holding the whole
 * list (`appendTodoList`), and every plugin item gets the host's 16pt gap.
 * Only one copy draws (`state/todo-timeline.ts`); the empty ones left their
 * gaps, and a folded row is too short to take back more than one of them.
 *
 * The transformer is handed only the list, but the host projects its items
 * in order, in one synchronous pass, and keeps each result (`projectPluginTimelineItems`).
 * The copies are added together, one after another, and Paseo makes no new
 * item for a list that did not change, so a todo whose list is the one
 * transformed just before it in the same pass is a copy. Every chat
 * transformer reports here, so anything transformed in between ends the run.
 * A pass that starts on a later copy (its first copy already kept) draws it
 * as well, and the renderer folds the two into one.
 *
 * The daemon's own timeline holds one item per update, so the footer's model
 * of the host (`hostDropsItem`) never meets a copy.
 */
export function isSplitTodoCopy(item: AgentTimelineItem): boolean {
  const key = item.type === "todo" ? JSON.stringify(item.items) : null;
  const copy = key !== null && key === previousTodo;
  previousTodo = key;
  if (!forgetting) {
    forgetting = true;
    // A pass is synchronous: the next one starts afresh.
    void Promise.resolve().then(() => {
      forgetting = false;
      previousTodo = null;
    });
  }
  return copy;
}
