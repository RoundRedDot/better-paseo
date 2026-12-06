import type { HighlightLine, HighlightToken } from "../shared/highlight-rpc";
import type { Highlighter } from "./highlight-dependencies";

// The highlighter's pure parts: which grammar a request names, which blocks
// are too big to tokenise, and one tokenising run. Both the highlight worker
// (`server/highlight-worker.ts`) and the in-process fallback a checkout uses
// (`server/highlight-service.ts`) call these, so they hold no state.

export const DARK_THEME = "github-dark-default";
export const LIGHT_THEME = "github-light-default";

/**
 * A runaway tool output would hold the highlighter for every other block, and
 * in a checkout, where it runs on the plugin's own event loop, every other
 * request too. Code past 400 KB or 4000 lines comes back unhighlighted
 * instead.
 *
 * The line limit is separate because the heavy grammars, TypeScript and shell
 * among them, cost time quadratic in the length of one line: measured here,
 * one 1 KB line takes about 40 ms, one 4 KB line about 640 ms, and one 400 KB
 * line never finishes. A line that long is minified code or an encoded blob,
 * whose colours nobody reads, so a single over-long line makes the whole block
 * plain as well.
 */
const MAX_CODE_BYTES = 400 * 1024;
const MAX_CODE_LINES = 4000;
const MAX_LINE_CHARS = 1000;

/** shiki packs the style flags into one number. Only these two reach the client. */
const FONT_STYLE_ITALIC = 1;
const FONT_STYLE_BOLD = 2;

/**
 * Hints that no grammar answers to on its own.
 *
 * A grammar registers its own aliases, so `bash` already reaches `shellscript`
 * and `ts` already reaches `typescript`. These entries pin the mapping so it
 * survives a grammar dropping an alias, and they route the plain-text hints to
 * null instead of to a grammar.
 */
const ALIASES: Record<string, string | null> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  sh: "shellscript",
  bash: "shellscript",
  shell: "shellscript",
  zsh: "shellscript",
  py: "python",
  md: "markdown",
  yml: "yaml",
  docker: "docker",
  dockerfile: "docker",
  ps1: "powershell",
  rs: "rust",
  // Keep Go unhighlighted while its grammar can block the plugin worker (#95).
  go: null,
  golang: null,
  plaintext: null,
  text: null,
  txt: null,
};

/** File extensions the chat shows often, lower-case and without the dot. */
const EXTENSIONS: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "json",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  py: "python",
  pyi: "python",
  diff: "diff",
  patch: "diff",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  markdown: "markdown",
  rs: "rust",
  html: "html",
  htm: "html",
  css: "css",
  sql: "sql",
  toml: "toml",
  dockerfile: "docker",
  ps1: "powershell",
  psm1: "powershell",
};

/** The part of a shiki token this plugin reads. */
interface ShikiToken {
  content: string;
  color?: string;
  fontStyle?: number;
}

/** Returns the last path segment of a file name, trimmed and lower-cased. */
function lastSegment(name: string): string {
  const parts = name.replace(/\\/g, "/").split("/");
  return (parts[parts.length - 1] ?? "").trim().toLowerCase();
}

/** Reads a grammar out of a file name, by extension or by a bare `Dockerfile`. */
function fromFileName(name: string): string | null {
  const base = lastSegment(name);
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "docker";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return null;
  return EXTENSIONS[base.slice(dot + 1)] ?? null;
}

/**
 * Reads a grammar out of a language hint.
 *
 * Returns undefined when the hint names nothing known, which lets the caller
 * fall through to the file name, and null when it names plain text, which is
 * an answer and must not fall through.
 */
function fromHint(loaded: Set<string>, hint: string): string | null | undefined {
  const key = hint.trim().toLowerCase();
  if (!key) return undefined;
  if (Object.hasOwn(ALIASES, key)) {
    const mapped = ALIASES[key] ?? null;
    return mapped !== null && loaded.has(mapped) ? mapped : null;
  }
  return loaded.has(key) ? key : undefined;
}

/** Picks the grammar for a request, or null to render the text unhighlighted. */
export function resolveLanguage(
  loaded: Set<string>,
  hint: string | undefined,
  filename: string | undefined,
): string | null {
  if (hint) {
    const named = fromHint(loaded, hint);
    if (named !== undefined) return named;
    // A hint is sometimes a path, because a tool labels a block with its file.
    const derived = fromFileName(hint);
    if (derived !== null && loaded.has(derived)) return derived;
  }
  if (filename) {
    const derived = fromFileName(filename);
    if (derived !== null && loaded.has(derived)) return derived;
  }
  return null;
}

function splitLines(code: string): string[] {
  return code.split(/\r?\n/);
}

/** Measures what the guards need in one pass, without allocating. */
function measure(code: string): { lines: number; longest: number } {
  let lines = 1;
  let longest = 0;
  let start = 0;
  for (;;) {
    const at = code.indexOf("\n", start);
    if (at === -1) {
      return { lines, longest: Math.max(longest, code.length - start) };
    }
    longest = Math.max(longest, at - start);
    lines += 1;
    start = at + 1;
  }
}

/** One token per line, uncoloured, so the client still renders the text. */
export function plainLines(code: string): HighlightLine[] {
  return splitLines(code).map((text) => (text === "" ? [] : [{ text, color: null }]));
}

function toLines(tokenLines: readonly (readonly ShikiToken[])[]): HighlightLine[] {
  return tokenLines.map((tokens) => {
    const line: HighlightLine = [];
    for (const token of tokens) {
      // An empty run carries no glyphs, and dropping it keeps the wire small.
      if (token.content === "") continue;
      const style = token.fontStyle ?? 0;
      const out: HighlightToken = { text: token.content, color: token.color ?? null };
      if ((style & FONT_STYLE_BOLD) !== 0) out.bold = true;
      if ((style & FONT_STYLE_ITALIC) !== 0) out.italic = true;
      line.push(out);
    }
    return line;
  });
}

/** Whether a block is past the size guards and comes back unhighlighted without reaching a grammar. */
export function tooBigToHighlight(code: string): boolean {
  const size = measure(code);
  return (
    Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES ||
    size.lines > MAX_CODE_LINES ||
    size.longest > MAX_LINE_CHARS
  );
}

/**
 * Shiki's limit for one line, in milliseconds. A line that runs past it stops
 * early and its rest keeps the last colour; Shiki reports nothing. The limit
 * cannot interrupt a regex match in progress, so a pattern that backtracks
 * without end (#95) runs past it; the worker's deadline
 * (`server/highlight-service.ts`) is what stops that one.
 */
export const TOKENIZE_TIME_LIMIT_MS = 500;

/** The result of one block: `complete` is false when a line may have stopped early, and such a result must not be cached. */
export interface TokenizedBlock {
  lines: HighlightLine[];
  complete: boolean;
}

/** Tokenises once; `complete` is false when the whole call took long enough for a line to have stopped early. */
function tokenizeOnce(highlighter: Highlighter, code: string, lang: string, theme: string): TokenizedBlock {
  const started = performance.now();
  const { tokens } = highlighter.codeToTokens(code, { lang, theme, tokenizeTimeLimit: TOKENIZE_TIME_LIMIT_MS });
  return { lines: toLines(tokens), complete: performance.now() - started <= TOKENIZE_TIME_LIMIT_MS };
}

/**
 * Tokenises a block that passed the size guards.
 *
 * The JavaScript engine compiles each rule's pattern on first use, so the
 * first block of a language can run past the limit on a busy machine. Only
 * then does an incomplete run go again, now with the patterns compiled. A
 * language that has already run once gets one try: a second run of a slow
 * block costs the same again and stops at the same place. Either way an
 * incomplete result is not cached, so the block's next request tries anew.
 * `warm` holds the languages that have run once on this highlighter.
 */
export function tokenizeBlock(
  highlighter: Highlighter,
  warm: Set<string>,
  code: string,
  lang: string,
  theme: string,
): TokenizedBlock {
  const cold = !warm.has(lang);
  warm.add(lang);
  const first = tokenizeOnce(highlighter, code, lang, theme);
  return first.complete || !cold ? first : tokenizeOnce(highlighter, code, lang, theme);
}
