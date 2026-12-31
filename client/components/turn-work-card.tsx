/**
 * The standard level's card for one turn's folded work (`state/turn-work.ts`):
 *
 *   ▸ 工作过程 · 9 步 · 12 次工具调用   opens the work details and steps
 *   ✎ 已编辑 4 个文件       查看变更  +33 −4
 *     client/paths/format-path.ts       +5 −2      only once the file card
 *     …three paths, then 再显示 N 个文件            is opened
 *
 * Closed, the card is those rows and nothing else: steps, command output,
 * the file paths and every diff mount only when opened, and unmount when
 * closed. The file card's choice outlives a remount (`disclosure-store`). A diff opens in the details panel, one file at a time; with block
 * details off it opens under the card. Line counts are the turn's edit events
 * added up, not the file's net change, and are measured once per call.
 */
import { createFlag, type Flag } from "../ui/flag";
import { timelineActionFill, timelineActionRadius, useTimelineActionVisibility } from "../ui/timeline-actions";
import { HEADER_BUTTONS } from "../details/chrome/details-header";
import { SHEET_EDGE, sheetIconRowInset } from "../ui/tokens/sheet";
import { TOOLBAR_METRICS, TOOLBAR_TOOLTIP_MS, ToolbarButton, TooltipBubble } from "../ui/toolbar-button";
import { timelineCardSurface } from "../ui/timeline-card";
import React, { createContext, memo, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { mix, mixBorder, space, withAlpha } from "./theme-tokens";
import { DISCLOSURE_HEADER, DisclosureHeader, RowIcon } from "../ui/disclosure-header";
import { useHover } from "../ui/use-hover";
import { hairline } from "../ui/tokens/platform";
import { scrollEdgeShadow } from "../ui/tokens/float";
import { RunningDot } from "../ui/running-dot";
import { HoverPreviewBody, HoverPreviewHeader, PreviewActionsContext } from "../ui/hover-preview";
import { TextZoomContext } from "../ui/text-zoom";
import { PathContext, useAgentPathContext } from "../ui/path-text";
import { formatPath, shortenHome } from "../paths/format-path";
import { useEnhancerPreferences } from "../preferences";
import { useDisclosure } from "../state/disclosure-store";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { resolveLanguage, type SettingsLanguage } from "../i18n/settings-strings";
import { mcpIdentity } from "../tools/mcp-identity";
import { classifyTool, REJECTED_TEXT, type ToolCallView } from "../tools/classify";
import { toolErrorText } from "../tools/error-text";
import { isQuestionTool, readUserQuestions, timelineQuestionData } from "../tools/user-questions";
import { countDiff, countLines } from "../tools/summarize";
import { FileEditsPreview, ToolCallout } from "./tool-callouts";
import { useFilePreview } from "../details/file-preview";
import { UI_SCALE } from "../ui/tokens/typography";
import type { HoverTipContent } from "../ui/hover-tip";
import { liftStackingRow, placeTooltipNear, type DomBox, type TooltipPlacement } from "../ui/tooltip-placement";
import { pinTooltipLayer } from "../web";
import { unselectable } from "./selection";
import { BlockPlacementContext, DetailsShellContext, type BlockEntry } from "../details/contracts";
import { StickyStepContext, StickyStripeContext } from "../details/sticky-step";
import { getBlock, registerBlock, type BlockRegistration } from "../details/block-registry";
import { detailsApi, readDetails, useMarkerPhase } from "../details/details-store";
import { rowPressAction } from "../details/click-model";
import { SelectionTranslationScope } from "../translation/ui";
import { inlineTranslationLoading, inlineTranslationPending, inlineTranslationText, InlineTranslation, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, type InlineTranslationState } from "../translation/inline";
import { useTranslationSettingsState } from "../translation/settings-store";
import { bindSelectionScopeElement, selectionScopeDataSet, SelectionTranslationContext } from "../translation/selection";
import { selectionSurface } from "./selection-actions";
import { selectableTextStyle } from "./selection";
import { surfaceProps } from "./view-props";
import { lineNumberWidth } from "./syntax-highlight";
import type { LineCount, TurnFooterStore } from "../state/turn-footers";
import type { TurnWork, WorkFile, WorkStep } from "../state/turn-work";
import type { WorkVerb } from "../tools/standard-fold";
import { getWorkFilter, setWorkFilter, useWorkFilter, type CallKind, type WorkFilter } from "../state/work-filter-store";
import { selectionColorProps } from "./text-selection";
import { codeSurface } from "./host-font-escape";
import { createLocaleRecord, remotePlural } from "../i18n/overlay";
import { isShellToolName, useToolDescription } from "../tools/tool-descriptions";

type TurnWorkStrings = {
  work: string; read: string; edited: string; ran: string; files: (count: number) => string;
  someFiles: string; view: string; more: (count: number) => string; fewer: string; edits: (count: number) => string;
  steps: (count: number) => string; calls: (count: number) => string;
  failed: (count: number) => string; viewFailed: (count: number) => string; thinking: string;
  /** The opened card's filter groups (`callKinds`). */
  kinds: Record<WorkFilter, string>;
  /** The status line's verb for a call still running, and for the newest finished one. */
  doing: Record<WorkVerb, string>; done: Record<WorkVerb, string>;
};

const EN_WORK: TurnWorkStrings = {
  work: "Work", read: "Read files", edited: "Edited files", ran: "Ran commands",
  files: (count) => `Edited ${count} ${count === 1 ? "file" : "files"}`, someFiles: "Edited files",
  view: "View changes", more: (count) => `Show ${count} more ${count === 1 ? "file" : "files"}`, fewer: "Show fewer files",
  edits: (count) => `Edited ${count} ${count === 1 ? "time" : "times"}`,
  steps: (count) => `${count} ${count === 1 ? "step" : "steps"}`, thinking: "Thinking",
  calls: (count) => `${count} ${count === 1 ? "tool call" : "tool calls"}`,
  failed: (count) => `${count} failed`,
  viewFailed: (count) => `View ${count} failed ${count === 1 ? "call" : "calls"}`,
  kinds: { all: "All", file: "File I/O", command: "Command", search: "Search", fetch: "Web", mcp: "MCP",
    agent: "Agent", catalog: "Providers & models", question: "Questions", other: "Other", failed: "Failed" },
  doing: { command: "Running command", read: "Reading", edit: "Editing", write: "Writing" },
  done: { command: "Ran command", read: "Read", edit: "Edited", write: "Wrote" },
};

const ZH_WORK: TurnWorkStrings = {
  work: "工作过程", read: "读取了文件", edited: "编辑了文件", ran: "运行了命令",
  files: (count) => `已编辑 ${count} 个文件`, someFiles: "已编辑的文件",
  view: "查看变更", more: (count) => `再显示 ${count} 个文件`, fewer: "收起文件",
  edits: (count) => `编辑了 ${count} 次`,
  steps: (count) => `${count} 步`, thinking: "正在思考",
  calls: (count) => `${count} 次工具调用`,
  failed: (count) => `${count} 次失败`,
  viewFailed: (count) => `查看 ${count} 次失败调用`,
  kinds: { all: "全部", file: "文件读写", command: "命令", search: "搜索", fetch: "网页读取", mcp: "MCP",
    agent: "Agent 操作", catalog: "提供商与模型", question: "提问", other: "其他", failed: "失败" },
  doing: { command: "正在运行命令", read: "正在读取", edit: "正在编辑", write: "正在写入" },
  done: { command: "运行了命令", read: "读取了", edit: "编辑了", write: "写入了" },
};

const STRINGS: Readonly<Record<SettingsLanguage, TurnWorkStrings>> = createLocaleRecord("turnWork", EN_WORK, ZH_WORK, (locale) => ({
  files: (count) => remotePlural(locale, "turnWork.files", count, EN_WORK.files(count)),
  more: (count) => remotePlural(locale, "turnWork.more", count, EN_WORK.more(count)),
  edits: (count) => remotePlural(locale, "turnWork.edits", count, EN_WORK.edits(count)),
  steps: (count) => remotePlural(locale, "turnWork.steps", count, EN_WORK.steps(count)),
  calls: (count) => remotePlural(locale, "turnWork.calls", count, EN_WORK.calls(count)),
  failed: (count) => remotePlural(locale, "turnWork.failed", count, EN_WORK.failed(count)),
  viewFailed: (count) => remotePlural(locale, "turnWork.viewFailed", count, EN_WORK.viewFailed(count)),
}));

const CALL_KINDS: readonly CallKind[] = ["failed", "file", "command", "search", "fetch", "agent", "catalog", "question", "mcp", "other"];

// Only match complete, simple commands. The display splitter can omit later lines.
const FILE_ARGUMENT = String.raw`(?:[\w./~][\w./~+-]*|'[\w./~][\w ./~+-]*'|"[\w./~][\w ./~+-]*")`;
const FILE_READ_COMMAND = new RegExp(
  String.raw`^(?:cat|ls|nl|wc|(?:head|tail)(?:[ \t]+-n[ \t]+\d+)?|sed[ \t]+-n[ \t]+'\d+(?:,\d+)?p')(?:[ \t]+${FILE_ARGUMENT})+$`,
);

/** One call's kind. A rejection stays under the requested operation. */
export function callKind(item: ToolCallTimelineItem): CallKind {
  if (item.status === "canceled") return "failed";
  const view = viewOf(item);
  const shell = view.tool === "bash" || view.tool === "shell" || view.tool === "git";
  const rejected = view.rejected || view.error === REJECTED_TEXT;
  if (!rejected && (item.status === "failed" || view.status === "failed" ||
    (item.status === "completed" && shell && view.exitCode != null && view.exitCode !== 0))) return "failed";
  // A question to the user, whatever tool asked it, even one recorded as text only.
  if (readUserQuestions(view) || isQuestionTool(item.name)) return "question";
  if (item.name.toLowerCase() === "apply_patch") return "file";
  if (view.agentStatus) return "agent";
  switch (view.tool) {
    case "read": case "edit": case "write": return "file";
    case "bash": case "shell":
      return view.command && FILE_READ_COMMAND.test(view.command.trim()) ? "file" : "command";
    case "git": return "command";
    case "search": case "ast_grep": case "lsp": return "search";
    case "fetch": return "fetch";
    case "mcp": return "mcp";
    case "sub_agent": return "agent";
    case "paseo": return view.paseo?.catalog ? "catalog" : "agent";
    case "activity": return view.activity?.workKind ?? "other";
    default: return "other";
  }
}

/** Every call of the turn counted by kind, kinds with no calls left out. */
export function callKinds(calls: readonly ToolCallTimelineItem[]): Array<{ kind: CallKind; count: number }> {
  return countKinds(calls.map(callKind));
}

/**
 * The work details panel's filter key: the turn's first call, which the
 * running card and its settled card share, so a choice survives the settle.
 */
export function workFilterKey(agentId: string, work: Pick<TurnWork, "key" | "calls">): string {
  return `${agentId}:work-filter:${work.calls[0]?.callId ?? work.key}`;
}

/** A folded call as its own row would read it, a question's structured form included. */
function viewOf(item: ToolCallTimelineItem, description?: string): ToolCallView {
  return classifyTool({ name: item.name, mcp: mcpIdentity(item), status: item.status, detail: item.detail as unknown as Record<string, unknown>,
    callId: item.callId, error: toolErrorText(item.error), questionData: timelineQuestionData(item),
    ...(description ? { description } : {}) });
}

/**
 * The file card's open/closed key. A running turn's card is keyed `live` and
 * its settled card by the reply, so the key is the turn's first folded edit,
 * which both share: opening the card while the turn runs keeps it open after.
 */
export function workFilesKey(agentId: string, work: Pick<TurnWork, "files">): string {
  return `${agentId}:work-files:${work.files[0]?.callIds[0] ?? ""}`;
}

/** Paths an opened file card lists before "show more". */
export const FILE_ROWS_CLOSED = 3;

/** One call's added and removed lines, as its own row would count them. */
export function measureLineCount(item: ToolCallTimelineItem): LineCount | null {
  const view = viewOf(item);
  if (view.tool === "edit") {
    if (!view.diff) return null;
    return { ...countDiff(view.diff, !view.diffFromText), viewable: true };
  }
  if (view.tool === "write") {
    if (view.code === undefined) return null;
    return { added: countLines(view.code), removed: 0, viewable: Boolean(view.code) };
  }
  return null;
}

/** The kinds of folded work, in the card's order: reads, then edits and writes, then commands. */
export function workVerbs(steps: readonly WorkStep[]): Array<"read" | "edited" | "ran"> {
  const verbs: Array<"read" | "edited" | "ran"> = [];
  if (steps.some((step) => step.verb === "read")) verbs.push("read");
  if (steps.some((step) => step.verb === "edit" || step.verb === "write")) verbs.push("edited");
  if (steps.some((step) => step.verb === "command")) verbs.push("ran");
  return verbs;
}

function firstLine(text: string | null): string | null {
  if (!text) return null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim().replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "");
    if (trimmed) return trimmed;
  }
  return null;
}

interface CardProps {
  agentId: string;
  /** The anchor row's timestamp: steps and diffs open in the details panel at this place. */
  at: number;
  work: TurnWork;
  store: TurnFooterStore;
  tokens: ExtendedThemeTokens;
  compact: boolean;
  /**
   * The reply footer below is a single line of metadata over Paseo 0.17.5's
   * own turn footer: its 8pt top margin alone separates the two.
   */
  flushBottom?: boolean;
}

export const TurnWorkCard = memo(function TurnWorkCard({ agentId, at, work, store, tokens, compact, flushBottom = false }: CardProps) {
  const { language } = useEnhancerPreferences();
  const text = STRINGS[resolveLanguage(language)] ?? STRINGS.en;
  const registration = useRef<{ id: string; liveKey: string; handle: BlockRegistration } | null>(null);
  const [pillHovered, setPillHovered] = useState(false);
  // A settled turn names the card, then says how many steps folded into it and how many tools it called.
  const counts = !work.running && work.complete
    ? work.steps.length
      ? ` \u00b7 ${text.steps(work.steps.length)} \u00b7 ${text.calls(work.toolCalls)}`
      : work.toolCalls ? ` \u00b7 ${text.calls(work.toolCalls)}` : ""
    : work.running && work.steps.length ? ` \u00b7 ${text.steps(work.steps.length)}` : "";
  const label = text.work + counts;
  const styles = useCardStyles(tokens);
  const summaryParts = [...workVerbs(work.steps).map((verb) => text[verb]),
    ...(work.failedCalls > 0 ? [text.failed(work.failedCalls)] : [])];
  const summary = summaryParts.join(" · ");
  const panelTitle = summary ? `${label} · ${summary}` : label;
  // The running card redraws with each live update; the turn's first thought rarely changes.
  const intent = useMemo(() => firstLine(work.intent), [work.intent]);
  const entry = useMemo<BlockEntry>(() => ({
    id: `${agentId}:work:${work.key}:steps`, agentId, at, kind: "tool", seq: 0,
    mounted: true, navigable: false, hasBody: true, title: panelTitle, titleMono: false,
    subtitle: [], icon: "Hammer", readsImage: false, dismissOnOutside: true, reserveTimeline: true,
    render: () => <WorkDetails agentId={agentId} at={at} workKey={work.key} calls={work.calls} intent={intent} text={text} tokens={tokens} compact={compact} />,
    copies: () => [],
  }), [agentId, at, compact, intent, panelTitle, text, tokens, work.calls, work.key]);
  const phase = useMarkerPhase(agentId, entry.id);
  // A step list open in the details panel stays attached to the card drawn
  // under the next row: it registers before the previous card releases. The
  // same card under a new id (the running card settling, `live` → the reply's
  // key) takes the open panel along: it registers the new id and opens it in
  // the old one's place, so the panel keeps following the card.
  // A card settling in a row that did not draw the running card (the footer did, or the running card
  // left before the reply arrived) takes over the running card's open steps by the turn's key.
  // Only the same turn's card does: a row whose card goes on to another turn's leaves the panel with the
  // turn it was opened from.
  useLayoutEffect(() => {
    const held = registration.current;
    if (held?.id === entry.id) return;
    const openId = readDetails(agentId).openId;
    const carry = held !== null ? openId === held.id && held.liveKey === work.liveKey
      : work.key !== work.liveKey && openId === `${agentId}:work:${work.liveKey}:steps`;
    registration.current = carry || getBlock(agentId, entry.id)
      ? { id: entry.id, liveKey: work.liveKey, handle: registerBlock(entry) } : null;
    if (carry) detailsApi.open(agentId, entry.id, { independent: true, navigable: false });
    held?.handle.release();
  }, [agentId, entry.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { registration.current?.handle.update(entry); }, [entry]);
  useEffect(() => () => { registration.current?.handle.release(); registration.current = null; }, []);
  // A tap as on any details row (`click-model.ts`): open, or close the current
  // one where the panel leaves the row in reach; the phone drawer stays. The
  // title has no body to expand in place, so a pointer acts as a tap.
  const filterKey = workFilterKey(agentId, work);
  const ensureRegistered = () => {
    if (registration.current) registration.current.handle.update(entry);
    else registration.current = { id: entry.id, liveKey: work.liveKey, handle: registerBlock(entry) };
  };
  const toggleSteps = () => {
    const details = readDetails(agentId);
    const action = rowPressAction({ pointer: false, hasBody: true, readsImage: false,
      isCurrent: details.openId === entry.id, form: details.openId ? details.form : null });
    if (action === "close") { detailsApi.close(agentId); return; }
    if (action !== "details") return;
    ensureRegistered();
    detailsApi.open(agentId, entry.id, { independent: true, navigable: false });
  };
  const openFailedSteps = () => {
    const details = readDetails(agentId);
    const isCurrent = details.openId === entry.id;
    const currentFilter = getWorkFilter(filterKey);
    if (isCurrent && currentFilter === "failed") {
      const action = rowPressAction({ pointer: false, hasBody: true, readsImage: false,
        isCurrent: true, form: details.form });
      if (action === "close") detailsApi.close(agentId);
      return;
    }
    setWorkFilter(filterKey, "failed");
    if (!isCurrent) {
      ensureRegistered();
      detailsApi.open(agentId, entry.id, { independent: true, navigable: false });
    }
  };
  const showTitleRow = work.steps.length > 0 || work.failedCalls > 0;
  return (
    <View style={flushBottom ? [styles.card, styles.flushBottom] : styles.card}>
      {showTitleRow ? (
        <BlockPlacementContext.Provider value={null}>
          {/* Above the file card, which a native pointer's tooltip opens over. */}
          <View style={[timelineCardSurface(tokens), styles.titleLayer]}>
            <DisclosureHeader card expanded={false} onToggle={toggleSteps}
              detailsMarker={{ agentId, id: entry.id, selected: phase === "on" }}
              tokens={tokens} compact={compact} icon={<RowIcon name="Hammer" />} verb={text.work} verbSuffix={counts} keepVerb
              metaTrail={work.failedCalls > 0 ? (
                <FailedCallsPill count={work.failedCalls} tooltipLabel={text.failed(work.failedCalls)}
                  accessibilityLabel={text.viewFailed(work.failedCalls)} onPress={openFailedSteps}
                  onHoverChange={setPillHovered} tokens={tokens} compact={compact} />
              ) : undefined}
              hoverTip={work.calls.length && !pillHovered ? () => kindTip(work.calls, text, tokens) : undefined} />
          </View>
        </BlockPlacementContext.Provider>
      ) : null}
      {work.files.length ? <FileCard agentId={agentId} at={at} work={work} store={store} text={text} tokens={tokens} compact={compact} /> : null}
      {/* Last, and always one line while the turn runs: the card sits above the list's bottom edge, so a
          line that came and went with each command moved the whole conversation up and back down. */}
      {work.running ? <ActivityLine agentId={agentId} work={work} text={text} tokens={tokens} /> : null}
    </View>
  );
});

const FAILED_PILL_ICON = 12;

function failedBadgeInk(tokens: ExtendedThemeTokens): string {
  return mix(tokens.danger, tokens.foreground, tokens.isDark ? 0.22 : 0.15);
}

const FAILED_PILL_TIP_SLOT = 200;

const FailedCallsPill = memo(function FailedCallsPill({ count, tooltipLabel, accessibilityLabel, onPress, onHoverChange, tokens, compact }: {
  count: number; tooltipLabel: string; accessibilityLabel: string; onPress(): void;
  onHoverChange(hovered: boolean): void; tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const styles = useCardStyles(tokens);
  const anchorRef = useRef<View>(null);
  const tipRef = useRef<View>(null);
  const { hovered, hoverProps } = useHover(Platform.OS === "web" ? anchorRef : undefined);
  const { hover: canHover, touch } = useInputCapabilities(compact);
  const [tipOpen, setTipOpen] = useState(false);
  const [side, setSide] = useState<TooltipPlacement>("above");
  useEffect(() => {
    onHoverChange(hovered);
  }, [hovered, onHoverChange]);
  useEffect(() => () => onHoverChange(false), [onHoverChange]);
  useEffect(() => {
    if (!canHover || !hovered) {
      setTipOpen(false);
      return;
    }
    const timer = setTimeout(() => {
      setSide(placeTooltipNear(anchorRef.current, Platform.OS, KIND_TIP_LINE + 10 + space.xs));
      setTipOpen(true);
    }, TOOLBAR_TOOLTIP_MS);
    return () => clearTimeout(timer);
  }, [canHover, hovered]);
  useLayoutEffect(() => {
    if (!tipOpen || Platform.OS !== "web") return;
    return pinTooltipLayer?.(tipRef.current, anchorRef.current);
  }, [tipOpen]);
  useEffect(() => {
    if (!tipOpen || side !== "below" || Platform.OS !== "web") return;
    return liftStackingRow(anchorRef.current as unknown as DomBox | null);
  }, [tipOpen, side]);
  const slop = touch ? 10 : 4;
  const ink = failedBadgeInk(tokens);
  return (
    <View ref={anchorRef} collapsable={false} style={[styles.failedPillAnchor, tipOpen && styles.failedPillRaised]}>
      <Pressable testID="work-failed-pill" accessibilityRole="button" accessibilityLabel={accessibilityLabel}
        hitSlop={{ top: slop, bottom: slop, left: 6, right: 6 }}
        onPress={(event) => { event.stopPropagation(); setTipOpen(false); onPress(); }}
        {...(Platform.OS === "web" ? null : hoverProps)}
        style={({ pressed }) => [styles.failedPill,
          (hovered || pressed) && { backgroundColor: mix(tokens.v2.surfaceCode, tokens.danger, pressed ? (tokens.isDark ? 0.2 : 0.16) : (tokens.isDark ? 0.14 : 0.1)) }]}>
        <RowIcon name="X" size={FAILED_PILL_ICON} color={ink} />
        <Text selectable={false} numberOfLines={1} style={styles.failedPillLabel}>{count}</Text>
      </Pressable>
      {tipOpen ? (
        <View ref={tipRef} collapsable={false} pointerEvents="none" aria-hidden testID="work-failed-tip"
          style={[styles.failedPillTipSlot, side === "above" ? styles.failedPillTipAbove : styles.failedPillTipBelow]}>
          <TooltipBubble tokens={tokens}>
            <Text selectable={false} numberOfLines={1} style={styles.failedPillTipText}>{tooltipLabel}</Text>
          </TooltipBubble>
        </View>
      ) : null}
    </View>
  );
});

/** A tooltip row's height, as the toolbar's names: one line of `UI_SCALE.base`. */
const KIND_TIP_LINE = 18;

/**
 * The card's tooltip: its tool calls by kind, in the details panel's filter
 * order and with the same counts, so the title's total breaks down without
 * opening the panel.
 */
function kindTip(calls: readonly ToolCallTimelineItem[], text: typeof STRINGS.en, tokens: ExtendedThemeTokens): HoverTipContent {
  const kinds = callKinds(calls);
  const line = { fontSize: UI_SCALE.base, lineHeight: KIND_TIP_LINE, fontFamily: tokens.fontUi, ...unselectable };
  return {
    // The bubble's padding and border around one line.
    room: KIND_TIP_LINE + 10,
    content: <View testID="work-kind-tip" style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
      {kinds.map(({ kind, count }, index) => (
        <React.Fragment key={kind}>
          {index > 0 ? <Text selectable={false} style={[line, { color: tokens.foregroundMuted }]}>{"\u00b7"}</Text> : null}
          <Text selectable={false} numberOfLines={1} style={[line, { color: tokens.foreground }]}>
            {text.kinds[kind]}{" "}
            <Text style={{ color: tokens.foregroundMuted, fontVariant: ["tabular-nums"] }}>{count}</Text>
          </Text>
        </React.Fragment>
      ))}
    </View>,
  };
}

/**
 * What the running turn is doing: the call still running, else a thought,
 * else the newest finished step, dimmed. The verb and its target change in
 * place; the line itself stays.
 */
function ActivityLine({ agentId, work, text, tokens }: {
  agentId: string; work: TurnWork; text: (typeof STRINGS)["en"]; tokens: ExtendedThemeTokens;
}) {
  const styles = useCardStyles(tokens);
  // A running or newest shell command is named by its description when the
  // session file has one. One hook follows the call across the settle.
  const currentItem = work.current ? work.calls.find((call) => call.callId === work.current!.callId) : undefined;
  const currentShell = work.current?.verb === "command" && (currentItem ? isShellToolName(currentItem.name) : true);
  const latestShell = work.latest?.verb === "command" && isShellToolName(work.latest.item.name);
  const currentCallId = currentShell ? work.current!.callId : undefined;
  const latestCallId = !work.current && !work.thinking && latestShell ? work.latest!.callId : undefined;
  const description = useToolDescription(agentId, currentCallId ?? latestCallId, { live: Boolean(currentCallId) });
  const latestTarget = work.latest ? activityTarget(work.latest) : null;
  const { verb, target, live } = work.current
    ? { verb: text.doing[work.current.verb], target: currentCallId ? description ?? work.current.target : work.current.target, live: true }
    : work.thinking ? { verb: text.thinking, target: null, live: true }
    : work.latest ? { verb: text.done[work.latest.verb], target: latestCallId ? description ?? latestTarget : latestTarget, live: false }
    : { verb: text.thinking, target: null, live: true };
  return (
    <View style={styles.current} accessibilityLabel={target ? `${verb} ${target}` : verb}>
      <View style={styles.slot}>{live ? <RunningDot color={tokens.accent} /> : null}</View>
      <Text style={live ? styles.verb : styles.verbDone} numberOfLines={1}>{verb}</Text>
      {/* A code surface, as the file paths: the host's UI font rule would replace the monospace family on web. */}
      {target ? <Text {...(codeSurface as object)} style={live ? styles.command : styles.commandDone} numberOfLines={1}>{target}</Text> : null}
    </View>
  );
}

/** A finished step's command or path, as the status line names it. */
function activityTarget(step: WorkStep): string | null {
  if (step.verb === "command") return step.item.detail.type === "shell" ? step.item.detail.command ?? null : null;
  return step.filePath ?? null;
}

/**
 * Every call of the turn under a filter bar that stays atop the panel: 全部
 * and each kind the calls fall in, with its count, adding up to the card's
 * tool calls. A kind narrows the list below to its calls, numbered from 1.
 *
 * The bar and the list each read the chosen group themselves, so a switch
 * redraws neither the intent nor the body around them.
 */
function WorkDetails({ agentId, at, workKey, calls, intent, text, tokens, compact }: {
  agentId: string; at: number; workKey: string; calls: readonly ToolCallTimelineItem[]; intent: string | null; text: typeof STRINGS.en;
  tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const shell = useContext(DetailsShellContext);
  const desktopSide = Platform.OS === "web" && shell?.form === "side" && shell.pointer;
  const filterKey = workFilterKey(agentId, { key: workKey, calls });
  const callKindList = useMemo(() => calls.map(callKind), [calls]);
  const kinds = useMemo(() => countKinds(callKindList), [callKindList]);
  // Whether steps have scrolled up under the bar; only the bar redraws when it flips.
  const [under] = useState(createFlag);
  const scrollToTop = useRef<(() => void) | null>(null);
  return <>
    <HoverPreviewHeader tokens={tokens} detailsInsets={desktopSide ? WORK_CHROME_INSETS : undefined} />
    {calls.length ? <FilterBar filterKey={filterKey} kinds={kinds} total={calls.length} text={text} tokens={tokens} compact={compact}
      desktopSide={desktopSide} under={under} scrollToTop={scrollToTop} /> : null}
    <HoverPreviewBody fullBleed rightInset={WORK_DETAILS_SCROLLBAR_INSET} stickySteps onScrolledChange={under.set} scrollToTopRef={scrollToTop}>
      {intent ? <WorkIntent agentId={agentId} text={intent} tokens={tokens} compact={compact} desktopSide={desktopSide} /> : null}
      <WorkSteps agentId={agentId} at={at} calls={calls} callKinds={callKindList} kinds={kinds} filterKey={filterKey}
        tokens={tokens} compact={compact} desktopSide={desktopSide} />
    </HoverPreviewBody>
  </>;
}

/** The rule under the bar: 0.5 pt. Chrome draws a border under 1 CSS px a whole pixel, so the web insets a shadow. */
const BAR_RULE = 0.5;

function countKinds(list: readonly CallKind[]): Array<{ kind: CallKind; count: number }> {
  const counts = new Map<CallKind, number>();
  for (const kind of list) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return CALL_KINDS.filter((kind) => counts.has(kind)).map((kind) => ({ kind, count: counts.get(kind)! }));
}

/** The chosen group, or 全部 when no call is of that kind (any more: a running call may fail). */
function useShownFilter(filterKey: string, kinds: ReadonlyArray<{ kind: CallKind }>): [WorkFilter, (filter: WorkFilter) => void] {
  const [chosen, choose] = useWorkFilter(filterKey);
  return [kinds.some(({ kind }) => kind === chosen) ? chosen : "all", choose];
}

const FilterBar = memo(function FilterBar({ filterKey, kinds, total, text, tokens, compact, desktopSide, under, scrollToTop }: {
  filterKey: string; kinds: ReadonlyArray<{ kind: CallKind; count: number }>; total: number; text: typeof STRINGS.en;
  tokens: ExtendedThemeTokens; compact: boolean; desktopSide: boolean; under: Flag;
  scrollToTop: React.RefObject<(() => void) | null>;
}) {
  const styles = useCardStyles(tokens);
  const drawer = useContext(DetailsShellContext)?.form === "drawer";
  const [filter, choose] = useShownFilter(filterKey, kinds);
  const groups = useMemo(() => [{ kind: "all" as const, count: total }, ...kinds], [kinds, total]);
  const covering = useSyncExternalStore(under.subscribe, under.get);
  const rule = tokens.v2.borderSubtle;
  const shadow = covering ? scrollEdgeShadow(tokens.isDark) : null;
  // Raised over the body, so its edge falls across the steps that scroll under it.
  const edge = tokens.platform === "web"
    ? { boxShadow: [`inset 0 -${BAR_RULE}px 0 0 ${rule}`, ...(shadow ? [shadow] : [])].join(", ") }
    : { borderBottomWidth: BAR_RULE, borderBottomColor: rule, ...(shadow ? { boxShadow: shadow } : null) };
  // One line that scrolls sideways when the groups outgrow the panel, rather than wrapping onto a second.
  return (
    <View testID="work-filter-edge" style={[styles.filterEdge, edge as ViewStyle]}>
      <ScrollView testID="work-filter" accessibilityRole="tablist" horizontal showsHorizontalScrollIndicator={false}
        style={styles.filterScroll} contentContainerStyle={[styles.filterBar, desktopSide && styles.filterSideInset, drawer && stepStyles.drawerInset]}>
        {groups.map(({ kind, count }) => (
          <FilterChip key={kind} label={`${text.kinds[kind]} ${count}`} kind={kind} selected={filter === kind}
            onPress={(next) => { if (next === filter) return; scrollToTop.current?.(); choose(next); }} tokens={tokens} compact={compact} />
        ))}
      </ScrollView>
    </View>
  );
});

const FilterChip = memo(function FilterChip({ label, kind, selected, onPress, tokens, compact }: {
  label: string; kind: WorkFilter; selected: boolean; onPress(kind: WorkFilter): void; tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const styles = useCardStyles(tokens);
  const { hovered, hoverProps } = useHover();
  // As the task details' tabs: a pill, filled when chosen, outlined when not; hover and press deepen either.
  const fill = (pressed: boolean) => !(hovered || pressed) ? undefined
    : selected ? mix(tokens.v2.surface2, tokens.foreground, pressed ? 0.08 : 0.05)
    : withAlpha(tokens.foreground, pressed ? 0.08 : 0.05);
  return (
    <Pressable testID={`work-filter:${kind}`} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected} onPress={() => onPress(kind)} {...hoverProps}
      style={({ pressed }) => [styles.chip, kind === "failed" && styles.chipFailed,
        selected && (kind === "failed" ? styles.chipFailedSelected : styles.chipSelected),
        (hovered || pressed) && { backgroundColor: kind === "failed"
          ? mix(selected ? mix(tokens.v2.surface2, tokens.danger, tokens.isDark ? 0.14 : 0.11) : tokens.surface0, tokens.danger, pressed ? 0.14 : 0.08)
          : fill(pressed) }]}>
      <Text selectable={false} style={[styles.chipLabel, !compact && styles.chipLabelDesktop,
        selected && { color: tokens.foreground }, kind === "failed" && styles.chipFailedLabel]}>{label}</Text>
    </Pressable>
  );
});

// The intent's right gutter, which the translate button sits in, as beside a reply's block.
const INTENT_TRANSLATE_GUTTER = 32;
/**
 * Off the web the translate slot is wider than the 14 icon it centres. The slot
 * is placed so the icon, not the slot, ends on the intent text's right edge,
 * which the details body already pulls in by its scrollbar inset; the text
 * leaves the icon and 8 beside it.
 */
const INTENT_TRANSLATE_ICON_INSET = (INTENT_TRANSLATE_GUTTER - TOOLBAR_METRICS.icon) / 2;
const INTENT_WEB_TRANSLATE_SIZE = 24;
const WORK_DETAILS_SCROLLBAR_INSET = space.xs;
const INTENT_TRANSLATE_ROOM = TOOLBAR_METRICS.icon + space.sm - WORK_DETAILS_SCROLLBAR_INSET;
const WORK_SIDE_INSET = space.lg;
const WORK_CHROME_INSETS = { left: WORK_SIDE_INSET, right: sheetIconRowInset(HEADER_BUTTONS.pointer) };
const WORK_SIDE_CELL_INSETS = { left: WORK_SIDE_INSET, right: WORK_SIDE_INSET - WORK_DETAILS_SCROLLBAR_INSET };

/**
 * The turn's first thought atop the opened steps, translatable in place as a
 * reply's block is: a Translate button in its right gutter, centred on the
 * first line, shown on hover (always on touch, and while translating); the text dims while it translates and a wait or failure shows above.
 * Selectable, and on web a selection surface scoped as the turn's
 * reasoning, so the selection bar offers Copy and Translate too.
 */
const WorkIntent = memo(function WorkIntent({ agentId, text, tokens, compact, desktopSide }: {
  agentId: string; text: string; tokens: ExtendedThemeTokens; compact: boolean; desktopSide: boolean;
}) {
  return <InlineTranslation agentId={agentId} kind="reasoning" text={text} streaming={false}>
    {(inline) => <IntentBlock agentId={agentId} text={text} inline={inline} tokens={tokens} compact={compact} desktopSide={desktopSide} />}
  </InlineTranslation>;
});

function IntentBlock({ agentId, text, inline, tokens, compact, desktopSide }: {
  agentId: string; text: string; inline: InlineTranslationState; tokens: ExtendedThemeTokens; compact: boolean; desktopSide: boolean;
}) {
  const styles = useCardStyles(tokens);
  const { hovered, hoverProps } = useHover();
  const input = useInputCapabilities(compact);
  // On the phone drawer the intent starts on the sheet's content line, as the steps do.
  const inset = useContext(DetailsShellContext)?.form === "drawer" ? SHEET_EDGE : space.md;
  const settings = useTranslationSettingsState();
  const enabled = settings.status !== "ready" || settings.values.enabled;
  const shown = inlineTranslationText(inline) ?? text;
  const loading = inlineTranslationLoading(inline);
  const pending = inlineTranslationPending(inline);
  const { visible, focusProps } = useTimelineActionVisibility(hovered || input.touch || loading);
  const web = Platform.OS === "web";
  const line = tokens.typography.block.label.lineHeight;
  // The slot is placed in the text's own box, so a notice above does not move it.
  const top = space.xs / 2 + line / 2 - INTENT_TRANSLATE_GUTTER / 2;
  const statusStyle = { opacity: visible ? 1 : 0 };
  const translate = enabled ? <View testID="work-intent-translation-slot" {...focusProps} pointerEvents={visible ? "auto" : "none"}
    style={[web ? [styles.intentWebTranslate, { marginTop: (line - INTENT_WEB_TRANSLATE_SIZE) / 2 }]
      : { position: "absolute", right: inset - WORK_DETAILS_SCROLLBAR_INSET - INTENT_TRANSLATE_ICON_INSET, top }, statusStyle]}>
    <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="work-intent-translate" timeline
      size={web ? INTENT_WEB_TRANSLATE_SIZE : INTENT_TRANSLATE_GUTTER} />
  </View> : null;
  const paragraph = <SelectionTranslationScope agentId={agentId} kind="reasoning" streaming={false}>
    <IntentText text={shown} style={[styles.intent, web ? styles.intentWebText : { paddingHorizontal: inset }, pending && { opacity: 0.55 }]} />
  </SelectionTranslationScope>;
  return <View testID="work-intent" style={desktopSide ? styles.intentSidebar : undefined}
    onPointerEnter={hoverProps.onHoverIn} onPointerLeave={hoverProps.onHoverOut}>
    <View style={{ paddingLeft: (web ? WORK_SIDE_INSET : inset) - 6, paddingRight: inset - 6 }}>
      <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} />
    </View>
    {web ? <View testID="work-intent-paragraph" style={[styles.intentWebParagraph, desktopSide && styles.intentSidebarCard]}>{translate}{paragraph}</View>
      : <View style={{ position: "relative", paddingRight: enabled ? INTENT_TRANSLATE_ROOM : 0 }}>{paragraph}{translate}</View>}
  </View>;
}

function IntentText({ text, style }: { text: string; style: StyleProp<TextStyle> }) {
  const scope = useContext(SelectionTranslationContext);
  const scopeData = Platform.OS === "web" ? selectionScopeDataSet(scope) : null;
  const bindScope = useCallback((node: Text | null) => {
    if (!node || !scope) return;
    bindSelectionScopeElement(node, scope);
    return () => bindSelectionScopeElement(node, null);
  }, [scope]);
  return <Text ref={scopeData ? bindScope : undefined}
    {...(scopeData ? surfaceProps(selectionSurface, { dataSet: scopeData } as never) : selectionSurface) as object}
    selectable {...selectionColorProps()} style={[style, selectableTextStyle]}>{text}</Text>;
}

/** Each shown step's number in the chosen group, by call ID. */
const StepNumbersContext = createContext<ReadonlyMap<string, number>>(new Map());

/**
 * Mounted only while the steps are open; each command can open its output.
 *
 * A group switch hides the calls outside the group rather than unmounting
 * them: each row is a full tool call (header, path fitting, its disclosure),
 * and remounting a few dozen of them on a phone held the switch for a
 * visible beat. A row mounts the first time it is shown and stays; a switch
 * then changes only which cells show, their stripes and their numbers, none
 * of which redraws a row. The list follows the bar in a deferred render, so
 * the chosen chip lights in the frame of the press even when rows mount.
 */
function WorkSteps({ agentId, at, calls, callKinds: kindList, kinds, filterKey, tokens, compact, desktopSide }: {
  agentId: string; at: number; calls: readonly ToolCallTimelineItem[]; callKinds: readonly CallKind[];
  kinds: ReadonlyArray<{ kind: CallKind }>; filterKey: string; tokens: ExtendedThemeTokens; compact: boolean; desktopSide: boolean;
}) {
  const drawer = useContext(DetailsShellContext)?.form === "drawer";
  const [chosen] = useShownFilter(filterKey, kinds);
  const filter = useDeferredValue(chosen);
  const visible = (index: number) => filter === "all" || kindList[index] === filter;
  // Rows already drawn once stay mounted, hidden while outside the group.
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(() => new Set(calls.filter((_, index) => visible(index)).map((item) => item.callId)));
  const missing = calls.filter((item, index) => visible(index) && !drawn.has(item.callId));
  const mounted = missing.length ? new Set([...drawn, ...missing.map((item) => item.callId)]) : drawn;
  if (mounted !== drawn) setDrawn(mounted);
  const numbers = useMemo(() => {
    const map = new Map<string, number>();
    calls.forEach((item, index) => { if (filter === "all" || kindList[index] === filter) map.set(item.callId, map.size + 1); });
    return map;
  }, [calls, kindList, filter]);
  // A group switch keeps the list as tall as it was, so a drawer fitted to its
  // content does not jump; a text size or wrap change measures again.
  const [measured, setMeasured] = useState(0);
  const zoom = useContext(TextZoomContext);
  const wrapOn = useContext(PreviewActionsContext)?.wrap?.on;
  const layoutKey = `${typeof zoom === "number" ? zoom : zoom.scale}:${wrapOn}`;
  const [floor, setFloor] = useState({ filter, layoutKey, height: 0 });
  if (floor.layoutKey !== layoutKey) setFloor({ filter, layoutKey, height: 0 });
  else if (floor.filter !== filter) setFloor({ filter, layoutKey, height: measured });
  const onListLayout = useCallback((event: LayoutChangeEvent) => setMeasured(event.nativeEvent.layout.height), []);
  const pathContext = useAgentPathContext(agentId);
  const placement = useMemo(() => ({ agentId, at, kind: "tool" as const }), [agentId, at]);
  const stripe = tokens.row.stripe;
  let shownIndex = 0;
  return (
    <PathContext.Provider value={pathContext}>
      <BlockPlacementContext.Provider value={placement}>
        <StepNumbersContext.Provider value={numbers}>
          <View testID="work-step-list" onLayout={onListLayout} style={floor.height ? { minHeight: floor.height } : undefined}>
            {calls.map((item, index) => {
              if (!mounted.has(item.callId)) return null;
              const shown = visible(index);
              const striped = shown && shownIndex++ % 2 === 1;
              return <View key={item.callId} testID="work-step-cell"
                style={[desktopSide ? stepStyles.sideCell : stepStyles.cell, drawer && stepStyles.drawerInset,
                  striped && { backgroundColor: stripe }, !shown && stepStyles.hidden]}>
                {/* An opened step pins its row under the toolbar while its output scrolls past. */}
                <StickyStepContext.Provider value={desktopSide ? SIDE_STICKY_STEP : STICKY_STEP}>
                  <StickyStripeContext.Provider value={striped ? stripe : undefined}>
                    <WorkStepRow agentId={agentId} item={item} total={calls.length} tokens={tokens} compact={compact} />
                  </StickyStripeContext.Provider>
                </StickyStepContext.Provider>
              </View>;
            })}
          </View>
        </StepNumbersContext.Provider>
      </BlockPlacementContext.Provider>
    </PathContext.Provider>
  );
}

/** One constant for every step: the row reads it, so a stripe of its own here would redraw it at each switch. */
const STICKY_STEP = {};
const SIDE_STICKY_STEP = { cellInsets: WORK_SIDE_CELL_INSETS };

const stepStyles = StyleSheet.create({
  cell: { paddingHorizontal: space.md },
  sideCell: { paddingLeft: WORK_SIDE_CELL_INSETS.left, paddingRight: WORK_SIDE_CELL_INSETS.right },
  drawerInset: { paddingHorizontal: SHEET_EDGE },
  hidden: { display: "none" },
});

function StepNumber({ callId, style }: { callId: string; style: StyleProp<TextStyle> }) {
  const number = useContext(StepNumbersContext).get(callId);
  return <Text testID="work-step-number" selectable={false} style={style}>{number ?? ""}</Text>;
}

const WorkStepRow = memo(function WorkStepRow({ agentId, item, total, tokens, compact }: {
  agentId: string; item: ToolCallTimelineItem; total: number; tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const shell = isShellToolName(item.name);
  const description = useToolDescription(shell ? agentId : undefined, shell ? item.callId : undefined, { live: shell && item.status === "running" });
  const view = useMemo(() => viewOf(item, description), [item, description]);
  // Outlives the body's remount: iOS mounts it again at each text size step.
  const [expanded, setExpanded] = useDisclosure(`${agentId}:work:${item.callId}:step`, false);
  // As wide as the whole list's numbers, so the column holds still across a group switch.
  const drawer = useContext(DetailsShellContext)?.form === "drawer";
  const desktopSide = Boolean(useContext(StickyStepContext)?.cellInsets);
  const numberSize = tokens.typography.mono.size - 2;
  const width = drawer ? lineNumberWidth(total, numberSize, 1) : lineNumberWidth(total, tokens.typography.mono.size);
  const leading = useMemo(() => ({ width, content: <StepNumber callId={item.callId} style={{
    color: tokens.syntax.comment, fontFamily: tokens.fontMono, fontSize: numberSize,
    lineHeight: compact ? DISCLOSURE_HEADER.height.compact : DISCLOSURE_HEADER.height.desktop,
    textAlign: desktopSide ? "left" : "right", paddingRight: space.sm, fontVariant: ["tabular-nums"],
  }} /> }), [width, item.callId, tokens, compact, desktopSide, numberSize]);
  return <SelectionTranslationScope agentId={agentId} kind="tool_output" streaming={item.status === "running"}>
    <ToolCallout data={view} previewKey={`${agentId}:work:${item.callId}:preview`} tokens={tokens} compact={compact} leading={leading}
      expanded={expanded} onExpandedChange={setExpanded} />
  </SelectionTranslationScope>;
});

function FileCard({ agentId, at, work, store, text, tokens, compact }: {
  agentId: string; at: number; work: TurnWork; store: TurnFooterStore; text: (typeof STRINGS)["en"];
  tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const styles = useCardStyles(tokens);
  const { blockDetails } = useEnhancerPreferences();
  const [open, setOpen] = useDisclosure(workFilesKey(agentId, work), false);
  const { hover: canHover } = useInputCapabilities(compact);
  const { hovered: headerHovered, hoverProps: headerHoverProps } = useHover();
  const [expanded, setExpanded] = useState(false);
  const [inlinePath, setInlinePath] = useState<string | null>(null);
  // Paths read relative to the workspace, as a tool row's do.
  const pathContext = useAgentPathContext(agentId);
  // A path opens the whole file from here, as a tool row's path does.
  const placement = useMemo(() => ({ agentId, at, kind: "tool" as const }), [agentId, at]);
  const items = useMemo(() => new Map(work.steps.map((step) => [step.callId, step.item])), [work.steps]);
  // Counted only while the header is mounted, once per call (the store keeps them by call ID).
  const counts = useMemo(() => work.files.map((file) => fileCount(file, items, store, work.liveKey)), [work.files, work.liveKey, items, store]);
  const total = work.complete && counts.every((count) => count !== null)
    ? counts.reduce((sum, count) => ({ added: sum.added + count!.added, removed: sum.removed + count!.removed }), { added: 0, removed: 0 })
    : null;
  const shown = expanded ? work.files : work.files.slice(0, FILE_ROWS_CLOSED);
  const extra = work.files.length - FILE_ROWS_CLOSED;
  const registrations = useRef(new Map<string, BlockRegistration>());
  useEffect(() => () => {
    for (const registration of registrations.current.values()) registration.release();
    registrations.current.clear();
  }, []);

  const openFile = useCallback((file: WorkFile) => {
    if (!blockDetails) {
      // The diff opens under the card's list, so 查看变更 on a closed card opens it.
      setOpen(true);
      setInlinePath((current) => current === file.path ? null : file.path);
      return;
    }
    const id = `${agentId}:work:${work.key}:file:${file.path}`;
    const calls = file.callIds.map((callId) => items.get(callId)).filter((item): item is ToolCallTimelineItem => Boolean(item));
    const count = fileCount(file, items, store, work.liveKey);
    const entry: BlockEntry = {
      id, agentId, at, kind: "tool", seq: 0, mounted: true, navigable: false, hasBody: true,
      title: shortenHome(file.path, pathContext.home), titleMono: true, subtitle: count ? [`+${count.added} −${count.removed}`] : [],
      // As the step list: a desktop side panel beside the timeline, not the drawer.
      icon: "Pencil", readsImage: false, dismissOnOutside: true, reserveTimeline: true,
      render: () => <FileChanges agentId={agentId} at={at} calls={calls} tokens={tokens} compact={compact} />,
      copies: () => [],
    };
    // By ID: the card's key changes as it settles, and an update under another ID is ignored.
    const existing = registrations.current.get(id);
    if (existing) existing.update(entry);
    else registrations.current.set(id, registerBlock(entry));
    detailsApi.open(agentId, id, { navigable: false });
  }, [agentId, at, blockDetails, compact, items, pathContext.home, setOpen, store, tokens, work.key]);

  const firstViewable = work.files.find((_, index) => counts[index]?.viewable);
  const inlineFile = inlinePath ? work.files.find((file) => file.path === inlinePath) : undefined;
  return (
    <PathContext.Provider value={pathContext}>
    <BlockPlacementContext.Provider value={placement}>
    <View style={[styles.files, !open && styles.filesClosed]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} testID={`work-files:${agentId}`}
        onPress={() => setOpen(!open)} {...headerHoverProps}
        style={({ pressed }) => [styles.filesHeader, (headerHovered || pressed) && styles.hovered]}>
        {/* As a disclosure row: the pencil turns into the chevron on hover and while open. */}
        <View style={styles.slot}>
          <RowIcon name={open ? "ChevronDown" : canHover && headerHovered ? "ChevronRight" : "Pencil"}
            color={headerHovered ? tokens.foreground : tokens.row.icon} />
        </View>
        <Text style={styles.filesTitle} numberOfLines={1}>{work.complete ? text.files(work.files.length) : text.someFiles}</Text>
        <View style={styles.spacer} />
        {/* At the row's end beside the total, out of the title's way. */}
        {firstViewable ? <ViewChanges label={text.view} onPress={() => openFile(firstViewable)} tokens={tokens} /> : null}
        {/* The total ends where each row's count ends, so the counts read as one column. */}
        {total ? <Stat count={total} tokens={tokens} /> : null}
      </Pressable>
      {open ? (
        <>
          <View style={styles.divider} />
          {shown.map((file) => {
            const count = counts[work.files.indexOf(file)] ?? null;
            const path = formatPath(file.path, pathContext);
            return <FileRow key={file.path} agentId={agentId} file={file} shown={path.displayPath} absolutePath={path.absolutePath}
              count={work.complete ? count : null} editsLabel={text.edits(file.callIds.length)}
              onOpen={count?.viewable ? openFile : undefined} current={inlinePath === file.path} tokens={tokens} />;
          })}
          {extra > 0 ? (
            <MoreToggle expanded={expanded} label={expanded ? text.fewer : text.more(extra)}
              onPress={() => setExpanded((value) => !value)} tokens={tokens} />
          ) : null}
        </>
      ) : null}
      {open && inlineFile && !blockDetails ? <InlineFileChanges agentId={agentId} file={inlineFile} items={items} tokens={tokens} compact={compact} /> : null}
    </View>
    </BlockPlacementContext.Provider>
    </PathContext.Provider>
  );
}

function fileCount(file: WorkFile, items: ReadonlyMap<string, ToolCallTimelineItem>, store: TurnFooterStore, turn: string): LineCount | null {
  let added = 0;
  let removed = 0;
  let viewable = false;
  for (const callId of file.callIds) {
    const item = items.get(callId);
    const count = item ? store.lineCount(callId, item, measureLineCount, turn) : null;
    if (!count) return null;
    added += count.added;
    removed += count.removed;
    viewable ||= count.viewable;
  }
  return { added, removed, viewable };
}

function ViewChanges({ label, onPress, tokens }: { label: string; onPress(): void; tokens: ExtendedThemeTokens }) {
  return <ToolbarButton timelineAction icon="Diff" label={label} onPress={onPress} tokens={tokens} />;
}

function MoreToggle({ expanded, label, onPress, tokens }: {
  expanded: boolean; label: string; onPress(): void; tokens: ExtendedThemeTokens;
}) {
  const styles = useCardStyles(tokens);
  const { hovered, hoverProps } = useHover();
  const color = hovered ? tokens.foreground : tokens.foregroundMuted;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onPress} {...hoverProps}
      style={({ pressed }) => [styles.more, (hovered || pressed) && styles.hovered]}>
      <View style={styles.slot}><RowIcon name={expanded ? "ChevronUp" : "ChevronDown"} color={color} /></View>
      <Text style={[styles.moreLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * One edited file: the path opens the whole file as it is now, the count opens
 * the turn's changes to it. A file that cannot show as text (no workspace
 * path, too large, binary, gone) opens its changes from the path as well.
 */
function FileRow({ agentId, file, shown, absolutePath, count, editsLabel, onOpen, current, tokens }: {
  agentId: string; file: WorkFile; shown: string; absolutePath: string; count: LineCount | null; editsLabel: string;
  onOpen?: (file: WorkFile) => void; current: boolean; tokens: ExtendedThemeTokens;
}) {
  const styles = useCardStyles(tokens);
  const { hovered: pathHovered, hoverProps: pathHoverProps } = useHover();
  const { hovered: countHovered, hoverProps: countHoverProps } = useHover();
  const preview = useFilePreview({ tokens }, absolutePath);
  const changes = onOpen ? () => onOpen(file) : undefined;
  const whole = preview ? () => { if (!preview(absolutePath, changes, changes)) changes?.(); } : changes;
  const path = (
    // Marked as a code surface so the host's UI font rule leaves the monospace family alone on web.
    <Text {...(codeSurface as object)} style={[styles.path, (current || pathHovered) && { color: tokens.foreground }]}
      numberOfLines={1} ellipsizeMode="middle">{shown}</Text>
  );
  const stat = count ? <Stat count={count} tokens={tokens} /> : null;
  return (
    // The path lights the row; the count is its own button, a chip as the header's View changes button.
    <View style={[styles.fileRow, (pathHovered || current) && styles.hovered]} accessibilityLabel={whole ? undefined : file.path}>
      {whole ? (
        <Pressable accessibilityRole="button" accessibilityLabel={file.path} testID={`work-file:${agentId}:${file.path}`}
          onPress={whole} {...pathHoverProps} style={styles.fileTarget}>{path}</Pressable>
      ) : <View style={styles.fileTarget}>{path}</View>}
      {/* How many of the turn's calls edited or wrote this path. */}
      <View style={styles.editsBadge} accessibilityLabel={editsLabel} testID={`work-file-edits:${agentId}:${file.path}`}>
        <Text style={styles.editsCount}>{file.callIds.length}</Text>
      </View>
      {stat && changes ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${file.path} +${count!.added} −${count!.removed}`}
          testID={`work-file-changes:${agentId}:${file.path}`} onPress={changes} {...countHoverProps}
          style={({ pressed }) => [styles.countTarget, (countHovered || pressed) && { backgroundColor: timelineActionFill(tokens, pressed) }]}>
          <View style={styles.countChip}>{stat}</View>
        </Pressable>
      ) : stat}
    </View>
  );
}

function Stat({ count, tokens }: { count: { added: number; removed: number }; tokens: ExtendedThemeTokens }) {
  const styles = useCardStyles(tokens);
  return (
    <Text style={styles.stat}>
      <Text style={{ color: tokens.row.diffAdd }}>+{count.added}</Text>
      {" "}
      <Text style={{ color: count.removed ? tokens.row.diffDel : tokens.row.meta }}>−{count.removed}</Text>
    </Text>
  );
}

/** The details panel's body for one file: parsed when the panel shows it, released when it closes. */
const FileChanges = memo(function FileChanges({ agentId, at, calls, tokens, compact }: {
  agentId: string; at: number; calls: readonly ToolCallTimelineItem[]; tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const pathContext = useAgentPathContext(agentId);
  const placement = useMemo(() => ({ agentId, at, kind: "tool" as const }), [agentId, at]);
  const views = useMemo(() => calls.map((item) => viewOf(item)), [calls]);
  const resolvePath = useCallback((path: string) => formatPath(path, pathContext).absolutePath, [pathContext]);
  return (
    <PathContext.Provider value={pathContext}>
      <BlockPlacementContext.Provider value={placement}>
        <SelectionTranslationScope agentId={agentId} kind="tool_output" streaming={calls.some((call) => call.status === "running")}>
          <FileEditsPreview calls={views} resolvePath={resolvePath} tokens={tokens} compact={compact} />
        </SelectionTranslationScope>
      </BlockPlacementContext.Provider>
    </PathContext.Provider>
  );
});

/** Block details off: the file's edits open under the card, one file at a time. */
function InlineFileChanges({ agentId, file, items, tokens, compact }: {
  agentId: string; file: WorkFile; items: ReadonlyMap<string, ToolCallTimelineItem>; tokens: ExtendedThemeTokens; compact: boolean;
}) {
  const pathContext = useAgentPathContext(agentId);
  const views = useMemo(() => file.callIds.map((callId) => items.get(callId))
    .filter((item): item is ToolCallTimelineItem => Boolean(item)).map((item) => viewOf(item)), [file, items]);
  return (
    <PathContext.Provider value={pathContext}>
      <BlockPlacementContext.Provider value={null}>
        {views.map((view) => <ToolCallout key={view.callId ?? view.id} data={view} tokens={tokens} compact={compact} defaultExpanded />)}
      </BlockPlacementContext.Provider>
    </PathContext.Provider>
  );
}

const styleCache = new WeakMap<ExtendedThemeTokens, ReturnType<typeof createCardStyles>>();

const EDITS_BADGE = 18;

function useCardStyles(tokens: ExtendedThemeTokens) {
  let styles = styleCache.get(tokens);
  if (!styles) styleCache.set(tokens, styles = createCardStyles(tokens));
  return styles;
}

function createCardStyles(tokens: ExtendedThemeTokens) {
  const block = tokens.typography.block;
  const intentCardPaddingX = space.sm + 2;
  const intentCardPaddingY = space.xs + 2;
  const row = { minHeight: block.rowHeight.desktop, flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm };
  // The card stays inside the reply's column: no hover fill marks the bleed on touch screens, where
  // a bleeding border reads as wider than the reply. A list row bleeds into the card's padding for its own fill.
  const inset = space.sm - 1;
  const listRow = { ...row, minHeight: block.rowHeight.desktop + space.xs, marginHorizontal: -space.xs,
    paddingLeft: DISCLOSURE_HEADER.textColumn + space.xs, paddingRight: space.xs, borderRadius: 6 };
  return StyleSheet.create({
    card: { marginTop: 6, marginBottom: space.sm + 6 },
    flushBottom: { marginBottom: 0 },
    titleLayer: { zIndex: 1 },
    slot: { width: DISCLOSURE_HEADER.iconSlot, marginRight: DISCLOSURE_HEADER.slotTrim, alignItems: "center", justifyContent: "center" },
    intent: { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: block.label.size,
      lineHeight: block.label.lineHeight, paddingVertical: space.xs / 2 },
    // A float only narrows the lines beside the button, even while it is hidden.
    intentWebParagraph: { display: "flow-root", paddingLeft: WORK_SIDE_CELL_INSETS.left,
      paddingRight: WORK_SIDE_CELL_INSETS.right, paddingTop: space.md,
      paddingBottom: space.xs / 2 } as unknown as ViewStyle,
    // Leave half the preview body's gap between the card and the steps.
    intentSidebar: { marginBottom: -space.xs },
    intentSidebarCard: {
      marginLeft: WORK_SIDE_CELL_INSETS.left - space.sm, marginRight: WORK_SIDE_CELL_INSETS.right - space.sm,
      marginTop: space.md - intentCardPaddingY, paddingLeft: intentCardPaddingX, paddingRight: intentCardPaddingX,
      paddingTop: intentCardPaddingY, paddingBottom: intentCardPaddingY,
      backgroundColor: tokens.v2.surface2, borderRadius: tokens.v2.radius.block,
    },
    intentWebTranslate: { float: "right", marginLeft: space.xs } as ViewStyle,
    intentWebText: { paddingVertical: 0 },
    current: { ...row },
    verb: { color: tokens.row.targetActive, fontFamily: tokens.fontUi, fontSize: block.label.size, lineHeight: block.label.lineHeight },
    verbDone: { color: tokens.row.target, fontFamily: tokens.fontUi, fontSize: block.label.size, lineHeight: block.label.lineHeight },
    command: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, color: tokens.row.target, fontFamily: tokens.fontMono,
      fontSize: block.target.size, lineHeight: block.target.lineHeight },
    commandDone: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, color: tokens.row.meta, fontFamily: tokens.fontMono,
      fontSize: block.target.size, lineHeight: block.target.lineHeight },
    files: { ...timelineCardSurface(tokens), marginTop: space.xs,
      paddingHorizontal: inset, paddingTop: space.xs / 2, paddingBottom: space.xs },
    // Bare while closed: the header row's own height, an even inset above and below.
    filesClosed: { paddingBottom: space.xs / 2 },
    // The header bleeds into the card's padding for its hover fill, as a list row does.
    filesHeader: { ...row, marginHorizontal: -space.xs, paddingHorizontal: space.xs, borderRadius: 6 },
    // Edge to edge between the card's borders, one device pixel thick.
    divider: { ...hairline(tokens.platform, "bottom"), marginHorizontal: -inset, marginTop: space.xs / 2,
      marginBottom: space.xs, backgroundColor: tokens.border },
    filesTitle: { flexShrink: 1, minWidth: 0, color: tokens.foreground, fontFamily: tokens.fontUi, fontWeight: "500",
      fontSize: block.label.size, lineHeight: block.label.lineHeight },
    spacer: { flexGrow: 1 },
    hovered: { backgroundColor: tokens.row.hover },
    // The path and the count each fill the row's height, so either is a whole-row target.
    fileRow: { ...listRow, alignItems: "stretch" },
    fileTarget: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, justifyContent: "center" },
    // A chip around the count, its right edge on the row's count column.
    countTarget: { flexShrink: 0, alignSelf: "center", justifyContent: "center", borderRadius: timelineActionRadius,
      paddingHorizontal: space.xs, marginRight: -space.xs },
    // A round fill behind the edit count, a pill once the count runs to two digits.
    editsBadge: { flexShrink: 0, alignSelf: "center", alignItems: "center", justifyContent: "center",
      minWidth: EDITS_BADGE, height: EDITS_BADGE, paddingHorizontal: space.xs, borderRadius: EDITS_BADGE / 2,
      backgroundColor: mix(tokens.v2.surfaceCode, tokens.foreground, tokens.isDark ? 0.14 : 0.08) },
    editsCount: { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontWeight: "600", fontSize: block.meta.size - 1,
      lineHeight: EDITS_BADGE, fontVariant: ["tabular-nums"] },
    countChip: { minHeight: block.rowHeight.desktop - space.xs, justifyContent: "center" },
    path: { minWidth: 0, color: tokens.row.target, fontFamily: tokens.fontMono,
      fontSize: block.target.size, lineHeight: block.target.lineHeight },
    stat: { flexShrink: 0, fontFamily: tokens.fontMono, fontWeight: "600", fontSize: block.meta.size,
      lineHeight: block.meta.lineHeight, fontVariant: ["tabular-nums"] },
    more: { ...listRow, paddingLeft: space.xs, gap: space.sm },
    // As tall as its chips: a horizontal scroller grows to fill the panel's column otherwise. Ruled off
    // from the steps below as the toolbar above is from it.
    filterScroll: { flexGrow: 0, flexShrink: 0 },
    filterEdge: { position: "relative", zIndex: 1 },
    // 4 points vertically and 6 horizontally between the pills and the bar's edges.
    filterBar: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingVertical: space.xs, paddingHorizontal: space.xs + 2 },

    filterSideInset: { paddingHorizontal: WORK_SIDE_INSET },
    failedPillAnchor: { position: "relative", flexShrink: 0 },
    failedPillRaised: { zIndex: 2 },
    failedPill: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 3,
      minHeight: 20, paddingHorizontal: 5, marginRight: -5, paddingVertical: 1, borderRadius: 999 },
    failedPillLabel: { color: failedBadgeInk(tokens),
      fontFamily: tokens.fontUi, fontWeight: "500", fontSize: block.meta.size, lineHeight: block.meta.lineHeight + 2,
      fontVariant: ["tabular-nums"], ...unselectable },
    failedPillTipSlot: { position: "absolute", right: 0, width: FAILED_PILL_TIP_SLOT, zIndex: 10, alignItems: "flex-end" },
    failedPillTipAbove: { bottom: "100%", marginBottom: space.xs },
    failedPillTipBelow: { top: "100%", marginTop: space.xs },
    failedPillTipText: { color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: UI_SCALE.base, lineHeight: KIND_TIP_LINE, ...unselectable },
    // The border comes out of the padding.
    chip: { justifyContent: "center", paddingVertical: space.xs - StyleSheet.hairlineWidth,
      paddingHorizontal: space.sm + 2 - StyleSheet.hairlineWidth, borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth, borderColor: mixBorder(tokens.border, tokens.foreground, tokens.isDark ? 0.08 : 0.05) },
    chipSelected: { backgroundColor: tokens.v2.surface2, borderColor: tokens.v2.surface2 },
    chipFailed: { borderColor: mixBorder(tokens.border, tokens.danger, tokens.isDark ? 0.28 : 0.2) },
    chipFailedSelected: { backgroundColor: mix(tokens.v2.surface2, tokens.danger, tokens.isDark ? 0.14 : 0.11),
      borderColor: mixBorder(tokens.border, tokens.danger, tokens.isDark ? 0.38 : 0.3) },
    chipFailedLabel: { color: failedBadgeInk(tokens) },
    chipLabel: { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: block.button.size,
      lineHeight: block.button.lineHeight, fontVariant: ["tabular-nums"] },
    chipLabelDesktop: { fontWeight: "500", fontSize: block.caption.size - 1, lineHeight: block.caption.lineHeight - 2 },
    moreLabel: { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: block.button.size, lineHeight: block.button.lineHeight },
  });
}
