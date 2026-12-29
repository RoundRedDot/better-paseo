import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText: vi.fn(async () => {}),
  useToast: () => ({ show() {}, error() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useSettings: () => ({ data: undefined }),
  useRpc: () => async () => null,
  usePaseo: () => null,
}));

import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import type { Token } from "../../client/vendor/marked";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { PathContext } from "../../client/ui/path-text";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { lexBlock } from "../../client/components/markdown/lex";
import { blockSelectionText } from "../../client/components/markdown/render/block-selection";
import { inlineText } from "../../client/components/markdown/render/inline-text";
import { inlineWidth } from "../../client/components/markdown/render/inline";
import { nativeProseSource } from "../../client/components/markdown/render/native-prose-source";
import { renderMarkdownDom } from "../../client/components/markdown/render/dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
afterEach(() => {
  os.__rnMockOS = undefined;
});

const colors = {
  surface0: "#ffffff",
  surface1: "#f6f6f7",
  surface2: "#ececee",
  border: "#e2e2e6",
  foreground: "#1b1b1f",
  foregroundMuted: "#888891",
  accent: "#3b6fe0",
  accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b",
  statusWarning: "#a36a00",
  statusDanger: "#d23c3c",
};

function flattenText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (typeof node === "object" && "children" in node && Array.isArray(node.children)) {
    return flattenText(node.children);
  }
  return "";
}

function paragraphTokens(source: string): readonly Token[] {
  const first = lexBlock(source)[0];
  if (first && "tokens" in first && Array.isArray(first.tokens)) {
    return first.tokens;
  }
  return [];
}

describe("redundant parenthesized link destinations", () => {
  it("strips duplicate parenthesized file:// and path suffixes across half-width, full-width and backtick forms", () => {
    const cases: Array<[string, string]> = [
      [
        "前后对比预览页：[查看前后对比](/tmp/fix-toolbar/index.html) (file:///tmp/fix-toolbar/index.html)",
        "前后对比预览页：查看前后对比",
      ],
      [
        "前后对比预览页：[查看前后对比](/tmp/fix-toolbar/index.html)（`file:///tmp/fix-toolbar/index.html`）",
        "前后对比预览页：查看前后对比",
      ],
      [
        "前后对比预览页：[查看前后对比](file:///tmp/fix-toolbar/index.html)（/tmp/fix-toolbar/index.html），请确认。",
        "前后对比预览页：查看前后对比，请确认。",
      ],
      [
        "详见 [说明文档](./docs/guide.md) (`./docs/guide.md`) 与 [变更集](https://example.com/pr/42) (https://example.com/pr/42)。",
        "详见 说明文档 与 变更集。",
      ],
      [
        "打开 [网页](https://example.com/docs)（https://example.com/docs）继续。",
        "打开 网页继续。",
      ],
      [
        "跳转 [入口](client/index.ts#L12) (`client/index.ts:12`)",
        "跳转 入口",
      ],
    ];

    for (const [source, expected] of cases) {
      const blocks = lexBlock(source);
      expect(blockSelectionText(blocks), source).toBe(expected);
      expect(inlineText(paragraphTokens(source)), source).toBe(expected);
    }
  });

  it("preserves parenthesized text when it names a different destination or explanatory note", () => {
    const cases: Array<[string, string]> = [
      [
        "对比 [旧版](/tmp/old/index.html) (file:///tmp/new/index.html)",
        "对比 旧版 (file:///tmp/new/index.html)",
      ],
      [
        "详见 [查看前后对比](/tmp/fix-toolbar/index.html)（桌面与手机视口）",
        "详见 查看前后对比（桌面与手机视口）",
      ],
      [
        "参考 [PR #19](https://github.com/example/repo/pull/19) (by @alice)",
        "参考 PR #19 (by @alice)",
      ],
      [
        "裸链接 https://example.com/a (https://example.com/a) 保持不变",
        "裸链接 https://example.com/a (https://example.com/a) 保持不变",
      ],
    ];

    for (const [source, expected] of cases) {
      const blocks = lexBlock(source);
      expect(blockSelectionText(blocks), source).toBe(expected);
      expect(inlineText(paragraphTokens(source)), source).toBe(expected);
    }
  });

  it("renders only the Markdown link on web while keeping hover link-card data attributes for the path", async () => {
    os.__rnMockOS = "web";
    const tokens = buildThemeTokens(colors, undefined, { platform: "web" });
    const source = "前后对比预览页：[查看前后对比](/tmp/fix-toolbar/index.html)（`file:///tmp/fix-toolbar/index.html`）";
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <PathContext.Provider value={{ roots: [], cwd: "/repo", home: "/Users/dev", mode: "relative" }}>
          <MarkdownView text={source} tokens={tokens} variant="document" />
        </PathContext.Provider>,
      );
    });

    const visible = flattenText(renderer.toJSON());
    expect(visible).toBe("前后对比预览页：查看前后对比");
    expect(visible).not.toContain("file://");
    expect(visible).not.toContain("/tmp/fix-toolbar/index.html");

    const linkNodes = renderer.root.findAll(
      (node) => String(node.type) === "Text" && node.props.accessibilityRole === "link",
    );
    expect(linkNodes).toHaveLength(1);
    expect(linkNodes[0]!.props.dataSet).toMatchObject({
      bclink: "",
      bclinkarrow: "",
      bclinkhref: "file:/tmp/fix-toolbar/index.html",
    });

    await act(async () => {
      renderer.unmount();
    });
  });

  it("omits redundant parenthesized destinations in iOS native prose, Android prose, inlineWidth, and DOM translation output", async () => {
    const withDuplicate = "前后对比预览页：[查看前后对比](/tmp/fix-toolbar/index.html) (file:///tmp/fix-toolbar/index.html)";
    const clean = "前后对比预览页：[查看前后对比](/tmp/fix-toolbar/index.html)";

    // iOS native prose source
    const iosSource = nativeProseSource(paragraphTokens(withDuplicate));
    expect(iosSource.markdown).toBe("前后对比预览页：[**查看前后对比**](bc-prose://0)");
    expect(iosSource.links).toEqual([
      { kind: "file", target: "/tmp/fix-toolbar/index.html", copyLabel: "查看前后对比" },
    ]);

    // Table width measurement ignores dropped redundant suffix
    expect(inlineWidth(paragraphTokens(withDuplicate), 15, 0.55)).toBe(inlineWidth(paragraphTokens(clean), 15, 0.55));

    // Android prose
    os.__rnMockOS = "android";
    const androidTokens = buildThemeTokens(colors, undefined, { platform: "android" });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<MarkdownView text={withDuplicate} tokens={androidTokens} variant="document" />);
    });
    expect(flattenText(renderer.toJSON())).toBe("前后对比预览页：查看前后对比");
    await act(async () => {
      renderer.unmount();
    });

    // DOM translation renderer
    interface FakeNode {
      tag: string;
      className: string;
      style: Record<string, string>;
      children: Array<string | FakeNode>;
      appendChild<T extends string | FakeNode>(child: T): T;
      setAttribute(): void;
      addEventListener(): void;
    }
    const readText = (node: FakeNode): string =>
      node.children.map((child) => (typeof child === "string" ? child : readText(child))).join("");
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
        createElement: (tag: string) => makeEl(tag),
        createTextNode: (value: string) => value,
      },
    });
    // Minimal DOM element fake for renderMarkdownDom test
    const domRoot = root as unknown as HTMLElement;
    renderMarkdownDom(domRoot, withDuplicate);
    expect(readText(root)).toBe("前后对比预览页：查看前后对比");
  });
});
