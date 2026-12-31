import { chatTarget } from "../cards/detail-chat";
import { SidebarFilePanel } from "../../details/file-preview";
import { useHomeDirectory } from "../../state/home-directory";
import { useDetailTimeline } from "../data/todo-summary";
import { canWriteBoard, ownsBoard } from "./access";
import { selectionWithoutComposer } from "../../components/selection-actions";
import { PreferenceSyncSlot } from "../../state/preference-sync-slot";
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SHEET_EDGE, SHEET_SURFACE_INSET, SHEET_SURFACE_PADDING } from "../../ui/tokens/sheet";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { tipProps } from "../cards/card-hints";
import { TaskText as Text, HOST_FONT as F, HOST_LINE, useTasksFontScale, taskControlHeight } from "../typography";
import { useHover } from "../../ui/use-hover";
import { usePressCue } from "../cards/action-pressable";
import { hoverFill } from "../hover-fill";
import { HoverControl } from "../hover-control";
import { BrandMark, DETAIL_CARD, DetailActionBar, DetailCard, detailGutter, detailScrollProps, outsideIndicator, ProjectIcon, requestInSection, RoundIcon, StatusIcon, TagMark, TaskDetailCards, taskTokens, tildePath, type DetailNotice, type TaskTokens } from "../cards";
import { TASK_TOOLBAR_METRICS } from "../toolbar-metrics";
import { LANE_STATUS, searchMessageKey, taskKey, turnRunning, type LaneId, type TaskCard } from "../model";

import { cardActions } from "../actions/card-actions";
import { activeStopChildren } from "../actions/stop-targets";
import { SheetFoot, SheetScrollRoom } from "../sheet-motion";
import { useFirstPrompt } from "../data/first-prompt";
import { lastHumanMessageVersion, useLastHumanMessage } from "../data/last-human-message";
import { lastMessageVersion, useLastMessage } from "../data/last-message";
import { detailsShowNote, useQuestionContext } from "../data/question-context";
import { useSessionTokens } from "../data/session-tokens";
import { useSubagentTimeline } from "../data/subagent-timeline";
import { FILTER_GROUP_ORDER, FILTER_ICONS, buildFilterOptions, clearedParams, filterSummary, shownFilterOptions, toggleProject, type FilterOption, type ShownFilterOptions } from "./filter-options";
import { detailStop, RollingCount, RollingTotal } from "./board-parts";
import { useRequestProjectIcons } from "./project-icons";
import { toggleItem, toggleLabelItem } from "./params";
import { matchesSearch, searchWords } from "./search";
import type { SelectionAction, SidebarSelection } from "./sidebar-model";
import { findCard, type BoardController } from "./use-board";
import { selectedCard } from "./selected-card";
import { CardContextMenu } from "../cards/card-menu";
import { cardStrings } from "../cards/strings";
import { archivable, archiveOnHost, openOnHost, openParent, parentOpensInPaseo, pressOnHost, readKey, remoteCard, remoteUnarchiveBlocked, revealOnHost, type TaskHost } from "../model";
import { useTitleUpdateState } from "../actions/title-update";
import { cardApi } from "../data/route-owner";

type GroupKind = (typeof FILTER_GROUP_ORDER)[number];
const GROUP_KINDS: readonly GroupKind[] = FILTER_GROUP_ORDER;

export interface DetailsSidebarProps {
  board: BoardController;
  theme: PluginTheme;
  selection: SidebarSelection;
  dispatch(action: SelectionAction): void;
  /** A stat was pressed: show that lane. */
  onLane(lane: LaneId): void;
  /** A parent or subtask in the details: scroll the board to it. `via`: the host of the card shown; none for the board's own. */
  onReveal(agentId: string, via?: TaskHost, subagentParentId?: string | null): void;
  /** Touch sizes (a tablet). */
  touch: boolean;
  /** False leaves out the status counts (a bottom sheet showing a card, where room is short). Default true. */
  stats?: boolean;
  /** Scroll the whole column as one whatever its height (a bottom sheet: its handle, not the header, is what stays). */
  scrollAll?: boolean;
  tabs?: boolean;
  chat?: ReturnType<typeof useDetailChat>;
  sheetToggle?: { full: boolean; label: string; onPress(): void };
  onSheetClose?(): void;
  testID?: string;
}

/**
 * The sidebar's column (`docs/prototypes/task-details-sidebar.md`): the
 * status counts always on top; under them the board's groups while no card
 * is chosen, or the chosen card's details as one card, its header pinned and
 * the sections under it scrolling.
 */
export const DetailsSidebar = memo(DetailsSidebarView);

/**
 * The board fields a card's details draw nothing from: the lanes, beyond
 * whether the card is in them, the counts and the store's snapshot. Every
 * running agent's update changes them, and drew the open card again each
 * time, 25-60 ms on an Android foldable. Any other field is compared, so one
 * added later draws the details again rather than leaving them stale.
 */
const DETAILS_BLIND: ReadonlySet<string> = new Set(["lanes", "hidden", "hiddenSubtasks", "total", "tasks", "searchStatus"]);

/** The board as a card's details read it: equal but for `DETAILS_BLIND` (the caller compares the card itself). */
export function sameDetailsBoard(last: BoardController, next: BoardController): boolean {
  if (last === next) return true;
  if (last.tasks.ready !== next.tasks.ready) return false;
  const fields = Object.keys(next) as (keyof BoardController)[];
  return fields.length === Object.keys(last).length && fields.every((key) => DETAILS_BLIND.has(key) || last[key] === next[key]);
}

/** The action bar's part of a card's details: what it can do now. */
function detailActions(board: BoardController, card: TaskCard) {
  const local = !remoteCard(card);
  const actions = cardActions(card, board.callbacks);
  return {
    card,
    language: board.language,
    strings: board.strings.sidebar,
    onOpen: board.callbacks.onOpen,
    stop: detailStop(board, card),
    permissionButtons: board.buttonsFor(card),
    submitQuestions: canWriteBoard(card.host) ? board.submitQuestions : undefined,
    questionDialog: board.questionDialog,
    onPermission: (button: Parameters<NonNullable<typeof board.callbacks.onPermission>>[1]) => board.callbacks.onPermission?.(card, button),
    unarchive: card.subagent
      ? (local && ownsBoard() ? { pending: () => board.subagentArchive.pending(readKey(card)), press: () => board.subagentArchive.unarchive(card) } : null)
      : (board.unarchive.availableOn(card.host) ? board.unarchive : null),
    archive: card.subagent
      ? (local && ownsBoard() ? { pending: () => board.subagentArchive.pending(readKey(card)) || board.read.pending(readKey(card)) || (board.unread?.pending(readKey(card)) ?? false), press: () => board.subagentArchive.archive(card) } : null)
      : canWriteBoard(card.host) && board.callbacks.onArchive ? board.archive : null,
    markRead: actions.onRead
      ? (card.subagent ? { pending: (key: string) => board.read.pending(key) || board.subagentArchive.pending(key), press: board.read.press } : board.read)
      : null,
    markUnread: actions.onUnread
      ? (card.subagent && board.unread ? { pending: (key: string) => board.unread.pending(key) || board.subagentArchive.pending(key), press: board.unread.press } : board.unread ?? null)
      : null,

  };
}

function DetailsSidebarView(props: DetailsSidebarProps) {
  const { board, theme, selection, dispatch } = props;
  const tokens = taskTokens(theme);
  // Pixel-by-pixel resizes only change the browser's layout, not this subtree.
  const [layout, setLayout] = useState({ short: false, wide: false });
  // A menu is for a task on the host of the card shown (it, or one of its subtasks): another host's or parent's same-id card is not it.
  const [menu, setMenu] = useState<{ id: string; host: string | null; subagentParentId: string | null; updatedAt?: string; point: { x: number; y: number } } | null>(null);
  const shownHost = selection.host ?? null;
  const openMenu = useCallback(
    (id: string, point: { x: number; y: number }, subagentParentId: string | null = null) => {
      const target = board.cardOn(id, shownHost, subagentParentId);
      setMenu({ id, host: shownHost, subagentParentId, updatedAt: target?.subagent ? target.timing.updatedAt : undefined, point });
    },
    [board.cardOn, shownHost],
  );
  const card = selectedCard(board, selection);
  useParentTitle(board, card);
  const shown = card && selection.id ? findCard(board.lanes, selection.id, shownHost, selection.subagentParentId ?? null) !== null : false;
  const back = selection.back[selection.back.length - 1];
  const backId = back?.id;
  const backCard = back ? board.cardOn(back.id, back.host ?? null, back.subagentParentId ?? null) : undefined;
  const rawMenuCard = menu ? board.cardOn(menu.id, menu.host, menu.subagentParentId) : undefined;
  const menuCard = rawMenuCard && (!menu?.updatedAt || rawMenuCard.timing.updatedAt === menu.updatedAt) ? rawMenuCard : undefined;

  const showStats = props.stats !== false;
  // The counts' summary and the groups read the same options: built once here, and only while one of them is shown.
  const optionsShown = showStats || card === undefined;
  const showEmpty = board.showEmptyGroups;
  const options = useMemo(() => (optionsShown ? shownFilterOptions(buildFilterOptions(board.tasks, board.params, board.hosts.options), showEmpty) : null), [optionsShown, board.tasks, board.params, board.hosts.options, showEmpty]);

  // A short column (an iPad in landscape, a low window) has no room to hold
  // the header still: the fixed part left the sections a strip of 80. There
  // the whole column scrolls as one.
  // A wide sheet lays a card out in two columns that scroll on their own, so the header stays in view.
  const tabs = props.tabs === true && card !== undefined;
  const columns = !tabs && props.scrollAll === true && card !== undefined && layout.wide;
  const short = !tabs && !columns && (props.scrollAll === true || layout.short);
  const tabletSheet = props.touch && props.scrollAll === true;
  const content = (
    <>
      {menu && menuCard ? <SidebarCardMenu board={board} card={menuCard} theme={theme} point={menu.point} onClose={() => setMenu(null)} /> : null}
      {showStats ? <StatsCard board={board} options={options!} theme={theme} tokens={tokens} onLane={props.onLane} onClose={card === undefined ? props.onSheetClose : undefined} touch={props.touch} tabletSheet={tabletSheet} /> : null}
      {card ? (
        <SidebarDetails
          board={board}
          card={card}
          shown={shown}
          backId={backId}
          backCard={backCard}
          theme={theme}
          dispatch={dispatch}
          onReveal={props.onReveal}
          onMenu={openMenu}
          touch={props.touch}
          sheetToggle={props.sheetToggle}
          onSheetClose={props.onSheetClose}
          questionActionsInHeader={!tabs && !!props.onSheetClose}
          actions={!tabs && props.onSheetClose ? false : undefined}
          scrollBody={!short && !columns && !tabs}
          columns={columns}
          tabs={tabs}
          chat={props.chat}
          tab={selection.tab}
          scrollHeader={tabs && (props.touch || layout.short || props.scrollAll === true)}
        />
      ) : (
        <GroupCard board={board} options={options!} theme={theme} tokens={tokens} touch={props.touch} tabletSheet={tabletSheet} />
      )}
    </>
  );
  const sheetActions = !tabs && card && props.onSheetClose && !requestInSection(card, board.buttonsFor(card)) ? <SheetFoot><DetailActionBar {...detailActions(board, card)} theme={theme} sidebar onClose={props.onSheetClose} horizontalInset={Platform.OS === "web" ? DETAIL_CARD.padH : SHEET_EDGE - SHEET_SURFACE_INSET} /></SheetFoot> : null;
  // Whether the column's size can change what it draws. A touch card in tabs
  // (the tablet's sheet and floating panel) ignores it: there the layout that
  // follows a card's first frame only drew the whole card again, the same,
  // for 70 ms on an Android foldable, and the sheet waited for it to slide in.
  const layoutUsed = card ? (tabs ? !(props.touch || props.scrollAll === true) : true) : props.scrollAll !== true;
  const usedNow = useRef(layoutUsed);
  usedNow.current = layoutUsed;
  // The last size measured while it was not used; taken once it is.
  const measured = useRef(layout);
  useLayoutEffect(() => {
    if (!layoutUsed) return;
    const next = measured.current;
    setLayout((was) => was.short === next.short && was.wide === next.wide ? was : next);
  }, [layoutUsed]);
  const onLayout = (event: { nativeEvent: { layout: { width: number; height: number } } }) => {
    const height = Math.round(event.nativeEvent.layout.height);
    const short = height > 0 && height < SHORT_COLUMN;
    const wide = Math.round(event.nativeEvent.layout.width) >= SHEET_COLUMNS;
    measured.current = { short, wide };
    if (usedNow.current) setLayout((was) => was.short === short && was.wide === wide ? was : { short, wide });
  };
  const selectionIdentity = selection.id === null
    ? null
    : selection.subagentParentId != null
      ? `${selection.host ?? ""}\u0000${selection.id}\u0000sub\u0000${selection.subagentParentId}`
      : `${selection.host ?? ""}\u0000${selection.id}`;
  if (short) {
    const parked = outsideIndicator(props.scrollAll === true && props.touch === true);
    return (
      <View {...selectionWithoutComposer} style={{ flex: 1, minHeight: 0 }} onLayout={onLayout} testID={props.testID ?? "details-sidebar"}>
        {/* Keyed by the card: a jump to the parent or back starts at the top. */}
        <SidebarFilePanel taskId={selectionIdentity}>
          <SheetScrollRoom>
            <ScrollView key={selectionIdentity ?? ""} style={{ flex: 1, marginRight: parked?.marginRight ?? 0 }} contentContainerStyle={{ gap: DETAIL_CARD.gap, paddingRight: parked?.paddingRight ?? 0 }} {...detailScrollProps("column")} testID="details-sidebar-scroll">
              {content}
            </ScrollView>
          </SheetScrollRoom>
          {sheetActions}
        </SidebarFilePanel>
      </View>
    );
  }
  return (
    <View {...selectionWithoutComposer} style={{ flex: 1, minHeight: 0, gap: DETAIL_CARD.gap }} onLayout={onLayout} testID={props.testID ?? "details-sidebar"}>
      {/* A tabbed card gives up the room inside, above its own foot. */}
      <SidebarFilePanel taskId={selectionIdentity}>
        {columns ? <SheetScrollRoom>{content}</SheetScrollRoom> : content}
        {sheetActions}
      </SidebarFilePanel>
    </View>
  );
}

interface SidebarDetailsProps {
  board: BoardController;
  card: TaskCard;
  /** In the lanes the filters leave; a hidden card says so. */
  shown: boolean;
  backId: string | undefined;
  backCard: TaskCard | undefined;
  theme: PluginTheme;
  dispatch(action: SelectionAction): void;
  onReveal(agentId: string, via?: TaskHost, subagentParentId?: string | null): void;
  onMenu(id: string, point: { x: number; y: number }, subagentParentId?: string | null): void;
  touch: boolean;
  sheetToggle?: { full: boolean; label: string; onPress(): void };
  onSheetClose?(): void;
  questionActionsInHeader?: boolean;
  actions: false | undefined;
  scrollBody: boolean;
  columns: boolean;
  tabs: boolean;
  chat?: ReturnType<typeof useDetailChat>;
  tab: SidebarSelection["tab"];
  scrollHeader: boolean;
}

/**
 * The chosen card's details. The column around them draws again for every
 * board change (its counts follow the lanes); the details only for their own
 * card or what they read of the board (`sameDetailsBoard`), in the sheet and
 * the side panels alike.
 */
const SidebarDetails = memo(SidebarDetailsView, (last: SidebarDetailsProps, next: SidebarDetailsProps) => {
  const keys = Object.keys(next) as (keyof SidebarDetailsProps)[];
  return keys.length === Object.keys(last).length && keys.every((key) => (key === "board" ? sameDetailsBoard(last.board, next.board) : last[key] === next[key]));
});

// A local task has no host in its card key. Include the actual chat host too.
function chatKey(host: string, card: TaskCard) {
  return `${host}\u0000${searchMessageKey(card)}`;
}

export function cardChatRequest(board: BoardController, card: TaskCard) {
  const host = board.chatFirst && board.visible && chatTarget(card, board.hostId);
  return host ? { target: chatKey(host, card) } : undefined;
}

/** Owned by the layout, not a sidebar that can remount during resize. */
export function useDetailChat(board: BoardController, card: TaskCard | undefined, request: SidebarSelection["chatRequest"], open = true) {
  const host = card && chatTarget(card, board.hostId);
  const target = host && card ? chatKey(host, card) : null;
  const [choice, choose] = useState({ request, open, selected: open && request?.target === target ? target : null });
  // Consume the press even if the task disappeared. Back, reconnects and
  // reopening the panel must never turn an old press into a new chat.
  if (request !== choice.request) {
    choose({ request, open, selected: open && request?.target === target ? target : null });
  } else if (choice.open !== open || (choice.selected !== null && choice.selected !== target)) {
    // Keep chat on the outgoing frame instead of starting summary reads during slide-out.
    choose({ request, open, selected: !open && choice.selected === target ? target : null });
  }
  const preview = choice.selected !== null && choice.selected === target;
  return useMemo(() => ({
    host: board.visible ? host : undefined,
    preview,
    setPreview: (show: boolean) => choose({ request, open, selected: show ? target : null }),
  }), [board.visible, host, preview, request, open, target]);
}

function SidebarDetailsView(props: SidebarDetailsProps) {
  const { board, card, dispatch } = props;
  const strings = board.strings.sidebar;
  const archivedLaneHidden = !props.shown && card.lane === "archived" && !board.showArchived;
  const outsideHistoryWindow = !props.shown
    && (card.lane === "archived" || card.lane === "done")
    && board.params.doneWindow !== "all"
    && (card.lane !== "archived" || board.showArchived)
    && !board.inUnfilteredWindow(card);

  const notice: DetailNotice | null = props.shown
    ? null
    : archivedLaneHidden
      ? { icon: "Archive", text: board.strings.archivedLane.hint, action: { label: board.strings.archivedLane.row, onPress: () => board.setShowArchived(true) } }
      : outsideHistoryWindow
        ? { icon: "Clock", text: board.strings.archivedLane.outsideWindow, action: { label: board.strings.archivedLane.showAllHistory, onPress: () => board.setParams((params) => ({ ...params, doneWindow: "all" })) } }
        : { icon: "EyeOff", text: strings.hidden, action: { label: board.strings.clearFilters, onPress: () => board.setParams((params) => ({ ...clearedParams(params), hideSubtasks: false })) } };
  const chat = props.chat;
  const { firstPrompt, humanMessage, lastMessage, sessionTokens, questionContext, todo } = useDetailReads(board, card, chat?.preview);
  return (<>
    <PreferenceSyncSlot />
    <TaskDetailCards
      key={props.tabs ? searchMessageKey(card) : undefined}

      chat={chat}
      // Translation runs through this plugin's server (free service or the configured endpoint)
      // and does not read the card's daemon, so another host's card translates too.
      translationAgentId={card.subagent ? card.parent?.id ?? card.id : card.id}
      {...detailActions(board, card)}
      searchQuery={board.params.query}
      theme={props.theme}
      touch={props.touch}
      clock={board.clock}
      onClose={() => dispatch({ type: "clear" })}
      onMenu={(point) => props.onMenu(card.id, point, card.subagent ? card.parent?.id ?? "" : null)}
      sheetToggle={props.sheetToggle}
      onSheetClose={props.onSheetClose}
      questionActionsInHeader={props.questionActionsInHeader}
      back={props.backId ? { title: props.backCard?.title ?? cardStrings(board.language).parentUnknown, onPress: () => dispatch({ type: "back" }) } : null}
      notice={notice}
      onJump={(agentId) => {
        dispatch({ type: "jump", id: agentId });
        // The parent or Paseo subtask runs on the host of the card shown (always a real agent).
        props.onReveal(agentId, card.host, null);
      }}
      onSubtaskMenu={props.onMenu}
      titleUpdates={cardActions(card, board.callbacks).titleUpdates}
      todo={todo}
      firstPrompt={firstPrompt}
      sessionTokens={sessionTokens}
      humanMessage={humanMessage}
      lastMessage={lastMessage}
      questionContext={questionContext}
      actions={props.actions}
      scrollBody={props.scrollBody}
      columns={props.columns}
      tabs={props.tabs}
      startAtMessageEnd={props.tabs && !props.sheetToggle}
      initialTab={props.tab}
      onTabChange={(tab) => dispatch({ type: "tab", tab })}
      scrollHeader={props.scrollHeader}
    />
  </>);
}

function SidebarCardMenu(props: { board: BoardController; card: TaskCard; theme: PluginTheme; point: { x: number; y: number }; onClose(): void }) {
  const { board, card } = props;
  const callbacks = { ...board.callbacks, ...cardActions(card, board.callbacks) };
  const titleUpdates = callbacks.titleUpdates;
  const title = useTitleUpdateState(titleUpdates, card.id);
  const children = activeStopChildren(card).length;
  const canStop = !card.subagent && (card.stoppable || children > 0) && !!callbacks.onStop;
  return <CardContextMenu point={props.point} card={card} theme={props.theme} strings={cardStrings(board.language)} onClose={props.onClose} actions={{
    autoTitle: titleUpdates ? () => titleUpdates.start(card.id) : undefined,
    autoTitlePending: title.state === "running" || titleUpdates?.revealing().has(card.id),
    open: callbacks.onOpen && !card.subagent ? () => openOnHost(card.id, card, callbacks.onOpen) : undefined,
    openParent: callbacks.onOpen && parentOpensInPaseo(card) ? () => openParent(card, callbacks.onOpen) : undefined,
    revealParent: card.parent ? () => revealOnHost(card.parent!.id, card, callbacks.onReveal, undefined, null) : undefined,
    stop: canStop && board.stop.phase(taskKey(card)) !== "stopping" ? (withChildren) => callbacks.onStop?.(card, { withChildren, dialog: true }) : undefined,
    children: canStop && card.stoppable ? children : 0,
    childrenOnly: !card.stoppable,
    readChildren: callbacks.onRead && callbacks.readableChild ? { resolve: callbacks.readableChild, press: callbacks.onRead } : undefined,
    read: !canStop && card.readable && callbacks.onRead && !board.read.pending(readKey(card)) && !(card.subagent && board.subagentArchive.pending(readKey(card))) ? () => callbacks.onRead?.(card) : undefined,
    unread: card.lane === "done" && !card.archived && callbacks.onUnread && !board.unread?.pending(readKey(card)) && !(card.subagent && board.subagentArchive.pending(readKey(card))) ? () => callbacks.onUnread?.(card) : undefined,
    unarchive: card.subagent
      ? (!remoteCard(card) && card.archived === "agent" && callbacks.onSubagentUnarchive && !board.subagentArchive.pending(readKey(card)) ? () => callbacks.onSubagentUnarchive?.(card) : undefined)
      : (card.archived === "agent" && remoteUnarchiveBlocked(card) === null && callbacks.onUnarchive && board.unarchive.availableOn(card.host) && !board.unarchive.pending(card.id, card.host) ? () => pressOnHost(card.id, card, callbacks.onUnarchive) : undefined),
    archive: card.subagent
      ? (archivable(card) && callbacks.onSubagentArchive && !board.subagentArchive.pending(readKey(card)) && !board.read.pending(readKey(card)) && !board.unread?.pending(readKey(card)) ? () => callbacks.onSubagentArchive?.(card) : undefined)
      : (canWriteBoard(card.host) && archivable(card) && callbacks.onArchive && !board.archive.pending(card.id, card.host) ? () => archiveOnHost(card, callbacks.onArchive) : undefined),

    filters: callbacks.onFilter && callbacks.filterState ? { state: callbacks.filterState(card), select: (by) => callbacks.onFilter?.(card, by) } : undefined,
  }} />;
}

/**
 * What the details read from a task's timeline: its first prompt, the last
 * message a person sent, its latest reply and running session's tokens. A
 * provider subagent's come from the plugin server, which reads its timeline
 * off the daemon; it has no session of its own to count, and no person
 * writes to it (its prompts are the parent's).
 *
 * The three messages start loading as soon as the card is shown, including
 * a closed agent. Reading its timeline resumes it; opening the card is that
 * request, so the reader does not also press Load.
 */
export function useDetailReads(board: BoardController, card: TaskCard | undefined, preview = false) {
  const subagent = card?.subagent ? card : undefined;
  const agent = card && !card.subagent ? card : undefined;
  const shown = board.visible && !preview && agent !== undefined;
  // The card's own daemon, from the card as drawn: these reads start in layout effects, before the board commits its routing.
  const paseo = cardApi(board.paseo, agent);
  const todo = useDetailTimeline(paseo, agent?.id ?? "", shown);
  const firstPrompt = useFirstPrompt(paseo, agent?.id ?? "", shown);
  const live = shown && turnRunning(agent) && agent.closed !== true;
  const lastMessage = useLastMessage(paseo, agent?.id ?? "", agent ? lastMessageVersion(agent) : "", shown, live);
  const replyEpoch = lastMessage.prompt.state === "ready" ? lastMessage.prompt.position?.epoch : undefined;
  const humanMessage = useLastHumanMessage(paseo, agent?.id ?? "", agent ? `${lastHumanMessageVersion(agent)}|${replyEpoch ?? ""}` : "", shown);
  // The ledger is this plugin's server's: another host's running task has none here.
  const sessionTokens = useSessionTokens(agent?.id ?? "", live && !remoteCard(agent));
  const subagentReads = useSubagentTimeline(
    {
      id: subagent?.id ?? "",
      parentId: subagent?.parent?.id ?? "",
      running: subagent?.status === "running",
      version: subagent ? `${subagent.status}|${subagent.timing.updatedAt}` : "",
    },
    // Read by this plugin's server, which knows its own host's agents only.
    board.visible && !preview && subagent !== undefined && !remoteCard(subagent),
  );
  const asking = shown && agent.lane === "needs_input" && agent.permission?.kind === "question" ? agent.permission : null;
  const questionRead = useQuestionContext(paseo, agent?.id ?? "", asking);
  const questionContext = asking && detailsShowNote(questionRead.context, lastMessage.prompt) ? questionRead : null;
  return subagent ? { ...subagentReads, humanMessage: null, sessionTokens: null, questionContext: null, todo: null } : { firstPrompt, humanMessage, lastMessage, sessionTokens, questionContext, todo };
}

/**
 * A parent that left the loaded set (archived, or an old done task) has no
 * title, and no word on whether it is archived, until it is read once: the
 * details ask for it, as the card's "show parent" link does.
 */
export function useParentTitle(board: BoardController, card: TaskCard | undefined): void {
  const parent = card?.parent;
  const parentId = parent && (parent.title === null || (parent.missing && parent.archived === null)) ? parent.id : null;
  // The parent runs on its card's host: asked there, and not at all once the board shows that host no more.
  const host = card?.host;
  const asks = !remoteCard({ host }) || board.hosts.merged;
  useEffect(() => {
    if (!parentId || !asks) return;
    if (host) board.tasks.resolveParent(parentId, host);
    else board.tasks.resolveParent(parentId);
  }, [board.tasks, parentId, host, asks]);
}

/** A bottom sheet this wide (a tablet's, not a phone's or a foldable's) lays the details out in two columns of about 340 and 300. */
const SHEET_COLUMNS = 640;

/** Under this height the sidebar scrolls as one instead of holding the details' header still. */
const SHORT_COLUMN = 640;
const SHEET_SECTION = { borderWidth: 0, borderRadius: 0, boxShadow: "none" } as const;

/** The board's lanes' counts after the filters, each with its lane's mark; a press shows the lane. */
function StatsCard(props: { board: BoardController; options: ShownFilterOptions; theme: PluginTheme; tokens: TaskTokens; onLane(lane: LaneId): void; onClose?(): void; touch: boolean; tabletSheet: boolean }) {
  const { board, options, tokens } = props;
  const scale = useTasksFontScale();
  const controls = props.touch ? TASK_TOOLBAR_METRICS.touch : TASK_TOOLBAR_METRICS.desktop;
  const [rowWidth, setRowWidth] = useState(0);
  const [measured, setMeasured] = useState<{ value: number; scale: number; width: number } | null>(null);
  const largestCount = Math.max(0, ...board.laneOrder.map((id) => board.lanes[id].cards.length));
  const available = (rowWidth - 4 * (board.laneOrder.length - 1)) / board.laneOrder.length - 16;
  // Each cell's heading spans the cell inside its padding and border. Taken
  // from the row's one layout: a resize then measures one node, not one per lane.
  const headingWidth = rowWidth > 0 ? available - 2 * StyleSheet.hairlineWidth : null;
  const countSize = measured?.value === largestCount && measured.scale === scale && measured.width > 0 && available > 0
    ? Math.min(F.xl, Math.floor(F.xl * available / measured.width * scale) / scale)
    : F.xl;
  const countLine = countSize === F.xl ? HOST_LINE.xl : Math.max(HOST_LINE.sm, Math.round(HOST_LINE.xl * countSize / F.xl));
  const summary = filterSummary(board.params, board.defaults, options, board.strings);
  return (
    <DetailCard tokens={tokens} style={{
      paddingHorizontal: props.tabletSheet ? 4 : 8,
      paddingTop: 8,
      paddingBottom: props.touch && !props.tabletSheet ? 4 : 8,
      gap: 6,
      ...(props.tabletSheet ? { ...SHEET_SECTION, borderBottomWidth: StyleSheet.hairlineWidth } : null),
    }} testID="sidebar-stats">
      <View style={{ paddingHorizontal: 4, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <View style={{ flexShrink: 0 }}>
            <RollingTotal board={board} style={{ fontSize: F.lg, lineHeight: HOST_LINE.lg, fontWeight: "600", color: tokens.foreground, fontVariant: ["tabular-nums"] }} />
          </View>
          {summary ? (
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: F.sm, lineHeight: HOST_LINE.sm, color: tokens.foregroundMuted }}>
              {summary}
            </Text>
          ) : null}
        </View>
        {props.onClose ? (
          <RoundIcon
            icon="X"
            label={board.strings.sidebar.close}
            size={taskControlHeight(controls.button, scale)}
            iconSize={props.touch ? controls.icon : taskControlHeight(controls.icon, scale)}
            tokens={tokens}
            onPress={props.onClose}
            testID="sidebar-stats-close"
          />
        ) : null}
      </View>
      <View testID="sidebar-stats-row" onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)} style={{ flexDirection: "row", gap: 4 }}>
        {board.laneOrder.map((id) => (
          <StatCell
            key={id}
            lane={id}
            label={board.strings.lanes[id]}
            count={board.tasks.ready ? board.lanes[id].cards.length : null}
            scope={board.scope}
            theme={props.theme}
            tokens={tokens}
            animated={board.visible}
            touch={props.touch}
            countSize={countSize}
            countLine={countLine}
            headingWidth={headingWidth}
            onPress={() => props.onLane(id)}
          />
        ))}
        <View pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "absolute", opacity: 0, flexDirection: "row" }}>
          <Text key={`${largestCount}|${scale}`} testID="sidebar-stat-count-measure" onLayout={(event) => setMeasured({ value: largestCount, scale, width: event.nativeEvent.layout.width })} style={{ fontSize: F.xl, lineHeight: HOST_LINE.xl, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{largestCount}</Text>
        </View>
      </View>
    </DetailCard>
  );
}

function StatCell(props: {
  lane: LaneId;
  label: string;
  count: number | null;
  /** The board's params: a count rolls to its new value only while they hold. */
  scope: unknown;
  theme: PluginTheme;
  tokens: TaskTokens;
  animated: boolean;
  touch: boolean;
  countSize: number;
  countLine: number;
  /** The width the mark and label share, from the stats row's layout; null until it is laid out. */
  headingWidth: number | null;
  onPress(): void;
}) {
  const { tokens, headingWidth } = props;
  const scale = useTasksFontScale();
  const [labelSize, setLabelSize] = useState<{ key: string; width: number } | null>(null);
  const labelKey = `${props.label}|${scale}`;
  const hideLabel = headingWidth !== null && labelSize?.key === labelKey && labelSize.width + 13 + 5 > headingWidth + 0.5;
  const { hovered, hoverProps } = useHover();
  const press = usePressCue(hovered);
  const alert = props.lane === "needs_input" && (props.count ?? 0) > 0;
  const countStyle = { fontSize: props.countSize, lineHeight: props.countLine, fontWeight: "600" as const, color: alert ? tokens.warning : tokens.foreground, fontVariant: ["tabular-nums" as const] };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label} ${props.count ?? ""}`}
      {...tipProps(props.label)}
      onPress={press.guard(props.onPress)}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onTouchStart={press.onTouchStart}
      onTouchMove={press.onTouchMove}
      onTouchEnd={press.onTouchEnd}
      onTouchCancel={press.onTouchCancel}
      {...hoverProps}
      testID={`sidebar-stat-${props.lane}`}
      style={() => {
        return {
          flex: 1,
          minWidth: 0,
          minHeight: taskControlHeight(props.touch ? 48 : 56, scale),
          paddingHorizontal: 8,
          paddingTop: 6,
          paddingBottom: props.touch ? 2 : 6,
          borderRadius: 8,
          borderWidth: StyleSheet.hairlineWidth,
          backgroundColor: hoverFill(tokens.card.background, tokens.foreground, hovered, press.pressed, "transparent"),
          borderColor: alert ? tokens.warning : "transparent",
          gap: 2,
        };
      }}
    >
      <View
        testID={`sidebar-stat-heading-${props.lane}`}
        style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
      >
        <StatusIcon kind={LANE_STATUS[props.lane]} size={13} theme={props.theme} animated={props.animated} />
        {hideLabel ? null : (
          <Text testID={`sidebar-stat-label-${props.lane}`} numberOfLines={1} style={{ flexShrink: 1, fontSize: F.sm, color: tokens.foregroundMuted }}>
            {props.label}
          </Text>
        )}
      </View>
      {props.count === null ? (
        <Text style={countStyle}>–</Text>
      ) : (
        <RollingCount value={props.count} scope={props.scope} style={countStyle} singleLine />
      )}
      {/* Keep the intrinsic label measurable while it is hidden, so resizing restores it. */}
      <View
        pointerEvents="none"
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: "absolute", left: 0, top: 0, opacity: 0, flexDirection: "row" }}
      >
        <Text
          key={labelKey}
          testID={`sidebar-stat-measure-${props.lane}`}
          numberOfLines={1}
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            setLabelSize((previous) => previous?.key === labelKey && previous.width === width ? previous : { key: labelKey, width });
          }}
          style={{ flexShrink: 0, fontSize: F.sm, color: tokens.foregroundMuted }}
        >
          {props.label}
        </Text>
      </View>
    </Pressable>
  );
}

interface GroupRow {
  id: string;
  label: string;
  count: number;
  on: boolean;
  /** Before the label; a label's tag is handed the row's fill for its hole. */
  lead: React.ReactNode | ((fill: string) => React.ReactNode);
  /** Muted second line: a project's path or a workspace's project. */
  detail?: string;
  /** A project row whose uploaded icon is not loaded yet. */
  iconFor?: string;
  toggle(): void;
}

/**
 * With no card chosen: Agent, Label, Project and Workspace counts (every
 * loaded card, including done and archived), a row a filter; those at 0 too
 * while `board.showEmptyGroups` is on.
 */
function GroupCard(props: { board: BoardController; options: ShownFilterOptions; theme: PluginTheme; tokens: TaskTokens; touch: boolean; tabletSheet: boolean }) {
  const home = useHomeDirectory();
  const { board, options, tokens } = props;
  const strings = board.strings.sidebar;
  const scale = useTasksFontScale();
  const [labelFits, setLabelFits] = useState<Partial<Record<GroupKind, { key: string; fits: boolean }>>>({});
  const reportFit = useCallback((id: GroupKind, key: string, fits: boolean) => {
    setLabelFits((previous) => previous[id]?.key === key && previous[id]?.fits === fits ? previous : { ...previous, [id]: { key, fits } });
  }, []);
  // All four labels appear together, only after every current measurement fits.
  const showLabels = GROUP_KINDS.every((id) => labelFits[id]?.key === `${strings.groups[id]}|${scale}` && labelFits[id]?.fits);
  const [kind, setKind] = useState<GroupKind>("agent");
  const [queries, setQueries] = useState<Record<GroupKind, string>>({ agent: "", project: "", workspace: "", label: "" });
  const [searchFocused, setSearchFocused] = useState(false);
  const query = queries[kind];
  const rows = useMemo<GroupRow[]>(() => {
    const byCount = (a: { count: number }, b: { count: number }) => b.count - a.count;
    if (kind === "agent") {
      return [...options.agents]
        .sort(byCount)
        .map((option) => ({
          ...pick(option),
          lead: <BrandMark provider={option.id} size={16} tokens={tokens} />,
          toggle: () => board.setParams((params) => ({ ...params, providers: toggleItem(params.providers, option.id) })),
        }));
    }
    if (kind === "label") {
      return [...options.labels]
        .sort(byCount)
        .map((option) => ({
          ...pick(option),
          lead: (fill: string) => <TagMark size={16} color={option.color ?? tokens.foregroundMuted} hole={fill} />,
          toggle: () => board.setParams((params) => ({ ...params, labels: toggleLabelItem(params.labels, option.id) })),
        }));
    }
    if (kind === "workspace") {
      return options.workspaceGroups
        .flatMap((group) =>
          group.items.map((item) => ({
            ...pick(item),
            lead: group.projectId ? <ProjectIcon location={group} size={16} hostId={board.hostId} /> : <Initial name={item.label} tokens={tokens} />,
            iconFor: group.projectId && group.projectIcon === null ? group.projectId : undefined,
            detail: group.projectId ? group.projectName : undefined,
            toggle: () => board.setParams((params) => ({ ...params, workspaceIds: toggleItem(params.workspaceIds, item.id) })),
          })),
        )
        .sort(byCount);
    }
    return options.projects
      .map((project) => ({
        ...pick(project),
        lead: <ProjectIcon location={project.group} size={16} hostId={board.hostId} />,
        iconFor: project.group.projectId && project.group.projectIcon === null ? project.id : undefined,
        detail: project.group.projectPath ? tildePath(project.group.projectPath, project.group.projectPathForeign ? undefined : home) : undefined,
        toggle: () => board.setParams((params) => toggleProject(params, project)),
      }))
      .sort(byCount);
  }, [kind, options, board, tokens, home]);
  const words = searchWords(query);
  const visibleRows = rows.filter((row) => matchesSearch([row.label, row.detail], words));
  const inset = props.tabletSheet ? SHEET_SURFACE_PADDING : 10;
  useRequestProjectIcons([...new Set(rows.flatMap((row) => (row.iconFor ? [row.iconFor] : [])))], board.tasks.requestProjectIcon);

  return (
    <DetailCard tokens={tokens} style={{ flexShrink: 1, minHeight: 0, paddingTop: props.tabletSheet ? 4 : 12, paddingBottom: 8, ...(props.tabletSheet ? SHEET_SECTION : null) }} testID="sidebar-groups">
      <SegmentRow labels={strings.groups} kind={kind} onKind={setKind} showLabels={showLabels} onFit={reportFit} tokens={tokens} touch={props.touch} inset={inset} />
      <View style={{ paddingHorizontal: inset, paddingBottom: 8 }}>
        <View testID="sidebar-groups-search" style={{ height: taskControlHeight(props.touch ? 36 : 28, scale), flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: searchFocused ? props.theme.colors.foregroundMuted : props.theme.colors.border }}>
          <Icon name="Search" size={13} color={tokens.foregroundMuted} />
          <TextInput
            testID="sidebar-groups-search-input"
            value={query}
            onChangeText={(value) => setQueries((previous) => ({ ...previous, [kind]: value }))}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            placeholder={board.strings.menuSearch.placeholder}
            placeholderTextColor={tokens.foregroundMuted}
            accessibilityLabel={`${board.strings.searchButton} ${strings.groups[kind]}`}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            style={{ flex: 1, minWidth: 0, padding: 0, fontSize: Math.round(F.base * scale), color: tokens.foreground, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null) }}
          />
          {query ? (
            <HoverControl base={tokens.card.background} foreground={tokens.foreground} testID="sidebar-groups-search-clear" accessibilityRole="button" accessibilityLabel={board.strings.menuSearch.clear} {...tipProps(board.strings.menuSearch.clear)} hitSlop={6} style={{ width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" }} onPress={() => setQueries((previous) => ({ ...previous, [kind]: "" }))}>
              <Icon name="X" size={13} color={tokens.foregroundMuted} />
            </HoverControl>
          ) : null}
        </View>
      </View>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" {...detailScrollProps("inset")} testID="sidebar-groups-scroll">
        {visibleRows.length === 0 ? (
          <Text style={{ paddingHorizontal: 12, paddingVertical: 12, fontSize: F.sm, color: tokens.foregroundMuted }}>{words.length ? board.strings.menuSearch.empty : strings.noGroups}</Text>
        ) : (
          visibleRows.map((row) => <GroupRowView key={row.id} row={row} tokens={tokens} touch={props.touch} tabletSheet={props.tabletSheet} />)
        )}
      </ScrollView>
    </DetailCard>
  );
}

function pick(option: FilterOption): Pick<GroupRow, "id" | "label" | "count" | "on"> {
  return { id: option.id, label: option.label, count: option.count, on: option.on };
}

function Initial(props: { name: string; tokens: TaskTokens }) {
  return (
    <View style={{ width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: props.tokens.surface2 }}>
      {/* A glyph sized to its 16 badge, as an icon is, not a step of the text ramp. */}
      <Text style={{ fontSize: 10, fontWeight: "600", color: props.tokens.foregroundMuted }}>{[...props.name][0]?.toUpperCase() ?? "?"}</Text>
    </View>
  );
}

const SEGMENT_GAP = 6;

/**
 * The group tabs' row. It alone is measured: the four tabs share it equally
 * (`flexBasis` 0), so a resize lays out one node instead of four, and only
 * this row and its tabs draw again, not the group list under it.
 */
function SegmentRow(props: {
  labels: Record<GroupKind, string>;
  kind: GroupKind;
  onKind(kind: GroupKind): void;
  showLabels: boolean;
  onFit(id: GroupKind, key: string, fits: boolean): void;
  tokens: TaskTokens;
  touch: boolean;
  inset: number;
}) {
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const width = rowWidth === null ? null : (rowWidth - 2 * props.inset - SEGMENT_GAP * (GROUP_KINDS.length - 1)) / GROUP_KINDS.length;
  return (
    <View
      testID="sidebar-group-tabs"
      onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
      style={{ flexDirection: "row", gap: SEGMENT_GAP, paddingHorizontal: props.inset, paddingBottom: 10 }}
    >
      {GROUP_KINDS.map((id) => (
        <Segment key={id} id={id} icon={FILTER_ICONS[id]} label={props.labels[id]} width={width} showLabel={props.showLabels} onFit={props.onFit} on={props.kind === id} tokens={props.tokens} touch={props.touch} onPress={() => props.onKind(id)} />
      ))}
    </View>
  );
}

/** Linear's segmented pills: outlined, grey when chosen. */
function Segment(props: {
  id: GroupKind;
  icon: string;
  label: string;
  /** Its share of the row (`SegmentRow`); null until the row is laid out. */
  width: number | null;
  showLabel: boolean;
  onFit(id: GroupKind, key: string, fits: boolean): void;
  on: boolean;
  tokens: TaskTokens;
  touch: boolean;
  onPress(): void;
}) {
  const { tokens, width } = props;
  const scale = useTasksFontScale();
  const [labelSize, setLabelSize] = useState<{ key: string; width: number } | null>(null);
  const labelKey = `${props.label}|${scale}`;
  const labelWidth = labelSize?.key === labelKey ? labelSize.width : null;
  const iconWidth = 14 + 12 + 2 * StyleSheet.hairlineWidth;
  const fullWidth = labelWidth === null ? null : labelWidth + iconWidth + 4;
  const { id, onFit } = props;
  useEffect(() => {
    if (width !== null && fullWidth !== null) onFit(id, labelKey, fullWidth <= width + 0.5);
  }, [id, onFit, labelKey, width, fullWidth]);
  const labelStyle = { fontSize: F.base, fontWeight: "500" as const, color: props.on ? tokens.foreground : tokens.foregroundMuted };
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.on }}
      accessibilityLabel={props.label}
      {...tipProps(props.label)}
      onPress={props.onPress}
      {...hoverProps}
      testID={`sidebar-group-tab-${props.icon}`}
      style={({ pressed }) => {
        return {
          // Share the row equally, regardless of label length or selection.
          flexBasis: 0,
          flexGrow: 1,
          flexShrink: 1,
          minWidth: iconWidth,
          height: taskControlHeight(props.touch ? 36 : 28, scale),
          borderRadius: 999,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: props.on ? tokens.surface2 : tokens.card.pillBorder,
          backgroundColor: hoverFill(props.on ? tokens.surface2 : tokens.card.background, tokens.foreground, hovered, pressed, props.on ? tokens.surface2 : "transparent"),
          flexDirection: "row" as const,
          alignItems: "center" as const,
          justifyContent: "center" as const,
          gap: 4,
          paddingHorizontal: 6,
        };
      }}
    >
      <Icon name={props.icon} size={props.showLabel ? 14 : 18} color={props.on ? tokens.foreground : tokens.foregroundMuted} />
      {props.showLabel ? <Text testID="sidebar-group-tab-label" numberOfLines={1} style={[labelStyle, { flexShrink: 0 }]}>
        {props.label}
      </Text> : null}
      <View
        pointerEvents="none"
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: "absolute", left: 0, top: 0, opacity: 0, flexDirection: "row" }}
      >
        <Text
          key={labelKey}
          testID="sidebar-group-tab-measure"
          style={[labelStyle, { flexShrink: 0 }]}
          onLayout={(event) => {
            const measured = Math.ceil(event.nativeEvent.layout.width);
            setLabelSize((previous) => previous?.key === labelKey && previous.width === measured ? previous : { key: labelKey, width: measured });
          }}
        >{props.label}</Text>
      </View>
    </Pressable>
  );
}

function GroupRowView(props: { row: GroupRow; tokens: TaskTokens; touch: boolean; tabletSheet: boolean }) {
  const { row, tokens } = props;
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  // The tag hole follows the row background on hover.
  const [pressed, setPressed] = useState(false);
  const base = row.on ? tokens.surface2 : tokens.card.background;
  const fill = hoverFill(base, tokens.foreground, hovered, pressed);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: row.on }}
      accessibilityLabel={`${row.label}${row.detail ? ` ${row.detail}` : ""} ${row.count}`}
      {...tipProps(`${row.label}${row.detail ? ` · ${row.detail}` : ""}`)}
      onPress={row.toggle}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      {...hoverProps}
      style={({ pressed }) => {
        return {
          height: taskControlHeight(row.detail ? (props.touch ? 56 : 48) : (props.touch ? 44 : 36), scale),
          marginVertical: 2,
          // The scrollbar's gutter takes the right margin (`detail-scrollbar.ts`); off web the gutter is 0 and the margin stays 6.
          marginLeft: props.tabletSheet ? 0 : 6,
          marginRight: props.tabletSheet ? 0 : 6 - detailGutter("inset"),
          paddingHorizontal: 8,
          borderRadius: 6,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          backgroundColor: hoverFill(base, tokens.foreground, hovered, pressed, row.on ? tokens.surface2 : "transparent"),
        };
      }}
    >
      <View style={{ width: 20, alignItems: "center" }}>{typeof row.lead === "function" ? row.lead(fill) : row.lead}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color: tokens.foreground }}>{row.label}</Text>
        {row.detail ? <Text numberOfLines={1} style={{ fontSize: F.sm, lineHeight: HOST_LINE.sm, color: tokens.foregroundMuted }}>{row.detail}</Text> : null}
      </View>
      {row.on ? <Icon name="Check" size={14} color={tokens.foreground} /> : null}
      <Text style={{ fontSize: F.sm, color: tokens.foregroundMuted, fontVariant: ["tabular-nums"] }}>{row.count}</Text>
    </Pressable>
  );
}
