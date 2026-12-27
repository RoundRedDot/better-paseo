import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));
const copyText = vi.hoisted(() => vi.fn(async (_text: string) => {}));
const toast = vi.hoisted(() => ({ show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText,
  useToast: () => toast,
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ data: undefined }),
  useRpc: () => async () => null,
  usePaseo: () => null,
}));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { lexBlock } = await import("../../client/components/markdown/lex");
const { blockSelectionText } = await import("../../client/components/markdown/render/block-selection");
const { nativeParagraphs } = await import("../../client/components/markdown/render/native-prose-source");
const { inlineColor, convertedColor, hasColorInline } = await import("../../client/components/markdown/color");
const { colorTooltip, COLOR_TOOLTIP_RULE } = await import("../../client/components/markdown/render/color-swatch");
const { inlineWidth } = await import("../../client/components/markdown/render/inline");
const { copiedToast } = await import("../../client/i18n/toolbar-strings");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
afterEach(() => {
  os.__rnMockOS = undefined;
  copyText.mockClear();
  toast.show.mockClear();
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
  if (typeof node === "object" && "children" in node) return flattenText((node as { children?: unknown[] }).children);
  return "";
}

describe("inlineColor", () => {
  it("reads hex in every length and converts it to RGB", () => {
    expect(inlineColor("#E91E63")).toEqual({ source: "hex", hex: "#e91e63", rgb: "rgb(233, 30, 99)", translucent: false });
    expect(inlineColor("#f80")).toMatchObject({ hex: "#ff8800", rgb: "rgb(255, 136, 0)" });
    expect(inlineColor("#f808")).toMatchObject({ hex: "#ff880088", rgb: "rgba(255, 136, 0, 0.533)", translucent: true });
    expect(inlineColor("#22c55e80")).toMatchObject({ hex: "#22c55e80", rgb: "rgba(34, 197, 94, 0.502)", translucent: true });
    // A fully opaque alpha byte is the plain colour.
    expect(inlineColor("#22c55eff")).toMatchObject({ hex: "#22c55e", rgb: "rgb(34, 197, 94)", translucent: false });
  });

  it("reads rgb() and rgba() in both syntaxes and converts them to hex", () => {
    expect(inlineColor("rgb(124, 58, 237)")).toEqual({ source: "rgb", hex: "#7c3aed", rgb: "rgb(124, 58, 237)", translucent: false });
    expect(inlineColor("RGBA(234,179,8,0.5)")).toMatchObject({ hex: "#eab30880", rgb: "rgba(234, 179, 8, 0.5)" });
    expect(inlineColor("rgb(20 184 166 / 70%)")).toMatchObject({ hex: "#14b8a6b3", rgb: "rgba(20, 184, 166, 0.7)" });
    expect(inlineColor("rgb(100%, 0%, 50%)")).toMatchObject({ hex: "#ff0080", rgb: "rgb(255, 0, 128)" });
    expect(inlineColor("rgba(0, 0, 0, 1)")).toMatchObject({ hex: "#000000", translucent: false });
  });

  it("converts each way: the other spelling of what the code wrote", () => {
    expect(convertedColor(inlineColor("#7c3aed")!)).toBe("rgb(124, 58, 237)");
    expect(convertedColor(inlineColor("rgb(124, 58, 237)")!)).toBe("#7c3aed");
  });

  it("leaves anything that is not wholly one valid colour as code", () => {
    for (const text of ["#123abz", "#12", "#12345", "rgb(300, 0, 0)", "rgb(1, 2)", "rgb(1, 2, 3, 4, 5)", "rgb(1 2 3 /)",
      "rgb(1, 2, 3 / 0.5)", "rgba(0, 0, 0, 2)", "rgb(101%, 0%, 0%)", "rgb(none 0 0)", "rgb(calc(1) 0 0)",
      'const c = "#fff"', "#fff;", "color: #fff", "red"]) {
      expect(inlineColor(text), text).toBeNull();
    }
  });

  it("finds a colour code span anywhere in a block's runs", () => {
    expect(hasColorInline(lexBlock("Brand **`#e91e63`** colour"))).toBe(true);
    expect(hasColorInline(lexBlock("Issue #1234 and `#zzz`"))).toBe(false);
  });
});

describe("colour code spans", () => {
  it("draw a swatch before the code on every platform, and copy as the code alone", async () => {
    for (const platform of ["web", "ios", "android"] as const) {
      os.__rnMockOS = platform;
      const tokens = buildThemeTokens(colors, undefined, { platform });
      const source = "Brand `#E91E63`, overlay `rgba(0, 0, 0, 0.5)` and `npm test`.";
      let renderer!: ReturnType<typeof TestRenderer.create>;
      await act(async () => {
        renderer = TestRenderer.create(<MarkdownView text={source} tokens={tokens} variant="document" />);
      });
      const swatches = renderer.root.findAll((node) => node.props.testID === "color-swatch" && typeof node.type === "string");
      expect(swatches, platform).toHaveLength(2);
      const fills = renderer.root.findAll((node) => node.props.testID === "color-swatch-fill" && typeof node.type === "string");
      const fill = (index: number) => Object.assign({}, ...[fills[index]!.props.style].flat(2).filter(Boolean));
      expect(fill(0).backgroundColor).toBe("rgb(233, 30, 99)");
      expect(fill(1).backgroundColor).toBe("rgba(0, 0, 0, 0.5)");
      // Only the translucent one sits on a checkerboard.
      expect(renderer.root.findAll((node) => node.props.testID === "color-swatch-checker" && typeof node.type === "string")).toHaveLength(1);
      expect(flattenText(renderer.toJSON())).toBe("Brand #E91E63, overlay rgba(0, 0, 0, 0.5) and npm test.");
      expect(blockSelectionText(lexBlock(source))).toBe("Brand #E91E63, overlay rgba(0, 0, 0, 0.5) and npm test.");
      await act(async () => renderer.unmount());
    }
  });

  it("keeps a block with a colour off iOS native prose, which cannot hold the swatch", () => {
    expect(nativeParagraphs(lexBlock("Plain `code` only."))).toBe(true);
    expect(nativeParagraphs(lexBlock("Brand `#e91e63`."))).toBe(false);
  });

  it("gives the web a hover tooltip with both spellings, the written one first", async () => {
    os.__rnMockOS = "web";
    const tokens = buildThemeTokens(colors, undefined, { platform: "web" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<MarkdownView text={"`#7c3aed` and `rgb(124, 58, 237)`"} tokens={tokens} variant="document" />);
    });
    const tips = renderer.root.findAll((node) => typeof node.type === "string" && node.props.dataSet?.bccolortip)
      .map((node) => node.props.dataSet as { bccolor: string; bccolortip: string });
    expect(tips).toEqual([
      { bccolor: "light", bccolortip: "HEX  #7c3aed\nRGB  rgb(124, 58, 237)" },
      { bccolor: "light", bccolortip: "RGB  rgb(124, 58, 237)\nHEX  #7c3aed" },
    ]);
    expect(colorTooltip(inlineColor("#7c3aed80")!)).toBe("HEX  #7c3aed80\nRGB  rgba(124, 58, 237, 0.502)");
    expect(COLOR_TOOLTIP_RULE).toContain("content: attr(data-bccolortip)");
    await act(async () => renderer.unmount());
  });

  it("copies the other spelling on a long press off the web", async () => {
    os.__rnMockOS = "android";
    const tokens = buildThemeTokens(colors, undefined, { platform: "android" });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<MarkdownView text={"`#7c3aed` and `rgb(124, 58, 237)`"} tokens={tokens} variant="document" />);
    });
    const pressable = renderer.root.findAll((node) => typeof node.type === "string" && typeof node.props.onLongPress === "function");
    expect(pressable).toHaveLength(2);
    await act(async () => pressable[0]!.props.onLongPress());
    await act(async () => pressable[1]!.props.onLongPress());
    expect(copyText.mock.calls.map(([text]) => text)).toEqual(["rgb(124, 58, 237)", "#7c3aed"]);
    expect(copiedToast("Copy colour: #7c3aed", "en")).toBe("Copied colour: #7c3aed");
    expect(copiedToast("Copy colour: #7c3aed", "zh")).toBe("已复制颜色：#7c3aed");
    await act(async () => renderer.unmount());
  });

  it("counts the swatch in a table cell's width", () => {
    const [paragraph] = lexBlock("`#e91e63`") as Array<{ tokens?: never[] }>;
    const [plain] = lexBlock("`#e91e6z`") as Array<{ tokens?: never[] }>;
    expect(inlineWidth(paragraph!.tokens, 13, 0.5)).toBeGreaterThan(inlineWidth(plain!.tokens, 13, 0.5));
  });
});
