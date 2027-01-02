import { nativeProseText } from "./helpers/native-prose-text";
import React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText: async () => {},
  useToast: () => ({ show() {}, error() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({ useSettings: () => ({ data: undefined }), useRpc: () => async () => null, usePaseo: () => null }));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { firstLinePosition } = await import("../../client/components/markdown/render/first-line");
const { variantMetrics } = await import("../../client/components/markdown/render/styles");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#888891", accent: "#3b6fe0",
  accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c",
});

describe("a reply's blockquote", () => {
  it("keeps the left rule and floating copy button instead of a titled card", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(React.createElement(MarkdownView, {
        text: "Before.\n\n> Quoted line.\n\nAfter.", tokens, variant: "document", replyGutter: 28,
      }));
    });
    const texts = renderer.root.findAll((node) => String(node.type) === "Text")
      .flatMap((node) => React.Children.toArray(node.props.children)).filter((child) => typeof child === "string");
    expect(texts).not.toContain("Quote");
    expect(texts).not.toContain("引用");
    expect(renderer.root.findAll((node) => node.props.accessibilityLabel === "Copy quote").length).toBeGreaterThan(0);
    act(() => renderer.unmount());
  });

  it("leaves the reply's translate gutter in place when the reply opens with a quote", () => {
    const position = firstLinePosition("> Quoted line.\n\nAfter.", { metrics: variantMetrics("document", 16), ruleHeight: 1, monoLineHeight: 20 });
    expect(position.openingCard).toBeNull();
  });
});

describe("GitHub alerts", () => {
  it.each(["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"])("keeps %s stable while streaming and on replay", (kind) => {
    for (const variant of ["document", "compact", "terminal"] as const) {
      for (const [suffix, streaming] of [["", true], [" Same line", true], ["  \n> Same line", false], ["\n> **Same line**", false]] as const) {
        let renderer!: ReturnType<typeof TestRenderer.create>;
        act(() => {
          renderer = TestRenderer.create(React.createElement(MarkdownView, {
            text: "> [!" + kind + "]" + suffix, tokens, variant, streaming,
          }));
        });
        const text = renderer.root.findAll((node) => typeof node.type === "string")
          .flatMap((node) => nativeProseText(node) ?? React.Children.toArray(node.props.children)).filter((child) => typeof child === "string").join("");
        expect(text, variant + suffix).toBe(kind + (suffix ? "Same line" : ""));
        act(() => renderer.unmount());
      }
    }
  });

  it("aligns an opening alert with its title even when a list follows", () => {
    const layout = { metrics: variantMetrics("document", 16), ruleHeight: 1, monoLineHeight: 20 };
    expect(firstLinePosition("> [!TIP]\n> - next", layout)).toEqual(firstLinePosition("> title", layout));
  });

  it.each(["> [!OTHER]", "> \\[!TIP]", "> `[!TIP]`", "> [!TIP](https://example.com)", "> Later\n> [!TIP]", "> [!TIP]word"])("keeps ordinary quotes intact: %s", (text) => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(MarkdownView, { text, tokens, variant: "document" })); });
    expect(renderer.root.findAll((node) => String(node.type) === "Text" && node.props.children === "TIP")).toHaveLength(0);
    act(() => renderer.unmount());
  });
});
