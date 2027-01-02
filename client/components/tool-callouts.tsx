import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CardPosition } from "../timeline-order";
import { timelineCardSurface } from "../ui/timeline-card";
import { Platform, View, Text, Pressable, StyleSheet } from "react-native";
import type { TextStyle, ViewStyle } from "react-native";
import { Glyph } from "./glyph";
import { surfaceProps } from "./view-props";
import { radiusV2, space } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { HubCallout } from "./hub-callout";
import { PaseoToolCallout, AgentStatusView } from "./paseo-tool-callouts";
import { isCursorPlanTitle } from "../tools/timeline-level";
import { SubAgentView } from "./agent-operation-views";
import { AgentRowTarget, useAgentRowTarget } from "./agent-row-target";
import { permissionBorder } from "./agent-card-content";
import { SyntaxHighlightBlock, renderTerminalOutput, terminalLines } from "./syntax-highlight";
import { ToolOutput, DiffPreview } from "./tool-output";
import { ImageMeta, ImagePreview } from "./image-preview";
import { formatImageBytes } from "./image-format";
import { ImageViewer } from "./image-viewer";
import { useShownImageUri } from "./shown-image-uri";
import { GitHubBody } from "./github-body";
import { MarkdownView } from "./markdown/markdown-view";
import { ReasoningSections } from "./reasoning-trace";
import { isImagePath } from "../image-file";
import type { ImageFile } from "../image-file";
import { selectableSurface, unselectable } from "./selection";
import { selectionCodeText, selectionSurface } from "./selection-actions";
import { useToast } from "@getpaseo/plugin/client/ui";
import { DISCLOSURE_HEADER, DisclosureHeader, RowIcon, RowPaletteContext, RowText } from "../ui/disclosure-header";
import { STICKY_SUPPORTED, StickyCard } from "../ui/sticky-header";
import { DetailsStickyCard, DetailsStickySourceContext, StickyStepContext, type StickyStepHandle } from "../details/sticky-step";
import { useScrollAnchor } from "../ui/scroll-anchor";
import { PathContext, PathText } from "../ui/path-text";
import { RunningDot } from "../ui/running-dot";
import { ExitMark, parseExitMeta } from "../ui/exit-mark";
import { useCopy } from "../ui/use-copy";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { AlwaysWrapPreview, HoverPreviewBody, HoverPreviewHeader, PreviewActionsContext, PreviewChromeContext } from "../ui/hover-preview";
import { ToolPager } from "../ui/tool-pager";
import { readUserQuestions } from "../tools/user-questions";
import { UserQuestions, UserQuestionsState, type UserQuestionView } from "./user-questions";
import { readStepList } from "../tools/step-list";
import { StepListView } from "./step-list-view";
import { RawToggleView } from "./raw-toggle-view";
import { PreviewLines } from "../ui/preview-lines";
import { CommandBand, PreviewPath } from "../ui/command-band";
import { CommandFontProbe } from "../debug/font-probe";
import { FadeIn } from "../ui/fade-in";
import { SelectableSpan, SelectableText } from "../ui/prose-text";
import { formatPath, shortenHome } from "../paths/format-path";
import { lineRangeLabel, summarizeTool } from "../tools/summarize";
import { TYPE, UI_SCALE, blockProseBase } from "../ui/tokens/typography";
import { codeSurface } from "./host-font-escape";
import { toolCopyPlan, type ResolvePath } from "../tools/copy";
import type { CopyAction, CopyActionId, CopyPlan } from "../copy/content";
import { ToolbarButton, ToolbarCopyButton, ToolbarGroup, TooltipAlignContext, ToolbarFoldButton } from "../ui/toolbar-button";
import { readMcpName, stringifyValue, type ToolCallView, type ToolKind } from "../tools/classify";
import { summarizeToolCall, summarizeToolGroup } from "../tools/group";
import { toolHasDetail } from "../tools/detail";
import { codexApp } from "../tools/mcp-identity";
import { mcpServiceIcon } from "../tools/mcp-service-icon";
import { commandIcon } from "../tools/command-icon";
import { BlockPlacementContext, DetailsShellContext, type CopyItem } from "../details/contracts";
import { previewsAsText, useFilePreview } from "../details/file-preview";
import { inlineTranslationLoading, inlineTranslationPending, inlineTranslationText, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, type InlineTranslationState, useInlineTranslation } from "../translation/inline";
import { translationGroupState, type TranslationFields } from "../translation/group";
import { toolTitleTranslationText, toolTranslationTargets, translatedTool, translatedToolTitle, type ToolTranslationTarget } from "../translation/tool-preview";
import { translationOffered, useTranslationSettingsState } from "../translation/settings-store";
import { useZoomedTokens } from "../ui/text-zoom";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { resolveLanguage } from "../i18n/settings-strings";
import { useHostLanguageVersion } from "../i18n/host-language";
import { useEnhancerPreferences } from "../preferences";
import { bindSelectionScopeElement, selectionScopeDataSet, selectionViewLoading, SelectionTranslationContext } from "../translation/selection";
import { selectionColorProps } from "./text-selection";
import { Favicon, FaviconStack, OpenLinkButton, WebLinkTarget, WebResultRow } from "./web-favicon";
import { distinctHosts, parseWebLink } from "../tools/web-link";

/**
 * The muted icon a settled call shows in the row's status slot: one Lucide
 * family drawn by the host (S7 design spec §2.5), except the two brand marks
 * Lucide does not carry, which stay `Glyph` bitmaps.
 */
export function toolIconName(tool: ToolKind): string {
  switch (tool) {
    case "git":
    case "worktree_setup":
      return "GitBranch";
    case "github":
      return "brand:GitHub";
    case "paseo":
      return "brand:Paseo";
    case "bash":
    case "shell":
      return "SquareTerminal";
    case "read":
      return "FileText";
    case "edit":
    case "write":
      return "Pencil";
    case "thinking":
      return "Lightbulb";
    case "mcp":
      return "Plug";
    case "sub_agent":
      return "Bot";
    case "hub":
      return "Radio";
    case "search":
      return "Search";
    case "fetch":
      return "Globe";
    case "plan":
      return "ListChecks";
    case "plain_text":
      return "MessageSquare";
    default:
      return "Wrench";
  }
}

/** Arguments worth a block: not absent, and not an empty object. */
function hasInput(input: unknown): boolean {
  if (input && typeof input === "object" && !Array.isArray(input) && Object.keys(input).length === 0) return false;
  return stringifyValue(input) !== undefined;
}

/** The icon a settled call shows: a question's, its MCP service's or shell program's, else its kind's. */
export function toolCallIconName(call: ToolCallView): string {
  if (call.activity) return call.activity.icon;
  if (readUserQuestions(call)) return "MessageCircleQuestion";
  if (readStepList(call)) return "ListChecks";
  // An explicit MCP name identifies its service even without a typed MCP body.
  const mcp = call.mcp ?? (call.name?.startsWith("mcp__") ? readMcpName(call.name, "", undefined) : undefined);
  const shell = call.tool === "bash" || call.tool === "shell";
  return (mcp && mcpServiceIcon(mcp.server, mcp.tool))
    || (shell && call.command && commandIcon(call.command))
    || toolIconName(call.tool);
}

/** A row icon by name: the host's Lucide set, or a brand bitmap for `brand:*`. */
export { RowIcon };

/** The host's plan-card titles (`agentStream.permission.*Plan`). */
const PLAN_OUTCOME_TITLE: Record<NonNullable<ToolCallView["planOutcome"]>, string> = {
  approved: "Approved plan",
  rejected: "Rejected plan",
  canceled: "Canceled plan",
};

/** Text metadata that gets the failure color alongside an exit mark. */
const FAILURE_META = /^(failed|error|timed out)$/;

/**
 * `+12 −3`: the diff counts, as success and danger spans of the meta Text,
 * quieted with the row at rest.
 */
function diffCountSpans(entry: string): React.ReactNode {
  const match = /^\+(\d+) \u2212(\d+)$/.exec(entry);
  if (!match) return entry;
  return (
    <>
      <RowText part="diffAdd">{`+${match[1]}`}</RowText>
      {" "}
      <RowText part="diffDel">{`−${match[2]}`}</RowText>
    </>
  );
}

interface ToolCalloutProps {
  timelineCard?: boolean;
  cardPosition?: CardPosition;
  data: ToolCallView;
  /** The call's name across remounts (its disclosure key), for its preview. */
  previewKey?: string;
  /** Consecutive calls sharing this file-operation header, in timeline order. */
  groupCalls?: readonly ToolCallView[];
  tokens: ExtendedThemeTokens;
  /** `layout.compact`: 28px header and shorter truncation budgets. */
  compact?: boolean;
  /** A fixed-width prefix for this call's header. */
  leading?: { content: React.ReactNode; width: number };
  /** Uncontrolled start state. The live renderer passes `expanded` instead. */
  defaultExpanded?: boolean;
  /** Controlled open state (the disclosure store's value). */
  expanded?: boolean;
  onExpandedChange?(expanded: boolean): void;
  /** Shows an absolute path in the machine's own file manager. */
  onRevealPath?: (path: string) => void;
  /**
   * The image this call read, when it read one. `undefined` keeps the code
   * block, so a harness with no daemon still renders the card; `null` means
   * the read is in flight.
   */
  imageFile?: ImageFile | null;
  /**
   * Asks for the image: the row's preview opened, or a long press on a phone
   * wants the viewer. The live renderer reads an image only for an open card
   * or after this, so this is where a collapsed read asks for it.
   */
  requestImage?(): void;
}

/**
 * One tool call (plan §3.3, BC-01).
 *
 * Collapsed it is a single disclosure header. An expanded timeline card
 * shares one surface between that header and the body. The body is mounted
 * only while expanded. The running dot animates only while the call runs.
 *
 * A failure adds one danger-coloured line under the header with the first
 * line of the error, so it can be read without opening the card.
 */
export function ToolCallout(props: ToolCalloutProps) {
  const scope = useContext(SelectionTranslationContext);
  const agentId = props.timelineCard && !props.groupCalls ? scope?.agentId : undefined;
  const translations = useToolTranslations(props.data, agentId, true);
  return <ToolCalloutContent {...props} translations={translations} />;
}

function ToolCalloutContent({
  timelineCard = false,
  cardPosition,
  data,
  previewKey,
  groupCalls,
  tokens,
  compact = false,
  leading,
  defaultExpanded = false,
  expanded: controlledExpanded,
  onExpandedChange,
  onRevealPath,
  imageFile,
  requestImage,
  translations,
}: ToolCalloutProps & { translations?: TranslationFields }) {
  const placement = useContext(BlockPlacementContext);
  // A work step in the details panel pins its opened row under the toolbar.
  const stickyStep = useContext(StickyStepContext);
  const shell = useContext(DetailsShellContext);
  const sideWorkStep = Boolean(stickyStep) && shell?.form === "side";
  const stickySource = useContext(DetailsStickySourceContext);
  const selectionScope = useContext(SelectionTranslationContext);
  const scopeData = Platform.OS === "web" ? selectionScopeDataSet(selectionScope) : null;
  const bindSelectionScope = useCallback((node: View | Text | null) => {
    if (!node || !selectionScope) return;
    bindSelectionScopeElement(node, selectionScope);
    return () => bindSelectionScopeElement(node, null);
  }, [selectionScope]);
  const [localExpanded, setLocalExpanded] = useState(defaultExpanded);
  const planTitle = (data.name?.toLowerCase() === "other" ? data.label : data.name)?.trim();
  const cursorPlan = isCursorPlanTitle(planTitle) && !groupCalls;
  // A body that would only repeat the row is never shown, whatever the store says.
  const budget = compact ? DISCLOSURE_HEADER.targetBudget.compact : DISCLOSURE_HEADER.targetBudget.desktop;
  const hasDetail = useMemo(
    () => (cursorPlan && Boolean(data.text)) || (groupCalls ?? [data]).some((call) => toolHasDetail(call, budget)),
    [cursorPlan, data, groupCalls, budget],
  );
  const expanded = hasDetail && (controlledExpanded ?? localExpanded);
  const setExpanded = onExpandedChange ?? setLocalExpanded;
  // A pinned work step being closed first brings the body back to its row.
  const stickyHandle = useRef<StickyStepHandle>(null);
  const onToggle = useCallback(() => {
    if (expanded) stickyHandle.current?.collapsing();
    setExpanded(!expanded);
  }, [setExpanded, expanded]);
  // Owned here, not by the row: an opened card moves the row into `StickyCard`.
  const scrollAnchor = useScrollAnchor(expanded);

  const summary = useMemo(() => groupCalls ? summarizeToolGroup(groupCalls) : summarizeTool(data), [data, groupCalls]);
  const { language } = useEnhancerPreferences();
  useHostLanguageVersion();
  const compaction = data.name === "compaction" && data.tool === "activity";
  const indicator = Boolean(data.activity?.indicator);
  const card = timelineCard && !indicator;
  const verb = cursorPlan ? planTitle : summary.agent || data.tool === "activity" || summary.translateVerb ? toolbarLabel(summary.verb, language) : summary.verb;
  const app = !groupCalls && data.mcp ? codexApp(data.mcp.server, data.mcp.tool) : undefined;
  const servicePrefix = app && `${app.name} · `;
  const action = servicePrefix && verb.startsWith(servicePrefix) ? verb.slice(servicePrefix.length) : verb;
  const summaryMeta = compaction ? summary.meta.map((entry) => toolbarLabel(entry, language)) : summary.meta;
  const iconName = useMemo(() => toolCallIconName(data), [data]);
  const agentTarget = useAgentRowTarget(summary);
  const pathContext = useContext(PathContext);
  const capabilities = useInputCapabilities(compact);
  const touchFirst = capabilities.touch && !capabilities.hover;
  const { copy } = useCopy();

  const resolvePath = useCallback(
    (path: string) => formatPath(path, pathContext).absolutePath,
    [pathContext],
  );
  // Built on demand: a running shell's output is stripped of ANSI only when
  // someone actually copies it, not on every chunk.
  const onLongPress = useCallback(() => {
    const primary = toolCopyPlan(data, resolvePath).primary;
    if (primary) void copy(primary.text, { feedback: "toast", label: primary.label });
  }, [data, resolvePath, copy]);

  const running = groupCalls ? groupCalls.some((call) => call.status === "running") : data.status === "running";
  const failed = (data.status === "failed" && !data.rejected) || summary.tone === "danger";
  // An agent row colours its icon, verb and meta together (agent cards design 5.5).
  const agentTone = summary.agent ? summary.tone === "danger" ? tokens.danger : summary.tone === "warning" ? tokens.warning :
    summary.agent.iconTone === "success" ? tokens.success : undefined : undefined;
  const agentStateColor = summary.agent && summary.tone !== "default" ? agentTone : undefined;
  // A finished call steps behind the prose.
  const tone = running ? "active" : "quiet";
  // On a phone a created agent's row shows its harness as the grey mark, not as words.
  const provider = compact ? summary.agent?.provider : undefined;
  // A web search for an address (Codex opening a page) names the site first:
  // its favicon in the icon slot, the domain, and an arrow out to the page.
  const webSearch = !groupCalls && data.tool === "search" && data.search?.toolName === "web_search" ? data.search : undefined;
  const webPage = webSearch && summary.webPage;
  const webHosts = useMemo(() => distinctHosts(webSearch?.webResults?.map((row) => row.url) ?? []), [webSearch]);
  const statusIcon = running ? (
    <RunningDot color={tokens.accent} />
  ) : webPage && !failed ? (
    <Favicon host={webPage.host} size={DISCLOSURE_HEADER.icon} tokens={tokens} />
  ) : (
    <RowIcon name={provider ? `provider:${provider}` : summary.agent?.icon ?? iconName}
      color={agentTone ?? (failed ? tokens.danger : summary.iconTone === "success" ? tokens.success : undefined)} />
  );

  const meta: React.ReactNode[] = [];
  let failureExitCode: number | undefined;
  for (const entry of provider ? [] : summaryMeta) {
    const exitCode = parseExitMeta(entry);
    if (exitCode === 0) continue;
    if (exitCode !== undefined && failed) {
      failureExitCode = exitCode;
      continue;
    }
    const color = agentStateColor ?? (failed && FAILURE_META.test(entry) ? tokens.danger : undefined);
    meta.push(color ? <Text style={{ color }}>{entry}</Text> : diffCountSpans(entry));
  }
  const metaTrail = failureExitCode !== undefined ? (
    <ExitMark code={failureExitCode} color={tokens.danger} iconSize={DISCLOSURE_HEADER.icon}
      textStyle={{
        color: tokens.danger,
        fontFamily: summary.agent ? tokens.fontUi : tokens.fontMono,
        fontSize: tokens.typography.block.meta.size,
        lineHeight: tokens.typography.block.meta.lineHeight,
        fontVariant: ["tabular-nums"],
      }} />
  ) : failed ? (
    <RowIcon name="X" size={DISCLOSURE_HEADER.icon} color={tokens.danger} />
  ) : undefined;
  const metaLead = summary.metaPath ? (
    <MetaPath path={summary.metaPath} tokens={tokens} compact={compact} />
  ) : webPage ? (
    <OpenLinkButton href={webPage.href} compact={compact} />
  ) : webHosts.length > 0 ? (
    <FaviconStack hosts={webHosts} tokens={tokens} />
  ) : undefined;

  // Keep the copy slots in the row so showing them does not move the metadata.
  const translationEnabled = translationOffered(useTranslationSettingsState());
  const titleAction = translationEnabled ? translations?.title : undefined;
  const translate = translations && translationEnabled && !titleAction ? translationGroupState(translations) : undefined;
  const translatedTitle = translatedToolField(titleAction);
  const displayTarget = translatedTitle ? summarizeTool(translatedToolTitle(data, translatedTitle)).target : summary.target;
  const translationAction = titleAction ?? (translate && hasDetail ? {
    ...translate,
    toggle: () => {
      if (!expanded && !translate.active) setExpanded(true);
      translate.toggle();
    },
  } : undefined);
  const bodyData = translations && translationEnabled ? translatedTool(data, {
    prompt: translatedToolField(translations.prompt),
    result: translatedToolField(translations.result),
  }) : data;
  // Collapsed touch rows have no action slot unless translation is offered.
  // Leave copies undefined for a lazy action element. An empty plan, by
  // contrast, must not reserve header space when the slot is visible.
  const showCopies = !indicator && (capabilities.hover || expanded || Boolean(translationAction));
  const copies = useMemo(() => showCopies ? previewCopyActions(toolCopyPlan(data, resolvePath)) : undefined,
    [showCopies, data, resolvePath]);
  // A laid-out Paseo row or a step list swaps for the call as it came; the
  // switch sits in the opened card's header, as it does in a preview's toolbar.
  const stepList = useMemo(() => groupCalls ? undefined : readStepList(data), [data, groupCalls]);
  const rawToggle = expanded && !groupCalls && Boolean(data.activity?.raw || stepList);
  const [rawView, setRawView] = useState(false);
  const showsRaw = rawToggle && rawView;
  const toggleRaw = useCallback(() => setRawView((value) => !value), []);
  const rawButton = rawToggle ? <ToolbarButton timelineAction checked={showsRaw} onPress={toggleRaw} tokens={tokens}
    icon={stepList ? (showsRaw ? "ListChecks" : "FileJson") : showsRaw ? "LayoutList" : "Code"}
    label={stepList ? (showsRaw ? "Show steps" : "Show raw data") : showsRaw ? "Show formatted view" : "Show raw text"} /> : null;
  const questions = useMemo(() => groupCalls ? undefined : readUserQuestions(data), [data, groupCalls]);
  const rawQuestionText = !data.questionData && data.tool === "plain_text" ? data.text : undefined;
  const questionTranslationAgentId = timelineCard ? selectionScope?.agentId : undefined;
  // A question's switch and translate button join the opened card's title row.
  const questionControls = Boolean(expanded && timelineCard && questions);

  // A read of an image is drawn as the picture, which has no lines to wrap.
  const drawsImage =
    (data.tool === "read" || data.tool === "write") && imageFile !== undefined && isImagePath(data.filePath);

  // A path in the body reveals the file on a pointer device; on touch it
  // copies, because `file.reveal` would open a window on the daemon's machine.
  const filePath = data.filePath;
  const reveal = onRevealPath ?? pathContext.reveal;
  const revealFile = useMemo(() => {
    if (!filePath) return undefined;
    const absolutePath = resolvePath(filePath);
    if (touchFirst) return () => void copy(absolutePath, { feedback: "toast", label: "Copy path" });
    return reveal ? () => reveal(absolutePath) : undefined;
  }, [filePath, resolvePath, touchFirst, copy, reveal]);
  const displayPath = filePath ? formatPath(filePath, pathContext).displayPath : undefined;

  // On a phone a long press on an image read opens the picture in the viewer,
  // as a press on the picture does, rather than a preview of the card. The
  // bytes may not be read yet; the viewer opens once they arrive.
  const viewsImage = drawsImage && capabilities.native;
  const [viewerWanted, setViewerWanted] = useState(false);
  const toast = useToast();
  const openViewer = useCallback(() => {
    requestImage?.();
    setViewerWanted(true);
  }, [requestImage]);
  const closeViewer = useCallback(() => setViewerWanted(false), []);
  const unreadable = viewerWanted && imageFile ? imageFile.dataUri === null : false;
  useEffect(() => {
    if (!unreadable) return;
    setViewerWanted(false);
    toast.error(imageFile?.error ?? "The image could not be read.");
  }, [unreadable, imageFile, toast]);
  // Made only while the viewer is open: the card it opens from may be in a closed panel.
  const viewerUri = useShownImageUri(viewerWanted ? imageFile?.dataUri ?? undefined : undefined);
  const viewer = viewerWanted && viewerUri && imageFile ? (
    <ImageViewer
      open={viewerWanted}
      onClose={closeViewer}
      uri={viewerUri}
      width={imageFile.width}
      height={imageFile.height}
      label={filePath ?? ""}
      tokens={tokens}
      path={filePath ? resolvePath(filePath) : undefined}
      onReveal={revealFile}
    />
  ) : null;

  const fileRow = Boolean(summary.targetIsPath && (data.tool === "read" || data.tool === "write" || data.tool === "edit"));
  const TargetPath = fileRow ? FileTitlePath : PathText;
  const target =
    app?.name === "GitHub" && displayTarget?.includes("#") ? (
      <RepositoryTarget target={displayTarget} tokens={tokens} />
    ) : summary.agent ? (
      <AgentRowTarget summary={summary} tokens={tokens} />
    ) : webPage ? (
      <WebLinkTarget link={webPage} tokens={tokens} budget={budget}
        fontSize={tokens.typography.block.target.size} lineHeight={tokens.typography.block.target.lineHeight} />
    ) : summary.targetIsPath && summary.target ? (
      <TargetPath
        path={summary.target}
        onOpen={drawsImage ? () => { openViewer(); return true; } : undefined}
        tokens={tokens}
        compact={compact}
        copyOnHover={false}
        fit={!groupCalls}
        grow={!groupCalls}
        style={{
          fontSize: tokens.typography.block.target.size,
          lineHeight: tokens.typography.block.target.lineHeight,
        }}
      />
    ) : (
      displayTarget
    );
  // The error line, copy menu and opened body are siblings of the header.
  const renderCard = (questionView?: UserQuestionView) => {
  const actionsOnTouch = !indicator && (Boolean(translationAction) || Boolean(questionView?.translate) || Boolean(questionView?.toggle));
  const actions = !indicator && (rawButton || questionView?.toggle || copies?.length !== 0 || translationAction || questionView?.translate) ? <>
    {rawButton}
    {questionView?.toggle}
    <ToolCopyButtons call={data} resolvePath={resolvePath} tokens={tokens} prepared={copies} timelineCard={timelineCard} />
    {translationAction ? <InlineTranslateButtonWithTokens state={translationAction} tokens={tokens} testID="tool-card-translate" timeline /> : questionView?.translate}
  </> : undefined;
  const header = (
    <DisclosureHeader
      expanded={expanded}
      onToggle={onToggle}
      expandOnBodyPress={fileRow && !drawsImage && !groupCalls && Boolean(filePath && previewsAsText(filePath))}
      scrollAnchor={scrollAnchor}
      card={card}
      indicator={indicator}
      tokens={tokens}
      compact={compact}
      leading={leading}
      cellPaddingY={stickyStep ? space.xs : undefined}
      tone={tone}
      inert={!hasDetail}
      icon={statusIcon}
      iconIsStatus={running || failed}
      verb={action}
      serviceName={app?.name}
      fitVerb={Boolean(app || (cursorPlan && summary.target))}
      keepVerb={Boolean(app || summary.agent || cursorPlan)}
      verbColor={agentStateColor}
      metaFont={summary.agent ? "ui" : "mono"}
      target={target}
      targetTruncation={!groupCalls && questions ? "tail" : "middle"}
      count={groupCalls?.length}
      meta={meta}
      metaLead={metaLead}
      metaTrail={metaTrail}
      actions={actions}
      actionsOnTouch={actionsOnTouch}
      actionsActive={!indicator && (inlineTranslationLoading(translationAction) || rawToggle || Boolean(questionView))}
      onLongPress={viewsImage ? openViewer : capabilities.touch ? onLongPress : undefined}
      accessibilityLabel={[verb, displayTarget, ...summaryMeta].filter(Boolean).join(" ")}
      onPreviewOpen={requestImage}
      previewWraps={!drawsImage}
      pressPreview={!viewsImage}
      previewKey={previewKey}
      detailsTitle={{ text: cursorPlan ? verb : summary.agent ? [verb, agentTarget.text].filter(Boolean).join(" · ")
        : groupCalls ? [summary.verb, summary.targetIsPath && summary.target ? shortenHome(summary.target, pathContext.home) : summary.target].filter(Boolean).join(" ")
        : data.shell?.command || data.command || (summary.targetIsPath && data.filePath ? shortenHome(data.filePath, pathContext.home) : undefined) || summary.target || verb,
        mono: !summary.agent && Boolean(summary.targetIsPath || data.command || data.shell?.command) }}
      detailsSubtitle={drawsImage ? imageMenuSubtitle(imageFile, filePath) : [data.status, ...summaryMeta]}
      detailsTone={running ? "accent" : failed ? "danger" : summary.tone === "warning" ? "warning" : "muted"}
      detailsIcon={summary.agent?.icon ?? iconName}
      copyItems={() => toolRowCopyItems(data, resolvePath)}
      readsImage={drawsImage}
      onViewImage={openViewer}
      previewContent={() => (
        groupCalls ? (
          <GroupedPreview calls={groupCalls} resolvePath={resolvePath} tokens={tokens} compact={compact} imageFile={imageFile}
            path={filePath ? resolvePath(filePath) : undefined} revealFile={revealFile} displayPath={displayPath} onViewImage={openViewer} />
        ) : (
          <ToolPreviewContent key={data.callId ?? data.id} data={data} translationAgentId={placement?.agentId ?? selectionScope?.agentId} resolvePath={resolvePath} tokens={tokens} compact={compact}
            imageFile={imageFile} drawsImage={drawsImage} revealFile={revealFile} displayPath={displayPath}
            onViewImage={openViewer} />
        )
      )}
    />
  );
  const titleTranslationNotice = titleAction?.active
    ? <InlineTranslationNoticeWithTokens state={titleAction} tokens={tokens} /> : null;
  const startsWithCommand = !groupCalls && (data.tool === "bash" || data.tool === "shell" || data.tool === "git")
    && Boolean(data.shell?.command || data.command);
  const body = expanded ? (
    <FadeIn style={[styles.body, leading && !sideWorkStep && { marginLeft: leading.width }, !card && { backgroundColor: tokens.row.outputBg },
      summary.tone === "warning" && { borderWidth: 1, borderColor: permissionBorder(tokens) }]}>
      <View ref={scopeData ? bindSelectionScope : undefined}
        {...(scopeData ? surfaceProps(selectionSurface, { dataSet: scopeData } as never) : selectionSurface)} style={[styles.bodyInner, startsWithCommand && styles.commandBodyInner, sideWorkStep && !questions && { paddingHorizontal: 0 }]}>
        {titleTranslationNotice}
        {translate ? <InlineTranslationNoticeWithTokens state={translate} tokens={tokens} /> : null}
        {groupCalls ? (
          <GroupedToolDetails calls={groupCalls} tokens={tokens} compact={compact} imageFile={imageFile}
            revealFile={revealFile} displayPath={displayPath} />
        ) : (
          <ToolBody
            data={bodyData}
            inToggle={rawToggle}
            raw={showsRaw}
            questionView={questionView}
            questionTranslationAgentId={questionTranslationAgentId}
            tokens={tokens}
            compact={compact}
            imageFile={imageFile}
            revealFile={revealFile}
            displayPath={displayPath}
          />
        )}
        {!groupCalls && data.error && !drawsOwnError(data) ? <CallError text={data.error} tokens={tokens} quiet={data.rejected} /> : null}
      </View>
    </FadeIn>
  ) : null;

  if (expanded && stickyStep && stickySource) {
    return (
      <DetailsStickyCard source={stickySource} tokens={tokens} stripe={stickyStep.stripe} header={header} handle={stickyHandle}>
        {viewer}
        {body}
      </DetailsStickyCard>
    );
  }

  // An opened card on a host with the sticky header API pins its row while it
  // scrolls past (S6). Collapsed rows never reach the hook.
  const Frame = card ? View : React.Fragment;
  const frameProps = card ? { style: timelineCardSurface(tokens, cardPosition) } : {};
  if (expanded && STICKY_SUPPORTED) {
    return (
      <Frame {...frameProps}>
        <StickyCard cardPosition={cardPosition} tokens={tokens} compact={compact} card={card} header={header}>
          {viewer}
          {body}
        </StickyCard>
      </Frame>
    );
  }

  return (
    <Frame {...frameProps}>
      {header}
      {!expanded ? titleTranslationNotice : null}
      {viewer}
      {summary.errorLine && !expanded ? (
        <Text
          ref={scopeData ? bindSelectionScope : undefined}
          {...(surfaceProps(selectionSurface, codeSurface, ...(scopeData ? [{ dataSet: scopeData } as never] : [])) as object)}
          selectable {...selectionColorProps()}
          numberOfLines={1}
          style={[
            styles.errorLine,
            leading && { marginLeft: leading.width },
            {
              color: app && failed ? tokens.danger : tokens.row.meta,
              fontFamily: tokens.fontMono,
              fontSize: tokens.typography.block.meta.size,
              lineHeight: tokens.typography.block.target.lineHeight,
            },
          ]}
        >
          {summary.errorLine}
        </Text>
      ) : null}
      {body}
    </Frame>
  );
  };

  if (questionControls && questions) {
    return <UserQuestionsState questions={questions} rawText={rawQuestionText} translationAgentId={questionTranslationAgentId} tokens={tokens}>
      {(view) => renderCard(view)}
    </UserQuestionsState>;
  }
  return renderCard();
}

/** The look of text whose translation is on its way (`live-renderers.tsx` dims a block the same). */
const TRANSLATING = { opacity: 0.55 };

function translatedToolField(state: InlineTranslationState | undefined): string | undefined {
  return inlineTranslationText(state) ?? undefined;
}

/**
 * The page of a merged row on view: one call at a time, in timeline order.
 * It stays in range when the run shrinks.
 */
function useGroupPage(count: number): [number, (index: number) => void] {
  const [index, setIndex] = useState(0);
  return [Math.min(index, count - 1), setIndex];
}

interface GroupedBodyProps {
  calls: readonly ToolCallView[];
  tokens: ExtendedThemeTokens;
  compact: boolean;
  imageFile?: ImageFile | null;
  revealFile?: () => void;
  displayPath?: string;
}

/** An opened merged row: the pager, then the body of the call on view. */
function GroupedToolDetails({ calls, ...rest }: GroupedBodyProps) {
  const [index, setIndex] = useGroupPage(calls.length);
  return (
    <>
      {/* At the body's left edge: names open rightwards. */}
      <TooltipAlignContext.Provider value="start">
        <ToolPager index={index} count={calls.length} onChange={setIndex} tokens={rest.tokens} />
      </TooltipAlignContext.Provider>
      <GroupedCallBody key={calls[index]!.callId} call={calls[index]!} {...rest} />
    </>
  );
}

function isCodexAppCall(data: ToolCallView): boolean {
  return Boolean(data.mcp && codexApp(data.mcp.server, data.mcp.tool));
}

/** These cards already show the error inside their body. */
function drawsOwnError(data: ToolCallView): boolean {
  return Boolean(isCodexAppCall(data) || data.paseo?.createAgent || data.paseo?.sendAgentPrompt || data.paseo?.agentOperation || data.paseo?.catalog);
}

function isMarkdownWrite(data: ToolCallView): boolean {
  return data.tool === "write" && data.language === "markdown" && Boolean(data.code) && !data.diff;
}

/**
 * What a single call's preview panel holds: the toolbar, then the path, the
 * body and the error. Also drawn outside a panel's layer by the settings page
 * (`PreviewPanelSample`), so a reader sees the panel options take effect.
 */
type PreviewContentProps = Omit<ToolBodyProps, "preview"> & {
  translationAgentId?: string;
  resolvePath: ResolvePath;
  drawsImage?: boolean;
  pager?: React.ReactNode;
};
type PreviewTranslations = Partial<Record<ToolTranslationTarget["id"], InlineTranslationState>>;

export function ToolPreviewContent(props: PreviewContentProps) {
  return <ToolPreviewContentInner key={props.data.callId ?? props.data.id} {...props} />;
}

function useToolTranslations(data: ToolCallView, agentId: string | undefined, includeTitle = false): TranslationFields {
  const targets = agentId ? toolTranslationTargets(data) : [];
  const prompt = targets.find(({ id }) => id === "prompt");
  const result = targets.find(({ id }) => id === "result");
  const title = agentId && includeTitle ? toolTitleTranslationText(data) : "";
  const promptState = useInlineTranslation({ agentId, kind: prompt?.kind ?? "user_message",
    text: prompt?.text ?? "", streaming: prompt?.streaming ?? false });
  const displayedField = useInlineTranslation(title
    ? { agentId, kind: "tool_output", text: title, streaming: false }
    : { agentId, kind: result?.kind ?? "tool_output", text: result?.text ?? "", streaming: result?.streaming ?? false });
  if (title) return { title: displayedField };
  return { ...(prompt ? { prompt: promptState } : null), ...(result ? { result: displayedField } : null) };
}

function ToolPreviewContentInner({ data, resolvePath, drawsImage = false, pager, translationAgentId, ...rest }: PreviewContentProps) {
  const fields = useToolTranslations(data, translationAgentId);
  // Agent notifications show the same prose in both views, with independent translation toggles.
  const rawFields = useToolTranslations(data, data.agentStatus ? translationAgentId : undefined);
  const { tokens, imageFile } = rest;
  const [raw, setRaw] = useState(false);
  const translations = translationOffered(useTranslationSettingsState()) ? (raw ? rawFields : fields) : {};
  const createAgent = data.tool === "paseo" && data.paseo?.tool === "create_agent" && Boolean(data.paseo.createAgent);
  const agentTool = createAgent || Boolean(data.paseo?.sendAgentPrompt || data.paseo?.agentOperation || data.paseo?.catalog);
  const subAgent = data.tool === "sub_agent" && Boolean(data.subAgent);
  const markdown = isMarkdownWrite(data) || agentTool || subAgent || Boolean(data.agentStatus);
  const streaming = data.status === "running";
  const values: Partial<Record<ToolTranslationTarget["id"], string>> = {};
  for (const id of ["prompt", "result"] as const) {
    const translated = translatedToolField(translations[id]);
    if (translated !== undefined) values[id] = translated;
  }
  const bodyData = translatedTool(data, values);
  // While a translation runs the text it will replace steps back until the first chunk arrives.
  const group = translationGroupState(translations);
  const translating = Boolean(group && inlineTranslationPending(group)) && Object.keys(values).length === 0;
  const questions = useMemo(() => readUserQuestions(data), [data]);
  if (questions) {
    const rawQuestionText = !data.questionData && data.tool === "plain_text" ? data.text : undefined;
    return <UserQuestions key={data.callId ?? data.id} questions={questions} tokens={tokens} translationAgentId={translationAgentId}
      rawText={rawQuestionText}
      rawBody={(translatedText) => <ToolBody data={translatedText !== undefined ? { ...data, text: translatedText } : data} {...rest} preview raw />}
      renderHeader={(controls, toggle, translate) => <ToolPreviewActions call={data} resolvePath={resolvePath} tokens={tokens}
        title={data.name ?? "Questions"} streaming={streaming} pager={controls} toggle={toggle} translate={translate} fitControls />}>
      {data.error ? <PreviewError text={data.error} tokens={tokens} /> : null}
    </UserQuestions>;
  }
  if (data.tool === "activity" && data.activity?.raw) {
    const error = data.error && !drawsOwnError(data) ? <PreviewError text={data.error} tokens={tokens} quiet={data.rejected} /> : null;
    return <RawToggleView key={data.callId ?? data.id} tokens={tokens} running={streaming}
      body={<>{<ToolBody data={data} {...rest} preview inToggle />}{error}</>}
      rawBody={<>{<ToolBody data={data} {...rest} preview inToggle raw />}{error}</>}
      renderHeader={(toggle) => <ToolPreviewActions call={data} resolvePath={resolvePath} tokens={tokens}
        streaming={streaming} pager={pager} toggle={toggle} fitControls />} />;
  }
  const steps = readStepList(data);
  if (steps) {
    return <StepListView key={data.callId ?? data.id} steps={steps} tokens={tokens} compact={rest.compact} running={streaming}
      translationAgentId={translationAgentId} rawBody={<ToolBody data={data} {...rest} preview raw />}
      renderHeader={(toggle) => <ToolPreviewActions call={data} resolvePath={resolvePath} tokens={tokens}
        title={data.name ?? "Steps"} streaming={streaming} toggle={toggle} fitControls />} />;
  }
  const content = (
    <>
      <ToolPreviewActions call={data} resolvePath={resolvePath} tokens={tokens} translations={translations} streaming={streaming} fitControls={agentTool || subAgent || Boolean(data.agentStatus)}
        pager={pager}
        toggle={markdown ? <ToolbarFoldButton icon={raw ? "FileText" : "Code"}
          label={raw ? "Render Markdown" : "Show raw text"} onPress={() => setRaw((value) => !value)} tokens={tokens} /> : null}
        meta={drawsImage ? <ImageMeta file={imageFile ?? null} tokens={tokens} /> : undefined} />
      <HoverPreviewBody key={markdown && !raw ? "markdown" : "raw"} streaming={streaming}>
        {Object.entries(translations).map(([id, state]) => state ? <InlineTranslationNoticeWithTokens key={id} state={state} tokens={tokens} /> : null)}
        <View testID="tool-preview-content" style={[styles.contentColumn, translating && TRANSLATING]}>
        {data.filePath ? <ToolPreviewPath path={resolvePath(data.filePath)} tokens={tokens} /> : null}
        {data.agentStatus ? <AgentStatusView data={bodyData.agentStatus!} tokens={tokens} raw={raw} compact={rest.compact} translationAgentId={translationAgentId} /> :
          subAgent ? <SubAgentView data={raw ? data : bodyData} tokens={tokens} raw={raw} compact={rest.compact} /> :
          agentTool ? <PaseoToolCallout data={(raw ? data : bodyData).paseo!} tokens={tokens} raw={raw} compact={rest.compact} error={data.error} translationAgentId={translationAgentId} /> :
          markdown && !raw ? <MarkdownView text={data.code!} tokens={tokens} variant="document"
          streaming={streaming} size={blockProseBase(tokens.typography)} /> : <ToolBody data={bodyData} {...rest} preview />}
        {data.error && !drawsOwnError(data) ? <PreviewError text={data.error} tokens={tokens} quiet={data.rejected} /> : null}
        </View>
      </HoverPreviewBody>
    </>
  );
  return markdown && !raw ? <AlwaysWrapPreview keepControl>{content}</AlwaysWrapPreview> : content;
}

/** A merged row's preview: the pager sits in the panel's toolbar, so it stays put while the body scrolls. */
function GroupedPreview({ calls, resolvePath, path, onViewImage, ...rest }: GroupedBodyProps & {
  resolvePath: ResolvePath;
  path?: string;
  onViewImage(): void;
}) {
  const [index, setIndex] = useGroupPage(calls.length);
  const { tokens, imageFile } = rest;
  const call = calls[index]!;
  const streaming = call.status === "running";
  const drawsImage = (call.tool === "read" || call.tool === "write") && imageFile !== undefined && isImagePath(call.filePath);
  if (isMarkdownWrite(call)) {
    return <ToolPreviewContent key={call.callId ?? call.id} data={call} resolvePath={resolvePath} {...rest}
      onViewImage={onViewImage}
      pager={<ToolPager index={index} count={calls.length} onChange={setIndex} tokens={tokens} />} />;
  }
  return (
    <>
      <ToolPreviewActions call={call} resolvePath={resolvePath} tokens={tokens} streaming={streaming}
        pager={<ToolPager index={index} count={calls.length} onChange={setIndex} tokens={tokens} />}
        meta={drawsImage ? <ImageMeta file={imageFile ?? null} tokens={tokens} /> : undefined} />
      <HoverPreviewBody streaming={streaming}>
        {path ? <ToolPreviewPath path={path} tokens={tokens} /> : null}
        <GroupedCallBody key={calls[index]!.callId} call={calls[index]!} {...rest} preview onViewImage={onViewImage} />
      </HoverPreviewBody>
    </>
  );
}

function FileTitlePath(props: React.ComponentProps<typeof PathText>) {
  const { tokens, path } = props;
  const open = useFilePreview({ tokens }, path);
  const { copy } = useCopy();
  const openFile = open ? (absolutePath: string) => open(absolutePath, () => void copy(path, { feedback: "toast" })) : undefined;
  return <PathText {...props} onOpen={props.onOpen ?? openFile} />;
}

function ToolPreviewPath({ path, tokens }: { path: string; tokens: ExtendedThemeTokens }) {
  const preview = useContext(PreviewActionsContext);
  const chrome = useContext(PreviewChromeContext);
  const open = useFilePreview({ tokens }, path);
  const onOpen = open ? () => {
    if (open(path, undefined, undefined, { surviveUnmount: chrome === "hover" }) && chrome === "hover") preview?.close();
  } : undefined;
  return <PreviewPath path={path} tokens={tokens} onOpen={onOpen} />;
}

/**
 * One file's folded edits in the details panel (`turn-work-card.tsx`): the
 * merged-row preview, one call at a time, so only the call on view is parsed
 * and highlighted.
 */
export function FileEditsPreview({ calls, resolvePath, tokens, compact }: {
  calls: readonly ToolCallView[];
  resolvePath: ResolvePath;
  tokens: ExtendedThemeTokens;
  compact: boolean;
}) {
  const first = calls[0];
  if (!first) return null;
  const path = first.filePath ? resolvePath(first.filePath) : undefined;
  if (calls.length === 1) return <ToolPreviewContent data={first} resolvePath={resolvePath} tokens={tokens} compact={compact} />;
  return <GroupedPreview calls={calls} resolvePath={resolvePath} tokens={tokens} compact={compact} path={path} onViewImage={noop} />;
}

function noop() {}

/** Keyed by call at the call site, so a page's own state (folded lines) does not carry over to the next. */
function GroupedCallBody({ call, preview, onViewImage, ...rest }: Omit<GroupedBodyProps, "calls"> & {
  call: ToolCallView;
  preview?: boolean;
  onViewImage?: () => void;
}) {
  const errorLine = isCodexAppCall(call) ? undefined : summarizeToolCall(call).errorLine;
  return (
    <>
      <ToolBody data={call} {...rest} preview={preview} onViewImage={onViewImage} />
      {errorLine ? preview ? <PreviewError text={call.error ?? errorLine} tokens={rest.tokens} /> :
        <CallError text={call.error ?? errorLine} tokens={rest.tokens} /> : null}
    </>
  );
}

/** Each copy a toolbar offers has its own icon, so two copies side by side are told apart. */
const COPY_ICON: Record<CopyActionId, string> = {
  path: "Link",
  url: "Link",
  command: "SquareTerminal",
  "command-output": "ClipboardCopy",
  query: "Copy",
  summary: "MessageSquareText",
  files: "List",
  patch: "FileDiff",
  args: "Braces",
  code: "Code",
  log: "ScrollText",
  description: "MessageSquareText",
  prompt: "FileText",
  // File and text bodies use Copy; command output has its own document icon.
  content: "Copy",
  "new-content": "Copy",
  output: "FileOutput",
  result: "Copy",
  text: "Copy",
};

/**
 * A call's copies as one row of buttons: the header's own object first, then
 * the rest of the plan. An entry with the same id or text as an earlier one
 * is dropped, so no two buttons copy the same thing.
 */
export function previewCopyActions(plan: CopyPlan): CopyAction[] {
  const seen = new Set<string>();
  return [plan.primary, ...plan.menu].filter((action): action is CopyAction => {
    if (!action || seen.has(action.id) || seen.has(`text:${action.text}`)) return false;
    seen.add(action.id);
    seen.add(`text:${action.text}`);
    return true;
  });
}

/** The row menu uses the preview's copy order, including Paseo's prompt-only card. */
export function toolRowCopyItems(call: ToolCallView, resolvePath: ResolvePath): CopyItem[] {
  return previewCopyActions(toolCopyPlan(call, resolvePath))
    .filter((action) => Boolean(action.text))
    .map((action) => ({ ...action, icon: COPY_ICON[action.id] }));
}

function imageMenuSubtitle(file: ImageFile | null | undefined, path: string | undefined): string[] {
  const parts: string[] = [];
  if (file?.width && file.height) parts.push(`${file.width} × ${file.height}`);
  const format = path?.split(".").pop()?.toUpperCase();
  if (format) parts.push(format);
  if (file?.bytes != null) parts.push(formatImageBytes(file.bytes));
  return parts;
}

/**
 * Every copy of a call as a row of buttons, the same on the row's header and
 * in its preview's toolbar. A merged row's header offers its first call's,
 * as its preview opens on that call.
 */
function ToolCopyButtons({ call, resolvePath, tokens, prepared, timelineCard }: {
  call: ToolCallView;
  resolvePath: ResolvePath;
  tokens: ExtendedThemeTokens;
  prepared?: CopyAction[];
  timelineCard?: boolean;
}) {
  const actions = useMemo(() => prepared ?? previewCopyActions(toolCopyPlan(call, resolvePath)), [prepared, call, resolvePath]);
  if (timelineCard) {
    const first = actions[0];
    return first ? <ToolbarCopyButton key={first.id} text={first.text} label={first.label} tokens={tokens} /> : null;
  }
  return (
    <>
      {actions.map((action) => (
        <ToolbarCopyButton key={action.id} text={action.text} icon={COPY_ICON[action.id]} label={action.label} tokens={tokens} />
      ))}
    </>
  );
}

/**
 * The preview's toolbar: a merged row's pager at the left, the tool's icon
 * and name or picture size in the middle, and the render / raw toggle and
 * copies at the right.
 */
function ToolPreviewActions({ call, resolvePath, tokens, title, pager, toggle, translate, meta, translations, streaming = false, fitControls = false }: {
  translations?: PreviewTranslations;
  call: ToolCallView;
  resolvePath: ResolvePath;
  tokens: ExtendedThemeTokens;
  /** Question text belongs in the body, so question previews use the tool name. */
  title?: string;
  /** A merged row's pager, after the line-wrap button at the left. */
  pager?: React.ReactNode;
  /** The body's render / raw toggle, at the right ahead of the copies. */
  toggle?: React.ReactNode;
  /** The body's own translate button, at the right after the copies. */
  translate?: React.ReactNode;
  /** A picture's size and weight, centred in the toolbar. */
  meta?: React.ReactNode;
  /** The call on view is still writing. */
  streaming?: boolean;
  fitControls?: boolean;
}) {
  const summary = useMemo(() => summarizeTool(call), [call]);
  const { language } = useEnhancerPreferences();
  useHostLanguageVersion();
  const agentTarget = useAgentRowTarget(summary);
  const agent = summary.agent;
  const group = translations ? translationGroupState(translations) : undefined;
  // An agent card's preview is named in words: "Finished - tasks B" (design 3).
  const agentLabel = agent ? [toolbarLabel(summary.verb, language), agentTarget.text].filter(Boolean).join(" · ") : undefined;
  const agentColor = agent ? summary.tone === "danger" ? tokens.danger : summary.tone === "warning" ? tokens.warning :
    agent.iconTone === "success" ? tokens.success : tokens.foregroundMuted : undefined;
  return (
    <HoverPreviewHeader tokens={tokens} streaming={streaming} icon={meta ? "Image" : <RowIcon
      name={agent?.icon ?? toolCallIconName(call)} color={agentColor ?? tokens.foregroundMuted} />}
      iconLabel={title ?? agentLabel ?? (call.tool === "activity" || summary.translateVerb ? toolbarLabel(summary.verb, language) : summary.verb)}
      left={pager} center={meta} fitControls={fitControls}
      translate={group ? <InlineTranslateButtonWithTokens state={group} tokens={tokens} timeline
        testID={call.paseo?.createAgent ? "create-agent-prompt-translate" : "detail-translate"} /> : translate}>
      <ToolbarGroup style={styles.previewActions}>
        {toggle}
        <ToolCopyButtons call={call} resolvePath={resolvePath} tokens={tokens} />
      </ToolbarGroup>
    </HoverPreviewHeader>
  );
}


function RepositoryTarget({ target, tokens }: { target: string; tokens: ExtendedThemeTokens }) {
  const separator = target.lastIndexOf("#");
  const { size, lineHeight } = tokens.typography.block.target;
  const font = { fontFamily: tokens.fontMono, fontSize: size, lineHeight };
  return (
    <View style={{ flexDirection: "row", flex: 1, minWidth: 0, alignItems: "center" }}>
      <RowText part="target" selectable={false} numberOfLines={1} style={[font, { flexShrink: 1, minWidth: 0 }]}>
        {target.slice(0, separator)}
      </RowText>
      <RowText part="target" selectable={false} numberOfLines={1} style={[font, { flexShrink: 0, fontWeight: "600" }]}>
        {target.slice(separator)}
      </RowText>
    </View>
  );
}

/** A path among the header's meta (a shell's cwd, a worktree's directory).
 * Shown only for a directory inside a known root: the root itself says
 * nothing, and an absolute path outside every root would crowd out the
 * command on a phone-width row.
 */
function MetaPath({
  path,
  tokens,
  compact,
}: {
  path: string;
  tokens: ExtendedThemeTokens;
  compact: boolean;
}) {
  const context = useContext(PathContext);
  const palette = useContext(RowPaletteContext);
  const formatted = useMemo(() => formatPath(path, context), [path, context]);
  if (!formatted.projectRoot || formatted.displayPath === "./" || formatted.displayPath === ".") {
    return null;
  }
  return (
    <PathText
      path={path}
      tokens={tokens}
      compact={compact}
      copyOnHover={false}
      budget={compact ? 20 : 32}
      boldName
      style={{ fontSize: tokens.typography.block.meta.size, color: palette?.meta ?? tokens.foregroundMuted }}
    />
  );
}

const styles = StyleSheet.create({
  previewActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  // The first line of a failure, under the verb (the row's text column).
  errorLine: {
    fontSize: TYPE.caption.size,
    lineHeight: 18,
    paddingLeft: DISCLOSURE_HEADER.textColumn,
    marginTop: -2,
    paddingBottom: 2,
    ...selectableSurface,
  },
  // An opened call: one surface1 slab under the row, full width, no frame.
  // Nothing clips it: a path's hover tooltip has to rise out over the row above.
  body: {
    marginTop: 2,
    marginBottom: 6,
    borderRadius: radiusV2.block,
  },
  bodyInner: {
    paddingTop: space.sm,
    paddingBottom: space.sm,
    paddingHorizontal: space.md,
    gap: space.sm,
    ...selectableSurface,
  },
  commandBodyInner: { paddingTop: 0 },
  // Holds a preview's parts so a running translation dims them together; spaced as the body is.
  contentColumn: { gap: space.sm },
});

/* ------------------------------------------------------------------ bodies */

interface ToolBodyProps {
  questionTranslationAgentId?: string;
  /** Controls lifted into the timeline card header for a question. */
  questionView?: UserQuestionView;
  data: ToolCallView;
  tokens: ExtendedThemeTokens;
  compact: boolean;
  imageFile?: ImageFile | null;
  revealFile?: () => void;
  /** `filePath` relative to the workspace. */
  displayPath?: string;
  preview?: boolean;
  /** Keeps the existing tool body for the raw-data view. */
  raw?: boolean;
  /** Drawn inside a raw-text toggle already, so it does not add another. */
  inToggle?: boolean;
  /** Opens the full-screen viewer for an image drawn in a preview panel. */
  onViewImage?: () => void;
}

/** Search results beyond this many rows collapse into a count. */
const MAX_FILE_ROWS = 50;
const MAX_WEB_ROWS = 5;

function WebResults({ results, tokens, titleStyle, preview }: {
  results: readonly { title: string; url: string }[];
  tokens: ExtendedThemeTokens;
  titleStyle: TextStyle;
  preview: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { language } = useEnhancerPreferences();
  useHostLanguageVersion();
  const zh = resolveLanguage(language) === "zh";
  const more = results.length - MAX_WEB_ROWS;
  const rows = preview || expanded ? results : results.slice(0, MAX_WEB_ROWS);
  const metaSize = tokens.typography.block.meta.size;
  return <>
    {rows.map((row, index) => (
      <WebResultRow key={`${index}:${row.url}`} title={row.title} url={row.url} tokens={tokens}
        titleStyle={titleStyle} metaSize={metaSize} />
    ))}
    {!preview && more > 0 ? (
      <Pressable testID="web-results-toggle" accessibilityRole="button" accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)} hitSlop={6}
        style={({ pressed }) => ({ paddingVertical: space.sm, opacity: pressed ? 0.6 : 1 })}>
        <Text selectable={false} style={[unselectable, { fontSize: metaSize, fontFamily: tokens.fontUi, color: tokens.foregroundMuted }]}>
          {expanded ? (zh ? "收起" : "Show less") : zh ? `再显示 ${more} 条结果` : `Show ${more} more ${more === 1 ? "result" : "results"}`}
        </Text>
      </Pressable>
    ) : null}
  </>;
}

/**
 * The expanded body: the details the card always had — arguments, content
 * and logs, nothing trimmed — without the nested frames and shadows.
 */
/**
 * The path in a read, write or edit code header (plan §3.9 item 5): a
 * `PathText` (relative, middle-truncated, press to reveal or copy on touch)
 * and, for a read of part of a file, its line window as a muted suffix.
 */
function CodeHeaderPath({
  path,
  suffix,
  tokens,
  compact,
  onReveal,
  hoverPreview,
}: {
  path: string;
  suffix?: string;
  tokens: ExtendedThemeTokens;
  compact: boolean;
  onReveal?: () => void;
  hoverPreview?: boolean;
}) {
  const open = useFilePreview({ tokens });
  return (
    <View style={codeHeaderStyles.row}>
      <PathText
        path={path}
        tokens={tokens}
        compact={compact}
        hoverPreview={hoverPreview}
        onReveal={onReveal ? () => onReveal() : undefined}
        onOpen={open ?? undefined}
        style={{ fontSize: tokens.typography.block.meta.size }}
      />
      {suffix ? (
        <Text
          {...(codeSurface as object)}
          selectable={false}
          style={[
            codeHeaderStyles.suffix,
            unselectable,
            {
              color: tokens.foregroundMuted,
              fontFamily: tokens.fontMono,
              fontSize: tokens.typography.block.meta.size,
            },
          ]}
        >
          {suffix}
        </Text>
      ) : null}
    </View>
  );
}

const codeHeaderStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 1, minWidth: 0 },
  suffix: { fontSize: UI_SCALE.base, fontVariant: ["tabular-nums"], flexShrink: 0 },
});

/** A file or diff in a preview, line by line as the file has it. */
function PreviewFile({ text, ...rest }: Omit<React.ComponentProps<typeof PreviewLines>, "lines">) {
  const lines = useMemo(() => text.replace(/\n+$/, "").split("\n"), [text]);
  return <PreviewLines text={text} lines={lines} {...rest} />;
}

function useErrorStyle(tokens: ExtendedThemeTokens, quiet = false): TextStyle {
  return useMemo<TextStyle>(() => ({
    fontFamily: tokens.fontMono,
    fontSize: tokens.typography.mono.size,
    lineHeight: tokens.typography.mono.lineHeight,
    color: quiet ? tokens.foregroundMuted : tokens.danger,
  }), [tokens, quiet]);
}

/** A call's error in an opened card, set as its output is, in the danger colour; a rejection is muted. */
function CallError({ text, tokens, quiet }: { text: string; tokens: ExtendedThemeTokens; quiet?: boolean }) {
  return <SelectableText {...selectionCodeText} style={useErrorStyle(useZoomedTokens(tokens), quiet)}>{text}</SelectableText>;
}

/** A call's error in a preview: line by line as its output is, all in the danger colour; a rejection is muted. */
function PreviewError({ text, tokens, quiet }: { text: string; tokens: ExtendedThemeTokens; quiet?: boolean }) {
  const style = useErrorStyle(tokens, quiet);
  const lines = useMemo(() => terminalLines(text), [text]);
  return <PreviewLines text={text} lines={lines} style={style} tokens={tokens} />;
}

function ToolBody(props: ToolBodyProps) {
  const { data, tokens, inToggle = false, raw = false } = props;
  // A Paseo tool's laid-out row keeps the call as it came behind a toggle.
  if (data.tool === "activity" && data.activity?.raw && !inToggle && !raw) {
    return <RawToggleView key={data.callId ?? data.id} tokens={tokens}
      body={<ToolBodyInner {...props} inToggle />} rawBody={<ToolBodyInner {...props} inToggle raw />} />;
  }
  return <ToolBodyInner {...props} />;
}

function CodexAppBody({ data, tokens, compact }: Pick<ToolBodyProps, "data" | "tokens" | "compact">) {
  const mcp = data.mcp!;
  const { language } = useEnhancerPreferences();
  useHostLanguageVersion();
  const styles = useBodyStyles(tokens, compact);
  const [wide, setWide] = useState(false);
  const columns = wide && !compact;
  const error = data.error ?? mcp.error;
  const field = (label: string, content: React.ReactNode) => (
    <View style={{ flexDirection: columns ? "row" : "column", gap: columns ? space.sm : space.xs }}>
      <Text style={[styles.sectionTitle, columns && { width: tokens.typography.block.meta.size * 6 }]}>
        {toolbarLabel(label, language)}
      </Text>
      <View style={columns ? styles.flex : undefined}>{content}</View>
    </View>
  );
  return (
    <View style={{ gap: space.sm }} onLayout={event => setWide(event.nativeEvent.layout.width > 420)}>
      {mcp.transport ? <Text style={styles.sectionTitle}>{mcp.transport}</Text> : null}
      {Object.keys(mcp.arguments).length > 0 && field("Parameters",
        <SyntaxHighlightBlock bare code={JSON.stringify(mcp.arguments, null, 2)} language="json" tokens={tokens} compact />)}
      {mcp.result !== undefined && field("Result",
        <SyntaxHighlightBlock bare code={typeof mcp.result === "string" ? mcp.result : JSON.stringify(mcp.result, null, 2)}
          language={typeof mcp.result === "string" ? "typescript" : "json"} tokens={tokens} compact />)}
      {error ? field("Error", <PreviewError text={error} tokens={tokens} quiet={data.rejected} />) : null}
      <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: tokens.border, paddingTop: space.sm }}>
        <SelectableText style={[styles.mutedText, { fontFamily: tokens.fontMono }]}>{mcp.server} / {mcp.tool}</SelectableText>
      </View>
    </View>
  );
}

function ToolBodyInner({ data, tokens: given, compact, imageFile, revealFile, displayPath, preview = false, raw = false, inToggle = false, onViewImage, questionTranslationAgentId, questionView }: ToolBodyProps) {
  // In the phone drawer, its pinch zoom: the styles and every child below read these.
  const tokens = useZoomedTokens(given);
  const styles = useBodyStyles(tokens, compact);
  const isRunning = data.status === "running";
  const questions = useMemo(() => raw ? undefined : readUserQuestions(data), [data, raw]);
  if (isCodexAppCall(data)) {
    return <CodexAppBody data={data} tokens={tokens} compact={compact} />;
  }
  if (data.tool === "sub_agent" && data.subAgent) return <SubAgentView data={data} tokens={tokens} compact={compact} raw={raw} />;
  if (data.agentStatus) return <AgentStatusView data={data.agentStatus} tokens={tokens} compact={compact} raw={raw} />;
  if (questions) {
    const rawQuestionText = !data.questionData && data.tool === "plain_text" ? data.text : undefined;
    return <UserQuestions key={data.callId ?? data.id} questions={questions} tokens={tokens} translationAgentId={questionTranslationAgentId}
      rawText={rawQuestionText} view={questionView}
      rawBody={(translatedText) => <ToolBody data={translatedText !== undefined ? { ...data, text: translatedText } : data} tokens={tokens} compact={compact} preview={preview} raw />} />;
  }
  const steps = raw ? undefined : readStepList(data);
  if (steps) {
    return <StepListView key={data.callId ?? data.id} steps={steps} tokens={tokens} compact={compact} bare={inToggle}
      translationAgentId={questionTranslationAgentId}
      rawBody={<ToolBody data={data} tokens={tokens} compact={compact} preview={preview} raw />} />;
  }
  if (raw && data.questionData) {
    return <SyntaxHighlightBlock code={stringifyValue(data.questionData) ?? ""} language="json" tokens={tokens} compact bare />;
  }

  // Every branch below needs a payload. A tool that carries none — a hub op
  // with no parsed record — would otherwise draw an empty panel, so the raw
  // output takes over.
  const hasTypedBody =
    data.tool === "bash" ||
    data.tool === "shell" ||
    data.tool === "git" ||
    data.tool === "github" ||
    data.tool === "thinking" ||
    data.tool === "read" ||
    data.tool === "write" ||
    data.tool === "edit" ||
    data.tool === "search" ||
    data.tool === "fetch" ||
    data.tool === "worktree_setup" ||
    data.tool === "sub_agent" ||
    data.tool === "plan" ||
    data.tool === "plain_text" ||
    data.tool === "unknown" ||
    (data.tool === "activity" && Boolean(data.activity)) ||
    (data.tool === "mcp" && Boolean(data.mcp)) ||
    (data.tool === "hub" && Boolean(data.hub)) ||
    (data.tool === "paseo" && Boolean(data.paseo));

  // Only a real shell call can "complete without output". A git op that
  // prints nothing is not a silent command, so it does not inherit the
  // shell sentence.
  const isShellCall = data.tool === "bash" || data.tool === "shell";
  const command = data.shell?.command || data.command;

  // A hover preview must expose the whole file without another disclosure.
  // The regular code block deliberately batches and folds long files.
  if (preview && (data.tool === "read" || data.tool === "write" || data.tool === "edit") &&
      !(imageFile !== undefined && isImagePath(data.filePath))) {
    const content = data.diff || data.code;
    if (!content) {
      return <SelectableText {...selectionCodeText} style={styles.commandLine}>
        {isRunning ? "Waiting for content…" : "No content."}
      </SelectableText>;
    }
    if (data.diff) return <DiffPreview text={content} filename={displayPath} style={styles.commandLine} tokens={tokens}
      numbered={!data.diffFromText} running={isRunning} />;
    return <PreviewFile text={content} diff={Boolean(data.diff)} numbered={!data.diffFromText}
      firstLine={data.tool === "read" && data.offset !== undefined && data.offset > 0 ? Math.floor(data.offset) : 1}
      style={styles.commandLine} tokens={tokens} />;
  }

  return (
    <>
      {(data.tool === "bash" || data.tool === "shell" || data.tool === "git") && (
        <View style={styles.terminalWindow}>
          {command ? (
            // One line on the code surface, not a nested code card: its own
            // band, ruled at the left, apart from the output.
            <CommandBand tokens={tokens} style={styles.commandBand}>
              <SelectableText {...selectionCodeText} style={[styles.commandLine, styles.clear]}>
                <SelectableSpan style={styles.promptColor}>{"$ "}</SelectableSpan>
                {command}
              </SelectableText>
              <CommandFontProbe tokens={tokens} style={[styles.commandLine, styles.clear]} />
            </CommandBand>
          ) : null}
          {data.shell?.stdout ? (
            <ToolOutput text={data.shell.stdout} style={styles.terminalOutput} tokens={tokens} preview={preview} running={isRunning} />
          ) : null}
          {data.shell?.stderr ? (
            preview ? <PreviewError text={data.shell.stderr} tokens={tokens} /> :
            <SelectableText {...(codeSurface as object)} style={[styles.terminalOutput, { color: tokens.danger }]}>
              {data.shell.stderr}
            </SelectableText>
          ) : null}
          {data.output && !data.shell?.stdout ? (
            <ToolOutput text={data.output} style={styles.terminalOutput} tokens={tokens} preview={preview} running={isRunning} />
          ) : null}
          {/* A failed call's error follows the body; it is not "no output". */}
          {!data.shell?.stdout && !data.shell?.stderr && !data.output && !(data.error && !isRunning) ? (
            <SelectableText style={styles.silentText}>
              {isRunning
                ? "Waiting for command output…"
                : isShellCall
                  ? "Command completed without output."
                  : "The call returned no output."}
            </SelectableText>
          ) : null}
        </View>
      )}

      {data.tool === "github" && <GitHubBody data={data.github} tokens={tokens} running={isRunning} />}

      {data.tool === "thinking" && (
        preview ? <MarkdownView text={data.thinking?.text || data.code || data.output || ""} tokens={tokens} variant="compact" quiet streaming={isRunning} size={blockProseBase(tokens.typography)} /> :
        <ReasoningSections
          text={data.thinking?.text || data.code || data.output || ""}
          tokens={tokens}
          storeKey={`tool-thinking:${data.callId ?? data.id}`}
          streaming={isRunning}
          compact={compact}
        />
      )}

      {data.tool === "mcp" && data.mcp && (
        <View style={styles.section}>
          {data.mcp.transport ? <Text style={styles.sectionTitle}>{data.mcp.transport}</Text> : null}
          {/* No arguments reported (Antigravity sends none): no empty `{}` block. */}
          {Object.keys(data.mcp.arguments ?? {}).length > 0 ? <>
            <Text style={styles.sectionTitle}>Input parameters</Text>
            <SyntaxHighlightBlock
              bare
              code={JSON.stringify(data.mcp.arguments, null, 2)}
              language="json"
              tokens={tokens}
              compact
            />
          </> : null}
          {data.mcp.result !== undefined && (
            <>
              <Text style={styles.sectionTitle}>Response</Text>
              <SyntaxHighlightBlock
            bare
                code={
                  typeof data.mcp.result === "string"
                    ? data.mcp.result
                    : JSON.stringify(data.mcp.result, null, 2)
                }
                language={typeof data.mcp.result === "string" ? "typescript" : "json"}
                tokens={tokens}
                compact
              />
            </>
          )}
          {data.mcp.error ? (
            <SelectableText style={[styles.plainText, { color: tokens.danger }]}>
              Error: {data.mcp.error}
            </SelectableText>
          ) : null}
        </View>
      )}

      {(data.tool === "read" || data.tool === "write") &&
        (imageFile !== undefined && isImagePath(data.filePath) ? (
          <ImagePreview path={data.filePath ?? ""} file={imageFile} tokens={tokens} onReveal={revealFile} preview={preview} onView={onViewImage} />
        ) : (
          <SyntaxHighlightBlock
            bare
            code={data.code || "// [Empty content or pending stream]"}
            language={data.language ?? "text"}
            // `filename` stays the bare path, because the block reads the
            // grammar from its extension; what is drawn is `filenameNode`.
            filename={displayPath}
            filenameNode={
              data.filePath ? (
                <CodeHeaderPath
                  path={data.filePath}
                  suffix={data.tool === "read" ? (lineRangeLabel(data.offset, data.limit) ?? data.lineRange) : undefined}
                  tokens={tokens}
                  compact={compact}
                  onReveal={revealFile}
                />
              ) : undefined
            }
            tokens={tokens}
            showLineNumbers={Boolean(data.code)}
            onRevealFile={revealFile}
            compact
          />
        ))}

      {data.tool === "edit" && (
        <SyntaxHighlightBlock
            bare
          code={data.diff || data.code || "// [Edit: diff applied]"}
          language="diff"
          filename={displayPath}
          filenameNode={
            data.filePath ? (
              <CodeHeaderPath path={data.filePath} tokens={tokens} compact={compact} onReveal={revealFile} hoverPreview={false} />
            ) : undefined
          }
          tokens={tokens}
          // A diff built from the edit's old and new text names no file lines.
          showLineNumbers={!data.diffFromText}
          onRevealFile={revealFile}
          compact
        />
      )}

      {data.tool === "hub" && data.hub && <HubCallout data={data.hub} tokens={tokens} embedded />}
      {data.tool === "paseo" && data.paseo && <PaseoToolCallout data={data.paseo} tokens={tokens} compact={compact} raw={raw} error={data.error} />}

      {data.tool === "search" && data.search && (
        <View style={styles.section}>
          {data.search.files && data.search.files.length > 0 ? (
            <View>
              {data.search.files.slice(0, MAX_FILE_ROWS).map((file, index) => (
                <View key={`${index}:${file}`} style={styles.fileRow}>
                  <PathText path={file} tokens={tokens} compact={compact} style={{ fontSize: tokens.typography.block.meta.size }} fit />
                </View>
              ))}
              {data.search.files.length > MAX_FILE_ROWS ? (
                <Text style={styles.mutedText}>
                  {`+${data.search.files.length - MAX_FILE_ROWS} more`}
                </Text>
              ) : null}
            </View>
          ) : null}
          {/* Codex reports an opened page by its address alone: draw it as its one result. */}
          {!data.search.webResults && data.search.toolName === "web_search" && parseWebLink(data.search.query) ? (
            <WebResultRow title="" url={parseWebLink(data.search.query)!.href} tokens={tokens}
              titleStyle={styles.plainText} metaSize={tokens.typography.block.meta.size} />
          ) : null}
          {data.search.webResults ? (
            <WebResults key={data.callId ?? data.id} results={data.search.webResults} tokens={tokens}
              titleStyle={styles.plainText} preview={preview} />
          ) : null}
          {/* A web search's own answer: markdown prose, drawn as a fetch's result is. */}
          {data.search.annotations ? (
            <MarkdownView text={data.search.annotations.join("\n\n")} tokens={tokens} variant="compact" streaming={preview && isRunning} size={blockProseBase(tokens.typography)} />
          ) : null}
          {data.search.content ? (
            <View style={styles.terminalWindow}>
              <SelectableText {...selectionCodeText} style={styles.terminalOutput}>
                {renderTerminalOutput(data.search.content, tokens)}
              </SelectableText>
            </View>
          ) : null}
          {!data.search.files && !data.search.webResults && !data.search.annotations && !data.search.content
            && !(data.search.toolName === "web_search" && parseWebLink(data.search.query)) ? (
            <Text style={styles.silentText}>{isRunning ? "Searching…" : "No results."}</Text>
          ) : null}
        </View>
      )}

      {data.tool === "fetch" && data.fetch && (
        <View style={styles.section}>
          <SelectableText {...(codeSurface as object)} style={styles.monoText}>
            {data.fetch.url}
          </SelectableText>
          {data.fetch.prompt ? (
            <SelectableText style={styles.mutedText}>
              {data.fetch.prompt}
            </SelectableText>
          ) : null}
          {data.fetch.result ? (
            <MarkdownView text={data.fetch.result} tokens={tokens} variant="compact" streaming={preview && isRunning} size={blockProseBase(tokens.typography)} />
          ) : (
            <Text style={styles.silentText}>{isRunning ? "Fetching…" : "No content returned."}</Text>
          )}
        </View>
      )}

      {data.tool === "worktree_setup" && data.worktree && (
        <View style={styles.section}>
          {data.worktree.worktreePath ? (
            <PathText path={data.worktree.worktreePath} tokens={tokens} compact={compact} fit style={{ fontSize: tokens.typography.block.label.size }} />
          ) : null}
          {data.worktree.branchName ? (
            <SelectableText {...(codeSurface as object)} style={[styles.monoText, styles.mutedColor]}>
              {data.worktree.branchName}
            </SelectableText>
          ) : null}
          {data.worktree.commands.map((step) => (
            <View key={step.index} style={styles.terminalWindow}>
              <View style={styles.inlineRow}>
                <SelectableText {...(codeSurface as object)} style={[styles.monoText, styles.flex]} numberOfLines={2}>
                  {`$ ${step.command}`}
                </SelectableText>
                {step.status === "running" ? <RunningDot color={tokens.accent} /> : null}
                {step.exitCode !== null && step.status !== "running" ? (
                  <ExitMark
                    code={step.exitCode}
                    color={step.exitCode === 0 ? tokens.foregroundMuted : tokens.danger}
                    iconSize={tokens.typography.block.meta.size}
                    textStyle={[styles.metaText, step.exitCode !== 0 && { color: tokens.danger }]}
                  />
                ) : null}
              </View>
              {step.log ? (
                <SelectableText {...selectionCodeText} style={styles.terminalOutput}>
                  {renderTerminalOutput(step.log, tokens)}
                </SelectableText>
              ) : null}
            </View>
          ))}
          {data.worktree.log ? (
            <View style={styles.terminalWindow}>
              <SelectableText {...selectionCodeText} style={styles.terminalOutput}>
                {renderTerminalOutput(data.worktree.log, tokens)}
              </SelectableText>
            </View>
          ) : null}
        </View>
      )}

      {/* The body and its preview show no row, so a verdict leads with the
          host's own plan-card title. */}
      {data.tool === "plan" && (
        <View style={styles.section}>
          {data.planOutcome ? <Text style={styles.sectionTitle}>{PLAN_OUTCOME_TITLE[data.planOutcome]}</Text> : null}
          {data.text ? (
            <MarkdownView text={data.text} tokens={tokens} variant="compact" streaming={preview && isRunning} size={blockProseBase(tokens.typography)} />
          ) : (
            <Text style={styles.silentText}>The plan is empty.</Text>
          )}
        </View>
      )}

      {/* Tool output as text (an ACP or Codex result):
          commands and logs far more often than prose, so it is set in the
          code face, as the row's own target already is. */}
      {data.tool === "plain_text" &&
        (data.text ? (
          <SelectableText {...selectionCodeText} style={styles.commandLine}>
            {data.text}
          </SelectableText>
        ) : (
          <Text style={styles.silentText}>No text.</Text>
        ))}

      {data.tool === "activity" && data.activity && raw && data.activity.raw ? (
        <View style={styles.section}>
          {data.activity.raw.input ? <>
            <Text style={styles.sectionTitle}>Input</Text>
            <SyntaxHighlightBlock code={data.activity.raw.input} language="json" tokens={tokens} compact bare />
          </> : null}
          {data.activity.raw.output ? <>
            <Text style={styles.sectionTitle}>Output</Text>
            <SyntaxHighlightBlock code={data.activity.raw.output} language={data.activity.raw.outputLanguage ?? "text"} tokens={tokens} compact bare />
          </> : null}
        </View>
      ) : data.tool === "activity" && data.activity ? (
        <View style={styles.section}>
          {data.activity.sections.map((section, index) => (
            <View key={`${index}:${section.label ?? ""}`} style={styles.section}>
              {section.label ? <Text style={styles.sectionTitle}>{section.label}</Text> : null}
              {section.format === "markdown" ? (
                <MarkdownView text={section.text} tokens={tokens} variant="compact" size={blockProseBase(tokens.typography)} />
              ) : section.format === "path" ? (
                <PathText path={section.text} tokens={tokens} compact={compact} onReveal={revealFile} />
              ) : (
                <SyntaxHighlightBlock code={section.text} language={section.language ?? "text"} tokens={tokens} compact bare />
              )}
            </View>
          ))}
        </View>
      ) : null}

      {data.tool === "unknown" && (
        <View style={styles.section}>
          {/* A call without arguments draws no `{}` block. */}
          {hasInput(data.input) ? (
            <>
              <Text style={styles.sectionTitle}>Input</Text>
              <SyntaxHighlightBlock code={stringifyValue(data.input) ?? ""} language="json" tokens={tokens} compact bare />
            </>
          ) : null}
          {data.output ? (
            <View style={styles.terminalWindow}>
              <SelectableText {...selectionCodeText} style={styles.terminalOutput}>
                {renderTerminalOutput(data.output, tokens)}
              </SelectableText>
            </View>
          ) : (
            <Text style={styles.silentText}>
              {isRunning ? "Waiting for output…" : "The call returned no output."}
            </Text>
          )}
        </View>
      )}

      {!hasTypedBody && (
        <View style={styles.terminalWindow}>
          {data.output ? (
            <SelectableText {...selectionCodeText} style={styles.terminalOutput}>
              {renderTerminalOutput(data.output, tokens)}
            </SelectableText>
          ) : (
            <SelectableText style={styles.silentText}>
              {isRunning ? "Waiting for output…" : "The call returned no output."}
            </SelectableText>
          )}
        </View>
      )}
    </>
  );
}

interface BodyStyles {
  section: ViewStyle;
  inlineRow: ViewStyle;
  flex: ViewStyle;
  fileRow: ViewStyle;
  terminalWindow: ViewStyle;
  terminalOutput: TextStyle;
  commandLine: TextStyle;
  commandBand: ViewStyle;
  clear: TextStyle;
  silentText: TextStyle;
  sectionTitle: TextStyle;
  plainText: TextStyle;
  mutedText: TextStyle;
  monoText: TextStyle;
  mutedColor: TextStyle;
  promptColor: TextStyle;
  metaText: TextStyle;
  strong: TextStyle;
}

/** Body styles, built only once a card is opened. */
function useBodyStyles(tokens: ExtendedThemeTokens, compact: boolean): BodyStyles {
  return useMemo(
    () =>
      StyleSheet.create({
        section: { gap: 6 },
        inlineRow: { flexDirection: "row", alignItems: "center", gap: 6 },
        flex: { flex: 1, minWidth: 0 },
        fileRow: { height: compact ? 28 : 24, justifyContent: "center" },
        // The opened body is already the code surface (S7 3.1): command
        // output sits on it directly, with no inner panel.
        terminalWindow: {
          gap: space.xs,
        },
        terminalOutput: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.typography.mono.size,
          lineHeight: tokens.typography.mono.lineHeight,
          color: tokens.row.outputText,
        },
        commandLine: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.typography.mono.size,
          lineHeight: tokens.typography.mono.lineHeight,
          color: tokens.row.outputText,
        },
        commandBand: { marginBottom: space.xs, paddingRight: space.xs },
        // A UITextView paints its own white unless told otherwise.
        clear: { backgroundColor: "transparent" },
        silentText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.typography.block.meta.size,
          color: tokens.foregroundMuted,
          fontStyle: "italic",
          ...unselectable,
        },
        sectionTitle: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.typography.block.meta.size,
          fontWeight: "500",
          color: tokens.foregroundMuted,
          ...unselectable,
        },
        plainText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.typography.block.label.size,
          lineHeight: tokens.typography.block.delta === 0 ? 19 : tokens.typography.block.label.lineHeight,
          color: tokens.foreground,
        },
        mutedText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.typography.block.meta.size,
          lineHeight: tokens.typography.block.delta === 0 ? 17 : tokens.typography.block.meta.lineHeight,
          color: tokens.foregroundMuted,
        },
        monoText: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.typography.mono.size,
          color: tokens.foreground,
        },
        mutedColor: { color: tokens.foregroundMuted },
        promptColor: { color: tokens.row.meta },
        metaText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.typography.block.meta.size,
          color: tokens.foregroundMuted,
          fontVariant: ["tabular-nums"],
          ...unselectable,
        },
        strong: { fontWeight: "600" },
      }),
    [tokens, compact],
  );
}

