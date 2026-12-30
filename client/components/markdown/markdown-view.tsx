import React, { createContext, useCallback, useContext, useMemo, useRef } from "react";
import { Platform, View } from "react-native";
import type { ExtendedThemeTokens } from "../theme-tokens";
import { selectionSurface } from "../selection-actions";
import { codeSurface } from "../host-font-escape";
import { surfaceProps } from "../view-props";
import { perfOn, probeMarkdown } from "../../debug/perf";
import { createBlockCache, splitBlocks, type BlockCache } from "./blocks";
import type { Links } from "../../vendor/marked";
import { blockKind, blockReferences, directiveMode, lexBlock, warmLexer, type DirectiveMode } from "./lex";
import { repairTail } from "./repair";
import type { RenderContext } from "./render/context";
import { useLinkServices } from "../use-link-card";
import { anchorsReplyTranslation } from "./render/first-line";
import { MentionModalHost } from "./render/mention-span";
import { MdBlock } from "./render/md-block";
import { buildStyles, variantMetrics, type MarkdownTextTone, type MarkdownVariant } from "./render/styles";
import { TextZoomContext, useZoomedTokens } from "../../ui/text-zoom";
import { markdownTapProps, tableTapProps } from "./render/selection-taps";
import { SelectionTranslationContext, bindSelectionScopeElement, selectionScopeDataSet } from "../../translation/selection";

export { MARKDOWN_VARIANTS, type MarkdownTextTone, type MarkdownVariant } from "./render/styles";

/**
 * True inside native details panels and the web drawer: block prose (a view given `size`)
 * reads at the timeline's body size there, the reply's content size without
 * the block size setting or `quiet`'s step down. `quiet` still mutes it.
 */
export const TimelineProseContext = createContext(false);

export interface MarkdownViewProps {
  lineStart?: number;
  onLocation?(y: number): void;
  text: string;
  /** Interpret structured directives in an assistant reply. */
  codexDirectives?: boolean;
  /**
   * An assistant reply, from any provider: the Feishu bridge's markup in it is
   * drawn (an opening turn phase tag as a status chip, a `feishu-decision`
   * block as a card). User messages and other prose leave it as written.
   */
  assistantReply?: boolean;
  /** Optional inline decoration, leaving Markdown layout and parsing intact. */
  renderText?(text: string): React.ReactNode;
  /** False for a continuation row of the same reply. */
  firstBlock?: boolean;
  /** Spacing adjustment below an opening rule that marks a timeline message boundary. */
  openingRuleMargin?: number;
  /** A new list row continues the preceding tight list's item spacing. */
  listContinuation?: boolean;
  tokens: ExtendedThemeTokens;
  variant: MarkdownVariant;
  /**
   * The reply is still being written: the last block is repaired before it is
   * drawn (unclosed `**`, a lone `-`, a table header without its delimiter)
   * and its open code fence is not sent for highlighting yet.
   */
  streaming?: boolean;
  /** Compact only: fenced code starts folded to a one-line summary. */
  collapseCode?: boolean;
  /** `layout.compact`: the touch layout's wider block gap. */
  compact?: boolean;
  /** One step quieter: muted text a size down (a thought, not the answer). */
  quiet?: boolean;
  /** Warning displays system/API error replies in a tinted card. */
  tone?: MarkdownTextTone;
  /** Extra trailing padding inside a warning card to clear an overlaid corner action. */
  warningActionInset?: number;
  /** Whether native double-tap block selection is enabled. */
  blockSelection?: boolean;
  replyGutter?: number;
  replyProseAction?: React.ReactNode;
  /**
   * Metrics base instead of the reply's content size. Tool and thought prose
   * pass `blockProseBase`, which equals the content size at the default block
   * size and grows with the setting.
   */
  size?: number;
  /** The timeline reply’s file images, including across virtual rows. */
  imagePaths?: readonly string[];
  /** Press on a file path in the prose. */
  onRevealPath?: (path: string, onMissing?: () => void) => void;
  /** Debug only: names this message so the perf probes can track it across chunks. */
  probeId?: string;
}

// Off the render path, once the plugin has loaded: see `warmLexer`.
if (typeof setTimeout === "function") setTimeout(warmLexer, 0);

/** Distinguishes mounted views for the flip probe. */
let mountSerial = 0;

interface Split {
  blocks: string[];
  /** The tail as drawn; equals the last block unless the reply streams. */
  tail: string;
  /** Link definitions anywhere in the message. */
  links: Links;
}

function split(text: string, cache: BlockCache, streaming: boolean, directives: DirectiveMode): Split {
  const blocks = splitBlocks(text, cache, directives, streaming);
  const last = blocks[blocks.length - 1] ?? "";
  return { blocks, tail: streaming ? repairTail(last) : last, links: cache.links };
}

/**
 * Markdown on marked (plan §3.1). The message is split into blocks once per
 * text change, reusing the blocks a previous call proved final; each block is
 * its own memoised component keyed by position, so while a reply streams only
 * the tail re-renders.
 */
export function MarkdownView({
  lineStart,
  onLocation,
  text,
  codexDirectives = false,
  assistantReply = false,
  renderText,
  firstBlock = true,
  openingRuleMargin = 0,
  listContinuation = false,
  tokens: given,
  variant,
  streaming = false,
  collapseCode = false,
  compact = false,
  quiet = false,
  tone = "default",
  warningActionInset,
  blockSelection = true,
  replyGutter,
  replyProseAction,
  size,
  onRevealPath,
  imagePaths,
  probeId,
}: MarkdownViewProps) {
  // The phone drawer's pinch zoom, when inside it.
  const tokens = useZoomedTokens(given);
  // Any assistant reply may carry `::browser-complete`; the rest of the Codex
  // directive set stays gated on a Codex-family provider.
  const directives = directiveMode(codexDirectives, assistantReply);
  // One cache per message, owned by this component: never shared with
  // another reply that streams at the same time.
  const cacheRef = useRef<{ directives: DirectiveMode; cache: BlockCache } | null>(null);
  if (cacheRef.current === null || cacheRef.current.directives !== directives) cacheRef.current = { directives, cache: createBlockCache() };
  const cache = cacheRef.current.cache;
  // The flip probe compares a view with its own previous parse. `probeId`
  // names the message by timestamp, and several replies can share a
  // millisecond (seen on web history-100: 41 "flips" between unrelated
  // replies), so each mounted view counts under its own serial.
  const instanceRef = useRef<{ probeId: string; instance: string } | null>(null);
  if (probeId !== undefined && instanceRef.current?.probeId !== probeId) {
    mountSerial += 1;
    instanceRef.current = { probeId, instance: `${probeId}#${mountSerial}` };
  }
  const instance = probeId === undefined ? undefined : instanceRef.current?.instance;

  const { blocks, tail, links: definitions } = useMemo(() => {
    if (!perfOn()) return split(text, cache, streaming, directives);
    let result: Split = { blocks: [], tail: "", links: {} };
    probeMarkdown(instance, text, (source) => {
      result = split(source, cache, streaming, directives);
      const last = result.blocks.length - 1;
      const kinds = result.blocks.map((raw, index) => ({
        kind: blockKind(
          index === last ? lexBlock(result.tail, streaming, directives) : lexBlock(raw, false, directives),
        ),
      }));
      // A tail the repair held back entirely (a lone `#` or `-`) draws
      // nothing; its first real kind is an appearance, not a flip.
      while (kinds.length > 0 && kinds[kinds.length - 1]?.kind === "empty") kinds.pop();
      return kinds;
    });
    return result;
  }, [text, cache, streaming, instance, directives]);

  // Sizes follow the host's content size (S7 §2.3); the metrics object is
  // cached per input, so the context — and every finished block — stays put
  // while the reply streams.
  const timelineProse = useContext(TimelineProseContext) && size !== undefined;
  const zoom = useContext(TextZoomContext);
  const scaledSize = size !== undefined && typeof zoom !== "number" ? Math.round(size * zoom.scale) : size;
  const metrics = timelineProse
    ? variantMetrics(variant, tokens.typography.content.size, compact)
    : variantMetrics(variant, scaledSize ?? tokens.typography.content.size, compact, quiet);
  const styles = useMemo(() => buildStyles(tokens, variant, metrics, quiet, tone), [tokens, variant, metrics, quiet, tone]);
  // iOS only: elsewhere prose is the same `Text` either way, and the context
  // must stay put when the reply settles so finished blocks are not redrawn.
  const plainProse = Platform.OS === "ios" && (streaming || renderText !== undefined);
  // Read once per reply and handed to its links: a link holds no hooks of its own.
  const links = useLinkServices(tokens);
  const context = useMemo<RenderContext>(
    () => ({
      styles,
      tokens,
      metrics,
      variant,
      collapseCode,
      plainProse,
      directives,
      assistantReply,
      blockSelection,
      replyGutter,
      onRevealPath,
      imagePaths,
      renderText,
      links,
    }),
    [styles, tokens, metrics, variant, collapseCode, plainProse, directives, assistantReply, blockSelection, replyGutter, onRevealPath, imagePaths, renderText, links],
  );

  // A streamed chunk changes the tail and leaves every block before it as it
  // was: those keep the element drawn before, so a chunk costs the blocks it
  // changed, not one element and one memo check per block of the reply.
  const drawn = useRef<DrawnBlocks | null>(null);
  // Keep logical block boundaries on iOS too: double tapping a paragraph
  // must never select the neighbouring paragraphs of a native prose batch.
  const displayBlocks = useMemo(() =>
    blocks.map((block, index) => index === blocks.length - 1 ? tail : block), [blocks, tail]);
  // `[label]` often has its address at the end of the message, blocks away.
  const references = useMemo(() =>
    displayBlocks.map((block) => blockReferences(block, definitions)), [displayBlocks, definitions]);
  const nodes = useMemo(() => {
    const before = drawn.current?.context === context && drawn.current.firstBlock === firstBlock ? drawn.current.blocks : null;
    const last = displayBlocks.length - 1;
    const openingRule = openingRuleMargin !== 0 ? displayBlocks.findIndex((block) => block.trim() !== "") : -1;
    const leadingContent = displayBlocks.findIndex((raw, index) =>
      lexBlock(raw, streaming && index === last, directives, references[index]).some((token) =>
        token.type !== "space" && token.type !== "def" && token.type !== "hr"));
    const actionIndex = replyProseAction ? displayBlocks.findIndex((raw, index) =>
      lexBlock(raw, streaming && index === last, directives, references[index]).some(anchorsReplyTranslation)) : -1;
    const next = displayBlocks.map((raw, index): DrawnBlock => {
      const open = streaming && index === last;
      const ruleMargin = index === openingRule ? openingRuleMargin : 0;
      const replyAction = index === actionIndex ? replyProseAction : undefined;
      const leading = index === leadingContent;
      const refs = references[index] ?? "";
      const previous = before?.[index];
      if (previous && previous.raw === raw && previous.references === refs && previous.open === open && previous.ruleMargin === ruleMargin && previous.replyAction === replyAction && previous.leading === leading) return previous;
      return {
        raw,
        references: refs,
        open,
        leading,
        ruleMargin,
        replyAction,
        node: (
          <MdBlock key={`b${index}`} id={`b${index}`} raw={raw} references={refs} open={open} first={firstBlock && index === 0}
            leading={leading} openingRuleMargin={ruleMargin} replyAction={replyAction} context={context} />
        ),
      };
    });
    drawn.current = { context, firstBlock, blocks: next };
    return next.map((block) => block.node);
  }, [displayBlocks, references, streaming, context, firstBlock, openingRuleMargin, replyProseAction, directives]);

  const location = useMemo(() => {
    if (!lineStart) return -1;
    let line = 1;
    return displayBlocks.findIndex((raw, index) => {
      line += raw.split("\n").length - 1;
      return line > lineStart || (index === displayBlocks.length - 1 && line === lineStart);
    });
  }, [displayBlocks, lineStart]);

  // On web the selection bar is DOM and reads the conversation a selection
  // belongs to from the surface it was made in.
  // The element itself carries the scope and its translator (React Native Web
  // hands the DOM node to the ref); the attributes only mark it for `closest`.
  const scope = useContext(SelectionTranslationContext);
  const web = Platform.OS === "web";
  const scopeData = web ? selectionScopeDataSet(scope) : null;
  const surface = metrics.mono ? surfaceProps(selectionSurface, codeSurface) : selectionSurface;
  const bindScope = useCallback((node: View | null) => {
    if (!node || !scope) return;
    bindSelectionScopeElement(node, scope);
    return () => bindSelectionScopeElement(node, null);
  }, [scope]);

  const content = location < 0 ? nodes : nodes.map((node, index) => index !== location ? node : (
    <View key={"location-" + lineStart} testID="markdown-location"
      onLayout={(event) => onLocation?.(event.nativeEvent.layout.y)}>{node}</View>
  ));
  return (
    // The terminal variant sets the whole body in the mono face, so the whole
    // reply is a code surface the host's UI font rule must skip.
    <View
      ref={web && scope ? bindScope : undefined}
      {...(web ? null : blockSelection ? markdownTapProps : tableTapProps)}
      {...(scopeData ? surfaceProps(surface, { dataSet: scopeData } as never) : surface)}
      style={[
        styles.root,
        tone === "warning" && warningActionInset !== undefined && { paddingRight: warningActionInset },
        !firstBlock && { paddingTop: listContinuation ? metrics.itemGap : metrics.blockGap },
      ]}
    >
      {web ? content : <MentionModalHost>{content}</MentionModalHost>}
    </View>
  );
}

interface DrawnBlock {
  raw: string;
  references: string;
  open: boolean;
  leading: boolean;
  ruleMargin: number;
  replyAction?: React.ReactNode;
  node: React.ReactNode;
}

interface DrawnBlocks {
  context: RenderContext;
  firstBlock: boolean;
  blocks: DrawnBlock[];
}
