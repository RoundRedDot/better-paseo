import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const state = vi.hoisted(() => ({
  layers: [] as Array<{ maximized?: boolean; onLinesFit?(fits: boolean): void }>,
  copy: vi.fn(async (_text: string) => {}),
  paseo: {},
  translate: vi.fn(),
  otherRpc: async () => null,
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: "Icon", TextInput: rn.TextInput, ScrollView: rn.ScrollView,
    copyText: state.copy, useToast: () => ({ show() {}, error() {}, success() {} }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: ({ name }: { name: string }) => name === "translation.translate" ? state.translate : state.otherRpc,
  usePaseo: () => state.paseo, useSettings: () => ({ status: "loading" }),
}));
vi.mock("../../client/web", async (original) => ({
  ...await original<typeof import("../../client/web")>(),
  bindRowHover: () => () => {},
  openPreviewLayer: (_node: unknown, _anchor: unknown, _close: unknown, options: { maximized?: boolean; onLinesFit?(fits: boolean): void }) => {
    state.layers.push(options);
    return () => {};
  },
}));
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { buildThemeTokens, space } from "../../client/components/theme-tokens";
import { updateEnhancerPreferences, resetEnhancerPreferences } from "../../client/preferences";
import { StyleSheet } from "./helpers/rn-mock";
import { PreviewLines } from "../../client/ui/preview-lines";
import { FoldedText } from "../../client/tasks/cards/folded-text";
import { HoverPreviewContext } from "../../client/ui/hover-preview";
import { BlockPlacementContext } from "../../client/details/contracts";
import { getBlockList } from "../../client/details/block-registry";
import { SelectionTranslationContext, selectionScopeFromDataset } from "../../client/translation/selection";
import { DEFAULT_TIMELINE_TRANSLATION_SETTINGS, publishTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";
import { resetTranslationStoreForTests } from "../../client/translation/store";
import { measureHostTree } from "./helpers/yoga-host-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const platform = globalThis as { __rnMockOS?: string };
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
let renderer: ReturnType<typeof TestRenderer.create>;
const source = "# Title\n\n**bold**\n\n" + Array.from({ length: 20 }, (_, i) => `Line ${i}`).join("\n");
const view = (text: string, streaming = false) => React.createElement(MarkdownView, { text, tokens, variant: "document", streaming });
function render(language = "", text = source, closed = true) {
  act(() => {
    renderer = TestRenderer.create(view(`\`\`\`${language}\n${text}${closed ? "\n```" : ""}`, !closed), {
      createNodeMock: () => ({
        measureInWindow: (done: (...args: number[]) => void) => done(0, 100, 300, 30),
        addEventListener() {}, removeEventListener() {},
      }),
    });
  });
}
// The long-press panel is an Animated.View: its frame follows a drag without a render.
const hosts = (id: string) => renderer.root.findAll((node) => (String(node.type) === "View" || String(node.type) === "Animated.View") && node.props.testID === id);
const buttons = (label: string) => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === label);
const press = (label: string) => act(() => buttons(label)[0]!.props.onPress());
const previewWrap = () => hosts("hover-preview-start")[0]!.find((node) =>
  String(node.type) === "Pressable" && ["Do not wrap lines", "Wrap lines"].includes(node.props.accessibilityLabel));
afterEach(() => {
  act(() => renderer?.unmount());
  delete platform.__rnMockOS;
  state.layers = [];
  state.copy.mockClear();
  state.translate.mockReset();
  resetTranslationSettingsStoreForTests();
  resetTranslationStoreForTests();
  resetEnhancerPreferences();
});

describe("Markdown code window", () => {
  it.each([["web", "text"], ["ios", "markdown"], ["android", "md"]])("shares the fence translation with the maximized window on %s", async (os, language) => {
    platform.__rnMockOS = os;
    const original = "Continue from the next step.";
    const translated = "从下一步继续。";
    const settings = { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai" as const,
      endpoint: "https://api.example.test/v1", endpointModel: "test-model" };
    publishTranslationSettings(settings, "on");
    state.translate.mockResolvedValue({ state: "done", translation: translated, targetLanguageCode: "zh-CN",
      origin: "https://api.example.test", model: "test-model" });
    const scope = { agentId: "preview-agent", kind: "assistant_message" as const, streaming: false };
    act(() => {
      renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, { value: scope },
        view(`\`\`\`${language}\n${original}\n\`\`\``)));
    });
    press("Open Markdown in a window");

    const header = hosts("hover-preview-toolbar")[0]!;
    const button = () => header.find((node) => String(node.type) === "Pressable" && node.props.testID === "markdown-code-preview-translate");
    const body = hosts("hover-preview")[0]!;
    expect(button().props.accessibilityLabel).toBe("Translate");
    expect(state.translate).not.toHaveBeenCalled();
    await act(async () => button().props.onPress());
    expect(state.translate).toHaveBeenCalledWith(expect.objectContaining({ text: original }));
    expect(body.findByType(MarkdownView).props.text).toBe(translated);
    expect(buttons("Show original")).toHaveLength(2);
    press("Show raw text");
    expect(body.findByType(PreviewLines).props.text).toBe(translated);
    await act(async () => button().props.onPress());
    expect(body.findByType(PreviewLines).props.text).toBe(original);
    expect(buttons("Translate")).toHaveLength(2);
    act(() => { publishTranslationSettings({ ...settings, enabled: false }, "off"); });
    expect(buttons("Translate")).toHaveLength(0);
  });

  it("retains the conversation in detached rendered and raw Markdown", () => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: true });
    const scope = { agentId: "code-agent", kind: "assistant_message" as const, streaming: true };
    act(() => { renderer = TestRenderer.create(
      React.createElement(SelectionTranslationContext.Provider, { value: scope },
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "code-agent", at: 1, kind: "thought" } }, view("```markdown\n# Heading\n```"))));
    });
    const entry = getBlockList("code-agent").find((block) => block.kind === "code")!;
    expect(entry).toBeDefined();
    act(() => { renderer.unmount(); renderer = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    const scopes = () => renderer.root.findAll((node) => selectionScopeFromDataset(node.props?.dataSet)?.agentId === "code-agent");
    expect(scopes().some((node) => selectionScopeFromDataset(node.props.dataSet)?.streaming)).toBe(true);
    press("Show raw text");
    expect(scopes().some((node) => selectionScopeFromDataset(node.props.dataSet)?.kind === "assistant_message")).toBe(true);
  });
  it("hides the window button inside a detail context while keeping copy", async () => {
    platform.__rnMockOS = "web";
    act(() => {
      renderer = TestRenderer.create(React.createElement(HoverPreviewContext.Provider, { value: true },
        view("```markdown\n# Detail\n```")));
    });
    expect(buttons("Open Markdown in a window")).toHaveLength(0);
    expect(buttons("Copy code")).toHaveLength(1);
    await act(async () => buttons("Copy code")[0]!.props.onPress());
    expect(state.copy).toHaveBeenCalledWith("# Detail");
  });
  it("keeps raw text wrapping available after the desktop layer reports fitting lines", () => {
    platform.__rnMockOS = "web";
    render("markdown");
    press("Open Markdown in a window");
    act(() => state.layers.at(-1)!.onLinesFit!(true));
    expect(previewWrap().props.disabled).toBe(true);
    press("Show raw text");
    const header = hosts("hover-preview-start")[0]!;
    const wrap = header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Do not wrap lines");
    expect(wrap.props.disabled).toBe(false);
    act(() => wrap.props.onPress());
    expect(header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Wrap lines").props.disabled).toBe(false);
    press("Render Markdown");
    expect(previewWrap().props.disabled).toBe(true);
  });
  it.each(["web", "ios", "android"])("opens maximized, switches the complete source and closes on %s", async (os) => {
    platform.__rnMockOS = os;
    updateEnhancerPreferences({ hoverPreview: false });
    render("markdown");
    expect(hosts("hover-preview")).toHaveLength(0);
    press("Open Markdown in a window");
    expect(hosts("hover-preview")).toHaveLength(1);
    if (os === "web") expect(state.layers.at(-1)?.maximized).toBe(true);
    else {
      act(() => hosts("hover-preview-stage")[0]!.props.onLayout({ nativeEvent: { layout: { width: 390, height: 844 } } }));
      expect(StyleSheet.flatten(hosts("hover-preview")[0]!.props.style)).toMatchObject({ width: 374, height: os === "ios" ? 660 : 644 });
    }
    const header = hosts("hover-preview-start")[0]!;
    const end = () => hosts("hover-preview-end")[0]!;
    expect(header.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel))
      .toEqual(["Do not wrap lines"]);
    expect(end().findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel).slice(0, 2))
      .toEqual(["Show raw text", "Copy code"]);
    const wrapButton = previewWrap();
    expect(wrapButton.props.disabled).toBe(true);
    expect(StyleSheet.flatten(wrapButton.props.style).opacity).toBeLessThan(1);
    expect(buttons("Show raw text")[0]!.find((node) => String(node.type) === "Icon").props.name).toBe("Code");
    const body = hosts("hover-preview")[0]!;
    expect(body.findByType(MarkdownView).props.text).toBe(source);
    expect(buttons("Open Markdown in a window")).toHaveLength(1);
    press("Show raw text");
    expect(previewWrap().props.disabled).toBe(false);
    act(() => previewWrap().props.onPress());
    expect(header.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Wrap lines")).toHaveLength(1);
    expect(body.findByType(PreviewLines).props.text).toBe(source);
    expect(body.findAll((node) => String(node.type) === "Text" && node.children.length === 1 && node.children[0] === source)).toHaveLength(1);
    expect(buttons("Show raw text")).toHaveLength(0);
    expect(buttons("Render Markdown")).toHaveLength(1);
    expect(buttons("Render Markdown")[0]!.find((node) => String(node.type) === "Icon").props.name).toBe("FileText");
    await act(async () => {
      body.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Copy code")[0]!.props.onPress();
    });
    expect(state.copy).toHaveBeenCalledWith(source);
    press("Render Markdown");
    expect(previewWrap().props.disabled).toBe(true);
    expect(header.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel))
      .toEqual(["Do not wrap lines"]);
    expect(end().findAll((node) => String(node.type) === "Pressable")[0]!.props.accessibilityLabel)
      .toBe("Show raw text");
    expect(body.findByType(MarkdownView).props.text).toBe(source);
    expect(buttons("Render Markdown")).toHaveLength(0);
    expect(buttons("Show raw text")).toHaveLength(1);
    press("Show raw text");
    expect(header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Wrap lines").props.disabled).toBe(false);
    expect(header.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel))
      .toEqual(["Wrap lines"]);
    expect(end().findAll((node) => String(node.type) === "Pressable")[0]!.props.accessibilityLabel)
      .toBe("Render Markdown");

    press("Close preview");
    expect(hosts("hover-preview")).toHaveLength(0);
  });

  it.each(["", "md", "markdown", "text", "txt", "plaintext"])("offers the window for %s fences", (language) => {
    platform.__rnMockOS = "web";
    render(language);
    expect(buttons("Open Markdown in a window")).toHaveLength(1);
  });

  it.each([false, true])("always shades raw text (numbers: %s)", (previewLineNumbers) => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ previewLineNumbers, previewWrap: false });
    const text = "# Heading\n\n**raw** &amp;\n";
    render("markdown", text);
    press("Open Markdown in a window");
    press("Show raw text");
    expect(hosts("preview-line-numbers")).toHaveLength(previewLineNumbers ? 1 : 0);
    expect(hosts("preview-line-stripes")).toHaveLength(1);
    const body = hosts("hover-preview")[0]!;
    const raw = body.findByType(PreviewLines);
    expect(raw.props.text).toBe(text);
    expect(raw.props.lines).toEqual(["# Heading", "", "**raw** &amp;", ""]);
    expect(body.findAll((node) => String(node.type) === "Text" && node.children.length === 1 && node.children[0] === text)).toHaveLength(1);
    const header = hosts("hover-preview-start")[0]!;
    const wrap = header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Wrap lines");
    expect(wrap.props.disabled).toBe(false);
    act(() => wrap.props.onPress());
    expect(header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Do not wrap lines").props.disabled).toBe(false);
    act(() => updateEnhancerPreferences({ previewLineNumbers: !previewLineNumbers }));
    expect(hosts("preview-line-numbers")).toHaveLength(previewLineNumbers ? 0 : 1);
    expect(hosts("preview-line-stripes")).toHaveLength(1);
  });

  it("keeps other languages and unfinished fences without the window button", () => {
    render("ts");
    expect(buttons("Open Markdown in a window")).toHaveLength(0);
    act(() => renderer.update(view("```markdown\n# Still writing", true)));
    expect(buttons("Open Markdown in a window")).toHaveLength(0);
  });

  it("does not offer another window for a fence rendered inside the preview", () => {
    platform.__rnMockOS = "web";
    render("markdown", "# Outer\n\n~~~md\n# Inner\n~~~");
    // Inline, the outer block renders and its inner fence is a block of its own.
    expect(buttons("Open Markdown in a window")).toHaveLength(2);
    press("Open Markdown in a window");
    expect(buttons("Open Markdown in a window")).toHaveLength(2);
  });
});

describe("Markdown code block inline", () => {
  const prompt = "Read only.\n\n## Task\n\nRead `REPORT.md`.\n\n- one\n- two";
  const inlineText = () => renderer.root.findAll((node) => String(node.type) === "Text" && node.children.includes("Markdown"));
  const inlineView = () => renderer.root.findAll((node) => node.type === MarkdownView).slice(1);

  it.each(["ios", "android"])("gives raw text the full code body width on %s", (os) => {
    platform.__rnMockOS = os;
    const text = "请阅读交接文档，再从下一步继续处理当前工作。";
    render("", text, false);
    const line = () => renderer.root.find((node) => String(node.type) === "Text" && node.children.join("") === text);
    const frames = () => measureHostTree(renderer.root, { width: 320, wrapText: true, wordWrap: true });
    const streamingLine = frames().get(line())!;
    act(() => renderer.update(view(`\`\`\`\n${text}\n\`\`\``)));

    const closedFrames = frames();
    const closedLine = closedFrames.get(line())!;
    const card = closedFrames.get(hosts("markdown-code-card")[0]!)!;
    const toolbar = closedFrames.get(hosts("markdown-code-toolbar")[0]!)!;
    expect(closedLine).toEqual(streamingLine);
    expect(closedLine.width).toBe(320 - 2 * space.md);
    expect(closedLine.top - toolbar.top - toolbar.height).toBe(space.sm);
    expect(card.top + card.height - closedLine.top - closedLine.height).toBeCloseTo(space.md);
    for (const action of ["View rendered", "Open Markdown in a window", "Copy code"]) {
      const frame = closedFrames.get(buttons(action)[0]!)!;
      expect(frame.top + frame.height).toBeLessThanOrEqual(closedLine.top);
    }
  });

  it.each(["md", "markdown"])("renders %s fences by default", (language) => {
    platform.__rnMockOS = "web";
    render(language, "plain line");
    expect(inlineView()).toHaveLength(1);
    expect(inlineView()[0]!.props.text).toBe("plain line");
    expect(inlineView()[0]!.props.blockSelection).toBe(false);
    const frames = measureHostTree(renderer.root, { width: 320 });
    const line = renderer.root.find((node) => String(node.type) === "Text" && node.children.join("") === "plain line");
    const body = frames.get(line)!;
    const toolbar = frames.get(hosts("markdown-code-toolbar")[0]!)!;
    const card = frames.get(hosts("markdown-code-card")[0]!)!;
    expect(body.top - toolbar.top - toolbar.height).toBe(space.sm);
    expect(card.top + card.height - body.top - body.height).toBeCloseTo(space.md);
  });

  it.each(["", "text", "txt", "plaintext"])("renders a %s fence whose source reads as Markdown", (language) => {
    platform.__rnMockOS = "web";
    render(language, prompt);
    expect(inlineView()).toHaveLength(1);
    expect(inlineText()).toHaveLength(1);
    expect(buttons("View source")).toHaveLength(1);
    expect(buttons("Copy code")).toHaveLength(1);
    expect(buttons("Open Markdown in a window")).toHaveLength(1);
  });

  it("lets plain-text fences switch off wrapping", () => {
    platform.__rnMockOS = "web";
    render("text", "plain line");
    press("Do not wrap lines");
    expect(buttons("Wrap lines")).toHaveLength(1);
  });

  it.each([
    "line one\nline two\n- not a heading",
    "# a shell comment\nls -la",
    "ERROR at 12:00\n  stack frame",
  ])("keeps plain text raw: %j", (text) => {
    platform.__rnMockOS = "web";
    render("text", text);
    expect(inlineView()).toHaveLength(0);
    expect(buttons("View rendered")).toHaveLength(1);
  });

  it("switches between the rendered and the raw block", () => {
    platform.__rnMockOS = "web";
    render("text", prompt);
    press("View source");
    expect(inlineView()).toHaveLength(0);
    expect(buttons("View rendered")).toHaveLength(1);
    press("View rendered");
    expect(inlineView()).toHaveLength(1);
  });

  it("renders a streaming md fence without its actions until it closes", () => {
    platform.__rnMockOS = "web";
    render("md", "# Writing\n\n- one", false);
    expect(inlineView()).toHaveLength(1);
    expect(inlineView()[0]!.props.streaming).toBe(true);
    expect(buttons("View source")).toHaveLength(0);
    expect(buttons("Copy code")).toHaveLength(0);
  });

  it.each(["web", "ios", "android"])("folds a block over ten source lines like a task message body on %s", (os) => {
    platform.__rnMockOS = os;
    render("md", source);
    const fold = () => renderer.root.findByType(FoldedText);
    const more = () => renderer.root.findAll((node) => node.props.testID?.endsWith("-fold-more") && typeof node.props.onPress === "function")[0]!;
    const label = () => more().findAll((node) => String(node.type) === "Text").map((node) => node.children.join(""));
    // The host's chat keeps its bottom in view: an animated clip would bounce the rows under it.
    expect(fold().props).toMatchObject({ limit: 10, total: 24, long: true, expanded: false, fadeColor: tokens.v2.surfaceCode, animate: false });
    expect(label()).toEqual(["Show all · 24 lines"]);
    act(() => more().props.onPress());
    expect(fold().props.expanded).toBe(true);
    expect(label()).toEqual(["Show less"]);
    act(() => more().props.onPress());
    expect(fold().props.expanded).toBe(false);
  });

  it("leaves a block of ten lines open", () => {
    platform.__rnMockOS = "web";
    render("md", "# Title\n\n" + Array.from({ length: 8 }, (_, i) => `Line ${i}`).join("\n"));
    expect(renderer.root.findByType(FoldedText).props.long).toBe(false);
    expect(renderer.root.findAll((node) => node.props.testID?.endsWith("-fold-more"))).toHaveLength(0);
  });

  it("labels the fold in Chinese when the settings say so", () => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ language: "zh" });
    render("md", source);
    expect(renderer.root.findAll((node) => String(node.type) === "Text" && node.children.join("") === "展开全部 · 共 24 行").length).toBeGreaterThan(0);
  });

  it("leaves other languages to the code block", () => {
    render("ts", "# not markdown\n- `x`");
    expect(inlineView()).toHaveLength(0);
    expect(buttons("View rendered")).toHaveLength(0);
  });
});
