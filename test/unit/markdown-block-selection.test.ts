import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const copy = vi.hoisted(() => vi.fn(async (_text: string, _options?: object) => true));
const list = React.createContext<{ getScrollMetrics(): { offset: number } } | null>(null);
vi.mock("react-native", async () => ({
  ...await import("./helpers/rn-mock"),
  VirtualizedList: { get contextType() { return list; } },
  processColor: (color: unknown) => color === "#1C76F2" ? 0xff1c76f2 : color,
}));
vi.mock("../../client/ui/use-copy", () => ({ useCopy: () => ({ copy }) }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: (props: object) => React.createElement("Icon", props), ScrollView: rn.ScrollView,
    Modal: Object.assign((props: Record<string, unknown>) => React.createElement(rn.View, props), {
      Content: (props: { children?: React.ReactNode }) => React.createElement(rn.View, null, props.children),
    }), TextInput: rn.TextInput, useToast: () => ({ error() {} }) };
});
const translate = vi.hoisted(() => vi.fn());
const paseo = vi.hoisted(() => ({}));
const readHome = vi.hoisted(() => async () => ({ home: "/Users/me" }));
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useSettings: () => ({ data: undefined }),
  usePaseo: () => paseo,
  useRpc: (definition?: { name?: string }) => definition?.name === "translation.translate" ? translate
    : definition?.name === "file.home" ? readHome
    : async () => ({ dataUri: null, mime: null, width: null, height: null, bytes: null, error: "File not found" }),
}));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { blockSelectionText } = await import("../../client/components/markdown/render/block-selection");
const { Lexer } = await import("../../client/vendor/marked");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { Linking } = await import("react-native");
const { StyleSheet } = await import("react-native");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
const tokens = buildThemeTokens({ surface0: "#181818", surface1: "#222222", surface2: "#333333", border: "#444444",
  foreground: "#eeeeee", foregroundMuted: "#999999", accent: "#6688ff", accentForeground: "#ffffff",
  statusSuccess: "#00aa00", statusWarning: "#ffaa00", statusDanger: "#ff0000" });
let renderer: ReturnType<typeof TestRenderer.create> | undefined;
let offset = 0;
const view = (text: string, streaming = false) => React.createElement(list.Provider,
  { value: { getScrollMetrics: () => ({ offset }) } }, React.createElement(MarkdownView, { text, tokens, variant: "document", streaming }));
function render(text: string, streaming = false) {
  act(() => {
    if (renderer) renderer.update(view(text, streaming));
    else renderer = TestRenderer.create(view(text, streaming));
  });
}
const frames = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "markdown-block-selection");
const highlights = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "markdown-block-highlight");
const menus = () => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Copy selected block");
const native = () => renderer!.root.findAll((node) => ["EnrichedMarkdown", "EnrichedMarkdownText"].includes(String(node.type)));
function touch(timestamp: number, x = 10, y = 10, fingers = 1) {
  return { stopPropagation: vi.fn(), nativeEvent: { timestamp, pageX: x, pageY: y, touches: Array(fingers).fill({}) } };
}
function tap(index: number, time: number) {
  act(() => frames()[index]!.props.onTouchStart(touch(time)));
  act(() => frames()[index]!.props.onTouchEnd(touch(time + 30)));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 16));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
});
afterEach(() => {
  act(() => renderer?.unmount()); renderer = undefined;
  os.__rnMockOS = undefined; offset = 0;
  copy.mockReset().mockResolvedValue(true);
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("web Markdown block boundaries", () => {
  it("marks separate paragraphs without adding layout boxes", () => {
    os.__rnMockOS = "web";
    render("First paragraph.\n\nSecond paragraph.");
    const blocks = renderer!.root.findAll((node) => node.type === "span" && node.props["data-bcblock"] === "");
    expect(blocks).toHaveLength(2);
    expect(blocks.map((node) => node.props.style.display)).toEqual(["contents", "contents"]);
  });
});

describe("iOS single Markdown block selection", () => {
  it("keeps a small unordered marker within the existing list column", () => {
    render("- 第一项内容换行时与正文对齐\n- Second item");
    const style = native()[0]!.props.markdownStyle.list;
    expect(style.bulletSize).toBe(3);
    expect(style.markerMinWidth + style.gapWidth).toBe(22);
    render("1. Ordered item");
    const ordered = native()[0]!.props.markdownStyle.list;
    expect(ordered.markerMinWidth + ordered.gapWidth).toBe(20);
  });
  it.each([
    ["**first** and `code`", "first and code"],
    ["## Heading words", "Heading words"],
    ["- first **item**\n- second item", "first item\nsecond item"],
    ["> first line\n>\n> second paragraph", "first line\n\nsecond paragraph"],
  ])("selects only the double-tapped block: %s", async (source, plain) => {
    render(`Before.\n\n${source}\n\nAfter.`);
    tap(1, 100); expect(menus()).toHaveLength(0);
    tap(1, 230); expect(highlights()).toHaveLength(1);
    expect(native()[0]!.props.selectable).toBe(true);
    expect(native()[1]!.props.selectable).toBe(false);
    expect(native().at(-1)!.props.selectable).toBe(true);
    await act(async () => menus()[0]!.props.onPress());
    expect(copy).toHaveBeenCalledExactlyOnceWith(plain, { feedback: "toast" });
    expect(highlights()).toHaveLength(0);
    expect(native()[1]!.props.selectable).toBe(true);
  });
  it("preserves formatted text, entities, explicit breaks and link labels", () => {
    expect(blockSelectionText(Lexer.lex("**Bold** &amp; `code` [docs](https://example.com)  \n下一行")))
      .toBe("Bold & code docs\n下一行");
  });
  it("does not combine taps across blocks, and only one block stays selected", () => {
    render("First.\n\nSecond.");
    tap(0, 100); tap(1, 150); tap(0, 200);
    expect(menus()).toHaveLength(0);
    tap(0, 300); expect(highlights()).toHaveLength(1);
    tap(1, 400); expect(highlights()).toHaveLength(0);
    tap(1, 500); expect(highlights()).toHaveLength(1);
    expect(native().map((node) => node.props.selectable)).toEqual([true, false]);
  });
  it.each(["scroll", "hold", "multitouch", "cancel", "distant", "late"])("rejects %s instead of selecting", (kind) => {
    render("Paragraph."); tap(0, 100);
    const start = kind === "late" ? 700 : 230;
    act(() => frames()[0]!.props.onTouchStart(touch(start, 10, 10, kind === "multitouch" ? 2 : 1)));
    if (kind === "scroll") act(() => frames()[0]!.props.onTouchMove(touch(250, 10, 40)));
    if (kind === "cancel") act(() => frames()[0]!.props.onTouchCancel());
    act(() => frames()[0]!.props.onTouchEnd(touch(kind === "hold" ? 800 : start + 30,
      kind === "distant" ? 80 : 10)));
    expect(menus()).toHaveLength(0);
  });
  it("keeps the selection while the list scrolls and clears it on a source change", () => {
    render("Paragraph."); tap(0, 100); tap(0, 230);
    offset = 50; act(() => { vi.advanceTimersByTime(48); });
    expect(highlights()).toHaveLength(1);
    expect(menus()).toHaveLength(1);
    render("New paragraph."); expect(highlights()).toHaveLength(0);
  });
  it("keeps the selection through a swipe, and drops it on a tap or a hold anywhere in the Markdown", () => {
    render("First.\n\nSecond.");
    const root = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.dataSet?.bcselection)[0]!;
    const select = (time: number) => { tap(0, time); tap(0, time + 130); expect(highlights()).toHaveLength(1); };
    select(100);
    // A swipe over a block, over the Markdown, or a touch the scroller takes: still selected.
    act(() => frames()[1]!.props.onTouchStart(touch(400)));
    act(() => frames()[1]!.props.onTouchMove(touch(420, 10, 60)));
    act(() => frames()[1]!.props.onTouchEnd(touch(450, 10, 60)));
    act(() => root().props.onTouchStart(touch(500)));
    act(() => root().props.onTouchEnd(touch(530, 10, 70)));
    act(() => root().props.onTouchStart(touch(600)));
    act(() => root().props.onTouchCancel());
    act(() => root().props.onTouchEnd(touch(630)));
    expect(highlights()).toHaveLength(1);
    // A tap on another block, on the selected one, or elsewhere in the Markdown drops it.
    tap(1, 700); expect(highlights()).toHaveLength(0);
    select(1000);
    tap(0, 1400); expect(highlights()).toHaveLength(0);
    select(1800);
    act(() => root().props.onTouchStart(touch(2200)));
    act(() => root().props.onTouchEnd(touch(2230)));
    expect(highlights()).toHaveLength(0);
    // So does a finger resting on another block: the platform's own selection starts there.
    select(2500);
    act(() => frames()[1]!.props.onTouchStart(touch(2800)));
    act(() => { vi.advanceTimersByTime(349); });
    expect(highlights()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(highlights()).toHaveLength(0);
    act(() => frames()[1]!.props.onTouchEnd(touch(3200)));
    // A press on the menu is the menu's.
    select(3500);
    const slot = renderer!.root.findAll((node) => node.props.testID === "markdown-block-menu-slot")[0]!;
    const press = touch(3800);
    slot.props.onTouchStart(press);
    expect(press.stopPropagation).toHaveBeenCalledOnce();
  });
  it("preserves selection after a failed copy so it can be retried", async () => {
    copy.mockResolvedValueOnce(false);
    render("Paragraph."); tap(0, 100); tap(0, 230);
    await act(async () => menus()[0]!.props.onPress()); expect(highlights()).toHaveLength(1);
    await act(async () => menus()[0]!.props.onPress()); expect(highlights()).toHaveLength(0);
  });
  it("does not dismiss a newer selection when an earlier copy completes", async () => {
    let finish!: (ok: boolean) => void;
    copy.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    render("Paragraph."); tap(0, 100); tap(0, 230);
    act(() => menus()[0]!.props.onPress());
    tap(0, 400); tap(0, 530);
    await act(async () => finish(true));
    expect(highlights()).toHaveLength(1);
  });
  it("keeps links on their native action and cancels pending block taps", () => {
    const open = vi.spyOn(Linking, "openURL");
    render("See [docs](https://example.com)."); tap(0, 100);
    act(() => frames()[0]!.props.onTouchStart(touch(230)));
    act(() => native()[0]!.props.onLinkPress({ nativeEvent: { url: "bc-prose://0" } }));
    act(() => frames()[0]!.props.onTouchEnd(touch(260)));
    expect(open).toHaveBeenCalledExactlyOnceWith("https://example.com");
    expect(menus()).toHaveLength(0);
  });
  it("keeps table, code and image controls on their existing gestures", async () => {
    await act(async () => { render("Paragraph.\n\n```txt\ncode\n```\n\n| a |\n| --- |\n| b |\n\n![image](file:///tmp/a.png)"); });
    expect(frames()).toHaveLength(1);
    tap(0, 100); tap(0, 230);
    const root = renderer!.root.findAll((node) => String(node.type) === "View" && node.props.dataSet?.bcselection)[0]!;
    act(() => root.props.onTouchStart(touch(300))); act(() => root.props.onTouchEnd(touch(330)));
    expect(menus()).toHaveLength(0);
  });
  it("paints selected text in a fixed light blue, behind the text", () => {
    const light = buildThemeTokens({ surface0: "#ffffff", surface1: "#f7f7f8", surface2: "#ececee", border: "#e4e4e6",
      foreground: "#1b1b1f", foregroundMuted: "#6b6b70", accent: "#20744a", accentForeground: "#ffffff",
      statusSuccess: "#00aa00", statusWarning: "#ffaa00", statusDanger: "#ff0000" });
    // At 0.2 over white the fill is #D2E4FC; the host's accent plays no part.
    expect(light.textSelection).toBe("rgba(28, 118, 242, 0.2)");
    expect(tokens.textSelection).toBe("rgba(28, 118, 242, 0.3)");
    render("First.\n\nSecond.");
    tap(1, 100); tap(1, 230);
    const highlight = highlights()[0]!;
    expect(StyleSheet.flatten(highlight.props.style).backgroundColor).toBe(tokens.blockSelection);
    expect(tokens.blockSelection).toBe("rgba(28, 118, 242, 0.16)");
    expect(light.blockSelection).toBe("rgba(28, 118, 242, 0.1)");
    const frame = frames()[1]!;
    const order = frame.findAll((node) => node === highlight || String(node.type) === "EnrichedMarkdown");
    expect(order[0]).toBe(highlight);
  });
  it("passes the blue selection tint unprocessed to iOS Markdown views", () => {
    render("Paragraph.");
    expect(native().map((node) => [node.type, node.props.selectionColor])).toEqual([
      ["EnrichedMarkdown", "#1C76F2"],
    ]);
    render("- List item");
    expect(native().map((node) => [node.type, node.props.selectionColor])).toEqual([
      ["EnrichedMarkdown", "#1C76F2"],
    ]);
  });
  it("gives Android's native drag selection the same blue", () => {
    os.__rnMockOS = "android"; render("First **bold**.");
    const prose = frames()[0]!.findAll((node) => String(node.type) === "Text")[0]!;
    expect(prose.props.selectionColor).toBe(tokens.textSelection);
  });
  it("leaves web selection unchanged", () => {
    os.__rnMockOS = "web"; render("First.\n\nSecond.");
    expect(frames()).toHaveLength(0); expect(menus()).toHaveLength(0);
  });
  it("selects one block on Android without taking native text selection or the responder", async () => {
    os.__rnMockOS = "android"; render("First.\n\nSecond **bold**.");
    const prose = (index: number) => frames()[index]!.findAll((node) => String(node.type) === "Text")[0]!;
    // Observers only: no responder props, so a long press still starts native range selection.
    for (const frame of frames()) {
      expect(Object.keys(frame.props).filter((key) => /Responder/.test(key))).toEqual([]);
    }
    expect([prose(0).props.selectable, prose(1).props.selectable]).toEqual([true, true]);
    tap(1, 100); tap(1, 230);
    expect(highlights()).toHaveLength(1);
    // The selected block drops a natively selected word; its neighbour keeps native selection.
    expect([prose(0).props.selectable, prose(1).props.selectable]).toEqual([true, false]);
    await act(async () => menus()[0]!.props.onPress());
    expect(copy).toHaveBeenCalledExactlyOnceWith("Second bold.", { feedback: "toast" });
    expect(highlights()).toHaveLength(0);
    expect(prose(1).props.selectable).toBe(true);
  });
  it("keeps the menu and an open translation sheet when the list moves under them", async () => {
    const { SelectionTranslationScope } = await import("../../client/translation/ui");
    const { DEFAULT_TIMELINE_TRANSLATION_SETTINGS, publishTranslationSettings, resetTranslationSettingsStoreForTests } = await import("../../client/translation/settings-store");
    const { resetTranslationStoreForTests } = await import("../../client/translation/store");
    resetTranslationStoreForTests();
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5" }, "scroll");
    translate.mockResolvedValue({ state: "done", translation: "译文", targetLanguageCode: "zh-CN", origin: "https://api.example.test", model: "gpt-5" });
    const scoped = (text: string) => React.createElement(list.Provider, { value: { getScrollMetrics: () => ({ offset }) } },
      React.createElement(SelectionTranslationScope, { agentId: "agent-1", kind: "assistant_message", streaming: false,
        children: React.createElement(MarkdownView, { text, tokens, variant: "document" }) }));
    try {
      act(() => { renderer = TestRenderer.create(scoped("Paragraph.")); });
      const translateButton = () => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Translate selected block");
      // The menu stays while the list scrolls.
      tap(0, 100); tap(0, 230);
      expect(translateButton()).toHaveLength(1);
      offset = 40; act(() => { vi.advanceTimersByTime(16); });
      expect(translateButton()).toHaveLength(1);

      await act(async () => translateButton()[0]!.props.onPress());
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(JSON.stringify(renderer!.toJSON())).toContain("译文");
      // A reply streaming below moves the list; the sheet over it stays.
      offset = 120; act(() => { vi.advanceTimersByTime(48); });
      expect(highlights()).toHaveLength(1);
      expect(JSON.stringify(renderer!.toJSON())).toContain("译文");
    } finally {
      resetTranslationSettingsStoreForTests();
      resetTranslationStoreForTests();
      translate.mockReset();
    }
  });
});

describe("Markdown quote controls", () => {
  it("copies the original alert marker once", async () => {
    const source = "> [!TIP] **Advice**";
    render(source);
    const button = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Copy quote");
    await act(async () => button.props.onPress());
    expect(copy).toHaveBeenCalledWith("[!TIP] Advice", { feedback: "icon", label: "Copy quote" });
    expect(blockSelectionText(Lexer.lex(source))).toBe("[!TIP] Advice");
  });
  it.each(["web", "ios", "android"])("copies a quote without a fold control on %s", async (platform) => {
    os.__rnMockOS = platform;
    render("> 请读取 `path/to/file.md`\n>\n> **第二段**");
    const button = (label: string) => renderer!.root.find((node) =>
      String(node.type) === "Pressable" && node.props.accessibilityLabel === label);
    await act(async () => button("Copy quote").props.onPress());
    expect(copy).toHaveBeenCalledWith("请读取 path/to/file.md\n\n第二段", { feedback: "icon", label: "Copy quote" });
    expect(renderer!.root.findAll((node) => String(node.type) === "Pressable" &&
      ["Collapse quote", "Expand quote"].includes(node.props.accessibilityLabel))).toHaveLength(0);
  });
  it("copies code and table content inside a quote", () => {
    expect(blockSelectionText(Lexer.lex("> ```\n> code\n> ```\n>\n> | A | B |\n> | - | - |\n> | 1 | 2 |")))
      .toBe("code\n\nA\tB\n1\t2");
  });
});

describe("mobile nested list markers", () => {
  it.each(["ios", "android"] as const)("makes document bullets slightly smaller on %s", (platform) => {
    os.__rnMockOS = platform;
    const mobileTokens = { ...tokens, platform };
    const size = (variant: "document" | "compact") => {
      act(() => {
        const element = React.createElement(MarkdownView, {
          text: "- First\n  - Nested", tokens: mobileTokens, variant, compact: true,
        });
        if (renderer) renderer.update(element);
        else renderer = TestRenderer.create(element);
      });
      const marker = renderer!.root.find((node) => String(node.type) === "Text" && node.props.children === "•");
      return StyleSheet.flatten(marker.props.style).fontSize;
    };
    expect(size("document")).toBe(size("compact") - 1);
  });
  it.each(["ios", "android"] as const)("keeps nesting and marker columns on %s while streaming and settled", (platform) => {
    os.__rnMockOS = platform;
    const mobileTokens = { ...tokens, platform };
    const source = "- 第一层较长的内容会换行\n  - 第二层\n    - Third level\n  1. Ordered\n- Last";
    const view = (streaming: boolean) => React.createElement(MarkdownView, {
      text: source, tokens: mobileTokens, variant: "document", compact: true, streaming,
    });
    for (const streaming of [true, false]) {
      act(() => {
        if (renderer) renderer.update(view(streaming));
        else renderer = TestRenderer.create(view(streaming));
      });
      const markers = renderer!.root.findAll((node) => String(node.type) === "Text" &&
        ["•", "◦", "‣"].includes(node.props.children));
      expect(markers.map((node) => node.props.children)).toEqual(["•", "◦", "‣", "•"]);
      expect(markers.map((node) => {
        let parent = node.parent;
        while (parent && String(parent.type) !== "View") parent = parent.parent;
        return StyleSheet.flatten(parent!.props.style).marginLeft;
      })).toEqual([0, 20, 40, 0]);
      for (const marker of markers) {
        const style = StyleSheet.flatten(marker.props.style);
        expect(style.width).toBe(14);
        expect(style.fontSize).toBeLessThan(tokens.typography.content.size);
      }
      expect(renderer!.root.findAll((node) => String(node.type) === "Text" && node.props.children === "1.")).toHaveLength(1);
    }
  });
});

describe("desktop list markers", () => {
  it("uses a narrower bullet column at each depth without changing ordered markers", () => {
    os.__rnMockOS = "web";
    const webTokens = { ...tokens, platform: "web" as const };
    act(() => { renderer = TestRenderer.create(React.createElement(MarkdownView, {
      text: "- First\n  - Nested\n  1. Ordered", tokens: webTokens, variant: "document",
    })); });
    const markers = renderer!.root.findAll((node) => String(node.type) === "Text" &&
      ["•", "◦"].includes(node.props.children));
    expect(markers.map((node) => StyleSheet.flatten(node.props.style).width)).toEqual([14, 14]);
    const ordered = renderer!.root.find((node) => String(node.type) === "Text" && node.props.children === "1.");
    expect(StyleSheet.flatten(ordered.props.style).width).toBeGreaterThanOrEqual(20);
  });
});
