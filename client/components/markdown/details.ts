import type { Token, TokenizerThis } from "../../vendor/marked";

/**
 * `<details>` with an optional `<summary>`, as Codex draws it: a disclosure
 * row instead of the tags' source. Without this marked lexes the opening tags,
 * the body and the closing tag as separate blocks, and HTML is shown as source.
 */
export interface DetailsToken {
  type: "details";
  raw: string;
  /** The summary's source with its tags removed; "" when there is none. */
  summary: string;
  summaryTokens: Token[];
  /** The body's markdown source. */
  text: string;
  tokens: Token[];
  /** The `open` attribute: the disclosure starts expanded. */
  open: boolean;
  /** False while the closing `</details>` has not arrived (a streaming tail). */
  closed: boolean;
}

const OPEN = /^ {0,3}<details(?=[\s>])([^>]*)>/i;
const START = /(?:^|\n) {0,3}<details(?=[\s>])[^>]*>/i;
const SUMMARY_OPEN = /^\s*<summary(?=[\s>])[^>]*>/i;
const SUMMARY_CLOSE = /<\/summary\s*>/i;
const TAG = /<details(?=[\s>])[^>]*>|<\/details\s*>/gi;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HTML_TAG = /<\/?[A-Za-z][\w:-]*(?:\s[^>]*)?\/?>/g;

export function detailsStart(src: string): number | undefined {
  const match = START.exec(src);
  if (!match) return undefined;
  return match.index + (match[0].startsWith("\n") ? 1 : 0);
}

/** Where the body ends: the `</details>` that closes the opening tag, outside code fences. */
function findClose(src: string, from: number): { bodyEnd: number; end: number } | undefined {
  let depth = 1;
  let fence: { char: string; length: number } | undefined;
  for (let offset = from; offset < src.length;) {
    const newline = src.indexOf("\n", offset);
    const lineEnd = newline < 0 ? src.length : newline;
    const line = src.slice(offset, lineEnd);
    const run = FENCE.exec(line);
    if (fence) {
      if (run && run[1]![0] === fence.char && run[1]!.length >= fence.length && run[2]!.trim() === "") {
        fence = undefined;
      }
    } else if (run && !(run[1]![0] === "`" && run[2]!.includes("`"))) {
      fence = { char: run[1]![0]!, length: run[1]!.length };
    } else {
      TAG.lastIndex = 0;
      for (let tag = TAG.exec(line); tag !== null; tag = TAG.exec(line)) {
        depth += tag[0][1] === "/" ? -1 : 1;
        if (depth === 0) {
          const bodyEnd = offset + tag.index;
          let end = bodyEnd + tag[0].length;
          // The rest of the closing line, when blank, belongs to this block.
          if (src.slice(end, lineEnd).trim() === "") end = newline < 0 ? src.length : newline + 1;
          return { bodyEnd, end };
        }
      }
    }
    offset = lineEnd + 1;
  }
  return undefined;
}

export function detailsTokenizer(this: TokenizerThis, src: string): DetailsToken | undefined {
  const opening = OPEN.exec(src);
  if (!opening) return undefined;
  const open = /(?:^|\s)open(?:\s|=|$)/i.test(opening[1] ?? "");
  let bodyStart = opening[0].length;
  let summary = "";
  const summaryOpen = SUMMARY_OPEN.exec(src.slice(bodyStart));
  if (summaryOpen) {
    const summaryStart = bodyStart + summaryOpen[0].length;
    const close = SUMMARY_CLOSE.exec(src.slice(summaryStart));
    if (close) {
      summary = src.slice(summaryStart, summaryStart + close.index);
      bodyStart = summaryStart + close.index + close[0].length;
    } else {
      // The summary is still streaming: everything so far is its text.
      summary = src.slice(summaryStart);
      bodyStart = src.length;
    }
  }
  const found = findClose(src, bodyStart);
  const bodyEnd = found?.bodyEnd ?? src.length;
  const end = found?.end ?? src.length;
  // A closing tag on the summary's line leaves only a newline before the body.
  const text = src.slice(bodyStart, bodyEnd).replace(/^[ \t]*\n/, "");
  const summaryText = summary.replace(HTML_TAG, "").replace(/\s+/g, " ").trim();
  // Queue inline parsing on the owning lexer, as an insight does.
  const top = this.lexer.state.top;
  this.lexer.state.top = true;
  const tokens = this.lexer.blockTokens(text, []);
  this.lexer.state.top = top;
  const summaryTokens = summaryText === "" ? [] : this.lexer.inline(summaryText, []);
  return {
    type: "details",
    raw: src.slice(0, end),
    summary: summaryText,
    summaryTokens,
    text,
    tokens,
    open,
    closed: found !== undefined,
  };
}
