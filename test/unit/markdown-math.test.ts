import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const host = vi.hoisted(() => ({ mounts: vi.fn(), unmounts: vi.fn(), renders: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  function HostMarkdown(props: { children: string }) {
    host.renders(props.children);
    React.useEffect(() => {
      host.mounts(props.children);
      return () => { host.unmounts(); };
    }, []);
    return React.createElement("HostMarkdown", props);
  }
  return {
    Icon: (props: object) => React.createElement("Icon", props),
    Markdown: HostMarkdown,
    Modal: rn.Modal,
    ScrollView: rn.ScrollView,
    TextInput: rn.TextInput,
    copyText: () => Promise.resolve(true),
    useToast: () => ({ show() {}, error() {}, success() {} }),
  };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null),
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));

import { MarkdownView, type MarkdownViewProps } from "../../client/components/markdown/markdown-view";
import { createBlockCache, splitBlocks } from "../../client/components/markdown/blocks";
import { hasProseMath, hasUnclosedBracketMath, tokenHasRenderableMath } from "../../client/components/markdown/math";
import { replyBlockCopy } from "../../client/components/reply-block-menu";
import { blockSelectionText } from "../../client/components/markdown/render/block-selection";
import { lexBlock } from "../../client/components/markdown/lex";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { resetEnhancerPreferences } from "../../client/preferences";
import { assistantRows } from "../../client/assistant-transform";
import { resetFaviconCache } from "../../client/components/favicon-cache";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const platform = globalThis as { __rnMockOS?: string };
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});

let renderer: ReturnType<typeof TestRenderer.create>;
const view = (text: string, props: Partial<MarkdownViewProps> = {}) =>
  React.createElement(MarkdownView, { text, tokens, variant: "document", ...props });
const render = (text: string, props: Partial<MarkdownViewProps> = {}) => {
  act(() => { renderer = TestRenderer.create(view(text, props)); });
};
const hostMarkdowns = () => renderer.root.findAll((node) => String(node.type) === "HostMarkdown");
const nativeProse = () => renderer.root.findAll((node) => ["EnrichedMarkdown", "EnrichedMarkdownText"].includes(String(node.type)));
const links = () => renderer.root.findAll((node) => node.props.accessibilityRole === "link");

const FOURIER_DISPLAY = String.raw`\[ X(f)=\int_{-\infty}^{\infty} x(t)e^{-i2\pi ft}\,\mathrm{d}t \]`;
const FOURIER_INLINE = String.raw`其中 \(x(t)\) 是时域信号，\(X(f)\) 是频域表示。`;

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
    await Promise.resolve();
  });
  vi.clearAllMocks();
  delete platform.__rnMockOS;
  resetEnhancerPreferences();
  resetFaviconCache();
});

describe("math detection guards", () => {
  it.each([
    FOURIER_DISPLAY,
    FOURIER_INLINE,
    "$$\nE = mc^2\n$$",
    "Inline $x^2 + y^2 = z^2$ formula.",
    "```math\n\\int_0^1 x\\,dx = \\frac{1}{2}\n```",
    "~~~math\na^2 + b^2 = c^2\n~~~",
    "Inline $1 + 2 = 3$ arithmetic.",
  ])("detects renderable math: %s", (source) => {
    expect(lexBlock(source).some(tokenHasRenderableMath)).toBe(true);
  });

  it.each([
    "Costs $5 and $10.",
    "Costs $5 and 10$",
    "From $100/mo to $200/mo",
    "Total: $5 ($)",
    "Set $PATH and $HOME",
    "Use $PATH with /^foo$/",
    "Price is US$5 or CA$10",
    "Costs $50k or $10M today",
    "Escaped \\$x\\$",
    "See citation \\[1, 2\\]",
    "Use `$x$` and ``$$y$$`` and `\\(z\\)`",
    "```latex\n\\documentclass{article}\n$x = 1$\n```",
    "```tex\n\\[x + y\\]\n```",
    "```sh\necho $HOME\necho $PATH\n```",
    "    export PATH=\"$HOME/bin:$PATH\"\n    echo $$x^2$$",
    "```math\n   \n```",
  ])("keeps literal non-math untouched: %s", (source) => {
    expect(lexBlock(source).some(tokenHasRenderableMath)).toBe(false);
  });

  it("tracks unclosed bracket math in prose without false positives in inline code or citations", () => {
    expect(hasProseMath(FOURIER_DISPLAY)).toBe(true);
    expect(hasProseMath("Costs $5 and $10.")).toBe(false);
    expect(hasUnclosedBracketMath("\\[\na = 1\n\n")).toBe(true);
    expect(hasUnclosedBracketMath("\\[\na = 1\n\nb = 2\n\\]\n\n")).toBe(false);
    expect(hasUnclosedBracketMath("Citation \\[1, 2\\]\n\n")).toBe(false);
    expect(hasUnclosedBracketMath("`\\[`\n\n")).toBe(false);
  });
});

describe("splitBlocks with display math", () => {
  it("keeps multiline bracket display math in a single block across blank lines", () => {
    const doc = "Intro\n\n\\[\na = 1\n\nb = 2\n\\]\n\nOutro";
    expect(splitBlocks(doc)).toEqual(["Intro\n\n", "\\[\na = 1\n\nb = 2\n\\]\n\n", "Outro"]);
  });

  it("matches full split incrementally while streaming multiline bracket math", () => {
    const doc = "Before\n\n\\[\nX(f) =\n\n\\int x(t)\\,dt\n\\]\n\nAfter paragraph.";
    const cache = createBlockCache();
    for (let end = 1; end <= doc.length; end += 1) {
      const prefix = doc.slice(0, end);
      expect(splitBlocks(prefix, cache)).toEqual(splitBlocks(prefix));
    }
  });

  it("does not swallow following blocks when a completed reply has an unclosed bracket opener", () => {
    const source = "\\[ x^2\n\n## Normal heading\n\nSome prose.\n\n- List item";
    expect(splitBlocks(source)).toEqual([
      "\\[ x^2\n\n",
      "## Normal heading\n\n",
      "Some prose.\n\n",
      "- List item",
    ]);
  });

  it("does not merge an unclosed bracket opener into a following code fence", () => {
    const source = "\\[ a + b\n\n```txt\n\\]\n```\n\nAfter";
    expect(splitBlocks(source)).toEqual(["\\[ a + b\n\n", "```txt\n\\]\n```\n\n", "After"]);
  });

  it("waits for closing bracket while streaming multiline math and merges once closed", () => {
    const doc = "Before\n\n\\[\na = 1\n\nb = 2\n\\]\n\nAfter";
    const cache = createBlockCache();
    const openPrefix = "Before\n\n\\[\na = 1\n\nb = 2";
    const openBlocks = splitBlocks(openPrefix, cache);
    expect(openBlocks).toEqual(splitBlocks(openPrefix));
    const closedBlocks = splitBlocks(doc, cache);
    expect(closedBlocks).toEqual(["Before\n\n", "\\[\na = 1\n\nb = 2\n\\]\n\n", "After"]);
  });
});

describe("host LaTeX math delegation", () => {
  it.each(["web", "ios", "android"])("delegates only math-bearing blocks to host Markdown on %s", async (os) => {
    platform.__rnMockOS = os;
    const reply = [
      "# 傅里叶变换",
      "",
      FOURIER_DISPLAY,
      "",
      FOURIER_INLINE,
      "",
      "普通段落带有 [文档链接](https://example.com/docs) 和金额 $10 与 `$PATH`。",
      "",
      "```ts",
      "const cost = '$10';",
      "```",
    ].join("\n");
    await act(async () => {
      renderer = TestRenderer.create(view(reply));
      await Promise.resolve();
    });

    expect(hostMarkdowns().map((node) => node.props.children)).toEqual([
      FOURIER_DISPLAY,
      FOURIER_INLINE,
    ]);
    // Non-math paragraph keeps plugin rendering and its link behavior intact.
    if (os === "ios") {
      expect(nativeProse().length).toBeGreaterThanOrEqual(1);
    } else {
      expect(links().length).toBeGreaterThanOrEqual(1);
    }
  });
  it.each(["web", "ios", "android"])("delegates closed $$ display math and ```math fences on %s", (os) => {
    platform.__rnMockOS = os;
    const dollarBlock = "$$\nE = mc^2\n$$";
    const mathFence = "```math\n\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}\n```";
    render(`${dollarBlock}\n\n${mathFence}`);

    expect(hostMarkdowns().map((node) => node.props.children)).toEqual([
      dollarBlock,
      mathFence,
    ]);
  });

  it.each(["web", "ios", "android"])("renders multiline bracket display math with blank lines as one host Markdown block on %s", (os) => {
    platform.__rnMockOS = os;
    const multiline = "Multiline:\n\\[\na = 1\n\nb = 2\n\\]";
    render(`Intro.\n\n${multiline}\n\nOutro.`);
    expect(hostMarkdowns().map((node) => node.props.children)).toEqual([multiline]);
    expect(replyBlockCopy(multiline, false).text).toBe(multiline);
  });

  it("delegates single-dollar inline math, heading math, list math, quote math, and table math", () => {
    platform.__rnMockOS = "web";
    const doc = [
      "## Formula $E = mc^2$",
      "",
      "- Item with \\(a + b\\)",
      "- Plain item with $10",
      "",
      "> Quote with $x^2$",
      "",
      "| Expr | Note |",
      "| --- | --- |",
      "| $a + b$ | sum |",
    ].join("\n");
    render(doc);

    expect(hostMarkdowns().map((node) => node.props.children)).toEqual([
      "## Formula $E = mc^2$",
      "Item with \\(a + b\\)",
      "Quote with $x^2$",
      "| Expr | Note |\n| --- | --- |\n| $a + b$ | sum |",
    ]);
  });

  it("waits for closing delimiters while streaming and keeps completed math mounted", () => {
    platform.__rnMockOS = "web";
    const openBracket = String.raw`\[ X(f)=\int_{-\infty}^{\infty} x(t)e^{-i2\pi ft}\,\mathrm{d}t`;
    render(openBracket, { streaming: true });
    expect(hostMarkdowns()).toHaveLength(0);

    act(() => renderer.update(view(FOURIER_DISPLAY, { streaming: true })));
    expect(hostMarkdowns()).toHaveLength(1);
    expect(hostMarkdowns()[0]!.props.children).toBe(FOURIER_DISPLAY);
    const mounted = hostMarkdowns()[0];

    act(() => renderer.update(view(`${FOURIER_DISPLAY}\n\nFollowing paragraph.`, { streaming: true })));
    act(() => renderer.update(view(`${FOURIER_DISPLAY}\n\nFollowing paragraph.`, { streaming: false })));
    expect(hostMarkdowns()[0]).toBe(mounted);
    expect(host.mounts).toHaveBeenCalledTimes(1);
    expect(host.unmounts).not.toHaveBeenCalled();
  });

  it("waits for closing $$ and closing ```math fence while streaming", () => {
    platform.__rnMockOS = "web";
    act(() => { renderer = TestRenderer.create(view("$$\nE = mc^2", { streaming: true })); });
    expect(hostMarkdowns()).toHaveLength(0);
    act(() => renderer.update(view("$$\nE = mc^2\n$$", { streaming: true })));
    expect(hostMarkdowns()).toHaveLength(1);
    expect(hostMarkdowns()[0]!.props.children).toBe("$$\nE = mc^2\n$$");
    act(() => renderer.unmount());

    act(() => { renderer = TestRenderer.create(view("```math\na + b", { streaming: true })); });
    expect(hostMarkdowns()).toHaveLength(0);
    act(() => renderer.update(view("```math\na + b\n```", { streaming: true })));
    expect(hostMarkdowns()).toHaveLength(1);
    expect(hostMarkdowns()[0]!.props.children).toBe("```math\na + b\n```");
  });
  it("keeps currency, shell variables, citations, and code blocks off host Markdown", () => {
    platform.__rnMockOS = "web";
    const doc = [
      "Costs $5 and $10, or $100/mo.",
      "",
      "Export $PATH and $HOME, cite \\[1, 2\\], inline `$x$` and `\\(y\\)`.",
      "",
      "```latex",
      "\\[ E = mc^2 \\]",
      "```",
    ].join("\n");
    render(doc);
    expect(hostMarkdowns()).toHaveLength(0);
  });

  it("preserves raw TeX source when copying math blocks and leaves plain prose copy intact", () => {
    expect(replyBlockCopy(FOURIER_DISPLAY, false).text).toBe(FOURIER_DISPLAY);
    expect(replyBlockCopy(FOURIER_INLINE, false).text).toBe(FOURIER_INLINE);
    expect(replyBlockCopy("$$\nE = mc^2\n$$", false).text).toBe("$$\nE = mc^2\n$$");
    expect(blockSelectionText(lexBlock("**Bold** and [docs](https://example.com)"))).toBe("Bold and docs");
  });

  it("keeps custom text decoration (search highlight) in charge of math blocks", () => {
    platform.__rnMockOS = "web";
    render(`${FOURIER_DISPLAY}\n\n${FOURIER_INLINE}`, { renderText: (text) => text });
    expect(hostMarkdowns()).toHaveLength(0);
  });

  it("preserves long history replies split into virtualized rows with math intact", () => {
    const filler = "Plain history paragraph with enough content to trigger row splitting.\n\n".repeat(260);
    const longReply = `${filler}${FOURIER_DISPLAY}\n\n${FOURIER_INLINE}\n\nFinal note with [link](https://example.com).`;
    const rows = assistantRows(longReply, "complete");
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.some((row) => row.data.text.trim() === FOURIER_DISPLAY)).toBe(true);
    expect(rows.some((row) => row.data.text.trim() === FOURIER_INLINE)).toBe(true);
    expect(rows.at(-1)?.data.messageText).toBe(longReply);

    platform.__rnMockOS = "web";
    const mathRow = rows.find((row) => row.data.text.trim() === FOURIER_DISPLAY)!;
    render(mathRow.data.text);
    expect(hostMarkdowns()).toHaveLength(1);
    expect(hostMarkdowns()[0]!.props.children).toBe(FOURIER_DISPLAY);
  });
});
