import { nativeProseText } from "./helpers/native-prose-text";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { ProviderIcon: "ProviderIcon", Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput,
    copyText: clipboard.copyText, useToast: () => ({ show: clipboard.show, error: clipboard.error }) };
});
const host = vi.hoisted(() => {
  const respondToPermission = vi.fn(async (_options: unknown) => {});
  const rpc = vi.fn(async (_input: unknown) => ({ state: "done", translation: "译文\n\n完整内容", targetLanguageCode: "zh-CN", origin: "https://example.test", model: "test" }));
  return { rpc, cwd: null as string | null, agent: null as Record<string, unknown> | null, respondToPermission,
    providers: { listModels: vi.fn(), listModes: vi.fn() }, agents: { ref: vi.fn((_id: string) => ({ respondToPermission })) } };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: (_id: string, select: (agent: Record<string, unknown>) => unknown) =>
    host.agent ? select(host.agent) : host.cwd === null ? null : select({ cwd: host.cwd }),
  useWorkspace: () => undefined,
  useRpc: () => host.rpc, usePaseo: () => host,
  useSettings: () => ({ status: "loading" }),
}));
import { buildThemeTokens, withAlpha } from "../../client/components/theme-tokens";
import { Glyph } from "../../client/components/glyph";
import { ToolPreviewContent } from "../../client/components/tool-callouts";
import { HoverPreviewHeader, PreviewChromeContext, PreviewPanelSample } from "../../client/ui/hover-preview";
import { PaseoToolCallout } from "../../client/components/paseo-tool-callouts";
import { createBodyScroll } from "../../client/details/shell/body-handover";
import { ProseRedrawContext } from "../../client/ui/prose-text";
import { DetailsShellContext } from "../../client/details/contracts";
import { ToolbarButton, ToolbarItem, TOOLBAR_TOOLTIP_MS } from "../../client/ui/toolbar-button";
import { FooterDetails } from "../../client/components/footer-details";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { classifyTool } from "../../client/tools/classify";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { DisclosureHeader } from "../../client/ui/disclosure-header";
import { PreviewLines } from "../../client/ui/preview-lines";
import { ToolCallout } from "../../client/components/tool-callouts";
import { AgentDivider, AgentIdentityStrip } from "../../client/components/agent-card-content";
import { defaultToolExpanded } from "../../client/tools/disclosure";
import { AGENT_STATUS_LABEL, AGENT_STATUS_ICON, type AgentStatus } from "../../client/tools/agent-status";
import * as web from "../../client/web";
import { PREVIEW_OPEN_MS } from "../../client/ui/hover-preview";
import { summarizeTool } from "../../client/tools/summarize";
import type { AgentMessage } from "../../client/tools/agent-message";

import { publishTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";
import { resetTranslationStoreForTests } from "../../client/translation/store";
import { SelectionTranslationContext } from "../../client/translation/selection";
import { StyleSheet } from "react-native";
import { Dimensions } from "./helpers/rn-mock";
import { seedMarkBitmaps } from "../../client/components/marks";
import * as input from "../../client/ui/use-input-capabilities";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });

const agentId = "db43c484-e0ea-4ae2-94f9-6f5261234567";
const prompt = "# Review\n\n**Read only**\n\n" + Array.from({ length: 80 }, (_, i) => `Line ${i}`).join("\n");
function agentView(theme = tokens, title = "Review", settings?: Record<string, unknown>, provider = "cursor/grok-4.7", output = agentId, status = "completed") {
  const data = classifyTool({ callId: "create", name: "paseo.create_agent", status, detail: {
    type: "unknown", input: { title, provider, initialPrompt: prompt, settings }, output,
  } });
  return React.createElement(PreviewPanelSample, { tokens: theme,
    children: React.createElement(ToolPreviewContent, { data, tokens: theme, compact: false, resolvePath: (path) => path }),
  });
}
let renderer: ReturnType<typeof TestRenderer.create> | undefined;
function textOf(value: unknown): string {
  const native = nativeProseText(value);
  if (native !== undefined) return native;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("");
  if (value && typeof value === "object" && "children" in value) return textOf(value.children);
  return "";
}
async function press(label: string) {
  const button = renderer!.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
  await act(async () => button.props.onPress());
}
beforeEach(() => {
  vi.clearAllMocks();
  host.cwd = null;
  host.agent = null;
  resetTranslationSettingsStoreForTests();
  resetTranslationStoreForTests();
  seedMarkBitmaps({ "provider:cursor": "data:image/png;base64,cursor", "lobe:grok": "data:image/png;base64,grok" });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetEnhancerPreferences();
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

describe("create_agent preview", () => {
  it.each([
    ["ios", "drawer", "created", false, true],
    ["ios", "drawer", "created", true, false],
    ["ios", "floating", "created", false, false],
    ["ios", "drawer", "running", false, false],
    ["android", "drawer", "created", false, false],
  ] as const)("on %s %s with %s (raw %s), redraws only the created iPhone prompt at rest", (os, form, status, raw, redraw) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const body = createBodyScroll();
    const card = React.createElement(PaseoToolCallout, { tokens, compact: true, raw, data: {
      id: "create", tool: "create_agent", createAgent: { status, title: "Review", provider: "claude", agentId, initialPrompt: prompt },
    } });
    act(() => { renderer = TestRenderer.create(React.createElement(DetailsShellContext.Provider, { value: { form } as never },
      React.createElement(ProseRedrawContext.Provider, { value: body },
        React.createElement(PreviewPanelSample, { tokens, children: card })))); });
    const root = renderer!.root;
    const strip = root.findByType(AgentIdentityStrip);
    const markdown = () => raw ? root.findByType(PreviewLines) : root.findByType(MarkdownView);
    const first = markdown();
    body.slideIn();
    expect(markdown()).toBe(first);
    act(() => body.redraw());
    const settled = markdown();
    expect(settled === first).toBe(!redraw);
    expect(settled.props.text).toBe(prompt);
    expect(root.findByType(AgentIdentityStrip)).toBe(strip);
    if (!raw && os === "ios") expect(settled.findAll((node) => String(node.type) === "EnrichedMarkdown")[0]?.props.selectable).toBe(true);
    act(() => body.redraw());
    expect(markdown()).toBe(settled);
  });

  it.each(["web", "ios", "android"])("translates the full create prompt and restores the original on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    publishTranslationSettings({ enabled: true, mode: "openai", endpoint: "https://example.test/v1", endpointModel: "test" }, "translation-test");
    const data = classifyTool({ callId: "create", name: "paseo.create_agent", status: "completed", detail: {
      type: "unknown", input: { title: "Review", provider: "cursor", initialPrompt: prompt }, output: agentId,
    } });
    await act(async () => { renderer = TestRenderer.create(React.createElement(PreviewPanelSample, { tokens,
      children: React.createElement(ToolPreviewContent, { data, tokens, compact: false, resolvePath: (path) => path, translationAgentId: "parent-agent" }),
    })); });
    expect(host.rpc).not.toHaveBeenCalled();
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "create-agent-prompt-translate");
    await act(async () => { button().props.onPress({ stopPropagation() {} }); });
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ action: "start", agentId: "parent-agent", text: prompt, sourceKind: "user_message" }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe("译文\n\n完整内容");
    await act(async () => { button().props.onPress({ stopPropagation() {} }); });
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(prompt);
    expect(host.rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["web", "ios", "android"])("shows the full prompt, toggles once, and copies source and ID on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    act(() => { renderer = TestRenderer.create(agentView()); });
    const root = renderer!.root;
    expect(root.findByProps({ accessibilityLabel: "Copy prompt" }).findByProps({ name: "FileText" })).toBeDefined();
    expect(root.findByType(MarkdownView).props.text).toBe(prompt);
    expect(root.findByType(HoverPreviewHeader).props.fitControls).toBe(true);
    expect(textOf(renderer!.toJSON())).toContain(agentId.slice(0, 8));
    expect(textOf(renderer!.toJSON())).not.toContain(agentId);
    expect(textOf(renderer!.toJSON())).toContain("Line 79");
    expect(textOf(renderer!.toJSON())).not.toMatch(/Initial task prompt|Show .*more|Show less/);
    await press("Copy prompt");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(prompt);
    await press(`Copy agent ID ${agentId}`);
    expect(clipboard.copyText).toHaveBeenLastCalledWith(agentId);
    await press("Show raw text");
    expect(root.findAllByType(MarkdownView)).toHaveLength(0);
    expect(root.findByType(PreviewLines).props.text).toBe(prompt);
    expect(root.findByType(PreviewLines).props.lines).toHaveLength(84);
    expect(textOf(renderer!.toJSON())).not.toMatch(/Initial task prompt|Show .*more|Show less/);
    await press("Copy prompt");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(prompt);
    await press("Render Markdown");
    expect(root.findByType(MarkdownView).props.text).toBe(prompt);
    expect(root.findAllByType(ToolbarButton).filter((node) => node.props.label === "Show raw text")).toHaveLength(1);
  });

  it.each(["web", "ios", "android"])("shows thinking and permissions and copies only the model in either mode on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    act(() => { renderer = TestRenderer.create(agentView(tokens, "Review", { thinkingOptionId: "max", modeId: "full-access" })); });
    const verify = () => {
      const text = textOf(renderer!.toJSON());
      expect(text).not.toContain("思考");
      expect(text).toContain("full-access");
      const thinking = renderer!.root.findByProps({ testID: "create-agent-thinking" });
      expect(thinking.props.accessibilityLabel).toBe("Thinking: max");
      expect(thinking.findAllByProps({ name: "Brain" })[0]!.props.color).toBe(tokens.accent);
      expect(text).not.toContain("权限：");
      const item = renderer!.root.findAllByType(ToolbarItem).find((node) => node.props.accessibilityLabel === "Copy model name")!;
      expect(item.props.details.type).toBe(FooterDetails);
      expect(item.props.details.props.thinkingLabel).toBe("max");
      const permissions = renderer!.root.findByProps({ testID: "create-agent-permissions" });
      expect(permissions.findAllByProps({ name: "Shield" }).length).toBeGreaterThan(0);
    };
    verify();
    await press("Copy model name");
    expect(clipboard.copyText).toHaveBeenLastCalledWith("grok-4.7");
    await press("Show raw text");
    verify();
    await press("Copy model name");
    expect(clipboard.copyText).toHaveBeenLastCalledWith("grok-4.7");
    await press(`Copy agent ID ${agentId}`);
    expect(clipboard.copyText).toHaveBeenLastCalledWith(agentId);
    await press("Copy prompt");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(prompt);
    await press("Render Markdown");
    verify();
  });

  it("labels and colours the mode and model like the composer before the spawned agent loads", async () => {
    host.providers.listModels.mockResolvedValue({ models: [{ id: "claude-sonnet-5-5", label: "Sonnet 5.5",
      thinkingOptions: [{ id: "high", label: "High", isDefault: true }] }] });
    host.providers.listModes.mockResolvedValue({ modes: [{ id: "bypassPermissions", label: "Bypass", icon: "ShieldOff", colorTier: "dangerous" }] });
    await act(async () => { renderer = TestRenderer.create(agentView(tokens, "Review", { modeId: "bypassPermissions" }, "claude/claude-sonnet-5-5")); });
    expect(host.providers.listModels).toHaveBeenCalledWith("claude", undefined);
    expect(textOf(renderer!.root.findByProps({ testID: "create-agent-model-label" }).props.children)).toBe("Sonnet 5.5");
    const thinking = renderer!.root.findByProps({ testID: "create-agent-thinking" });
    expect(thinking.props.accessibilityLabel).toBe("Thinking: High");
    const permissions = renderer!.root.findByProps({ testID: "create-agent-permissions" });
    expect(permissions.props.accessibilityLabel).toBe("Permissions: Bypass");
    expect(permissions.findAllByProps({ name: "ShieldOff" })[0]!.props.color).toBe(tokens.danger);
    const label = permissions.findAll((node) => (node.type as unknown) === "Text")[0]!;
    expect(StyleSheet.flatten(label.props.style).color).toBe(tokens.foregroundMuted);
  });

  it("shows missing settings explicitly without inferring values from the prompt", () => {
    act(() => { renderer = TestRenderer.create(agentView()); });
    expect(textOf(renderer!.toJSON())).not.toContain("思考");
    expect(textOf(renderer!.toJSON())).toContain("未指定");
    const item = renderer!.root.findAllByType(ToolbarItem).find((node) => node.props.accessibilityLabel === "Copy model name")!;
    expect(item.props.details.props.thinkingLabel).toBe("未指定");
  });

  it("shows thinking details on model hover using the Copy toolbar interaction", async () => {
    vi.useFakeTimers();
    vi.spyOn(input, "useInputCapabilities").mockReturnValue({ native: false, hover: true, touch: false, compact: false });
    act(() => { renderer = TestRenderer.create(agentView(tokens, "Review", { thinkingOptionId: "max", modeId: "full-access" })); });
    const root = renderer!.root;
    const model = root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Copy model name")[0]!;
    expect(root.findAllByType(FooterDetails)).toHaveLength(0);
    act(() => model.props.onHoverIn());
    act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
    expect(root.findByType(FooterDetails).props.thinkingLabel).toBe("max");
    await act(async () => model.props.onPress());
    expect(clipboard.copyText).toHaveBeenLastCalledWith("grok-4.7");
  });

  it.each(["ios", "android"])("opens thinking details on model long press on %s", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    act(() => { renderer = TestRenderer.create(agentView(tokens, "Review", { thinkingOptionId: "max" })); });
    const root = renderer!.root;
    const model = root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Copy model name")[0]!;
    expect(root.findAllByType(FooterDetails)).toHaveLength(0);
    act(() => model.props.onLongPress());
    expect(root.findByType(FooterDetails).props.thinkingLabel).toBe("max");
    expect(clipboard.copyText).not.toHaveBeenCalled();
  });

  it("reports a rejected model copy without showing success", async () => {
    clipboard.copyText.mockRejectedValueOnce(new Error("clipboard denied"));
    act(() => { renderer = TestRenderer.create(agentView()); });
    await press("Copy model name");
    expect(clipboard.error).toHaveBeenCalled();
    expect(clipboard.show).not.toHaveBeenCalled();
  });

  it.each(["web", "ios", "android"])("names the task once, in the preview header, in both modes on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const title = "[实施 A] 平台余额采集器：验证多平台额度采集、缓存有效期与失败状态的完整展示";
    act(() => { renderer = TestRenderer.create(agentView(tokens, title)); });
    const verify = () => {
      expect(renderer!.root.findAllByProps({ testID: "create-agent-title" })).toHaveLength(0);
      expect(renderer!.root.findByType(HoverPreviewHeader).props.iconLabel).toBe(`Created · ${title}`);
      expect(textOf(renderer!.toJSON()).split(title)).toHaveLength(2);
    };
    verify();
    await press("Show raw text");
    verify();
    await press("Copy prompt");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(prompt);
    await press("Render Markdown");
    verify();
  });

  it.each(["ios", "android", "web"])("ends the strip with a short, copyable ID on mobile %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    vi.spyOn(input, "useInputCapabilities").mockReturnValue({ native: os !== "web", hover: false, touch: true, compact: false });
    act(() => { renderer = TestRenderer.create(agentView()); });
    const root = renderer!.root;
    const strip = root.findByProps({ testID: "create-agent-metadata" });
    expect(StyleSheet.flatten(strip.props.style)).toMatchObject({ flexDirection: "row", alignItems: "flex-end" });
    // The ID is the strip's last child, outside the wrapping fields, so it never takes a line alone.
    const id = root.findByProps({ testID: "create-agent-id" });
    expect(StyleSheet.flatten(id.props.style).width).toBeUndefined();
    expect(StyleSheet.flatten(id.props.style).flexShrink).toBe(0);
    expect(id.props.hitSlop).toBeGreaterThanOrEqual(10);
    expect(root.findByProps({ testID: "create-agent-copy-icon" })).toBeDefined();
    expect(textOf(id.props.children)).toBe("");
    expect(root.findAll((node) => (node.type as unknown) === "Text" && node.props.children === agentId.slice(0, 8))).toHaveLength(1);
    await press(`Copy agent ID ${agentId}`);
    expect(clipboard.copyText).toHaveBeenLastCalledWith(agentId);
  });

  it.each([
    ["web", "details", "side", 8], ["web", "details", "floating", undefined], ["web", "hover", "side", undefined],
    ["ios", "details", "side", undefined],
  ] as const)("on %s %s chrome in a %s shell, pads the strip top to %s", (os, chrome, form, top) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const strip = React.createElement(AgentIdentityStrip, { testID: "strip", provider: "claude", state: "running", agentId, tokens, mobile: false });
    act(() => { renderer = TestRenderer.create(React.createElement(DetailsShellContext.Provider, { value: { form } as never },
      React.createElement(PreviewChromeContext.Provider, { value: chrome }, strip))); });
    const root = renderer!.root;
    // Flush under the desktop side panel's toolbar rule, the strip takes the divider's 8pt gap above it as well.
    expect(StyleSheet.flatten(root.findByProps({ testID: "strip-metadata" }).props.style).paddingTop).toBe(top);
    expect(StyleSheet.flatten(root.findByProps({ testID: "strip-id" }).props.style).gap).toBe(6);
  });

  it.each([390, 1280])("shows the running state in the strip at width %s until the ID arrives", async (width) => {
    vi.spyOn(Dimensions, "get").mockReturnValue({ width, height: 800, scale: 1, fontScale: 1 });
    vi.spyOn(input, "useInputCapabilities").mockReturnValue({ native: false, hover: true, touch: false, compact: false });
    act(() => { renderer = TestRenderer.create(agentView(tokens, "Review", undefined, "cursor/grok-4.7", "", "running")); });
    const text = textOf(renderer!.toJSON());
    expect(text.indexOf("running")).toBeGreaterThan(text.indexOf("未指定"));
    expect(renderer!.root.findByProps({ testID: "create-agent-state" }).props.accessibilityLabel).toBe("running");
    expect(renderer!.root.findAllByProps({ testID: "create-agent-id" })).toHaveLength(0);
    await act(async () => renderer!.update(agentView()));
    const id = renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.testID === "create-agent-id")[0]!;
    expect(id.props.accessibilityLabel).toBe(`Copy agent ID ${agentId}`);
  });

  it("keeps the copy icon visible but quiet, and full strength on hover", async () => {
    vi.spyOn(Dimensions, "get").mockReturnValue({ width: 1280, height: 800, scale: 1, fontScale: 1 });
    vi.spyOn(input, "useInputCapabilities").mockReturnValue({ native: false, hover: true, touch: false, compact: false });
    act(() => { renderer = TestRenderer.create(agentView()); });
    const root = renderer!.root;
    const glyph = () => root.findByProps({ testID: "create-agent-copy-icon" }).findByType(Glyph);
    const id = root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.testID === "create-agent-id")[0]!;
    expect(glyph().props.color).toBe(withAlpha(tokens.foregroundMuted, 0.6));
    act(() => id.props.onHoverIn());
    expect(glyph().props.color).toBe(withAlpha(tokens.foregroundMuted, 1));
    act(() => id.props.onHoverOut());
    await act(async () => id.props.onPress());
    expect(clipboard.copyText).toHaveBeenLastCalledWith(agentId);
    expect(glyph().props.name).toBe("Check");
  });

  it.each([false, true])("uses the theme's muted color for the Cursor mark (dark=%s)", (isDark) => {
    act(() => { renderer = TestRenderer.create(agentView({ ...tokens, isDark })); });
    const image = renderer!.root.findAll((node) => (node.type as unknown) === "Image" && node.props.accessibilityLabel === "Cursor")[0]!;
    expect(StyleSheet.flatten(image.props.style).tintColor).toBe(tokens.foregroundMuted);
  });

  it.each(["web", "ios", "android"])("matches the composer model label and preserves raw ID copying across themes on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    host.cwd = "/workspace";
    host.providers.listModels.mockResolvedValue({ models: [{ id: "grok-4.7", label: "Grok 4.7" }] });
    const view = (dark: boolean) => agentView({ ...tokens, isDark: dark,
      foregroundMuted: dark ? "#aaa" : "#666" }, "Review", undefined, "grok/grok-4.7");
    await act(async () => { renderer = TestRenderer.create(view(false)); });
    for (const dark of [false, true]) {
      await act(async () => renderer!.update(view(dark)));
      const model = renderer!.root.findByProps({ testID: "create-agent-model" });
      const images = model.findAll((node) => (node.type as unknown) === "Image");
      expect(images).toHaveLength(1);
      expect(images[0]!.props.accessibilityLabel).toBe("Grok");
      expect(StyleSheet.flatten(images[0]!.props.style).tintColor).toBe(dark ? "#aaa" : "#666");
      const label = model.findByProps({ testID: "create-agent-model-label" });
      expect(label.props.children).toBe("Grok 4.7");
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({ color: tokens.foreground, fontWeight: "500" });
      expect(textOf(renderer!.toJSON())).not.toContain("grok-4.7");
      expect(model.findAll((node) => (node.type as unknown) === "Text" && node.props.children === "Grok")).toHaveLength(0);
      expect(model.findAllByProps({ name: "Copy" })).toHaveLength(0);
      const item = model.findByType(ToolbarItem);
      expect(item.props.details.props.modelId).toBe("grok-4.7");
      expect(item.props.details.props.modelName).toBe("Grok 4.7");
      await press("Copy model name");
      expect(clipboard.copyText).toHaveBeenLastCalledWith("grok-4.7");
    }
    expect(host.providers.listModels).toHaveBeenCalledWith("grok", { cwd: "/workspace" });
  });

  it("draws the harness as a grey mark instead of its name on a phone", () => {
    const data = classifyTool({ callId: "create", name: "paseo.create_agent", status: "completed", detail: {
      type: "unknown", input: { title: "Review", provider: "grok/grok-4.7", initialPrompt: prompt }, output: agentId,
    } });
    for (const compact of [false, true]) {
      act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data, tokens, compact })); });
      const marks = renderer!.root.findAll((node) => (node.type as unknown) === "Image" && node.props.accessibilityLabel === "Grok");
      expect(marks).toHaveLength(compact ? 1 : 0);
      if (compact) expect(StyleSheet.flatten(marks[0]!.props.style).tintColor).toBe(tokens.row.icon);
      expect(renderer!.root.findAllByProps({ name: "Bot" }).length > 0).toBe(!compact);
      expect(textOf(renderer!.toJSON()).includes("Grok")).toBe(!compact);
      act(() => renderer!.unmount());
      renderer = undefined;
    }
  });
});

const statusBody = "# Result\n\n**Cursor OK**\n\n" + "Long response\n".repeat(80);
const messageEvent: Record<AgentStatus, AgentMessage["event"]> = {
  message: "message", finished: "finished", errored: "errored", "needs permission": "permission-required", "was closed": "closed", "was archived": "closed", "was deleted": "closed", "was canceled": "errored",
};
function statusView(status: AgentStatus = "finished") {
  const text = status === "message" ? statusBody : `Agent ${agentId} (卡片测试 · Cursor) ${status}.\n\n<agent-response>\n${statusBody}\n</agent-response>`;
  return classifyTool({ name: "agent_message", callId: "paseo-agent-message:m1", status: "completed",
    detail: { type: "plain_text", text }, agentMessage: { event: messageEvent[status],
      sender: { id: agentId, title: "卡片测试 · Cursor" }, text } });
}

function preview(data: ReturnType<typeof classifyTool>, theme = tokens) {
  return React.createElement(PreviewPanelSample, { tokens: theme,
    children: React.createElement(ToolPreviewContent, { data, tokens: theme, compact: false, resolvePath: (path) => path }) });
}

describe("agent status card presentation", () => {
  it.each([false, true])("only separates a visible sender from an expanded message (sender known: %s)", (knownSender) => {
    const data = knownSender ? statusView("message") : classifyTool({ name: "agent_message", status: "completed",
      detail: { type: "plain_text", text: statusBody } });
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data, tokens, expanded: true })); });
    const root = renderer!.root;
    expect(root.findByType(MarkdownView).props.text).toBe(statusBody);
    expect(root.findAllByType(AgentIdentityStrip)).toHaveLength(knownSender ? 1 : 0);
    expect(root.findAllByType(AgentDivider)).toHaveLength(knownSender ? 1 : 0);
  });

  it.each(["web", "ios", "android"])("shows status, full title, ID and response in both modes on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    for (const status of Object.keys(AGENT_STATUS_LABEL) as AgentStatus[]) {
      for (const isDark of [false, true]) {
        const theme = { ...tokens, isDark };
        act(() => { renderer = TestRenderer.create(preview(statusView(status), theme)); });
        const root = renderer!.root;
        const header = root.findByType(HoverPreviewHeader);
        expect(header.props.iconLabel).toBe(`${AGENT_STATUS_LABEL[status]} · 卡片测试 · Cursor`);
        const color = status === "errored" ? tokens.danger : status === "needs permission" ? tokens.warning :
          status === "finished" ? tokens.success : tokens.foregroundMuted;
        expect(header.findAllByProps({ name: AGENT_STATUS_ICON[status] })[0]!.props.color).toBe(color);
        expect(root.findAllByProps({ testID: "agent-status-title" })).toHaveLength(0);
        // An errored reply opens with its first line as the error; the rest stays the reply.
        const body = status === "errored" ? statusBody.slice("# Result".length).trim() : statusBody;
        expect(root.findByType(MarkdownView).props.text).toBe(body);
        expect(textOf(renderer!.toJSON())).not.toContain("<agent-response>");
        await press(`Copy agent ID ${agentId}`);
        expect(clipboard.copyText).toHaveBeenLastCalledWith(agentId);
        await press("Copy result");
        expect(clipboard.copyText).toHaveBeenLastCalledWith(statusBody);
        await press("Show raw text");
        expect(root.findAllByType(MarkdownView)).toHaveLength(0);
        expect(root.findByType(PreviewLines).props.text).toBe(statusBody);
        expect(root.findByType(HoverPreviewHeader).props.iconLabel).toBe(`${AGENT_STATUS_LABEL[status]} · 卡片测试 · Cursor`);
        await press("Render Markdown");
        act(() => renderer!.unmount());
        renderer = undefined;
      }
    }
  });

  it("opens a status hover popup after the configured delay and keeps the row collapsed", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    vi.useFakeTimers();
    vi.spyOn(input, "useInputCapabilities").mockReturnValue({ native: false, hover: true, touch: false, compact: false });
    let enter: (() => void) | undefined;
    vi.spyOn(web, "bindPreviewPointer").mockImplementation((_node, onEnter) => { enter = onEnter; return () => {}; });
    vi.spyOn(web, "openPreviewLayer").mockImplementation(() => () => {});
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: statusView(), tokens, previewKey: "status-hover" })); });
    expect(renderer!.root.findAllByType(MarkdownView)).toHaveLength(0);
    expect(enter).toBeTypeOf("function");
    act(() => enter!());
    act(() => { vi.advanceTimersByTime(PREVIEW_OPEN_MS - 1); });
    expect(renderer!.root.findAllByType(MarkdownView)).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(1); });
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
    expect(renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" &&
      node.props.accessibilityLabel === "Finished 卡片测试 · Cursor")[0]!.props.accessibilityState.expanded).toBe(false);
  });

  it.each(["ios", "android"])("opens a status preview on long press on %s", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: statusView(), tokens })); });
    const row = renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" &&
      node.props.accessibilityLabel === "Finished 卡片测试 · Cursor")[0]!;
    act(() => row.props.onLongPress());
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
    expect(StyleSheet.flatten(renderer!.root.findByProps({ testID: "agent-status-id" }).props.style).width).toBeUndefined();
  });

  it("expands a status card using the same content as its preview", () => {
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: statusView(), tokens })); });
    const row = renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" &&
      node.props.accessibilityLabel === "Finished 卡片测试 · Cursor")[0]!;
    act(() => row.props.onPress());
    expect(renderer!.root.findAllByProps({ testID: "agent-status-title" })).toHaveLength(0);
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
    // Inline, the long reply folds under "Show all" with one continuous gradient; the preview never folds.
    expect(renderer!.root.findByProps({ testID: "agent-body-folded" })).toBeDefined();
    const fade = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "agent-body-fade");
    expect(fade.children).toHaveLength(0);
    const fadePaint = Object.assign({}, ...[fade.props.style].flat(Infinity));
    expect(fadePaint.experimental_backgroundImage ?? fadePaint.backgroundImage).toMatch(/^linear-gradient\(to bottom, rgba\(/);
    expect(textOf(renderer!.toJSON())).toContain(`Show all · ${statusBody.split("\n").length} lines`);
  });

  it.each(["failed", "mcp-error", "canceled"])("marks unsuccessful creation without inventing an agent ID: %s", async (failure) => {
    const error = `Session could not be created (request ${agentId})`;
    const data = classifyTool({ name: "paseo.create_agent", callId: "create", status: failure === "mcp-error" ? "completed" : failure,
      error: failure === "failed" ? error : null,
      detail: { type: "unknown", input: { title: "Review", initialPrompt: "# Task" },
        output: failure === "mcp-error" ? { isError: true, content: [{ type: "text", text: error }] } : error } });
    expect(data.paseo!.createAgent!.agentId).toBeUndefined();
    act(() => { renderer = TestRenderer.create(preview(data)); });
    const label = failure === "canceled" ? "Create canceled" : "Create failed";
    expect(textOf(renderer!.toJSON())).toContain(label);
    expect(textOf(renderer!.toJSON())).not.toContain("running");
    expect(renderer!.root.findAllByProps({ testID: "create-agent-id" })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: "create-agent-copy-icon" })).toHaveLength(0);
    if (failure !== "canceled") {
      expect(data.status).toBe("failed");
      expect(summarizeTool(data)).toMatchObject({ verb: "Create failed", tone: "danger" });
      expect(renderer!.root.findByProps({ testID: "agent-error" })).toBeDefined();
      expect(textOf(renderer!.toJSON())).toContain(error);
    }
    await press("Show raw text");
    expect(textOf(renderer!.toJSON())).toContain(label);
  });

  it("shows missing ID explicitly once creation has settled", () => {
    act(() => { renderer = TestRenderer.create(agentView(tokens, "Review", undefined, "cursor/grok-4.7", "")); });
    expect(textOf(renderer!.toJSON())).toContain("ID unavailable");
    expect(textOf(renderer!.toJSON())).not.toContain("running");
  });
});

describe("needs-permission card", () => {
  function mcpNotice() {
    const request = { id: "p1", provider: "codex", kind: "tool", name: "paseo.progress_finish",
      mcp: { server: "paseo", tool: "progress_finish" }, title: "MCP approval: paseo",
      description: 'Allow the paseo MCP server to run tool "progress_finish"?',
      input: { mode: "form", requestedSchema: { type: "object", properties: {} }, url: null } };
    const text = `Agent ${agentId} (Builder) needs permission.\n\nServer: srv_test\n\n` +
      `<permission-request>\n${JSON.stringify({ agentId, requestId: request.id, request })}\n</permission-request>\n\nWork so far`;
    return classifyTool({ name: "agent_needs_permission", callId: "paseo-agent-message:test:permission:p1",
      status: "completed", detail: { type: "plain_text", text } });
  }

  it("shows the MCP approval without rendering an empty form as a command", () => {
    host.agent = { status: "running", attentionReason: "permission", pendingPermissions: [{ id: "p1" }] };
    act(() => { renderer = TestRenderer.create(preview(mcpNotice())); });
    const text = textOf(renderer!.toJSON());
    expect(text).toContain("progress_finish");
    expect(text).toContain("Work so far");
    expect(text).toContain("Answer it in the agent's own chat");
    expect(renderer!.root.findByType(AgentIdentityStrip).props.state).toBe("waiting");
    expect(text).not.toContain("requestedSchema");
  });

  it.each([{ requests: [] }, { requests: [{ id: "p2" }] }])("does not prompt again for a historical approval (%j)", ({ requests }) => {
    host.agent = { status: "idle", pendingPermissions: requests, attentionReason: requests.length ? "permission" : "finished" };
    act(() => { renderer = TestRenderer.create(preview(mcpNotice())); });
    expect(renderer!.root.findByType(AgentIdentityStrip).props.state).not.toBe("waiting");
    expect(textOf(renderer!.toJSON())).not.toContain("Answer it in the agent's own chat");
    expect(textOf(renderer!.toJSON())).toContain("progress_finish");
    expect(host.respondToPermission).not.toHaveBeenCalled();
  });

  function permissionView() {
    const text = `Agent ${agentId} (Builder) needs permission.\n\nRespond with \`respond_to_permission\` using the \`agentId\` and \`requestId\` below.\n\n` +
      `<permission-request>\n${JSON.stringify({ agentId, requestId: "perm-7", request: { id: "perm-7", name: "Bash",
        description: "Clear the screenshots", input: { command: "rm -rf out" } } }, null, 2)}\n</permission-request>`;
    return classifyTool({ name: "agent_message", callId: "perm", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } });
  }

  it("opens by default inside a warning border and shows the command, not the model-facing instruction", () => {
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, {
      data: permissionView(), tokens, defaultExpanded: defaultToolExpanded(permissionView(), "collapsed") })); });
    const text = textOf(renderer!.toJSON());
    expect(text).toContain("rm -rf out");
    expect(text).toContain("perm-7");
    expect(text).not.toContain("respond_to_permission");
    expect(text).not.toContain("<permission-request>");
  });

  it("shows a request without answering it: no buttons, a note naming where to answer", () => {
    host.agent = { status: "running", attentionReason: "permission" };
    act(() => { renderer = TestRenderer.create(preview(permissionView())); });
    expect(textOf(renderer!.toJSON())).toContain("rm -rf out");
    expect(textOf(renderer!.toJSON())).toContain("Answer it in the agent's own chat");
    expect(renderer!.root.findAllByProps({ testID: "permission-actions" })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: "permission-allow" })).toHaveLength(0);
    expect(host.respondToPermission).not.toHaveBeenCalled();
  });

  function questionView() {
    const text = `Agent ${agentId} (Builder) needs permission.\n\n<permission-request>\n${JSON.stringify({ agentId, requestId: "permission-q1",
      request: { id: "permission-q1", provider: "codex", name: "request_user_input_async", kind: "question", title: "Question", input: { questions: [
        { id: "0", header: "Question 1", question: "按此计划实施？", options: [{ label: "按此计划实施" }, { label: "调整计划" }], isOther: true },
      ] } } }, null, 2)}\n</permission-request>`;
    return classifyTool({ name: "agent_message", callId: "question", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } });
  }

  it("updates agent labels when the language changes while preserving the title", () => {
    act(() => updateEnhancerPreferences({ language: "en" }));
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: questionView(), tokens })); });
    expect(renderer!.root.findByType(DisclosureHeader).props.verb).toBe("Needs answer");
    act(() => updateEnhancerPreferences({ language: "zh" }));
    const header = renderer!.root.findByType(DisclosureHeader);
    expect(header.props.verb).toBe("需要回答");
    expect(header.props.detailsTitle.text).toContain("Builder");
    act(() => updateEnhancerPreferences({ language: "en" }));
    expect(renderer!.root.findByType(DisclosureHeader).props.verb).toBe("Needs answer");
  });

  it("draws a question's options read-only, even while the agent waits", () => {
    host.agent = { status: "running", attentionReason: "permission" };
    act(() => { renderer = TestRenderer.create(preview(questionView())); });
    const text = textOf(renderer!.toJSON());
    expect(text).toContain("按此计划实施？");
    expect(text).toContain("调整计划");
    expect(text).toContain("Answer it in the agent's own chat");
    expect(text).not.toContain('"questions"');
    expect(renderer!.root.findByProps({ testID: "permission-option-0-0" }).props.onPress).toBeUndefined();
    expect(renderer!.root.findAllByProps({ testID: "permission-other-0" })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: "permission-submit" })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: "permission-dismiss" })).toHaveLength(0);
    expect(host.respondToPermission).not.toHaveBeenCalled();
  });

  it("shows a plan request without the provider's buttons", () => {
    host.agent = { status: "running", attentionReason: "permission" };
    const text = `Agent ${agentId} (Builder) needs permission.\n\n<permission-request>\n${JSON.stringify({ agentId, requestId: "plan-1",
      request: { id: "plan-1", kind: "plan", name: "ExitPlanMode", title: "Plan", input: { plan: "## Ship it" },
        actions: [{ id: "keep", label: "Keep planning", behavior: "deny" }, { id: "implement", label: "Implement", behavior: "allow", variant: "primary" }] } })}\n</permission-request>`;
    const view = classifyTool({ name: "agent_message", callId: "plan", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } });
    act(() => { renderer = TestRenderer.create(preview(view)); });
    expect(textOf(renderer!.toJSON())).toContain("Ship it");
    expect(renderer!.root.findAllByProps({ testID: "permission-action-implement" })).toHaveLength(0);
  });

  it("lists a pending question from list_pending_permissions without a form", () => {
    host.agent = { status: "running", attentionReason: "permission" };
    const view = classifyTool({ name: "paseo.list_pending_permissions", status: "completed", callId: "pending", detail: { type: "unknown",
      input: {}, output: { permissions: [{ agentId, status: "pending", request: { id: "q9", kind: "question", name: "request_user_input_async",
        title: "Question", input: { questions: [{ id: "0", header: "Question 1", question: "Merge now?", options: [{ label: "Merge" }] }] } } }] } } });
    act(() => { renderer = TestRenderer.create(preview(view)); });
    expect(textOf(renderer!.toJSON())).toContain("Merge now?");
    expect(textOf(renderer!.toJSON())).toContain("Answer it in the agent's own chat");
    expect(renderer!.root.findAllByProps({ testID: "permission-submit" })).toHaveLength(0);
  });

  it("draws the provider catalog as rows, not JSON", () => {
    const view = classifyTool({ name: "mcp__paseo__list_profiles", status: "completed", callId: "profiles", detail: { type: "unknown",
      input: {}, output: { profiles: [{ id: "p1", name: "Opus · ui", icon: "palette", provider: "claude", model: "claude-opus-5-5", notes: "UI work" }] } } });
    act(() => { renderer = TestRenderer.create(preview(view)); });
    const text = textOf(renderer!.toJSON());
    expect(text).toContain("Opus · ui");
    expect(text).toContain("UI work");
    expect(text).not.toContain('"profiles"');
    expect(renderer!.root.findAllByProps({ name: "Palette" }).length).toBeGreaterThan(0);
  });
});

function agentTool(name: string, result: unknown, status = "completed") {
  return classifyTool({ name: `paseo.${name}`, status, callId: "agent-tool", detail: { type: "unknown",
    input: { agentId, prompt: statusBody }, output: result } });
}

describe("unified agent tool card layout", () => {
  it.each(["web", "ios", "android"])("renders the prompt and dispatch receipt and preserves all copy sources on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const receipt = { success: true, disposition: "turn_started", status: "running", guidance: "Wait for the finish notification." };
    act(() => { renderer = TestRenderer.create(preview(agentTool("send_agent_prompt", receipt))); });
    expect(renderer!.root.findByType(HoverPreviewHeader).props.iconLabel).toBe(`Sent prompt · ${agentId.slice(0, 8)}`);
    expect(summarizeTool(agentTool("send_agent_prompt", receipt)).meta).toEqual(["turn started"]);
    expect(renderer!.root.findByProps({ testID: "send-agent-prompt-state" }).props.accessibilityLabel).toBe("running");
    expect(textOf(renderer!.toJSON())).toContain(receipt.guidance);
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
    expect(renderer!.root.findByProps({ accessibilityLabel: "Copy prompt" }).findByProps({ name: "FileText" })).toBeDefined();
    expect(renderer!.root.findByProps({ accessibilityLabel: "Copy result" }).findByProps({ name: "Copy" })).toBeDefined();
    await press("Copy prompt");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(statusBody);
    await press(`Copy agent ID ${agentId}`);
    expect(clipboard.copyText).toHaveBeenLastCalledWith(agentId);
    await press("Copy result");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(JSON.stringify(receipt, null, 2));
    await press("Copy arguments");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(JSON.stringify({ agentId, prompt: statusBody }, null, 2));
    await press("Show raw text");
    const source = renderer!.root.findByType(PreviewLines).props.text;
    expect(JSON.parse(source)).toEqual({ arguments: { agentId, prompt: statusBody }, result: receipt });
    await press("Render Markdown");
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
  });

  it.each(["message", "send_agent_prompt", "get_agent_status", "get_agent_activity", "list_agents", "sub_agent"])(
    "opens the unified %s card on hover without expanding its row", (kind) => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
      vi.useFakeTimers();
      vi.spyOn(input, "useInputCapabilities").mockReturnValue({ native: false, hover: true, touch: false, compact: false });
      let enter: (() => void) | undefined;
      vi.spyOn(web, "bindPreviewPointer").mockImplementation((_node, callback) => { enter = callback; return () => {}; });
      vi.spyOn(web, "openPreviewLayer").mockImplementation(() => () => {});
      const data = kind === "message" ? statusView("message") : kind === "sub_agent" ?
        classifyTool({ name: "Task", status: "completed", detail: { type: "sub_agent", description: "Explore", log: "" } }) :
        agentTool(kind, { success: true, status: "running", content: "# Activity", agents: [] });
      act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data, tokens })); });
      const row = renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityState)[0]!;
      expect(row.props.accessibilityState.expanded).toBe(false);
      act(() => enter!());
      act(() => { vi.advanceTimersByTime(PREVIEW_OPEN_MS); });
      expect(renderer!.root.findByProps({ testID: "hover-preview" })).toBeDefined();
      expect(row.props.accessibilityState.expanded).toBe(false);
    });

  it.each([["running", null, "Sending prompt", []], ["failed", "Provider unavailable", "Prompt failed", ["Provider unavailable"]],
    ["canceled", null, "Prompt canceled", []], ["completed", null, "Sent prompt", ["not confirmed"]]])(
    "shows dispatch outcome without treating an unknown result as success (%s)", (status, result, verb, meta) => {
      const data = agentTool("send_agent_prompt", result, status as string);
      act(() => { renderer = TestRenderer.create(preview(data)); });
      expect(summarizeTool(data)).toMatchObject({ verb, meta });
      expect(renderer!.root.findByType(HoverPreviewHeader).props.iconLabel).toBe(`${verb} · ${agentId.slice(0, 8)}`);
      expect(textOf(renderer!.toJSON())).not.toContain("turn started");
    });

  it.each(["get_agent_status", "get_agent_activity", "list_agents", "cancel_agent", "archive_agent", "kill_agent", "update_agent", "set_agent_mode", "list_pending_permissions", "respond_to_permission"])(
    "renders %s using the shared card and supports raw response inspection", async (name) => {
      const result = { success: true, status: "idle", agents: [], content: "# Agent activity\n\n**Complete response**", updateCount: 2 };
      act(() => { renderer = TestRenderer.create(preview(agentTool(name, result))); });
      expect(renderer!.root.findAllByProps({ testID: "agent-operation-title" })).toHaveLength(0);
      expect(renderer!.root.findByProps({ testID: "agent-operation-metadata" })).toBeDefined();
      const summary = summarizeTool(agentTool(name, result));
      expect(renderer!.root.findByType(HoverPreviewHeader).props.iconLabel).toBe(`${summary.verb} · ${summary.target}`);
      expect(renderer!.root.findByType(MarkdownView).props.text).toBe(result.content);
      await press("Show raw text");
      expect(JSON.parse(renderer!.root.findByType(PreviewLines).props.text).result).toEqual(result);
    });

  it("keeps a provider-native agent task previewable with title and status", async () => {
    const data = classifyTool({ name: "Task", status: "running", detail: { type: "sub_agent", description: "Explore the code", subAgentType: "Explore", log: "" } });
    act(() => { renderer = TestRenderer.create(preview(data)); });
    expect(renderer!.root.findByType(HoverPreviewHeader).props.iconLabel).toBe("Running subtask · Explore the code");
    expect(renderer!.root.findByProps({ testID: "sub-agent-state" }).props.accessibilityLabel).toBe("running");
    expect(textOf(renderer!.toJSON())).toContain("Explore");
    await press("Show raw text");
    expect(JSON.parse(renderer!.root.findByType(PreviewLines).props.text).description).toBe("Explore the code");
  });
});

describe("whole detail translations", () => {
  function draw(data: ReturnType<typeof classifyTool>) {
    return React.createElement(PreviewPanelSample, { tokens, children: React.createElement(ToolPreviewContent, {
      data, tokens, compact: false, resolvePath: (path) => path, translationAgentId: "parent-agent",
    }) });
  }
  function translateButton(id = "detail-translate") {
    return renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === id);
  }
  function configured() {
    publishTranslationSettings({ enabled: true, mode: "openai", endpoint: "https://example.test/v1", endpointModel: "test" }, "detail-test");
  }
  it.each(["web", "ios", "android"])("translates the sent prompt but copies the original on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    configured();
    await act(async () => { renderer = TestRenderer.create(draw(agentTool("send_agent_prompt", { success: true }))); });
    expect(renderer!.root.findByProps({ testID: "hover-preview-start" }).findAllByProps({ testID: "detail-translate" })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: "hover-preview-start" }).findAll((node) =>
      String(node.type) === "Pressable" && node.props.accessibilityLabel === "Show raw text")).toHaveLength(0);
    // The raw toggle leads the right-hand actions, followed by the copies and the translate button.
    const end = renderer!.root.findByProps({ testID: "hover-preview-end" });
    expect(end.findAll((node) => String(node.type) === "Pressable")[0]!.props.accessibilityLabel).toBe("Show raw text");
    const order = end.findAll((node) => String(node.type) === "Pressable" && typeof node.props.testID === "string").map((node) => node.props.testID as string);
    expect(order.indexOf("detail-translate")).toBeGreaterThan(-1);
    expect(order.findIndex((id) => id !== "detail-translate")).toBeLessThan(order.indexOf("detail-translate"));
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ action: "start", text: statusBody, sourceKind: "user_message" }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe("译文\n\n完整内容");
    await press("Copy prompt");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(statusBody);
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
  });

  it.each([
    ["android", "message", "user_message"],
    ["ios", "finished", "assistant_message"],
    ["web", "message", "user_message"],
  ] as const)("translates raw agent text independently on %s (%s)", async (os, status, sourceKind) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    configured();
    await act(async () => { renderer = TestRenderer.create(draw(statusView(status))); });
    await press("Show raw text");
    expect(host.rpc).not.toHaveBeenCalled();
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ action: "start", text: statusBody, sourceKind }));
    expect(renderer!.root.findByType(PreviewLines).props.text).toBe("译文\n\n完整内容");
    await press("Copy result");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(statusBody);
    await press("Render Markdown");
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
    await press("Show raw text");
    expect(renderer!.root.findByType(PreviewLines).props.text).toBe("译文\n\n完整内容");
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(renderer!.root.findByType(PreviewLines).props.text).toBe(statusBody);
    expect(host.rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["web", "ios", "android"])("translates agent messages in previews and preserves raw and copy sources on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    configured();
    const data = statusView("message");
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    expect(host.rpc).not.toHaveBeenCalled();
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ action: "start", agentId: "parent-agent",
      text: statusBody, sourceKind: "user_message" }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe("译文\n\n完整内容");
    expect(data.agentStatus?.body).toBe(statusBody);
    await press("Copy result");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(statusBody);
    await press("Show raw text");
    expect(renderer!.root.findByType(PreviewLines).props.text).toBe(statusBody);
    await press("Render Markdown");
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe("译文\n\n完整内容");
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
    expect(host.rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["web", "ios", "android"])("translates the full folded agent message from its timeline card on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    configured();
    const data = statusView("message");
    await act(async () => { renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, {
      value: { agentId: "parent-agent", kind: "user_message", streaming: false },
    }, React.createElement(ToolCallout, { data, tokens, timelineCard: true, defaultExpanded: true }))); });
    expect(renderer!.root.findAllByProps({ testID: "agent-body-folded" }).length).toBeGreaterThan(0);
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "tool-card-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ agentId: "parent-agent", text: statusBody, sourceKind: "user_message" }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe("译文\n\n完整内容");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(statusBody);
  });

  it("keeps subagent prompt and result separate through translation", async () => {
    configured();
    const data = classifyTool({ name: "Task", status: "completed", detail: { type: "sub_agent",
      description: "Explore", prompt: "Read the project", log: "Found the result" } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc.mock.calls.map(([input]) => input)).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: "Read the project", sourceKind: "user_message" }),
      expect.objectContaining({ text: "Found the result", sourceKind: "assistant_message" }),
    ]));
    expect(renderer!.root.findAllByType(MarkdownView).map((view) => view.props.text)).toEqual(["译文\n\n完整内容", "译文\n\n完整内容"]);
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(renderer!.root.findAllByType(MarkdownView).map((view) => view.props.text)).toEqual(["Read the project", "Found the result"]);
  });

  it("asks again when one subagent field changes without retranslating the other", async () => {
    configured();
    const task = (log: string) => classifyTool({ callId: "subagent", name: "Task", status: "completed", detail: {
      type: "sub_agent", description: "Explore", prompt: "Inspect this", log,
    } });
    await act(async () => { renderer = TestRenderer.create(draw(task("First result"))); });
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledTimes(2);
    await act(async () => { renderer!.update(draw(task("Updated result"))); });
    expect(translateButton().props.accessibilityLabel).toBe("Translate");
    const before = renderer!.root.findAllByType(MarkdownView).map((view) => view.props.text);
    expect(before).toEqual(["译文\n\n完整内容", "Updated result"]);
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledTimes(3);
    expect(host.rpc.mock.calls[2]![0]).toEqual(expect.objectContaining({ text: "Updated result" }));
  });

  it("dims the preview's content while its translation runs", async () => {
    configured();
    let finish!: () => void;
    host.rpc.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ state: "done", translation: "译文", targetLanguageCode: "zh-CN", origin: "https://example.test", model: "test" });
    }));
    const data = classifyTool({ callId: "create-dim", name: "paseo.create_agent", status: "completed", detail: {
      type: "unknown", input: { title: "Review", provider: "cursor", initialPrompt: prompt }, output: agentId,
    } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    const opacity = () => StyleSheet.flatten(renderer!.root.findByProps({ testID: "tool-preview-content" }).props.style)?.opacity;
    expect(opacity()).toBeUndefined();
    await act(async () => translateButton("create-agent-prompt-translate").props.onPress({ stopPropagation() {} }));
    expect(opacity()).toBe(0.55);
    // The toolbar does not dim with the text.
    expect(renderer!.root.findByProps({ testID: "tool-preview-content" }).findAllByProps({ testID: "create-agent-prompt-translate" })).toHaveLength(0);
    await act(async () => { finish(); });
    expect(opacity()).toBeUndefined();
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe("译文");
    act(() => { publishTranslationSettings({ enabled: false }, "preview-off"); });
    expect(renderer!.root.findByType(MarkdownView).props.text).toBe(prompt);
    expect(opacity()).toBeUndefined();
    expect(renderer!.root.findAllByProps({ testID: "create-agent-prompt-translate" })).toHaveLength(0);
  });

  it("keeps the original raw text after translating a create prompt", async () => {
    configured();
    const data = classifyTool({ callId: "create-raw", name: "paseo.create_agent", status: "completed", detail: {
      type: "unknown", input: { title: "Review", provider: "cursor", initialPrompt: prompt }, output: agentId,
    } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await act(async () => translateButton("create-agent-prompt-translate").props.onPress({ stopPropagation() {} }));
    await press("Show raw text");
    expect(renderer!.root.findByType(PreviewLines).props.text).toBe(prompt);
    expect(renderer!.root.findAllByProps({ testID: "create-agent-prompt-translate" })).toHaveLength(0);
  });

  it.each([
    ["plan", classifyTool({ name: "ExitPlanMode", status: "completed", detail: { type: "plan", text: "# Plan\nDo work" } }), "# Plan\nDo work"],
    ["fetch", classifyTool({ name: "WebFetch", status: "completed", detail: { type: "fetch", url: "https://example.test/path", result: "Fetched article" } }), "Fetched article"],
    ["search", classifyTool({ name: "WebSearch", status: "completed", detail: { type: "search", query: "search terms", toolName: "web_search", annotations: ["First", "Second"] } }), "First\n\nSecond"],
    ["reply", statusView(), statusBody],
  ])("translates only the %s prose", async (_kind, data, source) => {
    configured();
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await act(async () => translateButton().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ text: source }));
    expect(renderer!.root.findAllByType(MarkdownView).some((view) => view.props.text === "译文\n\n完整内容")).toBe(true);
    if (data.fetch) expect(textOf(renderer!.toJSON())).toContain("https://example.test/path");
  });

  it("translates question fields separately while preserving selected options and raw data", async () => {
    configured();
    const input = { questions: [{ question: "Pick a platform", options: [{ label: "Phone", description: "Mobile device" }, { label: "Web" }] }], answers: { "Pick a platform": "Phone" } };
    const data = classifyTool({ name: "AskUserQuestion", callId: "question", status: "completed", detail: { type: "unknown", input } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await act(async () => translateButton("question-translate").props.onPress({ stopPropagation() {} }));
    const sent = host.rpc.mock.calls.map(([arg]) => (arg as { text: string }).text);
    expect(sent).toEqual(expect.arrayContaining(["Pick a platform", "Phone", "Mobile device", "Web"]));
    const options = renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "user-question-option");
    expect(options.map((node) => [node.props.accessibilityLabel, node.props.accessibilityState.selected])).toEqual([["Phone", true], ["Web", false]]);
    await press("Show raw data");
    expect(textOf(renderer!.toJSON())).toContain("Pick a platform");
    expect(textOf(renderer!.toJSON())).not.toContain("译文");
    expect(renderer!.root.findAllByProps({ testID: "question-translate" })).toHaveLength(0);
  });

  it("translates plain-text raw question data and keeps question and raw translation states separate", async () => {
    configured();
    const rawText = "Next step\nOptimize OpenClash script and Wi-Fi roaming";
    const data = classifyTool({
      name: "AskUserQuestion",
      callId: "question-plain-raw",
      status: "completed",
      detail: { type: "plain_text", label: "Next step", text: rawText },
    });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await press("Show raw data");
    expect(textOf(renderer!.toJSON())).toContain(rawText);
    await act(async () => translateButton("question-translate").props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ action: "start", text: rawText, sourceKind: "tool_output" }));
    expect(textOf(renderer!.toJSON())).toContain("译文");
    expect(textOf(renderer!.toJSON())).not.toContain(rawText);
    // Copy still copies the original raw text, not the translation.
    await press("Copy");
    expect(clipboard.copyText).toHaveBeenLastCalledWith(rawText);
    // Switching back to formatted questions leaves the formatted view untranslated until requested there.
    await press("Show questions");
    expect(textOf(renderer!.toJSON())).toContain("Next step");
    expect(textOf(renderer!.toJSON())).not.toContain("译文");
    // Returning to raw data retains the raw translation and restores original on second click.
    await press("Show raw data");
    expect(textOf(renderer!.toJSON())).toContain("译文");
    await act(async () => translateButton("question-translate").props.onPress({ stopPropagation() {} }));
    expect(textOf(renderer!.toJSON())).toContain(rawText);
    expect(textOf(renderer!.toJSON())).not.toContain("译文");
  });

  it("translates plain-text raw question data inside an expanded inline ToolCallout", async () => {
    configured();
    const rawText = "Rollout scope\nStaging only";
    const data = classifyTool({
      name: "ask",
      callId: "question-inline-plain-raw",
      status: "completed",
      detail: { type: "plain_text", label: "Rollout scope", text: rawText },
    });
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, {
        value: { agentId: "parent-agent", kind: "tool_output", streaming: false },
      }, React.createElement(ToolCallout, {
        data, tokens, defaultExpanded: true, timelineCard: true,
      })));
    });
    // The question's own switch and translate share the card header's title row.
    const rowActions = renderer!.root.findByProps({ testID: "timeline-row-actions" });
    expect(rowActions.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Show raw data")).toHaveLength(1);
    expect(rowActions.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "question-translate")).toHaveLength(1);
    await press("Show raw data");
    expect(textOf(renderer!.toJSON())).toContain(rawText);
    await act(async () => translateButton("question-translate").props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledWith(expect.objectContaining({ action: "start", text: rawText, sourceKind: "tool_output" }));
    expect(textOf(renderer!.toJSON())).toContain("译文");
    expect(textOf(renderer!.toJSON())).not.toContain(rawText);
  });

  it("keeps raw JSON questionData without a translate button in raw view", async () => {
    configured();
    const data = classifyTool({
      name: "request_user_input",
      callId: "question-json-raw",
      status: "completed",
      detail: { type: "plain_text", text: "Choose?\nA" },
      questionData: { questions: [{ id: "0", question: "Choose?", options: ["A", "B"] }], answers: { "0": ["A"] } },
    });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    expect(renderer!.root.findAllByProps({ testID: "question-translate" }).length).toBeGreaterThan(0);
    await press("Show raw data");
    expect(renderer!.root.findAllByProps({ testID: "question-translate" })).toHaveLength(0);
  });

  it("translates every question page and retains translations while paging", async () => {
    configured();
    const data = classifyTool({ name: "AskUserQuestion", callId: "pages", status: "completed", questionData: {
      questions: [{ question: "First question", options: [{ label: "First option" }] },
        { question: "Second question", options: [{ label: "Second option" }] }],
    } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await act(async () => translateButton("question-translate").props.onPress({ stopPropagation() {} }));
    expect(host.rpc.mock.calls.map(([arg]) => (arg as { text: string }).text)).toEqual(
      expect.arrayContaining(["First question", "First option", "Second question", "Second option"]));
    await press("Next question");
    expect(textOf(renderer!.toJSON())).toContain("译文");
    expect(textOf(renderer!.toJSON())).not.toContain("Second question");
    expect(host.rpc).toHaveBeenCalledTimes(4);
  });

  it("does not send permission commands for translation", async () => {
    configured();
    const text = `Agent ${agentId} (Builder) needs permission.\n\n<permission-request>\n${JSON.stringify({ requestId: "p1", request: {
      name: "Bash", description: "Inspect output", input: { command: "cat /tmp/output" },
    } })}\n</permission-request>`;
    const data = classifyTool({ name: "agent_message", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    await act(async () => translateButton("permission-translate").props.onPress({ stopPropagation() {} }));
    expect(host.rpc.mock.calls.map(([arg]) => (arg as { text: string }).text)).not.toContain("cat /tmp/output");
    expect(textOf(renderer!.toJSON())).toContain("cat /tmp/output");
    expect(host.respondToPermission).not.toHaveBeenCalled();
  });
});

describe("structured detail translation", () => {
  function draw(data: ReturnType<typeof classifyTool>) {
    return React.createElement(PreviewPanelSample, { tokens, children: React.createElement(ToolPreviewContent, {
      data, tokens, compact: false, resolvePath: (path) => path, translationAgentId: "parent-agent",
    }) });
  }
  beforeEach(() => publishTranslationSettings({ enabled: true, mode: "openai", endpoint: "https://example.test/v1", endpointModel: "test" }, "structured-test"));
  it("retries a failed question field without re-requesting successful fields", async () => {
    const data = classifyTool({ name: "AskUserQuestion", callId: "retry", status: "completed", questionData: {
      questions: [{ question: "Choose", options: [{ label: "One" }, { label: "Two" }] }],
    } });
    host.rpc.mockRejectedValueOnce(new Error("temporary failure"));
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "question-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledTimes(3);
    expect(textOf(renderer!.toJSON())).toContain("temporary failure");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(host.rpc).toHaveBeenCalledTimes(4);
    expect(host.rpc.mock.calls[3]![0]).toEqual(expect.objectContaining({ text: "Choose" }));
    expect(textOf(renderer!.toJSON())).not.toContain("temporary failure");
  });
  it("translates a permission question by field and leaves the option structure intact", async () => {
    const text = `Agent ${agentId} (Builder) needs permission.\n\n<permission-request>\n${JSON.stringify({ requestId: "q1", request: {
      kind: "question", name: "request_user_input_async", input: { questions: [{ question: "Choose a path", options: [{ label: "First" }, { label: "Second", description: "Details" }] }] },
    } })}\n</permission-request>`;
    const data = classifyTool({ name: "agent_message", status: "completed", detail: { type: "plain_text", text },
      agentMessage: { event: "permission-required", sender: { id: agentId, title: "Builder" }, text } });
    await act(async () => { renderer = TestRenderer.create(draw(data)); });
    const button = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "permission-question-0-translate");
    await act(async () => button.props.onPress({ stopPropagation() {} }));
    const sent = host.rpc.mock.calls.map(([arg]) => (arg as { text: string }).text);
    expect(sent).toEqual(expect.arrayContaining(["Choose a path", "First", "Second", "Details"]));
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "permission-option-0-0")).toHaveLength(1);
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "permission-option-0-1")).toHaveLength(1);
    expect(host.respondToPermission).not.toHaveBeenCalled();
  });
});
