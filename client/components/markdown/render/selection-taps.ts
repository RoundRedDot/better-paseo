import type { GestureResponderEvent, ViewProps } from "react-native";

/**
 * iOS and Android: the selections a Markdown view holds (a double-tapped
 * block, a table's cells) last through scrolling, while their menu stays in
 * reach, and leave on a tap elsewhere. A touch that moves, lingers or is taken
 * by a scroller is a scroll or a hold, not a tap.
 *
 * Plugin views see only touches on themselves: a tap on the host's own
 * controls (the composer, the header) reaches none of this.
 */
export type SelectionKind = "block" | "table";

/** A short touch that stays where it began. */
export const TAP_MS = 250;
export const TAP_SLOP = 10;

export interface TapPoint { time: number; x: number; y: number }

export function isTap(start: TapPoint, end: TapPoint): boolean {
  return end.time >= start.time && end.time - start.time <= TAP_MS
    && Math.hypot(end.x - start.x, end.y - start.y) <= TAP_SLOP;
}

export function tapPoint(event: GestureResponderEvent): TapPoint {
  const { timestamp, pageX, pageY } = event.nativeEvent;
  return { time: timestamp, x: pageX, y: pageY };
}

const held = new Map<() => void, SelectionKind>();

/** Registers a selection's way to drop itself while it is shown; returns the release. */
export function holdSelection(kind: SelectionKind, dismiss: () => void): () => void {
  held.set(dismiss, kind);
  return () => { held.delete(dismiss); };
}

/** Drops the selections shown, all of them or those of one kind, and the first tap of a double tap. */
export function dismissSelections(kind?: SelectionKind): void {
  pending = null;
  Array.from(held).forEach(([dismiss, own]) => { if (!kind || own === kind) dismiss(); });
}

/** A block's first tap, waiting for its second; any tap elsewhere ends the wait. */
let pending: { owner: object; tap: TapPoint } | null = null;

export function notePendingTap(owner: object, tap: TapPoint): void { pending = { owner, tap }; }

/** The owner's waiting first tap, if the last tap anywhere was it; the wait ends either way. */
export function takePendingTap(owner: object): TapPoint | null {
  const last = pending;
  pending = null;
  return last?.owner === owner ? last.tap : null;
}

export function clearPendingTap(owner: object): void {
  if (pending?.owner === owner) pending = null;
}

let rootTap: TapPoint | null = null;

/**
 * A Markdown view's touches: a tap in it drops the selections. A block or a
 * table answers its own taps and keeps their end from reaching here, so a
 * double tap's pick is not dropped behind it; a selection's menu does the same.
 * `kind` limits what a tap drops: a translation sheet's Markdown, over the
 * block it translates, drops only tables.
 */
function markdownTaps(kind?: SelectionKind): Pick<ViewProps, "onTouchStart" | "onTouchEnd" | "onTouchCancel"> {
  return {
    onTouchStart: (event) => {
      rootTap = event.nativeEvent.touches.length === 1 ? tapPoint(event) : null;
    },
    onTouchEnd: (event) => {
      const end = tapPoint(event);
      const start = rootTap;
      rootTap = null;
      if (start && isTap(start, end)) dismissSelections(kind);
    },
    onTouchCancel: () => { rootTap = null; },
  };
}

export const markdownTapProps = markdownTaps();
export const tableTapProps = markdownTaps("table");
