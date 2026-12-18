import React, { useContext, useMemo, useState } from "react";
import { StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "./theme-tokens";
import {
  TaskList,
  TaskListPreview,
  TaskProgressMeta,
  taskListCopyText,
  taskListTranslated,
  taskListTranslationFields,
} from "./task-list";
import { DisclosureHeader, RowIcon } from "../ui/disclosure-header";
import { FadeIn } from "../ui/fade-in";
import type { TodoActivity } from "../state/todo-timeline";
import { BlockPlacementContext } from "../details/contracts";
import type { TaskListData } from "../../shared/contracts";
import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { TranslationGroup, translationGroupState, type TranslationFields } from "../translation/group";
import {
  inlineTranslationLoading,
  InlineTranslateButtonWithTokens,
  type InlineTranslationState,
} from "../translation/inline";
import { useTranslationSettingsState } from "../translation/settings-store";
import { SelectionTranslationScope } from "../translation/ui";

interface TaskActivityRowProps {
  /** What the update changed (`deriveTodoActivities`); empty when nothing named did. */
  activities: readonly TodoActivity[];
  /** The list as it stood after the update. */
  data: TaskListData;
  tokens: ExtendedThemeTokens;
  /** `layout.compact`. */
  compact?: boolean;
  /** Conversation owning this checklist, enabling inline and selection translation. */
  translationAgentId?: string;
}
/** Paseo's badge icons for each change (`taskActivityIcon` in its `message.tsx`). */
const ACTIVITY_ICON: Record<TodoActivity["type"], string> = {
  created: "ListChecks",
  added: "Plus",
  started: "CircleDot",
  completed: "Check",
};

const ACTIVITY_VERB: Record<TodoActivity["type"], string> = {
  created: "Created",
  added: "Added",
  started: "Started",
  completed: "Completed",
};

function activityTarget(activity: TodoActivity): string {
  if (activity.type === "created") return `${activity.count} ${activity.count === 1 ? "task" : "tasks"}`;
  return activity.task;
}

const styles = StyleSheet.create({
  body: { marginTop: 2 },
});

/**
 * An earlier checklist update, folded to one row the way Paseo draws every
 * one: the change it made ("Completed Fix the bug"), a `+1` when it made more
 * than one, and the list's progress. Opened, it shows the list as it stood
 * after that update; hovered on web or long-pressed on a phone, it previews
 * that list the way a tool row previews its output. Only the newest update
 * draws its checklist open (`state/todo-timeline.ts`).
 */
export function TaskActivityRow(props: TaskActivityRowProps) {
  const placement = useContext(BlockPlacementContext);
  const agentId = props.translationAgentId ?? placement?.agentId;
  if (!agentId) return <TaskActivityRowContent {...props} translationAgentId={agentId} />;
  const fields = taskListTranslationFields(props.data);
  const content = (
    <TranslationGroup agentId={agentId} fields={fields}>
      {(states) => (
        <TaskActivityRowContent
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

function TaskActivityRowContent({
  activities,
  data,
  tokens,
  compact = false,
  translationAgentId,
  translations,
  translationGroup,
}: TaskActivityRowProps & {
  translations?: TranslationFields;
  translationGroup?: InlineTranslationState;
}) {
  const [expanded, setExpanded] = useState(false);
  const placement = useContext(BlockPlacementContext);
  const { language } = useEnhancerPreferences();
  const translationSettings = useTranslationSettingsState();
  const rowTranslation = translationSettings.status === "ready" && !translationSettings.values.enabled ? undefined : translationGroup;
  const translateAction = rowTranslation && !expanded && !rowTranslation.active
    ? { ...rowTranslation, toggle: () => { setExpanded(true); rowTranslation.toggle(); } }
    : rowTranslation;
  const copyData = useMemo(() => taskListTranslated(data, translations), [data, translations]);
  const first = activities[0];
  const total = data.tasks.length;
  const done = data.tasks.filter((task) => task.status === "completed").length;
  const allDone = total > 0 && done === total;
  const extraCount = activities.length > 1 ? `+${activities.length - 1}` : undefined;
  const detailsSubtitle: string[] = [];
  if (extraCount) detailsSubtitle.push(extraCount);
  detailsSubtitle.push(`${done}/${total}`);
  const verb = first ? ACTIVITY_VERB[first.type] : "Tasks";
  const target = first ? activityTarget(first) : undefined;
  const label = activities.map((activity) => `${ACTIVITY_VERB[activity.type]} ${activityTarget(activity)}`).join(", ");
  const headerIcon = first ? ACTIVITY_ICON[first.type] : (allDone ? "CircleCheck" : "ListChecks");
  const headerIconColor = !first && allDone ? tokens.success : undefined;

  return (
    <>
      <DisclosureHeader
        previewKey={`${placement?.agentId ?? "static"}:${placement?.at ?? data.id}:todo-activity:preview`}
        detailsTitle={label || "Tasks"}
        detailsSubtitle={detailsSubtitle}
        detailsIcon={headerIcon}
        copyItems={() => [{ id: "text", label: "Copy", icon: "Copy", text: taskListCopyText(copyData) }]}
        expanded={expanded}
        onToggle={() => setExpanded((prev) => !prev)}
        tokens={tokens}
        compact={compact}
        icon={<RowIcon name={headerIcon} color={headerIconColor} />}
        verb={verb}
        keepVerb={!first}
        target={target}
        metaLead={
          <TaskProgressMeta
            completedCount={done}
            totalCount={total}
            tokens={tokens}
            language={language}
            prefix={extraCount}
            spacer={target === undefined}
          />
        }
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
        actionsActive={inlineTranslationLoading(rowTranslation)}
        accessibilityLabel={
          label
            ? `${label}, ${done}/${total}${allDone ? `, ${toolbarLabel("All done", language)}` : ""}`
            : `Tasks ${done}/${total}${allDone ? `, ${toolbarLabel("All done", language)}` : ""}`
        }
        previewContent={() => <TaskListPreview data={data} tokens={tokens} compact={compact} translationAgentId={translationAgentId} />}
      />
      {expanded ? (
        <FadeIn style={styles.body}>
          <BlockPlacementContext.Provider value={null}>
            <TaskList
              data={data}
              tokens={tokens}
              compact={compact}
              hideHeader
              translationAgentId={translationAgentId}
              translations={translations}
              translationGroup={translationGroup}
            />
          </BlockPlacementContext.Provider>
        </FadeIn>
      ) : null}
    </>
  );
}
