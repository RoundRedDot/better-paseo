import { pluginRoot } from "../../components/focus-ring";
import { SHEET_EDGE, SHEET_SURFACE_BLEED, sheetButtonStyle, sheetFooterStyle } from "../../ui/tokens/sheet";
import { scrollEdgeShadow } from "../../ui/tokens/float";
import React, { useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import type { CardSettings } from "../../../shared/tasks-settings";
import { tipProps } from "../cards/card-hints";
import { useHover } from "../../ui/use-hover";
import { hoverFill } from "../hover-fill";
import { HoverControl, inlineTextStyle } from "../hover-control";
import { LANE_STATUS, searchMessageKey, taskKey, type TaskCard } from "../model";
import { HOST_FONT, HOST_LINE, TaskText as Text, taskControlHeight, useTasksFontScale } from "../typography";
import type { SupportedLocale } from "../../../shared/i18n";
import { remotePlural, remoteText } from "../../i18n/overlay";
import { BOARD_STRINGS } from "./strings";
import { StatusIcon, TaskCardView } from "../cards";
import { statusMarkSize } from "../cards/status-icon";
import { taskTokens } from "../cards/tokens";

const noop = () => {};

/** The settings preview's one hidden task: a real card, so the dialog draws the board's cell. */
export function hiddenExampleCard(language: SupportedLocale): TaskCard {
  const now = new Date(0).toISOString();
  const workspace = language === "zh" ? "示例工作区" : remoteText(language, "hiddenCount.exampleWorkspace", "Example workspace");
  return {
    id: "example",
    title: language === "zh" ? "示例任务" : remoteText(language, "hiddenCount.exampleTask", "Example task"),
    lane: "needs_input",
    status: "needs_input",
    provider: "claude",
    providerLabel: "Claude",
    providerMark: "lobe:claude",
    model: "claude-opus",
    modelLabel: "Opus",
    thinkingLabel: "High",
    modeLabel: "Default",
    location: {
      projectId: null,
      projectKey: null,
      projectName: null,
      projectIcon: null,
      workspaceId: null,
      workspaceName: workspace,
      workspaceTitle: workspace,
      workspaceKind: null,
      branch: null,
      git: null,
      folder: null,
      folderName: null,
      cwd: "",
      pullRequest: null,
    },
    labels: [],
    timing: { createdAt: now, updatedAt: now, turnStartedAt: null, attentionAt: now, lastUserMessageAt: null, lastTurnMs: null, lastTurnEndedAt: null },
    context: null,
    usage: null,
    error: null,
    permission: null,
    parent: null,
    children: [],
    openTab: false,
    stoppable: false,
  };
}

/**
 * Tasks the board's filters leave out of the sidebar counts. Each one is the
 * board's own card. `onClearFilters` adds the dialog's way back to a full
 * board: the board's own clear-filters action, without touching the subtask
 * switch. `onResetFilters` clears filters directly from the overview header
 * without switching away from the current screen. Omitted in the settings
 * preview, whose example card is not on a board.
 */
export function HiddenCount({ tasks, theme, language, fields, compact = false, overview = false, hostId, onClearFilters, onResetFilters, clearLabel = BOARD_STRINGS[language].clearAll }: { tasks: readonly TaskCard[]; theme: PluginTheme; language: SupportedLocale; fields: CardSettings; compact?: boolean; overview?: boolean; hostId?: string; onClearFilters?(): void; onResetFilters?(): void; clearLabel?: string }) {
  const { hovered, hoverProps } = useHover();
  const [open, setOpen] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const scrollMetrics = useRef({ content: 0, viewport: 0, offset: 0 });
  const updateShadow = () => {
    const { content, viewport, offset } = scrollMetrics.current;
    setHasMore(viewport > 0 && content - viewport - offset > 1);
  };
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const board = BOARD_STRINGS[language];
  const title = language === "zh" ? "被隐藏的任务" : remoteText(language, "hiddenCount.title", "Hidden tasks");
  const groups = (["needs_input", "running", "review"] as const).map((lane) => ({
    lane,
    label: board.lanes[lane],
    tasks: tasks.filter((task) => task.lane === lane),
  })).filter((group) => group.tasks.length > 0);
  const label = language === "zh"
    ? `${tasks.length} 个被隐藏的任务`
    : remotePlural(language, "hiddenCount.label", tasks.length, `${tasks.length} hidden ${tasks.length === 1 ? "task" : "tasks"}`);
  const dot = statusMarkSize(14) / 2;
  const body = <>
    <Text style={{ color: theme.colors.foregroundMuted }}>{language === "zh" ? "当前筛选或搜索隐藏了以下任务。" : remoteText(language, "hiddenCount.hint", "The current filters or search hide these tasks.")}</Text>
    {groups.map((group) => <View {...pluginRoot} key={group.lane} testID={`hidden-tasks-${group.lane}`} style={{ gap: 8 }}>
      <HoverControl base={theme.colors.surface0} foreground={theme.colors.foreground} testID={`hidden-tasks-toggle-${group.lane}`} accessibilityRole="button" accessibilityLabel={`${group.label} · ${group.tasks.length}`} accessibilityState={{ expanded: !collapsed.has(group.lane) }} onPress={() => setCollapsed((previous) => {
        const next = new Set(previous);
        if (next.has(group.lane)) next.delete(group.lane);
        else next.add(group.lane);
        return next;
      })} style={{ ...inlineTextStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name={collapsed.has(group.lane) ? "ChevronRight" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
        <StatusIcon kind={LANE_STATUS[group.lane]} size={14} theme={theme} />
        <Text style={{ color: theme.colors.foregroundMuted, fontWeight: "600" }}>{group.label} · {group.tasks.length}</Text>
      </HoverControl>
      {/* Cards are surfaces: on a phone sheet they reach past the content line, the headings stay on it. */}
      {!collapsed.has(group.lane) ? <View style={{ gap: 8, ...(Platform.OS !== "web" && { marginHorizontal: SHEET_SURFACE_BLEED.marginHorizontal }) }}>{group.tasks.map((task) => <TaskCardView key={searchMessageKey(task)} card={task} fields={fields} theme={theme} compact={compact} language={language} hostId={hostId} permissionButtons={[]} stopPhase="idle" focused={false} highlighted={false} onReveal={noop} />)}</View> : null}

    </View>)}
  </>;
  const touch = Platform.OS !== "web";
  const buttonSize = touch ? 36 : 28;
  const buttonFrame = { height: buttonSize, marginVertical: touch ? -8 : -4 };
  const overviewHover = overview && !touch;
  const countStyle = overviewHover
    ? { ...buttonFrame, borderRadius: 7, paddingHorizontal: 6, marginHorizontal: -4, gap: 7 }
    : { ...inlineTextStyle, gap: 3 };
  const scale = useTasksFontScale();
  const anchor = useRef<View>(null);
  useLayoutEffect(() => {
    if (overview || Platform.OS !== "web") return;
    const node = anchor.current as unknown as HTMLElement | null;
    node?.setAttribute("title", label);
  }, [label, overview]);
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} {...(Platform.OS === "web" ? { onClick: (event: React.MouseEvent) => event.stopPropagation() } : {})}>
    <Pressable ref={anchor} {...(overview ? tipProps(label) : undefined)} testID="hidden-tasks-count" accessibilityRole="button" accessibilityLabel={label} onPress={() => { scrollMetrics.current = { content: 0, viewport: 0, offset: 0 }; setHasMore(false); setOpen(true); }} hitSlop={overview ? { top: 8, bottom: 8, left: 8, right: 4 } : 8} {...hoverProps}
      style={({ pressed }) => ({ ...countStyle, flexDirection: "row", alignItems: "center", backgroundColor: hoverFill(theme.colors.surface0, theme.colors.foreground, hovered, pressed, "transparent") })}>
      <View style={{ width: overviewHover ? dot : 14, height: 14, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: taskTokens(theme).card.archiveBorder }} />
      </View>
      <Text style={{ fontSize: HOST_FONT.sm, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] }}>{tasks.length}</Text>
    </Pressable>
    {overview && (onResetFilters ?? onClearFilters) ? (
      <HoverControl
        {...tipProps(clearLabel)}
        testID="hidden-tasks-reset"
        accessibilityRole="button"
        accessibilityLabel={clearLabel}
        base={theme.colors.surface0}
        foreground={theme.colors.foreground}
        onPress={onResetFilters ?? onClearFilters}
        style={{ ...buttonFrame, width: buttonSize, borderRadius: buttonSize / 2, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="RotateCcw" size={16} color={theme.colors.foregroundMuted} />
      </HoverControl>
    ) : null}
    {open ? <Modal title={title} open onOpenChange={setOpen}>
      <Modal.Content scrollable={!onClearFilters} contentContainerStyle={onClearFilters ? { paddingHorizontal: 0, paddingTop: 0, paddingBottom: compact ? 16 : 24, gap: 0, flex: 1, minHeight: 0 } : { gap: 16, ...(touch && { paddingHorizontal: SHEET_EDGE }) }}>
        {onClearFilters ? <ScrollView testID="hidden-tasks-scroll" onLayout={(event) => { scrollMetrics.current.viewport = event.nativeEvent.layout.height; updateShadow(); }} onContentSizeChange={(_width, height) => { scrollMetrics.current.content = height; updateShadow(); }} onScroll={(event) => { scrollMetrics.current.offset = event.nativeEvent.contentOffset.y; updateShadow(); }} scrollEventThrottle={16} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: touch ? SHEET_EDGE : 24, paddingTop: 20, paddingBottom: 16, gap: 16 }}>{body}</ScrollView> : body}
        {onClearFilters ? <View {...pluginRoot} testID="hidden-tasks-actions" style={{ ...sheetFooterStyle(touch ? theme.colors.surface2 : theme.colors.border), paddingHorizontal: touch ? SHEET_EDGE : 24, backgroundColor: theme.colors.surface0, boxShadow: hasMore ? scrollEdgeShadow(taskTokens(theme).isDark, "up") : undefined, flexDirection: "row", ...(touch ? null : { justifyContent: "flex-end" }) }}>
          <Pressable testID="hidden-tasks-clear-filters" accessibilityRole="button" accessibilityLabel={clearLabel} onPress={() => { setOpen(false); onClearFilters(); }} style={touch ? sheetButtonStyle({ minHeight: taskControlHeight(44, scale), accent: theme.colors.accent, surface2: theme.colors.surface2 }) : { minHeight: taskControlHeight(32, scale), paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: theme.colors.accent }}>
            <Text style={{ fontSize: HOST_FONT.base, lineHeight: HOST_LINE.base, color: touch ? theme.colors.foreground : theme.colors.accentForeground }}>{clearLabel}</Text>
          </Pressable>
        </View> : null}
      </Modal.Content>
    </Modal> : null}
  </View>;
}
