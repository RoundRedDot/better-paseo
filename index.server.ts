import { constants, type Stats } from "node:fs";
import { open, readFile, realpath, stat, type FileHandle } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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
import { highlightRpc } from "./shared/highlight-rpc";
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
import { createHighlightService } from "./server/highlight-service";
import { HIGHLIGHT_WORKER } from "./server/highlight-worker-source";
import { MARK_BITMAPS } from "./server/mark-bitmaps";
import { writePerfDump } from "./server/perf-dump";
import { registerTasksServer } from "./server/tasks/register";
import { registerTimelineTranslation } from "./server/translation/service";
import { registerTurnUsageServer } from "./server/turn-usage";
import { launches } from "./server/open-path";
import { createProjectRootsCache, findBesideCwd, type ProjectRootsProvider } from "./server/beside-path";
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
 * The result is absolute. When `allowBeside` is true (explicit user file
 * actions), a missing path under `cwd` is also looked for beside it
 * (`findBesideCwd`), as written first and then without a selector.
 *
 * Network and device paths are refused before the first filesystem call; that
 * ordering is the fix for issue #25, so do not move the guard below `stat`.
 */
async function resolveSelector(
  path: string,
  cwd: string,
  options?: { allowBeside?: boolean; getProjectRoots?: ProjectRootsProvider },
): Promise<ResolvedSelector> {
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
  if (options?.allowBeside) {
    const beside = await findBesideCwd(wholeTarget, cwd, homedir(), options.getProjectRoots)
      ?? (strippedTarget !== wholeTarget ? await findBesideCwd(strippedTarget, cwd, homedir(), options.getProjectRoots) : null);
    if (beside) return { path: beside };
  }
  return { path: strippedTarget };
}

/** Whether `candidate` stays inside `root` (after resolving symlinks). */
function isWithinDir(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && rel !== `..${sep}`);
}

/**
 * Paseo's daemon materializes provider and tool image outputs into
 * `<PASEO_HOME>/paseo-attachments/<sha256>.<ext>` (Paseo >=0.18) or a legacy
 * `<tmpdir>/paseo-attachments-<rand>/<sha256>.<ext>` directory, and renders
 * them as `![Image](file:///...)` in assistant messages.
 */
const PROVIDER_IMAGE_FILENAME = /^[0-9a-f]{64}\.[a-z0-9]+$/i;
const LEGACY_ATTACHMENTS_DIR = /^paseo-attachments-[^/\\]+$/;

async function resolveMaterializedProviderImage(target: string): Promise<string | null> {
  const name = basename(target);
  if (!PROVIDER_IMAGE_FILENAME.test(name)) return null;
  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    return null;
  }
  if (!PROVIDER_IMAGE_FILENAME.test(basename(realTarget))) return null;
  const home = expandHome(process.env.PASEO_HOME || join(homedir(), ".paseo"));
  try {
    const realAttachments = await realpath(join(home, "paseo-attachments"));
    if (dirname(realTarget) === realAttachments) return realTarget;
  } catch {
    // The attachments folder does not exist yet on this host.
  }
  try {
    const realTmp = await realpath(tmpdir());
    const parent = dirname(realTarget);
    if (dirname(parent) === realTmp && LEGACY_ATTACHMENTS_DIR.test(basename(parent))) return realTarget;
  } catch {
    // Ignore inaccessible tmpdir.
  }
  return null;
}

/**
 * Optional daemon-local grants for screenshot tools. Match canonical directories
 * literally so replacing a configured directory with a symlink cannot redirect a
 * grant. Only direct children are eligible, never relative Markdown paths.
 */
async function resolveScreenshot(path: string, cwd: string): Promise<string | null> {
  if (!isAbsolute(path) || !isAbsolute(cwd) || !/\.png$/i.test(path)) return null;
  try {
    const config = await readFile(join(pluginDataDir(), "screenshot-directories.json"), "utf8");
    const rules: unknown = JSON.parse(config);
    if (!Array.isArray(rules)) return null;
    const [workspace, target] = await Promise.all([realpath(cwd), realpath(path)]);
    if (target !== join(await realpath(dirname(path)), basename(path))) return null;
    for (const rule of rules) {
      if (rule?.workspace === workspace && rule.directory === dirname(target)
        && typeof rule.prefix === "string" && basename(target).startsWith(rule.prefix)) return target;
    }
  } catch {
    // Missing or malformed configuration grants nothing.
  }
  return null;
}

/**
 * Confines automatic reads (`file.image` and `file.stat`, triggered on mount
 * without a user click) to the agent's current working directory, including
 * after following symlinks.
 */
async function resolveInsideWorkspace(target: string, cwd: string): Promise<string | null> {
  if (!cwd) return null;
  try {
    const [realCwd, realTarget] = await Promise.all([realpath(cwd), realpath(target)]);
    return isWithinDir(realCwd, realTarget) ? realTarget : null;
  } catch {
    return null;
  }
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

/**
 * `highlight.tokens`. An install tokenises in a worker thread, so a grammar
 * that never finishes a match cannot freeze the plugin (#95); a checkout has
 * no worker bundle and tokenises here (`server/highlight-service.ts`).
 */
const highlighter = createHighlightService({ workerSource: HIGHLIGHT_WORKER });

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
  const stopTasksServer = registerTasksServer(server);
  // Timeline translation RPCs and settings.
  registerTimelineTranslation(server);
  // Each turn's token usage, kept on disk for the turn details.
  registerTurnUsageServer(server);

  server.handle(homeDirectoryRpc, () => ({ home: homedir() }));
  server.handle(installedEditorsRpc, async () => ({ apps: await installedEditors() }));
  const getProjectRoots = createProjectRootsCache();
  server.handle(revealPathRpc, async (input, context) => {
    if (input.browser && !input.cwd && !isAbsolute(expandHome(input.path))) {
      return { revealed: null, error: "The working directory is unavailable" };
    }
    const resolved = await resolveSelector(input.path, input.cwd, { allowBeside: true, getProjectRoots: () => getProjectRoots(context?.paseo) });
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

  server.handle(textFileRpc, async (input, context) => {
    const resolved = await resolveSelector(input.path, input.cwd, { allowBeside: true, getProjectRoots: () => getProjectRoots(context?.paseo) });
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
      const confined = await resolveInsideWorkspace(resolved.path, input.cwd);
      if (!confined) return { exists: false, isFile: false, bytes: null, error: null };
      const entry = await stat(confined);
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
      const confined = await resolveInsideWorkspace(target, input.cwd)
        ?? await resolveMaterializedProviderImage(target);
      const source = confined ?? (kind === "png" ? await resolveScreenshot(input.path.trim(), input.cwd) : null);
      if (!source) return { ...empty, error: "Image is outside the workspace" };
      const entry = await stat(source);
      if (!entry.isFile()) return { ...empty, error: "Not a file" };
      const version = `${entry.size}:${entry.mtimeMs}`;
      if (input.known === version) return { ...empty, error: null, version, unchanged: true };

      handle = await open(source, confined ? "r" : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      if (!confined) {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== entry.dev || opened.ino !== entry.ino
          || opened.size !== entry.size || await realpath(source) !== source) {
          return { ...empty, error: "Screenshot changed while opening" };
        }
      }
      const headerBuffer = Buffer.alloc(Math.min(4096, entry.size));
      const { bytesRead } = await handle.read(headerBuffer, 0, headerBuffer.length, 0);
      const headerBytes = headerBuffer.subarray(0, bytesRead);
      const size = readImageSize(headerBytes, kind);
      if (!confined && (!size || !headerBytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))) {
        return { ...empty, error: "Invalid PNG screenshot" };
      }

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

  server.handle(highlightRpc, (input) => highlighter.highlight(input));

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

  // The highlighter and its cache sit at module scope on purpose, shared by
  // every contribution, so a single teardown must not dispose them.
  return () => { stopAutomaticUpdateCheck(); stopTasksServer(); };
}
