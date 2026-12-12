import { pluginRoot } from "./focus-ring";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Modal,
  View,
  Text,
  Image,
  StyleSheet,
  Platform,
  PanResponder,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PanResponderGestureState,
} from "react-native";
import { Glyph } from "./glyph";
import { SafeInset } from "../ui/safe-inset";
import { useCopy } from "../ui/use-copy";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { SpokenLabelsContext, ToolbarItem, TooltipAlignContext } from "../ui/toolbar-button";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../preferences";
import { space } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import {
  FIT_TRANSFORM,
  fitContentSize,
  isPointInsideTransformedContent,
  panContent,
  zoomContentAtPoint,
  type ViewportPoint,
  type ViewportSize,
  type ViewportTransform,
} from "./zoom-geometry";

interface ImageViewerProps {
  open: boolean;
  onClose: () => void;
  uri: string;
  /** The file's own pixel size; null when the header could not be read. */
  width: number | null;
  height: number | null;
  label: string;
  tokens: ExtendedThemeTokens;
  /** The file's absolute path: what a touch-first device copies. */
  path?: string;
  /**
   * Opens the file on the daemon's machine (`file.reveal`). Used on a hover
   * device only: from a phone it would open a window on the desktop.
   */
  onReveal?: () => void;
  message?: string;
  navigation?: { previous?: () => void; next?: () => void };
}

const IS_WEB = Platform.OS === "web";
/** Room left around the fitted picture so the backdrop stays a target to press. */
const GUTTER = 32;
// The host lightbox's range and step: a quarter of the fit up to eight times it.
const LIMITS = { minScale: 0.25, maxScale: 8 };
const ZOOM_STEP = 1.25;
const DOUBLE_TAP_MS = 300;
/** Movement under this many points is a press, not a drag. */
const TAP_SLOP = 4;
/** A drag at the fit this far, or this fast, closes the viewer. */
const DISMISS_DISTANCE = 96;
const DISMISS_VELOCITY = 0.8;
const BUTTON_SIZE = IS_WEB ? 24 : 32;
const GLYPH_SIZE = IS_WEB ? 14 : 18;

/**
 * The image at the size of the window, with the host lightbox's controls.
 *
 * A bare React Native modal rather than the host's: the host modal is a titled
 * sheet with padding, and a picture wants the whole screen. The host's own
 * lightbox is not exported to plugins, so this mirrors it: zoom in, zoom out
 * and reset in the corner beside close, the wheel (or a trackpad pinch) zooms
 * about the cursor, a drag pans a zoomed picture, two fingers pinch, and a
 * double press resets. The picture fits the window without growing past its
 * own pixels. A press on the backdrop, the close mark, a drag down (or up)
 * on the picture at its fit, Escape on web and the Android back button close
 * it.
 *
 * The stage sits inside the screen's safe area, so on a phone the picture and
 * the toolbar stay clear of the status bar and the Dynamic Island, whose
 * strip would otherwise sit over the close mark and swallow its presses.
 */
export function ImageViewer(props: ImageViewerProps) {
  return (
    <Modal
      visible={props.open}
      transparent
      animationType="fade"
      onRequestClose={props.onClose}
      statusBarTranslucent
    >
      {/* Mounted only while open, so every opening starts from the fit. */}
      {props.open ? <ViewerBody {...props} /> : null}
    </Modal>
  );
}

type Gesture =
  | {
      type: "drag";
      start: ViewportPoint;
      startTransform: ViewportTransform;
      moved: boolean;
      /** A vertical drag of the picture at its fit: it follows the finger and may close. */
      dismissing: boolean;
    }
  | { type: "pinch"; distance: number; midpoint: ViewportPoint };

type Pair = [ViewportPoint, ViewportPoint];
type Touch = Pick<GestureResponderEvent["nativeEvent"], "locationX" | "locationY" | "pageX" | "pageY">;

/**
 * Points relative to the canvas. A touch's location is relative to the
 * element under it. Native: the picture ignores touches, so that is always
 * the canvas. Web: the picture takes the pointer, so the browser's menu sees
 * an image to copy, and the point is measured from the page against the
 * canvas's box (`canvasOrigin`) instead.
 */
function touchPoints(event: GestureResponderEvent, canvasOrigin: ViewportPoint | null): [ViewportPoint] | Pair {
  const { touches } = event.nativeEvent;
  const at = (touch: Touch): ViewportPoint => canvasOrigin
    ? { x: touch.pageX - canvasOrigin.x, y: touch.pageY - canvasOrigin.y }
    : { x: touch.locationX, y: touch.locationY };
  const [a, b] = touches ?? [];
  if (a && b) return [at(a), at(b)];
  return [at(event.nativeEvent)];
}

/** Web: the canvas's top-left corner in page coordinates, the frame `pageX` and `pageY` use. */
function pageOrigin(node: HTMLElement | null): ViewportPoint | null {
  if (!IS_WEB || typeof node?.getBoundingClientRect !== "function") return null;
  const bounds = node.getBoundingClientRect();
  const view = node.ownerDocument.defaultView;
  return { x: bounds.left + (view?.scrollX ?? 0), y: bounds.top + (view?.scrollY ?? 0) };
}

function midpoint([a, b]: Pair): ViewportPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function distance([a, b]: Pair): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function ViewerBody({ onClose, uri, width, height, label, tokens, path, onReveal, message, navigation }: ImageViewerProps) {
  const [decoded, setDecoded] = useState<{ uri: string; size: ViewportSize } | null>(null);
  const natural = useMemo(() => width && height ? { width, height } : decoded?.uri === uri ? decoded.size : null,
    [width, height, decoded, uri]);
  const { language } = useEnhancerPreferences();
  const [viewport, setViewport] = useState<ViewportSize | null>(null);
  const [transform, setTransform] = useState<ViewportTransform>(FIT_TRANSFORM);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<View>(null);
  const canvasRef = useRef<View>(null);
  // How far a dismissing drag has carried the picture; the backdrop fades with it.
  const dismissOffset = useRef(new Animated.Value(0)).current;
  const capabilities = useInputCapabilities();
  const touchFirst = capabilities.touch && !capabilities.hover;

  // A header that gave no size still leaves the decoded image to ask.
  useEffect(() => {
    if (!uri || natural) return;
    let live = true;
    Image.getSize(
      uri,
      (w, h) => {
        if (live && w > 0 && h > 0) setDecoded({ uri, size: { width: w, height: h } });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [natural, uri]);

  const fitPadding = navigation ? (IS_WEB ? 40 : 52) : GUTTER;
  const fitted = useMemo(
    () => (natural && viewport ? fitContentSize(natural, viewport, { padding: fitPadding, upscale: false }) : null),
    [natural, viewport, fitPadding],
  );

  // The responder and the wheel listener are made once; they read the
  // current geometry through this ref rather than a stale closure.
  const live = useRef({ transform, fitted, viewport, onClose });
  live.current = { transform: live.current.transform, fitted, viewport, onClose };

  const commit = useCallback((next: ViewportTransform) => {
    live.current.transform = next;
    setTransform(next);
  }, []);
  const reset = useCallback(() => commit(FIT_TRANSFORM), [commit]);

  useLayoutEffect(() => reset(), [uri, fitted, reset]);

  const zoomAt = useCallback(
    (scale: number, focalPoint: ViewportPoint) => {
      const { transform: current, fitted: content, viewport: room } = live.current;
      if (!content || !room) return;
      commit(
        zoomContentAtPoint({
          transform: current,
          scale,
          focalPoint,
          fittedContent: content,
          viewport: room,
          limits: LIMITS,
        }),
      );
    },
    [commit],
  );
  const zoomFromCenter = useCallback(
    (factor: number) => {
      const room = live.current.viewport;
      if (room) zoomAt(live.current.transform.scale * factor, { x: room.width / 2, y: room.height / 2 });
    },
    [zoomAt],
  );

  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef(0);

  const responder = useMemo(() => {
    const press = (point: ViewportPoint) => {
      const { transform: current, fitted: content, viewport: room } = live.current;
      if (!room) return;
      if (!content) {
        live.current.onClose();
        return;
      }
      const inside = isPointInsideTransformedContent({
        point,
        transform: current,
        fittedContent: content,
        viewport: room,
      });
      if (!inside) {
        live.current.onClose();
        return;
      }
      const now = Date.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0;
        reset();
      } else {
        lastTap.current = now;
      }
    };

    const startDrag = (point: ViewportPoint, moved: boolean) => {
      gesture.current = {
        type: "drag",
        start: point,
        startTransform: live.current.transform,
        moved,
        dismissing: false,
      };
      setDragging(live.current.transform.scale > 1);
    };

    const springBack = () => {
      Animated.spring(dismissOffset, { toValue: 0, useNativeDriver: !IS_WEB, bounciness: 0 }).start();
    };

    const pointsOf = (event: GestureResponderEvent) =>
      touchPoints(event, pageOrigin(canvasRef.current as unknown as HTMLElement | null));

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const points = pointsOf(event);
        if (points.length === 2) {
          gesture.current = { type: "pinch", distance: distance(points), midpoint: midpoint(points) };
          setDragging(true);
        } else {
          startDrag(points[0], false);
        }
      },
      onPanResponderMove: (event) => {
        const { transform: current, fitted: content, viewport: room } = live.current;
        if (!content || !room) return;
        const points = pointsOf(event);
        const active = gesture.current;

        if (points.length === 2) {
          const nextMidpoint = midpoint(points);
          const nextDistance = distance(points);
          if (active?.type === "pinch" && active.distance > 0) {
            const panned = panContent({
              transform: current,
              delta: { x: nextMidpoint.x - active.midpoint.x, y: nextMidpoint.y - active.midpoint.y },
              fittedContent: content,
              viewport: room,
              limits: LIMITS,
            });
            commit(
              zoomContentAtPoint({
                transform: panned,
                scale: panned.scale * (nextDistance / active.distance),
                focalPoint: nextMidpoint,
                fittedContent: content,
                viewport: room,
                limits: LIMITS,
              }),
            );
          }
          gesture.current = { type: "pinch", distance: nextDistance, midpoint: nextMidpoint };
          setDragging(true);
          return;
        }

        // A finger lifted out of a pinch: carry on as a drag from here, never as a press.
        if (active?.type !== "drag") {
          startDrag(points[0], true);
          return;
        }
        const dx = points[0].x - active.start.x;
        const dy = points[0].y - active.start.y;
        if (!active.moved && Math.hypot(dx, dy) > TAP_SLOP) {
          active.moved = true;
          // At the fit there is nothing to pan, so a mostly vertical drag
          // carries the picture away instead, as in the system photo viewer.
          active.dismissing = active.startTransform.scale <= 1 && Math.abs(dy) > Math.abs(dx);
        }
        if (active.dismissing) {
          dismissOffset.setValue(dy);
          return;
        }
        commit(
          panContent({
            transform: active.startTransform,
            delta: { x: dx, y: dy },
            fittedContent: content,
            viewport: room,
            limits: LIMITS,
          }),
        );
      },
      onPanResponderRelease: (_event, state: PanResponderGestureState) => {
        const active = gesture.current;
        gesture.current = null;
        setDragging(false);
        if (active?.type === "drag" && active.dismissing) {
          if (Math.abs(state.dy) > DISMISS_DISTANCE || Math.abs(state.vy) > DISMISS_VELOCITY) {
            live.current.onClose();
          } else {
            springBack();
          }
          return;
        }
        if (active?.type === "drag" && !active.moved) press(active.start);
      },
      onPanResponderTerminate: () => {
        gesture.current = null;
        setDragging(false);
        springBack();
      },
    });
  }, [commit, reset, dismissOffset]);

  // The wheel, and a trackpad pinch (which arrives as a wheel with ctrlKey),
  // zoom about the cursor. React Native has no wheel event, so on web the
  // canvas's DOM node takes it directly.
  useEffect(() => {
    if (!IS_WEB) return;
    const node = canvasRef.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = node.getBoundingClientRect();
      const factor = Math.min(ZOOM_STEP, Math.max(1 / ZOOM_STEP, Math.exp(-event.deltaY * 0.01)));
      zoomAt(live.current.transform.scale * factor, {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Raise the viewer root into the browser's top-layer popover so Paseo's web
  // shortcut source (`keyBelongsToDomPopover`) yields Escape instead of
  // interrupting a running agent before the viewer closes.
  useLayoutEffect(() => {
    if (!IS_WEB) return;
    const layer = rootRef.current as unknown as HTMLElement | null;
    if (!layer || typeof layer.setAttribute !== "function") return;
    layer.setAttribute("popover", "manual");
    const style = layer.style;
    style.position = "fixed";
    style.inset = "0";
    style.width = "100%";
    style.height = "100%";
    style.maxWidth = "none";
    style.maxHeight = "none";
    style.margin = "0";
    style.padding = "0";
    style.border = "0";
    style.background = "transparent";
    style.overflow = "hidden";
    try {
      layer.showPopover?.();
    } catch {
      // Already open, or a browser without Popover API: Modal still renders the layer.
    }
    return () => {
      try {
        layer.hidePopover?.();
      } catch {
        // Already closed or unmounted.
      }
    };
  }, []);

  const previous = navigation?.previous;
  const next = navigation?.next;
  const hasNavigation = navigation !== undefined;
  useEffect(() => {
    if (!IS_WEB) return;
    const node = (rootRef.current ?? canvasRef.current) as unknown as HTMLElement | null;
    const doc = node?.ownerDocument;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape") {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        live.current.onClose();
        return;
      }
      if (!hasNavigation || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "ArrowLeft") previous?.();
      if (event.key === "ArrowRight") next?.();
    };
    doc?.addEventListener("keydown", onKeyDown, true);
    return () => doc?.removeEventListener("keydown", onKeyDown, true);
  }, [hasNavigation, previous, next]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width: w, height: h } = event.nativeEvent.layout;
    if (w > 0 && h > 0) setViewport({ width: w, height: h });
  }, []);

  let cursor = "default";
  if (transform.scale > 1) cursor = dragging ? "grabbing" : "grab";

  const actions: ToolbarAction[] = [
    {
      icon: "ZoomIn",
      label: "Zoom in",
      onPress: () => zoomFromCenter(ZOOM_STEP),
      disabled: !uri || transform.scale >= LIMITS.maxScale,
    },
    {
      icon: "ZoomOut",
      label: "Zoom out",
      onPress: () => zoomFromCenter(1 / ZOOM_STEP),
      disabled: !uri || transform.scale <= LIMITS.minScale,
    },
    { icon: "Scan", label: "Reset zoom", onPress: reset, disabled: transform.scale === 1 },
  ];
  const backdropOpacity = dismissOffset.interpolate({
    inputRange: [-DISMISS_DISTANCE * 3, 0, DISMISS_DISTANCE * 3],
    outputRange: [0.2, 1, 0.2],
    extrapolate: "clamp",
  });

  return (
    <View {...pluginRoot} ref={rootRef} testID="image-viewer-layer" style={styles.root}>
      <Animated.View pointerEvents="none" style={[styles.backdrop, { opacity: backdropOpacity }]} />
      <SafeInset style={styles.safe}>
        <View style={styles.stage}>
          <View
            ref={canvasRef}
            onLayout={onLayout}
            accessibilityRole="image"
            accessibilityLabel={label}
            style={[styles.canvas, IS_WEB && ({ cursor, touchAction: "none", userSelect: "none" } as never)]}
            {...responder.panHandlers}
          >
            {uri && fitted ? (
              <Animated.View pointerEvents={IS_WEB ? "auto" : "none"} style={{ transform: [{ translateY: dismissOffset }] }}>
                <View
                  style={{
                    width: fitted.width,
                    height: fitted.height,
                    transform: [{ translateX: transform.x }, { translateY: transform.y }, { scale: transform.scale }],
                  }}
                >
                  <Image source={{ uri }} style={styles.image} resizeMode="contain" />
                </View>
              </Animated.View>
            ) : message ? (
              <Text style={{ color: "white", fontFamily: tokens.fontUi }}>{toolbarLabel(message, language)}</Text>
            ) : null}
          </View>
          {/* Spoken in the reader's language, as the details toolbar is: on a
              phone nothing shows on hover. With a pointer, each button's name
              shows under it, lined up with its right edge so the last ones
              stay on screen. */}
          <SpokenLabelsContext.Provider value>
            {navigation ? (
              <View style={styles.navigation} pointerEvents="box-none">
                <ToolbarButton action={{ icon: "ChevronLeft", label: "Previous image (←)",
                  accessibilityLabel: "Previous image", onPress: () => previous?.(), disabled: !previous }}
                  tokens={tokens} align="start" />
                <ToolbarButton action={{ icon: "ChevronRight", label: "Next image (→)",
                  accessibilityLabel: "Next image", onPress: () => next?.(), disabled: !next }}
                  tokens={tokens} align="end" />
              </View>
            ) : null}
            <TooltipAlignContext.Provider value="end">
              <View style={styles.toolbar} pointerEvents="box-none">
                {actions.map((action) => (
                  <ToolbarButton key={action.label} action={action} tokens={tokens} />
                ))}
                {touchFirst && path ? <CopyPathButton key={path} path={path} tokens={tokens} /> : null}
                {!touchFirst && onReveal ? (
                  <ToolbarButton action={{ icon: "ExternalLink", label: "Open file", onPress: onReveal }} tokens={tokens} />
                ) : null}
                <ToolbarButton action={{ icon: "X", label: "Close the image", onPress: onClose }} tokens={tokens} />
              </View>
            </TooltipAlignContext.Provider>
          </SpokenLabelsContext.Provider>
        </View>
      </SafeInset>
    </View>
  );
}

function CopyPathButton({ path, tokens }: { path: string; tokens: ExtendedThemeTokens }) {
  const { copied, copy } = useCopy();
  return <ToolbarButton action={{
    icon: copied ? "Check" : "Copy",
    label: copied ? "Copied" : "Copy path",
    onPress: () => void copy(path, { feedback: "icon", label: "Copy path" }),
  }} tokens={tokens} />;
}

interface ToolbarAction {
  icon: string;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
}

/**
 * The preview toolbars' button (`ToolbarItem`), for its hover name and spoken
 * label, in the viewer's own look: a filled circle that reads on the black
 * backdrop, larger on a phone.
 */
function ToolbarButton({ action, tokens, align }: { action: ToolbarAction; tokens: ExtendedThemeTokens; align?: "start" | "end" }) {
  return (
    <ToolbarItem
      label={action.label}
      accessibilityLabel={action.accessibilityLabel}
      align={align}
      disabled={action.disabled}
      onPress={action.onPress}
      hitSlop={IS_WEB ? 4 : 6}
      tokens={tokens}
      iconSize={GLYPH_SIZE}
      iconBackground={tokens.v2.surface2}
      buttonStyle={styles.button}
      pressedStyle={({ pressed }) => [
        action.disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {({ hovered }) => (
        <Glyph
          name={action.icon}
          size={GLYPH_SIZE}
          color={hovered && !action.disabled ? tokens.foreground : tokens.foregroundMuted}
        />
      )}
    </ToolbarItem>
  );
}

/**
 * The edges spelled out: React Native 0.81's types call `StyleSheet.absoluteFill`
 * a registered style, which cannot be spread, though it is a plain object on
 * 0.81, 0.86 and the web.
 */
const FILL = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { ...FILL, backgroundColor: "rgba(0, 0, 0, 0.9)" },
  safe: { flex: 1 },
  stage: { flex: 1 },
  canvas: {
    ...FILL,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  image: { width: "100%", height: "100%" },
  navigation: {
    ...FILL, flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: IS_WEB ? space.md : space.sm,
  },
  toolbar: {
    position: "absolute",
    top: space.md,
    right: space.md,
    flexDirection: "row",
    gap: space.xs,
  },
  button: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: BUTTON_SIZE / 2,
  },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});
