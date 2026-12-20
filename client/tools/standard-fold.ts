/**
 * What the standard level folds into a turn's work card instead of a row.
 *
 * A transformer sees one item and nothing of its turn. While the turn runs
 * the card sits under its newest row (or in the chat footer slot when no
 * plugin row holds it); once it ends, under its final assistant reply, or in
 * the footer slot when the turn ended without a reply. Questions, plans,
 * patches and sub-tasks stay on the list; reads, edits, writes and shell
 * commands fold into the card whether they succeed or fail, with failures
 * surfaced on the card's header pill.
 */
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import type { EnhancerPreferences } from "../preferences";
import { classifyTool, REJECTED_TEXT } from "./classify";
import { toolErrorText } from "./error-text";
import { mcpIdentity } from "./mcp-identity";
import { isQuestionTool, readUserQuestions, timelineQuestionData } from "./user-questions";

export type WorkVerb = "read" | "edit" | "write" | "command";

type FoldInput = Pick<ToolCallTimelineItem, "name" | "status" | "detail"> &
  Partial<Pick<ToolCallTimelineItem, "callId" | "error" | "metadata">>;

function pathOf(detail: FoldInput["detail"]): string | undefined {
  if ("filePath" in detail && typeof detail.filePath === "string" && detail.filePath.length > 0) {
    return detail.filePath;
  }
  return undefined;
}

/** The verb a successful call folds under, or null when it keeps its own place. */
export function foldedWorkVerb(item: FoldInput): WorkVerb | null {
  if (item.status !== "completed") return null;
  // A patch names its files only inside the patch text; it keeps its row.
  if (item.name.toLowerCase() === "apply_patch") return null;
  const detail = item.detail;
  switch (detail.type) {
    case "unknown": {
      if (item.name.toLowerCase() !== "edit") return null;
      // Multi-file results represent one step without a single file-card path.
      const output = detail.output as { details?: { perFileResults?: unknown } } | null;
      const results = output?.details?.perFileResults;
      return Array.isArray(results) && results.length > 1 ? "edit" : null;
    }
    case "read": return pathOf(detail) ? "read" : null;
    case "edit": return pathOf(detail) ? "edit" : null;
    case "write": return pathOf(detail) ? "write" : null;
    case "shell": return detail.exitCode === undefined || detail.exitCode === null || detail.exitCode === 0 ? "command" : null;
    default: return null;
  }
}

/**
 * Whether a finished call failed or was canceled in a category the work card
 * folds instead of drawing as its own timeline row. Questions, plans, patches,
 * sub-agents, Paseo agent dispatches and user rejections keep their own rules.
 */
export function foldedWorkFailure(item: FoldInput): boolean {
  if (item.status === "running") return false;
  if (item.name.toLowerCase() === "apply_patch") return false;
  const mcp = mcpIdentity(item as ToolCallTimelineItem);
  const view = classifyTool({
    name: item.name,
    mcp,
    status: item.status,
    detail: item.detail as unknown as Record<string, unknown>,
    callId: item.callId,
    error: toolErrorText(item.error),
    questionData: timelineQuestionData(item as ToolCallTimelineItem),
  });
  if (view.rejected || view.error === REJECTED_TEXT) return false;
  if (readUserQuestions(view) || isQuestionTool(item.name)) return false;
  if (view.tool === "plan" || view.tool === "sub_agent" || view.agentStatus) return false;
  if (view.paseo?.tool === "create_agent" || view.paseo?.tool === "send_agent_prompt") return false;
  const shell = view.tool === "bash" || view.tool === "shell" || view.tool === "git";
  const failed = item.status === "canceled" || item.status === "failed" || view.status === "failed" ||
    (item.status === "completed" && shell && view.exitCode != null && view.exitCode !== 0);
  if (!failed) return false;
  switch (view.tool) {
    case "read":
    case "edit":
    case "write":
    case "bash":
    case "shell":
    case "git":
    case "search":
    case "fetch":
    case "mcp":
    case "worktree_setup":
    case "unknown":
      return true;
    case "paseo":
      return Boolean(view.paseo?.catalog || view.paseo?.agentOperation);
    case "activity":
      return view.activity?.workKind === "file" || view.activity?.workKind === "command";
    default:
      return false;
  }
}

/** The file a folded edit or write changed. */
export function foldedFilePath(item: FoldInput): string | undefined {
  return pathOf(item.detail);
}

/**
 * Whether the standard level moves folded steps and failures into the work
 * card. The plugin has to draw the assistant reply, which is where the card sits.
 */
export function standardFoldActive(preferences: Pick<EnhancerPreferences,
  "chatEnabled" | "timelineLevel" | "assistantMarkdown">): boolean {
  return preferences.chatEnabled && preferences.timelineLevel === "standard" &&
    preferences.assistantMarkdown;
}

/**
 * A call the work card folds in place of its row: a successful edit or write,
 * a running edit or write that will fold once it finishes, or a folded failure.
 */
export function foldsIntoWorkCard(item: FoldInput): boolean {
  if (item.status === "running") {
    if (item.detail.type === "unknown") return false;
    const pending = foldedWorkVerb({ ...item, status: "completed" });
    return pending === "edit" || pending === "write";
  }
  const verb = foldedWorkVerb(item);
  return verb === "edit" || verb === "write" || foldedWorkFailure(item);
}

/** Backwards-compatible alias for `foldsIntoWorkCard`. */
export const foldsIntoFileCard = foldsIntoWorkCard;
