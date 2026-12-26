import React, { memo, useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { perfCount, perfOn } from "../../../debug/perf";
import type { Token } from "../../../vendor/marked";
import { lexBlock } from "../lex";
import { hairline } from "../../../ui/tokens/platform";
import { renderBlocks } from "./blocks";
import { nextReuse, type NodeReuse } from "./reuse";
import type { RenderContext } from "./context";
import { BlockSelection, blockSelectionPlatform, selectableBlock } from "./block-selection";
import { bleedsReplyGutter, firstLinePosition, replyTranslationCard } from "./first-line";
import { turnPhaseTag } from "../turn-phase";
import { TurnPhaseChip } from "./turn-phase-chip";

export interface MdBlockProps {
  /** The block's source; for the streaming tail, already repaired. */
  raw: string;
  /** The link definitions it uses from other blocks (`blockReferences`). */
  references?: string;
  /** The tail of a reply that is still streaming. */
  open: boolean;
  first: boolean;
  /** First block inside this MarkdownView (may align with the reply translate button). */
  leading: boolean;
  openingRuleMargin: number;
  replyAction?: React.ReactNode;
  context: RenderContext;
  /** Key prefix for the nodes inside, unique within the message. */
  id: string;
}

/**
 * One block of a message. Memoised on its source, its open state and the
 * render context, so a block that is finished renders once and then never
 * again while the rest of the reply streams in (plan §3.1 item 3).
 */
function MdBlockBody({ raw, references, open, first, leading, openingRuleMargin, replyAction, context, id }: MdBlockProps) {
  // Debug only: a block rendering again after it rendered as a finished
  // (non-tail) block is the cost this component exists to remove.
  const finishedBefore = useRef(false);
  if (perfOn()) {
    perfCount("md.blockRender");
    if (finishedBefore.current && !open) perfCount("md.finalRerender");
  }
  useEffect(() => {
    finishedBefore.current = !open;
  });

  // A Feishu turn phase tag opens the reply only: its first block, in an
  // assistant reply from any provider (the bridge drives Claude, Grok and
  // others, not only Codex).
  const phase = first && context.assistantReply === true ? turnPhaseTag(raw) : null;
  const source = phase ? phase.rest : raw;
  const tokens = lexBlock(source, open, context.directives ?? "none", references);
  // While the block is the open tail, the parts a chunk left alone keep what
  // was drawn for them. A link definition or a footnote changes how text
  // before it reads, so a block holding one is drawn whole every time.
  const drawn = useRef<{ context: RenderContext; nodes: NodeReuse["next"] } | null>(null);
  const reuse = nextReuse(drawn, context, open && !hasReferences(tokens, source));
  const body = renderBlocks(tokens, context, id, { first, open, reuse, openingRuleMargin });
  // The chip and the body share a column of their own with the block gap, so
  // the chip's pull-up holds inside any wrapper (block selection, the reply
  // translate frame) that has no gap of its own.
  const nodes = phase
    ? [<View key={`${id}-phase`} style={{ gap: context.metrics.blockGap }}>
      <TurnPhaseChip phase={phase.phase} context={context} tight={body.length > 0} />
      {body}
    </View>]
    : body;
  const gutter = context.replyGutter ?? 0;
  const bleed = context.replyGutter !== undefined && !openingRuleMargin && tokens.some((token) =>
    replyTranslationCard(token) === "card" || (!leading && !replyAction && bleedsReplyGutter(token)));
  const content = context.blockSelection !== false && blockSelectionPlatform() && selectableBlock(tokens)
    ? <BlockSelection source={raw} blocks={tokens} tokens={context.tokens}>{nodes}</BlockSelection>
    : nodes;
  const position = replyAction ? firstLinePosition(raw, {
    metrics: context.metrics, ruleHeight: Number(hairline(context.tokens.platform).height ?? 1),
    monoLineHeight: context.tokens.typography.mono.lineHeight, first, directives: context.directives,
  }) : null;
  const framed = bleed || position ? <View style={{ position: "relative", marginRight: bleed ? -gutter : undefined }}>
    {content}
    {position ? <View testID="reply-prose-action-anchor" style={{ position: "absolute", right: -gutter, top: position.center - gutter / 2 }}>
      {replyAction}
    </View> : null}
  </View> : content;
  if (Platform.OS === "web") return <span data-bcblock="" style={{ display: "contents" }}>{framed}</span>;
  return <>{framed}</>;
}

/** marked keeps the block's link definitions beside its tokens, wherever they sit. */
function hasReferences(tokens: readonly Token[], raw: string): boolean {
  const links = (tokens as { links?: Record<string, unknown> }).links;
  if (links) for (const _ in links) return true;
  return raw.includes("[^");
}

function sameBlock(prev: MdBlockProps, next: MdBlockProps): boolean {
  return (
    prev.raw === next.raw &&
    prev.references === next.references &&
    prev.open === next.open &&
    prev.first === next.first &&
    prev.leading === next.leading &&
    prev.openingRuleMargin === next.openingRuleMargin &&
    prev.replyAction === next.replyAction &&
    prev.context === next.context &&
    prev.id === next.id
  );
}

export const MdBlock = memo(MdBlockBody, sameBlock);
