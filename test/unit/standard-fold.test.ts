import { describe, expect, it } from "vitest";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { transformToolCallAt } from "../../client/tools/transform";
import { foldedWorkFailure, foldedWorkVerb, standardFoldActive } from "../../client/tools/standard-fold";
import { DEFAULT_PREFERENCES, type EnhancerPreferences } from "../../client/preferences";

function call(name: string, detail: ToolCallTimelineItem["detail"], status: ToolCallTimelineItem["status"] = "completed"): ToolCallTimelineItem {
  return { type: "tool_call", name, callId: `${name}-${status}`, status, error: status === "failed" ? "boom" : null, detail } as ToolCallTimelineItem;
}

const FOLDING: EnhancerPreferences = { ...DEFAULT_PREFERENCES, timelineLevel: "standard", assistantMarkdown: true };
const rows = (item: ToolCallTimelineItem, preferences: EnhancerPreferences) =>
  transformToolCallAt({ item, phase: "complete" }, preferences)?.items.length ?? -1;

const edit = call("Edit", { type: "edit", filePath: "a.ts", unifiedDiff: "@@\n-a\n+b" });
const write = call("Write", { type: "write", filePath: "b.ts", content: "x\n" });

describe("standard work card fold", () => {
  it("folds only completed multi-file edit results into the standard card", () => {
    const perFileResults = [{ path: "a.ts" }, { path: "b.ts" }];
    const detail = { type: "unknown", input: {}, output: { details: { perFileResults } } } as const;
    const batch = call("edit", detail);
    expect(rows(batch, FOLDING)).toBe(0);
    expect(rows(batch, { ...FOLDING, timelineLevel: "detailed" })).toBe(1);
    expect(rows(batch, { ...FOLDING, assistantMarkdown: false })).toBe(1);
    expect(rows(call("edit", detail, "running"), FOLDING)).toBe(1);
    expect(rows(call("edit", { type: "unknown", input: {}, output: null }), FOLDING)).toBe(1);
    expect(foldedWorkVerb(call("other", detail))).toBeNull();
  });

  it("drops successful edit and write rows while the plugin draws assistant replies", () => {
    expect(rows(edit, FOLDING)).toBe(0);
    expect(rows(write, FOLDING)).toBe(0);
  });

  it("draws no row for an edit or write still running: it would vanish into the card once it succeeds", () => {
    expect(rows(call("Edit", { type: "edit", filePath: "a.ts" }, "running"), FOLDING)).toBe(0);
    expect(rows(call("Write", { type: "write", filePath: "b.ts", content: "" }, "running"), FOLDING)).toBe(0);
    // Without a path it would not fold, so it keeps its row; so does a running patch.
    expect(rows(call("Edit", { type: "edit", filePath: "" }, "running"), FOLDING)).toBe(1);
    expect(rows(call("apply_patch", { type: "edit", filePath: "a.ts", unifiedDiff: "@@" }, "running"), FOLDING)).toBe(1);
    expect(rows(call("Edit", { type: "edit", filePath: "a.ts" }, "running"), { ...FOLDING, timelineLevel: "detailed" })).toBe(1);
  });

  it("folds failed file, shell, search, fetch and MCP calls into the work card at standard", () => {
    for (const item of [
      call("Read", { type: "read", filePath: "missing.swift" }, "failed"),
      call("Edit", { type: "edit", filePath: "a.ts" }, "failed"),
      call("Edit", { type: "edit", filePath: "a.ts" }, "canceled"),
      call("Bash", { type: "shell", command: "npm test", exitCode: 1 }),
      call("Bash", { type: "shell", command: "python3 - << 'PY'", output: "Traceback" }, "failed"),
      call("Grep", { type: "search", query: "foo" }, "failed"),
      call("WebFetch", { type: "fetch", url: "https://example.com" }, "failed"),
      { ...call("mcp__docs__lookup", { type: "unknown", input: {}, output: null }, "failed"), mcp: { server: "docs", tool: "lookup" } },
    ]) {
      expect(foldedWorkFailure(item)).toBe(true);
      expect(rows(item, FOLDING)).toBe(0);
      // When the plugin does not draw replies (no work card anchor), failed rows stay visible.
      expect(rows(item, { ...FOLDING, assistantMarkdown: false })).toBe(1);
      expect(rows(item, { ...FOLDING, timelineLevel: "detailed" })).toBe(1);
    }
  });

  it("keeps patches, questions, plans, sub-tasks and rejected calls as rows", () => {
    const rejected = {
      ...call("Bash", { type: "shell", command: "rm -rf build" }, "failed"),
      error: "The user doesn't want to proceed with this tool use. The tool use was rejected",
    };
    for (const item of [
      call("apply_patch", { type: "edit", filePath: "a.ts", unifiedDiff: "@@\n-a\n+b" }),
      call("apply_patch", { type: "unknown", input: {}, output: null }),
      call("apply_patch", { type: "edit", filePath: "a.ts" }, "failed"),
      call("request_user_input", { type: "plain_text", text: "question" }),
      call("request_user_input", { type: "plain_text", text: "question" }, "failed"),
      call("ask_question", { type: "unknown", input: { questions: [{ question: "Proceed?", options: ["Yes", "No"] }] }, output: null }),
      call("ask_question", { type: "unknown", input: { questions: [{ question: "Proceed?", options: ["Yes", "No"] }] }, output: null }, "failed"),
      call("plan_approval", { type: "plan", text: "plan" }),
      call("Agent", { type: "sub_agent", description: "work", log: "" }),
      call("Agent", { type: "sub_agent", description: "work", log: "" }, "failed"),
      { ...call("create_agent", { type: "unknown", input: { title: "child", provider: "codex/sol", initialPrompt: "hi" }, output: { isError: true } }, "failed"),
        mcp: { server: "paseo", tool: "create_agent" } },
      rejected,
    ]) {
      expect(foldedWorkFailure(item)).toBe(false);
    }
    expect(rows(call("apply_patch", { type: "edit", filePath: "a.ts", unifiedDiff: "@@\n-a\n+b" }), FOLDING)).toBe(1);
    expect(rows(call("request_user_input", { type: "plain_text", text: "question" }), FOLDING)).toBe(1);
    expect(rows(call("ask_question", { type: "unknown", input: { questions: [{ question: "Proceed?", options: ["Yes", "No"] }] }, output: null }), FOLDING)).toBe(1);
    expect(rows(call("ask_question", { type: "unknown", input: { questions: [{ question: "Proceed?", options: ["Yes", "No"] }] }, output: null }), { ...FOLDING, timelineLevel: "simple" })).toBe(1);
    expect(rows(call("plan_approval", { type: "plan", text: "plan" }), FOLDING)).toBe(1);
    expect(rows(call("Agent", { type: "sub_agent", description: "work", log: "" }), FOLDING)).toBe(1);
  });

  it("keeps today's standard rows when the plugin does not draw replies", () => {
    expect(rows(edit, { ...FOLDING, assistantMarkdown: false })).toBe(1);
    expect(rows(write, { ...FOLDING, assistantMarkdown: false })).toBe(1);
    expect(rows(edit, { ...FOLDING, chatEnabled: false })).toBe(1);
  });

  it("leaves simple and detailed as they were", () => {
    expect(rows(edit, { ...FOLDING, timelineLevel: "detailed" })).toBe(1);
    expect(rows(write, { ...FOLDING, timelineLevel: "detailed" })).toBe(1);
    expect(rows(edit, { ...FOLDING, timelineLevel: "simple" })).toBe(0);
    const read = call("Read", { type: "read", filePath: "a.ts" });
    expect(rows(read, { ...FOLDING, timelineLevel: "detailed" })).toBe(1);
    expect(rows(read, FOLDING)).toBe(0);
  });

  it("folds by status, detail type, exit code and path only", () => {
    expect(foldedWorkVerb(call("Read", { type: "read", filePath: "a.ts" }))).toBe("read");
    expect(foldedWorkVerb(edit)).toBe("edit");
    expect(foldedWorkVerb(write)).toBe("write");
    expect(foldedWorkVerb(call("Bash", { type: "shell", command: "ls", exitCode: 0 }))).toBe("command");
    expect(foldedWorkVerb(call("Bash", { type: "shell", command: "ls", exitCode: 2 }))).toBeNull();
    expect(foldedWorkVerb(call("Edit", { type: "edit", filePath: "" }))).toBeNull();
    expect(foldedWorkVerb(call("Bash", { type: "shell", command: "ls" }, "running"))).toBeNull();
  });

  it("is active at standard while the plugin draws replies", () => {
    expect(standardFoldActive(FOLDING)).toBe(true);
    expect(standardFoldActive(DEFAULT_PREFERENCES)).toBe(true);
    expect(standardFoldActive({ ...DEFAULT_PREFERENCES, assistantMarkdown: false })).toBe(false);
    expect(standardFoldActive({ ...FOLDING, timelineLevel: "detailed" })).toBe(false);
  });
});
