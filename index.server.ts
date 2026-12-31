import { startServerLog } from "./server/performance-log";
import { createHash } from "node:crypto";
import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { updateCheckRpc, versionAccessWatch } from "./shared/update-check";
import { agentUpdatesRpc } from "./shared/agent-updates";
import { createAgentUpdateCheck } from "./server/agent-updates";
import { providerFamilyRpc } from "./shared/provider-family-rpc";
import { providerFamilies } from "./server/provider-family";
import { openTerminalRpc, updateCommand } from "./shared/open-terminal";
import { createUpdateCheck, startAutomaticUpdateCheck } from "./server/update-check";
import { pluginDataDir } from "./server/plugin-data";
import { openSystemTerminal } from "./server/open-terminal";
import { PREFERENCES_SETTINGS, type FileOpenApp } from "./shared/preferences-settings";
import { homeDirectoryRpc, isHtmlPath, installedEditorsRpc, MISSING_PREFIX, revealPathRpc, type FileOpenErrorKind } from "./shared/file-rpc";
import { embeddedFontsRpc } from "./shared/font-rpc";
import { localePackRpc } from "./shared/locale-rpc";
import { LOCALE_PACKS } from "./server/locale-packs";
import { highlightRpc } from "./shared/highlight-rpc";
import { replyAttachment } from "./server/image-attachments";
import { readUploadImage } from "./server/upload-images";
import { sessionHomes } from "./server/session-home";
import { readCodexImage } from "./server/codex-image";
import { imageRpc } from "./shared/image-rpc";
import { fileStatRpc } from "./shared/file-stat-rpc";
import { isPdfPath, pdfFileRpc, previewsAsText, textFileRpc, workspacePanelOnly } from "./shared/text-file-rpc";
import { previewPdfFile, previewTextFile } from "./server/text-file";
import { faviconRpc, resolveFaviconRpc } from "./shared/favicon-rpc";
import { mentionAvatarRpc, mentionProfileRpc } from "./shared/mention-avatar";
import { readMentionAvatar, readMentionProfile } from "./server/mention-avatar";
import { createFaviconLookup, createSiteIconLookup } from "./server/favicon";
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
import { workspaceApi } from "./server/tasks/provider-subagents";
import { registerTasksServer } from "./server/tasks/register";
import { registerTimelineTranslation } from "./server/translation/service";
import { registerToolDescriptionsServer } from "./server/tool-descriptions";
import { registerTurnUsageServer } from "./server/turn-usage";
import { launches } from "./server/open-path";
import { createProjectRootsCache, findBesideCwd, findInWorkspace, type ProjectRootsProvider } from "./server/beside-path";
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

type ResolvedSelector = { path: string } | { error: string; errorKind?: "no_path" | "not_local" | "ambiguous" };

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
  options?: { allowBeside?: boolean; allowWorkspaceSearch?: boolean; workspaceRoot?: string; getProjectRoots?: ProjectRootsProvider; image?: boolean },
): Promise<ResolvedSelector> {
  const trimmed = process.platform === "win32" ? path.trim().replace(/^\/(?=[A-Za-z]:[\\/])/, "") : path.trim();
  const whole = expandHome(trimmed);
  if (!whole) return { error: "No path" };
  if (isNetworkOrDevicePath(whole)) return { error: "Not a local path" };
  const baseCwd = cwd ? expandHome(cwd) : cwd;
  const wholeTarget = isAbsolute(whole) ? whole : resolve(baseCwd, whole);
  if (await exists(wholeTarget)) return { path: wholeTarget };
  const stripped = expandHome(stripSelector(trimmed));
  if (!stripped) return { error: "No path" };
  if (isNetworkOrDevicePath(stripped)) return { error: "Not a local path" };
  const strippedTarget = isAbsolute(stripped) ? stripped : resolve(baseCwd, stripped);
  if (strippedTarget !== wholeTarget && await exists(strippedTarget)) return { path: strippedTarget };
  if (options?.allowWorkspaceSearch && options.workspaceRoot) {
    const first = await findInWorkspace(wholeTarget, baseCwd, homedir(), options.workspaceRoot);
    if (first.kind === "found") return { path: first.path };
    if (first.kind === "ambiguous") return { error: "Multiple matching files in workspace", errorKind: "ambiguous" };
    if (strippedTarget !== wholeTarget) {
      const second = await findInWorkspace(strippedTarget, baseCwd, homedir(), options.workspaceRoot);
      if (second.kind === "found") return { path: second.path };
      if (second.kind === "ambiguous") return { error: "Multiple matching files in workspace", errorKind: "ambiguous" };
    }
  }
  if (options?.allowBeside) {
    const beside = await findBesideCwd(wholeTarget, baseCwd, homedir(), options.getProjectRoots)
      ?? (strippedTarget !== wholeTarget ? await findBesideCwd(strippedTarget, baseCwd, homedir(), options.getProjectRoots) : null);
    if (beside) return { path: beside };
  }
  // A moved ImageView file can no longer prove that a space belonged to its name.
  if (options?.image && IMAGE_MIMES[whole.slice(whole.lastIndexOf(".") + 1).toLowerCase()]) return { path: wholeTarget };
  return { path: strippedTarget };
}

/** Whether `candidate` stays inside `root` (after resolving symlinks). */
function isWithinDir(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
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
 * Confines automatic reads (`file.image` and `file.stat`, triggered on mount
 * without a user click) to the agent's current working directory, including
 * after following symlinks.
 */
async function resolveInsideWorkspace(target: string, cwd: string): Promise<string | null> {
  if (!cwd) return null;
  try {
    const [realCwd, realTarget] = await Promise.all([realpath(expandHome(cwd)), realpath(target)]);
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

export default function contribute(hostContext: PluginServerContext) {
  // Presentation preferences live in the daemon (host scope), so every
  // client — including iOS and Android, which have no localStorage — reads
  // and saves the same record (S5 fix round 1).
  const preferences = hostContext.registerSettings(PREFERENCES_SETTINGS);
  const { server, stop: stopLog } = startServerLog(hostContext, preferences);
  const checkUpdate = createUpdateCheck(undefined, join(pluginDataDir(), "update-check.json"));
  const stopAutomaticUpdateCheck = startAutomaticUpdateCheck(preferences, checkUpdate);
  // The host closes this subscription on revocation. It carries no settings.
  server.handle(versionAccessWatch, () => {});
  server.handle(updateCheckRpc, ({ action }) => checkUpdate(action));
  server.handle(providerFamilyRpc, async ({ provider }, { paseo }) => providerFamilies(provider, paseo));
  const checkAgents = createAgentUpdateCheck();
  server.handle(agentUpdatesRpc, async ({ action }, { paseo }) => {
    const settings = await preferences.read();
    return checkAgents(action, paseo, settings.status === "ready" && settings.values.autoUpdateCheck);
  });
  server.handle(openTerminalRpc, () => openSystemTerminal(updateCommand()));
  // The Tasks board's settings and its stop RPCs.
  const homes = sessionHomes(server);
  const stopTasksServer = registerTasksServer(server);
  // Timeline translation RPCs and settings.
  registerTimelineTranslation(server);
  // Each turn's token usage, kept on disk for the turn details.
  registerTurnUsageServer(server);
  // Shell tool descriptions (Claude's Bash `description`), read from the session file.
  registerToolDescriptionsServer(server);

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
  const lookupSiteIcon = createSiteIconLookup();
  server.handle(resolveFaviconRpc, async ({ host, googleAllowed }) => {
    const site = await lookupSiteIcon(host);
    if (site.dataUri || !googleAllowed) return { ...site, fromSite: true };
    const google = await lookupFavicon(host);
    return { ...google, retry: google.retry || (!google.dataUri && site.retry), fromSite: false };
  });
  server.handle(faviconRpc, async ({ host }) => lookupFavicon(host));
  server.handle(mentionProfileRpc, async ({ openId }) => readMentionProfile(openId));
  server.handle(mentionAvatarRpc, async ({ openId }) => readMentionAvatar(openId));
  const lookupTitle = createLinkTitleLookup();
  server.handle(linkTitleRpc, async ({ url }) => lookupTitle(url));

  server.handle(textFileRpc, async (input, context) => {
    const root = input.workspaceDirectory;
    const validWorkspaceRoot = root !== undefined && isAbsolute(root) && !isNetworkOrDevicePath(root) ? root : undefined;
    const resolved = await resolveSelector(input.path, input.cwd, {
      allowBeside: true,
      allowWorkspaceSearch: Boolean(validWorkspaceRoot),
      workspaceRoot: validWorkspaceRoot,
      getProjectRoots: () => getProjectRoots(context?.paseo),
    });
    if ("error" in resolved) {
      const errorKind = resolved.errorKind ?? (resolved.error === "No path" ? "no_path" as const : "not_local" as const);
      return { path: null, text: null, bytes: null, error: resolved.error, errorKind };
    }
    const target = isAbsolute(resolved.path) ? resolved.path : resolve(input.cwd, resolved.path);
    // Paseo's file explorer checks both the requested path and its real path.
    const inWorkspace = validWorkspaceRoot !== undefined &&
      isWithinDir(validWorkspaceRoot, target) && await resolveInsideWorkspace(target, validWorkspaceRoot) !== null;
    if (inWorkspace && input.skipContentInWorkspace) {
      try {
        const entry = await stat(target);
        if (!entry.isFile()) return { path: target, inWorkspace: false, text: null, bytes: null, error: "Not a file", errorKind: "not_file" as const };
        if (!previewsAsText(target) && !workspacePanelOnly(target)) return { path: target, inWorkspace: false, text: null, bytes: null, error: "Not a text file type", errorKind: "unsupported" as const };
        return { path: target, inWorkspace: true, text: null, bytes: entry.size, error: null };
      } catch (error) {
        const errorKind = isMissing(error) ? "missing" as const : "read_failed" as const;
        return { path: target, inWorkspace: false, text: null, bytes: null, error: error instanceof Error ? error.message : String(error), errorKind };
      }
    }
    const result = await previewTextFile(target);
    if ("error" in result) {
      return { path: target, ...(root && { inWorkspace }), text: null, bytes: result.bytes ?? null, error: result.error, errorKind: result.errorKind };
    }
    return { path: target, text: result.text, bytes: result.bytes, error: null, ...(root && { inWorkspace }) };
  });

  server.handle(pdfFileRpc, async (input, context) => {
    const root = input.workspaceDirectory;
    const validWorkspaceRoot = root !== undefined && isAbsolute(root) && !isNetworkOrDevicePath(root) ? root : undefined;
    const resolved = await resolveSelector(input.path, input.cwd, {
      allowBeside: true,
      allowWorkspaceSearch: Boolean(validWorkspaceRoot),
      workspaceRoot: validWorkspaceRoot,
      getProjectRoots: () => getProjectRoots(context?.paseo),
    });
    if ("error" in resolved) {
      const errorKind = resolved.errorKind ?? (resolved.error === "No path" ? "no_path" as const : "not_local" as const);
      return { path: null, base64: null, bytes: null, error: resolved.error, errorKind };
    }
    const target = isAbsolute(resolved.path) ? resolved.path : resolve(input.cwd, resolved.path);
    const inWorkspace = validWorkspaceRoot !== undefined &&
      isWithinDir(validWorkspaceRoot, target) && await resolveInsideWorkspace(target, validWorkspaceRoot) !== null;
    if (input.metadataOnly || (inWorkspace && input.skipContentInWorkspace)) {
      if (!isPdfPath(target)) return { path: target, inWorkspace: false, base64: null, bytes: null, error: "Not a PDF file", errorKind: "unsupported" as const };
      try {
        const real = await realpath(target);
        if (real !== target && !isPdfPath(real)) return { path: target, inWorkspace: false, base64: null, bytes: null, error: "Not a PDF file", errorKind: "unsupported" as const };
        const entry = await stat(real);
        if (!entry.isFile()) return { path: target, inWorkspace: false, base64: null, bytes: null, error: "Not a file", errorKind: "not_file" as const };
        return { path: target, ...(root && { inWorkspace }), base64: null, bytes: entry.size, error: null };
      } catch (error) {
        const errorKind = isMissing(error) ? "missing" as const : "read_failed" as const;
        return { path: target, inWorkspace: false, base64: null, bytes: null, error: error instanceof Error ? error.message : String(error), errorKind };
      }
    }
    const result = await previewPdfFile(target);
    if ("error" in result) {
      return { path: target, ...(root && { inWorkspace }), base64: null, bytes: result.bytes ?? null, error: result.error, errorKind: result.errorKind };
    }
    return { path: target, base64: result.base64, bytes: result.bytes, error: null, ...(root && { inWorkspace }) };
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

  server.handle(imageRpc, async (input, context) => {
    const empty = { dataUri: null, mime: null, width: null, height: null, bytes: null };
    const resolved = await resolveSelector(input.path, input.cwd, { image: true });
    if ("error" in resolved) return { ...empty, error: resolved.error };
    const requested = resolved.path;
    const kind = requested.slice(requested.lastIndexOf(".") + 1).toLowerCase();
    const mime = IMAGE_MIMES[kind];
    if (!mime) return { ...empty, error: `Not an image: .${kind}` };

    const target = isAbsolute(requested) ? requested : resolve(input.cwd, requested);
    let handle: FileHandle | null = null;
    try {
      const home = expandHome(process.env.PASEO_HOME || join(homedir(), ".paseo"));
      const upload = dirname(dirname(target)) === join(home, "uploads") && basename(dirname(target)).startsWith("upload_");
      const confined = upload ? null : await resolveInsideWorkspace(target, input.cwd)
        ?? await resolveMaterializedProviderImage(target);
      if (!confined) {
        const denied = { ...empty, error: "Image is outside the workspace" };
        if (!input.agentId || !context?.paseo) return denied;
        const owner = (await workspaceApi(context.paseo)).agents.ref(input.agentId);
        const agent = (await owner.refresh())?.agent;
        if (!agent || agent.cwd !== input.cwd) return denied;
        const attachment = input.imageReplyAt !== undefined && input.imageBatch?.includes(input.path)
          ? replyAttachment(input.agentId, input.imageReplyAt, target) : null;
        let bytes: Buffer | null | undefined = upload
          ? await readUploadImage(owner.timeline, home, target, mime, MAX_IMAGE_BYTES)
          : await attachment?.read();
        if (!bytes && input.importPath) {
          if (!attachment) return denied;
          bytes = await attachment.save(input.importPath, mime, MAX_IMAGE_BYTES);
        }
        const source = upload ? "upload:" : bytes ? "attachment:" : "codex:";
        bytes ??= await readCodexImage(agent, target, mime, MAX_IMAGE_BYTES, input.imageBatch, input.imageReplyAt, owner.timeline, homes);
        if (!bytes) {
          const importPath = await attachment?.offer(mime, MAX_IMAGE_BYTES);
          return importPath ? { ...denied, importPath } : denied;
        }
        const version = source + createHash("sha256").update(bytes).digest("hex");
        if (input.known === version) return { ...empty, error: null, version, unchanged: true };
        const size = readImageSize(bytes, kind);
        return {
          dataUri: `data:${mime};base64,${bytes.toString("base64")}`,
          mime, width: size?.width ?? null, height: size?.height ?? null,
          bytes: bytes.length, error: null, version,
        };
      }
      const entry = await stat(confined);
      if (!entry.isFile()) return { ...empty, error: "Not a file" };
      const version = `${entry.size}:${entry.mtimeMs}`;
      if (input.known === version) return { ...empty, error: null, version, unchanged: true };

      handle = await open(confined, "r");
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

  server.handle(highlightRpc, (input) => highlighter.highlight(input));

  // The embedded faces, asked for only by a web reader who picks Inter.
  server.handle(embeddedFontsRpc, async () => ({ faces: [...EMBEDDED_FONTS] }));

  // Compiled JSON locale packs for non-builtin languages (fetched on demand).
  server.handle(localePackRpc, async ({ locale, expectedVersion, expectedHash }) => {
    const pack = LOCALE_PACKS[locale];
    if (!pack) {
      return { ok: false as const, error: "unsupported_locale" as const, message: `Locale "${locale}" is not bundled on this server.` };
    }
    if (pack.version !== expectedVersion || pack.hash !== expectedHash) {
      return {
        ok: false as const,
        error: "version_mismatch" as const,
        message: `Locale "${locale}" version/hash mismatch (server ${pack.version}:${pack.hash.slice(0, 8)}).`,
      };
    }
    return { ok: true as const, locale: pack.locale, version: pack.version, hash: pack.hash, messages: pack.messages };
  });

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
  return () => { stopLog(); stopAutomaticUpdateCheck(); stopTasksServer(); };
}
