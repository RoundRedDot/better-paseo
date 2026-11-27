import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Lexer } from "../../client/vendor/marked";

vi.mock("../../client/ui/use-copy", () => ({ useCopy: () => ({ copy: async () => true }) }));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  useInputCapabilities: () => ({ hover: true, touch: false, compact: false, native: false }),
}));
vi.mock("react-native", async () => ({ ...await import("./helpers/rn-mock"), UIManager: { hasViewManagerConfig: () => true } }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: (props: object) => React.createElement("Icon", props), ScrollView: rn.ScrollView,
    Modal: rn.View, TextInput: rn.TextInput };
});
vi.mock("@getpaseo/plugin/client", () => ({ useSettings: () => ({ data: undefined }), useRpc: () => async () => null }));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { MarkdownProse } = await import("../../client/components/markdown/render/prose");
const { buildStyles, variantMetrics } = await import("../../client/components/markdown/render/styles");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { LINK_HOVER_RULE, ensureLinkHoverStyle } = await import("../../client/components/markdown/render/link-hover");
const { Linking, Image } = await import("react-native");
const cache = await import("../../client/components/favicon-cache");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
afterEach(() => { os.__rnMockOS = undefined; vi.restoreAllMocks(); cache.resetFaviconCache(); });
const colors = { surface0: "#ffffff", surface1: "#f5f5f5", surface2: "#eeeeee", border: "#dddddd",
  foreground: "#111111", foregroundMuted: "#777777", accent: "#1f8a5b", accentForeground: "#ffffff",
  statusSuccess: "#00aa00", statusWarning: "#ffaa00", statusDanger: "#ff0000" };
const tokens = buildThemeTokens(colors);
const metrics = variantMetrics("document", 16);
const context = { tokens, metrics, styles: buildStyles(tokens, "document", metrics), variant: "document" as const, collapseCode: false };
const inline = (source: string) => Lexer.lexInline(source, { gfm: true });

async function render(source: string) {
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(MarkdownProse, { context, style: context.styles.paragraph, tokens: inline(source) }));
  });
  return renderer;
}
const links = (renderer: ReturnType<typeof TestRenderer.create>) =>
  renderer.root.findAll((node) => String(node.type) === "Text" && node.props.accessibilityRole === "link");
const flat = (style: unknown): Record<string, unknown> => Array.isArray(style)
  ? Object.assign({}, ...style.map(flat)) : (style as Record<string, unknown>) ?? {};
type Found = { type: unknown; props: Record<string, unknown> };
const favicons = (node: { findAll(test: (node: Found) => boolean): unknown[] }) =>
  node.findAll((child) => typeof child.type === "string" && child.props.testID === "inline-favicon");

describe("prose web links", () => {
  for (const platform of ["web", "android"]) {
    it(`leads a web link with its site's favicon on ${platform}, not a mail or file link`, async () => {
      os.__rnMockOS = platform;
      const renderer = await render("已将 [RRD-16851 容器 OOM](https://linear.app/rrd/issue/RRD-16851) 和 [mail](mailto:a@example.com) [file](file:///tmp/a.md)");
      const [web, mail, file] = links(renderer);
      expect(favicons(web!)).toHaveLength(1);
      expect(web!.findAll((node) => typeof node.type === "string" && node.props.testID === "inline-favicon-image")[0]!.props.source)
        .toEqual({ uri: "https://linear.app/favicon.ico" });
      expect(favicons(mail!)).toHaveLength(0);
      expect(favicons(file!)).toHaveLength(0);
      // The favicon comes first, then the label, in the link blue without an underline.
      expect(flat(web!.props.style)).toMatchObject({ color: tokens.link });
      expect(flat(web!.props.style).textDecorationLine).toBeUndefined();
      expect(flat(web!.props.style).fontWeight).toBe("600");
      // The gap to the label is in the favicon's own width (Android drops an inline view's margins).
      const frame = flat((favicons(web!)[0] as Found).props.style);
      expect(frame.width).toBe(14 + 5);
      expect(frame.marginRight).toBeUndefined();
      expect(tokens.link).toBe("#2F5FB3");
      await act(async () => renderer.unmount());
    });
  }

  it("opens the address when pressed, and dims while held on native", async () => {
    os.__rnMockOS = "android";
    const open = vi.spyOn(Linking, "openURL").mockResolvedValue(true);
    const renderer = await render("[docs](https://example.com/docs)");
    await act(async () => { links(renderer)[0]!.props.onPressIn(); });
    expect(flat(links(renderer)[0]!.props.style)).toMatchObject({ color: tokens.link, opacity: 0.6 });
    await act(async () => { links(renderer)[0]!.props.onPressOut(); links(renderer)[0]!.props.onPress(); });
    expect(flat(links(renderer)[0]!.props.style).opacity).toBeUndefined();
    expect(open).toHaveBeenCalledWith("https://example.com/docs");
    await act(async () => renderer.unmount());
  });

  it("marks web links for the page's hover rule instead of holding hover state", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[docs](https://example.com/docs)");
    const link = links(renderer)[0]!;
    expect(link.props.dataSet).toEqual({ bclink: "", bclinkhref: "https://example.com/docs" });
    const label = link.findAll((node) => typeof node.type === "string" && (node.props.dataSet as { bclinklabel?: string } | undefined)?.bclinklabel === "");
    expect(label).toHaveLength(1);
    expect(favicons(label[0]!)).toHaveLength(0);
    expect(favicons(link)).toHaveLength(1);
    expect(link.props.onPressIn).toBeUndefined();
    // The task card divider's dashes, in the link's own colour, on the label's span only.
    expect(LINK_HOVER_RULE).toContain("[data-bclink]:hover [data-bclinklabel] { background-image: linear-gradient(to right, currentColor 0px, currentColor 3px, transparent 3px, transparent 5px);");
    expect(LINK_HOVER_RULE).toContain("background-size: 5px 0.5px;");
    expect(LINK_HOVER_RULE).toContain("background-position: 0 100%; padding-bottom: 1px;");
    expect(LINK_HOVER_RULE).not.toContain("text-decoration");
    await act(async () => renderer.unmount());
  });

  it("replaces a hover rule an older build left on the page", () => {
    const style = { id: "", textContent: "[data-bclink]:hover { text-decoration-line: underline; }" };
    const head = { appendChild: vi.fn() };
    vi.stubGlobal("document", { head, getElementById: (id: string) => (id === "better-paseo-link-hover" ? style : null), createElement: vi.fn() });
    ensureLinkHoverStyle();
    expect(style.textContent).toBe(LINK_HOVER_RULE);
    expect(head.appendChild).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("keeps the iOS plain-text fallback free of views inside the run", async () => {
    os.__rnMockOS = "ios";
    const renderer = await render("[docs](https://example.com/docs)");
    expect(favicons(renderer.root)).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

describe("favicon cache", () => {
  const hostNodes = (renderer: ReturnType<typeof TestRenderer.create>, id: string) =>
    renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === id);

  it("asks a failed host no more: later links show the globe without an image", async () => {
    os.__rnMockOS = "web";
    const first = await render("[a](https://gone.example.com/a)");
    await act(async () => { hostNodes(first, "inline-favicon-image")[0]!.props.onError(); });
    expect(hostNodes(first, "inline-favicon-image")).toHaveLength(0);
    expect(hostNodes(first, "inline-favicon-globe")).toHaveLength(1);
    const later = await render("[b](https://gone.example.com/b) [c](https://gone.example.com/c)");
    expect(hostNodes(later, "inline-favicon-image")).toHaveLength(0);
    expect(hostNodes(later, "inline-favicon-globe")).toHaveLength(2);
    await act(async () => { first.unmount(); later.unmount(); });
  });

  it("draws a loaded host's favicon at once, with no globe in front of it", async () => {
    os.__rnMockOS = "android";
    const first = await render("[a](https://linear.app/a)");
    expect(hostNodes(first, "inline-favicon-globe")).toHaveLength(1);
    await act(async () => { hostNodes(first, "inline-favicon-image")[0]!.props.onLoad(); });
    const later = await render("[b](https://linear.app/b)");
    expect(hostNodes(later, "inline-favicon-globe")).toHaveLength(0);
    expect(flat(hostNodes(later, "inline-favicon-image")[0]!.props.style).opacity).toBe(1);
    await act(async () => { first.unmount(); later.unmount(); });
  });

  it("sends one prefetch per host, and none once its outcome is known", async () => {
    let finish!: (ok: boolean) => void;
    const prefetch = vi.spyOn(Image as unknown as { prefetch(uri: string): Promise<boolean> }, "prefetch")
      .mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    cache.prefetchFavicon("github.com");
    cache.prefetchFavicon("github.com");
    expect(prefetch).toHaveBeenCalledTimes(1);
    await act(async () => { finish(true); });
    expect(cache.faviconLoaded("github.com")).toBe(true);
    cache.prefetchFavicon("github.com");
    expect(prefetch).toHaveBeenCalledTimes(1);
  });
});
