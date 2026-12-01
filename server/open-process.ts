import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { Socket } from "node:net";
import { editorCommand, isElectronEditor, type Editor } from "./editor-target";
import { shellOpenCommand, type PathEntry } from "./open-path";

export class LaunchUnconfirmedError extends Error {
  constructor() {
    super("The launch did not finish in time; the path may have opened.");
  }
}

/** Runs the platform's opener without a shell. */
export async function openWithShell(target: string, entry: PathEntry, realTarget = target): Promise<void> {
  const { command, args, windowsVerbatimArguments } = shellOpenCommand(process.platform, target, entry, realTarget);
  const isWindows = process.platform === "win32";
  // Explorer's exit code means nothing, so starting it is the success.
  const completion = isWindows ? "spawn" : "exit";
  // Explorer applies windowsHide to the folder window it opens.
  const child = spawn(command, args, { detached: true, windowsHide: !isWindows, stdio: completion === "exit" ? ["ignore", "ignore", "pipe"] : "ignore", ...(windowsVerbatimArguments ? { windowsVerbatimArguments } : null) });
  await waitForOpen(child, completion, "Failed to open path");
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

/** Opens a file in the chosen editor without a shell. */
export async function openInEditor(app: Editor, target: string): Promise<void> {
  const editor = await editorCommand(app);
  const env = { ...process.env };
  // Electron must not execute the selected file as a Node program.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === "ELECTRON_RUN_AS_NODE") delete env[key];
  }
  if (isElectronEditor(app) && process.platform === "linux") env.DONT_PROMPT_WSL_INSTALL = "1";
  const child = spawn(editor.command, [...editor.args, target], { detached: true, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env });
  await waitForOpen(child, editor.completion === "spawn" ? "gui" : "exit", `Failed to open file with ${app}`);
}

/**
 * Waits until a launch can be reported, and never kills the child. `spawn`: starting is the success.
 * `exit`: a non-zero exit fails with its stderr. `gui`: still running 500 ms after starting counts as
 * open; an earlier exit is judged as in `exit`. Undecided after 10 s, the launch is unconfirmed.
 */
export async function waitForOpen(child: ChildProcess, completion: "spawn" | "exit" | "gui", failure: string): Promise<void> {
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    if (stderr.length < 2048) stderr = (stderr + chunk.toString("utf8")).slice(0, 2048);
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
        const report = () => finish(new Error(`${failure} (exit ${code})${stderr.trim() ? `: ${stderr.trim()}` : ""}`));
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
