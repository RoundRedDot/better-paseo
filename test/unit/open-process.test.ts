import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import { PassThrough } from "node:stream";
import { spawn, type ChildProcess } from "node:child_process";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as editors from "../../server/editor-target";
import { LaunchUnconfirmedError, openInBrowser, openInEditor, openWithShell, waitForOpen } from "../../server/open-process";

const { queryBrowser } = vi.hoisted(() => ({ queryBrowser: vi.fn() }));

vi.mock("node:child_process", async (actual) => {
  const real = await actual<typeof import("node:child_process")>();
  const { promisify } = await import("node:util");
  return {
    ...real,
    execFile: Object.assign(real.execFile.bind(null), { [promisify.custom]: queryBrowser }),
    spawn: vi.fn(real.spawn),
  };
});

function childProcess() {
  const child = new EventEmitter() as ChildProcess;
  child.unref = vi.fn();
  return child;
}

afterEach(() => vi.useRealTimers());

it.each([
  { name: "opens a folder", target: "C:/Work folder", isDirectory: true, arg: "C:\\Work folder" },
  { name: "selects a file", target: "C:/Work folder/logo.png", isDirectory: false, arg: "/select,C:\\Work folder\\logo.png" },
])("$name without hiding Explorer", async ({ target, isDirectory, arg }) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  const child = childProcess();
  vi.mocked(spawn).mockReturnValueOnce(child);
  try {
    const result = openWithShell(target, { isDirectory: () => isDirectory, isFile: () => !isDirectory, mode: 0 });
    child.emit("spawn");
    await expect(result).resolves.toBeUndefined();
    expect(spawn).toHaveBeenLastCalledWith("explorer.exe", [arg], {
      detached: true,
      windowsHide: false,
      stdio: "ignore",
      windowsVerbatimArguments: true,
    });
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
});

it.each([
  { platform: "darwin", command: "open", arg: "/work/logo.png" },
  { platform: "linux", command: "xdg-open", arg: "/work" },
])("keeps the stderr pipe for the $platform opener", async ({ platform, command, arg }) => {
  const nativePlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...nativePlatform, value: platform });
  const child = childProcess();
  vi.mocked(spawn).mockReturnValueOnce(child);
  try {
    const result = openWithShell("/work/logo.png", { isDirectory: () => false, isFile: () => true, mode: 0 });
    child.emit("spawn");
    child.emit("exit", 4);
    await expect(result).rejects.toThrow("Failed to open path (exit 4)");
    expect(spawn).toHaveBeenLastCalledWith(command, [arg], {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
  } finally {
    Object.defineProperty(process, "platform", nativePlatform);
  }
});

it("hides the Windows association lookup and launches the default browser without hiding it", async () => {
  const target = resolve("Report index.html");
  const url = pathToFileURL(target).href;
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  const browser = "C:\\Program Files\\Browser\\browser.exe";
  queryBrowser.mockResolvedValueOnce({ stdout: `${browser}\r\n`, stderr: "" });
  vi.mocked(spawn).mockImplementationOnce(() => {
    const child = childProcess();
    queueMicrotask(() => { child.emit("spawn"); child.emit("exit", 0); });
    return child;
  });
  try {
    await expect(openInBrowser(target)).resolves.toBeUndefined();
    expect(queryBrowser).toHaveBeenCalledWith("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", expect.any(String)], {
      timeout: 10_000,
      windowsHide: true,
    });
    expect(spawn).toHaveBeenLastCalledWith(browser, [url], {
      detached: true,
      windowsHide: false,
      stdio: ["ignore", "ignore", "pipe"],
    });
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
});

describe("open process completion", () => {
  it("reports a nonzero launcher exit after successful spawn", async () => {
    const child = childProcess();
    const result = waitForOpen(child, "exit", "Failed to open path");
    child.emit("spawn");
    child.emit("exit", 4);
    await expect(result).rejects.toThrow("Failed to open path (exit 4)");
    expect(child.unref).toHaveBeenCalledOnce();
  });

  it("includes bounded stderr when a launcher fails", async () => {
    const child = childProcess();
    const stderr = new PassThrough();
    Object.defineProperty(child, "stderr", { value: stderr });
    const result = waitForOpen(child, "exit", "Failed to open file with cursor");
    stderr.write("Cursor IDE is not installed." + "x".repeat(4096));
    child.emit("exit", 1);
    await expect(result).rejects.toThrow(`Failed to open file with cursor (exit 1): ${("Cursor IDE is not installed." + "x".repeat(4096)).slice(0, 2048)}`);
  });

  it("captures an actual failing launcher's stderr", async () => {
    const child = spawn(process.execPath, ["-e", "process.stderr.write('launcher detail'); process.exitCode = 1"], { stdio: ["ignore", "ignore", "pipe"] });
    await expect(waitForOpen(child, "exit", "Failed to open path")).rejects.toThrow("Failed to open path (exit 1): launcher detail");
  });

  it("captures stderr delivered after a GUI process exits", async () => {
    const child = childProcess();
    const stderr = new PassThrough();
    Object.defineProperty(child, "stderr", { value: stderr });
    const result = waitForOpen(child, "gui", "Failed to open file with cursor");
    child.emit("spawn");
    child.emit("exit", 1);
    stderr.end("AppImage requires FUSE");
    await expect(result).rejects.toThrow("Failed to open file with cursor (exit 1): AppImage requires FUSE");
    expect(child.unref).toHaveBeenCalledOnce();
  });

  it("returns for a GUI that stays running and never terminates it", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    child.kill = vi.fn();
    Object.defineProperty(child, "stderr", { value: new PassThrough() });
    const result = waitForOpen(child, "gui", "Failed to open path");
    child.emit("spawn");
    await vi.advanceTimersByTimeAsync(500);
    await expect(result).resolves.toBeUndefined();
    expect(child.kill).not.toHaveBeenCalled();
    expect(child.unref).toHaveBeenCalledOnce();
    child.emit("exit", 1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports an unconfirmed launch without terminating a long-running process", async () => {
    vi.useFakeTimers();
    const child = childProcess();
    child.kill = vi.fn();
    const result = waitForOpen(child, "exit", "Failed to open path");
    const assertion = expect(result).rejects.toBeInstanceOf(LaunchUnconfirmedError);
    child.emit("spawn");
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(child.kill).not.toHaveBeenCalled();
    expect(child.unref).toHaveBeenCalledOnce();
  });
});

describe("opening terminal editors", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  afterEach(() => {
    Object.defineProperty(process, "platform", platform);
    vi.restoreAllMocks();
  });

  it.each([
    { os: "darwin", command: "/usr/bin/osascript", args: ["-e", "script", "/usr/bin/vim"], target: "/tmp/a'b $(date); 文.txt" },
    { os: "linux", command: "/usr/bin/x-terminal-emulator", args: ["-e", "/usr/bin/vim", "--"], target: "/tmp/a'b $(date); 文.txt" },
    { os: "win32", command: "C:\\bin\\wt.exe", args: ["-w", "new", "new-tab", "--", "C:\\bin\\vim.exe", "--"], target: "C:\\My Files\\a;b.txt" },
  ])("keeps the path a single argument on $os", async ({ os, command, args, target }) => {
    Object.defineProperty(process, "platform", { ...platform, value: os });
    vi.spyOn(editors, "editorCommand").mockResolvedValue({ command, args, completion: "exit" });
    vi.mocked(spawn).mockImplementationOnce(() => {
      const child = childProcess();
      queueMicrotask(() => child.emit("exit", 0));
      return child;
    });
    await openInEditor("vim", target);
    const windows = os === "win32";
    expect(spawn).toHaveBeenLastCalledWith(command, [...args, windows ? "C:\\My Files\\a\\;b.txt" : target],
      expect.objectContaining({ windowsHide: !windows }));
  });

  it("rejects terminal control keys before sending a command to macOS", async () => {
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    vi.spyOn(editors, "editorCommand").mockResolvedValue({ command: "/usr/bin/osascript", args: ["-e", "script", "/opt/bin/nvim"], completion: "exit" });
    vi.mocked(spawn).mockClear();
    await expect(openInEditor("nvim", "/tmp/file\nname")).rejects.toThrow("control characters");
    expect(spawn).not.toHaveBeenCalled();
  });
});
