/**
 * Antigravity's `update_steps`: the agent's plan as a list of steps, each a
 * title and a status, sent whole on every change. Read here into the
 * checklist the todo card already draws, so the call shows as a list rather
 * than its JSON; the JSON stays one toggle away.
 *
 * Pure: no React, no host hooks.
 */
import type { TaskListData, TaskStatus } from "../../shared/contracts";
import type { ToolCallView } from "./classify";

const STEP_TOOLS = new Set(["update_steps"]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}

/** Antigravity says `done` and `in_progress`; the rest are read the way other providers spell them. */
function stepStatus(value: unknown): TaskStatus {
  const status = typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  switch (status) {
    case "done": case "completed": case "complete": case "finished": case "success": case "succeeded":
      return "completed";
    case "in_progress": case "inprogress": case "running": case "active": case "doing": case "started":
      return "in_progress";
    case "blocked": case "failed": case "error": case "errored":
      return "blocked";
    default:
      return "pending";
  }
}

/** The steps a call carries, or undefined unless it is `update_steps` with a list of titled steps. */
export function readStepList(call: Pick<ToolCallView, "name" | "input">): TaskListData | undefined {
  if (!STEP_TOOLS.has(call.name?.toLowerCase() ?? "")) return undefined;
  const steps = record(jsonValue(call.input))?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return undefined;
  const tasks: TaskListData["tasks"] = [];
  for (let index = 0; index < steps.length; index++) {
    const step = record(steps[index]);
    const title = typeof step?.title === "string" ? step.title.trim() : "";
    if (!title) return undefined;
    tasks.push({ id: `step-${index}`, title, phase: "Execution", status: stepStatus(step?.status) });
  }
  return { id: "update-steps", phaseName: "Steps", tasks };
}
