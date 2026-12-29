import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("../../client/ui/use-input-capabilities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/ui/use-input-capabilities")>();
  const { Platform } = await import("./helpers/rn-mock");
  return { ...actual, useInputCapabilities: () => {
    const desktop = Platform.OS === "web";
    return { hover: desktop, touch: !desktop, compact: !desktop, native: !desktop };
  } };
});
const toastShow = vi.fn();
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText: vi.fn(async () => {}),
  useToast: () => ({ show: toastShow, error() {} }),
}));
const statCalls: unknown[] = [];
const paseoHost = {};
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useSettings: () => ({ data: undefined }),
  usePaseo: () => paseoHost,
  useRpc: (rpc: { name: string }) => async (input: unknown) => {
    if (rpc.name === "file.home") return { home: "/Users/me" };
    if (rpc.name !== "file.stat") return null;
    statCalls.push(input);
    return (input as { path: string }).path.endsWith("gone.pdf")
      ? { exists: false, isFile: false, bytes: null, error: null }
      : { exists: true, isFile: true, bytes: 2_516_582, error: null };
  },
}));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { lexBlock } = await import("../../client/components/markdown/lex");
const { blockSelectionText } = await import("../../client/components/markdown/render/block-selection");
const { firstLineCenter } = await import("../../client/components/markdown/render/first-line");
const { variantMetrics } = await import("../../client/components/markdown/render/styles");
const { fileKind, writingLength, writingTitle } = await import("../../client/components/markdown/render/codex-cards");
const { fileRowFirstLineCenter, WRITING_HEADER_HEIGHT } = await import("../../client/components/markdown/render/codex-metrics");
const { ChatComposerContext } = await import("../../client/ui/chat-composer");
const { fileSize, resetFileStats } = await import("../../client/file-stat");
const { resetDisclosureStore } = await import("../../client/state/disclosure-store");
const { assistantRows } = await import("../../client/assistant-transform");
const { TOOLBAR_TOOLTIP_MS } = await import("../../client/ui/toolbar-button");
const { PathContext } = await import("../../client/ui/path-text");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = undefined;
  resetFileStats();
  resetDisclosureStore();
  statCalls.length = 0;
  toastShow.mockClear();
});
const colors = { surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#888891", accent: "#3b6fe0", accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c" };

const essay = ':::writing{variant="document" id="73148"}\n第一次学骑自行车\n\n每当看见小区里的小朋友骑着自行车经过，我就十分羡慕。\n\n夕阳把我的影子拉得长长的。\n:::';

type Tree = ReturnType<typeof TestRenderer.create>;
function render(text: string, wrap: (node: React.ReactElement) => React.ReactElement = (node) => node, streaming = false): Tree {
  const tokens = buildThemeTokens(colors);
  let tree!: Tree;
  act(() => { tree = TestRenderer.create(wrap(<MarkdownView codexDirectives text={text} tokens={tokens} variant="document" streaming={streaming} />)); });
  return tree;
}
const byId = (tree: Tree, id: string) => tree.root.findAll((node) => (node.type as unknown as string) !== "function" && node.props.testID === id && typeof node.type === "string");

describe("Codex writing card", () => {
  it.each(["web", "ios", "android"])("draws a document as a titled card with no directive text on %s", (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const tree = render(`写好了：\n\n${essay}`);
    try {
      expect(byId(tree, "codex-writing")).toHaveLength(1);
      const json = JSON.stringify(tree.toJSON());
      expect(json).toContain("第一次学骑自行车");
      expect(json).toContain("夕阳把我的影子拉得长长的");
      expect(json).not.toContain(":::writing");
      expect(json).not.toContain('":::"');
      expect(json).toContain("Document");
    } finally { act(() => tree.unmount()); }
  });

  it("switches tones and copies only the tone shown", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tree = render(':::writing{variant="chat_message" id="2"}\n---tone Formal\nDear parents.\n\n---tone Warm\nHi everyone!\n:::');
    try {
      const tabs = tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "tab" && typeof node.props.onPress === "function");
      expect(tabs.map((tab) => tab.props.accessibilityState.selected)).toEqual([true, false]);
      expect(JSON.stringify(tree.toJSON())).toContain("Dear parents.");
      act(() => tabs[1]!.props.onPress());
      const json = JSON.stringify(tree.toJSON());
      expect(json).toContain("Hi everyone!");
      expect(json).not.toContain("Dear parents.");
      const copy = tree.root.find((node) => node.props.accessibilityLabel === "Copy" && typeof node.props.onPress === "function");
      expect(copy).toBeTruthy();
    } finally { act(() => tree.unmount()); }
  });

  it("puts an email's addresses and subject above the body, with a mail link", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tree = render(':::writing{variant="email" id="3" subject="Leave on Friday" recipient="teacher@example.com" cc="office@example.com"}\nDear teacher,\n\nThanks.\n:::');
    try {
      const json = JSON.stringify(tree.toJSON());
      for (const text of ["To", "teacher@example.com", "Cc", "office@example.com", "Subject", "Leave on Friday", "Open in Mail"]) expect(json).toContain(text);
    } finally { act(() => tree.unmount()); }
  });

  it("shows a streaming draft as being written, without a copy button", () => {
    const open = essay.slice(0, essay.lastIndexOf("\n:::"));
    const tree = render(open, undefined, true);
    try {
      const json = JSON.stringify(tree.toJSON());
      expect(json).toContain("Writing…");
      expect(tree.root.findAll((node) => node.props.accessibilityLabel === "Copy" && typeof node.props.onPress === "function")).toHaveLength(0);
    } finally { act(() => tree.unmount()); }
  });

  it("matches a fresh render at every streamed prefix", () => {
    const tokens = buildThemeTokens(colors);
    const text = `Intro.\n\n${essay}\n\nAfter.`;
    let current!: Tree;
    act(() => { current = TestRenderer.create(<MarkdownView codexDirectives text="" tokens={tokens} variant="document" streaming />); });
    try {
      for (let end = 1; end <= text.length; end++) {
        let fresh!: Tree;
        const view = <MarkdownView codexDirectives text={text.slice(0, end)} tokens={tokens} variant="document" streaming />;
        act(() => { current.update(view); fresh = TestRenderer.create(view); });
        expect(JSON.stringify(current.toJSON()), `prefix ${end}`).toBe(JSON.stringify(fresh.toJSON()));
        act(() => fresh.unmount());
      }
    } finally { act(() => current.unmount()); }
  });

  it("folds a long settled document, but not one the reader watched being written", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tokens = buildThemeTokens(colors);
    const long = `:::writing{variant="document" id="9"}\nTitle\n\n${"A sentence of the essay. ".repeat(400)}\n:::`;
    const layOut = (tree: Tree) => {
      const body = tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "codex-writing-body");
      act(() => body[0]!.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 600, height: 5000 } } }));
    };
    const label = (tree: Tree) => JSON.stringify(tree.toJSON()).match(/Show (all|less)/)?.[0];
    const settled = render(long);
    try {
      layOut(settled);
      expect(label(settled)).toBe("Show all");
      const fade = settled.root.find((node) => typeof node.type === "string" && node.props.testID === "codex-writing-fade");
      expect(fade.children).toHaveLength(0);
      const fadePaint = Object.assign({}, ...[fade.props.style].flat(Infinity));
      expect(fadePaint.backgroundImage).toBe("linear-gradient(to bottom, rgba(255, 255, 255, 0), #ffffff)");
    } finally { act(() => settled.unmount()); }
    resetDisclosureStore();
    let watched!: Tree;
    act(() => { watched = TestRenderer.create(<MarkdownView codexDirectives text={long} tokens={tokens} variant="document" streaming />); });
    try {
      act(() => watched.update(<MarkdownView codexDirectives text={long} tokens={tokens} variant="document" />));
      layOut(watched);
      expect(label(watched)).toBe("Show less");
    } finally { act(() => watched.unmount()); }
  });

  it("copies and counts the visible text", () => {
    const token = lexBlock(essay)[0]!;
    expect(blockSelectionText([token])).toContain("第一次学骑自行车");
    expect(blockSelectionText([token])).not.toContain(":::");
    expect(writingLength("第一次 ride a bike")).toBe(6);
    const title = writingTitle(lexBlock("Title\n\nBody."));
    expect(title?.title).toBe("Title");
    expect(writingTitle(lexBlock("A whole sentence.\n\nBody."))).toBeNull();
    expect(writingTitle(lexBlock("Only a title"))).toBeNull();
  });
});

describe("Codex output files", () => {
  const a = ':codex-file-citation{path="/repo/out/report.pdf" purpose="output"}';
  const b = ':codex-file-citation{path="/repo/out/table.xlsx" purpose="output"}';

  it("draws consecutive output files as rows of one frame, with kind and size", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tree = render(`Done.\n\n${a}\n\n${b}\n\nAfter.`);
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(byId(tree, "codex-file-group")).toHaveLength(1);
      const json = JSON.stringify(tree.toJSON());
      for (const text of ["report.pdf", "PDF", "table.xlsx", "XLSX", "2.4 MB"]) expect(json).toContain(text);
      expect(json).not.toContain(":codex-file-citation");
      expect(statCalls).toHaveLength(2);
    } finally { act(() => tree.unmount()); }
  });

  it("keeps a file row's actions while the pointer moves onto them on web", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const child = {};
    const doc = Object.assign(new EventTarget(), { defaultView: new EventTarget(), elementFromPoint: () => child });
    const node = Object.assign(new EventTarget(), { ownerDocument: doc, contains: (target: unknown) => target === node || target === child });
    const fire = (target: EventTarget, type: string, eventTarget?: unknown) => {
      const event = Object.assign(new Event(type), { pointerType: "mouse", clientX: 10, clientY: 10 });
      if (eventTarget) Object.defineProperty(event, "target", { value: eventTarget });
      act(() => { target.dispatchEvent(event); });
    };
    let tree!: Tree;
    act(() => { tree = TestRenderer.create(<MarkdownView codexDirectives text={a} tokens={buildThemeTokens(colors)} variant="document" />, { createNodeMock: () => node }); });
    const actions = () => byId(tree, "codex-file-actions")[0]!;
    const fileContent = () => byId(tree, "codex-file-output")[0]!;
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(actions().props.pointerEvents).toBe("none");
      const contentStyle = fileContent().props.style;
      fire(node, "pointerenter");
      expect(actions().props.pointerEvents).toBe("box-none");
      expect(fileContent().props.style).toEqual(contentStyle);
      // React Native Web ends a Pressable's hover when the pointer enters a nested Pressable.
      const row = byId(tree, "codex-file-output")[0]!;
      if (row.props.onHoverOut) act(() => row.props.onHoverOut());
      fire(doc, "pointermove", child);
      expect(actions().props.pointerEvents).toBe("box-none");
      fire(node, "pointerleave");
      expect(actions().props.pointerEvents).toBe("none");
    } finally { act(() => tree.unmount()); }
  });

  it("highlights only the hovered file action and names it after a delay", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const child = {};
    const doc = Object.assign(new EventTarget(), { defaultView: new EventTarget(), elementFromPoint: () => child });
    const node = Object.assign(new EventTarget(), { ownerDocument: doc, contains: (target: unknown) => target === node || target === child });
    const tokens = buildThemeTokens(colors);
    let tree!: Tree;
    act(() => { tree = TestRenderer.create(<PathContext.Provider value={{ roots: [], mode: "relative", reveal() {} }}>
      <MarkdownView codexDirectives text={a} tokens={tokens} variant="document" />
    </PathContext.Provider>, { createNodeMock: () => node }); });
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      act(() => { node.dispatchEvent(Object.assign(new Event("pointerenter"), { pointerType: "mouse", clientX: 10, clientY: 10 })); });
      const action = (label: string) => tree.root.find((item) => typeof item.type === "string" && item.props.accessibilityLabel === label && item.props.accessibilityRole === "button");
      const fill = (label: string) => action(label).find((item) =>
        typeof item.type === "string" && item.props.testID === "toolbar-icon-fill").props.style.backgroundColor;
      const color = (label: string) => action(label).find((item) => String(item.type) === "Icon").props.color;
      const labels = ["Open", "Open folder", "Copy path"];
      const texts = () => tree.root.findAll((item) => (item.type as unknown) === "Text").map((item) => item.children.join(""));
      vi.useFakeTimers();
      for (const label of labels) {
        expect(fill(label)).toBe("transparent");
        expect(color(label)).toBe(tokens.foregroundMuted);
        act(() => { action(label).props.onHoverIn(); });
        expect(fill(label)).not.toBe("transparent");
        expect(color(label)).toBe(tokens.foreground);
        for (const other of labels.filter((entry) => entry !== label)) expect(fill(other)).toBe("transparent");
        expect(texts()).not.toContain(label);
        act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
        expect(texts()).toContain(label);
        act(() => { action(label).props.onHoverOut(); });
        expect(fill(label)).toBe("transparent");
        expect(color(label)).toBe(tokens.foregroundMuted);
        expect(texts()).not.toContain(label);
      }
    } finally { vi.useRealTimers(); act(() => tree.unmount()); }
  });

  it("marks a file that is no longer there", async () => {
    const tree = render(':codex-file-citation{path="/repo/out/gone.pdf" purpose="output"}');
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(JSON.stringify(tree.toJSON())).toContain("No longer at this path");
    } finally { act(() => tree.unmount()); }
  });

  it("shortens the daemon home directory with ~ in output file folders and review paths", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tree = render([
      ':codex-file-citation{path="/Users/me/workspace/output/gone.pdf" purpose="output"}',
      '::code-comment{title="[P1] Fix path" body="Check home" file="/Users/me/workspace/src/app.ts" start=10 priority=1}',
    ].join("\n\n"));
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
      const texts = tree.root.findAll((node) => String(node.type) === "Text")
        .flatMap((node) => node.children.filter((child): child is string => typeof child === "string"))
        .join("\n");
      expect(texts).toContain("~/workspace/output");
      expect(texts).toContain("~/workspace/src/app.ts");
      expect(texts).not.toContain("/Users/me/workspace/output");
      expect(texts).not.toContain("/Users/me/workspace/src/app.ts");
    } finally { act(() => tree.unmount()); }
  });

  it("shows a web address by its file name and host", () => {
    const tree = render(':codex-file-citation{path="https://example.com/files/report.pdf" purpose="output"}');
    try {
      const json = JSON.stringify(tree.toJSON());
      expect(json).toContain("report.pdf");
      expect(json).not.toContain(":codex-file-citation");
    } finally { act(() => tree.unmount()); }
  });

  it("names kinds and sizes", () => {
    expect(fileKind("a.PDF").en).toBe("PDF document");
    expect(fileKind("deck.pptx").en).toBe("Presentation");
    expect(fileKind("notes.md").en).toBe("Text");
    expect(fileKind("blob.bin").en).toBe("BIN file");
    expect(fileKind("thing", "workbook").en).toBe("Spreadsheet");
    expect(fileSize(0)).toBe("0 B");
    expect(fileSize(512)).toBe("512 B");
    expect(fileSize(18 * 1024)).toBe("18 KB");
    expect(fileSize(2_516_582)).toBe("2.4 MB");
  });
});

describe("Codex follow-ups and created threads", () => {
  const list = '- :codex-followup[Shorter version]{prompt="Make it shorter"}\n- :codex-followup[Export a PDF]{prompt="Export it as a PDF"}';

  it("fills the message box with the prompt on native", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    const appendText = vi.fn(() => true);
    const tree = render(list, (node) => <ChatComposerContext.Provider value={{ appendText }}>{node}</ChatComposerContext.Provider>);
    try {
      const chips = tree.root.findAll((node) => node.props.accessibilityRole === "button" && node.props.accessibilityHint === "Make it shorter" && typeof node.props.onPress === "function");
      expect(chips.length).toBeGreaterThan(0);
      act(() => chips[0]!.props.onPress());
      expect(appendText).toHaveBeenCalledWith("Make it shorter\n");
      expect(toastShow).toHaveBeenCalled();
      expect(JSON.stringify(tree.toJSON())).not.toContain(":codex-followup");
    } finally { act(() => tree.unmount()); }
  });

  it("notes a created thread in one line", () => {
    const tree = render('::created-thread{threadId="abc"}');
    try {
      expect(byId(tree, "codex-thread")).toHaveLength(1);
      expect(JSON.stringify(tree.toJSON())).not.toContain("::created-thread");
    } finally { act(() => tree.unmount()); }
  });
});

describe("Codex card layout", () => {
  it("centres the first line on each card's header or first row", () => {
    const tokens = buildThemeTokens(colors);
    const metrics = variantMetrics("document", tokens.typography.content.size);
    const layout = { metrics, ruleHeight: 1, monoLineHeight: 20 };
    expect(firstLineCenter(essay, layout)).toBe(WRITING_HEADER_HEIGHT / 2);
    expect(firstLineCenter(':codex-file-citation{path="/repo/a.pdf" purpose="output"}', layout)).toBe(fileRowFirstLineCenter(metrics.bodyLineHeight));
  });

  it("keeps a long reply with a writing block in one row", () => {
    const text = `${"Intro paragraph. ".repeat(600)}\n\n${essay}\n\n${"Tail paragraph. ".repeat(600)}`;
    expect(assistantRows(text, "complete")).toHaveLength(1);
  });
});
