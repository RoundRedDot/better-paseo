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
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: () => undefined,
  usePaseo: () => null,
  useRpc: () => () => new Promise(() => {}),
}));

import "./helpers/quiet-renderer";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { lexBlock } from "../../client/components/markdown/lex";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { buildStyles, TABLE_SCROLL_GUTTER, TABLE_SCROLL_PULL, variantMetrics } from "../../client/components/markdown/render/styles";
import type { RenderContext } from "../../client/components/markdown/render/context";
import { columnWidths, MdTable } from "../../client/components/markdown/render/table";
import { TABLE_CELL_TEST_ID } from "../../client/components/markdown/render/table-selection";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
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

function mountTable(table: Tokens.Table) {
  const context = makeContext();
  const natural = columnWidths(table, context.metrics);
  let renderer!: ReturnType<typeof TestRenderer.create>;
  act(() => {
    renderer = TestRenderer.create(React.createElement(MdTable, { token: table, context, open: false, keyPrefix: "fit" }));
  });
  const outer = renderer.root.find((node) => typeof node.props.onLayout === "function");
  const layout = (width: number) => act(() => outer.props.onLayout({ nativeEvent: { layout: { width, height: 120 } } }));
  const widths = () => renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === TABLE_CELL_TEST_ID)
    .map((cell) => {
      const style = Object.assign({}, ...cell.props.style);
      return style.width === "auto" ? style.minWidth : style.width;
    });
  return { renderer, natural, layout, widths };
}

describe("Markdown table width fitting (#56)", () => {
  const metrics = variantMetrics("document", tokens.typography.content.size);

  it.each(["ios", "android", "web"])("locks mixed-script cells to their column after layout on %s", (platform) => {
    const os = globalThis as { __rnMockOS?: string };
    const previousOS = os.__rnMockOS;
    os.__rnMockOS = platform;
    const table = parseTable([
      "| 原有 6 类 | 新增 6 类 |",
      "| --- | --- |",
      "| 代工厂（OEM/ODM） | 电商代运营 |",
      "| 包材 | KOL/KOC 达人（含 MCN） |",
    ].join("\n"));
    const { renderer, layout, natural } = mountTable(table);
    try {
      for (const width of [720, 300, 720]) {
        layout(width);
        const cells = renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === TABLE_CELL_TEST_ID);
        const styles = cells.map((cell) => Object.assign({}, ...cell.props.style));
        expect(styles).toHaveLength(6);
        for (const [index, style] of styles.entries()) {
          expect(style.width).toEqual(width === 720 ? natural[index % 2] : expect.any(Number));
          expect(style.width).toBe(styles[index % 2].width);
          expect(style.minWidth).not.toBe("max-content");
        }
      }
    } finally {
      act(() => renderer.unmount());
      os.__rnMockOS = previousOS;
    }
  });

  it("keeps long cells at their full text width", () => {
    const table = parseTable(KOREAN_REPRO);
    expect(columnWidths(table, metrics)[2]).toBeGreaterThan(600);
  });

  it("wraps the longest column first as the chat narrows", () => {
    const table = parseTable(["| Task | Status | Summary |", "| --- | --- | --- |",
      "| **ABC-123** | `In Progress` | " + "说明与行内代码 `LongIdentifier` ".repeat(10) + "|"].join("\n"));
    const { renderer, natural, layout, widths } = mountTable(table);
    layout(800);
    expect(widths().slice(0, 2)).toEqual(natural.slice(0, 2));
    expect(widths()[2]).toBeLessThan(natural[2]!);
    expect(widths().slice(3)).toEqual(widths().slice(0, 3));
    layout(360);
    expect(widths().slice(0, 3).reduce((sum, width) => sum + width, 0)).toBeLessThan(360);
    expect(renderer.root.findAllByProps({ testID: "markdown-table-overflow-hint" })).toHaveLength(0);
    layout(4000);
    expect(widths().slice(0, 3)).toEqual(natural);
    act(() => renderer.unmount());
  });

  it.each(["ios", "android", "web"])("fits four long columns on %s across viewport changes", (platform) => {
    const os = globalThis as { __rnMockOS?: string };
    const previousOS = os.__rnMockOS;
    os.__rnMockOS = platform;
    const table = parseTable([
      "| Stage | Branch | Implementation | Checks |",
      "| --- | --- | --- | --- |",
      "| **Slice 2** 键盘接入与词库更新阶段的回归测试 | `origin/feature/keyboard-integration` | " +
        "只读映射与校验失败回退 ".repeat(10) + "| `scripts/keyboard/run_tests.py` 84/84 通过 |",
    ].join("\n"));
    const { renderer, natural, layout, widths } = mountTable(table);
    const overflow = () => renderer.root.findAllByProps({ testID: "markdown-table-overflow-hint" }).length > 0;
    try {
      for (const width of [360, 320, 1200, 360]) {
        layout(width);
        const columns = widths().slice(0, 4);
        expect(widths().slice(4)).toEqual(columns);
        if (platform === "web" && width === 320) {
          expect(columns).toEqual(natural);
          expect(overflow()).toBe(true);
          continue;
        }
        if (width === 1200 || platform === "web") {
          expect(overflow()).toBe(false);
          expect(columns.reduce((sum, value) => sum + value, 0)).toBeLessThan(width);
          continue;
        }
        expect(Math.min(...columns)).toBeGreaterThanOrEqual(180);
        expect(Math.max(...columns)).toBeLessThanOrEqual(240);
        expect(columns[2]).toBeLessThan(natural[2]!);
        expect(overflow()).toBe(true);
      }
    } finally {
      act(() => renderer.unmount());
      os.__rnMockOS = previousOS;
    }
  });

  it("keeps natural widths and shows a right-edge overflow fade until scrolled", () => {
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

    const cells = () => renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === TABLE_CELL_TEST_ID);
    const width = (index: number) => {
      const style = Object.assign({}, ...cells()[index]!.props.style);
      return style.width === "auto" ? style.minWidth : style.width;
    };
    expect(width(0)).toBe(columnWidths(table, context.metrics)[0]);
    act(() => cells()[8]!.props.onLayout({ nativeEvent: { layout: { width: 178.4 } } }));
    act(() => outer.props.onLayout({ nativeEvent: { layout: { width: 360, height: 120 } } }));
    expect(width(0)).toBe(179);
    expect(width(8)).toBe(179);
    expect(hints()).toHaveLength(1);
    // An inner shadow: one gradient from clear to dark at the right edge,
    // over the frame only, not the scroll gutter below it.
    const shadow = hints()[0]!;
    expect(shadow.children).toHaveLength(0);
    const paint = Object.assign({}, ...[shadow.props.style].flat(Infinity));
    expect(paint.backgroundColor).toBeUndefined();
    const image: string = paint.experimental_backgroundImage ?? paint.backgroundImage;
    expect(image).toMatch(/^linear-gradient\(to right, rgba\(0, 0, 0, 0\) 0%, .*rgba\(0, 0, 0, 0\.\d+\) 100%\)$/);
    expect(paint.bottom).toBe(TABLE_SCROLL_GUTTER - TABLE_SCROLL_PULL);

    // Scrolling to the right edge dismisses the overflow fade.
    const scroller = renderer.root.find((node: ReactTestInstance) => typeof node.props.onScroll === "function");
    act(() => scroller.props.onScroll({ nativeEvent: { contentOffset: { x: 2000, y: 0 } } }));
    expect(hints()).toHaveLength(0);

    // Scrolling back to the left brings the overflow fade back.
    act(() => scroller.props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 0 } } }));
    expect(hints()).toHaveLength(1);
    act(() => renderer.unmount());
  });

  it("hides the overflow fade when a narrow table fits inside the measured chat width", () => {
    const table = parseTable(NARROW_TABLE);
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
