import { pluginRoot } from "../../components/focus-ring";
import { useHomeDirectory } from "../../state/home-directory";
import React, { useCallback, useInsertionEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PaseoApi } from "@getpaseo/client";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { usePaseo, useSettings } from "@getpaseo/plugin/client";
import { useRpc } from "../../debug/use-rpc";
import { SidebarRow, useToast } from "@getpaseo/plugin/client/ui";
import { TASKS_SETTINGS, effectiveCard, type SidebarCount, type TasksSettings } from "../../../shared/tasks-settings";
import { StatusIcon, useTaskTokens } from "../cards";
import { filterLanes, holdTasksHandoff, summarizeCountLanes, useTasks, withSubagentCards, type CountScope, type SidebarCounts } from "../data";
import { firstPromptsVersion, subscribeFirstPrompts } from "../data/first-prompt";
import { searchPromptFor } from "../data/search-first-prompts";
import { subagentFirstPrompts } from "../data/subagent-timeline";
import { conversationSearchFor } from "../data/search-conversations";
import { cardApi } from "../data/route-owner";
import { useDeviceTasksPreferences } from "../device-preferences";
import { LANE_STATUS, hostKeyOf, remoteCard, searchMessageKey, type TaskCard } from "../model";
import { HOST_FONT, TaskText as Text, TasksTypography } from "../typography";
import type { SupportedLocale } from "../../../shared/i18n";
import { useTasksLanguage } from "../i18n";
import { useSidebarOverviewSupport } from "./sidebar-version";
import { SidebarOverview } from "./sidebar-overview";
import { requestSidebarLane } from "./sidebar-lane";
import { canShowAllHosts, useAllHostsBoard, useAllHostsCounts, useConfiguredHosts } from "./all-hosts";
import { useTasksSettings } from "./enabled";
import { sidebarCountParts, sidebarCountText, type SidebarCountPart } from "./navigation";
import { encodeBoardParams, hostScope, lastBoardParams, pickedHosts, rememberBoardParams, rememberBoardRoute, requestBoardClear, requestBoardOpen, resolveBoardParams, subscribeBoardParams } from "./params";
import { useBoardIntent } from "./prefetch";
import { BOARD_STRINGS } from "./strings";
import { hiddenSubtaskCount } from "./use-board";
import { loadMark } from "../../debug/load-marks";
import { HiddenCount } from "./hidden-count";
import { clearedParams } from "./filter-options";
import { questionDialogStore, type QuestionDialogState, type QuestionDialogStore } from "../actions/question-dialog";
import { submitQuestion } from "../actions/submit-question";
import { TaskQuestionDialog } from "../cards/question-dialog";
import { tasksAvailabilityRpc, unavailableTask } from "../../../shared/task-availability";

/** The board's screen id; mirrors `TASKS_SCREEN_ID` in `contribute.tsx`, which imports this file. */
const SCREEN_ID = "tasks";

/**
 * The sidebar's Tasks row (prototype 03): highlighted while the board is
 * open, with "input · running · review" counts on the right per `sidebar.count`.
 * Opens the board with the filters it showed last in this session.
 *
 * While the settings load it draws `placeholder` (the bundle's plain row,
 * `chunk/sidebar-placeholder.tsx`), so the row that showed before this
 * chunk arrived stays; nothing once the board is off. Neither subscribes to
 * agents (the counts live in a child that mounts only when the row shows
 * counts; only `all` lists the unread and failed agents). The host wraps an
 * item only in providers, so a null item leaves no gap.
 */
export function TasksSidebarEntry(props: PluginSidebarItemProps & { placeholder?: ReactNode }) {
  const overviewSupported = useSidebarOverviewSupport();
  const shared = useTasksSettings(props.host.id);
  const device = useDeviceTasksPreferences(shared, { compact: props.layout.compact, platform: props.layout.platform });
  const settings = device.settings ?? shared;
  const language = useTasksLanguage();
  if (!settings) return props.placeholder ?? null;
  if (!settings.enabled) return null;
  // Wait for the device opt-out and count mode before subscribing (#94).
  if (!device.ready && !device.error) return <TasksRow {...props} label={BOARD_STRINGS[language].name} />;
  loadMark("sidebar.full");
  const overview = overviewSupported && device.sidebarOverview;
  const label = BOARD_STRINGS[language].name;
  const countMode = settings.sidebar.count;
  if (!overview && countMode === "none") return <TasksRow {...props} label={label} />;
  return <ActiveSidebarEntry {...props} label={label} settings={settings} overview={overview} mode={countMode === "none" ? "all" : countMode} />;
}

/**
 * Stable parent across `overview` <-> compact count toggles: holds the
 * `QuestionDialogStore` (preserving open drafts and submitted-answer state)
 * and bridges only mode-switch releases with a synchronous microtask base hold
 * (`holdTasksHandoff`), so `consumers` never drops to 0 across the switch
 * (preserving offline cached cards), while unmounting the sidebar entry
 * itself releases all subscriptions immediately with zero lingering holds.
 */
function ActiveSidebarEntry(props: PluginSidebarItemProps & { label: string; settings: TasksSettings; overview: boolean; mode: Exclude<SidebarCount, "none"> }) {
  const paseo = usePaseo();
  const dialog = useMemo(() => questionDialogStore(cardApi(paseo, undefined)).fork(), [paseo]);
  const sharedRemoteSeen = useRef(new Map<string, PaseoApi>()).current;
  const sharedCommittedQuestionsRef = useRef<readonly TaskCard[]>([]);
  const mountedRef = useRef(true);
  const pendingHandoffs = useRef(new Set<() => void>()).current;
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sharedCommittedQuestionsRef.current = [];
      for (const release of [...pendingHandoffs]) {
        pendingHandoffs.delete(release);
        release();
      }
    };
  }, [pendingHandoffs]);
  const latestWantAttentionRef = useRef(props.overview || props.mode === "all");
  latestWantAttentionRef.current = props.overview || props.mode === "all";
  const handoffBeforeRelease = useCallback((targetApi: PaseoApi) => {
    if (!mountedRef.current) return;
    const release = holdTasksHandoff(targetApi, latestWantAttentionRef.current);
    pendingHandoffs.add(release);
    queueMicrotask(() => {
      if (!pendingHandoffs.delete(release)) return;
      release();
    });
  }, [pendingHandoffs]);
  return props.overview
    ? <OverviewTasksEntry {...props} dialog={dialog} beforeRelease={handoffBeforeRelease} sharedRemoteSeen={sharedRemoteSeen} committedQuestionsRef={sharedCommittedQuestionsRef} />
    : <CountedTasksRow {...props} mode={props.mode} dialog={dialog} beforeRelease={handoffBeforeRelease} sharedRemoteSeen={sharedRemoteSeen} committedQuestionsRef={sharedCommittedQuestionsRef} />;
}

/**
 * The row in a plain wrapper that warms the board on intent (`prefetch.ts`):
 * pointer over it or focus on web, a touch on iOS and Android. The host's
 * row takes no hover or press-in handler of its own.
 */
function TasksRow(props: PluginSidebarItemProps & { label: string; trailing?: ReactNode }) {
  const intent = useBoardIntent(usePaseo());
  return (
    <View {...pluginRoot} {...intent}>
      <SidebarRow
        icon="SquareKanban"
        label={props.label}
        active={props.currentScreen?.screenId === SCREEN_ID}
        trailing={props.trailing}
        onPress={() => props.openScreen({ screenId: SCREEN_ID, params: encodeBoardParams(lastBoardParams(props.host.id)) })}
      />
    </View>
  );
}

/**
 * The board's filters as it shows them on this host: the ones it remembered
 * last, and this device's hidden subtasks. A search counts the first
 * prompts loaded already, and follows them as they land.
 */
function useBoardCountScope(paseo: PaseoApi, hostId: string, settings: TasksSettings): CountScope {
  const home = useHomeDirectory();
  const params = useSyncExternalStore(subscribeBoardParams, () => lastBoardParams(hostId), () => lastBoardParams(hostId));
  const configuredHosts = useConfiguredHosts();
  const hostFilterShown = canShowAllHosts() && configuredHosts.some((host) => host.serverId !== hostId);
  const pickedKey = pickedHosts(params.hosts, configuredHosts.map((host) => host.serverId).concat(hostId), hostFilterShown).join("\u0000");
  const scopeOfHosts = useMemo(() => hostScope(pickedKey ? pickedKey.split("\u0000") : [], hostId), [pickedKey, hostId]);
  const shared = useSettings(TASKS_SETTINGS);
  const device = useDeviceTasksPreferences(shared.status === "ready" ? shared.values : null);
  const board = device.settings?.board ?? settings.board;
  const searching = params.query.trim() !== "";
  const conversations = conversationSearchFor(paseo);
  const conversationVersion = useSyncExternalStore(conversations.subscribe, conversations.version, conversations.version);
  const subscribePrompts = useMemo(() => (listener: () => void) => {
    if (!searching) return () => {};
    const any = subscribeFirstPrompts(listener);
    const subs = subagentFirstPrompts.subscribe(listener);
    return () => { any(); subs(); };
  }, [searching]);
  const promptsSnapshot = () => (searching ? `${firstPromptsVersion()}:${subagentFirstPrompts.version()}` : "");
  const promptsVersion = useSyncExternalStore(subscribePrompts, promptsSnapshot, promptsSnapshot);
  // A new scope (`promptsVersion` included) counts again.
  return useMemo(() => {
    const { filters: resolved, doneWindow } = resolveBoardParams(params, { hideSubtasks: board.hideSubtasks, doneWindow: board.doneWindow });
    const filters = { ...resolved, hosts: scopeOfHosts };
    const effectiveDoneWindow = searching ? "all" as const : doneWindow;
    const showArchived = board.showArchived;
    if (!searching) return { filters, home, doneWindow: effectiveDoneWindow, showArchived };
    const firstMessage = (card: TaskCard) => {
      if (conversations.query() === params.query.trim().toLowerCase()) {
        return remoteCard(card) ? undefined : conversations.messages().get(searchMessageKey(card));
      }
      const prompt = searchPromptFor(paseo, card, params.query);
      return prompt.state === "ready" ? prompt.text : undefined;
    };
    return { filters, firstMessage, home, doneWindow: effectiveDoneWindow, showArchived };
  }, [params, scopeOfHosts, board.hideSubtasks, board.doneWindow, board.showArchived, searching, paseo, promptsVersion, conversations, conversationVersion, home]);
}

function useSidebarQuestionsAndHidden(
  props: PluginSidebarItemProps & { settings: TasksSettings },
  paseo: PaseoApi,
  counts: SidebarCounts,
  mode: Exclude<SidebarCount, "none"> | "overview",
  dialog: QuestionDialogStore,
  committedQuestions: React.MutableRefObject<readonly TaskCard[]>,
) {
  const language = useTasksLanguage();
  const loadAvailability = useRpc(tasksAvailabilityRpc);
  useSyncExternalStore(dialog.subscribe, () => dialog.get()?.key, () => dialog.get()?.key);
  const renderedQuestions = counts.questions ?? [];
  useInsertionEffect(() => {
    committedQuestions.current = renderedQuestions;
  }, [committedQuestions, renderedQuestions]);
  const cards = renderedQuestions.filter((card) => !dialog.isSubmitted(card));
  const matchesSubParent = (card: TaskCard, subParent: string | null = null) =>
    (card.subagent ? (card.parent?.id ?? "") : null) === subParent;
  const findCardOn = (id: string, host: string | null, subParent: string | null = null) =>
    committedQuestions.current.find((card) => card.id === id && hostKeyOf(card) === host && matchesSubParent(card, subParent));
  const submit = async (state: QuestionDialogState) => {
    const host = hostKeyOf(state);
    const subParent = state.subagentParentId ?? null;
    const target = cardApi(paseo, { id: state.agentId, host: state.host });
    await submitQuestion(
      target,
      state,
      language,
      (id) => findCardOn(id, host, subParent),
      async (id) => {
        if (remoteCard({ host: state.host })) return undefined;
        try {
          const result = await loadAvailability({ agentIds: [id] });
          return result.entries.find((entry) => entry.agentId === id)?.availability.blocked.permission;
        } catch {
          return unavailableTask({ code: "host_unavailable", detail: null }).issue!;
        }
      },
      (updated) => cardApi(paseo, updated),
    );
  };
  const rawHidden = counts.ready ? counts.hidden : undefined;
  const hidden = useMemo(
    () => (rawHidden ? rawHidden.filter((card) => mode !== "input-only" || card.lane === "needs_input") : []),
    [rawHidden, mode],
  );
  const fields = useMemo(
    () => effectiveCard(props.settings, props.layout.compact),
    [props.settings, props.layout.compact],
  );
  const navRef = useRef({ hostId: props.host.id, screenId: props.currentScreen?.screenId, openScreen: props.openScreen });
  useInsertionEffect(() => {
    navRef.current = { hostId: props.host.id, screenId: props.currentScreen?.screenId, openScreen: props.openScreen };
  });
  const clearFilters = useCallback((openBoard: boolean) => {
    const { hostId, screenId, openScreen } = navRef.current;
    const cleared = clearedParams(lastBoardParams(hostId));
    // The store keeps the sidebar's own counts honest; an open board cannot
    // take new props, so it applies the request itself.
    rememberBoardParams(hostId, cleared);
    requestBoardClear(hostId);
    const route = encodeBoardParams(cleared);
    // A newly mounted board restores this route before reading the session.
    rememberBoardRoute(hostId, route, cleared);
    if (openBoard && screenId !== SCREEN_ID) {
      openScreen({ screenId: SCREEN_ID, params: route });
    }
  }, []);
  const onClearFilters = useCallback(() => clearFilters(true), [clearFilters]);
  const onResetFilters = useCallback(() => clearFilters(false), [clearFilters]);
  const clearLabel = BOARD_STRINGS[language].clearFilters;
  const hiddenControl = useMemo(
    () => (hidden.length > 0 ? <HiddenCount overview={mode === "overview"} tasks={hidden} theme={props.theme} language={language} fields={fields} compact={props.layout.compact} hostId={props.host.id} clearLabel={clearLabel} onClearFilters={onClearFilters} onResetFilters={onResetFilters} /> : null),
    [hidden, mode, props.theme, language, fields, props.layout.compact, props.host.id, clearLabel, onClearFilters, onResetFilters],
  );
  const questionDialog = (
    <TaskQuestionDialog
      store={dialog}
      paseo={paseo}
      cardById={(id) => renderedQuestions.find((card) => card.id === id)}
      cardOn={(id, host, subParent = null) => renderedQuestions.find((card) => card.id === id && hostKeyOf(card) === host && matchesSubParent(card, subParent))}
      submit={submit}
      cards={cards}
      latestCards={() => committedQuestions.current.filter((card) => !dialog.isSubmitted(card))}
      compact={props.layout.compact}
      theme={props.theme}
      language={language}
      onOpen={(id, via) => {
        // `openOnHost` in `TaskQuestionDialog` already resolved any provider subagent to its real `parent.id`!
        const serverId = via && !via.local ? via.id : undefined;
        const token = requestBoardOpen(props.host.id, id, serverId);
        dialog.close();
        props.openScreen({ screenId: SCREEN_ID, params: { ...encodeBoardParams(lastBoardParams(props.host.id)), openRequest: token } });
      }}
    />
  );
  return { dialog, cards, hidden, hiddenControl, questionDialog, language };
}

/** Needs input, running and review, in the board's lane order, as the board's filters leave them; needs input in the warning colour. */
function CountedTasksRow(props: PluginSidebarItemProps & { label: string; mode: Exclude<SidebarCount, "none">; settings: TasksSettings; dialog: QuestionDialogStore; beforeRelease: (paseo: PaseoApi) => void; sharedRemoteSeen: Map<string, PaseoApi>; committedQuestionsRef: React.MutableRefObject<readonly TaskCard[]> }) {
  const paseo = usePaseo();
  const scope = useBoardCountScope(paseo, props.host.id, props.settings);
  const counts = useAllHostsCounts(props.host, paseo, props.mode === "all", scope, props.beforeRelease, props.sharedRemoteSeen);
  if (counts.ready) loadMark("counts.ready");
  const { dialog, cards, hidden, hiddenControl, questionDialog, language } = useSidebarQuestionsAndHidden(props, paseo, counts, props.mode, props.dialog, props.committedQuestionsRef);
  const parts = sidebarCountParts(counts, counts.ready ? props.mode : "none");
  const countsAnchor = useRef<View>(null);
  const hint = [
    ...(hidden.length ? [language === "zh" ? `${hidden.length} 个被隐藏的任务` : `${hidden.length} hidden ${hidden.length === 1 ? "task" : "tasks"}`] : []),
    sidebarCountText(parts, language),
  ].filter(Boolean).join(language === "zh" ? "，" : ", ");
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const node = countsAnchor.current as unknown as HTMLElement | null;
    node?.setAttribute("title", hint);
  }, [hint]);
  const colors = props.theme.colors;
  const warning = useTaskTokens(props.theme).status.warning;
  const trailing =
    parts.length > 0 || hidden.length > 0 ? (
      // The host's row scales its own label with the interface size; the counts follow the same ramp.
      <TasksTypography theme={props.theme}>
        <View ref={countsAnchor} testID="sidebar-counts-area" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6, marginVertical: -6, paddingLeft: 16, marginLeft: -16, paddingRight: 8, marginRight: -8 }}>
          {hiddenControl}
          <View accessibilityLabel={sidebarCountText(parts, language)} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {parts.map((part) => part.lane === "needs_input" && cards.length ? <Pressable key={part.lane} testID="sidebar-open-questions" accessibilityRole="button" accessibilityLabel={language === "zh" ? "查看待回答问题" : "View questions"} onPress={(event) => { event.stopPropagation(); dialog.open(cards[0]!); }}><SidebarCountIndicator part={part} theme={props.theme} language={language} color={warning} /></Pressable> : <SidebarCountIndicator key={part.lane} part={part} theme={props.theme} language={language} color={part.lane === "needs_input" ? warning : colors.foregroundMuted} />)}
          </View>
        </View>
      </TasksTypography>
    ) : undefined;
  return <><TasksRow {...props} trailing={trailing} />{questionDialog}</>;
}

function SidebarCountIndicator({ part, theme, language, color }: { part: SidebarCountPart; theme: PluginSidebarItemProps["theme"]; language: SupportedLocale; color: string }) {
  const anchor = useRef<View>(null);
  const label = sidebarCountText([part], language);
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const node = anchor.current as unknown as HTMLElement | null;
    node?.setAttribute("title", label);
  }, [label]);
  return <View ref={anchor} testID={`sidebar-count-${part.lane}`} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
    <StatusIcon kind={LANE_STATUS[part.lane]} size={14} theme={theme} />
    <Text style={{ fontSize: HOST_FONT.sm, ...(part.lane === "needs_input" ? { fontWeight: "600" as const } : null), color, fontVariant: ["tabular-nums"] }}>{part.count}</Text>
  </View>;
}

/** Only the overview keeps history subscribed; derive questions and hidden tasks directly from `useAllHostsBoard` without duplicating `useAllHostsCounts`. */
function OverviewTasksEntry(props: PluginSidebarItemProps & { settings: TasksSettings; dialog: QuestionDialogStore; beforeRelease: (paseo: PaseoApi) => void; sharedRemoteSeen: Map<string, PaseoApi>; committedQuestionsRef: React.MutableRefObject<readonly TaskCard[]> }) {
  const { host, settings, theme } = props;
  const paseo = usePaseo();
  const scope = useBoardCountScope(paseo, host.id, settings);
  const toast = useToast();
  const intent = useBoardIntent(paseo);
  const { update } = useDeviceTasksPreferences(settings);
  const options = useMemo(() => ({
    includeDone: true,
    includeArchived: settings.board.showArchived,
    doneWindow: scope.doneWindow ?? settings.board.doneWindow,
  }), [scope.doneWindow, settings.board.doneWindow, settings.board.showArchived]);
  const own = useTasks(paseo, options, props.beforeRelease);
  const { tasks, unscopedTasks } = useAllHostsBoard(host, paseo, own, options, scope.filters.hosts ?? null, props.beforeRelease, options, true, props.sharedRemoteSeen);

  const ready = tasks.ready && !tasks.error;
  if (ready) loadMark("counts.ready");
  const previousCountsRef = useRef<SidebarCounts | null>(null);
  const { lanes, hiddenSubtasks, overviewCounts } = useMemo(() => {
    const expandOpts = {
      showArchived: settings.board.showArchived,
      extraParents: tasks.extraProviderParents,
      historyWindowMs: tasks.historyWindowMs,
    };
    const all = withSubagentCards(tasks.lanes, expandOpts);
    const baselineAll = unscopedTasks === tasks ? all : withSubagentCards(unscopedTasks.lanes, {
      showArchived: settings.board.showArchived,
      extraParents: unscopedTasks.extraProviderParents,
      historyWindowMs: unscopedTasks.historyWindowMs,
    });

    const messages = new Map<string, string>();
    if (scope.firstMessage) {
      for (const lane of Object.values(all)) {
        for (const card of lane.cards) {
          const text = scope.firstMessage(card);
          if (text !== undefined) messages.set(searchMessageKey(card), text);
        }
      }
    }

    const shown = filterLanes(all, scope.filters, messages, scope.home);
    const hiddenCount = scope.filters.hideSubtasks ? hiddenSubtaskCount(all, shown, scope.filters, messages, scope.home) : 0;
    const summary = summarizeCountLanes(all, ready, scope, previousCountsRef.current, baselineAll);
    const stableCounts: SidebarCounts =
      previousCountsRef.current === summary.counts &&
      previousCountsRef.current.questions?.length === summary.questions.length &&
      summary.questions.every((card, index) => previousCountsRef.current!.questions![index] === card)
        ? previousCountsRef.current
        : { ...summary.counts, questions: summary.questions };
    return {
      lanes: shown,
      hiddenSubtasks: hiddenCount,
      overviewCounts: stableCounts,
    };
  }, [tasks, unscopedTasks, scope, ready]);
  useInsertionEffect(() => {
    previousCountsRef.current = overviewCounts;
  }, [overviewCounts]);
  const { dialog, cards, hiddenControl, questionDialog, language } = useSidebarQuestionsAndHidden(props, paseo, overviewCounts, "overview", props.dialog, props.committedQuestionsRef);

  const history = ready && !tasks.historyError && tasks.settled !== false && !tasks.historyBlocked;
  return (
    <>
      <TasksTypography theme={theme}>
        <View {...pluginRoot} {...intent}>
          <SidebarOverview
            theme={theme}
            language={language}
            compact={props.layout.compact}
            hideSubtasks={scope.filters.hideSubtasks}
            hiddenSubtasks={ready ? hiddenSubtasks : 0}
            hidden={hiddenControl}
            counts={{
              needs_input: ready ? lanes.needs_input.cards.length : null,
              running: ready ? lanes.running.cards.length : null,
              review: ready ? lanes.review.cards.length : null,
              done: history && !lanes.done.initialLoading ? lanes.done.cards.length : null,
              archived: options.includeArchived ? (history && !lanes.archived.initialLoading ? lanes.archived.cards.length : null) : undefined,
            }}
            onToggle={() => {
              void update({ hideSubtasks: !scope.filters.hideSubtasks }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
            }}
            onOpen={(lane) => {
              if (lane === "needs_input" && cards.length) return dialog.open(cards[0]!);
              if (!props.layout.compact && props.currentScreen?.screenId === SCREEN_ID) {
                requestSidebarLane(host.id, lane ?? "overview");
                return;
              }
              requestSidebarLane(host.id, lane);
              props.openScreen({ screenId: SCREEN_ID, params: encodeBoardParams(lastBoardParams(host.id)) });
            }}
          />
        </View>
      </TasksTypography>
      {questionDialog}
    </>
  );
}
