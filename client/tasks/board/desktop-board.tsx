import React, { createContext, memo, useCallback, useContext, useDeferredValue, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Animated, Dimensions, findNodeHandle, PanResponder, Platform, Pressable, ScrollView, View, type GestureResponderEvent, type FlatList as NativeFlatList, type TextInput as NativeTextInput } from "react-native";
import { FlatList, Icon, Modal } from "@getpaseo/plugin/client/ui";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { TaskText as Text, HOST_FONT as F, HOST_LINE, laneTitle, TasksTypography, TasksTypographyScale, useTasksFontScale, taskControlHeight } from "../typography";
import { StatusIcon, taskTokens, type CardCallbacks } from "../cards";
import { cardActions } from "../actions/card-actions";
import { taskOperationIssue } from "../availability";
import { LANE_ORDER, LANE_STATUS, hostKeyOf, isHistoryLane, openOnHost, readKey, searchMessageKey, searchMessageKeyOn, taskKey, type LaneId, type LaneModel, type TaskCard, type TaskHost } from "../model";

import { useReducedMotion } from "../../ui/use-reduced-motion";
import { holdHostGestures } from "../../ui/hold-host-gestures";
import { HAIRLINE, MOTION, PANEL_RADIUS, boardPalette, usesTouchBoardLayout } from "./board-style";
import { BoardReleaseNotice } from "./release-notice";
import { BoardEmptyState } from "./empty-state";
import { LANE_EMPTY_ICON } from "./strings";
import { LANE_SCROLLBAR_WIDTH, laneScrollProps, useLaneScrollbar } from "./lane-scrollbar";
import { followPointer, ResizeLine, resizeHandleProps, setResizing, useResizeLine } from "../../ui/resize-line";
import { surfaceLift } from "../cards/surface-lift";
import { BoardNoticeBanner, CardCell, HoverPressable, LaneFilterHint, LoadMoreRow, NewCardsDot, NewCardsPill, RaiseCell, RaisableCell, RaisedCellKey, RollingCount, SkeletonCard, VerticalLabel, laneHue, useBreathing, useFreshIds, useTap } from "./board-parts";
import { CollapsedArrivalMarker, createCollapsedArrivals, useCollapsedArrivals, type CollapsedArrivals } from "./collapsed-arrivals";
import { pillDirection, useSeenCards, useTrackNewCards, useUnseenCards } from "./new-cards";
import { useFlash } from "./breathing";
import { DesktopFilterBar, DesktopToolbar, KEY_HINTS_MIN_WIDTH, type EmptyLanes, type FilterMenu } from "./filter-bar";
import { TabletToolbar } from "./tablet-toolbar";
import { buildFilterOptions } from "./filter-options";
import { SWITCH_MS } from "../../ui/switch-track";
import { LANES, boardKeyReducer, clampFocus, boardLaneLayout, type BoardFocus, type LaneShape } from "./navigation";
import { BoardNavigationHandlers, hostOwnsNavigation, isBoardMoveKey, useBoardNavigationReady } from "./navigation-shortcuts";
import { menuChrome } from "../../ui/menu/menu-model";
import { DetailsSidebar } from "./details-sidebar";
import { selectedCard, selectionReady, useSelectionGone } from "./selected-card";
import { SidebarFileBleed } from "../../details/file-preview";
import { BoardTips, tipProps } from "../cards/card-hints";
import { isChatControl, isChatEditor } from "../cards/detail-chat";
import { LaneMotionLayer, LaneMotionProvider, scrollNode, useLaneCovered, useLaneMotion, useLaneTarget } from "./lane-motion";
import { laneChurn } from "./lane-motion-plan";
import { LaneSwap, useLaneSlide, useLaneWidth } from "./lane-resize";
import {
  NO_SELECTION,
  SHEET,
  SIDEBAR,
  TABLET_SIDEBAR,
  tabletSidebarWidth,
  clampWidth,
  escapeStep,
  readSidebarPreference,
  selectionReducer,
  sheetHeight,
  sidebarMode,
  sidebarWidth,
  writeSidebarPreference,
  type SheetDetent,
  type SidebarMode,
  type SidebarPreference,
} from "./sidebar-model";
import { BoardSheet, type BoardSheetHandle } from "./board-sheet";
import { useSidebarLane } from "./sidebar-lane";
import { activeFilterCount } from "./params";
import { useLaneCollapse } from "./lane-collapse";
import { FilterSheetBody } from "./filter-sheet";
import { sortsLoadedOnly } from "./sort";
import { findCard, type BoardController, type BoardLayoutHandlers } from "./use-board";
import { MENU_SHORTCUT, focusedTaskCard, focusedTaskCardId, focusTaskBoard, type MenuShortcutEvent } from "../../web";
import { KEY_OWNER_DATA } from "../../ui/key-owner";
import { tasksSettingsOpener } from "./enabled";
import { sidebarShadow, sidebarSurface } from "../../ui/tokens/sidebar-shadow";
import { TabletSidebarEdge } from "../../ui/tablet-sidebar-edge";
import { androidContentBottomPad, useSafeInsets } from "../../details/shell/safe-area";
import { TABLET_SHEET } from "../../ui/tokens/sheet";

const nativeDriver = Platform.OS !== "web";

/** The filter sheet's body inside the host's sheet, as the phone's: the body pads itself and bounds its own scroll. */
const FILTER_SHEET_BODY = { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 16, gap: 0, flex: 1, minHeight: 0 } as const;

const Separator = () => <View style={{ height: 12 }} />;

/**
 * 8 around the cards leaves room for the focus ring inside the list's clip.
 * On web the lane's scrollbar takes its own gutter at the right edge, as
 * Linear's does, so the cards keep only 4 to it.
 */
/** The sidebar column's side insets: its resize handle at the left, room for the scroll bar at the right. */
const COLUMN_PAD = { web: { left: 12, right: 16 }, native: { left: 14, right: 14 - SIDEBAR.gap } } as const;
const laneHeaderButtonStyle = () => ({
  width: 24, height: 24, borderRadius: 12,
  alignItems: "center" as const, justifyContent: "center" as const,
  backgroundColor: "transparent",
});
const LANE_PAD = Platform.OS === "web" ? { paddingLeft: 8, paddingRight: 4 } : { paddingHorizontal: 8 };
const SKELETON_PAD = Platform.OS === "web" ? { paddingLeft: 8, paddingRight: 4 + LANE_SCROLLBAR_WIDTH } : { paddingHorizontal: 8 };

/** True while the keyboard types into a text field. */
function isTyping(active: HTMLElement | null): boolean {
  return !!active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable);
}

/** The band an overlay scrollbar (macOS's, the board row's thin one) covers at a scroller's edge. */
const OVERLAY_SCROLLBAR = 16;

/**
 * True when a web press lands on the scrollbar of the element it targets, on
 * a side it scrolls: past its client box for a classic scrollbar (the
 * lanes'), within the edge band for an overlay one, which takes no room.
 */
/**
 * On web, a press on the board takes the keyboard for it, as a click in
 * Linear's board does: the host's own buttons (its sidebar switch, its
 * shortcuts) keep focus otherwise, and the board's keys (Esc, J/K) would go
 * nowhere. A press in a text field keeps that field's focus.
 */
function claimKeys(rootRef: RefObject<View | null>, clearFocus: () => void, activeId?: string): object {
  if (Platform.OS !== "web") return {};
  return {
    tabIndex: -1,
    role: "group",
    // Its keys are the board's while focus is in it: a details panel open in another pane yields them (`KEY_OWNER`).
    dataSet: { [KEY_OWNER_DATA]: "tasks-board" },
    "aria-activedescendant": activeId,
    // Tab or a pointer can hand focus to a card, a child action or another surface.
    // That DOM focus replaces the board's virtual focus, rather than drawing both.
    onFocus: (event: { target: unknown }) => {
      if (event.target !== rootRef.current) clearFocus();
    },
    onBlur: clearFocus,
    onPointerDown: (event: { target?: unknown }) => {
      if (typeof document === "undefined") return;
      const root = rootRef.current as unknown as HTMLElement | null;
      const target = event.target as HTMLElement | null;
      if (!root || isTyping(target)) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && root.contains(active)) return;
      focusTaskBoard(root);
    },
  };
}

function onScrollbar(target: unknown, pageX: number, pageY: number): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined" || !(target instanceof HTMLElement)) return false;
  const box = target.getBoundingClientRect();
  const x = pageX - window.scrollX - box.left - target.clientLeft;
  const y = pageY - window.scrollY - box.top - target.clientTop;
  const overlayX = target.offsetWidth - target.clientLeft * 2 <= target.clientWidth ? OVERLAY_SCROLLBAR : 0;
  const overlayY = target.offsetHeight - target.clientTop * 2 <= target.clientHeight ? OVERLAY_SCROLLBAR : 0;
  return (
    (target.scrollHeight > target.clientHeight && x >= target.clientWidth - overlayX) ||
    (target.scrollWidth > target.clientWidth && y >= target.clientHeight - overlayY)
  );
}

/**
 * The card menu's letter keys (`cardMenuSections`), which run on the focused
 * or selected card with no menu open. Enter stays the board's Open; H/J/K/L
 * move, so no card row takes them.
 */
const CARD_MENU_KEYS = new Set(["r", "t", "o", "b", "i", "c", "w", "p", "f", "s", "u", "m", "n", "a"]);

/** The desktop board (prototype 01): the bars, then four lanes (five with archived) that scroll sideways when they do not fit, and the details sidebar. */
export function DesktopBoard(props: {
  screen: PluginScreenProps;
  board: BoardController;
  rootRef: RefObject<View | null>;
  handlers: RefObject<BoardLayoutHandlers | null>;
}) {
  const { screen, rootRef } = props;
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The controls (toolbar, filter bar, filter panel) follow the board at once.
  // While the filter panel is open, the lanes, their motion and the sidebar
  // behind it take a change once its switch has slid: a switch that adds or
  // hides cards in every lane (the subtasks switch) held the knob for as long
  // as the new cards took to mount, or stalled it half way.
  const live = props.board;
  // The bars show a switch's new state in the frame it is pressed; the lanes
  // and the sidebar take it in a later render (`DEFER_LANES_MAX_MS`).
  const board = useDeferredWithin(useLaggedWhile(live, filtersOpen, FILTER_PANEL_LAG_MS), true, DEFER_LANES_MAX_MS);
  const scale = useTasksFontScale();
  const theme = screen.theme;
  const colors = theme.colors;
  const hostId = screen.host.id;
  const { lanes, tasks, strings, laneOrder } = board;
  useLaneScrollbar(theme);
  useResizeLine(theme.colors.foreground);

  const { collapsedState, setCollapsed, deadlines, finishWaiting } = useLaneCollapse(board);
  // A folded archived lane stays remembered while the lane is off, but takes no room.
  const collapsed = useMemo(() => collapsedState.filter((id) => laneOrder.includes(id)), [collapsedState, laneOrder]);
  const shapes = useMemo<LaneShape[]>(
    () => laneOrder.map((id) => ({ id, count: lanes[id].cards.length, collapsed: collapsed.includes(id) })),
    [lanes, collapsed, laneOrder],
  );
  const [focusState, setFocus] = useState<BoardFocus | null>(null);
  // Use displayed counts; loading history lanes are not known to be empty yet.
  const emptyLanes = laneOrder.filter((id) => tasks.ready && !lanes[id].loading && lanes[id].cards.length === 0);
  const emptyLanesCollapsed = emptyLanes.length > 0 && emptyLanes.every((id) => collapsed.includes(id));
  const emptyKey = emptyLanes.join();
  const toggleEmptyLanes = useCallback(() => {
    const empty = emptyKey ? (emptyKey.split(",") as LaneId[]) : [];
    if (empty.length === 0) return;
    setCollapsed((current) => empty.every((id) => current.includes(id))
      ? current.filter((id) => !empty.includes(id))
      : [...current, ...empty.filter((id) => !current.includes(id))]);
  }, [emptyKey, setCollapsed]);
  // Stable while nothing in it changes, so the memoized bars skip the board's own renders.
  const emptyLanesSwitch = useMemo<EmptyLanes>(
    () => ({ collapsed: emptyLanesCollapsed, disabled: emptyKey === "", onToggle: toggleEmptyLanes }),
    [emptyLanesCollapsed, emptyKey, toggleEmptyLanes],
  );
  const focus = clampFocus(focusState, shapes);
  const [menu, setMenu] = useState<FilterMenu | null>(null);

  const listRefs = useRef<Partial<Record<LaneId, NativeFlatList<TaskCard> | null>>>({});
  // One stable ref callback per lane, so a lane's list is not re-attached on every render.
  const publishList = useMemo(() => {
    const out = {} as Record<LaneId, (list: NativeFlatList<TaskCard> | null) => void>;
    // forEach, not for-of: Hermes shares one `id` across the closures of a for-of loop, so every lane's list landed under "done".
    LANE_ORDER.forEach((id) => {
      out[id] = (list) => {
        listRefs.current[id] = list;
      };
    });
    return out;
  }, []);
  // One stable fold switch per lane too, so a memoized lane is not drawn again for a new closure.
  const toggleLane = useMemo(() => {
    const out = {} as Record<LaneId, () => void>;
    LANE_ORDER.forEach((id) => {
      out[id] = () => setCollapsed((current) => (current.includes(id) ? current.filter((lane) => lane !== id) : [...current, id]));
    });
    return out;
  }, [setCollapsed]);
  const searchRef = useRef<NativeTextInput>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const rowRef = useRef<ScrollView | null>(null);

  // The sidebar: open and width as the user left them, inline on a wide
  // board. A narrow board has no room to keep it beside the lanes, so it
  // floats over their right side only on demand: a card clicked or tapped,
  // or the switch. A click or tap outside, Esc or the switch puts it away;
  // the remembered open state stays the wide board's. Selecting a card
  // also shows a closed sidebar for the moment, as a floating panel.
  const touch = usesTouchBoardLayout();
  const [preference, setPreferenceState] = useState<SidebarPreference>(readSidebarPreference);
  const setPreference = useCallback((update: (current: SidebarPreference) => SidebarPreference) => {
    setPreferenceState((current) => {
      const next = update(current);
      writeSidebarPreference(next, current);
      return next;
    });
  }, []);
  // The inline sidebar's width while its edge is dragged; the release keeps it as the preference.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [floatingDragWidth, setFloatingDragWidth] = useState<number | null>(null);
  // Why a floating panel is up for the moment: a card's click or tap (it goes with its card) or the switch.
  const [shown, setShown] = useState<"card" | "switch" | null>(null);
  const [selection, dispatch] = useReducer(selectionReducer, NO_SELECTION);
  const [boardWidth, setBoardWidth] = useState(0);
  const searchExpanded = searchOpen && boardWidth < 960 * Math.max(1, scale);
  const [boardHeight, setBoardHeight] = useState(0);
  const [detent, setDetent] = useState<SheetDetent>("half");
  const sheetRef = useRef<BoardSheetHandle>(null);
  const modeRef = useRef<SidebarMode | null>(null);
  const mode = boardWidth > 0 ? sidebarMode(boardWidth, modeRef.current) : modeRef.current ?? "inline";
  modeRef.current = boardWidth > 0 ? mode : modeRef.current;
  const narrow = mode !== "inline";
  const open = shown !== null || (!narrow && preference.open);
  const floating = open && (narrow || !preference.open);
  const inline = open && !floating;
  // Too narrow to float beside the lanes: the details rise from the bottom instead, and the lanes make room under them.
  const inSheet = floating && mode === "sheet";
  const [boardInsets, boardInsetProbe] = useSafeInsets("view");
  const boardArea = useRef<View>(null);
  const [boardTop, setBoardTop] = useState(0);
  const [bottomClearance, setBottomClearance] = useState(0);
  const hostBottomInset = Math.max(0, (props.screen as PluginScreenProps & { readonly safeAreaInsets?: { readonly bottom: number } }).safeAreaInsets?.bottom ?? 0);
  const safeBottom = Platform.OS === "ios" ? Math.max(hostBottomInset, boardInsets?.bottom ?? 0) : Math.max(hostBottomInset, androidContentBottomPad(0) - bottomClearance);
  const sheetBottom = touch ? TABLET_SHEET.bottomGap + safeBottom : 0;
  const sheetArea = Math.max(0, boardHeight - sheetBottom);
  const lastSheetFit = useRef<number>(SHEET.half);
  if (inSheet) {
    lastSheetFit.current = touch && boardHeight <= SHEET.shortArea && selection.id !== null ? SHEET.shortDetailFit : SHEET.half;
  }
  const halfHeight = sheetHeight(sheetArea, "half", lastSheetFit.current);
  const fullHeight = sheetHeight(sheetArea + boardTop, "full");
  const tabletFloating = touch && floating && !inSheet;
  useEffect(() => {
    if (!tabletFloating) setFloatingDragWidth(null);
  }, [tabletFloating]);
  // The lanes make room once the sheet has slid in and keep it until it has slid out: their render waits for the sheet to stand still.
  const [sheetShown, setSheetShown] = useState(false);
  const sheetRoom = mode === "sheet" && sheetShown ? Math.min(boardHeight, (detent === "full" ? fullHeight : halfHeight) + sheetBottom) : 0;
  // The lanes read it from here: a new room once the sheet is in, out or at another height drew every lane again (50-95 ms on an Android foldable).
  const [laneRoom] = useState(createLaneRoom);
  useLayoutEffect(() => laneRoom.set(sheetRoom), [laneRoom, sheetRoom]);
  const panelWidth = tabletFloating
    ? tabletSidebarWidth(boardWidth, floatingDragWidth ?? preference.floatingWidth)
    : sidebarWidth(boardWidth, dragWidth ?? preference.width, narrow || floating ? "floating" : "inline", touch);
  const lanesWidth = Math.max(0, boardWidth - (inline ? panelWidth + SIDEBAR.gap : 0));
  const laneSizing = touch ? "stable" : "fit";
  const laneWidth = boardLaneLayout(boardWidth, laneOrder, collapsed, board.laneWidth, lanesWidth, laneSizing).laneWidth;
  // What the user sized the lanes with: a change to it eases the lanes to their new widths.
  const sizing = `${collapsedState.filter((id) => id !== "archived").join()}|${board.laneWidth}`;
  const archivedSwitch = useArchivedSwitch(laneOrder, lanes.archived, laneWidth, board.visible);
  // An outgoing lane still occupies its slot until the complete panel has slid out.
  const layout = boardLaneLayout(boardWidth, archivedSwitch.drawn, collapsedState, board.laneWidth, lanesWidth, laneSizing);
  // A floating panel covers the lanes' right side: the row scrolls far enough for the last lane to come out from under it.
  const coverRoom = floating && !inSheet ? panelWidth + (tabletFloating ? 0 : SIDEBAR.gap) : 0;

  const toggleSidebar = useCallback(() => {
    if (shown) setShown(null);
    else if (narrow) setShown("switch");
    else setPreference((current) => ({ ...current, open: !current.open }));
  }, [shown, narrow, setPreference]);
  // A panel shown for the moment does not outlive the width it was shown at.
  useEffect(() => setShown(null), [mode]);
  // Reset the overview to half height once the sheet has slid out.
  const sheetGone = !inSheet && !sheetShown;
  useEffect(() => {
    if (sheetGone) setDetent("half");
  }, [sheetGone]);

  const scrollTo = useCallback((lane: LaneId, index: number, viewPosition = 0.3) => {
    const list = listRefs.current[lane];
    try {
      list?.scrollToIndex({ index, viewPosition, animated: true });
    } catch {
      // Not laid out yet; `onScrollToIndexFailed` retries.
    }
  }, []);
  const focusLane = focus?.lane ?? null;
  const focusIndex = focus?.index ?? -1;
  useEffect(() => {
    if (focusLane) scrollTo(focusLane, focusIndex);
  }, [focusLane, focusIndex, scrollTo]);

  // A panel a card showed goes once its card is closed.
  useEffect(() => {
    if (shown === "card" && selection.id === null) setShown(null);
  }, [shown, selection.id]);
  // A card that left the data (deleted, archived away, or its host reconnecting) leaves the sidebar to the overview.
  // Read from the live board: the lanes' deferred copy may not have the card yet, or still have it.
  const selectedGone = useSelectionGone(selectedCard(live, selection), selection, selectionReady(live.tasks, selection));
  useEffect(() => {
    if (selectedGone) dispatch({ type: "clear" });
  }, [selectedGone]);

  const floatWidth = touch ? tabletSidebarWidth(boardWidth, preference.floatingWidth) : sidebarWidth(boardWidth, preference.width, "floating");
  const latest = useRef({ board, live, emptyLanesSwitch, focus, shapes, menu, searchExpanded, selection, floating, open, narrow, preferred: preference.open, toggleSidebar, boardWidth, lanesWidth, inSheet, floatWidth, laneWidth: layout.laneWidth, collapsed });
  const rendered = { board, live, emptyLanesSwitch, focus, shapes, menu, searchExpanded, selection, floating, open, narrow, preferred: preference.open, toggleSidebar, boardWidth, lanesWidth, inSheet, floatWidth, laneWidth: layout.laneWidth, collapsed };
  latest.current = rendered;
  // What the keys act on: the lanes, focus ring and selection on screen (the
  // last commit). A deferred render may already hold the next lanes, where the
  // focused row is another host's task under the same id, before it commits.
  const onScreen = useRef(rendered);
  useInsertionEffect(() => { onScreen.current = rendered; });
  const sheetMode = mode === "sheet";
  const sheetModeRef = useRef(sheetMode);
  sheetModeRef.current = sheetMode;
  // Built only where they show: the wide filter bar, or the panel while open.
  const optionsShown = !(touch || sheetMode) || filtersOpen;
  const options = useMemo(() => (optionsShown ? buildFilterOptions(live.tasks, live.params, live.hosts.options) : null), [optionsShown, live.tasks, live.params, live.hosts.options]);
  const rowScrollX = useRef(0);
  // The lanes the row shows now: one out of view waits to draw its cards (`DesktopLane`'s `inView`).
  const viewWidth = lanesWidth - coverRoom;
  const lanesInViewRef = useRef({ order: laneOrder, collapsed, laneWidth: layout.laneWidth, viewWidth });
  lanesInViewRef.current = { order: laneOrder, collapsed, laneWidth: layout.laneWidth, viewWidth };
  const [scrolledInView, setInView] = useState("");
  const inView = boardWidth > 0 ? lanesInView(laneOrder, collapsed, layout.laneWidth, rowScrollX.current, viewWidth) : scrolledInView;

  // What the inline sidebar's width changes in the lanes: whether the row
  // scrolls and which lanes it shows. Lane widths follow the board's width,
  // not the sidebar's (`boardLaneLayout`).
  const dragViewRef = useRef<(width: number) => string>(() => "");
  dragViewRef.current = (width: number) => {
    if (floating) return lanesInView(laneOrder, collapsed, layout.laneWidth, rowScrollX.current, lanesWidth - sidebarWidth(boardWidth, width, "floating", touch) - SIDEBAR.gap);
    const viewport = Math.max(0, boardWidth - sidebarWidth(boardWidth, width, "inline", touch) - SIDEBAR.gap);
    const lanes = boardLaneLayout(boardWidth, archivedSwitch.drawn, collapsedState, board.laneWidth, viewport, laneSizing);
    return `${lanes.scroll}${lanesInView(laneOrder, collapsed, lanes.laneWidth, rowScrollX.current, viewport)}`;
  };
  // The same for the tablet's floating panel, which covers the lanes' right side.
  const floatingViewRef = useRef<(width: number) => string>(() => "");
  floatingViewRef.current = (width: number) => lanesInView(laneOrder, collapsed, layout.laneWidth, rowScrollX.current, lanesWidth - tabletSidebarWidth(boardWidth, width));
  const floatingView = useRef<string | null>(null);
  // The panel draws a dragged width itself (`FloatingSidebar`); the board takes it only when another lane comes into view.
  const dragFloating = useCallback((width: number | null) => {
    if (width === null) {
      floatingView.current = null;
      setFloatingDragWidth(null);
      return;
    }
    const view = floatingViewRef.current(width);
    if (view === floatingView.current) return;
    floatingView.current = view;
    setFloatingDragWidth(width);
  }, []);
  const fitInline = useCallback((width: number) => sidebarWidth(latest.current.boardWidth, width, "inline", touch), [touch]);
  const fitFloating = useCallback((width: number) => sidebarWidth(latest.current.boardWidth, width, "floating", touch), [touch]);
  // The view the board last drew for the dragged width.
  const dragView = useRef<string | null>(null);
  // `drawn`: the column already took the width on the page. The board then
  // draws again only when the lanes' view changes, not on every frame.
  const dragSidebar = useCallback((width: number | null, drawn: boolean) => {
    if (width === null) {
      dragView.current = null;
      setDragWidth(null);
      return;
    }
    const view = dragViewRef.current(width);
    if (drawn && view === dragView.current) return;
    dragView.current = view;
    setDragWidth(width);
  }, []);
  const highlightedLane = board.highlighted ? findCard(lanes, board.highlighted.id, board.highlighted.host, board.highlighted.subagentParentId)?.lane ?? null : null;

  // A floating panel lands on the lanes' right side, where the card just
  // clicked may sit: the row scrolls that card's lane out from under it. A
  // sheet covers no lane's side (`cover` 0), but a lane clicked at the
  // board's edge still comes into view whole.
  // `laneWidth` is the lanes' width once a lane about to open has opened. True when the row scrolls.
  const uncover = useCallback((lane: LaneId, cover: number, laneWidth = latest.current.laneWidth) => {
    const now = latest.current;
    const order = now.board.laneOrder;
    const index = order.indexOf(lane);
    const left = LANES.edge + order.slice(0, index).reduce((sum, id) => sum + (now.collapsed.includes(id) ? LANES.collapsed : laneWidth) + LANES.gap, 0);
    const right = left + laneWidth;
    const visible = now.boardWidth - cover;
    const x = rowScrollX.current;
    if (right - x <= visible && left - LANES.edge >= x) return false;
    const target = Math.max(0, Math.min(left - LANES.edge, right - visible));
    // After the render that gives the row its room to scroll under the panel.
    setTimeout(() => rowRef.current?.scrollTo({ x: target, animated: true }), 50);
    return true;
  }, []);

  // A stat in the sidebar: its lane opens if folded, scrolls into view if it
  // is not all in view (beside the inline sidebar, or out from under a
  // floating one), then its background flashes.
  const [flash, setFlash] = useState<LaneFlash | null>(null);
  const showLane = useCallback(
    (lane: LaneId) => {
      const now = latest.current;
      const folded = now.collapsed.includes(lane);
      if (folded) setCollapsed((current) => current.filter((id) => id !== lane));
      const laneWidth = folded ? boardLaneLayout(now.boardWidth, now.board.laneOrder, now.collapsed.filter((id) => id !== lane), now.board.laneWidth, now.lanesWidth, laneSizing).laneWidth : now.laneWidth;
      const cover = now.inSheet ? LANES.edge : now.floating ? now.floatWidth + (touch ? SIDEBAR.gap : 2 * SIDEBAR.gap) : now.boardWidth - now.lanesWidth;
      const scrolled = uncover(lane, cover, laneWidth);
      setFlash((was) => ({ lane, key: (was?.key ?? 0) + 1, delay: scrolled ? LANE_FLASH.afterScrollMs : 0 }));
    },
    [setCollapsed, uncover, laneSizing],
  );

  useSidebarLane(hostId, board.visible && boardWidth > 0, laneOrder, showLane, () => {
    setFlash((was) => ({ lane: null, inView, key: (was?.key ?? 0) + 1, delay: 0 }));
  });

  const flashFor = (id: LaneId) => {
    if (!flash) return null;
    const active = flash.lane === null ? flash.inView.includes(`|${id}|`) : flash.lane === id;
    return active ? flash : null;
  };

  // `via`: the host of the card that asked; none for the board's own. Another host's or parent's same-id card is not the one asked for.
  const reveal = useCallback(
    (agentId: string, via?: TaskHost, subagentParentId?: string | null) => {
      const { board: current } = latest.current;
      const host = hostKeyOf({ host: via });
      const location = findCard(current.lanes, agentId, host, subagentParentId);
      if (!location) {
        if (current.cardOn(agentId, host, subagentParentId)) current.toastMessage(current.strings.hiddenByFilters);
        else if (via) current.tasks.resolveParent(agentId, via);
        else current.tasks.resolveParent(agentId);
        return;
      }
      const wasCollapsed = latest.current.collapsed.includes(location.lane);
      if (wasCollapsed) setCollapsed((lanesNow) => lanesNow.filter((id) => id !== location.lane));
      // Scrolled to where the task is by then, on its host and subagent scope: another task may have taken its id meanwhile.
      setTimeout(() => {
        const now = findCard(latest.current.board.lanes, agentId, host, subagentParentId);
        if (now) scrollTo(now.lane, now.index);
      }, wasCollapsed ? 50 : 0);
      current.highlight(agentId, host, subagentParentId);
    },
    [setCollapsed, scrollTo],
  );

  props.handlers.current = {
    reveal,
    // A long press on a compact or touch card: the same as a click.
    details(card, preview, parent) {
      showCard(card, preview, parent);
    },
  };

  // A click, tap or keyboard preview puts a card in the sidebar.
  // Selecting a card brings a put-away sidebar up for the moment.
  const showCard = useCallback(
    (card: TaskCard, preview = false, parent?: string) => {
      if (!preview) setFocus(null);
      const subParent = card.subagent ? card.parent?.id ?? "" : null;
      dispatch({ type: "click", id: card.id, host: hostKeyOf(card), parent, subagentParentId: subParent });
      const now = latest.current;
      if (!now.open) setShown("card");
      if (!now.narrow && now.preferred) return;
      if (sheetModeRef.current) {
        if (touch && !now.open) setDetent("full");
        // The sheet covers the lanes' lower part: the card's list brings it to the top, above the sheet.
        const location = findCard(now.board.lanes, card.id, hostKeyOf(card), subParent);
        if (location) setTimeout(() => scrollTo(location.lane, location.index, 0.05), 80);
        uncover(card.lane, LANES.edge);
      } else {
        uncover(card.lane, now.floatWidth + (touch ? SIDEBAR.gap : 2 * SIDEBAR.gap));
      }
    },
    [touch, uncover, scrollTo],
  );
  const callbacks = useMemo<CardCallbacks>(() => ({ ...board.callbacks, onSelect: showCard }), [board.callbacks, showCard]);

  // A click or tap on the lanes that no card, button or list takes: the lanes'
  // gaps, a lane's empty space, its header. It lets go of the selected card
  // and the keyboard's. A drag (a scroll) moves too far to count, and a press
  // on a scrollbar, which Chromium sends to the list as well, does not count.
  //
  // On iOS and Android a responder above the lanes' scroll views held their
  // drags back (a drag from a lane's header did not scroll the row): there
  // each lane's header and the space under its cards take the tap instead,
  // inside the scroll views, as a card does.
  const letGo = useCallback(() => {
    focusTaskBoard(rootRef.current);
    dispatch({ type: "clear" });
    setFocus(null);
    if (latest.current.floating) setShown(null);
  }, [rootRef]);
  const blankDown = useRef<{ x: number; y: number } | null>(null);
  const blankPress = {
    onStartShouldSetResponder: () => true,
    onResponderGrant: (event: { nativeEvent: { pageX: number; pageY: number; target?: unknown } }) => {
      const { pageX, pageY, target } = event.nativeEvent;
      blankDown.current = onScrollbar(target, pageX, pageY) ? null : { x: pageX, y: pageY };
    },
    onResponderRelease: (event: { nativeEvent: { pageX: number; pageY: number } }) => {
      const down = blankDown.current;
      blankDown.current = null;
      if (!down || Math.abs(event.nativeEvent.pageX - down.x) > 6 || Math.abs(event.nativeEvent.pageY - down.y) > 6) return;
      letGo();
    },
    onResponderTerminate: () => {
      blankDown.current = null;
    },
  };

  const navigationReady = useBoardNavigationReady();
  const keyTarget = useCallback(() => {
    const root = rootRef.current as unknown as HTMLElement | null;
    const active = document.activeElement as HTMLElement | null;
    if (root?.querySelector?.('[data-testid="task-card-menu"]')) return;
    if (active && active !== document.body && root && !root.contains(active)) return;
    if (isTyping(active) || isChatControl(active)) return;
    const now = onScreen.current;
    const domCard = focusedTaskCard(root);
    // The card in focus, on its host and subagent scope: once another task holds its id, the keys act on nothing.
    const keyFocus = domCard ? findCard(now.board.lanes, domCard.id, domCard.host, domCard.subagentParentId) : now.focus;
    if (domCard && !keyFocus) return;
    return { root, active, now, domCardId: domCard?.id, keyFocus };
  }, [rootRef]);

  const navigate = useCallback((key: string, target: NonNullable<ReturnType<typeof keyTarget>>) => {
    const { root, now, keyFocus } = target;
    const origin = keyFocus ?? (now.selection.id ? findCard(now.board.lanes, now.selection.id, now.selection.host ?? null, now.selection.subagentParentId ?? null) : null);
    const result = boardKeyReducer(origin, key, now.shapes);
    if (!result.handled) return false;
    if (result.focus && result.effect !== "search") focusTaskBoard(root);
    setFocus(result.focus);
    if (now.open && now.selection.id && result.focus && result.effect === null && ["j", "k", "h", "l", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(key)) {
      const card = now.board.lanes[result.focus.lane].cards[result.focus.index];
      if (card) dispatch({ type: "click", id: card.id, host: hostKeyOf(card), subagentParentId: card.subagent ? card.parent?.id ?? "" : null });
    }
    if (result.effect === "search") {
      if (now.boardWidth < 960 * Math.max(1, scale)) setSearchOpen(true);
      if (searchRef.current) searchRef.current.focus();
    }
    if (result.effect === "open" && result.focus) {
      const card = now.board.lanes[result.focus.lane].cards[result.focus.index];
      if (card) openOnHost(card.id, card, now.board.callbacks.onOpen);
    }
    if (result.effect === "cancel") {
      for (const id of LANE_ORDER) {
        for (const card of now.board.lanes[id].cards) if (now.board.stop.phase(taskKey(card)) === "confirming") now.board.stop.cancel(taskKey(card));
      }
    }
    return true;
  }, [scale]);

  // Keys on web: navigation, preview, search and the toolbar's switches. Only
  // while the board is on screen and focus is not somewhere else in the app.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined" || !board.visible) return;
    const chatPanelOpen = () => (rootRef.current as unknown as HTMLElement | null)
      ?.querySelector?.('[data-bcdetailchat] [data-testid="details-layer"]');
    const onKey = (event: KeyboardEvent, ownsActivation = false) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.defaultPrevented && !ownsActivation)) return;
      if (isBoardMoveKey(event.key) && (hostOwnsNavigation() || event.isComposing)) return;
      const target = keyTarget();
      if (!target) return;
      const { root, active, now, domCardId, keyFocus } = target;
      // A focused card keeps its menu semantics (notably Stop with children).
      // Only dispatch to the selected detail when the keyboard target agrees.
      if (root && now.open && now.selection.id && !event.shiftKey && !event.isComposing && !now.menu) {
        const key = event.key === "Enter" ? "Enter" : event.key.toUpperCase();
        const focused = keyFocus && now.board.lanes[keyFocus.lane].cards[keyFocus.index];
        const same = !keyFocus || (focused && searchMessageKey(focused) === searchMessageKeyOn(now.selection.id, now.selection.host ?? null, now.selection.subagentParentId));
        const ownsEnter = !active || active === root || active === document.body;
        if (same && (/^[VYDQ0-9]$/.test(key) || (!domCardId && (/^[ASUNO]$/.test(key) || (key === "Enter" && ownsEnter))))) {
          if (chatPanelOpen() || root.querySelector('[data-testid="sidebar-file-panel"], [data-testid="desktop-more-menu"], [role="menu"], [role="dialog"]')) return;
          const back = root.querySelector<HTMLElement>('[data-testid="detail-chat-back"]');
          const button = back ? (key === "V" ? back : null) : root.querySelector<HTMLElement>(`[data-bcdetailkey="${key}"]`);
          if (button) {
            event.preventDefault();
            if (event.repeat || button.checkVisibility?.({ visibilityProperty: true }) === false) return;
            // Native button activation handles Enter. Remounting on request change drops focus.
            if (button.dataset?.bcconfirm === "true") button.focus();
            else button.click();
            return;
          }
          if (!back && root.querySelector('[data-testid="detail-action-bar"], [data-testid="detail-question-controls"]')) return;
        }
      }
      // ".", Shift+F10 and ContextMenu open the card's menu; a letter of the
      // menu (U, N, A, R, ...) runs that row on the card in hand without it.
      const menuKey = (event.key === "." && !event.shiftKey) || (event.key === "F10" && event.shiftKey) || event.key === "ContextMenu";
      const shortcut = !event.shiftKey && CARD_MENU_KEYS.has(event.key.toLowerCase()) ? event.key.toLowerCase() : undefined;
      if (!event.isComposing && !now.menu && (menuKey || shortcut)) {
        if (shortcut === "o" && now.open) {
          const open = root?.querySelector<HTMLElement>('[data-testid="detail-chat-open-tab"]');
          if (open) {
            if (event.repeat || chatPanelOpen() || root?.querySelector('[data-testid="sidebar-file-panel"]')) return;
            event.preventDefault();
            open.click();
            return;
          }
        }
        const card = keyFocus ? now.board.lanes[keyFocus.lane].cards[keyFocus.index] : now.selection.id ? selectedCard(now.board, now.selection) ?? null : null;
        if (!card) return;
        const exactDomId = `task-card-${searchMessageKey(card)}`;
        const node = document.getElementById(exactDomId) ?? (!card.subagent && hostKeyOf(card) === null ? document.getElementById(`task-card-${card.id}`) : null);
        if (!node || !root?.contains(node)) return;
        // The node drawn under the id is this exact card (host + subagent parent), not another task sharing `card.id`.
        if ((node.getAttribute?.("data-bctaskhost") ?? "") !== (hostKeyOf(card) ?? "")) return;
        if ((node.getAttribute?.("data-bctasksubparent") ?? "") !== (card.subagent ? card.parent?.id ?? "" : "")) return;
        event.preventDefault();
        if (event.repeat) return;
        const rect = node.getBoundingClientRect();
        // Reuse the card's right-click path and its current action availability.
        const open = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + 16, clientY: rect.top + 16 }) as MenuShortcutEvent;
        if (shortcut) open[MENU_SHORTCUT] = shortcut;
        node.dispatchEvent(open);
        return;
      }
      // Enter and Space on toolbar/sidebar/inner-card controls belong to those controls.
      if ((event.key === "Enter" || event.key === " ") && active && active !== document.body && active !== root && !domCardId) return;
      if ((event.key === "Escape" || event.key === "Backspace") && chatPanelOpen()) return;
      if (event.key === "Escape" && now.menu) {
        setMenu(null);
        event.preventDefault();
        return;
      }
      if (event.key === "Escape" && now.searchExpanded) {
        setSearchOpen(false);
        event.preventDefault();
        return;
      }
      if (now.open && (event.key === "Escape" || event.key === "Backspace")) {
        if (event.isComposing || event.repeat || event.shiftKey) return;
        if (event.key === "Backspace" && (now.menu || now.searchExpanded || root?.querySelector('[data-testid="sidebar-file-panel"]'))) return;
        const back = root?.querySelector<HTMLElement>('[data-testid="detail-chat-back"]');
        if (back) {
          event.preventDefault();
          back.click();
          return;
        }
        if (event.key === "Backspace") return;
        const step = escapeStep(now.selection, now.floating);
        if (step) {
          event.preventDefault();
          if (step === "back") dispatch({ type: "back" });
          else if (step === "clear") dispatch({ type: "clear" });
          else {
            // Esc puts a floating panel or sheet away as a click outside does: the card goes with it.
            now.toggleSidebar();
            dispatch({ type: "clear" });
          }
          return;
        }
      }
      const key = event.key.toLowerCase();
      if (!event.shiftKey && !event.isComposing && !now.menu) {
        const actions: Record<string, (() => void) | null> = {
          "]": now.toggleSidebar,
          ",": tasksSettingsOpener(),
          e: now.emptyLanesSwitch.disabled ? null : now.emptyLanesSwitch.onToggle,
          g: () => now.live.setShowEmptyGroups(!now.live.showEmptyGroups),
        };
        const action = actions[key];
        if (action) {
          event.preventDefault();
          if (!event.repeat) action();
          return;
        }
      }
      // Shift+S and Shift+A: the toolbar's subtasks and archived-lane switches (S and A are the card's Stop and Archive).
      if (event.shiftKey && !event.isComposing && !now.menu) {
        const shifted: Record<string, () => void> = {
          s: () => now.live.setParams((params) => ({ ...params, hideSubtasks: !(params.hideSubtasks ?? now.live.defaults.hideSubtasks) })),
          a: () => now.live.setShowArchived(!now.live.showArchived),
        };
        const action = shifted[key];
        if (action) {
          event.preventDefault();
          if (!event.repeat) action();
          return;
        }
      }
      if (event.key === " " && !event.shiftKey && !event.isComposing && !now.menu) {
        const card = keyFocus
          ? now.board.lanes[keyFocus.lane].cards[keyFocus.index]
          : now.selection.id ? selectedCard(now.board, now.selection) ?? null : null;
        if (!card) return;
        event.preventDefault();
        if (!event.repeat) {
          const cardSubParent = card.subagent ? card.parent?.id ?? "" : null;
          if (
            now.open &&
            now.selection.id === card.id &&
            (now.selection.host ?? null) === hostKeyOf(card) &&
            (now.selection.subagentParentId ?? null) === cardSubParent
          ) {
            focusTaskBoard(root);
            setFocus(findCard(now.board.lanes, card.id, hostKeyOf(card), cardSubParent));
            dispatch({ type: "clear" });
          } else showCard(card, true);
        }
        return;
      }
      if (navigate(event.key, target)) event.preventDefault();
    };
    // The host's global shortcuts run at window capture and may cancel Space
    // before it reaches document. A card or the composite board owns its
    // activation even then; nested controls keep their own key handling.
    const onActivationKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const root = rootRef.current as unknown as HTMLElement | null;
      if (!root || !(focusedTaskCardId(root) || (document.activeElement === root && (onScreen.current.focus || onScreen.current.selection.id)))) return;
      onKey(event, true);
      if (event.defaultPrevented) event.stopPropagation();
    };
    // Esc reaches us before TextInput stops it from bubbling.
    const onCaptureKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey || chatPanelOpen()) return;
      const root = rootRef.current as unknown as HTMLElement | null;
      if (root?.querySelector?.('[data-testid="task-card-menu"]')) return;
      const active = document.activeElement as HTMLElement | null;
      const disarmed = latest.current.board.stop.cancelAll();
      if (active && isChatControl(active) && !isChatEditor(active)) return;
      const inBoard = !!active && !!root && root.contains(active);
      if (inBoard && latest.current.searchExpanded) {
        setSearchOpen(false);
        event.preventDefault();
      }
      if (inBoard && isTyping(active)) {
        active!.blur();
        event.preventDefault();
      } else if (disarmed && (inBoard || !active || active === document.body)) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onActivationKey, true);
    document.addEventListener("keydown", onCaptureKey, true);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onActivationKey, true);
      document.removeEventListener("keydown", onCaptureKey, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [board.visible, rootRef, showCard, keyTarget, navigate]);

  const breathing = useBreathing(!tasks.ready && board.visible);
  const reduced = useReducedMotion();
  // Native: after a switch that adds or hides cards in every lane (subtasks),
  // a lane out of the row's view shows its cards as they were for a moment,
  // so only the cards on screen mount in the switch's frame. A lane wanted in
  // view takes the board at once. The lane motion follows what the lanes show.
  const wantedLanes = `${inView}${focus ? `|${focus.lane}|` : ""}${flash?.lane ? `|${flash.lane}|` : ""}${highlightedLane ? `|${highlightedLane}|` : ""}`;
  const shownLanes = useOffscreenLanes(lanes, wantedLanes, { on: OFFSCREEN_LAG, churnLimit: LANE_CHURN_LIMIT ?? 0 });
  // The live lookup can advance before the deferred lanes on screen do.
  const selectedLane = selection.id === null ? null : findCard(shownLanes, selection.id, selection.host ?? null, selection.subagentParentId ?? null)?.lane;
  // Filters, sort and search are the user's: lanes that change with them take their new order at once.
  const motion = useLaneMotion(shownLanes, { enabled: board.visible && tasks.ready && !reduced, scope: board.scope, flights: true, churnLimit: LANE_CHURN_LIMIT });
  // useLaneMotion has now measured and started this commit's flights.
  useLayoutEffect(() => {
    if (!finishWaiting) return;
    const check = () => {
      if (!motion.ghosts().length) finishWaiting();
    };
    check();
    return motion.subscribe(check);
  }, [motion, finishWaiting, shownLanes]);
  useTrackNewCards(board.hostId, shownLanes, tasks.ready);
  const [arrivals] = useState(createCollapsedArrivals);
  useEffect(() => {
    arrivals.track(shownLanes, collapsed, board.scope, tasks.ready);
  }, [arrivals, shownLanes, collapsed, board.scope, tasks.ready]);
  const renderCopy = useCallback(
    (card: TaskCard) => <CardCell board={board} card={card} theme={theme} compact={false} fresh={false} copy callbacks={callbacks} />,
    [board, theme, callbacks],
  );
  // Empty once every lane has read: on the all-hosts board a host slow to answer may still bring cards.
  const unfilteredEmpty = tasks.ready && tasks.settled !== false && LANE_ORDER.every((id) => tasks.lanes[id].cards.length === 0) && board.laneOrder.every((id) => tasks.lanes[id].initialLoading !== true);
  const sidebarToggle = useMemo(() => ({ open, onToggle: toggleSidebar, floating, sheet: mode === "sheet" }), [open, toggleSidebar, floating, mode]);
  const filterCount = sheetMode ? activeFilterCount(live.params, live.defaults) : 0;
  const sheetFilters = useMemo(() => (sheetMode ? { count: filterCount, onPress: () => setFiltersOpen(true) } : undefined), [sheetMode, filterCount]);
  const openFilterPanel = useCallback(() => {
    setMenu(null);
    setFiltersOpen(true);
  }, []);
  // Kept across the board's renders: the details are memoized and draw again only for what they show.
  const sheetToggle = useMemo(() => ({
    full: detent === "full",
    label: detent === "full" ? strings.sidebar.sheetShrink : strings.sidebar.sheetGrow,
    onPress: () => sheetRef.current?.toggle(),
  }), [detent, strings.sidebar.sheetShrink, strings.sidebar.sheetGrow]);
  const closeSheet = useCallback(() => {
    dispatch({ type: "clear" });
    setShown(null);
  }, []);
  const sidebar = (
    <DetailsSidebar
      board={board}
      theme={theme}
      selection={selection}
      dispatch={dispatch}
      onLane={showLane}
      onReveal={reveal}
      touch={touch}
      stats={!(inSheet && selection.id !== null)}
      scrollAll={inSheet}
      tabs={!inSheet || touch}
      sheetToggle={inSheet ? sheetToggle : undefined}
      onSheetClose={inSheet ? closeSheet : undefined}
    />
  );
  const activeCardId = focus ? `task-card-${searchMessageKey(lanes[focus.lane].cards[focus.index]!)}` : undefined;
  const filterBody = (touch || sheetMode) && filtersOpen && options ? (
    <FilterSheetBody
      board={live}
      theme={theme}
      options={options}
      hideSubtasksToggle={touch}
      showEmptyGroupsToggle
      tablet={touch}
      laneWidth={touch ? undefined : { value: live.laneWidth, onChange: live.setLaneWidth }}
      onDone={() => setFiltersOpen(false)}
    />
  ) : null;

  return (
    <View ref={rootRef} collapsable={false} style={{ flex: 1, backgroundColor: colors.surface0, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null) }} {...claimKeys(rootRef, () => setFocus(null), activeCardId)}
      onStartShouldSetResponderCapture={touch ? (event) => {
        if (searchRef.current?.isFocused() && String(event.nativeEvent.target) !== String(findNodeHandle(searchRef.current))) searchRef.current.blur();
        return false;
      } : undefined}>
      {navigationReady ? <BoardNavigationHandlers active={live.visible && !menu && !filtersOpen} move={(key) => {
        const target = keyTarget();
        if (!target || target.root?.querySelector?.('[data-testid="desktop-more-menu"]')) return false;
        return navigate(key, target);
      }} /> : null}
      {touch ? <TabletToolbar
        board={live}
        theme={theme}
        width={boardWidth}
        laneWidth={layout.laneWidth}
        searchRef={searchRef}
        onFilters={() => setFiltersOpen(true)}
        filters={filtersOpen ? { content: filterBody, height: boardHeight, onClose: () => setFiltersOpen(false) } : undefined}
        sidebar={sidebarToggle}
        emptyLanes={emptyLanesSwitch}
      /> : <DesktopToolbar
        board={live}
        theme={theme}
        searchRef={searchRef}
        keyHints={boardWidth === 0 || boardWidth >= KEY_HINTS_MIN_WIDTH * Math.max(1, scale)}
        width={boardWidth}
        laneWidth={layout.laneWidth}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        filterOptions={options ?? undefined}
        menu={menu}
        setMenu={setMenu}
        sidebar={sidebarToggle}
        emptyLanes={emptyLanesSwitch}
        filters={sheetFilters}
      />}
      {touch || sheetMode || !options ? null : (
        <DesktopFilterBar
          board={live}
          theme={theme}
          options={options}
          menu={menu}
          setMenu={setMenu}
          emptyLanes={emptyLanesSwitch}
          onMore={openFilterPanel}
        />
      )}
      {/* Tablets use the toolbar popover; narrow web layouts use the host's filter panel. */}
      <Modal title={strings.filters} open={!touch && sheetMode && filtersOpen} onOpenChange={(open) => !open && setFiltersOpen(false)}>
        <Modal.Content contentContainerStyle={FILTER_SHEET_BODY} scrollable={false}>
          <TasksTypography theme={theme}>
            {filterBody}
          </TasksTypography>
        </Modal.Content>
      </Modal>
      <View
        ref={boardArea}
        testID="tasks-board-area"
        style={{ flex: 1, minHeight: 0, flexDirection: "row", overflow: "hidden" }}
        onLayout={(event) => {
          setBoardTop(Math.floor(event.nativeEvent.layout.y));
          setBoardWidth(Math.floor(event.nativeEvent.layout.width));
          setBoardHeight(Math.floor(event.nativeEvent.layout.height));
          if (Platform.OS === "android") {
            // Fabric pageY and the window height share the root coordinate space.
            boardArea.current?.measure((_x, _y, _width, height, _pageX, pageY) => {
              setBottomClearance(Math.max(0, Math.round(Dimensions.get("window").height - pageY - height)));
            });
          }
        }}
      >
        {Platform.OS === "ios" && mode === "sheet" ? boardInsetProbe : null}
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }} {...(touch ? null : blankPress)}>
          <LaneMotionProvider value={motion}>
            {boardWidth > 0 ? (
              <ScrollView
                ref={rowRef}
                horizontal
                onScroll={(event) => {
                  rowScrollX.current = event.nativeEvent.contentOffset.x;
                  const now = lanesInViewRef.current;
                  const next = lanesInView(now.order, now.collapsed, now.laneWidth, rowScrollX.current, now.viewWidth);
                  if (next !== inView) setInView(next);
                }}
                scrollEventThrottle={32}
                scrollEnabled={layout.scroll || coverRoom > 0}
                showsHorizontalScrollIndicator={layout.scroll || coverRoom > 0}
                style={{ flex: 1 }}
                contentContainerStyle={{ width: layout.contentWidth + coverRoom, gap: touch ? 0 : LANES.gap, paddingLeft: LANES.edge, paddingRight: LANES.edge + coverRoom, paddingTop: 4, paddingBottom: 12 + hostBottomInset }}
              >
                {archivedSwitch.drawn.map((id, index) => (
                  <LaneFlashContext.Provider key={id} value={flashFor(id)}>
                    {/* On touch the gap between two lanes is a blank to tap too, inside the scroll row. */}
                    {touch && index > 0 ? <LaneGap onPress={letGo} /> : null}
                    <DesktopLane
                      arrivals={arrivals}
                      lane={id === "archived" && archivedSwitch.phase === "leave" ? archivedSwitch.last : shownLanes[id]}
                      width={id === "archived" && archivedSwitch.phase === "leave" ? archivedSwitch.width : layout.laneWidth}
                      collapseAt={deadlines[id]}
                      collapsed={collapsedState.includes(id)}
                      sizing={`${sizing}|${collapsedState.includes(id)}`}
                      enter={id === "archived" && archivedSwitch.phase === "enter"}
                      leaving={id === "archived" && archivedSwitch.phase === "leave"}
                      onToggle={toggleLane[id]}
                      board={board}
                      callbacks={callbacks}
                      theme={theme}
                      focusIndex={focus?.lane === id ? focus.index : null}
                      currentId={open && selectedLane === id && selection.id !== null ? searchMessageKeyOn(selection.id, selection.host ?? null, selection.subagentParentId) : null}
                      listRef={publishList[id]}
                      breathing={breathing}
                      room={laneRoom}
                      onBlank={letGo}
                      inView={wantedLanes.includes(`|${id}|`)}
                      hidden={board.hidden[id]}
                    />
                  </LaneFlashContext.Provider>
                ))}
              </ScrollView>
            ) : null}
            <LaneMotionLayer store={motion} renderCard={renderCopy} />
          </LaneMotionProvider>
          {unfilteredEmpty ? <BoardEmpty board={board} theme={theme} /> : null}
        </View>
        {mode === "inline" && !floating ? (
          <SidebarColumn open={inline} width={panelWidth} bottomInset={hostBottomInset} theme={theme} label={strings.sidebar.resize} fit={fitInline} onDrag={dragSidebar} onResize={(width) => setPreference((current) => ({ ...current, width }))}>
            {sidebar}
          </SidebarColumn>
        ) : null}
        {mode === "sheet" ? null : !touch ? (
          <SidebarColumn open={floating} floating width={panelWidth} theme={theme} label={strings.sidebar.resize} fit={fitFloating} onDrag={dragSidebar} onResize={(width) => setPreference((current) => ({ ...current, width }))}>
            {sidebar}
          </SidebarColumn>
        ) : floating ? (
          <FloatingSidebar
            width={panelWidth}
            bottomInset={hostBottomInset}
            theme={theme}
            flushRight={tabletFloating}
            resize={tabletFloating ? {
              label: strings.sidebar.resize,
              max: tabletSidebarWidth(boardWidth, Number.POSITIVE_INFINITY),
              onDrag: dragFloating,
              onResize: (width) => setPreference((current) => ({ ...current, floatingWidth: width })),
            } : undefined}
          >
            {tabletFloating ? <TasksTypographyScale factor={TABLET_SIDEBAR.fontScale}>{sidebar}</TasksTypographyScale> : sidebar}
          </FloatingSidebar>
        ) : null}
      </View>
      {mode === "sheet" ? (
        <BoardSheet
          ref={sheetRef}
          fullHeight={fullHeight}
          bottomInset={sheetBottom}
          halfHeight={halfHeight}
          open={inSheet}
          detent={detent}
          onDetent={setDetent}
          onShown={setSheetShown}
          onClose={closeSheet}
          theme={theme}
          labels={{ grow: strings.sidebar.sheetGrow, shrink: strings.sidebar.sheetShrink, close: strings.sidebar.close }}
        >
          {sidebar}
        </BoardSheet>
      ) : null}
      {menu ? (
        <Pressable
          accessibilityLabel={strings.closeMenu}
          onPress={() => setMenu(null)}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 9 }}
        />
      ) : null}
      {touch ? <BoardNoticeBanner notice={live.notice} theme={theme} onDismiss={live.dismissNotice} testID="tablet-board-notice" bottom={16 + (sheetRoom > 0 ? sheetRoom : hostBottomInset)} /> : null}
      {!touch && live.visible && !menu && !filtersOpen && !floating && !(open && selection.id !== null) ? (
        <BoardReleaseNotice key={hostId} hostId={hostId} language={live.language} colors={colors} />
      ) : null}
      <BoardTips root={rootRef} theme={theme} color={colors.foreground} />
    </View>
  );
}

/**
 * A board switch (subtasks, archived, empty lanes) redraws every lane and the
 * sidebar, mounting cards by the dozen: one 50-80 ms frame on the web, and on
 * an iPad some 180 ms in which even the switch's own button did not change.
 * Behind `useDeferredValue` the bars answer in the frame of the press and the
 * lanes follow in a render of their own (in slices between frames on the
 * web); only the commit is one piece. The lane motion decides in that render,
 * with the lanes it draws.
 *
 * A deferred render starts over whenever the board changes again, and the
 * daemon can send a change every few milliseconds (git status across many
 * workspaces, streaming agents): after this long the lanes take the board at
 * once, as they would without the deferral.
 */
const DEFER_LANES_MAX_MS = 120;

/**
 * `useDeferredValue(value)` while `on`, but never more than `maxMs` behind:
 * a value still not shown after that renders at once. `value` itself when off.
 */
export function useDeferredWithin<T>(value: T, on: boolean, maxMs: number): T {
  const deferred = useDeferredValue(on ? value : null);
  const [, wake] = useReducer((count: number) => count + 1, 0);
  const behind = on && deferred !== value;
  // When the shown board first fell behind, as committed: a render React drops leaves it alone.
  const since = useRef<number | null>(null);
  const late = behind && since.current !== null && Date.now() - since.current >= maxMs;
  useLayoutEffect(() => {
    if (!behind) since.current = null;
    else if (since.current === null) since.current = Date.now();
  });
  useEffect(() => {
    if (!behind || late || since.current === null) return;
    const timer = setTimeout(wake, Math.max(0, maxMs - (Date.now() - since.current)));
    return () => clearTimeout(timer);
  });
  return on && !late ? (deferred as T) : value;
}

/** The filter panel's switches slide for `SWITCH_MS`; the lanes behind wait a frame past that. */
const FILTER_PANEL_LAG_MS = SWITCH_MS + 40;

/**
 * `value` as it was up to `ms` ago while `lag` holds, the latest one as soon
 * as it does not. Changes that come in while one waits go out with it.
 */
export function useLaggedWhile<T>(value: T, lag: boolean, ms: number): T {
  const [, wake] = useReducer((count: number) => count + 1, 0);
  const shown = useRef(value);
  const latest = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  latest.current = value;
  if (!lag) shown.current = value;
  useEffect(() => {
    if (!lag && timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!lag || timer.current || shown.current === value) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      shown.current = latest.current;
      wake();
    }, ms);
  });
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return shown.current;
}

/**
 * Native: the subtasks switch mounts new cards in every lane, and on an iPad
 * the ones in lanes past the row's edge cost the switch's frame as much as
 * those on screen. Those lanes take such a change later instead, as late as
 * one out of view draws first, after the lanes on screen have added their
 * next cards out of view (`LANE_FILL_MS`).
 */
const OFFSCREEN_LAG = Platform.OS !== "web";

/**
 * `lanes`, but when more than `churnLimit` cards come or go at once (a change
 * the lane motion shows without motion) a lane not in `wanted` (`|id|`
 * entries) keeps the model it showed until `ms` later; then every lane behind
 * takes the latest at once. A smaller change, which the lanes may animate
 * between each other, reaches every lane at once. A lane that comes into
 * `wanted` is never behind. Unchanged, the result keeps its identity.
 */
export function useOffscreenLanes(lanes: Record<LaneId, LaneModel>, wanted: string, options: { on: boolean; churnLimit: number; ms?: number }): Record<LaneId, LaneModel> {
  const [, wake] = useReducer((count: number) => count + 1, 0);
  const shown = useRef(lanes);
  const latest = useRef(lanes);
  // Set while lanes are behind: later changes wait for the same timer.
  const holding = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  latest.current = lanes;
  const was = shown.current;
  const ms = options.ms ?? OFFSCREEN_DRAW_MS;
  let next = lanes;
  if (options.on && was !== lanes && (holding.current || laneChurn(was, lanes, LANE_ORDER, options.churnLimit) > options.churnLimit)) {
    for (const id of LANE_ORDER) {
      if (was[id] === lanes[id] || wanted.includes(`|${id}|`)) continue;
      if (next === lanes) next = { ...lanes };
      next[id] = was[id];
    }
  }
  // The same lanes as last time keep the same record, so the lane motion sees no change.
  if (next !== lanes && LANE_ORDER.every((id) => next[id] === was[id])) next = was;
  shown.current = next;
  const behind = next !== lanes;
  holding.current = behind;
  useEffect(() => {
    if (!behind) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      return;
    }
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      shown.current = latest.current;
      holding.current = false;
      wake();
    }, ms);
  });
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return next;
}

/** The gap between two lanes on touch: a blank to tap, as the lanes' headers and empty space are. */
function LaneGap(props: { onPress(): void }) {
  const { pressIn, tap } = useTap();
  return <Pressable accessible={false} {...pressIn} onPress={tap(props.onPress)} testID="lane-gap" style={{ width: LANES.gap, alignSelf: "stretch" }} />;
}

/**
 * The desktop sidebar: inline or floating at the board's right, 12 from its
 * edge, with its left inset holding the same drag handle in both modes. A drag
 * resizes the column and the lanes' viewport, at most once a frame; the
 * release keeps the width. A double click puts 380 back.
 *
 * A drag frame writes the column's width straight to the page (`fit` clamps
 * it as the board would) and tells the board with `drawn` true, so the
 * board renders again only when the lanes need it. Without the page's
 * nodes (a test renderer) the board draws every frame.
 */
function SidebarColumn(props: {
  open: boolean;
  floating?: boolean;
  width: number;
  bottomInset?: number;
  theme: PluginTheme;
  label: string;
  fit(width: number): number;
  onDrag(width: number | null, drawn: boolean): void;
  onResize(width: number): void;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const [mounted, setMounted] = useState(props.open);
  const liveWidth = useRef(new Animated.Value(props.width)).current;
  const progress = useRef(new Animated.Value(reduced && props.open ? 1 : 0)).current;
  if (props.open && !mounted) setMounted(true);
  useEffect(() => {
    if (reduced) {
      progress.setValue(props.open ? 1 : 0);
      if (!props.open) setMounted(false);
      return;
    }
    // Reuse the current progress when reversed; never reset a half-open panel.
    const animation = Animated.timing(progress, {
      toValue: props.open ? 1 : 0,
      duration: props.open ? 240 : 180,
      easing: MOTION.ease,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start(({ finished }) => {
      if (finished && !props.open) setMounted(false);
    });
    return () => animation.stop();
  }, [progress, props.open, reduced]);
  const lastDown = useRef(0);
  const live = useRef(props);
  live.current = props;
  const slotRef = useRef<View>(null);
  const panelRef = useRef<View>(null);
  const handleRef = useRef<View>(null);
  const indicatorRef = useRef<View>(null);
  const releaseGestures = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseGestures.current?.(), []);
  const pan = useMemo(() => {
    let touchX = 0;
    let startWidth = 0;
    const widthAt = (event: GestureResponderEvent) => live.current.fit(startWidth + touchX - event.nativeEvent.pageX);
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: (event) => {
        touchX = event.nativeEvent.pageX;
        return false;
      },
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 4 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        startWidth = live.current.width;
        liveWidth.setValue(startWidth);
        releaseGestures.current = holdHostGestures(handleRef.current);
        setDragging(true);
      },
      onPanResponderMove: (event) => {
        const width = widthAt(event);
        liveWidth.setValue(width);
        live.current.onDrag(width, true);
      },
      onPanResponderRelease: (event) => {
        releaseGestures.current?.();
        releaseGestures.current = null;
        live.current.onResize(widthAt(event));
        live.current.onDrag(null, false);
        setDragging(false);
      },
      onPanResponderTerminate: () => {
        releaseGestures.current?.();
        releaseGestures.current = null;
        live.current.onDrag(null, false);
        setDragging(false);
      },
    });
  }, []);
  const dom = () => [handleRef.current, indicatorRef.current] as unknown as [HTMLElement | null, HTMLElement | null];
  const follow = (clientY: number) => followPointer(...dom(), clientY);
  const start = (event: { nativeEvent: { pageX: number; clientY: number } }) => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const at = Date.now();
    if (at - lastDown.current < 350) {
      lastDown.current = 0;
      live.current.onResize(SIDEBAR.width);
      return;
    }
    lastDown.current = at;
    const x0 = event.nativeEvent.pageX;
    const width0 = live.current.width;
    const slot = slotRef.current as unknown as HTMLElement | null;
    const panel = panelRef.current as unknown as HTMLElement | null;
    const paint = slot?.style && panel?.style ? (to: number) => {
      const fitted = live.current.fit(to);
      slot.style.width = `${fitted + SIDEBAR.gap}px`;
      panel.style.width = `${fitted + SIDEBAR.gap}px`;
    } : null;
    let width = width0;
    const [handle] = dom();
    const body = document.body.style;
    const restore = { cursor: body.cursor, userSelect: body.userSelect };
    body.cursor = "col-resize";
    body.userSelect = "none";
    setDragging(true);
    let frame = 0;
    let pointerY = event.nativeEvent.clientY;
    const move = (moved: PointerEvent) => {
      width = clampWidth(width0 + (x0 - moved.pageX));
      if (moved.pageX !== x0) setResizing(handle, true);
      pointerY = moved.clientY;
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          follow(pointerY);
          paint?.(width);
          live.current.onDrag(width, paint !== null);
        });
      }
    };
    const up = () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      Object.assign(body, restore);
      setResizing(handle, false);
      setDragging(false);
      live.current.onDrag(null, false);
      if (width !== width0) live.current.onResize(width);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };
  const handle = Platform.OS === "web" ? (
    <View
      ref={handleRef}
      {...resizeHandleProps}
      {...({ onPointerDown: start, onPointerMove: (event: { nativeEvent: { clientY: number } }) => { if (!dragging) follow(event.nativeEvent.clientY); } } as object)}
      style={{ position: "absolute", left: 0, top: 4, bottom: 12, width: 6, zIndex: 5, ...({ cursor: "col-resize", touchAction: "none" } as object) }}
      testID="sidebar-resize"
    >
      <ResizeLine indicator={indicatorRef} />
    </View>
  ) : (
    <View
      ref={handleRef}
      collapsable={false}
      {...pan.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={props.label}
      accessibilityValue={{ min: props.fit(0), max: props.fit(Number.POSITIVE_INFINITY), now: props.width }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        const action = event.nativeEvent.actionName;
        if (action !== "increment" && action !== "decrement") return;
        props.onResize(props.fit(props.width + (action === "increment" ? 20 : -20)));
      }}
      testID="sidebar-resize"
      style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 12, alignItems: "center", justifyContent: "center", zIndex: 5 }}
    >
      <View pointerEvents="none" testID="sidebar-resize-grabber" style={{ width: 3, height: 36, borderRadius: 2, backgroundColor: dragging ? props.theme.colors.accent : props.theme.colors.foregroundMuted, opacity: dragging ? 1 : 0.45 }} />
    </View>
  );
  if (!props.open && (!mounted || reduced)) return null;
  const touch = usesTouchBoardLayout();
  const gutter = touch ? 0 : SIDEBAR.gap;
  const width = Platform.OS !== "web" && dragging ? (touch ? liveWidth : Animated.add(liveWidth, gutter)) : props.width + gutter;
  const slotWidth = Platform.OS === "web"
    ? reduced ? props.width + SIDEBAR.gap : progress.interpolate({ inputRange: [0, 1], outputRange: [0, props.width + SIDEBAR.gap] })
    : !props.open ? 0 : dragging ? Animated.add(liveWidth, SIDEBAR.gap) : props.width + SIDEBAR.gap;
  const pad = touch ? COLUMN_PAD.native : COLUMN_PAD.web;
  const panel = (
    <Animated.View
      ref={panelRef}
      nativeID={touch ? "tasks-board-sidebar" : undefined}
      testID={props.floating ? "sidebar-floating" : "sidebar-inline"}
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        right: touch ? SIDEBAR.gap : 0,
        width,
        // Cover the board's right edge without moving or widening the cards.
        paddingLeft: pad.left,
        paddingRight: pad.right,
        paddingTop: 4,
        paddingBottom: 12 + (props.bottomInset ?? 0),
        minHeight: 0,
        ...(!touch ? sidebarSurface(props.theme.colors.surface0, taskTokens(props.theme).isDark) : { backgroundColor: props.theme.colors.surface0 }),
        zIndex: 1,
        ...(Platform.OS === "web" ? {
          opacity: 1,
          transform: [{ translateX: reduced ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [props.width + SIDEBAR.gap, 0] }) }],
        } : null),
      }}
    >
      {touch ? <TabletSidebarEdge border={dragging ? props.theme.colors.accent : props.theme.colors.border} surface={props.theme.colors.surface0}
        isDark={taskTokens(props.theme).isDark} shadow testID="tasks-sidebar" /> : null}
      {handle}
      {/* A file the details open covers the column edge to edge; the handle stays above it. */}
      <SidebarFileBleed insets={pad}>{props.children}</SidebarFileBleed>
    </Animated.View>
  );
  return (
    // Native transitions move only the surface; changing the slot each frame lays out the whole board.
    <Animated.View
      ref={slotRef}
      testID="sidebar-slot"
      pointerEvents={props.open ? "auto" : "none"}
      aria-hidden={!props.open}
      accessibilityElementsHidden={!props.open}
      importantForAccessibility={props.open ? "auto" : "no-hide-descendants"}
      style={{ width: slotWidth, flexShrink: 0, minHeight: 0, ...(props.floating ? { position: "absolute", top: 0, bottom: 0, right: 0, zIndex: 20 } as const : null) }}
    >
      {Platform.OS === "web" ? panel : (
        // Native motion must not make the JS-driven resize width part of its animated graph.
        <Animated.View testID="sidebar-motion" style={{
          position: "absolute", top: 0, bottom: 0, left: 0, right: 0,
          opacity: reduced ? 1 : progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 0.9, 1] }),
          transform: [{ translateX: reduced ? 0 : progress.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        }}>{panel}</Animated.View>
      )}
    </Animated.View>
  );
}

/** A narrow board's sidebar: over the lanes' right side, on the board's surface with the menus' shadow. */
function FloatingSidebar(props: {
  width: number;
  bottomInset?: number;
  theme: PluginTheme;
  flushRight?: boolean;
  resize?: { label: string; max: number; onDrag(width: number | null): void; onResize(width: number): void };
  children: React.ReactNode;
}) {
  const chrome = menuChrome(props.theme);
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(reduced ? 0 : 24)).current;
  const opacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const latest = useRef(props);
  latest.current = props;
  const handleRef = useRef<View>(null);
  const [dragging, setDragging] = useState(false);
  // The width while the edge is dragged: each move sets it here, not in the board, which renders only when its lanes need it.
  const liveWidth = useRef(new Animated.Value(props.width)).current;
  const releaseGestures = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseGestures.current?.(), []);
  const pan = useMemo(() => {
    let touchX = 0;
    let startWidth = 0;
    const widthAt = (event: GestureResponderEvent) => {
      const max = latest.current.resize?.max ?? startWidth;
      return Math.round(Math.max(TABLET_SIDEBAR.min, Math.min(max, startWidth + touchX - event.nativeEvent.pageX)));
    };
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: (event) => {
        touchX = event.nativeEvent.pageX;
        return false;
      },
      // This strip only resizes: take the touch before the host's native pan sees a move.
      onStartShouldSetPanResponder: () => !!latest.current.resize,
      onMoveShouldSetPanResponder: (_event, gesture) => !!latest.current.resize && Math.abs(gesture.dx) > 4 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        startWidth = latest.current.width;
        liveWidth.setValue(startWidth);
        releaseGestures.current = holdHostGestures(handleRef.current);
        setDragging(true);
      },
      onPanResponderMove: (event) => {
        const width = widthAt(event);
        liveWidth.setValue(width);
        latest.current.resize?.onDrag(width);
      },
      onPanResponderRelease: (event) => {
        releaseGestures.current?.();
        releaseGestures.current = null;
        const resize = latest.current.resize;
        resize?.onResize(widthAt(event));
        resize?.onDrag(null);
        setDragging(false);
      },
      onPanResponderTerminate: () => {
        releaseGestures.current?.();
        releaseGestures.current = null;
        latest.current.resize?.onDrag(null);
        setDragging(false);
      },
    });
  }, []);
  useEffect(() => {
    if (reduced) return;
    const animation = Animated.parallel([
      Animated.timing(x, { toValue: 0, duration: 220, easing: MOTION.ease, useNativeDriver: nativeDriver }),
      Animated.timing(opacity, { toValue: 1, duration: 220, easing: MOTION.ease, useNativeDriver: nativeDriver }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [x, opacity, reduced]);
  const left = props.resize ? 12 : 8;
  const right = props.flushRight ? 10 : 8;
  return (
    <Animated.View testID="floating-sidebar-motion" pointerEvents="box-none" style={{
      position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 20,
      opacity,
      transform: [{ translateX: x }],
    }}>
      <Animated.View
        nativeID={props.flushRight ? "tasks-board-sidebar" : undefined}
        testID="sidebar-floating"
        style={{
          position: "absolute",
          top: props.flushRight ? 0 : 4,
          right: props.flushRight ? 0 : SIDEBAR.gap,
          bottom: props.flushRight ? 0 : 12,
          width: dragging ? liveWidth : props.width,
          padding: 8,
          paddingLeft: left,
          paddingRight: right,
          ...(props.flushRight ? { paddingTop: 4, paddingBottom: 12 + (props.bottomInset ?? 0) } : null),
          borderRadius: props.flushRight ? 0 : 16,
          borderWidth: props.flushRight ? 0 : HAIRLINE,
          borderColor: chrome.border,
          backgroundColor: props.flushRight ? props.theme.colors.surface0 : boardPalette(props.theme).panel,
          ...(!props.flushRight ? { boxShadow: sidebarShadow(taskTokens(props.theme).isDark) } : null),
          zIndex: 20,
        } as object}
      >
        {props.flushRight ? <TabletSidebarEdge border={dragging ? props.theme.colors.accent : props.theme.colors.border} surface={props.theme.colors.surface0}
          isDark={taskTokens(props.theme).isDark} shadow testID="tasks-sidebar" /> : null}
        {props.resize ? (
          <View
            ref={handleRef}
            collapsable={false}
            {...pan.panHandlers}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={props.resize.label}
            accessibilityValue={{ min: TABLET_SIDEBAR.min, max: props.resize.max, now: props.width }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(event) => {
              const action = event.nativeEvent.actionName;
              if (action !== "increment" && action !== "decrement") return;
              const width = props.width + (action === "increment" ? 20 : -20);
              props.resize?.onResize(Math.max(TABLET_SIDEBAR.min, Math.min(props.resize.max, width)));
            }}
            testID="floating-sidebar-resize"
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 12, alignItems: "center", justifyContent: "center", zIndex: 5 }}
          >
            <View pointerEvents="none" testID="floating-sidebar-grabber" style={{ width: 3, height: 36, borderRadius: 2, backgroundColor: dragging ? props.theme.colors.accent : props.theme.colors.foregroundMuted, opacity: dragging ? 1 : 0.45 }} />
          </View>
        ) : null}
        <SidebarFileBleed insets={{ left, right, inPlace: true }}>{props.children}</SidebarFileBleed>
      </Animated.View>
    </Animated.View>
  );
}

function BoardEmpty({ board, theme }: { board: BoardController; theme: PluginTheme }) {
  const colors = theme.colors;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top: 40, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", padding: 16 }}>
      <BoardEmptyState
        theme={theme}
        icon="SquareKanban"
        title={board.strings.boardEmpty}
        hint={board.strings.boardEmptyHint}
        style={{ width: "100%", maxWidth: 480, backgroundColor: colors.surface0 }}
      />
    </View>
  );
}

/**
 * The archived lane as it is switched on and off: the complete panel slides
 * in and out, keeping its slot and the other lanes' widths until it leaves.
 * `drawn` is the lanes to render: the
 * board's, and the archived lane while it leaves, drawn as it last showed
 * (`last`, at `width`). At once when the board is hidden or motion is reduced.
 */
function useArchivedSwitch(
  laneOrder: readonly LaneId[],
  archived: LaneModel,
  laneWidth: number,
  visible: boolean,
): { drawn: readonly LaneId[]; phase: "enter" | "leave" | null; last: LaneModel; width: number } {
  const reduced = useReducedMotion();
  const on = laneOrder.includes("archived");
  const [seen, setSeen] = useState(on);
  const [phase, setPhase] = useState<"enter" | "leave" | null>(null);
  if (seen !== on) {
    setSeen(on);
    setPhase(visible && !reduced ? (on ? "enter" : "leave") : null);
  }
  if (phase && (!visible || reduced)) setPhase(null);
  const last = useRef({ lane: archived, width: laneWidth });
  if (on) last.current = { lane: archived, width: laneWidth };
  useEffect(() => {
    if (!phase) return;
    const timer = setTimeout(() => setPhase(null), MOTION.resizeMs);
    return () => clearTimeout(timer);
  }, [phase]);
  const drawn = useMemo<readonly LaneId[]>(() => (phase === "leave" && !on ? [...laneOrder, "archived"] : laneOrder), [phase, on, laneOrder]);
  return { drawn, phase, last: last.current.lane, width: last.current.width };
}

/**
 * The lanes the row shows between `scrollX` and `scrollX + viewWidth`, as
 * `|id|id|`: a string, so the board renders again only when the set changes.
 * The row's edge padding does not count: a lane added after the last, with the
 * row scrolled to its end, starts inside it and is not in view.
 */
function lanesInView(order: readonly LaneId[], collapsed: readonly LaneId[], laneWidth: number, scrollX: number, viewWidth: number): string {
  let left = LANES.edge;
  let out = "|";
  for (const id of order) {
    const width = collapsed.includes(id) ? LANES.collapsed : laneWidth;
    if (left < scrollX + viewWidth - LANES.edge && left + width > scrollX + LANES.edge) out += `${id}|`;
    left += width + LANES.gap;
  }
  return out;
}

/** An out-of-view lane draws its cards this long after it appeared, when the switch or the board's opening has settled. */
const OFFSCREEN_DRAW_MS = 800;

/**
 * Whether a lane draws its cards: at once in view; out of view (a tablet's
 * row, the archived lane switched on past its edge) once it scrolls in or
 * `OFFSCREEN_DRAW_MS` later, so its cards do not mount in the same frames as
 * the switch. Once drawn it stays drawn.
 */
function useDrawnOnce(inView: boolean): boolean {
  const [drawn, setDrawn] = useState(inView);
  if (inView && !drawn) setDrawn(true);
  useEffect(() => {
    if (drawn) return;
    const timer = setTimeout(() => setDrawn(true), OFFSCREEN_DRAW_MS);
    return () => clearTimeout(timer);
  }, [drawn]);
  return drawn || inView;
}

/** A list under copies of its cards while they move (native lane motion). */
const HIDDEN = { opacity: 0 };
/**
 * Native: more cards than this coming into the lanes or leaving them show at
 * once, without lane motion (`useLaneMotion`). A card that changes lanes
 * counts twice, so up to three cards still travel. The web moves the cards
 * themselves and copies none, so every change there keeps its motion.
 */
const LANE_CHURN_LIMIT = Platform.OS === "web" ? undefined : 6;
/**
 * Native: briefly defer offscreen batches on entrance and a subtask switch,
 * while new cards fade in and counts roll. Keeping this delay after the
 * transition starves the normal scroll buffer; a drag cancels it early.
 */
const LANE_FILL_MS = MOTION.slideMs + MOTION.enterDelayMs;

/**
 * How many cards a lane adds to its list at a time, out of view. The lanes
 * fill together, in one render: after the subtasks switch showed their cards,
 * eight a lane mounted some twenty cards no one could see yet in a single
 * frame, just as the cards' slides ended (on an iPad, a 60 ms frame while
 * the new cards faded in).
 */
const LANE_BATCH = 4;

type LaneFlash = ({ lane: LaneId } | { lane: null; inView: string }) & {
  /** A new key flashes again. */
  key: number;
  /** Wait for the row's scroll before flashing. */
  delay: number;
};

// Only the background reads the flash, so pulsing every visible lane leaves its list alone.
const LaneFlashContext = createContext<LaneFlash | null>(null);

function LaneFlashFill({ id, color }: { id: LaneId; color: string }) {
  const flash = useContext(LaneFlashContext);
  // A lane mounted again (e.g. archived toggled back on) must not replay the last click.
  const initialKey = useRef(flash?.key).current;
  const opacity = useFlash(flash && flash.key !== initialKey ? flash.key : 0, flash?.delay ?? 0);
  return <Animated.View pointerEvents="none" testID={`lane-flash-${id}`} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: color, opacity }} />;
}

const LANE_FLASH = {
  /** The row's animated scroll comes first. */
  afterScrollMs: 300,
} as const;

interface DesktopLaneProps {
  arrivals: CollapsedArrivals;
  lane: LaneModel;
  width: number;
  collapsed: boolean;
  collapseAt?: number;
  /** Changes when the user collapses, expands or resizes lanes: the lane eases to its new width. */
  sizing: string;
  /** The archived lane just switched on: its complete panel slides in. */
  enter?: boolean;
  /** The archived lane just switched off: it slides out, its content as it was, and takes no touch. */
  leaving?: boolean;
  onToggle(): void;
  board: BoardController;
  callbacks: CardCallbacks;
  theme: PluginTheme;
  focusIndex: number | null;
  /** The card the sidebar shows. */
  currentId: string | null;
  listRef(list: NativeFlatList<TaskCard> | null): void;
  breathing: Animated.Value;
  /** The bottom sheet's height over the lanes: the list scrolls its last card above it. */
  room: LaneRoom;
  /** A tap under the cards or on a touch header clears the selection. */
  onBlank(): void;
  /** In the row's view, or wanted there (focused, flashed, a card revealed): its cards draw now, not later. */
  inView: boolean;
  /** Its cards the filters leave out (`board.hidden`), passed alone so another lane's count does not draw this one again. */
  hidden: number;
}

/**
 * The board fields a lane draws nothing from, and that change on every data
 * update: the other lanes, the counts above them (a lane's own hidden count
 * comes as its `hidden` prop), and the store's snapshot,
 * of which a lane reads only `ready` and `loadMoreDone`. Any other field is
 * compared, so one added later makes the lane draw again rather than go stale.
 */
const LANE_BLIND: ReadonlySet<string> = new Set(["lanes", "hidden", "total", "tasks", "searchStatus"]);

function sameLaneBoard(last: BoardController, next: BoardController): boolean {
  if (last === next) return true;
  if (last.tasks.ready !== next.tasks.ready || last.tasks.loadMoreDone !== next.tasks.loadMoreDone) return false;
  const keys = Object.keys(next) as (keyof BoardController)[];
  return keys.length === Object.keys(last).length && keys.every((key) => LANE_BLIND.has(key) || last[key] === next[key]);
}

function sameLaneProps(last: DesktopLaneProps, next: DesktopLaneProps): boolean {
  const keys = Object.keys(next) as (keyof DesktopLaneProps)[];
  return keys.length === Object.keys(last).length && keys.every((key) => (key === "board" ? sameLaneBoard(last.board, next.board) : last[key] === next[key]));
}

/** How far the bottom sheet stands over the lanes, for each lane's list end and new-cards pill. */
export interface LaneRoom {
  get(): number;
  set(room: number): void;
  subscribe(listener: () => void): () => void;
}

export function createLaneRoom(): LaneRoom {
  let room = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => room,
    set(next) {
      if (next === room) return;
      room = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function useLaneRoom(room: LaneRoom): number {
  return useSyncExternalStore(room.subscribe, room.get, room.get);
}

/** The end of a lane's list: room to scroll its last card above the sheet. */
function LaneRoomSpacer(props: { room: LaneRoom; lane: LaneId }) {
  const room = useLaneRoom(props.room);
  return room > 0 ? <View testID={`lane-room-${props.lane}`} pointerEvents="none" style={{ height: room }} /> : null;
}

/** The new-cards pill, lifted above the sheet when it points down. */
function RoomPill(props: React.ComponentProps<typeof NewCardsPill> & { room: LaneRoom; below: boolean }) {
  const { room: store, below, ...pill } = props;
  const room = useLaneRoom(store);
  return <NewCardsPill {...pill} inset={pill.inset + (below ? room : 0)} />;
}

function CollapseCountdown({ deadline, label, theme }: { deadline: number; label(seconds: number): string; theme: PluginTheme }) {
  const [seconds, setSeconds] = useState(() => Math.ceil((deadline - Date.now()) / 1000));
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds(Math.ceil((deadline - Date.now()) / 1000)), deadline - Date.now() - (seconds - 1) * 1000);
    return () => clearTimeout(timer);
  }, [deadline, seconds]);
  return seconds > 0 ? <Text style={{ color: theme.colors.accent, fontSize: F.sm, textAlign: "center", marginTop: 8 }}>{label(seconds)}</Text> : null;
}

/** A lane draws again only when its own cards, its size or what its cards show changed, not when another lane did. */
const DesktopLane = memo(DesktopLaneView, sameLaneProps);

function DesktopLaneView(props: DesktopLaneProps) {
  const { lane, board, theme } = props;
  const [refreshing, setRefreshing] = useState(false);
  const scale = useTasksFontScale();
  const colors = theme.colors;
  const palette = boardPalette(theme);
  const strings = board.strings;
  const ready = board.tasks.ready;
  const name = strings.lanes[lane.id];
  const count = lane.cards.length;
  const titleSize = laneTitle().size;
  const countStyle = { fontSize: titleSize, color: colors.foregroundMuted, fontVariant: ["tabular-nums" as const] };
  const isFresh = useFreshIds(
    lane.cards.map(searchMessageKey),
    ready,
    board.scope,
  );
  const reduced = useReducedMotion();
  const hideSubtasks = board.params.hideSubtasks ?? board.defaults.hideSubtasks;
  const [fill, dispatchFill] = useReducer(
    (state: { hideSubtasks: boolean; holding: boolean }, action: { type: "switch"; hideSubtasks: boolean } | { type: "release" }) => {
      if (action.type === "switch") return { hideSubtasks: action.hideSubtasks, holding: true };
      return state.holding ? { ...state, holding: false } : state;
    },
    { hideSubtasks, holding: true },
  );
  if (fill.hideSubtasks !== hideSubtasks) dispatchFill({ type: "switch", hideSubtasks });
  const delayFill = Platform.OS !== "web" && !reduced && fill.holding;
  useEffect(() => {
    if (!delayFill) return;
    const timer = setTimeout(() => dispatchFill({ type: "release" }), LANE_FILL_MS);
    return () => clearTimeout(timer);
  }, [delayFill, fill.hideSubtasks]);
  // New tasks: seen once on screen; until then the list's pill, or the collapsed lane's dot, says so.
  const unseen = useUnseenCards(board.hostId, lane.id);
  const arrivalIds = useCollapsedArrivals(props.arrivals, lane.id);
  const seen = useSeenCards(board.hostId, lane.id, board.visible && props.inView && !props.collapsed);
  const listRef = useRef<NativeFlatList<TaskCard> | null>(null);
  const pillRef = useRef<View | null>(null);
  // Cards that change lanes fly to the list, or to the pill of a collapsed lane.
  useLaneTarget(
    lane.id,
    () => (props.collapsed ? pillRef.current : scrollNode(listRef.current)),
    (offset) => listRef.current?.scrollToOffset({ offset, animated: false }),
  );
  const covered = useLaneCovered(lane.id);
  const { listRef: publish } = props;
  const setList = useCallback(
    (list: NativeFlatList<TaskCard> | null) => {
      listRef.current = list;
      publish(list);
    },
    [publish],
  );
  // No clock in here: a tick reaches the timer texts, not the list and its rows.
  const { focusIndex, currentId, callbacks } = props;
  const { highlighted, stop, read, unread, unarchive, archive, expandedTodo, expandedSubtasks, fields } = board;
  const extraData = useMemo(
    () => ({ focusIndex, highlighted, stop, read, unread, unarchive, archive, expandedTodo, expandedSubtasks, fields, currentId }),
    [focusIndex, highlighted, stop, read, unread, unarchive, archive, expandedTodo, expandedSubtasks, fields, currentId],
  );
  // The task whose cell rises while its card's details or corner hint shows (`RaisableCell`).
  const [raisedCell, setRaisedCell] = useState<string | null>(null);
  const raiseCell = useCallback((key: string, open: boolean) => setRaisedCell((current) => (open ? key : current === key ? null : current)), []);
  const renderItem = useCallback(
    ({ item, index }: { item: TaskCard; index: number }) => (
      <CardCell
        board={board}
        card={item}
        theme={theme}
        compact={false}
        focused={focusIndex === index}
        current={currentId === searchMessageKey(item)}
        fresh={isFresh(searchMessageKey(item))}
        callbacks={callbacks}
      />
    ),
    [board, theme, focusIndex, currentId, isFresh, callbacks],
  );

  // Taps that a quick swipe starting on them must not fire (see `useTap`).
  const headerTap = useTap();
  const collapseTap = useTap();
  const markReadTap = useTap();
  const blankTap = useTap();
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const canFold = ready && !lane.loading && !props.collapsed;
  useEffect(() => {
    if (!canFold) lastTap.current = null;
  }, [canFold]);
  // Browsers select text on the second mouse down, before onPress folds the lane.
  const foldMouseProps = canFold && Platform.OS === "web" ? {
    onMouseDown(event: React.MouseEvent) {
      if (event.button === 0 && event.detail === 2) event.preventDefault();
    },
  } : null;
  const pressBlank = (event: GestureResponderEvent) => {
    const { pageX, pageY, detail } = event.nativeEvent as GestureResponderEvent["nativeEvent"] & { detail?: number };
    blankTap.tap(() => {
      props.onBlank();
      if (Platform.OS === "web") {
        if (detail === 2) props.onToggle();
        return;
      }
      const time = Date.now();
      const previous = lastTap.current;
      if (previous && time - previous.time <= 300 && Math.hypot(pageX - previous.x, pageY - previous.y) <= 16) {
        lastTap.current = null;
        props.onToggle();
        return;
      }
      lastTap.current = { time, x: pageX, y: pageY };
    })!(event);
  };
  const drawn = useDrawnOnce(props.inView);
  const shown = props.collapsed ? LANES.collapsed : props.width;
  const resized = useLaneWidth(shown, props.sizing);
  const slide = useLaneSlide(props.enter ? "enter" : props.leaving ? "leave" : null, shown + LANES.gap);
  // The lane's clip eases to its width; the strip or list inside it has its own at once.
  const clip = (content: React.ReactNode) => (
    <Animated.View
      testID={`lane-${lane.id}`}
      pointerEvents={props.leaving ? "none" : "auto"}
      aria-hidden={props.leaving}
      accessibilityElementsHidden={props.leaving}
      importantForAccessibility={props.leaving ? "no-hide-descendants" : "auto"}
      style={{ width: resized.width, flexShrink: 0, minHeight: 0, borderRadius: PANEL_RADIUS, overflow: "hidden" }}
    >
      <Animated.View testID={`lane-surface-${lane.id}`} style={{ width: shown, flex: 1, minHeight: 0, borderRadius: PANEL_RADIUS, backgroundColor: palette.panel, overflow: "hidden", transform: [{ translateX: slide }] }}>
        <LaneFlashFill id={lane.id} color={colors.accent} />
        <LaneSwap key={props.collapsed ? "strip" : "list"} fade={resized.moving} width={shown}>
          {content}
        </LaneSwap>
      </Animated.View>
    </Animated.View>
  );

  if (props.collapsed) {
    return clip(
      <HoverPressable hoverTheme={theme}
        ref={pillRef}
        lift={false}
        accessibilityRole="button"
        accessibilityLabel={`${strings.expand}: ${name}${arrivalIds.length ? `, ${strings.newTasks(arrivalIds.length)}` : ""}`}
        {...collapseTap.pressIn}
        onPress={collapseTap.tap(props.onToggle)}
        style={(hovered, pressed) => ({
          width: LANES.collapsed,
          alignItems: "center",
          gap: 10,
          paddingVertical: 11,
          borderRadius: PANEL_RADIUS,
          backgroundColor: pressed ? palette.panelHover : undefined,
          boxShadow: surfaceLift(hovered, false).shadow ? taskTokens(theme).card.buttonShadowHover : undefined,
        })}
      >
        <StatusIcon kind={LANE_STATUS[lane.id]} size={14} theme={theme} animated={board.visible} />
        <VerticalLabel text={name} color={colors.foreground} language={board.language} />
        {ready ? <RollingCount value={count} scope={board.scope} align="center" style={countStyle} /> : <Text style={countStyle}>{""}</Text>}
        <NewCardsDot on={unseen.length > 0 && arrivalIds.length === 0} hue={laneHue(theme, lane.id)} testID={`lane-new-dot-${lane.id}`} />
        <CollapsedArrivalMarker ids={arrivalIds} theme={theme} lane={lane.id} />
      </HoverPressable>,
    );
  }

  const readableCards = lane.id === "review" && ready ? lane.cards.filter(card =>
    card.readable && cardActions(card, callbacks).onRead && !taskOperationIssue(card, "read")
    && !read.pending(readKey(card)) && !(card.subagent && board.subagentArchive.pending(readKey(card))),
  ) : [];
  const Header = Platform.OS === "web" ? View : Pressable;
  const loadingFirst = !ready || !drawn || (lane.initialLoading && count === 0);
  return clip(
    <View style={{ width: props.width, minHeight: 0, borderRadius: PANEL_RADIUS, overflow: "hidden" }}>
      <Header
        accessible={false}
        {...(Platform.OS === "web" ? {} : { ...headerTap.pressIn, onPress: headerTap.tap(props.onBlank) })}
        testID={`lane-header-${lane.id}`}
        style={{ height: taskControlHeight(40, scale), flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 14, paddingRight: 8 }}
      >
        <StatusIcon kind={LANE_STATUS[lane.id]} size={14} theme={theme} animated={board.visible} />
        <Text style={{ fontSize: titleSize, fontWeight: "500", color: colors.foreground }}>{name}</Text>
        {ready ? (
          <RollingCount value={count} scope={board.scope} style={countStyle} />
        ) : (
          <View style={{ width: 14, height: 10, borderRadius: 2, backgroundColor: colors.surface2 }} />
        )}
        <View style={{ flex: 1 }} />
        {isHistoryLane(lane.id) ? (
          <Text style={{ fontSize: F.sm, color: colors.foregroundMuted }}>{strings.windows[board.params.doneWindow ?? board.defaults.doneWindow]}</Text>
        ) : null}
        {readableCards.length > 0 ? (
          <HoverPressable hoverTheme={theme}
            accessibilityRole="button"
            accessibilityLabel={strings.markFilteredRead}
            {...tipProps(strings.markFilteredRead)}
            {...markReadTap.pressIn}
            onPress={markReadTap.tap(() => {
              for (const card of readableCards) cardActions(card, callbacks).onRead?.(card);
            })}
            panelBackground={palette.panel}
            style={laneHeaderButtonStyle}
          >
            <Icon name="CheckCheck" size={14} color={colors.foregroundMuted} />
          </HoverPressable>
        ) : null}
        <HoverPressable hoverTheme={theme}
          accessibilityRole="button"
          accessibilityLabel={strings.collapse}
          {...tipProps(strings.collapseTip)}
          {...collapseTap.pressIn}
          onPress={collapseTap.tap(props.onToggle)}
          panelBackground={palette.panel}
          style={laneHeaderButtonStyle}
        >
          <Icon name="FoldHorizontal" size={14} color={colors.foregroundMuted} />
        </HoverPressable>
      </Header>
      {loadingFirst ? (
        <View style={{ ...SKELETON_PAD, paddingBottom: 8, gap: 12 }}>
          {[0, 1, 2].map((index) => (
            <SkeletonCard key={index} index={index} theme={theme} opacity={props.breathing} />
          ))}
        </View>
      ) : (
        <RaiseCell.Provider value={raiseCell}>
        <RaisedCellKey.Provider value={raisedCell}>
        <FlatList<TaskCard>
          {...laneScrollProps}
          CellRendererComponent={RaisableCell}
          {...(Platform.OS === "ios" ? {
            refreshing,
            alwaysBounceVertical: true,
            onRefresh: () => {
              if (refreshing) return;
              setRefreshing(true);
              void Promise.resolve().then(board.tasks.refresh).catch(() => "failed").finally(() => setRefreshing(false));
            },
          } : null)}
          ref={setList}
          style={covered ? HIDDEN : undefined}
          viewabilityConfigCallbackPairs={seen.viewabilityConfigCallbackPairs}
          data={lane.cards}
          keyExtractor={searchMessageKey}
          extraData={extraData}

          renderItem={renderItem}
          ItemSeparatorComponent={Separator}
          contentContainerStyle={{ ...LANE_PAD, paddingTop: Platform.OS === "web" ? 4 : 2, paddingBottom: 8, flexGrow: 1 }}
          initialNumToRender={8}
          maxToRenderPerBatch={LANE_BATCH}
          windowSize={7}
          updateCellsBatchingPeriod={delayFill ? LANE_FILL_MS : undefined}
          onScrollBeginDrag={delayFill ? () => dispatchFill({ type: "release" }) : undefined}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            // Variable heights: jump near it, then try again once laid out.
            listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
            setTimeout(() => {
              try {
                listRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: true });
              } catch {
                // Give up quietly: the card is still highlighted.
              }
            }, 50);
          }}
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (!board.params.query.trim() && isHistoryLane(lane.id) && lane.hasMore && !lane.loading) board.tasks.loadMoreDone();
          }}
          ListEmptyComponent={
            <Pressable accessible={false} disabled={!canFold} {...blankTap.pressIn} {...foldMouseProps} onPress={pressBlank} testID={`lane-empty-${lane.id}`}>
              <BoardEmptyState
                theme={theme}
                icon={LANE_EMPTY_ICON[lane.id]}
                title={strings.laneEmpty[lane.id]}
                hint={strings.laneEmptyHint[lane.id]}
                narrow
                style={{ marginTop: 36 }}
              >
                {props.collapseAt ? <CollapseCountdown key={props.collapseAt} deadline={props.collapseAt} label={strings.emptyLanes.countdown} theme={theme} /> : null}
              </BoardEmptyState>
            </Pressable>
          }
          ListFooterComponentStyle={{ flexGrow: 1 }}
          ListFooterComponent={
            <>
              {/* Both history lanes can have no visible matches while later pages still have some. */}
              {!board.params.query.trim() && isHistoryLane(lane.id) && (lane.hasMore || lane.loading) ? (
                <LoadMoreRow shown={count} sortedLoadedOnly={sortsLoadedOnly(board.params.sort)} loading={lane.loading} onPress={board.tasks.loadMoreDone} theme={theme} strings={strings} />
              ) : null}
              <LaneFilterHint board={board} lane={lane.id} count={props.hidden} theme={theme} />
              <Pressable
                accessible={false}
                {...blankTap.pressIn}
                {...foldMouseProps}
                onPress={canFold ? pressBlank : blankTap.tap(props.onBlank)}
                testID={`lane-blank-${lane.id}`}
                style={{ flexGrow: 1, minHeight: Platform.OS === "web" ? 0 : 48 }}
              />
              <LaneRoomSpacer room={props.room} lane={lane.id} />
            </>
          }
        />
        </RaisedCellKey.Provider>
        </RaiseCell.Provider>
      )}
      {loadingFirst ? null : (
        <RoomPill
          room={props.room}
          count={unseen.length}
          direction={pillDirection(lane.cards, unseen, seen.firstShown())}
          inset={pillDirection(lane.cards, unseen, seen.firstShown()) === "up" ? taskControlHeight(40, scale) + 8 : 12}
          below={pillDirection(lane.cards, unseen, seen.firstShown()) !== "up"}
          hue={laneHue(theme, lane.id)}
          theme={theme}
          strings={strings}
          onPress={() => {
            const index = lane.cards.findIndex((card) => searchMessageKey(card) === unseen[0]);
            if (index < 0) return;
            try {
              listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: !reduced });
            } catch {
              // Not laid out yet: `onScrollToIndexFailed` gets it there.
            }
          }}
          testID={`lane-new-pill-${lane.id}`}
        />
      )}
    </View>,
  );
}

