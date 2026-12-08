import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  Markdown: (props: object) => React.createElement("HostMarkdown", props),
  copyText: vi.fn(async () => {}),
  useToast: () => ({ show() {}, error() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({ useSettings: () => ({ data: undefined }), useRpc: () => async () => null, usePaseo: () => null }));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { lexBlock, lexBlockTokens } = await import("../../client/components/markdown/lex");
const { splitBlocks } = await import("../../client/components/markdown/blocks");
const { resetDisclosureStore } = await import("../../client/state/disclosure-store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = undefined;
  resetDisclosureStore();
});

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#888891", accent: "#3b6fe0",
  accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c",
});

// The reply from the report: a summary, a JSON fence split from the tags by blank lines.
const source = "修正并 rebase 后，再跑最终提交的 CI。\n\n<details>\n<summary>结构化评估</summary>\n\n```json\n{\n  \"schemaVersion\": 1\n}\n```\n\n</details>\n\n后文。\n";

type Node = ReturnType<ReturnType<typeof TestRenderer.create>["root"]["findAll"]>[number];
const texts = (nodes: Node[]) => nodes.map((node) => JSON.stringify(node.props.children ?? node.props.text ?? node.props.markdown ?? ""));

describe("<details> in replies", () => {
  it("lexes the tags, summary and body as one block", () => {
    const blocks = lexBlockTokens(source).filter((token) => token.type !== "space");
    expect(blocks.map((token) => token.type)).toEqual(["paragraph", "details", "paragraph"]);
    const details = lexBlock(source).find((token) => token.type === "details") as unknown as {
      summary: string; open: boolean; closed: boolean; tokens: { type: string }[];
    };
    expect(details.summary).toBe("结构化评估");
    expect(details.open).toBe(false);
    expect(details.closed).toBe(true);
    expect(details.tokens.filter((token) => token.type !== "space").map((token) => token.type)).toEqual(["code"]);
    expect(splitBlocks(source).join("")).toBe(source);
  });

  it("handles open, nested, inline summaries and closing tags inside code fences", () => {
    const nested = "<details open><summary>Outer **bold**</summary>\n\n```html\n</details>\n```\n\n<details><summary>Inner</summary>\nz\n</details>\n</details>\nafter";
    const [outer, ...rest] = lexBlock(nested) as unknown as { type: string; open: boolean; closed: boolean; summary: string; tokens: { type: string }[] }[];
    expect(outer!.type).toBe("details");
    expect(outer!.open).toBe(true);
    expect(outer!.closed).toBe(true);
    expect(outer!.summary).toBe("Outer **bold**");
    expect(outer!.tokens.filter((token) => token.type !== "space").map((token) => token.type)).toEqual(["code", "details"]);
    expect(rest.map((token) => token.type)).toEqual(["paragraph"]);
  });

  it("is an unclosed block while the reply streams", () => {
    const tail = lexBlockTokens("<details>\n<summary>结构化") as unknown as { type: string; closed: boolean; summary?: string }[];
    expect(tail.map((token) => [token.type, token.closed])).toEqual([["details", false]]);
  });

  for (const platform of ["web", "ios", "android"] as const) {
    it(`${platform}: draws a folded disclosure, never the tags' source, and expands on press`, () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
      let renderer!: ReturnType<typeof TestRenderer.create>;
      act(() => { renderer = TestRenderer.create(React.createElement(MarkdownView, { text: source, tokens, variant: "document" })); });
      try {
        const rendered = JSON.stringify(renderer.toJSON());
        expect(rendered).not.toContain("<details>");
        expect(rendered).not.toContain("<summary>");
        expect(rendered).not.toContain("</details>");
        expect(rendered).toContain("结构化评估");
        expect(renderer.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "markdown-details")).toHaveLength(1);
        expect(renderer.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "markdown-details-body")).toHaveLength(0);
        expect(rendered).not.toContain("schemaVersion");

        const summary = renderer.root.find((node) => node.props.testID === "markdown-details-summary" && typeof node.props.onPress === "function");
        expect(summary.props.accessibilityState).toEqual({ expanded: false });
        act(() => summary.props.onPress());
        expect(renderer.root.findAll((node) => node.props.testID === "markdown-details-body").length).toBeGreaterThan(0);
        expect(JSON.stringify(renderer.toJSON())).toContain("schemaVersion");
        expect(texts(renderer.root.findAll((node) => (node.type as unknown) === "Icon")).length).toBeGreaterThan(0);
      } finally { act(() => renderer.unmount()); }
    });
  }

  it("starts expanded with the open attribute and keeps the reader's choice across a remount", () => {
    const text = "<details open>\n<summary>Shown</summary>\n\nBody text\n\n</details>\n";
    const view = () => React.createElement(MarkdownView, { text, tokens, variant: "document" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(view()); });
    expect(JSON.stringify(renderer.toJSON())).toContain("Body text");
    const summary = renderer.root.find((node) => node.props.testID === "markdown-details-summary" && typeof node.props.onPress === "function");
    act(() => summary.props.onPress());
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Body text");
    act(() => renderer.unmount());
    act(() => { renderer = TestRenderer.create(view()); });
    try {
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Body text");
    } finally { act(() => renderer.unmount()); }
  });

  it("matches a fresh render at every streaming prefix", () => {
    const view = (text: string) => React.createElement(MarkdownView, { text, tokens, variant: "document", streaming: true });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(view("")); });
    try {
      for (let end = 1; end <= source.length; end++) {
        let fresh!: ReturnType<typeof TestRenderer.create>;
        act(() => { renderer.update(view(source.slice(0, end))); fresh = TestRenderer.create(view(source.slice(0, end))); });
        expect(JSON.stringify(renderer.toJSON()), `prefix ${end}`).toBe(JSON.stringify(fresh.toJSON()));
        act(() => fresh.unmount());
      }
    } finally { act(() => renderer.unmount()); }
  });
});
