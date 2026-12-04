import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../../client/ui/use-reduced-motion", () => ({ useReducedMotion: () => motion.reduced }));
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
  copyText: clipboard.copyText,
  useToast: () => ({ show: clipboard.show, error: clipboard.error }),
  // The host's modal, a bottom sheet on a phone: its title and close are host-drawn.
  Modal: Object.assign((props: Record<string, unknown>) => React.createElement("HostSheet", props),
    { Content: (props: Record<string, unknown>) => React.createElement("HostSheetContent", props) }),
}));
vi.mock("../../client/ui/disclosure-header", () => ({ DISCLOSURE_HEADER: { icon: 14 } }));
// The renderer has no media queries, so the real hook reports touch. `pointer`
// switches a test to a mouse that hovers and cannot long-press.
const input = vi.hoisted(() => ({ pointer: false }));
vi.mock("../../client/ui/use-input-capabilities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/ui/use-input-capabilities")>();
  return { ...actual, useInputCapabilities: (compact?: boolean) => {
    const real = actual.useInputCapabilities(compact);
    // Pinned either way: a hover in one test would otherwise mark this native
    // session as hover-capable for every test after it.
    return input.pointer ? { ...real, hover: true, touch: false } : { ...real, hover: false, touch: true };
  } };
});

import { AssistantFooter, fitOneLine } from "../../client/components/turn-footer";
import { FooterDetails } from "../../client/components/footer-details";
import { toolbarLabel, copiedToast } from "../../client/i18n/toolbar-strings";
import { ProviderLogo } from "../../client/components/provider-logo";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { Animated, StyleSheet } from "./helpers/rn-mock";
import { seedMarkBitmaps } from "../../client/components/marks";
import { updateEnhancerPreferences } from "../../client/preferences";
import { TOOLBAR_TOOLTIP_MS } from "../../client/ui/toolbar-button";
import { formatFullStamp } from "../../client/ui/time";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
const at = new Date("2026-10-14T14:44:00Z");
const text = "Reply with **Markdown** and a second line.\nFull reply.";
/** The host's bottom sheet holding the turn details, if open. */
const sheets = (renderer: TestRenderer.ReactTestRenderer) => renderer.root.findAllByType("HostSheet" as never);
const closeSheet = (renderer: TestRenderer.ReactTestRenderer) => act(() => { sheets(renderer)[0]!.props.onOpenChange(false); });
const footer = (compact: boolean) => React.createElement(AssistantFooter, { text, at, tokens, compact });

beforeEach(() => {
  vi.clearAllMocks();
  motion.reduced = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 15, 16));
  seedMarkBitmaps({ "lobe:codex": "data:image/png;base64,codex" });
});
afterEach(() => {
  input.pointer = false;
  vi.useRealTimers();
  updateEnhancerPreferences({ language: "system" });
});

describe("assistant footer", () => {
  it.each(["ios", "web"].flatMap((platform) => [0, 1, 82000].flatMap((durationMs) =>
    ["grok", "cursor", "codex"].map((agentName) => ({ platform, durationMs, agentName })))))
  ("hides only replay-collapsed Grok and Cursor timing: $platform $agentName $durationMs", ({ platform, agentName, durationMs }) => {
    const globals = globalThis as { __rnMockOS?: string };
    const previousPlatform = globals.__rnMockOS;
    globals.__rnMockOS = platform;
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, agentName, modelName: agentName === "codex" ? "GPT-6.1-Sol" : "Grok 4.7", durationMs,
      startedAt: 1000, usage: { outputTokens: 42 },
    })); });
    try {
      // A replay stamps every item with the load time; a live turn times normally.
      const visible = (agentName !== "grok" && agentName !== "cursor") || durationMs >= 1000;
      expect(renderer.root.findAllByType("Pressable" as never).some((node) =>
        node.props.accessibilityLabel?.startsWith("Elapsed time:"))).toBe(visible);
      const toolbar = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      act(() => { toolbar.props.onLongPress(); });
      expect(renderer.root.findAllByType("View" as never).some((node) =>
        node.props.testID === "footer-detail-Elapsed time")).toBe(visible);
      expect(renderer.root.findAllByProps({ testID: "footer-detail-Agent" })).toHaveLength(0);
      for (const label of ["Model name", "Start time", "End time", "Output"]) {
        expect(renderer.root.findAllByType("View" as never).some((node) =>
          node.props.testID === `footer-detail-${label}`)).toBe(true);
      }
      const output = renderer.root.findAllByType("View" as never)
        .find((node) => node.props.testID === "footer-detail-Output")!;
      // The row's own glyph, then the copy glyph at its end.
      expect(output.findAllByType("Icon" as never).map((node) => node.props.name)).toEqual(["LogOut", "Copy"]);
    } finally {
      act(() => renderer.unmount());
      globals.__rnMockOS = previousPlatform;
    }
  });

  it.each(["en", "zh"] as const)("shows recorded token counts and zero, and hides missing values in %s", (language) => {
    updateEnhancerPreferences({ language });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, usage: { inputTokens: 123456, cachedInputTokens: 0 },
    })); });
    try {
      const toolbar = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      act(() => { toolbar.props.onLongPress(); });
      const rows = ["Input", "Cached"].map((label) =>
        renderer.root.findAllByType("View" as never).find((node) => node.props.testID === `footer-detail-${label}`)!);
      // The label, the value, and for the cache its hit rate against the input.
      expect(rows.map((row) => row.findAllByType("Text" as never).map((node) => [node.props.children].flat().filter((part) => typeof part === "string").join("")))).toEqual(language === "zh"
        ? [["输入", "123,456"], ["缓存", "0", " · 命中 0.0%"]]
        : [["Input", "123,456"], ["Cached", "0", " · 0.0% hit"]]);
      expect(renderer.root.findAllByProps({ testID: "footer-detail-Output" })).toHaveLength(0);
      expect(rows.map((row) => row.findAllByType("Icon" as never)[0]!.props.name)).toEqual(["LogIn", "Database"]);
      // A tap on a token row copies the raw count.
      expect(rows.map((row) => row.findAllByType("Pressable" as never)[0]!.props.accessibilityLabel))
        .toEqual(["Copy input tokens", "Copy cached tokens"]);
    } finally { act(() => renderer.unmount()); }
  });

  it.each(["ios", "android", "web"].flatMap((platform) =>
    ["toolbar", "reply", "model", "time", "duration"].map((target) => [platform, target] as const)))
  ("opens complete turn details by long-pressing %s %s without copying, and by tapping the metadata", (platform, target) => {
    const globals = globalThis as { __rnMockOS?: string };
    const previousPlatform = globals.__rnMockOS;
    globals.__rnMockOS = platform;
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, compact: true, agentName: "codex", modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol", thinkingLabel: "High",
      startedAt: 1000, durationMs: 3000,
    })); });
    try {
      const labels = { toolbar: undefined, reply: "Copy reply", model: "Turn details",
        time: `Start time ${formatFullStamp(new Date(1000))}`, duration: "Elapsed time: 3s" };
      const trigger = renderer.root.findAllByType("Pressable" as never).find((node) => target === "toolbar"
        ? node.props.testID === "footer-toolbar" : node.props.accessibilityLabel === labels[target as keyof typeof labels])!;
      act(() => { trigger.props.onLongPress(); });
      expect(clipboard.copyText).not.toHaveBeenCalled();
      const table = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "footer-details-table")!;
      expect(table.findAllByType("View" as never).filter((node) => node.props.testID?.startsWith("footer-detail-"))).toHaveLength(5);
      expect(sheets(renderer)).toHaveLength(1);
      closeSheet(renderer);
      expect(sheets(renderer)).toHaveLength(0);
      if (target === "reply") {
        act(() => { trigger.props.onPress(); });
        expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith(text);
        expect(sheets(renderer)).toHaveLength(0);
      } else if (target !== "toolbar") {
        // A tap on the model, the time or the elapsed time opens the same details; the panel copies.
        act(() => { trigger.props.onPress({}); });
        expect(clipboard.copyText).not.toHaveBeenCalled();
        expect(sheets(renderer)).toHaveLength(1);
      }
    } finally {
      act(() => renderer.unmount());
      globals.__rnMockOS = previousPlatform;
    }
  });

  it("copies each value from the hover table, including the full start time, and leaves duration read-only", async () => {
    // A pointer's hover card keeps the striped two-column table.
    input.pointer = true;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const startedAt = new Date(2026, 9, 15, 21, 2, 3).getTime();
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at: new Date(startedAt + 82000), tokens, agentName: "codex", modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol", thinkingLabel: "High",
      startedAt, durationMs: 82000,
    })); });
    try {
      const model = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityLabel === "Copy model name")!;
      act(() => { model.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      const table = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "footer-details-table")!;
      expect(table.findAllByType("Text" as never).map((node) => node.props.children))
        .toEqual(["模型名称", "GPT-6.1-Sol", "思考强度", "High", "开始时间", "10-15 21:02:03",
          "结束时间", "10-15 21:03:25", "耗时", "1分22秒"]);
      const buttons = table.findAllByType("Pressable" as never);
      expect(buttons.map((node) => node.props.accessibilityLabel))
        .toEqual(["Copy model name", "Copy thinking level", "Copy start time", "Copy end time"]);
      // The model row shows its display label but copies the configured model name.
      const copied = ["gpt-6.1-sol", "High", "10-15 21:02:03", "10-15 21:03:25"];
      for (const [index, value] of copied.entries()) {
        await act(async () => { buttons[index]!.props.onPress(); });
        expect(clipboard.copyText).toHaveBeenLastCalledWith(value);
        expect(buttons[index]!.findByType("Icon" as never).props.name).toBe("Check");
      }
      const duration = table.findAllByType("View" as never).find((node) => node.props.testID === "footer-detail-Elapsed time")!;
      expect(duration.findAllByType("Pressable" as never)).toHaveLength(0);
      const rows = table.findAllByType("View" as never).filter((node) => node.props.testID?.startsWith("footer-detail-"));
      expect(table.findAllByType(ProviderLogo).map((node) => node.props.provider)).toEqual(["codex"]);
      expect(table.findAllByType("Icon" as never).map((node) => node.props.name))
        .toEqual(["Check", "Brain", "Check", "Clock", "Check", "Clock", "Check", "Hourglass"]);
      for (const [index, row] of rows.entries()) {
        const slot = row.findAllByType("View" as never).find((node) => node.props.testID === "footer-value-icon")!;
        const valueCell = row.findAllByType("View" as never)
          .find((node) => StyleSheet.flatten(node.props.style).flex === 1)!;
        expect(valueCell.findAllByType("View" as never)).toContain(slot);
        expect(StyleSheet.flatten(slot.props.style)).toMatchObject({ width: 14, height: 14, flexShrink: 0 });
        const style = StyleSheet.flatten(row.props.style);
        expect(style.backgroundColor).toBe(index % 2 === 0 ? tokens.surface0 : tokens.v2.surface1);
        expect(style.minHeight).toBe(32);
        expect(row.findAllByType("View" as never).some((node) => StyleSheet.flatten(node.props.style).width === 72)).toBe(true);
      }
    } finally { act(() => renderer.unmount()); }
  });

  it("keeps a long model name on one line in the details panel", () => {
    // The panel's value column has to hold the longest names the providers use.
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, compact: true, modelId: "deepseek-chat", modelName: "DeepSeek V4.1 Flash Free", thinkingLabel: "High",
    })); });
    try {
      const toolbar = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      act(() => { toolbar.props.onLongPress(); });
      const row = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "footer-detail-Model name")!;
      const value = row.findAllByType("Text" as never).find((node) => node.props.children === "DeepSeek V4.1 Flash Free")!;
      expect(value.props.numberOfLines).toBe(1);
    } finally { act(() => renderer.unmount()); }
  });

  it("falls back to the model label when the agent has no configured model name", async () => {
    updateEnhancerPreferences({ language: "en" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, modelName: "Opus 5.5", thinkingLabel: "High",
    })); });
    try {
      const toolbar = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      act(() => { toolbar.props.onLongPress(); });
      const table = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "footer-details-table")!;
      await act(async () => { table.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Copy model name")!.props.onPress(); });
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith("Opus 5.5");
    } finally { act(() => renderer.unmount()); }
  });

  it("shows known timing even without a model and does not invent missing start or duration", () => {
    updateEnhancerPreferences({ language: "en" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, durationMs: 0,
    })); });
    try {
      const toolbar = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      act(() => { toolbar.props.onLongPress(); });
      const table = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "footer-details-table")!;
      const rowIds = table.findAllByType("View" as never).map((node) => node.props.testID)
        .filter((id) => id?.startsWith("footer-detail"));
      expect(rowIds).toEqual(["footer-details-table", "footer-detail-End time", "footer-detail-Elapsed time"]);
      expect(rowIds).not.toContain("footer-detail-Start time");
      expect(rowIds).not.toContain("footer-detail-Model name");
      expect(table.findAllByType("Text" as never).map((node) => node.props.children)).toContain("0s");
    } finally { act(() => renderer.unmount()); }
  });

  it.each(["ios", "android", "web"].flatMap((platform) => (["en", "zh"] as const).map((language) => ({ platform, language }))))
  ("raises tapped details in the host's bottom sheet as grouped rows that copy on a tap, on $platform in $language", async ({ platform, language }) => {
    const globals = globalThis as { __rnMockOS?: string };
    const previousPlatform = globals.__rnMockOS;
    globals.__rnMockOS = platform;
    updateEnhancerPreferences({ language });
    const startedAt = new Date(2026, 10, 28, 0, 42, 25).getTime();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at: new Date(startedAt + 191000), tokens, compact: true, agentName: "codex", modelId: "gpt-6.1-terra", modelName: "GPT-6.1 Terra",
      thinkingLabel: "xhigh", startedAt, durationMs: 191000,
      usage: { inputTokens: 243647, cachedInputTokens: 243456, outputTokens: 227 },
    })); });
    try {
      const trigger = renderer.root.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Turn details")!;
      act(() => { trigger.props.onPress({}); });
      const [sheet] = sheets(renderer);
      const zh = language === "zh";
      // The host draws the title and Close, as on its own turn stats sheet.
      expect(sheet!.props).toMatchObject({ open: true, title: zh ? "轮次详情" : "Turn details" });
      expect(sheet!.findAllByProps({ testID: "footer-panel-titlebar" })).toHaveLength(0);
      const groups = sheet!.findAllByType("View" as never).filter((node) => node.props.testID?.startsWith("footer-group-"));
      expect(groups.map((group) => group.findAllByType("Text" as never)[0]!.props.children))
        .toEqual(zh ? ["模型", "时间", "Token"] : ["Model", "Time", "Tokens"]);
      for (const group of groups) {
        const card = group.findAllByType("View" as never).find((node) => StyleSheet.flatten(node.props.style).borderRadius === 12)!;
        expect(StyleSheet.flatten(card.props.style)).toMatchObject({ backgroundColor: tokens.v2.surface1, overflow: "hidden" });
      }
      const rows = sheet!.findAllByType("View" as never).filter((node) => node.props.testID?.startsWith("footer-detail-"));
      expect(rows.map((row) => row.props.testID.slice("footer-detail-".length)))
        .toEqual(["Model name", "Thinking level", "Start time", "End time", "Elapsed time", "Input", "Cached", "Output"]);
      const cached = rows.find((row) => row.props.testID === "footer-detail-Cached")!;
      expect(cached.findAllByType("Text" as never).map((node) => [node.props.children].flat().filter((part) => typeof part === "string").join("")))
        .toEqual(zh ? ["缓存", "243,456", " · 命中 99.9%"] : ["Cached", "243,456", " · 99.9% hit"]);
      // Every row but the elapsed time is one 48pt button that copies its value.
      const buttons = sheet!.findAllByType("Pressable" as never);
      expect(buttons.map((node) => node.props.accessibilityLabel)).toEqual(["Copy model name", "Copy thinking level",
        "Copy start time", "Copy end time", "Copy input tokens", "Copy cached tokens", "Copy output tokens"]);
      for (const button of buttons) {
        const style = button.props.style;
        expect(StyleSheet.flatten(typeof style === "function" ? style({ pressed: false }) : style).minHeight).toBe(48);
      }
      const values = ["gpt-6.1-terra", "xhigh", formatFullStamp(new Date(startedAt)), formatFullStamp(new Date(startedAt + 191000)), "243647", "243456", "227"];
      for (const [index, value] of values.entries()) {
        await act(async () => { sheet!.findAllByType("Pressable" as never)[index]!.props.onPress(); });
        expect(clipboard.copyText).toHaveBeenLastCalledWith(value);
      }
      expect(sheet!.findAllByType("Pressable" as never)[0]!.props.accessibilityLabel).toBe("Copied");
      expect(sheet!.findAllByType("Text" as never).map((node) => node.props.children))
        .toContain(zh ? "点按一行复制它的值" : "Tap a row to copy its value");
      closeSheet(renderer);
      expect(sheets(renderer)).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
      globals.__rnMockOS = previousPlatform;
    }
  });

  it.each(["ios", "android", "web"])("reveals model details on a tap and copies from the panel on %s", async (platform) => {
    const globals = globalThis as { __rnMockOS?: string };
    const previousPlatform = globals.__rnMockOS;
    globals.__rnMockOS = platform;
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, compact: true, modelId: "opus", modelName: "Opus 5.5", thinkingLabel: "High",
    })); });
    const details = () => renderer.root.findAllByProps({ testID: "footer-details-table" })
      .filter((node) => (node.type as unknown) === "View");
    try {
      expect(details()).toHaveLength(0);
      const trigger = renderer.root.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Turn details")!;
      expect(trigger.props.onFocus).toBeUndefined();
      act(() => { trigger.props.onPress({}); });
      expect(clipboard.copyText).not.toHaveBeenCalled();
      expect(details()).toHaveLength(1);
      expect(sheets(renderer)[0]!.props.title).toBe("轮次详情");
      expect(renderer.root.findAllByType("Text" as never).map((node) => node.props.children))
        .not.toContain("复制模型名称");
      expect(details()[0]!.findAllByType("Text" as never)
        .map((node) => [node.props.children].flat().join(""))).toEqual(["模型", "模型名称", "Opus 5.5", "思考强度", "High",
          "时间", "结束时间", formatFullStamp(at), "点按一行复制它的值"]);
      const copyButton = details()[0]!.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Copy model name")!;
      // Each row leads with its glyph.
      expect(details()[0]!.findAllByType("View" as never)
        .filter((node) => node.props.testID === "footer-value-icon")).toHaveLength(3);
      await act(async () => { copyButton.props.onPress(); });
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith("opus");
      expect(clipboard.show).toHaveBeenCalledExactlyOnceWith("已复制模型名称");
      expect(copyButton.props.accessibilityLabel).toBe("Copied");
      closeSheet(renderer);
      expect(details()).toHaveLength(0);
      act(() => { trigger.props.onPress({}); });
      expect(details()).toHaveLength(1);
    } finally {
      act(() => renderer.unmount());
      globals.__rnMockOS = previousPlatform;
    }
  });

  it("keeps hover details clickable while crossing from the model and closes after leaving", async () => {
    input.pointer = true;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, modelId: "opus", modelName: "Opus 5.5", thinkingLabel: "High",
    })); });
    const details = () => renderer.root.findAllByProps({ testID: "footer-details-table" })
      .filter((node) => (node.type as unknown) === "View");
    try {
      const trigger = renderer.root.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Copy model name")!;
      act(() => { trigger.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS - 1); });
      expect(details()).toHaveLength(0);
      act(() => { vi.advanceTimersByTime(1); });
      expect(details()).toHaveLength(1);
      act(() => { trigger.props.onHoverOut(); });
      act(() => { vi.advanceTimersByTime(60); });
      const panel = renderer.root.findAllByType("Pressable" as never)
        .find((node) => node.props.accessible === false && node.props.onHoverIn)!;
      act(() => { panel.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(500); });
      expect(details()).toHaveLength(1);
      await act(async () => { details()[0]!.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Copy model name")!.props.onPress(); });
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith("opus");
      act(() => { panel.props.onHoverOut(); });
      act(() => { vi.advanceTimersByTime(120); });
      expect(details()).toHaveLength(0);
      act(() => { trigger.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(100); trigger.props.onHoverOut(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(details()).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it.each(([
    ["web", "en", "Elapsed time: 3 min 56 s"],
    ["web", "zh", "耗时： 3 分 56 秒"],
    ["ios", "en", "Elapsed time: 3 min 56 s"],
    ["ios", "zh", "耗时： 3 分 56 秒"],
  ] as const).flatMap(([platform, language, durationHint]) =>
    [null, new Date(2026, 9, 14, 17, 50, 13).getTime(), 0].map((startedAt) =>
      ({ platform, language, durationHint, startedAt }))))(
    "shows passive metadata hints on $platform in $language (startedAt=$startedAt)", ({ platform, language, durationHint, startedAt }) => {
    input.pointer = true;
    const globals = globalThis as { __rnMockOS?: string };
    const previousPlatform = globals.__rnMockOS;
    globals.__rnMockOS = platform;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 9, 15, 16));
    updateEnhancerPreferences({ language });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at: new Date(2026, 9, 15, 15, 5, 3), tokens, thinkingLabel: "High", durationMs: 236000, startedAt,
    })); });
    const labels = () => renderer.root.findAllByType("Text" as never).map((node) => node.props.children);
    try {
      const metadata = renderer.root.findAllByType("Pressable" as never).filter((node) => node.props.accessibilityRole === "image");
      expect(metadata).toHaveLength(2);
      expect(labels()).toEqual(["15:05", language === "zh" ? "3分56秒" : "3m 56s"]);
      const timeLabel = startedAt != null ? (language === "zh" ? "开始时间" : "Start time")
        : (language === "zh" ? "结束时间" : "End time");
      const timeStamp = startedAt != null ? formatFullStamp(new Date(startedAt)) : "10-15 15:05:03";
      for (const [index, hint] of [`${timeLabel} ${timeStamp}`, durationHint].entries()) {
        const item = metadata[index]!;
        expect(item.props.onPress).toBeUndefined();
        expect(item.props.focusable).toBe(false);
        expect(StyleSheet.flatten(item.props.style).cursor).toBeUndefined();
        act(() => { item.props.onHoverIn(); });
        act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS - 1); });
        expect(labels()).not.toContain(hint);
        act(() => { vi.advanceTimersByTime(1); });
        expect(labels()).toContain(hint);
        act(() => { item.props.onHoverOut(); });
        expect(labels()).not.toContain(hint);
      }
      expect(clipboard.copyText).not.toHaveBeenCalled();
    } finally {
      act(() => renderer.unmount());
      globals.__rnMockOS = previousPlatform;
    }
  });

  it.each([
    ["en", "Copy reply", "Copy model name", "Copied"],
    ["zh", "复制回复", "复制模型名称", "已复制"],
  ] as const)("shows delayed copy hints in %s and clears them on exit", async (language, replyHint, modelHint, copiedHint) => {
    input.pointer = true;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    updateEnhancerPreferences({ language });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, modelId: "opus", modelName: "Opus 5.5", thinkingLabel: "High",
    })); });
    const labels = () => renderer.root.findAllByType("Text" as never).map((node) => node.props.children);
    try {
      const buttons = renderer.root.findAllByType("Pressable" as never).filter((node) => node.props.accessibilityRole === "button");
      expect(buttons).toHaveLength(2);
      expect(labels()).not.toContain(replyHint);
      act(() => { buttons[0]!.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS - 1); });
      expect(labels()).not.toContain(replyHint);
      act(() => { vi.advanceTimersByTime(1); });
      expect(labels()).toContain(replyHint);
      await act(async () => { buttons[0]!.props.onPress(); });
      expect(labels()).toContain(copiedHint);
      act(() => { buttons[0]!.props.onHoverOut(); });
      expect(labels()).not.toContain(copiedHint);
      act(() => { buttons[1]!.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(labels()).not.toContain(modelHint);
      await act(async () => { buttons[1]!.props.onPress(); });
      expect(renderer.root.findAllByType("Pressable" as never)
        .filter((node) => node.props.accessibilityLabel === "Model name copied")).toHaveLength(1);
      expect(clipboard.copyText).toHaveBeenLastCalledWith("opus");
      act(() => { buttons[1]!.props.onHoverOut(); });
      act(() => { vi.advanceTimersByTime(120); });
      expect(labels()).not.toContain(copiedHint);
      act(() => { buttons[1]!.props.onHoverIn(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS - 1); });
      act(() => { buttons[1]!.props.onHoverOut(); });
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(labels()).not.toContain(copiedHint);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it.each([
    { agentName: "cursor", label: "Cursor", mark: "provider:cursor" },
    { agentName: "grok", label: "Grok", mark: "lobe:grok" },
    { agentName: "opencode", label: "OpenCode", mark: "lobe:opencode" },
  ])("shows the $label provider mark when serving a Grok model", ({ agentName, label, mark }) => {
    const uri = `data:image/png;base64,${agentName}`;
    seedMarkBitmaps({ [mark]: uri });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, agentName, modelName: "Grok 4.7",
    })); });
    try {
      const image = renderer.root.findByType("Image" as never);
      expect(image.props.accessibilityLabel).toBe(label);
      expect(image.props.source.uri).toBe(uri);
      expect(StyleSheet.flatten(image.props.style).tintColor).toBe(tokens.foregroundMuted);
    } finally {
      act(() => renderer.unmount());
    }
  });
  it("shows agent, model, today's time and duration after Copy in order", () => {
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at: new Date(2026, 9, 15, 15, 5, 3), tokens,
      agentName: "codex", modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol", thinkingLabel: "Medium", durationMs: 138000,
    })); });
    try {
      const labels = renderer.root.findAllByType("Text" as never)
        .map((node) => [node.props.children].flat().join(""));
      expect(labels).toEqual(["GPT-6.1-Sol", "15:05", "2分18秒"]);
      expect(renderer.root.findAllByType("Icon" as never).map((node) => node.props.name))
        .toEqual(["Copy", "Clock", "Hourglass"]);
      const image = renderer.root.findByType("Image" as never);
      expect(image.props.accessibilityLabel).toBe("Codex");
      expect(StyleSheet.flatten(image.props.style).tintColor).toBe(tokens.foregroundMuted);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("omits unavailable metadata and retains a measured zero duration", () => {
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(footer(false)); });
    try {
      expect(renderer.root.findAllByType("Text" as never)).toHaveLength(1);
      act(() => { renderer.update(React.createElement(AssistantFooter, { text, at, tokens, durationMs: 0 })); });
      expect(renderer.root.findAllByType("Text" as never).at(-1)!.props.children).toBe("0秒");
    } finally {
      act(() => renderer.unmount());
    }
  });
  it.each([false, true])("copies the raw model name independently of the reply (compact=%s)", async (compact) => {
    input.pointer = true;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, compact, agentName: "codex", modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol", thinkingLabel: "Medium",
    })); });
    try {
      const button = renderer.root.findByProps({ accessibilityLabel: "Copy model name" });
      const labelsBeforeCopy = renderer.root.findAllByType("Text" as never).map((node) => node.props.children);
      expect(button.props.hitSlop).toBe(compact ? 10 : 0);
      await act(async () => { button.props.onPress(); });
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith("gpt-6.1-sol");
      expect(clipboard.show).toHaveBeenCalledExactlyOnceWith("已复制模型名称");
      expect(renderer.root.findByProps({ accessibilityLabel: "Model name copied" })).toBeDefined();
      expect(button.findAllByType("Image" as never)).toHaveLength(0);
      expect(button.findByType("Icon" as never).props).toMatchObject({ name: "Check", size: 14, color: tokens.success });
      expect(renderer.root.findAllByType("Text" as never).map((node) => node.props.children))
        .toEqual(labelsBeforeCopy);
      await act(async () => { renderer.root.findByProps({ accessibilityLabel: "Copy reply" }).props.onPress(); });
      expect(clipboard.copyText).toHaveBeenLastCalledWith(text);
      await act(async () => { vi.advanceTimersByTime(1200); });
      expect(button.findByType(ProviderLogo).props.provider).toBe("codex");
      expect(button.findAllByType("Icon" as never)).toHaveLength(0);
      expect(button.findByType("Text" as never).props.children).toBe("GPT-6.1-Sol");
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("reports a failed model copy without showing success", async () => {
    input.pointer = true;
    clipboard.copyText.mockRejectedValueOnce(new Error("Clipboard unavailable"));
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol",
    })); });
    try {
      await act(async () => { renderer.root.findByProps({ accessibilityLabel: "Copy model name" }).props.onPress(); });
      expect(clipboard.error).toHaveBeenCalledOnce();
      expect(clipboard.show).not.toHaveBeenCalled();
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Model name copied" })).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
    }
  });
  it("leaves 16pt below the compact Copy row, beyond its touch extension", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(footer(true)); });
    try {
      const container = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      const button = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityRole === "button")!;
      const style = StyleSheet.flatten(container.props.style);
      // A touch row's target reaches 16pt up; the 24pt line stays where it was drawn.
      expect(style.minHeight).toBe(24 + 16);
      expect(style.paddingTop).toBe(16);
      expect(style.marginTop).toBe(8 - 16);
      expect(style.flexWrap).toBe("nowrap");
      expect(style.gap).toBe(8);
      expect(style.marginBottom).toBe(16);
      expect(button.props.hitSlop).toBe(10);
      expect(style.marginBottom).toBeGreaterThan(button.props.hitSlop);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it.each([false, true])("keeps 16pt below Copy across layout changes (compact=%s)", (compact) => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(footer(compact)); });
    try {
      const container = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      expect(StyleSheet.flatten(container.props.style).marginBottom).toBe(16);
      expect(renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityRole === "button")!.props.hitSlop).toBe(compact ? 10 : 0);
      act(() => renderer.update(footer(!compact)));
      expect(StyleSheet.flatten(container.props.style).marginBottom).toBe(16);
      expect(renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityRole === "button")!.props.hitSlop).toBe(compact ? 0 : 10);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it.each([false, true])("copies the full reply and confirms success (compact=%s)", async (compact) => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(footer(compact)); });
    try {
      await act(async () => { renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityRole === "button")!.props.onPress(); });
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith(text);
      expect(renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityRole === "button")!.props.accessibilityLabel).toBe("Reply copied");
      const button = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityRole === "button")!;
      expect(button.findByType("Icon" as never).props.name).toBe("Check");
      // Icon only: the label lives in the tooltip and accessibility label.
      expect(button.findAllByType("Text" as never)).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
    }
  });
});

describe("assistant footer above the host's own footer (Paseo 0.17.5+)", () => {
  const hosted = (compact: boolean, spaceAbove: number, extra: Record<string, unknown> = {}) => React.createElement(AssistantFooter, {
    text, at: new Date(2026, 9, 15, 15, 5, 3), tokens, compact, hostFooter: { spaceAbove },
    agentName: "codex", modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol", durationMs: 138000, ...extra,
  });

  it.each([false, true])("leaves Copy, the clock and the elapsed time to the host row (compact=%s)", (compact) => {
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(hosted(compact, 20)); });
    try {
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Copy reply" })).toHaveLength(0);
      expect(renderer.root.findAllByType("Text" as never).map((node) => [node.props.children].flat().join("")))
        .toEqual(["GPT-6.1-Sol"]);
      expect(renderer.root.findAllByType("Icon" as never)).toHaveLength(0);
      // The elapsed time stays in the details the model name opens.
      const toolbar = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      act(() => { toolbar.props.onLongPress(); });
      expect(renderer.root.findAllByType("View" as never).some((node) => node.props.testID === "footer-detail-Elapsed time")).toBe(true);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it.each([[20, -16], [12, -8]])("takes back the host's %ipt so the rows sit 4pt apart", (spaceAbove, marginBottom) => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(hosted(true, spaceAbove)); });
    try {
      const container = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      expect(StyleSheet.flatten(container.props.style).marginBottom).toBe(marginBottom);
      act(() => renderer.update(footer(true)));
      const plain = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      expect(StyleSheet.flatten(plain.props.style).marginBottom).toBe(16);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it.each([false, true])("lifts a touch row's target above its line, and a tap anywhere on it opens the details (pointer=%s)", (pointer) => {
    // Above the host's footer the row's lower 16pt lie outside its own list
    // cell, which a phone never hit-tests; only the top 8pt took a tap.
    input.pointer = pointer;
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(hosted(true, 20, { thinkingLabel: "High" })); });
    try {
      const row = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      const style = StyleSheet.flatten(row.props.style);
      const lift = pointer ? 0 : 16;
      expect(style).toMatchObject({ minHeight: 24 + lift, marginTop: 8 - lift, marginBottom: -16 });
      expect(style.paddingTop ?? 0).toBe(lift);
      if (pointer) {
        expect(row.props.onPress).toBeUndefined();
      } else {
        act(() => { row.props.onPress({}); });
        expect(sheets(renderer)).toHaveLength(1);
      }
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("follows the model with a dot, the Brain icon and the thinking level", () => {
    updateEnhancerPreferences({ language: "zh" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(hosted(false, 20, { thinkingLabel: "High" })); });
    try {
      const model = renderer.root.findAll((node) => node.props.accessibilityLabel === "Turn details" && node.type === ("Pressable" as never))[0]!;
      expect(model.findAllByType("Text" as never).map((node) => [node.props.children].flat().join(""))).toEqual(["GPT-6.1-Sol", "·", "High"]);
      expect(model.findAllByType("Icon" as never).map((node) => node.props.name)).toEqual(["Brain"]);
      // An older host's full row keeps the model alone.
      act(() => renderer.update(React.createElement(AssistantFooter, { ...hosted(false, 20, { thinkingLabel: "High" }).props, hostFooter: null })));
      expect(renderer.root.findAllByProps({ testID: "footer-thinking" })).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("shows the turn's start time, beside the host row's end time", () => {
    const startedAt = new Date(2026, 9, 15, 14, 47, 9).getTime();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(hosted(false, 20, { startedAt })); });
    try {
      expect(renderer.root.findByProps({ testID: "footer-clock" }).props.children).toBe("14:47");
      // The prompt's send time, with the send glyph.
      expect(renderer.root.findAllByType("Icon" as never).map((node) => node.props.name)).toContain("Send");
      expect(renderer.root.findAllByProps({ accessibilityLabel: `Start time ${formatFullStamp(new Date(startedAt))}` }).length).toBeGreaterThan(0);
      // Without a known start the host row's end time is enough.
      act(() => renderer.update(hosted(false, 20, { startedAt: null })));
      expect(renderer.root.findAllByProps({ testID: "footer-clock" })).toHaveLength(0);
      // An older host's full row keeps the end time.
      act(() => renderer.update(React.createElement(AssistantFooter, { ...hosted(false, 20, { startedAt }).props, hostFooter: null })));
      expect(renderer.root.findByProps({ testID: "footer-clock" }).props.children).toBe("15:05");
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("draws nothing when the host row already says everything", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(hosted(false, 20, { modelName: null })); });
    try {
      expect(renderer.toJSON()).toBeNull();
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("keeps the model on a narrow phone once Copy and the clock are gone, widths measured before included", () => {
    const item = (renderer: TestRenderer.ReactTestRenderer, label: string) => renderer.root.findAll((node) =>
      node.type === ("View" as never) && typeof node.props.onLayout === "function" &&
      node.findAll((child) => typeof child.props.accessibilityLabel === "string" &&
        child.props.accessibilityLabel.startsWith(label)).length > 0)[0]!;
    const layout = (node: TestRenderer.ReactTestInstance, width: number) =>
      act(() => { node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 24 } } }); });
    const plain = React.createElement(AssistantFooter, { text, at, tokens, compact: true, agentName: "codex",
      modelName: "GPT-6.1-Sol", startedAt: at.getTime() - 138000, durationMs: 138000 });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(plain); });
    try {
      const row = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      layout(item(renderer, "Copy reply"), 52);
      layout(item(renderer, "Turn details"), 100);
      layout(item(renderer, "Start time"), 54);
      layout(item(renderer, "Elapsed time:"), 60);
      layout(row, 170);
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Turn details" })).toHaveLength(0);
      // The host turns out to draw its own row: Copy's stale width no longer counts.
      act(() => renderer.update(React.createElement(AssistantFooter, { ...plain.props, hostFooter: { spaceAbove: 20 } })));
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Turn details" }).length).toBeGreaterThan(0);
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Copy reply" })).toHaveLength(0);
    } finally {
      act(() => renderer.unmount());
    }
  });
});

describe("assistant footer hover, as the host's turn footer", () => {
  it.each([null, { spaceAbove: 20 }])("brightens the glyph and text without a fill (host footer %o)", (hostFooter) => {
    input.pointer = true;
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, hostFooter, agentName: "codex", modelId: "gpt-6.1-sol", modelName: "GPT-6.1-Sol", thinkingLabel: "High",
    })); });
    try {
      const model = renderer.root.findAll((node) => node.type === ("Pressable" as never) && node.props.accessibilityLabel === "Copy model name")[0]!;
      act(() => model.props.onHoverIn());
      const hovered = renderer.root.findAll((node) => node.type === ("Pressable" as never) && node.props.accessibilityLabel === "Copy model name")[0]!;
      const style = typeof hovered.props.style === "function" ? hovered.props.style({ pressed: false }) : hovered.props.style;
      expect(StyleSheet.flatten(style).backgroundColor).toBeUndefined();
      const texts = hovered.findAllByType("Text" as never).filter((node) => node.props.testID !== "footer-thinking-dot");
      for (const node of texts) expect(StyleSheet.flatten(node.props.style).color).toBe(tokens.foreground);
      expect(hovered.findByType(ProviderLogo).props.color).toBe(tokens.foreground);
      act(() => hovered.props.onHoverOut());
      const rested = renderer.root.findAll((node) => node.type === ("Pressable" as never) && node.props.accessibilityLabel === "Copy model name")[0]!;
      expect(StyleSheet.flatten(rested.findAllByType("Text" as never)[0]!.props.style).color).toBe(tokens.foregroundMuted);
    } finally {
      act(() => renderer.unmount());
    }
  });
});

describe("assistant footer details motion", () => {
  it.each([
    // A tap raises the host's sheet, whose motion is the host's; the hover card is ours.
    { platform: "web", entry: "hover" },
  ].flatMap((scenario) => [false, true].map((reduced) => ({ ...scenario, reduced }))))
  ("gently reveals details on $platform $entry and respects reduced motion ($reduced)", ({ platform, reduced }) => {
    const globals = globalThis as { __rnMockOS?: string };
    const previousPlatform = globals.__rnMockOS;
    globals.__rnMockOS = platform;
    motion.reduced = reduced;
    input.pointer = true;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const timing = vi.spyOn(Animated, "timing");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, {
      text, at, tokens, modelId: "opus", modelName: "Opus 5.5",
    })); });
    try {
      const trigger = renderer.root.findAllByType("Pressable" as never)
        .find((node) => node.props.accessibilityLabel === "Copy model name")!;
      expect(timing).not.toHaveBeenCalled();
      const open = () => {
        act(() => { trigger.props.onHoverIn(); });
        act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      };
      open();
      const animated = renderer.root.findByType("Animated.View" as never);
      expect(animated.findAllByType("View" as never)
        .filter((node) => node.props.testID === "toolbar-details-frame")).toHaveLength(1);
      const opacity = StyleSheet.flatten(animated.props.style).opacity;
      expect(opacity).toMatchObject({ __value: reduced ? 1 : platform === "web" ? 0.9 : 0 });
      if (reduced) {
        expect(timing).not.toHaveBeenCalled();
        expect(StyleSheet.flatten(animated.props.style).transform).toEqual([{ translateY: 0 }]);
      } else {
        expect(timing).toHaveBeenCalledExactlyOnceWith(opacity, expect.objectContaining({
          toValue: 1, duration: platform === "web" ? 100 : 140, useNativeDriver: platform !== "web",
        }));
        const interpolate = vi.spyOn(opacity as InstanceType<typeof Animated.Value>, "interpolate");
        act(() => { renderer.update(React.createElement(AssistantFooter, {
          text, at, tokens, modelId: "opus", modelName: "Opus 5.5", durationMs: 1000,
        })); });
        expect(interpolate).not.toHaveBeenCalled();
        // Updating the details must not replay their entrance.
        expect(timing).toHaveBeenCalledTimes(1);
        interpolate.mockRestore();
      }
      act(() => { trigger.props.onHoverOut(); });
      act(() => { vi.advanceTimersByTime(120); });
      expect(renderer.root.findAllByType("Animated.View" as never)).toHaveLength(0);
      open();
      expect(renderer.root.findAllByType("Animated.View" as never)).toHaveLength(1);
      expect(timing).toHaveBeenCalledTimes(reduced ? 0 : 2);
    } finally {
      act(() => renderer.unmount());
      timing.mockRestore();
      globals.__rnMockOS = previousPlatform;
      motion.reduced = false;
    }
  });
});

describe("compact footer on one line", () => {
  const props = { text, at, tokens, agentName: "claude", modelName: "Opus 5.5", startedAt: at.getTime() - 32000, durationMs: 32000 };
  const layout = (node: TestRenderer.ReactTestInstance, width: number) =>
    act(() => { node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 24 } } }); });
  /** The measured ToolbarItem root that holds the labelled control. */
  const item = (renderer: TestRenderer.ReactTestRenderer, label: string) => renderer.root.findAll((node) =>
    node.type === ("View" as never) && typeof node.props.onLayout === "function" &&
    node.findAll((child) => typeof child.props.accessibilityLabel === "string" &&
      child.props.accessibilityLabel.startsWith(label)).length > 0)[0]!;
  const shown = (renderer: TestRenderer.ReactTestRenderer) => ["Copy reply", "Turn details", "Start time", "Elapsed time:"]
    .filter((label) => renderer.root.findAll((node) => typeof node.props.accessibilityLabel === "string" &&
      node.props.accessibilityLabel.startsWith(label)).length > 0);

  it("keeps the elapsed time and drops the clock, then the model name, as the row narrows", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, { ...props, compact: true })); });
    try {
      const row = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      expect(shown(renderer)).toEqual(["Copy reply", "Turn details", "Start time", "Elapsed time:"]);
      layout(item(renderer, "Copy reply"), 52);
      layout(item(renderer, "Turn details"), 84);
      layout(item(renderer, "Start time"), 54);
      layout(item(renderer, "Elapsed time:"), 46);
      // 52 + 84 + 54 + 46 + 3 gaps of 8 = 260.
      layout(row, 260);
      expect(shown(renderer)).toEqual(["Copy reply", "Turn details", "Start time", "Elapsed time:"]);
      layout(row, 240);
      expect(shown(renderer)).toEqual(["Copy reply", "Turn details", "Elapsed time:"]);
      layout(row, 150);
      expect(shown(renderer)).toEqual(["Copy reply", "Elapsed time:"]);
      // The details still carry what the row dropped.
      act(() => { row.props.onLongPress(); });
      for (const label of ["Model name", "Start time", "End time", "Elapsed time"]) {
        expect(renderer.root.findAllByProps({ testID: `footer-detail-${label}` }).length).toBeGreaterThan(0);
      }
      closeSheet(renderer);
      layout(row, 393);
      expect(shown(renderer)).toEqual(["Copy reply", "Turn details", "Start time", "Elapsed time:"]);
    } finally { act(() => renderer.unmount()); }
  });

  it("wraps on desktop instead of dropping anything", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, { ...props, compact: false })); });
    try {
      const row = renderer.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!;
      expect(StyleSheet.flatten(row.props.style).flexWrap).toBe("wrap");
      expect(row.props.onLayout).toBeUndefined();
      expect(shown(renderer)).toEqual(["Copy reply", "Turn details", "Start time", "Elapsed time:"]);
    } finally { act(() => renderer.unmount()); }
  });

  it("counts only the items it draws", () => {
    expect(fitOneLine({ copy: 52, model: 84, clock: 54, duration: 46 }, 260, 8)).toEqual({ model: true, ref: true, clock: true });
    expect(fitOneLine({ copy: 52, model: 84, clock: 54, duration: 46 }, 259, 8)).toEqual({ model: true, ref: true, clock: false });
    expect(fitOneLine({ copy: 52, translate: 24, model: 84, clock: 54, duration: 46 }, 260, 8)).toEqual({ model: true, ref: true, clock: false });
    // No duration and no model: the clock has the room.
    expect(fitOneLine({ copy: 52, clock: 54 }, 114, 8)).toEqual({ model: true, ref: true, clock: true });
    expect(fitOneLine({ copy: 52, model: 300, clock: 54, duration: 46 }, 200, 8)).toEqual({ model: false, ref: false, clock: false });
  });
});

describe("turn reference ID in the footer", () => {
  const REF = "CLAUDE-1a";
  const refNode = (renderer: TestRenderer.ReactTestRenderer) => renderer.root.findAll((node) => node.props.testID === "footer-ref" && typeof node.props.onPress === "function")[0];
  const mount = (props: Record<string, unknown>) => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(AssistantFooter, { text, at, tokens, ...props })); });
    return renderer;
  };

  it("draws the reference only when the turn has one", () => {
    const without = mount({});
    try { expect(without.root.findAllByProps({ testID: "footer-ref" })).toHaveLength(0); } finally { act(() => without.unmount()); }
    const withRef = mount({ turnRef: REF });
    try {
      expect(withRef.root.findAllByType("Icon" as never).some((node) => node.props.name === "Hash")).toBe(true);
      expect(withRef.root.findAllByType("Text" as never).map((node) => [node.props.children].flat().join(""))).toContain(`Ref: ${REF}`);
    } finally { act(() => withRef.unmount()); }
  });

  it("copies the labelled reference on a click, and opens the details on a touch tap", () => {
    input.pointer = true;
    const desktop = mount({ turnRef: REF });
    try {
      act(() => { refNode(desktop)!.props.onPress(); });
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith(`Ref: ${REF}`);
    } finally { act(() => desktop.unmount()); }
    clipboard.copyText.mockClear();
    input.pointer = false;
    const touch = mount({ turnRef: REF });
    try {
      act(() => { refNode(touch)!.props.onPress(); });
      expect(clipboard.copyText).not.toHaveBeenCalled();
      expect(sheets(touch)).toHaveLength(1);
      const row = touch.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityLabel === "Copy reference ID")!;
      act(() => { row.props.onPress(); });
      // The details row copies the bare ID; the footer item copies it with its label.
      expect(clipboard.copyText).toHaveBeenCalledExactlyOnceWith(REF);
    } finally { act(() => touch.unmount()); }
  });

  it("keeps the hosted row when the reference is all it has", () => {
    const hostFooter = { spaceAbove: 20 };
    const bare = mount({ hostFooter });
    try { expect(bare.toJSON()).toBeNull(); } finally { act(() => bare.unmount()); }
    const withRef = mount({ hostFooter, turnRef: REF });
    try {
      expect(withRef.toJSON()).not.toBeNull();
      expect(withRef.root.findAllByProps({ testID: "footer-ref" }).length).toBeGreaterThan(0);
    } finally { act(() => withRef.unmount()); }
  });

  it("drops the clock first, then the reference, then the model as a phone row narrows", () => {
    const widths = { copy: 52, model: 84, ref: 100, clock: 54, duration: 46 };
    // 52 + 84 + 100 + 54 + 46 + 4 gaps of 8 = 368.
    expect(fitOneLine(widths, 368, 8)).toEqual({ model: true, ref: true, clock: true });
    expect(fitOneLine(widths, 367, 8)).toEqual({ model: true, ref: true, clock: false });
    expect(fitOneLine(widths, 305, 8)).toEqual({ model: true, ref: false, clock: false });
    expect(fitOneLine(widths, 200, 8)).toEqual({ model: true, ref: false, clock: false });
    expect(fitOneLine(widths, 150, 8)).toEqual({ model: false, ref: false, clock: false });
  });

  it("lists the reference in the desktop details panel and the phone sheet, with a copy action", () => {
    let panel!: ReturnType<typeof TestRenderer.create>;
    act(() => { panel = TestRenderer.create(React.createElement(FooterDetails, { tokens, modelName: "Opus 5.5", turnRef: REF })); });
    try {
      const row = panel.root.findByProps({ testID: "footer-detail-Reference" });
      expect(row.findAllByType("Icon" as never).map((node) => node.props.name)).toEqual(["Hash", "Copy"]);
      expect(row.findAllByType("Text" as never).map((node) => [node.props.children].flat().join(""))).toContain(REF);
    } finally { act(() => panel.unmount()); }
    let noRef!: ReturnType<typeof TestRenderer.create>;
    act(() => { noRef = TestRenderer.create(React.createElement(FooterDetails, { tokens, modelName: "Opus 5.5" })); });
    try { expect(noRef.root.findAllByProps({ testID: "footer-detail-Reference" })).toHaveLength(0); } finally { act(() => noRef.unmount()); }
    const sheet = mount({ turnRef: REF, modelName: "Opus 5.5" });
    try {
      act(() => { sheet.root.findAllByType("Pressable" as never).find((node) => node.props.testID === "footer-toolbar")!.props.onLongPress(); });
      expect(sheet.root.findAllByProps({ testID: "footer-detail-Reference" }).length).toBeGreaterThan(0);
      expect(sheet.root.findAllByProps({ testID: "footer-group-Reference" }).length).toBeGreaterThan(0);
    } finally { act(() => sheet.unmount()); }
  });

  it("translates the reference labels", () => {
    expect(toolbarLabel("Reference", "zh")).toBe("引用编号");
    expect(toolbarLabel("Copy reference ID", "zh")).toBe("复制引用编号");
    expect(toolbarLabel("Copied reference ID", "zh")).toBe("已复制引用编号");
    expect(toolbarLabel("Reference", "en")).toBe("Reference");
    expect(copiedToast("Copy reference ID", "zh")).toBe("已复制引用编号");
    expect(copiedToast("Copy reference ID", "en")).toBe("Copied reference ID");
  });
});
