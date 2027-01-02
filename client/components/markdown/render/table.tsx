import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Platform, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type TextStyle, type ViewStyle } from "react-native";
import type { Tokens } from "../../../vendor/marked";
import type { RenderContext } from "./context";
import { LocalImage } from "./local-image";
import { cellImagePath } from "./local-path";
import { inlineWidth, renderInline } from "./inline";
import { nextReuse, reuseNode, type NodeReuse } from "./reuse";
import { contentTextProps, contentTextStyle } from "../../../ui/content-text";
import { ProseText } from "../../../ui/prose-text";
import { useEnhancerPreferences } from "../../../preferences";
import { TableCopyMenu } from "./table-copy-menu";
import { addsCellRange, bindTableCellSelection, TABLE_CELL_TEST_ID } from "./table-selection";
import { useTableCellSelection } from "./table-touch-selection";
import { rangeHas, rangeText, rowSpan, type CellRange } from "./table-range";
import { FLOAT } from "../../../ui/tokens/float";
import { ScrollStickyContext, pinnedTranslate } from "../../../ui/scroll-sticky";
import { space } from "../../theme-tokens";
import { TableResizeHandle } from "./table-resize";
import {
  ALIGN_KEYS,
  CHAR_RATIO_MONO,
  CHAR_RATIO_UI,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_Y,
  TABLE_DIVIDER_WIDTH,
  TABLE_SCROLL_GUTTER,
  TABLE_SCROLL_PULL,
  type VariantMetrics,
} from "./styles";
import { selectionColorProps } from "../../text-selection";

/**
 * React Native offers no synchronous text measurement, so a column's width is
 * estimated from its longest cell and given a minimum, then
 * widened by the column gap, which every cell splits around its edges, and by
 * the divider on its left. Only the header and the first `rows` body rows
 * are measured.
 */
export function columnWidths(token: Tokens.Table, metrics: VariantMetrics, rows = token.rows.length): number[] {
  const ratio = metrics.mono ? CHAR_RATIO_MONO : CHAR_RATIO_UI;
  const cellSize = metrics.cellSize;
  const widths: number[] = [];
  for (let column = 0; column < token.header.length; column++) {
    // The header is bold, which the average advance does not cover, so it is
    // measured a shade wider than a body cell of the same length.
    let longest = inlineWidth(token.header[column]?.tokens, cellSize, ratio, metrics.bodySize) * 1.06;
    for (let index = 0; index < rows; index++) {
      const cell = token.rows[index]?.[column];
      if (cell === undefined) continue;
      const width = inlineWidth(cell.tokens, cellSize, ratio, metrics.bodySize);
      if (width > longest) longest = width;
    }
    const estimate = Math.ceil(longest) + TABLE_CELL_PADDING * 2 + 2;
    const extra = metrics.tableGap + (column === 0 ? 0 : TABLE_DIVIDER_WIDTH);
    widths.push(Math.max(metrics.columnMin, estimate) + extra);
  }
  return widths;
}

/**
 * A figure: digits with an optional sign, separators, unit or percent. The
 * escapes are euro, pound, yen, minus, almost-equal, micro and times: the
 * bundle stays ASCII (see `scripts/check-hermes.mjs`).
 */
const FIGURE = /^[\s$\u20ac\u00a3\u00a5+\-\u2212~\u2248<>]*\d[\d,._\s]*(%|[a-zA-Z\u00b5]{1,3}|\u00d7)?\s*$/;

/** Every non-empty body cell of the column reads as a figure. */
export function numericColumn(token: Tokens.Table, column: number): boolean {
  let seen = false;
  for (const row of token.rows) {
    const text = (row[column]?.text ?? "").trim();
    if (text === "" || text === "-" || text === "—") continue;
    if (!FIGURE.test(text)) return false;
    seen = true;
  }
  return seen;
}

/**
 * The body rows the columns are measured from. While the table is still being
 * written its last row grows with every chunk, so the columns follow only the
 * rows that are complete: they change when a row ends, never inside one, and
 * the row being written wraps until then. Once the table is complete every
 * row counts. The widths depend on the text alone, so a streamed table draws
 * what a fresh mount of the same text draws.
 */
export function measuredRows(token: Tokens.Table, open: boolean): number {
  return open && !token.raw.endsWith("\n") ? Math.max(0, token.rows.length - 1) : token.rows.length;
}

const NO_RANGES: readonly CellRange[] = [];

// Half the control sits outside the table; the scroll content also has right padding.
const CORNER_ROOM = FLOAT.control / 2;
const TABLE_INSETS = CORNER_ROOM + TABLE_DIVIDER_WIDTH * 2 + space.xs;
const NATIVE_LONG_COLUMN = 200;

// Keep short columns intact and share the remaining space among longer ones.
// On native, scroll cramped tables but still wrap long prose within each column.
function columnLimit(natural: number[], containerWidth: number, minimum: number): number {
  let remaining = containerWidth - TABLE_INSETS;
  const tooNarrow = remaining < minimum * natural.length;
  if (remaining <= 0 || (tooNarrow && Platform.OS === "web")) return Infinity;
  const sorted = [...natural].sort((a, b) => a - b);
  // One long description can wrap beside short labels. Several long columns
  // need room to read even when their minimum cell frames technically fit.
  const multipleLong = (sorted[sorted.length - 2] ?? 0) >= NATIVE_LONG_COLUMN;
  const scrollWidth = Math.min(remaining, NATIVE_LONG_COLUMN);
  if (tooNarrow) return sorted[sorted.length - 1]! > scrollWidth ? scrollWidth : Infinity;
  for (const [index, width] of sorted.entries()) {
    const share = Math.floor(remaining / (sorted.length - index));
    if (width > share) {
      if (Platform.OS !== "web" && multipleLong && share < scrollWidth) return scrollWidth;
      return share;
    }
    remaining -= width;
  }
  return Infinity;
}

export function MdTable({
  token,
  context,
  open,
  keyPrefix,
}: {
  token: Tokens.Table;
  context: RenderContext;
  open: boolean;
  keyPrefix: string;
}) {
  const { styles, metrics } = context;
  // On a phone the setting trades cell selection for text selection in a cell.
  const { tableTextSelection } = useEnhancerPreferences();
  const cellText = Platform.OS !== "web" && tableTextSelection;
  const CellText = cellText ? ProseText : Text;
  const [resized, setResized] = useState<Record<number, number>>({});
  const [containerWidth, setContainerWidth] = useState(0);
  const [scrollX, setScrollX] = useState(0);
  const [measured, setMeasured] = useState<Record<number, number>>({});
  const completeRows = measuredRows(token, open);
  const natural = columnWidths(token, metrics, completeRows).map((width, column) =>
    Math.max(width, measured[column] ?? 0));
  const limit = columnLimit(natural, containerWidth, metrics.columnMin + metrics.tableGap);
  const widths = natural.map((width, column) => resized[column] ?? Math.min(width, limit));
  // A proportional font or an inline attachment can exceed the estimate.
  // Measure intrinsic widths on the first pass only. Once the viewport is known,
  // even an uncapped column must use the same width in every row.
  const measure = (column: number, event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    if (width <= widths[column]!) return;
    setMeasured((current) => width <= (current[column] ?? 0) ? current : { ...current, [column]: width });
  };
  const totalTableWidth = widths.reduce((sum, width) => sum + width, 0) + TABLE_INSETS;
  const maxScroll = containerWidth > 0 ? Math.max(0, totalTableWidth - containerWidth) : 0;
  const showOverflowHint = maxScroll > 2 && scrollX < maxScroll - 2;
  const frameRef = useRef<View>(null);
  const rowRefs = useRef<(View | null)[]>([]);
  // Read when pressed, so the copy control keeps one callback and skips the
  // draws a streamed chunk causes.
  const raw = useRef(token.raw);
  raw.current = token.raw;
  const source = useCallback(() => raw.current, []);
  // A column the author left unaligned is right-aligned when every cell is a
  // figure, so digits line up (S7 §3.7).
  const aligns = token.header.map(
    (_, column) => token.align[column] ?? (numericColumn(token, column) ? "right" : "left"),
  );
  const columnStarts: number[] = [];
  widths.reduce((start, width) => { columnStarts.push(start); return start + width; }, TABLE_DIVIDER_WIDTH);
  const selection = useTableCellSelection(token.raw, { frame: frameRef, rows: rowRefs, columns: columnStarts });
  const { select, begin, extend, end } = selection;
  useLayoutEffect(() => bindTableCellSelection(frameRef.current, { select, begin, extend, end }), [select, begin, extend, end]);
  // A press on this table with the add key extends the selection the menu shows.
  const keeps = useCallback((event: PointerEvent) => addsCellRange(event)
    && ((frameRef.current as unknown as HTMLElement | null)?.contains(event.target as Node) ?? false), []);
  rowRefs.current.length = token.rows.length + 1;
  const selectedText = rangeText(token, selection.ranges, context.literalCodex);
  // Ranges of empty cells have nothing to copy, so they are not drawn once let go.
  const ranges = selection.dragging || selectedText ? selection.ranges : NO_RANGES;
  const align = (column: number) => styles[ALIGN_KEYS[aligns[column] ?? "left"]];
  const frame = (column: number) => [
    column === 0 ? null : styles.tableDivider,
    { width: widths[column] ?? metrics.columnMin },
  ];
  // While the table is written, a chunk lands in its last row: a row whose
  // cells, columns and selection are as they were keeps its element. The
  // columns hold still until a row ends (`measuredRows`), so a chunk redraws
  // the row it grew and no other.
  const drawn = useRef<{ context: RenderContext; nodes: NodeReuse["next"] } | null>(null);
  const reuse = nextReuse(drawn, context, open);
  const columns = `${containerWidth === 0}|${limit}|${Object.keys(resized).join(",")}|${widths.join(",")}|${aligns.join(",")}|${cellText ? 1 : 0}`;
  const rowSource = (row: number, cells: readonly Tokens.TableCell[], last: boolean) =>
    `${columns}|${row <= completeRows}|${last ? 1 : 0}|${rowSpan(ranges, row)}|${JSON.stringify(cells.map((cell) => cell.text))}`;
  const cellTokens = (cells: readonly Tokens.TableCell[]) => () => cells.map((cell) => cell.tokens);
  const drawRow = (
    key: string | undefined,
    row: number,
    cellPrefix: string,
    cells: readonly Tokens.TableCell[],
    rowStyle: ViewStyle,
    cellStyle: TextStyle,
    last: boolean,
  ) => (
    <View key={key} ref={(node) => { rowRefs.current[row] = node; }} style={[rowStyle, row > 0 && row % 2 === 0 && styles.tableRowAlternate, last && styles.tableRowLast]}>
      {cells.map((cell, column) => {
        const cellKey = `${cellPrefix}${column}`;
        const selected = rangeHas(ranges, row, column);
        const image = cellImagePath(cell);
        if (image) {
          return <View key={cellKey} testID={TABLE_CELL_TEST_ID}
            {...(Platform.OS === "web" ? { dataSet: { tableCellRow: row, tableCellColumn: column } } : {})}
            style={[...frame(column), selected && { backgroundColor: context.tokens.textSelection }]}>
            <LocalImage path={image} context={context} />
          </View>;
        }
        const automatic = containerWidth === 0 && row <= completeRows && resized[column] === undefined;
        // One Text per cell: on iOS and Android the frame takes the touches
        // and finds the cell from its rows and column starts.
        return (
          <CellText
            key={cellKey}
            testID={TABLE_CELL_TEST_ID}
            // On iOS and Android a held cell starts a range, which the
            // platform's own text selection would take over.
            onLayout={automatic ? (event) => measure(column, event) : undefined}
            selectable={Platform.OS === "web" || cellText} {...selectionColorProps()}
            {...contentTextProps()}
            {...(Platform.OS === "web" ? { dataSet: {
              tableCellRow: row, tableCellColumn: column, ...(selected ? { imageOmitBackground: "true" } : {}),
            } } : {})}
            style={[
              cellStyle,
              align(column),
              ...frame(column),
              automatic && (Platform.OS === "web"
                ? { minWidth: "max-content", whiteSpace: "pre" } as unknown as TextStyle
                : { width: "auto", minWidth: widths[column], flexShrink: 0 }),
              contentTextStyle(),
              selected && { backgroundColor: context.tokens.textSelection },
            ]}
          >
            {renderInline(cell.tokens, context, cellKey)}
          </CellText>
        );
      })}
    </View>
  );

  const outerRef = useRef<View>(null);
  const corner = useStickyCorner(outerRef);
  const handleOuterLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    const nextWidth = Math.floor(width);
    // Web can report the outer layout before the cells. Read their intrinsic
    // widths together before the first fitted render removes max-content.
    if (Platform.OS === "web" && containerWidth === 0 && nextWidth > 0 && typeof HTMLElement !== "undefined" && frameRef.current instanceof HTMLElement) {
      const intrinsic: Record<number, number> = {};
      for (const cell of frameRef.current.querySelectorAll<HTMLElement>("[data-table-cell-column]")) {
        const column = Number(cell.dataset.tableCellColumn);
        intrinsic[column] = Math.max(intrinsic[column] ?? 0, Math.ceil(cell.getBoundingClientRect().width));
      }
      setMeasured(intrinsic);
    }
    if (nextWidth > 0) setContainerWidth(nextWidth);
    corner.onHeight?.(height);
  }, [containerWidth, corner.onHeight]);
  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setScrollX(event.nativeEvent.contentOffset.x);
  }, []);
  // Over the scroller rather than in it: a scroller clips what passes its
  // edges, and the open menu's border and shadow reach past the left one.
  const menu = (
    <TableCopyMenu source={source} frame={frameRef} tokens={context.tokens}
      selected={selectedText && !selection.dragging ? {
        text: selectedText,
        translationText: () => rangeText(token, ranges, context.literalCodex, "translate"),
        imageRows: () => rowRefs.current.flatMap((view, row) => {
          if (row !== 0 && !ranges.some(({ top, bottom }) => row >= top && row <= bottom)) return [];
          if (!view) throw new Error("A selected table row is not on screen");
          return [view as unknown as HTMLElement];
        }),
        dismiss: selection.dismiss,
        keeps,
      } : undefined} />
  );
  return (
    <View ref={outerRef} style={copyStyles.outer} onLayout={handleOuterLayout}>
      {Platform.OS === "web" ? <StickyCorner top={corner.top}>{menu}</StickyCorner> : null}
      {/* The platform indicator, shown while scrolling: nothing to draw or
          measure until then. */}
      <ScrollView horizontal showsHorizontalScrollIndicator style={[styles.tableScroll, Platform.OS === "web" && copyStyles.underWebCorner]}
        contentContainerStyle={[styles.tableContent, copyStyles.content]}
        scrollEnabled={!selection.dragging}
        onScroll={maxScroll > 2 ? handleScroll : undefined}
        scrollEventThrottle={32}>
        <View ref={frameRef} testID="markdown-table-frame" style={styles.tableFrame} {...(cellText ? {} : selection.frameProps)}>
          {reuseNode(reuse, `${keyPrefix}h`, rowSource(0, token.header, token.rows.length === 0),
            cellTokens(token.header), () => drawRow(undefined, 0, `${keyPrefix}h`, token.header, styles.tableHeaderRow,
              styles.tableHeaderCell, token.rows.length === 0))}
          {token.rows.map((row, rowIndex) => {
            const rowKey = `${keyPrefix}r${rowIndex}`;
            const last = rowIndex === token.rows.length - 1;
            return reuseNode(reuse, rowKey, rowSource(rowIndex + 1, row, last), cellTokens(row),
              () => drawRow(rowKey, rowIndex + 1, `${rowKey}c`, row, styles.tableRow, styles.tableCell, last));
          })}
          {Platform.OS === "web" && widths.map((width, column) => (
            <TableResizeHandle key={column} left={columnStarts[column]! + width - TABLE_DIVIDER_WIDTH}
              width={width} minWidth={metrics.columnMin}
              onResize={(next) => setResized((previous) => ({ ...previous, [column]: next }))} />
          ))}
        </View>
      </ScrollView>
      {showOverflowHint ? (
        <View testID="markdown-table-overflow-hint" pointerEvents="none"
          style={[copyStyles.overflowShadow, overflowShadowPaint(context.tokens.isDark)]} />
      ) : null}
      {Platform.OS === "web" ? null : corner.motion ? (
        <Animated.View testID="table-sticky-corner" pointerEvents="box-none" style={[copyStyles.nativeCorner, corner.motion]}>{menu}</Animated.View>
      ) : menu}
    </View>
  );
}

/**
 * The gap between a pinned corner control and the top of its scroller, or
 * the scroller's own pinned header.
 */
export const STICKY_CORNER_GAP = space.sm;

/**
 * The table's corner control stays at the top of the scroller while the
 * table passes under it. On the web the browser pins it (`position:
 * sticky`), in any scroller: the host's timeline, the details panel, the task
 * details. On iOS and Android a scroller the plugin owns hands down its
 * offset on the native driver (`ui/scroll-sticky.ts`) and the control moves
 * by a transform; in the host's timeline, which gives plugins no scroll
 * events, it stays at the table's corner, with no view of its own around it.
 */
function useStickyCorner(outer: RefObject<View | null>): {
  onHeight?(nextHeight: number): void;
  motion?: object;
  top: number;
} {
  const sticky = useContext(ScrollStickyContext);
  const source = Platform.OS === "web" ? null : sticky?.source ?? null;
  const inset = sticky?.inset ?? 0;
  const height = useRef(0);
  const [geometry, setGeometry] = useState<{ top: number; height: number } | null>(null);
  const relocate = useCallback(() => {
    const node = outer.current;
    if (!source || !node) return;
    source.locate(node, (top) => {
      const next = { top, height: height.current };
      if (!Number.isFinite(top) || next.height <= 0) return;
      setGeometry((previous) => previous && Math.abs(previous.top - next.top) < 0.5
        && Math.abs(previous.height - next.height) < 0.5 ? previous : next);
    });
  }, [source, outer]);
  useEffect(() => source?.subscribe(relocate), [source, relocate]);
  const onHeight = useCallback((nextHeight: number) => {
    height.current = nextHeight;
    relocate();
  }, [relocate]);
  // Always an animated node once a scroller hands down its offset: under
  // Fabric a view whose animated transform is swapped for a static one keeps
  // its last position.
  const motion = useMemo(() => {
    if (!source) return undefined;
    return { transform: [{ translateY: pinnedTranslate(source.scrollY, geometry, FLOAT.control, inset, STICKY_CORNER_GAP) }] };
  }, [source, geometry, inset]);
  return { onHeight: source ? onHeight : undefined, motion, top: inset + STICKY_CORNER_GAP };
}

/**
 * Web: in the table's flow, so the browser can pin it, as tall as the
 * control, so it stops where its bottom meets the table's. The scroller
 * after it is pulled up by as much (`underWebCorner`) and runs under it: a
 * negative margin on the corner itself would let the browser carry it that
 * far past the table's end, since a sticky box is held to its container by
 * its margin box.
 */
function StickyCorner({ top, children }: { top: number; children: ReactNode }) {
  return <View testID="table-sticky-corner" pointerEvents="box-none" style={[copyStyles.webCorner, { top }]}>{children}</View>;
}

/**
 * The center of a table's header line from the table's top: the corner
 * control's room, the frame's border and the header cell's padding.
 */
export function tableFirstLineCenter(cellLineHeight: number): number {
  return CORNER_ROOM + TABLE_DIVIDER_WIDTH + TABLE_CELL_PADDING_Y + cellLineHeight / 2;
}

const OVERFLOW_SHADOW_WIDTH = space.lg;

/**
 * An inner shadow on the scroller's right edge: the table runs on under it.
 * Black at alpha 0 for the clear stop, since native interpolates
 * `transparent` unpremultiplied; the stops ease in like a blurred shadow
 * instead of a straight ramp.
 */
function overflowShadowPaint(isDark: boolean): ViewStyle {
  const peak = isDark ? 0.45 : 0.12;
  const stop = (share: number, at: number) => `rgba(0, 0, 0, ${+(peak * share).toFixed(3)}) ${at}%`;
  const image = `linear-gradient(to right, ${stop(0, 0)}, ${stop(0.2, 45)}, ${stop(0.55, 75)}, ${stop(1, 100)})`;
  return (Platform.OS === "web" ? { backgroundImage: image } : { experimental_backgroundImage: image }) as ViewStyle;
}

const copyStyles = StyleSheet.create({
  outer: { position: "relative" },
  webCorner: { position: "sticky", height: FLOAT.control, zIndex: 1 } as unknown as ViewStyle,
  underWebCorner: { marginTop: -FLOAT.control },
  nativeCorner: { position: "absolute", top: 0, left: 0, right: 0, height: FLOAT.control },
  // From the frame's top to its bottom: the scroller's gutter, less the
  // pull of its negative bottom margin, stays clear.
  overflowShadow: {
    position: "absolute",
    top: CORNER_ROOM,
    right: 0,
    bottom: TABLE_SCROLL_GUTTER - TABLE_SCROLL_PULL,
    width: OVERFLOW_SHADOW_WIDTH,
  },
  content: {
    paddingTop: CORNER_ROOM,
    paddingLeft: CORNER_ROOM,
  },
});
