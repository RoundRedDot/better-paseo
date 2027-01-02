/**
 * The right-hand details panel (design boards 2c and 3, table 5.2):
 * clamp(0.36W, 420, 640) wide (400 in a phone's landscape), full height
 * under the status bar and no dim. Its full
 * screen is a wider panel. On desktop web a zone on its left edge
 * drags its width between 360 and 0.75W, kept for the session. A drag frame
 * writes the width to the page, at most once a frame; the panel renders
 * once, on release, so the details do not draw again on every move.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, StyleSheet, View, useWindowDimensions, type GestureResponderEvent, type ViewStyle } from "react-native";
import type { ExtendedThemeTokens } from "../../components/theme-tokens";
import { DETAILS_BREAKPOINTS, sidePanelWidth } from "../layout-model";
import { toolbarLabel } from "../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../preferences";
import { DETAILS_MOTION, animate } from "./motion";
import { OutsideCatcher } from "./scrim";
import type { Entrance } from "./bottom-panel";
import type { Insets } from "./safe-area";
import { keepOffWindowDrag } from "./web-layer";
import { holdHostGestures } from "../../ui/hold-host-gestures";
import { followPointer, ResizeLine, resizeHandleProps, setResizing, useResizeLine } from "../../ui/resize-line";
import { sidebarShadow, sidebarSurface } from "../../ui/tokens/sidebar-shadow";
import { TABLET_SHADOW_INSET, TabletSidebarEdge } from "../../ui/tablet-sidebar-edge";

export const SIDE = {
  /** A phone in landscape (height under 500). */
  phone: 400,
  min: 360,
  nativeMin: 240,
  max: 0.75,
  edge: 12,
  shadow: 32,
} as const;

// The width the reader dragged the panel to, for the rest of the session.
let sessionWidth: number | null = null;

/** The design width starts in the empty gutter; a dragged width may cover the timeline. */
export function sideWidth(stage: { width: number; height: number; sideSpace?: number }, wide: boolean): number {
  if (stage.height < 500 && stage.sideSpace === undefined && !(Platform.OS === "ios" && Platform.isPad)) return Math.min(SIDE.phone, stage.width);
  const base = sessionWidth === null
    ? Math.min(stage.sideSpace ?? stage.width, Math.round(sidePanelWidth(stage.width)))
    : Math.min(stage.width, Math.round(Math.max(Platform.OS === "web" ? SIDE.min : SIDE.nativeMin, Math.min(stage.width * SIDE.max, sessionWidth))));
  const expanded = Math.round(stage.width * SIDE.max);
  return wide ? Math.max(base, expanded) : base;
}

/** A saved drag at the current limit would leave Restore as wide as Widen. */
export function restoreSideWidth(stageWidth: number): void {
  if (sessionWidth !== null && sessionWidth >= Math.round(stageWidth * SIDE.max)) sessionWidth = null;
}

/** Tests only. */
export function resetSideWidth(): void {
  sessionWidth = null;
}

export function SidePanel(props: {
  tokens: ExtendedThemeTokens;
  stage: { width: number; height: number; sideSpace?: number };
  insets: Insets;
  reduced: boolean;
  entrance: Entrance;
  leaving: boolean;
  onExited(): void;
  /** The full-screen toggle: a wider panel. */
  wide: boolean;
  /** Desktop web or tablet: the left edge drags the width. */
  resizable: boolean;
  onResizeStart?(): void;
  onWidthChange?(width: number): void;
  onOutside(): void;
  children: ReactNode;
}) {
  const { tokens, reduced } = props;
  const language = useEnhancerPreferences().language;
  const latest = useRef(props);
  latest.current = props;
  const [, setDragged] = useState(0);
  useResizeLine(tokens.foreground);
  const [nativeDragging, setNativeDragging] = useState(false);
  const width = sideWidth(props.stage, props.wide);
  const window = useWindowDimensions();
  const tablet = Platform.OS === "ios" && Platform.isPad
    || Platform.OS !== "web" && Math.min(window.width, window.height) >= DETAILS_BREAKPOINTS.drawerEnter;
  const guideOffset = useRef(new Animated.Value(0)).current;
  const progress = useRef(new Animated.Value(props.entrance === "slide" && !reduced ? 0 : 1)).current;
  const moves = props.entrance === "slide" && !reduced;
  const shift = useRef(new Animated.Value(moves ? DETAILS_MOTION.sideShift : 0)).current;
  const opacity = useRef(new Animated.Value(props.entrance === "none" || Platform.OS === "web" && (reduced || moves) ? 1 : 0)).current;
  const entered = useRef(false);

  useEffect(() => {
    if (entered.current) return;
    entered.current = true;
    const now = latest.current;
    if (Platform.OS === "web") {
      if (now.entrance === "fade" && !now.reduced) {
        const animation = animate(opacity, 1, DETAILS_MOTION.formInMs);
        return () => animation.stop();
      }
      return;
    }
    if (now.entrance === "none") return;
    if (now.entrance === "slide" && !now.reduced) {
      animate(shift, 0, DETAILS_MOTION.sideOpenMs);
      animate(opacity, 1, DETAILS_MOTION.sideOpenMs);
      return;
    }
    animate(opacity, 1, now.reduced ? DETAILS_MOTION.reducedMs : DETAILS_MOTION.formInMs);
  }, [shift, opacity]);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    if (reduced) {
      progress.setValue(props.leaving ? 0 : 1);
      if (props.leaving) latest.current.onExited();
      return;
    }
    const animation = animate(progress, props.leaving ? 0 : 1, props.leaving ? 180 : 240,
      props.leaving ? () => latest.current.onExited() : undefined);
    return () => animation.stop();
  }, [progress, props.leaving, reduced]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    if (!props.leaving) {
      if (entered.current) {
        animate(shift, 0, 0);
        animate(opacity, 1, 0);
      }
      return;
    }
    const done = () => latest.current.onExited();
    if (latest.current.reduced) {
      animate(opacity, 0, DETAILS_MOTION.reducedMs, done);
      return;
    }
    animate(shift, DETAILS_MOTION.sideShift, DETAILS_MOTION.sideCloseMs);
    animate(opacity, 0, DETAILS_MOTION.sideCloseMs, done);
  }, [props.leaving, shift, opacity]);

  // Full height: its top lies over the host's title bar drag (`keepOffWindowDrag`).
  const panel = useRef<View>(null);
  useLayoutEffect(() => keepOffWindowDrag(panel.current), []);

  const edge = useRef<View>(null);
  const indicator = useRef<View>(null);
  const releaseGestures = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseGestures.current?.(), []);
  const pan = useMemo(() => {
    let touchX = 0;
    let startWidth = 0;
    let moved = false;
    const widthAt = (event: GestureResponderEvent) => Math.round(Math.max(SIDE.nativeMin, Math.min(latest.current.stage.width * SIDE.max, startWidth + touchX - event.nativeEvent.pageX)));
    const release = () => {
      releaseGestures.current?.();
      releaseGestures.current = null;
      setNativeDragging(false);
    };
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: (event) => { touchX = event.nativeEvent.pageX; return false; },
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        startWidth = sideWidth(latest.current.stage, latest.current.wide);
        moved = false;
        guideOffset.setValue(0);
        releaseGestures.current = holdHostGestures(edge.current);
        setNativeDragging(true);
      },
      onPanResponderMove: (event) => {
        if (event.nativeEvent.pageX === touchX && !moved) return;
        moved = true;
        guideOffset.setValue(startWidth - widthAt(event));
      },
      onPanResponderRelease: (event) => {
        if (moved || event.nativeEvent.pageX !== touchX) {
          sessionWidth = widthAt(event);
          latest.current.onResizeStart?.();
          setDragged((count) => count + 1);
        }
        release();
      },
      onPanResponderTerminate: release,
    });
  }, [guideOffset]);
  useLayoutEffect(() => {
    if (!props.resizable || Platform.OS !== "web") return;
    const node = panel.current as unknown as HTMLElement | null;
    const rerender = () => setDragged((count) => count + 1);
    return bindEdgeDrag(edge.current, indicator.current, () => sideWidth(latest.current.stage, latest.current.wide), () => latest.current.onResizeStart?.(), (next) => {
      sessionWidth = Math.round(Math.max(SIDE.min, Math.min(latest.current.stage.width * SIDE.max, next)));
      latest.current.onWidthChange?.(sideWidth(latest.current.stage, false));
      if (node?.style) node.style.width = `${sideWidth(latest.current.stage, false)}px`;
      else rerender();
    }, rerender);
  }, [props.resizable]);

  return (
    <>
      {Platform.OS === "web" ? null : <OutsideCatcher onPress={props.onOutside} />}
      {/* Clip the shadow to the left edge and let its blur fade out at both ends. */}
      {tablet ? (
        <Animated.View testID="details-side-shadow" pointerEvents="none"
          style={[styles.shadowClip, { top: props.insets.top, right: width - 1, opacity, transform: [{ translateX: shift }] }] as never}>
          <View testID="details-side-shadow-source" style={[styles.shadowSource,
            { backgroundColor: tokens.surface0, boxShadow: sidebarShadow(tokens.isDark) }]} />
        </Animated.View>
      ) : null}
      <Animated.View
        ref={panel}
        testID="details-side"
        pointerEvents={props.leaving ? "none" : "auto"}
        aria-hidden={props.leaving}
        accessibilityElementsHidden={props.leaving}
        importantForAccessibility={props.leaving ? "no-hide-descendants" : "auto"}
        accessibilityViewIsModal={Platform.OS !== "web"}
        style={[
          styles.panel,
          {
            top: props.insets.top,
            width,
            ...(tablet ? { backgroundColor: tokens.surface0 } : sidebarSurface(tokens.surface0, tokens.isDark)),
            ...(Platform.OS !== "web" && !tablet ? { borderLeftWidth: 1, borderLeftColor: tokens.v2.border } : null),
            opacity,
            transform: [{ translateX: Platform.OS === "web" ? progress.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) : shift }],
          },
        ] as never}
      >
        <View style={styles.content}>{props.children}</View>
        {tablet ? <TabletSidebarEdge border={tokens.v2.border} surface={tokens.surface0} isDark={tokens.isDark} shadow={false} testID="details-side" /> : null}
        {props.resizable && Platform.OS === "web" ? (
          <View
            ref={edge}
            testID="details-side-edge"
            accessibilityRole="adjustable"
            accessibilityLabel={toolbarLabel("Resize details panel", language)}
            {...resizeHandleProps}
            onPointerMove={(event) => followPointer(edge.current as unknown as HTMLElement, indicator.current as unknown as HTMLElement, event.nativeEvent.clientY)}
            style={[styles.edge, styles.edgeCursor]}
          >
            <ResizeLine indicator={indicator} inset />
          </View>
        ) : props.resizable && Platform.OS !== "web" ? (
          <View ref={edge} collapsable={false} {...pan.panHandlers} testID="details-side-native-edge"
            accessibilityRole="adjustable" accessibilityLabel={toolbarLabel("Resize details panel", language)} style={styles.edge}>
            <View pointerEvents="none" testID="details-side-grabber" style={[styles.edgeIndicator,
              { backgroundColor: nativeDragging ? tokens.accent : tokens.foregroundMuted, opacity: nativeDragging ? 1 : 0.45 }]} />
          </View>
        ) : null}
      </Animated.View>
      {nativeDragging && !props.leaving ? (
        <Animated.View testID="details-side-resize-guide" pointerEvents="none"
          style={[styles.resizeGuide, { top: props.insets.top, right: width - 1,
            transform: [{ translateX: guideOffset }] }] as never}>
          <TabletSidebarEdge border={tokens.accent} surface={tokens.surface0} isDark={tokens.isDark} shadow={false} testID="details-side-active" />
        </Animated.View>
      ) : null}
    </>
  );
}

/**
 * Drags the panel's left edge: the width grows as the pointer moves left,
 * written at most once a frame (`write`); `release` follows the last one.
 * Web only.
 */
function bindEdgeDrag(node: unknown, indicator: unknown, read: () => number, begin: () => void, write: (width: number) => void, release: () => void): () => void {
  const element = node as HTMLElement | null;
  if (!element || typeof element.addEventListener !== "function") return () => {};
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  let start: { x: number; width: number } | null = null;
  let pending: number | null = null;
  let frame = 0;
  let moved = false;
  // A fast first move can cross into the iframe before pointerdown paints.
  // Release on pointerup even if the handle is still hovered.
  const panel = element.parentElement;
  const shield = () => panel?.toggleAttribute("data-bcresizepanel", true);
  const unshield = () => {
    if (!start) panel?.toggleAttribute("data-bcresizepanel", false);
  };
  const flush = () => {
    frame = 0;
    if (pending === null) return;
    const width = pending;
    pending = null;
    write(width);
  };
  const move = (event: PointerEvent) => {
    if (!start) return;
    event.preventDefault();
    followPointer(element, indicator as HTMLElement | null, event.clientY);
    if (!moved && event.clientX !== start.x) {
      moved = true;
      setResizing(element, true);
      begin();
    }
    if (!moved) return;
    pending = start.width + (start.x - event.clientX);
    if (!view?.requestAnimationFrame) flush();
    else if (!frame) frame = view.requestAnimationFrame(flush);
  };
  const end = () => {
    if (!start) return;
    start = null;
    unshield();
    setResizing(element, false);
    if (frame) view?.cancelAnimationFrame(frame);
    flush();
    release();
    doc.removeEventListener("pointermove", move);
    doc.removeEventListener("pointerup", end);
    doc.removeEventListener("pointercancel", end);
    view?.removeEventListener("blur", end);
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    moved = false;
    shield();
    followPointer(element, indicator as HTMLElement | null, event.clientY);
    start = { x: event.clientX, width: read() };
    doc.addEventListener("pointermove", move);
    doc.addEventListener("pointerup", end);
    doc.addEventListener("pointercancel", end);
    view?.addEventListener("blur", end);
  };
  element.addEventListener("pointermove", shield);
  element.addEventListener("pointerleave", unshield);
  element.addEventListener("pointerdown", down);
  return () => {
    if (frame) view?.cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
    if (start) setResizing(element, false);
    start = null;
    doc.removeEventListener("pointermove", move);
    doc.removeEventListener("pointerup", end);
    doc.removeEventListener("pointercancel", end);
    view?.removeEventListener("blur", end);
    unshield();
    element.removeEventListener("pointermove", shield);
    element.removeEventListener("pointerleave", unshield);
    element.removeEventListener("pointerdown", down);
  };
}

const styles = StyleSheet.create({
  panel: { position: "absolute", right: 0, bottom: 0, overflow: "hidden" },
  shadowClip: { position: "absolute", bottom: 0, width: SIDE.shadow, overflow: "hidden" },
  shadowSource: { position: "absolute", top: TABLET_SHADOW_INSET, bottom: TABLET_SHADOW_INSET, left: SIDE.shadow - 1, width: SIDE.shadow },
  content: { flex: 1, minHeight: 0 },
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, width: SIDE.edge },
  edgeIndicator: { position: "absolute", left: 4, top: "50%", marginTop: -18, width: 3, height: 36, borderRadius: 2 },
  resizeGuide: { position: "absolute", bottom: 0, width: 2 },
  edgeCursor: { cursor: "col-resize", touchAction: "none" } as unknown as ViewStyle,
});
