/**
 * Minimal LaTeX math detection and bracket-math pairing for Markdown blocks
 * already lexed by `marked`.
 *
 * Better Paseo delegates math-bearing blocks to `@getpaseo/plugin/client/ui`'s
 * `Markdown` component so Paseo 0.20+ renders formulas with its own engine.
 * Because `marked` has already separated fenced/indented code blocks, code
 * spans, HTML, and blockquotes before these checks run on a single block's
 * tokens, this module only inspects prose/inline text — avoiding a duplicate
 * CommonMark block scanner.
 *
 * Acceptance guards (single-dollar boundaries, currency/shell/prose rejection,
 * escaped numeric citation rejection) match Paseo's documented LaTeX math rules
 * (`docs/markdown-renderer.md#latex-math`, Apache-2.0, Copyright Mohamed Boudra).
 * Pure ASCII so Hermes and V8 retain single-byte bundle storage.
 */
import type { Token, Tokens } from "../../vendor/marked";

const CITATION_ONLY_RE = /^[\d\s,.-]+$/;
const MATH_SIGNAL_RE = /[\\^_=<>+*/{}|~\u2264\u2265\u2260\u2248\u00d7\u2208\u2192]/;
const ENV_VAR_PREFIX_RE = /^([A-Z_][A-Z0-9_]{1,})\s+(.*)$/;
const ENV_VAR_MATH_CONTINUATION_RE = /^[=<>+*/^|\u2264\u2265\u2260\u2248\u00d7\u2208\u2192\\]/;
const PROSE_WORDS_RE = /\b[a-z]{3,}\s+[a-z]{3,}\b/;
const CURRENCY_SUFFIX_RE = /^(?:\/(?:mo|yr|hr|wk|day|seat|user)|[kMB])(?=$|[\s.,;:!?()[\]"'])/i;
const CURRENCY_TERMINATORS: Record<string, true> = { "!": true, ")": true, ":": true, ";": true, "?": true };
const NUMBER_CONTINUATION_OPERATORS: Record<string, true> = {
  "\\": true, "+": true, "-": true, "*": true, "/": true, "=": true, "<": true, ">": true, "|": true, "~": true,
  "\u2264": true, "\u2265": true, "\u2260": true, "\u2248": true, "\u00d7": true, "\u00f7": true, "\u00b1": true,
  "\u2208": true, "\u2209": true, "\u2282": true, "\u2283": true, "\u2286": true, "\u2287": true,
  "\u222a": true, "\u2229": true, "\u2192": true, "\u2190": true, "\u2194": true, "\u21d2": true, "\u21d4": true,
  "\u00b7": true, "\u2219": true, "\u22c5": true,
};

function isWhitespace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

function isAsciiPunctuation(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x21 && code <= 0x2f) ||
    (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e)
  );
}

function isAsciiAlnum(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function findMatchingBacktickSpan(source: string, openPos: number): number {
  let runEnd = openPos;
  while (runEnd < source.length && source[runEnd] === "`") runEnd += 1;
  const runLen = runEnd - openPos;
  let i = runEnd;
  let lineBlank = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n" || ch === "\r") {
      if (lineBlank) return -1;
      lineBlank = true;
      if (ch === "\r" && source[i + 1] === "\n") i += 1;
      i += 1;
      continue;
    }
    if (ch !== " " && ch !== "\t") lineBlank = false;
    if (ch === "`") {
      let closeEnd = i;
      while (closeEnd < source.length && source[closeEnd] === "`") closeEnd += 1;
      if (closeEnd - i === runLen) return closeEnd;
      i = closeEnd;
      continue;
    }
    i += 1;
  }
  return -1;
}

function failsLeadingNumberCurrencyGuard(body: string): boolean {
  if (body.length === 0) return false;
  const firstCode = body.charCodeAt(0);
  if (firstCode < 48 || firstCode > 57) return false;

  let k = 0;
  while (k < body.length) {
    const cur = body[k]!;
    if (!((cur >= "0" && cur <= "9") || cur === "." || cur === ",")) break;
    k += 1;
  }
  if (k === body.length) return true;
  const ch = body[k]!;
  if (ch === " " || ch === "\t") {
    let afterSpace = k;
    while (afterSpace < body.length && (body[afterSpace] === " " || body[afterSpace] === "\t")) {
      afterSpace += 1;
    }
    if (afterSpace === body.length) return true;
    return NUMBER_CONTINUATION_OPERATORS[body[afterSpace]!] !== true;
  }
  if (CURRENCY_TERMINATORS[ch] === true) return true;
  return CURRENCY_SUFFIX_RE.test(body.slice(k));
}

function failsShellOrProseGuard(body: string): boolean {
  if (!/\s/.test(body)) return false;
  const envMatch = ENV_VAR_PREFIX_RE.exec(body);
  if (envMatch && !ENV_VAR_MATH_CONTINUATION_RE.test(envMatch[2] ?? "")) return true;
  return !MATH_SIGNAL_RE.test(body) && PROSE_WORDS_RE.test(body);
}

function matchClosedInlineDollar(source: string, dollarIndex: number): number {
  if (source[dollarIndex] !== "$" || source[dollarIndex + 1] === "$") return -1;
  const charBefore = dollarIndex > 0 ? source[dollarIndex - 1] : undefined;
  if (charBefore === "\\" || charBefore === "$" || isAsciiAlnum(charBefore)) return -1;
  const firstInside = source[dollarIndex + 1];
  if (!firstInside || isWhitespace(firstInside)) return -1;

  let j = dollarIndex + 1;
  while (j < source.length) {
    const ch = source[j];
    if (ch === "\n" || ch === "\r" || ch === "`") return -1;
    if (ch === "\\") {
      if (j + 1 >= source.length || source[j + 1] === "\n" || source[j + 1] === "\r") return -1;
      j += 2;
      continue;
    }
    if (ch === "$") {
      if (source[j + 1] === "$" || j === dollarIndex + 1 || isWhitespace(source[j - 1]) || isAsciiAlnum(source[j + 1])) {
        return -1;
      }
      const body = source.slice(dollarIndex + 1, j);
      return !failsLeadingNumberCurrencyGuard(body) && !failsShellOrProseGuard(body) ? j + 1 : -1;
    }
    j += 1;
  }
  return -1;
}

function matchClosedParenMath(source: string, openIndex: number): number {
  if (source[openIndex] !== "\\" || source[openIndex + 1] !== "(") return -1;
  let j = openIndex + 2;
  while (j < source.length) {
    const ch = source[j];
    if (ch === "\n" || ch === "\r") return -1;
    if (ch === "\\") {
      if (source[j + 1] === ")") {
        return source.slice(openIndex + 2, j).trim().length > 0 ? j + 2 : -1;
      }
      if (j + 1 >= source.length || source[j + 1] === "\n" || source[j + 1] === "\r") return -1;
      j += 2;
      continue;
    }
    j += 1;
  }
  return -1;
}

function matchClosedBracketMath(source: string, openIndex: number): number {
  if (source[openIndex] !== "\\" || source[openIndex + 1] !== "[") return -1;
  let j = openIndex + 2;
  while (j < source.length) {
    const ch = source[j];
    if (ch === "\\") {
      if (source[j + 1] === "]") {
        const trimmed = source.slice(openIndex + 2, j).trim();
        return trimmed.length > 0 && !CITATION_ONLY_RE.test(trimmed) ? j + 2 : -1;
      }
      if (j + 1 >= source.length) return -1;
      j += 2;
      continue;
    }
    j += 1;
  }
  return -1;
}

function matchClosedDollarDisplayMath(source: string, openIndex: number): number {
  if (source[openIndex] !== "$" || source[openIndex + 1] !== "$" || source[openIndex + 2] === "$") return -1;
  let j = openIndex + 2;
  while (j < source.length) {
    const ch = source[j];
    if (ch === "\\") {
      if (j + 1 >= source.length) return -1;
      j += 2;
      continue;
    }
    if (ch === "$" && source[j + 1] === "$") {
      if (source[j + 2] === "$") return -1;
      return source.slice(openIndex + 2, j).trim().length > 0 ? j + 2 : -1;
    }
    j += 1;
  }
  return -1;
}

function skipInlineNonMath(source: string, i: number): number | null {
  const ch = source[i];
  if (ch === "`") {
    const end = findMatchingBacktickSpan(source, i);
    if (end !== -1) return end;
    let runEnd = i;
    while (runEnd < source.length && source[runEnd] === "`") runEnd += 1;
    return runEnd;
  }
  if (ch === "<") {
    if (source.startsWith("<!--", i)) {
      const close = source.indexOf("-->", i + 4);
      return close === -1 ? i + 1 : close + 3;
    }
    const autolink = /^<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[^@\s<>]+@[^@\s<>]+)>/.exec(source.slice(i));
    return autolink ? i + autolink[0].length : i + 1;
  }
  return null;
}

/**
 * True when a single prose/paragraph/heading/table block raw string (not a code
 * block) contains at least one closed LaTeX expression outside backtick spans.
 */
export function hasProseMath(source: string): boolean {
  if (!source.includes("$") && !source.includes("\\(") && !source.includes("\\[")) return false;
  let i = 0;
  while (i < source.length) {
    const skipped = skipInlineNonMath(source, i);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    const ch = source[i];
    if (ch === "\\") {
      if (source[i + 1] === "(" && matchClosedParenMath(source, i) !== -1) return true;
      if (source[i + 1] === "[" && matchClosedBracketMath(source, i) !== -1) return true;
      i += i + 1 < source.length && isAsciiPunctuation(source[i + 1]) ? 2 : 1;
      continue;
    }
    if (ch === "$") {
      if (source[i + 1] === "$") {
        let runEnd = i;
        while (runEnd < source.length && source[runEnd] === "$") runEnd += 1;
        if (runEnd - i === 2 && matchClosedDollarDisplayMath(source, i) !== -1) return true;
        i = runEnd;
        continue;
      }
      if (matchClosedInlineDollar(source, i) !== -1) return true;
      i += 1;
      continue;
    }
    i += 1;
  }
  return false;
}

/**
 * True when a non-code block opens a `\[` display-math delimiter that has no
 * matching `\]` before the end of `source` (skipping inline code spans).
 */
export function hasUnclosedBracketMath(source: string): boolean {
  if (!source.includes("\\[")) return false;
  let i = 0;
  while (i < source.length) {
    const skipped = skipInlineNonMath(source, i);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    const ch = source[i];
    if (ch === "\\") {
      if (source[i + 1] === "[") {
        const end = matchClosedBracketMath(source, i);
        if (end !== -1) {
          i = end;
          continue;
        }
        if (source.indexOf("\\]", i + 2) === -1) return true;
      }
      i += i + 1 < source.length && isAsciiPunctuation(source[i + 1]) ? 2 : 1;
      continue;
    }
    i += 1;
  }
  return false;
}

/**
 * True when a `marked` block token tree contains renderable math (used to keep
 * iOS `NativeProseGroup` from absorbing math-bearing prose or list items).
 */
export function tokenHasRenderableMath(token: Token): boolean {
  switch (token.type) {
    case "math": {
      const math = token as unknown as { closed?: boolean; text?: string };
      return math.closed === true && (math.text ?? "").trim() !== "";
    }
    case "code": {
      const code = token as Tokens.Code;
      const lang = (code.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      return lang === "math" && code.text.trim() !== "";
    }
    case "paragraph":
    case "text":
    case "heading":
    case "table":
      return hasProseMath(token.raw);
    case "list":
      return (token as Tokens.List).items.some((item) => item.tokens.some(tokenHasRenderableMath));
    case "blockquote":
      return (token as Tokens.Blockquote).tokens.some(tokenHasRenderableMath);
    default:
      return false;
  }
}

/**
 * True when a token slice (one split block from `blocks.ts`) spans a closed
 * multiline `\[...\]` display-math expression split across multiple `marked`
 * block tokens by interior blank lines.
 */
export function tokensSpanClosedBracketMath(tokens: readonly Token[]): boolean {
  let firstNonSpace = -1;
  let nonSpaceCount = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]!.type === "space") continue;
    if (firstNonSpace === -1) firstNonSpace = i;
    nonSpaceCount += 1;
  }
  if (nonSpaceCount < 2 || firstNonSpace === -1) return false;
  const first = tokens[firstNonSpace]!;
  if (first.type === "code" || !hasUnclosedBracketMath(first.raw)) return false;
  if (tokens.some((token) => token.type === "code")) return false;
  const combined = tokens.map((token) => token.raw).join("");
  return !hasUnclosedBracketMath(combined) && hasProseMath(combined);
}
