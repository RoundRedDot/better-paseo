import { describe, expect, it } from "vitest";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { classifyTool } from "../../client/tools/classify";
import { summarizeTool } from "../../client/tools/summarize";
import { transformToolCall } from "../../client/tools/transform";
import { showToolAtLevel } from "../../client/tools/timeline-level";

/** The call as the timeline hands it to the plugin, then as the row reads it. */
function drawn(item: Record<string, unknown>) {
  const result = transformToolCall({ item: item as unknown as ToolCallTimelineItem, phase: "complete" });
  const data = (result?.items[0] as { data?: Record<string, unknown> } | undefined)?.data;
  if (!data) throw new Error("left to the host");
  const view = classifyTool(data as never);
  return { view, summary: summarizeTool(view) };
}

const notice = (name: string, text: string) => ({ type: "tool_call", callId: `paseo-agent-message:${name}`, name,
  status: "completed", error: null, detail: { type: "plain_text", label: "Review the release", text } });

describe("Codex's supervisor notices", () => {
  it("draws agent_finished as the agent status card", () => {
    const { view, summary } = drawn(notice("agent_finished",
      "Agent 11111111-2222-3333-4444-555555555555 (Review the release) finished.\n\nServer: srv_test\n\n<agent-response>\nNo open items.\n</agent-response>"));
    expect(view.agentStatus).toMatchObject({ agentId: "11111111-2222-3333-4444-555555555555", title: "Review the release",
      status: "finished" });
    expect(view.agentStatus?.body).toContain("No open items.");
    expect(view.agentStatus?.body).not.toContain("<agent-response>");
    expect(summary.verb).toBe("Finished");
  });

  it.each([
    ["agent_needs_permission", "needs permission", "Needs permission"],
    ["agent_closed", "was closed", "Closed"],
    ["heartbeat", "finished", "Finished"],
  ])("reads %s", (name, phrase, verb) => {
    const { view, summary } = drawn(notice(name, `Agent a1 (Review the release) ${phrase}.\n\nbody`));
    expect(view.agentStatus?.title).toBe("Review the release");
    expect(summary.verb).toBe(verb);
  });

  it("leaves a notice-named call whose text is not a notice as it was", () => {
    const { view } = drawn(notice("heartbeat", "Still working on it."));
    expect(view.agentStatus).toBeUndefined();
  });

  it("shows the notices at every timeline level, as agent_message", () => {
    const item = notice("agent_finished", "Agent a1 (Review the release) finished.") as unknown as ToolCallTimelineItem;
    expect(showToolAtLevel(item, "simple")).toBe(true);
  });
});

describe("OMP", () => {
  it("draws eval as running code with its output", () => {
    const { view, summary } = drawn({ type: "tool_call", callId: "e1", name: "eval", status: "completed", error: null,
      detail: { type: "plain_text", label: "eval", text: "['calls', 'grep']\nNone" } });
    expect(summary).toMatchObject({ verb: "Run code", meta: ["2 lines"] });
    expect(view.activity?.sections[0]).toMatchObject({ label: "Output", format: "code" });
  });

  it("reads an answered ask that carries only the answers", () => {
    const { summary } = drawn({ type: "tool_call", callId: "a1", name: "ask", status: "completed", error: null,
      detail: { type: "plain_text", label: "Question", text: 'User answers:\n{\n  "action": "verify_then_map"\n}' } });
    expect(summary).toMatchObject({ verb: "Answered", target: "verify_then_map" });
  });

  it("keeps a waiting ask as a question", () => {
    const { view } = drawn({ type: "tool_call", callId: "a2", name: "ask", status: "running", error: null,
      detail: { type: "plain_text", label: "Question" } });
    expect(view.tool).not.toBe("activity");
  });
});
