/**
 * marked, configured once for the whole engine, and the per-block lexer.
 *
 * Each block is lexed on its own (`blocks.ts` splits the message first), and
 * the result is kept in an LRU keyed by the block's source: a finished block
 * of a streaming reply, or the same snippet in another message, is never
 * lexed twice. Pure module: no React.
 */
import { Lexer, type Links, type MarkedOptions, type Token, type TokenizerThis } from "../../vendor/marked";
import { perfCount, perfOn } from "../../debug/perf";
import { insightStart, insightTokenizer } from "./insight";
import { detailsStart, detailsTokenizer } from "./details";
import {
  browserCompleteBlockStart,
  browserCompleteBlockTokenizer,
  browserCompleteInlineStart,
  browserCompleteInlineTokenizer,
  codexBlockStart,
  codexBlockTokenizer,
  codexInlineStart,
  codexInlineTokenizer,
} from "./codex";
import { mentionBlockTokenizer, mentionInlineStart, mentionInlineTokenizer } from "./mention";

/**
 * Which structured directives a Markdown source may carry. `codex` is the
 * full Codex set, `browser` only the cross-provider `::browser-complete`
 * marker, and `none` leaves every directive literal.
 */
export type DirectiveMode = "codex" | "browser" | "none";

export function directiveMode(codex: boolean, browser = false): DirectiveMode {
  return codex ? "codex" : browser ? "browser" : "none";
}

export function directiveModeOf(mode: boolean | DirectiveMode | undefined = true): DirectiveMode {
  if (mode === "codex" || mode === "browser" || mode === "none") return mode;
  return mode ? "codex" : "none";
}

/**
 * `$$ … $$` on its own lines: TeX shown as source (plan D6, no KaTeX). An
 * unclosed run takes the rest of the input, like an unclosed fence, so a
 * formula that is still streaming is a math block from its first character.
 */
export interface MathToken {
  type: "math";
  raw: string;
  text: string;
  closed: boolean;
}

const MATH_CLOSED_RE = /^ {0,3}\$\$([\s\S]*?)\$\$[ \t]*(?:\n+|$)/;
const MATH_OPEN_RE = /^ {0,3}\$\$([\s\S]*)$/;
const MATH_START_RE = /(?:^|\n) {0,3}\$\$/;

function mathTokenizer(src: string): MathToken | undefined {
  const closed = MATH_CLOSED_RE.exec(src);
  if (closed !== null) {
    return { type: "math", raw: closed[0], text: (closed[1] ?? "").trim(), closed: true };
  }
  const open = MATH_OPEN_RE.exec(src);
  if (open !== null) {
    return { type: "math", raw: open[0], text: (open[1] ?? "").trim(), closed: false };
  }
  return undefined;
}

/** Where a math block could interrupt a paragraph, so the paragraph stops there. */
function mathStart(src: string): number | undefined {
  const match = MATH_START_RE.exec(src);
  if (match === null) return undefined;
  return match[0].startsWith("\n") ? match.index + 1 : match.index;
}

const BARE_URL_START = /^(?:(?:https?|ftp):\/\/|www\.)/i;

/**
 * CJK and full-width punctuation: dashes, curly quotes, the ellipsis, the CJK
 * symbols block (、。「」…) and the full-width forms (，：；！？（）…).
 * A URL never contains these unencoded, but a Chinese sentence puts one right
 * after a URL without a space.
 */
const WIDE_PUNCTUATION = /[\u2014\u2018-\u201f\u2026\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/;

/**
 * A bare URL that stops at CJK punctuation. GFM's extended autolink runs to
 * the next space or `<`, so in `打开 http://a.io/x，然后看。` the link would take
 * `，然后看。` too. Only the URL is cut: the rest goes back to the lexer, so its
 * markdown still renders. CJK letters are left in the URL (`/wiki/中文`).
 */
export function bareUrlTokenizer(this: TokenizerThis, src: string): Token | undefined {
  if (this.lexer.state.inLink || !BARE_URL_START.test(src)) return undefined;
  const stop = src.search(WIDE_PUNCTUATION);
  if (stop < 0) return undefined;
  return this.lexer.options.tokenizer?.url(src.slice(0, stop)) ?? undefined;
}

/**
 * Keep a lone `~` as literal text so numeric ranges such as `170~235ms에서 4~8ms`
 * never turn the span between two single tildes into GFM strikethrough (#101).
 * Explicit `~~deleted~~` still falls through to marked's `del` tokenizer, and
 * inline code spans (`\`...\``) are already handled before or outside `~`.
 */
export function singleTildeTokenizer(src: string): Token | undefined {
  if (src.startsWith("~") && src[1] !== "~") {
    return { type: "text", raw: "~", text: "~" } as Token;
  }
  return undefined;
}

const HTML_BREAK_RE = /^<br\s*\/?>/i;

/**
 * HTML line breaks (`<br>`, `<br/>`, `<br />`, case-insensitive) inside inline
 * prose — especially GFM table cells, where raw newlines cannot appear inside
 * a cell. Other HTML tags stay literal text, matching Paseo's native Markdown
 * renderer.
 */
export function htmlBreakTokenizer(src: string): Token | undefined {
  const match = HTML_BREAK_RE.exec(src);
  if (match === null) return undefined;
  return { type: "br", raw: match[0] } as Token;
}

/**
 * The options every lexer in the engine uses. Extensions are given in the
 * shape `marked.use` would build, so no global marked instance is touched.
 */
export const LEXER_OPTIONS: MarkedOptions = {
  gfm: true,
  extensions: {
    renderers: {},
    childTokens: {},
    block: [mathTokenizer as never, insightTokenizer, detailsTokenizer as never, codexBlockTokenizer as never, mentionBlockTokenizer as never],
    inline: [bareUrlTokenizer as never, singleTildeTokenizer as never, htmlBreakTokenizer as never, codexInlineTokenizer as never, mentionInlineTokenizer as never],
    startBlock: [mathStart, insightStart, detailsStart, codexBlockStart],
    startInline: [codexInlineStart, mentionInlineStart],
  },
};

const BROWSER_OPTIONS: MarkedOptions = {
  ...LEXER_OPTIONS,
  extensions: {
    renderers: {}, childTokens: {},
    block: [mathTokenizer as never, insightTokenizer, detailsTokenizer as never, browserCompleteBlockTokenizer as never, mentionBlockTokenizer as never],
    inline: [bareUrlTokenizer as never, singleTildeTokenizer as never, htmlBreakTokenizer as never, browserCompleteInlineTokenizer as never, mentionInlineTokenizer as never],
    startBlock: [mathStart, insightStart, detailsStart, browserCompleteBlockStart],
    startInline: [browserCompleteInlineStart, mentionInlineStart],
  },
};

const LITERAL_OPTIONS: MarkedOptions = {
  ...LEXER_OPTIONS,
  extensions: {
    renderers: {}, childTokens: {},
    block: [mathTokenizer as never, insightTokenizer, detailsTokenizer as never, mentionBlockTokenizer as never],
    inline: [bareUrlTokenizer as never, singleTildeTokenizer as never, htmlBreakTokenizer as never, mentionInlineTokenizer as never],
    startBlock: [mathStart, insightStart, detailsStart],
    startInline: [mentionInlineStart],
  },
};

function lexerOptions(mode: DirectiveMode): MarkedOptions {
  return mode === "codex" ? LEXER_OPTIONS : mode === "browser" ? BROWSER_OPTIONS : LITERAL_OPTIONS;
}

/** Block-level tokens only: what the splitter needs, without inline work. */
export function lexBlockTokens(markdown: string, codex: boolean | DirectiveMode = true): Token[] {
  return lexMessage(markdown, codex).tokens;
}

/** `lexBlockTokens`, with the link definitions (`[label]: address`) found at any depth. */
export function lexMessage(markdown: string, codex: boolean | DirectiveMode = true): { tokens: Token[]; links: Links } {
  const lexer = new Lexer(lexerOptions(directiveModeOf(codex)));
  const tokens = lexer.blockTokens(markdown);
  return { tokens, links: lexer.tokens.links };
}

// Each `[` is read up to the next bracket only, so a run of them stays linear.
const BRACKETED_LABEL = /\[((?:\\[\s\S]|[^\\[\]])+)\]/g;

/**
 * The definitions one block's `[label]` references need from the rest of the
 * message, serialised so a block can be cached and memoised on them by value.
 * Empty for a block that uses none, whatever the message defines elsewhere.
 */
export function blockReferences(raw: string, links: Links): string {
  let any = false;
  for (const _ in links) { any = true; break; }
  if (!any || !raw.includes("[")) return "";
  const used: Links = Object.create(null);
  let found = false;
  for (const match of raw.matchAll(BRACKETED_LABEL)) {
    // The same folding marked gives a definition's label.
    const label = match[1]!.replace(/\s+/g, " ").trim().toLowerCase().toUpperCase().toLowerCase();
    const link = links[label];
    if (!link) continue;
    used[label] = link;
    found = true;
  }
  return found ? JSON.stringify(used) : "";
}

function lexWhole(raw: string, options: MarkedOptions, references: string): Token[] {
  const lexer = new Lexer(options);
  if (references !== "") Object.assign(lexer.tokens.links, JSON.parse(references));
  return lexer.lex(raw);
}

const LRU_LIMIT = 500;
const lru = new Map<string, Token[]>();

/**
 * Streaming tails, kept apart from the LRU. Each chunk makes a new tail that
 * is never drawn again, so in the LRU they would push out finished blocks and
 * hold hundreds of partial copies of the same paragraph (about 2.5 MB after
 * `markdown-long`). A few slots cover the replies streaming at once and the
 * probe's second read of the same tail.
 */
const TAIL_LIMIT = 8;
const tails = new Map<string, Token[]>();

/**
 * The full token tree (block and inline) of one block's source. Callers must
 * treat the result as read-only: it is shared by every block with this
 * source. `open` marks the tail of a reply that is still streaming.
 * `references` are the definitions it needs from other blocks (`blockReferences`).
 */
export function lexBlock(raw: string, open = false, codex: boolean | DirectiveMode = true, references = ""): Token[] {
  const mode = directiveModeOf(codex);
  const key = `${mode === "codex" ? "1" : mode === "browser" ? "b" : "0"}${references}\0${raw}`;
  const options = lexerOptions(mode);
  const hit = lru.get(key);
  if (hit !== undefined) {
    // Re-inserting moves the key to the young end of the insertion order.
    lru.delete(key);
    lru.set(key, hit);
    return hit;
  }
  if (!open && perfOn()) perfCount("md.lexFinalMiss");
  if (open) {
    const tail = tails.get(key);
    if (tail !== undefined) return tail;
    const tokens: Token[] = lexWhole(raw, options, references);
    tails.set(key, tokens);
    if (tails.size > TAIL_LIMIT) {
      const oldest = tails.keys().next().value;
      if (oldest !== undefined) tails.delete(oldest);
    }
    return tokens;
  }
  const tokens: Token[] = lexWhole(raw, options, references);
  lru.set(key, tokens);
  while (lru.size > LRU_LIMIT) {
    const oldest = lru.keys().next().value;
    if (oldest === undefined) break;
    lru.delete(oldest);
  }
  return tokens;
}

/** The kind a reader sees for a block: its first token that is not blank space. */
export function blockKind(tokens: readonly Token[]): string {
  for (const token of tokens) {
    if (token.type !== "space" && token.type !== "def") return token.type;
  }
  return "empty";
}

const WARM_UP_SAMPLE =
  "# a\n\nb **c** *d* ~~e~~ `f` [g](https://h.io) www.i.io\n\n- j\n  - [x] k\n\n1. l\n\n> m\n\n" +
  "| n | o |\n| :- | -: |\n| 1 | 2 |\n\n```ts\nconst p = 1;\n```\n\n$$\nq\n$$\n";

/**
 * Runs the lexer once over every construct, outside any render. The first
 * lex in a fresh runtime compiles marked's expressions, which would otherwise
 * land on the first reply's commit. Nothing is cached.
 */
export function warmLexer(): void {
  Lexer.lex(WARM_UP_SAMPLE, LEXER_OPTIONS);
}

/** Test seam: the LRU's current size. */
export function lexCacheSize(): number {
  return lru.size;
}
