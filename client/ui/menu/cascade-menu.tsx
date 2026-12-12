import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Platform, Pressable, StyleSheet, View, useWindowDimensions, type AccessibilityRole, type TextInput as NativeTextInput, type ViewStyle } from "react-native";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { TaskText as Text, HOST_FONT as F, useTasksFontScale, taskControlHeight } from "../../tasks/typography";
import { HAIRLINE, devicePixel } from "../../tasks/board/board-style";
import { taskTokens } from "../../tasks/cards/tokens";
import { useReducedMotion } from "../use-reduced-motion";
import { DROPDOWN_REVEAL } from "../tokens/motion";
import { floatEdge } from "../edge";
import {
  MENU,
  MENU_EDGE,
  MENU_FOCUS,
  filterMenuSections,
  layoutMenu,
  menuChrome,
  menuRowHeight,
  menuSearchHeight,
  panelMaxHeight,
  submenuPlacement,
  menuKeyReducer,
  selectableItems,
  type MenuChrome,
  type MenuFocus,
  type MenuItem,
  type MenuSection,
} from "./menu-model";

export { MENU, menuChrome, type MenuItem, type MenuSection } from "./menu-model";

/**
 * The view menus must stay inside: the board's root. Its frame is measured
 * with the menu's own, in the same window coordinates, after layout, so a
 * board that does not reach the window's bottom still keeps its menus in
 * view. Without one, the window.
 */
export const MenuBoundsContext = createContext<RefObject<View | null> | null>(null);

type Measurable = { measureInWindow?(callback: (x: number, y: number, width: number, height: number) => void): void };

export interface CascadeMenuProps {
  sections: MenuSection[];
  /** Single-line actions below the scrolling, searchable rows. */
  footer?: MenuItem[];
  theme: PluginTheme;
  width: number;
  /** An owner's measured available height, when smaller than the board. */
  maxHeight?: number;
  /** The owner contains the panel's full native touch bounds (for example, a modal). */
  nativeScroll?: boolean;
  /** On web, fit the translated content; `width` is the panel's maximum. */
  fitContent?: boolean;
  submenuWidth?: number;
  /** The panel's top inside its anchor, and which edge it hangs from. */
  top: number;
  align: "left" | "right";
  onClose(): void;
  /** The trigger and menu share this boundary for outside-pointer dismissal. */
  anchorRef?: RefObject<View | null>;
  testID?: string;
  /**
   * A search field atop the rows (the project and workspace filters, often
   * dozens): typing keeps the rows that match, the first one highlighted
   * for Enter; its X or Escape empties it before Escape closes the menu.
   */
  search?: { placeholder: string; clear: string; empty: string };
  /**
   * A context menu opened over a focused field (the chat's message box):
   * while it is open, its keys (arrows, Enter, Escape, shortcuts) are the
   * menu's, not the field's. Escape there must not reach the host.
   */
  ownsKeys?: boolean;
  /** A menu key applied as the menu opens, to its focus only: a row's key opens its submenu. */
  initialKey?: string;
}

/**
 * A Linear-style menu with one level of submenus. A submenu opens on hover
 * after 150 ms or on a click, beside its row with its top aligned and its
 * edge over the parent's by 4; it opens towards the side with room (left
 * for a menu hung from the right). Moving onto the submenu within those
 * 150 ms keeps it: the hover-intent delay stands in for Linear's pointer
 * triangle. Keys (web): up/down, right or Enter into a submenu, left back,
 * Enter chooses, Escape closes one level. On web, a pointer press outside
 * the menu and its anchor closes it; native owners render a backdrop.
 */
export function CascadeMenu(props: CascadeMenuProps) {
  const { theme, width, onClose } = props;
  const scale = useTasksFontScale();
  const chrome = menuChrome(theme);
  const subWidth = props.submenuWidth ?? 200;
  const [query, setQuery] = useState("");
  const searchRef = useRef<NativeTextInput>(null);
  // Nothing to search in "Nothing to filter yet".
  const search = props.search && selectableItems(props.sections).length > 0 ? props.search : null;
  const found = search ? filterMenuSections(props.sections, query) : props.sections;
  const sections = found.length || !search ? found : [{ key: "no-match", items: [{ key: "no-match", label: search.empty, disabled: true }] }];
  const headerHeight = search ? menuSearchHeight(scale) : 0;
  const layout = layoutMenu(sections, scale);
  const topItems = layout.rows.map((row) => row.item);
  const footerHeight = props.footer?.length ? Math.max(...props.footer.map((item) => menuRowHeight(item, scale))) + MENU.padV * 2 + 1 : 0;
  for (const item of props.footer ?? []) if (!item.disabled) topItems.push(item);
  const [focus, setFocus] = useState<MenuFocus>(() => (props.initialKey ? menuKeyReducer(MENU_FOCUS, props.initialKey, topItems, null).focus : MENU_FOCUS));
  const [scrollY, setScrollY] = useState(0);
  const openItem = focus.open !== null ? topItems[focus.open] : undefined;
  const subSections = openItem?.submenu ?? null;
  const subItems = subSections ? selectableItems(subSections) : null;

  // The side with room: towards the window's middle from the anchor.
  const window = useWindowDimensions();
  const fitContent = Platform.OS === "web" && props.fitContent;
  const containerRef = useRef<View>(null);
  const boundsRef = useContext(MenuBoundsContext);
  const [side, setSide] = useState<"left" | "right">(props.align === "right" ? "left" : "right");
  // Its top in the window and the area it must end inside, so neither panel
  // runs off a short window's bottom. Measured after layout (native lays
  // out after the first effect) and again when the window changes.
  const [frame, setFrame] = useState<{ y: number; top: number; bottom: number } | null>(null);
  const measure = useCallback(() => {
    const node = containerRef.current as unknown as Measurable | null;
    node?.measureInWindow?.((x, y, w) => {
      if (!w) return;
      if (x + w + subWidth > window.width) setSide("left");
      else if (x - subWidth < 0) setSide("right");
      const place = (top: number, bottom: number) =>
        setFrame((was) => (was && was.y === y && was.top === top && was.bottom === bottom ? was : { y, top, bottom }));
      const bounds = boundsRef?.current as unknown as Measurable | null;
      if (!bounds?.measureInWindow) return place(0, window.height);
      bounds.measureInWindow((_bx, by, _bw, bh) => {
        if (!bh) place(0, window.height);
        else place(Math.max(0, by), window.height > 0 ? Math.min(by + bh, window.height) : by + bh);
      });
    });
  }, [subWidth, window.width, window.height, boundsRef]);
  useEffect(measure, [measure]);
  const windowY = frame?.y ?? null;
  const maxHeight = Math.min(props.maxHeight ?? MENU.maxHeight, panelMaxHeight(windowY, frame?.bottom ?? window.height));

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const changeQuery = useCallback((text: string) => {
    clearTimer();
    setQuery(text);
    const match = text.trim() && filterMenuSections(props.sections, text).length > 0;
    setFocus({ ...MENU_FOCUS, top: match ? 0 : -1 });
  }, [props.sections]);

  const ownsKeys = props.ownsKeys === true;
  const latest = useRef({ focus, topItems, subItems, onClose, query, searching: !!search, ownsKeys });
  latest.current = { focus, topItems, subItems, onClose, query, searching: !!search, ownsKeys };
  const choose = useCallback((level: 0 | 1, index: number) => {
    const { topItems: tops, subItems: subs, onClose: close } = latest.current;
    const item = level === 0 ? tops[index] : subs?.[index];
    if (!item || item.disabled) return;
    if (item.submenu) {
      clearTimer();
      setFocus((current) => (current.open === index ? { ...current, open: null, level: 0 } : { level: 0, top: index, sub: -1, open: index }));
      return;
    }
    item.onSelect?.();
    if (!item.keepOpen) close();
    // A click moved the web focus to the row: give it back, so the next word types into the field.
    else if (latest.current.searching && Platform.OS === "web") searchRef.current?.focus();
  }, []);

  const hoverTop = (index: number) => {
    clearTimer();
    setFocus((current) => ({ ...current, level: 0, top: index }));
    timer.current = setTimeout(() => {
      timer.current = null;
      const item = latest.current.topItems[index];
      setFocus((current) => ({ ...current, sub: -1, open: item?.submenu ? index : null }));
    }, MENU.hoverMs);
  };
  const hoverSub = (index: number) => {
    clearTimer();
    setFocus((current) => ({ ...current, level: 1, sub: index }));
  };

  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent, ownsActivation = false) => {
      if ((event.defaultPrevented && !ownsActivation) || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const now = latest.current;
      const target = event.target as HTMLElement | null;
      const typing = target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable="true"]');
      if (typing && !now.searching && !now.ownsKeys) return;
      if (event.key === "Escape" && now.query && now.focus.open === null) {
        event.preventDefault();
        event.stopPropagation();
        changeQuery("");
        searchRef.current?.focus();
        return;
      }
      const result = menuKeyReducer(now.focus, event.key, now.topItems, now.subItems, !now.searching && (!typing || now.ownsKeys));
      if (!result.handled) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat && !event.key.startsWith("Arrow")) return;
      clearTimer();
      setFocus(result.focus);
      if (result.effect?.type === "close") now.onClose();
      if (result.effect?.type === "select") choose(result.effect.level, result.effect.index);
    };
    // As with card activation, Enter belongs to the menu even if a host shortcut consumed it.
    const onActivationKey = (event: KeyboardEvent) => {
      if (event.key === "Enter") onKey(event, true);
    };
    const onPointerDown = (event: PointerEvent) => {
      const menu = containerRef.current as unknown as HTMLElement | null;
      // The parent holds the trigger as well as both panels. Leave its press
      // to the trigger's toggle, otherwise it would close and immediately reopen.
      const anchor = props.anchorRef?.current as unknown as HTMLElement | null;
      if (menu && !(anchor ?? menu.parentElement)?.contains(event.target as Node)) latest.current.onClose();
    };
    // Capture, ahead of the board's own keys.
    const doc = document;
    const view = globalThis.window;
    view?.addEventListener("keydown", onActivationKey, true);
    doc.addEventListener("keydown", onKey, true);
    doc.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      view?.removeEventListener("keydown", onActivationKey, true);
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [choose, changeQuery, props.anchorRef]);

  const openRow = focus.open !== null ? layout.rows[focus.open] : undefined;
  const subHeight = subSections ? layoutMenu(subSections, scale).height : 0;
  const sub = submenuPlacement(openRow ? openRow.top + headerHeight - scrollY - MENU.padV : 0, subHeight, windowY, frame?.bottom ?? window.height, frame?.top ?? 0);
  return (
    <View
      ref={containerRef}
      collapsable={false}
      onLayout={measure}
      testID={props.testID}
      style={{ position: "absolute", top: props.top, ...(props.align === "right" ? { right: 0 } : { left: 0 }), width, zIndex: 30,
        ...(fitContent ? { width: "max-content", minWidth: Math.min(Math.round(MENU.minWidth * Math.max(1, scale)), width), maxWidth: Math.min(width, window.width - MENU_EDGE * 2) } as unknown as ViewStyle : null) }}
    >
      <MenuPanel
        sections={sections}
        chrome={chrome}
        theme={theme}
        width={fitContent ? undefined : width}
        fitContent={fitContent}
        transformOrigin={`${props.align === "right" ? "right" : "left"} ${props.top < 0 ? "bottom" : "top"}`}
        active={focus.level === 0 ? focus.top : focus.open ?? -1}
        open={focus.open}
        onHover={hoverTop}
        onPress={(index) => choose(0, index)}
        onScroll={topItems.some((item) => item.submenu) ? setScrollY : undefined}
        nativeScroll={props.nativeScroll}
        maxHeight={maxHeight}
        scrolls={layout.height + headerHeight + footerHeight > maxHeight}
        footer={props.footer}
        footerHeight={footerHeight}
        header={
          search ? <MenuSearch inputRef={searchRef} value={query} onChange={changeQuery} labels={search} theme={theme} chrome={chrome} /> : null
        }
        headerHeight={headerHeight}
      />
      {subSections ? (
        <View
          testID="menu-submenu"
          onPointerEnter={clearTimer}
          style={{ position: "absolute", top: sub.top, width: subWidth,
            ...(fitContent
              ? side === "right" ? { left: "100%", marginLeft: -MENU.overlap } : { right: "100%", marginRight: -MENU.overlap }
              : side === "right" ? { left: width - MENU.overlap } : { right: width - MENU.overlap }) }}
        >
          <MenuPanel
            sections={subSections}
            chrome={chrome}
            theme={theme}
            width={subWidth}
            transformOrigin={side === "right" ? "left top" : "right top"}
            active={focus.level === 1 ? focus.sub : -1}
            open={null}
            onHover={hoverSub}
            onPress={(index) => choose(1, index)}
            maxHeight={sub.maxHeight}
            scrolls={subHeight > sub.maxHeight}
            nativeScroll={props.nativeScroll}
            testID="menu-submenu-panel"
          />
        </View>
      ) : null}
    </View>
  );
}

/** A searchable menu's field: a search glyph, the input, an X while it holds text; a hairline under it. */
function MenuSearch(props: {
  inputRef: RefObject<NativeTextInput | null>;
  value: string;
  onChange(text: string): void;
  labels: { placeholder: string; clear: string };
  theme: PluginTheme;
  chrome: MenuChrome;
}) {
  const scale = useTasksFontScale();
  const colors = props.theme.colors;
  const [clearHovered, setClearHovered] = useState(false);
  return (
    <View testID="menu-search" style={{ paddingTop: MENU.padV }}>
      <View style={{ height: menuSearchHeight(scale) - MENU.padV - 1, flexDirection: "row", alignItems: "center", gap: MENU.gap, paddingHorizontal: MENU.inset + 8 }}>
        <Icon name="Search" size={14} color={colors.foregroundMuted} />
        <TextInput
          ref={props.inputRef}
          value={props.value}
          onChangeText={props.onChange}
          placeholder={props.labels.placeholder}
          placeholderTextColor={colors.foregroundMuted}
          accessibilityLabel={props.labels.placeholder}
          autoFocus={Platform.OS === "web"}
          autoCorrect={false}
          autoCapitalize="none"
          style={{
            flex: 1,
            minWidth: 0,
            padding: 0,
            fontSize: Math.round(MENU.fontSize * scale),
            color: colors.foreground,
            // The panel is the field's frame: no focus ring inside it.
            ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null),
          }}
        />
        {props.value ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.labels.clear}
            testID="menu-search-clear"
            hitSlop={6}
            onHoverIn={() => setClearHovered(true)}
            onHoverOut={() => setClearHovered(false)}
            onPress={() => {
              props.onChange("");
              props.inputRef.current?.focus();
            }}
          >
            <Icon name="X" size={14} color={clearHovered ? colors.foreground : colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ height: 1 }}>
        <View style={{ height: devicePixel(), backgroundColor: props.chrome.border }} />
      </View>
    </View>
  );
}

function MenuPanel(props: {
  sections: MenuSection[];
  chrome: MenuChrome;
  theme: PluginTheme;
  width?: number;
  fitContent?: boolean;
  transformOrigin?: string;
  /** The highlighted selectable row; -1 for none. */
  active: number;
  /** The row whose submenu shows; it keeps its fill. */
  open: number | null;
  onHover(index: number): void;
  onPress(index: number): void;
  onScroll?(y: number): void;
  /** Taller content scrolls inside this. */
  maxHeight?: number;
  scrolls?: boolean;
  nativeScroll?: boolean;
  testID?: string;
  /** Held above the rows, out of their scroll: the search field. */
  header?: ReactNode;
  headerHeight?: number;
  footer?: MenuItem[];
  footerHeight?: number;
}) {
  const { chrome, theme } = props;
  const scale = useTasksFontScale();
  const reducedMotion = useReducedMotion();
  const colors = theme.colors;
  let index = -1;
  const renderItem = (item: MenuItem, footer = false) => {
    const at = item.disabled ? -1 : ++index;
    return (
      <MenuRow
        key={item.key}
        item={item}
        footer={footer}
        fitContent={props.fitContent}
        theme={theme}
        chrome={chrome}
        active={at >= 0 && (at === props.active || at === props.open)}
        onHover={() => at >= 0 && props.onHover(at)}
        onPress={() => at >= 0 && props.onPress(at)}
      />
    );
  };
  const body = props.sections.map((section, at) => (
    <View key={section.key}>
      {at > 0 ? (
        // A 1 pt box, as layoutMenu counts it, holding a one-device-pixel line at its top.
        <MenuSeparator color={chrome.border} />
      ) : null}
      {section.title ? (
        <View style={{ height: taskControlHeight(MENU.titleHeight, scale), flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: MENU.inset + 8 }}>
          {section.titleLeading}
          <Text numberOfLines={1} style={{ fontSize: F.sm, fontWeight: "500", color: colors.foregroundMuted }}>
            {section.title}
          </Text>
        </View>
      ) : null}
      {section.items.map((item) => renderItem(item))}
    </View>
  ));
  const frame = {
    width: props.width,
    paddingVertical: MENU.padV,
    borderRadius: MENU.radius,
    // Half a point all round (`ui/edge.ts`).
    ...floatEdge(chrome.edge, chrome.shadow),
    backgroundColor: chrome.background,
    elevation: 8,
  };
  const entrance = Platform.OS === "web" && !reducedMotion
    ? [menuEntrance, { transformOrigin: props.transformOrigin }]
    : null;
  const header = props.header ?? null;
  const headerHeight = header ? props.headerHeight ?? 0 : 0;
  const footer = props.footer?.length ? (
    <View testID="menu-footer" style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", borderTopWidth: 1, borderTopColor: chrome.border, paddingVertical: MENU.padV }}>
      {props.footer.map((item) => renderItem(item, true))}
    </View>
  ) : null;
  const bodyHeight = Math.max(0, (props.maxHeight ?? MENU.maxHeight) - headerHeight - (props.footerHeight ?? 0));
  if (!props.scrolls) {
    return (
      <View testID={props.testID ?? "menu-panel"} style={[frame, header ? { paddingTop: 0 } : null, footer ? { paddingBottom: 0 } : null, entrance]}>
        {header}
        {body}
        {footer}
      </View>
    );
  }
  if (Platform.OS === "android" && !props.nativeScroll) {
    return (
      <DragScroll
        testID={props.testID ?? "menu-panel"}
        frame={frame}
        maxHeight={props.maxHeight ?? MENU.maxHeight}
        contentHeight={layoutMenu(props.sections, scale).height}
        onScroll={props.onScroll}
        header={header}
        footer={footer}
        bodyHeight={bodyHeight}
      >
        {body}
      </DragScroll>
    );
  }
  return (
    <View testID={props.testID ?? "menu-panel"} style={[frame, { paddingVertical: 0, maxHeight: props.maxHeight ?? MENU.maxHeight, overflow: "hidden" }, entrance]}>
      {header}
      <ScrollView
        style={{ maxHeight: bodyHeight }}
        contentContainerStyle={{ paddingVertical: MENU.padV }}
        // Scrolls only when taller than its room; Android drew a track beside it always.
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={props.onScroll ? (event) => props.onScroll?.(event.nativeEvent.contentOffset.y) : undefined}
      >
        {body}
      </ScrollView>
      {footer}
    </View>
  );
}

// RN Web compiles keyframes only when they are created through StyleSheet.
const menuEntrance = StyleSheet.create({
  panel: {
    animationKeyframes: [{
      from: { opacity: DROPDOWN_REVEAL.opacity, transform: `translateY(-${DROPDOWN_REVEAL.shift}px) scale(${DROPDOWN_REVEAL.scale})` },
      to: { opacity: 1, transform: "translateY(0px) scale(1)" },
    }],
    animationDuration: `${DROPDOWN_REVEAL.ms}ms`,
    animationTimingFunction: DROPDOWN_REVEAL.cssEase,
    animationFillMode: "both",
  } as ViewStyle,
}).panel;

/** Past this vertical travel a drag on the panel scrolls it instead of pressing a row. */
const DRAG_SLOP = 6;

/**
 * An Android menu panel taller than its room, scrolled by dragging in JS.
 * The menu hangs below its small anchor, and Android hands a native
 * ScrollView no touch outside its parents' bounds, so a native one there
 * could not scroll; React Native still finds the rows for presses. The
 * drag takes the responder from a row once it has moved 6 vertically.
 */
function DragScroll(props: {
  testID: string;
  frame: object;
  maxHeight: number;
  contentHeight: number;
  onScroll?(y: number): void;
  /** Held above the rows, out of the drag's travel. */
  header?: ReactNode;
  footer?: ReactNode;
  bodyHeight: number;
  children: ReactNode;
}) {
  const [offset, setOffset] = useState(0);
  const range = Math.max(0, props.contentHeight - props.bodyHeight);
  const start = useRef(0);
  const shown = Math.min(offset, range);
  const latest = useRef({ shown, range, onScroll: props.onScroll });
  latest.current = { shown, range, onScroll: props.onScroll };
  const moveTo = (y: number) => {
    const next = Math.max(0, Math.min(latest.current.range, y));
    setOffset(next);
    latest.current.onScroll?.(next);
  };
  type Drag = { nativeEvent: { pageY: number } };
  const content = <View style={{ paddingVertical: MENU.padV, transform: [{ translateY: -shown }] }}>{props.children}</View>;
  return (
    <View
      testID={props.testID}
      style={[props.frame, { paddingVertical: 0, maxHeight: props.maxHeight, overflow: "hidden" }]}
      onMoveShouldSetResponderCapture={(event: Drag) => Math.abs(event.nativeEvent.pageY - start.current) > DRAG_SLOP}
      onStartShouldSetResponderCapture={(event: Drag) => {
        start.current = event.nativeEvent.pageY;
        return false;
      }}
      onResponderGrant={(event: Drag) => {
        start.current = event.nativeEvent.pageY + latest.current.shown;
      }}
      onResponderMove={(event: Drag) => moveTo(start.current - event.nativeEvent.pageY)}
      onResponderTerminationRequest={() => false}
    >
      {props.header}
      {props.header || props.footer ? <View style={{ maxHeight: props.bodyHeight, overflow: "hidden" }}>{content}</View> : content}
      {props.footer}
    </View>
  );
}

/** A two-line row's mark, down from the row's top: centred on the label's 18 pt line. */
const DETAIL_MARK_TOP = (MENU.detailRowHeight - (MENU.lineHeight + 2 + 16)) / 2 + (MENU.lineHeight - MENU.icon) / 2;

/** A group's divider: a 1 pt box, as layoutMenu counts it, holding a one-device-pixel line at its top. */
export function MenuSeparator({ color }: { color: string }) {
  return (
    <View testID="menu-separator" style={{ height: 1, marginVertical: MENU.separatorGap }}>
      <View style={{ height: devicePixel(), backgroundColor: color }} />
    </View>
  );
}

/**
 * One menu row outside a CascadeMenu, for a menu whose panel is not the
 * plugin's (the host's popover around the timeline level menu): the same
 * cell, with its own hover. Choosing it runs `onSelect`; the owner closes.
 */
export function MenuItemRow({ item, theme, pressable }: {
  item: MenuItem; theme: PluginTheme;
  /** Extra Pressable props, over the row's own: a switch's state and its Space key on web. */
  pressable?: object;
}) {
  const [hovered, setHovered] = useState(false);
  return <MenuRow item={item} theme={theme} chrome={menuChrome(theme)} active={hovered} pressable={pressable}
    onHover={() => setHovered(true)} onHoverOut={() => setHovered(false)} onPress={() => item.onSelect?.()} />;
}

function MenuRow(props: { item: MenuItem; footer?: boolean; fitContent?: boolean; theme: PluginTheme; chrome: MenuChrome; active: boolean; onHover(): void; onHoverOut?(): void; onPress(): void; pressable?: object }) {
  const { item, chrome } = props;
  const scale = useTasksFontScale();
  const colors = props.theme.colors;
  const danger = item.danger && !item.disabled ? taskTokens(props.theme).danger : null;
  const [pressed, setPressed] = useState(false);
  const lit = !item.disabled && (props.active || pressed);
  const fill = !lit ? chrome.background : danger ? chrome.dangerHover : pressed ? chrome.pressed : chrome.hover;
  // A lit row's icon steps up from muted to the label's colour.
  const iconColor = danger ?? (lit ? colors.foreground : colors.foregroundMuted);
  const leading: ReactNode =
    typeof item.leading === "function" ? item.leading(fill) : item.leading ?? (item.icon ? <Icon name={item.icon} size={MENU.icon} color={iconColor} /> : null);
  const labelColor = danger ?? colors.foreground;
  return (
    <Pressable
      // The web reads a checkable item's state only off `menuitemcheckbox`; React Native's roles have none.
      accessibilityRole={(item.accessibilityRole === "menuitemcheckbox" ? (Platform.OS === "web" ? "menuitemcheckbox" : "menuitem") : item.accessibilityRole ?? "menuitem") as AccessibilityRole}
      accessibilityLabel={item.accessibilityLabel ?? item.label}
      accessibilityState={{ disabled: item.disabled, checked: item.checked, expanded: item.submenu ? props.active : undefined }}
      // React Native for Web writes `aria-checked` from this prop, not from `accessibilityState`.
      aria-checked={item.checked}
      disabled={item.disabled}
      onHoverIn={props.onHover}
      onHoverOut={props.onHoverOut}
      {...props.pressable}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={props.onPress}
      style={{
        height: menuRowHeight(item, scale),
        ...(props.footer && item.checked !== undefined ? { flex: 1 } : null),
        marginHorizontal: MENU.inset,
        paddingHorizontal: 8,
        borderRadius: MENU.rowRadius,
        flexDirection: "row",
        alignItems: "center",
        gap: MENU.gap,
        backgroundColor: lit ? fill : "transparent",
        opacity: item.disabled ? 0.4 : 1,
      }}
    >
      {/* Beside a two-line row the mark sits on the label's line, as Linear's. */}
      {item.detail && leading ? <View style={{ alignSelf: "flex-start", marginTop: Math.round(DETAIL_MARK_TOP * Math.max(1, scale)) }}>{leading}</View> : leading}
      {item.detail ? (
        <View style={{ flex: 1, flexBasis: props.fitContent ? "auto" : undefined, marginEnd: props.fitContent ? Math.round(32 * Math.max(1, scale)) : undefined, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ fontSize: MENU.fontSize, lineHeight: MENU.lineHeight, color: labelColor }}>
            {item.label}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: F.sm, color: colors.foregroundMuted }}>
            {item.detail}
          </Text>
        </View>
      ) : item.trailing ? (
        <View style={{ flex: 1, flexBasis: props.fitContent ? "auto" : undefined, marginEnd: props.fitContent ? Math.round(32 * Math.max(1, scale)) : undefined, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: MENU.fontSize, lineHeight: MENU.lineHeight, color: labelColor }}>{item.label}</Text>
          {item.trailing}
        </View>
      ) : (
        <Text numberOfLines={1} style={{ ...(props.footer ? { flexShrink: 1 } : { flex: 1 }), flexBasis: props.fitContent ? "auto" : undefined, marginEnd: props.fitContent ? Math.round(32 * Math.max(1, scale)) : undefined, minWidth: 0, fontSize: MENU.fontSize, lineHeight: MENU.lineHeight, color: labelColor }}>
          {item.label}
        </Text>
      )}
      {item.detail ? item.trailing : null}
      {item.hint ? <Text style={{ fontSize: F.sm, color: colors.foregroundMuted, fontVariant: ["tabular-nums"] }}>{item.hint}</Text> : null}
      {Platform.OS === "web" && item.shortcut ? <Text style={{ minWidth: 14, textAlign: "right", fontSize: F.sm, color: chrome.subtle }}>{item.shortcut === "Enter" ? "↵" : item.shortcut.toUpperCase()}</Text> : null}
      {item.accessory}
      {item.checked ? <Icon name="Check" size={MENU.icon} color={colors.foreground} /> : item.checked === false ? <View style={{ width: MENU.icon }} /> : null}
      {item.submenu ? <Icon name="ChevronRight" size={14} color={chrome.subtle} /> : null}
    </Pressable>
  );
}
