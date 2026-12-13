import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { Socket } from "node:net";
import { EDITOR_LAUNCH } from "./editor-catalog";
import { editorCommand, isElectronEditor, type Editor } from "./editor-target";
import { shellOpenCommand, type PathEntry } from "./open-path";

export class LaunchUnconfirmedError extends Error {
  constructor() {
    super("The launch did not finish in time; the path may have opened.");
  }
}

class LaunchExitError extends Error {
  constructor(failure: string, readonly exitCode: number | null, stderr: string, readonly stderrTail: string) {
    super(`${failure} (exit ${exitCode})${stderr ? `: ${stderr}` : ""}`);
  }
}

const MAC_NO_DEFAULT_APP = /\s\((?:Error Domain=NSOSStatusErrorDomain Code=-10814(?:[ \t][^\r\n]*)?|kLSApplicationNotFoundErr)\)\.?\s*$/;

/** Runs the platform's opener without a shell. */
export async function openWithShell(target: string, entry: PathEntry, realTarget = target, forceReveal = false): Promise<void> {
  const platform = process.platform;
  const { command, args, windowsVerbatimArguments } = shellOpenCommand(platform, target, entry, realTarget, forceReveal);
  const isWindows = platform === "win32";
  // Explorer's exit code means nothing, so starting it is the success.
  const completion = isWindows ? "spawn" : "exit";
  const launch = (launchArgs: string[]) => {
    const child = spawn(command, launchArgs, {
      detached: true,
      // Explorer applies windowsHide to the folder window it opens.
      windowsHide: !isWindows,
      stdio: completion === "exit" ? ["ignore", "ignore", "pipe"] : "ignore",
      ...(windowsVerbatimArguments ? { windowsVerbatimArguments } : null),
    });
    return waitForOpen(child, completion, "Failed to open path");
  };

  try {
    await launch(args);
  } catch (error) {
    if (
      platform !== "darwin" ||
      !entry.isFile() ||
      args.length !== 1 ||
      !(error instanceof LaunchExitError) ||
      error.exitCode === null ||
      !MAC_NO_DEFAULT_APP.test(error.stderrTail)
    ) {
      throw error;
    }
    await launch(["-R", target]);
  }
}

const queryBrowser = promisify(execFile);

// Query the HTTPS handler: the HTML file association may point to an editor.
const MAC_BROWSER = 'ObjC.import("AppKit"); ObjC.unwrap($.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path)';
const WINDOWS_BROWSER = `
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -Namespace Native -Name Associations -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("Shlwapi.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int AssocQueryString(uint flags, uint kind, string association, string verb, System.Text.StringBuilder output, ref uint length);
'@
[uint32]$length = 32768
$buffer = New-Object System.Text.StringBuilder ([int]$length)
if ([Native.Associations]::AssocQueryString(0x1000, 2, "https", "open", $buffer, [ref]$length) -ne 0) { throw "Cannot resolve the default browser" }
$buffer.ToString()
`;

export async function openInBrowser(target: string): Promise<void> {
  const url = pathToFileURL(target).href;
  const platform = process.platform;
  const query = async (command: string, args: string[]) => {
    const { stdout } = await queryBrowser(command, args, { timeout: 10_000, windowsHide: true });
    const handler = stdout.trim();
    if (!handler) throw new Error("Cannot resolve the default browser");
    return handler;
  };
  let command: string;
  let args: string[];
  let completion: "exit" | "gui" = "exit";
  if (platform === "darwin") {
    command = "open";
    args = ["-a", await query("osascript", ["-l", "JavaScript", "-e", MAC_BROWSER]), url];
  } else if (platform === "win32") {
    command = await query("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_BROWSER]);
    args = [url];
    completion = "gui";
  } else {
    command = "gtk-launch";
    args = [await query("xdg-settings", ["get", "default-web-browser"]), url];
  }
  const child = spawn(command, args, { detached: true, windowsHide: platform !== "win32", stdio: ["ignore", "ignore", "pipe"] });
  await waitForOpen(child, completion, "Failed to open path");
}

/** Opens a file in the chosen editor on the daemon host. */
export async function openInEditor(app: Editor, target: string): Promise<void> {
  const editor = await editorCommand(app);
  const env = { ...process.env };
  // Electron must not execute the selected file as a Node program.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === "ELECTRON_RUN_AS_NODE") delete env[key];
  }
  if (isElectronEditor(app) && process.platform === "linux") env.DONT_PROMPT_WSL_INSTALL = "1";
  const terminal = EDITOR_LAUNCH[app].kind === "terminal";
  const args = [...editor.args, target];
  // Terminal types the command into a new session. Control keys act before shell quoting.
  if (terminal && process.platform === "darwin" && args.slice(2).some((arg) => /[\x00-\x1f\x7f]/.test(arg))) {
    throw new Error("Terminal cannot open paths containing control characters");
  }
  // Windows Terminal treats semicolons as command separators even inside arguments.
  const windowsTerminal = terminal && process.platform === "win32";
  const child = spawn(editor.command, windowsTerminal ? args.map((arg) => arg.replaceAll(";", "\\;")) : args, {
    detached: true, windowsHide: !windowsTerminal, stdio: ["ignore", "ignore", "pipe"], env,
  });
  await waitForOpen(child, editor.completion === "spawn" ? "gui" : "exit", `Failed to open file with ${app}`);
}

/**
 * Waits until a launch can be reported, and never kills the child. `spawn`: starting is the success.
 * `exit`: a non-zero exit fails with its stderr. `gui`: still running 500 ms after starting counts as
 * open; an earlier exit is judged as in `exit`. Undecided after 10 s, the launch is unconfirmed.
 */
export async function waitForOpen(child: ChildProcess, completion: "spawn" | "exit" | "gui", failure: string): Promise<void> {
  let stderr = "";
  let stderrTail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    if (stderr.length < 2048) stderr = (stderr + text).slice(0, 2048);
    // The diagnostic follows the file URL, whose escaping can make it long.
    stderrTail = (stderrTail + text).slice(-2048);
  });
  // Reading stderr must not hold the daemon open.
  if (child.stderr instanceof Socket) child.stderr.unref();
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      let stderrWait: ReturnType<typeof setTimeout> | undefined;
      const timeout = setTimeout(() => finish(new LaunchUnconfirmedError()), 10_000);
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        [timeout, grace, stderrWait].forEach(clearTimeout);
        if (error) reject(error);
        else resolve();
      };
      child.once("error", finish);
      if (completion === "spawn") {
        child.once("spawn", () => finish());
        return;
      }
      if (completion === "gui") child.once("spawn", () => { if (!settled) grace = setTimeout(() => finish(), 500); });
      child.once("exit", (code) => {
        if (settled) return;
        clearTimeout(grace);
        if (code === 0) return finish();
        const report = () => finish(new LaunchExitError(failure, code, stderr.trim(), stderrTail));
        // A launcher's last stderr can arrive after its exit.
        if (!child.stderr || child.stderr.readableEnded) return report();
        child.stderr.once("end", report);
        stderrWait = setTimeout(report, 100);
      });
    });
  } finally {
    child.unref();
  }
}
