import React, { useCallback, useContext, useEffect, useReducer, useState, useMemo, useRef } from "react";
import { useTranslationSettingsState } from "../translation/settings-store";
import { View, Text, Pressable, StyleSheet, Platform, type GestureResponderEvent } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { radiusV2, space, withAlpha } from "./theme-tokens";
import { selectableSurface, unselectable } from "./selection";
import { selectionSurface } from "./selection-actions";
import type { ExtendedThemeTokens } from "./theme-tokens";
import type { TaskListData, TaskItemData, TaskStatus } from "../../shared/contracts";
import {
  NO_OVERRIDES,
  applyTaskOverrides,
  setTaskOverride,
  type TaskOverrides,
} from "../state/task-overrides";
import { RunningDot } from "../ui/running-dot";
import { ProgressRing } from "../ui/progress-ring";
import { FadeIn } from "../ui/fade-in";
import { DISCLOSURE_HEADER, DisclosureHeader, RowIcon } from "../ui/disclosure-header";
import { HoverPreview, HoverPreviewBody, HoverPreviewHeader, useHoverPreview, usePreviewWraps } from "../ui/hover-preview";
import { blockMetrics } from "../ui/tokens/typography";
import { TextZoomContext, zoomBlockMetrics } from "../ui/text-zoom";
import { TimelineToolbarContext, ToolbarCopyButton, ToolbarButton, TooltipAlignContext, TooltipSideContext } from "../ui/toolbar-button";
import { useHover } from "../ui/use-hover";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { useTimelineActionVisibility } from "../ui/timeline-actions";
import { bindPreviewPointer } from "../web";
import { BlockPlacementContext } from "../details/contracts";
import { useEnhancerPreferences, type TimelineLevel } from "../preferences";
import type { SettingsLanguagePreference } from "../i18n/settings-strings";
import { detailsApi } from "../details/details-store";
import { RowMenu, type RowMenuAnchor } from "../details/row-menu";
import { selectionColorProps } from "./text-selection";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { TranslationGroup, translatedField, translationGroupState, type TranslationField, type TranslationFields } from "../translation/group";
import { inlineTranslationLoading, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, type InlineTranslationState } from "../translation/inline";
import {
  SelectionTranslationContext,
  bindSelectionScopeElement,
  selectionScopeDataSet,
} from "../translation/selection";
import { SelectionTranslationScope } from "../translation/ui";
import { surfaceProps } from "./view-props";
/** The checklist's floating panel: the row preview's own (`useHoverPreview`). */
export type TaskListPanelControl = ReturnType<typeof useHoverPreview>;

interface TaskListProps {
  data: TaskListData;
  tokens: ExtendedThemeTokens;
  /** `layout.compact`: 32pt rows. */
  compact?: boolean;
  onToggleTask?: (taskId: string, newStatus: TaskStatus) => void;
  /**
   * A panel owned by a caller it must outlive: the live checklist folds to a
   * row when the next update arrives, and its panel stays open on the newest
   * list (`live-renderers.tsx`). That caller places the panel's anchor; the
   * header here still opens it. Without one the list owns its panel,
   * anchored on its header.
   */
  panel?: TaskListPanelControl;
  /**
   * The list as the panel draws it: no header (the panel's title bar says
   * "Tasks"), every title in full, and nothing to press. With the panel's
   * line wrap off each title stays on one line and the body scrolls sideways.
   */
  full?: boolean;
  /** Omit the inner header when an outer row (`TaskActivityRow`) already owns it. */
  hideHeader?: boolean;
  /** Conversation owning this checklist, enabling inline and selection translation. */
  translationAgentId?: string;
  /** Shared translated fields provided by an outer wrapper (such as `TaskListPreview`). */
  translations?: TranslationFields;
  /** Group translation state shared by `translations`. */
  translationGroup?: InlineTranslationState;
}

/** The static progress ring at the header's end: as wide as the status icons. */
const PROGRESS_SIZE = DISCLOSURE_HEADER.icon;
const PROGRESS_STROKE = 2;
/** The pending ring. */
const RING = 10;

/**
 * Shared checklist header progress badge (`1/4` + progress ring, or `4/4 All done`
 * + green check circle) used by both live `TaskList` and earlier `TaskActivityRow`.
 */
export function TaskProgressMeta({
  completedCount,
  totalCount,
  tokens,
  language,
  prefix,
  spacer = false,
}: {
  completedCount: number;
  totalCount: number;
  tokens: ExtendedThemeTokens;
  language: SettingsLanguagePreference;
  prefix?: string;
  spacer?: boolean;
}) {
  const allDone = totalCount > 0 && completedCount === totalCount;
  const allDoneLabel = toolbarLabel("All done", language);
  const { block } = tokens.typography;
  const countStyle = {
    fontFamily: tokens.fontMono,
    fontSize: block.meta.size,
    lineHeight: block.meta.lineHeight,
    fontVariant: ["tabular-nums"] as ("tabular-nums")[],
    color: tokens.foregroundMuted,
    ...unselectable,
  };
  return (
    <>
      {spacer ? <View style={{ flex: 1 }} /> : null}
      {prefix ? (
        <Text selectable={false} style={countStyle}>
          {prefix}
        </Text>
      ) : null}
      <Text selectable={false} style={countStyle}>
        {`${completedCount}/${totalCount}`}
      </Text>
      {allDone ? (
        <Text selectable={false} numberOfLines={1} style={[countStyle, { color: tokens.success, flexShrink: 1 }]}>
          {allDoneLabel}
        </Text>
      ) : null}
      {allDone ? (
        <Icon name="CircleCheck" size={PROGRESS_SIZE} color={tokens.success} />
      ) : (
        <ProgressRing
          value={completedCount}
          max={totalCount}
          size={PROGRESS_SIZE}
          stroke={PROGRESS_STROKE}
          color={tokens.accent}
          trackColor={tokens.v2.surface2}
        />
      )}
    </>
  );
}

function initialDisclosure(level: TimelineLevel) {
  return { level, listExpanded: level === "detailed", toggledTitles: new Set<string>() };
}

function disclosureReducer(
  state: ReturnType<typeof initialDisclosure>,
  action: { level: TimelineLevel } | { taskId: string } | "toggle",
) {
  if (action === "toggle") return { ...state, listExpanded: !state.listExpanded };
  if ("level" in action) return initialDisclosure(action.level);
  const toggledTitles = new Set(state.toggledTitles);
  if (!toggledTitles.delete(action.taskId)) toggledTitles.add(action.taskId);
  return { ...state, toggledTitles };
}

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  pending: "in_progress",
  in_progress: "completed",
  completed: "pending",
  blocked: "pending",
};

/** Build per-task translation fields so each item stays aligned with its status row. */
export function taskListTranslationFields(data: TaskListData): TranslationField[] {
  const fields: TranslationField[] = [];
  const phase = data.phaseName && data.phaseName !== "Checklist Progress" ? data.phaseName : null;
  if (phase?.trim()) fields.push({ id: "phase", text: phase, kind: "tool_output" });
  data.tasks.forEach((task) => {
    if (task.title.trim()) fields.push({ id: `task:${task.id}`, text: task.title, kind: "tool_output" });
    if (task.blockerReason?.trim()) fields.push({ id: `blocker:${task.id}`, text: task.blockerReason, kind: "tool_output" });
  });
  return fields;
}

export function taskListTranslated(data: TaskListData, states: TranslationFields | undefined): TaskListData {
  if (!states) return data;
  const phase = data.phaseName && data.phaseName !== "Checklist Progress"
    ? translatedField(states, "phase", data.phaseName)
    : data.phaseName;
  return {
    ...data,
    phaseName: phase,
    tasks: data.tasks.map((task) => ({
      ...task,
      title: translatedField(states, `task:${task.id}`, task.title),
      blockerReason: task.blockerReason ? translatedField(states, `blocker:${task.id}`, task.blockerReason) : task.blockerReason,
    })),
  };
}

/**
 * The agent's checklist as rows (S7 design spec §3.3): a header row —
 * `Tasks` and, at the row's end, `1/4` beside a static progress ring — then one row
 * per task in the same status slot as a tool's icon, so a checklist lines up
 * with the calls around it. No frame, no fill. The only motion is the
 * `RunningDot` of the task in progress; the ring jumps to its value, and a
 * finished list trades it for a checked circle and adds "All done" after the
 * count. The header keeps its "Tasks" label even when the reader
 * chose icon-only rows: a bare `6/6` reads as nothing.
 *
 * Detailed timelines show the list with every title wrapped. Other levels
 * start folded. A tap on a title toggles its wrapping. The whole list opens in the row preview's floating panel:
 * a long press on any row on iOS and Android, a pointer resting on the
 * header on web, and everywhere the header's window button. The button is
 * on phones too: a long press is found by chance, it is off with the
 * reader's hover previews, and a screen reader needs a control to reach.
 *
 * Four views per task: the row, its status button, the status mark and the
 * title.
 */
export function TaskList(props: TaskListProps) {
  const placement = useContext(BlockPlacementContext);
  const agentId = props.translationAgentId ?? placement?.agentId;
  if (props.translations || !agentId) return <TaskListContent {...props} translationAgentId={agentId} />;
  const fields = taskListTranslationFields(props.data);
  const content = (
    <TranslationGroup agentId={agentId} fields={fields}>
      {(states) => (
        <TaskListContent
          {...props}
          translationAgentId={agentId}
          translations={states}
          translationGroup={translationGroupState(states)}
        />
      )}
    </TranslationGroup>
  );
  return (
    <SelectionTranslationScope agentId={agentId} kind="tool_output" streaming={false}>
      {content}
    </SelectionTranslationScope>
  );
}

function TaskListContent({
  data,
  tokens,
  compact = false,
  onToggleTask,
  panel: shared,
  full = false,
  hideHeader = false,
  translationAgentId,
  translations,
  translationGroup,
}: TaskListProps) {
  // The host's list is the source of truth and is re-read on every update; a
  // tap only overrides a task until the host reports a new status for it.
  const placement = useContext(BlockPlacementContext);
  const scope = useContext(SelectionTranslationContext);
  const web = Platform.OS === "web";
  const scopeData = web ? selectionScopeDataSet(scope) : null;
  const bindContainer = useCallback(
    (node: View | null) => {
      if (!web || !scope) return;
      if (node) bindSelectionScopeElement(node, scope);
      return () => {
        if (node) bindSelectionScopeElement(node, null);
      };
    },
    [scope, web],
  );
  const { blockDetails, language, timelineLevel } = useEnhancerPreferences();
  const detailsEnabled = blockDetails && placement !== null && !full && !hideHeader;
  const detailed = timelineLevel === "detailed";
  const [{ level, listExpanded, toggledTitles }, dispatch] = useReducer(disclosureReducer, timelineLevel, initialDisclosure);
  if (level !== timelineLevel) dispatch({ level: timelineLevel });
  const toggleList = () => dispatch("toggle");
  const [overrides, setOverrides] = useState<TaskOverrides>(NO_OVERRIDES);
  const tasks = useMemo(() => applyTaskOverrides(data.tasks, overrides), [data.tasks, overrides]);
  const [expandedBlockedId, setExpandedBlockedId] = useState<string | null>(null);
  const [pressedTaskId, setPressedTaskId] = useState<string | null>(null);
  const unwrapped = full && !usePreviewWraps();
  const own = useTaskListPanel(!shared && !full && !hideHeader && !detailsEnabled);
  const panel = shared ?? own;
  const translationSettings = useTranslationSettingsState();
  const rowTranslation = translationSettings.status === "ready" && !translationSettings.values.enabled ? undefined : translationGroup;
  const input = useInputCapabilities(compact);
  const { hovered, hoverProps } = useHover();
  const { visible: showActions, focusProps } = useTimelineActionVisibility(hovered || input.touch || inlineTranslationLoading(rowTranslation));
  const rowHover = { onPointerEnter: hoverProps.onHoverIn, onPointerLeave: hoverProps.onHoverOut };
  const [menuAnchor, setMenuAnchor] = useState<RowMenuAnchor | null>(null);
  const headerRef = useRef<View | null>(null);
  const ownAnchor = own.anchorRef;
  const setHeader = useCallback((node: View | null) => {
    headerRef.current = node;
    if (!shared) ownAnchor.current = node;
  }, [shared, ownAnchor]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const openMenu = useCallback(() => {
    if (moved.current) return;
    headerRef.current?.measureInWindow((x, y, width, height) => setMenuAnchor({ x, y, width, height }));
  }, []);
  const closeMenu = useCallback(() => setMenuAnchor(null), []);
  const longPress = full ? undefined : detailsEnabled ? openMenu : panel.press;
  const detailsKey = `${placement?.agentId}:${placement?.at}:todo:preview`;
  useEffect(() => { if (!detailsEnabled) setMenuAnchor(null); }, [detailsEnabled]);
  // A shared panel is anchored elsewhere, so the header binds its hover here.
  const sharedEnter = shared?.enter;
  const sharedLeave = shared?.leave;
  useEffect(() => {
    if (!detailsEnabled && sharedEnter && sharedLeave) return bindPreviewPointer(headerRef.current, sharedEnter, sharedLeave);
  }, [detailsEnabled, sharedEnter, sharedLeave]);

  const completedCount = tasks.filter((t) => t.status === "completed").length;
  const totalCount = tasks.length;
  const allDone = totalCount > 0 && completedCount === totalCount;
  // In the details panel the list follows its text size (pinch, toolbar, badge).
  const zoom = useContext(TextZoomContext);
  const block = useMemo(() => {
    const { block } = tokens.typography;
    const reading = full && !web && zoom !== 0 && block.size < 15;
    return zoomBlockMetrics(reading ? blockMetrics(15) : block, zoom);
  }, [tokens.typography, full, web, zoom]);
  const rowHeight = compact ? block.rowHeight.compact : block.rowHeight.desktop;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          ...selectableSurface,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: DISCLOSURE_HEADER.gap,
          paddingHorizontal: DISCLOSURE_HEADER.paddingX,
          marginHorizontal: -DISCLOSURE_HEADER.bleed,
        },
        rowClosed: {
          height: rowHeight,
        },
        rowPressed: {
          backgroundColor: tokens.isDark ? withAlpha(tokens.foreground, 0.22) : tokens.row.hover,
          borderRadius: radiusV2.block,
        },
        // A wrapped title grows the row; its first line sits where a closed
        // row's one line does, and the icon and meta stay on that line.
        rowOpen: {
          minHeight: rowHeight,
          alignItems: "flex-start",
          paddingVertical: (rowHeight - block.label.lineHeight) / 2,
        },
        slot: {
          width: DISCLOSURE_HEADER.iconSlot,
          paddingRight: DISCLOSURE_HEADER.iconSlotPad,
          marginRight: DISCLOSURE_HEADER.slotTrim,
          alignSelf: "stretch",
          alignItems: "center",
          justifyContent: "center",
        },
        slotOpen: {
          alignSelf: "flex-start",
          height: block.label.lineHeight,
        },
        firstLine: {
          marginTop: (block.label.lineHeight - block.meta.lineHeight) / 2,
        },
        headerTitle: {
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          fontWeight: "500",
          color: tokens.foreground,
          ...unselectable,
        },
        headerCount: {
          fontFamily: tokens.fontMono,
          fontSize: block.meta.size,
          lineHeight: block.meta.lineHeight,
          fontVariant: ["tabular-nums"],
          color: tokens.foregroundMuted,
          ...unselectable,
        },
        phase: {
          flex: 1,
          minWidth: 0,
          textAlign: "right",
          fontFamily: tokens.fontUi,
          fontSize: block.caption.size,
          color: tokens.foregroundMuted,
          ...unselectable,
        },
        spacer: { flex: 1 },
        allDone: {
          color: tokens.success,
          flexShrink: 1,
        },
        ring: {
          width: RING,
          height: RING,
          borderRadius: RING / 2,
          borderWidth: 1.5,
          borderColor: tokens.foregroundSubtle,
        },
        activeRing: {
          width: DISCLOSURE_HEADER.icon,
          height: DISCLOSURE_HEADER.icon,
          borderRadius: DISCLOSURE_HEADER.icon / 2,
          borderWidth: 1.5,
          borderColor: tokens.accent,
          alignItems: "center",
          justifyContent: "center",
        },
        connector: {
          position: "absolute",
          left: (DISCLOSURE_HEADER.icon - 1) / 2,
          width: 1,
          backgroundColor: tokens.border,
        },
        connectorBetween: {
          top: (rowHeight + DISCLOSURE_HEADER.icon) / 2 + 2,
          bottom: -((rowHeight - DISCLOSURE_HEADER.icon) / 2 - 2),
        },
        title: {
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          color: tokens.foreground,
        },
        titleFill: {
          flex: 1,
          minWidth: 0,
        },
        // In the panel's sideways scroller a title sizes to its one line:
        // `flex: 1` would map to a zero basis on web and wrap every word. A
        // phone caps the scroller's width (`MAX_UNWRAPPED_WIDTH`).
        titleUnwrapped: {
          flexGrow: 1,
          flexShrink: Platform.OS === "web" ? 0 : 1,
          minWidth: 0,
        },
        titleDone: {
          color: tokens.foregroundMuted,
        },
        meta: {
          fontFamily: tokens.fontMono,
          fontSize: block.meta.size,
          lineHeight: block.meta.lineHeight,
          fontVariant: ["tabular-nums"],
          color: tokens.foregroundMuted,
        },
        blocked: {
          fontFamily: tokens.fontUi,
          fontSize: block.caption.size,
          lineHeight: block.caption.lineHeight,
          color: tokens.warning,
          ...unselectable,
        },
        reason: {
          // Under the title: the row's text column.
          paddingLeft: DISCLOSURE_HEADER.textColumn,
          paddingBottom: space.xs,
        },
        reasonText: {
          fontFamily: tokens.fontUi,
          fontSize: block.label.size,
          lineHeight: block.label.lineHeight,
          color: tokens.foregroundMuted,
        },
      }),
    [tokens, block, rowHeight],
  );

  const toggleStatus = (task: TaskItemData) => {
    const nextStatus = NEXT_STATUS[task.status];
    const hostTask = data.tasks.find((t) => t.id === task.id) ?? task;
    setOverrides((prev) => setTaskOverride(prev, hostTask, nextStatus));
    onToggleTask?.(task.id, nextStatus);
  };

  const toggleExpanded = (taskId: string) => {
    if (selectingText()) return;
    dispatch({ taskId });
  };

  // A live checklist always arrives as "Checklist Progress"; only a named
  // phase says something the header does not.
  const rawPhase = data.phaseName && data.phaseName !== "Checklist Progress" ? data.phaseName : null;
  const phase = rawPhase && translations ? translatedField(translations, "phase", rawPhase) : rawPhase;
  const loading = inlineTranslationLoading(translationGroup);
  const copyData = useMemo(() => taskListTranslated(data, translations), [data, translations]);
  const allDoneLabel = toolbarLabel("All done", language);
  const progress = (
    <>
      <Text selectable={false} style={styles.headerCount}>
        {`${completedCount}/${totalCount}`}
      </Text>
      {allDone ? (
        <Text selectable={false} numberOfLines={1} style={[styles.headerCount, styles.allDone]}>
          {allDoneLabel}
        </Text>
      ) : null}
    </>
  );
  // At the row's end: a ring while tasks remain, a checked circle once done.
  const mark = allDone ? (
    <Icon name="CircleCheck" size={PROGRESS_SIZE} color={tokens.success} />
  ) : (
    <ProgressRing
      value={completedCount}
      max={totalCount}
      size={PROGRESS_SIZE}
      stroke={PROGRESS_STROKE}
      color={tokens.accent}
      trackColor={tokens.v2.surface2}
    />
  );

  const popAction = panel.pop
    ? <ToolbarButton icon="PictureInPicture2" label="Open tasks in a window" onPress={panel.pop} tokens={tokens} />
    : null;
  const translateAction = rowTranslation && !listExpanded && !rowTranslation.active
    ? { ...rowTranslation, toggle: () => { toggleList(); rowTranslation.toggle(); } }
    : rowTranslation;
  const header = (
    <>
      <View style={styles.slot}>
        <Icon
          name={allDone ? "CircleCheck" : "ListChecks"}
          size={DISCLOSURE_HEADER.icon}
          color={allDone ? tokens.success : tokens.foregroundMuted}
        />
      </View>
      <Text selectable={false} style={styles.headerTitle}>
        Tasks
      </Text>
      {phase ? (
        <Text selectable={false} numberOfLines={1} style={styles.phase}>
          {phase}
        </Text>
      ) : (
        <View style={styles.spacer} />
      )}
      {progress}
      {mark}
      <TooltipSideContext.Provider value="auto"><TooltipAlignContext.Provider value="end"><TimelineToolbarContext.Provider value>
        {translateAction ? (
          <View {...focusProps} pointerEvents={showActions ? "auto" : "none"}
            onPointerEnter={() => panel.hold(true)}
            onPointerLeave={() => { panel.hold(false); panel.enter(); }}
            style={{ flexDirection: "row", alignItems: "center", gap: space.xs, opacity: showActions ? 1 : 0 }}>
            <InlineTranslateButtonWithTokens state={translateAction} tokens={tokens} timeline testID="task-list-translate" />
            {popAction}
          </View>
        ) : popAction}
      </TimelineToolbarContext.Provider></TooltipAlignContext.Provider></TooltipSideContext.Provider>
    </>
  );

  const containerDataProps = scopeData ? surfaceProps(selectionSurface, { dataSet: scopeData } as never) : selectionSurface;

  return (
    <View ref={scopeData ? bindContainer : undefined} {...(containerDataProps as object)} style={styles.container}
      {...(detailsEnabled ? {
        onTouchStart: (event: GestureResponderEvent) => {
          touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; moved.current = false;
        },
        onTouchMove: (event: GestureResponderEvent) => {
          const start = touchStart.current;
          if (start && Math.hypot(event.nativeEvent.pageX - start.x, event.nativeEvent.pageY - start.y) >= 10) moved.current = true;
        },
      } : {})}>
      {detailsEnabled ? (
        <BlockPlacementContext.Provider value={{ ...placement!, kind: "todo" }}>
          <View ref={setHeader}>
            <DisclosureHeader expanded={listExpanded} onToggle={toggleList}
            tokens={tokens} compact={compact} verb="Tasks" keepVerb
            accessibilityLabel={`Tasks ${completedCount}/${totalCount}${allDone ? `, ${allDoneLabel}` : ""}`}
            icon={<RowIcon name="ListChecks" />} detailsTitle="Tasks" detailsSubtitle={[`${completedCount}/${totalCount}`]}
            metaLead={<><View style={styles.spacer} />{progress}{mark}</>}
            actions={translateAction ? (
              <InlineTranslateButtonWithTokens
                state={translateAction}
                tokens={tokens}
                timeline
                size={24}
                testID="task-list-translate"
              />
            ) : undefined}
            actionsOnTouch={Boolean(rowTranslation)}
            overlayActions
            actionsActive={menuAnchor !== null || inlineTranslationLoading(rowTranslation)}
            rowHighlighted={menuAnchor !== null}
            detailsIcon="ListChecks" previewKey={detailsKey}
            previewContent={() => <TaskListPreview data={data} tokens={tokens} compact={compact} translationAgentId={translationAgentId} />}
            copyItems={() => [{ id: "text", label: "Copy", icon: "Copy", text: taskListCopyText(copyData) }]} />
          </View>
        </BlockPlacementContext.Provider>
      ) : full || hideHeader ? null : placement || longPress ? (
        <Pressable ref={setHeader} {...rowHover} accessible={!!placement}
          accessibilityRole={placement ? "button" : undefined}
          accessibilityState={placement ? { expanded: listExpanded } : undefined}
          onPress={placement ? toggleList : undefined}
          onLongPress={longPress} style={[styles.row, styles.rowClosed]}>
          {header}
        </Pressable>
      ) : (
        <View ref={setHeader} {...rowHover} style={[styles.row, styles.rowClosed]}>
          {header}
        </View>
      )}

      {!full && translationGroup ? <InlineTranslationNoticeWithTokens state={translationGroup} tokens={tokens} /> : null}
      {(full || hideHeader || !placement || listExpanded ? tasks : []).map((task, index) => {
        const isDone = task.status === "completed";
        const isActive = task.status === "in_progress";
        const isBlocked = task.status === "blocked";
        const isBlockedOpen = expandedBlockedId === task.id;
        const isOpen = full || (detailed !== toggledTitles.has(task.id));
        const pressFeedback = !web && !full ? {
          onPressIn: () => setPressedTaskId(task.id),
          onPressOut: () => setPressedTaskId((pressed) => pressed === task.id ? null : pressed),
        } : undefined;
        // Only the press draws a fill; an expanded title stays unfilled.
        const rowHighlight = pressFeedback && pressedTaskId === task.id && styles.rowPressed;
        const mark = isActive ? (
          <View style={styles.activeRing}><RunningDot color={tokens.accent} accessibilityLabel="In progress" /></View>
        ) : isDone ? (
          <Icon name="CircleCheck" size={DISCLOSURE_HEADER.icon} color={tokens.success} />
        ) : isBlocked ? (
          <Icon name="TriangleAlert" size={DISCLOSURE_HEADER.icon} color={tokens.warning} />
        ) : (
          <View style={styles.ring} />
        );

        return (
          <View key={task.id}>
            {index < tasks.length - 1 ? <View pointerEvents="none" testID="task-connector" style={[styles.connector, styles.connectorBetween]} /> : null}
            <View style={[styles.row, isOpen ? styles.rowOpen : styles.rowClosed, rowHighlight]}>
              {full ? (
                <View style={[styles.slot, styles.slotOpen]}>{mark}</View>
              ) : (
                <Pressable
                  accessibilityLabel={`Set ${task.title} status`}
                  hitSlop={compact ? 6 : 0}
                  onPress={() => toggleStatus(task)}
                  onLongPress={longPress}
                  delayLongPress={detailsEnabled ? 500 : undefined}
                  {...pressFeedback}
                  style={[styles.slot, isOpen && styles.slotOpen]}
                >
                  {mark}
                </Pressable>
              )}
              <Text
                // A long press opens the panel, where the titles are selectable.
                selectable={!longPress} {...selectionColorProps()}
                numberOfLines={isOpen ? 0 : 1}
                {...(full
                  ? null
                  : {
                      accessibilityRole: "button" as const,
                      accessibilityState: { expanded: isOpen },
                      // React Native Web reads the ARIA prop, not `accessibilityState`.
                      "aria-expanded": isOpen,
                      onPress: () => toggleExpanded(task.id),
                      onLongPress: longPress,
                      delayLongPress: detailsEnabled ? 500 : undefined,
                      suppressHighlighting: !web,
                      ...pressFeedback,
                    })}
                style={[styles.title, unwrapped ? styles.titleUnwrapped : styles.titleFill, isDone && styles.titleDone, loading && { opacity: 0.55 }]}
              >
                {`${index + 1}. ${translations ? translatedField(translations, `task:${task.id}`, task.title) : task.title}`}
              </Text>
              {isBlocked ? (
                <Text
                  selectable={false}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isBlockedOpen }}
                  onPress={() => setExpandedBlockedId(isBlockedOpen ? null : task.id)}
                  suppressHighlighting={Boolean(pressFeedback)}
                  {...pressFeedback}
                  style={[styles.blocked, isOpen && styles.firstLine]}
                >
                  Blocked
                </Text>
              ) : null}
              {task.duration ? (
                <Text selectable {...selectionColorProps()} style={[styles.meta, isOpen && styles.firstLine]}>
                  {task.duration}
                </Text>
              ) : null}
            </View>
            {isBlocked && isBlockedOpen && task.blockerReason ? (
              <FadeIn style={styles.reason}>
                <Text selectable {...selectionColorProps()} style={[styles.reasonText, loading && { opacity: 0.55 }]}>
                  {translations ? translatedField(translations, `blocker:${task.id}`, task.blockerReason) : task.blockerReason}
                </Text>
              </FadeIn>
            ) : null}
          </View>
        );
      })}
      {detailsEnabled && menuAnchor ? <RowMenu anchor={menuAnchor} title="Tasks" hasBody
        copyItems={[{ id: "text", label: "Copy", icon: "Copy", text: taskListCopyText(copyData) }]}
        expanded={listExpanded} tokens={tokens} onOpen={(form) => detailsApi.open(placement!.agentId, detailsKey, { form })}
        onToggle={toggleList} onClose={closeMenu} /> : null}
      {shared || full || hideHeader ? null : <TaskListPanel panel={own} data={data} tokens={tokens} compact={compact} translationAgentId={translationAgentId} />}
    </View>
  );
}

/** A drag across a title selects its text on web; the click ending it must not also fold the row. */
function selectingText(): boolean {
  if (Platform.OS !== "web") return false;
  const selection = (globalThis as { getSelection?: () => Selection | null }).getSelection?.();
  return Boolean(selection && !selection.isCollapsed);
}

/** The checklist's panel, for a list or for a caller that keeps it past the list (`TaskList` `panel`). */
export function useTaskListPanel(enabled = true): TaskListPanelControl {
  return useHoverPreview(enabled);
}

/** The panel while it is open: `TaskListPreview` on the row preview's layer. */
export function TaskListPanel({ panel, data, tokens, compact = false, translationAgentId }: {
  panel: TaskListPanelControl;
  data: TaskListData;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  translationAgentId?: string;
}) {
  if (!panel.open) return null;
  return (
    <HoverPreview preview={panel} tokens={tokens}>
      <TaskListPreview data={data} tokens={tokens} compact={compact} translationAgentId={translationAgentId} />
    </HoverPreview>
  );
}

/**
 * The whole list as a preview draws it: "Tasks 3/5" in the title bar, then
 * every task with its title in full. The body scrolls when it is long.
 */
export function TaskListPreview({ data, tokens, compact = false, translationAgentId }: {
  data: TaskListData;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  translationAgentId?: string;
}) {
  const scope = useContext(SelectionTranslationContext);
  const agentId = translationAgentId ?? scope?.agentId;
  const fields = taskListTranslationFields(data);
  const body = (
    <TranslationGroup agentId={agentId} fields={fields}>
      {(states) => (
        <TaskListPreviewContent
          data={data}
          tokens={tokens}
          compact={compact}
          translationAgentId={agentId}
          translations={agentId ? states : undefined}
          translationGroup={agentId ? translationGroupState(states) : undefined}
        />
      )}
    </TranslationGroup>
  );
  if (!agentId) return body;
  return (
    <SelectionTranslationScope agentId={agentId} kind="tool_output" streaming={false}>
      {body}
    </SelectionTranslationScope>
  );
}

function TaskListPreviewContent({ data, tokens, compact = false, translationAgentId, translations, translationGroup }: {
  data: TaskListData;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  translationAgentId?: string;
  translations?: TranslationFields;
  translationGroup?: InlineTranslationState;
}) {
  const detailsEnabled = useEnhancerPreferences().blockDetails;
  const done = data.tasks.filter((task) => task.status === "completed").length;
  const copyData = useMemo(() => taskListTranslated(data, translations), [data, translations]);
  return (
    <>
      <HoverPreviewHeader
        tokens={tokens}
        icon={<Icon name="ListChecks" size={14} color={tokens.foregroundMuted} />}
        translate={translationGroup ? (
          <InlineTranslateButtonWithTokens state={translationGroup} tokens={tokens} timeline testID="task-list-preview-translate" />
        ) : null}
        center={
          <Text
            testID="task-list-preview-title"
            selectable={false}
            numberOfLines={1}
            style={[unselectable, { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: tokens.typography.ui.scale.base }]}
          >
            {`Tasks ${done}/${data.tasks.length}`}
          </Text>
        }
      >
        {detailsEnabled ? <ToolbarCopyButton text={taskListCopyText(copyData)} label="Copy" tokens={tokens} /> : null}
      </HoverPreviewHeader>
      <HoverPreviewBody>
        {translationGroup ? <InlineTranslationNoticeWithTokens state={translationGroup} tokens={tokens} /> : null}
        <TaskList
          data={data}
          tokens={tokens}
          compact={compact}
          full
          translationAgentId={translationAgentId}
          translations={translations}
          translationGroup={translationGroup}
        />
      </HoverPreviewBody>
    </>
  );
}

/** Raw checklist content shared by the preview toolbar and row menu. */
export function taskListCopyText(data: TaskListData): string {
  return data.tasks.map((task) => `- [${task.status === "completed" ? "x" : " "}] ${task.title}`).join("\n");
}
