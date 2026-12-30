import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Lexer } from "../../client/vendor/marked";
import { nativeProseSource, escapeProse, escapeStandaloneProse, groupNativeParagraphs, nativeBlockSource, nativeList } from "../../client/components/markdown/render/native-prose-source";

import { webLinkSites } from "../../client/components/markdown/render/native-prose-source";
const copy = vi.hoisted(() => vi.fn(async () => true));
const readText = vi.hoisted(() => vi.fn(async ({ path }: { path: string }) => ({ path, text: "file contents" as string | null, bytes: 13 as number | null, error: null as string | null, errorKind: undefined as "missing" | undefined })));
const openPath = vi.hoisted(() => vi.fn(async () => ({ error: null })));
const toastError = vi.hoisted(() => vi.fn());
const input = vi.hoisted(() => ({ hover: false }));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  useInputCapabilities: () => ({ hover: input.hover, touch: !input.hover, compact: false, native: !input.hover }),
}));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("../../client/ui/use-copy", () => ({ useCopy: () => ({ copy }) }));
const hostMarkdownControl = vi.hoisted(() => ({
  available: false,
  renders: 0,
  throwError: null as Error | null,
  onRender: null as (() => void) | null,
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const HostMarkdown = (props: { children: string }) => {
    hostMarkdownControl.renders += 1;
    hostMarkdownControl.onRender?.();
    if (hostMarkdownControl.throwError) throw hostMarkdownControl.throwError;
    return React.createElement("HostMarkdown", props);
  };
  return {
    Icon: (props: object) => React.createElement("Icon", props),
    ScrollView: rn.ScrollView,
    Modal: rn.View,
    TextInput: rn.TextInput,
    useToast: () => ({ error: toastError }),
    get Markdown() {
      return hostMarkdownControl.available ? HostMarkdown : undefined;
    },
  };
});
const openExternalUrl = vi.hoisted(() => vi.fn(async () => {}));
// The SDK keeps its RPC callback stable while context and contract are unchanged.
const emptyRpc = vi.hoisted(() => async () => null);
vi.mock("@getpaseo/plugin/client", () => ({ useWorkspaceLayout: () => ({ open: vi.fn() }), useSettings: () => ({ data: undefined }), useRpc: (rpc?: { name?: string }) => rpc?.name === "file.text" ? readText : rpc?.name === "file.reveal" ? openPath : emptyRpc, usePaseo: () => null, openExternalUrl }));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { MarkdownProse, resetNativeProseWarmupForTests } = await import("../../client/components/markdown/render/prose");
const { buildStyles, variantMetrics } = await import("../../client/components/markdown/render/styles");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { PathContext } = await import("../../client/ui/path-text");
const { Linking } = await import("react-native");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
afterEach(() => {
  os.__rnMockOS = undefined;
  input.hover = false;
  hostMarkdownControl.available = false;
  hostMarkdownControl.renders = 0;
  hostMarkdownControl.throwError = null;
  hostMarkdownControl.onRender = null;
  resetNativeProseWarmupForTests();
  vi.clearAllMocks();
});
const colors = { surface0: "#181818", surface1: "#222222", surface2: "#333333", border: "#444444",
  foreground: "#eeeeee", foregroundMuted: "#999999", accent: "#6688ff", accentForeground: "#ffffff",
  statusSuccess: "#00aa00", statusWarning: "#ffaa00", statusDanger: "#ff0000" };
const tokens = buildThemeTokens(colors);
const metrics = variantMetrics("document", 16);
const context = { tokens, metrics, styles: buildStyles(tokens, "document", metrics), variant: "document" as const, collapseCode: false };
it("reuses immutable native prose on remount without freezing favicon results", () => {
  const paragraph = Lexer.lexInline("Hello **there** and `src/main.ts`");
  const list = Lexer.lex("- one\n- two");
  expect(nativeProseSource(paragraph)).toBe(nativeProseSource(paragraph));
  expect(nativeBlockSource(list)).toBe(nativeBlockSource(list));
  const links = Lexer.lexInline("[example](https://example.org)");
  expect(webLinkSites(links)).toBe(webLinkSites(links));
  expect(nativeProseSource(links, () => null).markdown).not.toContain("icon.png");
  expect(nativeProseSource(links, () => "https://example.org/icon.png").markdown).toContain("icon.png");
});

const inline = (source: string) => Lexer.lexInline(source, { gfm: true });

describe("native prose source", () => {
  it("preserves inline formatting and CommonMark soft/hard breaks", () => {
    expect(nativeProseSource(inline("plain\n**bold** *italic* ~~gone~~ `value`  \nnext")).markdown)
      .toBe("plain **bold** _italic_ ~~gone~~ `value`\nnext");
  });
  it("escapes literal HTML, entities and block-looking text instead of reparsing it", () => {
    const source = nativeProseSource(inline("&lt;b&gt;literal&lt;/b&gt; &amp; &#35; title <b>x</b>"));
    expect(source.markdown).toBe("\\<b\\>literal\\</b\\> \\& \\# title \\<b\\>x\\</b\\>");
    expect(escapeProse("# heading\n- item\n```code\n[link](x)")).toBe("\\# heading\n\\- item\n\\`\\`\\`code\n\\[link\\]\\(x\\)");
    expect(escapeStandaloneProse("    indented()\n\ttabbed()\n  two")).toBe("\u00a0\u00a0\u00a0\u00a0indented\\(\\)\n\u00a0\u00a0\u00a0\u00a0tabbed\\(\\)\n  two");
  });
  it("retains backticks and boundary spaces in code spans", () => {
    expect(nativeProseSource([{ type: "codespan", raw: "", text: "`x`" }]).markdown).toBe("`` `x` ``");
    expect(nativeProseSource([{ type: "codespan", raw: "", text: " x " }]).markdown).toBe("`  x  `");
  });
  it("routes every link through our allowlist/path action and keeps remote images as labels", () => {
    const source = nativeProseSource(inline("[**docs**](https://example.com) `src/a.ts:42` [file](file:///tmp/a%20b.md) ![alt](https://example.com/a.png) [bad](javascript:alert)"));
    expect(source.links).toEqual([
      { kind: "url", target: "https://example.com" }, { kind: "path", target: "src/a.ts:42" },
      { kind: "file", target: "/tmp/a b.md", copyLabel: "file" }, { kind: "url", target: "https://example.com/a.png" },
      { kind: "url", target: "javascript:alert" },
    ]);
    expect(source.markdown).toContain("[**docs**](bc-prose://0)");
    expect(source.markdown).toContain("[**`src/a.ts:42`**](bc-prose://path/1)");
    expect(source.markdown).not.toContain("![");
  });
  it("puts a favicon before a web link only where the policy allows, and lists every web host", () => {
    const tokens = inline("[RRD-1](https://linear.app/x/issue/RRD-1) [gh](https://www.github.com/a) [mail](mailto:a@example.com) [file](file:///tmp/a.md)");
    const plain = nativeProseSource(tokens);
    expect(plain.markdown).not.toContain("favicon");
    expect(plain.hosts).toEqual(["https://linear.app", "https://www.github.com"]);
    const placed = nativeProseSource(tokens, (site) => site === "https://linear.app" ? "https://linear.app/favicon.ico" : null);
    expect(placed.markdown).toContain("\u2060![](https://linear.app/favicon.ico)\u00a0[**RRD\\-1**](bc-prose://0)");
    // Never an image inside a link: UIKit's text drag throws on a long press.
    expect(placed.markdown).not.toMatch(/\[[^\]]*!\[/);
    expect(placed.markdown).toContain("[**gh**](bc-prose://1)");
    expect(placed.links[0]).toEqual({ kind: "url", target: "https://linear.app/x/issue/RRD-1" });
    expect(nativeBlockSource(Lexer.lex("- [gh](https://github.com/a)"), (site) => `${site}/favicon.ico`).markdown)
      .toBe("- \u2060![](https://github.com/favicon.ico)\u00a0[**gh**](bc-prose://0)");
  });
  it("uses a linked image as a label, keeping only the outer action", () => {
    const source = nativeProseSource(inline("[**![Play](poster.png)**](https://example.com/video.mp4)"));
    expect(source.links).toEqual([{ kind: "url", target: "https://example.com/video.mp4" }]);
    expect(source.markdown).toBe("[**Play**](bc-prose://0)");
  });
  it("bolds a link's label once, even when the label is already bold", () => {
    expect(nativeProseSource(inline("[**docs** and more](https://example.com)")).markdown)
      .toBe("[**docs and more**](bc-prose://0)");
    expect(nativeProseSource(inline("**see [docs](https://example.com)**")).markdown)
      .toBe("**see [docs](bc-prose://0)**");
  });
  it("links a CJK path code span like an ASCII one", () => {
    const path = "output/pdf/第4课冀中的地道战与园地四_词语整理_A4.pdf";
    const source = nativeProseSource(inline(`PDF 已放在 \`${path}\`。`));
    expect(source.links).toEqual([{ kind: "path", target: path }]);
    expect(source.markdown).toContain(`[**\`${path}\`**](bc-prose://path/0)`);
  });

  it("bolds an inline file path once and keeps ordinary code at its original weight", () => {
    const source = nativeProseSource(inline("`npm` `google/gemini-4-neon` `.worktrees/review` **`docs/guide.md`** `README.md`"));
    expect(source.markdown).toBe("`npm` `google/gemini-4-neon` [**`.worktrees/review`**](bc-prose://path/0) **[`docs/guide.md`](bc-prose://path/1)** [**`README.md`**](bc-prose://path/2)");
  });
  it("bounds paragraph grouping and leaves code fences, tables and local images separate", () => {
    const paragraphs = Array.from({ length: 9 }, (_, index) => `Paragraph ${index}\n\n`);
    expect(groupNativeParagraphs(paragraphs)).toEqual([paragraphs.slice(0, 8).join(""), paragraphs[8]]);
    for (const boundary of ["```txt\ncode\n```\n\n", "| a |\n| --- |\n| b |\n\n", "![image](file:///tmp/a.png)\n\n"]) {
      expect(groupNativeParagraphs([paragraphs[0]!, boundary, paragraphs[1]!])).toHaveLength(3);
    }
    expect(groupNativeParagraphs(["a".repeat(5000) + "\n\n", "b".repeat(5000)])).toHaveLength(2);
  });
  it("preserves ordered starts, nesting and link indices across grouped paragraphs", () => {
    const source = nativeBlockSource(Lexer.lex("3. [first](https://example.com)\n4. second\n   - nested\n\nAfter [last](https://example.org)", { gfm: true }));
    expect(source.markdown).toContain("3. [**first**](bc-prose://0)\n4. second");
    expect(source.markdown).toContain("   - nested");
    expect(source.markdown).toContain("After [**last**](bc-prose://1)");
  });
  it("retains the existing renderer for custom list markers, loose items and checkboxes", () => {
    for (const source of ["- outer\n  - inner", "- first\n\n- second", "- [x] done", "- item\n  ```txt\n  code\n  ```"]) {
      expect(nativeList(Lexer.lex(source, { gfm: true })[0]!)).toBe(false);
    }
  });
});

async function render(source: string, streaming = false) {
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownView, {
    text: source, tokens, variant: "document", streaming,
  })); });
  return renderer;
}
const native = (renderer: ReturnType<typeof TestRenderer.create>) => renderer.root.findAll((node) =>
  String(node.type) === "EnrichedMarkdownText" || String(node.type) === "EnrichedMarkdown");

describe("inline path theme color", () => {
  it.each(["web", "android"] as const)("highlights file paths in inline code on %s", async (platform) => {
    os.__rnMockOS = platform;
    const themed = buildThemeTokens({ ...colors, accent: "#20744a" }, undefined, { platform });
    const styles = buildStyles(themed, "document", metrics);
    const { StyleSheet } = await import("react-native");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownProse, {
      context: { ...context, tokens: themed, styles },
      tokens: inline("`git status` and **`docs/guide.md`** and `README.md`"),
    })); });
    try {
      const spans = renderer.root.findAll((node) => String(node.type) === "Text");
      const styleOf = (label: string) =>
        StyleSheet.flatten(spans.find((node) => node.props.children === label)!.props.style);
      expect(styleOf("docs/guide.md")).toMatchObject({ color: "#7dab94", fontFamily: themed.fontMono, fontWeight: "700" });
      expect(styleOf("README.md")).toMatchObject({ color: "#7dab94", fontFamily: themed.fontMono, fontWeight: "700" });
      expect(styleOf("git status")?.color).toBe(styles.codeSpan.color);
      expect(styleOf("git status")?.fontWeight).toBe(styles.codeSpan.fontWeight);
    } finally {
      await act(async () => renderer.unmount());
    }
  });
});

describe("iOS Markdown prose", () => {
  it("uses one selectable EnrichedMarkdown view across all inline runs, with existing reading styles", async () => {
    const renderer = await render("See **bold** and *italic* with `value`.");
    expect(native(renderer)).toHaveLength(1);
    expect(String(native(renderer)[0]!.type)).toBe("EnrichedMarkdown");
    expect(renderer.root.findAll((node) => String(node.type) === "EnrichedMarkdownText")).toHaveLength(0);
    expect(native(renderer)[0]!.props).toMatchObject({ selectable: true, enableLinkPreview: false,
      enableBlockContextMenu: false, streamingAnimation: false, allowTrailingMargin: false,
      markdownStyle: { paragraph: { color: "#d5d5d5", marginBottom: variantMetrics("document", tokens.typography.content.size).blockGap },
        strong: { fontWeight: "600" }, code: { fontFamily: tokens.fontMono } } });
    expect(renderer.root.findAll((node) => String(node.type) === "Text")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
  it("covers headings, lists and quotes without replacing the table's cell renderer", async () => {
    const renderer = await render("# Heading\n\n- list **body**\n\n> quoted body\n\n| col |\n| --- |\n| cell |");
    expect(native(renderer).map((node) => node.props.markdown)).toEqual(["Heading", "- list **body**", "quoted body"]);
    expect(native(renderer).map((node) => String(node.type))).toEqual(["EnrichedMarkdown", "EnrichedMarkdown", "EnrichedMarkdown"]);
    expect(renderer.root.findAll((node) => String(node.type) === "Text" && node.props.testID === "markdown-table-cell")).toHaveLength(2);
    await act(async () => renderer.unmount());
  });
  it("keeps paragraphs separate for block selection and reuses finished native views on a settled update", async () => {
    const finished = Array.from({ length: 8 }, (_, index) => `Finished **paragraph ${index}**.\n\n`).join("");
    const renderer = await render(finished + "Tail");
    expect(native(renderer)).toHaveLength(9);
    const first = native(renderer)[0]!.props;
    await act(async () => renderer.update(React.createElement(MarkdownView, {
      text: finished + "Tail grows", tokens, variant: "document",
    })));
    expect(native(renderer)[0]!.props).toBe(first);
    expect(native(renderer)[8]!.props.markdown).toBe("Tail grows");
    await act(async () => renderer.unmount());
  });
  it("draws a streaming reply as plain text and moves it to native views once it settles", async () => {
    const source = "First **paragraph**.\n\n# Heading\n\n- item\n\nTail";
    const renderer = await render(source, true);
    expect(native(renderer)).toHaveLength(0);
    expect(renderer.root.findAll((node) => String(node.type) === "Text").length).toBeGreaterThan(0);
    await act(async () => renderer.update(React.createElement(MarkdownView, { text: source, tokens, variant: "document" })));
    expect(native(renderer).map((node) => node.props.markdown)).toEqual(["First **paragraph**\\.", "Heading", "- item", "Tail"]);
    await act(async () => renderer.unmount());
  });
  for (const variant of ["document", "compact", "terminal"] as const) it(`${variant}: streamed groups match fresh renders across block boundaries`, async () => {
    const source = "First **paragraph**.\n\nSecond *paragraph*.\n\n# Heading\n\n- first\n- second\n\n> quote\n>\n> next\n\n| col |\n| --- |\n| cell |\n\n```txt\ncode\n```\n\nLast paragraph.";
    const view = (text: string, streaming: boolean) => React.createElement(MarkdownView, { text, tokens, variant, streaming });
    let streamed!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { streamed = TestRenderer.create(view("", true)); });
    for (let end = 5; end < source.length + 5; end += 5) {
      const prefix = source.slice(0, end);
      let fresh!: ReturnType<typeof TestRenderer.create>;
      await act(async () => { streamed.update(view(prefix, true)); fresh = TestRenderer.create(view(prefix, true)); });
      expect(JSON.stringify(streamed.toJSON()), `prefix ${end}`).toBe(JSON.stringify(fresh.toJSON()));
      await act(async () => fresh.unmount());
    }
    let complete!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { streamed.update(view(source, false)); complete = TestRenderer.create(view(source, false)); });
    expect(JSON.stringify(streamed.toJSON())).toBe(JSON.stringify(complete.toJSON()));
    await act(async () => { streamed.unmount(); complete.unmount(); });
  });
  it("copies the displayed path and line number on touch and refuses unsafe URL schemes", async () => {
    const open = vi.spyOn(Linking, "openURL");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project" } },
      React.createElement(MarkdownProse, { context, style: context.styles.paragraph,
        tokens: inline("`src/a.ts:42` [bad](javascript:alert) [docs](https://example.com)") })));
    });
    const props = native(renderer)[0]!.props;
    expect(props.markdownStyle.linkVariants).toEqual([
      expect.objectContaining({ pattern: "^bc-prose://path/", color: tokens.codePath }),
    ]);
    expect(props.markdown).toContain("[**`src/a.ts:42`**](bc-prose://path/0)");
    const press = props.onLinkPress;
    await act(async () => { press({ nativeEvent: { url: "bc-prose://path/0" } }); });
    expect(copy).toHaveBeenCalledWith("src/a.ts:42", { feedback: "toast" });
    press({ nativeEvent: { url: "bc-prose://1" } });
    expect(open).not.toHaveBeenCalled();
    press({ nativeEvent: { url: "bc-prose://2" } });
    expect(open).toHaveBeenCalledWith("https://example.com");
    press({ nativeEvent: { url: "bc-prose://999" } });
    expect(open).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
  it("delegates paseo: deep links on iOS native prose to openExternalUrl without calling Linking.openURL", async () => {
    const open = vi.spyOn(Linking, "openURL");
    const url = "paseo://h/example-host/agent/example-agent";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownProse, {
      context, style: context.styles.paragraph, tokens: inline(`[Open agent](${url})`),
    })); });
    try {
      const props = native(renderer)[0]!.props;
      expect(props.markdown).toContain("[**Open agent**](bc-prose://0)");
      props.onLinkPress({ nativeEvent: { url: "bc-prose://0" } });
      expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(url);
      expect(open).not.toHaveBeenCalled();
    } finally {
      await act(async () => renderer.unmount());
    }
  });
  it("adds a link's favicon only once it is known to load, and never underlines", async () => {
    const { Image } = await import("react-native");
    const prefetch = vi.spyOn(Image as unknown as { prefetch(uri: string): Promise<boolean> }, "prefetch")
      .mockImplementation(async (uri) => uri === "https://loads.example.com/favicon.ico");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownProse, { context, style: context.styles.paragraph,
      tokens: inline("[a](https://loads.example.com/a) and [b](https://fails.example.com/b)") }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(prefetch).toHaveBeenCalledWith("https://loads.example.com/favicon.ico");
    expect(prefetch).toHaveBeenCalledWith("https://fails.example.com/favicon.ico");
    const props = native(renderer)[0]!.props;
    expect(props.markdown).toBe("\u2060![](https://loads.example.com/favicon.ico)\u00a0[**a**](bc-prose://0) and [**b**](bc-prose://1)");
    expect(props.markdownStyle.link).toMatchObject({ underline: false, color: tokens.link });
    expect(props.markdownStyle.inlineImage).toEqual({ size: 14 });
    expect(props.markdownStyle.image).toMatchObject({ borderRadius: 7 });
    await act(async () => renderer.unmount());
  });
  it("copies the label of a local Markdown link with spaces in the destination", async () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project" } },
      React.createElement(MarkdownProse, { context, tokens: inline("[preview](<docs/Better Paseo Icon.html>)") })));
    });
    await act(async () => native(renderer)[0]!.props.onLinkPress({ nativeEvent: { url: "bc-prose://0" } }));
    expect(copy).toHaveBeenCalledWith("preview", { feedback: "toast" });
    await act(async () => renderer.unmount());
  });
  it("copies a web link on a hold on Android and opens it on a tap", async () => {
    os.__rnMockOS = "android";
    const open = vi.spyOn(Linking, "openURL");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownProse,
      { context, tokens: inline("[docs](https://example.com)") }));
    });
    const link = renderer.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.onPress)[0]!;
    await act(async () => link.props.onLongPress());
    expect(copy).toHaveBeenCalledWith("https://example.com", expect.objectContaining({ label: "Copy link" }));
    expect(open).not.toHaveBeenCalled();
    link.props.onPress();
    expect(open).toHaveBeenCalledWith("https://example.com");
    await act(async () => renderer.unmount());
  });
  it("leaves a hold on a web link to the browser on desktop", async () => {
    os.__rnMockOS = "web";
    input.hover = true;
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownProse,
      { context, tokens: inline("[docs](https://example.com)") }));
    });
    const link = renderer.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.onPress)[0]!;
    expect(link.props.onLongPress).toBeUndefined();
    await act(async () => renderer.unmount());
  });
  it("copies a web link on a hold on iOS native prose and opens it on a tap", async () => {
    const open = vi.spyOn(Linking, "openURL");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownProse,
      { context, style: context.styles.paragraph, tokens: inline("[docs](https://example.com)") }));
    });
    const props = native(renderer)[0]!.props;
    // With the preview off the native view reports a hold and shows no menu of its own.
    expect(props.enableLinkPreview).toBe(false);
    await act(async () => props.onLinkLongPress({ nativeEvent: { url: "bc-prose://0" } }));
    expect(copy).toHaveBeenCalledExactlyOnceWith("https://example.com", { feedback: "toast", label: "Copy link" });
    expect(open).not.toHaveBeenCalled();
    await act(async () => props.onLinkLongPress({ nativeEvent: { url: "bc-prose://999" } }));
    expect(copy).toHaveBeenCalledTimes(1);
    props.onLinkPress({ nativeEvent: { url: "bc-prose://0" } });
    expect(open).toHaveBeenCalledWith("https://example.com");
    await act(async () => renderer.unmount());
  });
  it("copies a held web link beside a path on iOS native prose and leaves a held path alone", async () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project" } },
      React.createElement(MarkdownProse, { context, style: context.styles.paragraph,
        tokens: inline("`src/a.ts:42` [docs](https://example.com)") })));
    });
    const props = native(renderer)[0]!.props;
    await act(async () => props.onLinkLongPress({ nativeEvent: { url: "bc-prose://1" } }));
    expect(copy).toHaveBeenCalledExactlyOnceWith("https://example.com", { feedback: "toast", label: "Copy link" });
    await act(async () => props.onLinkLongPress({ nativeEvent: { url: "bc-prose://path/0" } }));
    expect(copy).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
  it("opens a text file link in the details panel on a phone instead of copying it", async () => {
    const { updateEnhancerPreferences, resetEnhancerPreferences } = await import("../../client/preferences");
    const { BlockPlacementContext } = await import("../../client/details/contracts");
    const { detailsApi, readDetails } = await import("../../client/details/details-store");
    os.__rnMockOS = "ios";
    updateEnhancerPreferences({ blockDetails: true });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project" } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "ios-file", at: 1, kind: "activity" } },
        React.createElement(MarkdownProse, { context, tokens: inline("[plan](notes/plan.md) [shot](shot.pdf) `claude-code/settings.json:3`") }))));
    });
    await act(async () => native(renderer)[0]!.props.onLinkPress({ nativeEvent: { url: "bc-prose://0" } }));
    expect(readDetails("ios-file").openId).toBe("ios-file:file:/project/notes/plan.md");
    expect(copy).not.toHaveBeenCalled();
    // A path in inline code opens the same way, without its line number.
    await act(async () => native(renderer)[0]!.props.onLinkPress({ nativeEvent: { url: "bc-prose://path/2" } }));
    expect(readDetails("ios-file").openId).toBe("ios-file:file:/project/claude-code/settings.json");
    expect(copy).not.toHaveBeenCalled();
    await act(async () => native(renderer)[0]!.props.onLinkPress({ nativeEvent: { url: "bc-prose://1" } }));
    expect(copy).toHaveBeenCalledWith("shot", { feedback: "toast" });
    await act(async () => renderer.unmount());
    detailsApi.close("ios-file");
    resetEnhancerPreferences();
  });
  it("copies a missing inline code path on a phone without opening the details drawer", async () => {
    const { updateEnhancerPreferences, resetEnhancerPreferences } = await import("../../client/preferences");
    const { BlockPlacementContext } = await import("../../client/details/contracts");
    const { detailsApi, readDetails } = await import("../../client/details/details-store");
    const { resetTextFiles } = await import("../../client/details/text-file-store");
    os.__rnMockOS = "ios";
    updateEnhancerPreferences({ blockDetails: true, language: "zh" });
    const path = "/project/claude-code/settings.json";
    let finish!: (reply: Awaited<ReturnType<typeof readText>>) => void;
    readText.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const agentId = "ios-missing-file";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      act(() => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
        { value: { roots: [], mode: "relative", cwd: "/project" } },
        React.createElement(BlockPlacementContext.Provider, { value: { agentId, at: 1, kind: "activity" } },
          React.createElement(MarkdownProse, { context, tokens: inline("打开 `claude-code/settings.json`") }))));
      });
      act(() => native(renderer)[0]!.props.onLinkPress({ nativeEvent: { url: "bc-prose://path/0" } }));
      expect(readText).toHaveBeenCalledExactlyOnceWith({ cwd: "/project", path });
      expect(readDetails(agentId).openId).toBeNull();
      await act(async () => finish({ path, text: null, bytes: null, error: "ENOENT", errorKind: "missing" }));
      expect(readDetails(agentId).openId).toBeNull();
      expect(copy).toHaveBeenCalledExactlyOnceWith("claude-code/settings.json", { feedback: "toast" });
      expect(toastError).not.toHaveBeenCalled();
    } finally {
      act(() => renderer?.unmount());
      detailsApi.close(agentId);
      resetTextFiles();
      resetEnhancerPreferences();
    }
  });

  it.each(["ios", "android"])("copies the displayed hidden directory, line reference and link label on %s", async (platform) => {
    os.__rnMockOS = platform;
    const source = "`.worktrees/review` `src/a.ts:42` [Test report](reports/result.pdf)";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project" } },
      React.createElement(MarkdownProse, { context, tokens: inline(source) })));
    });
    try {
      const links = renderer.root.findAll((node) => String(node.type) === "Text" && node.props.accessibilityRole === "link");
      for (const [index, label] of [".worktrees/review", "src/a.ts:42", "Test report"].entries()) {
        await act(async () => platform === "ios"
          ? native(renderer)[0]!.props.onLinkPress({ nativeEvent: { url: `bc-prose://${index < 2 ? "path/" : ""}${index}` } })
          : links[index]!.props.onPress());
        expect(copy).toHaveBeenNthCalledWith(index + 1, label, { feedback: "toast" });
      }
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("copies the pressed code verbatim when the daemon cannot reveal it", async () => {
    const { revealWithSetting } = await import("../../client/i18n/file-open-error");
    os.__rnMockOS = "web";
    input.hover = true;
    const open = vi.fn(async () => ({ error: "No such file or folder", errorKind: "missing" as const }));
    const reveal = (path: string, onMissing?: () => void) =>
      revealWithSetting(open, { show: vi.fn(), error: toastError }, "/project", path, onMissing);
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project", reveal } },
      React.createElement(MarkdownProse, { context, tokens: inline("`.worktrees/missing`") })));
    });
    const link = renderer.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.onPress)[0]!;
    await act(async () => link.props.onPress());
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "/project/.worktrees/missing" }));
    expect(copy).toHaveBeenCalledExactlyOnceWith(".worktrees/missing", { feedback: "toast" });
    expect(toastError).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("opens the complete local Markdown destination on desktop", async () => {
    os.__rnMockOS = "web";
    input.hover = true;
    const reveal = vi.fn();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "relative", cwd: "/project", reveal } },
      React.createElement(MarkdownProse, { context, tokens: inline("[preview](</tmp/Better Paseo Icon.html>)") })));
    });
    const link = renderer.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.onPress)[0]!;
    await act(async () => link.props.onPress());
    expect(openPath).toHaveBeenCalledWith({ cwd: "/project", path: "/tmp/Better Paseo Icon.html", browser: true });
    expect(reveal).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
  for (const platform of ["web", "android"]) it(`keeps ${platform} on the existing inline renderer`, async () => {
    os.__rnMockOS = platform;
    const renderer = await render("See **bold**.");
    expect(native(renderer)).toHaveLength(0);
    expect(renderer.root.findAll((node) => String(node.type) === "Text").length).toBeGreaterThan(1);
    await act(async () => renderer.unmount());
  });
  for (const platform of ["web", "android"]) it(`keeps ${platform} finished blocks as drawn when a streamed reply settles`, async () => {
    os.__rnMockOS = platform;
    const source = "First **paragraph**.\n\nTail";
    const renderer = await render(source, true);
    const first = renderer.root.findAll((node) => String(node.type) === "Text")[0]!.props;
    await act(async () => renderer.update(React.createElement(MarkdownView, { text: source, tokens, variant: "document" })));
    expect(native(renderer)).toHaveLength(0);
    expect(renderer.root.findAll((node) => String(node.type) === "Text")[0]!.props).toBe(first);
    await act(async () => renderer.unmount());
  });
});

describe("iOS EnrichedMarkdown warm-up and boundary fallback", () => {
  it("falls back before warm-up, warms host Markdown once, and then switches to EnrichedMarkdown", async () => {
    os.__rnMockOS = "ios";
    hostMarkdownControl.available = true;
    let viewConfigRegistered = false;
    const events: string[] = [];
    hostMarkdownControl.onRender = () => {
      viewConfigRegistered = true;
      events.push("warmup");
    };
    const GuardedEnrichedMarkdown = (props: Record<string, unknown>) => {
      if (!viewConfigRegistered) {
        throw new Error("View config getter callback for component `EnrichedMarkdown` must be a function (received `undefined`).");
      }
      events.push("native");
      return React.createElement("EnrichedMarkdown", props);
    };
    resetNativeProseWarmupForTests(GuardedEnrichedMarkdown);

    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(MarkdownView, { text: "First **paragraph**.\n\nSecond paragraph.", tokens, variant: "document" }));
    });

    expect(hostMarkdownControl.renders).toBe(1);
    expect(events[0]).toBe("warmup");
    expect(events).toContain("native");
    expect(native(renderer)).toHaveLength(2);
    expect(renderer.root.findAll((node) => String(node.type) === "HostMarkdown")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("catches a missing EnrichedMarkdown view config and degrades to ProseText instead of crashing", async () => {
    os.__rnMockOS = "ios";
    hostMarkdownControl.available = false;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const MissingEnrichedMarkdown = () => {
      throw new Error("View config getter callback for component `EnrichedMarkdown` must be a function (received `undefined`).");
    };
    resetNativeProseWarmupForTests(MissingEnrichedMarkdown);

    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(MarkdownProse, {
          context,
          style: context.styles.paragraph,
          tokens: inline("Fallback **copy**"),
        }));
      });
      expect(native(renderer)).toHaveLength(0);
      expect(JSON.stringify(renderer.toJSON())).toContain("Fallback ");
      expect(JSON.stringify(renderer.toJSON())).toContain("copy");
    } finally {
      await act(async () => renderer?.unmount());
      consoleError.mockRestore();
    }
  });

  it("stays on ProseText fallback when host Markdown warm-up throws", async () => {
    os.__rnMockOS = "ios";
    hostMarkdownControl.available = true;
    hostMarkdownControl.throwError = new Error("host markdown exploded");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const ForbiddenEnrichedMarkdown = () => {
      throw new Error("should not mount EnrichedMarkdown after failed warmup");
    };
    resetNativeProseWarmupForTests(ForbiddenEnrichedMarkdown);

    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(MarkdownProse, {
          context,
          style: context.styles.paragraph,
          tokens: inline("Still readable"),
        }));
      });
      expect(hostMarkdownControl.renders).toBeGreaterThan(0);
      const rendersAfterFail = hostMarkdownControl.renders;
      expect(native(renderer)).toHaveLength(0);
      expect(JSON.stringify(renderer.toJSON())).toContain("Still readable");
      // Subsequent mounts must not retry a failed warm-up.
      let second!: ReturnType<typeof TestRenderer.create>;
      await act(async () => {
        second = TestRenderer.create(React.createElement(MarkdownProse, {
          context,
          style: context.styles.paragraph,
          tokens: inline("Second block"),
        }));
      });
      expect(hostMarkdownControl.renders).toBe(rendersAfterFail);
      expect(native(second)).toHaveLength(0);
      await act(async () => second.unmount());
    } finally {
      await act(async () => renderer?.unmount());
      consoleError.mockRestore();
    }
  });

  it("keeps line-clamped prose on ProseText instead of EnrichedMarkdown", async () => {
    os.__rnMockOS = "ios";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(MarkdownProse, {
        context,
        style: context.styles.paragraph,
        numberOfLines: 2,
        tokens: inline("Clamped **heading**"),
      }));
    });
    expect(native(renderer)).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).toContain("Clamped ");
    await act(async () => renderer.unmount());
  });
});


describe("search decoration in Markdown", () => {
  it.each(["ios", "android", "web"])("decorates prose, inline code and fenced code on %s without changing the source", async (platform) => {
    os.__rnMockOS = platform;
    const { highlightText } = await import("../../client/tasks/cards/search-highlight");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    const source = "# Schedule heading\n\n**Schedule** and `scheduler`\n\n```ts\nconst scheduler = true;\n```";
    await act(async () => { renderer = TestRenderer.create(React.createElement(MarkdownView, { text: source, tokens, variant: "compact", renderText: (text: string) => highlightText(text, "sche", false) })); });
    const marks = renderer.root.findAll((node) => typeof node.type === "string" && (node.type === "mark" || node.props.style?.backgroundColor === "#FBE7A1"));
    expect(marks.length).toBeGreaterThanOrEqual(4);
    expect(native(renderer)).toHaveLength(0);
    if (platform === "ios") expect(marks.some((node) => node.children.includes("Sche"))).toBe(true);
    await act(async () => renderer.update(React.createElement(MarkdownView, { text: source, tokens, variant: "compact" })));
    expect(renderer.root.findAll((node) => String(node.type) === "mark")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
