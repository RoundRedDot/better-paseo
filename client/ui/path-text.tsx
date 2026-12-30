import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent, type TextStyle } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useAgent, useWorkspace } from "@getpaseo/plugin/client";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { radiusV2, space } from "../components/theme-tokens";
import { codeSurface } from "../components/host-font-escape";
import { fileLinkCardData } from "../components/link-card-model";
import { ensureLinkHoverStyle } from "../components/markdown/render/link-hover";
import { surfaceProps } from "../components/view-props";
import { unselectable } from "../components/selection";
import { ProseSpan } from "./prose-text";
import { useHomeDirectory } from "../state/home-directory";
import { useEnhancerPreferences } from "../preferences";
import {
  formatPath,
  pathRootsFor,
  shortenHome,
  type PathDisplayMode,
  type PathRoot,
} from "../paths/format-path";
import { budgetForWidth, fitMiddle, shownPath, truncateMiddle } from "../paths/truncate-middle";
import { useCopy } from "./use-copy";
import { useHover } from "./use-hover";
import { useInputCapabilities } from "./use-input-capabilities";
import { UI_SCALE } from "./tokens/typography";
import { liftStackingRow, placeTooltipNear, type DomBox, type TooltipPlacement } from "./tooltip-placement";
import { HoverPreview, HoverPreviewBody, HoverPreviewHeader, RowLongPressContext, useHoverPreview } from "./hover-preview";
import { ToolbarCopyButton } from "./toolbar-button";
import { RowBodyPressContext, RowPaletteContext } from "./disclosure-header";
import { useContainerButton } from "./container-button";
import { selectionColorProps } from "../components/text-selection";

export { PathContext, type PathContextValue } from "./path-context";
import { PathContext, type PathContextValue } from "./path-context";

/**
 * Builds the context for one agent: its workspace directory, the project root
 * when that differs (a worktree), and the agent cwd as the last resort. Every
 * selector returns a string, so the value only changes when a root does —
 * not every time the host hands over a fresh snapshot object.
 */
export function usePathContextValue(
  agentId: string,
  reveal?: (absolutePath: string, onMissing?: () => void) => void,
): PathContextValue {
  const cwd = useAgent(agentId, (agent) => agent.cwd) ?? undefined;
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId) ?? "";
  const directory = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const projectRootPath = useWorkspace(workspaceId, (workspace) => workspace.projectRootPath);
  const projectDisplayName = useWorkspace(
    workspaceId,
    (workspace) => workspace.projectDisplayName,
  );
  const mode = useEnhancerPreferences().pathDisplay;
  const home = useHomeDirectory();
  return useMemo(
    () => ({
      agentId,
      workspace: workspaceId && directory ? { id: workspaceId, directory } : undefined,
      roots: pathRootsFor({ directory, projectRootPath, projectDisplayName, cwd }),
      cwd,
      home,
      mode,
      reveal,
    }),
    [agentId, cwd, workspaceId, directory, projectRootPath, projectDisplayName, mode, reveal, home],
  );
}

export function PathProvider({
  agentId,
  reveal,
  children,
}: {
  agentId: string;
  reveal?: (absolutePath: string, onMissing?: () => void) => void;
  children: ReactNode;
}) {
  const value = usePathContextValue(agentId, reveal);
  return <PathContext.Provider value={value}>{children}</PathContext.Provider>;
}

/**
 * The path context for a timeline row's agent. Another host's paths (the
 * all-hosts board's task sidebar) stay foreign: reading them through the
 * local agent would target the wrong machine. A local row uses the host
 * hooks, keeping any reveal the enclosing panel passed down.
 */
export function useAgentPathContext(
  agentId: string,
  reveal?: (absolutePath: string, onMissing?: () => void) => void,
): PathContextValue {
  const outer = useContext(PathContext);
  const local = usePathContextValue(agentId, reveal ?? outer.reveal);
  return useMemo(() => (outer.foreign ? outer : local), [outer, local]);
}

/** Full path appears after the pointer rests this long (plan §3.9 item 4). */
const TOOLTIP_DELAY_MS = 400;
const BUDGET = { desktop: 72, compact: 40 } as const;
const hoveredPathSurface = surfaceProps(codeSurface, { dataSet: { bcpathhover: "" } } as object);

export interface PathTextProps {
  path: string;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  /**
   * Draw the text as written, without making it relative.
   */
  verbatim?: boolean;
  /**
   * A bare pressable `Text` for use inside a paragraph: press only, no
   * long-press (the surrounding text is selectable).
   */
  inline?: boolean;
  /** Enables the page's file card for an inline path in this pane. */
  linkCardPane?: string;
  /** Overrides the context's `reveal`. */
  onReveal?(absolutePath: string, onMissing?: () => void): void;
  /**
   * Runs first on a press, on touch as well; returning true consumes it (a
   * text file opening in the details panel). Otherwise the press reveals or
   * copies as usual.
   */
  onOpen?(absolutePath: string, onMissing?: () => void): boolean;
  /** Characters before middle truncation; defaults to 40 compact / 72 desktop. */
  budget?: number;
  /**
   * Fill the slot it sits in and truncate to its measured width, so the file
   * name is never cut by the row's tail ellipsis (plan §3.9). The slot is
   * measured once per width change. Use in a column-direction slot: a header
   * target, a list row.
   */
  fit?: boolean;
  /**
   * With `fit`, in a row: the slot takes the row's free width (`flex: 1`), so
   * no wrapper view is needed around it.
   */
  grow?: boolean;
  /** Show the full-path popup on hover. */
  hoverPreview?: boolean;
  /** Show the hover copy icon. Off when the surrounding row has its own. */
  copyOnHover?: boolean;
  /** Emphasize the final path segment. */
  boldName?: boolean;
  /** Text style overrides (size, colour). */
  style?: TextStyle;
}

/**
 * A file path, shown relative to the workspace (plan §3.9, §3.11).
 *
 * | | hover device | touch device |
 * |---|---|---|
 * | press | reveal in the file manager | copy the displayed text inline, or the absolute path in a row |
 * | long-press | — | copy the absolute path + toast; in a collapsed row, the row's preview |
 * | hover | full path after 400 ms, copy icon | — |
 *
 * Press copies on touch because `file.reveal` runs on the daemon's machine:
 * from a phone it would open a window on the desktop and show nothing here.
 */
export function PathText({
  path,
  tokens,
  compact = false,
  verbatim = false,
  inline = false,
  linkCardPane,
  onReveal,
  onOpen,
  budget,
  hoverPreview = true,
  copyOnHover = true,
  boldName = false,
  style,
  fit = false,
  grow = false,
}: PathTextProps) {
  const outerContext = useContext(PathContext);
  // Another machine's paths: this machine's home does not shorten them.
  const fallbackHome = useHomeDirectory(!verbatim && outerContext.home === undefined && !outerContext.foreign);
  const context = useMemo(
    () => outerContext.home === undefined && fallbackHome !== undefined ? { ...outerContext, home: fallbackHome } : outerContext,
    [outerContext, fallbackHome],
  );
  const capabilities = useInputCapabilities(compact);
  const { copied, copy } = useCopy();
  const [tooltip, setTooltip] = useState<TooltipPlacement | null>(null);
  const rowRef = useRef<View>(null);
  const preview = useHoverPreview(!inline && hoverPreview);
  // Web binds the path's whole DOM region, its copy icon included: RNW ends a
  // Pressable's hover as the pointer moves onto a nested one, and the icon,
  // pressable only while the path is hovered, went dead under the pointer.
  const { hovered, hoverProps } = useHover(Platform.OS === "web" ? preview.anchorRef : undefined);
  const button = useContainerButton(true, Platform.OS === "web" ? preview.anchorRef : rowRef);
  // In a collapsed row on a phone the long press opens the row's preview: the
  // path fills most of a Read row, so it would otherwise swallow every one.
  const rowLongPress = useContext(RowLongPressContext);
  const rowBodyPress = useContext(RowBodyPressContext);
  const palette = useContext(RowPaletteContext);

  const formatted = useMemo(() => formatPath(path, context), [path, context]);
  // Another machine's path: nothing reveals it here.
  const reveal = context.foreign ? undefined : onReveal ?? context.reveal;
  const touchFirst = capabilities.touch && !capabilities.hover;

  // `fit`: the slot's width, in whole points; 0 until the first layout.
  // Keep measured width in a ref and only re-render when the displayed
  // truncated path actually changes, so short paths mount once without a
  // post-layout re-render on every scrolling row.
  const slotWidthRef = useRef(0);
  const [, setSlotFitTick] = useState(0);
  const flat = StyleSheet.flatten(style) ?? {};
  const fontSize = typeof flat.fontSize === "number" ? flat.fontSize : TEXT_SIZE;
  const family = typeof flat.fontFamily === "string" ? flat.fontFamily : tokens.fontMono;
  // The hover copy icon's reserved space comes out of the slot.
  const reserved = copyOnHover && capabilities.hover ? COPY_ICON + space.xs : 0;
  const fallback = budget ?? (compact ? BUDGET.compact : BUDGET.desktop);
  const slotWidth = slotWidthRef.current;
  const measured = fit ? budgetForWidth(slotWidth - reserved, fontSize, family) : null;
  const limit = measured === null ? fallback : budget ? Math.min(budget, measured) : measured;
  const strict = measured !== null;

  useEffect(() => {
    if (!hoverPreview || !hovered || !capabilities.hover || inline || Platform.OS === "web") {
      setTooltip(null);
      return;
    }
    const timer = setTimeout(() => setTooltip(placeTooltip(rowRef.current)), TOOLTIP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hoverPreview, hovered, capabilities.hover, inline]);

  useEffect(() => {
    if (tooltip !== "below" || Platform.OS !== "web") return;
    return liftStackingRow(rowRef.current as unknown as DomBox | null);
  }, [tooltip]);

  const shownParts = verbatim
    ? { label: null, text: strict ? fitMiddle(path.trim(), limit) : truncateMiddle(path.trim(), limit) }
    : shownPath(formatted, limit, strict);
  const label = shownParts.label;
  const shown = shownParts.text;
  const fitStateRef = useRef({
    reserved, fontSize, family, budget, fallback, verbatim, path, formatted, label, shown,
  });
  fitStateRef.current = {
    reserved, fontSize, family, budget, fallback, verbatim, path, formatted, label, shown,
  };
  const onSlotLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    if (slotWidthRef.current === width) return;
    slotWidthRef.current = width;
    const current = fitStateRef.current;
    const nextMeasured = budgetForWidth(width - current.reserved, current.fontSize, current.family);
    const nextLimit = nextMeasured === null ? current.fallback : current.budget ? Math.min(current.budget, nextMeasured) : nextMeasured;
    const nextStrict = nextMeasured !== null;
    const nextParts = current.verbatim
      ? { label: null, text: nextStrict ? fitMiddle(current.path.trim(), nextLimit) : truncateMiddle(current.path.trim(), nextLimit) }
      : shownPath(current.formatted, nextLimit, nextStrict);
    if (nextParts.label === current.label && nextParts.text === current.shown) return;
    setSlotFitTick((tick) => tick + 1);
  }, []);

  const copyAbsolute = () => void copy(formatted.absolutePath, { feedback: "toast", label: "Copy path" });
  const onPress = (event?: GestureResponderEvent) => {
    const copyInline = inline ? () => void copy(path, { feedback: "toast" }) : undefined;
    if (onOpen?.(formatted.absolutePath, copyInline)) {
      event?.stopPropagation();
      return;
    }
    if (!inline && rowBodyPress) return rowBodyPress(event);
    // Another machine's path copies whole: the text as written may be relative to a directory only that machine has.
    if (touchFirst && copyInline && !context.foreign) return copyInline();
    if (touchFirst || !reveal) copyAbsolute();
    else if (copyInline) reveal(formatted.absolutePath, copyInline);
    else reveal(formatted.absolutePath);
  };

  const nameStart = shown.lastIndexOf("/") + 1;
  const textStyle = [
    styles.text,
    { color: palette?.target ?? tokens.foreground, fontFamily: tokens.fontMono },
    style,
  ];

  if (inline) {
    const cardData = Platform.OS === "web" && linkCardPane && !context.foreign
      ? fileLinkCardData(formatted.absolutePath, context.home, linkCardPane) : undefined;
    const inlineSurface = cardData ? surfaceProps(codeSurface, { dataSet: cardData } as object) : codeSurface;
    return (
      <ProseSpan
        {...(inlineSurface as object)}
        accessibilityRole="link"
        accessibilityLabel={formatted.absolutePath}
        onPress={onPress}
        style={textStyle}
      >
        {shown}
      </ProseSpan>
    );
  }

  const webHover = Platform.OS === "web" && hovered;
  if (webHover) ensureLinkHoverStyle(tokens.link);
  const pressable = (
    <>
      <Pressable
        // It holds its own copy button and sits in a disclosure row, so on web
        // it is a <div> with role="button" (see `useContainerButton`).
        accessibilityRole={button.accessibilityRole}
        accessibilityLabel={formatted.absolutePath}
        accessibilityHint={touchFirst || !reveal ? "Copies the path" : "Opens or reveals the path"}
        onPress={onPress}
        delayLongPress={rowBodyPress ? 500 : undefined}
        onLongPress={rowLongPress ?? (capabilities.touch ? copyAbsolute : undefined)}
        {...(Platform.OS === "web" ? null : hoverProps)}
        ref={button.ref}
        style={styles.row}
      >
        <Text
          {...((webHover ? hoveredPathSurface : codeSurface) as object)}
          selectable={false}
          numberOfLines={1}
          style={[...textStyle, unselectable, hovered && !webHover && styles.hovered]}
        >
          {label ? <Text style={{ color: palette?.meta ?? tokens.foregroundMuted }}>{`${label}/`}</Text> : null}
          {boldName ? <>{shown.slice(0, nameStart)}<Text style={{ fontWeight: "700" }}>{shown.slice(nameStart)}</Text></> : shown}
        </Text>
        {copyOnHover && capabilities.hover ? (
          // Space is always reserved, so the icon appearing never shifts layout.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copied ? "Copied" : "Copy path"}
            disabled={!hovered}
            hitSlop={6}
            onPress={() => void copy(formatted.absolutePath, { feedback: "icon", label: "Copy path" })}
            style={[styles.copyIcon, { opacity: hovered || copied ? 1 : 0 }]}
          >
            <Icon
              name={copied ? "Check" : "Copy"}
              size={12}
              color={copied ? tokens.foreground : tokens.foregroundMuted}
            />
          </Pressable>
      ) : null}
      {tooltip ? (
        <View
          pointerEvents="none"
          style={[
            styles.tooltip,
            tooltip === "above" ? styles.tooltipAbove : styles.tooltipBelow,
            { backgroundColor: tokens.v2.surface2, borderColor: tokens.v2.border },
          ]}
        >
          <Text
            {...(codeSurface as object)}
            selectable={false}
            style={[styles.tooltipText, { color: tokens.foreground, fontFamily: tokens.fontMono }]}
          >
            {shortenHome(formatted.absolutePath, context.home)}
            {formatted.suffix}
          </Text>
        </View>
      ) : null}
    </Pressable>
      {preview.open ? <HoverPreview preview={preview} tokens={tokens}>
        {/* The same toolbar as every other preview: copy, and the window button. */}
        <HoverPreviewHeader tokens={tokens}>
          <ToolbarCopyButton text={formatted.absolutePath} icon="Link" tokens={tokens} label="Copy path" />
        </HoverPreviewHeader>
        <HoverPreviewBody>
          <Text {...(codeSurface as object)} selectable {...selectionColorProps()} style={[styles.tooltipText, { color: tokens.foreground, fontFamily: tokens.fontMono }]}>
            {shortenHome(formatted.absolutePath, context.home)}{formatted.suffix}
          </Text>
        </HoverPreviewBody>
      </HoverPreview> : null}
    </>
  );
  if (!fit) return pressable;
  // The slot stretches to the space it is given and is what gets measured;
  // the button inside keeps to the text, so a press beside the path still
  // reaches whatever row holds it.
  return (
    <View style={grow ? styles.fitSlotGrow : styles.fitSlot} onLayout={onSlotLayout}>
      {pressable}
    </View>
  );
}

function placeTooltip(row: unknown): TooltipPlacement {
  return placeTooltipNear(row, Platform.OS);
}

/** Default path text size. */
const TEXT_SIZE = 13;
/** Space the hover copy icon reserves beside the path. */
const COPY_ICON = 12;

const styles = StyleSheet.create({
  fitSlot: {
    alignSelf: "stretch",
    alignItems: "flex-start",
    minWidth: 0,
  },
  fitSlotGrow: {
    flex: 1,
    alignSelf: "stretch",
    alignItems: "flex-start",
    justifyContent: "center",
    minWidth: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
    flexShrink: 1,
    position: "relative",
  },
  text: {
    fontSize: TEXT_SIZE,
    flexShrink: 1,
  },
  hovered: {
    textDecorationLine: "underline",
    textDecorationStyle: "dashed",
  },
  copyIcon: {
    width: COPY_ICON,
    height: COPY_ICON,
    flexShrink: 0,
  },
  tooltip: {
    position: "absolute",
    left: 0,
    maxWidth: 560,
    paddingHorizontal: 6,
    paddingVertical: space.xs,
    borderRadius: radiusV2.chip,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 10,
  },
  tooltipAbove: {
    bottom: "100%",
    marginBottom: 2,
  },
  tooltipBelow: {
    top: "100%",
    marginTop: 2,
  },
  tooltipText: {
    fontSize: UI_SCALE.base,
  },
});
