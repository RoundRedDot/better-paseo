import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { updateCheckRpc } from "./shared/update-check";
import { agentUpdatesRpc } from "./shared/agent-updates";
import { createAgentUpdateCheck } from "./server/agent-updates";
import { providerFamilyRpc } from "./shared/provider-family-rpc";
import { providerIsCodex } from "./server/provider-family";
import { openTerminalRpc, updateCommand } from "./shared/open-terminal";
import { createUpdateCheck, startAutomaticUpdateCheck } from "./server/update-check";
import { pluginDataDir } from "./server/plugin-data";
import { openSystemTerminal } from "./server/open-terminal";
import { PREFERENCES_SETTINGS, type FileOpenApp } from "./shared/preferences-settings";
import { homeDirectoryRpc, isHtmlPath, installedEditorsRpc, MISSING_PREFIX, revealPathRpc, type FileOpenErrorKind } from "./shared/file-rpc";
import { embeddedFontsRpc } from "./shared/font-rpc";
import { type HighlightLine, type HighlightToken, highlightRpc } from "./shared/highlight-rpc";
import { imageRpc } from "./shared/image-rpc";
import { fileStatRpc } from "./shared/file-stat-rpc";
import { textFileRpc } from "./shared/text-file-rpc";
import { previewTextFile } from "./server/text-file";
import { faviconRpc } from "./shared/favicon-rpc";
import { createFaviconLookup } from "./server/favicon";
import { linkTitleRpc } from "./shared/link-title-rpc";
import { createLinkTitleLookup } from "./server/link-title";
import { markBitmapsRpc } from "./shared/mark-rpc";
import { isNetworkOrDevicePath } from "./shared/network-path";
import { perfDumpRpc } from "./shared/perf-rpc";
import { EMBEDDED_FONTS } from "./server/font-data";
import { buildEngine, type HighlightEngine, type Highlighter } from "./server/highlight-dependencies";
import { MARK_BITMAPS } from "./server/mark-bitmaps";
import { writePerfDump } from "./server/perf-dump";
import { registerTasksServer } from "./server/tasks/register";
import { registerTimelineTranslation } from "./server/translation/service";
import { registerTurnUsageServer } from "./server/turn-usage";
import { launches } from "./server/open-path";
import { findBesideCwd } from "./server/beside-path";
import { EditorUnavailableError, installedEditors } from "./server/editor-target";
import { LaunchUnconfirmedError, openInBrowser, openInEditor, openWithShell } from "./server/open-process";

/**
 * Image types worth inlining, and the mime each one needs in its data URI.
 *
 * The list is an allowlist rather than a sniff: the client hands this path
 * straight to an `<img>`, so a file that is not one of these must not become a
 * data URI at all.
 */
const IMAGE_MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

/**
 * A data URI travels through the RPC as base64 in a JSON string, so the wire
 * cost is about a third above the file itself. Past this the thumbnail is not
 * worth the message, and the card reports the size instead of drawing it.
 */
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** The pixel size, read out of the file's own header. Null when unreadable. */
function readImageSize(bytes: Buffer, kind: string): { width: number; height: number } | null {
  if (kind === "png" && bytes.length >= 24 && bytes.readUInt32BE(12) === 0x49484452) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  if (kind === "gif" && bytes.length >= 10) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }

  if (kind === "bmp" && bytes.length >= 26) {
    return { width: bytes.readInt32LE(18), height: Math.abs(bytes.readInt32LE(22)) };
  }

  if ((kind === "jpg" || kind === "jpeg") && bytes.length > 4) {
    // Walk the marker chain to the first frame header: the dimensions live
    // there, not in the file header, and the chain length varies with how much
    // metadata the encoder wrote.
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) {
        at += 1;
        continue;
      }
      const marker = bytes[at + 1] ?? 0;
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8;
      if (isFrame) {
        return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
      }
      at += 2 + bytes.readUInt16BE(at + 2);
    }
    return null;
  }

  if (kind === "webp" && bytes.length >= 30 && bytes.toString("latin1", 12, 16) === "VP8X") {
    // The extended header stores each dimension minus one, in 24 bits.
    const width = 1 + (bytes.readUIntLE(24, 3) & 0xffffff);
    const height = 1 + (bytes.readUIntLE(27, 3) & 0xffffff);
    return { width, height };
  }

  if (kind === "svg") {
    const head = bytes.toString("utf8", 0, Math.min(bytes.length, 2048));
    const box = head.match(/viewBox\s*=\s*"[\d.\-\s]*?([\d.]+)[\s,]+([\d.]+)\s*"/);
    if (box) {
      return { width: Math.round(Number(box[1])), height: Math.round(Number(box[2])) };
    }
  }

  return null;
}

/** Strips the selector a tool appends to a path, such as `main.ts:55-85`. */
function stripSelector(path: string): string {
  const trimmed = path.trim();
  const windowsDrive = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const head = windowsDrive ? trimmed.slice(0, 3) : "";
  const tail = windowsDrive ? trimmed.slice(3) : trimmed;
  const cut = tail.search(/[\s:?#]/);
  return cut === -1 ? trimmed : head + tail.slice(0, cut);
}

type ResolvedSelector = { path: string } | { error: "No path" | "Not a local path" };

function expandHome(path: string): string {
  if (path === "~") return homedir();
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/**
 * `stripSelector`, unless the whole string names a file: a path with a space,
 * `#` or `:` in it (`My Shots/a.png`) is a real name, not a path plus selector.
 * The result is absolute. A path under `cwd` that is not there is looked for
 * beside it (`findBesideCwd`), as written first and then without a selector.
 *
 * Network and device paths are refused before the first filesystem call; that
 * ordering is the fix for issue #25, so do not move the guard below `stat`.
 */
async function resolveSelector(path: string, cwd: string): Promise<ResolvedSelector> {
  const trimmed = path.trim();
  const whole = expandHome(trimmed);
  if (!whole) return { error: "No path" };
  if (isNetworkOrDevicePath(whole)) return { error: "Not a local path" };
  const wholeTarget = isAbsolute(whole) ? whole : resolve(cwd, whole);
  if (await exists(wholeTarget)) return { path: wholeTarget };
  const stripped = expandHome(stripSelector(trimmed));
  if (!stripped) return { error: "No path" };
  if (isNetworkOrDevicePath(stripped)) return { error: "Not a local path" };
  const strippedTarget = isAbsolute(stripped) ? stripped : resolve(cwd, stripped);
  if (strippedTarget !== wholeTarget && await exists(strippedTarget)) return { path: strippedTarget };
  const beside = await findBesideCwd(wholeTarget, cwd, homedir())
    ?? (strippedTarget !== wholeTarget ? await findBesideCwd(strippedTarget, cwd, homedir()) : null);
  return { path: beside ?? strippedTarget };
}

function exists(target: string): Promise<boolean> {
  return stat(target).then(() => true, () => false);
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** `file.reveal` for a path that is not on the daemon host. */
function missingPath(target: string) {
  return { revealed: null, error: `${MISSING_PREFIX}${target}`, errorKind: "missing" as const };
}

/** A failed `file.reveal` reply; the kind and app let the client localize it. */
function revealFailure(error: unknown, errorKind?: FileOpenErrorKind, errorApp?: FileOpenApp) {
  return { revealed: null, error: error instanceof Error ? error.message : String(error), ...(errorKind && { errorKind }), ...(errorApp && { errorApp }) };
}

const DARK_THEME = "github-dark-default";
const LIGHT_THEME = "github-light-default";

/**
 * Tokenising runs on the daemon's event loop, so a runaway tool output would
 * stall every other request. Code past 400 KB or 4000 lines comes back
 * unhighlighted instead.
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

let enginePromise: Promise<HighlightEngine> | null = null;

function getEngine(): Promise<HighlightEngine> {
  enginePromise ??= buildEngine().catch((error: unknown) => {
    // Drop the memo so the next request retries. A promise that already
    // rejected would otherwise disable highlighting for the daemon's life.
    enginePromise = null;
    throw error;
  });
  return enginePromise;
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
function resolveLanguage(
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
function plainLines(code: string): HighlightLine[] {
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

/**
 * Holds the last few results.
 *
 * A chat timeline mounts the same code block again on every re-render and on
 * every scroll back, so without this the daemon re-tokenises text it has
 * already seen. The key covers everything that changes the output. Map
 * iteration yields the oldest insertion first, which is the entry to evict.
 */
const CACHE_LIMIT = 200;
const cache = new Map<string, HighlightLine[]>();

function cachePut(key: string, lines: HighlightLine[]): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, lines);
}

/**
 * Fast 32-bit FNV-1a string hashing for compact cache keys.
 */
function fnv1a(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Shiki's limit for one line, in milliseconds. A line that runs past it stops
 * early and its rest keeps the last colour; Shiki reports nothing. The limit
 * stays, but it cannot interrupt a regex match in progress. The
 * JavaScript engine compiles each rule's pattern on first use, so the first
 * block a fresh daemon highlights can run past it on a busy machine.
 */
const TOKENIZE_TIME_LIMIT_MS = 500;

/** Tokenises once; `complete` is false when the whole call took long enough for a line to have stopped early. */
function tokenizeOnce(highlighter: Highlighter, code: string, lang: string, theme: string): { lines: HighlightLine[]; complete: boolean } {
  const started = performance.now();
  const { tokens } = highlighter.codeToTokens(code, { lang, theme, tokenizeTimeLimit: TOKENIZE_TIME_LIMIT_MS });
  return { lines: toLines(tokens), complete: performance.now() - started <= TOKENIZE_TIME_LIMIT_MS };
}

function tokenize(
  highlighter: Highlighter,
  code: string,
  lang: string | null,
  dark: boolean,
  theme: string,
): HighlightLine[] {
  if (lang === null) return plainLines(code);

  const size = measure(code);
  if (
    Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES ||
    size.lines > MAX_CODE_LINES ||
    size.longest > MAX_LINE_CHARS
  ) {
    return plainLines(code);
  }

  const key = `${dark ? "d" : "l"}:${lang}:${fnv1a(code)}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  try {
    // A result that may have stopped early runs again, now with the patterns
    // compiled, and is cached only once a run finishes inside the limit:
    // otherwise a cold start's partial colours would stay for the daemon's life.
    let result = tokenizeOnce(highlighter, code, lang, theme);
    if (!result.complete) result = tokenizeOnce(highlighter, code, lang, theme);
    if (result.complete) cachePut(key, result.lines);
    return result.lines;
  } catch {
    return plainLines(code);
  }
}

export default function contribute(server: PluginServerContext) {
  // Presentation preferences live in the daemon (host scope), so every
  // client — including iOS and Android, which have no localStorage — reads
  // and saves the same record (S5 fix round 1).
  const preferences = server.registerSettings(PREFERENCES_SETTINGS);
  const checkUpdate = createUpdateCheck(undefined, join(pluginDataDir(), "update-check.json"));
  const stopAutomaticUpdateCheck = startAutomaticUpdateCheck(preferences, checkUpdate);
  server.handle(updateCheckRpc, ({ action }) => checkUpdate(action));
  server.handle(providerFamilyRpc, async ({ provider }, { paseo }) => ({ codex: await providerIsCodex(provider, paseo) }));
  const checkAgents = createAgentUpdateCheck();
  server.handle(agentUpdatesRpc, async ({ action }, { paseo }) => {
    const settings = await preferences.read();
    return checkAgents(action, paseo, settings.status === "ready" && settings.values.autoUpdateCheck);
  });
  server.handle(openTerminalRpc, () => openSystemTerminal(updateCommand()));
  // The Tasks board's settings and its stop RPCs.
  registerTasksServer(server);
  // Timeline translation RPCs and settings.
  registerTimelineTranslation(server);
  // Each turn's token usage, kept on disk for the turn details.
  registerTurnUsageServer(server);

  server.handle(homeDirectoryRpc, () => ({ home: homedir() }));
  server.handle(installedEditorsRpc, async () => ({ apps: await installedEditors() }));
  server.handle(revealPathRpc, async (input) => {
    if (input.browser && !input.cwd && !isAbsolute(expandHome(input.path))) {
      return { revealed: null, error: "The working directory is unavailable" };
    }
    const resolved = await resolveSelector(input.path, input.cwd);
    if ("error" in resolved) return { revealed: null, error: resolved.error };
    const requested = resolved.path;

    let target = isAbsolute(requested) ? requested : resolve(input.cwd, requested);
    let forceReveal = input.reveal === true;
    let entry: Stats;
    let realTarget: string;
    try {
      entry = await stat(target);
      // `stat` follows links, so the link's own name says nothing about what opening it runs.
      realTarget = await realpath(target);
    } catch (error) {
      if (!isMissing(error)) return revealFailure(error);
      const parent = dirname(target);
      if (!forceReveal || parent === target) return missingPath(target);
      try {
        const parentEntry = await stat(parent);
        if (!parentEntry.isDirectory()) return missingPath(target);
        const parentReal = await realpath(parent);
        target = parent;
        entry = parentEntry;
        realTarget = parentReal;
        forceReveal = false;
      } catch {
        return missingPath(target);
      }
    }
    if (input.browser) {
      if (!entry.isFile() || !isHtmlPath(target) || !isHtmlPath(realTarget) || isNetworkOrDevicePath(realTarget) || launches(realTarget, entry)) {
        return { revealed: null, error: "Only local, non-executable HTML files can open in the browser" };
      }
      try {
        await openInBrowser(target);
        return { revealed: target, error: null };
      } catch (error) {
        return revealFailure(error, error instanceof LaunchUnconfirmedError ? "launch_unconfirmed" : "launch_failed", "system");
      }
    }
    // Folders, explicit reveal requests, and anything that would run keep the platform's reveal, whatever the setting.
    let app: FileOpenApp = "system";
    if (!input.reveal && !entry.isDirectory() && !launches(target, entry) && !launches(realTarget, entry)) {
      try {
        const settings = await preferences.read();
        if (settings.status !== "ready") throw new Error("File open settings are unavailable");
        app = settings.values.fileOpenApp;
      } catch (error) {
        return revealFailure(error, "settings_unavailable");
      }
      if (input.expectedApp !== undefined && input.expectedApp !== app) {
        return { revealed: null, error: "File open setting has not synchronized; try again", errorKind: "settings_unsynced" as const };
      }
    }
    try {
      await (app === "system" ? openWithShell(target, entry, realTarget, forceReveal) : openInEditor(app, target));
      return { revealed: target, error: null };
    } catch (error) {
      if (app === "system" && error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT" && (error as NodeJS.ErrnoException).path === "xdg-open") {
        // A headless host (a server, a container) has no opener and no screen to open on; the client
        // copies the path instead, as a touch device does.
        return { ...revealFailure(error, "launch_failed", app), errorCode: "system_opener_unavailable" as const, path: target };
      }
      const kind = error instanceof EditorUnavailableError ? "editor_unavailable" : error instanceof LaunchUnconfirmedError ? "launch_unconfirmed" : "launch_failed";
      return revealFailure(error, kind, app);
    }
  });

  const lookupFavicon = createFaviconLookup();
  server.handle(faviconRpc, async ({ host }) => lookupFavicon(host));
  const lookupTitle = createLinkTitleLookup();
  server.handle(linkTitleRpc, async ({ url }) => lookupTitle(url));

  server.handle(textFileRpc, async (input) => {
    const resolved = await resolveSelector(input.path, input.cwd);
    if ("error" in resolved) {
      return { path: null, text: null, bytes: null, error: resolved.error, errorKind: resolved.error === "No path" ? "no_path" as const : "not_local" as const };
    }
    const target = isAbsolute(resolved.path) ? resolved.path : resolve(input.cwd, resolved.path);
    const result = await previewTextFile(target);
    return "text" in result
      ? { path: target, text: result.text, bytes: result.bytes, error: null }
      : { path: target, text: null, bytes: result.bytes ?? null, error: result.error, errorKind: result.errorKind };
  });

  server.handle(fileStatRpc, async (input) => {
    const resolved = await resolveSelector(input.path, input.cwd);
    if ("error" in resolved) return { exists: true, isFile: false, bytes: null, error: resolved.error };
    try {
      const entry = await stat(resolved.path);
      return { exists: true, isFile: entry.isFile(), bytes: entry.isFile() ? entry.size : null, error: null };
    } catch (error) {
      if (isMissing(error)) return { exists: false, isFile: false, bytes: null, error: null };
      return { exists: true, isFile: false, bytes: null, error: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(imageRpc, async (input) => {
    const empty = { dataUri: null, mime: null, width: null, height: null, bytes: null };
    const resolved = await resolveSelector(input.path, input.cwd);
    if ("error" in resolved) return { ...empty, error: resolved.error };
    const requested = resolved.path;

    const kind = requested.slice(requested.lastIndexOf(".") + 1).toLowerCase();
    const mime = IMAGE_MIMES[kind];
    if (!mime) return { ...empty, error: `Not an image: .${kind}` };

    const target = isAbsolute(requested) ? requested : resolve(input.cwd, requested);
    let handle: FileHandle | null = null;
    try {
      const entry = await stat(target);
      if (!entry.isFile()) return { ...empty, error: "Not a file" };
      const version = `${entry.size}:${entry.mtimeMs}`;
      if (input.known === version) return { ...empty, error: null, version, unchanged: true };

      handle = await open(target, "r");
      const headerBuffer = Buffer.alloc(Math.min(4096, entry.size));
      const { bytesRead } = await handle.read(headerBuffer, 0, headerBuffer.length, 0);
      const headerBytes = headerBuffer.subarray(0, bytesRead);
      const size = readImageSize(headerBytes, kind);

      if (entry.size > MAX_IMAGE_BYTES) {
        return {
          ...empty,
          width: size?.width ?? null,
          height: size?.height ?? null,
          bytes: entry.size,
          error: "Too large to preview",
        };
      }

      const bytes = await handle.readFile();
      return {
        dataUri: `data:${mime};base64,${bytes.toString("base64")}`,
        mime,
        width: size?.width ?? null,
        height: size?.height ?? null,
        bytes: bytes.length,
        error: null,
        version,
      };
    } catch (error) {
      return { ...empty, error: error instanceof Error ? error.message : String(error) };
    } finally {
      await handle?.close();
    }
  });

  server.handle(highlightRpc, async (input) => {
    const theme = input.dark ? DARK_THEME : LIGHT_THEME;
    try {
      const { highlighter, loaded } = await getEngine();
      const language = resolveLanguage(loaded, input.language, input.filename);
      const lines = tokenize(highlighter, input.code, language, input.dark, theme);

      let diffLines: HighlightLine[] | undefined;
      if (input.diffBodyCode !== undefined) {
        const diffLanguage = input.filename ? resolveLanguage(loaded, undefined, input.filename) : null;
        diffLines = tokenize(highlighter, input.diffBodyCode, diffLanguage, input.dark, theme);
      }

      return {
        lines,
        ...(diffLines !== undefined ? { diffLines } : {}),
        language,
        theme,
      };
    } catch {
      // A grammar fault must not kill the daemon, and the client still needs
      // its text, so any failure degrades to the unhighlighted rendering.
      return {
        lines: plainLines(input.code),
        ...(input.diffBodyCode !== undefined ? { diffLines: plainLines(input.diffBodyCode) } : {}),
        language: null,
        theme,
      };
    }
  });

  // The embedded faces, asked for only by a web reader who picks Inter.
  server.handle(embeddedFontsRpc, async () => ({ faces: [...EMBEDDED_FONTS] }));

  // Brand marks by id, asked for by the rows that draw them.
  server.handle(markBitmapsRpc, async ({ ids }) => {
    const bitmaps: Record<string, string> = {};
    for (const id of ids) {
      const uri = Object.hasOwn(MARK_BITMAPS, id) ? MARK_BITMAPS[id] : undefined;
      if (uri) bitmaps[id] = uri;
    }
    return { bitmaps };
  });

  // Debug only: answers `/bp-perf dump`. Idle until a client calls it.
  server.handle(perfDumpRpc, async (input) => {
    try {
      return { path: await writePerfDump(input), error: null };
    } catch (error) {
      return { path: null, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // The highlighter and the cache sit at module scope on purpose, shared by
  // every contribution, so a single teardown must not dispose them.
  return () => { stopAutomaticUpdateCheck(); };
}
