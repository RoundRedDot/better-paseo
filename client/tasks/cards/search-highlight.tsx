import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent, type TextLayoutEvent } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginIcon } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { TaskText as Text, TASK_MONO, useTasksFontScale } from "../typography";
import { orderedSearchHits, searchRanges, type SearchField, type SearchHit } from "../data/search-hits";
import { HoverControl, inlineTextStyle } from "../hover-control";
import { useHover } from "../../ui/use-hover";
import { useInputCapabilities } from "../../ui/use-input-capabilities";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { SelectableSpan } from "../../ui/prose-text";
import { openToolbarDetailsLayer } from "../../web";
import { cardStrings } from "./strings";
import type { TasksLanguage } from "../i18n";
import type { TaskTokens } from "./tokens";
import { panelChrome } from "./panel";
import { EDGE_WIDTH, floatEdge } from "../../ui/edge";
import { buttonOutline } from "../board/board-style";

/** Return the original string when inactive: no wrapper, layout or font changes. */
export function highlightText(text: string, query: string, dark: boolean, branch = false): ReactNode {
  const ranges = searchRanges(text, query);
  if (!ranges.length) return text;
  const backgroundColor = dark ? "#5A4A17" : "#FBE7A1";
  const color = branch ? (dark ? "#B6D7FF" : "#0550AE") : dark ? "#FBEFC6" : "#1D1E21";
  const nodes: ReactNode[] = [];
  let from = 0;
  ranges.forEach((range) => {
    if (range.start > from) nodes.push(text.slice(from, range.start));
    const content = text.slice(range.start, range.end);
    nodes.push(
      Platform.OS === "web" ? (
        <mark
          key={range.start}
          data-bcsearchmark=""
          style={{
            backgroundColor,
            color,
            borderRadius: 2,
            padding: 0,
            font: "inherit",
            letterSpacing: "inherit",
            boxShadow: `0 0 0 1.5px ${backgroundColor}`,
            boxDecorationBreak: "clone",
            WebkitBoxDecorationBreak: "clone",
          }}
        >
          {content}
        </mark>
      ) : (
        <SelectableSpan key={range.start} style={{ backgroundColor, color, borderRadius: 2 }}>
          {content}
        </SelectableSpan>
      ),
    );
    from = range.end;
  });
  if (from < text.length) nodes.push(text.slice(from));
  return nodes;
}

/** Check real line clipping rather than estimating the title's character count. */
export function useSearchClip(text: string, query: string, lines: number) {
  const ref = useRef<React.ComponentRef<typeof import("react-native").Text>>(null);
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState(true);
  useLayoutEffect(() => {
    if (!query) {
      setVisible(true);
      return;
    }
    if (Platform.OS !== "web") return;
    const element = ref.current as unknown as HTMLElement | null;
    if (!element?.getBoundingClientRect) return;
    const box = element.getBoundingClientRect();
    const marks = [...element.querySelectorAll("[data-bcsearchmark]")];
    setVisible(
      marks.some((mark) =>
        [...mark.getClientRects()].some(
          (rect) => rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 && rect.left >= box.left - 1 && rect.right <= box.right + 1,
        ),
      ),
    );
  }, [text, query, width]);
  return {
    ref,
    visible,
    onLayout: query ? (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width) : undefined,
    onTextLayout:
      query && Platform.OS !== "web"
        ? (event: TextLayoutEvent) =>
            setVisible(
              searchRanges(
                event.nativeEvent.lines
                  .slice(0, lines)
                  .map((line) => line.text)
                  .join(""),
                query,
              ).length > 0,
            )
        : undefined,
  };
}

const FIRST_MESSAGE_SEARCH_ICON: PluginIcon = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M11.6 20H5.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v5.9"/><path d="M7 7.5h6M7 11h6M7 14.5h3"/><circle cx="16" cy="16.5" r="3"/><path d="m18.1 18.6 2.4 2.4"/></svg>',
};

const ICONS: Record<SearchField, PluginIcon> = {
  title: "Type",
  prompt: FIRST_MESSAGE_SEARCH_ICON,
  conversation: "MessagesSquare",
  pr: "GitPullRequest",
  label: "Tag",
  branch: "GitBranch",
  folder: "Folder",
  project: "FolderKanban",
  workspace: "PanelsTopLeft",
  path: "Terminal",
  model: "Bot",
  id: "Fingerprint",
};

export function SearchHitSummary(props: {
  hits: SearchHit[];
  query: string;
  tokens: TaskTokens;
  theme: PluginTheme;
  language: TasksLanguage;
  phone: boolean;
  minimal: boolean;
  rowHeight?: number;
  onOpenChange(open: boolean): void;
  promptNote?: string;
  onRetry?(): void;
}) {
  const strings = cardStrings(props.language).searchHits;
  const scale = useTasksFontScale();
  const hidden = props.hits.filter((hit) => !hit.visible);
  const input = useInputCapabilities();
  const touch = props.phone || input.touch;
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [placement, setPlacement] = useState<"above" | "below">("below");
  const progress = useRef(new Animated.Value(0)).current;
  const reducedMotion = useReducedMotion();
  const visible = !touch && (open || mounted);
  const anchor = useRef<View>(null);
  const panel = useRef<View>(null);
  const { hovered, hoverProps } = useHover(anchor);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
  };
  useEffect(() => {
    if (touch) return;
    cancel();
    timer.current = setTimeout(() => setOpen(hovered), hovered ? 300 : 150);
    return cancel;
  }, [hovered, touch]);
  const { onOpenChange } = props;
  useEffect(() => {
    if (touch) return;
    if (open) setMounted(true);
    if (reducedMotion) {
      progress.setValue(open ? 1 : 0);
      if (!open) setMounted(false);
      return;
    }
    const duration = open ? 180 : 140;
    const animation = Animated.timing(progress, { toValue: open ? 1 : 0, duration, useNativeDriver: Platform.OS !== "web", isInteraction: false });
    animation.start();
    const timeout = open ? null : setTimeout(() => setMounted(false), duration);
    return () => {
      animation.stop();
      if (timeout) clearTimeout(timeout);
    };
  }, [open, touch, reducedMotion, progress]);
  useEffect(() => {
    onOpenChange(open);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
  useEffect(() => {
    setOpen(false);
    return cancel;
  }, [props.query]);
  useLayoutEffect(() => {
    if (!visible || Platform.OS !== "web") return;
    const anchorElement = anchor.current as unknown as HTMLElement | null;
    const release = openToolbarDetailsLayer(panel.current, anchor.current, "below", anchorElement?.closest("[data-bctaskcard]"), setPlacement);
    const element = panel.current as unknown as HTMLElement | null;
    element?.querySelector<HTMLElement>('[role="listitem"]')?.focus({ preventScroll: true });
    return release;
  }, [visible]);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const element = anchor.current as unknown as HTMLElement | null;
    const card = element?.closest<HTMLElement>("[data-bctaskcard]");
    const key = (event: KeyboardEvent) => {
      if (event.altKey && event.key === "ArrowDown" && card?.contains(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(true);
      }
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        card?.focus({ preventScroll: true });
      }
    };
    const outside = (event: PointerEvent) => {
      if (!element?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", key, true);
    if (open) document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);
  if (!hidden.length) return null;
  const limit = props.phone || props.minimal ? 1 : 2;
  const shown = hidden.slice(0, limit);
  const rest = hidden.length - shown.length;
  const tokens = props.tokens;
  const row = (hit: SearchHit, index: number, full: boolean) => (
    <View
      key={`${hit.field}-${index}`}
      role={full ? "listitem" : undefined}
      {...(full && Platform.OS === "web" ? { tabIndex: -1 } : {})}
      style={full ? { paddingVertical: touch ? 6 : 4, paddingHorizontal: touch ? 8 : 17, gap: 3, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}) } : { flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      {full ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon icon={ICONS[hit.field]} size={13} color={tokens.foregroundMuted} />
          <Text style={{ fontSize: 12, lineHeight: 18, color: tokens.foregroundMuted, fontWeight: "600" }}>
            {strings.fields[hit.field]}
          </Text>
        </View>
      ) : (
        <>
          <Icon icon={ICONS[hit.field]} size={13} color={tokens.foregroundMuted} />
          <Text style={{ fontSize: 12, lineHeight: 18, color: tokens.foregroundMuted, fontWeight: "600" }}>{strings.fields[hit.field]}</Text>
        </>
      )}
      <Text
        numberOfLines={full ? 2 : 1}
        style={{
          flex: full ? undefined : 1,
          minWidth: 0,
          marginLeft: full ? 19 : 0,
          fontSize: full ? (hit.mono ? 12.5 : 13) : hit.mono ? 11.5 : 12,
          lineHeight: full ? 19 : 18,
          color: tokens.foregroundMuted,
          ...(hit.mono ? { fontFamily: TASK_MONO } : null),
        }}
      >
        {highlightText(full ? hit.preview : hit.snippet, props.query.replace(/\s+/g, " "), tokens.isDark)}
      </Text>
      {!full && index === shown.length - 1 && rest > 0 ? (
        <Text
          style={{
            fontSize: 11.5,
            lineHeight: 18,
            color: tokens.foregroundMuted,
            backgroundColor: tokens.surface2,
            borderRadius: 4,
            paddingHorizontal: 6,
          }}
        >
          {strings.more(rest)}
        </Text>
      ) : null}
    </View>
  );
  const header = (
      <View testID="task-search-popover-header" style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: touch ? 8 : 17, paddingVertical: touch ? 8 : 6, ...(touch ? {} : { backgroundColor: tokens.surface1, borderBottomWidth: 1, borderBottomColor: tokens.border }) }}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: tokens.foreground, fontWeight: "600" }}>
          {touch ? strings.count(props.hits.length, props.query) : strings.countOnly(props.hits.length)}
        </Text>
        {!touch ? <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 11, color: tokens.isDark ? "#FBEFC6" : "#695327", backgroundColor: tokens.isDark ? "#5A4A17" : "#FFF3CE", paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}>{props.query}</Text> : null}
        <HoverControl base={touch ? tokens.card.background : tokens.surface1} foreground={tokens.foreground}
          accessibilityRole="button"
          accessibilityLabel={strings.close}
          style={touch ? { ...inlineTextStyle, marginLeft: "auto" } : { marginLeft: "auto", borderRadius: 5 }}
          onPress={(event) => {
            event.stopPropagation();
            setOpen(false);
          }}
        >
          <Text style={{ fontSize: 12, color: tokens.foregroundMuted, ...(touch ? {} : { borderWidth: 1, borderColor: tokens.border, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 }) }}>{touch ? strings.close : "Esc"}</Text>
        </HoverControl>
      </View>
  );
  const body = (
    <>
      <View accessibilityRole="list" style={touch ? undefined : { paddingVertical: 4 }}>{orderedSearchHits(props.hits).map((hit, index) => row(hit, index, true))}</View>
      {props.promptNote ? (
        <View style={{ flexDirection: "row", alignItems: "center", padding: 8, gap: 8 }}>
          <Text style={{ flex: 1, fontSize: 12, color: tokens.foregroundMuted }}>{props.promptNote}</Text>
          {props.onRetry ? (
            <HoverControl base={touch ? tokens.card.background : tokens.surface0} foreground={tokens.foreground}
              accessibilityRole="button" style={inlineTextStyle}
              onPress={(event) => {
                event.stopPropagation();
                props.onRetry?.();
              }}
            >
              <Text style={{ fontSize: 12, color: tokens.foreground }}>{strings.retry}</Text>
            </HoverControl>
          ) : null}
        </View>
      ) : null}
    </>
  );
  const footer = (
      <Text
        testID="task-search-popover-footer"
        style={{
          borderTopWidth: 1,
          borderTopColor: tokens.border,
          marginTop: touch ? 4 : 0,
          marginHorizontal: touch ? 0 : 17,
          paddingHorizontal: touch ? 8 : 0,
          paddingVertical: touch ? 8 : 6,
          fontSize: 12,
          lineHeight: 18,
          color: tokens.foregroundMuted,
        }}
      >
        {strings.detailHint}
      </Text>
  );
  return (
    <Pressable
      role="group"
      focusable={false}
      ref={anchor}
      testID="task-search-summary"
      {...(Platform.OS === "web" ? {} : hoverProps)}
      style={[
        {
          flex: props.minimal ? 1 : undefined,
          // The 18px visual line borrows from the existing footer gap, keeping minimal cards the same height.
          marginVertical: props.rowHeight === undefined ? undefined : -Math.max(0, Math.round(18 * scale) - props.rowHeight) / 2,
          minWidth: 0,
          marginTop: props.minimal ? undefined : 6,
          paddingTop: props.minimal ? 0 : 6,
          zIndex: open ? 40 : undefined,
        },
        props.minimal ? null : buttonOutline(tokens.card.border, { right: null, bottom: null, left: null }),
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={strings.viewAll(props.hits.length)}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        aria-haspopup={touch ? undefined : "dialog"}
        onPress={(event) => {
          event.stopPropagation();
          cancel();
          setOpen((value) => !value);
        }}
        hitSlop={touch ? { top: 13, bottom: 13 } : undefined}
        style={({ pressed }) => ({ gap: 3, borderRadius: 6, backgroundColor: pressed || open ? tokens.surface2 : "transparent" })}
        testID="task-search-summary-trigger"
      >
        {shown.map((hit, index) => row(hit, index, false))}
      </Pressable>
      {open && touch ? <View testID="task-search-expanded">{header}{body}{footer}</View> : null}
      {visible ? (
        <View ref={panel} collapsable={false} pointerEvents={open ? "auto" : "none"} testID="task-search-popover-layer" style={{ position: "absolute", top: "100%", left: 0, paddingTop: placement === "below" ? 8 : 0, paddingBottom: placement === "above" ? 8 : 0, width: "100%" }}>
          <Animated.View
            role="dialog"
            accessibilityLabel={strings.dialog}
            testID="task-search-popover"
            style={{ ...panelChrome(props.theme), ...floatEdge(tokens.borderStrong, tokens.isDark ? "0px 8px 20px rgba(0, 0, 0, 0.42), 0px 2px 6px rgba(0, 0, 0, 0.24)" : "0px 8px 20px rgba(32, 38, 52, 0.20), 0px 2px 6px rgba(32, 38, 52, 0.10)"), borderRadius: 10, marginHorizontal: 7, opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-4, 0] }) }] }}
          >
            <View pointerEvents="none" testID="task-search-popover-arrow" style={{ position: "absolute", left: 24, ...(placement === "below" ? { top: -6, backgroundColor: tokens.surface1 } : { bottom: -6, backgroundColor: panelChrome(props.theme).backgroundColor }), ...arrowEdge(placement, tokens.borderStrong), width: 10, height: 10, transform: [{ rotate: "45deg" }] }} />
            <View style={{ maxHeight: 400, borderRadius: 9, overflow: "hidden" }}>
              {header}
              <ScrollView testID="task-search-popover-content" style={{ flexShrink: 1 }}>{body}</ScrollView>
              {footer}
            </View>
          </Animated.View>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * The pointer's two outer sides, half a point like the panel's edge: on web
 * an inset shadow offset toward those sides (a border under 1 CSS px draws a
 * whole pixel there), on native a hairline border.
 */
function arrowEdge(placement: "above" | "below", color: string): object {
  const below = placement === "below";
  if (Platform.OS === "web") {
    const offset = below ? EDGE_WIDTH : -EDGE_WIDTH;
    return { boxShadow: `inset ${offset}px ${offset}px 0px 0px ${color}` };
  }
  return below
    ? { borderTopWidth: StyleSheet.hairlineWidth, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: color }
    : { borderBottomWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: color };
}
