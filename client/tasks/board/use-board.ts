import { ownsBoard, canWriteBoard, collaboratorSettings } from "./access";
import { performanceLog } from "../../debug/metrics";
import { useHomeDirectory } from "../../state/home-directory";
import { useCallback, useEffect, useInsertionEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Alert, Platform } from "react-native";
import { confirmDialog } from "../../components/confirm-dialog";
import { cardStrings } from "../cards/strings";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { usePaseo, useSettings } from "@getpaseo/plugin/client";
import { remotePlugin } from "../actions/card-actions";
import { useRevealingTitles, useTitleUpdateControl } from "../actions/title-update";
import { TITLE_GENERATION_SETTINGS } from "../../../shared/title-generation";
import { useToast } from "@getpaseo/plugin/client/ui";
import type { PaseoApi } from "@getpaseo/client";
import { DEFAULT_TASKS_SETTINGS, TASKS_SETTINGS, effectiveCard, type CardSettings, type LaneWidth, type TasksSettings } from "../../../shared/tasks-settings";
import { permissionButtons, respondToPermission, useArchiveControl, useReadControl, useStopControl, useSubagentArchiveControl, useUnarchiveControl, useUnreadControl, type ArchiveControl, type PermissionButton, type ReadControl, type StopControl, type SubagentArchiveControl, type UnreadControl } from "../actions";
import type { CardCallbacks, TaskClock } from "../cards";
import { filterLanes, openedTask, setTasksArchivedLane, subagentCardsOf, useTasks, withSubagentCards, type TasksHandle } from "../data";
import { cardApi, hostApi } from "../data/route-owner";
import { cardOnHost } from "../data/all-hosts";
import { useSearchFirstPrompts, type SearchCoverageControl } from "../data/search-first-prompts";
import { useSearchConversations } from "../data/search-conversations";
import { tasksI18nRevision, useTasksLanguage, type TasksLanguage } from "../i18n";
import { LANE_ORDER, boardLaneOrder, canFocusHost, hostKeyOf, opensInPaseo, openOnHost, readKey, remoteCard, remoteUnarchiveBlocked, searchMessageKey, taskKey, turnRunning, type BoardFilters, type LaneId, type LaneModel, type TaskCard, type TaskHost, type TaskPermission } from "../model";

import { useDeviceTasksPreferences } from "../device-preferences";
import { DEFAULT_CARD_TITLE_LINES, type CardTitleLineCount } from "../device-store";
import { MOTION } from "./board-style";
import { carriedSettings, useCarriedTasks } from "./carry";
import { lingerBoard } from "./prefetch";
import { cardFilterState, clearedParams, filterToCard, type HostOption } from "./filter-options";
import { encodeSort, nameCompare, sortLaneCards } from "./sort";
import { useAllHostsBoard, useConfiguredHosts, type ConfiguredHost } from "./all-hosts";
import { hostBadgeOf, useHostAppearanceSharing, useHostBadges } from "./host-badges";
import {
  boardClearCount,
  decodeBoardParams,
  encodeBoardParams,
  rememberBoardParams,
  rememberBoardRoute,
  restoreBoardRoute,
  hostScope,
  pickedHosts,
  resolveBoardParams,
  subscribeBoardParams,
  type BoardDefaults,
  type BoardParams,
} from "./params";
import { BOARD_STRINGS, type BoardStrings } from "./strings";
import { useBoardClock, useBoardVisible } from "./visibility";
import { useTaskAvailability } from "../availability";
import { useSearchHistory } from "./search-history";
import { taskIssueText } from "../cards/availability-tag";
import type { TaskOperation } from "../../../shared/task-availability";
import { questionDialogStore, questionRequestKey, type QuestionDialogStore, type QuestionDialogState } from "../actions/question-dialog";
import { submitQuestion } from "../actions/submit-question";

/** What both layouts share: settings, data after the filters, the clock, and the card callbacks. */
export interface BoardController {
  /** The host the board shows; the cards key project icon colours by it, as Paseo's sidebar does. */
  hostId: string;
  language: TasksLanguage;
  strings: BoardStrings;
  settings: TasksSettings;
  /** The lanes' width: this device's preference. */
  laneWidth: LaneWidth;
  /** Saves the lane width on this device only; its settings page follows it. */
  setLaneWidth(width: LaneWidth): void;
  autoCollapseEmptyLanes: boolean;
  setAutoCollapseEmptyLanes(on: boolean): void;
  /** The archived lane is shown: this device's preference. */
  showArchived: boolean;
  /** Saves the archived-lane preference on this device only. */
  setShowArchived(on: boolean): void;
  /** The filters and the sidebar's groups list those with no card on the board too: this device's preference. */
  showEmptyGroups: boolean;
  /** Saves the empty-groups preference on this device only. */
  setShowEmptyGroups(on: boolean): void;
  params: BoardParams;
  /**
   * What the user set that rearranges the lanes at once: the search, the
   * sort, and the archived lane's switch until its cards land. Lanes that
   * change with it take their new cards without lane motion, and the counts
   * (`RollingCount`) show their new number. The filters, the done window and
   * the subtasks switch are outside it: their cards slide, fade out and fade
   * in, and the counts roll.
   */
  scope: unknown;
  setParams(update: (params: BoardParams) => BoardParams): void;
  defaults: BoardDefaults;
  filters: BoardFilters;
  tasks: TasksHandle;
  /**
   * The host filter. `options`: Paseo's configured hosts, the board's own
   * first, once Paseo lends the board another host; none with one host (the
   * filter hides). `merged`: cards of more than one host are on the board.
   */
  hosts: { options: readonly HostOption[]; merged: boolean; requested?: readonly string[] };
  /** The host's client, for what the details read on demand (a task's first prompt). */
  paseo: PaseoApi;
  /** The lanes after the filter bar and search. */
  lanes: Record<LaneId, LaneModel>;
  /** First messages still loading or not covered by this search. Other metadata is searched for every card. */
  searchStatus: SearchCoverageControl;
  searchHistoryLoading: boolean;
  searchCancelled: boolean;
  setSearchCancelled(cancelled: boolean): void;
  fullConversationSearch: boolean;
  setFullConversationSearch(on: boolean): void;
  /** A card by id, a provider subagent's included (`tasks.byId` has only the agents'), filtered out or not. */
  cardById(id: string): TaskCard | undefined;
  /**
   * The card of a task on one host (`hostKeyOf`: null for the board's own):
   * what a selection, a menu or a press names. An id is unique per daemon
   * only, and `cardById` shows one host's card for an id two hosts share.
   */
  cardOn(id: string, host: string | null, subagentParentId?: string | null): TaskCard | undefined;
  /** Per lane, the cards the filters leave out, so the lane can say why its count is below the sidebar's. */
  hidden: Record<LaneId, number>;
  /** While subtasks are hidden: the waiting, running and review cards that leaves out, for the subtasks switch's badge. */
  hiddenSubtasks: number;
  /** Whether a card is present in the unfiltered lanes for the current history window (stable callback). */
  inUnfilteredWindow(card: TaskCard): boolean;
  /** The lanes the board draws, left to right: the four, and archived after done when `board.showArchived` is on. */
  laneOrder: readonly LaneId[];


  total: number;
  fields: CardSettings;
  titleLines: CardTitleLineCount;
  /** Shared by virtualised cards and their lane-motion copies. Keyed by `taskKey`: a task is its id on its host. */
  expandedTodo: ReadonlySet<string>;
  setTodoExpanded(key: string, expanded: boolean): void;
  expandedSubtasks: ReadonlySet<string>;
  setSubtasksExpanded(key: string, expanded: boolean): void;
  /** The 1 s clock for what shows the time; its identity holds across ticks. */
  clock: TaskClock;
  visible: boolean;
  stop: StopControl;
  read: ReadControl;
  /** Mark unread for a done task: its card, its menu and the details. */
  unread: UnreadControl;
  /** Unarchive for a task on its own host, shared by its card, menu and details. */
  unarchive: {
    availableOn(host?: TaskHost): boolean;
    pending(agentId: string, host?: TaskHost): boolean;
    press(agentId: string, via?: TaskHost): void;
  };
  /** Archive for a done task: its card, its menu and the details. `via`: the host of the card pressed (the all-hosts board). */
  /** `pending`: for the task drawn, on its host (`card.host`); `press`: `via`, the host of the card pressed. */
  archive: { pending(agentId: string, host: TaskHost | undefined): boolean; press(agentId: string, via?: TaskHost): void };
  /** Archive / unarchive for a local provider subagent card (plugin-side mark). */
  subagentArchive: SubagentArchiveControl;
  callbacks: CardCallbacks;
  questionDialog: QuestionDialogStore;
  submitQuestions?(state: QuestionDialogState): Promise<void>;
  buttonsFor(card: TaskCard): PermissionButton[];
  /** Fetch a rendered card's project icon; undefined when the field is off. */
  /** `card`: the card it is drawn for, whose host owns the project. */
  requestIcon: ((projectId: string, card: { host?: TaskHost }) => void) | undefined;
  /** The task a reveal marks: its id, host (`hostKeyOf`), and optional subagent parent, so another host's or parent's task under the id is not marked. */
  highlighted: { id: string; host: string | null; subagentParentId?: string | null } | null;
  highlight(agentId: string, host: string | null, subagentParentId?: string | null): void;
  toastMessage(message: string): void;
  /**
   * On touch (phone and tablet) the board's own messages (a stop that failed,
   * an answer that did not send, a card hidden by the filters) show at the
   * board's bottom, not in the host's toast, which covers the header and its
   * task count.
   */
  notice: BoardNotice | null;
  dismissNotice(): void;
}

export interface BoardNotice {
  id: number;
  message: string;
  tone: "info" | "error";
}

/** How long a phone notice stays. */
export const NOTICE_MS = 4000;

/** The layout's own answers to a parent link and a details request. */
export interface BoardLayoutHandlers {
  /** `via`: the host of the card that asked; none for the board's own. `subagentParentId`: `string` for a provider subagent, `null` for a real agent. */
  reveal(agentId: string, via?: TaskHost, subagentParentId?: string | null): void;
  /** `parent`: the card whose subtask row asked for these details, to go back to. */
  details(card: TaskCard, preview?: boolean, parent?: string): void;
}

const NO_BUTTONS: PermissionButton[] = [];
// One array per request, language, and i18n snapshot revision.
const buttonCache = new WeakMap<TaskPermission, { language: TasksLanguage; revision: number; buttons: PermissionButton[] }>();

function buttonsIn(card: TaskCard, language: TasksLanguage): PermissionButton[] {
  const permission = card.permission;
  if (!permission) return NO_BUTTONS;
  const revision = tasksI18nRevision();
  let entry = buttonCache.get(permission);
  if (entry?.language !== language || entry.revision !== revision) {
    entry = { language, revision, buttons: permissionButtons(permission, language, true) };
    buttonCache.set(permission, entry);
  }
  return entry.buttons;
}

// One overlaid card per card and reason, so its identity holds across renders.
const stoppedCache = new WeakMap<TaskCard, TaskCard>();

/**
 * A card stopped from the board says so until it runs again: in the review
 * or done lane (the daemon idles a stopped agent without asking for
 * attention, so it usually lands in done), without an error of its own,
 * its reason reads "Stopped manually".
 */
export function withStopReasons(lanes: Record<LaneId, LaneModel>, stopped: ReadonlySet<string>, reason: string): Record<LaneId, LaneModel> {
  if (stopped.size === 0) return lanes;
  let out = lanes;
  for (const id of ["review", "done"] as const) {
    const lane = lanes[id];
    // Stops are the board's own host's: another host's task under a stopped id is not the one stopped.
    const marked = (card: TaskCard) => stopped.has(card.id) && !card.error && !remoteCard(card);
    if (!lane.cards.some(marked)) continue;
    const cards = lane.cards.map((card) => {
      if (!marked(card)) return card;
      let shown = stoppedCache.get(card);
      if (shown?.error !== reason) {
        shown = { ...card, error: reason, stoppedManually: true };
        stoppedCache.set(card, shown);
      }
      return shown;
    });
    out = { ...out, [id]: { ...lane, cards } };
  }
  return out;
}

/**
 * This board's own stops plus the server's earlier ones that still hold: the
 * card is known and has had no prompt since the stop (a new prompt means it
 * ran again). Returns `own` itself while nothing is added.
 */
export function restoredStops(
  own: ReadonlySet<string>,
  restored: ReadonlyMap<string, string>,
  byId: ReadonlyMap<string, TaskCard>,
): ReadonlySet<string> {
  let out: Set<string> | null = null;
  for (const [agentId, stoppedAt] of restored) {
    if (own.has(agentId)) continue;
    const card = byId.get(agentId);
    // Stops are this plugin's server's, on its own host: another host's task under the id is not the one stopped.
    if (!card || remoteCard(card)) continue;
    const prompted = card.timing.lastUserMessageAt ? Date.parse(card.timing.lastUserMessageAt) : Number.NaN;
    if (Number.isFinite(prompted) && prompted > Date.parse(stoppedAt)) continue;
    (out ??= new Set(own)).add(agentId);
  }
  return out ?? own;
}

function supportsFocusHost(navigation: PluginScreenProps["navigation"]) {
  return !!navigation && "supportsFocusHost" in navigation && navigation.supportsFocusHost === true;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `compact`: the board draws the phone layout, as the host's compact layout or a board too narrow for two lanes does. */
export function useBoard(
  props: PluginScreenProps,
  rootRef: RefObject<unknown>,
  handlers: RefObject<BoardLayoutHandlers | null>,
  compact: boolean,
): BoardController {
  performanceLog.count("board.render");
  const home = useHomeDirectory();
  const hostId = props.host.id;
  const language = useTasksLanguage();
  const strings = BOARD_STRINGS[language];
  const paseo = usePaseo();
  const hostToast = useToast();
  const [notice, setNotice] = useState<BoardNotice | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissNotice = useCallback(() => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = null;
    setNotice(null);
  }, []);
  useEffect(() => dismissNotice, [dismissNotice]);
  const useBoardNotice = compact || Platform.OS !== "web";
  const toast = useMemo(() => {
    if (!useBoardNotice) return hostToast;
    const post = (message: string, tone: BoardNotice["tone"]) => {
      clearTimeout(noticeTimer.current ?? undefined);
      setNotice((was) => ({ id: (was?.id ?? 0) + 1, message, tone }));
      noticeTimer.current = setTimeout(() => {
        noticeTimer.current = null;
        setNotice(null);
      }, NOTICE_MS);
    };
    return { show: (message: string) => post(message, "info"), error: (message: string) => post(message, "error") };
  }, [useBoardNotice, hostToast]);
  const settingsState = useSettings(TASKS_SETTINGS);
  // Until the read lands, the settings this host carried across a reconnect.
  const loadedSettings = collaboratorSettings() ?? (settingsState.status === "ready" ? settingsState.values : null);
  const sharedSettings = loadedSettings ?? carriedSettings(hostId) ?? DEFAULT_TASKS_SETTINGS;
  const device = useDeviceTasksPreferences(loadedSettings);
  const settings = device.settings ?? sharedSettings;
  const { laneWidth, showArchived, showEmptyGroups } = settings.board;
  const updateDevice = device.update;

  // Opened with params (a deep link, the sidebar, the Command Center): those;
  // else what this board showed last in this session.
  const [storedParams, setParamsState] = useState<BoardParams>(() =>
    restoreBoardRoute(hostId, props.params),
  );
  const routeKey = JSON.stringify(encodeBoardParams(decodeBoardParams(props.params)));
  useEffect(() => {
    if (routeKey === "{}") return;
    const route = JSON.parse(routeKey) as Record<string, string>;
    const next = restoreBoardRoute(hostId, route);
    // An explicit legacy deep link is a local choice, never a daemon settings write.
    const hideSubtasks = decodeBoardParams(route).hideSubtasks;
    if (hideSubtasks !== null && device.ready) void updateDevice({ hideSubtasks }).catch((error: unknown) => latest.current.toast.error(errorText(error)));
    setParamsState((current) => (JSON.stringify(encodeBoardParams(current)) === routeKey ? current : next));
  }, [hostId, routeKey, device.ready, updateDevice]);
  useEffect(() => rememberBoardParams(hostId, { ...storedParams, hideSubtasks: null }), [hostId, storedParams]);
  const rawParams = useMemo(() => ({ ...storedParams, hideSubtasks: settings.board.hideSubtasks }), [storedParams, settings.board.hideSubtasks]);
  // Edits start from the picks as stored: a host the configuration lacks for
  // now (still loading, or offline and dropped) keeps its pick.
  const paramsRef = useRef(rawParams);
  paramsRef.current = rawParams;
  // The host filter shows with another configured host, on a Paseo that lends the board other hosts.
  const configuredHosts = useConfiguredHosts();
  const hostFilterShown = configuredHosts.some((host) => host.serverId !== hostId);
  const pickedKey = pickedHosts(rawParams.hosts, configuredHosts.map((host) => host.serverId).concat(hostId), hostFilterShown).join("\u0000");
  // What the board shows and the filter controls read: the picks of hosts it can show.
  const params = useMemo<BoardParams>(() => {
    const hosts = pickedKey ? pickedKey.split("\u0000") : [];
    return hosts.length === rawParams.hosts.length && hosts.every((id, index) => rawParams.hosts[index] === id) ? rawParams : { ...rawParams, hosts };
  }, [rawParams, pickedKey]);
  const setParams = useCallback((update: (params: BoardParams) => BoardParams) => {
    const next = update(paramsRef.current);
    if (next.hideSubtasks !== null && next.hideSubtasks !== paramsRef.current.hideSubtasks) {
      void updateDevice({ hideSubtasks: next.hideSubtasks }).catch((error: unknown) => latest.current.toast.error(errorText(error)));
    }
    paramsRef.current = { ...next, hideSubtasks: next.hideSubtasks ?? paramsRef.current.hideSubtasks };
    rememberBoardRoute(hostId, JSON.parse(routeKey) as Record<string, string>, next);
    setParamsState({ ...next, hideSubtasks: null });
  }, [hostId, routeKey, updateDevice]);

  // The sidebar's hidden-task dialog cannot pass new params to an open screen;
  // its clear request arrives here and is applied once per request.
  const clearRequest = useSyncExternalStore(subscribeBoardParams, () => boardClearCount(hostId), () => boardClearCount(hostId));
  const appliedClear = useRef(clearRequest);
  useEffect(() => {
    if (clearRequest === appliedClear.current) return;
    appliedClear.current = clearRequest;
    setParams(clearedParams);
  }, [clearRequest, setParams]);

  const defaults = useMemo<BoardDefaults>(
    () => ({ hideSubtasks: settings.board.hideSubtasks, doneWindow: settings.board.doneWindow }),
    [settings.board.hideSubtasks, settings.board.doneWindow],
  );
  const scopeOfHosts = useMemo(() => hostScope(params.hosts, hostId), [params.hosts, hostId]);
  const { filters, doneWindow } = useMemo(() => {
    const resolved = resolveBoardParams(params, defaults);
    return { ...resolved, filters: { ...resolved.filters, hosts: scopeOfHosts } };
  }, [params, defaults, scopeOfHosts]);
  const [searchCancelled, setSearchCancelled] = useState(false);
  useEffect(() => { setSearchCancelled(false); }, [filters.query]);
  const searching = Boolean(filters.query.trim());
  const options = useMemo(() => ({ doneWindow: searching ? "all" as const : doneWindow, includeDone: true, includeArchived: showArchived }), [doneWindow, showArchived, searching]);
  const laneOrder = boardLaneOrder(showArchived);
  // Closed, the board's data stays warm a while, so a quick reopen sends nothing.
  // After a reconnect the last cards stand in until the store is ready.
  const visible = useBoardVisible(rootRef, compact);
  // The board's own host left out by the host filter keeps its usual window: a search would make its store scan a history no card of which shows.
  const ownHidden = scopeOfHosts !== null && !scopeOfHosts.own;
  // So does another host the filter leaves out (`useAllHostsBoard`'s `offOptions`).
  const quietOptions = useMemo(() => (searching ? { ...options, doneWindow } : options), [searching, options, doneWindow]);
  const ownOptions = ownHidden ? quietOptions : options;
  const ownAvailability = useTaskAvailability(useCarriedTasks(hostId, ownOptions, useTasks(paseo, ownOptions, lingerBoard)), visible, hostId, ownsBoard());
  // The other hosts the host filter picks (every one with no pick) join the board's own tasks (`all-hosts.ts`).
  const allHosts = useAllHostsBoard(props.host, paseo, ownAvailability.tasks, options, scopeOfHosts, lingerBoard, quietOptions);
  const boardApi = allHosts.paseo;
  const availability = useMemo(() => {
    const merged = allHosts.tasks;
    // This plugin's server checks its own host's agents only; another host's daemon answers for its own.
    // The card pressed names its host (`via`, none for the board's own): another host's same-id card on the board now does not move the check.
    const check = (agentId: string, operation: TaskOperation, via?: TaskHost) =>
      !ownsBoard() || remoteCard({ host: via }) ? Promise.resolve(undefined) : ownAvailability.check(agentId, operation);
    return { tasks: allHosts.merged ? merged : ownAvailability.tasks, check };
  }, [allHosts.merged, allHosts.tasks, ownAvailability]);
  const tasks = availability.tasks;
  const searchHistoryLoading = useSearchHistory(tasks, filters.query, visible, searchCancelled, allHosts.ownOnline);
  useEffect(() => {
    if (tasks.error) toast.error(tasks.error);
  }, [tasks.error]);
  // A save reads the whole record back as new objects: the fields keep their identity while they hold, so a switch on the board re-renders no card.
  const cardFields = effectiveCard(settings, compact);
  const titleLines = device.values?.titleLines ?? DEFAULT_CARD_TITLE_LINES;
  const fieldsRef = useRef(cardFields);
  if (!sameFields(fieldsRef.current, cardFields)) fieldsRef.current = cardFields;
  const fields = fieldsRef.current;

  const [expandedTodo, setExpandedTodo] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedSubtasks, setExpandedSubtasks] = useState<ReadonlySet<string>>(() => new Set());
  const setTodoExpanded = useCallback((agentId: string, expanded: boolean) => {
    setExpandedTodo((current) => {
      if (current.has(agentId) === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(agentId);
      else next.delete(agentId);
      return next;
    });
    if (expanded) {
      setExpandedSubtasks((current) => {
        if (!current.has(agentId)) return current;
        const next = new Set(current);
        next.delete(agentId);
        return next;
      });
    }
  }, []);

  const setSubtasksExpanded = useCallback((agentId: string, expanded: boolean) => {
    setExpandedSubtasks((current) => {
      if (current.has(agentId) === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(agentId);
      else next.delete(agentId);
      return next;
    });
    if (expanded) {
      setExpandedTodo((current) => {
        if (!current.has(agentId)) return current;
        const next = new Set(current);
        next.delete(agentId);
        return next;
      });
    }
  }, []);

  const clock = useBoardClock(visible);
  // Whether an agent still runs or waits, for the stop's check that it took.
  const byIdRef = useRef(tasks.byId);
  byIdRef.current = tasks.byId;
  // The check reads the board's own host's store, where its stops and marks are: a host filter that leaves that host out after the press does not end it.
  const isActive = useCallback((agentId: string) => {
    const card = acting.current.own.byId.get(agentId);
    return card !== undefined && hostKeyOf(card) === null && (turnRunning(card) || card.lane === "needs_input");
  }, []);
  // Read from the board on screen (`acting`): a render React has yet to commit, or drops, may show another host's task under the id.
  const stop = useStopControl({
    cardById: (id, host) => cardOnHost(acting.current.availability.tasks, id, host ?? null),
    isActive, toast,
  });
  // The own task, read in the own host's store on screen (`acting`), on the board or left out by the host filter since the press.
  const isReadable = useCallback((pressed: TaskCard) => {
    if (remoteCard(pressed)) return cardOnHost(acting.current.availability.tasks, pressed.id, hostKeyOf(pressed))?.readable === true;
    const own = acting.current.own;
    const targetId = pressed.subagent ? pressed.parent!.id : pressed.id;
    const card = own.byId.get(targetId) ?? own.extraProviderParents?.find((parent) => parent.id === targetId);
    if (!card || hostKeyOf(card) !== null) return false;
    if (pressed.subagent) {
      return card.children.some(child => child.kind === "provider" && child.id === pressed.id
        && child.lane === "review" && child.timing?.updatedAt === pressed.timing.updatedAt);
    }
    // A new failure can keep the parent in review after a successful read.
    return card.readable === true && !card.children.some(child => child.kind === "provider" && child.lane === "review"
      && !pressed.children.some(old => old.kind === "provider" && old.id === child.id && old.timing?.updatedAt === child.timing?.updatedAt));
  }, []);
  const afterReadCardMarks = useCallback((card: TaskCard) => {
    if (remoteCard(card)) return remotePlugin(card.host)?.refresh() ?? Promise.resolve(false);
    const scope = card.subagent ? "subagent" : (card.children.some((child) => child.kind === "provider" && child.status === "failed") ? "all" : "agent");
    if (latest.current.tasks.refreshMarks) return latest.current.tasks.refreshMarks(scope);
    latest.current.tasks.refreshReads();
    latest.current.tasks.refreshUnreads();
    if (scope !== "agent") latest.current.tasks.refreshSubagentArchives?.();
    return undefined;
  }, []);
  const afterUnreadCardMarks = useCallback((card: TaskCard) => {
    if (remoteCard(card)) return remotePlugin(card.host)?.refresh() ?? Promise.resolve(false);
    const scope = card.subagent ? "subagent" : "agent";
    if (latest.current.tasks.refreshMarks) return latest.current.tasks.refreshMarks(scope);
    latest.current.tasks.refreshReads();
    latest.current.tasks.refreshUnreads();
    if (scope !== "agent") latest.current.tasks.refreshSubagentArchives?.();
    return undefined;
  }, []);
  const afterSubagentMarks = useCallback(() => {
    if (latest.current.tasks.refreshMarks) return latest.current.tasks.refreshMarks("subagent");
    latest.current.tasks.refreshReads();
    latest.current.tasks.refreshUnreads();
    latest.current.tasks.refreshSubagentArchives?.();
    return undefined;
  }, []);
  // A parent's read (including its availability pre-check) protects its failed provider subagents
  // from concurrent unread/archive transitions that would race with `tasks.read`.
  const parentReadProtects = useCallback((key: string) => {
    const slash = key.indexOf("/");
    if (slash <= 0) return false;
    const parentId = key.slice(0, slash);
    return latest.current.read.pending(parentId) || checkingWritesRef.current.has(writeKey("read", parentId));
  }, []);
  const subagentBusy = useCallback((key: string) => (
    latest.current.read.pending(key)
    || latest.current.unread.pending(key)
    || latest.current.subagentArchive.pending(key)
    || parentReadProtects(key)
  ), [parentReadProtects]);

  const read = useReadControl({ isReadable, onReadCard: afterReadCardMarks, isBusy: subagentBusy, toast });
  const unread = useUnreadControl({ onUnreadCard: afterUnreadCardMarks, isBusy: subagentBusy, toast });
  const subagentArchive = useSubagentArchiveControl({ onChange: afterSubagentMarks, isBusy: subagentBusy, toast });


  const reconcileRead = read.reconcile;
  // The board's own host also recovers workspace worktrees through its plugin server. Read back on that host.
  const ownTasks = useRef(ownAvailability.tasks);
  ownTasks.current = ownAvailability.tasks;
  const verifyUnarchive = useCallback((agentId: string) => ownTasks.current.refreshParent(agentId), []);
  const unarchive = useUnarchiveControl({ available: stop.available, verify: verifyUnarchive, toast });
  const archive = useArchiveControl({ paseo: boardApi, toast });
  const titleUpdates = useTitleUpdateControl(paseo);
  // Follow automatic titles while their source tasks are running.
  const titleSettings = useSettings(TITLE_GENERATION_SETTINGS);
  const automaticTitles = ownsBoard() && titleSettings.status === "ready" && titleSettings.values.afterFirstReply;
  const turnsRunning = useRef<ReadonlySet<string> | null>(null);
  // This host's running tasks, from its own store: titles come from this plugin's server, which only knows its own host's agents,
  // and a host filter that leaves the host out does not stop the turns there.
  const ownById = ownAvailability.tasks.byId;
  const ownExtraParents = ownAvailability.tasks.extraProviderParents;
  const ownReady = ownAvailability.tasks.ready;
  useEffect(() => {
    if (!ownReady) return;
    const running = new Set<string>();
    for (const [id, card] of ownById) if (turnRunning(card) && !remoteCard(card)) running.add(id);
    if (turnsRunning.current) {
      for (const id of running) {
        if (!turnsRunning.current.has(id) && automaticTitles) titleUpdates.attach(id);
      }
      // Filtered subscriptions can remove a card before its next snapshot arrives.
      for (const id of turnsRunning.current) if (!ownById.has(id)) running.add(id);
    }
    turnsRunning.current = running;
  }, [ownById, ownReady, automaticTitles, titleUpdates]);
  const remoteTitles = useMemo(() => new Map(allHosts.remoteHosts.flatMap(({ host }) => {
    const plugin = remotePlugin(host);
    return plugin ? [[host.id, plugin.titles] as const] : [];
  })), [allHosts.remoteHosts]);
  const revealingTitles = useRevealingTitles(titleUpdates, remoteTitles);
  const previousTitleLanes = useRef(tasks.lanes);
  const titleLanes = useMemo(() => holdRevealingTitles(previousTitleLanes.current, tasks.lanes, revealingTitles), [tasks.lanes, revealingTitles]);
  previousTitleLanes.current = titleLanes;
  const { stoppedManually, noteRunning, reconcile, restored } = stop;
  const stoppedIds = useMemo(() => restoredStops(stoppedManually, restored, tasks.byId), [stoppedManually, restored, tasks.byId]);
  // Every card the board can draw: the store's, with a card for each provider subagent.
  const unfiltered = useMemo(
    () => withSubagentCards(withStopReasons(titleLanes, stoppedIds, strings.stoppedManually), {
      showArchived,
      extraParents: tasks.extraProviderParents,
      historyWindowMs: tasks.historyWindowMs,
    }),
    [titleLanes, stoppedIds, strings.stoppedManually, showArchived, tasks.extraProviderParents, tasks.historyWindowMs],
  );
  const [fullConversationSearch, setFullConversationSearchState] = useState(false);
  const firstPrompts = useSearchFirstPrompts(boardApi, unfiltered, filters.query, !searchCancelled && !fullConversationSearch);
  const retryFirstPrompt = firstPrompts.retryCard;
  // The full-text search runs on this plugin's server, which reads its own host's conversations only.
  const conversationLanes = useMemo(() => (allHosts.merged ? ownHostLanes(unfiltered) : unfiltered), [allHosts.merged, unfiltered]);
  const conversations = useSearchConversations(paseo, conversationLanes, fullConversationSearch ? filters.query : "", !searchCancelled);
  const search = fullConversationSearch ? conversations : firstPrompts;
  const filtered = useMemo(() => filterLanes(unfiltered, filters, search.messages, home), [unfiltered, filters, search.messages, home]);
  // The order is taken when the sort or the cards change, never on a clock
  // tick, so a duration sort does not reshuffle every second.
  const sort = params.sort;
  const compareNames = useMemo(() => nameCompare(language), [language]);
  const sorted = useMemo(() => sortLaneCards(filtered, sort, Date.now(), compareNames), [filtered, sort, compareNames]);
  // A lane whose cards and paging held keeps its identity, so it skips its render when another lane changes.
  const lanesRef = useRef(sorted);
  const lanes = useMemo(() => keepSameLanes(lanesRef.current, sorted), [sorted]);
  lanesRef.current = lanes;
  // Kept while no lane's count changes, so the lanes skip their render as with `keepSameLanes`.
  const hiddenRef = useRef<Record<LaneId, number> | null>(null);
  const hidden = useMemo(() => keepSameCounts(hiddenRef.current, hiddenCounts(unfiltered, filtered)), [unfiltered, filtered]);
  hiddenRef.current = hidden;
  const hiddenSubtasks = useMemo(
    () => (filters.hideSubtasks ? hiddenSubtaskCount(unfiltered, filtered, filters, search.messages, home) : 0),
    [unfiltered, filtered, filters, search.messages, home],
  );
  const total = laneOrder.reduce((sum, id) => sum + lanes[id].cards.length, 0);
  // Switching the archived lane rearranges the lanes as a filter does, twice when it turns on: at once, and when the list with archived agents lands.
  const archivedSettling = showArchived && lanes.archived.initialLoading === true && lanes.archived.cards.length === 0;
  // A filter is one press, and its cards move: a search would be slow to read if every keystroke slid them, and a new sort reorders every lane.
  const query = params.query.trim();
  const sortKey = encodeSort(params.sort);
  const scope = useMemo(() => ({ query, sortKey, showArchived, archivedSettling, fullConversationSearch }), [query, sortKey, showArchived, archivedSettling, fullConversationSearch]);
  // A stop whose agents have left running is done; a card stopped from the
  // board that runs again drops its "Stopped manually".
  // Stops are the own host's: its store says, on the board or left out by the host filter.
  useEffect(() => {
    reconcile();
    for (const id of stoppedManually) {
      const card = ownById.get(id);
      if (card && !remoteCard(card) && (turnRunning(card) || card.lane === "needs_input")) noteRunning(id);
    }
  }, [ownById, stoppedManually, noteRunning, reconcile]);
  // A read is done once its card has left review.
  useEffect(() => reconcileRead(), [ownById, ownExtraParents, reconcileRead]);


  const [highlighted, setHighlighted] = useState<{ id: string; host: string | null; subagentParentId?: string | null } | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlight = useCallback((agentId: string, host: string | null, subagentParentId?: string | null) => {
    clearTimeout(highlightTimer.current ?? undefined);
    setHighlighted({ id: agentId, host, subagentParentId });
    highlightTimer.current = setTimeout(() => setHighlighted(null), MOTION.highlightMs);
  }, []);
  useEffect(() => () => {
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
  }, []);

  // Callbacks read the latest values through a ref, so the memoized cards see stable functions.
  const latest = useRef({ props, paseo: boardApi, toast, stop, read, unread, subagentArchive, unarchive, archive, strings, tasks, lanes, availability, language, fullConversationSearch, search });
  latest.current = { props, paseo: boardApi, toast, stop, read, unread, subagentArchive, unarchive, archive, strings, tasks, lanes, availability, language, fullConversationSearch, search };
  // Where an action goes, from the board on screen: a render React has not
  // committed (or drops) may already route elsewhere, as when the host
  // filter drops a host, while the screen still shows another host's cards. Written
  // before any layout effect of the commit runs.
  const ownStore = ownAvailability.tasks;
  const acting = useRef({ paseo: boardApi, availability, fullConversationSearch, own: ownStore });
  useInsertionEffect(() => {
    acting.current = { paseo: boardApi, availability, fullConversationSearch, own: ownStore };
  }, [boardApi, availability, fullConversationSearch, ownStore]);
  const setFullConversationSearch = useCallback((on: boolean) => {
    setFullConversationSearchState(on);
    latest.current.toast.show(latest.current.strings.fullConversationToast(on));
  }, []);
  const [checkingWrites, setCheckingWrites] = useState<ReadonlySet<string>>(() => new Set());
  const checkingWritesRef = useRef(new Set<string>());
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const setCheckingWrite = useCallback((key: string, on: boolean) => {
    if (checkingWritesRef.current.has(key) === on) return;
    const next = new Set(checkingWritesRef.current);
    if (on) next.add(key);
    else next.delete(key);
    checkingWritesRef.current = next;
    setCheckingWrites(next);
  }, []);
  // `via`: the host of the card pressed, none for the board's own. A card the
  // board on screen no longer has on that host is not acted on, and asks
  // nothing of this plugin's server (`pressStillOnBoard`).
  const write = useCallback((agentId: string, operation: TaskOperation, action: () => void, via: TaskHost | undefined) => {
    // One check at a time per operation on a task, on its host: another host's task under the id has its own.
    const key = writeKey(operation, agentId, via);
    if (checkingWritesRef.current.has(key)) return;
    const current = acting.current;
    if (!pressStillOnBoard(current.availability.tasks, agentId, via)) return;
    setCheckingWrite(key, true);
    void current.availability.check(agentId, operation, via).then((issue) => {
      // Judged again on the board on screen now: the task pressed, on its host, still there (another host's routing changing meanwhile does not matter).
      if (!mountedRef.current || !pressStillOnBoard(acting.current.availability.tasks, agentId, via)) return;
      if (issue) {
        latest.current.toast.error(taskIssueText(issue, latest.current.language));
        return;
      }
      action();
    }).finally(() => {
      if (mountedRef.current) setCheckingWrite(key, false);
    });
  }, [setCheckingWrite]);
  const setLaneWidth = useCallback((width: LaneWidth) => {
    void updateDevice({ laneWidth: width }).catch(() => latest.current.toast.error(latest.current.strings.laneWidth.saveFailed));
  }, [updateDevice]);
  const setShowArchived = useCallback((on: boolean) => {
    // `useTasks` follows the setting afterwards and finds the lane already switched.
    setTasksArchivedLane(latest.current.paseo, on);
    void updateDevice({ showArchived: on }).catch(() => {
      // The setting kept its old value, which the switch showed: the lane goes back to it.
      setTasksArchivedLane(latest.current.paseo, !on);
      latest.current.toast.error(latest.current.strings.archivedLane.saveFailed);
    });
  }, [updateDevice]);
  const hostBadges = useHostBadges(hostFilterShown);
  // Host colours set here reach the user's other devices while the board shows, pills drawn or not.
  useHostAppearanceSharing(visible);
  const hostOptions = useMemo<readonly HostOption[]>(() => {
    if (!hostFilterShown) return NO_HOST_OPTIONS;
    const own = configuredHosts.find((host) => host.serverId === hostId);
    const offBoard = new Map(allHosts.offBoard.map((host) => [host.id, host.tasks]));
    const option = (id: string, label: string, summary: ConfiguredHost | undefined, local: boolean, badge = hostBadgeOf(hostBadges, id, summary)): HostOption => ({
      id,
      label: label || id,
      count: 0,
      // Keep explicit checks so one click can exclude a host after selecting all.
      on: rawParams.hosts.includes(id),
      online: summary?.status === undefined || summary.status === "online",
      local,
      glyph: badge.glyph,
      color: badge.color,
      ...(offBoard.has(id) ? { offBoardLanes: offBoard.get(id)!.lanes, offBoardExtraParents: offBoard.get(id)!.extraProviderParents } : null),
    });
    return [
      option(hostId, own?.label || props.host.label, own, true),
      ...configuredHosts.filter((host) => host.serverId !== hostId).map((host) => option(host.serverId, host.label, host, false)),
    ];
  }, [hostFilterShown, configuredHosts, hostId, props.host.label, rawParams.hosts, hostBadges, allHosts.offBoard]);
  // A launch must not interpret a temporarily missing host as a request for the installation.
  const hostsControl = useMemo(() => ({ options: hostOptions, merged: allHosts.merged, requested: rawParams.hosts }),
    [hostOptions, allHosts.merged, rawParams.hosts]);
  const setAutoCollapseEmptyLanes = useCallback((on: boolean) => {
    void updateDevice({ autoCollapseEmptyLanes: on }).catch(() => latest.current.toast.error(latest.current.strings.emptyLanes.saveFailed));
  }, [updateDevice]);
  const setShowEmptyGroups = useCallback((on: boolean) => {
    void updateDevice({ showEmptyGroups: on }).catch(() => latest.current.toast.error(latest.current.strings.emptyGroups.saveFailed));
  }, [updateDevice]);
  // The subagents' cards indexed both by exact `searchMessageKey` (host + parent + id)
  // and by bare `id` fallback when unambiguous: the store's `byId` has only real agents.
  // Also index archived provider rows on live parents so clicking or opening a menu from a parent
  // row still resolves the card even while `showArchived` is false.
  const subagentCards = useMemo(() => {
    const byExact = new Map<string, TaskCard>();
    const byId = new Map<string, TaskCard>();
    const ambiguousIds = new Set<string>();
    const index = (card: TaskCard) => {
      const exact = searchMessageKey(card);
      if (byExact.has(exact)) return;
      byExact.set(exact, card);
      if (byId.has(card.id)) ambiguousIds.add(card.id);
      else byId.set(card.id, card);
    };
    for (const id of LANE_ORDER) {
      for (const card of unfiltered[id].cards) {
        if (card.subagent) index(card);
      }
    }
    for (const id of LANE_ORDER) {
      if (id === "archived") continue;
      for (const card of titleLanes[id].cards) {
        if (!card.children.some((child) => child.kind === "provider")) continue;
        for (const sub of subagentCardsOf(card)) index(sub);
      }
    }
    return { byExact, byId, ambiguousIds };
  }, [unfiltered, titleLanes]);

  const unfilteredRef = useRef(unfiltered);
  unfilteredRef.current = unfiltered;
  const inUnfilteredWindow = useCallback((card: TaskCard) => (
    unfilteredRef.current[card.lane].cards.some((each) => searchMessageKey(each) === searchMessageKey(card))
  ), []);
  const subagentCardsRef = useRef(subagentCards);
  subagentCardsRef.current = subagentCards;

  // Details use the same displayed rows as an archived parent on the board.
  const historicalParents = useMemo(() => {
    const out = new Map<string, TaskCard>();
    for (const card of filtered.archived.cards) {
      const original = tasks.byId.get(card.id);
      if (original && card.children.length > original.children.length) out.set(card.id, card);
    }
    return out;
  }, [filtered.archived.cards, tasks.byId]);
  const historicalParentsRef = useRef(historicalParents);
  historicalParentsRef.current = historicalParents;
  // Committed-render card indexes (updated in `useInsertionEffect`), so async submissions (`submitQuestions`, etc.)
  // never observe uncommitted/dropped concurrent renders!
  const committedCardsRef = useRef({ byId: tasks.byId, subagentCards, historicalParents });
  useInsertionEffect(() => {
    committedCardsRef.current = { byId: tasks.byId, subagentCards, historicalParents };
  }, [tasks.byId, subagentCards, historicalParents]);
  // Stable, reading the refs, so a lane's memo does not draw it again for it.
  const cardById = useCallback((id: string) => historicalParentsRef.current.get(id) ?? byIdRef.current.get(id) ?? subagentCardsRef.current.byId.get(id), []);
  const cardOn = useCallback((id: string, host: string | null, subagentParentId?: string | null) => {
    const on = (card: TaskCard | undefined) => (card && hostKeyOf(card) === host ? card : undefined);
    if (subagentParentId != null) {
      const baseKey = host === null ? id : `${host}\u0000${id}`;
      return subagentCardsRef.current.byExact.get(`${baseKey}\u0000sub\u0000${subagentParentId}`);
    }
    const realCard = on(historicalParentsRef.current.get(id)) ?? on(byIdRef.current.get(id)) ?? cardOnHost(latest.current.tasks, id, host);
    if (subagentParentId === null) return realCard;
    // Only fall back to a bare-id subagent lookup when `subagentParentId` was omitted AND unambiguous on this host.
    if (subagentCardsRef.current.ambiguousIds.has(id)) return realCard;
    return realCard ?? on(subagentCardsRef.current.byId.get(id));
  }, []);
  const committedCardOn = useCallback((id: string, host: string | null, subagentParentId: string | null) => {
    const snap = acting.current;
    const cardsSnap = committedCardsRef.current;
    const on = (card: TaskCard | undefined) => (card && hostKeyOf(card) === host ? card : undefined);
    if (subagentParentId !== null) {
      const baseKey = host === null ? id : `${host}\u0000${id}`;
      return cardsSnap.subagentCards.byExact.get(`${baseKey}\u0000sub\u0000${subagentParentId}`);
    }
    return on(cardsSnap.historicalParents.get(id)) ?? on(cardsSnap.byId.get(id)) ?? cardOnHost(snap.availability.tasks, id, host);
  }, []);
  const toastMessage = useCallback((message: string) => latest.current.toast.show(message), []);
  // Every open comes from a card, and names its host (`via`): none is the
  // board's own host, for a card a board with one host drew too. A parent off
  // the board runs on the host of the card it was opened from.
  const open = useCallback((agentId: string, via?: TaskHost) => {
    const host = hostKeyOf({ host: via });
    // Callers pass a resolved real Paseo agent ID (`openOnHost` resolves any provider subagent card to `card.parent.id`
    // before invoking `open`). Never infer a provider subagent by bare `agentId` here, or an off-board real parent `P`
    // would be hijacked by an unrelated task's provider subagent that happens to share child ID `P`!
    // One task per id on the board: once another host's task shows under the id, this host's copy is hidden, and nothing opens it (judged on the board on screen).
    const shown = acting.current.availability.tasks.byId.get(agentId);
    if (shown && hostKeyOf(shown) !== host) return;
    // The real task on the board on screen, or off it (`subagentParentId: null`).
    const card = shown ?? cardOn(agentId, host, null);
    // The cards hide Open on an archived task; this catches the keyboard and anything else.
    if (card && !opensInPaseo(card)) {
      latest.current.toast.show(latest.current.strings.archivedLane.cannotOpen);
      return;
    }
    const navigation = latest.current.props.navigation;
    if (!navigation) return;
    if (via && !via.local) {
      const plugin = remotePlugin(card?.host);
      if (plugin) void plugin.clear(agentId).catch((error: unknown) => latest.current.toast.error(errorText(error)));
      navigation.openAgent({ agentId, serverId: via.id });
      return;
    }
    navigation.openAgent({ agentId });
    // Opened is seen: a task marked unread does not stay in review.
    openedTask(acting.current.paseo, agentId);
  }, []);
  // The board on screen asks: a card leaving after the host filter dropped its host is drawn by a board this render has already replaced.
  const requestProjectIcon = useCallback((projectId: string, card: { host?: TaskHost }) => acting.current.availability.tasks.requestProjectIcon(projectId, card), []);
  const buttonsFor = useCallback((card: TaskCard) => canWriteBoard(card.host) ? buttonsIn(card, language) : NO_BUTTONS, [language]);
  const hasNavigation = props.navigation !== undefined;
  const focusAvailable = supportsFocusHost(props.navigation);
  const focusHost = useCallback((card: TaskCard) => {
    if (!canFocusHost(card)) return;
    const serverId = card.host.id;
    const words = cardStrings(latest.current.language);
    const title = words.focusTitle(card.host.label);
    const run = () => {
      // The host filter can change while the confirmation is open.
      const shown = acting.current.availability.tasks.byId.get(card.id);
      const navigation = latest.current.props.navigation;
      if (!mountedRef.current || !shown || !canFocusHost(shown) || shown.host.id !== serverId) return;
      if (!navigation || !supportsFocusHost(navigation)) return;
      const target = { agentId: card.id, serverId, focusHost: true };
      navigation.openAgent(target);
    };
    if (Platform.OS !== "web") {
      Alert.alert(title, words.focusMessage, [
        { text: words.cancelTitle, style: "cancel" },
        { text: words.focusConfirm, onPress: run },
      ]);
      return;
    }
    void confirmDialog({ title, message: words.focusMessage, confirmLabel: words.focusConfirm, cancelLabel: words.cancelTitle })
      .then((yes) => { if (yes) run(); })
      .catch((error: unknown) => latest.current.toast.error(errorText(error)));
  }, []);
  // Drafts and answered questions are kept per client, not per routing: picking hosts in the host filter keeps them, and the open dialog.
  const questionScope = cardApi(boardApi, undefined);
  const questionDialog = useMemo(() => questionDialogStore(questionScope).fork(), [questionScope]);
  // The daemon of the card pressed, taken when it was pressed, from the board on screen (`pressedTaskApi`).
  const pressedOwner = useCallback((agentId: string, via: TaskHost | undefined) => pressedTaskApi(acting.current.paseo, acting.current.availability.tasks, agentId, via), []);
  const submitQuestions = useCallback(async (state: QuestionDialogState) => {
    const current = acting.current;
    const host = hostKeyOf(state);
    const subParent = state.subagentParentId ?? null;
    // The answer goes to the host the question was opened for; `submitQuestion` refuses it unless the committed card on screen is still that exact task & question.
    const card = committedCardOn(state.agentId, host, subParent);
    const paseo = cardApi(current.paseo, card && questionRequestKey(card) === state.key ? card : { id: state.agentId, host: state.host });
    // Checked against the committed board on screen (`committedCardOn` reads `acting.current`) when the check answers, and answered through that card's API then.
    await submitQuestion(paseo, state, latest.current.language, (id) => committedCardOn(id, host, subParent), (id) => current.availability.check(id, "permission", state.host), (updated) => cardApi(acting.current.paseo, updated));
  }, [committedCardOn]);
  const stopAvailable = stop.available;
  const readAvailable = read.available;
  const unarchiveAvailable = unarchive.available;
  const unarchiveAvailableOn = useCallback((host?: TaskHost) => canWriteBoard(host) && (host && !host.local ? host.online : unarchiveAvailable), [unarchiveAvailable]);
  const pressUnarchive = useCallback((agentId: string, via?: TaskHost) => {
    if (!canWriteBoard(via)) return;
    if (!via || via.local) {
      if (latest.current.unarchive.available) write(agentId, "unarchive", () => latest.current.unarchive.press(agentId), via);
      return;
    }
    const current = () => cardOnHost(acting.current.availability.tasks, agentId, via.id);
    const card = current();
    if (card?.archived !== "agent" || remoteUnarchiveBlocked(card) !== null || !card.host?.online) return;
    const paseo = hostApi(card.host);
    if (!paseo) return;
    const stillOn = () => {
      const next = current();
      return mountedRef.current && next?.archived === "agent" && remoteUnarchiveBlocked(next) === null && !!next.host?.online && hostApi(next.host) === paseo;
    };
    latest.current.unarchive.press(agentId, { hostId: via.id, paseo, workspaceId: card.location.workspaceId, stillOn });
  }, [write]);
  const pressRead = useCallback((card: TaskCard) => {
    if (remoteCard(card)) {
      const current = cardOnHost(acting.current.availability.tasks, card.id, hostKeyOf(card));
      if (current?.host === card.host && current?.readable) latest.current.read.press(current);
      return;
    }
    // A provider read only writes a plugin mark. It has no daemon agent to check.
    if (card.subagent) {
      if (subagentBusy(readKey(card))) return;
      return latest.current.read.press(card);
    }
    // Only acknowledge failures visible at click time, even if another arrives during the check.
    write(card.id, "read", () => latest.current.read.press(card), card.host);
  }, [write, subagentBusy]);

  const pressUnread = useCallback((card: TaskCard) => {
    if (!remoteCard(card)) {
      if (ownsBoard()) latest.current.unread.press(card);
      return;
    }
    const current = cardOnHost(acting.current.availability.tasks, card.id, hostKeyOf(card));
    if (current && current.host === card.host && remotePlugin(current.host)) latest.current.unread.press(current);
  }, []);
  // A read-only home board can still display a writable remote card.
  const writes = canWriteBoard() || allHosts.merged;
  const callbacks = useMemo<CardCallbacks>(
    () => ({
      titleUpdates: ownsBoard() ? titleUpdates : undefined,
      // Judged on the search and cards on screen, as the first-message reads are.
      onSearchPromptRetry: (card) => {
        if (acting.current.fullConversationSearch) {
          void conversations.status.retryCard(card);
          return;
        }
        void retryFirstPrompt(card);
      },
      onOpen: hasNavigation ? open : undefined,
      onFocusHost: focusAvailable ? focusHost : undefined,
      // `via`: the host of the card pressed (its subtask row, or its parent link); none for the board's own.
      // When `subagentParentId` is omitted on a subtask/parent reveal, the target is a real Paseo agent (`null`),
      // whereas a provider subagent row passes `subagentParentId: card.id` explicitly!
      onReveal: (agentId, parentId, via, subagentParentId) => {
        const host = hostKeyOf({ host: via });
        const scope = subagentParentId ?? null;
        if (parentId && !findCard(latest.current.lanes, agentId, host, scope)) {
          const card = cardOn(agentId, host, scope);
          if (card) handlers.current?.details(card, true, parentId);
          else open(parentId, via);
          return;
        }
        handlers.current?.reveal(agentId, via, scope);
      },
      // Remote stops use the owning client's API independently of the local CLI.
      onStop: stopAvailable ? (card, stopOptions) => { if (!remoteCard(card)) latest.current.stop.press(card, stopOptions); } : undefined,
      onRemoteStop: (card, options) => { if (remoteCard(card)) latest.current.stop.press(card, options); },
      onCancelStop: (agentId) => latest.current.stop.cancel(agentId),
      // The server cannot reach the daemon itself: no Mark read either.
      onRead: readAvailable ? pressRead : undefined,
      onRemoteRead: pressRead,
      onRemoteUnread: pressUnread,
      // A file the plugin keeps: not gated on the daemon, and not a blocked write.
      onUnread: ownsBoard() ? pressUnread : undefined,
      onSubagentArchive: !ownsBoard() ? undefined : (card) => { if (!remoteCard(card) && card.subagent) latest.current.subagentArchive.archive(card); },
      onSubagentUnarchive: !ownsBoard() ? undefined : (card) => { if (!remoteCard(card) && card.subagent) latest.current.subagentArchive.unarchive(card); },
      onUnarchive: writes && (unarchiveAvailable || hostFilterShown) ? pressUnarchive : undefined,
      onArchive: !writes ? undefined : (agentId, scope, via) => {
        if (!canWriteBoard(via)) return;
        const owner = pressedOwner(agentId, via);
        if (owner) write(agentId, "archive", () => latest.current.archive.press(agentId, scope, owner, () => pressStillOnBoard(acting.current.availability.tasks, agentId, via)), via);
      },
      onPermission: !writes ? undefined : (card, button) => {
        if (!canWriteBoard(card.host)) return;
        if (button.kind === "question") {
          // Its newest snapshot for this exact real/subagent identity, unless a same-id card of another host shows by now.
          questionDialog.open(cardOn(card.id, hostKeyOf(card), card.subagent ? card.parent?.id ?? "" : null) ?? card);
          return;
        }
        if (button.kind === "open") {
          openOnHost(card.id, card, open);
          return;
        }
        const requestId = card.permission?.requestId;
        if (!requestId) return;
        write(card.id, "permission", () => {
          // Answered through the card on screen once the check answers: the same task on its host, still asking this request (a reconnect may have given its host a new API).
          const now = acting.current;
          const current = cardOnHost(now.availability.tasks, card.id, hostKeyOf(card));
          if (current?.permission?.requestId !== requestId) return;
          void respondToPermission(cardApi(now.paseo, current), card.id, button, requestId).catch((error: unknown) =>
            latest.current.toast.error(latest.current.strings.answerFailed(errorText(error))),
          );
        }, card.host);
      },
      onDetails: (card) => handlers.current?.details(card),
      onFilter: (card, by) => setParams((current) => filterToCard(current, card, latest.current.tasks.workspaces, by)),
      filterState: (card) => cardFilterState(paramsRef.current, card, latest.current.tasks.workspaces),
    }),
    [writes, hasNavigation, focusAvailable, focusHost, stopAvailable, readAvailable, pressRead, pressUnread, unarchiveAvailable, hostFilterShown, pressUnarchive, open, handlers, setParams, titleUpdates, write, cardById, conversations.status, retryFirstPrompt, questionDialog],
  );

  const guardedRead = useMemo(() => ({
    ...read,
    pending: (agentId: string) => read.pending(agentId) || checkingWrites.has(writeKey("read", agentId)),
    press: pressRead,
  }), [read, pressRead, checkingWrites]);
  const guardedUnread = useMemo(() => ({
    ...unread,
    pending: (key: string) => unread.pending(key) || parentReadProtects(key),
    press: pressUnread,
  }), [unread, parentReadProtects, checkingWrites, pressUnread]);
  const guardedSubagentArchive = useMemo(() => ({
    ...subagentArchive,
    pending: (key: string) => subagentArchive.pending(key) || parentReadProtects(key),
  }), [subagentArchive, parentReadProtects, checkingWrites]);

  const guardedUnarchive = useMemo(() => ({
    availableOn: unarchiveAvailableOn,
    pending: (agentId: string, host?: TaskHost) => unarchive.pending(agentId, hostKeyOf({ host })) || checkingWrites.has(writeKey("unarchive", agentId, host)),
    press: pressUnarchive,
  }), [unarchive, unarchiveAvailableOn, pressUnarchive, checkingWrites]);
  const guardedArchive = useMemo(() => ({
    ...archive,
    // The task drawn, on its host and its daemon (the card being drawn names them): another host's check or archive under way is not its.
    pending: (agentId: string, host: TaskHost | undefined) => {
      const owner = remoteCard({ host }) ? cardApi(acting.current.paseo, { id: agentId, host }) : cardApi(acting.current.paseo, undefined);
      return archive.pending(agentId, owner) || checkingWrites.has(writeKey("archive", agentId, host));
    },
    press: (agentId: string, via?: TaskHost) => {
      const owner = pressedOwner(agentId, via);
      if (owner) write(agentId, "archive", () => archive.press(agentId, undefined, owner, () => pressStillOnBoard(acting.current.availability.tasks, agentId, via)), via);
    },
  }), [archive, write, checkingWrites]);

  const board = {
    hostId,
    language,
    strings,
    settings,
    laneWidth,
    setLaneWidth,
    showArchived,
    setShowArchived,
    showEmptyGroups,
    setShowEmptyGroups,
    autoCollapseEmptyLanes: settings.board.autoCollapseEmptyLanes,
    setAutoCollapseEmptyLanes,
    params,
    scope,
    setParams,
    defaults,
    filters,
    tasks,
    paseo: boardApi,
    hosts: hostsControl,
    lanes,
    inUnfilteredWindow,
    searchStatus: search.status,

    searchHistoryLoading,
    searchCancelled,
    setSearchCancelled,
    fullConversationSearch,
    setFullConversationSearch,
    cardById,
    cardOn,
    hidden,
    hiddenSubtasks,
    laneOrder,
    total,
    fields,
    titleLines,
    expandedTodo,
    setTodoExpanded,
    expandedSubtasks,
    setSubtasksExpanded,
    clock,
    visible,
    stop,
    read: guardedRead,
    unread: guardedUnread,
    unarchive: guardedUnarchive,
    archive: guardedArchive,
    subagentArchive: guardedSubagentArchive,
    callbacks,

    questionDialog,
    submitQuestions: writes ? submitQuestions : undefined,
    buttonsFor,
    requestIcon: fields.projectIcon ? requestProjectIcon : undefined,
    highlighted,
    highlight,
    toastMessage,
    notice,
    dismissNotice,
  };
  const boardRef = useRef<BoardController>(board);
  if ((Object.keys(board) as (keyof BoardController)[]).some((key) => board[key] !== boardRef.current[key])) boardRef.current = board;
  return boardRef.current;
}

/**
 * Whether the board on screen (`byId`) still has the task a card pressed was
 * drawn for. Every press comes from a card, and names the card's host (`via`):
 * none is the board's own host, for a card a board with one host drew (it may
 * still show, a render late, once another host is read). A card drawn a render
 * late (the desktop lanes are deferred) may be gone from the board, or its id
 * may name another host's task there by now: another host's card is acted on
 * only while the board still has it on that host. The board's own task is
 * acted on unless another host's task shows under its id now; off the board,
 * it is still the own host's to act on (this plugin's server and its daemon).
 */
export function pressStillOnBoard(tasks: Pick<TasksHandle, "byId" | "cardOn">, agentId: string, via: TaskHost | undefined): boolean {
  // The board's own task: unless another host's task shows under the id now (one off the board is still this host's to act on).
  if (!via || via.local) {
    const shown = tasks.byId.get(agentId);
    return shown === undefined || hostKeyOf(shown) === null;
  }
  return cardOnHost(tasks, agentId, via.id) !== undefined;
}

/** The key of a write's availability check: the operation, the task's host (`hostKeyOf`) and its id. */
function writeKey(operation: TaskOperation, agentId: string, via?: TaskHost): string {
  return `${operation}:${hostKeyOf({ host: via }) ?? ""}:${agentId}`;
}

/**
 * The daemon to act on for a card pressed (`via`: the card's host, none for
 * the board's own), taken when it was pressed: a check runs before the
 * action, and by then another host's same-id card may show instead. Null when
 * the board on screen no longer has the task (`pressStillOnBoard`): nothing
 * is done.
 */
export function pressedTaskApi(paseo: PaseoApi, tasks: Pick<TasksHandle, "byId" | "cardOn">, agentId: string, via: TaskHost | undefined): PaseoApi | null {
  if (!via || via.local) return cardApi(paseo, undefined);
  const card = cardOnHost(tasks, agentId, via.id);
  return card ? cardApi(paseo, card) : null;
}

const NO_HOST_OPTIONS: readonly HostOption[] = [];

/** Per lane, how many of its cards the filters leave out. */
export function hiddenCounts(all: Record<LaneId, LaneModel>, shown: Record<LaneId, LaneModel>): Record<LaneId, number> {
  const out = {} as Record<LaneId, number>;
  for (const id of LANE_ORDER) out[id] = Math.max(0, all[id].cards.length - shown[id].cards.length);
  return out;
}

/** The lanes still waiting on someone: the sidebar's counts. */
const PENDING_LANES: readonly LaneId[] = ["needs_input", "running", "review"];

/**
 * The pending cards hiding subtasks leaves out of `shown`: the same filters
 * with subtasks shown, less what shows. The gap between the sidebar's
 * numbers and the lanes' while the switch is off.
 */
export function hiddenSubtaskCount(all: Record<LaneId, LaneModel>, shown: Record<LaneId, LaneModel>, filters: BoardFilters, firstMessages?: ReadonlyMap<string, string>, home?: string): number {
  // Filter across the complete `all` lanes so taskKey collision checks see done/archived real tasks too,
  // then aggregate only across `PENDING_LANES`.
  const withSubtasks = filterLanes(all, { ...filters, hideSubtasks: false }, firstMessages, home);
  return PENDING_LANES.reduce((sum, id) => sum + Math.max(0, withSubtasks[id].cards.length - shown[id].cards.length), 0);
}

function keepSameCounts(last: Record<LaneId, number> | null, next: Record<LaneId, number>): Record<LaneId, number> {
  return last && LANE_ORDER.every((id) => last[id] === next[id]) ? last : next;
}

/** Where a task's card sits in the filtered lanes, or null when the filters hide it; with `host` (`hostKeyOf`), only that host's card counts. */
export function findCard(lanes: Record<LaneId, LaneModel>, agentId: string, host?: string | null, subagentParentId?: string | null): { lane: LaneId; index: number } | null {
  for (const id of LANE_ORDER) {
    const index = lanes[id].cards.findIndex((card) => {
      if (card.id !== agentId) return false;
      if (host !== undefined && hostKeyOf(card) !== host) return false;
      if (subagentParentId !== undefined) {
        return subagentParentId === null ? !card.subagent : Boolean(card.subagent) && card.parent?.id === subagentParentId;
      }
      return true;
    });
    if (index >= 0) return { lane: id, index };
  }
  return null;
}


function sameFields(left: CardSettings, right: CardSettings): boolean {
  if (left === right) return true;
  const keys = Object.keys(right) as (keyof CardSettings)[];
  return keys.length === Object.keys(left).length && keys.every((key) => left[key] === right[key]);
}

/** Defer a revealing card's title update and position, leaving other updates and lane changes live. */
export function holdRevealingTitles(last: Record<LaneId, LaneModel>, next: Record<LaneId, LaneModel>, revealing: ReadonlySet<string>): Record<LaneId, LaneModel> {
  if (revealing.size === 0) return next;
  let out = next;
  for (const lane of LANE_ORDER) {
    const current = new Map<string, TaskCard>();
    for (const card of next[lane].cards) {
      if (!card.subagent) current.set(taskKey(card), card);
    }
    // Only between two snapshots of one task: another host's task under the id takes the row at once.
    const held = last[lane].cards.filter((card) => {
      const updated = current.get(taskKey(card));
      return revealing.has(taskKey(card)) && !card.subagent && updated !== undefined && updated.host === card.host && updated.title !== card.title;
    });
    if (held.length === 0) continue;
    const heldKeys = new Set(held.map((card) => taskKey(card)));
    const cards = next[lane].cards.filter((card) => !heldKeys.has(taskKey(card)) || card.subagent);
    for (const card of held) {
      const updated = current.get(taskKey(card))!;
      // Keep the old row identity and sort keys through a rename-only update.
      // Update autoReadTimeline, closed, status, and availability for reads and operation guards.
      // Other same-lane fields can lag until the reveal ends.
      const pinned = card.autoReadTimeline === updated.autoReadTimeline && card.closed === updated.closed &&
        card.status === updated.status && card.availability === updated.availability
        ? card : { ...card, autoReadTimeline: updated.autoReadTimeline, closed: updated.closed, status: updated.status, availability: updated.availability };
      cards.splice(Math.min(last[lane].cards.indexOf(card), cards.length), 0, pinned);
    }
    out = { ...out, [lane]: { ...next[lane], cards } };
  }
  return out;
}

/** `next`, with each lane that did not change taken from `last`; `last` itself when none did. */
export function keepSameLanes(last: Record<LaneId, LaneModel>, next: Record<LaneId, LaneModel>): Record<LaneId, LaneModel> {
  if (last === next) return last;
  let changed = false;
  const out = {} as Record<LaneId, LaneModel>;
  for (const id of LANE_ORDER) {
    const was = last[id];
    const now = next[id];
    const same = was.hasMore === now.hasMore && was.loading === now.loading && was.initialLoading === now.initialLoading && was.cards.length === now.cards.length && was.cards.every((card, index) => card === now.cards[index]);
    out[id] = same ? was : now;
    if (!same) changed = true;
  }
  return changed ? out : last;
}

/** The lanes with the board's own host's cards only (`remoteCard`), for what this plugin's server reads. */
function ownHostLanes(lanes: Record<LaneId, LaneModel>): Record<LaneId, LaneModel> {
  const out = {} as Record<LaneId, LaneModel>;
  for (const id of LANE_ORDER) {
    const lane = lanes[id];
    const cards = lane.cards.filter((card) => !remoteCard(card));
    out[id] = cards.length === lane.cards.length ? lane : { ...lane, cards };
  }
  return out;
}
