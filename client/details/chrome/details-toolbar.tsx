/**
 * The details panel's toolbar (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/block-details-sheet.md,
 * "工具栏"; tables 5.2 and 5.8): line wrap and the content's own controls
 * (pager, render / raw, a question's raw toggle) at the left; its copy
 * buttons, its translate button and full screen at the right. When the row
 * cannot hold them all, or a phone's row carries a pager, the render / raw
 * toggle, the copies and the translate button go into one "⋯" (`foldsAll`). 44 tall on touch, 36 with a pointer. Only presses: it does not drag the panel.
 *
 * The title the hover bar carries in its middle is not repeated here; the
 * header above names the block.
 */
import { sheetIconRowInset } from "../../ui/tokens/sheet";
import { scrollEdgeShadow } from "../../ui/tokens/float";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { Platform, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import type { PluginIcon } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../../components/theme-tokens";
import { space } from "../../components/theme-tokens";
import { CopyOverflowContext, SpokenLabelsContext, ToolbarPagerContext, ToolbarButton, ToolbarGapContext, ToolbarItem, ToolbarMetricsContext, ToolbarNumber, TooltipAlignContext } from "../../ui/toolbar-button";
import { useEnhancerPreferences } from "../../preferences";
import { DETAILS_ZOOM_MIN, DETAILS_ZOOM_MAX, DETAILS_ZOOM_STEP } from "../../../shared/preferences-settings";
import type { DetailsShellValue } from "../contracts";
import { DETAILS_BREAKPOINTS } from "../layout-model";
import { HEADER_BUTTONS } from "./details-header";
import { CopyOverflowMenu, useCopyOverflow, type FoldCounts } from "./copy-overflow";
import type { DetailsZoomControls, ZoomControls } from "../shell/zoom-controls";

export const DETAILS_TOOLBAR = { touch: 36, pointer: 34 } as const;
const PADDING = space.md;
const GAP = space.xs;
const PERCENT_WIDTH = 48;
/** Between the left group and the copies. */
const SPLIT = space.sm;
const TEXT_SMALLER: PluginIcon = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19 8 5l5 14M5 14h6"/><path d="M16 9h5"/></svg>',
};
const TEXT_LARGER: PluginIcon = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19 8 5l5 14M5 14h6"/><path d="M16 9h5m-2.5-2.5v5"/></svg>',
};

/** One button for the text size where − / size / + leave no room for the copies. */
const TEXT_SIZE: PluginIcon = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 19 7 5l5 14M4 14h6"/><path d="m14 19 3.5-9 3.5 9M15.2 16h4.6"/></svg>',
};

/**
 * How the phone toolbar shows the text size: − / size / + as on the desktop,
 * or folded into one button (it raises the body's size badge) when the three
 * would leave the copies no room for even their "⋯".
 */
export function zoomGroupMode({ width, others, button, gap, fullscreen, insets, startGap }: {
  /** The toolbar's width; null before its first layout. */
  width: number | null;
  /** The left group's width without the text size controls. */
  others: number;
  button: number;
  gap: number;
  /** The right group's fixed buttons (full screen, translate) with their gaps, or 0. */
  fullscreen: number;
  insets: number;
  startGap: number;
}): "full" | "folded" {
  if (width === null) return "full";
  const full = 3 * button + 2 * gap;
  const free = width - insets - others - startGap - full - SPLIT - fullscreen;
  return free >= button ? "full" : "folded";
}

/**
 * Whether the toolbar folds its render / raw toggles, copies and translate
 * button into "⋯": when the row with all of them (and − / size / + at full)
 * is wider than the toolbar, and in a phone's drawer whenever the row has a
 * pager, so one kind of block looks the same on every phone. A single
 * foldable button stays, as "⋯" would take its place.
 */
export function foldsAll({ width, left, counts, button, gap, translate, fullscreen, insets, pagedDrawer = false }: {
  /** The toolbar's width; null before its first layout. */
  width: number | null;
  /** The left group without its render / raw toggles, with the text size controls at full. */
  left: number;
  counts: FoldCounts;
  button: number;
  gap: number;
  /** The translate button's width when it does not register (it then never folds), or 0. */
  translate: number;
  /** The full screen button with its gap, or 0. */
  fullscreen: number;
  insets: number;
  /** A phone drawer whose toolbar carries a pager. */
  pagedDrawer?: boolean;
}): boolean {
  if (counts.views + counts.copies + counts.translate < 2) return false;
  if (pagedDrawer) return true;
  if (width === null) return false;
  const unit = button + gap;
  const views = counts.views * unit;
  // The right group's buttons, each after a gap but the first.
  const right = (counts.copies + counts.translate) * unit + (translate ? translate + gap : 0) + fullscreen;
  return insets + left + views + SPLIT + Math.max(0, right - gap) > width;
}

export interface DetailsWrap {
  on: boolean;
  disabled: boolean;
  toggle(): void;
}

export function DetailsToolbar({ shell, tokens, wrap, left, translate, children, horizontalInset, shadow = false, textSize = true }: {
  shell: DetailsShellValue;
  /** The text size controls; off for content they do not size (a rendered HTML page). */
  textSize?: boolean;
  tokens: ExtendedThemeTokens;
  /** The line-wrap toggle; absent for content without lines (a picture). */
  wrap?: DetailsWrap;
  /** The content's controls after the wrap toggle. */
  left?: ReactNode;
  /** The content's copy buttons. */
  children?: ReactNode;
  /** The content's translate button, just right of its copies. */
  translate?: ReactNode;
  horizontalInset?: number;
  /** The body has scrolled under the bar: it casts its edge over it. */
  shadow?: boolean;
}) {
  const metrics = HEADER_BUTTONS[shell.pointer ? "pointer" : "touch"];
  const desktopSide = Platform.OS === "web" && shell.pointer && shell.form === "side";
  const [width, setWidth] = useState<number | null>(null);
  // The left group's width with the number of render / raw toggles it drew then.
  const [leftLayout, setLeftLayout] = useState({ width: 0, views: 0 });
  const [measuredZoomWidth, setZoomWidth] = useState(0);
  // Null until measured; 0 when translation is off and the button draws nothing.
  const [translateWidth, setTranslateWidth] = useState<number | null>(null);
  const [pagers, setPagers] = useState(0);
  const announcePager = useCallback(() => {
    setPagers((value) => value + 1);
    return () => setPagers((value) => value - 1);
  }, []);
  const { detailsZoomPercent } = useEnhancerPreferences();
  const window = useWindowDimensions();
  const fullscreen = Math.min(window.width, window.height) < DETAILS_BREAKPOINTS.drawerEnter
    ? null : fullscreenButton(shell);
  const drawer = shell.form === "drawer";
  // One spacing between every toolbar button: in the drawer the 44 touch targets abut.
  const gap = drawer ? 0 : GAP;
  const unit = metrics.button + gap;
  const fullscreenWidth = fullscreen ? metrics.button + gap : 0;
  // In the drawer the first and last icons, not their buttons, sit on the sheet's content line.
  const inset = horizontalInset ?? (drawer ? sheetIconRowInset(metrics) : PADDING);
  const insets = 2 * inset;
  // Pages publish their own percentage on every platform.
  const page = !textSize;
  const controls = useBodyZoomControls(page || Platform.OS !== "web" ? shell.zoomControls : undefined);
  const zoomWidth = controls ? measuredZoomWidth : 0;
  const extraWidth = controls ? PERCENT_WIDTH - metrics.button : 0;
  const registry = useCopyOverflow(tokens.success);
  const { counts } = registry;
  // A translate button that registers folds with the copies and is counted with them.
  const freeTranslate = translate && counts.translate === 0 && translateWidth ? translateWidth : 0;
  // The left group without its toggles and text size controls.
  const others = Math.max(0, leftLayout.width - leftLayout.views * unit - (zoomWidth ? zoomWidth + gap : 0));
  const zoomFull = controls ? 3 * metrics.button + 3 * gap + extraWidth : 0;
  const all = foldsAll({ width, left: others + zoomFull, counts, button: metrics.button, gap,
    translate: freeTranslate, fullscreen: fullscreenWidth, insets, pagedDrawer: drawer && pagers > 0 });
  const { overflow, folded } = registry.resolve(all);
  const views = all ? 0 : counts.views;
  // − / size / + fold into one button when even "⋯" (or the one copy) would find no room beside them.
  const zoomMode = zoomGroupMode({ width, others: others + views * unit + extraWidth, button: metrics.button, gap,
    fullscreen: fullscreenWidth + (freeTranslate ? freeTranslate + gap : 0) + (!all && counts.translate ? unit : 0),
    insets, startGap: gap });
  return (
    <SpokenLabelsContext.Provider value><ToolbarMetricsContext.Provider value={metrics}><ToolbarGapContext.Provider value={gap}>
    <CopyOverflowContext.Provider value={overflow}><ToolbarPagerContext.Provider value={announcePager}>
      <View
        testID="details-toolbar"
        onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
        style={[styles.toolbar, { minHeight: desktopSide ? 36 : DETAILS_TOOLBAR[shell.pointer ? "pointer" : "touch"],
          paddingHorizontal: inset, borderBottomColor: desktopSide ? tokens.border : tokens.v2.borderSubtle },
          shadow && { boxShadow: scrollEdgeShadow(tokens.isDark) }]}
      >

        <View testID="details-toolbar-start" onLayout={(event: LayoutChangeEvent) => setLeftLayout({ width: event.nativeEvent.layout.width, views })}
          style={[styles.start, { gap }]}>
          {/* At the panel's left edge: its name opens rightwards. */}
          <TooltipAlignContext.Provider value="start">
            {wrap ? (
              <ToolbarButton
                icon={wrap.on ? "WrapText" : "AlignLeft"}
                label={wrap.on ? "Do not wrap lines" : "Wrap lines"}
                checked={wrap.on}
                disabled={wrap.disabled}
                onPress={wrap.toggle}
                tokens={tokens}
              />
            ) : null}
            {textSize && Platform.OS === "web" && shell.pointer && shell.zoom ? <>
              <ToolbarItem label="Decrease text size" disabled={detailsZoomPercent <= DETAILS_ZOOM_MIN}
                onPress={() => shell.zoom!.commit(detailsZoomPercent - DETAILS_ZOOM_STEP)} tokens={tokens} iconSize={metrics.icon}>
                <Icon icon={TEXT_SMALLER} size={metrics.icon} color={tokens.foregroundMuted} />
              </ToolbarItem>
              <ToolbarItem label="Reset zoom" insetFillWidth={PERCENT_WIDTH} onPress={() => shell.zoom!.commit(shell.zoom!.base)} tokens={tokens}>
                <ToolbarNumber tokens={tokens}>{`${detailsZoomPercent}%`}</ToolbarNumber>
              </ToolbarItem>
              <ToolbarItem label="Increase text size" disabled={detailsZoomPercent >= DETAILS_ZOOM_MAX}
                onPress={() => shell.zoom!.commit(detailsZoomPercent + DETAILS_ZOOM_STEP)} tokens={tokens} iconSize={metrics.icon}>
                <Icon icon={TEXT_LARGER} size={metrics.icon} color={tokens.foregroundMuted} />
              </ToolbarItem>
            </> : null}
            {controls ? (
              <View testID="details-toolbar-zoom" style={[styles.zoom, { gap }]}
                onLayout={(event: LayoutChangeEvent) => setZoomWidth(event.nativeEvent.layout.width)}>
                {zoomMode === "full" ? <>
                  <ToolbarItem label={page ? "Zoom out" : "Decrease text size"} disabled={!controls.canDecrease}
                    onPress={() => controls.step(-1)} tokens={tokens} iconSize={metrics.icon}>
                    <Icon {...(page ? { name: "ZoomOut" } : { icon: TEXT_SMALLER })} size={metrics.icon} color={tokens.foregroundMuted} />
                  </ToolbarItem>
                  <ToolbarItem label="Reset zoom" insetFillWidth={PERCENT_WIDTH} onPress={() => controls.reset()} tokens={tokens}>
                    <ToolbarNumber tokens={tokens}>{`${controls.size}%`}</ToolbarNumber>
                  </ToolbarItem>
                  <ToolbarItem label={page ? "Zoom in" : "Increase text size"} disabled={!controls.canIncrease}
                    onPress={() => controls.step(1)} tokens={tokens} iconSize={metrics.icon}>
                    <Icon {...(page ? { name: "ZoomIn" } : { icon: TEXT_LARGER })} size={metrics.icon} color={tokens.foregroundMuted} />
                  </ToolbarItem>
                </> : (
                  <ToolbarItem label={page ? "Zoom" : "Text size"} onPress={() => controls.showBadge()} tokens={tokens} iconSize={metrics.icon}>
                    <Icon {...(page ? { name: "ZoomIn" } : { icon: TEXT_SIZE })} size={metrics.icon} color={tokens.foregroundMuted} />
                  </ToolbarItem>
                )}
              </View>
            ) : null}
            {left}
          </TooltipAlignContext.Provider>
        </View>
        <View testID="details-toolbar-end" style={[styles.end, { gap }]}>
          {/* The group ends at the panel's right edge: names open leftwards. */}
          <TooltipAlignContext.Provider value="end">
            {children}
            <CopyOverflowMenu items={folded} tokens={tokens} />
            {translate ? (
              <View testID="details-toolbar-translate" style={[styles.translate, (translateWidth === 0 || (all && counts.translate > 0)) && { marginLeft: -gap }]}
                onLayout={(event: LayoutChangeEvent) => setTranslateWidth(event.nativeEvent.layout.width)}>
                {translate}
              </View>
            ) : null}
            {fullscreen ? (
              <ToolbarButton icon={fullscreen.icon} label={fullscreen.label} checked={shell.fullscreen}
                onPress={fullscreen.onPress} tokens={tokens} />
            ) : null}
          </TooltipAlignContext.Provider>
        </View>
      </View>
    </ToolbarPagerContext.Provider></CopyOverflowContext.Provider>
    </ToolbarGapContext.Provider></ToolbarMetricsContext.Provider></SpokenLabelsContext.Provider>
  );
}

const UNSUBSCRIBED = () => {};
const NONE = () => null;

/** The body's zoom controls, while one publishes them. */
function useBodyZoomControls(controls: DetailsZoomControls | undefined): ZoomControls | null {
  const subscribe = useCallback((listener: () => void) => (controls ? controls.subscribe(listener) : UNSUBSCRIBED), [controls]);
  return useSyncExternalStore(subscribe, controls?.read ?? NONE, controls?.read ?? NONE);
}

/**
 * Outside phone layouts, the floating panel grows to full height and the
 * side panel widens. The drawer uses its handle instead.
 */
function fullscreenButton(shell: DetailsShellValue): { icon: string; label: string; onPress(): void } | null {
  const toggle = shell.toggleFullscreen;
  if (!toggle || shell.form === "drawer") return null;
  if (shell.form === "side") {
    return shell.fullscreen
      ? { icon: "ChevronsRight", label: "Restore panel width", onPress: toggle }
      : { icon: "ChevronsLeft", label: "Widen panel", onPress: toggle };
  }
  return shell.fullscreen
    ? { icon: "Minimize2", label: "Exit full screen", onPress: toggle }
    : { icon: "Maximize2", label: "Full screen", onPress: toggle };
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPLIT,
    borderBottomWidth: 1,
    flexShrink: 0,
    // Raised over the body, so a button's name and the "More" menu can hang down across it.
    zIndex: 1,
  },
  start: { flexDirection: "row", alignItems: "center", flexShrink: 0 },
  zoom: { flexDirection: "row", alignItems: "center", flexShrink: 0 },
  translate: { flexDirection: "row", alignItems: "center", flexShrink: 0 },
  end: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" },
});
