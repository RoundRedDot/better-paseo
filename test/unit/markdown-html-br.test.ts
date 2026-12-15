import { describe, expect, it, vi } from "vitest";
import React from "react";

vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock("react-native", async () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const react = await import("react");
  return {
    Icon: (props: Record<string, unknown>) => react.createElement("Icon", props),
    ScrollView: rn.ScrollView,
    copyText: () => Promise.resolve(true),
    useToast: () => ({ show() {}, error() {}, success() {} }),
  };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  usePaseo: () => null,
  useRpc: () => () => new Promise(() => {}),
}));

import "./helpers/quiet-renderer";
import TestRenderer, { act } from "react-test-renderer";
import { lexBlock } from "../../client/components/markdown/lex";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { buildStyles, variantMetrics, CHAR_RATIO_UI } from "../../client/components/markdown/render/styles";
import type { RenderContext } from "../../client/components/markdown/render/context";
import { inlineText, inlineWidth, renderInline } from "../../client/components/markdown/render/inline";
import { columnWidths, MdTable } from "../../client/components/markdown/render/table";
import { rangeText } from "../../client/components/markdown/render/table-range";
import { nativeBlockSource } from "../../client/components/markdown/render/native-prose-source";
import { renderMarkdownDom } from "../../client/components/markdown/render/dom";
import type { Token, Tokens } from "../../client/vendor/marked";

const tokens = buildThemeTokens({
  surface0: "#ffffff",
  surface1: "#f6f6f6",
  surface2: "#eeeeee",
  border: "#dddddd",
  foreground: "#111111",
  foregroundMuted: "#666666",
  accent: "#4f8cff",
  accentForeground: "#ffffff",
  statusSuccess: "#4cb782",
  statusWarning: "#d9a53f",
  statusDanger: "#e5484d",
});

function makeContext(): RenderContext {
  const metrics = variantMetrics("document", tokens.typography.content.size);
  return {
    styles: buildStyles(tokens, "document", metrics),
    tokens,
    metrics,
    variant: "document",
    collapseCode: false,
  };
}

function parseTable(markdown: string, codex = true): Tokens.Table {
  const found = lexBlock(markdown, false, codex).find((token): token is Tokens.Table => token.type === "table");
  if (!found) throw new Error("expected a table token");
  return found;
}

function collectByType(runs: readonly Token[], type: string): Token[] {
  return runs.flatMap((token) => [
    ...(token.type === type ? [token] : []),
    ...collectByType(((token as Tokens.Generic).tokens as Token[] | undefined) ?? [], type),
  ]);
}

function renderedText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(renderedText).join("");
  if (node && typeof node === "object" && "children" in node) {
    return renderedText((node as { children?: unknown }).children);
  }
  return "";
}

describe("HTML <br> line breaks in Markdown", () => {
  it("tokenizes <br>, <br/>, <br />, and uppercase variants as br tokens in table cells and prose", () => {
    const tableSource = [
      "| Col A | Col B |",
      "| --- | --- |",
      "| Line 1<br>Line 2<br/>Line 3 | First<br />Second<BR>Third<BR />Fourth |",
    ].join("\n");

    for (const codex of [true, false]) {
      const table = parseTable(tableSource, codex);
      const cellA = table.rows[0]![0]!;
      const cellB = table.rows[0]![1]!;
      expect(collectByType(cellA.tokens, "br").map((t) => t.raw)).toEqual(["<br>", "<br/>"]);
      expect(collectByType(cellB.tokens, "br").map((t) => t.raw)).toEqual(["<br />", "<BR>", "<BR />"]);
      expect(collectByType(cellA.tokens, "html")).toEqual([]);
      expect(inlineText(cellA.tokens)).toBe("Line 1\nLine 2\nLine 3");
      expect(inlineText(cellB.tokens)).toBe("First\nSecond\nThird\nFourth");
    }

    const para = lexBlock("Alpha<br>Beta<br />Gamma")[0] as Tokens.Paragraph;
    expect(para.type).toBe("paragraph");
    expect(collectByType(para.tokens, "br")).toHaveLength(2);
    expect(inlineText(para.tokens)).toBe("Alpha\nBeta\nGamma");
  });

  it("handles <br> nested inside emphasis and renders newlines in MdTable without literal tags", () => {
    const tableSource = [
      "| Team | Highlights |",
      "| --- | --- |",
      "| **Core**<br>44 members | **Item 1<br>Item 2**<br>Item 3 |",
    ].join("\n");
    const table = parseTable(tableSource);
    const context = makeContext();

    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(MdTable, { token: table, context, open: false, keyPrefix: "t" }),
      );
    });
    const text = renderedText(renderer.toJSON());
    expect(text).toContain("Core\n44 members");
    expect(text).toContain("Item 1\nItem 2\nItem 3");
    expect(text).not.toContain("<br>");
    act(() => renderer.unmount());
  });

  it("keeps non-<br> HTML tags, attributes, escaped breaks, and code spans literal", () => {
    const source = "Keep <b>bold</b>, <span>text</span>, <break>, </br>, <br class=\"x\">, `<br>`, and \\<br> literal.";
    const para = lexBlock(source)[0] as Tokens.Paragraph;
    expect(collectByType(para.tokens, "br")).toEqual([]);
    expect(inlineText(para.tokens)).toBe("Keep <b>bold</b>, <span>text</span>, <break>, </br>, <br class=\"x\">, <br>, and <br> literal.");

    const context = makeContext();
    const nodes = renderInline(para.tokens, context, "p");
    expect(nodes.some((n) => n === "\n")).toBe(false);
  });

  it("copies single table cells with newlines while preserving Markdown table syntax for multi-cell copy", () => {
    const table = parseTable("| A | B |\n| --- | --- |\n| one<br>two | three |");
    expect(rangeText(table, [{ top: 1, left: 0, bottom: 1, right: 0 }])).toBe("one\ntwo");
    expect(rangeText(table, [{ top: 1, left: 0, bottom: 1, right: 1 }])).toBe(
      "| A | B |\n| --- | --- |\n| one<br>two | three |",
    );
  });

  it("measures multi-line <br> cells by their widest line instead of summing every line", () => {
    const metrics = variantMetrics("document", tokens.typography.content.size);
    const single = parseTable("| Col |\n| --- |\n| Short line |").rows[0]![0]!;
    const stacked = parseTable("| Col |\n| --- |\n| Short line<br>Short line<br>Short line<br>Short line |").rows[0]![0]!;
    const boldStacked = parseTable("| Col |\n| --- |\n| **Short line<br>Short line** |").rows[0]![0]!;

    const wSingle = inlineWidth(single.tokens, metrics.cellSize, CHAR_RATIO_UI);
    const wStacked = inlineWidth(stacked.tokens, metrics.cellSize, CHAR_RATIO_UI);
    const wBoldStacked = inlineWidth(boldStacked.tokens, metrics.cellSize, CHAR_RATIO_UI);

    expect(wStacked).toBeCloseTo(wSingle, 5);
    expect(wBoldStacked).toBeCloseTo(wSingle, 5);

    const tableSingle = parseTable("| A | B |\n| --- | --- |\n| Alpha | Beta |");
    const tableStacked = parseTable("| A | B |\n| --- | --- |\n| Alpha<br>Alpha<br>Alpha | Beta |");
    expect(columnWidths(tableStacked, metrics)).toEqual(columnWidths(tableSingle, metrics));
  });

  it("counts the link favicon on its own line across nested breaks", ({ onTestFinished }) => {
    vi.stubGlobal("__rnMockOS", "web");
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const measure = (source: string) => inlineWidth(
      (lexBlock(source)[0] as Tokens.Paragraph).tokens, 14, CHAR_RATIO_UI, 20,
    );
    const link = "[Guide](https://example.com)";
    expect(measure(link)).toBeGreaterThan(measure("Guide"));
    expect(measure("A<br>**" + link + "<br>B**")).toBeCloseTo(measure(link), 5);
  });

  it("emits newlines for <br> in native prose while still escaping other HTML tags", () => {
    const native = nativeBlockSource(lexBlock("First<br>Second <b>literal</b>"));
    expect(native.markdown).toBe("First\nSecond \\<b\\>literal\\</b\\>");
  });

  it("renders <br> as DOM <br> elements in renderMarkdownDom while keeping other HTML as text", () => {
    interface FakeNode {
      tag: string;
      className: string;
      style: Record<string, string>;
      children: Array<FakeNode | string>;
      appendChild<T extends FakeNode | string>(child: T): T;
      setAttribute(): void;
      addEventListener(): void;
    }
    const readText = (node: FakeNode): string =>
      node.children.map((child) => (typeof child === "string" ? child : readText(child))).join("");
    const nodes: FakeNode[] = [];
    const makeEl = (tag: string): FakeNode => ({
      tag,
      className: "",
      style: {},
      children: [],
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      setAttribute() {},
      addEventListener() {},
    });
    const root = Object.assign(makeEl("div"), {
      ownerDocument: {
        createElement: (tag: string) => {
          const el = makeEl(tag);
          nodes.push(el);
          return el;
        },
        createTextNode: (value: string) => value,
      },
    });

    renderMarkdownDom(root as unknown as HTMLElement, "| A |\n| --- |\n| one<br>two<br /><b>raw</b> |");
    expect(nodes.filter((n) => n.tag === "br")).toHaveLength(2);
    expect(nodes.filter((n) => n.tag === "b")).toHaveLength(0);
    expect(readText(root)).toContain("onetwo<b>raw</b>");
  });
});
