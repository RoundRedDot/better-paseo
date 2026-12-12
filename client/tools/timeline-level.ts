import { mcpIdentity } from "./mcp-identity";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import type { TimelineLevel } from "../preferences";
import { classifyTool } from "./classify";
import { AGENT_NOTICE_NAMES } from "./agent-message";
import { foldsIntoFileCard } from "./standard-fold";

const QUESTION_NAMES = new Set(["askuserquestion", "request_user_input", "request_user_input_async", "ask", "ask_user", "ask_user_question", "question"]);
const PLAN_NAMES = new Set(["plan_approval", "exitplanmode", "exit_plan_mode", "createplan", "create_plan", "cursor/create_plan"]);
const CREATE_PLAN_TITLE = /^create plan(?::|$)/i;

export function isCursorPlanTitle(title: string | undefined): title is string {
  return title !== undefined && CREATE_PLAN_TITLE.test(title);
}

/** Cursor's ACP Create Plan call can arrive under the generic name "other". */
export function cursorPlanTitle(item: ToolCallTimelineItem): string | undefined {
  if (item.name.toLowerCase() !== "other") return undefined;
  const { detail, metadata } = item;
  if (detail.type !== "plain_text" && detail.type !== "unknown") return undefined;
  const label = detail.type === "plain_text" ? detail.label?.trim() : undefined;
  if (isCursorPlanTitle(label)) return label;
  const title = typeof metadata?.title === "string" ? metadata.title.trim() : undefined;
  if (isCursorPlanTitle(title)) return title;
}

/**
 * Paseo 0.19 saves Cursor's Create Plan call as a think row labelled
 * `CreatePlan` in both its label and its title, with the plan Markdown as
 * its text (#68). Other thinking stays hidden.
 */
function isCursorThinkPlan(item: ToolCallTimelineItem): boolean {
  if (item.name.toLowerCase() !== "think") return false;
  const { detail, metadata } = item;
  if (detail.type !== "plain_text") return false;
  const title = typeof metadata?.title === "string" ? metadata.title : undefined;
  return [detail.label, title].every((value) => value?.trim().toLowerCase() === "createplan");
}

/**
 * Visibility depends only on the call and the preferences, so history and
 * live updates agree. `foldEdits`: the standard level draws successful edits
 * and writes on the assistant reply's work card (`standardFoldActive`), not as rows.
 */
export function showToolAtLevel(item: ToolCallTimelineItem, level: TimelineLevel, foldEdits = false): boolean {
  if (level === "detailed") return true;
  const mcp = mcpIdentity(item);
  const name = mcp ? "" : item.name.toLowerCase();
  if (name === "agent_message" || AGENT_NOTICE_NAMES.has(name) || QUESTION_NAMES.has(name) || Array.isArray(item.metadata?.questions)) return true;
  if (item.detail.type === "plan" || PLAN_NAMES.has(name) || isCursorPlanTitle(name.trim()) || (!mcp && (cursorPlanTitle(item) || isCursorThinkPlan(item)))) return true;
  if (level === "simple" && name !== "hub") return false;
  const tool = classifyTool({ mcp, name: item.name, status: item.status, detail: item.detail, error: typeof item.error === "string" ? item.error : undefined });
  // The hub jobs row also feeds the existing background-work card.
  if (tool.hub?.kind === "jobs") return true;
  if (level === "simple") return false;
  if (foldEdits && foldsIntoFileCard(item)) return false;
  return tool.status === "failed" || ((tool.tool === "bash" || tool.tool === "shell" || tool.tool === "git") && tool.exitCode !== undefined && tool.exitCode !== 0) ||
    ["edit", "write", "sub_agent"].includes(tool.tool) ||
    tool.paseo?.tool === "create_agent" || tool.paseo?.tool === "send_agent_prompt" ||
    name === "apply_patch" || name === "agent_message" || name === "task_notification" ||
    /(?:^|[._/])(?:create_agent|send_agent_prompt)(?:$)/.test(name) ||
    /(?:^|__)paseo__\w*(?:create_agent|send_agent_prompt)$/.test(name);
}
