import React, { memo, useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { CardPosition } from "../timeline-order";
import { timelineCardSurface } from "../ui/timeline-card";
import { useTranslationSettingsState } from "../translation/settings-store";
import { useTimelineActionVisibility } from "../ui/timeline-actions";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { space } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { selectableSurface, unselectable } from "./selection";
import { selectionSurface } from "./selection-actions";
import { surfaceProps } from "./view-props";
import { MarkdownView } from "./markdown/markdown-view";
import { variantMetrics } from "./markdown/render/styles";
import type { ReasoningTraceData } from "../../shared/contracts";
import type { PluginTheme } from "@getpaseo/plugin";
import { inlineTranslationLoading, inlineTranslationPending, inlineTranslationStreaming, inlineTranslationText, InlineTranslation, InlineTranslateButton, InlineTranslationNotice, type InlineTranslationState } from "../translation/inline";
import { DISCLOSURE_HEADER, DisclosureHeader, RowIcon, RowText } from "../ui/disclosure-header";
import { STICKY_SUPPORTED, StickyCard } from "../ui/sticky-header";
import { useScrollAnchor } from "../ui/scroll-anchor";
import { RunningDot } from "../ui/running-dot";
import { CopyButton } from "../ui/copy-button";
import { useCopy } from "../ui/use-copy";
import { useHover } from "../ui/use-hover";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { HoverPreviewBody, HoverPreviewHeader } from "../ui/hover-preview";
import { ToolbarCopyButton } from "../ui/toolbar-button";
import { getDisclosure, setDisclosure, useDisclosure } from "../state/disclosure-store";
import { copyPlan } from "../copy/content";
import { FadeIn } from "../ui/fade-in";
import {
  reasoningText,
  segmentReasoning,
  type ReasoningSection,
  type ReasoningSegmentation,
} from "../reasoning/segment";
import { plainInline, reasoningHeaderText } from "../reasoning/preview";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { FoldedText } from "../tasks/cards/folded-text";
import { resolveLanguage } from "../i18n/settings-strings";
import { useEnhancerPreferences } from "../preferences";
import { fitsRow } from "../tools/detail";
import { CLAMPED_LINES, splitBodyRuns, type BodyRun } from "../reasoning/paragraphs";
import { TYPE, blockProseBase } from "../ui/tokens/typography";
import { selectionColorProps } from "./text-selection";

function copyTextOf(text: string): string {
  return copyPlan({ kind: "reasoning", text }).primary?.text ?? "";
}

// --- Body ------------------------------------------------------------------

interface LongParagraphProps {
  text: string;
  fadeColor: string;
  tokens: ExtendedThemeTokens;
  storeKey: string;
  /** Growing under the reader's eyes when it mounted. */
  live: boolean;
}

/**
 * A plain paragraph over ~600 characters: four lines and "Show more". A
 * paragraph that mounted while it was still streaming starts open and stays
 * open, so text the reader watched arrive never snaps shut under them. The
 * choice lives in the disclosure store, so remounting into history keeps it.
 */
function LongParagraph({ text, tokens, storeKey, live, fadeColor }: LongParagraphProps) {
  const { language } = useEnhancerPreferences();
  const { touch } = useInputCapabilities();
  const size = blockProseBase(tokens.typography);
  const [liveAtMount] = useState(live);
  const [open, setOpen] = useDisclosure(storeKey, liveAtMount);
  useLayoutEffect(() => {
    if (liveAtMount && getDisclosure(storeKey) === undefined) setDisclosure(storeKey, true);
  }, [liveAtMount, storeKey]);
  return (
    <FoldedText
      id={storeKey}
      language={resolveLanguage(language)}
      tokens={tokens}
      line={variantMetrics("compact", size, false, true).bodyLineHeight}
      limit={CLAMPED_LINES}
      expanded={open}
      fadeColor={fadeColor}
      touch={touch}
      animate={false}
      onToggle={() => setOpen(!open)}
    >
      <MarkdownView text={text} tokens={tokens} variant="compact" collapseCode quiet size={size} />
    </FoldedText>
  );
}

interface BodyRunViewProps {
  run: BodyRun;
  fadeColor: string;
  tokens: ExtendedThemeTokens;
  storeKey: string;
  live: boolean;
}

const BodyRunView = memo(
  function BodyRunView({ run, tokens, storeKey, live, fadeColor }: BodyRunViewProps) {
    // Fenced code starts folded as `ts · 24 lines ›` (plan §3.4 item 4).
    if (!run.long) return <MarkdownView text={run.text} tokens={tokens} variant="compact" collapseCode quiet size={blockProseBase(tokens.typography)} />;
    return <LongParagraph fadeColor={fadeColor} text={run.text} tokens={tokens} storeKey={storeKey} live={live} />;
  },
  (a, b) =>
    a.run.text === b.run.text &&
    a.run.long === b.run.long &&
    a.fadeColor === b.fadeColor &&
    a.tokens === b.tokens &&
    a.storeKey === b.storeKey &&
    a.live === b.live,
);

function SectionBody({
  fadeColor,
  body,
  tokens,
  storeKey,
  live,
}: {
  body: string;
  fadeColor: string;
  tokens: ExtendedThemeTokens;
  storeKey: string;
  live: boolean;
}) {
  const runs = useMemo(() => splitBodyRuns(body), [body]);
  return (
    <View style={styles.sectionBody}>
      {runs.map((run, index) => (
        <BodyRunView
          // Offsets are stable while the body grows; earlier runs keep their key.
          key={run.offset}
          run={run}
          fadeColor={fadeColor}
          tokens={tokens}
          storeKey={`${storeKey}:${run.offset}`}
          // Only the newest run of a streaming section is still growing.
          live={live && index === runs.length - 1}
        />
      ))}
    </View>
  );
}

// --- Sections --------------------------------------------------------------

interface SectionViewProps {
  section: ReasoningSection;
  fadeColor: string;
  tokens: ExtendedThemeTokens;
  compact: boolean;
  storeKey: string;
  live: boolean;
}

/**
 * One step: a 14/500 title with no number over its Markdown body, in the
 * row's text column with no rule or box (S7 §3.2). The title row carries a copy button for the
 * section's own text — revealed on hover where the pointer can hover, and
 * always shown (muted) on touch, where the body only exists once expanded.
 */
function SectionViewBody({ section, tokens, compact, storeKey, live, fadeColor }: SectionViewProps) {
  const capabilities = useInputCapabilities(compact);
  const { hovered, hoverProps } = useHover();
  const copySource = useCallback(
    () => copyTextOf(section.title ? `${section.title}\n\n${section.body}` : section.body),
    [section],
  );
  if (section.title === null) {
    return <SectionBody fadeColor={fadeColor} body={section.body} tokens={tokens} storeKey={storeKey} live={live} />;
  }
  const { visible: showCopy, focusProps } = useTimelineActionVisibility(!capabilities.hover || hovered);
  return (
    <View style={styles.section}>
      <Pressable accessible={false} focusable={false} {...hoverProps} style={styles.sectionTitleRow}>
        <Text
          selectable {...selectionColorProps()}
          style={[
            styles.sectionTitle,
            {
              color: tokens.foreground,
              fontFamily: tokens.fontUi,
              fontSize: tokens.typography.block.label.size,
              lineHeight: tokens.typography.block.label.lineHeight,
            },
          ]}
        >
          {section.title}
        </Text>
        {/* Always laid out, only hidden, so revealing it moves nothing. */}
        <View {...focusProps} style={showCopy ? null : styles.hidden} pointerEvents={showCopy ? "auto" : "none"}>
          <CopyButton timelineAction text={copySource} tokens={tokens} label="Copy section" />
        </View>
      </Pressable>
      {section.body ? (
        <SectionBody fadeColor={fadeColor} body={section.body} tokens={tokens} storeKey={storeKey} live={live} />
      ) : null}
    </View>
  );
}

// A finished section's text never changes again, so it never re-renders
// while later sections stream in (plan §3.4 item 5).
const SectionView = memo(
  SectionViewBody,
  (a, b) =>
    a.section.title === b.section.title &&
    a.section.body === b.section.body &&
    a.fadeColor === b.fadeColor &&
    a.tokens === b.tokens &&
    a.compact === b.compact &&
    a.storeKey === b.storeKey &&
    a.live === b.live,
);

interface ReasoningSectionsViewProps {
  fadeColor?: string;
  segmentation: ReasoningSegmentation;
  tokens: ExtendedThemeTokens;
  /** Prefix for the long-paragraph disclosure keys. */
  storeKey: string;
  streaming?: boolean;
  compact?: boolean;
}

/** The expanded body for a segmentation: sections, or one prose body. */
export function ReasoningSectionsView({
  segmentation,
  tokens,
  storeKey,
  streaming = false,
  compact = false,
  fadeColor = tokens.v2.surface0,
}: ReasoningSectionsViewProps) {
  if (segmentation.kind === "prose") {
    return (
      <SectionBody fadeColor={fadeColor} body={segmentation.body} tokens={tokens} storeKey={`${storeKey}:p`} live={streaming} />
    );
  }
  const last = segmentation.sections.length - 1;
  return (
    <View style={styles.sections}>
      {segmentation.sections.map((section, index) => (
        <SectionView
          // Sections only append; a position names the same step throughout.
          key={index}
          section={section}
          fadeColor={fadeColor}
          tokens={tokens}
          compact={compact}
          storeKey={`${storeKey}:s${index}`}
          live={streaming && index === last}
        />
      ))}
    </View>
  );
}

interface ReasoningSectionsProps {
  /** Raw reasoning text; segmented here. */
  text: string;
  tokens: ExtendedThemeTokens;
  /** Stable id for the block, e.g. `${agentId}:${callId}`; keys the long-paragraph toggles. */
  storeKey?: string;
  streaming?: boolean;
  compact?: boolean;
}

/**
 * The reasoning body on its own, for any card that holds a thought — the
 * `thinking` tool's expanded body among them — so there is one reasoning
 * style. Unframed: the host card supplies the border.
 */
export function ReasoningSections({
  text,
  tokens,
  storeKey = "reasoning",
  streaming = false,
  compact = false,
}: ReasoningSectionsProps) {
  const segmentation = useMemo(() => segmentReasoning(text, { streaming }), [text, streaming]);
  return (
    <View {...surfaceProps(selectionSurface)} style={selectableSurface}>
      <ReasoningSectionsView
        segmentation={segmentation}
        tokens={tokens}
        storeKey={storeKey}
        streaming={streaming}
        compact={compact}
      />
    </View>
  );
}

// --- Card ------------------------------------------------------------------

export interface ReasoningCardProps {
  timelineCard?: boolean;
  cardPosition?: CardPosition;
  segmentation: ReasoningSegmentation;
  /** Whether the model is still thinking. */
  streaming: boolean;
  /** Observed duration; null when this client did not watch the stream. */
  durationMs: number | null;
  expanded: boolean;
  onToggle(): void;
  tokens: ExtendedThemeTokens;
  compact?: boolean;
  /** Disclosure key of the card; prefixes the keys of its inner toggles. */
  storeKey: string;
  /** What "copy" puts on the clipboard: the whole thought. */
  copyText: string;
  translation?: { agentId: string; theme: PluginTheme };
}

/**
 * A thought as one line that opens into its sections (plan §3.4, §3.6).
 * The disclosure header follows the stream, with a running dot and a
 * preview of the latest thought. The body is mounted only while expanded.
 *
 * The only motion is the `RunningDot`, mounted while thinking, and the body's
 * fade-in on expansion.
 */
export function ReasoningCard(props: ReasoningCardProps) {
  if (!props.translation) return <ReasoningCardContent {...props} />;
  return <InlineTranslation agentId={props.translation.agentId} kind="reasoning" text={copyTextOf(props.copyText)} streaming={props.streaming}>
    {(inline) => <ReasoningCardContent {...props} inline={inline} />}
  </InlineTranslation>;
}

function ReasoningPreview({ text, streaming, tokens, translation }: {
  text: string; streaming: boolean; tokens: ExtendedThemeTokens; translation?: { agentId: string; theme: PluginTheme };
}) {
  if (!translation || !text) return <ReasoningPreviewContent text={text} streaming={streaming} tokens={tokens} />;
  return <InlineTranslation agentId={translation.agentId} kind="reasoning" text={text} streaming={streaming}>
    {(inline) => <ReasoningPreviewContent text={text} streaming={streaming} tokens={tokens} translation={translation} inline={inline} />}
  </InlineTranslation>;
}

function ReasoningPreviewContent({ text, streaming, tokens, translation, inline }: {
  text: string; streaming: boolean; tokens: ExtendedThemeTokens;
  translation?: { agentId: string; theme: PluginTheme }; inline?: InlineTranslationState;
}) {
  const shown = inlineTranslationText(inline) ?? text;
  const translationStreaming = inlineTranslationStreaming(inline);
  return <>
    <HoverPreviewHeader tokens={tokens} streaming={streaming} translate={inline && translation ? <InlineTranslateButton state={inline} theme={translation.theme} testID="reasoning-preview-translate" timeline /> : null}>
      <View style={styles.previewActions}>
        <ToolbarCopyButton text={text} tokens={tokens} label="Copy thought" />
      </View>
    </HoverPreviewHeader>
    <HoverPreviewBody streaming={streaming}>
      {inline && translation ? <InlineTranslationNotice state={inline} theme={translation.theme} /> : null}
      <View style={inlineTranslationPending(inline) ? { opacity: 0.55 } : undefined}>
        <MarkdownView text={shown} tokens={tokens} variant="compact" quiet streaming={streaming || translationStreaming} size={blockProseBase(tokens.typography)} />
      </View>
    </HoverPreviewBody>
  </>;
}

function ReasoningCardContent({ timelineCard = false, cardPosition, segmentation: originalSegmentation, streaming, durationMs, expanded: expandedProp, onToggle, tokens, compact = false, storeKey, copyText, translation, inline }: ReasoningCardProps & { inline?: InlineTranslationState }) {
  const translationSettings = useTranslationSettingsState();
  const showTranslate = Boolean(translation && inline) && (translationSettings.status !== "ready" || translationSettings.values.enabled);
  const translated = inlineTranslationText(inline);
  const translationStreaming = inlineTranslationStreaming(inline);
  const segmentation = useMemo(() => translated === null ? originalSegmentation : segmentReasoning(translated), [originalSegmentation, translated]);
  const label = reasoningHeaderText(segmentation, streaming, durationMs);
  const { language } = useEnhancerPreferences();
  // A finished one-sentence thought is all on the row already: nothing to open.
  const budget = compact ? DISCLOSURE_HEADER.targetBudget.compact : DISCLOSURE_HEADER.targetBudget.desktop;
  const inert =
    !streaming &&
    originalSegmentation.kind === "prose" &&
    plainInline(originalSegmentation.body) === reasoningHeaderText(originalSegmentation, streaming, durationMs).preview &&
    fitsRow(reasoningHeaderText(originalSegmentation, streaming, durationMs).preview, budget);
  const expanded = expandedProp && !inert;
  // Owned here, not by the row: an opened card moves the row into `StickyCard`.
  const scrollAnchor = useScrollAnchor(expanded);
  const { copy } = useCopy();
  const copySource = useCallback(() => copyTextOf(copyText), [copyText]);
  const onLongPress = useCallback(() => {
    const value = copySource();
    if (value) void copy(value, { feedback: "toast", label: "Copy thought" });
  }, [copy, copySource]);

  // The row alone while collapsed; the opened body is its sibling, so the row
  // keeps its place in the tree (and its hover) across the toggle.
  const header = (
    <DisclosureHeader
      expanded={expanded}
      onToggle={onToggle}
      scrollAnchor={scrollAnchor}
      card={timelineCard}
      previewKey={`${storeKey}:preview`}
      detailsTitle={label.preview || toolbarLabel(label.verb, language)}
      detailsSubtitle={[streaming ? "Thinking" : "Completed", ...label.meta]}
      detailsTone={streaming ? "accent" : "muted"}
      detailsIcon="Lightbulb"
      copyItems={() => [{ id: "text", label: "Copy", icon: "Copy", text: copySource() }]}
      tokens={tokens}
      compact={compact}
      inert={inert}
      icon={
        streaming ? (
          <RunningDot color={tokens.accent} accessibilityLabel="Thinking" />
        ) : (
          <RowIcon name="Lightbulb" />
        )
      }
      iconIsStatus={streaming}
      tone={streaming ? "active" : "quiet"}
      verb={toolbarLabel(label.verb, language)}
      target={
        label.preview ? (
          <RowText
            part="target"
            selectable={false}
            numberOfLines={1}
            style={[
              styles.preview,
              unselectable,
              {
                fontFamily: tokens.fontUi,
                fontSize: tokens.typography.block.label.size,
                lineHeight: tokens.typography.block.label.lineHeight,
              },
            ]}
          >
            {label.preview}
          </RowText>
        ) : undefined
      }
      meta={label.meta.map((part) => toolbarLabel(part, language))}
      actionsActive={inlineTranslationLoading(inline)}
      actionsOnTouch={showTranslate}
      actions={<>
        <ToolbarCopyButton text={copySource} tokens={tokens} label="Copy thought" />
        {showTranslate && translation && inline ? <InlineTranslateButton state={inline} theme={translation.theme} testID="reasoning-translate" timeline /> : null}
      </>}
      onLongPress={onLongPress}
      accessibilityLabel={label.preview ? `${label.verb}: ${label.preview}` : label.verb}
      previewContent={() => (
        <ReasoningPreview text={copySource()} streaming={streaming} tokens={tokens} translation={translation} />
      )}
    />
  );
  const notice = inline && translation ? <InlineTranslationNotice state={inline} theme={translation.theme} /> : null;
  // Closed (or with nothing to open), the header carries a finished translation; a failure or wait shows under it.
  const body = expanded ? (
    <FadeIn>
      <View {...surfaceProps(selectionSurface)} style={[styles.body, selectableSurface, timelineCard && { paddingHorizontal: space.md }]}>
        {notice}
        <View style={inlineTranslationPending(inline) ? { opacity: 0.55 } : undefined}>
        <ReasoningSectionsView
          segmentation={segmentation}
          fadeColor={timelineCard ? tokens.v2.surfaceCode : tokens.v2.surface0}
          tokens={tokens}
          storeKey={storeKey}
          streaming={streaming || translationStreaming}
          compact={compact}
        />
        </View>
      </View>
    </FadeIn>
  ) : notice;

  const Frame = timelineCard ? View : React.Fragment;
  const frameProps = timelineCard ? { style: timelineCardSurface(tokens, cardPosition) } : {};
  // A long opened thought pins its row on a host with the sticky API (S6).
  if (expanded && STICKY_SUPPORTED) {
    return (
      <Frame {...frameProps}>
        <StickyCard cardPosition={cardPosition} tokens={tokens} compact={compact} card={timelineCard} header={header}>{body}</StickyCard>
      </Frame>
    );
  }
  return (
    <Frame {...frameProps}>
      {header}
      {body}
    </Frame>
  );
}

// --- Static data -----------------------------------------------------------

interface ReasoningTraceProps {
  data: ReasoningTraceData;
  tokens: ExtendedThemeTokens;
  defaultExpanded?: boolean;
  compact?: boolean;
}

/** `ReasoningTraceData` steps as a segmentation: titled steps are sections. */
export function segmentationFromTrace(data: ReasoningTraceData): ReasoningSegmentation {
  const sections = data.steps.map((step): ReasoningSection => {
    const code = step.codeSnippet
      ? `\n\n\`\`\`${step.codeSnippet.language}\n${step.codeSnippet.code}\n\`\`\``
      : "";
    return { title: step.title?.trim() || null, body: `${step.content}${code}`.trim() };
  });
  const steps = sections.filter((section) => section.title !== null).length;
  if (steps === 0) {
    return { kind: "prose", body: sections.map((section) => section.body).join("\n\n") };
  }
  return { kind: "sections", sections, steps };
}

/**
 * A `ReasoningTraceData` (the showcase and any static source) drawn as the
 * same card. Token counts, models and step numbers in the data are not
 * shown; a recorded `durationMs` is, since it is part of the data rather
 * than an estimate.
 */
export function ReasoningTrace({
  data,
  tokens,
  defaultExpanded = false,
  compact = false,
}: ReasoningTraceProps) {
  const storeKey = `trace:${data.id}`;
  const [expanded, setExpanded] = useDisclosure(storeKey, defaultExpanded);
  const segmentation = useMemo(() => segmentationFromTrace(data), [data]);
  const copyText = useMemo(() => reasoningText(segmentation), [segmentation]);
  return (
    <ReasoningCard
      segmentation={segmentation}
      streaming={data.status === "thinking"}
      durationMs={data.durationMs > 0 ? data.durationMs : null}
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
      tokens={tokens}
      compact={compact}
      storeKey={storeKey}
      copyText={copyText}
    />
  );
}

const styles = StyleSheet.create({
  previewActions: { flexDirection: "row", justifyContent: "flex-end" },
  // The live preview takes the row's free width and ends in an ellipsis.
  preview: {
    flex: 1,
    minWidth: 0,
    fontSize: TYPE.label.size,
    lineHeight: TYPE.label.lineHeight,
  },
  // The thought, in the row's text column: no box, no rule (S7 3.2).
  body: {
    paddingLeft: DISCLOSURE_HEADER.textColumn,
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  sections: {
    gap: space.md,
  },
  section: {
    gap: space.xs,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  sectionTitle: {
    flex: 1,
    fontSize: TYPE.label.size,
    lineHeight: TYPE.label.lineHeight,
    fontWeight: "500",
  },
  sectionBody: {
    gap: space.sm,
  },
  hidden: {
    opacity: 0,
  },
});
