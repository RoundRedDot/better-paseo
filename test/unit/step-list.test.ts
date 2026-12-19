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
import { readStepList } from "../../client/tools/step-list";
import { summarizeTool } from "../../client/tools/summarize";
import { ToolCallout, ToolPreviewContent, toolCallIconName } from "../../client/components/tool-callouts";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });

// Antigravity's call as the daemon reports it: named by the tool, the steps in its input.
const steps = [
  { status: "done", title: "Survey the agent ecosystem" },
  { status: "done", title: "Check native CLI tools" },
  { status: "in_progress", title: "Compare install paths" },
  { status: "pending", title: "Write the report" },
];
const call = (input: unknown = { steps }, status = "completed") => classifyTool({
  name: "update_steps", callId: "steps-1", status, detail: { type: "unknown", input },
});
function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === "string" ? child : text(child)).join("");
}
function button(root: ReactTestInstance, label: string) {
  return root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
}

describe("update_steps", () => {
  it("reads each step's title and status", () => {
    expect(readStepList(call())!.tasks.map((task) => [task.title, task.status])).toEqual([
      ["Survey the agent ecosystem", "completed"],
      ["Check native CLI tools", "completed"],
      ["Compare install paths", "in_progress"],
      ["Write the report", "pending"],
    ]);
  });

  it("reads steps sent as a JSON string", () => {
    expect(readStepList(call(JSON.stringify({ steps })))?.tasks).toHaveLength(4);
  });

  it.each([
    ["no steps", { steps: [] }],
    ["an untitled step", { steps: [{ status: "done" }] }],
    ["no list", { steps: "x" }],
  ])("leaves a call with %s to the generic card", (_label, input) => {
    expect(readStepList(call(input))).toBeUndefined();
  });

  it("leaves another tool's steps alone", () => {
    const other = classifyTool({ name: "something_else", status: "completed", detail: { type: "unknown", input: { steps } } });
    expect(readStepList(other)).toBeUndefined();
  });

  it("names the row by its progress and the step under way", () => {
    const summary = summarizeTool(call());
    expect(summary.verb).toBe("Update steps");
    expect(summary.target).toBe("Compare install paths");
    expect(summary.meta).toEqual(["2/4"]);
    expect(toolCallIconName(call())).toBe("ListChecks");
  });

  it("draws the steps as a checklist and toggles to the raw JSON and back", () => {
    updateEnhancerPreferences({ language: "en" });
    let view!: ReturnType<typeof TestRenderer.create>;
    act(() => { view = TestRenderer.create(React.createElement(ToolCallout, { data: call(), tokens, defaultExpanded: true })); });
    try {
      const list = () => view.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "step-list");
      expect(list()).toHaveLength(1);
      expect(text(list()[0]!)).toContain("Compare install paths");
      expect(text(view.root)).not.toContain('"status"');
      // The switch sits once, in the card's header actions.
      const header = () => view.root.find((node) => node.props.testID === "timeline-row-actions");
      const labelled = (root: ReactTestInstance, label: string) =>
        root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
      expect(labelled(view.root, "Show raw data")).toHaveLength(1);
      expect(labelled(header(), "Show raw data")).toHaveLength(1);
      act(() => button(view.root, "Show raw data").props.onPress());
      expect(labelled(header(), "Show steps")).toHaveLength(1);
      expect(list()).toHaveLength(0);
      expect(text(view.root)).toContain("Input");
      act(() => button(view.root, "Show steps").props.onPress());
      expect(list()).toHaveLength(1);
    } finally { act(() => view.unmount()); resetEnhancerPreferences(); }
  });

  it("toggles in the preview too", () => {
    updateEnhancerPreferences({ language: "en" });
    let view!: ReturnType<typeof TestRenderer.create>;
    act(() => { view = TestRenderer.create(React.createElement(ToolPreviewContent, {
      data: call(), tokens, compact: false, resolvePath: (p: string) => p,
    })); });
    try {
      expect(view.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "step-list")).toHaveLength(1);
      expect(view.root.findByProps({ testID: "hover-preview-start" }).findAll((node) =>
        (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Show raw data")).toHaveLength(0);
      expect(view.root.findByProps({ testID: "hover-preview-end" }).findAll((node) =>
        (node.type as unknown) === "Pressable").map((node) => node.props.accessibilityLabel)[0]).toBe("Show raw data");
      act(() => button(view.root, "Show raw data").props.onPress());
      expect(view.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "step-list")).toHaveLength(0);

    } finally { act(() => view.unmount()); resetEnhancerPreferences(); }
  });
});
