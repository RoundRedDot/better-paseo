/**
 * Splits a message into blocks, reusing the blocks of the previous call that
 * appending text cannot change.
 *
 * Ported from streamdown's `lib/parse-blocks.tsx`
 * (https://github.com/vercel/streamdown, packages/streamdown):
 *
 *   Copyright 2023 Vercel, Inc.
 *   Licensed under the Apache License, Version 2.0 (the "License"); you may
 *   not use this file except in compliance with the License. You may obtain a
 *   copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 *   Unless required by applicable law or agreed to in writing, software
 *   distributed under the License is distributed on an "AS IS" BASIS, WITHOUT
 *   WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 *   License for the specific language governing permissions and limitations
 *   under the License.
 *
 * Changes from the original: the cache is a per-message object the caller
 * owns (a React ref) instead of a module singleton, so two replies streaming
 * at once never evict each other; the `$$` pairing rule merges only into an
 * unclosed math block (this engine lexes `$$ … $$` as one block token, so a
 * stray `$$` in prose must not swallow the blocks after it); no `Array.at`.
 */
import type { Links, Token } from "../../vendor/marked";
import { directiveModeOf, lexMessage, type DirectiveMode } from "./lex";
import { directiveChanged } from "./codex";
import { hasUnclosedBracketMath } from "./math";

// Footnote identifiers are alphanumeric, underscore or hyphen ([^1], [^note]).
const footnoteReferencePattern = /\[\^[\w-]{1,200}\](?!:)/;
const footnoteDefinitionPattern = /\[\^[\w-]{1,200}\]:/;
// Hyphens and colons too, so custom tags like <ai-thinking> are tracked across
// blank-line interruptions.
const openingTagPattern = /<([A-Za-z][\w:-]*)[\s>/]/;
// Link definitions live on the lexer instance: lexing the tail alone does not
// see definitions from earlier blocks, so a document that has any is never
// reused incrementally. One inside a quote or a list counts too; matching the
// same text in indented code only costs the reuse.
export const linkDefinitionPattern = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*\[(?:\\[\s\S]|[^\\\]])+\]:/m;
const lineEndingPattern = /\r\n|\r/g;

const voidElements: Record<string, true> = {
  area: true,
  base: true,
  br: true,
  col: true,
  embed: true,
  hr: true,
  img: true,
  input: true,
  link: true,
  meta: true,
  param: true,
  source: true,
  track: true,
  wbr: true,
};

function isTagBoundaryChar(ch: string | undefined, allowSlash: boolean): boolean {
  return ch === ">" || ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || (allowSlash && ch === "/");
}

function matchesAsciiCaseInsensitive(text: string, offset: number, targetLower: string): boolean {
  if (offset + targetLower.length > text.length) return false;
  for (let i = 0; i < targetLower.length; i++) {
    const code = text.charCodeAt(offset + i);
    const lower = code >= 65 && code <= 90 ? code + 32 : code;
    if (lower !== targetLower.charCodeAt(i)) return false;
  }
  return true;
}

interface HtmlScanState {
  inComment: boolean;
  inTag: boolean;
  isClose: boolean;
  isTarget: boolean;
  quote: number;
  lastNonSpaceBeforeClose: number;
}

function createHtmlScanState(): HtmlScanState {
  return { inComment: false, inTag: false, isClose: false, isTarget: false, quote: 0, lastNonSpaceBeforeClose: 0 };
}

/**
 * Single-pass linear `O(n)` HTML tag scanner carrying comment and quoted-attribute
 * state across blank-line token boundaries while an HTML block remains open:
 * - ignores `/>` and literal `</tag>` inside single- or double-quoted attributes or `<!-- ... -->` comments, even when spanning blank lines across tokens;
 * - avoids quadratic rescanning when an unclosed `<tag attr="...` streams in.
 */
/**
 * Precomputes in a single right-to-left linear `O(n)` pass over `block` the end offset (`closeStart + openLen`)
 * of the nearest matching CommonMark inline code-span closer for every candidate opener position:
 * - A maximal backtick run at `[pos, pos + count)` is a valid closer of length `count` (inside an open code span,
 *   preceding `\` backslashes are literal per CommonMark §6.1, and per CommonMark a backtick run inside `<span title="`">`
 *   DOES close an ALREADY-OPEN prose code span!).
 * - When preceded by an odd number of `\` backslashes, only the single adjacent backtick at `pos` is escaped (matching
 *   `marked.js`), so any remaining `count - 1` backticks at `pos + 1` form a candidate opener of length `count - 1`!
 * - Because `nextCloserByLen` is maintained right-to-left, each opener looks up its nearest equal-length closer in `O(1)`
 *   with zero rescanning even under 1..k distinct unmatched run lengths, AND backticks skipped inside HTML attributes or
 *   HTML comments are simply never queried as openers!
 */
function buildInlineCodeOpeners(block: string): Map<number, number> | null {
  const firstTick = block.indexOf("`");
  if (firstTick === -1) return null;
  const len = block.length;
  const runs: Array<{ start: number; count: number; oddBackslashes: boolean }> = [];

  for (let pos = firstTick; pos < len;) {
    if (block.charCodeAt(pos) !== 96 /* ` */) {
      const next = block.indexOf("`", pos + 1);
      if (next === -1) break;
      pos = next;
    }
    let bs = 0;
    while (pos - 1 - bs >= 0 && block.charCodeAt(pos - 1 - bs) === 92 /* \ */) {
      bs += 1;
    }
    let count = 1;
    while (pos + count < len && block.charCodeAt(pos + count) === 96 /* ` */) {
      count += 1;
    }
    runs.push({ start: pos, count, oddBackslashes: (bs & 1) === 1 });
    pos += count;
  }

  const nextCloserByLen = new Map<number, number>();
  const openerEnds = new Map<number, number>();

  for (let idx = runs.length - 1; idx >= 0; idx -= 1) {
    const run = runs[idx]!;
    if (run.oddBackslashes) {
      if (run.count > 1) {
        const openLen = run.count - 1;
        const closeStart = nextCloserByLen.get(openLen);
        if (closeStart !== undefined) {
          openerEnds.set(run.start + 1, closeStart + openLen);
        }
      }
    } else {
      const closeStart = nextCloserByLen.get(run.count);
      if (closeStart !== undefined) {
        openerEnds.set(run.start, closeStart + run.count);
      }
    }
    nextCloserByLen.set(run.count, run.start);
  }

  return openerEnds.size > 0 ? openerEnds : null;
}

function scanHtmlTagCounts(
  block: string,
  tagName: string,
  state: HtmlScanState,
  allowInlineCodeSpans = false,
): { opened: number; closed: number } {
  const tag = tagName.toLowerCase();
  const isVoid = voidElements[tag] === true;
  const openerEnds = allowInlineCodeSpans ? buildInlineCodeOpeners(block) : null;
  let opened = 0;
  let closed = 0;
  let i = 0;
  const len = block.length;

  while (i < len) {
    if (state.inComment) {
      const commentEnd = block.indexOf("-->", i);
      if (commentEnd === -1) return { opened, closed };
      state.inComment = false;
      i = commentEnd + 3;
      continue;
    }

    if (state.inTag) {
      let closedAngle = -1;
      while (i < len) {
        const c = block.charCodeAt(i);
        if (state.quote !== 0) {
          if (c === state.quote) state.quote = 0;
          state.lastNonSpaceBeforeClose = c;
        } else if (c === 34 /* " */ || c === 39 /* ' */) {
          state.quote = c;
          state.lastNonSpaceBeforeClose = c;
        } else if (c === 62 /* > */) {
          closedAngle = i;
          break;
        } else if (c !== 32 /* space */ && c !== 9 /* \t */ && c !== 10 /* \n */ && c !== 13 /* \r */) {
          state.lastNonSpaceBeforeClose = c;
        }
        i += 1;
      }
      if (closedAngle === -1) return { opened, closed };
      if (state.isTarget) {
        if (state.isClose) {
          closed += 1;
        } else if (!isVoid && state.lastNonSpaceBeforeClose !== 47 /* / */) {
          opened += 1;
        }
      }
      state.inTag = false;
      state.quote = 0;
      i = closedAngle + 1;
      continue;
    }

    // Lazily look up `O(1)` right-to-left precomputed CommonMark inline code-span end ONLY when outside HTML tags
    // and comments, so backticks inside `<span title="`">` or `<!-- ` -->` never steal prose code-span openers!
    if (openerEnds !== null && block.charCodeAt(i) === 96 /* ` */) {
      const spanEnd = openerEnds.get(i);
      if (spanEnd !== undefined) {
        i = spanEnd;
        continue;
      }
    }

    if (block.charCodeAt(i) !== 60 /* < */) {
      i += 1;
      continue;
    }
    // Enter HTML comments `<!-- ... -->` (persisting across tokens if unclosed).
    if (
      i + 3 < len &&
      block.charCodeAt(i + 1) === 33 /* ! */ &&
      block.charCodeAt(i + 2) === 45 /* - */ &&
      block.charCodeAt(i + 3) === 45 /* - */
    ) {
      state.inComment = true;
      i += 4;
      continue;
    }
    const isClose = i + 1 < len && block.charCodeAt(i + 1) === 47 /* / */;
    const nameStart = isClose ? i + 2 : i + 1;
    const firstCode = nameStart < len ? block.charCodeAt(nameStart) : 0;
    const isAsciiAlpha = (firstCode >= 65 && firstCode <= 90) || (firstCode >= 97 && firstCode <= 122);
    if (!isAsciiAlpha) {
      i += 1;
      continue;
    }
    // Consume any HTML open/close tag together with its quoted attributes so a
    // literal `</tracked>` inside `<other title="</tracked>">` or `<x:y title="</tracked>">`
    // never counts (matching `openingTagPattern` character set `[A-Za-z][A-Za-z0-9:_-]*`)!
    let nameEnd = nameStart + 1;
    while (nameEnd < len) {
      const c = block.charCodeAt(nameEnd);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45 /* - */ || c === 58 /* : */ || c === 95 /* _ */) nameEnd += 1;
      else break;
    }
    if (!isTagBoundaryChar(block[nameEnd], !isClose)) {
      i += 1;
      continue;
    }
    state.inTag = true;
    state.isClose = isClose;
    state.isTarget = nameEnd - nameStart === tag.length && matchesAsciiCaseInsensitive(block, nameStart, tag);
    state.quote = 0;
    state.lastNonSpaceBeforeClose = 0;
    i = nameEnd;
  }

  return { opened, closed };
}

function countDoubleDollars(str: string): number {
  let count = 0;
  for (let i = 0; i < str.length - 1; i += 1) {
    if (str[i] === "$" && str[i + 1] === "$") {
      count += 1;
      i += 1;
    }
  }
  return count;
}

/** Per-message state. Create one with `createBlockCache` and keep it in a ref. */
export interface BlockCache {
  input: string;
  blocks: string[];
  /** The message's link definitions: a block lexed on its own sees only those inside it. */
  links: Links;
  mode: DirectiveMode;
  /**
   * How many leading blocks have been checked to sit at their expected offsets
   * in `input`. marked trims a few raws (a bare "- " lexes to "-\n"), so the
   * offsets are checked before they are trusted, but only for blocks about to
   * be reused.
   */
  verifiedCount: number;
  verifiedLength: number;
  /** False until the first split, so "" is not mistaken for a cache hit. */
  primed: boolean;
}

export function createBlockCache(): BlockCache {
  return { input: "", blocks: [], links: {}, mode: "codex", verifiedCount: 0, verifiedLength: 0, primed: false };
}

const blankLineEnding = "\n\n";

/**
 * Streaming appends to the end of the document, but text before the tail can
 * still change meaning: a lone "#" is a heading that ends the paragraph above
 * it, while "#x" continues that paragraph; "2" after a list is a paragraph,
 * while "2." is another item of that list. A block is final once it ends with
 * a blank line and the block after it is complete, that is, followed by
 * another block.
 */
function countStableBlocks(blocks: readonly string[]): number {
  for (let i = blocks.length - 3; i >= 0; i -= 1) {
    if ((blocks[i] ?? "").endsWith(blankLineEnding)) return i + 1;
  }
  return 0;
}

// A slice keeps its whole parent string alive on some engines; copying keeps
// the cache from pinning every intermediate document of a stream.
function copyString(value: string): string {
  return ` ${value}`.slice(1);
}

/** A Codex output file on its own line: consecutive ones draw as one group. */
function isOutputFile(token: Token): boolean {
  const generic = token as Token & { kind?: string; attrs?: Record<string, string> };
  return generic.type === "codex" && generic.kind === "citation" && generic.attrs?.purpose === "output";
}

function mergeTokensIntoBlocks(tokens: readonly Token[]): string[] {
  const merged: string[] = [];
  const htmlStack: string[] = [];
  let pendingOuterHtmlTag: string | null = null;
  let htmlScanState = createHtmlScanState();
  // Whether the last block holds only output files (and the blank lines between them).
  let outputRun = false;
  // Index in `tokens` up to which a closed multiline `\[...\]` span stays merged.
  let bracketMathEndIndex = -1;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const current = token.raw;
    const count = merged.length;

    // Inside an HTML block (including when the outer opening tag's quoted attribute or comment spans across a blank line).
    if (htmlStack.length > 0 || pendingOuterHtmlTag !== null) {
      merged[count - 1] += current;
      // Do not scan inside fenced/indented Markdown `code` tokens, self-contained `math` tokens, or custom composite
      // tokens (`details`, `insight`) whose nested code fences were already balanced by their own tokenizer, unless we are
      // already mid-stream inside an unclosed raw HTML comment or tag attribute!
      if (
        !htmlScanState.inComment &&
        !htmlScanState.inTag &&
        (token.type === "code" || token.type === "math" || token.type === "details" || token.type === "insight")
      ) {
        continue;
      }
      const tracked = htmlStack[htmlStack.length - 1] ?? pendingOuterHtmlTag ?? "";
      // Build the inline-code index for any non-HTML prose token: `scanHtmlTagCounts` checks `state.inComment`
      // and `state.inTag` at every character BEFORE consulting `openerEnds`, so prose code spans following a
      // cross-token `-->` or closing `>` on the same token are still protected!
      const allowInlineCodeSpans = token.type !== "html";
      const { opened, closed } = scanHtmlTagCounts(current, tracked, htmlScanState, allowInlineCodeSpans);
      if (pendingOuterHtmlTag !== null) {
        const netDepth = opened - closed;
        for (let depth = 0; depth < netDepth; depth += 1) htmlStack.push(tracked);
        if (htmlStack.length > 0 || (!htmlScanState.inTag && !htmlScanState.inComment)) {
          pendingOuterHtmlTag = null;
        }
      } else {
        for (let i = 0; i < opened; i += 1) htmlStack.push(tracked);
        for (let i = 0; i < closed; i += 1) {
          if (htmlStack.length > 0 && htmlStack[htmlStack.length - 1] === tracked) htmlStack.pop();
        }
      }
      if (htmlStack.length === 0 && pendingOuterHtmlTag === null) htmlScanState = createHtmlScanState();
      continue;
    }

    if (token.type === "html" && token.block === true) {
      const opening = openingTagPattern.exec(current);
      if (opening) {
        const tag = opening[1] ?? "";
        htmlScanState = createHtmlScanState();
        const { opened, closed } = scanHtmlTagCounts(current, tag, htmlScanState);
        const netDepth = opened - closed;
        for (let depth = 0; depth < netDepth; depth += 1) {
          htmlStack.push(tag);
        }
        if (htmlStack.length === 0) {
          if ((htmlScanState.inTag && htmlScanState.isTarget && !htmlScanState.isClose && !voidElements[tag.toLowerCase()]) || htmlScanState.inComment) {
            pendingOuterHtmlTag = tag;
          } else {
            htmlScanState = createHtmlScanState();
          }
        }
      }
    }


    // marked 18 gives a block's trailing blank lines their own `space` token;
    // a bare space is never content, so it folds into the block before it.
    if (token.type === "space" && count > 0) {
      merged[count - 1] += current;
      continue;
    }

    if (index <= bracketMathEndIndex && count > 0) {
      merged[count - 1] += current;
      continue;
    }

    if (isOutputFile(token)) {
      if (outputRun && count > 0) {
        merged[count - 1] += current;
        continue;
      }
      merged.push(current);
      outputRun = true;
      continue;
    }
    outputRun = false;

    // An unclosed `$$` math block owns what follows until its `$$` pair arrives.
    if (count > 0) {
      const previous = merged[count - 1] ?? "";
      if (/^ {0,3}\$\$/.test(previous) && countDoubleDollars(previous) % 2 === 1) {
        merged[count - 1] = previous + current;
        continue;
      }
    }

    // A multiline `\[...\]` display-math block split by blank lines merges
    // only when a matching `\]` actually closes it before a code block; an
    // unclosed `\[` in a completed reply leaves following blocks separate.
    if (token.type !== "code" && hasUnclosedBracketMath(current)) {
      let acc = current;
      for (let look = index + 1; look < tokens.length; look += 1) {
        const next = tokens[look]!;
        if (next.type === "code") break;
        acc += next.raw;
        if (next.type !== "space" && !hasUnclosedBracketMath(acc)) {
          bracketMathEndIndex = look;
          break;
        }
      }
    }

    merged.push(current);
  }

  return merged;
}

const CODEX_DIRECTIVE_APPEND = /(?:^|\n)::|}/;
const CODEX_DIRECTIVE_INPUT = /::(?:code-comment|browser-complete|artifact-template|created-thread|git-stage|git-commit)\{|:codex-file-citation\{/;
const CODEX_DIRECTIVE_MARKERS = /(?:^|\n) {0,3}::(?:code-comment|browser-complete|artifact-template|created-thread|git-stage|git-commit)\{|:codex-file-citation\{/g;
const BROWSER_DIRECTIVE_INPUT = /::browser-complete\{/;
const BROWSER_DIRECTIVE_MARKERS = /(?:^|\n) {0,3}::browser-complete\{/g;

function reuse(previous: BlockCache, input: string, mode: DirectiveMode): BlockCache | null {
  if (!previous.primed || previous.mode !== mode || input.length <= previous.input.length) return null;
  // A slice compared with === is a bulk comparison; startsWith walks chars.
  if (input.slice(0, previous.input.length) !== previous.input) return null;
  if (linkDefinitionPattern.test(input)) return null;
  const stableCount = countStableBlocks(previous.blocks);
  if (stableCount === 0) return null;
  if (
    previous.input.includes("\\[") &&
    input.slice(previous.input.length).includes("]") &&
    previous.blocks.slice(0, stableCount).some((block) => !/^ {0,3}(`{3,}|~{3,})/.test(block) && hasUnclosedBracketMath(block))
  ) {
    return null;
  }
  // An unfinished directive can change earlier blocks when its header or closing
  // delimiter arrives. Ordinary appends can continue reusing those blocks.
  const appended = previous.input.slice(-2) + input.slice(previous.input.length);
  const changed = mode === "codex"
    ? CODEX_DIRECTIVE_APPEND.test(appended) && CODEX_DIRECTIVE_INPUT.test(previous.input)
    : mode === "browser" && /}/.test(appended) && BROWSER_DIRECTIVE_INPUT.test(previous.input);
  if (changed) {
    let offset = 0;
    for (let index = 0; index < stableCount; index++) {
      const block = previous.blocks[index] ?? "";
      if (!previous.input.startsWith(block, offset)) return null;
      if (!/^ {0,3}(`{3,}|~{3,})/.test(block)) {
        const markers = mode === "codex" ? CODEX_DIRECTIVE_MARKERS : BROWSER_DIRECTIVE_MARKERS;
        for (const marker of block.matchAll(markers)) {
          const start = offset + marker.index + marker[0].indexOf(":");
          if (directiveChanged(previous.input.slice(start), input.slice(start))) return null;
        }
      }
      offset += block.length;
    }
  }

  let verifiedCount = previous.verifiedCount;
  let verifiedLength = previous.verifiedLength;
  // The tail can shrink the stable region (a setext underline can pull several
  // blocks into one), so never trust more blocks than are stable.
  if (verifiedCount > stableCount) {
    verifiedCount = stableCount;
    verifiedLength = 0;
    for (let i = 0; i < verifiedCount; i += 1) verifiedLength += (previous.blocks[i] ?? "").length;
  }
  while (
    verifiedCount < stableCount &&
    input.startsWith(previous.blocks[verifiedCount] ?? "", verifiedLength)
  ) {
    verifiedLength += (previous.blocks[verifiedCount] ?? "").length;
    verifiedCount += 1;
  }
  if (verifiedCount !== stableCount) return null;

  // No definition anywhere in the input (checked above), so the tail's links are the message's.
  const { tokens, links } = lexMessage(input.slice(verifiedLength), mode);
  const tail = mergeTokensIntoBlocks(tokens).map(copyString);
  return {
    input,
    mode,
    // The same string instances for stable blocks, so memo by value is free.
    blocks: previous.blocks.slice(0, stableCount).concat(tail),
    links,
    verifiedCount,
    verifiedLength,
    primed: true,
  };
}

const SPLIT_LRU_LIMIT = 150;
const SPLIT_LRU_MAX_CHARS = 100_000;
const splitLru = new Map<string, { blocks: string[]; links: Links }>();

function splitWhole(input: string, mode: DirectiveMode, streaming: boolean): BlockCache {
  // Growing tails are single-use. Keep the shared cache for remounted history.
  const key = !streaming && input.length <= SPLIT_LRU_MAX_CHARS ? `${mode}\0${input}` : null;
  const cached = key && splitLru.get(key);
  if (key && cached) {
    splitLru.delete(key);
    splitLru.set(key, cached);
    return { input, mode, blocks: cached.blocks, links: cached.links, verifiedCount: 0, verifiedLength: 0, primed: true };
  }
  const { tokens, links } = lexMessage(input, mode);
  const blocks = mergeTokensIntoBlocks(tokens).map(copyString);
  if (key) {
    splitLru.set(key, { blocks, links });
    if (splitLru.size > SPLIT_LRU_LIMIT) splitLru.delete(splitLru.keys().next().value!);
  }
  return { input, mode, blocks, links, verifiedCount: 0, verifiedLength: 0, primed: true };
}

/**
 * The message's blocks, as raw source strings that join back into the input
 * (line endings normalised). Pass the message's own cache to reuse the stable
 * prefix of the previous call; without one, every call lexes the whole text.
 */
export function splitBlocks(markdown: string, cache?: BlockCache, codex: boolean | DirectiveMode = true, streaming = false): string[] {
  const mode = directiveModeOf(codex);
  if (cache === undefined) return splitBlockTokens(markdown, mode).blocks;
  // Footnote references and definitions must share one tree.
  if (footnoteReferencePattern.test(markdown) || footnoteDefinitionPattern.test(markdown)) {
    cache.links = {};
    cache.primed = false;
    return [markdown];
  }

  const input = markdown.includes("\r") ? markdown.replace(lineEndingPattern, "\n") : markdown;
  if (cache.primed && cache.mode === mode && cache.input === input) return cache.blocks;

  const next = reuse(cache, input, mode) ?? splitWhole(input, mode, streaming);
  cache.input = next.input;
  cache.mode = mode;
  cache.blocks = next.blocks;
  cache.links = next.links;
  cache.verifiedCount = next.verifiedCount;
  cache.verifiedLength = next.verifiedLength;
  cache.primed = true;
  return next.blocks;
}

/**
 * `splitBlocks` without a cache, with the block tokens the blocks came from
 * for a caller that inspects them too. A reply with footnotes is one block
 * and is not lexed: its tokens are null.
 */
export function splitBlockTokens(markdown: string, codex: boolean | DirectiveMode = true): { blocks: string[]; tokens: Token[] | null } {
  if (footnoteReferencePattern.test(markdown) || footnoteDefinitionPattern.test(markdown)) {
    return { blocks: [markdown], tokens: null };
  }
  const input = markdown.includes("\r") ? markdown.replace(lineEndingPattern, "\n") : markdown;
  const { tokens } = lexMessage(input, codex);
  return { blocks: mergeTokensIntoBlocks(tokens), tokens };
}
