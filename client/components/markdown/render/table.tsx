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
import { space, withAlpha } from "../../theme-tokens";
import { TableResizeHandle } from "./table-resize";
import {
  ALIGN_KEYS,
  CHAR_RATIO_MONO,
  CHAR_RATIO_UI,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_Y,
  TABLE_DIVIDER_WIDTH,
  type VariantMetrics,
} from "./styles";
import { selectionColorProps } from "../../text-selection";

/**
 * React Native offers no synchronous text measurement, so a column's width is
 * estimated from its longest cell and clamped to the variant's range, then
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
    let longest = inlineWidth(token.header[column]?.tokens, cellSize, ratio) * 1.06;
    for (let index = 0; index < rows; index++) {
      const cell = token.rows[index]?.[column];
      if (cell === undefined) continue;
      const width = inlineWidth(cell.tokens, cellSize, ratio);
      if (width > longest) longest = width;
    }
    const estimate = Math.ceil(longest) + TABLE_CELL_PADDING * 2 + 2;
    const extra = metrics.tableGap + (column === 0 ? 0 : TABLE_DIVIDER_WIDTH);
    widths.push(Math.min(metrics.columnMax, Math.max(metrics.columnMin, estimate)) + extra);
  }
  return widths;
}

/**
 * Proportionally shrinks columns wider than their minimum so tables that fit
 * within the measured chat column do not clip on macOS (where overlay
 * scrollbars hide when idle). Columns narrower than their floor are never
 * stretched, and tables whose minimum widths still exceed the container keep
 * their floors and scroll horizontally.
 */
export function fitColumnWidths(natural: readonly number[], containerWidth: number, metrics: VariantMetrics): number[] {
  if (containerWidth <= 0 || natural.length === 0) return [...natural];
  const budget = Math.floor(containerWidth - CORNER_ROOM - TABLE_DIVIDER_WIDTH * 2);
  const total = natural.reduce((sum, width) => sum + width, 0);
  if (budget <= 0 || total <= budget) return [...natural];
  const floors = natural.map((width, column) =>
    Math.min(width, metrics.columnMin + metrics.tableGap + (column === 0 ? 0 : TABLE_DIVIDER_WIDTH)),
  );
  const reducible = natural.map((width, column) => Math.max(0, width - floors[column]!));
  const totalReducible = reducible.reduce((sum, amount) => sum + amount, 0);
  if (totalReducible <= 0) return [...natural];
  const excess = Math.min(total - budget, totalReducible);
  const exactCuts = reducible.map((amount) => (amount / totalReducible) * excess);
  const cuts = exactCuts.map((cut) => Math.floor(cut));
  let remainder = Math.round(excess - cuts.reduce((sum, cut) => sum + cut, 0));
  const order = exactCuts
    .map((cut, column) => ({ column, frac: cut - cuts[column]! }))
    .sort((a, b) => b.frac - a.frac);
  for (const { column } of order) {
    if (remainder <= 0) break;
    if (cuts[column]! < reducible[column]!) {
      cuts[column]! += 1;
      remainder -= 1;
    }
  }
  return natural.map((width, column) => Math.max(floors[column]!, width - cuts[column]!));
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

/**
 * A table keeps its own columns and scrolls sideways when the widest row beats
 * the card. Its indicator appears only during scrolling.
 */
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
  const naturalWidths = columnWidths(token, metrics, measuredRows(token, open));
  const widths = fitColumnWidths(naturalWidths, containerWidth, metrics).map((width, column) => resized[column] ?? width);
  const totalTableWidth = widths.reduce((sum, width) => sum + width, 0) + CORNER_ROOM + TABLE_DIVIDER_WIDTH * 2;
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
  const columns = `${widths.join(",")}|${aligns.join(",")}|${cellText ? 1 : 0}`;
  const rowSource = (row: number, cells: readonly Tokens.TableCell[], last: boolean) =>
    `${columns}|${last ? 1 : 0}|${rowSpan(ranges, row)}|${JSON.stringify(cells.map((cell) => cell.text))}`;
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
        // One Text per cell: on iOS and Android the frame takes the touches
        // and finds the cell from its rows and column starts.
        return (
          <CellText
            key={cellKey}
            testID={TABLE_CELL_TEST_ID}
            // On iOS and Android a held cell starts a range, which the
            // platform's own text selection would take over.
            selectable={Platform.OS === "web" || cellText} {...selectionColorProps()}
            {...contentTextProps()}
            {...(Platform.OS === "web" ? { dataSet: {
              tableCellRow: row, tableCellColumn: column, ...(selected ? { imageOmitBackground: "true" } : {}),
            } } : {})}
            style={[
              cellStyle,
              align(column),
              ...frame(column),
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
    if (nextWidth > 0) setContainerWidth(nextWidth);
    corner.onHeight?.(height);
  }, [corner.onHeight]);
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
        <View testID="markdown-table-overflow-hint" pointerEvents="none" style={copyStyles.overflowFade}>
          {OVERFLOW_FADE_ALPHAS.map((alpha, step) => (
            <View key={step} style={{ flex: 1, backgroundColor: withAlpha(context.tokens.surface0, alpha) }} />
          ))}
        </View>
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

// Room for the corner control outside the columns: half its side, so its
// centre sits on the table's corner.
const CORNER_ROOM = FLOAT.control / 2;
const OVERFLOW_FADE_WIDTH = 24;
const OVERFLOW_FADE_ALPHAS = [0.15, 0.4, 0.7, 0.92] as const;

const copyStyles = StyleSheet.create({
  outer: { position: "relative" },
  webCorner: { position: "sticky", height: FLOAT.control, zIndex: 1 } as unknown as ViewStyle,
  underWebCorner: { marginTop: -FLOAT.control },
  nativeCorner: { position: "absolute", top: 0, left: 0, right: 0, height: FLOAT.control },
  overflowFade: {
    position: "absolute",
    top: CORNER_ROOM,
    right: 0,
    bottom: 0,
    width: OVERFLOW_FADE_WIDTH,
    flexDirection: "row",
  },
  content: {
    paddingTop: CORNER_ROOM,
    paddingLeft: CORNER_ROOM,
  },
});
