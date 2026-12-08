import React from "react";
import { describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput,
    copyText: async () => {}, useToast: () => ({ show() {}, error() {} }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null), usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));

import { classifyTool } from "../../client/tools/classify";
import { summarizeTool } from "../../client/tools/summarize";
import { readPaseoResult } from "../../client/tools/paseo-result";
import { ToolCallout } from "../../client/components/tool-callouts";
import { buildThemeTokens } from "../../client/components/theme-tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === "string" ? child : text(child)).join("");
}
const row = (name: string, detail: Record<string, unknown>, status = "completed") =>
  summarizeTool(classifyTool({ name, callId: `c-${name}`, status, detail }));

describe("Paseo answers in a provider's wrapping", () => {
  it("reads Claude's `{ output: { ... } }`", () => {
    const agents = [{ id: "a1", title: "One", status: "idle" }, { id: "a2", title: "Two", status: "closed" }];
    expect(readPaseoResult({ output: { agents } })).toEqual({ agents });
    const summary = row("mcp__paseo__list_agents", { type: "unknown", input: {}, output: { output: { agents, serverId: "s" } } });
    expect(summary.target).toBe("2 agents");
  });

  it("reads Antigravity's JSON after its key=value summary lines", () => {
    const output = 'providers_count=2\nproviders_ids=claude,codex\n\n{\n  "providers": [{ "id": "claude", "label": "Claude", "enabled": true, "modes": [] },' +
      ' { "id": "codex", "label": "Codex", "enabled": true, "modes": [] }]\n}';
    expect((readPaseoResult(output)?.providers as unknown[]).length).toBe(2);
    expect(row("paseo.list_providers", { type: "unknown", input: {}, output }).target).toBe("2 available");
  });
});

describe("Antigravity call_mcp_tool", () => {
  const call = (output: string) => classifyTool({ name: "call_mcp_tool", callId: "m1", status: "completed",
    detail: { type: "shell", command: "MCP Tool find_projects", output } });

  it("is an MCP call, not a shell command", () => {
    const view = call('{"projects":[{"slug":"acme-web"}],"hasMore":false}');
    expect(view.tool).toBe("mcp");
    expect(view.mcp).toMatchObject({ server: "mcp", tool: "find_projects", result: { projects: [{ slug: "acme-web" }] } });
    expect(summarizeTool(view).verb).toBe("mcp / find_projects");
  });

  it("keeps a text answer and draws no empty arguments block", () => {
    const view = call("No projects found.");
    expect(view.mcp?.result).toBe("No projects found.");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: view, tokens, defaultExpanded: true })); });
    try {
      expect(text(renderer.root)).toContain("No projects found.");
      expect(text(renderer.root)).not.toContain("Input parameters");
    } finally { act(() => renderer.unmount()); }
  });

  it("leaves a real shell command alone", () => {
    expect(classifyTool({ name: "call_mcp_tool", status: "completed", detail: { type: "shell", command: "ls -la" } }).tool).toBe("shell");
  });
});

describe("Antigravity manage_task", () => {
  const task = (input: Record<string, unknown>) => row("manage_task", { type: "unknown", input, output: null });
  it.each([
    [{ Action: "status", TaskId: "conv-1/task-22" }, "Task status", "task-22"],
    [{ Action: "kill", TaskId: "conv-1/task-325" }, "Stop task", "task-325"],
    [{ Action: "list" }, "List tasks", undefined],
  ])("reads %j", (input, verb, target) => {
    expect(task(input)).toMatchObject({ verb, target });
  });
});

describe("Paseo schedule and workspace tools", () => {
  it("lists schedules", () => {
    const view = classifyTool({ name: "mcp__paseo__list_schedules", status: "completed", detail: { type: "unknown", input: {},
      output: { output: { schedules: [{ id: "6c40eed4", name: "Nightly check", status: "active" }, { id: "1a2b3c4d", name: "Weekly report" }] } } } });
    expect(summarizeTool(view)).toMatchObject({ verb: "Schedules", meta: ["2 schedules"] });
    expect(view.activity?.sections[0]?.text).toContain("Nightly check · active · `6c40eed4`");
  });

  it("counts an inspected schedule's runs from Antigravity's summary lines", () => {
    expect(row("paseo.inspect_schedule", { type: "unknown", input: { id: "316d13cb" }, output: "runs_count=37\nruns_ids=a,b" }))
      .toMatchObject({ verb: "Inspect schedule", target: "316d13cb", meta: ["37 runs"] });
  });

  it("archives a workspace", () => {
    expect(row("mcp__paseo__archive_workspace", { type: "unknown", input: { workspaceId: "wks_1" },
      output: { output: { workspaceId: "wks_1", archivedAgentIds: ["a", "b"], removedDirectory: true } } }))
      .toMatchObject({ verb: "Archived workspace", target: "wks_1", meta: ["2 agents", "directory removed"] });
  });

  it("keeps an oversized list_workspaces answer as text", () => {
    const view = classifyTool({ name: "mcp__paseo__list_workspaces", status: "completed", detail: { type: "unknown", input: {},
      output: { output: "Error: result exceeds maximum allowed tokens." } } });
    expect(summarizeTool(view)).toMatchObject({ verb: "Workspaces", meta: [] });
    expect(view.activity?.sections[0]?.text).toContain("exceeds maximum");
  });
});

describe("Claude Monitor", () => {
  it("reads as the watch it set up", () => {
    const view = classifyTool({ name: "Monitor", status: "completed", detail: { type: "unknown",
      input: { description: "Deploy progress", timeout_ms: 1_800_000, command: "tail -F /tmp/deploy.log" },
      output: { type: "command", command: "tail -F /tmp/deploy.log", output: "Monitor started (task bwwyx87pb, expires in 30m)." } } });
    expect(summarizeTool(view)).toMatchObject({ verb: "Monitor", target: "Deploy progress", meta: ["up to 30m", "bwwyx87pb"] });
    expect(view.activity?.sections.map((s) => s.label)).toEqual(["Command", "Result"]);
  });
});
