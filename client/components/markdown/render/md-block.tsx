import React, { Component, memo, useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { perfCount, perfOn } from "../../../debug/perf";
import type { Token } from "../../../vendor/marked";
import { lexBlock } from "../lex";
import { hairline } from "../../../ui/tokens/platform";
import { renderBlocks } from "./blocks";
import { nextReuse, type NodeReuse } from "./reuse";
import type { RenderContext } from "./context";
import { BlockSelection, blockSelectionPlatform, selectableBlock } from "./block-selection";
import { firstLinePosition, replyTranslationCard } from "./first-line";

export interface MdBlockProps {
  /** The block's source; for the streaming tail, already repaired. */
  raw: string;
  /** The tail of a reply that is still streaming. */
  open: boolean;
  first: boolean;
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
function MdBlockBody({ raw, open, first, openingRuleMargin, replyAction, context, id }: MdBlockProps) {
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

  const tokens = lexBlock(raw, open, context.codexDirectives === true);
  // While the block is the open tail, the parts a chunk left alone keep what
  // was drawn for them. A link definition or a footnote changes how text
  // before it reads, so a block holding one is drawn whole every time.
  const drawn = useRef<{ context: RenderContext; nodes: NodeReuse["next"] } | null>(null);
  const reuse = nextReuse(drawn, context, open && !hasReferences(tokens, raw));
  const nodes = renderBlocks(tokens, context, id, { first, open, reuse, openingRuleMargin });
  const gutter = context.replyGutter ?? 0;
  const bleed = context.replyGutter !== undefined && tokens.some((token) => replyTranslationCard(token) === "card");
  const content = context.blockSelection !== false && blockSelectionPlatform() && selectableBlock(tokens)
    ? <BlockSelection source={raw} blocks={tokens} tokens={context.tokens}>{nodes}</BlockSelection>
    : nodes;
  const position = replyAction ? firstLinePosition(raw, {
    metrics: context.metrics, ruleHeight: Number(hairline(context.tokens.platform).height ?? 1),
    monoLineHeight: context.tokens.typography.mono.lineHeight, first, codexDirectives: context.codexDirectives,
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
    prev.open === next.open &&
    prev.first === next.first &&
    prev.openingRuleMargin === next.openingRuleMargin &&
    prev.replyAction === next.replyAction &&
    prev.context === next.context &&
    prev.id === next.id
  );
}

let nativeProseMissing = false;

/** True once a block has failed to mount the host's native Markdown view on this app. */
export function hostLacksNativeProse(): boolean {
  return nativeProseMissing;
}

/**
 * An iOS app that has not registered the host's `EnrichedMarkdownText` view
 * config throws "View config getter callback for component `EnrichedMarkdownText`
 * must be a function" on mount; the block is drawn again as plain prose.
 */
type Boundary = React.Component<MdBlockProps, { error?: unknown }>;
// A constructor, not a class: Hermes compiles no class syntax. Component's
// prototype is what makes React run it as an error boundary.
function NativeProseFallback(this: Boundary) {
  this.state = {};
}
NativeProseFallback.prototype = Object.create(Component.prototype);
NativeProseFallback.getDerivedStateFromError = (error: unknown) => ({ error });
NativeProseFallback.prototype.render = function render(this: Boundary) {
  const { error } = this.state;
  if (error === undefined) return <MdBlockBody {...this.props} />;
  if (!/EnrichedMarkdown/.test(String((error as Error | undefined)?.message ?? error))) throw error;
  nativeProseMissing = true;
  return <MdBlockBody {...this.props} context={{ ...this.props.context, plainProse: true }} />;
};

export const MdBlock = memo(
  Platform.OS === "ios" ? (NativeProseFallback as unknown as React.ComponentType<MdBlockProps>) : MdBlockBody,
  sameBlock,
);
