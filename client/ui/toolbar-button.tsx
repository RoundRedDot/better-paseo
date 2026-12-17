import { pluginRoot } from "../components/focus-ring";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Modal, Platform, Pressable, StyleSheet, Text, View, type ViewStyle, type StyleProp, type ViewProps, type GestureResponderEvent } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { radiusV2, space } from "../components/theme-tokens";
import { unselectable } from "../components/selection";
import { useCopy } from "./use-copy";
import { useHover } from "./use-hover";
import { timelineActionFill, timelineActionRadius, timelineActionSize } from "./timeline-actions";
import { iconHoverSize } from "./icon-hover-size";
import { UI_SCALE } from "./tokens/typography";
import { cssShadow } from "./tokens/css-shadow";
import { FLOAT, floatShadow } from "./tokens/float";
import { edgeTone, floatEdge } from "./edge";
import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { anchoredTooltipOrigin, liftStackingRow, placeTooltipNear, type DomBox, type TooltipPlacement, type WindowBox } from "./tooltip-placement";
import { bindPreviewFrame, bindRowHover, bindTouchDismiss, openToolbarDetailsLayer, pinTooltipLayer, suppressTouchCallout } from "../web";
import type { PreviewBox } from "./preview-frame";
import { useInputCapabilities } from "./use-input-capabilities";
import { SafeInset } from "./safe-inset";
import { usePreviewEntrance } from "./use-preview-entrance";
import { DROPDOWN_REVEAL, PREVIEW_REVEAL } from "./tokens/motion";

/** How long a pointer rests on a button before its name shows. */
export const TOOLBAR_TOOLTIP_MS = 400;

const TOOLTIP_SLOT = 240;

/** Which edge of the button its name lines up with, so one at a panel edge stays inside it. */
export type TooltipAlign = "start" | "center" | "end";

/**
 * The alignment for the buttons of one group, set by whoever knows which
 * edge the group sits against: a name centred under the last button of a
 * right-aligned group would be cut off by the panel.
 */
export const TooltipAlignContext = createContext<TooltipAlign>("center");

/**
 * Which side a name opens on. A panel's toolbar has its own body below
 * (`below`). A timeline row does not: on web every row is a stacking context
 * that paints over the one before it, so a name below would vanish under the
 * next row; `auto` opens it above unless the list's top edge leaves no room.
 */
export const TooltipSideContext = createContext<"below" | "above" | "auto">("below");
export const TimelineToolbarContext = createContext(false);
/** The turn footer's text metadata keeps the same tint-only feedback as the host footer. */
export const ToolbarHoverTintContext = createContext(false);

/**
 * The size of a toolbar's buttons and their icons. The hover panel's are 24
 * with a 14 icon; the details panel's header and toolbar set 36 on touch and
 * 28 with a pointer (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/block-details-sheet.md, table 5.2).
 */
export interface ToolbarMetrics {
  button: number;
  icon: number;
}
export const TOOLBAR_METRICS: ToolbarMetrics = { button: 24, icon: 14 };
export const ToolbarMetricsContext = createContext<ToolbarMetrics>(TOOLBAR_METRICS);

/**
 * The space between a toolbar's buttons. Content that wraps several of its
 * buttons in one view (copies, a question's controls) spaces them with it, so
 * they keep the toolbar's rhythm: 0 in the phone drawer, where touch targets abut.
 * Null outside a panel toolbar.
 */
export const ToolbarGapContext = createContext<number | null>(null);

/** A row of a content's toolbar buttons, spaced as the toolbar it sits in spaces its own. */
export function ToolbarGroup({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const gap = useContext(ToolbarGapContext) ?? space.xs;
  return <View style={[{ flexDirection: "row", alignItems: "center", gap }, style]}>{children}</View>;
}

/**
 * A number among a toolbar's buttons (the text size, a pager's `2 / 3`): one
 * style for all, 13 beside touch-sized buttons and 12 beside pointer ones.
 */
export function ToolbarNumber({ tokens, children, testID }: { tokens: ExtendedThemeTokens; children: ReactNode; testID?: string }) {
  const metrics = useContext(ToolbarMetricsContext);
  return <Text testID={testID} selectable={false} style={[unselectable, styles.number, {
    color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: metrics.button >= 36 ? 13 : 12 }]}>{children}</Text>;
}

/**
 * One button as a toolbar that folds them into "⋯" knows it: a copy, or a
 * content's own button that may go into the same menu (a render / raw toggle,
 * the translate button).
 */
export interface CopyOverflowItem {
  label: string;
  icon: string;
  /**
   * Drawn in the menu instead of `icon`, which then only names its state (a
   * change of `icon` redraws the menu): a glyph that is not a Lucide name.
   */
  leading?: ReactNode;
  /** The text, or undefined when it is built only on a press: such a button is never dropped as empty. */
  text: string | undefined;
  /** The press: the copy, or the folded button's own action. */
  copy(): void;
  /** Absent for a copy; "view" for a toggle of what the body shows, "translate" for the translate button. */
  kind?: "view" | "translate";
}

/**
 * A toolbar that lays out its copy buttons itself (the details toolbar,
 * `client/details/chrome/copy-overflow.tsx`): each `ToolbarCopyButton` under
 * it registers, in the order it mounts, and draws only while `shows` says so.
 * The others are folded into the toolbar's "⋯" menu, or dropped as empty or
 * a repeat of an earlier one. A `ToolbarFoldButton` and the timeline
 * translate button register too, and fold with the copies.
 */
export interface CopyOverflow {
  register(key: string, read: () => CopyOverflowItem): () => void;
  /** The button's label, icon or text changed. */
  update(key: string): void;
  shows(key: string): boolean;
  /** Icon colour while a button shows its check. */
  copiedColor?: string;
}
export const CopyOverflowContext = createContext<CopyOverflow | null>(null);

/**
 * A toolbar that wants to know whether it carries a pager (the details
 * toolbar: on a phone it then folds its actions into "⋯"). A `ToolPager`
 * under it calls this on mount and the returned function on unmount.
 */
export const ToolbarPagerContext = createContext<(() => () => void) | null>(null);

/**
 * Buttons under it speak their label in the reader's language too. Toolbar
 * buttons elsewhere keep an English accessibility label and translate only
 * the name they show; the block details header and toolbar, drawn on a
 * phone where nothing is shown on hover, are spoken in Chinese with a
 * Chinese host.
 */
export const SpokenLabelsContext = createContext(false);

interface ToolbarButtonProps {
  icon: string;
  /** Accessibility label; shown on hover in the settings page's language. */
  label: string;
  onPress(): void;
  tokens: ExtendedThemeTokens;
  disabled?: boolean;
  checked?: boolean;
  /** Icon colour; muted by default. */
  color?: string;
  align?: TooltipAlign;
  /** A subtle outline for a standalone button, outside a toolbar group, in the floating controls' frame. */
  outlined?: boolean;
  timelineAction?: boolean;
}

/**
 * A 24pt icon button of a preview toolbar. A pointer resting on it shows its
 * name underneath; touch has no hover, so there the label is only spoken.
 */
export function ToolbarButton({ icon, color, tokens, ...props }: ToolbarButtonProps) {
  const metrics = useContext(ToolbarMetricsContext);
  const inTimeline = useContext(TimelineToolbarContext);
  return <ToolbarItem {...props} tokens={tokens} iconSize={metrics.icon}>
    {({ hovered }) => <Icon name={icon} size={metrics.icon}
      color={color ?? ((props.timelineAction || inTimeline) && hovered && !props.disabled ? tokens.foreground : tokens.foregroundMuted)} />}
  </ToolbarItem>;
}

/** A passive toolbar icon with the same hover name as the action buttons. */
export function ToolbarIcon({ children, ...props }: {
  children: ReactNode;
  label: string;
  tokens: ExtendedThemeTokens;
  align?: TooltipAlign;
}) {
  return <ToolbarItem {...props}>{children}</ToolbarItem>;
}

/** A labelled action using the toolbar's shared hover hint and placement. */
export function ToolbarItem({
  children,
  label,
  onPress,
  tokens,
  disabled = false,
  checked,
  align: alignProp,
  outlined = false,
  timelineAction = false,
  buttonStyle,
  insetFillWidth,
  hitSlop,
  accessibilityLabel = label,
  busy,
  details,
  detailsWidth = TOOLTIP_SLOT,
  onLongPress,
  onLayout,
  pressedStyle,
  iconSize,
  iconBackground,
  testID,
}: Omit<ToolbarButtonProps, "icon" | "color" | "onPress"> & {
  /** Or drawn from the hover state, for an icon that brightens under the pointer. */
  children: ReactNode | ((state: { hovered: boolean }) => ReactNode);
  onPress?: (event: GestureResponderEvent) => void;
  testID?: string;
  iconSize?: number;
  iconBackground?: string;
  buttonStyle?: StyleProp<ViewStyle>;
  insetFillWidth?: number;
  /**
   * Applied last, over the toolbar's own disabled and hover looks, for a
   * button with its own pressed appearance.
   */
  pressedStyle?: (state: { pressed: boolean }) => StyleProp<ViewStyle>;
  hitSlop?: number;
  accessibilityLabel?: string;
  busy?: boolean;
  /** Interactive hover content; a long press opens it on touch screens. */
  details?: ReactNode;
  detailsWidth?: number;
  onLongPress?: (anchor: RefObject<View | null>) => void;
  /** The item's own width, for a row that fits its items to one line. */
  onLayout?: ViewProps["onLayout"];
}) {
  const groupAlign = useContext(TooltipAlignContext);
  const sideMode = useContext(TooltipSideContext);
  const metrics = useContext(ToolbarMetricsContext);
  const sized = metrics.button !== TOOLBAR_METRICS.button;
  const inTimeline = useContext(TimelineToolbarContext);
  const square = (timelineAction || inTimeline) && !outlined && iconBackground === undefined && Boolean(onPress);
  const insetFill = square && sized;
  const hoverColor = tokens.v2.surface2;
  const tintOnly = useContext(ToolbarHoverTintContext);
  const anchorRef = useRef<View>(null);
  const detailsRef = useRef<View>(null);
  const tooltipRef = useRef<View>(null);
  const [side, setSide] = useState<TooltipPlacement>("below");
  const preferences = useEnhancerPreferences();
  const spoken = useContext(SpokenLabelsContext);
  const capabilities = useInputCapabilities();
  const align = alignProp ?? groupAlign;
  // A disabled Pressable suppresses hover; its outer slot still receives it.
  const { hovered, hoverProps } = useHover(disabled ? anchorRef : undefined);
  const [keyFocused, setKeyFocused] = useState(false);
  const [named, setNamed] = useState(false);
  const [insideDetails, setInsideDetails] = useState(false);
  const [pressedOpen, setPressedOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const closeDetails = useCallback(() => {
    setPressedOpen(false);
    setNamed(false);
    setInsideDetails(false);
    setFocused(false);
  }, []);
  const open = named || pressedOpen;
  useLayoutEffect(() => {
    if (!details || !open || Platform.OS !== "web") return;
    // RNW Pressables end their parent's hover when a nested action takes it.
    // Track the entire DOM region so copy buttons remain part of the panel.
    const releaseLayer = openToolbarDetailsLayer(detailsRef.current, anchorRef.current, side);
    const releaseHover = bindRowHover(detailsRef.current, () => setInsideDetails(true), () => setInsideDetails(false));
    return () => { releaseHover(); releaseLayer(); };
  }, [Boolean(details), open, side]);
  useLayoutEffect(() => {
    if (details || !open || Platform.OS !== "web") return;
    return pinTooltipLayer?.(tooltipRef.current, anchorRef.current);
  }, [Boolean(details), open]);
  useEffect(() => {
    if (details) suppressTouchCallout(anchorRef.current);
  }, [details]);
  useEffect(() => {
    if (!details || !open || Platform.OS !== "web") return;
    const release = bindTouchDismiss(anchorRef.current, closeDetails, { allowInsideScroll: true });
    const doc = (anchorRef.current as unknown as HTMLElement | null)?.ownerDocument;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") closeDetails(); };
    doc?.addEventListener("keydown", onKeyDown);
    return () => { release(); doc?.removeEventListener("keydown", onKeyDown); };
  }, [details, open, closeDetails]);
  useEffect(() => {
    if (!hovered && !insideDetails && !focused && !keyFocused) {
      // Leave time to cross from the trigger into the interactive bubble.
      if (details) {
        const timer = setTimeout(() => setNamed(false), 120);
        return () => clearTimeout(timer);
      }
      setNamed(false);
      return;
    }
    const timer = setTimeout(() => {
      setSide(sideMode === "above" ? "above" : sideMode === "auto" ? placeTooltipNear(anchorRef.current, Platform.OS, details ? 320 : undefined) : "below");
      setNamed(true);
    }, TOOLBAR_TOOLTIP_MS);
    return () => clearTimeout(timer);
  }, [hovered, insideDetails, focused, keyFocused, details, sideMode]);
  useEffect(() => {
    if (details || !open || sideMode !== "auto" || side !== "below" || Platform.OS !== "web") return;
    return liftStackingRow(anchorRef.current as unknown as DomBox | null);
  }, [Boolean(details), open, sideMode, side]);
  const bubble = details ? <ToolbarDetailsFrame tokens={tokens} side={side}>{details}</ToolbarDetailsFrame> : (
    <TooltipBubble tokens={tokens}>
      <Text selectable={false} numberOfLines={1}
        style={[styles.tooltipText, unselectable, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
        {toolbarLabel(label, preferences.language)}
      </Text>
    </TooltipBubble>
  );
  return (
    // Every web View is its own stacking context (`z-index: 0`), so the name
    // can only rise over the buttons after this one if the button does.
    <View ref={anchorRef} collapsable={details || onLongPress ? false : undefined} onLayout={onLayout}
      style={[styles.anchor, open && styles.raised]}>
      <Pressable
        testID={testID}
        accessibilityRole={onPress ? "button" : "image"}
        accessibilityLabel={spoken ? toolbarLabel(accessibilityLabel, preferences.language) : accessibilityLabel}
        accessibilityState={onPress ? { disabled, checked, busy } : undefined}
        aria-busy={busy}
        focusable={onPress ? undefined : false}
        disabled={disabled}
        hitSlop={hitSlop ?? (square && capabilities.touch ? (44 - metrics.button) / 2 : 4)}
        onPress={disabled ? undefined : square && onPress ? (event) => { event?.stopPropagation?.(); onPress(event); } : onPress}
        onLongPress={!disabled && (details || onLongPress) ? () => {
          if (onLongPress) return onLongPress(anchorRef);
          setSide(sideMode === "auto" ? placeTooltipNear(anchorRef.current, Platform.OS, 320) : "below");
          setPressedOpen(true);
        } : undefined}
        onFocus={details && capabilities.hover ? () => setFocused(true) : square && Platform.OS === "web" ? (event) => {
          const node = event.currentTarget as unknown as HTMLElement;
          setKeyFocused(node.matches(":focus-visible"));
        } : undefined}
        onBlur={details ? () => setFocused(false) : square ? () => setKeyFocused(false) : undefined}
        {...hoverProps}
        style={({ pressed }) => [
          styles.button,
          sized && { width: metrics.button, height: metrics.button, borderRadius: metrics.button / 2 },
          Platform.OS === "web" && onPress && styles.pointer,
          outlined && styles.outlined,
          outlined && floatEdge(edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark)),
          buttonStyle,
          insetFillWidth !== undefined && { width: insetFillWidth },
          square && { borderRadius: timelineActionRadius },
          square && !insetFill && !disabled && (hovered || pressed || keyFocused) && { backgroundColor: timelineActionFill(tokens, pressed) },
          disabled && styles.disabled,
          !square && !tintOnly && iconSize === undefined && onPress && !disabled && hovered && { backgroundColor: hoverColor },
          !square && !tintOnly && iconSize === undefined && onPress && !disabled && pressed && { backgroundColor: hoverColor },
          pressedStyle?.({ pressed }),
        ]}
      >
        {({ pressed }) => {
          const content = typeof children === "function" ? children({ hovered: hovered || keyFocused || (square && pressed) }) : children;
          // Keep the icon under the same noninteractive view from pointer down to up.
          // Inserting the fill on press removes the SVG that received pointer down.
          if (insetFill) {
            return <View pointerEvents="none" testID="toolbar-icon-fill"
              style={{ width: insetFillWidth ?? timelineActionSize, height: timelineActionSize, borderRadius: timelineActionRadius,
                alignItems: "center", justifyContent: "center",
                backgroundColor: !disabled && (hovered || pressed || keyFocused) ? timelineActionFill(tokens, pressed) : "transparent" }}>{content}</View>;
          }
          if (square || tintOnly || iconSize === undefined || !onPress) return content;
          const diameter = iconHoverSize(iconSize);
          return <View pointerEvents="none" testID="toolbar-icon-fill"
            style={{ width: diameter, height: diameter, borderRadius: diameter / 2,
              alignItems: "center", justifyContent: "center",
              backgroundColor: !disabled && (hovered || pressed) ? hoverColor : iconBackground ?? "transparent" }}>{content}</View>;
        }}
      </Pressable>
      {pressedOpen && Platform.OS !== "web" ? (
        <AnchoredToolbarDetails anchor={anchorRef} close={closeDetails} width={detailsWidth} tokens={tokens}>{details}</AnchoredToolbarDetails>
      ) : open ? (
        <View ref={tooltipRef} collapsable={false} pointerEvents={details ? "box-none" : "none"}
          style={[styles.tooltipSlot, side === "above" ? styles.above : styles.below, ALIGN[align],
            sized && align === "center" && { left: metrics.button / 2 - TOOLTIP_SLOT / 2 },
            details ? { width: detailsWidth, marginTop: 0, marginBottom: 0 } : null]}>
          {details ? (
            <Pressable ref={detailsRef} accessible={false} focusable={false}
              // Padding keeps the visible gap inside the panel's hover target.
              style={side === "above" ? styles.detailsAbove : styles.detailsBelow}
              onFocus={capabilities.hover ? () => setFocused(true) : undefined}
              onBlur={() => setFocused(false)}
              onHoverIn={Platform.OS !== "web" ? () => setInsideDetails(true) : undefined}
              onHoverOut={Platform.OS !== "web" ? () => setInsideDetails(false) : undefined}>
              {bubble}
            </Pressable>
          ) : bubble}
        </View>
      ) : null}
    </View>
  );
}

/** The modal avoids clipping by native timeline rows; its panel stays by the pressed control. */
export const ResizedToolbarDetailsContext = createContext(false);

export function AnchoredToolbarDetails({ anchor, close, children, tokens, width = TOOLTIP_SLOT, movable = false }: {
  anchor: RefObject<View | null>;
  close(): void;
  children: ReactNode;
  width?: number;
  tokens: ExtendedThemeTokens;
  movable?: boolean;
}) {
  const stageRef = useRef<View>(null);
  const panelRef = useRef<View>(null);
  const [box, setBox] = useState<PreviewBox | null>(null);
  const [bounds, setBounds] = useState<{ anchor: WindowBox; stage: WindowBox } | null>(null);
  const [panel, setPanel] = useState<{ width: number; height: number } | null>(null);
  const [shown, setShown] = useState(false);
  const measure = useCallback(() => {
    stageRef.current?.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) return;
      const stage = { x, y, width, height };
      anchor.current?.measureInWindow((x, y, width, height) => {
        setBounds({ stage, anchor: { x, y, width, height } });
      });
    });
  }, [anchor]);
  const origin = bounds && panel ? anchoredTooltipOrigin(bounds.anchor, bounds.stage, panel) : null;
  useLayoutEffect(() => {
    if (!movable || !bounds || !origin) return;
    const node = panelRef.current as unknown as HTMLElement | null;
    if (!node) return;
    return bindPreviewFrame(node, {
      toolbar: () => node.querySelector('[data-testid="translation-header"]'),
      readBox: () => {
        const rect = node.getBoundingClientRect();
        return { x: rect.left - bounds.stage.x, y: rect.top - bounds.stage.y, width: rect.width, height: rect.height };
      },
      writeBox: setBox,
      hold: () => {}, place: () => {}, leave: () => {},
      bounds: () => ({ width: bounds.stage.width, height: bounds.stage.height }),
    });
  }, [movable, bounds, Boolean(origin)]);
  return (
    <Modal visible transparent animationType="none" onRequestClose={close} onShow={() => { setShown(true); measure(); }} statusBarTranslucent>
      <Pressable {...pluginRoot} accessibilityRole="button" accessibilityLabel="Close preview"
        onPress={close} style={StyleSheet.absoluteFill} />
      <SafeInset pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View {...pluginRoot} ref={stageRef} collapsable={false} testID="toolbar-details-stage" pointerEvents="box-none"
          onLayout={measure} style={{ flex: 1 }}>
          <View ref={panelRef} testID="toolbar-details-panel" accessibilityViewIsModal
            pointerEvents={origin ? "auto" : "none"} accessibilityElementsHidden={!origin}
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              setPanel((previous) => previous?.width === width && previous.height === height ? previous : { width, height });
            }}
            style={{ position: "absolute", width: box?.width ?? (bounds ? Math.min(width, bounds.stage.width - 16) : width),
              height: box?.height, maxWidth: "100%", opacity: origin ? 1 : 0, left: box?.x ?? origin?.left ?? 0, top: box?.y ?? origin?.top ?? 0 }}>
            <ToolbarDetailsFrame tokens={tokens} ready={shown && origin !== null} stretch={box !== null}>
              <ResizedToolbarDetailsContext.Provider value={box !== null}>{children}</ResizedToolbarDetailsContext.Provider>
            </ToolbarDetailsFrame>
          </View>
        </View>
      </SafeInset>
    </Modal>
  );
}

/** Shared popup frame; desktop dropdown motion does not change its measured bounds. */
export function ToolbarDetailsFrame({ tokens, children, side = "above", ready = true, stretch = false }: {
  tokens: ExtendedThemeTokens; children: ReactNode; side?: TooltipPlacement; ready?: boolean; stretch?: boolean;
}) {
  const shift = Platform.OS === "web" ? DROPDOWN_REVEAL.shift : PREVIEW_REVEAL.shift;
  const entrance = usePreviewEntrance({ ready, from: side === "below" ? -shift : shift, dropdown: true });
  return <Animated.View style={[entrance, stretch && { flex: 1 }, Platform.OS === "web" && { transformOrigin: side === "below" ? "center top" : "center bottom" }]}>
    <View testID="toolbar-details-frame" style={{ backgroundColor: tokens.surface0,
      ...floatEdge(edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark), floatShadow(tokens)),
      borderRadius: FLOAT.radius, flex: stretch ? 1 : undefined }}>
      <View style={{ borderRadius: FLOAT.radius - 1, overflow: "hidden", flex: stretch ? 1 : undefined }}>{children}</View>
    </View>
  </Animated.View>;
}

/**
 * Registers `item` with the toolbar's overflow, if any, and says whether the
 * button draws in place. Null registers nothing: a button that draws nothing.
 */
export function useOverflowSlot(item: CopyOverflowItem | null): boolean {
  const overflow = useContext(CopyOverflowContext);
  const key = useId();
  const latest = useRef<CopyOverflowItem | null>(null);
  latest.current = item;
  const present = item !== null;
  // Registered once, so the button keeps its place while its text grows.
  const register = overflow?.register;
  const update = overflow?.update;
  useLayoutEffect(() => present ? register?.(key, () => latest.current!) : undefined, [register, key, present]);
  useLayoutEffect(() => {
    if (present) update?.(key);
  }, [update, key, present, item?.label, item?.icon, item?.text]);
  return !overflow || !present || overflow.shows(key);
}

/**
 * A content's toolbar button that the details toolbar may fold into its "⋯"
 * with the copies when the row is full: a render / raw toggle. Anywhere else
 * it is a plain `ToolbarButton`.
 */
export function ToolbarFoldButton(props: ToolbarButtonProps) {
  const shows = useOverflowSlot({ label: props.label, icon: props.icon, text: undefined, copy: props.onPress, kind: "view" });
  return shows ? <ToolbarButton {...props} /> : null;
}

/**
 * An action among the content's right-hand buttons (open the file, its
 * folder) that the details toolbar folds into its "⋯" with the copies, in
 * their place, when the row is full. Anywhere else a plain `ToolbarButton`.
 */
export function ToolbarActionButton(props: ToolbarButtonProps) {
  const shows = useOverflowSlot({ label: props.label, icon: props.icon, text: undefined, copy: props.onPress });
  return shows ? <ToolbarButton {...props} /> : null;
}

/**
 * A toolbar button that copies; its icon turns into a check for 1.2 s once the
 * text is on the clipboard. Under a `CopyOverflowContext` it draws only while
 * that toolbar has room for it and it is not empty or a repeat.
 */
export function ToolbarCopyButton({ text, icon = "Copy", label, tokens, align, outlined, timelineAction }: {
  /** The raw text, or a function that builds it only when pressed. */
  text: string | (() => string);
  icon?: string;
  label: string;
  tokens: ExtendedThemeTokens;
  align?: TooltipAlign;
  outlined?: boolean;
  timelineAction?: boolean;
}) {
  const { copied, copy } = useCopy();
  const onPress = useCallback(() => {
    const value = typeof text === "function" ? text() : text;
    if (value) void copy(value, { feedback: "icon", label });
  }, [copy, text]);
  const overflow = useContext(CopyOverflowContext);
  const shows = useOverflowSlot({ label, icon, text: typeof text === "string" ? text : undefined, copy: onPress });
  if (!shows) return null;
  return (
    <ToolbarButton
      icon={copied ? "Check" : icon}
      label={copied ? "Copied" : label}
      color={copied ? overflow?.copiedColor ?? tokens.foreground : undefined}
      onPress={onPress}
      tokens={tokens}
      align={align}
      outlined={outlined}
      timelineAction={timelineAction}
    />
  );
}

/** The bubble a hover name is drawn in, for other hover hints to share. */
export function TooltipBubble({ tokens, children }: { tokens: ExtendedThemeTokens; children: ReactNode }) {
  return <View style={[styles.tooltip, tooltipLook(tokens)]}>{children}</View>;
}

/**
 * An opaque bubble: the v2 surfaces are tints of the foreground, and the
 * code under a name would show through one.
 */
function tooltipLook(tokens: ExtendedThemeTokens) {
  return {
    backgroundColor: tokens.surface0,
    ...floatEdge(edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark), cssShadow({
      ...tokens.v2.elevation.overlay,
      shadowOffset: { width: 0, height: 2 },
      shadowRadius: 8,
      shadowOpacity: tokens.isDark ? 0.36 : 0.12,
    })),
  };
}

// The slot is wider than any name and the bubble sits at one end or in the
// middle of it, so no measuring is needed to centre it under the button.
const ALIGN = StyleSheet.create({
  start: { left: 0, width: TOOLTIP_SLOT, alignItems: "flex-start" },
  center: { left: 12 - TOOLTIP_SLOT / 2, width: TOOLTIP_SLOT, alignItems: "center" },
  end: { right: 0, width: TOOLTIP_SLOT, alignItems: "flex-end" },
});

const styles = StyleSheet.create({
  number: { textAlign: "center", fontVariant: ["tabular-nums"] },
  anchor: { position: "relative", flexShrink: 0 },
  raised: { zIndex: 1 },
  button: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  pointer: { cursor: "pointer" } as ViewStyle,
  // A standalone button takes the floating controls' frame (float.ts) and the
  // table menu's rounded square, so the table's touch button keeps the corners
  // of the menu a pointer opens and of the frame a selection widens it into.
  outlined: { width: FLOAT.control, height: FLOAT.control, borderRadius: radiusV2.menu },
  disabled: { opacity: 0.35 },
  tooltipSlot: {
    position: "absolute",
    zIndex: 10,
  },
  below: { top: "100%", marginTop: space.xs },
  above: { bottom: "100%", marginBottom: space.xs },
  detailsAbove: { paddingBottom: space.xs },
  detailsBelow: { paddingTop: space.xs },
  tooltip: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radiusV2.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tooltipText: { fontSize: UI_SCALE.base, lineHeight: 18, whiteSpace: "nowrap" } as object,
});
