import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type TextProps, type ViewStyle } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { mix, radiusV2, space, withAlpha } from "../components/theme-tokens";
import { selectableTextStyle, unselectable } from "../components/selection";
import { selectionSurface } from "../components/selection-actions";
import { surfaceProps } from "../components/view-props";
import { renderMarkIcon } from "../components/mark-icon";
import { codeSurface } from "../components/host-font-escape";
import { truncateMiddle } from "../paths/truncate-middle";
import { TYPE } from "./tokens/typography";
import { useHover } from "./use-hover";
import { useInputCapabilities } from "./use-input-capabilities";
import { useEnhancerPreferences } from "../preferences";
import { TimelineToolbarContext, TooltipAlignContext, TooltipSideContext } from "./toolbar-button";
import { HoverPreview, HoverPreviewContext, RowLongPressContext, useHoverPreview } from "./hover-preview";
import { HoverTip, type HoverTipContent } from "./hover-tip";
import { useScrollAnchor, type ScrollAnchor } from "./scroll-anchor";
import { useContainerButton } from "./container-button";
import { BlockPlacementContext, type BlockEntry, type CopyItem } from "../details/contracts";
import { registerBlock, type BlockRegistration } from "../details/block-registry";
import { detailsApi, readDetails, useMarkerPhase } from "../details/details-store";
import { rowPressAction } from "../details/click-model";
import { CurrentMarker } from "../details/current-marker";
import { RowMenu, type RowMenuAnchor } from "../details/row-menu";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { SelectionTranslationContext } from "../translation/selection";
import { SelectionTranslationScope } from "../translation/ui";
import { selectionColorProps } from "../components/text-selection";
import { useTimelineActionVisibility } from "./timeline-actions";
import { StickyStepContext, StickyStripeContext } from "../details/sticky-step";

/**
 * Row geometry (S7 design spec §2.5, F0 "Row heights and hit areas").
 *
 * A row is outdented by `bleed` on both sides and padded back by the same
 * amount, so its status slot starts on the prose edge and every row's verb,
 * a failed row's error line and an opened body share one text column at
 * `textColumn`. The slot is exactly as wide as the 14pt icon, so the icon's
 * left edge sits on the prose edge rather than centred a few points in; the
 * slot's trailing pad and `slotTrim` keep the icon-to-text gap at 6 while the
 * row's other parts stay `gap` apart. Rows are 26 tall on desktop and 28 on touch, tighter than
 * the host's own 30, and touch rows reach 44 through `hitSlop`.
 */
export const DISCLOSURE_HEADER = {
  height: { desktop: 26, compact: 28 },
  hit: 44,
  paddingX: space.sm,
  bleed: space.sm,
  gap: space.sm,
  iconSlot: 16,
  /** The slot's trailing pad: the slot's content box is the icon's 14pt square. */
  iconSlotPad: 2,
  icon: 14,
  /**
   * The slot's trailing margin: it pulls the text in from the row's `gap` to
   * `space.xs`, so the icon sits close to its text.
   */
  slotTrim: space.xs - space.sm,
  verb: TYPE.label.size,
  target: TYPE.target,
  meta: TYPE.meta.size,
  chevron: 14,
  /** Slot + the trimmed gap: where the verb, an error line and an opened body start. */
  textColumn: 16 + space.xs,
  /** Middle-truncation budget for a string target, in characters. */
  targetBudget: { desktop: 72, compact: 40 },
} as const;

/**
 * How loud a row is (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/quiet-tool-rows.md). `quiet` is a call
 * that has finished: it sits one step behind the prose. `active` is one still
 * running, its target halfway back to `foreground`. `loud` is a row that waits
 * for the reader (an open question) and is never dimmed.
 */
export type RowTone = "quiet" | "active" | "loud";

/** The colours a row's parts are drawn in, for its tone and state. */
export interface RowPalette {
  target: string;
  meta: string;
  icon: string;
  diffAdd: string;
  diffDel: string;
}

/**
 * Hover, a press and an opened row raise a row to the full-contrast palette;
 * at rest it takes its tone.
 */
export function rowPalette(tokens: ExtendedThemeTokens, tone: RowTone, lit: boolean): RowPalette {
  if (lit || tone === "loud") {
    return {
      target: tokens.foreground,
      meta: tokens.foregroundMuted,
      icon: tokens.foregroundMuted,
      diffAdd: tokens.success,
      diffDel: tokens.danger,
    };
  }
  const row = tokens.row;
  return {
    target: tone === "active" ? row.targetActive : row.target,
    meta: tone === "active" ? tokens.foregroundMuted : row.meta,
    icon: row.icon,
    diffAdd: row.diffAdd,
    diffDel: row.diffDel,
  };
}

/**
 * The palette of the row a node is drawn in. Null outside a row, where a part
 * shared with bodies and previews (`PathText`) keeps its own colours.
 */
export const RowPaletteContext = createContext<RowPalette | null>(null);

/** Paths inside a details row share its body press instead of taking the tap. */
export const RowBodyPressContext = createContext<((event?: GestureResponderEvent) => void) | undefined>(undefined);

/**
 * A tool icon in the row's icon colour, unless `color` sets a status. A
 * `provider:*` name draws that harness's mark as a one-colour silhouette, so
 * it sits among the Lucide icons rather than in its brand hue.
 */
export function RowIcon({ name, color, size = DISCLOSURE_HEADER.icon }: { name: string; color?: string; size?: number }) {
  const palette = useContext(RowPaletteContext);
  const drawn = color ?? palette?.icon ?? "currentColor";
  // Drawn bare, without Glyph's box: a row's icon is one view whichever set it comes from.
  // `tintColor` takes no `currentColor`; Glyph's default grey stands in for it.
  return renderMarkIcon({ name, size,
    brandColor: drawn === "currentColor" ? "#94a3b8" : drawn,
    providerColor: drawn === "currentColor" ? undefined : drawn,
  }) ?? <Icon name={name} size={size} color={drawn} />;
}

/** Text in one of the row's palette colours; a `style` colour still wins. */
export function RowText({ part, style, ...props }: TextProps & { part: keyof RowPalette }) {
  const palette = useContext(RowPaletteContext);
  return <Text {...props} style={[palette ? { color: palette[part] } : null, style]} />;
}

const ACTION_GAP = space.xs;

export interface DisclosureHeaderProps {
  expanded: boolean;
  onToggle(): void;
  expandOnBodyPress?: boolean;
  detailsTitle?: string | { text: string; mono: boolean };
  detailsSubtitle?: readonly string[];
  detailsTone?: BlockEntry["tone"];
  detailsIcon?: string;
  copyItems?(): CopyItem[];
  readsImage?: boolean;
  onViewImage?(): void;
  /**
   * Selection for a separately registered details entry. Such a row only
   * opens the panel: it reports `selected` rather than `expanded`, and its
   * hover hint is the panel icon rather than a chevron.
   */
  detailsMarker?: { agentId: string; id: string; selected: boolean };
  tokens: ExtendedThemeTokens;
  /** `layout.compact`. */
  compact?: boolean;
  /** A fixed-width prefix inside the row's hover and press area. */
  leading?: { content: ReactNode; width: number };
  /** Vertical space included in a work step's painted and interactive header. */
  cellPaddingY?: number;
  /** The status slot: a muted tool icon, a `RunningDot`, a failure mark. */
  icon?: ReactNode;
  /**
   * The icon reports status (running, failed) rather than the kind of row, so
   * it stays when the reader chose label-only rows.
   */
  iconIsStatus?: boolean;
  /**
   * What happened: "Read", "Bash", "Thought". Drawn unless the reader chose
   * icon-only rows and a target stands in for it; it always opens the
   * accessibility label.
   */
  verb: string;
  verbSuffix?: string;
  /** Leave room for the target when the verb contains a user-visible title. */
  fitVerb?: boolean;
  /**
   * What it happened to. A string is drawn monospace and middle-truncated. A
   * node (a `PathText` with `grow`, a preview `Text`) must take the free width
   * itself (`flex: 1`, `minWidth: 0`).
   */
  target?: ReactNode;
  /** Show the start of prose targets, leaving the end to the row's ellipsis. */
  targetTruncation?: "middle" | "tail";
  /** Number of operations sharing this header; single calls have no badge. */
  count?: number;
  /**
   * Right-aligned facts: "L10–80", "exit 0", "1.2s". All of them are spans of
   * one monospace Text, so a nested `Text` may colour one (`+4` in success).
   */
  meta?: ReadonlyArray<string | ReactNode>;
  /** A view before the meta Text that cannot be a span (a pressable path). */
  metaLead?: ReactNode;
  /** Secondary service name, omitted when the row is narrow. */
  serviceName?: string;
  /** A view after the meta Text that cannot be a span (a status icon). */
  metaTrail?: ReactNode;
  /** Row-end buttons keep their slots when hovering or tabbing into the row. */
  actions?: ReactNode;
  /** Overlay the actions on a timeline row without a card surface. */
  overlayActions?: boolean;
  /** The row carries actions that must be available even while collapsed on touch. */
  actionsOnTouch?: boolean;
  /** Keep hover actions shown without the pointer, e.g. while a menu of theirs is open. */
  actionsActive?: boolean;
  /** Keep the content surface highlighted while a caller-owned menu is open. */
  rowHighlighted?: boolean;
  /**
   * Touch entry for the primary action (plan §3.8): long-press the row. On iOS
   * and Android a collapsed row with `previewContent` opens its preview on a
   * long press instead, and the preview carries the copy actions.
   */
  onLongPress?(): void;
  accessibilityLabel?: string;
  /**
   * Built only while hovered, or long-pressed on a phone; does not change the
   * disclosure state.
   */
  previewContent?(): ReactNode;
  /** The row's name across remounts, so a preview open as the host redraws the row stays open. */
  previewKey?: string;
  /** The preview opened, for content that is fetched only when it is shown. */
  onPreviewOpen?(): void;
  /** False when the preview holds no text to wrap, so it has no wrap toggle. */
  previewWraps?: boolean;
  /**
   * False keeps `onLongPress` on a phone instead of the long-press preview;
   * the hover preview on web is unchanged. An image read opens the picture.
   */
  pressPreview?: boolean;
  /**
   * Keeps the row in place when it toggles. The row brings its own; a card
   * whose row moves into another parent when it opens (`StickyCard`) passes
   * one that outlives the move, or the remounted row forgets the press.
   */
  scrollAnchor?: ScrollAnchor;
  /** How loud the row is at rest; see `RowTone`. */
  tone?: RowTone;
  /**
   * The verb carries the outcome ("Finished", "Needs permission"), so it stays
   * beside the target whatever the reader's row label style.
   */
  keepVerb?: boolean;
  /** The verb's colour for a row that reports a state (danger, warning). */
  verbColor?: string;
  /** `ui` draws the meta in the interface face, as agent rows read as words. */
  metaFont?: "mono" | "ui";
  /**
   * Nothing to open: the body would repeat the row. The row neither toggles
   * nor lights up on hover (no paint, chevron or preview); hover still shows
   * its actions, so the copy button stays in reach.
   */
  inert?: boolean;
  /**
   * A status row rather than a tool to open: it paints no hover state, takes
   * no hover-revealed actions and shows no hover chevron or preview.
   */
  indicator?: boolean;
  /** The row is the header of a card inside the timeline column. */
  card?: boolean;
  /**
   * A tooltip a pointer resting on the row brings up, until it presses the
   * row or the details panel shows it. Built only while it shows.
   */
  hoverTip?(): HoverTipContent;
}

/**
 * The single row every collapsible block uses (S7 design spec §3.1):
 *
 *   [slot] Verb  target……………………  meta
 *
 * No frame and no fill of its own. Hover, a press or a held
 * long-press paints a translucent highlight. There is no chevron at rest: the whole row is the
 * control. Where the pointer can hover, the slot shows a chevron while the row
 * is hovered, in place of the icon, so nothing moves; an opened row keeps a
 * down chevron there.
 *
 * At rest the row draws in its `tone`'s quiet palette, one step behind the
 * prose; hover, a press and an opened body raise it to full contrast. Parts a
 * caller supplies (`RowIcon`, `RowText`, a `PathText` target) read the palette
 * from `RowPaletteContext`.
 *
 * Six views for a row with a string target: the row, the slot, its icon, the
 * verb (unless the reader chose icon-only rows), the target and the meta. Hover adds the actions only while hovered.
 * Label-only rows keep the slot empty, so the text column never moves.
 *
 * All text is non-selectable: the row is a press target, and a long press
 * must never compete with text selection. An inert row presses nothing, so
 * its verb and target are selectable: they are all there is to copy.
 *
 * The row stays where it was pressed and the body opens below it. The native
 * timeline is an inverted list that holds its bottom still, so without
 * `useScrollAnchor` a body opening near the end would push the row up by its
 * whole height, and closing one would drop the row down the screen.
 */
export function DisclosureHeader({
  expanded,
  onToggle,
  expandOnBodyPress = false,
  tokens,
  compact = false,
  card = false,
  leading,
  cellPaddingY = 0,
  icon,
  iconIsStatus = false,
  verb,
  verbSuffix = "",
  fitVerb = false,
  target,
  targetTruncation = "middle",
  count,
  meta,
  metaLead,
  serviceName,
  metaTrail,
  actions,
  overlayActions: overlayRowActions = false,
  actionsOnTouch = false,
  actionsActive = false,
  rowHighlighted = false,
  onLongPress,
  accessibilityLabel,
  previewContent,
  previewKey,
  onPreviewOpen,
  previewWraps = true,
  pressPreview = true,
  scrollAnchor,
  tone = "quiet",
  inert = false,
  indicator = false,
  keepVerb = false,
  verbColor,
  metaFont = "mono",
  detailsTitle,
  detailsSubtitle,
  detailsTone,
  detailsIcon,
  copyItems,
  readsImage = false,
  onViewImage,
  detailsMarker,
  hoverTip,
}: DisclosureHeaderProps) {
  const preferences = useEnhancerPreferences();
  const stickyStep = useContext(StickyStepContext);
  const cellInsets = stickyStep?.cellInsets;
  const leadingInsets = cellInsets ? {
    marginLeft: -cellInsets.left, marginRight: -cellInsets.right,
    paddingLeft: cellInsets.left, paddingRight: cellInsets.right,
  } : styles.leadingInsets;
  const placement = useContext(BlockPlacementContext);
  const selectionScope = useContext(SelectionTranslationContext);
  const previewOwner = useContext(HoverPreviewContext);
  const detailsEnabled = Boolean(preferences.blockDetails && placement && previewKey && !previewOwner);
  const markerPhase = useMarkerPhase(detailsEnabled ? placement!.agentId : "", detailsEnabled ? previewKey! : "");
  const isCurrent = detailsEnabled && markerPhase === "on";
  // A row needs no marker subscription before its first selection. Once
  // selected, retain the instance through linger, fade and later reopening.
  const hasMarker = useRef(false);
  if (detailsEnabled && markerPhase !== "off") hasMarker.current = true;
  const [menuAnchor, setMenuAnchor] = useState<RowMenuAnchor | null>(null);
  const menuOpen = menuAnchor !== null;
  useEffect(() => { if (!detailsEnabled) setMenuAnchor(null); }, [detailsEnabled]);
  const preview = useHoverPreview(Boolean(previewContent) && !expanded && !actionsActive && !inert && !indicator && !isCurrent && !menuOpen, previewKey);
  useEffect(() => {
    if (preview.open) onPreviewOpen?.();
  }, [preview.open, onPreviewOpen]);
  const ownAnchor = useScrollAnchor(expanded);
  const anchor = scrollAnchor ?? ownAnchor;
  const { anchorRef } = preview;
  const legacyLongPress = (pressPreview ? preview.press : undefined) ?? onLongPress;
  const rowRef = useCallback(
    (node: View | null) => {
      anchorRef.current = node;
      anchor.ref.current = node;
    },
    [anchorRef, anchor.ref],
  );
  // The row holds its copy buttons and a pressable path, so on web it is a
  // <div> with role="button" rather than a <button> (see `useContainerButton`).
  const button = useContainerButton(detailsEnabled || !inert, rowRef);
  const toggle = useCallback(() => {
    anchor.arm();
    onToggle();
  }, [anchor, onToggle]);
  const capabilities = useInputCapabilities(compact);
  const hover = useHover(anchorRef);
  const actionHover = useHover();
  // An inert row's hover only brings up its actions; an indicator row's hover does nothing.
  const actionFrame = card || overlayRowActions;
  const pointerHover = (hover.hovered || (actionFrame && actionHover.hovered)) && !indicator;
  const hovered = pointerHover && !inert;
  const { hoverProps } = hover;
  const [wideRow, setWideRow] = useState(false);
  const showService = serviceName && wideRow && !compact;
  const [pressed, setPressed] = useState(false);
  const pressIn = useCallback(() => {
    setPressed(true);
    anchor.hold();
  }, [anchor]);
  const pressOut = useCallback(() => setPressed(false), []);
  const palette = rowPalette(tokens, tone, hovered || pressed || expanded || menuOpen || isCurrent || Boolean(detailsMarker?.selected));
  const rowLabelStyle = preferences.rowLabelStyle;
  // Icon-only rows still need words: a row with no target keeps its verb.
  const hasTarget = target !== undefined && target !== null && target !== "";
  const showVerb = keepVerb || rowLabelStyle !== "icon" || !hasTarget;
  const showIcon = rowLabelStyle !== "label" || iconIsStatus;
  const block = tokens.typography.block;
  const height = compact ? block.rowHeight.compact : block.rowHeight.desktop;
  const slop = capabilities.touch && !cellPaddingY ? Math.max(0, (DISCLOSURE_HEADER.hit - height) / 2) : 0;
  const targetType = block.target;
  const textSelect = inert && !detailsEnabled ? selectableTextStyle : unselectable;

  const touchActions = capabilities.touch && (actionsOnTouch || expanded);
  const actionSlot = !indicator && actions !== undefined && (capabilities.hover || touchActions);
  // Only transient (hover-revealed) actions float over the row's end; actions
  // that stay up on touch take their own slot so they never cover the meta.
  const floatActions = actionFrame && !touchActions;
  const overlayActions = floatActions || (stickyStep !== null && capabilities.hover && !touchActions);
  const highlightRow = hovered || rowHighlighted || (detailsEnabled && (menuOpen || (!actionFrame && actionsActive) || pressed));
  const { visible: showActions, focusProps: actionFocusProps } =
    useTimelineActionVisibility(pointerHover || actionsActive || touchActions);
  // An opened row shows which way it went; a status icon (running, failed)
  // keeps its place, since it says more than the direction.
  const showChevron = !inert && !indicator && ((capabilities.hover && hovered) || (expanded && !iconIsStatus));

  const verbLabel = verb + verbSuffix;
  const baseLabel = accessibilityLabel ?? (typeof target === "string" && target ? `${verbLabel} ${target}` : verbLabel);
  const label = count && count > 1 ? `${baseLabel}, ${count} operations` : baseLabel;
  const title = typeof detailsTitle === "object" ? detailsTitle.text : detailsTitle ?? baseLabel;
  const registration = useRef<BlockRegistration | null>(null);
  const registeredKey = useRef<string | null>(null);
  const justRegistered = useRef(false);
  const liveCallbacks = useRef<{
    render(): ReactNode;
    copies(): CopyItem[];
    onOpen?: () => void;
  }>({ render: () => null, copies: () => [] });
  liveCallbacks.current = {
    render: previewContent && selectionScope ? () => <SelectionTranslationScope
      agentId={selectionScope.agentId} kind={selectionScope.kind} streaming={selectionScope.streaming}>
      {previewContent()}
    </SelectionTranslationScope> : previewContent ?? (() => null),
    copies: copyItems ?? (() => []),
    onOpen: onPreviewOpen,
  };
  const subtitle = detailsEnabled
    ? (detailsSubtitle ?? meta?.filter((part): part is string => typeof part === "string") ?? [])
      .map((part) => toolbarLabel(part, preferences.language))
    : null;
  const metaKey = detailsEnabled
    ? `${placement!.at}|${placement!.kind}|${inert ? 1 : 0}|${title}|${typeof detailsTitle === "object" ? detailsTitle.mono : typeof target === "string"}|${detailsTone ?? ""}|${detailsIcon ?? "FileText"}|${readsImage ? 1 : 0}|${subtitle!.join("\u0000")}`
    : null;
  const entry = useRef<BlockEntry | null>(null);
  entry.current = detailsEnabled ? {
    id: previewKey!, agentId: placement!.agentId, at: placement!.at, kind: placement!.kind,
    seq: 0, mounted: true, navigable: !inert, hasBody: !inert,
    title, titleMono: typeof detailsTitle === "object" ? detailsTitle.mono : typeof target === "string",
    subtitle: subtitle!,
    tone: detailsTone, icon: detailsIcon ?? "FileText", readsImage,
    render: () => liveCallbacks.current.render(),
    copies: () => liveCallbacks.current.copies(),
    onOpen: () => liveCallbacks.current.onOpen?.(),
    measure: () => new Promise((resolve) => {
      const node = anchorRef.current;
      if (!node) return resolve(null);
      node.measureInWindow((_x, top, _width, height) => resolve({ top, height }));
    }),
  } : null;
  useEffect(() => {
    if (!entry.current) return;
    const handle = registerBlock(entry.current);
    registration.current = handle;
    registeredKey.current = metaKey;
    justRegistered.current = true;
    return () => {
      handle.release();
      registration.current = null;
      registeredKey.current = null;
    };
  }, [detailsEnabled, placement?.agentId, previewKey]);
  useEffect(() => {
    if (justRegistered.current) {
      justRegistered.current = false;
      return;
    }
    if (!entry.current || !registration.current) return;
    if (!isCurrent && registeredKey.current === metaKey) return;
    registeredKey.current = metaKey;
    registration.current.update(entry.current);
  });
  const pressedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (pressedTimer.current) clearTimeout(pressedTimer.current); }, []);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const openMenu = useCallback(() => {
    if (moved.current) return;
    const node = anchorRef.current;
    node?.measureInWindow((x, y, width, height) => setMenuAnchor({ x, y, width, height }));
  }, [anchorRef]);
  const closeMenu = useCallback(() => setMenuAnchor(null), []);
  useEffect(() => { if (menuOpen && readsImage) onPreviewOpen?.(); }, [menuOpen, readsImage, onPreviewOpen]);
  const longPress = detailsEnabled ? openMenu : legacyLongPress;
  const bodyPress = () => {
    if (menuOpen || moved.current) return;
    if (expandOnBodyPress && !inert) return toggle();
    const currentDetails = placement ? readDetails(placement.agentId) : null;
    const action = rowPressAction({ pointer: capabilities.hover, hasBody: !inert, readsImage,
      isCurrent, form: currentDetails?.openId ? currentDetails.form : null });
    switch (action) {
      case "details": preview.close(); detailsApi.open(placement!.agentId, previewKey!); break;
      case "viewer": preview.close(); onViewImage?.(); break;
      case "expand": toggle(); break;
      case "close": detailsApi.close(placement!.agentId); break;
      case "none":
        setPressed(true);
        if (pressedTimer.current) clearTimeout(pressedTimer.current);
        pressedTimer.current = setTimeout(() => setPressed(false), 120);
        break;
    }
  };
  useEffect(() => {
    if (!detailsEnabled || Platform.OS !== "web") return;
    const node = anchorRef.current as unknown as HTMLElement | null;
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault(); event.stopPropagation(); moved.current = false; openMenu();
    };
    node?.addEventListener?.("contextmenu", contextMenu);
    return () => node?.removeEventListener?.("contextmenu", contextMenu);
  }, [detailsEnabled, anchorRef, openMenu]);
  const budget = compact
    ? DISCLOSURE_HEADER.targetBudget.compact
    : DISCLOSURE_HEADER.targetBudget.desktop;

  const targetNode =
    typeof target === "string" ? (
      <Text
        {...((inert ? surfaceProps(selectionSurface, codeSurface) : codeSurface) as object)}
        selectable={inert && !detailsEnabled} {...selectionColorProps()}
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[
          styles.targetText,
          textSelect,
          {
            color: palette.target,
            fontFamily: tokens.fontMono,
            fontSize: targetType.size,
            lineHeight: targetType.lineHeight,
          },
        ]}
      >
        {targetTruncation === "tail" ? target : truncateMiddle(target, budget)}
      </Text>
    ) : (
      target
    );

  const metaEntries = meta?.filter((entry) => entry !== null && entry !== undefined && entry !== "") ?? [];
  const countedTarget = count && count > 1 ? (
    <View style={styles.countedTarget}>
      <View style={styles.countedTitle}>{targetNode}</View>
      <View style={[styles.countBadge, { backgroundColor: tokens.v2.surface2 }]}>
        <Text selectable={false} style={[styles.countText, unselectable, { color: palette.meta, fontFamily: tokens.fontUi }]}>{count}</Text>
      </View>
    </View>
  ) : targetNode;
  const metaText =
    metaEntries.length > 0 ? (
      <Text
        selectable={false}
        numberOfLines={1}
        style={[
          styles.metaText,
          unselectable,
          { color: palette.meta, fontFamily: metaFont === "ui" ? tokens.fontUi : tokens.fontMono, fontSize: block.meta.size, lineHeight: block.meta.lineHeight },
          target === undefined && !showService && metaLead === undefined ? styles.pushRight : null,
        ]}
      >
        {metaEntries.map((entry, index) => (
          // Meta entries are positional and never reorder.
          <React.Fragment key={index}>
            {index > 0 ? "  " : null}
            {entry}
          </React.Fragment>
        ))}
      </Text>
    ) : null;

  // Web binds the whole row through its DOM ref, including nested actions.
  // Native pointers (iPad) arrive through the Pressable's hover.
  const pointerProps = Platform.OS === "web" ? {} : hoverProps;

  const rowActions = actionSlot ? (
    <View testID="timeline-row-actions" {...actionFocusProps}
      pointerEvents={showActions ? "auto" : "none"}
      onPointerEnter={() => preview.hold(true)}
      onPointerLeave={() => { preview.hold(false); preview.enter(); }}
      style={[overlayActions ? styles.trailingActions : styles.inlineActions,
        // A card's inline actions still end at its edge, as the floating ones do.
        card && !overlayActions && { marginRight: -(leading ? cellInsets?.right ?? space.md : DISCLOSURE_HEADER.paddingX) },
        { opacity: showActions ? 1 : 0 }]}>
      {overlayActions && showActions ? (
        <RowActionFade tokens={tokens} card={card} roundedEnd={card || (floatActions && !cellPaddingY)} highlighted={highlightRow} />
      ) : null}
      <RowTooltips>{actions}</RowTooltips>
    </View>
  ) : null;

  const row = (
      <RowPaletteContext.Provider value={palette}>
        <HoverPreviewContext.Provider value={previewOwner || (Boolean(previewContent) && !expanded)}>
          <RowBodyPressContext.Provider value={detailsEnabled ? bodyPress : undefined}>
            <RowLongPressContext.Provider value={detailsEnabled ? openMenu : pressPreview ? preview.press : longPress}>
              <Pressable
                ref={button.ref}
                onLayout={serviceName && !compact ? event => setWideRow(event.nativeEvent.layout.width > 450) : undefined}
                {...(Platform.OS === "web" && (detailsMarker || detailsEnabled) ? { dataSet: { bcworkdetails: detailsMarker?.id ?? previewKey } } : {})}
                accessibilityRole={button.accessibilityRole}
                accessibilityLabel={label}
                // A row that only opens the details panel (`detailsMarker`) never
                // expands in place: it reports whether the panel shows it instead.
                accessibilityState={inert ? undefined : detailsMarker ? { selected: detailsMarker.selected } : { expanded }}
                // React Native Web reads the ARIA prop, not `accessibilityState`.
                aria-expanded={inert || detailsMarker ? undefined : expanded}
                aria-pressed={detailsMarker ? detailsMarker.selected : undefined}
                disabled={inert && !detailsEnabled}
                onPressIn={pressIn}
                onPressOut={pressOut}
                onPress={detailsEnabled ? bodyPress : toggle}
                onLongPress={longPress}
                {...(detailsEnabled ? {
                  delayLongPress: 500,
                  onTouchStart: (event: GestureResponderEvent) => {
                    touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
                    moved.current = false;
                  },
                  onTouchMove: (event: GestureResponderEvent) => {
                    const start = touchStart.current;
                    if (start && Math.hypot(event.nativeEvent.pageX - start.x, event.nativeEvent.pageY - start.y) >= 10) moved.current = true;
                  },
                } : {})}
                hitSlop={slop > 0 ? { top: slop, bottom: slop } : undefined}
                {...(pointerProps as object)}
                style={({ pressed: pressedState }) => [
                  styles.row,
                  leading ? leadingInsets : styles.rowInsets,
                  card ? { marginHorizontal: 0 } : floatActions && { marginRight: 0 },
                  { height: height + cellPaddingY * 2, borderRadius: cellPaddingY ? 0 : radiusV2.block },
                  (pressedState || highlightRow) && { backgroundColor: tokens.row.hover },
                ]}
              >
                {detailsEnabled && hasMarker.current ? <CurrentMarker agentId={placement!.agentId} id={previewKey!} tokens={tokens} radius={radiusV2.block} /> : null}
                {detailsMarker ? <CurrentMarker agentId={detailsMarker.agentId} id={detailsMarker.id} tokens={tokens} radius={radiusV2.block} /> : null}
                {leading ? <View style={{ width: leading.width, marginRight: -DISCLOSURE_HEADER.gap }}>{leading.content}</View> : null}
                <View style={styles.slot}>
                  {showChevron ? (
                    <Icon
                      // A panel-only row hints at the details panel, as "Open details" does.
                      name={expanded ? "ChevronDown" : detailsMarker ? "PanelRight" : "ChevronRight"}
                      size={DISCLOSURE_HEADER.chevron}
                      color={palette.icon}
                    />
                  ) : showIcon ? (
                    icon
                  ) : null}
                </View>
                {showVerb ? (
                  <Text
                    {...((inert ? selectionSurface : {}) as object)}
                    selectable={inert && !detailsEnabled} {...selectionColorProps()}
                    numberOfLines={1}
                    style={[
                      styles.verb,
                      fitVerb && styles.fitVerb,
                      textSelect,
                      {
                        color: verbColor ?? palette.target,
                        fontFamily: tokens.fontUi,
                        fontSize: block.label.size,
                        lineHeight: block.label.lineHeight,
                      },
                    ]}
                  >
                    {verb}{verbSuffix ? <Text style={styles.verbSuffix}>{verbSuffix}</Text> : null}
                  </Text>
                ) : null}
                {countedTarget}
                {showService ? (
                  <Text numberOfLines={1} selectable={false} style={[styles.pushRight, unselectable,
                    { color: palette.meta, fontFamily: tokens.fontUi, fontSize: block.meta.size, lineHeight: block.meta.lineHeight }]}>
                    {serviceName}
                  </Text>
                ) : null}
                {metaLead}
                {metaText}
                {metaTrail !== null && metaTrail !== undefined ? (
                  target === undefined && !showService && metaLead === undefined && metaText === null ? (
                    <View style={styles.pushRight}>{metaTrail}</View>
                  ) : metaTrail
                ) : null}
                {!floatActions ? rowActions : null}
                {detailsEnabled && !inert ? (
                  <Pressable testID="details-chevron" accessibilityRole="button"
                    accessibilityLabel={toolbarLabel(expanded ? "Collapse in timeline" : "Expand in timeline", preferences.language)}
                    onLongPress={openMenu} delayLongPress={500}
                    onPress={(event) => { event.stopPropagation(); toggle(); }}
                    hitSlop={slop > 0 ? { top: slop, bottom: slop } : undefined}
                    style={{ position: "absolute", left: leading ? (cellInsets?.left ?? space.md) + leading.width - DISCLOSURE_HEADER.bleed : 0,
                      top: 0, bottom: 0, width: capabilities.hover ? 28 : 44 }} />
                ) : null}
                {hoverTip ? (
                  <HoverTip shown={capabilities.hover && hover.hovered && !pressed && !isCurrent && !detailsMarker?.selected}
                    anchor={anchorRef} tokens={tokens} tip={hoverTip} />
                ) : null}
              </Pressable>
            </RowLongPressContext.Provider>
          </RowBodyPressContext.Provider>
        </HoverPreviewContext.Provider>
      </RowPaletteContext.Provider>
  );
  return (
    <>
      {actionFrame ? (
        <View testID="timeline-row-action-frame"
          onPointerEnter={actionHover.hoverProps.onHoverIn} onPointerLeave={actionHover.hoverProps.onHoverOut}>
          {row}
          {floatActions ? rowActions : null}
        </View>
      ) : row}
      {detailsEnabled && menuAnchor ? <RowMenu anchor={menuAnchor} title={title}
        subtitle={detailsSubtitle} hasBody={!inert} readsImage={readsImage} copyItems={copyItems?.() ?? []}
        expanded={expanded} detailsOpen={isCurrent}
        tokens={tokens} onOpen={(form) => detailsApi.open(placement!.agentId, previewKey!, { form })}
        onToggle={toggle} onViewImage={onViewImage} onClose={closeMenu} /> : null}
      {preview.open && previewContent ? (
        <HoverPreview preview={preview} tokens={tokens} wraps={previewWraps}>{previewContent()}</HoverPreview>
      ) : null}
    </>
  );
}

/**
 * The names of a row's buttons open above the row (the next row would paint
 * over them below) and towards the row's start: the buttons sit at its end.
 */
function RowTooltips({ children }: { children: ReactNode }) {
  return (
    <TooltipSideContext.Provider value="auto">
      <TooltipAlignContext.Provider value="end"><TimelineToolbarContext.Provider value>{children}</TimelineToolbarContext.Provider></TooltipAlignContext.Provider>
    </TooltipSideContext.Provider>
  );
}

export function RowActionFade({ tokens, card = false, roundedEnd = card, highlighted }: {
  tokens: ExtendedThemeTokens; card?: boolean; roundedEnd?: boolean; highlighted: boolean;
}) {
  const stripe = useContext(StickyStripeContext);
  const surface = card ? tokens.v2.surfaceCode : tokens.surface0;
  // Repaint the row under the controls so the fade softens the text without changing the row's color.
  const backgroundImage = [highlighted ? tokens.row.hover : null, stripe]
    .filter(Boolean).map((color) => `linear-gradient(${color}, ${color})`).join(", ");
  const fill = highlighted ? mix(surface, tokens.foreground, tokens.isDark ? 0.08 : 0.06) : surface;
  const paint = Platform.OS === "web" ? {
    backgroundColor: surface, backgroundImage: backgroundImage || undefined,
    maskImage: `linear-gradient(to right, transparent, black ${actionFadeWidth}px)`,
  } as ViewStyle : {
    // Fade from the fill's own clear stop: native interpolates `transparent`
    // (clear black) unpremultiplied, which paints a grey band on light cards.
    experimental_backgroundImage: `linear-gradient(to right, ${withAlpha(fill, 0)}, ${fill} ${actionFadeWidth}px, ${fill})`,
  } as ViewStyle;
  return <View testID="row-action-fade" pointerEvents="none"
    style={[styles.actionFade, roundedEnd && styles.actionFadeRoundedEnd, paint]} />;
}

const actionFadeWidth = space.lg + space.xs;
const styles = StyleSheet.create({
  actionFade: {
    position: "absolute",
    top: 0,
    left: -actionFadeWidth,
    right: 0,
    bottom: 0,
  },
  actionFadeRoundedEnd: { borderTopRightRadius: radiusV2.block, borderBottomRightRadius: radiusV2.block },
  countedTarget: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.xs },
  countedTitle: { flexShrink: 1, minWidth: 0 },
  countBadge: { width: 22, height: 22, borderRadius: 11, flexShrink: 0, alignItems: "center", justifyContent: "center" },
  countText: { fontSize: 11, lineHeight: 14, fontVariant: ["tabular-nums"] },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: DISCLOSURE_HEADER.gap,
  },
  rowInsets: {
    paddingHorizontal: DISCLOSURE_HEADER.paddingX,
    marginHorizontal: -DISCLOSURE_HEADER.bleed,
  },
  leadingInsets: { marginHorizontal: -space.md, paddingHorizontal: space.md },
  slot: {
    width: DISCLOSURE_HEADER.iconSlot,
    paddingRight: DISCLOSURE_HEADER.iconSlotPad,
    marginRight: DISCLOSURE_HEADER.slotTrim,
    alignItems: "center",
    justifyContent: "center",
  },
  verb: {
    // Android font padding can offset glyphs inside a vertically centered row.
    includeFontPadding: false,
    textAlignVertical: "center",
    fontSize: TYPE.label.size,
    lineHeight: TYPE.label.lineHeight,
    fontWeight: "500",
    flexShrink: 0,
  },
  verbSuffix: { fontWeight: "400" },
  fitVerb: { maxWidth: "50%", flexShrink: 1 },
  targetText: {
    includeFontPadding: false,
    textAlignVertical: "center",
    flex: 1,
    minWidth: 0,
  },
  metaText: {
    includeFontPadding: false,
    textAlignVertical: "center",
    flexShrink: 0,
    maxWidth: "45%",
    fontSize: TYPE.meta.size,
    lineHeight: TYPE.meta.lineHeight,
    fontVariant: ["tabular-nums"],
  },
  pushRight: {
    marginLeft: "auto",
  },
  inlineActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: ACTION_GAP,
    flexShrink: 0,
    marginLeft: ACTION_GAP - DISCLOSURE_HEADER.gap,
  },
  trailingActions: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: ACTION_GAP,
  },
});
