import { describe, expect, it } from "vitest";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { DEFAULT_PREFERENCES, parsePreferences } from "../../client/preferences";
import { classifyTool } from "../../client/tools/classify";
import { hostDropsItem } from "../../client/tools/host-dropped";
import { summarizeTool } from "../../client/tools/summarize";
import { transformToolCallAt } from "../../client/tools/transform";

function call(name: string, detail: ToolCallTimelineItem["detail"] = { type: "unknown", input: {}, output: null }) {
  return { type: "tool_call", name, detail, callId: name, status: "completed", error: null } as const;
}

describe("tool cards", () => {
  it.each(["simple", "standard", "detailed"] as const)("leaves Bots cards to the next transformer in %s", (timelineLevel) => {
    const preferences = { ...DEFAULT_PREFERENCES, timelineLevel };
    for (const name of ["mcp__bots__propose_changes", "bots.propose_skill", "bots_propose_routine", "bots__connect_app", "mcp__bots__show_card"]) {
      const item = call(name);
      expect(transformToolCallAt({ item, phase: "streaming" }, preferences)).toBeUndefined();
      expect(transformToolCallAt({ item, phase: "complete" }, preferences)).toBeUndefined();
      expect(hostDropsItem(item, preferences)).toBe(false);
    }
    for (const name of ["mcp__bots__other", "mcp__botsmith__propose_changes"]) {
      expect(transformToolCallAt({ item: call(name), phase: "complete" }, preferences)).toBeDefined();
    }
  });

  it("leaves exact tools and MCP servers listed in the saved preference", () => {
    const preferences = parsePreferences({ passThroughTools: " video.show, cards\n mcp__media__play " });
    expect(parsePreferences({}).passThroughTools).toBe("");
    expect(preferences.passThroughTools).toBe("video.show, cards\n mcp__media__play");
    for (const name of ["video.show", "mcp__media__play", "mcp__cards__draw", "cards.draw", "cards / draw"]) {
      const item = call(name);
      expect(transformToolCallAt({ item, phase: "complete" }, preferences)).toBeUndefined();
      expect(hostDropsItem(item, preferences)).toBe(false);
    }
    for (const name of ["video.stop", "mcp__media__info", "cardsmith.draw", "cards.md"]) {
      expect(transformToolCallAt({ item: call(name), phase: "complete" }, preferences)?.items).toEqual([]);
    }
  });

  it("matches mixed-case dotted service names through non-MCP-shaped results", () => {
    const preferences = parsePreferences({ passThroughTools: "MyServer" });
    for (const output of [null, "video ready", { path: "/tmp/demo.mp4" }]) {
      const item = call("myServer.Show", { type: "unknown", input: {}, output });
      expect(transformToolCallAt({ item, phase: output === null ? "streaming" : "complete" }, preferences)).toBeUndefined();
      expect(hostDropsItem(item, preferences)).toBe(false);
    }
  });

  it("does not withdraw a dotted handoff once its output arrives", () => {
    const preferences = parsePreferences({ passThroughTools: "paseo_video" });
    const running = { ...call("paseo_video.show_video"), status: "running" } as const;
    const complete = call(running.name, { type: "unknown", input: {}, output: { path: "/tmp/demo.mp4" } });
    expect(transformToolCallAt({ item: running, phase: "streaming" }, preferences)).toBeUndefined();
    expect(transformToolCallAt({ item: complete, phase: "complete" }, preferences)).toBeUndefined();
  });

  it("hands an OMP Bots card downstream without claiming other Bots tools", () => {
    expect(transformToolCallAt({ item: call("bots / show_card"), phase: "complete" }, DEFAULT_PREFERENCES)).toBeUndefined();
    expect(transformToolCallAt({ item: call("bots / other"), phase: "complete" }, DEFAULT_PREFERENCES)).toBeDefined();
  });

  it.each([
    ["other", { providerIdentifier: "Media", toolName: "Show", args: {} }],
    ["UseTool", { variant: "UseTool", tool_name: "Media__Show", tool_input: {} }],
  ] as const)("hands the original %s wrapper downstream by service or exact canonical tool", (name, input) => {
    for (const passThroughTools of ["media", "mcp__Media__Show"]) {
      const preferences = { ...DEFAULT_PREFERENCES, passThroughTools };
      const item = call(name, { type: "unknown", input, output: null });
      expect(transformToolCallAt({ item, phase: "complete" }, preferences)).toBeUndefined();
      expect(item.name).toBe(name);
    }
  });

  it("accepts Chinese commas", () => {
    const preferences = parsePreferences({ passThroughTools: "video.show，cards.draw" });
    for (const name of ["video.show", "cards.draw"]) {
      expect(transformToolCallAt({ item: call(name), phase: "complete" }, preferences)).toBeUndefined();
    }
  });

  it("bounds saved input without interpreting a partial entry", () => {
    const atLimit = "x".repeat(2000);
    expect(parsePreferences({ passThroughTools: atLimit }).passThroughTools).toBe(atLimit);
    expect(parsePreferences({ passThroughTools: "video.show," + atLimit }).passThroughTools).toBe("");
  });

  it.each(["simple", "standard"] as const)("projects Cursor Create Plan with its label and saved path in %s", (timelineLevel) => {
    const preferences = { ...DEFAULT_PREFERENCES, timelineLevel };
    const title = "Create Plan: example";
    const text = "Plan saved to file:///home/alice/.cursor/plans/example.plan.md";
    const complete = { ...call("other", { type: "plain_text", label: title, text }), metadata: { kind: "other", title } };
    const running: ToolCallTimelineItem = { ...call("other"), status: "running", metadata: { kind: "other", title } };
    const completedRow = transformToolCallAt({ item: complete, phase: "complete" }, preferences)?.items[0];
    expect(completedRow).toMatchObject({ type: "plugin", kind: "omp-tool-call", data: { detail: { label: title, text } } });
    if (completedRow?.type !== "plugin") throw new Error("Expected a tool row");
    expect(summarizeTool(classifyTool(completedRow.data as unknown as Parameters<typeof classifyTool>[0]))).toMatchObject({ verb: title, target: text });
    expect(transformToolCallAt({ item: running, phase: "streaming" }, preferences)?.items[0]).toMatchObject({
      type: "plugin", kind: "omp-tool-call", data: { name: title, status: "running" },
    });
    for (const name of ["CreatePlan", "create_plan", "cursor/create_plan", "Create Plan"]) {
      expect(transformToolCallAt({ item: call(name), phase: "complete" }, preferences)?.items).toHaveLength(1);
    }
    for (const item of [
      call("other", { type: "plain_text", label: "Create Planter", text: "unrelated" }),
      { ...call("unrelated"), metadata: { title } },
    ]) {
      expect(transformToolCallAt({ item, phase: "complete" }, preferences)?.items).toEqual([]);
    }
  });

  // The saved shape from a Paseo 0.19.1 Cursor plan-mode session (#68): a think row, no path.
  it.each(["simple", "standard"] as const)("keeps Cursor's CreatePlan think row and hides ordinary thinking in %s", (timelineLevel) => {
    const preferences = { ...DEFAULT_PREFERENCES, timelineLevel };
    const text = "# Plan\n\n- [ ] step";
    const think = (label: string | undefined, title: string | undefined): ToolCallTimelineItem => ({
      ...call("think", { type: "plain_text", ...(label !== undefined && { label }), icon: "brain", text }),
      ...(title !== undefined && { metadata: { kind: "think", title } }),
    });
    for (const item of [think("CreatePlan", "CreatePlan"), think(" createplan ", "CREATEPLAN")]) {
      expect(transformToolCallAt({ item, phase: "complete" }, preferences)?.items[0])
        .toMatchObject({ type: "plugin", kind: "omp-tool-call", data: { name: "think", detail: { text } } });
    }
    // Only the saved shape is evidenced: plain_text with both label and title. Anything less stays hidden.
    const unknownThink: ToolCallTimelineItem = { ...call("think"), metadata: { kind: "think", title: "CreatePlan" } };
    for (const item of [think("CreatePlan", undefined), think(undefined, "CreatePlan"), think("CreatePlan", "Thinking"),
      think("Thinking", "Thinking"), think(undefined, undefined), think("CreatePlanner", "CreatePlanner"), unknownThink]) {
      expect(transformToolCallAt({ item, phase: "complete" }, preferences)?.items).toEqual([]);
    }
  });

  it.each(["simple", "standard", "detailed"] as const)("keeps Antigravity ask_question as a question row in %s", (timelineLevel) => {
    const preferences = { ...DEFAULT_PREFERENCES, timelineLevel };
    const detail = {
      type: "unknown" as const,
      input: { questions: [{ is_multi_select: false, options: ["(Recommended) Continue", "Stop"], question: "How should we proceed?" }] },
      output: null,
    };
    const completed = call("ask_question", detail);
    const running: ToolCallTimelineItem = { ...completed, status: "running" };
    const row = transformToolCallAt({ item: completed, phase: "complete" }, preferences)?.items[0];
    expect(row).toMatchObject({ type: "plugin", kind: "omp-tool-call", data: { name: "ask_question", status: "completed" } });
    if (row?.type !== "plugin") throw new Error("Expected a tool row");
    expect(summarizeTool(classifyTool(row.data as unknown as Parameters<typeof classifyTool>[0]))).toMatchObject({
      verb: "Ask",
      target: "How should we proceed?",
    });
    expect(transformToolCallAt({ item: running, phase: "streaming" }, preferences)?.items).toHaveLength(1);
    expect(hostDropsItem(completed, preferences)).toBe(false);
    expect(hostDropsItem(running, preferences)).toBe(false);
  });
});

it("hands off structured identities even when the display name differs", () => {
  const item = { ...call("Alias"), mcp: { server: "Media", tool: "Show" } };
  for (const passThroughTools of ["media", "media.show", "media / show", "mcp__media__show", "alias"]) {
    expect(transformToolCallAt({ item, phase: "complete" }, { ...DEFAULT_PREFERENCES, passThroughTools })).toBeUndefined();
  }
  const bots = { ...item, mcp: { server: "bots", tool: "show_card" } };
  expect(transformToolCallAt({ item: bots, phase: "streaming" }, DEFAULT_PREFERENCES)).toBeUndefined();
  const other = { ...item, name: "bots.show_card" };
  expect(transformToolCallAt({ item: other, phase: "complete" }, DEFAULT_PREFERENCES)).toBeDefined();
});
