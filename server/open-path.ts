import { dirname } from "node:path";

/**
 * Types that run something when opened rather than show it: an app bundle, a
 * Terminal script, an installer, a script whose default app may be an
 * interpreter (Python Launcher). They are revealed instead.
 */
const LAUNCHES = /\.(app|command|tool|terminal|workflow|action|scpt|scptd|applescript|pkg|mpkg|dmg|sh|bash|zsh|py|rb|pl|jar|webloc|inetloc|fileloc)$/i;
const WINDOWS_LAUNCHES = /\.(exe|com|bat|cmd|ps1|msi|msp|scr)$/i;

export interface PathEntry {
  isDirectory(): boolean;
  isFile(): boolean;
  mode: number;
}

/** Whether opening the path would launch it: a launching type, or a file with an execute bit. */
export function launches(target: string, entry: PathEntry, platform = process.platform): boolean {
  const path = target.replace(/\/+$/, "");
  return LAUNCHES.test(path) || (entry.isFile() && ((entry.mode & 0o111) !== 0 || (platform === "win32" && WINDOWS_LAUNCHES.test(path))));
}

/**
 * The platform shell command for a path press. macOS opens a file in its
 * default app and a folder in Finder, but only reveals anything that would
 * launch, judged by the link and by its resolved `realTarget`. Windows
 * Explorer selects the file; every other platform opens the containing
 * directory, because `xdg-open` on a file launches its editor.
 *
 * When `forceReveal` is true (the "Open containing folder" action), macOS and
 * Windows select `target` inside its parent folder (`open -R` / `explorer
 * /select,`) instead of opening it, and other platforms open its parent folder.
 */
export function shellOpenCommand(
  platform: NodeJS.Platform,
  target: string,
  entry: PathEntry,
  realTarget = target,
  forceReveal = false,
): { command: string; args: string[]; windowsVerbatimArguments?: boolean } {
  const isDirectory = entry.isDirectory();
  if (platform === "win32") {
    const windowsTarget = target.replace(/\//g, "\\");
    return { command: "explorer.exe", args: forceReveal || !isDirectory ? [`/select,${windowsTarget}`] : [windowsTarget], windowsVerbatimArguments: true };
  }
  if (platform === "darwin") {
    return { command: "open", args: forceReveal || launches(target, entry) || launches(realTarget, entry) ? ["-R", target] : [target] };
  }
  return { command: "xdg-open", args: [forceReveal || !isDirectory ? dirname(target) : target] };
}
