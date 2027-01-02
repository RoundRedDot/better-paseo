/**
 * Where the first line of text of a rendered reply sits, so a control beside
 * the reply (the inline translate button) can center on it. Pure module: it
 * mirrors the vertical layout `blocks.tsx` gives each block kind.
 */
import type { Token, TokenizerThis, Tokens } from "../../../vendor/marked";
import { quoteAlert } from "../alert";
import { space } from "../../theme-tokens";
import { directiveModeOf, lexBlockTokens, type DirectiveMode } from "../lex";
import type { VariantMetrics } from "./styles";
import { CODE_HEADER_HEIGHT, codeBlockFirstLineCenter, looksLikeUnifiedDiff } from "../../syntax-highlight";
import { tableFirstLineCenter } from "./table";
import { parseFeishuDecision } from "./feishu-decision";
import { codeLanguage, isTextFence } from "./text";
import { browserCompleteBlockTokenizer, codexBlockTokenizer, type CodexToken } from "../codex";
import { BROWSER_ROW_PADDING, fileRowFirstLineCenter, FOLLOWUP_HEIGHT, THREAD_NOTE_HEIGHT, WRITING_HEADER_HEIGHT } from "./codex-metrics";

export interface FirstLineLayout {
  metrics: VariantMetrics;
  /** A `---` rule's laid-out height on the platform. */
  ruleHeight: number;
  /** Spacing adjustment below the first rule, when it marks a reply boundary. */
  openingRuleMargin?: number;
  /** The code face's line height, for a code block without a header. */
  monoLineHeight: number;
  /** Whether the Markdown is the start of its reply, where a heading drops its top margin. */
  first?: boolean;
  /** Which directives the source may carry; omitted keeps the legacy Codex default. */
  directives?: boolean | DirectiveMode;
}

/**
 * Only the opening blocks matter, so only this much of a reply is read: a cut
 * paragraph or fence keeps its block kind, and a streaming reply past it gives
 * a memo the same source and is not lexed again per chunk.
 */
const CODEX_DIRECTIVE_START = /^ {0,3}(?:::browser-complete\{|::git-(?:stage|commit)\{|::code-comment\{|::artifact-template\{|::created-thread\{|:::writing\{|:codex-file-citation\{|[-*+][ \t]+:codex-followup\[|<oai-mem-citation>)/;
const BROWSER_DIRECTIVE_START = /^ {0,3}::browser-complete\{/;

export function firstLineSource(text: string, codexDirectives: boolean | DirectiveMode = true): string {
  const mode = directiveModeOf(codexDirectives);
  if (text.includes("\r")) text = text.replace(/\r\n|\r/g, "\n");
  if (mode !== "none" && (mode === "codex" ? CODEX_DIRECTIVE_START : BROWSER_DIRECTIVE_START).test(text)) {
    const prefix = text.slice(0, 16_384);
    const token = mode === "codex"
      ? codexBlockTokenizer.call({} as TokenizerThis, prefix)
      : browserCompleteBlockTokenizer.call({} as TokenizerThis, prefix);
    if (token) return prefix.slice(0, token.raw.length);
  }
  // A decision owns translation only once its entire payload and closing fence are valid.
  const prefix = text.slice(0, 1024);
  return /^ {0,3}(?:`{3,}|~{3,})[ \t]*feishu-decision[ \t]*$/m.test(prefix) ? text.slice(0, 16_384) : prefix;
}

/**
 * The distance from the top of the Markdown root (below any block gap the
 * root pads above itself) to the vertical center of its first line of text.
 *
 * Rules (`---`) carry no text, so a reply that opens with one starts its first
 * line a rule and a block gap lower. Headings use their own line height and,
 * unless one opens the whole reply (`first`), their top margin; a quote starts
 * below its margin. A framed block's first line is its header row: the code
 * block's language bar, a table's header cells, an insight's title. Anything
 * else (a rendered Mermaid diagram) falls back to a body line at the top.
 */
export function firstLineCenter(text: string, layout: FirstLineLayout): number {
  return firstLinePosition(text, layout).center;
}

export function replyTranslationCard(token: Token): "card" | "writing" | null {
  if (token.type === "insight") return "card";
  if (token.type === "code") {
    const code = token as Tokens.Code;
    if (parseFeishuDecision(code)) return "card";
    return isTextFence(codeLanguage(code.lang)) && !looksLikeUnifiedDiff(code.text.split("\n", 8)) ? "card" : null;
  }
  if (token.type !== "codex") return null;
  const codex = token as unknown as CodexToken;
  if (codex.kind === "writing") return "writing";
  return codex.kind === "review" && (codex.attrs.body ?? codex.body) ? "card" : null;
}

/**
 * Block surfaces (cards, code fences, tables, quotes, rules, Codex boxes) that
 * bleed across the reply translate gutter once below the translate button.
 */
export function bleedsReplyGutter(token: Token): boolean {
  if (replyTranslationCard(token) === "card") return true;
  if (token.type === "code" || token.type === "table" || token.type === "blockquote" || token.type === "hr") return true;
  if (token.type === "codex") {
    const codex = token as unknown as CodexToken;
    return codex.kind === "review" || codex.kind === "template" || codex.kind === "citation" || codex.kind === "browser" || codex.kind === "git-stage" || codex.kind === "git-commit";
  }
  return false;
}

/** Blocks without a translation action of their own can anchor the reply's action. */
export function anchorsReplyTranslation(token: Token): boolean {
  return token.type !== "space" && token.type !== "def" && token.type !== "hr" &&
    token.type !== "table" && replyTranslationCard(token) === null;
}

const FIRST_LINE_LRU_LIMIT = 200;
const firstLineTokensLru = new Map<string, readonly Token[]>();

function cachedFirstLineTokens(source: string, mode: DirectiveMode): readonly Token[] {
  const key = `${mode}\0${source}`;
  const hit = firstLineTokensLru.get(key);
  if (hit) {
    firstLineTokensLru.delete(key);
    firstLineTokensLru.set(key, hit);
    return hit;
  }
  const tokens = lexBlockTokens(source, mode);
  firstLineTokensLru.set(key, tokens);
  if (firstLineTokensLru.size > FIRST_LINE_LRU_LIMIT) {
    firstLineTokensLru.delete(firstLineTokensLru.keys().next().value!);
  }
  return tokens;
}

/** The first line's center and the top of the content after any opening rules. */
export function firstLinePosition(text: string, layout: FirstLineLayout) {
  const mode = directiveModeOf(layout.directives ?? true);
  const tokens = cachedFirstLineTokens(firstLineSource(text, mode), mode);
  let leadingRuleOffset = 0;
  let openingCard: ReturnType<typeof replyTranslationCard> = null;
  for (const token of tokens) {
    if (token.type === "space" || token.type === "def") continue;
    if (token.type !== "hr") {
      openingCard = replyTranslationCard(token);
      break;
    }
    leadingRuleOffset += layout.ruleHeight + layout.metrics.blockGap;
  }
  const margin = leadingRuleOffset > 0 ? layout.openingRuleMargin ?? 0 : 0;
  const center = centerIn(tokens, layout, layout.metrics.blockGap, layout.first ?? true) ?? layout.metrics.bodyLineHeight / 2;
  return { center: center + margin, leadingRuleOffset: leadingRuleOffset + margin, openingCard };
}

function centerIn(tokens: readonly Token[], layout: FirstLineLayout, gap: number, first: boolean, inQuote = false): number | null {
  const { metrics, ruleHeight } = layout;
  let offset = 0;
  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "def":
        continue;
      case "html":
        if (token.raw.trim() === "") continue;
        return offset + metrics.bodyLineHeight / 2;
      case "hr":
        offset += ruleHeight + gap;
        first = false;
        continue;
      case "heading": {
        const level = Math.min(4, Math.max(1, (token as Tokens.Heading).depth));
        // Only a heading that opens the whole reply drops its top margin.
        const margin = first ? 0 : metrics.headingGap[level <= 2 ? 0 : 1];
        return offset + margin + metrics.headingLineHeights[level - 1]! / 2;
      }
      case "blockquote": {
        if (quoteAlert(token as Tokens.Blockquote)) return offset + space.xs + metrics.bodyLineHeight / 2;
        // A quote's blocks are never the reply's first.
        const inner = centerIn((token as Tokens.Blockquote).tokens, layout, space.xs, false, true);
        return offset + space.xs + (inner ?? metrics.bodyLineHeight / 2);
      }
      case "code": {
        const code = token as Tokens.Code;
        const lang = codeLanguage(code.lang);
        // A closed Mermaid or math fence is rendered by the host, which has no code header.
        if (lang.toLowerCase() === "mermaid" || lang.toLowerCase() === "math") return offset + metrics.bodyLineHeight / 2;
        if (isTextFence(lang)) return offset + (metrics.codeCompact ? space.xs : space.sm) + CODE_HEADER_HEIGHT / 2;
        return offset + codeBlockFirstLineCenter(code.text, lang === "" ? "plaintext" : lang, metrics.codeCompact, layout.monoLineHeight);
      }
      case "table":
        return offset + tableFirstLineCenter(metrics.cellLineHeight);
      case "insight":
        return offset + CODE_HEADER_HEIGHT / 2;
      case "codex": {
        if (inQuote) return offset + metrics.bodyLineHeight / 2;
        const codex = token as unknown as CodexToken;
        if (codex.kind === "memory") return offset + Math.max(32, metrics.bodyLineHeight) / 2;
        if (codex.kind === "writing") return offset + WRITING_HEADER_HEIGHT / 2;
        if (codex.kind === "citation") return offset + fileRowFirstLineCenter(metrics.bodyLineHeight);
        if (codex.kind === "followups") return offset + FOLLOWUP_HEIGHT / 2;
        if (codex.kind === "thread") return offset + THREAD_NOTE_HEIGHT / 2;
        if (codex.kind === "browser" || codex.kind === "git-stage" || codex.kind === "git-commit") return offset + BROWSER_ROW_PADDING + metrics.bodyLineHeight / 2;
        return offset + 13 + metrics.bodyLineHeight / 2;
      }
      default:
        return offset + metrics.bodyLineHeight / 2;
    }
  }
  return null;
}
