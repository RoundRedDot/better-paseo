import React, { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { timelineActionSize, useTimelineActionVisibility } from "./ui/timeline-actions";
import { Platform, StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { useAgent, usePaseo } from "@getpaseo/plugin/client";
import { useRpc } from "./debug/use-rpc";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useRevealedText } from "./ui/use-revealed-text";
import { ChatBrowserProvider } from "./components/open-browser-beside";
import { ChatComposerContext, type ComposerTimelineItemProps as PluginTimelineItemProps } from "./ui/chat-composer";
import type { PluginTheme } from "@getpaseo/plugin";
import { radiusV2, space, useThemeTokens } from "./components/theme-tokens";
import { ToolCallout } from "./components/tool-callouts";
import { ReasoningCard } from "./components/reasoning-trace";
import { createReasoningSegmenter } from "./reasoning/segment";
import { useReasoningKey } from "./reasoning/key";
import { observeReasoning, observedDurationMs } from "./reasoning/observed";
import { useDisclosure } from "./state/disclosure-store";
import { TaskList, TaskListPanel, useTaskListPanel } from "./components/task-list";
import { TaskActivityRow } from "./components/task-activity-row";
import { HOST_ITEM_GAP, deriveTodoActivities, todoTaskStatus, useLatestTodoItems, useMatchingTodo, useTodoTimeline, type EmptyGapTakeBack, type TodoTask } from "./state/todo-timeline";
import { grokTodoItems } from "./tools/activity";
import { isShellToolName, useToolDescription } from "./tools/tool-descriptions";
import { UserMessage } from "./components/user-message";
import { itemRootFont } from "./components/host-font-escape";
import { pluginRoot } from "./components/focus-ring";
import { promptAnchorIds, promptAnchorMarker } from "./components/prompt-anchor";
import { surfaceProps } from "./components/view-props";
import { dataUriFile, pasteImagesIntoComposer, selectionMenuTarget, useSelectionActions } from "./components/selection-actions";
import { ReplyBlockMenu, replyBlockCopy } from "./components/reply-block-menu";
import { useBlockContextMenu } from "./components/use-block-context-menu";
import { TurnUsageRow, type TurnUsage } from "./components/user-message";
import { NoticeCallout } from "./components/notice-callout";
import { useEnhancerPreferences } from "./preferences";
import { PreferenceSyncSlot } from "./state/preference-sync-slot";
import { useIsLatestPrompt } from "./state/latest-prompt";
import { useCodexProvider } from "./state/provider-family";
import { useTurnFooter, useTurnWork, type WorkAnchor } from "./state/turn-footers";
import { TurnWorkCard } from "./components/turn-work-card";
import { standardFoldActive } from "./tools/standard-fold";
import { useHoldRunningCard } from "./state/running-card-holders";
import { setPromptUsage, usePromptUsage } from "./state/prompt-usage";
import { useAgentMessageSender } from "./state/agent-message-senders";
import { useFooterModel } from "./state/footer-model";
import { type AssistantRowData } from "./assistant-transform";
import { isSystemErrorReply } from "./assistant-text";
import { HOST_REWIND_MENU } from "./ui/host-rewind";
import { publishHubSnapshot } from "./hub-activity";
import { MarkdownView } from "./components/markdown/markdown-view";
import { directiveMode, lexBlock, type DirectiveMode } from "./components/markdown/lex";
import { replyImagePaths, splitLocalImages } from "./components/markdown/render/local-path";
import { variantMetrics } from "./components/markdown/render/styles";
import { anchorsReplyTranslation, bleedsReplyGutter, firstLinePosition, firstLineSource, replyTranslationCard } from "./components/markdown/render/first-line";
import { hairline } from "./ui/tokens/platform";
import { useZoomedTokens } from "./ui/text-zoom";
import { TimelineTailHub } from "./components/hub-live";
import { AssistantFooter } from "./components/turn-footer";
import { HOST_FOOTER_SPACE, useIsImmediatelyBeforeHostFooter } from "./components/host-footer-gap";
import { SystemCard } from "./components/system-card";
import { parseSystemEnvelope } from "./system-envelope";
import { textItemTailKey, useIsTimelineTail, useNoteTimelineItem, useTextItemTailKey, useTimelineTailAt } from "./timeline-tail";
import { useChecklistBelow, useHasEntryAfter, useHiddenQuestion, useNextEntryIsRow, useTimelineEntry, useTimelineToolGroup, viewBox } from "./timeline-order";
import { useHostStacksRows } from "./host-row-gap";
import { BlockPlacementContext, type BlockKind } from "./details/contracts";
import { DetailsHostSlot } from "./details/shell/details-host-slot";
import type { TaskListData, TaskItemData, NoticeCalloutData } from "../shared/contracts";
import { useRevealPath } from "./use-reveal-path";
import { revealWithSetting } from "./i18n/file-open-error";
import { isImagePath, readShownImage, useImageFile } from "./image-file";
import { imageRpc } from "../shared/image-rpc";
import { classifyTool } from "./tools/classify";
import { defaultToolExpanded, toolDisclosureKey } from "./tools/disclosure";
import { PathContext, useAgentPathContext } from "./ui/path-text";
import { probeCard, textItemKey } from "./debug/perf";
import { SelectionTranslationScope } from "./translation/ui";
import { inlineTranslationLoading, inlineTranslationStreaming, inlineTranslationText, InlineTranslation, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, type InlineTranslationState } from "./translation/inline";
import { replyTranslationKey, useReplyTranslationPending } from "./translation/reply-pending";
import { useWholeReplyTranslation, useWholeReplyTranslationPending, useWholeReplyTranslationVisible } from "./translation/reply-whole";
import {
  assistantPropsEqual,
  noticePropsEqual,
  reasoningPropsEqual,
  todoPropsEqual,
  toolPropsEqual,
  userMessagePropsEqual,
} from "./state/render-equality";
import { noteTimelineRowShown } from "./state/startup-settled";
import { useHeldRow } from "./ui/hidden-row";
import { useHover } from "./ui/use-hover";
import { useInputCapabilities } from "./ui/use-input-capabilities";
import { useTranslationSettingsState } from "./translation/settings-store";

type JsonValue = boolean | null | number | string | JsonValue[] | { [key: string]: JsonValue };

function toJsonValue(value: unknown): JsonValue {
  return value as JsonValue;
}

export interface LiveToolCallPayload {
  agentMessage?: import("./tools/agent-message").AgentMessage;
  name: string;
  status: string;
  detail?: Record<string, unknown>;
  callId?: string;
  error?: string | null;
  phase?: string;
  approved?: boolean;
  questionData?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface LiveReasoningPayload {
  text: string;
  phase?: string;
}

export interface LiveTodoPayload {
  items: Array<Record<string, unknown>>;
  phase?: string;
}

export interface LiveNoticePayload {
  level: string;
  message: string;
  fatal?: boolean;
}

// Tool call classification lives in `tools/classify.ts` (plan §3.3).

/**
 * How much of Paseo's 16pt gap under a plugin item a tool or thought row
 * takes back (`compactRowSpacing`). The 4pt left is the host's own gap between
 * a thought and a tool row. A negative bottom margin pulls the next item up into
 * the gap the host hangs under this one; the newest row has nothing below it
 * but the list's own padding or the working indicator, so it keeps its gap.
 * A reply can take the same 12 back, but only above a row and only by choice
 * (`compactReplySpacing`, `timeline-order.ts`): Paseo's own reply keeps 16pt
 * there.
 *
 * A host that stacks rows itself (`host-row-gap.ts`) leaves no gap between two
 * rows, so a row takes nothing back above another row, only above a reply or
 * a prompt, where the 16pt stays.
 *
 * An empty slot (a member a merged row draws, a todo item another item of
 * its update draws) cannot take its gap back: a negative margin on a view
 * with no height leaves the host's wrapper at zero, not below it, so the 16pt
 * under it stays on a host that spaces rows. The row drawing them takes them
 * back instead: a merged row the gaps of its other members, which sit right
 * under it (`rowGapStyle`); a checklist the gaps of its empty siblings
 * (`state/todo-timeline.ts`).
 */
export const ROW_GAP_COMPENSATION = 12;

const rowGapStyles = StyleSheet.create({
  compensated: { marginBottom: -ROW_GAP_COMPENSATION },
  // Reserve the compact header's 8pt top hit slop inside the item while
  // thinking, so a long press stays clear of the preceding tool row.
  mobileStreamingThought: { paddingTop: 8 },
});

// The host reveal hook settles collapsed text in a second parent render.
// Its card props are unchanged then; keep that commit out of the native subtree
// while still tracking the full text for a card opened in the middle of a stream.
const ReasoningCardMemo = memo(ReasoningCard);

/**
 * The row's own take-back, plus the host's gap under each empty slot right
 * below it: hidden copies of its call (`countCopiesBelow`) and the other
 * members of a merged row. The host's wrapper stops at zero height, and a
 * row pulled further would lie over the item below, so the row takes back no
 * more than its own height; until that is known (0), only its own gap.
 */
function rowGapStyle(compensated: boolean, emptyBelow: number, height: number): ViewStyle | undefined {
  if (emptyBelow === 0 || height <= 0) return compensated ? rowGapStyles.compensated : undefined;
  const take = (compensated ? ROW_GAP_COMPENSATION : 0) + emptyBelow * HOST_ITEM_GAP;
  return { marginBottom: -Math.min(take, height) };
}

/** Whether a row with something below it takes back the gap under it. */
function compensatesRow(compactRowSpacing: boolean, anythingBelow: boolean, rowBelow: boolean, hostStacks: boolean): boolean {
  return compactRowSpacing && anythingBelow && !(hostStacks && rowBelow);
}

/**
 * Paseo 0.23+ stacks projected `tool_call`, `thought` and `todo_list` items
 * with 0pt gap, while `compaction` and tool rows split out of an assistant
 * message (`external-history:`) keep the host's 16pt item gap.
 */
export function isHostStackedToolPayload(data: Pick<LiveToolCallPayload, "callId" | "detail">): boolean {
  if (data.detail?.type === "compaction") return false;
  if (typeof data.callId === "string" && data.callId.startsWith("external-history:")) return false;
  return true;
}

function BlockPlacement({ agentId, timestamp, kind, children }: {
  agentId: string;
  timestamp: Date;
  kind: BlockKind;
  children: React.ReactNode;
}) {
  const at = timestamp.getTime();
  const value = useMemo(() => ({ agentId, at, kind }), [agentId, at, kind]);
  // Work held back until the chat has drawn waits for the first row (`startup-settled.ts`).
  useEffect(noteTimelineRowShown, []);
  return <BlockPlacementContext.Provider value={value}>{children}</BlockPlacementContext.Provider>;
}

function LiveToolCallRendererBody(props: PluginTimelineItemProps<LiveToolCallPayload>) {
  const { agentId, item, theme, layout, timestamp } = props;
  const probe = probeCard(
    "tool_call",
    item.data.callId ?? item.data.name,
    item.data.phase === undefined ? null : item.data.phase === "streaming",
  );
  const toast = useToast();
  const { reveal: revealPath } = useRevealPath(toast);
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);
  const data = item.data;

  const grokTodos = useMemo(() => data.status === "completed" ? grokTodoItems(data.detail ?? {}) : null, [data.detail, data.status]);
  const duplicateTodo = useMatchingTodo(agentId, timestamp.getTime(), grokTodos);

  // Claude's Bash `description`, when the session file holds one; the row
  // shows the command until it arrives.
  const shell = isShellToolName(data.name);
  const description = useToolDescription(shell ? agentId : undefined, shell ? data.callId : undefined,
    { live: shell && data.status === "running" });
  const view = useMemo(() => classifyTool(description ? { ...data, description } : data), [data, description]);
  // The host rewrites a call's timestamp as its result arrives, but keeps
  // its timeline slot. Ordering by that update time can move the gap from
  // this row onto the call below it while the turn is still streaming.
  const arrivalRef = useRef({ agentId, callId: data.callId, at: timestamp.getTime() });
  if (arrivalRef.current.agentId !== agentId || arrivalRef.current.callId !== data.callId) {
    arrivalRef.current = { agentId, callId: data.callId, at: timestamp.getTime() };
  }
  const at = arrivalRef.current.at;
  const itemKey = `tool:${data.callId ?? view.title}:${at}`;
  const isTail = useTimelineTailSlot(agentId, itemKey, null, at, false);
  // The gap does not follow the tail: a call with a thought below it kept
  // its gap as if it were the newest row. A call already
  // finished as its row mounts is replayed history (see `timeline-order.ts`).
  const rootRef = useRef<View>(null);
  const stackedByHost = isHostStackedToolPayload(data);
  // Only a stacking host's compensation depends on whether a row comes next.
  const hostStacks = useHostStacksRows() && stackedByHost;
  const { group, anythingBelow, boundaryBelow, rowBelow, copiesBelow, copiesBelowHeight, probeLayout: probeRowLayout } = useTimelineToolGroup(
    agentId, at, view, data.phase === "complete", rootRef, hostStacks && preferences.compactRowSpacing,
    timestamp.getTime(), stackedByHost,
  );
  const groupFailed = group?.some((call) => call.status === "failed") ?? false;
  // A merged row's other members draw nothing, each leaving the host's gap
  // right under this row (none on a stacking host); the row takes those back.
  // Members arrive after the row mounts, when a layout handler added then
  // never fires (React Native Web observes only from mount; native reports
  // only changes), and one on every row costs the web a forced layout each
  // time the list resizes. So a merged row measures itself after each of its
  // renders (opening, closing, a new member), before the frame is drawn.
  const membersBelow = hostStacks || group === null ? 0 : group.length - 1;
  const [rowHeight, setRowHeight] = useState(0);

  // The daemon side owns the shell, so revealing a file is one RPC. Paths
  // arrive absolute (PathText resolves them); errors are shown in a toast.
  const pathCwdRef = useRef<string | undefined>(undefined);
  const handleRevealPath = useCallback(
    (path: string, onMissing?: () => void) => {
      revealWithSetting(revealPath, toast, pathCwdRef.current ?? "", path, onMissing);
    },
    [revealPath, toast],
  );
  // Roots for relative paths (plan §3.9): workspace, project, agent cwd.
  const pathContext = useAgentPathContext(agentId, handleRevealPath);
  pathCwdRef.current = pathContext.cwd;

  // The dock has no access to the job manager, so the timeline is its only
  // source: every job snapshot that passes through a card is republished, and
  // the store drops the agent's entry once a snapshot reports nothing running.
  const hubData = view.hub;
  useEffect(() => {
    if (!hubData || hubData.kind !== "jobs") return;
    publishHubSnapshot(agentId, {
      at: timestamp.getTime(),
      running: hubData.data.jobs.filter((job) => job.status === "running"),
      agents: hubData.data.agents ?? [],
    });
  }, [hubData, agentId]);

  // Open state lives in the disclosure store, keyed by call id, so the
  // reader's choice survives the card moving from the live head into
  // history (a remount) and the call completing (plan §3.3 item 1).
  const disclosureKey = toolDisclosureKey(agentId, view);
  const [expanded, setExpanded] = useDisclosure(
    disclosureKey,
    defaultToolExpanded(groupFailed ? { ...view, status: "failed" } : view, preferences.toolDetail),
  );
  useLayoutEffect(() => {
    // Whole points: a native height can alternate by a fraction between layouts.
    if (membersBelow > 0) setRowHeight(Math.floor(viewBox(rootRef.current)?.height ?? 0));
  }, [membersBelow, group, expanded]);

  // Only a read or write of an image that is open, or has been previewed or
  // long-pressed for the viewer, asks the daemon for bytes; the hook itself refuses every other path, so a
  // code read costs no RPC. A previewed image stays loaded, so hovering the
  // row again does not read the file again.
  const readsImage = (view.tool === "read" || view.tool === "write") && isImagePath(view.filePath);
  const [previewed, setPreviewed] = useState(false);
  const markPreviewed = useCallback(() => setPreviewed(true), []);
  const imageFile = useImageFile(
    readsImage && (expanded || previewed) ? view.filePath : undefined,
    pathContext.cwd ?? null,
  );

  const wantsCompensation = !boundaryBelow && compensatesRow(preferences.compactRowSpacing, anythingBelow, rowBelow, hostStacks);
  const immediatelyBeforeFooter = useIsImmediatelyBeforeHostFooter(rootRef, !duplicateTodo && group !== null && wantsCompensation, group?.length);

  // A hidden tool still leaves the host's item gap. Join the canonical todo
  // update instead, so its highest slot draws and reclaims every empty copy.
  if (duplicateTodo) return <BlockPlacement agentId={agentId} timestamp={new Date(duplicateTodo.at)} kind="todo">
    <LiveTodoRendererBody {...props}
      timestamp={new Date(duplicateTodo.at)} sequence={duplicateTodo.sequence}
      item={{ type: "plugin", kind: "omp-todo", version: 1,
        data: { items: duplicateTodo.items as unknown as Array<Record<string, unknown>>, phase: "complete" } }} />
  </BlockPlacement>;

  return (
    <View
      ref={rootRef}
      {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}
      {...probe.viewProps}
      onLayout={probeRowLayout ? (event: LayoutChangeEvent) => {
        probe.viewProps.onLayout?.(event);
        probeRowLayout();
      } : probe.viewProps.onLayout}
      style={group === null ? undefined : rowGapStyle(
        wantsCompensation && !immediatelyBeforeFooter,
        (hostStacks ? 0 : copiesBelow) + membersBelow, membersBelow > 0 ? rowHeight : copiesBelowHeight,
      )}
    >
      {group !== null ? (
        <>
          {probe.node}
          <PreferenceSyncSlot />
          <PathContext.Provider value={pathContext}>
            <SelectionTranslationScope agentId={agentId} kind="tool_output" streaming={false}>
              <ToolCallout
                timelineCard
                data={group.length === 1 ? group[0]! : view}
                previewKey={`${disclosureKey}:preview`}
                groupCalls={group.length > 1 ? group : undefined}
                tokens={tokens}
                compact={layout.compact}
                expanded={expanded}
                onExpandedChange={setExpanded}
                imageFile={imageFile}
                requestImage={readsImage ? markPreviewed : undefined}
              />
            </SelectionTranslationScope>
          </PathContext.Provider>
        </>
      ) : null}
      <DetailsHostSlot agentId={agentId} itemKey={itemKey} tokens={tokens} compact={layout.compact} />
      <TimelineTail agentId={agentId} tokens={tokens} compact={layout.compact} isTail={isTail} at={at} kind="tool" />
    </View>
  );
}

function LiveReasoningRendererBody({
  agentId,
  item,
  theme,
  layout,
  timestamp,
}: PluginTimelineItemProps<LiveReasoningPayload>) {
  const probe = probeCard(
    "reasoning",
    textItemKey("reasoning", item.data.text),
    item.data.phase === undefined ? null : item.data.phase === "streaming",
  );
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);
  const text = item.data.text || "";
  const streaming = item.data.phase === "streaming";
  const translation = useMemo(() => ({ agentId, theme }), [agentId, theme]);
  const settledKey = streaming ? undefined : `thought:${text}`;
  // The host updates the timestamp as a thought streams, without moving its slot.
  const arrivalRef = useRef({ agentId, at: timestamp.getTime() });
  if (arrivalRef.current.agentId !== agentId) arrivalRef.current = { agentId, at: timestamp.getTime() };
  const at = arrivalRef.current.at;
  const rootRef = useRef<View>(null);
  const probeRowLayout = useTimelineEntry(agentId, at, "thought", settledKey, rootRef);
  const anythingBelow = useHasEntryAfter(agentId, at, "thought", settledKey);
  const hostStacks = useHostStacksRows();
  const rowBelow = useNextEntryIsRow(agentId, at, "thought", hostStacks && preferences.compactRowSpacing, rootRef);
  const wantsCompensation = compensatesRow(preferences.compactRowSpacing, anythingBelow, rowBelow, hostStacks);
  const immediatelyBeforeFooter = useIsImmediatelyBeforeHostFooter(rootRef, wantsCompensation);

  // Collapsed by default, streaming or not (plan §3.4 item 3); the reader's
  // choice survives the remount into history through the disclosure store.
  const storeKey = useReasoningKey(agentId, text);
  const [expanded, setExpanded] = useDisclosure(storeKey, false);
  const toggle = useCallback(() => setExpanded(!expanded), [expanded, setExpanded]);

  // The reveal runs a frame loop only for "streaming". A collapsed card
  // shows one line, so it takes the text whole. The hook still follows the text,
  // so a card opened mid-stream picks up the reveal where the text stands; but
  // its "complete" output lands a commit late (`useRevealedText` settles in a
  // passive effect), so an unpaced card draws `text` itself.
  const paced = expanded && streaming;
  const pacedText = useRevealedText(text, paced ? "streaming" : "complete");
  const revealed = paced ? pacedText : text;

  const [segmenter] = useState(createReasoningSegmenter);
  const segmentation = useMemo(
    () => segmenter.update(revealed, { streaming }),
    [segmenter, revealed, streaming],
  );

  // Duration only from what this client saw stream (see reasoning/observed.ts).
  observeReasoning(storeKey, streaming, timestamp.getTime());
  const durationMs = streaming ? null : observedDurationMs(storeKey);
  const hostSlotKey = useRef(`thought:${agentId}:${timestamp.getTime()}`).current;
  const tailKey = useTextItemTailKey(agentId, "thought", at, text);
  const isTail = useTimelineTailSlot(agentId, tailKey.key, tailKey.previous, at, false);

  // A thought gives up its gap once something of this agent's arrived below
  // it, whatever its phase: the host can mark a thought loading again while
  // it catches up. A turn that ends on a thought keeps the gap, or the
  // thought would sit 12pt into the list's bottom padding, under the composer.
  return (
    <View
      ref={rootRef}
      {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}
      {...probe.viewProps}
      onLayout={probeRowLayout ? (event: LayoutChangeEvent) => {
        probe.viewProps.onLayout?.(event);
        probeRowLayout();
      } : probe.viewProps.onLayout}
      style={[
        wantsCompensation && !immediatelyBeforeFooter ? rowGapStyles.compensated : undefined,
        streaming && layout.platform !== "web" ? rowGapStyles.mobileStreamingThought : undefined,
      ]}
    >
      {probe.node}
      <PreferenceSyncSlot />
      <SelectionTranslationScope agentId={agentId} kind="reasoning" streaming={streaming}>
        <ReasoningCardMemo
          timelineCard
          segmentation={segmentation}
          streaming={streaming}
          durationMs={durationMs}
          expanded={expanded}
          onToggle={toggle}
          tokens={tokens}
          compact={layout.compact}
          storeKey={storeKey}
          copyText={text}
          translation={translation}
        />
      </SelectionTranslationScope>
      <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
      <TimelineTail agentId={agentId} tokens={tokens} compact={layout.compact} isTail={isTail} at={at} kind="tool" />
    </View>
  );
}

/**
 * Negative margins taking back the gaps of a checklist's empty siblings, and
 * under it `own`, the checklist's own take-back as a row (`compensatesRow`).
 */
function emptyGapStyle({ above, below }: EmptyGapTakeBack, own: number): ViewStyle | undefined {
  const bottom = below + own;
  if (above === 0 && bottom === 0) return undefined;
  return { ...(above > 0 ? { marginTop: -above } : null), ...(bottom > 0 ? { marginBottom: -bottom } : null) };
}

/** A host todo list as the checklist draws it. */
function todoTaskListData(items: readonly TodoTask[]): TaskListData {
  const tasks: TaskItemData[] = (items || []).map((task, idx) => {
    const status = todoTaskStatus(task);
    const text = typeof task.text === "string" ? task.text : "Untitled task";
    return {
      id: typeof task.id === "string" ? task.id : `todo-${idx}`,
      // As Paseo does: the task in progress reads as what is happening now.
      title: status === "in_progress" && typeof task.activeForm === "string" && task.activeForm ? task.activeForm : text,
      phase: "Execution",
      status,
    };
  });

  return {
    id: "live-todo",
    phaseName: "Checklist Progress",
    tasks,
  };
}

function LiveTodoRendererBody({
  agentId,
  item,
  theme,
  layout,
  timestamp,
  sequence,
}: PluginTimelineItemProps<LiveTodoPayload> & { sequence?: number }) {
  const probe = probeCard("todo", String(timestamp.getTime()), item.data.phase === "streaming");
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);
  const data = item.data;
  const items = data.items as unknown as TodoTask[];
  const rootRef = useRef<View>(null);
  const takesEmptyGapsRef = useRef(false);
  const checkTakesEmptyGaps = useCallback(() => takesEmptyGapsRef.current, []);
  const hostStacks = useHostStacksRows();
  // Folded or open, a checklist is a row among the calls: it gives up its
  // gap as they do, and keeps it above a Codex rule.
  const { anythingBelow, rowBelow, boundaryBelow, probeLayout: probeRowLayout } = useChecklistBelow(
    agentId, timestamp.getTime(), rootRef, hostStacks && preferences.compactRowSpacing, checkTakesEmptyGaps,
  );
  const wantsCompensation = !boundaryBelow && compensatesRow(preferences.compactRowSpacing, anythingBelow, rowBelow, hostStacks);
  // Paseo hands over one item per change of an update, each with the whole
  // list: only one of them draws, and only the newest update draws open.
  const { role, previous, emptyGaps, measureEmptyGaps } = useTodoTimeline(
    agentId, timestamp.getTime(), items, rootRef, sequence, wantsCompensation ? ROW_GAP_COMPENSATION : 0,
  );
  takesEmptyGapsRef.current = emptyGaps.above > 0 || emptyGaps.below > 0;
  const immediatelyBeforeFooter = useIsImmediatelyBeforeHostFooter(rootRef, role !== "hidden" && wantsCompensation, items.length);
  const compensated = wantsCompensation && !immediatelyBeforeFooter;
  const activities = useMemo(
    () => (role === "summary" ? deriveTodoActivities(previous, items) : []),
    [role, previous, items],
  );

  const taskListData = useMemo(() => todoTaskListData(items), [items]);
  const hostSlotKey = `todo:${agentId}:${timestamp.getTime()}`;
  // Only the item drawing the update takes part in the tail.
  const isTail = useTimelineTailSlot(agentId, `todo:${timestamp.getTime()}`, null, timestamp.getTime(), false, role !== "hidden");

  // The checklist's panel lives here, not in the list: when the next update
  // arrives this item folds to a row and its list unmounts, but the item
  // stays, and so does a panel the reader opened from it, now showing the
  // agent's newest list. A transient hover panel goes with the list.
  const panel = useTaskListPanel(role !== "hidden");
  const latest = useLatestTodoItems(agentId, panel.open);
  const panelData = useMemo(() => (latest && latest !== items ? todoTaskListData(latest) : taskListData), [latest, items, taskListData]);
  const transient = panel.open && Platform.OS === "web" && !panel.popped && !panel.placed && !panel.maximized;
  const transientRef = useRef(transient);
  transientRef.current = transient;
  const { close: closePanel } = panel;
  useEffect(() => {
    if (role !== "full" && transientRef.current) closePanel();
  }, [role, closePanel]);
  const rowHeight = layout.compact ? tokens.typography.block.rowHeight.compact : tokens.typography.block.rowHeight.desktop;

  // Empty plugin slots still carry the host's 16pt gap; the item drawing the
  // update takes it back for them, unless the host stacks rows and hangs none.
  if (role === "hidden") return <View ref={rootRef}>
    <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
  </View>;

  return (
    <View
      ref={rootRef}
      {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}
      {...probe.viewProps}
      onLayout={(event: LayoutChangeEvent) => {
        probe.viewProps.onLayout?.(event);
        measureEmptyGaps();
        probeRowLayout?.();
      }}
      style={hostStacks ? (compensated ? rowGapStyles.compensated : undefined) : emptyGapStyle(emptyGaps, compensated ? ROW_GAP_COMPENSATION : 0)}
    >
      {probe.node}
      <PreferenceSyncSlot />
      {/* The panel's anchor: the checklist's header, or the row it folds to, in the same place. */}
      <View ref={panel.anchorRef} pointerEvents="none" style={[todoStyles.anchor, { height: rowHeight }]} />
      {role === "full" ? (
        <TaskList data={taskListData} tokens={tokens} compact={layout.compact} panel={panel} translationAgentId={agentId} />
      ) : (
        <TaskActivityRow activities={activities} data={taskListData} tokens={tokens} compact={layout.compact} translationAgentId={agentId} />
      )}
      <TaskListPanel panel={panel} data={panelData} tokens={tokens} compact={layout.compact} translationAgentId={agentId} />
      <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
      <TimelineTail agentId={agentId} tokens={tokens} compact={layout.compact} isTail={isTail} at={timestamp.getTime()} kind="tool" />
    </View>
  );
}

const todoStyles = StyleSheet.create({
  anchor: { position: "absolute", top: 0, left: 0, right: 0 },
});

export interface LiveAssistantPayload extends AssistantRowData {}

/**
 * Whether a streamed reply reveals at the host's cadence
 * (`useRevealedText`, plan §3.1 item 8) or draws each chunk as it arrives.
 * Decided by an A/B (F1, 3+ alternating runs, markdown-long and
 * table-streaming): on the iOS simulator the reveal changed total assistant
 * commit time by +3% / -5% and dropped frames by +4% / +17%, so it stays; on
 * the web production build it tripled the work (commit time +222% / +319%,
 * parse time +262% / +321%) for no frame gain, so web draws per chunk.
 * Android follows native (not measured).
 */
const ASSISTANT_REVEAL = { web: false, native: true } as const;

/**
 * The assistant's own reply, drawn with the plugin's markdown renderer.
 *
 * Mermaid fences delegate to the host Markdown component. Host images and
 * file-path links still need `assistantMarkdown` off to hand the turn back.
 */
function LiveAssistantRendererBody(props: PluginTimelineItemProps<LiveAssistantPayload>) {
  if (parseSystemEnvelope(props.item.data.text)) return <LiveAssistantMessageRenderer {...props} />;
  return <InlineTranslation agentId={props.agentId} kind="assistant_message" text={props.item.data.text} streaming={props.item.data.phase === "streaming"}>
    {(inline) => props.item.data.blockIndex !== undefined && props.item.data.messageText === undefined
      ? <AssistantBlockRenderer {...props} inline={inline} /> : <LiveAssistantMessageRenderer {...props} inline={inline} />}
  </InlineTranslation>;
}

// The reply's right gutter, which the translate button sits in.
const REPLY_TRANSLATE_GUTTER = 32;
const CODEX_REPLY_BOUNDARY = "\n\n---\n\n";
const REPLY_BOUNDARY_GAP = 12;
// How far the right-click menu's tint reaches past the block's text.
const BLOCK_MENU_HIGHLIGHT_OUTSET = 4;

function isImageOnlyReply(text: string, directives: DirectiveMode): boolean {
  if (!text.includes("![")) return false;
  const blocks = lexBlock(text, false, directives).filter((token) => token.type !== "space" && token.type !== "def");
  return blocks.length > 0 && blocks.every((block) => {
    if (block.type !== "paragraph") return false;
    const parts = splitLocalImages(block.tokens);
    return parts.length > 0 && parts.every((part) => part.kind === "image");
  });
}

// Inset from the warning card's top-right corner to its overlaid translate button.
const WARNING_ACTION_INSET = space.sm;
// Horizontal room reserved inside the warning card so text does not run under the button.
const WARNING_ACTION_CLEARANCE = WARNING_ACTION_INSET + timelineActionSize + space.sm;

function InlineReplyBlock({ state, replyKey, theme, tokens: given, compact, text, originalText, firstBlock, listContinuation, directives, warningCard = false, children }: {
  state: InlineTranslationState;
  /** The reply this block belongs to: the footer's whole-message translation dims it too. */
  replyKey: string; theme: PluginTheme; tokens: ReturnType<typeof useThemeTokens>; compact: boolean;
  /** The Markdown the block shows, original or translated: the button centers on its first line. */
  text: string; originalText: string; firstBlock: boolean; listContinuation?: boolean; directives: DirectiveMode;
  /** System/API error replies draw a full-width warning card with the translate button inside its top-right corner. */
  warningCard?: boolean;
  children: (openingRuleMargin: number, replyGutter: number, proseAction?: ReactNode, warningActionInset?: number) => ReactNode;
}) {
  const { hovered, hoverProps } = useHover();
  const input = useInputCapabilities(compact);
  const settings = useTranslationSettingsState();
  const preferences = useEnhancerPreferences();
  const tokens = useZoomedTokens(given);
  const metrics = variantMetrics(preferences.markdownVariant, tokens.typography.content.size, compact);
  const gap = firstBlock ? 0 : listContinuation ? metrics.itemGap : metrics.blockGap;
  // Codex prefixes later messages with a rule. The wrapper takes back part of
  // the host gap before that rule, and Markdown sets the gap after it.
  const hasReplyBoundary = text.startsWith(CODEX_REPLY_BOUNDARY);
  const openingRuleMargin = hasReplyBoundary ? REPLY_BOUNDARY_GAP - metrics.blockGap : 0;
  const ruleHeight = Number(hairline(tokens.platform).height ?? 1);
  const source = firstLineSource(text, directives);
  const monoLineHeight = tokens.typography.mono.lineHeight;
  const { center, leadingRuleOffset, openingCard } = useMemo(() => firstLinePosition(source, { metrics, ruleHeight, openingRuleMargin, monoLineHeight, first: firstBlock, directives }),
    [source, metrics, ruleHeight, openingRuleMargin, monoLineHeight, firstBlock, directives]);
  // Center on the first line when the card's vertical padding leaves enough
  // room; otherwise pin at the card's top-right corner inset.
  const top = warningCard
    ? gap + Math.max(WARNING_ACTION_INSET, Math.round(space.md + center - timelineActionSize / 2))
    : gap + center - REPLY_TRANSLATE_GUTTER / 2;
  const imageOnly = useMemo(() => isImageOnlyReply(originalText, directives), [originalText, directives]);
  const supportsTranslation = (settings.status !== "ready" || settings.values.enabled) && !imageOnly;
  const hasSeparateProse = useMemo(() => !warningCard && openingCard !== null && lexBlock(originalText, false, directives).some(anchorsReplyTranslation),
    [warningCard, openingCard, originalText, directives]);
  const enabled = supportsTranslation && (warningCard || openingCard === null || hasSeparateProse);
  const wholePending = useWholeReplyTranslationPending(replyKey);
  const replyPending = useReplyTranslationPending(replyKey) || wholePending;
  const translating = inlineTranslationLoading(state);
  const dimmed = replyPending || (translating && !inlineTranslationText(state));
  const gutter = !warningCard && supportsTranslation && (openingCard !== "card" || hasSeparateProse) ? REPLY_TRANSLATE_GUTTER : 0;
  const warningActionInset = warningCard && enabled ? WARNING_ACTION_CLEARANCE : undefined;
  const actionInProse = useMemo(() => hasSeparateProse && lexBlock(text, false, directives).some(anchorsReplyTranslation),
    [hasSeparateProse, text, directives]);
  // A translation can return only cards. Keep its restore action outside those cards.
  const actionBelow = hasSeparateProse && !actionInProse;
  const { visible: showTranslateSlot, focusProps } = useTimelineActionVisibility(hovered || input.touch || translating);
  // Web: a right click opens Copy, Quote and Translate for this block, the
  // last sharing the translate button's state. An image block stays
  // untinted: the image is its own target.
  const rootRef = useRef<View>(null);
  const [menu, closeMenu] = useBlockContextMenu(rootRef, (point) => {
    const selection = selectionMenuTarget(point);
    return selection || replyBlockCopy(text, directives).text.trim() ? { selection } : null;
  });
  const menuTarget = menu ? menu.data.selection ? "selection" : imageOnly ? "image" : "block" : null;
  const fullWidthHighlight = menuTarget === "block" && gutter > 0 && (() => {
    const tokens = lexBlock(text, false, directives);
    const leadingIndex = tokens.findIndex((token) => token.type !== "space" && token.type !== "def" && token.type !== "hr");
    const anchorIndex = actionInProse ? tokens.findIndex(anchorsReplyTranslation) : -1;
    return tokens.some((token, index) =>
      replyTranslationCard(token) === "card" || (index !== leadingIndex && index !== anchorIndex && bleedsReplyGutter(token)));
  })();
  const { cwd: imageCwd, agentId: imageAgentId, imageBatch, imageReplyAt } = useContext(PathContext);
  const loadImage = useRpc(imageRpc);
  // Quote on an image block attaches the images it shows, as pasting them would.
  const quoteImages = useMemo(() => imageOnly ? async () => {
    const paths = replyImagePaths(text, directives);
    const files = await Promise.all(paths.map((path) => readShownImage(loadImage, imageCwd ?? null, path, imageAgentId, imageBatch, imageReplyAt)
      .then((file) => file.dataUri ? dataUriFile(file.dataUri, path) : null)));
    const ready = files.filter((file): file is File => file !== null);
    return ready.length > 0 && pasteImagesIntoComposer(ready, rootRef.current as unknown as Element | null);
  } : undefined, [imageOnly, text, directives, imageCwd, imageAgentId, imageBatch, imageReplyAt, loadImage]);
  const translateSlot = useMemo(() => (enabled && (!actionBelow || state.active) ? <View testID="reply-translation-slot" {...focusProps}
    style={[{ opacity: showTranslateSlot ? 1 : 0 }, actionBelow ? { alignSelf: "flex-end", marginRight: -gutter } : !actionInProse && { position: "absolute", right: warningCard ? WARNING_ACTION_INSET : 0, top }]}
    pointerEvents={showTranslateSlot ? "auto" : "none"}>
    <InlineTranslateButtonWithTokens state={state} tokens={given} testID="reply-translate" timeline alignRight={!warningCard}
      size={warningCard ? timelineActionSize : REPLY_TRANSLATE_GUTTER} />
  </View> : null), [enabled, actionBelow, state.active, state.view?.status, state.toggle, focusProps, showTranslateSlot, gutter, actionInProse, warningCard, top, given]);
  // The slot is positioned in the content's own box, so a status notice above
  // the content does not shift it, and that box spans the gutter so the slot
  // lands beside the text instead of over its last column.
  return <View ref={rootRef} onPointerEnter={hoverProps.onHoverIn} onPointerLeave={hoverProps.onHoverOut}
    style={{ position: "relative", marginTop: hasReplyBoundary ? REPLY_BOUNDARY_GAP - HOST_ITEM_GAP : undefined }}>
    <View style={{ paddingRight: gutter }}><InlineTranslationNoticeWithTokens state={state} tokens={given} /></View>
    <View style={{ position: "relative", paddingRight: gutter }}>
      {/* The block the open menu acts on, tinted as a double-tapped block is on a phone. */}
      {menuTarget === "block" ? <View pointerEvents="none" testID="reply-block-menu-highlight"
        style={{ position: "absolute", left: -BLOCK_MENU_HIGHLIGHT_OUTSET, right: (fullWidthHighlight ? 0 : gutter) - BLOCK_MENU_HIGHLIGHT_OUTSET, top: gap + leadingRuleOffset - BLOCK_MENU_HIGHLIGHT_OUTSET, bottom: -BLOCK_MENU_HIGHLIGHT_OUTSET,
          borderRadius: radiusV2.block, backgroundColor: tokens.blockSelection }} /> : null}
      <View style={dimmed ? { opacity: 0.55 } : undefined}>{children(openingRuleMargin, gutter, actionInProse ? translateSlot : undefined, warningActionInset)}</View>
      {menu ? <ReplyBlockMenu point={menu.point} selection={menu.data.selection} markdown={text} directives={directives}
        quoteImages={quoteImages} translation={enabled ? state : null} element={rootRef.current as unknown as Element | null} tokens={tokens} onClose={closeMenu} /> : null}
      {actionInProse ? null : translateSlot}
    </View>
  </View>;
}

/** Interior blocks have no message footer, tail registration or timing reads. */
function AssistantBlockRenderer({ item, theme, layout, agentId, timestamp, inline }: PluginTimelineItemProps<LiveAssistantPayload> & { inline: InlineTranslationState }) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);
  const toast = useToast();
  const { reveal: revealPath } = useRevealPath(toast);
  const cwd = useAgent(agentId, (agent) => agent.cwd);
  const provider = useAgent(agentId, (agent) => agent.provider);
  const codex = useCodexProvider(provider);
  const onRevealPath = useCallback((path: string, onMissing?: () => void) => {
    revealWithSetting(revealPath, toast, cwd ?? "", path, onMissing);
  }, [cwd, revealPath, toast]);
  const probe = probeCard("assistant", textItemKey("assistant", item.data.text), false);
  const hostSlotKey = useRef(`assistant:${agentId}:${timestamp.getTime()}:${item.data.blockIndex ?? "block"}`).current;
  const wholeShown = useWholeReplyTranslationVisible(replyTranslationKey(agentId, timestamp.getTime()));
  const translated = inlineTranslationText(inline);
  const shown = translated ?? item.data.text;
  const translationStreaming = inlineTranslationStreaming(inline);
  const splitImagePaths = translated === null ? item.data.imagePaths : undefined;
  const imagePathsRef = useRef<readonly string[] | undefined>(undefined);
  const directives = directiveMode(codex, true);
  const imagePaths = useMemo(() => {
    const next = splitImagePaths ?? replyImagePaths(shown, directives);
    const prev = imagePathsRef.current;
    if (prev && prev.length === next.length && prev.every((value, index) => value === next[index])) return prev;
    imagePathsRef.current = next;
    return next;
  }, [splitImagePaths, shown, directives]);
  const replyPaths = useReplyPaths(imagePaths, timestamp.getTime());
  if (wholeShown) return null;
  return <View {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)} {...probe.viewProps}
    style={assistantBlockStyles.continuation}>
    {probe.node}
    <PreferenceSyncSlot />
    <PathContext.Provider value={replyPaths}>
      <SelectionTranslationScope agentId={agentId} kind="assistant_message" streaming={item.data.phase === "streaming"}>
        <InlineReplyBlock state={inline} replyKey={replyTranslationKey(agentId, timestamp.getTime())} theme={theme} tokens={tokens} compact={layout.compact} text={shown} originalText={item.data.text} directives={directives} firstBlock={item.data.blockIndex === 0} listContinuation={item.data.listContinuation}>{(openingRuleMargin, replyGutter, replyProseAction) => <MarkdownView replyProseAction={replyProseAction} codexDirectives={codex} assistantReply text={shown} tokens={tokens} variant={preferences.markdownVariant} replyGutter={replyGutter}
          compact={layout.compact} firstBlock={item.data.blockIndex === 0} openingRuleMargin={openingRuleMargin} onRevealPath={onRevealPath}
          listContinuation={item.data.listContinuation} imagePaths={imagePaths} streaming={translationStreaming}
          probeId={`assistant:${timestamp.getTime()}:${item.data.blockIndex}`} />}</InlineReplyBlock>
      </SelectionTranslationScope>
    </PathContext.Provider>
    <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
  </View>;
}

function useReplyPaths(imageBatch: readonly string[], imageReplyAt: number) {
  const paths = useContext(PathContext);
  return useMemo(() => imageBatch.length ? { ...paths, imageBatch, imageReplyAt } : paths, [paths, imageBatch, imageReplyAt]);
}

const assistantBlockStyles = StyleSheet.create({
  // The next block supplies the Markdown gap; cancel the host's item gap.
  continuation: { marginBottom: -16 },
});

function LiveAssistantMessageRenderer({
  agentId,
  item,
  theme,
  layout,
  timestamp,
  inline,
}: PluginTimelineItemProps<LiveAssistantPayload> & { inline?: InlineTranslationState }) {
  const messageText = item.data.messageText ?? item.data.text;
  const streaming = item.data.phase === "streaming";
  const whole = useWholeReplyTranslation(replyTranslationKey(agentId, timestamp.getTime()));
  const wholeTranslated = inlineTranslationText(whole);
  const translated = wholeTranslated ?? inlineTranslationText(inline);
  const translationStreaming = wholeTranslated !== null
    ? inlineTranslationStreaming(whole)
    : inlineTranslationStreaming(inline);
  const provider = useAgent(agentId, (agent) => agent.provider);
  const codex = useCodexProvider(provider);
  const directives = directiveMode(codex, true);
  const probe = probeCard(
    "assistant",
    textItemKey("assistant", item.data.text),
    item.data.phase === undefined ? null : streaming,
  );
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);

  // The jobs hub still follows the conversation tail. Completed-turn footers
  // are independent: each turn keeps one under its last model reply.
  const tailKey = useTextItemTailKey(agentId, "assistant", timestamp.getTime(), messageText);
  const isTail = useTimelineTailSlot(agentId, tailKey.key, tailKey.previous, timestamp.getTime(), true);
  const running = useAgent(agentId, (agent) => agent.status === "running");
  const hostSlotKey = useRef(`assistant:${agentId}:${timestamp.getTime()}`).current;

  // Paseo's own reply sits 16pt above the tool row that follows it (its 12pt
  // padding plus a 4pt gap), the same 16pt the host hangs under a plugin item.
  // `compactReplySpacing` takes 12 of it back when a row is next, as a tool
  // row does. Above a prompt or another reply the 16 stays.
  const rootRef = useRef<View>(null);
  useTimelineEntry(agentId, timestamp.getTime(), messageText.startsWith(CODEX_REPLY_BOUNDARY) ? "replyBoundary" : "reply", streaming ? undefined : `reply:${messageText}`, rootRef);
  const rowBelow = useNextEntryIsRow(agentId, timestamp.getTime(), "reply", preferences.compactReplySpacing && !streaming, rootRef);

  // Job results, IRC relays and reminders arrive as replies because the host
  // files any unclaimed `custom` message under this item kind. They are not
  // the model's words, so they are drawn as a card, not as prose.
  const envelope = useMemo(() => parseSystemEnvelope(item.data.text), [item.data.text]);
  const warningReply = !envelope && isSystemErrorReply(messageText);
  const reveal = ASSISTANT_REVEAL[layout.platform === "web" ? "web" : "native"];
  // Where the reply is not paced, it bypasses the reveal hook: that hook shows
  // a longer text one commit late (it settles in a passive effect), and Paseo's
  // web list follows the bottom in the commit that brings the stream data, so a
  // reply growing a commit later was painted pushed down for a frame, then
  // scrolled back, and rendered twice per chunk. The hook gets a constant then.
  const pacedText = useRevealedText(reveal ? item.data.text : "", reveal && streaming ? "streaming" : "complete");
  const revealed = reveal ? pacedText : item.data.text;
  const imageSource = translated ?? revealed;
  const splitImagePaths = translated === null ? item.data.imagePaths : undefined;
  const imagePathsRef = useRef<readonly string[] | undefined>(undefined);
  const imagePaths = useMemo(() => {
    const next = splitImagePaths ?? replyImagePaths(imageSource, directives);
    const prev = imagePathsRef.current;
    if (prev && prev.length === next.length && prev.every((value, index) => value === next[index])) return prev;
    imagePathsRef.current = next;
    return next;
  }, [splitImagePaths, imageSource, directives]);
  const replyPaths = useReplyPaths(imagePaths, timestamp.getTime());
  // A path in the prose reveals like a path in a tool card: one daemon RPC,
  // relative to the agent's directory.
  const toast = useToast();
  const { reveal: revealPath } = useRevealPath(toast);
  const cwd = useAgent(agentId, (agent) => agent.cwd);
  const handleRevealPath = useCallback(
    (path: string, onMissing?: () => void) => {
      revealWithSetting(revealPath, toast, cwd ?? "", path, onMissing);
    },
    [cwd, revealPath, toast],
  );

  const compensated = preferences.compactReplySpacing && !streaming && rowBelow;
  const footer = (
    <TurnFooter
      agentId={agentId}
      running={running}
      provider={provider}
      cwd={cwd}
      text={messageText}
      at={timestamp}
      theme={theme}
      tokens={tokens}
      compact={layout.compact}
      streaming={streaming}
      takenBack={compensated ? ROW_GAP_COMPENSATION : 0}
    />
  );

  return (
    <View
      ref={rootRef}
      {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}
      {...probe.viewProps}
      style={
        compensated ? rowGapStyles.compensated : undefined
      }
    >
      {probe.node}
      <PreferenceSyncSlot />
      {envelope ? (
        <SystemCard envelope={envelope} tokens={tokens} compact={layout.compact} />
      ) : (
        <PathContext.Provider value={replyPaths}>
          <SelectionTranslationScope agentId={agentId} kind="assistant_message" streaming={streaming}>
            {inline ? <InlineReplyBlock state={inline} replyKey={replyTranslationKey(agentId, timestamp.getTime())} theme={theme} tokens={tokens} compact={layout.compact} text={translated ?? revealed} originalText={item.data.text} directives={directives} warningCard={warningReply} firstBlock={wholeTranslated !== null || item.data.blockIndex === undefined || item.data.blockIndex === 0} listContinuation={wholeTranslated !== null ? false : item.data.listContinuation}>{(openingRuleMargin, replyGutter, replyProseAction, warningActionInset) => <MarkdownView replyProseAction={replyProseAction} codexDirectives={codex} assistantReply
              text={translated ?? revealed}
              firstBlock={wholeTranslated !== null || item.data.blockIndex === undefined || item.data.blockIndex === 0}
              openingRuleMargin={openingRuleMargin}
              replyGutter={replyGutter}
              listContinuation={wholeTranslated !== null ? false : item.data.listContinuation}
              tokens={tokens}
              variant={preferences.markdownVariant}
              tone={warningReply ? "warning" : "default"}
              warningActionInset={warningActionInset}
              compact={layout.compact}
              streaming={streaming || translationStreaming}
              onRevealPath={handleRevealPath}
              imagePaths={imagePaths}
              probeId={`assistant:${timestamp.getTime()}`}
            />}</InlineReplyBlock> : null}
          </SelectionTranslationScope>
        </PathContext.Provider>
      )}
      {/* A split reply draws the card on the block that carries the whole text, as its footer does. */}
      {!envelope && !streaming && standardFoldActive(preferences) && (item.data.blockIndex === undefined || item.data.messageText !== undefined) ? (
        <ReplyTurnWork agentId={agentId} at={timestamp.getTime()} text={messageText} handover={isTail && !running}
          tokens={tokens} compact={layout.compact} />
      ) : null}
      <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
      <TimelineTail agentId={agentId} tokens={tokens} compact={layout.compact} isTail={isTail} at={timestamp.getTime()} kind="reply"
        drawWork={running === true} />
      {/* Above the host's own footer the row comes last, so taking back the
          host's room pulls that footer up to it and over nothing else. */}
      {!envelope ? footer : null}
    </View>
  );
}

/** Replies the plugin draws, as the assistant transformer decides (`index.client.tsx`). */
const ownsAnyReply = (text: string) => text.trim() !== "";
const LIVE_ANCHOR: WorkAnchor = { kind: "live" };

/**
 * The running turn's work, for a row that arrived during that turn, or null.
 * `since` is the turn's first item: a row from an earlier turn never draws it.
 *
 * Only a running agent's row subscribes: an idle chat's newest row reads
 * nothing more than its footer does. The agent can report idle before the
 * store's read of the ended turn lands; a row showing the running card keeps
 * its subscription until that read takes the card away, so the settled card
 * replaces it in one update instead of after a gap.
 */
export function useLiveTurnWork(agentId: string, at: number, candidate: boolean) {
  const paseo = usePaseo();
  const running = useAgent(agentId, (agent) => agent.status === "running") === true;
  const shown = useRef(false);
  const enabled = candidate && (running || shown.current);
  // A prompt row has no turn footer to tell the store the agent runs.
  const { store, work } = useTurnWork(paseo, agentId, enabled ? LIVE_ANCHOR : null, ownsAnyReply, enabled ? running : null);
  const live = enabled && work && work.running && at >= work.since ? work : null;
  useLayoutEffect(() => { shown.current = live !== null; });
  return { store, work: live };
}

/**
 * A settled turn's work card under its final reply's text, above the footer
 * (`components/turn-work-card.tsx`). The running turn's card is not drawn
 * here but under the newest row (`TailTurnWork`): above a reply it moved down
 * the list with each newer reply of the turn, and grew above text that was
 * still streaming, so everything under it jumped. Under the text, the running
 * card and this one sit in the same place, so nothing moves when the turn
 * ends; the footer then appears under the card.
 *
 * `handover`: this reply is the newest row and the agent stopped. This card
 * takes over at once, with the host folding the turn's rows, from the running
 * work the tail card still holds; the read of the ended turn then turns it
 * into the settled card in place.
 */
const ReplyTurnWork = memo(function ReplyTurnWork({ agentId, at, text, handover, tokens, compact }: {
  agentId: string; at: number; text: string; handover: boolean; tokens: ReturnType<typeof useThemeTokens>; compact: boolean;
}) {
  const paseo = usePaseo();
  const anchor = useMemo((): WorkAnchor => ({ kind: "reply", at, text }), [at, text]);
  const settled = useTurnWork(paseo, agentId, anchor, ownsAnyReply);
  const running = useTurnWork(paseo, agentId, handover ? LIVE_ANCHOR : null, ownsAnyReply, null, false);
  const pending = !settled.work && running.work && running.work.running && at >= running.work.since ? running.work : null;
  const work = settled.work ?? pending;
  useHoldRunningCard(agentId, pending !== null && work === pending);
  return work ? <TurnWorkCard agentId={agentId} at={at} work={work} store={settled.store} tokens={tokens} compact={compact} flushBottom /> : null;
});

/**
 * Takes part in the timeline tail (`timeline-tail.ts`) and says whether this
 * row is the newest one. `restamped`: a reply, whose timestamp the host moves.
 * A row that is not drawn (`enabled` false) never takes the tail.
 */
function useTimelineTailSlot(agentId: string, key: string, previousKey: string | null, at: number, restamped: boolean,
  enabled = true): boolean {
  useNoteTimelineItem(agentId, enabled ? key : null, at, restamped);
  return useIsTimelineTail(agentId, key, previousKey) && enabled;
}

/**
 * What every row the plugin draws leaves under itself while it is the newest
 * one: the running turn's work card at the standard level, then the
 * running-jobs card. New rows arrive above these, so nothing already on
 * screen moves when a card changes or passes to the next row. `drawWork`
 * false: a reply drawing the card itself (`ReplyTurnWork`).
 */
function TimelineTail({ agentId, tokens, compact, isTail, at, kind, drawWork = true }: {
  agentId: string; tokens: ReturnType<typeof useThemeTokens>; compact: boolean;
  isTail: boolean; at: number; kind: "tool" | "reply"; drawWork?: boolean;
}) {
  const fold = standardFoldActive(useEnhancerPreferences());
  return (
    <>
      {fold && isTail ? <TailTurnWork agentId={agentId} at={at} draw={drawWork} tokens={tokens} compact={compact} /> : null}
      <TimelineTailHub agentId={agentId} tokens={tokens} isTail={isTail} at={at} kind={kind} />
    </>
  );
}

/**
 * The running turn's work card under the newest row of that turn, so
 * successful steps show up as they finish instead of disappearing until the
 * turn ends. When the turn ends the final reply draws the card in its place
 * (`ReplyTurnWork`), in the same store update that folds the turn's rows.
 */
const TailTurnWork = memo(function TailTurnWork({ agentId, at, draw, tokens, compact }: {
  agentId: string; at: number; draw: boolean; tokens: ReturnType<typeof useThemeTokens>; compact: boolean;
}) {
  // Keeps reading while a reply above draws the card (`draw` false), until the read of the ended turn lands.
  const live = useLiveTurnWork(agentId, at, true);
  useHoldRunningCard(agentId, draw && live.work !== null);
  return draw && live.work ? <TurnWorkCard agentId={agentId} at={at} work={live.work} store={live.store} tokens={tokens} compact={compact} /> : null;
});

/**
 * The running turn's card under its prompt, until a row of that turn becomes
 * the newest one and takes it (`TailTurnWork`). Only a prompt the plugin
 * draws can hold it.
 */
const PromptTurnWork = memo(function PromptTurnWork({ agentId, promptKey, at, tokens, compact }: {
  agentId: string; promptKey: string; at: number; tokens: ReturnType<typeof useThemeTokens>; compact: boolean;
}) {
  const latest = useIsLatestPrompt(agentId, promptKey, at);
  const tailAt = useTimelineTailAt(agentId);
  const live = useLiveTurnWork(agentId, at, latest);
  const work = latest && live.work && (tailAt === null || tailAt < live.work.since) ? live.work : null;
  useHoldRunningCard(agentId, work !== null);
  return work ? <TurnWorkCard agentId={agentId} at={at} work={work} store={live.store} tokens={tokens} compact={compact} /> : null;
});

/**
 * One footer per completed turn, including history while another turn runs.
 * Timeline reads and completion subscriptions are shared by the agent's rows.
 * Only a row selected as its turn's final reply mounts the metadata hooks.
 */
const TurnFooter = memo(function TurnFooter({
  agentId,
  running,
  provider,
  cwd,
  text,
  at,
  theme,
  tokens,
  compact,
  streaming,
  takenBack,
}: {
  agentId: string;
  running: boolean | null;
  provider: string | null;
  cwd: string | null;
  text: string;
  at: Date;
  theme: PluginTheme;
  tokens: ReturnType<typeof useThemeTokens>;
  compact: boolean;
  streaming: boolean;
  /**
   * What the reply already takes back from the host's gap below it for a row
   * next (`compactReplySpacing`). With the host's footer in between, that row
   * is not next: the footer pulls up only the rest.
   */
  takenBack: number;
}) {
  const paseo = usePaseo();
  const timing = useTurnFooter(paseo, agentId, at.getTime(), text, running, streaming);
  const shown = useEnhancerPreferences().showReplyFooter;
  const hiddenQuestion = useHiddenQuestion(agentId, timing?.trailingQuestion);
  if (!timing || !shown) return null;
  return <CompletedReplyFooter agentId={agentId} replyAt={at.getTime()} text={text} theme={theme} at={new Date(timing.completedAt)} tokens={tokens}
    compact={compact} durationMs={timing.durationMs} startedAt={timing.startedAt} usage={timing.usage}
    cwd={cwd} agentName={timing.provider ?? provider} turnModel={timing.model} turnThinkingOptionId={timing.thinkingOptionId}
    hostFooterBelow={timing.endsTurn || hiddenQuestion}
    takenBack={takenBack - (hiddenQuestion ? HOST_ITEM_GAP : 0)} />;
});

const HOST_FOOTER_BELOW = new Map<number, { spaceAbove: number }>();
/** One object per amount, so the footer's styles keep their identity. */
function hostFooterSpace(takenBack: number): { spaceAbove: number } {
  let space = HOST_FOOTER_BELOW.get(takenBack);
  if (!space) HOST_FOOTER_BELOW.set(takenBack, space = { spaceAbove: HOST_FOOTER_SPACE - takenBack });
  return space;
}
/** The host's footer hangs under a later row of the turn: nothing to take back. */
const HOST_FOOTER_ELSEWHERE = { spaceAbove: 0 };

function CompletedReplyFooter({ agentId, replyAt, text, at, theme, tokens, compact, durationMs, startedAt, usage, cwd, agentName, turnModel, turnThinkingOptionId, hostFooterBelow, takenBack }: {
  agentId: string;
  /** The reply row's timestamp, which its split rows share. */
  replyAt: number;
  text: string;
  at: Date;
  theme: PluginTheme;
  tokens: ReturnType<typeof useThemeTokens>;
  compact: boolean;
  durationMs: number | null;
  startedAt: number | null;
  usage?: TurnUsage;
  cwd: string | null;
  agentName: string | null;
  /** Model recorded for this completed turn; undefined when unavailable. */
  turnModel?: string | null;
  /** Thinking level recorded for this completed turn; null means model default, undefined means unknown. */
  turnThinkingOptionId?: string | null;
  /**
   * The reply is its turn's last item in the agent's timeline, so the host
   * hangs its turn footer right under it. Read from the timeline, not from
   * what is drawn: a prompt or row the plugin does not draw leaves no trace.
   */
  hostFooterBelow: boolean;
  takenBack: number;
}) {
  const paseo = usePaseo();
  const modelId = turnModel ?? null;
  const thinkingOptionId = turnThinkingOptionId ?? null;
  // When the turn recorded `thinkingOptionId: null` (explicit model default),
  // resolve the model's default label; when unknown (`undefined`, e.g. from
  // host `turnMetrics` alone), omit the thinking level rather than guessing.
  const model = useFooterModel(paseo, agentName, modelId, thinkingOptionId, cwd,
    { defaultThinking: turnThinkingOptionId !== undefined });
  const translation = useMemo(() => ({ agentId, theme, replyKey: replyTranslationKey(agentId, replyAt) }), [agentId, theme, replyAt]);
  return <AssistantFooter translation={translation} text={text} at={at} agentName={agentName} modelId={modelId} modelName={model.modelName}
    thinkingLabel={model.thinkingLabel}
    durationMs={durationMs} startedAt={startedAt} usage={usage} tokens={tokens} compact={compact}
    hostFooter={hostFooterBelow ? hostFooterSpace(takenBack) : HOST_FOOTER_ELSEWHERE} />;
}

/**
 * A host `notification` or `error` item carries only a level and a message.
 * Both transformers turn one into this renderer, which draws the plugin's
 * notice row instead of the host's tinted card.
 */
function LiveNoticeRendererBody({
  agentId,
  item,
  theme,
  layout,
  timestamp,
}: PluginTimelineItemProps<LiveNoticePayload>) {
  const probe = probeCard("notice", String(timestamp.getTime()));
  const rootRef = useRef<View>(null);
  useTimelineEntry(agentId, timestamp.getTime(), "notice", `notice:${item.data.message}`, rootRef);
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);
  const data = item.data;
  const level = data.level === "warning" || data.level === "error" ? data.level : "info";

  const noticeData: NoticeCalloutData = useMemo(
    () => ({
      id: `notice-${data.message.length}-${level}`,
      level,
      message: data.message,
      ...(data.fatal ? { fatal: true } : {}),
    }),
    [data.message, data.fatal, level],
  );
  const hostSlotKey = useRef(`notice:${agentId}:${timestamp.getTime()}`).current;
  // A notice is a row like any other: the running turn's work and jobs hang
  // under it when it is the newest, not above it under the row before.
  const at = timestamp.getTime();
  // A notice arrives whole, so its key never grows (`useTextItemTailKey`).
  const isTail = useTimelineTailSlot(agentId, textItemTailKey("notice", at, data.message), null, at, false);

  return (
    <View ref={rootRef} {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)} {...probe.viewProps}>
      {probe.node}
      <PreferenceSyncSlot />
      <NoticeCallout data={noticeData} tokens={tokens} at={timestamp} compact={layout.compact} translationAgentId={agentId} />
      <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
      <TimelineTail agentId={agentId} tokens={tokens} compact={layout.compact} isTail={isTail} at={at} kind="tool" />
    </View>
  );
}

export interface LiveUserMessagePayload {
  text: string;
  images?: string[];
  /** The host's own id for this message, when the provider gave one. */
  messageId?: string;
  /** The id this window gave the prompt when it sent it. */
  clientMessageId?: string;
}

/**
 * Usage is reported on the agent, not on the timeline item, so it is read from
 * the live agent handle while the turn runs and frozen once the agent leaves
 * `running`. A turn this client never observed live has no recoverable usage,
 * so its footer is omitted rather than filled with the current session total.
 */
const LIVE_WINDOW_MS = 5 * 60 * 1000;

/**
 * The usage row of a prompt observed live, in a child of its own (F2):
 * the agent subscription and the refresh RPC live here, so agent updates
 * re-render this row and never the prompt card's body.
 *
 * Only the newest prompt of the agent follows it (defect D3): an older
 * turn's figures are final, and subscribing every prompt to the agent
 * re-rendered all of them, with one refresh RPC each, on every agent update.
 * The selector returns a primitive, and a constant null once the card stops
 * tracking, so agent updates never reach older prompts at all.
 */
const LivePromptUsage = memo(function LivePromptUsage({
  agentId,
  promptKey,
  at,
  tokens,
}: {
  agentId: string;
  promptKey: string;
  at: number;
  tokens: ReturnType<typeof useThemeTokens>;
}) {
  const paseo = usePaseo();
  const handle = useMemo(() => paseo.agents.ref(agentId), [paseo, agentId]);
  const latest = useIsLatestPrompt(agentId, promptKey, at);
  // In a store, not the row: an older prompt remounted after a newer one
  // arrived no longer reads the agent, and must keep its own final figures.
  const record = usePromptUsage(paseo, agentId, promptKey);
  const usage = record?.usage ?? null;
  const frozen = record?.frozen ?? false;
  const tracking = latest && !frozen;
  const liveKey = useAgent(agentId, (agent) =>
    tracking ? `${agent.status}|${agent.updatedAt}` : null,
  );
  const running = liveKey !== null && liveKey.startsWith("running|");

  useEffect(() => {
    if (!tracking) return;
    let cancelled = false;
    handle
      .refresh()
      .then((result) => {
        if (cancelled || !result) return;
        const next = result.agent.lastUsage;
        // The turn has settled, so this reading is final.
        if (next) setPromptUsage(paseo, agentId, promptKey, { usage: next, frozen: !running });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [paseo, agentId, promptKey, handle, tracking, running, liveKey]);

  return <TurnUsageRow usage={usage} pending={running && tracking} tokens={tokens} />;
});

function LiveUserMessageRendererBody({
  item,
  theme,
  layout,
  host,
  agentId,
  timestamp,
}: PluginTimelineItemProps<LiveUserMessagePayload>) {
  const probe = probeCard("user_message", item.data.messageId ?? String(timestamp.getTime()));
  const rootRef = useRef<View>(null);
  useTimelineEntry(agentId, timestamp.getTime(), "prompt", `prompt:${item.data.messageId ?? item.data.text}`, rootRef);
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences, layout.platform);
  useSelectionActions(tokens, preferences.selectionActions);
  // Decided once, on mount: a replayed turn must not borrow later figures.
  const observedLive = useMemo(
    () => Date.now() - timestamp.getTime() < LIVE_WINDOW_MS,
    [timestamp],
  );
  const atMs = timestamp.getTime();
  const promptKey = item.data.messageId ?? `at:${atMs}`;
  const hostSlotKey = useRef(`prompt:${agentId}:${item.data.messageId ?? atMs}`).current;

  // The same envelopes reach this item kind on some hosts and on history
  // replay. A job result is not something the user said, so it never takes the
  // user bubble.
  const envelope = useMemo(() => parseSystemEnvelope(item.data.text), [item.data.text]);

  return (
    <View
      ref={rootRef}
      {...surfaceProps(itemRootFont(preferences.uiFont), pluginRoot)}
      {...probe.viewProps}
    >
      {promptAnchorIds(item.data.messageId, item.data.clientMessageId).map((id) => (
        <View key={id} {...promptAnchorMarker(id)} />
      ))}
      {probe.node}
      <PreferenceSyncSlot />
      {envelope ? (
        <SystemCard envelope={envelope} tokens={tokens} compact={layout.compact} />
      ) : (
        <SelectionTranslationScope agentId={agentId} kind="user_message" streaming={false}><UserMessage
          agentId={agentId}
          text={item.data.text}
          images={item.data.images}
          timestamp={timestamp}
          tokens={tokens}
          compact={layout.compact}
          foldKey={`prompt:${agentId}:${item.data.messageId ?? item.data.clientMessageId ?? promptKey}:fold`}
          actions={
            HOST_REWIND_MENU ? (
              <HOST_REWIND_MENU
                hostId={host.id}
                agentId={agentId}
                messageId={item.data.messageId}
                text={item.data.text}
              />
            ) : null
          }
          footer={
            observedLive ? (
              <LivePromptUsage agentId={agentId} promptKey={promptKey} at={atMs} tokens={tokens} />
            ) : null
          }
        /></SelectionTranslationScope>
      )}
      {!envelope && standardFoldActive(preferences) ? (
        <PromptTurnWork agentId={agentId} promptKey={promptKey} at={atMs} tokens={tokens} compact={layout.compact} />
      ) : null}
      <DetailsHostSlot agentId={agentId} itemKey={hostSlotKey} tokens={tokens} compact={layout.compact} />
    </View>
  );
}

// The registered renderers, behind semantic memo (plan §3.2): Paseo 0.11.2
// gives every row a fresh theme and data object on every streamed chunk, so
// reference equality never holds. See `state/render-equality.ts` for what
// each comparator treats as "unchanged".
//
// Each export is a plain function around its memoised body: the host's
// `addTimelineRenderer` requires `typeof Component === "function"` and
// rejects the object `memo` returns, which drops every contribution in
// `contribute`. The wrapper renders one element; the body bails out.
const ToolCallMemo = memo(LiveToolCallRendererBody, toolPropsEqual);
const ReasoningMemo = memo(LiveReasoningRendererBody, reasoningPropsEqual);
const TodoMemo = memo(LiveTodoRendererBody, todoPropsEqual);
const AssistantMemo = memo(LiveAssistantRendererBody, assistantPropsEqual);
const NoticeMemo = memo(LiveNoticeRendererBody, noticePropsEqual);
const UserMessageMemo = memo(LiveUserMessageRendererBody, userMessagePropsEqual);

/** A plain agent message reaches the transformer without its sender; its row reads it back. */
function SenderlessAgentMessage(props: PluginTimelineItemProps<LiveToolCallPayload> & { callId: string }) {
  const { callId, ...rest } = props;
  const sender = useAgentMessageSender(props.agentId, callId);
  const item = useMemo(() => (sender ? { ...props.item, data: { ...props.item.data, agentMessage: sender } } : props.item),
    [props.item, sender]);
  return <ToolCallMemo {...rest} item={item} />;
}

function ChatActions({ source, children }: { source: PluginTimelineItemProps; children: React.ReactNode }) {
  return <ChatBrowserProvider source={source}>
    <ChatComposerContext.Provider value={source.composer}>{children}</ChatComposerContext.Provider>
  </ChatBrowserProvider>;
}

export function LiveToolCallRenderer(props: PluginTimelineItemProps<LiveToolCallPayload>) {
  const held = useHeldRow({ compact: props.layout.compact, window: true });
  if (held) return held;
  const data = props.item.data;
  return <BlockPlacement agentId={props.agentId} timestamp={props.timestamp} kind="tool">
    <ChatActions source={props}>
      {data.name === "agent_message" && !data.agentMessage && data.callId
        ? <SenderlessAgentMessage {...props} callId={data.callId} /> : <ToolCallMemo {...props} />}
    </ChatActions>
  </BlockPlacement>;
}

export function LiveReasoningRenderer(props: PluginTimelineItemProps<LiveReasoningPayload>) {
  const held = useHeldRow({ compact: props.layout.compact, window: true });
  if (held) return held;
  return <BlockPlacement agentId={props.agentId} timestamp={props.timestamp} kind="thought">
    <ChatActions source={props}><ReasoningMemo {...props} /></ChatActions>
  </BlockPlacement>;
}

export function LiveTodoRenderer(props: PluginTimelineItemProps<LiveTodoPayload>) {
  const held = useHeldRow({ compact: props.layout.compact, window: true });
  if (held) return held;
  return <BlockPlacement agentId={props.agentId} timestamp={props.timestamp} kind="todo">
    <ChatActions source={props}><TodoMemo {...props} /></ChatActions>
  </BlockPlacement>;
}

function AgentPaths({ agentId, hostId, children }: { agentId: string; hostId?: string; children: React.ReactNode }) {
  const paths = useAgentPathContext(agentId);
  const scoped = useMemo(() => (hostId && paths.hostId !== hostId ? { ...paths, hostId } : paths), [paths, hostId]);
  return <PathContext.Provider value={scoped}>{children}</PathContext.Provider>;
}

export function LiveAssistantRenderer(props: PluginTimelineItemProps<LiveAssistantPayload>) {
  const held = useHeldRow({ compact: props.layout.compact });
  if (held) return held;
  // The agent's directory, so a relative path in the reply (a link, or inline
  // code) resolves to the file it names and can open in the details panel.
  return <BlockPlacement agentId={props.agentId} timestamp={props.timestamp} kind="activity">
    <AgentPaths agentId={props.agentId} hostId={props.host?.id}>
      <ChatActions source={props}><AssistantMemo {...props} /></ChatActions>
    </AgentPaths>
  </BlockPlacement>;
}

export function LiveNoticeRenderer(props: PluginTimelineItemProps<LiveNoticePayload>) {
  const held = useHeldRow({ compact: props.layout.compact, window: true });
  if (held) return held;
  return <BlockPlacement agentId={props.agentId} timestamp={props.timestamp} kind="activity">
    <ChatActions source={props}><NoticeMemo {...props} /></ChatActions>
  </BlockPlacement>;
}

export function LiveUserMessageRenderer(props: PluginTimelineItemProps<LiveUserMessagePayload>) {
  const held = useHeldRow({ compact: props.layout.compact });
  if (held) return held;
  return <BlockPlacement agentId={props.agentId} timestamp={props.timestamp} kind="activity">
    <ChatActions source={props}><UserMessageMemo {...props} /></ChatActions>
  </BlockPlacement>;
}
