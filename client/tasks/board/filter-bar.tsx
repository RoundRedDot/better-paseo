import { useHomeDirectory } from "../../state/home-directory";
import { UPDATE_INDICATOR_COLOR } from "../../ui/update-indicator";
import React, { memo, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Animated, Platform, Pressable, View, useWindowDimensions, type LayoutChangeEvent, type TextInput as NativeTextInput } from "react-native";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { LANE_WIDTHS } from "../../../shared/tasks-settings";
import { TaskText as Text, HOST_FONT as F, HOST_LINE, TASK_MONO, useTasksFontScale, taskControlHeight } from "../typography";
import { TagMark, taskTokens } from "../cards";
import { tipProps } from "../cards/card-hints";
import { CornerBadge, HoverPressable, RollingTotal, WindowSegments, RoundButton, Segments, SlashMark } from "./board-parts";
import { HAIRLINE, MOTION } from "./board-style";
import { FILTER_ICONS, activeChips, clearedParams, emptyGroupsIcon, groupChips, isChipGroup, shownFilterOptions, toggleProject, type ActiveChip, type ChipGroup, type ChipGroupKind, type FilterOptions } from "./filter-options";
import { iconlessProjects, useRequestProjectIcons } from "./project-icons";
import { activeFilterCount, canonicalizeLabels, resolveBoardParams, toggleItem, toggleLabelItem } from "./params";
import { sortLabel } from "./strings";
import { PROJECT_MENU_WIDTH, agentMenuSections, chipGroupMenuSections, hostMenuSections, labelMenuSections, laneWidthMenuSections, projectMenuSections, sortMenuSections, workspaceMenuSections } from "./board-menus";
import { CascadeMenu, MenuBoundsContext } from "../../ui/menu/cascade-menu";
import { MENU_EDGE, menuWidth, type MenuItem, type MenuSection } from "../../ui/menu/menu-model";
import { LABEL_GAP, nextBarLayout, type BarBoxes, type BarLayout, type Box } from "./label-fit";
import type { BoardController } from "./use-board";
import { AutoCollapseMark } from "./auto-collapse-mark";
import { LaneWidthMark } from "./lane-width-mark";
import { useReducedMotion } from "../../ui/use-reduced-motion";
import { useSwitchSpace } from "../../ui/use-switch-space";
import { liftStyle, scaleStyle, surfaceLift } from "../cards/surface-lift";
import { usePressCue } from "../cards/action-pressable";
import { hoverFill } from "../hover-fill";
import { FullConversationSwitch, SearchInput } from "./search-loading";
import { SearchCoverageItems } from "./search-coverage";
import { tasksSettingsOpener } from "./enabled";
import { bindBoardRefreshShortcut } from "../../web";
import { desktopUpdateSurface, useUpdateIndicator } from "./update-indicator";
import { SETTINGS_STRINGS } from "../../i18n/settings-page-strings";
import { useTasksLanguage } from "../i18n";
import { TASK_TOOLBAR_METRICS } from "../toolbar-metrics";
import { LANES } from "./navigation";
import { hostOwnsNavigation } from "./navigation-shortcuts";

export type FilterMenu = "project" | "workspace" | "host" | "agent" | "label" | "sort" | "laneWidth" | `chips:${ChipGroupKind}`;

/** Toolbar labels follow the host base size on every platform. */
const toolbarFontSize = () => F.base;
const MENU_PADDING = 10;
const MENU_ICON = 13;
const MENU_CHEVRON = 12;
const TOOLBAR_GAP = 10;
const DIVIDER_MARGIN = 4;

/** Round and menu buttons share the same height on each platform. */
const toolbarButtonSize = (scale: number) => taskControlHeight(Platform.OS === "web" ? TASK_TOOLBAR_METRICS.desktop.button : 36, scale);
const roundButtonSize = (scale: number) => taskControlHeight(Platform.OS === "web" ? 24 : 36, scale);
const roundIconSize = (scale: number) => Platform.OS === "web" ? taskControlHeight(14, scale) : Math.round(roundButtonSize(scale) / 2);
const actionIconSize = (scale: number) => Platform.OS === "web" ? taskControlHeight(TASK_TOOLBAR_METRICS.desktop.icon, scale) : roundIconSize(scale);
const laneWidthIconSize = (scale: number) => Math.round(16 * Math.max(1, scale));

export type EmptyLanes = { collapsed: boolean; disabled: boolean; onToggle(): void };

function MoreActions({ board, theme, items, updateAvailable, quickOpen }: { board: BoardController; theme: PluginTheme; items: MenuSection["items"]; updateAvailable: boolean; quickOpen?: boolean }) {
  const scale = useTasksFontScale();
  const updateLabel = SETTINGS_STRINGS[useTasksLanguage()].versionBadge;
  const window = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const bounds = useContext(MenuBoundsContext);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const refresh = board.tasks.refresh;
  const press = useCallback(() => {
    if (busy) return;
    setOpen(false);
    setBusy(true);
    void Promise.resolve()
      .then(refresh)
      .catch(() => "failed")
      .finally(() => { if (mounted.current) setBusy(false); });
  }, [busy, refresh]);
  useEffect(() => board.visible && !quickOpen ? bindBoardRefreshShortcut(bounds?.current, press) : undefined, [board.visible, bounds, press, quickOpen]);
  return (
    <View style={{ zIndex: 20 }}>
    <RoundButton
      icon="MoreVertical"
      quietOutline
      label={`${busy ? board.strings.refreshTasks : board.strings.more}${updateAvailable ? `, ${updateLabel}` : ""}`}
      theme={theme}
      onPress={() => setOpen(!open)}
      busy={busy}
      size={toolbarButtonSize(scale)}
      iconSize={actionIconSize(scale)}
      tip={busy ? `${board.strings.refreshTasks} (⌥R)` : board.strings.more}
      testID="desktop-toolbar-more"
    />
    {updateAvailable ? <View testID="desktop-more-update-dot" pointerEvents="none" style={{ position: "absolute", bottom: 2, right: 2, width: 4, height: 4, borderRadius: 2, backgroundColor: UPDATE_INDICATOR_COLOR }} /> : null}
    {open ? <CascadeMenu theme={theme} width={menuWidth(200, scale, window.width - MENU_EDGE * 2)} fitContent top={toolbarButtonSize(scale) + 6} align="right" onClose={() => setOpen(false)} testID="desktop-more-menu" sections={[{ key: "more", items: [
      { key: "refresh", label: board.strings.refreshTasks, icon: "RefreshCw", shortcut: "⌥R", disabled: busy, onSelect: press },
      ...items,
    ] }]} /> : null}
    </View>
  );
}

/** The narrowest board whose toolbar shows the key hints beside the count and the search. */
export const KEY_HINTS_MIN_WIDTH = 1200;

/**
 * The desktop board's two bars (prototype 01): the count, key hints and
 * search and applied filters at the left, count in the centre, actions at
 * the right; then the filter controls and done window. Equal side slots keep
 * the count centred regardless of the search and actions' actual widths.
 */
export const DesktopToolbar = memo(DesktopToolbarView);

function DesktopToolbarView(props: {
  onQuick?: () => void;
  quickOpen?: boolean;
  board: BoardController;
  theme: PluginTheme;
  searchRef: Ref<NativeTextInput>;
  keyHints: boolean;
  width: number;
  laneWidth: number;
  searchOpen: boolean;
  onSearchOpenChange(open: boolean): void;
  filterOptions?: FilterOptions;
  menu: FilterMenu | null;
  setMenu(menu: FilterMenu | null): void;
  /** The details sidebar's switch at the bar's right end; `sheet` when the details rise from the bottom. */
  sidebar?: { open: boolean; onToggle(): void; sheet?: boolean };
  emptyLanes: EmptyLanes;
  /**
   * A narrow board's one-row header: the filter bar folds into this button
   * (its count of active filters on a badge), which opens the filter sheet,
   * so the lanes keep the height two more rows took. The empty lanes' fold
   * and the archived lane's switch, no filters, stay out as round buttons
   * on its left, in the filter bar's order. A wide board keeps both in the
   * filter bar, beside the lane width, and shows the empty-groups switch
   * here instead, left of the sidebar's.
   */
  filters?: { count: number; onPress(): void };
}) {
  const { board, theme } = props;
  const scale = useTasksFontScale();
  const window = useWindowDimensions();
  const colors = theme.colors;
  const strings = board.strings;
  const inlineSearch = props.width >= 960 * Math.max(1, scale);
  // Host bindings can be changed or cleared. Arrows always move on the board.
  const arrows = hostOwnsNavigation();
  // The query lives in the field whenever one is on screen: inline on a wide
  // board, or revealed by its button. A chip would repeat it and its clear ×.
  const fieldVisible = inlineSearch || props.searchOpen;
  const chips = props.filterOptions
    ? groupChips(activeChips(board.params, board.defaults, props.filterOptions, strings).filter((chip) => !BAR_OWN_CONTROLS.has(chip.key) && !(fieldVisible && chip.key === "q")), strings)
    : [];
  const queryInField = fieldVisible && Boolean(board.params.query.trim());
  const chipMenu = props.menu?.startsWith("chips:") ? props.menu : null;
  const groupGone = !!chipMenu && !chips.some((entry) => entry.key === `group:${chipMenu.slice(6)}`);
  useEffect(() => {
    if (groupGone) props.setMenu(null);
  }, [groupGone, props.setMenu]);
  const toggle = (menuId: FilterMenu) => props.setMenu(props.menu === menuId ? null : menuId);
  const [searchFocused, setSearchFocused] = useState(false);
  const [actionWidth, setActionWidth] = useState(0);
  const quickInMenu = inlineSearch
    ? actionWidth < props.laneWidth + 2 * (toolbarButtonSize(scale) + 8) + (chips.length || queryInField ? 8 : 0)
    : props.searchOpen || actionWidth < 2 * toolbarButtonSize(scale) + 8;
  // Equal side slots keep the total centred; the end slot also measures the search's room.
  const searchWidth = Math.min(props.laneWidth + toolbarButtonSize(scale) + 8, actionWidth - toolbarButtonSize(scale) - 8 - (chips.length ? 8 : 0));
  const searchFits = searchWidth >= 140 * Math.max(1, scale) + toolbarButtonSize(scale) + 8;
  const openSettings = tasksSettingsOpener();
  const updateAvailable = useUpdateIndicator(board.hostId, board.visible, desktopUpdateSurface());
  const updateLabel = SETTINGS_STRINGS[useTasksLanguage()].versionBadge;
  const actionCount = (props.filters ? 5 : 1) + Number(!!props.sidebar);
  const compactActions = actionWidth > 0 && actionWidth < actionCount * roundButtonSize(scale) + (1 + Number(!!props.sidebar) + 2 * Number(!!props.filters)) * (toolbarButtonSize(scale) - roundButtonSize(scale)) + (actionCount - 1) * TOOLBAR_GAP;
  const moreItems: MenuSection["items"] = [
    ...(props.onQuick && quickInMenu ? [{ key: "quick-task", label: strings.quick.title, icon: "Plus", onSelect: props.onQuick }] : []),
    ...(compactActions && props.filters ? [
      { key: "archived", label: strings.archivedLane.row, shortcut: "⇧A", checked: board.showArchived, onSelect: () => board.setShowArchived(!board.showArchived) },
    ] : []),
    { key: "empty-groups", label: board.showEmptyGroups ? strings.emptyGroups.hide : strings.emptyGroups.show, icon: board.showEmptyGroups ? "EyeOff" : "Eye", shortcut: "G", onSelect: () => board.setShowEmptyGroups(!board.showEmptyGroups) },
    ...(openSettings ? [{ key: "settings", label: strings.openSettings, accessibilityLabel: updateAvailable ? `${strings.openSettings}, ${updateLabel}` : undefined, icon: "Bolt", shortcut: ",", onSelect: openSettings, trailing: updateAvailable ? <View testID="desktop-settings-update-dot" pointerEvents="none" style={{ width: 4, height: 4, borderRadius: 2, alignSelf: "center", backgroundColor: UPDATE_INDICATOR_COLOR }} /> : undefined }] : []),
    ...(compactActions && props.sidebar ? [{ key: "sidebar", label: props.sidebar.open ? strings.sidebar.hide : strings.sidebar.show, onSelect: props.sidebar.onToggle }] : []),
  ];
  const search = (
      <View testID="desktop-toolbar-search-group" style={{ maxWidth: "100%", minWidth: 0, flexShrink: inlineSearch ? 0 : 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View
        testID="desktop-toolbar-search"
        {...tipProps(`${strings.search} (/)`)}
        style={{
          height: taskControlHeight(32, scale),
          width: inlineSearch || searchFits ? props.laneWidth : 320,
          flexShrink: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 10,
          borderWidth: HAIRLINE,
          borderColor: searchFocused ? colors.foregroundMuted : colors.border,
          borderRadius: 6,
        }}
      >
        <SearchInput theme={theme} hideSearchIcon={!inlineSearch} staticIcon={inlineSearch} iconSize={13} iconColor={colors.foregroundMuted}
          ref={props.searchRef}
          autoFocus={!inlineSearch}
          value={board.params.query}
          onChangeText={(query) => board.setParams((params) => ({ ...params, query }))}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder={strings.search}
          placeholderTextColor={colors.foregroundMuted}
          accessibilityLabel={strings.search}
          beforeCancel={<SearchCoverageItems theme={theme} part="badge" />}
          style={{ flex: 1, minWidth: 0, padding: 0, fontSize: Math.round(F.base * scale), color: colors.foreground, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null) }}
        />
        {board.params.query.length > 0 ? (
          <ClearButton label={strings.menuSearch.clear} onPress={() => board.setParams((params) => ({ ...params, query: "" }))} theme={theme} />
        ) : null}
      </View>
      <FullConversationSwitch theme={theme} />
      </View>
  );
  return (
    <>
    <View testID="desktop-toolbar" style={{ height: taskControlHeight(48, scale), flexDirection: "row", alignItems: "center", gap: TOOLBAR_GAP, paddingHorizontal: LANES.edge, borderBottomWidth: HAIRLINE, borderBottomColor: colors.border, zIndex: 11 }}>
      <View testID="desktop-toolbar-start" style={{ flex: 1, flexBasis: 0, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
      {inlineSearch ? search : <RoundButton
        icon="Search" quietOutline label={strings.searchButton} theme={theme}
        selected={props.searchOpen || !!board.params.query}
        onPress={() => props.onSearchOpenChange(!props.searchOpen)}
        size={toolbarButtonSize(scale)} iconSize={actionIconSize(scale)}
        tip={`${strings.search} (/)`} testID="desktop-search-toggle"
      />}
      {!inlineSearch && searchFits ? <ToolbarSearchReveal visible={props.searchOpen} width={searchWidth}>
        {search}
      </ToolbarSearchReveal> : null}
      {props.onQuick && !quickInMenu && <RoundButton icon="Plus" quietOutline label={strings.quick.title} theme={theme} onPress={props.onQuick}
        size={toolbarButtonSize(scale)} iconSize={actionIconSize(scale)} tip={strings.quick.title} testID="quick-task-open" />}
      {chips.length || queryInField ? (
        <View testID="desktop-toolbar-search-summary" style={{ flexDirection: "row", alignItems: "center", minWidth: 0, maxWidth: "100%", flexShrink: 1, gap: 10, overflow: !inlineSearch && searchFits ? "hidden" : undefined }}>
          {chips.map((entry) =>
            isChipGroup(entry) ? (
              <GroupChip
                key={entry.key}
                group={entry}
                open={props.menu === `chips:${entry.kind}`}
                onPress={() => toggle(`chips:${entry.kind}`)}
                onClear={() => board.setParams(entry.clear)}
                clearLabel={`${strings.clear} ${entry.label}`}
                theme={theme}
              >
                <CascadeMenu
                  sections={chipGroupMenuSections(entry, theme, strings, board.setParams)}
                  theme={theme}
                  width={menuWidth(280, scale, window.width - MENU_EDGE * 2)}
                  top={toolbarButtonSize(scale) + 6}
                  align="left"
                  onClose={() => props.setMenu(null)}
                  testID="chip-group-menu"
                />
              </GroupChip>
            ) : (
              entry.key === "q" ? (
                <View key={entry.key} style={{ flexDirection: "row", alignItems: "center", minWidth: 0, maxWidth: "100%", flexShrink: 1, gap: 10 }}>
                  <SearchQueryChip board={board} theme={theme} />
                  <SearchCoverageItems theme={theme} />
                </View>
              ) : <Chip key={entry.key} chip={entry} onClear={() => board.setParams(entry.clear)} clearLabel={`${strings.clear} ${entry.value}`} theme={theme} />
            ),
          )}
          {queryInField ? <SearchCoverageItems theme={theme} part="notice" /> : null}
          <ClearAllButton board={board} theme={theme} />
        </View>
      ) : null}
      </View>
      <View testID="desktop-toolbar-total" pointerEvents="none" style={{ flexShrink: 0, alignItems: "center" }}>
        <RollingTotal board={board} style={{ fontSize: F.base, fontWeight: "600", color: colors.foreground, fontVariant: ["tabular-nums"] }} />
      </View>
      <View testID="desktop-toolbar-end" onLayout={(event) => setActionWidth(event.nativeEvent.layout.width)} style={{ flex: 1, flexBasis: 0, minWidth: 0, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: compactActions && props.filters ? 0 : TOOLBAR_GAP }}>
      {props.filters && compactActions ? <LaneButtons board={board} emptyLanes={props.emptyLanes} theme={theme} /> : null}
      {compactActions ? (
        <>
          {props.filters ? <RoundButton icon="Filter" label={strings.filters} theme={theme} badge={props.filters.count} onPress={props.filters.onPress} size={roundButtonSize(scale)} iconSize={roundIconSize(scale)} testID="toolbar-filters" /> : null}
        </>
      ) : <>
      {Platform.OS === "web" && props.keyHints ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <KeyCap label={arrows ? "↓" : "J"} theme={theme} />
          <KeyCap label={arrows ? "↑" : "K"} theme={theme} />
          <KeyHint text={strings.keys.move} theme={theme} />
          <KeyCap label={arrows ? "←" : "H"} theme={theme} />
          <KeyCap label={arrows ? "→" : "L"} theme={theme} />
          <KeyHint text={strings.keys.lane} theme={theme} />
          <KeyCap label="↵" theme={theme} />
          <KeyHint text={strings.keys.open} theme={theme} />
          <KeyCap label={strings.keys.space} theme={theme} />
          <KeyHint text={strings.keys.preview} theme={theme} />
          <KeyCap label="/" theme={theme} />
          <KeyHint text={strings.keys.search} theme={theme} last />
        </View>
      ) : null}
      {props.filters ? (
        <>
          <LaneButtons board={board} emptyLanes={props.emptyLanes} theme={theme} />
          <RoundButton
            icon="Archive"
            label={strings.archivedLane.row}
            selected={board.showArchived}
            slashed={!board.showArchived}
            theme={theme}
            onPress={() => board.setShowArchived(!board.showArchived)}
            size={roundButtonSize(scale)} iconSize={roundIconSize(scale)}
            tip={`${board.showArchived ? strings.tips.hideArchived : strings.archivedLane.row} (⇧A)`}
            testID="toolbar-archived"
          />
          <RoundButton icon="Filter" label={strings.filters} theme={theme} badge={props.filters.count} onPress={props.filters.onPress} size={roundButtonSize(scale)} iconSize={roundIconSize(scale)} tip={strings.filters} testID="toolbar-filters" />
        </>
      ) : null}
      </>}
      <MoreActions board={board} theme={theme} items={moreItems} updateAvailable={updateAvailable && !!openSettings} quickOpen={props.quickOpen} />
      {!compactActions && props.sidebar ? <SidebarSwitch open={props.sidebar.open} sheet={!!props.sidebar.sheet} onToggle={props.sidebar.onToggle} theme={theme} label={props.sidebar.open ? strings.sidebar.hide : strings.sidebar.show} /> : null}
      </View>
    </View>
    {!inlineSearch && !searchFits ? <ToolbarSearchReveal visible={props.searchOpen}>
    <View testID="desktop-search-row" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: LANES.edge, paddingVertical: 8, borderBottomWidth: HAIRLINE, borderBottomColor: colors.border }}>
      {search}
      <RoundButton icon="X" quietOutline label={strings.closeMenu} theme={theme} onPress={() => props.onSearchOpenChange(false)} size={toolbarButtonSize(scale)} iconSize={actionIconSize(scale)} testID="desktop-search-close" />
    </View>
    </ToolbarSearchReveal> : null}
    </>
  );
}

/** Retain the input through exit, revealing width inline or height on its own row. */
function ToolbarSearchReveal(props: { visible: boolean; width?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const scale = useTasksFontScale();
  const [present, setPresent] = useState(props.visible);
  const progress = useRef(new Animated.Value(props.visible ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(props.visible ? 1 : 0);
      setPresent(props.visible);
      return;
    }
    if (props.visible) setPresent(true);
    let live = true;
    const animation = Animated.timing(progress, { toValue: props.visible ? 1 : 0, duration: 180, easing: MOTION.ease, useNativeDriver: false, isInteraction: false });
    animation.start(({ finished }) => {
      if (live && finished && !props.visible) setPresent(false);
    });
    return () => { live = false; animation.stop(); };
  }, [props.visible, reduced, progress]);
  if (!props.visible && (!present || reduced)) return null;
  const size = props.width ?? taskControlHeight(32, scale) + 16 + HAIRLINE;
  return <Animated.View
    testID="desktop-search-reveal"
    pointerEvents={props.visible ? "auto" : "none"}
    accessibilityElementsHidden={!props.visible}
    importantForAccessibility={props.visible ? "auto" : "no-hide-descendants"}
    aria-hidden={!props.visible || undefined}
    style={{
      flexShrink: 0,
      overflow: "hidden",
      zIndex: 11,
      [props.width === undefined ? "height" : "width"]: reduced ? size : progress.interpolate({ inputRange: [0, 1], outputRange: [0, size] }),
      opacity: reduced ? 1 : progress,
    }}
  >
    <View style={{ width: props.width ?? "100%", flexDirection: "row", alignItems: "center" }}>{props.children}</View>
  </Animated.View>;
}

function LaneButtons({ board, emptyLanes, theme }: { board: BoardController; emptyLanes: EmptyLanes; theme: PluginTheme }) {
  const scale = useTasksFontScale();
  const enabled = board.autoCollapseEmptyLanes;
  const label = board.strings.emptyLanes.auto;
  return (
    <>
      <RoundButton
        icon="Columns2" iconContent={<AutoCollapseMark enabled={enabled} color={theme.colors.foreground} size={actionIconSize(scale)} />}
        label={label} tip={label} selected={enabled} quietOutline theme={theme}
        size={toolbarButtonSize(scale)} testID="auto-collapse-empty-lanes"
        onPress={() => board.setAutoCollapseEmptyLanes(!enabled)}
      />
      <EmptyLanesButton emptyLanes={emptyLanes} strings={board.strings} theme={theme} />
    </>
  );
}

/** Folds the empty lanes to slim strips, or opens them again. */
function EmptyLanesButton({ emptyLanes, strings, theme }: { emptyLanes: EmptyLanes; strings: BoardController["strings"]; theme: PluginTheme }) {
  const label = emptyLanes.collapsed ? strings.emptyLanes.expand : strings.emptyLanes.collapse;
  const scale = useTasksFontScale();
  return (
    <RoundButton
      icon={emptyLanes.collapsed ? "UnfoldHorizontal" : "FoldHorizontal"}
      quietOutline
      label={label}
      selected={emptyLanes.collapsed}
      disabled={emptyLanes.disabled}
      theme={theme}
      onPress={emptyLanes.onToggle}
      size={toolbarButtonSize(scale)} iconSize={actionIconSize(scale)}
      tip={`${label} (E)`}
      testID="empty-lanes-toggle"
    />
  );
}

/** A round outlined button whose panel mark shows the sidebar state. */
function SidebarSwitch(props: { open: boolean; sheet: boolean; onToggle(): void; theme: PluginTheme; label: string }) {
  const colors = props.theme.colors;
  const scale = useTasksFontScale();
  const size = toolbarButtonSize(scale);
  const [hovered, setHovered] = useState(false);
  const press = usePressCue(hovered);
  const line = Platform.OS === "web" ? "transparent" : colors.border;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label} (])`}
      accessibilityState={{ selected: props.open }}
      {...tipProps(`${props.label} (])`)}
      onPress={press.guard(props.onToggle)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onTouchStart={press.onTouchStart}
      onTouchMove={press.onTouchMove}
      onTouchEnd={press.onTouchEnd}
      onTouchCancel={press.onTouchCancel}
      hitSlop={Platform.OS === "web" ? 0 : 4}
      testID="sidebar-switch"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: HAIRLINE,
        backgroundColor: hoverFill(colors.surface0, colors.foreground, hovered, press.pressed),
        borderColor: line,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <PanelMark open={props.open} side={props.sheet ? "bottom" : "right"} color={props.open ? colors.foreground : colors.foregroundMuted} />
    </Pressable>
  );
}

/**
 * A board-wide switch in the filter bar: the headers' round button at the
 * bar's size. Only the icon tells on from off, the outline stays the same:
 * the archived lane's Archive is struck through while the lane is hidden,
 * the subtasks switch between a network and a flat list.
 */
function BarSwitch(props: { icon: string; on: boolean; onPress(): void; label: string; hint: string; tip: string; theme: PluginTheme; slashed?: boolean; badge?: number; testID: string }) {
  const colors = props.theme.colors;
  const spaceKeys = useSwitchSpace(props.onPress);
  const scale = useTasksFontScale();
  const size = toolbarButtonSize(scale);
  const icon = actionIconSize(scale);
  const [hovered, setHovered] = useState(false);
  const press = usePressCue(hovered);
  const line = Platform.OS === "web" ? "transparent" : colors.border;
  const background = hoverFill(colors.surface0, colors.foreground, hovered, press.pressed);
  const iconColor = colors.foreground;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={props.label}
      accessibilityHint={props.hint}
      aria-checked={props.on}
      accessibilityState={{ checked: props.on }}
      {...tipProps(props.tip)}
      onPress={press.guard(props.onPress)}
      {...spaceKeys}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onTouchStart={press.onTouchStart}
      onTouchMove={press.onTouchMove}
      onTouchEnd={press.onTouchEnd}
      onTouchCancel={press.onTouchCancel}
      hitSlop={Platform.OS === "web" ? 0 : 4}
      testID={props.testID}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size / 2,
        borderWidth: HAIRLINE,
        backgroundColor: background,
        borderColor: line,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={props.icon} size={icon} color={iconColor} />
      {props.slashed ? <SlashMark size={icon} color={iconColor} gap={background} /> : null}
      <CornerBadge count={props.badge ?? 0} theme={props.theme} ringColor={background} style={{ bottom: -1, right: -1 }} testID={`${props.testID}-count`} />
    </Pressable>
  );
}

/**
 * Keep the original panel silhouette: a rounded frame with a solid block
 * while open and a thin bar while closed, on the edge the details come from.
 * Tighter corners and even insets keep all four states balanced.
 */
export function PanelMark(props: { open: boolean; side: "right" | "bottom"; color: string }) {
  const bottom = props.side === "bottom";
  return (
    <View
      testID="panel-mark"
      style={{
        width: 16,
        height: 13,
        borderWidth: 1.5,
        borderRadius: 2.5,
        borderColor: props.color,
        flexDirection: bottom ? "column" : "row",
        alignItems: "center",
        justifyContent: "flex-end",
        ...(bottom ? { paddingBottom: 1.5 } : { paddingRight: 1.5 }),
      }}
    >
      <View testID="panel-mark-fill" style={{ width: bottom ? 10 : props.open ? 3.5 : 1.5, height: bottom ? props.open ? 3 : 1.5 : 7, borderRadius: 0.75, backgroundColor: props.color }} />
    </View>
  );
}

function KeyCap({ label, theme }: { label: string; theme: PluginTheme }) {
  const scale = useTasksFontScale();
  return (
    <View style={{ minWidth: 16, height: taskControlHeight(16, scale), paddingHorizontal: 3, borderWidth: HAIRLINE, borderColor: theme.colors.border, borderRadius: 3, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontFamily: TASK_MONO, fontSize: F.sm, color: theme.colors.foregroundMuted }}>{label}</Text>
    </View>
  );
}

function KeyHint({ text, theme, last }: { text: string; theme: PluginTheme; last?: boolean }) {
  return <Text style={{ fontSize: F.sm, color: theme.colors.foregroundMuted, marginRight: last ? 0 : 6 }}>{text}</Text>;
}

/**
 * The narrowest the filters' group gets beside the done window and the sort:
 * about two filter buttons. Below it the done window and the sort wrap to a
 * line of their own, at its right end, rather than squeeze the filters into
 * one column whose buttons overlap the window.
 */
const FILTERS_MIN_WIDTH = 240;
const FILTER_BAR_PADDING = 16;
/** Applied filters whose own control on the bar already shows them on. */
const BAR_OWN_CONTROLS = new Set(["sub", "win"]);
/** A long sort ("Duration shortest first") ends in an ellipsis past this. */
const SORT_LABEL_MAX_WIDTH = 160;

export const DesktopFilterBar = memo(DesktopFilterBarView);

function DesktopFilterBarView(props: {
  board: BoardController;
  theme: PluginTheme;
  options: FilterOptions;
  menu: FilterMenu | null;
  setMenu(menu: FilterMenu | null): void;
  onMore(): void;
  /** The empty lanes' fold; the desktop bar keeps it beside the board's other switches. */
  emptyLanes?: EmptyLanes;
}) {
  const { board, theme, options, menu, setMenu } = props;
  const home = useHomeDirectory();
  const tablet = Platform.OS !== "web";
  const scale = useTasksFontScale();
  const window = useWindowDimensions();
  const colors = theme.colors;
  const strings = board.strings;
  const { params, setParams, defaults } = board;
  const resolved = resolveBoardParams(params, defaults);
  const count = (list: readonly unknown[]) => (list.length ? ` · ${list.length}` : "");
  const toggle = (menuId: FilterMenu) => setMenu(menu === menuId ? null : menuId);
  const shown = shownFilterOptions(options, board.showEmptyGroups);
  // With one configured host there is nothing to pick between: the filter hides.
  const hostFilter = board.hosts.options.length > 1;
  useRequestProjectIcons(iconlessProjects(menu === "project" ? shown.projects.map((project) => project.group) : menu === "workspace" ? shown.workspaceGroups : []), board.tasks.requestProjectIcon);
  const words = {
    project: strings.project + count(shown.projects.filter((project) => project.on)),
    workspace: strings.workspace + count(params.workspaceIds),
    agent: strings.agent + count(params.providers),
    host: strings.host + count(params.hosts),
    label: strings.labels + count(canonicalizeLabels(params.labels)),
    sort: params.sort ? sortLabel(params.sort, strings) : strings.sort,
    laneWidth: strings.laneWidth.names[board.laneWidth],
  };
  // Every word the buttons drop when icon-only: the toggles' only while they show.
  const fit = useLabelFit([
    words.agent,
    words.label,
    words.project,
    words.workspace,
    { text: words.sort, maxWidth: SORT_LABEL_MAX_WIDTH },
    // Last, so the others keep their measured places while the host filter comes and goes.
    ...(hostFilter ? [words.host] : []),
  ], !tablet, strings.laneWidth.label);
  const compact = tablet || fit.compact;
  useEffect(() => {
    if (fit.inlineLaneWidth && menu === "laneWidth") setMenu(null);
  }, [fit.inlineLaneWidth, menu, setMenu]);
  // The host menu's button leaves with the last other host: its open menu, and the backdrop that closes it, go too.
  useEffect(() => {
    if (!hostFilter && menu === "host") setMenu(null);
  }, [hostFilter, menu, setMenu]);
  // An icon-only button's tip leads with the words it dropped: its picks, the sort, the width.
  const tip = (dropped: string, what: string) => (compact ? `${dropped}\n${what}` : what);
  const archivedSwitch = (
    <BarSwitch
      icon="Archive"
      on={board.showArchived}
      slashed={!board.showArchived}
      onPress={() => board.setShowArchived(!board.showArchived)}
      label={strings.archivedLane.row}
      hint={strings.archivedLane.hint}
      tip={`${board.showArchived ? strings.tips.hideArchived : strings.archivedLane.row} (⇧A)`}
      theme={theme}
      testID="archived-lane-toggle"
    />
  );
  const filterFooter = (field: "hosts" | "providers" | "labels" | "workspaceIds"): MenuItem[] => {
    const pickedCount = field === "labels" ? canonicalizeLabels(params.labels).length : params[field].length;
    const reset: MenuItem = {
      key: "reset", label: strings.reset, keepOpen: true, disabled: pickedCount === 0,
      onSelect: () => setParams((p) => ({ ...p, [field]: [] })),
    };
    if (field === "hosts") return [reset];
    return [{
      key: "empty-groups", label: strings.emptyGroups.row, icon: emptyGroupsIcon(board.showEmptyGroups),
      accessibilityRole: "menuitemcheckbox", checked: board.showEmptyGroups, keepOpen: true,
      onSelect: () => board.setShowEmptyGroups(!board.showEmptyGroups),
    }, reset];
  };
  const subtasksSwitch = (
    <BarSwitch
      icon={resolved.filters.hideSubtasks ? "ListTree" : "Network"}
      on={!resolved.filters.hideSubtasks}
      badge={board.hiddenSubtasks}
      onPress={() => setParams((p) => ({ ...p, hideSubtasks: !(p.hideSubtasks ?? defaults.hideSubtasks) }))}
      label={strings.showSubtasks}
      hint={strings.showSubtasksHint}
      tip={`${resolved.filters.hideSubtasks ? strings.showSubtasks : strings.tips.hideSubtasks} (⇧S)`}
      theme={theme}
      testID="subtasks-toggle"
    />
  );
  return (
    <View
      testID="filter-bar"
      // Empty toolbar space must reach the board's menu-dismiss backdrop on native.
      pointerEvents="box-none"
      onLayout={tablet ? undefined : fit.box("bar")}
      style={{
        minHeight: 44,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "flex-start",
        gap: TOOLBAR_GAP,
        paddingLeft: LANES.edge,
        paddingRight: FILTER_BAR_PADDING,
        paddingVertical: 8,
        zIndex: 10,
      }}
    >
      {/* The filter controls keep the first row's left end; the done window
          and the sort keep the right end while the filters have
          FILTERS_MIN_WIDTH beside them, and wrap below them, still at the
          right, when they do not. */}
      <View pointerEvents="box-none" onLayout={fit.box("filters")} style={{ flex: 1, minWidth: tablet ? (hostFilter ? 5 : 4) * toolbarButtonSize(scale) + (hostFilter ? 4 : 3) * TOOLBAR_GAP : FILTERS_MIN_WIDTH, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: TOOLBAR_GAP, zIndex: menu && menu !== "sort" ? 2 : 1 }}>
        {/* The buttons hold one line: once their words would wrap them, they draw their icons alone. */}
        <View testID="filter-bar-controls" pointerEvents="box-none" onLayout={fit.box("controls")} style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: TOOLBAR_GAP, zIndex: 1 }}>
          {hostFilter ? (
            <MenuButton icon={FILTER_ICONS.host} label={words.host} compact={compact} tip={tip(words.host, strings.tips.host)} open={menu === "host"} onPress={() => toggle("host")} theme={theme} testID="filter-bar-host">
              <CascadeMenu
                sections={hostMenuSections(shown.hosts ?? [], theme, strings, (id) => setParams((p) => ({ ...p, hosts: toggleItem(p.hosts, id) })))}
                footer={filterFooter("hosts")}
                theme={theme}
                width={menuWidth(240, scale, window.width - MENU_EDGE * 2)}
                top={toolbarButtonSize(scale) + 6}
                align="left"
                onClose={() => setMenu(null)}
              />
            </MenuButton>
          ) : null}
          <MenuButton icon={FILTER_ICONS.agent} label={words.agent} compact={compact} tip={tip(words.agent, strings.tips.agent)} open={menu === "agent"} onPress={() => toggle("agent")} theme={theme}>
            <CascadeMenu
              sections={agentMenuSections(shown, theme, strings, (id) => setParams((p) => ({ ...p, providers: toggleItem(p.providers, id) })))}
              footer={filterFooter("providers")}
              theme={theme}
              width={menuWidth(240, scale, window.width - MENU_EDGE * 2)}
              top={toolbarButtonSize(scale) + 6}
              align="left"
              onClose={() => setMenu(null)}
            />
          </MenuButton>
          <MenuButton icon={FILTER_ICONS.label} label={words.label} compact={compact} tip={tip(words.label, strings.tips.labels)} open={menu === "label"} onPress={() => toggle("label")} theme={theme}>
            <CascadeMenu
              sections={labelMenuSections(shown, theme, strings, (id) => setParams((p) => ({ ...p, labels: toggleLabelItem(p.labels, id) })))}
              footer={filterFooter("labels")}
              theme={theme}
              width={menuWidth(200, scale, window.width - MENU_EDGE * 2)}
              top={toolbarButtonSize(scale) + 6}
              align="left"
              onClose={() => setMenu(null)}
            />
          </MenuButton>
          <MenuButton icon={FILTER_ICONS.project} label={words.project} compact={compact} tip={tip(words.project, strings.tips.project)} open={menu === "project"} onPress={() => toggle("project")} theme={theme}>
            <CascadeMenu
              sections={projectMenuSections(shown, strings, board.hostId, (project) => setParams((p) => toggleProject(p, project)), home)}
              footer={filterFooter("workspaceIds")}
              theme={theme}
              width={menuWidth(PROJECT_MENU_WIDTH, scale, window.width - MENU_EDGE * 2)}
              top={toolbarButtonSize(scale) + 6}
              align="left"
              search={strings.menuSearch}
              onClose={() => setMenu(null)}
            />
          </MenuButton>
          <MenuButton icon={FILTER_ICONS.workspace} label={words.workspace} compact={compact} tip={tip(words.workspace, strings.tips.workspace)} open={menu === "workspace"} onPress={() => toggle("workspace")} theme={theme}>
            <CascadeMenu
              sections={workspaceMenuSections(shown, theme, strings, board.hostId, (id) => setParams((p) => ({ ...p, workspaceIds: toggleItem(p.workspaceIds, id) })))}
              footer={filterFooter("workspaceIds")}
              theme={theme}
              width={menuWidth(260, scale, window.width - MENU_EDGE * 2)}
              top={toolbarButtonSize(scale) + 6}
              align="left"
              search={strings.menuSearch}
              onClose={() => setMenu(null)}
            />
          </MenuButton>
        </View>
      </View>
      <View testID="filter-bar-end" pointerEvents="box-none" onLayout={fit.box("end")} style={{ flexShrink: tablet ? 0 : 1, maxWidth: "100%", marginLeft: "auto", height: toolbarButtonSize(scale), flexDirection: "row", alignItems: "center", gap: TOOLBAR_GAP, zIndex: menu === "sort" || menu === "laneWidth" ? 2 : 1 }}>
        {tablet ? null : (
          <>
            {props.emptyLanes ? <LaneButtons board={board} emptyLanes={props.emptyLanes} theme={theme} /> : null}
            {subtasksSwitch}
            {archivedSwitch}
            {compact ? null : <Divider theme={theme} testID="board-switches-divider" />}
            <View testID="lane-width-control" pointerEvents="box-none" onLayout={fit.measureLaneControl} style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: TOOLBAR_GAP, zIndex: menu === "laneWidth" ? 1 : 0 }}>
              {fit.inlineLaneWidth ? (
                <>
                  <Text testID="lane-width-label" numberOfLines={1} style={{ fontSize: toolbarFontSize(), color: colors.foregroundMuted }}>{strings.laneWidth.label}</Text>
                  <Segments
                    items={LANE_WIDTHS}
                    label={(width) => strings.laneWidth.names[width]}
                    mark={(width, selected) => <LaneWidthMark laneWidth={width} size={laneWidthIconSize(scale)} color={selected ? colors.foreground : colors.foregroundMuted} />}
                    value={board.laneWidth}
                    onChange={board.setLaneWidth}
                    theme={theme}
                    tip={strings.laneWidth.title}
                    testID="toolbar-lane-width"
                  />
                </>
              ) : (
                <MenuButton
                  icon={<LaneWidthMark laneWidth={board.laneWidth} size={Platform.OS === "web" ? roundIconSize(scale) : laneWidthIconSize(scale)} color={colors.foreground} />}
                  label={words.laneWidth}
                  compact
                  accessibilityLabel={strings.laneWidth.button(words.laneWidth)}
                  tip={strings.laneWidth.button(words.laneWidth)}
                  open={menu === "laneWidth"}
                  onPress={() => toggle("laneWidth")}
                  theme={theme}
                >
                  <CascadeMenu
                    sections={laneWidthMenuSections(board.laneWidth, theme, strings, board.setLaneWidth)}
                    theme={theme}
                    width={menuWidth(180, scale, window.width - MENU_EDGE * 2)}
                    top={toolbarButtonSize(scale) + 6}
                    align="left"
                    onClose={() => setMenu(null)}
                    testID="lane-width-menu"
                  />
                </MenuButton>
              )}
              {fit.laneWidthMeasure}
            </View>
            {compact ? null : <Divider theme={theme} testID="lane-width-divider" />}
            <Text numberOfLines={1} style={{ fontSize: toolbarFontSize(), color: colors.foregroundMuted }}>{strings.timeRange}</Text>
            <WindowSegments
              value={resolved.doneWindow}
              onChange={(doneWindow) => setParams((p) => ({ ...p, doneWindow }))}
              theme={theme}
              strings={strings}
              tip={strings.tips.doneWindow}
              marks
            />
            {compact ? null : <Divider theme={theme} testID="done-window-divider" />}
          </>
        )}
        {tablet ? subtasksSwitch : null}
        <MenuButton
          icon="ArrowUpDown"
          label={words.sort}
          compact={tablet || compact}
          labelMaxWidth={tablet ? undefined : SORT_LABEL_MAX_WIDTH}
          tip={tablet ? `${words.sort}\n${strings.tips.sort}` : tip(words.sort, strings.tips.sort)}
          open={menu === "sort"}
          onPress={() => toggle("sort")}
          theme={theme}
        >
          <CascadeMenu
            sections={sortMenuSections(params.sort, strings, (sort) => setParams((p) => ({ ...p, sort })))}
            theme={theme}
            width={menuWidth(220, scale, window.width - MENU_EDGE * 2)}
            submenuWidth={menuWidth(190, scale, window.width - MENU_EDGE * 2)}
            top={toolbarButtonSize(scale) + 6}
            align="right"
            onClose={() => setMenu(null)}
            testID="sort-menu"
          />
        </MenuButton>
        {tablet ? (
          <>
            {Platform.OS === "ios" ? null : archivedSwitch}
            <RoundButton icon="SlidersHorizontal" label={strings.filters} theme={theme} badge={activeFilterCount(params, defaults)} onPress={props.onMore} size={roundButtonSize(scale)} iconSize={roundIconSize(scale)} tip={strings.filters} testID="filter-bar-more" />
          </>
        ) : null}
      </View>
      {fit.layer}
    </View>
  );
}

/** A word an icon-only button dropped, and the width its button caps it at. */
type DroppedWord = string | { text: string; maxWidth?: number };

/**
 * Measures the bar before folding lane choices, then filter labels. Hidden
 * measurements let each return only once it fits with room to spare.
 */
function useLabelFit(dropped: readonly DroppedWord[], enabled: boolean, laneWidthLabel: string) {
  const scale = useTasksFontScale();
  const [layout, setLayout] = useState<BarLayout>({ compact: false, inlineLaneWidth: false });
  const { compact, inlineLaneWidth } = layout;
  // Each box notes the mode it was laid out in: a decision waits for the buttons and the end to lay out in the current one.
  const boxes = useRef<Partial<Record<keyof BarBoxes, Box & BarLayout>>>({});
  const widths = useRef<number[]>([]);
  const laneControl = useRef<{ inlineLaneWidth: boolean; width: number } | null>(null);
  const laneMeasure = useRef<{ key: string; width: number } | null>(null);
  const measureKey = `${scale}|${laneWidthLabel}`;
  const latest = useRef({ layout, count: dropped.length });
  latest.current = { layout, count: dropped.length };
  const decide = () => {
    if (!enabled) return;
    const { bar, filters, end, controls } = boxes.current;
    const now = latest.current.layout;
    if (!filters || !end || !controls || end.compact !== now.compact || controls.compact !== now.compact || end.inlineLaneWidth !== now.inlineLaneWidth) return;
    // Restoring the labels also restores the end group's three dividers and their gaps.
    let labels: number | null = 3 * (HAIRLINE + 2 * DIVIDER_MARGIN + TOOLBAR_GAP);
    for (let index = 0; index < latest.current.count; index++) {
      const width = widths.current[index];
      if (width === undefined) {
        labels = null;
        break;
      }
      const labeledWidth = width + MENU_ICON + MENU_CHEVRON + 2 * (MENU_PADDING + LABEL_GAP + HAIRLINE);
      labels += labeledWidth - roundButtonSize(scale);
    }
    const control = laneControl.current;
    const measured = laneMeasure.current;
    const extra = measured?.key === measureKey && control?.inlineLaneWidth === now.inlineLaneWidth
      ? measured.width - control.width : null;
    const next = nextBarLayout(now, { bar, filters, end, controls }, labels, extra);
    if (next.compact === now.compact && next.inlineLaneWidth === now.inlineLaneWidth) return;
    // The words measured last time may have changed since: the layer lays them out afresh.
    if (next.compact !== now.compact) widths.current = [];
    latest.current.layout = next;
    setLayout(next);
  };
  const box = (key: keyof BarBoxes) => (event: LayoutChangeEvent) => {
    const { x, y, width } = event.nativeEvent.layout;
    boxes.current[key] = { x, y, width: key === "bar" ? width - LANES.edge - FILTER_BAR_PADDING - TOOLBAR_GAP : width, ...layout };
    decide();
  };
  const measureLaneControl = (event: LayoutChangeEvent) => {
    laneControl.current = { inlineLaneWidth, width: event.nativeEvent.layout.width };
    decide();
  };
  // Measure the heading and marked Segments together without mounting hidden radios.
  const laneWidthMeasure = enabled ? (
    <View
      key={measureKey}
      testID="lane-width-measure"
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => {
        laneMeasure.current = { key: measureKey, width: event.nativeEvent.layout.width };
        decide();
      }}
      style={{ position: "absolute", left: 0, top: 0, opacity: 0, flexDirection: "row", alignItems: "center", gap: TOOLBAR_GAP }}
    >
      <Text numberOfLines={1} style={{ fontSize: toolbarFontSize() }}>{laneWidthLabel}</Text>
      <View style={{ flexDirection: "row", padding: 2, borderWidth: HAIRLINE, borderColor: "transparent" }}>
        {LANE_WIDTHS.map((width) => (
          <View key={width} style={{ minWidth: toolbarButtonSize(scale) + 2, paddingHorizontal: 6, alignItems: "center" }}>
            <LaneWidthMark laneWidth={width} size={laneWidthIconSize(scale)} color="transparent" />
          </View>
        ))}
      </View>
    </View>
  ) : null;
  const layer = compact ? (
    <View
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="filter-bar-words"
      style={{ position: "absolute", left: 0, top: 0, opacity: 0, alignItems: "flex-start" }}
    >
      {dropped.map((word, index) => {
        const { text, maxWidth } = typeof word === "string" ? { text: word, maxWidth: undefined } : word;
        return (
          <Text
            key={index}
            numberOfLines={1}
            onLayout={(event) => {
              widths.current[index] = event.nativeEvent.layout.width;
              decide();
            }}
            style={{ maxWidth, fontSize: toolbarFontSize(), fontWeight: "500" }}
          >
            {text}
          </Text>
        );
      })}
    </View>
  ) : null;
  return { compact, inlineLaneWidth, box, layer, measureLaneControl, laneWidthMeasure };
}


/**
 * An applied filter: its kind, its value and an X that clears it. A
 * multi-select filter's kind is its unit's icon, as on its folded chip; a
 * label's is its own solid tag in its colour. The rest ("Title has", "Done")
 * keep the muted word.
 */
function Chip(props: { chip: ActiveChip; onClear(): void; clearLabel: string; theme: PluginTheme; onEdit?: { label: string; hint?: string; press(): void }; lead?: ReactNode; shrink?: boolean }) {
  const { chip, theme } = props;
  const colors = theme.colors;
  const scale = useTasksFontScale();
  const unit = chip.unit ?? chip.group;
  if (chip.key === "q") return (
    <View testID="search-query-chip" style={{ height: taskControlHeight(Platform.OS === "web" ? 24 : 36, scale), maxWidth: "100%", flexShrink: props.shrink === false ? 0 : 1, flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 9, paddingRight: 4 }}>
      <View pointerEvents="none" testID="search-query-chip-fill" style={{ position: "absolute", left: 0, right: 0, height: taskControlHeight(24, scale), borderRadius: taskControlHeight(12, scale), backgroundColor: taskTokens(theme).card.pillFill, borderWidth: HAIRLINE, borderColor: taskTokens(theme).card.pillBorder }} />
      {props.onEdit ? <HoverPressable hoverTheme={props.theme} accessibilityRole="button" accessibilityLabel={props.onEdit.label} accessibilityHint={props.onEdit.hint} onPress={props.onEdit.press} testID="search-query-edit" style={() => ({ minWidth: 0, flexShrink: 1, height: "100%", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 })}>
        {props.lead}
        <Text numberOfLines={1} style={{ fontSize: F.sm, color: colors.foregroundMuted, maxWidth: 220, flexShrink: 1 }}>{chip.value}</Text>
      </HoverPressable> : <Text numberOfLines={1} style={{ fontSize: F.sm, color: colors.foregroundMuted, maxWidth: 220, flexShrink: 1 }}>{chip.value}</Text>}
      <ClearButton label={props.clearLabel} onPress={props.onClear} theme={theme} touch={Platform.OS !== "web"} />
    </View>
  );
  return (
    <View style={{ height: toolbarButtonSize(scale), maxWidth: "100%", flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 10, paddingRight: 4, borderWidth: HAIRLINE, borderColor: colors.border, borderRadius: 6 }}>
      {unit ? (
        <View accessible accessibilityLabel={chip.kind}>
          {unit === "label" ? (
            // The chip has no fill: the hole shows the board under it.
            <TagMark size={14} color={chip.color ?? colors.foregroundMuted} hole={colors.surface0} />
          ) : (
            <Icon name={FILTER_ICONS[unit]} size={14} color={colors.foregroundMuted} />
          )}
        </View>
      ) : chip.kind ? (
        <Text numberOfLines={1} style={{ fontSize: toolbarFontSize(), color: colors.foregroundMuted }}>{chip.kind}</Text>
      ) : null}
      <Text numberOfLines={1} style={{ fontSize: toolbarFontSize(), color: colors.foreground, maxWidth: 220, flexShrink: 1 }}>
        {chip.value}
      </Text>
      <ClearButton label={props.clearLabel} onPress={props.onClear} theme={theme} />
    </View>
  );
}

/**
 * Several picks of one filter as one chip, "3 projects selected": a press
 * opens the menu that lists and removes them, the X clears them all.
 */
function GroupChip(props: { group: ChipGroup; open: boolean; onPress(): void; onClear(): void; clearLabel: string; theme: PluginTheme; children: ReactNode }) {
  const colors = props.theme.colors;
  const scale = useTasksFontScale();
  return (
    <View pointerEvents="box-none" style={{ zIndex: props.open ? 20 : 0, maxWidth: "100%", flexShrink: 1 }}>
      <View
        pointerEvents="box-none"
        style={{
          height: toolbarButtonSize(scale),
          maxWidth: "100%",
          flexDirection: "row",
          alignItems: "center",
          paddingRight: 4,
          borderWidth: HAIRLINE,
          borderColor: colors.border,
          borderRadius: 6,
          backgroundColor: props.open ? colors.surface1 : "transparent",
        }}
      >
        <HoverPressable hoverTheme={props.theme}
          accessibilityRole="button"
          accessibilityState={{ expanded: props.open }}
          accessibilityLabel={props.group.label}
          {...tipProps(props.open ? undefined : props.group.label)}
          onPress={props.onPress}
          testID={`chip-group-${props.group.kind}`}
          style={(hovered, pressed) => ({
            height: "100%",
            flexShrink: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingLeft: 10,
            paddingRight: 4,
            borderTopLeftRadius: 6,
            borderBottomLeftRadius: 6,
            backgroundColor: "transparent",
            ...liftStyle(() => taskTokens(props.theme), surfaceLift(hovered, pressed)),
          })}
        >
          {props.group.counts.map(({ unit, count }) => (
            <View key={unit} style={{ flexDirection: "row", alignItems: "center", gap: 4, marginRight: 4 }}>
              <Icon name={FILTER_ICONS[unit]} size={14} color={colors.foregroundMuted} />
              <Text style={{ fontSize: toolbarFontSize(), color: colors.foreground, fontVariant: ["tabular-nums"] }}>{count}</Text>
            </View>
          ))}
          <Icon name="ChevronDown" size={12} color={colors.foregroundMuted} />
        </HoverPressable>
        <ClearButton label={props.clearLabel} onPress={props.onClear} theme={props.theme} />
      </View>
      {props.open ? props.children : null}
    </View>
  );
}

function ClearButton(props: { label: string; onPress(): void; theme: PluginTheme; touch?: boolean }) {
  const colors = props.theme.colors;
  return (
    <HoverPressable hoverTheme={props.theme}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      {...tipProps(props.label)}
      onPress={props.onPress}
      hitSlop={props.touch ? { top: 8, bottom: 8, left: 4, right: 4 } : undefined}
      style={(hovered, pressed) => ({ width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "transparent", ...liftStyle(() => taskTokens(props.theme), surfaceLift(hovered, pressed)) })}
    >
      <Icon name="X" size={12} color={colors.foregroundMuted} />
    </HoverPressable>
  );
}

function ClearAllButton(props: { board: BoardController; theme: PluginTheme }) {
  const scale = useTasksFontScale();
  return (
    <HoverPressable hoverTheme={props.theme}
      accessibilityRole="button"
      onPress={() => props.board.setParams(clearedParams)}
      style={(hovered, pressed) => ({
        height: toolbarButtonSize(scale),
        paddingHorizontal: MENU_PADDING,
        justifyContent: "center",
        borderRadius: 6,
        borderWidth: HAIRLINE,
        backgroundColor: "transparent",
        ...liftStyle(() => taskTokens(props.theme), surfaceLift(hovered, pressed), { border: props.theme.colors.border }),
      })}
    >
      <Text numberOfLines={1} style={{ fontSize: toolbarFontSize(), color: props.theme.colors.foregroundMuted }}>{props.board.strings.clearAll}</Text>
    </HoverPressable>
  );
}

function Divider({ theme, testID }: { theme: PluginTheme; testID?: string }) {
  return <View testID={testID} style={{ width: HAIRLINE, height: 16, marginHorizontal: DIVIDER_MARGIN, backgroundColor: theme.colors.border }} />;
}


/**
 * A filter's menu button. Its intrinsic label width lets the bar switch to
 * icons before native labels truncate; desktop sorts retain `labelMaxWidth`.
 * `compact` drops it for the icon alone, which reads it out.
 */
function MenuButton(props: { icon: string | React.ReactElement; label: string; compact?: boolean; accessibilityLabel?: string; labelMaxWidth?: number; tip?: string; open: boolean; onPress(): void; theme: PluginTheme; children: ReactNode; testID?: string }) {
  const colors = props.theme.colors;
  const scale = useTasksFontScale();
  const iconOnly = !!props.compact;
  const size = iconOnly ? roundButtonSize(scale) : toolbarButtonSize(scale);
  return (
    <View pointerEvents="box-none" style={{ zIndex: props.open ? 20 : 0, maxWidth: Platform.OS === "web" ? "100%" : undefined, flexShrink: Platform.OS === "web" ? 1 : 0 }}>
      <HoverPressable hoverTheme={props.theme}
        testID={props.testID}
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? (props.compact ? props.label : undefined)}
        accessibilityState={{ expanded: props.open }}
        // An open menu covers where the tip would show.
        {...tipProps(props.open ? undefined : props.tip)}
        onPress={props.onPress}
        style={(hovered, pressed) => ({
          height: size,
          maxWidth: Platform.OS === "web" ? "100%" : undefined,
          width: iconOnly ? size : undefined,
          paddingHorizontal: iconOnly ? 0 : MENU_PADDING,
          justifyContent: "center",
          borderRadius: iconOnly ? size / 2 : 6,
          borderWidth: HAIRLINE,
          backgroundColor: props.open ? colors.surface1 : "transparent",
          ...liftStyle(() => taskTokens(props.theme), surfaceLift(hovered, pressed), { border: colors.border }),
          flexDirection: "row",
          alignItems: "center",
          gap: LABEL_GAP,
        })}
      >
        {typeof props.icon === "string" ? <Icon name={props.icon} size={iconOnly ? roundIconSize(scale) : MENU_ICON} color={iconOnly ? colors.foreground : colors.foregroundMuted} /> : props.icon}
        {props.compact ? null : (
          <Text numberOfLines={1} style={{ flexShrink: Platform.OS === "web" ? 1 : 0, maxWidth: props.labelMaxWidth, fontSize: toolbarFontSize(), fontWeight: "500", color: colors.foreground }}>{props.label}</Text>
        )}
        {iconOnly ? null : <Icon name="ChevronDown" size={MENU_CHEVRON} color={colors.foregroundMuted} />}
      </HoverPressable>
      {props.open ? props.children : null}
    </View>
  );
}


/** Each whitespace-separated search term can be removed independently. */
export function SearchQueryChip({ board, theme, onEdit, editHint, lead, scrollable = true }: { board: BoardController; theme: PluginTheme; onEdit?(): void; editHint?: string; lead?: ReactNode; scrollable?: boolean }) {
  const scale = useTasksFontScale();
  const words = board.params.query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const chips = words.map((word, index) => {
    const clear = (params: BoardController["params"]) => ({ ...params, query: params.query.trim().split(/\s+/).filter((_, position) => position !== index).join(" ") });
    return <Chip key={`${index}:${word}`} chip={{ key: "q", kind: board.strings.searchContains, value: `「${word}」`, clear }} onClear={() => board.setParams(clear)} clearLabel={`${board.strings.clear} ${word}`} theme={theme} lead={index === 0 ? lead : undefined} shrink={words.length === 1} onEdit={onEdit ? { label: `${board.strings.editSearch}: ${word}`, hint: editHint, press: onEdit } : undefined} />;
  });
  if (words.length === 1) return chips[0];
  const rowStyle = { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 };
  if (!scrollable) return <View testID="search-query-chips" style={rowStyle}>{chips}</View>;
  return <ScrollView testID="search-query-chips" horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ minWidth: 0, maxWidth: "100%", flexGrow: 0, flexShrink: 1, height: taskControlHeight(Platform.OS === "web" ? 24 : 36, scale) }} contentContainerStyle={rowStyle}>
    {chips}
  </ScrollView>;
}
