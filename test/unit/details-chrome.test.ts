/**
 * The preview content drawn in the block details chrome: the same content the
 * hover panel draws, its `HoverPreviewHeader` turned into the details header
 * and toolbar (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/block-details-sheet.md, tables 5.2, 5.8, 5.9).
 * The shell is stubbed: slice B provides `DetailsShellContext` in the app.
 */
import { MENU } from "../../client/ui/menu/menu-model";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import "./helpers/quiet-renderer";

const screen = vi.hoisted(() => ({ width: 834, height: 1194 }));
vi.mock("react-native", async () => ({
  ...await import("./helpers/rn-mock"),
  useWindowDimensions: () => ({ ...screen, scale: 2, fontScale: 1 }),
}));
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput,
    copyText: clipboard.copyText, useToast: () => ({ show: clipboard.show, error: clipboard.error }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null), usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { ToolCallout } from "../../client/components/tool-callouts";
import { TaskListPreview } from "../../client/components/task-list";
import { ImageMeta } from "../../client/components/image-preview";
import { DisclosureHeader } from "../../client/ui/disclosure-header";
import {
  AlwaysWrapPreview, HoverPreviewBody, HoverPreviewContext, HoverPreviewHeader, PreviewActionsContext, PreviewChromeContext,
  type PreviewActions,
} from "../../client/ui/hover-preview";
import { ToolbarButton, ToolbarCopyButton, ToolbarFoldButton, ToolbarGroup } from "../../client/ui/toolbar-button";
import { InlineTranslateButtonWithTokens } from "../../client/translation/inline";
import { DetailsShellContext, type BlockEntry, type DetailsShellValue } from "../../client/details/contracts";
import { foldCopies, foldToolbar } from "../../client/details/chrome/copy-overflow";
import { backToLatestText } from "../../client/details/chrome/back-to-latest";
import { TextZoomContext } from "../../client/ui/text-zoom";
import { ToolPager } from "../../client/ui/tool-pager";
import { DetailsHeader } from "../../client/details/chrome/details-header";
import { StyleSheet } from "./helpers/rn-mock";
import { seedMarkBitmaps } from "../../client/components/marks";
import { classifyTool } from "../../client/tools/classify";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });

let renderer: ReturnType<typeof TestRenderer.create> | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  resetEnhancerPreferences();
  screen.width = 834;
  screen.height = 1194;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

function entry(overrides: Partial<BlockEntry> = {}): BlockEntry {
  return {
    id: "agent:tool:1:preview", agentId: "agent", at: 1, kind: "tool", seq: 1, navigable: true, hasBody: true, mounted: true,
    title: "npm run build", titleMono: true, subtitle: ["Exit code 1", "2.1s"], tone: "danger",
    icon: "SquareTerminal", readsImage: false, render: () => null, copies: () => [],
    ...overrides,
  };
}

function shell(overrides: Partial<DetailsShellValue> = {}): DetailsShellValue {
  return {
    agentId: "agent", entry: entry(), form: "floating", detent: "fit", fullscreen: false, pointer: false,
    index: 6, count: 15, canStep: { previous: true, next: true },
    step: vi.fn(), close: vi.fn(), toggleFullscreen: vi.fn(),
    ...overrides,
  };
}

const wrapOn = { on: true, disabled: false, toggle: vi.fn(), tokens };

/** The content as the details shell draws it, with the shell's actions and wrap. */
function details(content: React.ReactNode, value: DetailsShellValue = shell(), wrap: PreviewActions["wrap"] | null = wrapOn) {
  const actions: PreviewActions = { maximizable: false, maximized: false, maximize() {}, close() {}, fill: true, wrap: wrap ?? undefined };
  return h(PreviewChromeContext.Provider, { value: "details" },
    h(DetailsShellContext.Provider, { value },
      h(HoverPreviewContext.Provider, { value: true },
        h(PreviewActionsContext.Provider, { value: actions }, content))));
}

const callout = (data: ReturnType<typeof classifyTool>) => h(ToolCallout, { data, tokens });

/** A timeline row's preview content, the thunk its row hands the panel. */
function rowPreview(element: React.ReactElement): React.ReactNode {
  let row!: ReturnType<typeof TestRenderer.create>;
  act(() => { row = TestRenderer.create(element); });
  const content = row.root.findByType(DisclosureHeader).props.previewContent() as React.ReactNode;
  act(() => row.unmount());
  return content;
}

function mount(element: React.ReactElement, options?: Parameters<typeof TestRenderer.create>[1]) {
  act(() => { renderer = TestRenderer.create(element, options); });
  return renderer!.root;
}

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(textOf).join("");
}
const byId = (root: ReactTestInstance, testID: string) => root.findByProps({ testID });
/** Drawn elements only: a mocked primitive and the element it renders share their props. */
const hosts = (root: ReactTestInstance, testID: string) => root.findAll((node) => typeof node.type === "string" && node.props.testID === testID);
const buttons = (root: ReactTestInstance) => root.findAll((node) => (node.type as unknown) === "Pressable" && typeof node.props.accessibilityLabel === "string");
const labels = (root: ReactTestInstance) => buttons(root).map((node) => node.props.accessibilityLabel as string);
const copyLabels = (root: ReactTestInstance) => labels(byId(root, "details-toolbar-end")).filter((label) => label.startsWith("Copy"));
function find(root: ReactTestInstance, label: string) {
  return root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
}
/** The toolbar's measured width, and its left group's. */
function layout(root: ReactTestInstance, width: number, left: number) {
  act(() => {
    byId(root, "details-toolbar").props.onLayout({ nativeEvent: { layout: { width, height: 44 } } });
    byId(root, "details-toolbar-start").props.onLayout({ nativeEvent: { layout: { width: left, height: 36 } } });
  });
}
function wrapButton(root: ReactTestInstance) {
  return byId(root, "details-toolbar-start").findAllByType(ToolbarButton)
    .find((node) => node.props.label === "Wrap lines" || node.props.label === "Do not wrap lines");
}

const bash = classifyTool({ name: "Bash", status: "completed", detail: {
  type: "shell", command: "npm run build", output: "vite v5.4.8 building for production...\n",
} });

describe("details header", () => {
  it("names the block from the shell: icon tile, mono title, status in its tone, place, then ‹ › ×", () => {
    const root = mount(details(rowPreview(callout(bash))));
    const header = byId(root, "details-header");
    expect(header.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ minHeight: 40 })]));
    expect(StyleSheet.flatten(header.props.style)).toMatchObject({ paddingLeft: 8, gap: 10 });
    expect(StyleSheet.flatten(byId(root, "details-header-icon").props.style)).toMatchObject({ width: 20, height: 20, marginRight: -4 });
    expect(StyleSheet.flatten(byId(root, "details-header-icon").props.style).backgroundColor).toBeUndefined();
    const title = byId(root, "details-header-title").findByType("Text" as never);
    expect(textOf(title)).toBe("npm run build");
    expect(title.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ fontFamily: tokens.fontMono, fontSize: 13 });
    const subtitle = byId(root, "details-header-subtitle");
    expect(textOf(subtitle)).toBe("Exit code 1 · 2.1s · 6 / 15");
    const status = subtitle.findAll((node) => (node.type as unknown) === "Text" && textOf(node) === "Exit code 1");
    expect(status.at(-1)!.props.style).toEqual({ color: tokens.danger });
    expect(labels(header).slice(-3)).toEqual(["Previous block", "Next block", "Close details"]);
    // 36 buttons on touch.
    expect(find(header, "Close details").props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: 36, height: 36 })]));
    // The hover bar's centre title is not repeated in the toolbar.
    expect(hosts(root, "hover-preview-center")).toHaveLength(0);
    expect(hosts(root, "hover-preview-header")).toHaveLength(0);
  });

  it("keeps the title and subtitle on one centered row before the buttons", () => {
    const root = mount(details(rowPreview(callout(bash))));
    const title = byId(root, "details-header-title");
    const subtitle = byId(root, "details-header-subtitle");
    expect(title.parent).toBe(subtitle.parent);
    expect(StyleSheet.flatten(title.parent!.props.style)).toMatchObject({ flexDirection: "row", alignItems: "center", flex: 1 });
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
    expect(StyleSheet.flatten(subtitle.props.style)).toMatchObject({ flexShrink: 1 });
    expect(title.findByType("Text" as never).props.numberOfLines).toBe(1);
  });

  it("steps and closes through the shell, disabled at the ends, and spreads its header handlers", () => {
    const onResponderGrant = vi.fn();
    const value = shell({ canStep: { previous: false, next: true }, headerHandlers: { onResponderGrant } });
    const root = mount(details(rowPreview(callout(bash)), value));
    expect(find(root, "Previous block").props.disabled).toBe(true);
    act(() => find(root, "Next block").props.onPress());
    act(() => find(root, "Close details").props.onPress());
    expect(value.step).toHaveBeenCalledWith(1);
    expect(value.close).toHaveBeenCalledOnce();
    expect(byId(root, "details-header").props.onResponderGrant).toBe(onResponderGrant);
  });

  it("offers Back before the tile only over a view a link opened it from", () => {
    expect(hosts(mount(h(DetailsHeader, { shell: shell(), tokens })), "details-header-back")).toHaveLength(0);
    const back = vi.fn();
    updateEnhancerPreferences({ language: "zh" });
    const root = mount(h(DetailsHeader, { shell: shell({ back }), tokens }));
    const header = byId(root, "details-header");
    expect(labels(header)[0]).toBe("返回");
    act(() => find(root, "返回").props.onPress());
    expect(back).toHaveBeenCalledOnce();
  });

  it("speaks its buttons in the reader's language", () => {
    updateEnhancerPreferences({ language: "zh" });
    const root = mount(details(rowPreview(callout(bash))));
    expect(labels(byId(root, "details-header"))).toEqual(expect.arrayContaining(["上一个区块", "下一个区块", "关闭详情"]));
    expect(labels(byId(root, "details-toolbar"))).toEqual(expect.arrayContaining(["不自动换行", "全屏"]));
  });

  it("draws a brand-marked block's mark in its tile, as its row does (QA round 2: an npm call's tile was empty)", () => {
    seedMarkBitmaps({ "brand:npm": "data:image/png;base64,AAAA" });
    const root = mount(h(DetailsHeader, { shell: shell({ entry: entry({ icon: "brand:npm" }) }), tokens }));
    const tile = byId(root, "details-header-icon");
    expect(tile.findAll((node) => (node.type as unknown) === "Image" && node.props.source?.uri === "data:image/png;base64,AAAA").length).toBe(1);
    // Never handed to the host's Lucide icon (a View here), which knows no such name.
    expect(tile.findAll((node) => (node.type as unknown) === "View" && node.props.name === "brand:npm").length).toBe(0);
  });

  it("speaks its copy buttons and the streaming dot in the reader's language", () => {
    updateEnhancerPreferences({ language: "zh" });
    const root = mount(h("View", null,
      h(DetailsHeader, { shell: shell(), tokens, streaming: true }),
      details(rowPreview(callout(bash)))));
    expect(labels(byId(root, "details-toolbar-end"))).toContain("复制输出");
    expect(root.findAll((node) => node.props.accessibilityLabel === "输出中").length).toBeGreaterThan(0);
  });

  it("leaves toolbar buttons outside the details chrome speaking English", () => {
    updateEnhancerPreferences({ language: "zh" });
    const root = mount(h("View", null, h(ToolbarCopyButton, { text: "out", label: "Copy output", tokens })));
    expect(labels(root)).toEqual(["Copy output"]);
  });

  it("uses pointer sizes: header 36, buttons 28, toolbar 34", () => {
    const root = mount(details(rowPreview(callout(bash)), shell({ pointer: true })));
    expect(byId(root, "details-header").props.style).toEqual(expect.arrayContaining([expect.objectContaining({ minHeight: 36 })]));
    expect(find(root, "Close details").props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: 28, height: 28 })]));
    expect(byId(root, "details-toolbar").props.style).toEqual(expect.arrayContaining([expect.objectContaining({ minHeight: 34 })]));
  });

  it.each(["ios", "android"])("aligns the %s tablet side header with the host while keeping touch controls", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const root = mount(details(rowPreview(callout(bash)), shell({ form: "side" })));
    expect(StyleSheet.flatten(byId(root, "details-header").props.style)).toMatchObject({
      minHeight: 44, paddingVertical: 0, borderBottomWidth: 1, borderBottomColor: tokens.border,
    });
    expect(StyleSheet.flatten(byId(root, "details-toolbar").props.style).minHeight).toBe(36);
    expect(find(root, "Close details").props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: 36, height: 36 })]));
  });

  it.each(["ios", "android"])("uses host screen-title typography and color for a %s tablet side title", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const sizedTokens = { ...tokens, foreground: "#123456", fontUi: "custom-ui",
      typography: { ...tokens.typography, ui: { ...tokens.typography.ui, size: 18 } } };
    const root = mount(h(DetailsHeader, { shell: shell({ form: "side", entry: entry({ titleMono: false }) }), tokens: sizedTokens }));
    const title = byId(root, "details-header-title").findByType("Text" as never);
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ fontSize: 18, fontWeight: "300", color: "#123456", fontFamily: undefined });
    expect(StyleSheet.flatten(title.props.style).lineHeight).toBeUndefined();
  });

  it.each([{ scale: 0.6 }, { scale: 1.9 }])("keeps the path size stable at scale $scale", (zoom) => {
    const sizedTokens = { ...tokens, typography: { ...tokens.typography,
      mono: { ...tokens.typography.mono, size: 16, lineHeight: 24 } } };
    const root = mount(h(TextZoomContext.Provider, { value: zoom }, h(DetailsHeader, {
      shell: shell({ form: "side", pointer: true, entry: entry({ title: "/tmp/preview.log", compactTitle: true }) }),
      tokens: sizedTokens,
    })));
    const title = byId(root, "details-header-title").findByType("Text" as never);
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({ fontSize: 16, lineHeight: 24, fontFamily: tokens.fontMono });
  });

  it.each([[true, 12], [false, 14], [true, 18], [false, 20]] as const)("uses the host UI size in a desktop side header (titleMono=%s, size=%s)", (titleMono, size) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const sizedTokens = { ...tokens, typography: { ...tokens.typography, ui: { ...tokens.typography.ui, size } } };
    const root = mount(h(DetailsHeader, { shell: shell({ form: "side", pointer: true, entry: entry({ titleMono }) }), tokens: sizedTokens }));
    const header = StyleSheet.flatten(byId(root, "details-header").props.style);
    const title = byId(root, "details-header-title").findByType("Text" as never);
    const subtitle = byId(root, "details-header-subtitle").findAllByType("Text" as never)[0]!;
    const titleStyle = StyleSheet.flatten(title.props.style);
    const subtitleStyle = StyleSheet.flatten(subtitle.props.style);
    expect(header).toMatchObject({ minHeight: 36, paddingVertical: 0, borderBottomWidth: 1 });
    expect(titleStyle).toMatchObject({ fontSize: size, fontWeight: "400", fontFamily: titleMono ? tokens.fontMono : tokens.fontUi });
    expect(titleStyle.lineHeight).toBeUndefined();
    expect(subtitleStyle.lineHeight).toBe(16);
    expect(title.props.numberOfLines).toBe(1);
  });

  it("leaves out ‹ › and the place for a block outside the sequence (a code block)", () => {
    const root = mount(details(rowPreview(callout(bash)), shell({ index: 0, count: 15 })));
    expect(labels(byId(root, "details-header"))).not.toContain("Previous block");
    expect(textOf(byId(root, "details-header-subtitle"))).toBe("Exit code 1 · 2.1s");
  });

  it("leads the subtitle with the streaming dot while the block writes", () => {
    const running = classifyTool({ name: "Bash", status: "running", detail: { type: "shell", command: "npm test", output: "" } });
    const root = mount(details(rowPreview(callout(running)),
      shell({ entry: entry({ title: "npm test", subtitle: ["Running"], tone: "accent" }) })));
    const subtitle = byId(root, "details-header-subtitle");
    expect((hosts(root, "details-header-subtitle")[0]!.children[0] as ReactTestInstance).props.testID).toBe("details-header-streaming");
    expect(subtitle.findAll((node) => (node.type as unknown) === "Text" && textOf(node) === "Running").at(-1)!.props.style)
      .toEqual({ color: tokens.accent });
  });
});

describe("details toolbar", () => {
  it.each(["drawer", "floating", "side"] as const)("puts the translate button right after the copies in the %s", (form) => {
    const translate = h(ToolbarButton, { icon: "Languages", label: "Translate", onPress() {}, tokens });
    const root = mount(details(h(HoverPreviewHeader, { tokens, left: h(ToolbarButton, { icon: "Code", label: "Show raw text", onPress() {}, tokens }), translate },
      h(React.Fragment, null,
        h(ToolbarCopyButton, { text: "a", label: "Copy command", tokens }),
        h(ToolbarCopyButton, { text: "b", label: "Copy output", tokens }))), shell({ form, toggleFullscreen: undefined })));
    expect(labels(byId(root, "details-toolbar-start"))).not.toContain("Translate");
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["Copy command", "Copy output", "Translate"]);
  });

  it.each([["drawer", 0], ["floating", 4], ["side", 4]] as const)("spaces every toolbar button alike in the %s", (form, gap) => {
    const translate = h(ToolbarButton, { icon: "Languages", label: "Translate", onPress() {}, tokens });
    const root = mount(details(h(HoverPreviewHeader, { tokens, translate },
      h(ToolbarGroup, { style: { justifyContent: "flex-end" } },
        h(ToolbarCopyButton, { text: "a", label: "Copy command", tokens }),
        h(ToolbarCopyButton, { text: "b", label: "Copy output", tokens }))), shell({ form, toggleFullscreen: undefined })));
    const gapOf = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style).gap;
    expect(gapOf(hosts(root, "details-toolbar-start")[0]!)).toBe(gap);
    expect(gapOf(hosts(root, "details-toolbar-end")[0]!)).toBe(gap);
    // A content's own group of buttons keeps the toolbar's spacing.
    const group = root.findByType(ToolbarGroup).findAll((node) => typeof node.type === "string")[0]!;
    expect(gapOf(group)).toBe(gap);
  });

  it.each([["drawer", false, 0, 36, 13], ["floating", false, 4, 36, 13], ["side", true, 4, 28, 12]] as const)(
    "spaces a pager and sizes its number as the %s toolbar's buttons and text size", (form, pointer, gap, button, size) => {
      const root = mount(details(h(HoverPreviewHeader, { tokens, left: h(ToolPager, { index: 0, count: 2, onChange() {}, tokens }) },
        h(ToolbarCopyButton, { text: "a", label: "Copy", tokens })), shell({ form, pointer, toggleFullscreen: undefined })));
      expect(StyleSheet.flatten(hosts(root, "tool-pager")[0]!.props.style).gap).toBe(gap);
      const label = hosts(root, "tool-pager-label")[0]!;
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({ fontSize: size, fontVariant: ["tabular-nums"] });
      expect(StyleSheet.flatten(hosts(root, "tool-pager-slot")[0]!.props.style).minWidth).toBe(button);
    });

  it("keeps a pager outside a toolbar as it was", () => {
    const root = mount(h(ToolPager, { index: 0, count: 2, onChange() {}, tokens }));
    expect(StyleSheet.flatten(hosts(root, "tool-pager")[0]!.props.style).gap).toBe(2);
    expect(hosts(root, "tool-pager-label")).toHaveLength(0);
  });

  it("leaves the copies less room once the translate button is measured", () => {
    screen.width = 390;
    screen.height = 844;
    const translate = h(ToolbarButton, { icon: "Languages", label: "Translate", onPress() {}, tokens });
    const content = h(HoverPreviewHeader, { tokens, translate },
      h(React.Fragment, null,
        h(ToolbarCopyButton, { text: "a", label: "Copy command", tokens }),
        h(ToolbarCopyButton, { text: "b", label: "Copy output", tokens }),
        h(ToolbarCopyButton, { text: "c", label: "Copy command and output", tokens })));
    const root = mount(details(content, shell({ form: "drawer" })));
    const translateWidth = (width: number) => act(() =>
      byId(root, "details-toolbar-translate").props.onLayout({ nativeEvent: { layout: { width, height: 44 } } }));
    // Some toolbar width fits all three copies only while the button draws nothing.
    let folds = false;
    for (let width = 160; width <= 320 && !folds; width += 4) {
      layout(root, width, 44);
      translateWidth(0);
      const without = copyLabels(root).length;
      translateWidth(44);
      folds = without === 3 && copyLabels(root).length < 3;
    }
    expect(folds).toBe(true);
    expect(labels(byId(root, "details-toolbar-end")).at(-1)).toBe("Translate");
  });

  it.each([
    { width: 390, height: 844, form: "drawer" as const, pointer: false },
    { width: 844, height: 390, form: "side" as const, pointer: false },
    { width: 844, height: 390, form: "side" as const, pointer: true },
    { width: 599, height: 844, form: "floating" as const, pointer: false },
  ])("hides full screen on a $width × $height phone ($pointer pointer)", ({ width, height, form, pointer }) => {
    screen.width = width;
    screen.height = height;
    const content = rowPreview(callout(bash));
    const value = shell({ form, pointer });
    const root = mount(details(content, value));
    for (const fullscreen of [false, true]) {
      act(() => renderer!.update(details(content, { ...value, fullscreen })));
      expect(labels(byId(root, "details-toolbar-end"))).toEqual(["Copy command", "Copy output", "Copy command and output"]);
    }
    // Hiding the action returns its space to the copies.
    layout(root, 360, 200);
    expect(copyLabels(root)).toHaveLength(3);
    expect(value.toggleFullscreen).not.toHaveBeenCalled();
  });

  it("omits the action for a drawer or a shell without a toggle", () => {
    const content = rowPreview(callout(bash));
    const root = mount(details(content, shell({ form: "drawer" })));
    expect(labels(byId(root, "details-toolbar-end"))).not.toContain("Full screen");
    act(() => renderer!.update(details(content, shell({ toggleFullscreen: undefined }))));
    expect(labels(byId(root, "details-toolbar-end"))).not.toContain("Full screen");
  });

  it.each([[600, 800], [834, 1194], [1194, 834]])("keeps the floating-panel action at %i × %i", (width, height) => {
    screen.width = width;
    screen.height = height;
    const value = shell();
    const content = rowPreview(callout(bash));
    const root = mount(details(content, value));
    act(() => find(root, "Full screen").props.onPress());
    expect(value.toggleFullscreen).toHaveBeenCalledOnce();
    act(() => renderer!.update(details(content, { ...value, fullscreen: true })));
    act(() => find(root, "Exit full screen").props.onPress());
    expect(value.toggleFullscreen).toHaveBeenCalledTimes(2);
  });

  it("draws a Bash call's three copies, then full screen, with wrap at the left", async () => {
    const root = mount(details(rowPreview(callout(bash))));
    expect(copyLabels(root)).toEqual(["Copy command", "Copy output", "Copy command and output"]);
    expect(labels(byId(root, "details-toolbar-end")).at(-1)).toBe("Full screen");
    expect(wrapButton(root)!.props).toMatchObject({ checked: true, disabled: false });
    expect(byId(root, "details-toolbar").props.style).toEqual(expect.arrayContaining([expect.objectContaining({ minHeight: 36 })]));

    await act(async () => find(root, "Copy output").props.onPress());
    expect(clipboard.copyText).toHaveBeenLastCalledWith(expect.stringContaining("vite v5.4.8 building for production..."));
    // The check shows in the success colour.
    expect(byId(root, "details-toolbar-end").findAllByType(ToolbarButton).find((node) => node.props.icon === "Check")!.props.color)
      .toBe(tokens.success);
  });

  it.each([
    ["Read", { type: "read", filePath: "/w/src/a.ts", content: "const a = 1;" }, ["Copy path", "Copy file content"]],
    ["Edit", { type: "edit", filePath: "/w/src/a.ts", oldString: "old", newString: "new" }, ["Copy path", "Copy patch", "Copy new content"]],
  ] as const)("draws a %s call's copies (design 5.9)", (name, detail, expected) => {
    const data = classifyTool({ name, status: "completed", detail: { ...detail } });
    const root = mount(details(rowPreview(callout(data)),
      shell({ entry: entry({ title: "src/a.ts", subtitle: ["Done"], tone: "success" }) })));
    expect(copyLabels(root)).toEqual(expected);
    expect(textOf(byId(root, "details-header-title"))).toBe("src/a.ts");
  });

  it("keeps a merged row's pager at the left, and pages it", () => {
    const calls = Array.from({ length: 6 }, (_, index) => classifyTool({ callId: `r${index}`, name: "Read", status: "completed",
      detail: { type: "read", filePath: `/w/src/file-${index}.ts`, content: `const value = ${index};` } }));
    const root = mount(details(rowPreview(h(ToolCallout, { data: calls[0]!, groupCalls: calls, tokens })),
      shell({ entry: entry({ title: "Read 6 files", titleMono: false, subtitle: ["340ms"], tone: undefined }) })));
    const start = byId(root, "details-toolbar-start");
    expect(textOf(start)).toBe("1 / 6");
    expect(labels(start)).toEqual(["Do not wrap lines", "Previous operation", "Next operation"]);
    act(() => find(root, "Next operation").props.onPress());
    expect(textOf(byId(root, "details-toolbar-start"))).toBe("2 / 6");
    expect(copyLabels(root)).toEqual(["Copy path", "Copy file content"]);
    expect(textOf(byId(root, "details-header-title"))).toBe("Read 6 files");
  });

  it("gives a question its pager at the left and its raw toggle on the right, with wrap shown on and disabled", () => {
    const questions = [
      { header: "Scope", question: "Which platforms?", multiSelect: true, options: [{ label: "iOS" }, { label: "Web" }] },
      { header: "Height", question: "How tall?", multiSelect: false, options: [{ label: "Fit" }, { label: "Full" }] },
    ];
    const data = classifyTool({ name: "AskUserQuestion", callId: "ask", status: "completed", detail: { type: "unknown", input: { questions } } });
    const root = mount(details(rowPreview(callout(data)),
      shell({ entry: entry({ title: "Questions", titleMono: false, subtitle: ["Answered"], tone: "success" }) })));
    expect(labels(byId(root, "details-toolbar-start"))).toEqual(["Do not wrap lines", "Previous question", "Next question"]);
    expect(labels(byId(root, "details-toolbar-end"))[0]).toBe("Show raw data");
    expect(wrapButton(root)!.props).toMatchObject({ checked: true, disabled: true });
    act(() => find(root, "Show raw data").props.onPress());
    expect(labels(byId(root, "details-toolbar-start"))).toEqual(["Do not wrap lines"]);
    expect(labels(byId(root, "details-toolbar-end"))[0]).toBe("Show questions");
    expect(copyLabels(root)).toEqual(expect.arrayContaining(["Copy arguments"]));
  });

  it("disables wrap for a checklist", () => {
    const data = { id: "t", phaseName: "Tasks", tasks: [
      { id: "1", title: "Read the code", phase: "x", status: "completed" as const },
      { id: "2", title: "Write the chrome", phase: "x", status: "in_progress" as const },
    ] };
    const root = mount(details(h(TaskListPreview, { data, tokens }),
      shell({ entry: entry({ kind: "todo", title: "Tasks 1/2", titleMono: false, subtitle: ["1 done", "1 in progress"], tone: undefined }) })));
    expect(wrapButton(root)!.props).toMatchObject({ checked: true, disabled: true });
    expect(textOf(byId(root, "details-header-title"))).toBe("Tasks 1/2");
    // Short as it is, it can go full screen.
    expect(labels(byId(root, "details-toolbar-end")).at(-1)).toBe("Full screen");
  });

  it("draws a Markdown code block: render / raw on the right ahead of copy code, wrap disabled while rendered", () => {
    function CodeBlock() {
      const [raw, setRaw] = React.useState(false);
      return h(React.Fragment, null,
        h(HoverPreviewHeader, { tokens, icon: "FileText" },
          h(React.Fragment, null,
            h(ToolbarFoldButton, { icon: raw ? "FileText" : "Code",
              label: raw ? "Render Markdown" : "Show raw text", onPress: () => setRaw((value) => !value), tokens }),
            h(ToolbarCopyButton, { text: "const a = 1;", label: "Copy code", tokens }))),
        h(HoverPreviewBody, null, raw ? "raw" : "rendered"));
    }
    const root = mount(details(h(AlwaysWrapPreview, { keepControl: true, children: h(CodeBlock) }),
      shell({ index: 0, entry: entry({ kind: "code", navigable: false, title: "Code block · tsx", titleMono: false, subtitle: ["22 lines"] }) })));
    expect(labels(byId(root, "details-toolbar-start"))).toEqual(["Do not wrap lines"]);
    expect(labels(byId(root, "details-toolbar-end")).slice(0, 2)).toEqual(["Show raw text", "Copy code"]);
    expect(wrapButton(root)!.props.disabled).toBe(true);
    expect(copyLabels(root)).toEqual(["Copy code"]);
    expect(textOf(byId(root, "details-header-title"))).toBe("Code block · tsx");
    expect(labels(byId(root, "details-header"))).toEqual(["Close details"]);
  });

  it("titles an agent card in words with its status tone, falling back to the card's own label", () => {
    const data = classifyTool({ name: "Task", status: "running", detail: {
      type: "sub_agent", subAgentType: "Explore", description: "Find x", log: "", prompt: "Look for x",
    } });
    const root = mount(details(rowPreview(callout(data)),
      shell({ entry: entry({ title: "", titleMono: false, subtitle: ["Running", "1m 12s"], tone: "accent", icon: "Bot", iconColor: tokens.accent }) })));
    const title = textOf(byId(root, "details-header-title"));
    expect(title.length).toBeGreaterThan(0);
    expect(title).toContain("Find x");
    expect(byId(root, "details-header-icon").findByProps({ name: "Bot" }).props.color).toBe(tokens.accent);
    expect(byId(root, "details-header-subtitle").findAll((node) => (node.type as unknown) === "Text" && textOf(node) === "Running")
      .at(-1)!.props.style).toEqual({ color: tokens.accent });
  });

  it("moves a picture's size from the bar's middle to the subtitle", () => {
    const file = { dataUri: "data:image/png;base64,AA", width: 1440, height: 900, bytes: 214_000, error: null };
    const root = mount(details(
      h(HoverPreviewHeader, { tokens, icon: "Image", center: h(ImageMeta, { file, tokens }) },
        h(ToolbarCopyButton, { text: "/w/docs/preview.png", icon: "Link", tokens, label: "Copy path" })),
      shell({ entry: entry({ title: "docs/preview.png", subtitle: ["Done"], tone: undefined }) }), null));
    const subtitle = byId(root, "details-header-subtitle");
    expect(subtitle.findAllByType(ImageMeta)).toHaveLength(1);
    expect(textOf(subtitle)).toContain("1440 × 900");
    expect(byId(root, "details-toolbar").findAllByType(ImageMeta)).toHaveLength(0);
    // A picture has no lines: no wrap toggle.
    expect(wrapButton(root)).toBeUndefined();
  });

  it("widens the side panel instead of going full screen", () => {
    screen.width = 1440;
    screen.height = 900;
    const value = shell({ form: "side", pointer: true });
    const content = rowPreview(callout(bash));
    const root = mount(details(content, value));
    expect(labels(byId(root, "details-toolbar-end")).at(-1)).toBe("Widen panel");
    act(() => find(root, "Widen panel").props.onPress());
    expect(value.toggleFullscreen).toHaveBeenCalledOnce();
    act(() => renderer!.update(details(content, { ...value, fullscreen: true })));
    expect(labels(byId(renderer!.root, "details-toolbar-end")).at(-1)).toBe("Restore panel width");
    act(() => find(root, "Restore panel width").props.onPress());
    expect(value.toggleFullscreen).toHaveBeenCalledTimes(2);
    act(() => renderer!.update(details(content, shell({ fullscreen: true }))));
    expect(labels(byId(renderer!.root, "details-toolbar-end")).at(-1)).toBe("Exit full screen");
  });

  it("offers desktop text size steps and reset in the toolbar", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const commit = vi.fn();
    const value = shell({ pointer: true, zoom: { base: 100, current: () => 100, preview() {}, commit } });
    const root = mount(details(rowPreview(callout(bash)), value));
    const start = byId(root, "details-toolbar-start");
    expect(labels(start).slice(0, 4)).toEqual(["Do not wrap lines", "Decrease text size", "Reset zoom", "Increase text size"]);
    act(() => find(root, "Increase text size").props.onPress());
    act(() => find(root, "Decrease text size").props.onPress());
    act(() => find(root, "Reset zoom").props.onPress());
    expect(commit.mock.calls).toEqual([[110], [90], [100]]);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 60 }));
    expect(find(root, "Decrease text size").props.disabled).toBe(true);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 190 }));
    expect(find(root, "Increase text size").props.disabled).toBe(true);
  });
});

describe("body inset", () => {
  it.each(["ios", "android", "web"].flatMap((os) => (["side", "floating"] as const).map((form) => [os, form] as const)))(
    "keeps the %s %s panel's text 16 from each side, like the Tasks details sidebar", (os, form) => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
      const root = mount(details(rowPreview(callout(bash)), shell({ form })));
      const body = hosts(root, "hover-preview-body")[0]!;
      expect(StyleSheet.flatten(os === "web" ? body.props.style : body.props.contentContainerStyle))
        .toMatchObject({ paddingHorizontal: 16 });
    });
});

describe("copy overflow", () => {
  it.each(["ios", "android", "web"])("puts the drawer's icons and body on the sheet's content line and fits three command copies at 318pt on %s", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 320;
    screen.height = 640;
    const root = mount(details(rowPreview(callout(bash)), shell({ form: "drawer" })));
    // 36 buttons around 18 icons: 7 + 9 puts the first and last icons 16 in, on the body's line.
    expect(StyleSheet.flatten(byId(root, "details-toolbar").props.style)).toMatchObject({ paddingLeft: 7, paddingRight: 7 });
    expect(StyleSheet.flatten(byId(root, "details-header").props.style)).toMatchObject({ paddingLeft: 14, paddingRight: 7 });
    // Two compact lines in the drawer: the title (weight 500) over the status and place.
    const title = byId(root, "details-header-title");
    expect(StyleSheet.flatten(title.parent!.props.style)).toMatchObject({ flexDirection: "column" });
    expect(StyleSheet.flatten(byId(root, "details-header").props.style)).toMatchObject({ minHeight: 48 });

    const body = hosts(root, "hover-preview-body")[0]!;
    expect(StyleSheet.flatten(os === "web" ? body.props.style : body.props.contentContainerStyle))
      .toMatchObject({ paddingHorizontal: 16 });
    // 2 × 7 insets + a 188 left group + 8 + three abutting 36 copies.
    layout(root, 318, 188);
    expect(copyLabels(root)).toEqual(["Copy command", "Copy output", "Copy command and output"]);
    // A point short, every copy goes into ⋯.
    layout(root, 317, 188);
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["More"]);
  });

  it("folds every copy into ⋯ at 360 with a wide left group, and fits all three at 390", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const root = mount(details(rowPreview(callout(bash))));
    // Wrap, a pager and a raw toggle: 200 wide.
    layout(root, 360, 200);
    expect(copyLabels(root)).toEqual([]);
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["More", "Full screen"]);
    expect(find(root, "More").findByProps({ name: "MoreVertical" })).toBeDefined();
    act(() => find(root, "More").props.onPress());
    const menu = byId(root, "details-copy-menu");
    expect(labels(menu)).toEqual(["Copy command", "Copy output", "Copy command and output"]);
    const item = find(menu, "Copy output");
    // The plugin's one menu row, as a task card's and a timeline row's menu draw it.
    expect(StyleSheet.flatten(item.props.style)).toMatchObject({ borderRadius: MENU.rowRadius, marginHorizontal: MENU.inset });
    act(() => item.props.onHoverIn());
    expect(StyleSheet.flatten(find(menu, "Copy output").props.style).backgroundColor).not.toBe("transparent");
    await act(async () => find(menu, "Copy output").props.onPress());
    expect(clipboard.copyText).toHaveBeenLastCalledWith(expect.stringContaining("vite v5.4.8 building for production..."));
    expect(hosts(root, "details-copy-menu")).toHaveLength(0);

    layout(root, 390, 200);
    // The copy from the menu still shows its check, now that its button has room.
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["Copy command", "Copied", "Copy command and output", "Full screen"]);
    expect(hosts(root, "details-copy-overflow")).toHaveLength(0);
  });

  it("folds every copy even with no room, and fits a plain toolbar at 360", () => {
    const root = mount(details(rowPreview(callout(bash))));
    layout(root, 360, 36);
    expect(copyLabels(root)).toHaveLength(3);
    layout(root, 360, 330);
    expect(copyLabels(root)).toEqual([]);
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["More", "Full screen"]);
  });

  it("keeps a lone copy in place where ⋯ would take its room", () => {
    const root = mount(details(h(HoverPreviewHeader, { tokens }, h(ToolbarCopyButton, { text: "a", label: "Copy output", tokens }))));
    layout(root, 200, 190);
    expect(copyLabels(root)).toEqual(["Copy output"]);
    expect(hosts(root, "details-copy-overflow")).toHaveLength(0);
  });

  it("folds a question's raw toggle, its copy and translate into ⋯ on a full row, leaving wrap and the pager", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    screen.width = 390;
    screen.height = 844;
    const toggles: string[] = [];
    const state = { view: null, active: false, toggle: () => toggles.push("translate") };
    const left = h(ToolbarGroup, null,
      h(ToolPager, { index: 0, count: 2, onChange() {}, tokens }));
    const root = mount(details(h(HoverPreviewHeader, { tokens, left,
      translate: h(InlineTranslateButtonWithTokens, { state, tokens, timeline: true, testID: "question-translate" }) },
    // The floating panel folds by width alone; a phone's drawer with a pager always folds (below).
    h(ToolbarGroup, null,
      h(ToolbarFoldButton, { icon: "FileJson", label: "Show raw data", onPress: () => toggles.push("raw"), tokens }),
      h(ToolbarCopyButton, { text: "question", label: "Copy questions", tokens }))), shell({ form: "floating", toggleFullscreen: undefined })),
    // The native menu hangs from the button's place in the window.
    { createNodeMock: () => ({ measureInWindow: (done: (...box: number[]) => void) => done(256, 100, 44, 44) }) });
    expect(labels(byId(root, "details-toolbar-start"))).not.toContain("Show raw data");
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["Show raw data", "Copy questions", "Translate"]);
    // Wrap and a three-slot pager on the left; the raw toggle, copy and translate on the right leave no room.
    layout(root, 260, 4 * 36);
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["More"]);
    act(() => find(root, "More").props.onPress());
    const menu = root.findAll((node) => node.props.testID === "details-copy-menu")[0];
    expect(menu).toBeDefined();
    expect(labels(menu!).filter((label) => label !== "Close menu")).toEqual(["Show raw data", "Copy questions", "Translate"]);
    act(() => find(menu!, "Show raw data").props.onPress());
    act(() => find(root, "More").props.onPress());
    act(() => find(root.findAll((node) => node.props.testID === "details-copy-menu")[0]!, "Translate").props.onPress());
    expect(toggles).toEqual(["raw", "translate"]);
    // With room again everything draws in place on the right.
    layout(root, 600, 4 * 36);
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(["Show raw data", "Copy questions", "Translate"]);
  });

  it.each([
    ["drawer", true, true],
    ["drawer", false, false],
    ["floating", true, false],
  ] as const)("in the %s with a pager (%s) folds the actions even with room: %s", (form, paged, folds) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    screen.width = 390;
    screen.height = 844;
    const left = paged ? h(ToolbarGroup, null,
      h(ToolPager, { subject: "question", index: 0, count: 3, onChange() {}, tokens })) : undefined;
    const root = mount(details(h(HoverPreviewHeader, { tokens, left },
      h(ToolbarGroup, null,
        h(ToolbarFoldButton, { icon: "FileJson", label: "Show raw data", onPress() {}, tokens }),
        h(ToolbarCopyButton, { text: "question", label: "Copy questions", tokens }))), shell({ form, toggleFullscreen: undefined })));
    layout(root, 600, 4 * 36);
    expect(labels(byId(root, "details-toolbar-start")).includes("Show raw data")).toBe(false);
    expect(labels(byId(root, "details-toolbar-end"))).toEqual(folds ? ["More"] : ["Show raw data", "Copy questions"]);
    if (folds) expect(labels(byId(root, "details-toolbar-start"))).toContain("Next question");
  });


  it("drops empty and repeated copies", () => {
    const root = mount(details(
      h(HoverPreviewHeader, { tokens }, h(React.Fragment, null,
        h(ToolbarCopyButton, { text: "prompt text", label: "Copy prompt", tokens }),
        h(ToolbarCopyButton, { text: "prompt text", label: "Copy result", tokens }),
        h(ToolbarCopyButton, { text: "", label: "Copy output", tokens }),
        h(ToolbarCopyButton, { text: "{}", label: "Copy prompt", tokens }),
        h(ToolbarCopyButton, { text: () => "built", label: "Copy arguments", tokens }))),
    ));
    expect(copyLabels(root)).toEqual(["Copy prompt", "Copy arguments"]);
  });

  it("folds the toolbar's buttons all or none, views first and translate last", () => {
    const items = [{ label: "t", text: undefined, kind: "translate" as const }, { label: "a", text: "a" },
      { label: "v", text: undefined, kind: "view" as const }, { label: "b", text: "a" }];
    expect(foldToolbar(items, false)).toEqual({ shown: [items[2], items[1], items[0]], folded: [],
      counts: { views: 1, copies: 1, translate: 1 } });
    expect(foldToolbar(items, true).shown).toEqual([]);
    expect(foldToolbar(items, true).folded.map((item) => item.label)).toEqual(["v", "a", "t"]);
  });

  it("folds by order and counts slots", () => {
    const items = ["a", "b", "c", "d"].map((label) => ({ label, text: label }));
    expect(foldCopies(items, 4).folded).toEqual([]);
    expect(foldCopies(items, 3)).toEqual({ shown: items.slice(0, 2), folded: items.slice(2) });
    expect(foldCopies(items, 1)).toEqual({ shown: items.slice(0, 1), folded: items.slice(1) });
    expect(foldCopies([{ label: "x", text: " " }, { label: "y", text: undefined }], 3).shown.map((item) => item.label)).toEqual(["y"]);
  });
});

describe("details body", () => {
  function streamingBody(output: string) {
    return h(React.Fragment, null,
      h(HoverPreviewHeader, { tokens }, h(ToolbarCopyButton, { text: output, label: "Copy output", tokens })),
      h(HoverPreviewBody, { streaming: true, children: output }));
  }
  const scrolled = (offset: number, viewport: number, content: number) => ({ nativeEvent: {
    contentOffset: { y: offset }, layoutMeasurement: { height: viewport }, contentSize: { height: content } } });

  it("fills the panel, lets a stream go past 48 from the end, and offers Back to latest with the new lines", () => {
    const scrolls: unknown[] = [];
    act(() => {
      renderer = TestRenderer.create(details(streamingBody("one")), { createNodeMock: () => ({
        scrollTo: (options: unknown) => scrolls.push(options), scrollToEnd: (options: unknown) => scrolls.push(["end", options]) }) });
    });
    const root = renderer!.root;
    expect(byId(root, "details-body").props.style).toMatchObject({ flexGrow: 1, flexShrink: 1, minHeight: 0 });
    const body = () => hosts(root, "hover-preview-body")[0]!;
    act(() => body().props.onLayout({ nativeEvent: { layout: { height: 200 } } }));
    act(() => body().props.onContentSizeChange(0, 1000));
    act(() => body().props.onScroll(scrolled(800, 200, 1000)));
    // 30 from the end: still following (the hover panel would let go past 24).
    act(() => body().props.onScroll(scrolled(770, 200, 1000)));
    expect(hosts(root, "details-back-to-latest")).toHaveLength(0);
    act(() => body().props.onScroll(scrolled(740, 200, 1000)));
    expect(textOf(byId(root, "details-back-to-latest").findByType("Text" as never))).toBe("Back to latest");
    const lineHeight = tokens.typography.mono.lineHeight;
    act(() => body().props.onContentSizeChange(0, 1000 + 3 * lineHeight));
    expect(textOf(byId(root, "details-back-to-latest").findByType("Text" as never))).toBe("Back to latest · 3 new lines");
    // 20 from the end is not yet back: following resumes within 8.
    act(() => body().props.onScroll(scrolled(800 + 3 * lineHeight - 20, 200, 1000 + 3 * lineHeight)));
    expect(hosts(root, "details-back-to-latest")).toHaveLength(1);
    act(() => byId(root, "details-back-to-latest").props.onPress());
    expect(hosts(root, "details-back-to-latest")).toHaveLength(0);
    expect(scrolls.at(-1)).toEqual({ y: 800 + 3 * lineHeight, animated: true });
  });

  it("on the web lets a work steps body scroll sideways itself, so pinned rows keep it as their scroller", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    let mounts = 0;
    function Steps() {
      React.useEffect(() => { mounts += 1; }, []);
      return h("Text", null, "a long line");
    }
    const steps = (wrap: PreviewActions["wrap"]) => details(h(HoverPreviewBody, { stickySteps: true, children: h(Steps) }), shell(), wrap);
    const wrapOff = { ...wrapOn, on: false };
    const sideways = (root: ReactTestInstance) => root.findAll((node) => typeof node.type === "string" && node.props.horizontal === true);
    const columns = (root: ReactTestInstance) => root.findAll((node) => typeof node.type === "string"
      && (StyleSheet.flatten(node.props.style) as { width?: unknown } | undefined)?.width === "max-content");
    act(() => { renderer = TestRenderer.create(steps(wrapOn)); });
    expect(sideways(renderer!.root)).toHaveLength(0);
    // Unwrapped: no sideways scroller between the steps and the body; the column is as wide as its widest line.
    act(() => renderer!.update(steps(wrapOff)));
    expect(sideways(renderer!.root)).toHaveLength(0);
    expect(columns(renderer!.root)).toHaveLength(1);
    expect(StyleSheet.flatten(columns(renderer!.root)[0]!.props.style)).toMatchObject({ minWidth: "100%" });
    // Turning the wrap keeps the steps mounted, and an opened step open.
    expect(mounts).toBe(1);
    // Any other details body still scrolls sideways inside a scroller of its own.
    act(() => renderer!.update(details(h(HoverPreviewBody, { children: h(Steps) }), shell(), wrapOff)));
    expect(sideways(renderer!.root)).toHaveLength(1);
  });

  it("words the pill", () => {
    expect(backToLatestText(0)).toBe("Back to latest");
    expect(backToLatestText(1)).toBe("Back to latest · 1 new line");
    expect(backToLatestText(12)).toBe("Back to latest · 12 new lines");
  });

  it("draws no pill and keeps the hover panel's body outside the details chrome", () => {
    const actions: PreviewActions = { maximizable: false, maximized: false, maximize() {}, close() {}, fill: false, wrap: wrapOn };
    const root = mount(h(PreviewActionsContext.Provider, { value: actions }, streamingBody("one")));
    expect(hosts(root, "details-body")).toHaveLength(0);
    expect(hosts(root, "details-chrome")).toHaveLength(0);
    expect(hosts(root, "hover-preview-header")).toHaveLength(1);
    const body = hosts(root, "hover-preview-body")[0]!;
    act(() => body.props.onLayout({ nativeEvent: { layout: { height: 200 } } }));
    act(() => body.props.onContentSizeChange(0, 1000));
    act(() => body.props.onScroll(scrolled(700, 200, 1000)));
    expect(hosts(root, "details-back-to-latest")).toHaveLength(0);
  });
});
