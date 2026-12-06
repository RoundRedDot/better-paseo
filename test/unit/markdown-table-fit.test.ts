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
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { lexBlock } from "../../client/components/markdown/lex";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { buildStyles, variantMetrics, TABLE_DIVIDER_WIDTH } from "../../client/components/markdown/render/styles";
import type { RenderContext } from "../../client/components/markdown/render/context";
import { columnWidths, fitColumnWidths, MdTable } from "../../client/components/markdown/render/table";
import { TABLE_CELL_TEST_ID } from "../../client/components/markdown/render/table-selection";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { FLOAT } from "../../client/ui/tokens/float";
import type { Tokens } from "../../client/vendor/marked";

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

const KOREAN_REPRO = [
  "| 주장 | 판정 | 정확한 설명 |",
  "| --- | --- | --- |",
  '| "첫 번째 항목에 대한 비교적 긴 설명 문장입니다." | 틀립니다. | 세 번째 열에는 자세한 배경 설명과 링크, 인라인 코드 등이 함께 들어갑니다. |',
  '| "두 번째 항목의 요약 문장입니다." | 역할 배분으로는 유용하고, 보장으로는 과장으로는 과장입니다. | 가운데 열에 긴 셀이 하나만 있어도 열 전체가 최대 폭으로 늘어나 오른쪽 열이 잘립니다. |',
].join("\n");

const WIDE_TABLE = [
  "| Col 1 | Col 2 | Col 3 | Col 4 | Col 5 | Col 6 | Col 7 | Col 8 |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  "| Alpha value | Beta value | Gamma value | Delta value | Epsilon value | Zeta value | Eta value | Theta value |",
].join("\n");

const NARROW_TABLE = [
  "| Key | Val |",
  "| --- | --- |",
  "| a | 1 |",
].join("\n");

function parseTable(markdown: string): Tokens.Table {
  const found = lexBlock(markdown, false).find((token): token is Tokens.Table => token.type === "table");
  if (!found) throw new Error("expected a table token");
  return found;
}

const makeContext = (): RenderContext => {
  const metrics = variantMetrics("document", tokens.typography.content.size);
  return {
    styles: buildStyles(tokens, "document", metrics),
    tokens,
    metrics,
    variant: "document",
    collapseCode: false,
  };
};

describe("Markdown table width fitting (#56)", () => {
  const metrics = variantMetrics("document", tokens.typography.content.size);

  it("shrinks an overflowing 3-column CJK table to fit Paseo's 820px chat column", () => {
    const table = parseTable(KOREAN_REPRO);
    const natural = columnWidths(table, metrics);
    const naturalTotal = natural.reduce((sum, w) => sum + w, 0);
    // Natural width exceeds Paseo's ~740px inner chat width.
    expect(naturalTotal).toBeGreaterThan(740);

    const fitted = fitColumnWidths(natural, 740, metrics);
    const budget = Math.floor(740 - FLOAT.control / 2 - TABLE_DIVIDER_WIDTH * 2);
    expect(fitted.reduce((sum, w) => sum + w, 0)).toBeLessThanOrEqual(budget);
    for (let i = 0; i < fitted.length; i++) {
      expect(fitted[i]!).toBeGreaterThanOrEqual(metrics.columnMin);
      expect(fitted[i]!).toBeLessThanOrEqual(natural[i]!);
    }
  });

  it("leaves narrow tables at their natural widths without stretching", () => {
    const table = parseTable(NARROW_TABLE);
    const natural = columnWidths(table, metrics);
    expect(fitColumnWidths(natural, 740, metrics)).toEqual(natural);
    expect(fitColumnWidths(natural, 0, metrics)).toEqual(natural);
  });

  it("clamps many-column tables to their column minimums and shows a right-edge overflow fade until scrolled", () => {
    const table = parseTable(WIDE_TABLE);
    const context = makeContext();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(MdTable, { token: table, context, open: false, keyPrefix: "t" }),
      );
    });
    const hints = () =>
      renderer.root.findAll((node: ReactTestInstance) => typeof node.type === "string" && node.props.testID === "markdown-table-overflow-hint");
    const outer = renderer.root.find((node: ReactTestInstance) => typeof node.props.onLayout === "function");
    expect(hints()).toHaveLength(0);

    // Measure a narrow 360px container: 8 columns still overflow after clamping to floors.
    act(() => outer.props.onLayout({ nativeEvent: { layout: { width: 360, height: 120 } } }));
    expect(hints()).toHaveLength(1);

    // Scrolling to the right edge dismisses the overflow fade.
    const scroller = renderer.root.find((node: ReactTestInstance) => typeof node.props.onScroll === "function");
    act(() => scroller.props.onScroll({ nativeEvent: { contentOffset: { x: 2000, y: 0 } } }));
    expect(hints()).toHaveLength(0);

    // Scrolling back to the left brings the overflow fade back.
    act(() => scroller.props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 0 } } }));
    expect(hints()).toHaveLength(1);
    act(() => renderer.unmount());
  });

  it("hides the overflow fade once a 3-column table fits inside the measured chat width", () => {
    const table = parseTable(KOREAN_REPRO);
    const context = makeContext();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(MdTable, { token: table, context, open: false, keyPrefix: "k" }),
      );
    });
    const outer = renderer.root.find((node: ReactTestInstance) => typeof node.props.onLayout === "function");
    act(() => outer.props.onLayout({ nativeEvent: { layout: { width: 740, height: 160 } } }));
    expect(
      renderer.root.findAll((node: ReactTestInstance) => typeof node.type === "string" && node.props.testID === "markdown-table-overflow-hint"),
    ).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it("enables selectable text in cells and drops cell-selection touch handlers on phones when tableTextSelection is on", async () => {
    const os = globalThis as { __rnMockOS?: string };
    const previousOS = os.__rnMockOS;
    os.__rnMockOS = "android";
    const table = parseTable(NARROW_TABLE);
    const context = makeContext();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(MdTable, { token: table, context, open: false, keyPrefix: "s" }),
        );
      });
      const frame = () => renderer.root.find((node: ReactTestInstance) => typeof node.type === "string" && node.props.testID === "markdown-table-frame");
      const cells = () => renderer.root.findAll((node: ReactTestInstance) => typeof node.type === "string" && node.props.testID === TABLE_CELL_TEST_ID);
      expect(cells().every((cell) => cell.props.selectable === false)).toBe(true);
      expect(typeof frame().props.onTouchStart).toBe("function");

      act(() => updateEnhancerPreferences({ tableTextSelection: true }));
      expect(cells().every((cell) => cell.props.selectable === true)).toBe(true);
      expect(frame().props.onTouchStart).toBeUndefined();
    } finally {
      act(() => renderer?.unmount());
      resetEnhancerPreferences();
      os.__rnMockOS = previousOS;
    }
  });
});
