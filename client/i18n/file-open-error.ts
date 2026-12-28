import { copyText } from "@getpaseo/plugin/client/ui";
import { getEnhancerPreferences } from "../preferences";
import { copiedToast } from "./toolbar-strings";
import { resolveLanguage, type SettingsLanguage } from "./settings-strings";
import { remoteText } from "./overlay";
import { FILE_OPEN_LABELS, type FileOpenApp } from "../../shared/file-open-apps";
import { MISSING_PREFIX, type FileOpenErrorKind } from "../../shared/file-rpc";

type RevealResult = {
  error: string | null;
  errorKind?: FileOpenErrorKind;
  errorApp?: FileOpenApp;
  errorCode?: "system_opener_unavailable";
  path?: string;
};

/**
 * The absolute path to copy when the daemon host has no system opener (a headless server or a
 * container: nothing to open the file on), else null. Older servers send no `path`, so a relative
 * press is joined to the working directory here.
 */
export function openerFallbackPath(result: RevealResult, cwd: string, path: string): string | null {
  if (result.errorCode !== "system_opener_unavailable" && result.errorKind !== "system_opener_unavailable") return null;
  if (result.path) return result.path;
  if (!cwd || path.startsWith("/") || path.startsWith("~") || /^[A-Za-z]:[\\/]/.test(path)) return path;
  return `${cwd.replace(/[\\/]+$/, "")}/${path}`;
}

/**
 * When the host has no system opener, copies the absolute path with the copy toast, as a press on a
 * touch device does, and returns true. Any other result returns false and is left to the caller.
 * The SDK clipboard is read only here, when the fallback fires, so no row pays for it.
 */
export function copyOpenerFallback(
  result: RevealResult,
  cwd: string,
  path: string,
  toast: { show(message: string): void; error(message: string): void },
  copy: (text: string) => Promise<unknown> = copyText,
): boolean {
  const fallback = openerFallbackPath(result, cwd, path);
  if (fallback === null) return false;
  const language = getEnhancerPreferences().language;
  void copy(fallback).then(
    () => toast.show(copiedToast("Copy path", language)),
    () => toast.error(fileOpenError(result)),
  );
  return true;
}

/**
 * A path press: opens or reveals the path on the host with the current file
 * open setting, and shows any failure in a toast. A host with no system
 * opener copies the absolute path instead (`copyOpenerFallback`).
 */
export function revealWithSetting(
  revealPath: (input: { cwd: string; path: string; expectedApp: FileOpenApp }) => Promise<RevealResult>,
  toast: { show(message: string): void; error(message: string): void },
  cwd: string,
  path: string,
  onMissing?: () => void,
): void {
  void revealPath({ cwd, path, expectedApp: getEnhancerPreferences().fileOpenApp })
    .then((result) => {
      if (result.errorKind === "missing" && onMissing) return onMissing();
      if (result.error && !copyOpenerFallback(result, cwd, path, toast)) toast.error(fileOpenError(result));
    })
    .catch((error: unknown) => toast.error(String(error)));
}

const names: Record<FileOpenApp, string> = { system: "System app", ...FILE_OPEN_LABELS };

/** Server details are retained for diagnosis, including with older servers. */
export function fileOpenError(result: RevealResult, language: SettingsLanguage = resolveLanguage(getEnhancerPreferences().language)): string {
  const detail = result.error ?? "";
  if (result.errorCode === "system_opener_unavailable" || result.errorKind === "system_opener_unavailable") {
    if (language === "zh") return `daemon 主机找不到 xdg-open。请安装 xdg-open 并确认它在 daemon 的 PATH 中：${detail}`;
    const en = `The daemon host could not find xdg-open. Install xdg-open and ensure it is in the daemon's PATH: ${detail}`;
    return language === "en" ? en : remoteText(language, "fileOpenError.systemOpenerUnavailable", en, { detail });
  }
  if (language === "en" || !result.errorKind) return detail;
  const missingTarget = detail.startsWith(MISSING_PREFIX) ? detail.slice(MISSING_PREFIX.length) : detail;
  const app = result.errorApp ? names[result.errorApp] : "";
  const exit = detail.match(/^Failed to open (?:path|file with \w+) \(exit (\d+)\)(?:: ([\s\S]+))?$/);
  if (language === "zh") {
    if (result.errorKind === "missing") return `daemon 主机上没有这个文件或文件夹：${missingTarget}`;
    if (result.errorKind === "settings_unavailable") return "文件打开设置不可用";
    if (result.errorKind === "settings_unsynced") return "文件打开设置尚未同步，请稍后重试";
    if (result.errorKind === "launch_unconfirmed") return "无法确认是否打开，目标可能已经打开";
    if (result.errorKind === "editor_unavailable") return `${app} 未安装或其命令不在 PATH 中`;
    if (exit) return `${result.errorApp === "system" ? "打开失败" : `${app} 打开失败`}（退出码 ${exit[1]}）${exit[2] ? `：${exit[2]}` : ""}`;
    return `${result.errorApp && result.errorApp !== "system" ? `${app} 打开失败` : "打开失败"}：${detail}`;
  }
  if (result.errorKind === "missing") return remoteText(language, "fileOpenError.missing", detail, { path: missingTarget });
  if (result.errorKind === "settings_unavailable") return remoteText(language, "fileOpenError.settingsUnavailable", detail);
  if (result.errorKind === "settings_unsynced") return remoteText(language, "fileOpenError.settingsUnsynced", detail);
  if (result.errorKind === "launch_unconfirmed") return remoteText(language, "fileOpenError.launchUnconfirmed", detail);
  if (result.errorKind === "editor_unavailable") return remoteText(language, "fileOpenError.editorUnavailable", detail, { app });
  if (exit) {
    const key = result.errorApp === "system"
      ? (exit[2] ? "fileOpenError.openExitDetail" : "fileOpenError.openExit")
      : (exit[2] ? "fileOpenError.appOpenExitDetail" : "fileOpenError.appOpenExit");
    return remoteText(language, key, detail, { app, code: exit[1]!, detail: exit[2] ?? "" });
  }
  const key = result.errorApp && result.errorApp !== "system" ? "fileOpenError.appOpenDetail" : "fileOpenError.openDetail";
  return remoteText(language, key, detail, { app, detail });
}
