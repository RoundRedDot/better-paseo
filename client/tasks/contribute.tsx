import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { tasksAccessRpc, tasksAccessWatch } from "../../shared/tasks-rpc";
import { clearConnectionCarry } from "./board/carry";
import { boardRole, ownsBoard, setBoardAccess } from "./board/access";
import { tasksSettingsSchema } from "../../shared/tasks-settings";
import { subscribeEnhancerPreferences } from "../preferences";
import {
  setTasksBoardOpener,
  setTasksEnabled,
  setTasksSettingsOpener,
  setTasksStartupRead,
  subscribeTasksEnabled,
  tasksEnabled,
  tasksStartupRead,
} from "./board/enabled";
import { encodeBoardParams, lastBoardParams } from "./board/params";
import { BOARD_STRINGS } from "./board/strings";
import { registerBoardNavigation } from "./board/navigation-shortcuts";
import { subscribeHostLanguage } from "../i18n/host-language";
import { onTasksLanguageChange, resolveTasksLanguage, tasksI18nRevision } from "./i18n";
import { SETTINGS_SCREEN_ID, setSettingsTab } from "../settings-tab";
import {
  TasksBoardScreen,
  TasksSidebarEntry,
  cancelChunkLater,
  chunkNow,
  requestChunk,
  requestChunkLater,
  setChunkClient,
  subscribeChunk,
} from "./chunk/load";
import { loadMark } from "../debug/load-marks";
import { deviceTasksStore } from "./device-preferences";
import { deviceBoardPreferences } from "./device-store";
import { bindTasksShortcut, setHostShortcuts, usesHostShortcut } from "./open-shortcut";

/** The board's screen id; `openScreen({ screenId: TASKS_SCREEN_ID })` opens it. */
export const TASKS_SCREEN_ID = "tasks";

const KEYWORDS = ["tasks", "board", "kanban", "agents", "看板", "任务"];

/** The board with the filters it was last shown with. */
const boardRoute = () => ({ screenId: TASKS_SCREEN_ID, params: encodeBoardParams(lastBoardParams()) });

/**
 * Registers the Tasks board. The board can be turned off (`enabled` in its
 * settings, edited on the Tasks half of Better Paseo's settings page,
 * `settings-screen.ts`). Always registered: the board screen, which mounts
 * only when open and then says the board is off; the only work while off is
 * one settings read at startup. Turning the board on registers the sidebar
 * entry and the Command Center item; turning it off calls their cleanups, so
 * nothing of the board stays mounted. Titles follow the host's language: the
 * screen's in place, the others by registering again. Returns the cleanup.
 */
export function contributeTasks(client: PluginClientContext): () => void {
  let live = true;
  // The board's code comes in a chunk (`chunk/entry.ts`): here at once in a
  // checkout, or after a reconnect; otherwise fetched when someone opens the
  // board, or after startup for the sidebar row. Its data layer reads from
  // this host's plugin server once it is here.
  setBoardAccess("pending");
  setChunkClient(client);
  let stopData: (() => void) | null = null;
  const startData = () => {
    const chunk = chunkNow();
    if (live && ownsBoard() && chunk && !stopData) stopData = chunk.startTasksData(client);
  };
  const unsubscribeChunk = subscribeChunk(startData);
  let language = resolveTasksLanguage();

  // The pinned SDK predates the host's action registry.
  type OpenContext = Pick<PluginClientContext, "openScreen">;
  type Remove = () => void;
  const actions = client as PluginClientContext & {
    addAction?(item: { id: string; title: string; icon?: string; context: "global"; run?(context: OpenContext): void }): Remove;
    addKeybinding?(item: { action: string; combo: string; when?: { scope: string } }): Remove;
    addCommandCenterItem(item: { id: string; action: string; keywords: string[] }): Remove;
  };
  const native = Platform.OS === "web" && typeof actions.addAction === "function" && typeof actions.addKeybinding === "function";
  setHostShortcuts(native);
  const open = (context: OpenContext) => {
    const chunk = chunkNow();
    if (chunk) chunk.prefetchBoardFromCommand();
    else requestChunk();
    context.openScreen(boardRoute());
  };
  const registerCommands = (useHost: boolean) => {
    const command = { id: "open-tasks", keywords: KEYWORDS };
    const label = { title: BOARD_STRINGS[language].openBoard, icon: "SquareKanban", context: "global" as const };
    if (useHost) {
      const action = "tasks.open";
      const removeAction = actions.addAction!({ ...label, id: action, run: open });
      const removeBinding = actions.addKeybinding!({ action, combo: "Mod+Shift+Y" });
      const removeCommand = actions.addCommandCenterItem({ ...command, action });
      return () => { removeCommand(); removeBinding(); removeAction(); };
    }
    const unbind = bindTasksShortcut(deviceTasksStore, () => {
      requestChunk();
      client.openScreen(boardRoute());
    });
    const removeCommand = client.addCommandCenterItem({ ...command, ...label, onSelect: open });
    return () => { unbind(); void removeCommand(); };
  };
  const registerBoard = () => {
    const removeSidebar = client.addSidebarHeaderItem({ id: "tasks", title: BOARD_STRINGS[language].name, Component: TasksSidebarEntry });
    const removeNavigation = registerBoardNavigation(actions, language);
    const store = native ? deviceTasksStore() : null;
    let useHost = usesHostShortcut(store?.current()?.openShortcut);
    let removeCommands = registerCommands(useHost);
    const unsubscribe = store?.subscribe(() => {
      const next = usesHostShortcut(store.current()?.openShortcut);
      if (next === useHost) return;
      removeCommands();
      useHost = next;
      removeCommands = registerCommands(next);
    });
    return () => {
      unsubscribe?.();
      removeNavigation?.();
      removeCommands();
      void removeSidebar();
    };
  };

  // The screen stays registered whatever the setting: the host resolves a
  // board route (a reload, a restored tab, a link) once, before the startup
  // read could register it, and a registration costs nothing until the screen
  // is open. Its title is a function, so it follows the language in place.
  // `safeAreaBottom: false` lets the board paint its lane tint to the screen
  // edge on mobile hosts that support it, clearing `safeAreaInsets.bottom`
  // inside scrollable lists and floating controls instead.
  const removeScreen = (
    client.addScreen as (contribution: Parameters<PluginClientContext["addScreen"]>[0] & { safeAreaBottom?: boolean }) => ReturnType<PluginClientContext["addScreen"]>
  )({
    id: TASKS_SCREEN_ID,
    title: () => BOARD_STRINGS[resolveTasksLanguage()].name,
    Component: TasksBoardScreen,
    safeAreaBottom: false,
  });
  // The off board's "Open settings" lands on the Tasks half of the page.
  setTasksSettingsOpener(() => {
    setSettingsTab("tasks");
    client.openSettings(SETTINGS_SCREEN_ID);
  });
  // The settings page's "Open board", once the switch is on.
  setTasksBoardOpener(() => client.openScreen(boardRoute()));
  let removeBoard: (() => void) | null = null;
  let retried = false;
  const applyEnabled = () => {
    const on = live && tasksEnabled() === true;
    // A settings reader recovered after startup. Recheck access before mounting
    // the board so the owner also gets the server-backed data and actions.
    if (on && tasksStartupRead() === "failed" && boardRole() === "pending" && !retried) {
      retried = true;
      readAccess();
      return;
    }
    if (on && tasksStartupRead() === "failed") return;
    if (on && !removeBoard) {
      loadMark("tasks.enabled");
      removeBoard = registerBoard();
      // The sidebar row's counts draw with the chunk; it is fetched once
      // startup has settled, so it stays off the first chat rows.
      requestChunkLater();
    } else if (!on && removeBoard) {
      removeBoard();
      removeBoard = null;
      cancelChunkLater();
      // No warm subscription outlives the entry points.
      chunkNow()?.releaseBoardPrefetch();
    }
  };
  let revision = tasksI18nRevision();
  const relabel = () => {
    const next = resolveTasksLanguage();
    const nextRevision = tasksI18nRevision();
    if (!live || (next === language && nextRevision === revision)) return;
    language = next;
    revision = nextRevision;
    if (removeBoard) {
      removeBoard();
      removeBoard = registerBoard();
    }
  };
  const unsubscribeEnabled = subscribeTasksEnabled(applyEnabled);
  const unsubscribeLanguage = onTasksLanguageChange(relabel);
  const unsubscribePreferences = subscribeEnhancerPreferences(relabel);
  // On iOS and Android the host's language arrives from AsyncStorage after
  // this first look, with or without a Tasks component mounted.
  const unsubscribeHostLanguage = subscribeHostLanguage(relabel);
  applyEnabled();

  let accessVersion = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelRetry() {
    if (retryTimer === undefined) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  let stopAccess: (() => void) | null = null;
  function failAccess() {
    if (!live) return;
    accessVersion++;
    const stop = stopAccess;
    stopAccess = null;
    stop?.();
    stopData?.();
    stopData = null;
    clearConnectionCarry();
    setBoardAccess("pending");
    setTasksEnabled(null);
    // The host closes the subscription on read revocation. With no open
    // screen there is no retry button or settings reader to notice a grant.
    cancelRetry();
    retryTimer = setTimeout(() => readAccess(true), 15_000);
    setTasksStartupRead("failed", () => readAccess());
  }

  function watchAccess() {
    const refresh = () => readAccess(true);
    const closed = () => { if (stopAccess === handle) failAccess(); };
    const handle = client.subscribe(tasksAccessWatch, {}, refresh, { onClosed: closed });
    stopAccess = handle;
    void handle.ready.catch(closed);
  }

  // Older hosts have only an owner and keep using their settings reader.
  // An account update can overtake the initial read or an earlier invalidation.
  function readAccess(refresh = false) {
    if (!live) return;
    cancelRetry();
    const version = ++accessVersion;
    if (!refresh) setTasksStartupRead("pending");
    void Promise.resolve()
      .then(() => client.rpc(tasksAccessRpc, {}))
      .then((result) => {
        if (!live || version !== accessVersion) return;
        if (result?.status !== "ready") return failAccess();
        const parsed = tasksSettingsSchema.safeParse(result.values);
        if (!parsed.success) return failAccess();
        const changed = boardRole() !== result.access;
        if (changed && refresh) clearConnectionCarry();
        setBoardAccess(result.access, parsed.data, result.scoped);
        if (!ownsBoard()) {
          stopData?.();
          stopData = null;
        }
        if (ownsBoard()) startData();
        if (Platform.OS === "web" && !refresh) deviceTasksStore().load(deviceBoardPreferences(parsed.data.board));
        if (changed && refresh) setTasksEnabled(false);
        if (tasksEnabled() === null || refresh) setTasksEnabled(parsed.data.enabled);
        setTasksStartupRead("done");
        if (result.scoped && !stopAccess) watchAccess();
      })
      .catch(() => {
        if (version === accessVersion) failAccess();
      });
  }
  readAccess();

  return () => {
    live = false;
    cancelRetry();
    stopAccess?.();
    unsubscribeEnabled();
    setTasksStartupRead("none");
    unsubscribeLanguage();
    unsubscribePreferences();
    unsubscribeHostLanguage();
    removeBoard?.();
    setHostShortcuts(false);
    removeBoard = null;
    chunkNow()?.releaseBoardPrefetch();
    void removeScreen();
    setTasksSettingsOpener(null);
    setTasksBoardOpener(null);
    unsubscribeChunk();
    stopData?.();
    stopData = null;
    setChunkClient(null);
  };
}
