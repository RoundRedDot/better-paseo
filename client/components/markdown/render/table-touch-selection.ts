import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Platform, type GestureResponderEvent, type View, type ViewProps } from "react-native";
import { holdHostGestures } from "../../../ui/hold-host-gestures";
import { claimContentTouch } from "../../../details/touch-claim";
import { useListScrollLock } from "../../../ui/scroll-anchor";
import { alignColumns, cellRange, indexAt, sameCell, type CellPos, type CellRange } from "./table-range";
import { HOLD_MS, MOVE_SLOP } from "./table-selection";

const DOUBLE_TAP_MS = 300;
const TAP_MS = 250;

interface Tap { time: number; x: number; y: number }

interface Span { anchor: CellPos; focus: CellPos }

const NONE: readonly Span[] = [];

/** The tables with cells selected, each by how it drops them. */
const selected = new Set<() => void>();

/** Drops every table's cell selection. */
export function dismissTableSelections(): void {
  Array.from(selected).forEach((dismiss) => dismiss());
}

let rootTap: Tap | null = null;

/**
 * iOS and Android: a Markdown view's touches, where a tap anywhere drops the
 * tables' cell selections. A scroll keeps them, as a touch that moves or
 * lingers is not a tap. A table's cells and its menu handle their own taps
 * and keep their touch's end from reaching here. Touches outside the plugin's
 * Markdown reach no plugin view.
 */
export const tableSelectionTapProps: Pick<ViewProps, "onTouchStart" | "onTouchEnd" | "onTouchCancel"> = {
  onTouchStart: (event) => {
    const { timestamp: time, pageX: x, pageY: y, touches } = event.nativeEvent;
    rootTap = touches.length === 1 ? { time, x, y } : null;
  },
  onTouchEnd: (event) => {
    const { timestamp: time, pageX: x, pageY: y } = event.nativeEvent;
    const start = rootTap;
    rootTap = null;
    if (start && isTap(start, { time, x, y })) dismissTableSelections();
  },
  onTouchCancel: () => { rootTap = null; },
};

const isTap = (start: Tap, end: Tap) =>
  end.time >= start.time && end.time - start.time <= TAP_MS && Math.hypot(end.x - start.x, end.y - start.y) <= MOVE_SLOP;

interface Press extends Tap {
  timer: ReturnType<typeof setTimeout> | null;
  /** The hold went through: the finger now draws the range. */
  active: boolean;
  /** Where the cells are, measured once the hold goes through. */
  cells?: CellGrid;
}

/** The frame's place on the page and its rows' and columns' starts inside it. */
interface CellGrid {
  origin: { x: number; y: number };
  rows: number[];
  columns: readonly number[];
}

/** Where a native finger is: the table's frame, its rows, and its column starts. */
export interface TableGeometry {
  frame: RefObject<View | null>;
  /** Row views, the header first. */
  rows: RefObject<(View | null)[]>;
  /** Each column's start inside the frame. */
  columns: readonly number[];
}

type FrameTouchProps = Pick<ViewProps, "onTouchStart" | "onTouchMove" | "onTouchEnd" | "onTouchCancel"
  | "onMoveShouldSetResponder" | "onResponderGrant" | "onResponderTerminationRequest">;

/**
 * A table's cell selection: rectangles, each from the cell it began on to the
 * one it reached. A double tap (a double click on web) selects one cell. Holding
 * a cell starts a range that follows the finger across rows and columns; the
 * copy menu waits for the release. Native gestures are recognised here, on
 * the table's frame, which finds the cell under the finger from its rows and
 * column starts, so a cell needs no view of its own; web pointers are
 * recognised in `bindTableCellSelection`, where Command (Ctrl off a Mac) adds
 * a range to the ones already selected, and every range then spans the
 * columns of the last one (`alignColumns`). A range being drawn is the table's touch: in the block details drawer it
 * does not move the drawer.
 */
export function useTableCellSelection(source: string, geometry: TableGeometry) {
  // The last span is the one being drawn.
  const [selection, setSelection] = useState<readonly Span[]>(NONE);
  const [dragging, setDragging] = useState(false);
  const lockList = useListScrollLock();
  const press = useRef<Press | null>(null);
  const previous = useRef<Tap | null>(null);
  const locked = useRef<(() => void) | null>(null);
  const claim = useRef<(() => void) | null>(null);
  const latest = useRef(geometry);
  latest.current = geometry;

  const own = () => {
    if (!claim.current) claim.current = claimContentTouch();
  };
  const disown = () => {
    claim.current?.();
    claim.current = null;
  };
  const start = (cell: CellPos, add: boolean) =>
    setSelection((current) => [...(add ? current : NONE), { anchor: cell, focus: cell }]);
  const dismiss = useCallback(() => { disown(); setSelection(NONE); setDragging(false); }, []);
  const select = useCallback((cell: CellPos) => { start(cell, false); setDragging(false); }, []);
  const begin = useCallback((cell: CellPos, add = false) => { own(); start(cell, add); setDragging(true); }, []);
  const extend = useCallback((cell: CellPos) => {
    setSelection((current) => {
      const last = current[current.length - 1];
      return last && !sameCell(last.focus, cell) ? [...current.slice(0, -1), { ...last, focus: cell }] : current;
    });
  }, []);
  const end = useCallback(() => { disown(); setDragging(false); }, []);
  // Scrolling keeps the selection (its menu pins over it): a tap elsewhere drops it.
  const any = selection.length > 0;
  useEffect(() => {
    if (!any) return;
    selected.add(dismiss);
    return () => { selected.delete(dismiss); };
  }, [any, dismiss]);

  const unlock = () => {
    disown();
    const release = locked.current;
    if (!release) return;
    locked.current = null;
    lockList(false);
    release();
  };
  const cancel = () => {
    const current = press.current;
    press.current = null;
    if (current?.timer) clearTimeout(current.timer);
    unlock();
    return current;
  };
  useEffect(() => { cancel(); previous.current = null; dismiss(); }, [source]);
  useEffect(() => () => { cancel(); }, []);

  const point = (event: GestureResponderEvent): Tap => ({
    time: event.nativeEvent.timestamp,
    x: event.nativeEvent.pageX, y: event.nativeEvent.pageY,
  });
  const near = (a: Tap, b: Tap) => Math.hypot(a.x - b.x, a.y - b.y) <= MOVE_SLOP;
  // The rows and columns are measured only when a cell is needed: once a
  // hold goes through, while the finger is still, and on a double tap. The
  // grid arrives once the frame and every row have answered.
  const measure = (done: (cells: CellGrid) => void) => {
    const { frame, rows, columns } = latest.current;
    const node = frame.current;
    if (!node) return;
    const views = rows.current ?? [];
    const tops: number[] = [];
    let origin: CellGrid["origin"] | undefined;
    let waiting = 1 + views.filter(Boolean).length;
    const answered = () => {
      waiting -= 1;
      if (waiting === 0 && origin) done({ origin, rows: tops, columns });
    };
    node.measure((_x, _y, _width, _height, pageX, pageY) => { origin = { x: pageX, y: pageY }; answered(); });
    views.forEach((row, index) => {
      row?.measureLayout(node, (_left, top) => { tops[index] = top; answered(); }, answered);
    });
  };
  const locate = (cells: CellGrid, at: Tap): CellPos => ({
    row: indexAt(cells.rows, at.y - cells.origin.y),
    column: indexAt(cells.columns, at.x - cells.origin.x),
  });
  const activate = (current: Press) => {
    current.timer = null;
    if (press.current !== current) return;
    current.active = true;
    previous.current = null;
    own();
    lockList(true);
    locked.current = holdHostGestures(latest.current.frame.current);
    measure((cells) => {
      if (press.current !== current) return;
      current.cells = cells;
      begin(locate(cells, current));
    });
  };

  const frameProps: FrameTouchProps = Platform.OS === "web" ? {} : {
    onTouchStart: (event) => {
      cancel();
      if (event.nativeEvent.touches.length !== 1) {
        previous.current = null;
        return;
      }
      const current: Press = { ...point(event), timer: null, active: false };
      current.timer = setTimeout(() => activate(current), HOLD_MS);
      press.current = current;
    },
    onTouchMove: (event) => {
      const current = press.current;
      if (!current) return;
      const at = point(event);
      if (!current.active) {
        // Moving before the hold is a scroll.
        if (!near(current, at)) {
          cancel();
          previous.current = null;
        }
        return;
      }
      if (current.cells) extend(locate(current.cells, at));
    },
    onTouchCancel: () => {
      if (cancel()?.active) end();
      previous.current = null;
    },
    onTouchEnd: (event) => {
      // This table answers its own taps, below; the Markdown view's would land after a double tap's pick.
      event.stopPropagation();
      const start = cancel();
      if (!start) return;
      if (start.active) {
        end();
        return;
      }
      const release = point(event);
      if (release.time - start.time > TAP_MS || !near(start, release)) {
        previous.current = null;
        return;
      }
      // A tap drops the selections, this table's too; a double tap then picks its cell.
      dismissTableSelections();
      const last = previous.current;
      if (last && release.time - last.time <= DOUBLE_TAP_MS && near(last, release)) {
        previous.current = null;
        // Two taps a few points apart can still straddle a cell's edge.
        measure((cells) => {
          const cell = locate(cells, release);
          if (sameCell(locate(cells, last), cell)) select(cell);
        });
      } else previous.current = release;
    },
    // Once the hold goes through, the frame takes the gesture and keeps it,
    // and blocks the native scrollers above it (Android).
    onMoveShouldSetResponder: () => press.current?.active === true,
    onResponderGrant: (() => true) as ViewProps["onResponderGrant"],
    onResponderTerminationRequest: () => press.current?.active !== true,
  };

  const ranges = useMemo<readonly CellRange[]>(
    () => alignColumns(selection.map((span) => cellRange(span.anchor, span.focus))), [selection]);
  return { ranges, dragging, frameProps, dismiss, select, begin, extend, end };
}
