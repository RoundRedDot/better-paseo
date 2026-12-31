import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { TasksTypography, HOST_FONT as F, HOST_LINE } from "../typography";
import { usePaseo, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useDeviceTasksPreferences } from "../device-preferences";
import { useTasksLanguage } from "../i18n";
import { pluginRoot } from "../../components/focus-ring";
import { textSelectionFill } from "../../components/theme-tokens";
import { applyTextSelection } from "../../components/text-selection";
import { themeKey } from "../../ui/tokens/theme-key";
import { HAIRLINE } from "./board-style";
import { SearchCoverageProvider } from "./search-loading";
import { DesktopBoard } from "./desktop-board";
import { MenuBoundsContext } from "../../ui/menu/cascade-menu";
import { boardRole, ownsBoard } from "./access";
import { carriedSettings } from "./carry";
import { tasksAccessRetry, tasksSettingsOpener, useTasksEnabledStore, useTasksSettings } from "./enabled";
import { boardIsCompact } from "./navigation";
import { PhoneBoard } from "./phone-board";
import { QuickTask, useQuickTaskAvailable } from "./quick-task";
import { BOARD_STRINGS } from "./strings";
import { useBoard, type BoardLayoutHandlers } from "./use-board";
import { BoardProjectIcons } from "../cards/project-icon";
import { TaskQuestionDialog } from "../cards/question-dialog";
import { consumeBoardOpenTarget } from "./params";
import { openedTask } from "../data";

/**
 * The Tasks board (`addScreen` id `tasks`): the lanes side by side, scrolling
 * sideways when the board is narrow; one lane behind a tab bar only on a
 * phone, the host's compact layout (`boardIsCompact`). Filters
 * live in the session per host and travel as the screen's params; see
 * `params.ts`.
 *
 * Always registered, so a reload, a restored tab or a link resolves before
 * the settings arrive (the host resolves the route once). It mounts only
 * when open. Off, it says so and how to turn it on, from what the startup
 * read or the settings page already told the store: no read of its own.
 * While the startup read is out it draws an empty page and waits for it;
 * without one (or after it failed) it reads the settings itself.
 */
export function TasksBoardScreen(props: PluginScreenProps) {
  const toast = useToast();
  const language = useTasksLanguage();
  const navigation = props.navigation;
  const paseo = usePaseo();
  const token = props.params.openRequest;
  useEffect(() => {
    const target = consumeBoardOpenTarget(props.host.id, token);
    if (!target) return;
    if (!navigation) {
      toast.error(language === "zh" ? "无法打开任务：当前客户端不支持导航" : "Cannot open task: navigation is unavailable in this client");
      return;
    }
    if (target.serverId) {
      navigation.openAgent({ agentId: target.agentId, serverId: target.serverId });
      return;
    }
    navigation.openAgent({ agentId: target.agentId });
    openedTask(paseo, target.agentId);
  }, [props.host.id, token, navigation, toast, language, paseo]);
  const store = useTasksEnabledStore();
  // Off, as the startup read or the settings page said: say so, and read nothing more.
  if (store.enabled === false) return <BoardOff {...props} />;
  // The startup read is still out: wait for it rather than read a second time,
  // unless this host's board was on before a reconnect (`carry.ts`): then draw
  // it now, from what it carried, and let the board's own read catch up.
  if (store.startupRead === "pending" && (boardRole() === "pending" || carriedSettings(props.host.id)?.enabled !== true)) {
    return <BoardBlank {...props} />;
  }
  return <BoardReader key={boardRole()} {...props} />;
}

/** The settings, read (or shared with the board's own read when on), and followed. */
function BoardReader(props: PluginScreenProps) {
  const settings = useTasksSettings(props.host.id);
  const device = useDeviceTasksPreferences(settings);
  if (!settings && tasksAccessRetry()) return <BoardOff {...props} failed />;
  if (!device.ready && device.error) throw new Error(device.error);
  if (!device.ready) return <BoardBlank {...props} />;
  if (!settings) return <BoardBlank {...props} />;
  if (!settings.enabled) return <BoardOff {...props} />;
  return <BoardContent {...props} />;
}

function BoardBlank(props: PluginScreenProps) {
  return <View style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }} />;
}

/** The layout follows the host's: the phone layout on its compact layout, the lanes everywhere else. */
function BoardContent(props: PluginScreenProps & { setTitle?: (title: string | null) => void }) {
  const rootRef = useRef<View>(null);
  // The board can open before any chat row resolved the theme's selection fill.
  const colorKey = themeKey(props.theme);
  useMemo(() => applyTextSelection(textSelectionFill(props.theme.colors), Platform.OS === "web"), [colorKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const handlers = useRef<BoardLayoutHandlers | null>(null);
  const compact = boardIsCompact(props.layout.compact);
  const board = useBoard(props, rootRef, handlers, compact);
  const [quickScope, setQuickScope] = useState<string | null>(null);
  const { available, scope: launchScope, hosts } = useQuickTaskAvailable(board);
  const quick = quickScope === launchScope;
  const closeQuick = useCallback(() => setQuickScope(null), []);
  useEffect(() => { if (!quick && quickScope !== null) closeQuick(); }, [quick, quickScope, closeQuick]);
  // Older hosts only support the registered screen title.
  const { setTitle } = props;
  const scope = board.params.hosts.length
    ? board.hosts.options.filter((host) => host.on).map((host) => host.label).join(board.language === "zh" ? "、" : ", ")
    : board.strings.allHosts;
  useEffect(() => {
    setTitle?.(`${board.strings.name} / ${scope}`);
    return () => setTitle?.(null);
  }, [setTitle, board.strings.name, scope]);
  const Layout = compact ? PhoneBoard : DesktopBoard;
  const layout = useMemo(() => <Layout screen={props} board={board} rootRef={rootRef} handlers={handlers}
    quickOpen={quick} onQuick={available ? () => setQuickScope(launchScope) : undefined} />, [Layout, props, board, quick, available, launchScope]);
  return (
    <TasksTypography theme={props.theme}>
      <View {...pluginRoot} style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}>
        <SearchCoverageProvider cancelled={board.searchCancelled} setCancelled={board.setSearchCancelled} cancelText={board.strings.cancelSearch} resumeText={board.strings.resumeSearch} stoppedText={board.strings.searchStopped} status={board.searchStatus} historyLoading={board.searchHistoryLoading} historyError={board.tasks.historyError} retryHistory={board.tasks.clearHistoryError} historyLoadingText={board.strings.historyLoading} historyFailedText={board.strings.historyFailed} query={board.params.query} strings={board.fullConversationSearch ? board.strings.conversationSearchCoverage : board.strings.searchCoverage} fullConversation={board.fullConversationSearch} onFullConversationChange={ownsBoard() ? board.setFullConversationSearch : undefined} fullConversationLabel={board.strings.fullConversationSearch} fullConversationShortLabel={board.strings.fullConversationShort} fullConversationHint={board.strings.fullConversationHint(board.fullConversationSearch)}>
          <MenuBoundsContext.Provider value={rootRef}>
            <BoardProjectIcons hostId={board.hostId}>
              {layout}
              {quick && <QuickTask board={board} theme={props.theme} hosts={hosts} close={closeQuick} />}
              {board.submitQuestions && <TaskQuestionDialog store={board.questionDialog} paseo={board.paseo} cardById={board.cardById} cardOn={board.cardOn} submit={board.submitQuestions} compact={compact} onOpen={board.callbacks.onOpen} theme={props.theme} language={board.language} />}
            </BoardProjectIcons>
          </MenuBoundsContext.Provider>
        </SearchCoverageProvider>
      </View>
    </TasksTypography>
  );
}

function BoardOff(props: PluginScreenProps & { failed?: boolean }) {
  const strings = BOARD_STRINGS[useTasksLanguage()];
  const colors = props.theme.colors;
  const open = props.failed ? tasksAccessRetry() : tasksSettingsOpener();
  return (
    <View {...pluginRoot} style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: colors.surface0 }}>
      <View style={{ maxWidth: 360, alignItems: "center", gap: 8 }}>
        <Icon name="SquareKanban" size={20} color={colors.foregroundMuted} />
        <Text style={{ fontSize: F.lg, fontWeight: "600", color: colors.foreground, textAlign: "center" }}>{props.failed ? strings.accessFailed : strings.boardOff}</Text>
        <Text style={{ fontSize: F.sm, lineHeight: HOST_LINE.sm, color: colors.foregroundMuted, textAlign: "center" }}>{props.failed ? strings.accessFailedHint : strings.boardOffHint}</Text>
        {open ? (
          <Pressable
            accessibilityRole="button"
            onPress={open}
            style={{ marginTop: 6, height: 32, paddingHorizontal: 14, borderRadius: 6, borderWidth: HAIRLINE, borderColor: colors.border, justifyContent: "center" }}
          >
            <Text style={{ fontSize: F.base, fontWeight: "500", color: colors.foreground }}>{props.failed ? strings.searchCoverage.retry : strings.openSettings}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
