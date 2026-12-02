import { createContext, useMemo, useState } from "react";
import { Animated, Platform } from "react-native";

/**
 * A plugin-owned vertical scroller as content that pins to its top reads it
 * (a table's copy control, `markdown/render/table.tsx`).
 *
 * On iOS and Android the offset reaches `scrollY` on the native driver, so a
 * pinned control moves in the same frame as the content. On the web the
 * browser pins (`position: sticky`) and only `inset` is read.
 */
export interface StickyScroll {
  scrollY: Animated.Value;
  /** Calls `done` with the top of `node` in the scroll content's coordinates. */
  locate(node: unknown, done: (top: number) => void): void;
  /** Called when something in the content may have moved without a layout of its own. */
  subscribe(listener: () => void): () => void;
}

export interface ScrollStickyValue {
  /** Null on the web. */
  source: StickyScroll | null;
  /** The room the scroller's own pinned header takes at its top (the task details' sticky tabs). */
  inset: number;
}

/** Unset in the host's timeline: on a phone, plugins get no scroll events there. */
export const ScrollStickyContext = createContext<ScrollStickyValue | null>(null);

/** Public in React Native (`Animated.attachNativeEvent`), missing from its types. */
type AttachesNativeEvent = {
  attachNativeEvent?(view: unknown, event: string, mapping: unknown[]): { detach(): void };
};

type Measurable = { measureLayout?(relative: unknown, success: (x: number, y: number) => void, fail?: () => void): void };

/**
 * A `ScrollView`'s side, through its ref. The offset is attached to the
 * view's own scroll event, as React Native's sticky headers are, rather than
 * read from `onScroll`: a scroller in the host's bottom sheet (Gorhom's) calls
 * `onScroll` from Reanimated through `runOnJS`, a frame or more late, and
 * takes no `Animated.event`.
 */
export function useScrollSticky(inset = 0): {
  ref(node: unknown): void;
  changed(): void;
  value: ScrollStickyValue;
} {
  const [state] = useState(() => {
    let node: unknown = null;
    let attachment: { detach(): void } | null = null;
    const listeners = new Set<() => void>();
    const scrollY = new Animated.Value(0);
    const source: StickyScroll = {
      scrollY,
      locate(target, done) {
        const content = (node as { getInnerViewRef?(): unknown } | null)?.getInnerViewRef?.();
        const measurable = target as Measurable | null;
        if (!content || !measurable?.measureLayout) return;
        measurable.measureLayout(content, (_x, y) => done(y), () => {});
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
    return {
      source,
      ref(next: unknown) {
        if (next === node) return;
        attachment?.detach();
        attachment = null;
        node = next;
        if (next && Platform.OS !== "web") {
          const scroller = next as { getNativeScrollRef?(): unknown };
          attachment = (Animated as unknown as AttachesNativeEvent).attachNativeEvent?.(scroller.getNativeScrollRef?.() ?? next,
            "onScroll", [{ nativeEvent: { contentOffset: { y: scrollY } } }]) ?? null;
        }
        if (next) Array.from(listeners).forEach((listener) => listener());
      },
      changed() { Array.from(listeners).forEach((listener) => listener()); },
    };
  });
  const value = useMemo(() => ({ source: Platform.OS === "web" ? null : state.source, inset }), [state, inset]);
  return { ref: state.ref, changed: state.changed, value };
}

/**
 * A pinned control's offset: none until the scroller's top, less `gap`,
 * passes the content's top, then as much as the scroller has moved past it,
 * until the control's bottom meets the content's.
 */
export function pinnedTranslate(scrollY: Animated.Value, place: { top: number; height: number } | null, control: number,
  inset: number, gap: number): Animated.AnimatedInterpolation<number> {
  const travel = place ? Math.max(0, place.height - control) : 0;
  const start = (place?.top ?? 0) - inset - gap;
  return scrollY.interpolate(travel > 0
    ? { inputRange: [start, start + travel], outputRange: [0, travel], extrapolate: "clamp" }
    : { inputRange: [0, 1], outputRange: [0, 0], extrapolate: "clamp" });
}
