import React, { Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Dimensions,
  Platform,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type TextLayoutEvent,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { space, type ExtendedThemeTokens } from "../components/theme-tokens";
import { diffLineNumbers } from "../components/diff-lines";
import { MAX_CODE_BYTES, MAX_CODE_LINES, MAX_LINE_CHARS } from "../../shared/highlight-limits";
import { useHighlightedLines } from "../highlight";
import { lineNumberWidth, renderShikiLine } from "../components/syntax-highlight";
import { selectionCodeText, selectionSurface } from "../components/selection-actions";
import { surfaceProps } from "../components/view-props";
import { bindSelectionScopeElement, selectionScopeDataSet, SelectionTranslationContext } from "../translation/selection";
import { unselectable } from "../components/selection";
import { useEnhancerPreferences } from "../preferences";
import { usePreviewWraps } from "./hover-preview";
import { SelectableSpan, SelectableText } from "./prose-text";
import { TextZoomContext, isZoomed, zoomTextStyle, zoomTokens } from "./text-zoom";
import { LineSelectionMenu, useLineSelection } from "./line-selection";
import { PreviewScrollerContext, PreviewViewportContext } from "./preview-scroller";
import { textChunks, DIFF_TEXT_CHUNK_LINES, TEXT_CHUNK_CHARS, TEXT_CHUNK_LINES, type TextChunk } from "./text-chunks";

/** A line as laid out: its text, ending in `\n` where a source line ends, and its box where the platform says. */
export interface VisualLine {
  text: string;
  y?: number;
  height?: number;
}

/**
 * The top of each source line, from the lines the text was laid out in. A
 * source line starts the text and follows every laid-out line that ends in
 * `\n`; a wrapped line's continuations add none. iOS reports only each line's
 * text, so a line without `y` sits at its index times the line height, which
 * holds for code at one size. Null when the count does not match, so a stale
 * layout is ignored.
 */
export function sourceLineTops(visual: readonly VisualLine[], lineHeight: number, count: number): number[] | null {
  const tops: number[] = [];
  let starts = true;
  visual.forEach((line, index) => {
    if (starts) tops.push(line.y ?? index * lineHeight);
    starts = line.text.endsWith("\n");
  });
  return tops.length === count ? tops : null;
}

/** The bottom of the last laid-out line: where the platform puts it, or a line height below its top. */
export function layoutBottom(visual: readonly VisualLine[], lineHeight: number): number {
  const last = visual[visual.length - 1];
  if (!last) return 0;
  return (last.y ?? (visual.length - 1) * lineHeight) + (last.height ?? lineHeight);
}

/**
 * The top of each of `count` lines: where the last layout put them, then a
 * line height apart below the last one it saw. Output grows at its end, so a
 * line that just arrived has its place before the text reports its layout,
 * and a report that says the same can be dropped.
 */
export function placeLineTops(measured: readonly number[] | null, count: number, lineHeight: number): number[] {
  const known = measured ? Math.min(measured.length, count) : 0;
  const tops = measured ? measured.slice(0, known) : [];
  const from = known > 0 ? tops[known - 1]! : -lineHeight;
  for (let index = known; index < count; index++) tops.push(from + (index - known + 1) * lineHeight);
  return tops;
}

/** Whether two placements put every line within half a pixel of each other. */
export function sameLineTops(a: readonly number[], b: readonly number[] | null): boolean {
  if (!b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (!(Math.abs(a[index]! - b[index]!) < 0.5)) return false;
  return true;
}

/**
 * The same tops on web, where text reports no layout: the first character of
 * each source line, measured with a range. An empty line is its own `\n`,
 * which may have no box; it then sits one line below the line before. So
 * does a last line left empty by a final `\n`, as most files end: it has no
 * character at all, and without it the count never matched, which left every
 * number a line height below the last whatever the lines wrapped to.
 */
export function measureWebTops(root: HTMLElement, lineHeight: number, count: number): number[] | null {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const tops: number[] = [];
  let starts = true;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    for (let index = 0; index < text.length; index++) {
      if (starts) {
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const box = range.getClientRects()[0];
        tops.push(box ? box.top : Number.NaN);
      }
      starts = text[index] === "\n";
    }
  }
  if (starts && tops.length > 0) tops.push(Number.NaN);
  if (tops.length !== count || !Number.isFinite(tops[0])) return null;
  // A glyph box sits inside its line by half the leading; the first line is at 0.
  const first = tops[0]!;
  for (let index = 0; index < tops.length; index++) {
    tops[index] = Number.isFinite(tops[index]) ? tops[index]! - first : tops[index - 1]! + lineHeight;
  }
  return tops;
}

export function SourcePreviewLines({ filename, ...props }: PreviewLinesProps & { filename: string }) {
  const { tokens, text } = props;
  // Skip obvious oversize requests before hashing or transferring the file.
  // The daemon checks the exact UTF-8 byte count.
  const oversized = useMemo(() => text.length > MAX_CODE_BYTES || props.lines.length > MAX_CODE_LINES
    || props.lines.some((line) => line.length > MAX_LINE_CHARS), [text, props.lines]);
  const { lines } = useHighlightedLines({ code: oversized ? "" : text, filename, dark: tokens.isDark });
  const renderLine = useCallback((line: string, index: number) => {
    const runs = lines?.[index];
    if (!runs || runs.map((run) => run.text).join("") !== line) return <SelectableSpan>{line}</SelectableSpan>;
    return renderShikiLine(runs, tokens, SelectableSpan);
  }, [lines, tokens]);
  return <PreviewLines {...props} renderLine={lines ? renderLine : undefined} />;
}

interface PreviewLinesProps {
  /** Full text used to determine whether to chunk native previews. */
  text: string;
  lines: readonly string[];
  /** The text's own style (font, size, colour). */
  style: TextStyle;
  tokens: ExtendedThemeTokens;
  /** One line's runs, when the content is coloured; plain text otherwise. */
  renderLine?(line: string, index: number): ReactNode;
  /** A diff is numbered with the file's own lines, its chrome left blank. */
  diff?: boolean;
  /** Semantic row fills take precedence over alternating preview stripes. */
  lineBackgrounds?: readonly (string | undefined)[];
  /** The number of the first line, for a read of part of a file. */
  firstLine?: number;
  /** False for lines that are no file's lines, which get no number column. */
  numbered?: boolean;
}

/**
 * A file, a diff or a command's output in a preview panel, numbered and
 * shaded every other line as the reader set them (Preview panel settings).
 * Small previews and web keep one selectable text. Large native previews
 * load bounded text views near the scrollport and retain the views already
 * read; native selections span the lines within each text view. Shading and
 * numbers are placed from where that text laid each source line out.
 */
export function PreviewLines(props: PreviewLinesProps) {
  const scope = useContext(SelectionTranslationContext);
  const bindScope = useCallback((node: View | null) => {
    if (!node || !scope) return;
    bindSelectionScopeElement(node, scope);
    return () => bindSelectionScopeElement(node, null);
  }, [scope]);
  if (Platform.OS !== "web" && (props.lines.length > TEXT_CHUNK_LINES * 4 || props.text.length > TEXT_CHUNK_CHARS)) {
    return <ChunkedPreviewLines {...props} />;
  }
  const scopeData = Platform.OS === "web" ? selectionScopeDataSet(scope) : null;
  if (scopeData) return <View ref={bindScope} {...surfaceProps(selectionSurface, { dataSet: scopeData } as never)}><PreviewLinesBody {...props} /></View>;
  return <PreviewLinesBody {...props} />;
}

/** Each native text view owns a bounded attributed string and its own layout. */
function ChunkedPreviewLines(props: PreviewLinesProps) {
  const scroller = useContext(PreviewScrollerContext);
  const viewport = useContext(PreviewViewportContext);
  const zoom = useContext(TextZoomContext);
  const tokens = zoomTokens(props.tokens, zoom);
  const wraps = usePreviewWraps();
  const root = useRef<View>(null);
  const chunks = useMemo(() => textChunks(props.lines, props.diff ? DIFF_TEXT_CHUNK_LINES : TEXT_CHUNK_LINES), [props.lines, props.diff]);
  const numbers = useMemo(() => props.diff ? diffLineNumbers(props.lines)
    : props.lines.map((_, index) => (props.firstLine ?? 1) + index), [props.diff, props.lines, props.firstLine]);
  const gutter = lineNumberWidth(numbers.reduce<number>((max, number) => Math.max(max, number ?? 0), 0), tokens.typography.mono.size);
  const [width, setWidth] = useState(0);
  // Mount enough leading chunks on the first render to cover the initial
  // viewport before the drawer slides in, so visible chunks do not mount mid-slide
  // and remount on iOS when the drawer comes to rest.
  const [loaded, setLoaded] = useState(() => initialLoadedChunks(chunks, {
    width: Dimensions.get("window").width || 320,
    lineHeight: tokens.typography.mono.lineHeight,
    fontSize: tokens.typography.mono.size,
    wraps,
  }, Dimensions.get("window").height || 800));
  // Loaded chunks stay mounted. Only new placeholders need viewport probes.
  const complete = useMemo(() => chunks.every((chunk) => loaded.has(`${chunk.from}:${chunk.offset}`)), [chunks, loaded]);
  const layouts = useRef(new Map<string, { y: number; height: number }>());
  const frame = useRef<number | null>(null);
  const alive = useRef(false);
  const { lineHeight, size: fontSize } = tokens.typography.mono;
  const estimates = useMemo(() => chunks.map((chunk) =>
    estimatedChunkHeight(chunk, { width, lineHeight, fontSize, wraps })), [chunks, width, lineHeight, fontSize, wraps]);
  const latest = useRef({ chunks, estimates });
  latest.current = { chunks, estimates };
  const measure = useCallback(() => {
    if (complete || !viewport || !scroller || !root.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      root.current?.measure((_x, _y, _width, _height, _pageX, top) => {
        scroller.measure((bodyTop, height) => {
          if (!alive.current || height <= 0) return;
          const from = bodyTop - top - height / 2;
          const to = from + height * 2;
          const visible: string[] = [];
          let y = 0;
          latest.current.chunks.forEach((chunk, index) => {
            const key = `${chunk.from}:${chunk.offset}`;
            const layout = layouts.current.get(key);
            const size = layout?.height ?? latest.current.estimates[index]!;
            const at = layout?.y ?? y;
            if (at < to && at + size > from) visible.push(key);
            y = at + size;
          });
          setLoaded((before) => visible.every((key) => before.has(key)) ? before : new Set([...before, ...visible]));
        });
      });
    });
  }, [complete, scroller, viewport]);
  useEffect(() => {
    if (complete) return;
    alive.current = true;
    const release = viewport?.subscribe(measure);
    measure();
    return () => {
      alive.current = false;
      release?.();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [complete, viewport, measure]);
  useEffect(measure, [measure, chunks, width, wraps, tokens]);
  return <View ref={root} collapsable={false} testID="preview-text-chunks" onLayout={(event) => {
    setWidth(event.nativeEvent.layout.width);
    measure();
  }}>
    {chunks.map((chunk, index) => {
      const key = `${chunk.from}:${chunk.offset}`;
      return <View key={key} testID="preview-text-chunk" onLayout={(event) => {
        const { y, height } = event.nativeEvent.layout;
        layouts.current.set(key, { y, height });
        measure();
      }}>
        {!viewport || loaded.has(key) ? <PreviewChunk props={props} chunk={chunk} numbers={numbers} gutter={gutter} />
          : <View testID="preview-text-placeholder" style={{ height: estimates[index] }} />}
      </View>;
    })}
  </View>;
}

function initialLoadedChunks(
  chunks: readonly TextChunk[],
  layout: { width: number; fontSize: number; lineHeight: number; wraps: boolean },
  targetHeight: number,
): Set<string> {
  const keys = new Set<string>();
  let y = 0;
  for (const chunk of chunks) {
    keys.add(`${chunk.from}:${chunk.offset}`);
    y += estimatedChunkHeight(chunk, layout);
    if (y >= targetHeight) break;
  }
  if (keys.size === 0) keys.add("0:0");
  return keys;
}

function estimatedChunkHeight(chunk: TextChunk, layout: { width: number; fontSize: number; lineHeight: number; wraps: boolean }): number {
  const columns = Math.max(1, Math.floor((layout.width || 320) / (layout.fontSize * 0.62)) - 8);
  return chunk.lines.reduce((rows, line) => rows + (layout.wraps ? Math.max(1, Math.ceil(line.length / columns)) : 1), 0) * layout.lineHeight;
}

const PreviewChunk = memo(function PreviewChunk({ props, chunk, numbers, gutter }: {
  props: PreviewLinesProps; chunk: TextChunk; numbers: readonly (number | null)[]; gutter: number;
}) {
  // Minified lines are plain text, not thousands of attributed runs. Each
  // continuation retains its source line's fill and copies that complete line.
  const splitLine = props.lines[chunk.from]!.length > TEXT_CHUNK_CHARS;
  const renderLine = useCallback((line: string, index: number) => props.renderLine!(line, chunk.from + index), [props.renderLine, chunk.from]);
  return <PreviewLinesBody {...props} text={chunk.text} lines={chunk.lines}
    renderLine={props.renderLine && !splitLine ? renderLine : undefined}
    lineNumbers={chunk.lines.map((_, index) => chunk.offset > 0 ? null : numbers[chunk.from + index] ?? null)}
    lineBackgrounds={props.lineBackgrounds ? chunk.lines.map((_, index) => props.lineBackgrounds![chunk.from + index]) : undefined}
    selectionLines={splitLine ? [props.lines[chunk.from]!] : chunk.lines}
    stripeOffset={chunk.from} gutterWidth={gutter} />;
}, (before, after) => {
  if (before.chunk.text !== after.chunk.text || before.chunk.from !== after.chunk.from || before.chunk.offset !== after.chunk.offset
    || before.gutter !== after.gutter || before.props.tokens !== after.props.tokens || before.props.style !== after.props.style
    || before.props.renderLine !== after.props.renderLine || before.props.numbered !== after.props.numbered || before.props.diff !== after.props.diff) return false;
  const previousLine = before.props.lines[before.chunk.from]!;
  const nextLine = after.props.lines[after.chunk.from]!;
  if ((previousLine.length > TEXT_CHUNK_CHARS || nextLine.length > TEXT_CHUNK_CHARS) && previousLine !== nextLine) return false;
  return before.chunk.lines.every((_, index) => {
    const source = before.chunk.from + index;
    return before.numbers[source] === after.numbers[source] && before.props.lineBackgrounds?.[source] === after.props.lineBackgrounds?.[source];
  });
});

function PreviewLinesBody({ lines, style: given, tokens: rowTokens, renderLine, diff = false, lineBackgrounds, firstLine = 1, numbered = true,
  lineNumbers, stripeOffset = 0, gutterWidth, selectionLines = lines }: PreviewLinesProps & {
  lineNumbers?: readonly (number | null)[];
  stripeOffset?: number;
  gutterWidth?: number;
  selectionLines?: readonly string[];
}) {
  // The drawer's pinch zoom. A caller that built `style` from unzoomed tokens
  // gets it moved here; one that zoomed its tokens built a zoomed style.
  const zoom = useContext(TextZoomContext);
  const tokens = zoomTokens(rowTokens, zoom);
  const ownZoom = isZoomed(rowTokens) ? 0 : zoom;
  const style = useMemo(() => zoomTextStyle(given, ownZoom), [given, ownZoom]);
  const { previewLineNumbers } = useEnhancerPreferences();
  const wraps = usePreviewWraps();
  const lineHeight = tokens.typography.mono.lineHeight;
  const numbers = useMemo(
    () => (!previewLineNumbers || !numbered ? null : lineNumbers ?? (diff ? diffLineNumbers(lines) : lines.map((_, index) => firstLine + index))),
    [previewLineNumbers, numbered, diff, lines, firstLine, lineNumbers],
  );
  // Streamed output grows at its end: a line drawn before is drawn again only
  // when it changed, so a chunk costs its own lines, not the whole output's.
  const drawn = useRef<{ renderLine: PreviewLinesProps["renderLine"]; lines: readonly string[]; nodes: ReactNode[] } | null>(null);
  const content = useMemo(
    () => {
      if (!renderLine) return lines.join("\n");
      const before = drawn.current?.renderLine === renderLine ? drawn.current : null;
      const nodes = lines.map((line, index) => {
        const last = index === lines.length - 1;
        if (before && before.lines[index] === line && (index === before.lines.length - 1) === last) return before.nodes[index];
        // The newline is a run of its own: on iOS the text view takes its
        // text from runs, and a bare string beside them never reaches it.
        return <Fragment key={index}>{renderLine(line, index)}{last ? null : <SelectableSpan>{"\n"}</SelectableSpan>}</Fragment>;
      });
      drawn.current = { renderLine, lines, nodes };
      return nodes;
    },
    [renderLine, lines],
  );

  // Lines the text has not laid out yet each take one line below the last it
  // did, so a streamed line is placed in the commit that brings it. A layout
  // that agrees with that costs no second commit. On a phone the text's own
  // layout gives the bottom too, so a layout costs one commit, not two; web
  // reads it from the box.
  const [measured, setMeasured] = useState<{ tops: number[]; bottom: number | null } | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const tops = useMemo(() => placeLineTops(measured?.tops ?? null, lines.length, lineHeight), [measured, lines.length, lineHeight]);
  const bottom = Math.max(measured?.bottom ?? height ?? 0, (tops[tops.length - 1] ?? -lineHeight) + lineHeight);
  const shown = useRef({ tops, bottom });
  shown.current = { tops, bottom };
  const contentRef = useRef<View>(null);
  const selection = useLineSelection({ enabled: previewLineNumbers && numbered, lines: selectionLines, tops, bottom, contentRef });
  // A layout of other lines than these (`null`) is stale: the last one stands.
  const place = useCallback((next: number[] | null, nextBottom: number | null) => {
    if (!next) return;
    if (sameLineTops(shown.current.tops, next) && (nextBottom === null || Math.abs(nextBottom - shown.current.bottom) < 0.5)) return;
    setMeasured({ tops: next, bottom: nextBottom });
  }, []);
  const onTextLayout = useCallback((event: TextLayoutEvent) => {
    const visual = (event.nativeEvent.lines as ReadonlyArray<VisualLine | string>)
      .map((line) => (typeof line === "string" ? { text: line } : line));
    place(sourceLineTops(visual, lineHeight, lines.length), layoutBottom(visual, lineHeight));
  }, [place, lineHeight, lines.length]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    const tops = shown.current.tops;
    if (Math.abs(Math.max(next, (tops[tops.length - 1] ?? -lineHeight) + lineHeight) - shown.current.bottom) < 0.5) return;
    setHeight(next);
  }, [lineHeight]);
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const root = contentRef.current as unknown as HTMLElement | null;
    if (!root?.ownerDocument?.defaultView) return;
    const measure = () => place(measureWebTops(root, lineHeight, lines.length), null);
    measure();
    // A new width rewraps the lines; fonts settling move them too.
    const observer = new root.ownerDocument.defaultView.ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [place, lineHeight, lines.length, content]);
  // A commit that only moves the numbers or the shading keeps this element,
  // so the text, hundreds of lines in one view, is not laid out again.
  const textStyle = useMemo(() => [style, styles.clear], [style]);
  const body = useMemo(
    () => <SelectableText {...selectionCodeText} style={textStyle} onTextLayout={onTextLayout}>{content}</SelectableText>,
    [textStyle, onTextLayout, content],
  );

  const gutter = numbers ? gutterWidth ?? lineNumberWidth(numbers.reduce<number>((max, n) => Math.max(max, n ?? 0), 0), tokens.typography.mono.size) : 0;
  return (
    <View testID="preview-lines" style={styles.row}>
      {numbers ? (
        // The gutter owns hit testing so native locationY is relative to the
        // whole column, never an individual number. Numbers stay out of copies.
        <View ref={selection.gutterRef} {...selection.gutterProps} pointerEvents="box-only"
          testID="preview-line-numbers" style={[styles.gutter, { width: gutter }, !wraps && stickyGutter(tokens)]}>
          {selection.band ? <View testID="preview-gutter-selection" pointerEvents="none"
            style={[styles.stripe, selection.band, { backgroundColor: tokens.textSelection }]} /> : null}
          {numbers.map((number, index) => (
            <Text key={index} selectable={false}
              style={[styles.number, {
                top: tops[index],
                fontSize: tokens.typography.mono.size - 2,
                lineHeight,
                // A selected line's number stands out, as in an editor.
                color: selection.range && index >= selection.range.from && index <= selection.range.to
                  ? tokens.foreground : tokens.syntax.comment,
                fontFamily: tokens.fontMono,
              }]}>
              {number ?? ""}
            </Text>
          ))}
        </View>
      ) : null}
      <View ref={contentRef} onLayout={Platform.OS === "web" ? onLayout : undefined}
        onTouchStart={Platform.OS !== "web" ? selection.dismiss : undefined}
        style={wraps ? styles.wrapped : styles.unwrapped}>
        <View testID="preview-line-stripes" pointerEvents="none" style={StyleSheet.absoluteFill}>
          {tops.map((top, index) => {
            const backgroundColor = lineBackgrounds?.[index] ?? ((index + stripeOffset) % 2 === 1 ? tokens.row.stripe : undefined);
            return backgroundColor ? <View key={index} style={[styles.stripe, {
              top,
              height: (tops[index + 1] ?? bottom) - top,
              backgroundColor,
            }]} /> : null;
          })}
        </View>
        {selection.selectionStyle ? (
          <View testID="preview-line-selection" pointerEvents="none" style={[
            styles.stripe, selection.selectionStyle, { backgroundColor: tokens.textSelection },
          ]} />
        ) : null}
        {body}
      </View>
      {selection.menuTop !== null ? (
        <LineSelectionMenu top={selection.menuTop} text={selection.selectedText} tokens={tokens} dismiss={selection.dismiss} />
      ) : null}
    </View>
  );
}

/** Pinned to the scroller's left edge on web, over a fill so lines pass under it. */
function stickyGutter(tokens: ExtendedThemeTokens): ViewStyle | null {
  if (Platform.OS !== "web") return null;
  return { position: "sticky", left: 0, zIndex: 1, backgroundColor: tokens.surface0 } as unknown as ViewStyle;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch" },
  gutter: { flexShrink: 0 },
  number: { position: "absolute", left: 0, right: 0, textAlign: "right", paddingRight: space.sm, fontVariant: ["tabular-nums"], ...unselectable },
  wrapped: { flex: 1, minWidth: 0 },
  // In the sideways scroller the text sizes to its longest line: `flex: 1`
  // would map to a zero basis on web and wrap every word. A phone caps the
  // scroller's width (`MAX_UNWRAPPED_WIDTH`), and the text gives the
  // numbers their room inside it.
  unwrapped: { flexGrow: 1, flexShrink: Platform.OS === "web" ? 0 : 1, minWidth: 0 },
  stripe: { position: "absolute", left: 0, right: 0 },
  // iOS draws the text in a UITextView, which keeps UIKit's own fill unless
  // told otherwise and would hide the shading behind it.
  clear: { backgroundColor: "transparent" },
});
