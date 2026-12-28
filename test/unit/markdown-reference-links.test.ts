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
import { createBlockCache, splitBlocks } from "../../client/components/markdown/blocks";
import { assistantRows } from "../../client/assistant-transform";
import { blockReferences, lexBlock } from "../../client/components/markdown/lex";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import type { Token } from "../../client/vendor/marked";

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

/** Every link's address, in order, at any depth (table cells and list items included). */
function hrefs(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(hrefs);
  if (value === null || typeof value !== "object") return [];
  const token = value as Token & Record<string, unknown>;
  if (token.type === "link") return [String(token.href)];
  return Object.values(token).flatMap(hrefs);
}

function hrefsByBlock(markdown: string, cache = createBlockCache()): string[] {
  return splitBlocks(markdown, cache, "none")
    .flatMap((raw) => hrefs(lexBlock(raw, false, "none", blockReferences(raw, cache.links))));
}

const REPORT = [
  "# Report",
  "| Case | Rule |\n| --- | --- |\n| one | [AC-5.1], [AC-1.9] |\n| two | [AC-5.1] |",
  "- see [the rule][ac-1.9]\n- and [AC-5.1][]",
  "[AC-1.9]: ../spec/convert.md#L62\n[AC-5.1]: ../spec/convert.md#L146",
].join("\n\n");

describe("reference links", () => {
  it.each([
    ["a table, a list and definitions at the end", REPORT],
    ["a label with folded case and spaces", "[Big\n  Label] here\n\n[big label]: https://a.test/x"],
    ["an escaped bracket in the label", "[a\\]b] here\n\n[a\\]b]: https://a.test/x"],
    ["the first of two definitions wins", "[a]\n\n[a]: /one.md\n\n[a] again\n\n[a]: /two.md"],
    ["a definition inside a quote", "[a]\n\n> [a]: /quoted.md"],
    ["a definition inside a list", "[a]\n\n- [a]: /listed.md"],
    ["code keeps its brackets", "`[a]`\n\n```\n[a]\n```\n\n[a]: /one.md"],
    ["an undefined label stays text", "[missing]\n\n[a]: /one.md"],
    ["object property names are not labels", "[constructor] [toString]\n\n[a]: /one.md"],
  ])("reads each block as the whole message does: %s", (_name, markdown) => {
    expect(hrefsByBlock(markdown)).toEqual(hrefs(lexBlock(markdown, false, "none")));
  });

  it("finds the links of a report's table", () => {
    expect(hrefsByBlock(REPORT)).toEqual([
      "../spec/convert.md#L146", "../spec/convert.md#L62", "../spec/convert.md#L146",
      "../spec/convert.md#L62", "../spec/convert.md#L146",
    ]);
  });

  it.each([REPORT, "[a]\n\nmid\n\nmore\n\n> [a]: /quoted.md\n\nend\n\nlast [a]", "[a]\n\nmid\n\nmore\n\n- [a]: /listed.md\n\nend\n\nlast [a]"])(
    "gives a streamed message the same links at every length", (markdown) => {
      const cache = createBlockCache();
      for (let end = 1; end <= markdown.length; end += 1) {
        const text = markdown.slice(0, end);
        expect(hrefsByBlock(text, cache)).toEqual(hrefs(lexBlock(text, false, "none")));
      }
    });

  it("gives a block only the definitions it uses", () => {
    const cache = createBlockCache();
    splitBlocks(REPORT, cache, "none");
    expect(blockReferences("plain text", cache.links)).toBe("");
    expect(blockReferences("[other] text", cache.links)).toBe("");
    expect(Object.keys(JSON.parse(blockReferences("[AC-5.1] text", cache.links)))).toEqual(["ac-5.1"]);
  });

  const links = (renderer: TestRenderer.ReactTestRenderer) =>
    renderer.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "link");

  function render(text: string, streaming = false) {
    return React.createElement(MarkdownView, { text, tokens, variant: "document", streaming });
  }

  it("draws them as links, and picks up a definition that streams in later", () => {
    // iOS draws a paragraph natively, without a link node of its own: count the cells.
    const body = "| Rule |\n| --- |\n| [AC-1] |\n\n| Again |\n| --- |\n| [AC-1] |\n\n";
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(render(body, true)); });
    expect(links(renderer)).toHaveLength(0);
    act(() => { renderer.update(render(`${body}[AC-1]: https://a.test/one\n`)); });
    expect(links(renderer)).toHaveLength(2);
    act(() => { renderer.unmount(); });
  });

  it.each([
    ["definition inside a quote", "> [ref]: /spec.md"],
    ["definition inside a list", "- [ref]: /spec.md"],
    ["escaped closing bracket in label", "[a\\]b]: /spec.md"],
  ])("keeps completed long replies (>16KB) in one host row when containing %s (I4)", (_name, definition) => {
    const filler = "Paragraph text for a completed long assistant reply.\n\n".repeat(350);
    const label = definition.includes("\\]") ? "[a\\]b]" : "[ref]";
    const longReply = `${label}\n\n${filler}${definition}\n`;
    expect(longReply.length).toBeGreaterThan(16_384);
    expect(assistantRows(longReply, "complete")).toHaveLength(1);
  });
});
