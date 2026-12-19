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

import { classifyTool, type ToolCallView } from "../../client/tools/classify";
import { ToolCallout, ToolPreviewContent } from "../../client/components/tool-callouts";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });

function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === "string" ? child : text(child)).join("");
}
function button(root: ReactTestInstance, label: string) {
  return root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
}
const toggles = (root: ReactTestInstance, label: string) =>
  root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
function inHeader(root: ReactTestInstance, label: string) {
  const header = root.find((node) => node.props.testID === "timeline-row-actions");
  return header.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label).length === 1;
}
const hasButton = (root: ReactTestInstance, label: string) =>
  root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label).length > 0;

const HOSTS = { self: { serverId: "srv_self", label: "build-host" }, hosts: [] };
// OMP's answer: a summary line ahead of one line of JSON.
const hosts = (): ToolCallView => classifyTool({ name: "list_hosts", callId: "h1", status: "completed", detail: { type: "unknown",
  input: {}, output: { content: [{ type: "text", text: `hosts_count=0\n\n${JSON.stringify(HOSTS)}` }], details: HOSTS } } });
const workspace = (): ToolCallView => classifyTool({ name: "paseo.list_workspaces", callId: "w1", status: "completed", detail: { type: "unknown",
  input: { query: "acme" }, output: { content: [{ type: "text", text: '{"workspaces":[{"workspaceId":"wks_a","project":"acme","name":"main"}]}' }],
    structuredContent: { workspaces: [{ workspaceId: "wks_a", project: "acme", name: "main" }] } } } });

describe("a Paseo tool row's raw text", () => {
  it("keeps the arguments and the tool's own text", () => {
    expect(hosts().activity?.raw).toEqual({ output: `hosts_count=0\n\n${JSON.stringify(HOSTS)}` });
    // Text that is JSON through and through is laid out.
    expect(workspace().activity?.raw).toEqual({ input: '{\n  "query": "acme"\n}', outputLanguage: "json",
      output: JSON.stringify({ workspaces: [{ workspaceId: "wks_a", project: "acme", name: "main" }] }, null, 2) });
    // Claude's list_hosts sends no text, only the structured answer.
    const structured = classifyTool({ name: "mcp__paseo__list_hosts", status: "completed", detail: { type: "unknown", input: {},
      output: { content: [], structuredContent: HOSTS } } });
    expect(structured.activity?.raw).toEqual({ output: JSON.stringify(HOSTS, null, 2), outputLanguage: "json" });
  });

  it("toggles the expanded card between the laid-out body and the raw text", () => {
    updateEnhancerPreferences({ language: "en" });
    let view!: ReturnType<typeof TestRenderer.create>;
    act(() => { view = TestRenderer.create(React.createElement(ToolCallout, { data: hosts(), tokens, defaultExpanded: true })); });
    try {
      expect(text(view.root)).not.toContain("hosts_count=0");
      // One switch, in the card's header next to the copy buttons, not above the body.
      expect(toggles(view.root, "Show raw text")).toHaveLength(1);
      expect(inHeader(view.root, "Show raw text")).toBe(true);
      act(() => button(view.root, "Show raw text").props.onPress());
      expect(toggles(view.root, "Show formatted view")).toHaveLength(1);
      expect(inHeader(view.root, "Show formatted view")).toBe(true);
      expect(text(view.root)).toContain("hosts_count=0");
      expect(text(view.root)).toContain("Output");
      act(() => button(view.root, "Show formatted view").props.onPress());
      expect(text(view.root)).not.toContain("hosts_count=0");
      expect(hasButton(view.root, "Show raw text")).toBe(true);
    } finally { act(() => view.unmount()); resetEnhancerPreferences(); }
  });

  it("toggles in the details panel's toolbar too", () => {
    updateEnhancerPreferences({ language: "en" });
    let view!: ReturnType<typeof TestRenderer.create>;
    act(() => { view = TestRenderer.create(React.createElement(ToolPreviewContent, {
      data: workspace(), tokens, compact: false, resolvePath: (p: string) => p,
    })); });
    try {
      expect(text(view.root)).not.toContain('"workspaceId"');
      expect(view.root.findByProps({ testID: "hover-preview-start" }).findAll((node) =>
        (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Show raw text")).toHaveLength(0);
      expect(view.root.findByProps({ testID: "hover-preview-end" }).findAll((node) =>
        (node.type as unknown) === "Pressable").map((node) => node.props.accessibilityLabel)[0]).toBe("Show raw text");
      act(() => button(view.root, "Show raw text").props.onPress());
      expect(text(view.root)).toContain('"workspaceId"');
      expect(text(view.root)).toContain("Input");
      // One toggle only: the body inside does not add its own.
      expect(view.root.findAll((node) => (node.type as unknown) === "Pressable" &&
        node.props.accessibilityLabel === "Show formatted view")).toHaveLength(1);

    } finally { act(() => view.unmount()); resetEnhancerPreferences(); }
  });

  it("leaves rows without a raw call alone", () => {
    const monitor = classifyTool({ name: "Monitor", status: "completed", detail: { type: "unknown",
      input: { description: "Deploy", command: "tail -F /tmp/deploy.log" }, output: { type: "command", output: "Monitor started." } } });
    let view!: ReturnType<typeof TestRenderer.create>;
    act(() => { view = TestRenderer.create(React.createElement(ToolCallout, { data: monitor, tokens, defaultExpanded: true })); });
    try { expect(hasButton(view.root, "Show raw text")).toBe(false); } finally { act(() => view.unmount()); }
  });
});
