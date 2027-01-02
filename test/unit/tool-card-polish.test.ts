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

  // The screenshot's shape: a bare name (OMP), `key=value` lines, then the record on one line.
  const WORKSPACE = { workspaceId: "wks_4aee32d0", projectId: "prj_f626", project: "acme-deploy", name: "Fix the address format",
    title: "Fix the address format", cwd: "/Users/dev/acme/acme-deploy", isolation: "local", kind: "local_checkout", branch: "main",
    baseBranch: null, background: false, labels: [], metadata: {}, status: "running", activityAt: null,
    createdAt: "2026-12-11T13:21:30.717Z", updatedAt: "2026-12-11T13:21:36.866Z", lastUserMessageAt: "2026-12-11T13:44:09.644Z",
    serverId: "srv_fixture" };

  it.each([
    ["a bare name with summary lines", "inspect_workspace", `labels_count=0\n\n${JSON.stringify(WORKSPACE)}`],
    ["Claude's MCP name", "mcp__paseo__inspect_workspace", { content: [{ type: "text", text: JSON.stringify(WORKSPACE) }] }],
    ["Codex's dotted name", "paseo.inspect_workspace", { structuredContent: WORKSPACE }],
  ])("reads an inspected workspace from %s", (_shape, name, output) => {
    const view = classifyTool({ name, status: "completed", detail: { type: "unknown", input: {}, output } });
    expect(summarizeTool(view)).toMatchObject({ verb: "Inspect workspace", target: "Fix the address format", meta: ["acme-deploy", "main"] });
    const [facts, directory, ...rest] = view.activity!.sections;
    expect(facts).toMatchObject({ format: "markdown" });
    expect(facts!.text).toContain("- **Project** acme-deploy");
    expect(facts!.text).toContain("- **Branch** `main`");
    expect(facts!.text).toContain("- **Status** running");
    expect(facts!.text).toContain("- **Isolation** local · local checkout");
    expect(facts!.text).toContain("- **ID** `wks_4aee32d0`");
    const last = new Date(WORKSPACE.lastUserMessageAt);
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(facts!.text).toContain(`- **Last message** ${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())} ` +
      `${pad(last.getHours())}:${pad(last.getMinutes())}`);
    // Nothing to say is left out: no labels, no base branch, not a background workspace, empty metadata.
    expect(facts!.text).not.toMatch(/Labels|from|Background/);
    expect(directory).toEqual({ label: "Directory", text: "/Users/dev/acme/acme-deploy", format: "path" });
    expect(rest).toEqual([]);
  });

  it("shows labels, the base branch and metadata when a workspace has them", () => {
    const view = classifyTool({ name: "inspect_workspace", status: "completed", detail: { type: "unknown", input: {},
      output: JSON.stringify({ ...WORKSPACE, baseBranch: "main", branch: "fix/address", labels: ["ui", { key: "owner", value: "qa" }],
        metadata: { ticket: "ACME-1" } }) } });
    const facts = view.activity!.sections[0]!.text;
    expect(facts).toContain("- **Branch** `fix/address` from `main`");
    expect(facts).toContain("- **Labels** `ui` `owner=qa`");
    expect(view.activity!.sections.at(-1)).toMatchObject({ label: "Metadata", format: "code", language: "json" });
  });

  it("keeps an inspect_workspace answer it cannot read as text", () => {
    const view = classifyTool({ name: "inspect_workspace", status: "completed", detail: { type: "unknown",
      input: { workspaceId: "wks_1" }, output: "Error: workspace not found" } });
    expect(summarizeTool(view)).toMatchObject({ verb: "Inspect workspace", target: "wks_1", meta: [] });
    expect(view.activity?.sections).toEqual([{ text: "Error: workspace not found", format: "code" }]);
  });

  it("draws no empty `{}` for a call without arguments", () => {
    const view = classifyTool({ name: "some_tool", status: "completed", detail: { type: "unknown", input: {}, output: "done" } });
    expect(view.tool).toBe("unknown");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: view, tokens, defaultExpanded: true })); });
    try {
      expect(text(renderer.root)).toContain("done");
      expect(text(renderer.root)).not.toContain("Input");
      expect(text(renderer.root)).not.toContain("{}");
    } finally { act(() => renderer.unmount()); }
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

it("rounds only the outside corners of touching timeline surfaces", async () => {
  const { timelineCardSurface } = await import("../../client/ui/timeline-card");
  const radius = timelineCardSurface(tokens).borderRadius;
  expect(radius).toBeGreaterThan(0);
  for (const position of ["first", "middle", "last"] as const) {
    const style = timelineCardSurface(tokens, position);
    const top = position === "first" ? radius : 0;
    const bottom = position === "last" ? radius : 0;
    expect(style).toEqual({ backgroundColor: tokens.v2.surfaceCode,
      borderTopLeftRadius: top, borderTopRightRadius: top,
      borderBottomLeftRadius: bottom, borderBottomRightRadius: bottom });
  }
});
