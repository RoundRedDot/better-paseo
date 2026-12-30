import type { Token, TokenizerThis } from "../../vendor/marked";

/**
 * Feishu / Lark `<at user_id="...">Name</at>` mention syntax.
 *
 * Agents replying to Feishu threads often include `<at ...>` tags in their
 * Markdown replies. Without a tokenizer, marked emits raw `<at ...>` HTML
 * tokens (or a block HTML token for self-closing tags), exposing opaque IDs
 * like `ou_...` in the chat timeline.
 */
export interface MentionToken {
  type: "mention";
  raw: string;
  /** Visible label without the leading `@`. */
  name: string;
  /** Target user identifier from `user_id` / `id` / `open_id` (e.g. `ou_...` or `all`). */
  userId: string;
}

const AT_START_RE = /<at(?=\s)/i;
const AT_OPEN_RE = /^<at(\s+[^>]*?)(\/?)>/i;
const AT_ATTR_RE = /([A-Za-z_][\w-]*)\s*=\s*(?:["\u201c]([^"\u201c\u201d]*)["\u201d]|['\u2018]([^'\u2018\u2019]*)['\u2019]|([^\s"'=<>`\u201c\u201d\u2018\u2019/]+))/g;
const AT_CLOSE_RE = /^<\/at\s*>/i;
const AT_ID_KEYS = ["user_id", "id", "open_id"] as const;

interface ParsedOpenTag {
  end: number;
  selfClosing: boolean;
  userId: string;
}

function parseOpenAtTag(src: string): ParsedOpenTag | null {
  const match = AT_OPEN_RE.exec(src);
  if (!match) return null;
  const attrSource = match[1] ?? "";
  const selfClosing = match[2] === "/";
  let userId = "";
  let valid = true;
  let cursor = 0;

  // Reject unparsed garbage inside the opening tag so arbitrary prose like
  // `<at foo bar>` is left untouched.
  AT_ATTR_RE.lastIndex = 0;
  let attr: RegExpExecArray | null;
  while ((attr = AT_ATTR_RE.exec(attrSource)) !== null) {
    if (attrSource.slice(cursor, attr.index).trim() !== "") {
      valid = false;
      break;
    }
    const key = (attr[1] ?? "").toLowerCase();
    const value = (attr[2] ?? attr[3] ?? attr[4] ?? "").trim();
    if (!userId && (AT_ID_KEYS as readonly string[]).includes(key) && value !== "") {
      userId = value;
    }
    cursor = attr.index + attr[0].length;
  }
  if (!valid || attrSource.slice(cursor).trim() !== "" || !userId) return null;
  return { end: match[0].length, selfClosing, userId };
}

function resolveMentionName(body: string, userId: string): string {
  const trimmed = body.trim().replace(/^@+/, "");
  if (trimmed !== "") return trimmed;
  if (userId.toLowerCase() === "all") return "所有人";
  return userId;
}

/** Formatted display/copy text for a Feishu mention token. */
export function mentionLabel(token: Pick<MentionToken, "name">): string {
  return `@${token.name}`;
}

export function mentionInlineStart(src: string): number | undefined {
  const index = src.search(AT_START_RE);
  return index >= 0 ? index : undefined;
}

export function mentionInlineTokenizer(src: string): MentionToken | undefined {
  if (!src.startsWith("<")) return undefined;
  const open = parseOpenAtTag(src);
  if (!open) return undefined;
  if (open.selfClosing) {
    return {
      type: "mention",
      raw: src.slice(0, open.end),
      name: resolveMentionName("", open.userId),
      userId: open.userId,
    };
  }
  const rest = src.slice(open.end);
  const closeIndex = rest.search(/<\/at\s*>/i);
  if (closeIndex < 0) return undefined;
  const body = rest.slice(0, closeIndex);
  // Keep single-line / short mention bodies; reject nested markup or blank lines.
  if (body.includes("<") || body.includes("\n\n")) return undefined;
  const closeMatch = AT_CLOSE_RE.exec(rest.slice(closeIndex));
  if (!closeMatch) return undefined;
  const raw = src.slice(0, open.end + closeIndex + closeMatch[0].length);
  return {
    type: "mention",
    raw,
    name: resolveMentionName(body, open.userId),
    userId: open.userId,
  };
}

const LEADING_AT_LINE_RE = /^ {0,3}<at(?=\s)/i;

/**
 * Self-closing or multi-line `<at ...>` at the start of a block would otherwise
 * be consumed by CommonMark's Type 7 HTML block rule, swallowing subsequent
 * lines as raw HTML. Matching it as a paragraph ensures inline mention
 * rendering and preserves following lines as normal prose.
 *
 * No `startBlock` is needed: CommonMark Type 7 HTML blocks never interrupt a
 * paragraph, so mid-paragraph `<at ...>` lines are already handled inline.
 */
export function mentionBlockTokenizer(this: TokenizerThis, src: string): Token | undefined {
  if (!LEADING_AT_LINE_RE.test(src)) return undefined;
  const leading = /^ {0,3}/.exec(src)?.[0] ?? "";
  const body = src.slice(leading.length);
  const open = parseOpenAtTag(body);
  if (!open) return undefined;
  // Only intercept forms that CommonMark would turn into a Type 7 HTML block:
  // a lone self-closing `<at .../>` line or an opening `<at ...>` followed by a newline.
  const afterOpen = body.slice(open.end);
  const isHtmlBlockTrigger = open.selfClosing
    ? /^[ \t]*(?:\n|$)/.test(afterOpen)
    : /^[ \t]*\n/.test(afterOpen);
  if (!isHtmlBlockTrigger) return undefined;

  const mention = mentionInlineTokenizer(body);
  if (!mention) return undefined;

  // Consume only the mention's own line(s) plus trailing horizontal spaces and
  // at most a single line break when the next line starts another block
  // (heading, list, blockquote, fence, rule, or blank line). Otherwise keep
  // plain continuation lines in the same paragraph.
  const mentionEnd = leading.length + mention.raw.length;
  const afterMention = src.slice(mentionEnd);
  const sameLineEnd = afterMention.indexOf("\n");
  let end = sameLineEnd >= 0 ? mentionEnd + sameLineEnd : src.length;
  while (end < src.length) {
    if (src[end] !== "\n") break;
    const nextStart = end + 1;
    if (nextStart >= src.length) {
      end = nextStart;
      break;
    }
    const nextLineEnd = src.indexOf("\n", nextStart);
    const nextLine = nextLineEnd >= 0 ? src.slice(nextStart, nextLineEnd) : src.slice(nextStart);
    // Stop before blank lines or lines that interrupt a CommonMark paragraph.
    if (/^[ \t]*$/.test(nextLine) ||
      /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|`{3,}|~{3,}|(?:[-*+]|\d{1,9}[.)])[ \t]+\S|(?:[-*_][ \t]*){3,}$)/.test(nextLine)) {
      end = nextStart;
      break;
    }
    end = nextLineEnd >= 0 ? nextLineEnd : src.length;
  }
  const raw = src.slice(0, end);
  const text = raw.trimEnd();
  return {
    type: "paragraph",
    raw,
    text,
    tokens: this.lexer.inline(text),
  };
}

/**
 * Replace a hard break (`  \n`) immediately after leading `<at>` mention(s)
 * (e.g. `<at ...>Name</at>  \nFollow-up prose`) with a single space so the
 * mention flows cleanly with the following line.
 */
export function normalizeMentionInlineBreaks(tokens: readonly Token[] | undefined): readonly Token[] | undefined {
  if (!tokens || tokens.length < 3) return tokens;
  let cursor = 0;
  let mentions = 0;
  while (cursor < tokens.length) {
    const token = tokens[cursor]!;
    if (token.type === "mention") {
      mentions += 1;
      cursor += 1;
      continue;
    }
    if (token.type === "text" && token.text.trim() === "") {
      cursor += 1;
      continue;
    }
    break;
  }
  if (mentions === 0 || cursor >= tokens.length) return tokens;
  if (tokens[cursor]?.type !== "br") return tokens;
  const after = tokens.slice(cursor + 1);
  if (after.length === 0) return tokens;
  const spaceToken: Token = { type: "text", raw: " ", text: " ", escaped: false } as Token;
  return [...tokens.slice(0, cursor), spaceToken, ...after];
}

/**
 * Whether `tokens` contains any Feishu mention token at any nesting depth.
 */
export function hasMentionInline(tokens: readonly Token[] | undefined): boolean {
  if (!tokens) return false;
  return tokens.some((token) =>
    token.type === "mention" || ("tokens" in token && token.tokens && hasMentionInline(token.tokens)));
}
