import { readCodexImage } from "../../server/codex-image";
import { appendFile, open, chmod, mkdir, mkdtemp, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { revealPathRpc } from "../../shared/file-rpc";
import { findInWorkspace } from "../../server/beside-path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { spawn, editorCommand, settings, home, EditorUnavailableError } = vi.hoisted(() => ({
  spawn: vi.fn(),
  editorCommand: vi.fn(),
  settings: { app: "system", status: "ready" },
  home: { path: "" },
  EditorUnavailableError: class EditorUnavailableError extends Error {},
}));
vi.mock("node:os", async (actual) => ({ ...(await actual<typeof import("node:os")>()), homedir: () => home.path }));
vi.mock("../../server/editor-target", async (actual) => {
  const real = await actual<typeof import("../../server/editor-target")>();
  return { ...real, editorCommand, EditorUnavailableError };
});
vi.mock("node:child_process", async (actual) => ({ ...(await actual<typeof import("node:child_process")>()), spawn }));

const browser = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../server/open-process", async (actual) => ({
  ...(await actual<typeof import("../../server/open-process")>()), openInBrowser: browser,
}));

type Handler = (input: unknown, context?: { paseo?: unknown }) => Promise<unknown>;

const transcript = "session log.jsonl";
const noDefaultApp = 'No application knows how to open URL file:///tmp/session%20log.jsonl (Error Domain=NSOSStatusErrorDomain Code=-10814 "kLSApplicationNotFoundErr: E.g. no application claims the file" UserInfo={_LSErrorMessage=kLSApplicationNotFoundErr}).';

function failNextOpen(stderr: string) {
  spawn.mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), { stderr: new PassThrough(), unref: vi.fn() });
    queueMicrotask(() => {
      child.emit("spawn");
      child.emit("exit", 1);
      child.stderr.end(stderr);
    });
    return child;
  });
}

let root = "";

beforeEach(() => {
  spawn.mockReset().mockImplementation(() => {
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    child.unref = vi.fn();
    queueMicrotask(() => { child.emit("spawn"); child.emit("exit", 0); });
    return child;
  });
});

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "file-reveal home-"));
  home.path = root;
  await writeFile(join(root, transcript), "{}\n");
  await writeFile(join(root, "notes.md"), "# notes\n");
  await writeFile(join(root, "Better Paseo Icon.html"), "<html></html>");
  await writeFile(join(root, "run"), "#!/bin/sh\n");
  await writeFile(join(root, "setup.exe"), "fixture\n");
  await chmod(join(root, "run"), 0o755);
  await mkdir(join(root, "Tool.app"));
  await writeFile(join(root, "tool.jar"), "fixture\n");
  await mkdir(join(root, "src"));
  if (process.platform !== "win32") {
    await symlink("Tool.app", join(root, "app-link.md"));
    await symlink("tool.jar", join(root, "jar-link.md"));
    await symlink("run", join(root, "run-link.md"));
    await symlink("src", join(root, "src-link"));
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function revealHandler(name = "file.reveal"): Promise<Handler> {
  const { default: contribute } = await import("../../index.server");
  const handlers = new Map<string, Handler>();
  const server = new Proxy({}, {
    get: (_, key) => key === "paseo" ? undefined : key === "registerSettings" ? () => ({ read: async () => ({ status: settings.status, revision: "test", values: { fileOpenApp: settings.app } }), subscribe: () => () => {} }) : key === "handle"
      ? (contract: { name: string }, handler: Handler) => handlers.set(contract.name, handler)
      : () => () => {},
  }) as PluginServerContext;
  contribute(server);
  return handlers.get(name)!;
}

it("reports the daemon home directory", async () => {
  const readHome = await revealHandler("file.home");
  expect(await readHome({})).toEqual({ home: root });
});

describe("file.reveal on macOS", () => {
  const nativePlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
  beforeEach(() => { Object.defineProperty(process, "platform", { ...nativePlatform, value: "darwin" }); });
  afterEach(() => { Object.defineProperty(process, "platform", nativePlatform); });
  it("opens home-relative paths on the daemon, including selectors and spaces", async () => {
    spawn.mockClear();
    const reveal = await revealHandler();
    await expect(reveal({ cwd: "/other", path: "~/notes.md:3" })).resolves.toEqual({ revealed: join(root, "notes.md"), error: null });
    await expect(reveal({ cwd: "/other", path: "~/Better Paseo Icon.html" })).resolves.toEqual({ revealed: join(root, "Better Paseo Icon.html"), error: null });
    expect(spawn).toHaveBeenLastCalledWith("open", [join(root, "Better Paseo Icon.html")], expect.anything());
    spawn.mockClear();
  });
  it("opens HTML in the browser independently of the editor and rejects other targets", async () => {
    settings.app = "zed";
    try {
      const reveal = await revealHandler();
      const page = "Better Paseo Icon.html";
      await expect(reveal({ cwd: root, path: page, browser: true })).resolves.toMatchObject({ error: null });
      expect(browser).toHaveBeenCalledWith(join(root, page));
      for (const path of ["notes.md", "src", "missing.html"]) {
        await expect(reveal({ cwd: root, path, browser: true })).resolves.toMatchObject({ revealed: null });
      }
      expect(browser).toHaveBeenCalledTimes(1);
    } finally {
      settings.app = "system";
    }
  });

  it("opens a file in its default app and only reveals an executable", async () => {
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md:3" })).resolves.toEqual({ revealed: join(root, "notes.md"), error: null });
    expect(spawn).toHaveBeenLastCalledWith("open", [join(root, "notes.md")], expect.objectContaining({ detached: true }));
    await reveal({ cwd: root, path: "Better Paseo Icon.html" });
    expect(spawn).toHaveBeenLastCalledWith("open", [join(root, "Better Paseo Icon.html")], expect.objectContaining({ detached: true }));
    await reveal({ cwd: root, path: join(root, "run") });
    expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "run")], expect.objectContaining({ detached: true }));
    await expect(reveal({ cwd: root, path: "missing.md" })).resolves.toMatchObject({ revealed: null });
    expect(spawn).toHaveBeenCalledTimes(3);
  }, 30_000);

  it("reveals a file or folder in Finder when reveal is requested, ignoring the configured editor", async () => {
    settings.app = "zed";
    editorCommand.mockClear();
    spawn.mockClear();
    try {
      const reveal = await revealHandler();
      await expect(reveal({ cwd: root, path: "notes.md", reveal: true })).resolves.toEqual({ revealed: join(root, "notes.md"), error: null });
      expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "notes.md")], expect.objectContaining({ detached: true }));
      await expect(reveal({ cwd: root, path: "src", reveal: true })).resolves.toEqual({ revealed: join(root, "src"), error: null });
      expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "src")], expect.objectContaining({ detached: true }));
      // Falls back to opening the existing parent directory when the linked file is missing.
      await expect(reveal({ cwd: root, path: "deleted.md", reveal: true })).resolves.toEqual({ revealed: root, error: null });
      expect(spawn).toHaveBeenLastCalledWith("open", [root], expect.objectContaining({ detached: true }));
      // Still reports missing when neither the file nor its containing directory exists.
      await expect(reveal({ cwd: root, path: "missing-dir/deleted.md", reveal: true })).resolves.toMatchObject({ revealed: null, errorKind: "missing" });
      expect(editorCommand).not.toHaveBeenCalled();
    } finally {
      settings.app = "system";
    }
  });

  it.each([
    { format: "LaunchServices code", diagnostic: noDefaultApp },
    { format: "symbolic code", diagnostic: "No application knows how to open URL file:///tmp/session%20log.jsonl (kLSApplicationNotFoundErr)" },
    { format: "long file URL", diagnostic: noDefaultApp.replace("/tmp/", "/tmp/" + "%E4".repeat(750) + "/") },
  ])("reveals an unclaimed transcript in Finder after the default open fails ($format)", async ({ diagnostic }) => {
    failNextOpen(diagnostic);
    const reveal = await revealHandler();
    const target = join(root, transcript);

    await expect(reveal({ cwd: root, path: transcript })).resolves.toEqual({ revealed: target, error: null });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenNthCalledWith(1, "open", [target], expect.anything());
    expect(spawn).toHaveBeenNthCalledWith(2, "open", ["-R", target], expect.anything());
  });

  it("reports a Finder fallback failure without retrying again", async () => {
    failNextOpen(noDefaultApp);
    failNextOpen("Finder unavailable");
    const reveal = await revealHandler();

    await expect(reveal({ cwd: root, path: transcript })).resolves.toMatchObject({
      revealed: null,
      error: "Failed to open path (exit 1): Finder unavailable",
      errorKind: "launch_failed",
      errorApp: "system",
    });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, transcript)], expect.anything());
  });

  it.each([
    { path: transcript, diagnostic: "Permission denied (Error Domain=NSOSStatusErrorDomain Code=-108140)", revealFirst: false },
    { path: transcript, diagnostic: "Cannot open x (kLSApplicationNotFoundErr).txt: Permission denied", revealFirst: false },
    { path: "run", diagnostic: noDefaultApp, revealFirst: true },
    { path: "src", diagnostic: noDefaultApp, revealFirst: false },
  ])("reports the initial error without a Finder retry for $path", async ({ path, diagnostic, revealFirst }) => {
    failNextOpen(diagnostic);
    const reveal = await revealHandler();
    const target = join(root, path);

    await expect(reveal({ cwd: root, path })).resolves.toMatchObject({
      revealed: null,
      error: `Failed to open path (exit 1): ${diagnostic}`,
      errorKind: "launch_failed",
    });
    expect(spawn).toHaveBeenCalledExactlyOnceWith("open", revealFirst ? ["-R", target] : [target], expect.anything());
  });

  it.skipIf(process.platform === "win32")("reveals a link whose target would launch, whatever the link is named", async () => {
    spawn.mockClear();
    const reveal = await revealHandler();
    for (const link of ["app-link.md", "jar-link.md", "run-link.md"]) {
      await expect(reveal({ cwd: root, path: link })).resolves.toMatchObject({ error: null });
      expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, link)], expect.anything());
    }
    await reveal({ cwd: root, path: "src-link" });
    expect(spawn).toHaveBeenLastCalledWith("open", [join(root, "src-link")], expect.anything());
    settings.app = "zed";
    editorCommand.mockClear();
    try {
      await reveal({ cwd: root, path: "jar-link.md" });
      expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "jar-link.md")], expect.anything());
      expect(editorCommand).not.toHaveBeenCalled();
    } finally {
      settings.app = "system";
    }
  });

  it("opens in the selected editor and reports an unavailable editor", async () => {
    spawn.mockClear();
    settings.app = "zed";
    editorCommand.mockReturnValueOnce({ command: "/usr/bin/zed", args: [], completion: "exit" });
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ error: null });
    expect(spawn).toHaveBeenCalledWith("/usr/bin/zed", [join(root, "notes.md")], expect.anything());
    editorCommand.mockImplementationOnce(() => { throw new EditorUnavailableError("Zed is not installed"); });
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ error: "Zed is not installed", errorKind: "editor_unavailable" });
    editorCommand.mockImplementationOnce(() => { throw new Error("EACCES"); });
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ error: "EACCES", errorKind: "launch_failed" });
    await reveal({ cwd: root, path: "run" });
    expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "run")], expect.anything());
    settings.app = "system";
  });

  it("reports unavailable settings while still revealing folders and executables", async () => {
    settings.status = "invalid";
    spawn.mockClear();
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ revealed: null, error: "File open settings are unavailable", errorKind: "settings_unavailable" });
    expect(spawn).not.toHaveBeenCalled();
    await reveal({ cwd: root, path: "run" });
    expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "run")], expect.anything());
    settings.status = "ready";
  });

  it("does not open a file using an older setting while the new choice is saving", async () => {
    settings.app = "system";
    spawn.mockClear();
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md", expectedApp: "zed" })).resolves.toMatchObject({ revealed: null, errorKind: "settings_unsynced" });
    expect(spawn).not.toHaveBeenCalled();
    await expect(reveal({ cwd: root, path: root, expectedApp: "zed" })).resolves.toMatchObject({ error: null });
    await expect(reveal({ cwd: root, path: "run", expectedApp: "zed" })).resolves.toMatchObject({ error: null });
    expect(spawn).toHaveBeenLastCalledWith("open", ["-R", join(root, "run")], expect.anything());
    settings.app = "zed";
    editorCommand.mockReturnValueOnce({ command: "/usr/bin/zed", args: [], completion: "exit" });
    await expect(reveal({ cwd: root, path: "notes.md", expectedApp: "zed" })).resolves.toMatchObject({ error: null });
    expect(spawn).toHaveBeenLastCalledWith("/usr/bin/zed", [join(root, "notes.md")], expect.anything());
    settings.app = "system";
  });

  it("reports a failed macOS system opener", async () => {
    spawn.mockImplementationOnce(() => {
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = vi.fn();
      queueMicrotask(() => { child.emit("spawn"); child.emit("exit", 1); });
      return child;
    });
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ revealed: null, error: "Failed to open path (exit 1)", errorKind: "launch_failed", errorApp: "system" });
  });

  it("reports a Linux xdg-open failure after it starts", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    try {
      spawn.mockImplementationOnce(() => {
        const child = new EventEmitter() as EventEmitter & { unref: () => void };
        child.unref = vi.fn();
        queueMicrotask(() => { child.emit("spawn"); child.emit("exit", 4); });
        return child;
      });
      const reveal = await revealHandler();
      await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ revealed: null, error: "Failed to open path (exit 4)", errorKind: "launch_failed" });
      expect(spawn).toHaveBeenLastCalledWith("xdg-open", [root], expect.anything());
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("reveals a Windows executable even when an editor is selected", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    settings.app = "zed";
    editorCommand.mockClear();
    try {
      const reveal = await revealHandler();
      await expect(reveal({ cwd: root, path: "setup.exe", expectedApp: "zed" })).resolves.toMatchObject({ error: null });
      expect(spawn).toHaveBeenLastCalledWith("explorer.exe", [`/select,${join(root, "setup.exe").replace(/\//g, "\\")}`], expect.anything());
      expect(editorCommand).not.toHaveBeenCalled();
    } finally {
      settings.app = "system";
      Object.defineProperty(process, "platform", platform);
    }
  });

  it.each(["vscode", "cursor"])("opens %s without an interactive WSL prompt", async (app) => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    settings.app = app;
    try {
      editorCommand.mockReturnValueOnce({ command: "/usr/bin/code", args: [], completion: "exit" });
      const reveal = await revealHandler();
      await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ error: null });
      expect(spawn).toHaveBeenLastCalledWith("/usr/bin/code", [join(root, "notes.md")], expect.objectContaining({
        windowsHide: true,
        env: expect.objectContaining({ DONT_PROMPT_WSL_INSTALL: "1" }),
      }));
    } finally {
      settings.app = "system";
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("removes Electron's Node mode from editor children without changing the daemon environment", async () => {
    const previous = process.env.ELECTRON_RUN_AS_NODE;
    const previousMixedCase = process.env.Electron_Run_As_Node;
    process.env.ELECTRON_RUN_AS_NODE = "1";
    process.env.Electron_Run_As_Node = "1";
    settings.app = "vscode";
    try {
      editorCommand.mockReturnValueOnce({ command: "/usr/bin/code", args: [], completion: "exit" });
      const reveal = await revealHandler();
      await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ error: null });
      const options = spawn.mock.lastCall![2] as { env: NodeJS.ProcessEnv };
      expect(options.env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
      expect(options.env).not.toHaveProperty("Electron_Run_As_Node");
      expect(process.env.ELECTRON_RUN_AS_NODE).toBe("1");
    } finally {
      settings.app = "system";
      if (previous === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
      else process.env.ELECTRON_RUN_AS_NODE = previous;
      if (previousMixedCase === undefined) delete process.env.Electron_Run_As_Node;
      else process.env.Electron_Run_As_Node = previousMixedCase;
    }
  });

  it("reports an asynchronous system opener spawn error", async () => {
    spawn.mockImplementationOnce(() => {
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = vi.fn();
      queueMicrotask(() => child.emit("error", new Error("open missing")));
      return child;
    });
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ revealed: null, error: "open missing", errorKind: "launch_failed", errorApp: "system" });
  });

  it("returns after a long-running GUI process starts", async () => {
    settings.app = "cursor";
    editorCommand.mockReturnValueOnce({ command: "Cursor.exe", args: [], completion: "spawn" });
    spawn.mockImplementationOnce(() => {
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = vi.fn();
      queueMicrotask(() => child.emit("spawn"));
      return child;
    });
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ error: null });
    settings.app = "system";
  });

  it("reports a GUI process that exits immediately after starting", async () => {
    settings.app = "cursor";
    editorCommand.mockReturnValueOnce({ command: "/usr/bin/cursor", args: [], completion: "spawn" });
    spawn.mockImplementationOnce(() => {
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = vi.fn();
      queueMicrotask(() => { child.emit("spawn"); child.emit("exit", 1); });
      return child;
    });
    try {
      const reveal = await revealHandler();
      await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ errorKind: "launch_failed", errorApp: "cursor" });
    } finally {
      settings.app = "system";
    }
  });

  it("reports a launcher that starts but exits unsuccessfully", async () => {
    settings.app = "zed";
    editorCommand.mockReturnValueOnce({ command: "/usr/bin/zed", args: [], completion: "exit" });
    spawn.mockImplementationOnce(() => {
      const child = new EventEmitter() as EventEmitter & { unref: () => void };
      child.unref = vi.fn();
      queueMicrotask(() => { child.emit("spawn"); child.emit("exit", 1); });
      return child;
    });
    const reveal = await revealHandler();
    await expect(reveal({ cwd: root, path: "notes.md" })).resolves.toMatchObject({ revealed: null, error: "Failed to open file with zed (exit 1)", errorKind: "launch_failed", errorApp: "zed" });
    settings.app = "system";
  });
});

it.each(["linux", "freebsd"] as const)("reports a missing %s system opener in a form old clients accept", async (platform) => {
  const nativePlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...nativePlatform, value: platform });
  spawn.mockImplementationOnce(() => {
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    child.unref = vi.fn();
    const error = Object.assign(new Error("spawn xdg-open ENOENT"), { code: "ENOENT", syscall: "spawn xdg-open", path: "xdg-open" });
    queueMicrotask(() => child.emit("error", error));
    return child;
  });
  try {
    const reveal = await revealHandler();
    const result = await reveal({ cwd: root, path: "notes.md" });
    expect(result).toMatchObject({ error: "spawn xdg-open ENOENT", errorKind: "launch_failed", errorCode: "system_opener_unavailable", errorApp: "system", path: join(root, "notes.md") });
    expect(revealPathRpc.output.parse(result)).toMatchObject({ errorCode: "system_opener_unavailable", path: join(root, "notes.md") });
    const oldClientOutput = z.object({ revealed: z.string().nullable(), error: z.string().nullable(), errorKind: z.enum(["settings_unavailable", "settings_unsynced", "editor_unavailable", "launch_failed", "launch_unconfirmed"]).optional(), errorApp: z.string().optional() });
    expect(oldClientOutput.parse(result)).toMatchObject({ error: "spawn xdg-open ENOENT", errorKind: "launch_failed" });
    expect(spawn).toHaveBeenLastCalledWith("xdg-open", [root], expect.anything());
  } finally {
    Object.defineProperty(process, "platform", nativePlatform);
  }
});

it.each([
  { platform: "linux", app: "system", command: "another-opener" },
  { platform: "linux", app: "zed", command: "xdg-open" },
  { platform: "darwin", app: "system", command: "open" },
] as const)("keeps other missing commands as launch failures: $platform $app", async ({ platform, app, command }) => {
  const nativePlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...nativePlatform, value: platform });
  settings.app = app;
  if (app === "zed") editorCommand.mockReturnValueOnce({ command, args: [], completion: "exit" });
  spawn.mockImplementationOnce(() => {
    const child = new EventEmitter() as EventEmitter & { unref: () => void };
    child.unref = vi.fn();
    const error = Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT", path: command });
    queueMicrotask(() => child.emit("error", error));
    return child;
  });
  try {
    const reveal = await revealHandler();
    const result = await reveal({ cwd: root, path: "notes.md" });
    expect(result).toMatchObject({ errorKind: "launch_failed", errorApp: app });
    expect(result).not.toHaveProperty("errorCode");
  } finally {
    settings.app = "system";
    Object.defineProperty(process, "platform", nativePlatform);
  }
});

describe("file.reveal for a path written relative to a neighbouring checkout", () => {
  const nativePlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
  let work = "";
  let agent = "";
  beforeAll(async () => {
    work = join(root, "work");
    agent = join(work, "app");
    await mkdir(join(agent, "src"), { recursive: true });
    await mkdir(join(work, "media", "design", "project"), { recursive: true });
    await writeFile(join(work, "media", "design", "notes.md"), "# beside\n");
    await mkdir(join(work, "a", "shared"), { recursive: true });
    await mkdir(join(work, "b", "shared"), { recursive: true });
    await mkdir(join(work, ".hidden", "secret"), { recursive: true });
  });
  beforeEach(() => { Object.defineProperty(process, "platform", { ...nativePlatform, value: "darwin" }); spawn.mockClear(); });
  afterEach(() => { Object.defineProperty(process, "platform", nativePlatform); });

  it("opens the one neighbouring folder that has the path", async () => {
    const reveal = await revealHandler();
    const project = join(work, "media", "design", "project");
    await expect(reveal({ cwd: agent, path: join(agent, "design", "project") + "/" })).resolves.toEqual({ revealed: project, error: null });
    expect(spawn).toHaveBeenLastCalledWith("open", [project], expect.anything());
    await expect(reveal({ cwd: agent, path: "design/project" })).resolves.toEqual({ revealed: project, error: null });
  });

  it("reports a missing path, and does not guess between neighbours or look in hidden folders", async () => {
    const reveal = await revealHandler();
    for (const path of ["shared", "secret", "nowhere/at/all"]) {
      // The fixture's home has a space, so the reported path is cut there like any selector.
      await expect(reveal({ cwd: agent, path: join(agent, path) })).resolves.toEqual({
        revealed: null, error: expect.stringMatching(/^No such file or folder: \//), errorKind: "missing",
      });
    }
    // A path outside the working directory is not searched for.
    await expect(reveal({ cwd: join(agent, "src"), path: join(agent, "design", "project") })).resolves.toMatchObject({ errorKind: "missing" });
    // The search stops below home.
    await expect(reveal({ cwd: work, path: join(work, "notes.md") })).resolves.toMatchObject({ errorKind: "missing" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("previews a text file found beside the working directory", async () => {
    const read = await revealHandler("file.text");
    await expect(read({ cwd: agent, path: join(agent, "design", "notes.md") })).resolves.toMatchObject({
      path: join(work, "media", "design", "notes.md"), text: "# beside\n", error: null,
    });
  });

  it("resolves a relative path in a sibling org/group checkout without guessing bare filenames or ambiguous files", async () => {
    const read = await revealHandler("file.text");
    const reveal = await revealHandler();
    const ws = join(root, "ws-groups");
    const cwdRepo = join(ws, "group-a", "skills");
    const bridgeRepo = join(ws, "group-b", "feishu-bridge");
    const dupRepo = join(ws, "group-c", "other-bridge");
    await mkdir(cwdRepo, { recursive: true });
    await mkdir(join(bridgeRepo, "internal", "bridge"), { recursive: true });
    await mkdir(join(dupRepo, "internal", "bridge"), { recursive: true });
    await writeFile(join(bridgeRepo, "internal", "bridge", "config.go"), "package bridge\n");
    await writeFile(join(bridgeRepo, "internal", "bridge", "shared.go"), "package bridge\n");
    await writeFile(join(dupRepo, "internal", "bridge", "shared.go"), "package other\n");
    await writeFile(join(bridgeRepo, "state.go"), "package root\n");

    const expected = join(bridgeRepo, "internal", "bridge", "config.go");
    await expect(read({ cwd: cwdRepo, path: join(cwdRepo, "internal", "bridge", "config.go") })).resolves.toMatchObject({
      path: expected, text: "package bridge\n", error: null,
    });
    await expect(reveal({ cwd: cwdRepo, path: "internal/bridge/config.go" })).resolves.toEqual({
      revealed: expected, error: null,
    });
    // Ambiguous across two sibling group repos: refuse to guess.
    await expect(read({ cwd: cwdRepo, path: "internal/bridge/shared.go" })).resolves.toMatchObject({
      errorKind: "missing",
    });
    await expect(reveal({ cwd: cwdRepo, path: join(cwdRepo, "internal", "bridge", "shared.go") })).resolves.toMatchObject({
      errorKind: "missing",
    });
    // Bare filename without directory prefix stays strict (not searched across sibling groups).
    await expect(read({ cwd: cwdRepo, path: "state.go" })).resolves.toMatchObject({
      errorKind: "missing",
    });
  });
});

describe("file.text / file.reveal across registered Paseo project roots", () => {
  const nativePlatform = Object.getOwnPropertyDescriptor(process, "platform")!;
  let personalRepo = "";
  let companyRepo = "";
  let secondCompanyRepo = "";
  beforeAll(async () => {
    personalRepo = join(root, "workspace", "alice", "config");
    companyRepo = join(root, "workspace", "acme", "platform", "deploy");
    secondCompanyRepo = join(root, "workspace", "acme", "platform", "ops");
    await mkdir(join(personalRepo, "docs"), { recursive: true });
    await mkdir(join(companyRepo, "docs"), { recursive: true });
    await mkdir(join(secondCompanyRepo, "docs"), { recursive: true });
    await writeFile(join(personalRepo, "docs", "local-only.md"), "# personal\n");
    await writeFile(join(companyRepo, "docs", "gateway-safety.md"), "# gateway\n");
    await writeFile(join(companyRepo, "docs", "shared-guide.md"), "# deploy\n");
    await writeFile(join(secondCompanyRepo, "docs", "shared-guide.md"), "# ops\n");
  });
  beforeEach(() => { Object.defineProperty(process, "platform", { ...nativePlatform, value: "darwin" }); spawn.mockClear(); });
  afterEach(() => { Object.defineProperty(process, "platform", nativePlatform); });

  it("resolves a unique match in another registered project via projects.list", async () => {
    const read = await revealHandler("file.text");
    const reveal = await revealHandler("file.reveal");
    const listProjects = vi.fn(async () => ({
      projects: [
        { projectRootPath: personalRepo },
        { projectRootPath: companyRepo },
        { projectRootPath: secondCompanyRepo },
        // Home itself must be ignored so home-level files are never guessed.
        { projectRootPath: root },
      ],
    }));
    const context = { paseo: { projects: { list: listProjects } } };
    const expected = join(companyRepo, "docs", "gateway-safety.md");
    await expect(read({ cwd: personalRepo, path: join(personalRepo, "docs", "gateway-safety.md") }, context)).resolves.toMatchObject({
      path: expected, text: "# gateway\n", error: null,
    });
    await expect(read({ cwd: personalRepo, path: "docs/gateway-safety.md" }, context)).resolves.toMatchObject({
      path: expected, text: "# gateway\n", error: null,
    });
    // Cached within TTL: second lookup reuses the listed project roots.
    expect(listProjects).toHaveBeenCalledTimes(1);
    await expect(reveal({ cwd: personalRepo, path: join(personalRepo, "docs", "gateway-safety.md") }, context)).resolves.toEqual({
      revealed: expected, error: null,
    });
    // Ambiguous across multiple registered projects: refuse to guess.
    await expect(read({ cwd: personalRepo, path: "docs/shared-guide.md" }, context)).resolves.toMatchObject({
      errorKind: "missing",
    });
    // Registered root at home is ignored (notes.md lives directly under root).
    await expect(read({ cwd: personalRepo, path: "notes.md" }, context)).resolves.toMatchObject({
      errorKind: "missing",
    });
    // Same ambiguity check with an already-joined path under cwd via file.reveal.
    await expect(reveal({ cwd: personalRepo, path: join(personalRepo, "docs", "shared-guide.md") }, context)).resolves.toMatchObject({
      errorKind: "missing",
    });
  });

  it("falls back to paginated workspaces.list when projects.list is unavailable", async () => {
    const read = await revealHandler("file.text");
    const listWorkspaces = vi.fn(async (options?: { page?: { cursor?: string } }) =>
      options?.page?.cursor === "page-2"
        ? { entries: [{ projectRootPath: companyRepo }], pageInfo: { nextCursor: null } }
        : { entries: [{ projectRootPath: personalRepo }], pageInfo: { nextCursor: "page-2" } },
    );
    const context = { paseo: { workspaces: { list: listWorkspaces } } };
    await expect(read({ cwd: personalRepo, path: join(personalRepo, "docs", "gateway-safety.md") }, context)).resolves.toMatchObject({
      path: join(companyRepo, "docs", "gateway-safety.md"), text: "# gateway\n", error: null,
    });
    expect(listWorkspaces).toHaveBeenCalledTimes(2);
  });

  it("never falls back to registered project roots for paths outside cwd or when cwd already matches", async () => {
    const read = await revealHandler("file.text");
    const listProjects = vi.fn(async () => ({ projects: [{ projectRootPath: companyRepo }] }));
    const context = { paseo: { projects: { list: listProjects } } };
    // Local file exists: projects.list is not queried at all.
    await expect(read({ cwd: personalRepo, path: join(personalRepo, "docs", "local-only.md") }, context)).resolves.toMatchObject({
      path: join(personalRepo, "docs", "local-only.md"), text: "# personal\n", error: null,
    });
    expect(listProjects).not.toHaveBeenCalled();
    // Absolute path outside cwd: do not guess in registered projects.
    await expect(read({ cwd: personalRepo, path: "/nonexistent/other/docs/gateway-safety.md" }, context)).resolves.toMatchObject({
      errorKind: "missing",
    });
    expect(listProjects).not.toHaveBeenCalled();
  });
});

describe("automatic file.image and file.stat stay within the current workspace", () => {
  const PNG_1PX = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
    "base64",
  );
  let workspaceA = "";
  let workspaceB = "";
  let outsideDir = "";
  beforeAll(async () => {
    workspaceA = join(root, "auto-scope", "project-a");
    workspaceB = join(root, "auto-scope", "project-b");
    outsideDir = join(root, "auto-scope", "outside");
    await mkdir(join(workspaceA, "shots"), { recursive: true });
    await mkdir(join(workspaceB, "shots"), { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(join(workspaceA, "shots", "inside.png"), PNG_1PX);
    await writeFile(join(workspaceB, "shots", "other-project.png"), PNG_1PX);
    await writeFile(join(outsideDir, "secret.png"), PNG_1PX);
    await writeFile(join(outsideDir, "secret.txt"), "secret\n");
    await symlink(join(outsideDir, "secret.png"), join(workspaceA, "shots", "escape.png"));
    await symlink(join(outsideDir, "secret.txt"), join(workspaceA, "escape.txt"));
  });

  it("reads an in-workspace image, and refuses sibling, cross-project, absolute outside, and symlink-escape images", async () => {
    const image = await revealHandler("file.image");
    const listProjects = vi.fn(async () => ({
      projects: [{ projectRootPath: workspaceA }, { projectRootPath: workspaceB }],
    }));
    const context = { paseo: { projects: { list: listProjects } } };

    const ok = await image({ cwd: workspaceA, path: "shots/inside.png" }, context) as Record<string, unknown>;
    expect(ok.error).toBeNull();
    expect(ok.dataUri).toMatch(/^data:image\/png;base64,/);

    // Missing in cwd but unique in sibling / another registered project: must NOT search outside cwd.
    const crossProject = await image({ cwd: workspaceA, path: "shots/other-project.png" }, context) as Record<string, unknown>;
    expect(crossProject.dataUri).toBeNull();
    expect(crossProject.error).toBeTruthy();
    expect(listProjects).not.toHaveBeenCalled();

    // Direct outside absolute path or ../ traversal: refused.
    const outside = await image({ cwd: workspaceA, path: join(outsideDir, "secret.png") }, context) as Record<string, unknown>;
    expect(outside.dataUri).toBeNull();
    expect(outside.error).toBeTruthy();

    const traversal = await image({ cwd: workspaceA, path: "../outside/secret.png" }, context) as Record<string, unknown>;
    expect(traversal.dataUri).toBeNull();
    expect(traversal.error).toBeTruthy();

    // Symlink inside workspace pointing outside workspace: refused after realpath.
    const escaped = await image({ cwd: workspaceA, path: "shots/escape.png" }, context) as Record<string, unknown>;
    expect(escaped.dataUri).toBeNull();
    expect(escaped.error).toBeTruthy();
  });

  it("reads a verified user upload across pages and refuses unrelated, altered or redirected files", async () => {
    const image = await revealHandler("file.image");
    const home = join(root, "uploads-home");
    const dir = join(home, "uploads", "upload_01234567-0123-4123-8123-0123456789ab");
    const path = join(dir, "a b.png");
    await mkdir(dir, { recursive: true });
    await writeFile(path, PNG_1PX);
    const text = "[图片 1]\nUploaded file: a b.png\nPath: " + path + "\nMIME: image/png\nSize: " + PNG_1PX.length + " bytes";
    let type = "user_message";
    const refetch = async ({ cursor }: { cursor?: unknown }) => cursor
      ? { entries: [{ item: { type, text } }], hasOlder: false }
      : { entries: [], hasNewer: true, hasOlder: true, startCursor: { epoch: "a", seq: 2 } };
    const context = { paseo: { agents: { ref: () => ({
      refresh: async () => ({ agent: { cwd: workspaceA } }), timeline: { refetch },
    }) } } };
    const read = (cwd = workspaceA) => image({ cwd, agentId: "a", path }, context);
    vi.stubEnv("PASEO_HOME", home);
    try {
      await expect(read()).resolves.toMatchObject({ dataUri: "data:image/png;base64," + PNG_1PX.toString("base64") });
      await expect(read(workspaceB)).resolves.toMatchObject({ dataUri: null });
      type = "assistant_message";
      await expect(read()).resolves.toMatchObject({ dataUri: null });
      type = "user_message";
      await writeFile(path, Buffer.alloc(PNG_1PX.length));
      await expect(read()).resolves.toMatchObject({ dataUri: null });
      await rm(path);
      await expect(read()).resolves.toMatchObject({ dataUri: null });
      await symlink(join(workspaceA, "shots", "inside.png"), path);
      await expect(read()).resolves.toMatchObject({ dataUri: null });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads a verified structured user_message image attachment and rejects mismatched metadata", async () => {
    const image = await revealHandler("file.image");
    const home = join(root, "structured-uploads-home");
    const dir = join(home, "uploads", "upload_15f5aede-a430-4940-9188-16489c8ff146");
    const path = join(dir, "image.png");
    await mkdir(dir, { recursive: true });
    await writeFile(path, PNG_1PX);
    let images: unknown = [{
      id: "upload_15f5aede-a430-4940-9188-16489c8ff146",
      fileName: "image.png",
      mimeType: "image/png",
      size: PNG_1PX.length,
      path,
    }];
    const refetch = async () => ({ entries: [{ item: { type: "user_message", text: "报错了", images } }], hasNewer: false, hasOlder: false });
    const context = { paseo: { agents: { ref: () => ({
      refresh: async () => ({ agent: { cwd: workspaceA } }), timeline: { refetch },
    }) } } };
    const read = (cwd = workspaceA) => image({ cwd, agentId: "a", path }, context);
    vi.stubEnv("PASEO_HOME", home);
    try {
      await expect(read()).resolves.toMatchObject({ dataUri: "data:image/png;base64," + PNG_1PX.toString("base64") });
      images = [{ id: "upload_15f5aede-a430-4940-9188-16489c8ff146", fileName: "image.png", mimeType: "image/png", size: PNG_1PX.length + 1, path }];
      await expect(read()).resolves.toMatchObject({ dataUri: null });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("imports only the chosen image and pins it to its agent and reply after replacement or removal", async () => {

    const image = await revealHandler("file.image");
    const context = { paseo: { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: workspaceA, provider: "test" } }) }) } } };
    const path = join(outsideDir, "chosen.png");
    const input = { cwd: workspaceA, agentId: "a", path, imageReplyAt: 101, imageBatch: [path] };
    const read = (changes = {}) => image({ ...input, ...changes }, context);
    await writeFile(path, PNG_1PX);
    vi.stubEnv("PASEO_HOME", join(root, "test-import"));
    try {
      const importPath = await realpath(path);
      await expect(read()).resolves.toMatchObject({ dataUri: null, importPath });
      await expect(read({ importPath: "other" })).resolves.toMatchObject({ dataUri: null });
      const uri = "data:image/png;base64," + PNG_1PX.toString("base64");
      await expect(read({ importPath })).resolves.toMatchObject({ dataUri: uri });
      await writeFile(path, Buffer.concat([PNG_1PX, Buffer.of(1)]));
      await expect(read({ imageReplyAt: 102 })).resolves.toMatchObject({ dataUri: null });
      await expect(read({ imageReplyAt: 102, importPath })).resolves.toMatchObject({ bytes: PNG_1PX.length + 1 });
      await rm(path);
      await expect(read()).resolves.toMatchObject({ dataUri: uri });
      await expect(read({ agentId: "b" })).resolves.toMatchObject({ dataUri: null });
      await expect(read({ path: join(outsideDir, "secret.png") })).resolves.toMatchObject({ dataUri: null });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("recovers only matching Codex ImageView outputs, in order, without reading outside files", async () => {
    const codex = join(root, "codex");
    const day = join(codex, "sessions", "2026", "10", "16");
    await mkdir(day, { recursive: true });
    const rollout = join(day, "rollout-test-thread.jsonl");
    const first = join(tmpdir(), "acme-moved.png");
    const second = join(outsideDir, "secret.png");
    const viewed = (path: string) => ({ type: "event_msg", payload: {
      type: "item_completed", thread_id: "thread", item: { type: "ImageView", path: pathToFileURL(path).href },
    } });
    const call = { type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "one" } };
    const uri = "data:image/png;base64," + PNG_1PX.toString("base64");
    const other = "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(1)]).toString("base64");
    const result = (id: string, ...images: string[]) => ({ type: "response_item", payload: {
      type: "custom_tool_call_output", call_id: id, output: [
        { type: "input_text", text: "Output:" }, ...images.map(image_url => ({ type: "input_image", image_url })),
      ],
    } });
    const write = (...rows: unknown[]) => writeFile(rollout, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    const agent = { provider: "codex", cwd: workspaceA, createdAt: "2026-10-16T12:00:00Z", persistence: { sessionId: "thread" } };
    const refetch = vi.fn();
    const context = { paseo: { agents: { ref: (id: string) => ({
      refresh: async () => ({ agent: id === "a" ? agent : null }), timeline: { refetch },
    }) } } };
    vi.stubEnv("CODEX_HOME", codex);
    try {
      const image = await revealHandler("file.image");
      const read = (path: string, agentId = "a", cwd = workspaceA) => image({ cwd, path, agentId }, context);
      const denied = { dataUri: null, error: "Image is outside the workspace" };
      await write(call, viewed(first), viewed(second), { type: "token_usage_record" }, result("one", uri, other));
      await expect(read(first)).resolves.toMatchObject({ dataUri: uri, width: 1, height: 1, bytes: PNG_1PX.length, error: null });
      await expect(read(second)).resolves.toMatchObject({ dataUri: other, error: null });
      const fromAccount = (path: string) => readCodexImage({ ...agent, provider: "work" }, first, "image/png", 4096, undefined, undefined, undefined, {
        providers: async () => ({ work: { extends: "codex", instanceSettings: { codexHome: { mode: "custom", path } } } }),
      });
      await expect(fromAccount(codex)).resolves.toEqual(PNG_1PX);
      await expect(fromAccount("")).resolves.toBeNull();
      await expect(readCodexImage(agent, first, "image/png", 4096, undefined, undefined, undefined, {
        providers: async () => { throw new Error("offline"); },
      })).resolves.toBeNull();
      await expect(fromAccount(join(codex, "another"))).resolves.toBeNull();
      await expect(read(first, "b")).resolves.toMatchObject(denied);
      await expect(read(first, "a", workspaceB)).resolves.toMatchObject(denied);
      await expect(read(join(tmpdir(), "acme-other.png"))).resolves.toMatchObject(denied);
      const spaced = join(outsideDir, "moved shot.png");
      await write(call, viewed(spaced), result("one", uri));
      await expect(read(spaced)).resolves.toMatchObject({ dataUri: uri, error: null });
      await write(call, viewed(first), result("two", uri));
      await expect(read(first)).resolves.toMatchObject(denied);
      await write(call, viewed(first), viewed(second), result("one", uri));
      await expect(read(first)).resolves.toMatchObject(denied);
      await write(call, viewed(first), result("one", uri), call, viewed(first), result("one", other));
      await expect(read(first)).resolves.toMatchObject(denied);
      const batch = (imageBatch: string[], imageReplyAt?: number) => image({ cwd: workspaceA, path: first, agentId: "a", imageBatch, imageReplyAt }, context);
      await write(call, viewed(first), viewed(second), result("one", uri, other),
        { ...call, payload: { ...call.payload, call_id: "two" } }, viewed(second), viewed(first), result("two", uri, other));
      await expect(batch([first, second])).resolves.toMatchObject({ dataUri: uri, error: null });
      await expect(batch([second, first])).resolves.toMatchObject({ dataUri: other, error: null });
      await expect(batch([first])).resolves.toMatchObject(denied);
      await expect(read(first)).resolves.toMatchObject(denied);
      await write(call, viewed(first), result("one", uri), call, viewed(first), result("one", uri));
      await expect(batch([first])).resolves.toMatchObject({ dataUri: uri, error: null });
      await write(call, viewed(first), result("one", uri), call, viewed(first), result("one", other));
      await expect(batch([first])).resolves.toMatchObject(denied);
      const at = Date.parse("2026-10-16T12:01:00Z");
      const preview = (ms: number) => ({ ...viewed(first), timestamp: new Date(at + ms).toISOString() });
      const next = { ...call, payload: { ...call.payload, call_id: "two" } };
      await write(call, preview(0), result("one", uri), next, preview(13000), result("two", other));
      await expect(batch([first], at + 14)).resolves.toMatchObject({ dataUri: uri, error: null });
      await expect(batch([first], at + 13012)).resolves.toMatchObject({ dataUri: other, error: null });
      await expect(batch([first], at + 5000)).resolves.toMatchObject(denied);
      await expect(batch([first, second], at + 14)).resolves.toMatchObject(denied);
      await expect(batch([first])).resolves.toMatchObject(denied);
      await write(call, preview(0), result("one", uri), next, preview(100), result("two", other));
      await expect(batch([first], at + 110)).resolves.toMatchObject(denied);
      // Paseo emits one assistant message per view, even inside a single exec.
      await write(call, preview(0), result("one", other), next, preview(5000), preview(5120), result("two", uri, other));
      await expect(batch([first], at + 10)).resolves.toMatchObject({ dataUri: other, error: null });
      await expect(batch([first])).resolves.toMatchObject(denied);
      expect(refetch).not.toHaveBeenCalled();
      const reply = (ms: number) => ({
        timestamp: new Date(at + ms).toISOString(),
        item: { type: "assistant_message", text: "\n\n![Image](" + pathToFileURL(first).href + ")\n\n" },
      });
      const cursor = { epoch: "one", seq: 10 };
      refetch.mockResolvedValueOnce({ entries: [reply(5125)], hasOlder: true, startCursor: cursor })
        .mockResolvedValueOnce({ entries: [reply(10), reply(5076)], hasOlder: false });
      await expect(batch([first], at + 5076)).resolves.toMatchObject({ dataUri: uri, error: null });
      expect(refetch).toHaveBeenLastCalledWith(expect.objectContaining({ direction: "before", cursor }));
      refetch.mockResolvedValue({ entries: [reply(5076), reply(5125)], hasOlder: false });
      await expect(batch([first], at + 5125)).resolves.toMatchObject({ dataUri: other, error: null });
      await expect(batch([first], at + 5130)).resolves.toMatchObject(denied);
      refetch.mockResolvedValue({ entries: [reply(5076)], hasOlder: false });
      await expect(batch([first], at + 5076)).resolves.toMatchObject(denied);
      refetch.mockResolvedValue({ entries: [reply(5076), reply(5076)], hasOlder: false });
      await expect(batch([first], at + 5076)).resolves.toMatchObject(denied);
      // Appending an unrelated token record mid-read triggers one bounded retry and still succeeds.
      refetch.mockReset()
        .mockImplementationOnce(async () => {
          await appendFile(rollout, JSON.stringify({ type: "token_usage_record" }) + "\n");
          return { entries: [reply(5076), reply(5125)], hasOlder: false };
        })
        .mockResolvedValueOnce({ entries: [reply(5076), reply(5125)], hasOlder: false });
      await expect(batch([first], at + 5076)).resolves.toMatchObject({ dataUri: uri, error: null });
      expect(refetch).toHaveBeenCalledTimes(2);
      // Continuous mutations across both attempts stay fail-closed after the single bounded retry.
      refetch.mockReset().mockImplementation(async () => {
        await appendFile(rollout, JSON.stringify({ type: "token_usage_record" }) + "\n");
        return { entries: [reply(5076), reply(5125)], hasOlder: false };
      });
      await expect(batch([first], at + 5076)).resolves.toMatchObject(denied);
      expect(refetch).toHaveBeenCalledTimes(2);
      // A conflicting call appended mid-read is detected on retry and denied.
      const conflicting = { ...call, payload: { ...call.payload, call_id: "three" } };
      refetch.mockReset()
        .mockImplementationOnce(async () => {
          await appendFile(rollout, [conflicting, preview(5070), result("three", other)].map(row => JSON.stringify(row)).join("\n") + "\n");
          return { entries: [reply(5076), reply(5125)], hasOlder: false };
        })
        .mockResolvedValueOnce({ entries: [reply(5076), reply(5125)], hasOlder: false });
      await expect(batch([first], at + 5076)).resolves.toMatchObject(denied);
      expect(refetch).toHaveBeenCalledTimes(2);
      // A first scan returning null due to an in-flight write retries once and succeeds once flushed.
      const partialView = JSON.stringify(viewed(second));
      const splitAt = partialView.indexOf('"ImageView"') + '"ImageView"'.length;
      await writeFile(
        rollout,
        [call, viewed(first), result("one", uri), next].map(row => JSON.stringify(row)).join("\n") + "\n" + partialView.slice(0, splitAt),
      );
      const scanProbe = await open(rollout, "r");
      const scanProto = Object.getPrototypeOf(scanProbe);
      const origCreateReadStream = scanProto.createReadStream;
      await scanProbe.close();
      const retryScanSpy = vi.spyOn(scanProto, "createReadStream").mockImplementationOnce(function (this: unknown, ...args: unknown[]) {
        const stream = origCreateReadStream.apply(this, args);
        return {
          async *[Symbol.asyncIterator]() {
            for await (const chunk of stream) yield chunk;
            await appendFile(rollout, partialView.slice(splitAt) + "\n" + JSON.stringify(result("two", other)) + "\n");
          },
        };
      });
      try {
        await expect(read(first)).resolves.toMatchObject({ dataUri: uri, error: null });
        expect(retryScanSpy).toHaveBeenCalledTimes(2);
      } finally {
        retryScanSpy.mockRestore();
      }
      await write(call, viewed(first), result("one", uri));
      const archive = join(codex, "archived_sessions");
      await mkdir(archive);
      await rename(rollout, join(archive, "rollout-test-thread.jsonl"));
      await expect(batch([first])).resolves.toMatchObject({ dataUri: uri, error: null });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("shares one in-flight scan across concurrent Codex reads, serves warm hits without rescanning, and handles long, reordered, and unterminated lines", async () => {
    const codex = join(root, "codex-concurrent");
    const day = join(codex, "sessions", "2026", "10", "17");
    await mkdir(day, { recursive: true });
    const sessionId = "thread-concurrent";
    const rollout = join(day, `rollout-${sessionId}.jsonl`);
    const agent = { provider: "codex", cwd: workspaceA, createdAt: "2026-10-17T12:00:00Z", persistence: { sessionId } };
    const context = { paseo: { agents: { ref: () => ({ refresh: async () => ({ agent }) }) } } };
    const viewed = (path: string) => ({
      payload: { item: { path: pathToFileURL(path).href, type: "ImageView" }, thread_id: sessionId, type: "item_completed" },
      type: "event_msg",
    });
    const execCall = (id: string, pad = "") => ({
      payload: { input: pad, call_id: id, name: "exec", type: "custom_tool_call" },
      type: "response_item",
    });
    const output = (id: string, imageUrl: string, pad = "") => ({
      payload: {
        output: [{ type: "input_text", text: pad }, { image_url: imageUrl, type: "input_image" }],
        call_id: id,
        type: "custom_tool_call_output",
      },
      type: "response_item",
    });

    const filler = "A".repeat(180_000);
    const lines: string[] = [];
    // Unrelated large ImageView outputs before the requested paths.
    for (let i = 0; i < 6; i++) {
      const ignored = join(tmpdir(), `codex-ignored-${i}.png`);
      const ignoredUri = "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(100 + i)]).toString("base64");
      lines.push(JSON.stringify(execCall(`ign-${i}`, filler)));
      lines.push(JSON.stringify(viewed(ignored)));
      lines.push(JSON.stringify(output(`ign-${i}`, ignoredUri, filler + filler)));
    }
    const targets = Array.from({ length: 10 }, (_, i) => ({
      path: join(tmpdir(), `codex-concurrent-${i}.png`),
      uri: "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(i + 1)]).toString("base64"),
    }));
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i]!;
      lines.push(JSON.stringify(execCall(`c-${i}`, i % 2 === 0 ? filler : "")));
      lines.push(JSON.stringify(viewed(target.path)));
      // Mix short and >4KiB outputs; place payload/output before type fields.
      lines.push(JSON.stringify(output(`c-${i}`, target.uri, i % 2 === 0 ? filler : "ok")));
    }
    // Deliberately omit trailing newline on the final line.
    await writeFile(rollout, lines.join("\n"));

    const handle = await open(rollout, "r");
    const scans = vi.spyOn(Object.getPrototypeOf(handle), "createReadStream");
    await handle.close();
    vi.stubEnv("CODEX_HOME", codex);
    try {
      const image = await revealHandler("file.image");
      const read = (path: string) => image({ cwd: workspaceA, path, agentId: "a" }, context);

      const results = await Promise.all(targets.map(t => read(t.path)));
      for (let i = 0; i < targets.length; i++) {
        expect(results[i]).toMatchObject({ dataUri: targets[i]!.uri, error: null });
      }
      expect(scans).toHaveBeenCalledTimes(1);

      // Warm reads (first, last unterminated line, and missing path) must not rescan.
      await expect(read(targets[0]!.path)).resolves.toMatchObject({ dataUri: targets[0]!.uri, error: null });
      await expect(read(targets[9]!.path)).resolves.toMatchObject({ dataUri: targets[9]!.uri, error: null });
      await expect(read(join(tmpdir(), "codex-missing.png"))).resolves.toMatchObject({
        dataUri: null, error: "Image is outside the workspace",
      });
      expect(scans).toHaveBeenCalledTimes(1);

      // A truncated in-flight output line at EOF fails closed without caching.
      await appendFile(rollout, "\n" + JSON.stringify(execCall("c-inflight")) + "\n" +
        JSON.stringify(viewed(targets[0]!.path)) + "\n" +
        `{"type":"response_item","payload":{"type":"custom_tool_call_output","output":"${filler}`);
      await expect(read(targets[0]!.path)).resolves.toMatchObject({
        dataUri: null, error: "Image is outside the workspace",
      });
    } finally {
      scans.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("shares one in-flight read and JSON parse for concurrent reads of a multi-image exec output, releases on completion, and validates each query independently", async () => {
    const codex = join(root, "codex-shared-output");
    const day = join(codex, "sessions", "2026", "10", "19");
    await mkdir(day, { recursive: true });
    const sessionId = "thread-shared-output";
    const rollout = join(day, `rollout-${sessionId}.jsonl`);
    const agent = { provider: "codex", cwd: workspaceA, createdAt: "2026-10-19T12:00:00Z", persistence: { sessionId } };
    const context = { paseo: { agents: { ref: () => ({ refresh: async () => ({ agent }) }) } } };
    const viewed = (path: string) => ({
      type: "event_msg",
      payload: { type: "item_completed", thread_id: sessionId, item: { type: "ImageView", path: pathToFileURL(path).href } },
    });
    const execCall = { type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "gallery-10" } };
    const targets = Array.from({ length: 10 }, (_, i) => ({
      path: join(tmpdir(), `codex-gallery-${i}.png`),
      uri: "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(i + 10)]).toString("base64"),
    }));
    const wrongMimePath = join(tmpdir(), "codex-gallery-wrong-mime.jpg");
    const wrongMimeUri = "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(99)]).toString("base64");
    const hugePath = join(tmpdir(), "codex-gallery-huge.png");
    const hugeUri = "data:image/png;base64," + "A".repeat(4 * 1024 * 1024 + 4);
    const outputRow = {
      type: "response_item",
      payload: {
        type: "custom_tool_call_output",
        call_id: "gallery-10",
        output: [
          { type: "input_text", text: "10 images" },
          ...targets.map(t => ({ type: "input_image", image_url: t.uri })),
          { type: "input_image", image_url: wrongMimeUri },
          { type: "input_image", image_url: hugeUri },
        ],
      },
    };
    const rows = [
      execCall,
      ...targets.map(t => viewed(t.path)),
      viewed(wrongMimePath),
      viewed(hugePath),
      outputRow,
    ];
    await writeFile(rollout, rows.map(r => JSON.stringify(r)).join("\n") + "\n");

    const probe = await open(rollout, "r");
    const proto = Object.getPrototypeOf(probe);
    await probe.close();
    vi.stubEnv("CODEX_HOME", codex);
    try {
      const image = await revealHandler("file.image");
      const read = (path: string) => image({ cwd: workspaceA, path, agentId: "a" }, context);

      // Warm the index with a miss so only the output-row read/parse path is exercised below.
      await expect(read(join(tmpdir(), "codex-gallery-miss.png"))).resolves.toMatchObject({
        dataUri: null, error: "Image is outside the workspace",
      });

      const origStat = proto.stat;
      const origRead = proto.read;
      const totalConcurrent = targets.length + 2;
      let initialStats = 0;
      let resolveAllStated!: () => void;
      const allStated = new Promise<void>(resolve => { resolveAllStated = resolve; });
      let resolveReadStarted!: () => void;
      const readStarted = new Promise<void>(resolve => { resolveReadStarted = resolve; });
      let releaseRead!: () => void;
      const readGate = new Promise<void>(resolve => { releaseRead = resolve; });
      let gatedFirstRead = false;

      const statSpy = vi.spyOn(proto, "stat").mockImplementation(async function (this: unknown, ...args: unknown[]) {
        const result = await origStat.apply(this, args);
        if (++initialStats === totalConcurrent) resolveAllStated();
        return result;
      });
      const readSpy = vi.spyOn(proto, "read").mockImplementation(async function (this: unknown, ...args: unknown[]) {
        if (!gatedFirstRead) {
          gatedFirstRead = true;
          resolveReadStarted();
          await readGate;
        }
        return origRead.apply(this, args);
      });
      const parseSpy = vi.spyOn(JSON, "parse");

      try {
        const pending = Promise.all([
          ...targets.map(t => read(t.path)),
          read(wrongMimePath),
          read(hugePath),
        ]);

        // Wait deterministically until all concurrent requests have stated the file and
        // the leader has registered the in-flight output read, then flush microtasks so
        // every follower joins before the first read completes.
        await Promise.all([allStated, readStarted]);
        await new Promise<void>(resolve => setImmediate(resolve));
        releaseRead();

        const results = await pending;
        for (let i = 0; i < targets.length; i++) {
          expect(results[i]).toMatchObject({ dataUri: targets[i]!.uri, error: null });
        }
        expect(results[targets.length]).toMatchObject({ dataUri: null, error: "Image is outside the workspace" });
        expect(results[targets.length + 1]).toMatchObject({ dataUri: null, error: "Too large to preview" });

        const sliceStarts = () => readSpy.mock.calls.filter(args => args[1] === 0).length;
        const outputParses = () => parseSpy.mock.calls.filter(args => typeof args[0] === "string" && args[0].includes('"custom_tool_call_output"')).length;
        expect(sliceStarts()).toBe(1);
        expect(outputParses()).toBe(1);

        // Once settled, the in-flight entry is released (no image/output caching): a subsequent read reads and parses again.
        await expect(read(targets[0]!.path)).resolves.toMatchObject({ dataUri: targets[0]!.uri, error: null });
        expect(sliceStarts()).toBe(2);
        expect(outputParses()).toBe(2);
      } finally {
        statSpy.mockRestore();
        readSpy.mockRestore();
        parseSpy.mockRestore();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rebuilds the Codex image index on in-place overwrite, head/tail-preserving rewrite, and appended conflicts", async () => {
    const codex = join(root, "codex-mutate");
    const day = join(codex, "sessions", "2026", "10", "18");
    await mkdir(day, { recursive: true });
    const sessionId = "thread-mutate";
    const rollout = join(day, `rollout-${sessionId}.jsonl`);
    const first = join(tmpdir(), "codex-mut-first.png");
    const firstAlt = join(tmpdir(), "codex-mut-other.png");
    const second = join(tmpdir(), "codex-mut-second.png");
    const third = join(tmpdir(), "codex-mut-third.png");
    const agent = { provider: "codex", cwd: workspaceA, createdAt: "2026-10-18T12:00:00Z", persistence: { sessionId } };
    const context = { paseo: { agents: { ref: () => ({ refresh: async () => ({ agent }) }) } } };
    const uriA = "data:image/png;base64," + PNG_1PX.toString("base64");
    const uriB = "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(1)]).toString("base64");
    const uriC = "data:image/png;base64," + Buffer.concat([PNG_1PX, Buffer.of(2)]).toString("base64");
    const callRow = (id: string) => ({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: id } });
    const viewRow = (path: string, tid = sessionId) => ({
      type: "event_msg",
      payload: { type: "item_completed", thread_id: tid, item: { type: "ImageView", path: pathToFileURL(path).href } },
    });
    const outRow = (id: string, imageUrl: string) => ({
      type: "response_item",
      payload: { type: "custom_tool_call_output", call_id: id, output: [{ type: "input_image", image_url: imageUrl }] },
    });
    const head = { type: "session_meta", payload: { pad: "H".repeat(6000) } };
    const tail = { type: "token_usage_record", payload: { pad: "T".repeat(6000) } };
    const write = (...rows: unknown[]) => writeFile(rollout, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    const denied = { dataUri: null, error: "Image is outside the workspace" };

    vi.stubEnv("CODEX_HOME", codex);
    try {
      const image = await revealHandler("file.image");
      const read = (path: string) => image({ cwd: workspaceA, path, agentId: "a" }, context);

      // Initial write + warm cache.
      await write(head, callRow("1"), viewRow(first), outRow("1", uriA), tail);
      const initialSize = (await stat(rollout)).size;
      await expect(read(first)).resolves.toMatchObject({ dataUri: uriA, error: null });

      // Same-size in-place overwrite with an equal-length replacement path must invalidate
      // and rebuild the index (rejecting the old path and serving the new one).
      await write(head, callRow("1"), viewRow(firstAlt), outRow("1", uriB), tail);
      expect((await stat(rollout)).size).toBe(initialSize);
      await expect(read(first)).resolves.toMatchObject(denied);
      await expect(read(firstAlt)).resolves.toMatchObject({ dataUri: uriB, error: null });

      // Larger-size rewrite with identical head & tail bytes must rebuild (not assume append-only).
      await write(
        head,
        callRow("1"), viewRow(first), outRow("1", uriA),
        callRow("2"), viewRow(second), outRow("2", uriC),
        tail,
      );
      await expect(read(first)).resolves.toMatchObject({ dataUri: uriA, error: null });
      await expect(read(second)).resolves.toMatchObject({ dataUri: uriC, error: null });

      // Appending a new non-conflicting call exposes the new path while keeping earlier ones valid.
      await appendFile(rollout, [callRow("3"), viewRow(third), outRow("3", uriB)].map(r => JSON.stringify(r)).join("\n") + "\n");
      await expect(read(third)).resolves.toMatchObject({ dataUri: uriB, error: null });
      await expect(read(first)).resolves.toMatchObject({ dataUri: uriA, error: null });

      // Appending a conflicting output for an already-cached path must invalidate and deny it.
      await appendFile(rollout, [callRow("4"), viewRow(first), outRow("4", uriB)].map(r => JSON.stringify(r)).join("\n") + "\n");
      await expect(read(first)).resolves.toMatchObject(denied);
      await expect(read(third)).resolves.toMatchObject({ dataUri: uriB, error: null });

      // Preserve unclosed call, foreign thread_id, and oversize error behavior.
      await write(callRow("1"), viewRow(first), outRow("1", uriA), callRow("2"), viewRow(first));
      await expect(read(first)).resolves.toMatchObject(denied);
      await write(callRow("1"), viewRow(first, "other-thread"), outRow("1", uriA));
      await expect(read(first)).resolves.toMatchObject(denied);
      const hugeUri = "data:image/png;base64," + "A".repeat(4 * 1024 * 1024 + 4);
      await write(callRow("1"), viewRow(first), outRow("1", hugeUri));
      await expect(read(first)).resolves.toMatchObject({ dataUri: null, error: "Too large to preview" });
    } finally {
      vi.unstubAllEnvs();
    }
  });


  it("allows Paseo materialized provider images in PASEO_HOME/paseo-attachments and legacy tmpdir, while refusing symlinks or arbitrary files there", async () => {
    const image = await revealHandler("file.image");
    const prevPaseoHome = process.env.PASEO_HOME;
    const fakePaseoHome = join(root, "fake-paseo-home");
    const attachmentsDir = join(fakePaseoHome, "paseo-attachments");
    const legacyDir = await mkdtemp(join(tmpdir(), "paseo-attachments-"));
    const hashA = "a".repeat(64);
    const hashB = "b".repeat(64);
    const hashC = "c".repeat(64);
    try {
      await mkdir(attachmentsDir, { recursive: true });
      const persisted = join(attachmentsDir, `${hashA}.png`);
      const legacy = join(legacyDir, `${hashB}.png`);
      const nonHash = join(attachmentsDir, "not-a-hash.png");
      const escapedLink = join(attachmentsDir, `${hashC}.png`);
      await writeFile(persisted, PNG_1PX);
      await writeFile(legacy, PNG_1PX);
      await writeFile(nonHash, PNG_1PX);
      await symlink(join(outsideDir, "secret.png"), escapedLink);
      process.env.PASEO_HOME = fakePaseoHome;

      const okPersisted = await image({ cwd: workspaceA, path: persisted }) as Record<string, unknown>;
      expect(okPersisted.error).toBeNull();
      expect(okPersisted.dataUri).toMatch(/^data:image\/png;base64,/);

      const okLegacy = await image({ cwd: workspaceA, path: legacy }) as Record<string, unknown>;
      expect(okLegacy.error).toBeNull();
      expect(okLegacy.dataUri).toMatch(/^data:image\/png;base64,/);

      const rejectedName = await image({ cwd: workspaceA, path: nonHash }) as Record<string, unknown>;
      expect(rejectedName.dataUri).toBeNull();
      expect(rejectedName.error).toBe("Image is outside the workspace");

      const rejectedSymlink = await image({ cwd: workspaceA, path: escapedLink }) as Record<string, unknown>;
      expect(rejectedSymlink.dataUri).toBeNull();
      expect(rejectedSymlink.error).toBe("Image is outside the workspace");
    } finally {
      if (prevPaseoHome === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = prevPaseoHome;
      await rm(legacyDir, { recursive: true, force: true });
    }
  });

  it("checks both the requested and real file paths for a workspace line jump without losing the preview", async () => {
    const read = await revealHandler("file.text");
    const workspaceDirectory = workspaceA;
    const inside = join(workspaceA, "notes.txt");
    const alias = join(workspaceA, "alias.txt");
    await writeFile(inside, "local\n");
    await symlink(inside, alias);
    for (const path of [inside, alias]) {
      await expect(read({ cwd: join(workspaceA, "shots"), path, workspaceDirectory })).resolves.toMatchObject({
        path, text: "local\n", inWorkspace: true, error: null,
      });
    }
    for (const path of [join(workspaceA, "escape.txt"), join(outsideDir, "secret.txt")]) {
      await expect(read({ cwd: workspaceA, path, workspaceDirectory })).resolves.toMatchObject({
        path, text: "secret\n", inWorkspace: false, error: null,
      });
    }
  });

  it("resolves a unique bare filename or nested suffix inside the workspace and refuses ambiguous or ignored matches", async () => {
    const read = await revealHandler("file.text");
    const ws = await mkdtemp(join(tmpdir(), "bp-ws-suffix-"));
    try {
      const nested = join(ws, "client", "components", "markdown", "blocks.ts");
      const dupA = join(ws, "packages", "a", "dup.ts");
      const dupB = join(ws, "packages", "b", "dup.ts");
      const ignored = join(ws, "node_modules", "pkg", "only-in-deps.ts");
      const hidden = join(ws, ".hidden-dir", "secret-config.ts");
      const worktreeDup = join(ws, ".worktrees", "other", "client", "components", "markdown", "blocks.ts");
      await mkdir(join(ws, "client", "components", "markdown"), { recursive: true });
      await mkdir(join(ws, "packages", "a"), { recursive: true });
      await mkdir(join(ws, "packages", "b"), { recursive: true });
      await mkdir(join(ws, "node_modules", "pkg"), { recursive: true });
      await mkdir(join(ws, ".hidden-dir"), { recursive: true });
      await mkdir(join(ws, ".worktrees", "other", "client", "components", "markdown"), { recursive: true });
      await writeFile(nested, "export const blocks = 1;\n");
      await writeFile(worktreeDup, "export const blocks = 2;\n");
      await writeFile(dupA, "export const a = 1;\n");
      await writeFile(dupB, "export const b = 2;\n");
      await writeFile(ignored, "export const dep = 1;\n");
      await writeFile(hidden, "export const hidden = 1;\n");

      // Bare filename finds the unique match while skipping .worktrees copies.
      await expect(read({ cwd: ws, path: join(ws, "blocks.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        path: nested, text: "export const blocks = 1;\n", inWorkspace: true, error: null,
      });
      // Partial suffix narrows a unique match too.
      await expect(read({ cwd: ws, path: join(ws, "markdown", "blocks.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        path: nested, text: "export const blocks = 1;\n", inWorkspace: true, error: null,
      });
      // Ambiguous bare filename refuses to guess and reports ambiguous; adding parent directory disambiguates.
      await expect(read({ cwd: ws, path: join(ws, "dup.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        errorKind: "ambiguous",
      });
      await expect(read({ cwd: ws, path: join(ws, "b", "dup.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        path: dupB, text: "export const b = 2;\n", inWorkspace: true, error: null,
      });
      // Ignored dependency and hidden directories stay excluded unless hidden segment is named.
      await expect(read({ cwd: ws, path: join(ws, "only-in-deps.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        errorKind: "missing",
      });
      await expect(read({ cwd: ws, path: join(ws, "secret-config.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        errorKind: "missing",
      });
      await expect(read({ cwd: ws, path: join(ws, ".hidden-dir", "secret-config.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        path: hidden, text: "export const hidden = 1;\n", inWorkspace: true, error: null,
      });
      // Nested build/ source directory is NOT skipped (only depth-0 build output is skipped).
      const nestedBuild = join(ws, "scripts", "build", "helper.ts");
      await mkdir(join(ws, "scripts", "build"), { recursive: true });
      await writeFile(nestedBuild, "export const helper = 1;\n");
      await expect(read({ cwd: ws, path: join(ws, "helper.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        path: nestedBuild, text: "export const helper = 1;\n", inWorkspace: true, error: null,
      });
      // Top-level build/ is skipped for bare names, but explicit build/ suffix still resolves.
      const topBuild = join(ws, "build", "bundle-info.ts");
      await mkdir(join(ws, "build"), { recursive: true });
      await writeFile(topBuild, "export const built = 1;\n");
      await expect(read({ cwd: ws, path: join(ws, "bundle-info.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        errorKind: "missing",
      });
      await expect(read({ cwd: ws, path: join(ws, "build", "bundle-info.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        path: topBuild, text: "export const built = 1;\n", inWorkspace: true, error: null,
      });
      // When directory cap or depth cap truncates the walk before exhausting the workspace, refuse to guess.
      await expect(findInWorkspace(join(ws, "blocks.ts"), ws, root, ws, { maxDirs: 2 })).resolves.toEqual({ kind: "none" });
      await expect(findInWorkspace(join(ws, "helper.ts"), ws, root, ws, { maxDepth: 2 })).resolves.toEqual({ kind: "none" });
      // Symlinked file pointing outside workspace is ignored by recursive suffix search.
      const outsideLink = join(ws, "client", "outside-link.ts");
      await symlink(join(outsideDir, "secret.txt"), outsideLink);
      await expect(read({ cwd: ws, path: join(ws, "outside-link.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        errorKind: "missing",
      });
      // Without workspaceDirectory, recursive workspace search does not run.
      await expect(read({ cwd: ws, path: join(ws, "blocks.ts") })).resolves.toMatchObject({
        errorKind: "missing",
      });
      // skipContentInWorkspace skips reading text body (even for >2 MiB files) when inside workspace.
      const largeLog = join(ws, "client", "big.log");
      await writeFile(largeLog, "x".repeat(2 * 1024 * 1024 + 16));
      await expect(read({ cwd: ws, path: largeLog, workspaceDirectory: ws, skipContentInWorkspace: true })).resolves.toMatchObject({
        path: largeLog, inWorkspace: true, text: null, error: null,
      });
      // Missing path outside cwd does not trigger workspace search.
      await expect(read({ cwd: ws, path: join(tmpdir(), "blocks.ts"), workspaceDirectory: ws })).resolves.toMatchObject({
        errorKind: "missing",
      });
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  it("finds tracked files in a multi-repo workspace beyond the walk's caps", async () => {
    const { execFileSync } = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const ws = await realpath(await mkdtemp(join(tmpdir(), "bp-ws-repos-")));
    const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
    try {
      const deep = join(ws, "server", "src", "main", "java", "com", "acme", "job", "ShippingTask.java");
      const grouped = join(ws, "group", "client", "lib", "Widget.kt");
      const dupA = join(ws, "server", "src", "Config.java");
      const dupB = join(ws, "group", "client", "Config.java");
      const deleted = join(ws, "server", "src", "Gone.java");
      const untracked = join(ws, "server", "notes", "Untracked.java");
      const worktreeCopy = join(ws, "server", ".worktrees", "hotfix", "ShippingTask.java");
      for (const file of [deep, grouped, dupA, dupB, deleted, untracked, worktreeCopy]) {
        await mkdir(join(file, ".."), { recursive: true });
        await writeFile(file, "class X {}\n");
      }
      git(join(ws, "server"), "init", "-q");
      git(join(ws, "server"), "add", "src");
      // A stuck fsmonitor (as on a machine with core.fsmonitor=true) must not hold the lookup.
      const stuckMonitor = join(ws, "stuck-fsmonitor.sh");
      await writeFile(stuckMonitor, "#!/bin/sh\nsleep 10\n");
      await chmod(stuckMonitor, 0o755);
      git(join(ws, "server"), "config", "core.fsmonitor", stuckMonitor);
      git(join(ws, "group", "client"), "init", "-q");
      git(join(ws, "group", "client"), "add", ".");
      await rm(deleted);
      const tight = { maxDirs: 1 };
      const started = Date.now();
      // Repositories below the workspace answer from their index, so the walk's caps do not apply.
      await expect(findInWorkspace(join(ws, "ShippingTask.java"), ws, "/nonexistent-home", ws, tight)).resolves.toEqual({ kind: "found", path: deep });
      await expect(findInWorkspace(join(ws, "Widget.kt"), ws, "/nonexistent-home", ws, tight)).resolves.toEqual({ kind: "found", path: grouped });
      await expect(findInWorkspace(join(ws, "job", "ShippingTask.java"), ws, "/nonexistent-home", ws, tight)).resolves.toEqual({ kind: "found", path: deep });
      expect(Date.now() - started).toBeLessThan(2_000);
      // The walk alone gives up on the same workspace.
      await expect(findInWorkspace(join(ws, "ShippingTask.java"), ws, "/nonexistent-home", ws, { ...tight, git: false })).resolves.toEqual({ kind: "none" });
      // The same name tracked in two repositories is a guess, not a match.
      await expect(findInWorkspace(join(ws, "Config.java"), ws, "/nonexistent-home", ws, tight)).resolves.toEqual({ kind: "ambiguous" });
      await expect(findInWorkspace(join(ws, "client", "Config.java"), ws, "/nonexistent-home", ws, tight)).resolves.toEqual({ kind: "found", path: dupB });
      // A tracked file deleted from the working tree is not a match.
      await expect(findInWorkspace(join(ws, "Gone.java"), ws, "/nonexistent-home", ws)).resolves.toEqual({ kind: "none" });
      // Untracked files still come from the walk.
      await expect(findInWorkspace(join(ws, "Untracked.java"), ws, "/nonexistent-home", ws)).resolves.toEqual({ kind: "found", path: untracked });
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  it("handles file.pdf for both workspace locate and outside-workspace base64 preview", async () => {
    const readPdf = await revealHandler("file.pdf");
    const ws = await mkdtemp(join(tmpdir(), "bp-pdf-"));
    try {
      const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
      const inWs = join(ws, "docs", "spec.pdf");
      const outsidePdf = join(outsideDir, "report.pdf");
      await mkdir(join(ws, "docs"), { recursive: true });
      await writeFile(inWs, pdfBytes);
      await writeFile(outsidePdf, pdfBytes);

      // Inside workspace with skipContentInWorkspace returns path + inWorkspace without base64.
      await expect(readPdf({ cwd: ws, path: join(ws, "spec.pdf"), workspaceDirectory: ws, skipContentInWorkspace: true })).resolves.toMatchObject({
        path: inWs, inWorkspace: true, base64: null, error: null,
      });
      // metadataOnly skips reading base64 even outside workspace (used on clients without DocumentFrame).
      await expect(readPdf({ cwd: ws, path: outsidePdf, workspaceDirectory: ws, metadataOnly: true })).resolves.toMatchObject({
        path: outsidePdf, inWorkspace: false, base64: null, error: null,
      });
      // Outside workspace returns base64 payload for DocumentFrame preview.
      await expect(readPdf({ cwd: ws, path: outsidePdf, workspaceDirectory: ws, skipContentInWorkspace: true })).resolves.toMatchObject({
        path: outsidePdf, inWorkspace: false, base64: pdfBytes.toString("base64"), error: null,
      });
      // Refuses non-PDF extension in both full read and metadataOnly modes.
      await expect(readPdf({ cwd: ws, path: join(outsideDir, "secret.txt") })).resolves.toMatchObject({
        errorKind: "unsupported",
      });
      await expect(readPdf({ cwd: ws, path: join(outsideDir, "secret.txt"), metadataOnly: true })).resolves.toMatchObject({
        errorKind: "unsupported",
      });
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  it("locates workspace-only files without reading their contents or following links out", async () => {
    const read = await revealHandler("file.text");
    const input = { cwd: workspaceA, workspaceDirectory: workspaceA, skipContentInWorkspace: true };
    const image = join(workspaceA, "shots", "inside.png");
    const video = join(workspaceA, "renders", "demo.mp4");
    const source = join(workspaceA, "app.jsonc");
    await mkdir(join(workspaceA, "renders"), { recursive: true });
    await writeFile(video, "not read as text");
    await writeFile(source, "{}");
    for (const path of [image, video, source]) {
      await expect(read({ ...input, path })).resolves.toMatchObject({ path, inWorkspace: true, text: null, error: null });
      await expect(read({ ...input, path, skipContentInWorkspace: false })).resolves.toMatchObject({ text: null, errorKind: "unsupported" });
    }
    for (const path of [join(workspaceA, "shots", "escape.png"), join(outsideDir, "secret.png"), join(outsideDir, "secret.mp4")]) {
      await expect(read({ ...input, path })).resolves.toMatchObject({ inWorkspace: false, text: null, errorKind: "unsupported" });
    }
  });

  it("keeps file.stat inside the current workspace, including after resolving symlinks", async () => {
    const fileStat = await revealHandler("file.stat");
    const listProjects = vi.fn(async () => ({
      projects: [{ projectRootPath: workspaceA }, { projectRootPath: workspaceB }],
    }));
    const context = { paseo: { projects: { list: listProjects } } };

    await expect(fileStat({ cwd: workspaceA, path: "shots/inside.png" }, context)).resolves.toMatchObject({
      exists: true, isFile: true, error: null,
    });
    await expect(fileStat({ cwd: workspaceA, path: "shots/other-project.png" }, context)).resolves.toEqual({
      exists: false, isFile: false, bytes: null, error: null,
    });
    expect(listProjects).not.toHaveBeenCalled();
    await expect(fileStat({ cwd: workspaceA, path: join(outsideDir, "secret.txt") }, context)).resolves.toEqual({
      exists: false, isFile: false, bytes: null, error: null,
    });
    await expect(fileStat({ cwd: workspaceA, path: "escape.txt" }, context)).resolves.toEqual({
      exists: false, isFile: false, bytes: null, error: null,
    });
  });
});

it.runIf(process.platform === "win32")("handles Windows drive image paths with a leading slash without widening access", async () => {
  const image = await revealHandler("file.image");
  const cwd = join(root, "src");
  const path = join(cwd, "test.png").replaceAll("\\", "/");
  await writeFile(path, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64"));
  const expected = await image({ cwd, path });
  expect(expected).toMatchObject({ error: null, mime: "image/png" });
  expect(await image({ cwd, path: "/" + path })).toEqual(expected);
  await expect(image({ cwd: join(root, "Tool.app"), path: "/" + path })).resolves.toMatchObject({ error: "Image is outside the workspace" });
});
