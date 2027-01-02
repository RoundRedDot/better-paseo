import { parseChart, type Chart } from "./codex-chart";
import type { Token, TokenizerThis } from "../../vendor/marked";
import { localPath } from "./render/local-path";

/** One version of a writing block: the whole body, or one `---tone <label>` alternative. */
export interface WritingSection {
  label: string | null;
  text: string;
  tokens: Token[];
}

export interface CodexFollowup {
  label: string;
  prompt: string;
}

export interface CodexToken {
  type: "codex";
  raw: string;
  chart?: Chart;
  kind: "app" | "chart" | "automation" | "automation-list" | "browser" | "git-stage" | "git-commit" | "review" | "template" | "citation" | "memory" | "writing" | "followups" | "followup" | "thread";
  attrs: Record<string, string>;
  body?: string;
  entries?: Array<{ source: string; note: string }>;
  /** A writing block whose closing `:::` has arrived. */
  closed?: boolean;
  sections?: WritingSection[];
  /** A run of follow-up list items, or the one inline follow-up. */
  items?: CodexFollowup[];
  /**
   * What a citation's `path` names: a file on the agent's machine, a web
   * address, or something that can only be shown by its name.
   */
  target?: "local" | "url" | "name";
}

// Attribute strings may contain braces and escaped quotes. Unknown or malformed
// directives stay as source text, as do incomplete streaming prefixes.
function directive(src: string, prefix: string): { raw: string; attrs: Record<string, string> } | undefined {
  if (!src.startsWith(prefix + "{")) return undefined;
  let pos = prefix.length + 1;
  const attrs: Record<string, string> = {};
  while (pos < src.length) {
    while (src[pos] === " " || src[pos] === "\t" || src[pos] === "\n") pos++;
    if (src[pos] === "}") return { raw: src.slice(0, pos + 1), attrs };
    const key = /^[\w-]+/.exec(src.slice(pos))?.[0];
    if (!key || attrs[key] !== undefined) return undefined;
    pos += key.length;
    if (src[pos++] !== "=") return undefined;
    let value = "";
    if (src[pos] === '"') {
      pos++;
      let closed = false;
      while (pos < src.length) {
        const ch = src[pos++]!;
        if (ch === '"') { closed = true; break; }
        if (ch === "\\" && (src[pos] === '"' || src[pos] === "\\")) value += src[pos++]!;
        else value += ch;
      }
      if (!closed) return undefined;
    } else {
      const bare = /^[^\s}]+/.exec(src.slice(pos))?.[0];
      if (!bare) return undefined;
      value = bare;
      pos += bare.length;
    }
    attrs[key] = value;
    if (src[pos] !== "}" && !/\s/.test(src[pos] ?? "")) return undefined;
  }
  return undefined;
}

export function codexPath(path: string): string | null {
  return localPath(/^file:\/\//i.test(path) ? path : path.replace(/%/g, "%25"));
}

type LegacyBody = { state: "open" | "blocked" } | { state: "closed"; body: string; raw: string };

function legacyBody(following: string, allowBlank: boolean): LegacyBody {
  const start = /^[ \t]*\n/.exec(following);
  if (!start) return { state: following.trim() ? "blocked" : "open" };
  let pos = start[0].length;
  const bodyStart = pos;
  let fence: { marker: string; length: number } | undefined;
  while (pos < following.length) {
    const newline = following.indexOf("\n", pos);
    const end = newline < 0 ? following.length : newline;
    const line = following.slice(pos, end);
    if (pos === bodyStart && line.trim() === "" && !allowBlank) return { state: "blocked" };
    if (!fence && /^ {0,3}::code-comment\{/.test(line)) return { state: "blocked" };
    if (!fence && /^::[ \t]*$/.test(line)) {
      const body = following.slice(bodyStart, pos).trim();
      return body ? { state: "closed", body, raw: following.slice(0, end) } : { state: "blocked" };
    }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) fence = { marker: marker[0]!, length: marker.length };
    else if (marker && fence && marker[0] === fence.marker && marker.length >= fence.length && /^ {0,3}(`+|~+)[ \t]*$/.test(line)) fence = undefined;
    if (newline < 0) break;
    pos = newline + 1;
  }
  return { state: "open" };
}

/** Whether an append completed an earlier directive or its legacy review body. */
export function directiveChanged(before: string, after: string): boolean {
  const prefix = ["::code-comment", "::browser-complete", "::artifact-template", "::created-thread", "::git-stage", "::git-commit", ":codex-file-citation"]
    .find((item) => before.startsWith(item + "{"));
  if (!prefix) return false;
  const old = directive(before, prefix);
  const next = directive(after, prefix);
  if (!old) return next !== undefined;
  if (prefix !== "::code-comment" || old.attrs.body) return false;
  const allowBlank = !old.attrs.title;
  return legacyBody(before.slice(old.raw.length), allowBlank).state === "open" &&
    legacyBody(after.slice(old.raw.length), allowBlank).state === "closed";
}

const WEB_ADDRESS = /^https?:\/\/[^\s/]+/i;

// `mode` is documented as "omit it"; a value there does not change what the path names.
function citation(src: string): CodexToken | undefined {
  const parsed = directive(src, ":codex-file-citation");
  if (!parsed || !parsed.attrs.path || !["source", "output"].includes(parsed.attrs.purpose ?? "")) return undefined;
  const target = WEB_ADDRESS.test(parsed.attrs.path) ? "url" : codexPath(parsed.attrs.path) !== null ? "local" : "name";
  return { type: "codex", kind: "citation", ...parsed, target };
}

const FOLLOWUP_PREFIX = ":codex-followup[";

/** `:codex-followup[visible phrase]{prompt="…"}`: a suggested next request. */
function followup(src: string): { raw: string; item: CodexFollowup } | undefined {
  if (!src.startsWith(FOLLOWUP_PREFIX)) return undefined;
  const close = src.indexOf("]", FOLLOWUP_PREFIX.length);
  const newline = src.indexOf("\n");
  if (close < 0 || (newline >= 0 && newline < close)) return undefined;
  const label = src.slice(FOLLOWUP_PREFIX.length, close).trim();
  const parsed = directive(src.slice(close + 1), "");
  if (!label || !parsed) return undefined;
  const prompt = parsed.attrs.prompt?.trim() || label;
  return { raw: src.slice(0, close + 1 + parsed.raw.length), item: { label, prompt } };
}

const BROWSER_COMPLETE_PREFIX = "::browser-complete";

/** `::browser-complete{title="…"}`: CUA/browser activity ended, from Codex and other harnesses. */
function browserComplete(src: string, requireLineEnd: boolean): CodexToken | undefined {
  const parsed = directive(src, BROWSER_COMPLETE_PREFIX);
  if (!parsed || !parsed.attrs.title) return undefined;
  if (requireLineEnd && !/^[ \t]*(?:\n|$)/.test(src.slice(parsed.raw.length))) return undefined;
  return { type: "codex", kind: "browser", ...parsed };
}

/** The browser-complete block tokenizer on its own, for replies from any provider. */
export function browserCompleteBlockTokenizer(this: TokenizerThis, src: string): CodexToken | undefined {
  const indent = /^ {0,3}/.exec(src)?.[0] ?? "";
  const text = src.slice(indent.length);
  if (!text.startsWith(BROWSER_COMPLETE_PREFIX + "{")) return undefined;
  const token = browserComplete(text, true);
  return token ? { ...token, raw: indent + token.raw } : undefined;
}

export function browserCompleteBlockStart(src: string): number | undefined {
  const match = /(?:^|\n) {0,3}::browser-complete\{/.exec(src);
  return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : undefined;
}

/** The inline form some harnesses append to prose: `… done. ::browser-complete{title="Done"}`. */
export function browserCompleteInlineStart(src: string): number | undefined {
  const index = src.indexOf(BROWSER_COMPLETE_PREFIX + "{");
  return index >= 0 ? index : undefined;
}

export function browserCompleteInlineTokenizer(src: string): CodexToken | undefined {
  if (!src.startsWith(BROWSER_COMPLETE_PREFIX + "{")) return undefined;
  return browserComplete(src, false);
}

export function codexInlineStart(src: string): number | undefined {
  const starts = [src.indexOf(":codex-file-citation{"), src.indexOf(FOLLOWUP_PREFIX), src.indexOf(BROWSER_COMPLETE_PREFIX + "{")].filter((index) => index >= 0);
  return starts.length ? Math.min(...starts) : undefined;
}

export function codexInlineTokenizer(src: string): CodexToken | undefined {
  const next = followup(src);
  if (next) return { type: "codex", kind: "followup", raw: next.raw, attrs: {}, items: [next.item] };
  return citation(src) ?? browserCompleteInlineTokenizer(src);
}

const FOLLOWUP_ITEM = /^ {0,3}[-*+][ \t]+(?=:codex-followup\[)/;

/** A list made only of follow-ups, one per item; blank lines between items keep the run. */
function followupList(src: string): CodexToken | undefined {
  const items: CodexFollowup[] = [];
  let pos = 0;
  let end = 0;
  while (pos < src.length) {
    const newline = src.indexOf("\n", pos);
    const lineEnd = newline < 0 ? src.length : newline;
    const line = src.slice(pos, lineEnd);
    const bullet = FOLLOWUP_ITEM.exec(line);
    if (!bullet) {
      if (line.trim() === "" && items.length > 0 && newline >= 0) { pos = newline + 1; continue; }
      break;
    }
    const next = followup(line.slice(bullet[0].length));
    if (!next || line.slice(bullet[0].length + next.raw.length).trim() !== "") break;
    items.push(next.item);
    end = newline < 0 ? src.length : newline + 1;
    pos = end;
  }
  return items.length ? { type: "codex", kind: "followups", raw: src.slice(0, end), attrs: {}, items } : undefined;
}

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const WRITING_CLOSE = /^ {0,3}:::[ \t]*$/;
const TONE_LINE = /^---tone[ \t]+(\S.*?)[ \t]*$/;

/**
 * The lines of `body` outside code fences, with their offsets: a `:::` or a
 * `---tone` line quoted in a fence is code, not the block's structure.
 */
function eachOpenLine(body: string, visit: (line: string, start: number, end: number) => boolean): void {
  let fence: { char: string; length: number } | undefined;
  for (let offset = 0; offset < body.length;) {
    const newline = body.indexOf("\n", offset);
    const lineEnd = newline < 0 ? body.length : newline;
    const line = body.slice(offset, lineEnd);
    const run = FENCE_LINE.exec(line);
    if (fence) {
      if (run && run[1]![0] === fence.char && run[1]!.length >= fence.length && run[2]!.trim() === "") fence = undefined;
    } else if (run && !(run[1]![0] === "`" && run[2]!.includes("`"))) {
      fence = { char: run[1]![0]!, length: run[1]!.length };
    } else if (visit(line, offset, newline < 0 ? body.length : newline + 1)) return;
    offset = lineEnd + 1;
  }
}

/**
 * The block's versions. Two or more `---tone <label>` lines make one section
 * each, text before the first joining the first; a single marker is dropped,
 * since one alternative is just the draft.
 */
function writingSections(body: string): Array<{ label: string | null; text: string }> {
  const marks: Array<{ label: string; start: number; end: number }> = [];
  eachOpenLine(body, (line, start, end) => {
    const tone = TONE_LINE.exec(line);
    if (tone) marks.push({ label: tone[1]!, start, end });
    return false;
  });
  if (marks.length === 0) return [{ label: null, text: body }];
  if (marks.length === 1) return [{ label: null, text: body.slice(0, marks[0]!.start) + body.slice(marks[0]!.end) }];
  return marks.map((mark, index) => ({
    label: mark.label,
    text: (index === 0 ? body.slice(0, mark.start) : "") + body.slice(mark.end, marks[index + 1]?.start ?? body.length),
  }));
}

/**
 * `:::writing{variant id …}` up to a `:::` line: a finished piece of writing
 * (a document, an email, a post). Until the closing line arrives the block
 * takes the rest of the reply, so a draft that is still streaming is already
 * a card. A header line still arriving is an empty card too.
 */
function writing(lexer: TokenizerThis["lexer"] | undefined, src: string, indent: string): CodexToken | undefined {
  const text = src.slice(indent.length);
  if (!text.startsWith(":::writing{")) return undefined;
  const parsed = directive(text, ":::writing");
  if (!parsed) {
    if (text.includes("\n")) return undefined;
    return { type: "codex", kind: "writing", raw: src, attrs: {}, closed: false, sections: [] };
  }
  const header = /^[ \t]*(?:\n|$)/.exec(text.slice(parsed.raw.length));
  if (!header) return undefined;
  const bodyStart = indent.length + parsed.raw.length + header[0].length;
  const rest = src.slice(bodyStart);
  let bodyEnd = rest.length;
  let end = rest.length;
  let closed = false;
  eachOpenLine(rest, (line, start, lineEnd) => {
    if (!WRITING_CLOSE.test(line)) return false;
    bodyEnd = start;
    end = lineEnd;
    closed = true;
    return true;
  });
  const sections = writingSections(rest.slice(0, bodyEnd)).map((section): WritingSection => {
    if (!lexer) return { ...section, tokens: [] };
    // Queue inline parsing on the owning lexer, as an insight does.
    const top = lexer.state.top;
    lexer.state.top = true;
    const tokens = lexer.blockTokens(section.text, []);
    lexer.state.top = top;
    return { ...section, tokens };
  });
  return { type: "codex", kind: "writing", raw: src.slice(0, bodyStart + end), attrs: parsed.attrs, closed, sections };
}

function widget(src: string): CodexToken | undefined {
  const match = /^\uE200(visualize|genui)\uE202(\{[^\n\uE201]*\})\uE201(?=[ \t]*(?:\n|$))/.exec(src)
    ?? /^\u3010(genui)\|(\{[^\n]*\})\u3011(?=[ \t]*(?:\n|$))/.exec(src);
  if (!match) return undefined;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(match[2]!);
  } catch {
    // Malformed directives remain literal Markdown.
    return undefined;
  }
  if (match[1] === "genui") {
    if (Object.keys(payload).length !== 1) return undefined;
    if ("app_block" in payload) {
      const app = payload.app_block;
      if (!app || typeof app !== "object" || !("content" in app)) return;
      const body = app.content;
      if (typeof body !== "string" || !/^\s*<[a-z!][\s\S]*>\s*$/i.test(body)) return;
      return { type: "codex", kind: "app", raw: match[0], attrs: {}, body };
    }
    if ("charts_widget_v2" in payload) {
      const chart = parseChart(payload.charts_widget_v2);
      return chart ? { type: "codex", kind: "chart", raw: match[0], attrs: {}, chart } : undefined;
    }
    const list = payload.list_automations;
    if (list && typeof list === "object" && !Array.isArray(list) && Object.keys(list).length === 0) {
      return { type: "codex", kind: "automation-list", raw: match[0], attrs: {} };
    }
    const task = payload.automation;
    if (!task || typeof task !== "object" || !("id" in task) || Object.keys(task).length !== 1) return undefined;
    if (typeof task.id !== "string" || !/^Automation_[a-zA-Z0-9_-]+$/.test(task.id)) return undefined;
    return { type: "codex", kind: "automation", raw: match[0], attrs: { id: task.id } };
  }
  const { path } = payload;
  if (typeof path !== "string" || !/^(?:\/|[A-Za-z]:[\\/]).+\.html$/i.test(path) || !codexPath(path)) return undefined;
  return { type: "codex", kind: "citation", raw: match[0], target: "local", attrs: { path, purpose: "output" } };
}

const BLOCK_START = /(?:^|\n) {0,3}(?:\uE200(?:visualize|genui)\uE202\{|\u3010genui\|\{|::browser-complete\{|::git-(?:stage|commit)\{|::code-comment\{|::artifact-template\{|::created-thread\{|:::writing\{|:codex-file-citation\{|[-*+][ \t]+:codex-followup\[|<oai-mem-citation>)/;
export function codexBlockStart(src: string): number | undefined {
  const match = BLOCK_START.exec(src);
  return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : undefined;
}

export function codexBlockTokenizer(this: TokenizerThis, src: string): CodexToken | undefined {
  const indent = /^ {0,3}/.exec(src)?.[0] ?? "";
  const text = src.slice(indent.length);
  if (text.startsWith(":::writing{")) return writing(this?.lexer, src, indent);
  if (FOLLOWUP_ITEM.test(src)) return followupList(src);
  const file = citation(text);
  const marker = widget(text);
  if (marker) return { ...marker, raw: indent + marker.raw };
  if (file?.attrs.purpose === "output" && /^[ \t]*(?:\n|$)/.test(text.slice(file.raw.length))) {
    return { ...file, raw: indent + file.raw };
  }
  if (text.startsWith("<oai-mem-citation>")) {
    const end = text.indexOf("</oai-mem-citation>");
    if (end < 0) return undefined;
    const raw = indent + text.slice(0, end + "</oai-mem-citation>".length);
    const rest = src.slice(raw.length);
    if (rest && !/^\s*(?:\n|$)/.test(rest)) return undefined;
    const inner = text.slice("<oai-mem-citation>".length, end);
    const entriesText = /<citation_entries>\s*([\s\S]*?)\s*<\/citation_entries>/.exec(inner)?.[1];
    if (!entriesText) return undefined;
    const entries = entriesText.split("\n").map((line) => {
      const entry = /^(.+?)\|note=\[(.*)\]$/.exec(line.trim());
      return entry ? { source: entry[1]!, note: entry[2]! } : undefined;
    });
    if (entries.some((entry) => !entry)) return undefined;
    return { type: "codex", kind: "memory", attrs: {}, raw, entries: entries as Array<{ source: string; note: string }> };
  }
  if (text.startsWith(BROWSER_COMPLETE_PREFIX + "{")) {
    const token = browserComplete(text, true);
    return token ? { ...token, raw: indent + token.raw } : undefined;
  }
  for (const [prefix, kind] of [["::code-comment", "review"], ["::artifact-template", "template"], ["::created-thread", "thread"],
    ["::git-stage", "git-stage"], ["::git-commit", "git-commit"]] as const) {
    const parsed = directive(text, prefix);
    if (!parsed) continue;
    const attrs = parsed.attrs;
    if ((kind === "git-stage" || kind === "git-commit") && (!attrs.cwd?.trim() || parsed.raw.includes("\n"))) return undefined;
    if (kind === "thread" && !attrs.threadId && !attrs.clientThreadId) return undefined;
    if (kind === "template" && (!attrs.display_name || !attrs.artifact_kind || !attrs.skill_name)) return undefined;
    if (kind === "review" && !attrs.file) return undefined;
    let raw = indent + parsed.raw;
    let body: string | undefined;
    // Older code-review output puts the explanation between the directive and ::.
    if (kind === "review" && !attrs.body) {
      const following = src.slice(raw.length);
      const match = legacyBody(following, !attrs.title);
      if (match.state === "closed") {
        body = match.body;
        raw += match.raw;
      } else if (!attrs.title) return undefined;
    }
    if (kind === "review" && !attrs.title && !body) return undefined;
    if (!/^[ \t]*(?:\n|$)/.test(src.slice(raw.length))) return undefined;
    return { type: "codex", kind, attrs, raw, body };
  }
  return undefined;
}

export function codexFileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** The file name a web address ends in, or its host when the path has none. */
export function urlFileName(url: string): string {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? "");
    return name || parsed.host;
  } catch {
    return url;
  }
}

export function citationLabel(token: CodexToken): string {
  if (token.kind === "followup") return token.items?.[0]?.label ?? "";
  if (token.kind === "browser") return token.attrs.title ?? "";
  const path = token.attrs.path!;
  const name = token.target === "url" ? urlFileName(path)
    : codexFileName(/^file:\/\//i.test(path) && token.target !== "name" ? codexPath(path)! : path);
  const location = token.attrs.page_number ? ` · p. ${token.attrs.page_number}` : token.attrs.sheet && token.attrs.range ? ` · ${token.attrs.sheet} ${token.attrs.range}` : "";
  return name + location;
}
