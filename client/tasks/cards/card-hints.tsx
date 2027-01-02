import React, { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions, type ViewProps, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { TaskText as Text, HOST_LINE, HOST_FONT as F, TASK_MONO } from "../typography";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { DESKTOP_OVERLAY } from "../../ui/tokens/motion";
import { detailScrollProps } from "./detail-scrollbar";
import { tipChrome } from "./panel";
import { openToolbarDetailsLayer } from "../../web";

/**
 * Hover hints on a desktop card: a pointer resting on a pill, the status
 * icon, the meta row or the footer's times names what it shows ("分支：main").
 *
 * One layer per card instead of one hover per mark: each mark carries a
 * `data-bchint` key (`hintProps`), and the card's layer listens on the card
 * once and reads the key under the pointer. The marks keep their layout, and
 * the hint, drawn as the card's last child, paints over every row of it.
 * Touch has no hover, and native none of this.
 */

/** How long a pointer rests on a mark before its hint shows, as the toolbars' names. */
export const HINT_DELAY_MS = 400;
/** Grace period when moving from a title mark into its scrollable hover popover. */
const LEAVE_GRACE_MS = 140;
/** Maximum height of a lifted card title hover popover before it scrolls internally. */
export const TITLE_HINT_MAX_HEIGHT = 280;
const TITLE_HINT_VIEWPORT_RATIO = 0.45;
/** The hint's distance from the card's edges and from its mark. */
const EDGE = 6;
const GAP = 4;
const POINTER_GAP = 16;
/** Room a one-line hint needs above its mark; with less it opens below. */
const ROOM = 30;

/** The hint texts a card registers each render, by key; read only when a hint opens. */
export type CardHintTexts = Map<string, () => string>;

/** The DOM attribute that marks a hinted element; nothing on native. */
export function hintProps(key: string | undefined): ViewProps {
  return Platform.OS === "web" && key ? ({ dataSet: { bchint: key } } as unknown as ViewProps) : {};
}

/**
 * A board control's hover tip: the text itself, on its own
 * attribute, so the board's layer (`BoardTips`) never answers a card's marks.
 */
export function tipProps(text: string | undefined): ViewProps {
  return Platform.OS === "web" && text ? ({ dataSet: { bctip: text } } as unknown as ViewProps) : {};
}

export interface HintBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface HintPlace {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  maxWidth: number;
}

/**
 * Where a mark's hint sits in the card, in the card's own coordinates (inside
 * its border): above the mark when the card has room there, else below; from
 * the mark's left edge when the mark is in the card's left half, else ending
 * at its right edge, so the hint never leaves the card (the lane clips it).
 */
export function placeHint(anchor: HintBox, card: { width: number; height: number }): HintPlace {
  const above = anchor.top >= ROOM;
  const vertical = above ? { bottom: card.height - anchor.top + GAP } : { top: anchor.top + anchor.height + GAP };
  return { ...vertical, ...alongside(anchor.left, anchor.width, card.width) };
}

/** Center on the pointer unless that would clip the tip at a board edge. */
export function placeTip(pointer: { left: number; top: number }, board: { width: number; height: number }, tipWidth: number): HintPlace {
  const below = pointer.top + POINTER_GAP;
  const vertical = below + ROOM + EDGE > board.height && pointer.top >= ROOM + POINTER_GAP + EDGE
    ? { bottom: board.height - pointer.top + POINTER_GAP }
    : { top: below };
  const maxWidth = Math.max(0, board.width - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(pointer.left - tipWidth / 2, board.width - EDGE - tipWidth));
  return { ...vertical, left, maxWidth };
}

/** From the mark's left edge in the left half of `width`, else ending at its right edge. */
function alongside(start: number, span: number, width: number): Pick<HintPlace, "left" | "right" | "maxWidth"> {
  if (start + span / 2 <= width / 2) {
    const left = Math.max(EDGE, start);
    return { left, maxWidth: Math.max(0, width - EDGE - left) };
  }
  const right = Math.max(EDGE, width - start - span);
  return { right, maxWidth: Math.max(0, width - EDGE - right) };
}

type Shown = {
  text: string;
  titleAnchor: Element | null;
  scrollable?: boolean;
} & (
  | { pointer?: never; place: HintPlace }
  | { pointer: { x: number; y: number }; board: HintBox }
);

/** The card's hint layer: render it last in the card, with the card's root and its texts. */
export function CardHints(props: { root: RefObject<View | null>; texts: RefObject<CardHintTexts>; theme: PluginTheme; color: string }) {
  const { texts } = props;
  return (
    <HintLayer
      root={props.root}
      theme={props.theme}
      color={props.color}
      attribute="bchint"
      read={(mark) => texts.current?.get(mark.getAttribute("data-bchint") ?? "")?.()}
      testID="task-card-hint"
    />
  );
}

/**
 * The desktop board's tips for its toolbar and sidebar controls (`tipProps`): render
 * it last in the board, with the board's root, so a tip paints over the lanes.
 * Pass `popover` when `root` is a small surface (such as the host sidebar card) so
 * the tip lifts onto the top layer instead of clipping at the card's edge.
 */
export function BoardTips(props: { root: RefObject<View | null>; theme: PluginTheme; color: string; popover?: boolean }) {
  return (
    <HintLayer
      root={props.root}
      theme={props.theme}
      color={props.color}
      attribute="bctip"
      read={(mark) => mark.getAttribute("data-bctip") ?? undefined}
      testID="board-tip"
      popover={props.popover}
    />
  );
}

/** One hover layer over `root`: the marks under it carry `data-<attribute>`, `read` gives a mark's text. */
function HintLayer(props: {
  root: RefObject<View | null>;
  theme: PluginTheme;
  color: string;
  attribute: "bchint" | "bctip";
  read(mark: Element): string | undefined;
  testID: string;
  popover?: boolean;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;
  const targetRef = useRef<Element | null>(null);
  const titleLayer = useRef<View>(null);
  const tip = useRef<View>(null);
  const [tipWidth, setTipWidth] = useState(0);
  const windowHeight = useWindowDimensions().height;
  // Measure before paint, independently of pointer movement and the space to either side.
  useLayoutEffect(() => {
    const node = tip.current as unknown as HTMLElement | null;
    if (node) setTipWidth(node.getBoundingClientRect().width);
  }, [shown?.text, shown?.pointer && shown.board.width]);
  useLayoutEffect(() => {
    if (!shown?.titleAnchor) return;
    if (shown.pointer) {
      return openToolbarDetailsLayer(titleLayer.current, shown.titleAnchor, "below", undefined, undefined, {
        ...shown.pointer, offsetX: tipWidth / 2, gap: POINTER_GAP,
      });
    }
    return openToolbarDetailsLayer(titleLayer.current, shown.titleAnchor, "below");
  }, [shown, tipWidth]);
  const { root, attribute, popover } = props;
  const read = useRef(props.read);
  read.current = props.read;
  const reducedMotion = useReducedMotion();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clearCloseTimer = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  };
  useEffect(() => {
    const card = root.current as unknown as HTMLElement | null;
    if (Platform.OS !== "web" || !card?.addEventListener) return;
    targetRef.current = null;
    const insideTitleLayer = (eventTarget: EventTarget | null) => {
      const layer = titleLayer.current as unknown as HTMLElement | null;
      return Boolean(layer && eventTarget && typeof layer.contains === "function" && layer.contains(eventTarget as Node));
    };
    let x: number;
    let y: number;
    let moveTip: (() => void) | undefined;
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      x = event.clientX;
      y = event.clientY;
      moveTip?.();
    };
    const close = () => {
      moveTip = undefined;
      clearTimeout(timer.current);
      clearCloseTimer();
      setShown(null);
    };
    const scheduleClose = () => {
      clearTimeout(timer.current);
      clearCloseTimer();
      closeTimer.current = setTimeout(() => {
        targetRef.current = null;
        setShown(null);
      }, LEAVE_GRACE_MS);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      if (shownRef.current?.scrollable && insideTitleLayer(event.target)) {
        clearCloseTimer();
        return;
      }
      const found = (event.target as Element | null)?.closest?.(`[data-${attribute}]`) ?? null;
      const next = found && card.contains(found) ? found : null;
      if (next === targetRef.current) {
        if (next) clearCloseTimer();
        return;
      }
      if (!next && shownRef.current?.scrollable) {
        scheduleClose();
        return;
      }
      targetRef.current = next;
      close();
      if (!next) return;
      x = event.clientX;
      y = event.clientY;
      timer.current = setTimeout(() => {
        const text = read.current(next);
        if (!text || !next.isConnected) return;
        const box = card.getBoundingClientRect();
        const size = { width: card.clientWidth, height: card.clientHeight };
        const left = box.left + card.clientLeft;
        const top = box.top + card.clientTop;
        if (attribute === "bctip") {
          // Only the visible tip needs to render as the pointer moves.
          const board = { ...size, left, top };
          moveTip = () => setShown({ text, board, pointer: { x, y }, titleAnchor: popover ? next : null });
          moveTip();
          return;
        }
        const mark = next.getBoundingClientRect();
        // Absolute children sit inside the card's border.
        const anchor = { left: mark.left - left, top: mark.top - top, width: mark.width, height: mark.height };
        const key = next.getAttribute("data-bchint") ?? "";
        const scrollable = key === "title";
        const lift = scrollable || key === "permission-question";
        setShown({ text, place: placeHint(anchor, size), titleAnchor: lift ? next : null, scrollable });
      }, HINT_DELAY_MS);
    };
    const leave = (event?: PointerEvent) => {
      if (shownRef.current?.scrollable) {
        if (event && insideTitleLayer(event.relatedTarget)) {
          clearCloseTimer();
          return;
        }
        scheduleClose();
        return;
      }
      targetRef.current = null;
      close();
    };
    const onPointerDown = (event: Event) => {
      if (shownRef.current?.scrollable && insideTitleLayer(event.target)) return;
      close();
    };
    const onClick = (event: Event) => {
      if (shownRef.current?.scrollable && insideTitleLayer(event.target)) return;
      close();
    };
    const onWheel = (event: Event) => {
      if (shownRef.current?.scrollable && insideTitleLayer(event.target)) return;
      close();
    };
    const onScroll = (event: Event) => {
      // A lane can settle its scroll after pointerover. A pending board tip
      // measures on opening, so it can still open if the pointer stayed put.
      if (attribute === "bctip" && !shownRef.current && targetRef.current?.matches(":hover")) return;
      if (shownRef.current?.scrollable && insideTitleLayer(event.target)) return;
      close();
    };
    // A press or a scroll ends the hint; the same mark shows it again only once the pointer leaves it.
    card.addEventListener("pointerover", over);
    if (attribute === "bctip") card.addEventListener("pointermove", move);
    card.addEventListener("pointerleave", leave);
    card.addEventListener("pointerdown", onPointerDown);
    card.addEventListener("click", onClick);
    card.addEventListener("wheel", onWheel, { passive: true });
    card.addEventListener("scroll", onScroll, true);
    return () => {
      clearTimeout(timer.current);
      clearCloseTimer();
      card.removeEventListener("pointerover", over);
      if (attribute === "bctip") card.removeEventListener("pointermove", move);
      card.removeEventListener("pointerleave", leave);
      card.removeEventListener("pointerdown", onPointerDown);
      card.removeEventListener("click", onClick);
      card.removeEventListener("wheel", onWheel);
      card.removeEventListener("scroll", onScroll, true);
    };
  }, [root, attribute, popover]);
  useEffect(() => {
    if (Platform.OS !== "web" || !shown?.scrollable) return;
    const layer = titleLayer.current as unknown as HTMLElement | null;
    if (!layer?.addEventListener) return;
    const onEnter = () => clearCloseTimer();
    const onLeave = (event: PointerEvent) => {
      if (shown.titleAnchor && event.relatedTarget && typeof shown.titleAnchor.contains === "function" && shown.titleAnchor.contains(event.relatedTarget as Node)) return;
      clearCloseTimer();
      closeTimer.current = setTimeout(() => {
        targetRef.current = null;
        setShown(null);
      }, LEAVE_GRACE_MS);
    };
    const stopPropagation = (event: Event) => event.stopPropagation();
    const doc = layer.ownerDocument;
    const onOutsideScroll = (event: Event) => {
      if (event.target && typeof layer.contains === "function" && layer.contains(event.target as Node)) return;
      clearTimeout(timer.current);
      clearCloseTimer();
      targetRef.current = null;
      setShown(null);
    };
    layer.addEventListener("pointerenter", onEnter);
    layer.addEventListener("pointerleave", onLeave);
    layer.addEventListener("wheel", stopPropagation, { passive: true });
    layer.addEventListener("pointerdown", stopPropagation);
    layer.addEventListener("click", stopPropagation);
    doc?.addEventListener?.("scroll", onOutsideScroll, true);
    return () => {
      layer.removeEventListener("pointerenter", onEnter);
      layer.removeEventListener("pointerleave", onLeave);
      layer.removeEventListener("wheel", stopPropagation);
      layer.removeEventListener("pointerdown", stopPropagation);
      layer.removeEventListener("click", stopPropagation);
      doc?.removeEventListener?.("scroll", onOutsideScroll, true);
    };
  }, [shown]);
  if (!shown) return null;
  const at = shown.pointer
    ? placeTip({ left: shown.pointer.x - shown.board.left, top: shown.pointer.y - shown.board.top }, shown.board, tipWidth)
    : shown.place;
  const maxWidth = popover ? Math.max(at.maxWidth, 240) : at.maxWidth;
  const maxHintHeight = shown.scrollable
    ? Math.max(120, Math.min(TITLE_HINT_MAX_HEIGHT, Math.round((windowHeight > 0 ? windowHeight : 900) * TITLE_HINT_VIEWPORT_RATIO)))
    : undefined;
  // Board controls append their keyboard shortcut in parentheses; card hints remain prose.
  const shortcut = attribute === "bctip" ? /^([\s\S]* \()(\u21e7?[A-Z]|[0-9]|Enter|V \/ Backspace|[/,\]]|(?:Backspace \/ )?Esc|Space|\u7a7a\u683c)(\))$/.exec(shown.text) : null;
  const textNode = (
    <Text style={{ fontSize: F.sm, lineHeight: HOST_LINE.sm, color: props.color, ...(Platform.OS === "web" ? { overflowWrap: "anywhere" } : null) }}>
      {shortcut ? <>{shortcut[1]}<Text style={{ fontFamily: TASK_MONO }}>{shortcut[2]}</Text>{shortcut[3]}</> : shown.text}
    </Text>
  );
  const content = (
    <View
      ref={shown.pointer ? tip : undefined}
      pointerEvents={shown.scrollable ? "auto" : "none"}
      style={[
        {
          position: shown.titleAnchor ? "relative" : "absolute",
          zIndex: 40,
          left: shown.titleAnchor ? undefined : at.left,
          right: shown.titleAnchor ? undefined : at.right,
          top: shown.titleAnchor ? undefined : at.top,
          bottom: shown.titleAnchor ? undefined : at.bottom,
          ...(shown.pointer ? { width: "max-content" } : null),
          maxWidth,
          ...(shown.scrollable ? { maxHeight: maxHintHeight, overflow: "hidden" as const } : { paddingHorizontal: 8, paddingVertical: 4 }),
          ...tipChrome(props.theme),
        } as ViewStyle,
        reducedMotion ? null : at.bottom !== undefined ? motion?.above : motion?.below,
      ]}
      testID={props.testID}
    >
      {shown.scrollable ? (
        <ScrollView
          style={{ maxHeight: maxHintHeight }}
          contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 6 }}
          {...detailScrollProps("visible")}
          testID={`${props.testID}-scroll`}
        >
          {textNode}
        </ScrollView>
      ) : textNode}
    </View>
  );
  if (!shown.titleAnchor) return content;
  return <View ref={titleLayer} pointerEvents={shown.scrollable ? "auto" : "none"} style={{ position: "absolute", left: at.left, right: at.right, top: at.top, bottom: at.bottom, maxWidth, ...(popover || shown.scrollable ? { paddingTop: GAP, paddingBottom: GAP } : null) }}>{content}</View>;
}

/** The toolbars' preview entrance: a fade with a short drift away from the mark. RNW compiles keyframes only through `StyleSheet.create`. */
const motion =
  Platform.OS === "web"
    ? StyleSheet.create({
        above: {
          animationKeyframes: [{ from: { opacity: DESKTOP_OVERLAY.opacity, transform: `translateY(${DESKTOP_OVERLAY.shift}px)` } }],
          animationDuration: `${DESKTOP_OVERLAY.ms}ms`,
          animationTimingFunction: DESKTOP_OVERLAY.cssEase,
        } as ViewStyle,
        below: {
          animationKeyframes: [{ from: { opacity: DESKTOP_OVERLAY.opacity, transform: `translateY(-${DESKTOP_OVERLAY.shift}px)` } }],
          animationDuration: `${DESKTOP_OVERLAY.ms}ms`,
          animationTimingFunction: DESKTOP_OVERLAY.cssEase,
        } as ViewStyle,
      })
    : null;
