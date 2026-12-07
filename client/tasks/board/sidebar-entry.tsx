import { useHomeDirectory } from "../../state/home-directory";
import React, { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PaseoApi } from "@getpaseo/client";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { TASKS_SETTINGS, effectiveCard, type SidebarCount, type TasksSettings } from "../../../shared/tasks-settings";
import { StatusIcon, useTaskTokens } from "../cards";
import { type CountScope } from "../data";
import { resolveHostTargets, useAvailableHosts, useMultiHostTaskCounts } from "../data/multi-host";
import { ALL_HOSTS_SCOPE_KEY, cardAgentId, isOwnHostCard, splitHostKey } from "../host-keys";
import { firstPromptStoreFor } from "../data/first-prompt";
import { subagentFirstPrompts } from "../data/subagent-timeline";
import { conversationSearchFor } from "../data/search-conversations";
import { useDeviceTasksPreferences } from "../device-preferences";
import { LANE_STATUS, type TaskCard } from "../model";
import { HOST_FONT, TaskText as Text, TasksTypography } from "../typography";
import { useTasksLanguage } from "../i18n";
import { useTasksSettings } from "./enabled";
import { sidebarCountParts, sidebarCountText, type SidebarCountPart } from "./navigation";
import { encodeBoardParams, lastBoardParams, rememberBoardParams, rememberBoardRoute, requestBoardClear, requestBoardOpen, resolveBoardParams, subscribeBoardParams } from "./params";
import { useBoardIntent } from "./prefetch";
import { BOARD_STRINGS } from "./strings";
import { loadMark } from "../../debug/load-marks";
import { HiddenCount } from "./hidden-count";
import { clearedParams } from "./filter-options";
import { createQuestionDialogStore } from "../actions/question-dialog";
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
  const shared = useTasksSettings(props.host.id);
  const device = useDeviceTasksPreferences(shared, { compact: props.layout.compact, platform: props.layout.platform });
  const available = useAvailableHosts(props.host);
  const settings = device.settings ?? shared;
  const language = useTasksLanguage();
  if (!settings) return props.placeholder ?? null;
  if (!settings.enabled) return null;
  const allHosts = device.hostScope === "all";
  const sessionKey = allHosts && available.supported && available.hosts.length > 1 ? ALL_HOSTS_SCOPE_KEY : props.host.id;
  // Wait for device preferences before subscribing so a device with a local
  // "none" override (or compact native default) never flashes an unwanted subscription (#94).
  if (!device.ready && !device.error) return <TasksRow {...props} sessionKey={sessionKey} label={BOARD_STRINGS[language].name} />;
  loadMark("sidebar.full");
  const mode = settings.sidebar.count;
  const label = BOARD_STRINGS[language].name;
  return mode === "none" ? <TasksRow {...props} sessionKey={sessionKey} label={label} /> : <CountedTasksRow {...props} sessionKey={sessionKey} allHosts={allHosts} label={label} mode={mode} settings={settings} />;
}

/**
 * The row in a plain wrapper that warms the board on intent (`prefetch.ts`):
 * pointer over it or focus on web, a touch on iOS and Android. The host's
 * row takes no hover or press-in handler of its own.
 */
function TasksRow(props: PluginSidebarItemProps & { sessionKey?: string; label: string; trailing?: ReactNode }) {
  const intent = useBoardIntent(usePaseo());
  const paramsKey = props.sessionKey ?? props.host.id;
  return (
    <View {...intent}>
      <SidebarRow
        icon="SquareKanban"
        label={props.label}
        active={props.currentScreen?.screenId === SCREEN_ID}
        trailing={props.trailing}
        onPress={() => props.openScreen({ screenId: SCREEN_ID, params: encodeBoardParams(lastBoardParams(paramsKey)) })}
      />
    </View>
  );
}

/**
 * The board's filters as it shows them on this host: the ones it remembered
 * last, and this device's hidden subtasks. A search counts the first
 * prompts loaded already, and follows them as they land.
 */
function useBoardCountScope(
  paseo: PaseoApi,
  sessionKey: string,
  ownHostId: string,
  settings: TasksSettings,
  apiByHost?: ReadonlyMap<string, PaseoApi>,
): CountScope {
  const home = useHomeDirectory();
  const params = useSyncExternalStore(subscribeBoardParams, () => lastBoardParams(sessionKey), () => lastBoardParams(sessionKey));
  const shared = useSettings(TASKS_SETTINGS);
  const device = useDeviceTasksPreferences(shared.status === "ready" ? shared.values : null);
  const board = device.settings?.board ?? settings.board;
  const searching = params.query.trim() !== "";
  const promptStores = useMemo(() => {
    const out = new Map<PaseoApi, ReturnType<typeof firstPromptStoreFor>>();
    out.set(paseo, firstPromptStoreFor(paseo));
    if (apiByHost) {
      for (const api of apiByHost.values()) {
        if (!out.has(api)) out.set(api, firstPromptStoreFor(api));
      }
    }
    return out;
  }, [paseo, apiByHost]);
  const conversations = conversationSearchFor(paseo);
  const conversationVersion = useSyncExternalStore(conversations.subscribe, conversations.version, conversations.version);
  const subscribePrompts = useMemo(() => (listener: () => void) => {
    if (!searching) return () => {};
    const unsubs = [...promptStores.values()].map((store) => store.subscribe(listener));
    unsubs.push(subagentFirstPrompts.subscribe(listener));
    return () => { for (const stop of unsubs) stop(); };
  }, [promptStores, searching]);
  const promptsSnapshot = () => (searching ? `${[...promptStores.values()].map((store) => store.version()).join(",")}:${subagentFirstPrompts.version()}` : "");
  const promptsVersion = useSyncExternalStore(subscribePrompts, promptsSnapshot, promptsSnapshot);
  // A new scope (`promptsVersion` included) counts again.
  return useMemo(() => {
    const { filters } = resolveBoardParams(params, { hideSubtasks: board.hideSubtasks, doneWindow: board.doneWindow });
    if (!searching) return { filters, home };
    const firstMessage = (card: TaskCard) => {
      if (isOwnHostCard(card, ownHostId) && conversations.query() === params.query.trim().toLowerCase()) {
        return conversations.messages().get(card.id);
      }
      const api = (card.hostId && apiByHost?.get(card.hostId)) || paseo;
      const store = promptStores.get(api) ?? firstPromptStoreFor(api);
      const prompt = (card.subagent ? subagentFirstPrompts : store).read(cardAgentId(card));
      return prompt.state === "ready" ? prompt.text : undefined;
    };
    return { filters, firstMessage, home };
  }, [params, board.hideSubtasks, board.doneWindow, searching, ownHostId, paseo, apiByHost, promptStores, promptsVersion, conversations, conversationVersion, home]);
}

/** Needs input, running and review, in the board's lane order, as the board's filters leave them; needs input in the warning colour. */
function CountedTasksRow(props: PluginSidebarItemProps & { sessionKey: string; allHosts: boolean; label: string; mode: Exclude<SidebarCount, "none">; settings: TasksSettings }) {
  const paseo = usePaseo();
  const available = useAvailableHosts(props.host);
  const aggregating = props.allHosts && available.supported && available.hosts.length > 1;
  const targets = useMemo(
    () => (aggregating ? resolveHostTargets(available.hosts, props.host.id, paseo) : null),
    [aggregating, available.hosts, props.host.id, paseo],
  );
  const scope = useBoardCountScope(paseo, props.sessionKey, props.host.id, props.settings, targets?.apiByHost);
  const countsResult = useMultiHostTaskCounts({
    ownHost: props.host,
    ownPaseo: paseo,
    allHosts: props.allHosts,
    review: props.mode === "all",
    scope,
    questions: true,
  });
  const counts = countsResult.counts;
  const apiByHost = countsResult.apiByHost;
  const resolvePaseo = useMemo(
    () => (card: TaskCard | undefined) => (card?.hostId && apiByHost.get(card.hostId)) || paseo,
    [apiByHost, paseo],
  );
  const dialog = useMemo(() => createQuestionDialogStore(), [paseo]);
  const loadAvailability = useRpc(tasksAvailabilityRpc);
  useSyncExternalStore(dialog.subscribe, () => dialog.get()?.key, () => dialog.get()?.key);
  const latestCards = useRef(counts.questions ?? []);
  latestCards.current = counts.questions ?? [];
  const cards = latestCards.current.filter((card) => !dialog.isSubmitted(card));
  const language = useTasksLanguage();
  const submit = async (state: NonNullable<ReturnType<typeof dialog.get>>) => submitQuestion(
    paseo,
    state,
    language,
    (id) => latestCards.current.find((card) => card.id === id),
    async (id) => {
      const card = latestCards.current.find((item) => item.id === id);
      const parsed = splitHostKey(id);
      const targetHostId = card?.hostId ?? parsed?.hostId;
      if (targetHostId && targetHostId !== props.host.id) return undefined;
      const rawId = card ? cardAgentId(card) : (parsed?.rawId ?? id);
      try {
        const result = await loadAvailability({ agentIds: [rawId] });
        return result.entries.find((entry) => entry.agentId === rawId)?.availability.blocked.permission;
      } catch {
        return unavailableTask({ code: "host_unavailable", detail: null }).issue!;
      }
    },
    resolvePaseo,
  );
  if (counts.ready) loadMark("counts.ready");
  const parts = sidebarCountParts(counts, counts.ready ? props.mode : "none");
  const hidden = counts.ready ? (counts.hidden ?? []).filter((card) => props.mode === "all" || card.lane === "needs_input") : [];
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
          {hidden.length > 0 ? <HiddenCount tasks={hidden} theme={props.theme} language={language} fields={effectiveCard(props.settings, props.layout.compact)} compact={props.layout.compact} hostId={props.host.id} showHost={countsResult.aggregating} clearLabel={BOARD_STRINGS[language].clearFilters} onClearFilters={() => {
            const cleared = clearedParams(lastBoardParams(props.sessionKey));
            // The store keeps the sidebar's own counts honest; an open board cannot
            // take new props, so it applies the request itself.
            rememberBoardParams(props.sessionKey, cleared);
            requestBoardClear(props.sessionKey);
            if (props.currentScreen?.screenId !== SCREEN_ID) {
              const route = encodeBoardParams(cleared);
              // A newly mounted board restores this route before reading the session.
              rememberBoardRoute(props.sessionKey, route, cleared);
              props.openScreen({ screenId: SCREEN_ID, params: route });
            }
          }} /> : null}
          <View accessibilityLabel={sidebarCountText(parts, language)} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {parts.map((part) => part.lane === "needs_input" && cards.length ? <Pressable key={part.lane} testID="sidebar-open-questions" accessibilityRole="button" accessibilityLabel={language === "zh" ? "查看待回答问题" : "View questions"} onPress={(event) => { event.stopPropagation(); dialog.open(cards[0]!); }}><SidebarCountIndicator part={part} theme={props.theme} language={language} color={warning} /></Pressable> : <SidebarCountIndicator key={part.lane} part={part} theme={props.theme} language={language} color={part.lane === "needs_input" ? warning : colors.foregroundMuted} />)}
          </View>
        </View>
      </TasksTypography>
    ) : undefined;
  return <><TasksRow {...props} trailing={trailing} /><TaskQuestionDialog store={dialog} paseo={paseo} resolvePaseo={resolvePaseo} cardById={(id) => latestCards.current.find((card) => card.id === id)} submit={submit} cards={cards} compact={props.layout.compact} theme={props.theme} language={language} onOpen={(id) => {
    const card = latestCards.current.find((item) => item.id === id);
    const token = requestBoardOpen(props.host.id, card?.subagent ? card.parent?.id ?? id : id);
    dialog.close();
    props.openScreen({ screenId: SCREEN_ID, params: { ...encodeBoardParams(lastBoardParams(props.sessionKey)), openRequest: token } });
  }} /></>;
}

function SidebarCountIndicator({ part, theme, language, color }: { part: SidebarCountPart; theme: PluginSidebarItemProps["theme"]; language: "en" | "zh"; color: string }) {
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
