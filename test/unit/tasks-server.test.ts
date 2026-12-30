import { mkdirSync } from "node:fs";
import { chmod, mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subagentTimelineRowSchema } from "../../shared/tasks-rpc";

const { execCommand } = vi.hoisted(() => ({ execCommand: vi.fn() }));
vi.mock("@getpaseo/plugin/server", () => ({ execCommand }));

type Handler = (input: unknown, context: { paseo: PaseoApi }) => Promise<unknown>;

let tempRoot = "";
let originalPaseoCli: string | undefined;
let originalPath: string | undefined;
let originalEntry: string | undefined;

async function executable(directory: string, name = "paseo", mode = 0o755): Promise<string> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, name);
  await writeFile(path, "test executable\n");
  await chmod(path, mode);
  return path;
}

type HostAccess = import("../../server/tasks/register").HostDaemonAccess;

const noHost: HostAccess = { available: () => false, connect: async () => null };

async function registerHandlers(host: HostAccess = noHost): Promise<Map<string, Handler>> {
  vi.resetModules();
  const { registerTasksServer } = await import("../../server/tasks/register");
  const { createStopMarks, createSubagentReads } = await import("../../server/tasks/stop-marks");
  const handlers = new Map<string, Handler>();
  const server = {
    registerSettings() {},
    addHook() {
      return () => {};
    },
    handle(contract: { name: string }, handler: Handler) {
      handlers.set(contract.name, handler);
    },
  } as unknown as PluginServerContext;
  registerTasksServer(server, createStopMarks(join(tempRoot, "tasks-stops.json")), undefined, host, createStopMarks(join(tempRoot, "tasks-reads.json")), undefined, undefined, createStopMarks(join(tempRoot, "tasks-unreads.json")), createSubagentReads(join(tempRoot, "provider-reads.json")));
  return handlers;
}

async function invoke<T>(handlers: Map<string, Handler>, name: string, input: unknown, context?: PaseoApi): Promise<T> {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`Missing test handler: ${name}`);
  const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: tempRoot, workspaceId: "workspace-a", status: "running", pendingPermissions: [] } }) }) }, workspaces: { ref: () => ({ refresh: async () => ({ id: "workspace-a" }) }) } } as unknown as PaseoApi;
  return await handler(input, { paseo: context ?? paseo }) as T;
}

const validJson = JSON.stringify({ stoppedCount: 1, agentIds: ["agent-a"] });

/**
 * A daemon's install as npm lays it out: `@getpaseo/server` (whose
 * `plugin-process.js` runs the plugin) and `@getpaseo/cli` under one
 * `node_modules`, or the server nested inside the CLI as a global install
 * has it. Returns the plugin process's entry and the CLI's bin.
 */
async function daemonInstall(root: string, options: { nested?: boolean; cliVersion?: string; serverVersion?: string; bin?: boolean } = {}): Promise<{ entry: string; bin: string }> {
  const modules = join(root, "node_modules");
  const cli = join(modules, "@getpaseo", "cli");
  const server = options.nested ? join(cli, "node_modules", "@getpaseo", "server") : join(modules, "@getpaseo", "server");
  await mkdir(join(server, "dist", "server", "server", "plugins"), { recursive: true });
  await writeFile(join(server, "package.json"), JSON.stringify({ name: "@getpaseo/server", version: options.serverVersion ?? "0.13.0", type: "module" }));
  const entry = join(server, "dist", "server", "server", "plugins", "plugin-process.js");
  await writeFile(entry, "");
  await mkdir(join(cli, "bin"), { recursive: true });
  await writeFile(join(cli, "package.json"), JSON.stringify({ name: "@getpaseo/cli", version: options.cliVersion ?? "0.13.0", type: "module", bin: { paseo: "bin/paseo" } }));
  const bin = options.bin === false ? join(cli, "bin", "paseo") : await executable(join(cli, "bin"));
  return { entry, bin: await realpath(bin).catch(() => bin) };
}

/** The command line a host CLI runs with: this process's Node, quietened as the bin's shebang does. */
const hostCliCall = (bin: string, ...args: string[]) => [process.execPath, ["--disable-warning=DEP0040", bin, ...args], expect.any(Object)];

beforeEach(async () => {
  originalPaseoCli = process.env.PASEO_CLI;
  originalPath = process.env.PATH;
  originalEntry = process.argv[1];
  delete process.env.PASEO_CLI;
  process.env.PATH = "";
  tempRoot = await mkdtemp(join(tmpdir(), "tasks-server-"));
  // The plugin process's entry, with no daemon install around it unless a test lays one out.
  process.argv[1] = join(tempRoot, "plugin-process.js");
  execCommand.mockReset();
});

afterEach(async () => {
  if (originalPaseoCli === undefined) delete process.env.PASEO_CLI;
  else process.env.PASEO_CLI = originalPaseoCli;
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  process.argv[1] = originalEntry!;
  await rm(tempRoot, { recursive: true, force: true });
});

describe("Tasks server session tokens subscription", () => {
  // Sharing, change-only sends and the release are `createSessionTokenWatch`'s (session-tokens-server.test.ts).
  it("keeps polling the active session after the first scoped token subscriber leaves", async () => {
    const provider = await import("../../server/tasks/provider-subagents");
    const { registerTasksServer } = await import("../../server/tasks/register");
    const handlers = new Map<string, Handler>();
    let total = 12;
    const stable = { agents: { ref: () => ({ refresh: async () => ({ agent: { total } }) }) } } as unknown as PaseoApi;
    const shared = vi.spyOn(provider, "withWorkspaceApi").mockImplementation(async (_caller, run) => run(stable));
    const stop = registerTasksServer({
      registerSettings() {},
      addHook: () => () => {},
      handle: (contract: { name: string }, handler: Handler) => handlers.set(contract.name, handler),
    } as never, undefined, undefined, noHost, undefined, {
      read: async (agent: { total: number }) => ({ total: agent.total, cached: 0 }),
    } as never);
    const subscribe = () => {
      const controller = new AbortController();
      const push = vi.fn(async () => {});
      const refresh = vi.fn(async () => {
        if (controller.signal.aborted) throw new Error("scope closed");
        return { agent: { total } };
      });
      handlers.get("tasks.session-tokens.watch")!({ agentId: "agent-a" }, {
        account: { permissions: ["daemon.manage", "workspace.read"] },
        paseo: { agents: { ref: () => ({ refresh }) } }, push, signal: controller.signal,
      } as never);
      return { controller, push, refresh };
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const first = subscribe();
      const second = subscribe();
      await vi.advanceTimersByTimeAsync(1);
      expect(second.push).toHaveBeenCalledWith({ tokens: { total: 12, cached: 0 } });
      first.controller.abort();
      first.refresh.mockClear();
      total = 27;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(first.refresh).not.toHaveBeenCalled();
      expect(second.push).toHaveBeenLastCalledWith({ tokens: { total: 27, cached: 0 } });
      second.controller.abort();
    } finally {
      stop();
      shared.mockRestore();
      vi.useRealTimers();
    }
  });

  it("checks live caller access before replaying a shared token count", async () => {
    const { registerTasksServer } = await import("../../server/tasks/register");
    const handlers = new Map<string, Handler>();
    const server = {
      registerSettings() {},
      addHook: () => () => {},
      handle: (contract: { name: string }, handler: Handler) => handlers.set(contract.name, handler),
    } as unknown as PluginServerContext;
    const stop = registerTasksServer(server, undefined, undefined, noHost, undefined, {
      read: async () => ({ total: 12, cached: 2 }),
    } as never);
    const handler = handlers.get("tasks.session-tokens.watch")!;
    const controller = new AbortController();
    const subscribe = (refresh: () => Promise<unknown>) => {
      const push = vi.fn(async () => {});
      handler({ agentId: "agent-a" }, { account: { permissions: ["daemon.manage", "workspace.read"] },
        paseo: { agents: { ref: () => ({ refresh }) } }, push, signal: controller.signal } as never);
      return push;
    };
    try {
      const owner = subscribe(async () => ({ agent: { id: "agent-a" } }));
      await vi.waitFor(() => expect(owner).toHaveBeenCalledWith({ tokens: { total: 12, cached: 2 } }));
      const check = vi.fn(async () => null);
      const denied = subscribe(check);
      await Promise.resolve();
      expect(check).toHaveBeenCalledOnce();
      expect(denied).not.toHaveBeenCalled();
      const flaky = vi.fn(async () => ({ agent: { id: "agent-a" } })).mockRejectedValueOnce(new Error("temporary failure"));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const retry = subscribe(flaky);
        await vi.advanceTimersByTimeAsync(5_001);
        expect(flaky).toHaveBeenCalledTimes(2);
        expect(retry).toHaveBeenCalledWith({ tokens: { total: 12, cached: 2 } });
      } finally {
        vi.useRealTimers();
      }
    } finally {
      controller.abort();
      stop();
    }
  });

  it("sends the figure to a subscriber at once, stops when it leaves, and starts nothing for one already gone", async () => {
    const handlers = await registerHandlers();
    const handler = handlers.get("tasks.session-tokens.watch") as unknown as (input: unknown, context: unknown) => void;
    expect(handler).toBeTypeOf("function");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    try {
      const refresh = vi.fn(async () => ({ agent: { provider: "claude", cwd: tempRoot, createdAt: "2026-10-22T13:00:00Z", persistence: null } }));
      const paseo = { agents: { ref: () => ({ refresh }) } };
      const push = vi.fn(async () => {});
      const controller = new AbortController();
      handler({ agentId: "agent-a" }, { paseo, push, signal: controller.signal });
      await vi.advanceTimersByTimeAsync(10);
      expect(push).toHaveBeenCalledWith({ tokens: null });
      // Held: the agent is asked for again every few seconds.
      await vi.advanceTimersByTimeAsync(5_000);
      expect(refresh).toHaveBeenCalledTimes(2);
      // The wall clock set back ten minutes does not hold the asks.
      vi.setSystemTime(Date.now() - 600_000);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(refresh).toHaveBeenCalledTimes(3);
      controller.abort();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(refresh).toHaveBeenCalledTimes(3);
      expect(push).toHaveBeenCalledTimes(1);
      const gone = new AbortController();
      gone.abort();
      handler({ agentId: "agent-b" }, { paseo, push, signal: gone.signal });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(push).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Tasks server stop RPC", () => {
  it("dismisses idle Codex async questions without starting a new turn", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const respondToPermission = vi.fn(async () => {});
    const paseo = { agents: { ref: () => ({
      refresh: async () => ({ agent: { status: "idle", pendingPermissions: [
        { id: "question", provider: "codex", name: "request_user_input_async" },
        { id: "other", provider: "codex", name: "other" },
      ] } }),
      respondToPermission,
    }) } } as unknown as PaseoApi;
    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] }, paseo)).resolves.toEqual({ results: [{ agentId: "agent-a", ok: true, error: null }] });
    expect(respondToPermission).toHaveBeenCalledExactlyOnceWith({ requestId: "question", response: { behavior: "deny", message: "Interrupted" } });
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("reports a dismissal failure without recording a stop", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const paseo = { agents: { ref: () => ({
      refresh: async () => ({ agent: { status: "idle", pendingPermissions: [{ id: "question", provider: "codex", name: "request_user_input_async" }] } }),
      respondToPermission: async () => { throw new Error("Question is no longer pending"); },
    }) } } as unknown as PaseoApi;
    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] }, paseo)).resolves.toEqual({ results: [{ agentId: "agent-a", ok: false, error: "Question is no longer pending" }] });
    await expect(invoke(handlers, "tasks.stopped", {})).resolves.toEqual({ stops: [] });
  });

  it("reports a no-op when the agent stops before the CLI acts", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    execCommand.mockResolvedValue({ stdout: JSON.stringify({ stoppedCount: 0, agentIds: [] }), stderr: "" });
    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] })).resolves.toEqual({ results: [{ agentId: "agent-a", ok: false, error: "Paseo CLI did not stop the agent." }] });
    await expect(invoke(handlers, "tasks.stopped", {})).resolves.toEqual({ stops: [] });
  });

  it("prefers an executable PASEO_CLI, reports capability, and passes the host environment", async () => {
    const configured = await executable(tempRoot, "configured paseo");
    const pathCandidate = await executable(join(tempRoot, "bin"));
    process.env.PASEO_CLI = configured;
    process.env.PATH = join(tempRoot, "bin");
    execCommand.mockResolvedValue({ stdout: validJson, stderr: "" });

    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: true, read: false });
    await expect(invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] })).resolves.toEqual({
      results: [{ agentId: "agent-a", ok: true, error: null }],
    });

    expect(execCommand).toHaveBeenCalledWith(configured, ["agent", "stop", "agent-a", "--json"], {
      timeout: 10_000,
      env: process.env,
    });
    expect(execCommand.mock.calls[0]?.[2]?.env).toBe(process.env);
    expect(configured).not.toBe(pathCandidate);
  });

  it("falls back from a non-executable PASEO_CLI and scans PATH in order", async () => {
    const notExecutable = await executable(tempRoot, "not-executable", 0o644);
    const firstCandidate = await executable(join(tempRoot, "first"));
    await executable(join(tempRoot, "second"));
    process.env.PASEO_CLI = notExecutable;
    process.env.PATH = [join(tempRoot, "first"), join(tempRoot, "second")].join(delimiter);
    execCommand.mockResolvedValue({ stdout: validJson, stderr: "" });

    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: true, read: false });
    await invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] });
    expect(execCommand).toHaveBeenCalledWith(firstCandidate, expect.any(Array), expect.any(Object));
  });

  it("uses PATH when PASEO_CLI is unset and caches the resolved executable", async () => {
    const pathCandidate = await executable(join(tempRoot, "bin"));
    process.env.PATH = join(tempRoot, "bin");
    execCommand.mockResolvedValue({ stdout: validJson, stderr: "" });
    const handlers = await registerHandlers();

    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: true, read: false });
    process.env.PASEO_CLI = await executable(join(tempRoot, "later"));
    process.env.PATH = "";
    await invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] });

    expect(execCommand).toHaveBeenCalledWith(pathCandidate, expect.any(Array), expect.any(Object));
  });

  it("reports unavailable when neither PASEO_CLI nor PATH contains an executable", async () => {
    await executable(join(tempRoot, "bin"), "paseo", 0o644);
    process.env.PASEO_CLI = join(tempRoot, "missing");
    process.env.PATH = join(tempRoot, "bin");
    const handlers = await registerHandlers();

    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: false, read: false });
    await expect(invoke(handlers, "tasks.stop", { agentIds: ["agent-a", "agent-b"] })).resolves.toEqual({
      results: [
        { agentId: "agent-a", ok: false, error: "Paseo CLI is unavailable." },
        { agentId: "agent-b", ok: false, error: "Paseo CLI is unavailable." },
      ],
    });
    expect(execCommand).not.toHaveBeenCalled();
  });

  it.each([false, true])("falls back to the CLI installed beside the daemon, run with this Node (global install: %s)", async (nested) => {
    const install = await daemonInstall(join(tempRoot, "prefix"), { nested });
    process.argv[1] = install.entry;
    execCommand.mockResolvedValue({ stdout: validJson, stderr: "" });

    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: true, read: false });
    await expect(invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] })).resolves.toEqual({
      results: [{ agentId: "agent-a", ok: true, error: null }],
    });
    expect(execCommand).toHaveBeenCalledWith(...hostCliCall(install.bin, "agent", "stop", "agent-a", "--json"));
    expect(execCommand.mock.calls[0]?.[2]?.env).toBe(process.env);
  });

  it("keeps PASEO_CLI, then PATH, ahead of the CLI beside the daemon", async () => {
    process.argv[1] = (await daemonInstall(join(tempRoot, "prefix"))).entry;
    const configured = await executable(join(tempRoot, "configured"));
    const onPath = await executable(join(tempRoot, "bin"));
    process.env.PASEO_CLI = configured;
    process.env.PATH = join(tempRoot, "bin");
    execCommand.mockResolvedValue({ stdout: validJson, stderr: "" });
    await invoke(await registerHandlers(), "tasks.stop", { agentIds: ["agent-a"] });
    expect(execCommand).toHaveBeenLastCalledWith(configured, ["agent", "stop", "agent-a", "--json"], expect.any(Object));

    delete process.env.PASEO_CLI;
    await invoke(await registerHandlers(), "tasks.stop", { agentIds: ["agent-a"] });
    expect(execCommand).toHaveBeenLastCalledWith(onPath, ["agent", "stop", "agent-a", "--json"], expect.any(Object));
  });

  it.each([
    ["another version than the daemon's", { cliVersion: "0.12.0" }],
    ["no bin", { bin: false }],
  ] as const)("does not take a CLI beside the daemon with %s", async (_name, options) => {
    process.argv[1] = (await daemonInstall(join(tempRoot, "prefix"), options)).entry;
    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: false, read: false });
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("maps per-agent errors, validates ids, and stops ids sequentially", async () => {
    const cli = await executable(join(tempRoot, "bin"));
    process.env.PATH = join(tempRoot, "bin");
    const order: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    execCommand.mockImplementation(async (_command: string, args: string[]) => {
      const agentId = args[2]!;
      order.push(agentId);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 0));
      inFlight -= 1;
      if (agentId === "agent-exit") throw Object.assign(new Error("failed"), { code: 7 });
      if (agentId === "agent-timeout") throw Object.assign(new Error("timed out"), { code: "ETIMEDOUT" });
      if (agentId === "agent-json") return { stdout: "not json", stderr: "" };
      return { stdout: JSON.stringify({ stoppedCount: 1, agentIds: [agentId] }), stderr: "" };
    });
    const handlers = await registerHandlers();

    const result = await invoke<{ results: Array<{ agentId: string; ok: boolean; error: string | null }> }>(
      handlers,
      "tasks.stop",
      { agentIds: ["agent-ok", "agent-exit", "agent-timeout", "agent-json", "-bad", "bad/id"] },
    );

    expect(result.results).toEqual([
      { agentId: "agent-ok", ok: true, error: null },
      { agentId: "agent-exit", ok: false, error: "Paseo CLI exited with code 7." },
      { agentId: "agent-timeout", ok: false, error: "Paseo CLI timed out while stopping the agent." },
      { agentId: "agent-json", ok: false, error: "Paseo CLI returned invalid JSON." },
      { agentId: "-bad", ok: false, error: "Invalid agent ID." },
      { agentId: "bad/id", ok: false, error: "Invalid agent ID." },
    ]);
    expect(order).toEqual(["agent-ok", "agent-exit", "agent-timeout", "agent-json"]);
    expect(maxInFlight).toBe(1);
    expect(execCommand).toHaveBeenCalledTimes(4);
    expect(execCommand.mock.calls.every((call) => call[0] === cli)).toBe(true);
  });
});

describe("Tasks server stopped record", () => {
  it("remembers successful stops with their time, newest last, and forgets nothing it did not stop", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    execCommand.mockImplementation(async (_cli: string, args: string[]) =>
      args[2] === "agent-bad" ? Promise.reject(Object.assign(new Error("boom"), { code: 1 })) : { stdout: JSON.stringify({ stoppedCount: 1, agentIds: [args[2]] }), stderr: "" });
    const handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.stopped", {})).resolves.toEqual({ stops: [] });
    await invoke(handlers, "tasks.stop", { agentIds: ["agent-a", "agent-bad", "agent-b"] });
    await invoke(handlers, "tasks.stop", { agentIds: ["agent-a"] });
    const { stops } = await invoke<{ stops: Array<{ agentId: string; stoppedAt: string }> }>(handlers, "tasks.stopped", {});
    expect(stops.map((stop) => stop.agentId)).toEqual(["agent-b", "agent-a"]);
    for (const stop of stops) expect(Number.isFinite(Date.parse(stop.stoppedAt))).toBe(true);
  });
});

describe("Tasks server unarchive RPC", () => {
  it("checks management access before restoring and uses the caller's workspace", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const restore = vi.fn(async () => {});
    const workspace = { refresh: async () => null, inspectRecovery: async () => ({ kind: "recoverable", action: "unarchive" }), restore };
    const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: tempRoot, workspaceId: "workspace-a" } }) }) }, workspaces: { ref: () => workspace } };
    const connect = vi.fn(async () => null);
    const handlers = await registerHandlers({ available: () => true, connect });
    const permissions = ["daemon.manage", "workspace.read", "workspace.write"];
    const run = () => handlers.get("tasks.unarchive")!({ agentId: "agent-a" }, { paseo, account: { permissions } } as never);
    await expect(run()).rejects.toThrow("workspace.manage");
    expect(restore).not.toHaveBeenCalled();
    permissions.push("workspace.manage");
    execCommand.mockResolvedValueOnce({ stdout: JSON.stringify({ Archived: true }), stderr: "" }).mockResolvedValueOnce({ stdout: "{}", stderr: "" });
    await expect(run()).resolves.toEqual({ ok: true, error: null });
    expect(restore).toHaveBeenCalledOnce();
    expect(connect).not.toHaveBeenCalled();
  });

  it("restores the archived workspace before reloading its agent", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const order: string[] = [];
    const inspectWorkspaceRecovery = vi.fn(async () => ({ kind: "recoverable" as const, action: "unarchive" as const }));
    const restoreWorkspace = vi.fn(async () => { order.push("restore"); });
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ inspectWorkspaceRecovery, restoreWorkspace, close }) as never };
    const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: tempRoot, workspaceId: "workspace-a" } }) }) }, workspaces: { ref: () => ({ refresh: async () => null }) } } as unknown as PaseoApi;
    execCommand.mockImplementation(async (_cli: string, args: string[]) => {
      order.push(args[1]!);
      return { stdout: args[1] === "inspect" ? JSON.stringify({ Archived: true }) : "{}", stderr: "" };
    });
    const handlers = await registerHandlers(host);
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toEqual({ ok: true, error: null });
    expect(inspectWorkspaceRecovery).toHaveBeenCalledWith("workspace-a");
    expect(restoreWorkspace).toHaveBeenCalledWith("workspace-a");
    expect(order).toEqual(["restore", "inspect", "reload"]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("rebuilds a removed worktree through Paseo before reloading its agent", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const order: string[] = [];
    const inspectWorkspaceRecovery = vi.fn(async () => ({ kind: "recoverable" as const, action: "restore" as const }));
    const restoreWorkspace = vi.fn(async () => { order.push("restore"); });
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ inspectWorkspaceRecovery, restoreWorkspace, close }) as never };
    const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: join(tempRoot, "removed-worktree"), workspaceId: "workspace-a" } }) }) }, workspaces: { ref: () => ({ refresh: async () => null }) } } as unknown as PaseoApi;
    execCommand.mockImplementation(async (_cli: string, args: string[]) => {
      order.push(args[1]!);
      return { stdout: args[1] === "inspect" ? JSON.stringify({ Archived: true }) : "{}", stderr: "" };
    });
    const handlers = await registerHandlers(host);
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toEqual({ ok: true, error: null });
    expect(inspectWorkspaceRecovery).toHaveBeenCalledWith("workspace-a");
    expect(restoreWorkspace).toHaveBeenCalledWith("workspace-a");
    expect(order).toEqual(["restore", "inspect", "reload"]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("continues when another request restored the workspace meanwhile", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const cwd = join(tempRoot, "removed-worktree");
    const refreshWorkspace = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: "workspace-a" });
    const inspectWorkspaceRecovery = vi.fn(async () => ({ kind: "recoverable" as const, action: "restore" as const }));
    const restoreWorkspace = vi.fn(async () => {
      mkdirSync(cwd);
      throw new Error("This workspace is not archived, but it is unavailable from the host.");
    });
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ inspectWorkspaceRecovery, restoreWorkspace, close }) as never };
    const paseo = {
      agents: { ref: () => ({ refresh: async () => ({ agent: { cwd, workspaceId: "workspace-a" } }) }) },
      workspaces: { ref: () => ({ refresh: refreshWorkspace }) },
    } as unknown as PaseoApi;
    execCommand
      .mockResolvedValueOnce({ stdout: JSON.stringify({ Archived: true }), stderr: "" })
      .mockResolvedValueOnce({ stdout: "{}", stderr: "" });
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toEqual({ ok: true, error: null });
    expect(restoreWorkspace).toHaveBeenCalledExactlyOnceWith("workspace-a");
    expect(refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(execCommand.mock.calls.map((call) => call[1])).toEqual([
      ["agent", "inspect", "agent-a", "--json"],
      ["agent", "reload", "agent-a", "--json"],
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("continues when recovery inspection finds the workspace already restored", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const cwd = join(tempRoot, "removed-worktree");
    const refreshWorkspace = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: "workspace-a" });
    const inspectWorkspaceRecovery = vi.fn(async () => {
      mkdirSync(cwd);
      return { kind: "unavailable" as const, message: "This workspace is not archived, but it is unavailable from the host." };
    });
    const restoreWorkspace = vi.fn(async () => {});
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ inspectWorkspaceRecovery, restoreWorkspace, close }) as never };
    const paseo = {
      agents: { ref: () => ({ refresh: async () => ({ agent: { cwd, workspaceId: "workspace-a" } }) }) },
      workspaces: { ref: () => ({ refresh: refreshWorkspace }) },
    } as unknown as PaseoApi;
    execCommand
      .mockResolvedValueOnce({ stdout: JSON.stringify({ Archived: true }), stderr: "" })
      .mockResolvedValueOnce({ stdout: "{}", stderr: "" });
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toEqual({ ok: true, error: null });
    expect(restoreWorkspace).not.toHaveBeenCalled();
    expect(refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(execCommand.mock.calls.map((call) => call[1])).toEqual([
      ["agent", "inspect", "agent-a", "--json"],
      ["agent", "reload", "agent-a", "--json"],
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not reload when workspace recovery is unavailable or restoring fails", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const inspectWorkspaceRecovery = vi.fn().mockResolvedValueOnce({ kind: "unavailable", message: "Workspace missing" }).mockResolvedValueOnce({ kind: "recoverable", action: "restore" });
    const restoreWorkspace = vi.fn(async () => { throw new Error("Restore failed"); });
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ inspectWorkspaceRecovery, restoreWorkspace, close }) as never };
    const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: tempRoot, workspaceId: "workspace-a" } }) }) }, workspaces: { ref: () => ({ refresh: async () => null }) } } as unknown as PaseoApi;
    const handlers = await registerHandlers(host);
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toEqual({ ok: false, error: "Workspace missing" });
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toEqual({ ok: false, error: "Restore failed" });
    expect(restoreWorkspace).toHaveBeenCalledTimes(1);
    expect(execCommand).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("does not reload when Paseo can unarchive but the worktree is missing", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const inspectWorkspaceRecovery = vi.fn(async () => ({ kind: "recoverable" as const, action: "unarchive" as const }));
    const restoreWorkspace = vi.fn(async () => {});
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ inspectWorkspaceRecovery, restoreWorkspace, close }) as never };
    const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: join(tempRoot, "removed-worktree"), workspaceId: "workspace-a" } }) }) }, workspaces: { ref: () => ({ refresh: async () => null }) } } as unknown as PaseoApi;
    const handlers = await registerHandlers(host);
    const result = await invoke<{ ok: boolean; error: string | null }>(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo);
    expect(result).toMatchObject({ ok: false });
    expect(result.error).toContain("directory_missing");
    expect(restoreWorkspace).not.toHaveBeenCalled();
    expect(execCommand).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not restore or reload an archiving workspace", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    const connect = vi.fn(async () => null);
    const paseo = { agents: { ref: () => ({ refresh: async () => ({ agent: { cwd: tempRoot, workspaceId: "workspace-a" } }) }) }, workspaces: { ref: () => ({ refresh: async () => ({ archivingAt: "2026-10-31T00:00:00Z" }) }) } } as unknown as PaseoApi;
    const handlers = await registerHandlers({ available: () => true, connect });
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" }, paseo)).resolves.toMatchObject({ ok: false });
    expect(connect).not.toHaveBeenCalled();
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("reloads an archived agent, the way Paseo's own Unarchive does", async () => {
    const cli = await executable(tempRoot);
    process.env.PASEO_CLI = cli;
    execCommand.mockImplementation(async (_cli: string, args: string[]) =>
      args[1] === "inspect" ? { stdout: JSON.stringify({ Id: "agent-a", Archived: true }), stderr: "" } : { stdout: "{}", stderr: "" });
    const handlers = await registerHandlers();

    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" })).resolves.toEqual({ ok: true, error: null });
    expect(execCommand.mock.calls.map((call) => call[1])).toEqual([
      ["agent", "inspect", "agent-a", "--json"],
      ["agent", "reload", "agent-a", "--json"],
    ]);
    expect(execCommand.mock.calls[1]?.[2]).toEqual({ timeout: 60_000, env: process.env });
  });

  it("leaves an agent that is not archived alone: a reload would interrupt it", async () => {
    process.env.PASEO_CLI = await executable(tempRoot);
    execCommand.mockResolvedValue({ stdout: JSON.stringify({ Id: "agent-a", Archived: false }), stderr: "" });
    const handlers = await registerHandlers();

    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" })).resolves.toEqual({ ok: true, error: null });
    expect(execCommand).toHaveBeenCalledTimes(1);
  });

  it("reports a missing CLI, a bad id, an unexpected answer and a failed reload", async () => {
    let handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" })).resolves.toEqual({ ok: false, error: "Paseo CLI is unavailable." });

    process.env.PASEO_CLI = await executable(tempRoot);
    handlers = await registerHandlers();
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "bad/id" })).resolves.toEqual({ ok: false, error: "Invalid agent ID." });

    execCommand.mockResolvedValueOnce({ stdout: JSON.stringify({ Id: "agent-a" }), stderr: "" });
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" })).resolves.toEqual({ ok: false, error: "Paseo CLI returned an unexpected response." });

    execCommand
      .mockResolvedValueOnce({ stdout: JSON.stringify({ Id: "agent-a", Archived: true }), stderr: "" })
      .mockRejectedValueOnce(Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }));
    await expect(invoke(handlers, "tasks.unarchive", { agentId: "agent-a" })).resolves.toEqual({
      ok: false,
      error: "Paseo CLI timed out while unarchiving the agent.",
    });
  });
});

describe("Tasks server labels RPC", () => {
  function labelsHost(list?: () => Promise<{ labels: Array<{ name: string; color: string }> }>) {
    const close = vi.fn(async () => {});
    const host: HostAccess = {
      available: () => true,
      connect: async () => ({ close, ...(list ? { listWorkspaceLabels: vi.fn(list) } : {}) }) as unknown as Awaited<ReturnType<HostAccess["connect"]>>,
    };
    return { host, close };
  }

  it("lists the daemon's label definitions over a connection it closes", async () => {
    const { host, close } = labelsHost(async () => ({ labels: [{ name: "Bug", color: "pink" }, { name: "infra", color: "emerald" }] }));
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.labels", {})).resolves.toEqual({ labels: [{ name: "Bug", color: "pink" }, { name: "infra", color: "emerald" }] });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("shares in-flight labels and caches only successful results for 30 seconds", async () => {
    const list = vi.fn().mockResolvedValueOnce({ labels: [] })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ labels: [{ name: "Bug", color: "pink" }] });
    const { host, close } = labelsHost(list);
    const handlers = await registerHandlers(host);
    const read = () => invoke(handlers, "tasks.labels", {});
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      expect(await Promise.all([read(), read()])).toEqual([{ labels: [] }, { labels: [] }]);
      expect(close).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(29_999);
      expect(await read()).toEqual({ labels: [] });
      expect(list).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(1);
      expect(await read()).toEqual({ labels: null });
      expect(await read()).toEqual({ labels: [{ name: "Bug", color: "pink" }] });
      expect(close).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });

  it("answers null without a daemon, without its labels API, or when the list fails", async () => {
    await expect(invoke(await registerHandlers(), "tasks.labels", {})).resolves.toEqual({ labels: null });
    const old = labelsHost();
    await expect(invoke(await registerHandlers(old.host), "tasks.labels", {})).resolves.toEqual({ labels: null });
    expect(old.close).toHaveBeenCalledTimes(1);
    const failing = labelsHost(async () => {
      throw new Error("unknown message");
    });
    await expect(invoke(await registerHandlers(failing.host), "tasks.labels", {})).resolves.toEqual({ labels: null });
    expect(failing.close).toHaveBeenCalledTimes(1);
  });
});

describe("Tasks server project icons RPC", () => {
  type Icon = { data: string; mimeType: string } | null;
  function iconsHost(get?: (projectId: string) => Promise<{ icon: Icon }>) {
    const close = vi.fn(async () => {});
    const connect = vi.fn(async () => ({ close, ...(get ? { getProjectIcon: vi.fn(get) } : {}) }) as unknown as Awaited<ReturnType<HostAccess["connect"]>>);
    return { host: { available: () => true, connect } as HostAccess, close, connect };
  }

  it("reads every project's icon over one connection it closes; a project the daemon fails to read has none", async () => {
    const { host, close, connect } = iconsHost(async (projectId) => {
      if (projectId === "broken") throw new Error("unreadable");
      return { icon: projectId === "plain" ? null : { data: "aW1n", mimeType: "image/png" } };
    });
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.project-icons", { projectIds: ["app", "plain", "broken", "app"] })).resolves.toEqual({
      icons: [
        // "img" is no PNG: the icon passes through without a colour.
        { projectId: "app", icon: { data: "aW1n", mimeType: "image/png", color: null } },
        { projectId: "plain", icon: null },
        { projectId: "broken", icon: null },
      ],
    });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("answers null without a daemon or without its icon API", async () => {
    await expect(invoke(await registerHandlers(), "tasks.project-icons", { projectIds: ["app"] })).resolves.toEqual({ icons: null });
    const old = iconsHost();
    await expect(invoke(await registerHandlers(old.host), "tasks.project-icons", { projectIds: ["app"] })).resolves.toEqual({ icons: null });
    expect(old.close).toHaveBeenCalledTimes(1);
  });
});

describe("Tasks server read RPC", () => {
  function fakeHost(
    clear: (agentIds: string | string[]) => Promise<void>,
    agents: Record<string, { cwd: string; status: string }> = {},
  ) {
    const close = vi.fn(async () => {});
    const clearAgentAttention = vi.fn(clear);
    const fetchAgent = vi.fn(async (agentId: string) => ({ agent: agents[agentId] ?? { cwd: tempRoot, status: "idle" } }));
    const host: HostAccess = {
      available: () => true,
      connect: async () => ({ clearAgentAttention, fetchAgent, close }) as unknown as Awaited<ReturnType<HostAccess["connect"]>>,
    };
    return { host, clearAgentAttention, close };
  }

  it("persists provider failure reads without clearing parent attention", async () => {
    const { host, clearAgentAttention } = fakeHost(async () => {});
    const handlers = await registerHandlers(host);
    const updatedAt = new Date().toISOString();
    await expect(invoke(handlers, "tasks.read-subagent", { parentAgentId: "parent", id: "a", updatedAt })).resolves.toMatchObject({ ok: true });
    expect(clearAgentAttention).not.toHaveBeenCalled();
    await invoke(handlers, "tasks.read", { agentIds: ["parent"], failures: [{ id: "b", updatedAt }] });
    expect(clearAgentAttention).toHaveBeenCalledWith(["parent"]);
    const { reads } = await invoke<{ reads: { agentId: string }[] }>(await registerHandlers(host), "tasks.reads", {});
    expect(reads.find(r => r.agentId === "parent")).toMatchObject({ failureKeys: ["parent/" + JSON.stringify(["b", updatedAt])] });
    expect(reads.map(r => r.agentId).sort()).toEqual(["parent", ...["a", "b"].map(id => "parent/" + JSON.stringify([id, updatedAt]))]);
  });

  it("merges provider occurrences when two parent reads finish in reverse order", async () => {
    let finish!: () => void;
    const blocked = new Promise<void>(resolve => { finish = resolve; });
    const { host, clearAgentAttention } = fakeHost(async () => {});
    clearAgentAttention.mockImplementationOnce(() => blocked);
    const handlers = await registerHandlers(host);
    const times = ["2026-10-22T09:20:00.000Z", "2026-10-22T09:21:00.000Z"];
    const read = (updatedAt: string) => invoke(handlers, "tasks.read", {
      agentIds: ["parent"], failures: [{ id: "child", updatedAt }],
    });
    const first = read(times[0]!);
    await vi.waitFor(() => expect(clearAgentAttention).toHaveBeenCalledTimes(1));
    await read(times[1]!);
    finish();
    await first;
    const { reads } = await invoke<{ reads: { agentId: string; failureKeys?: string[] }[] }>(await registerHandlers(host), "tasks.reads", {});
    const keys = times.map(at => "parent/" + JSON.stringify(["child", at]));
    expect(reads.find(mark => mark.agentId === "parent")?.failureKeys?.sort()).toEqual(keys);
    expect(reads.map(mark => mark.agentId)).toEqual(expect.arrayContaining(keys));
  });

  it("reports the capability and clears the agents' attention over one connection", async () => {
    const { host, clearAgentAttention, close } = fakeHost(async () => {});
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.capabilities", {})).resolves.toEqual({ stop: false, read: true });
    await expect(invoke(handlers, "tasks.read", { agentIds: ["agent-a", "agent-b"] })).resolves.toEqual({ ok: true, error: null });
    expect(clearAgentAttention).toHaveBeenCalledWith(["agent-a", "agent-b"]);
    expect(close).toHaveBeenCalledTimes(1);
    // Recorded, so a failure the attention does not carry moves too.
    const { reads } = await invoke<{ reads: Array<{ agentId: string; readAt: string }> }>(handlers, "tasks.reads", {});
    expect(reads.map((read) => read.agentId)).toEqual(["agent-a", "agent-b"]);
    expect(Number.isFinite(Date.parse(reads[0]!.readAt))).toBe(true);
  });

  it("rejects reads for recycled workspaces without clearing attention or writing local marks", async () => {
    const gone = join(tempRoot, "removed-worktree");
    const { host, clearAgentAttention, close } = fakeHost(async () => {}, {
      "agent-stored": { cwd: gone, status: "closed" },
      "agent-live": { cwd: gone, status: "idle" },
      "agent-kept": { cwd: tempRoot, status: "closed" },
    });
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.read", { agentIds: ["agent-stored"] })).resolves.toEqual({ ok: false, error: `Task operation unavailable (directory_missing): ${gone}` });
    expect(clearAgentAttention).not.toHaveBeenCalled();
    await expect(invoke(handlers, "tasks.read", { agentIds: ["agent-kept", "agent-live"] })).resolves.toMatchObject({ ok: false });
    expect(clearAgentAttention).not.toHaveBeenCalled();
    await expect(invoke(handlers, "tasks.read", { agentIds: ["agent-kept"] })).resolves.toEqual({ ok: true, error: null });
    expect(clearAgentAttention).toHaveBeenCalledWith(["agent-kept"]);
    expect(close).toHaveBeenCalledTimes(3);
    const { reads } = await invoke<{ reads: Array<{ agentId: string }> }>(handlers, "tasks.reads", {});
    expect(reads.map((read) => read.agentId)).toEqual(["agent-kept"]);
  });

  it("reports a bad id, an unreachable daemon, and a daemon that never answers", async () => {
    vi.useFakeTimers();
    try {
      const { host, clearAgentAttention, close } = fakeHost(() => new Promise<void>(() => {}));
      let handlers = await registerHandlers(host);
      await expect(invoke(handlers, "tasks.read", { agentIds: ["bad/id"] })).resolves.toEqual({ ok: false, error: "Invalid agent ID." });
      expect(clearAgentAttention).not.toHaveBeenCalled();

      // The daemon gives no answer for an agent it cannot find; the server stops waiting.
      const pending = invoke(handlers, "tasks.read", { agentIds: ["agent-gone"] });
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toEqual({ ok: false, error: "The Paseo daemon did not mark the agent read." });
      expect(close).toHaveBeenCalledTimes(1);

      handlers = await registerHandlers(noHost);
      await expect(invoke(handlers, "tasks.read", { agentIds: ["agent-a"] })).resolves.toEqual({ ok: false, error: "Could not reach the Paseo daemon." });
      // A read that did not take leaves no mark.
      await expect(invoke(handlers, "tasks.reads", {})).resolves.toEqual({ reads: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Tasks server unread RPC", () => {
  function daemonHost(extra: Record<string, unknown> = {}) {
    const close = vi.fn(async () => {});
    const clearAgentAttention = vi.fn(async () => {});
    const fetchAgent = vi.fn(async () => ({ agent: { cwd: tempRoot, status: "idle" } }));
    const connect = vi.fn(async () => ({ clearAgentAttention, fetchAgent, close, ...extra }) as unknown as Awaited<ReturnType<HostAccess["connect"]>>);
    const host: HostAccess = { available: () => true, connect };
    return { host, connect, close, clearAgentAttention };
  }

  it("clears the read mark, records the unread mark, and asks the daemon when it can", async () => {
    const markAgentUnread = vi.fn(async () => {});
    const { host, close } = daemonHost({ markAgentUnread });
    const handlers = await registerHandlers(host);

    await expect(invoke(handlers, "tasks.read", { agentIds: ["agent-a"] })).resolves.toEqual({ ok: true, error: null });
    await expect(invoke(handlers, "tasks.unread", { agentIds: ["agent-a", "agent-b"] })).resolves.toEqual({ ok: true, error: null });
    const { reads } = await invoke<{ reads: Array<{ agentId: string }> }>(handlers, "tasks.reads", {});
    const { unreads } = await invoke<{ unreads: Array<{ agentId: string; unreadAt: string }> }>(handlers, "tasks.unreads", {});
    expect(reads).toEqual([]);
    expect(unreads.map((mark) => mark.agentId)).toEqual(["agent-a", "agent-b"]);
    expect(Number.isFinite(Date.parse(unreads[0]!.unreadAt))).toBe(true);
    await vi.waitFor(() => expect(markAgentUnread.mock.calls).toEqual([["agent-a"], ["agent-b"]]));
    expect(close).toHaveBeenCalled();
  });

  it("still records the mark when the daemon has no per-agent method or the call throws", async () => {
    const missing = daemonHost();
    let handlers = await registerHandlers(missing.host);
    await expect(invoke(handlers, "tasks.unread", { agentIds: ["agent-a"] })).resolves.toEqual({ ok: true, error: null });
    await vi.waitFor(() => expect(missing.close).toHaveBeenCalled());
    const listed = await invoke<{ unreads: Array<{ agentId: string }> }>(handlers, "tasks.unreads", {});
    expect(listed.unreads.map((mark) => mark.agentId)).toEqual(["agent-a"]);

    const markAgentUnread = vi.fn(async () => {
      throw new Error("still running");
    });
    const refusing = daemonHost({ markAgentUnread });
    handlers = await registerHandlers(refusing.host);
    await expect(invoke(handlers, "tasks.unread", { agentIds: ["agent-b"] })).resolves.toEqual({ ok: true, error: null });
    await vi.waitFor(() => expect(markAgentUnread).toHaveBeenCalledWith("agent-b"));
    await vi.waitFor(() => expect(refusing.close).toHaveBeenCalled());
    const after = await invoke<{ unreads: Array<{ agentId: string }> }>(handlers, "tasks.unreads", {});
    // The new server loads the mark the first half already wrote, then adds its own.
    expect(after.unreads.map((mark) => mark.agentId)).toEqual(["agent-a", "agent-b"]);
  });

  it("drops only the opened agents' unread marks, without the daemon", async () => {
    const { host, connect } = daemonHost();
    const handlers = await registerHandlers(host);
    await expect(invoke(handlers, "tasks.unread", { agentIds: ["agent-a", "agent-b"] })).resolves.toEqual({ ok: true, error: null });
    connect.mockClear();
    await expect(invoke(handlers, "tasks.unread-clear", { agentIds: ["agent-a", "agent-c"] })).resolves.toEqual({ ok: true, error: null });
    expect(connect).not.toHaveBeenCalled();
    const { unreads } = await invoke<{ unreads: Array<{ agentId: string }> }>(handlers, "tasks.unreads", {});
    expect(unreads.map((mark) => mark.agentId)).toEqual(["agent-b"]);
    await expect(invoke(handlers, "tasks.unread-clear", { agentIds: ["bad/id"] })).resolves.toEqual({ ok: false, error: "Invalid agent ID." });
  });

  it("writes nothing for a bad id, and does not connect when the daemon is unavailable", async () => {
    const { host, connect } = daemonHost();
    let handlers = await registerHandlers(host);
    await expect(invoke(handlers, "tasks.unread", { agentIds: ["bad/id"] })).resolves.toEqual({ ok: false, error: "Invalid agent ID." });
    expect(connect).not.toHaveBeenCalled();
    await expect(invoke(handlers, "tasks.unreads", {})).resolves.toEqual({ unreads: [] });

    const probe = vi.fn(async () => null);
    handlers = await registerHandlers({ available: () => false, connect: probe });
    await expect(invoke(handlers, "tasks.unread", { agentIds: ["agent-a"] })).resolves.toEqual({ ok: true, error: null });
    expect(probe).not.toHaveBeenCalled();
    const { unreads } = await invoke<{ unreads: Array<{ agentId: string }> }>(handlers, "tasks.unreads", {});
    expect(unreads.map((mark) => mark.agentId)).toEqual(["agent-a"]);
  });
});

describe("Tasks server subagent timeline RPC", () => {
  it("preserves a provider subagent's message times while dropping unrelated fields, and closes the connection", async () => {
    const fetchProviderSubagentTimeline = vi.fn(async () => ({
      rows: [
        { timestamp: "2026-10-25T08:13:00Z", item: { type: "user_message", text: "Check the build", messageId: "m1" }, seq: 1 },
        { item: { type: "tool_call", name: "Bash", callId: "c1" }, seq: 2 },
      ],
    }));
    const close = vi.fn(async () => {});
    const host: HostAccess = { available: () => true, connect: async () => ({ fetchProviderSubagentTimeline, close }) as never };
    const handlers = await registerHandlers(host);
    await expect(invoke(handlers, "tasks.subagent-timeline", { parentAgentId: "parent", subagentId: "toolu_1", direction: "after", limit: 8 })).resolves.toEqual({
      rows: [{ type: "user_message", text: "Check the build", timestamp: "2026-10-25T08:13:00Z" }, { type: "tool_call" }],
      error: null,
    });
    expect(fetchProviderSubagentTimeline).toHaveBeenCalledWith("parent", "toolu_1", { direction: "after", limit: 8 });
    expect(close).toHaveBeenCalledTimes(1);
    const row = { type: "user_message", text: "Check the build", timestamp: "2026-10-25T08:13:00Z" };
    expect(subagentTimelineRowSchema.parse(row)).toEqual(row);
  });

  it("says why when the daemon cannot be reached, has no subagent timelines, or refuses", async () => {
    await expect(invoke(await registerHandlers(), "tasks.subagent-timeline", { parentAgentId: "p", subagentId: "s", direction: "tail", limit: 40 })).resolves.toEqual({
      rows: [],
      error: "Could not reach the Paseo daemon.",
    });
    const old: HostAccess = { available: () => true, connect: async () => ({ close: async () => {} }) as never };
    await expect(invoke(await registerHandlers(old), "tasks.subagent-timeline", { parentAgentId: "p", subagentId: "s", direction: "tail", limit: 40 })).resolves.toMatchObject({
      rows: [],
      error: "This Paseo cannot read subagent timelines.",
    });
    const refusing: HostAccess = {
      available: () => true,
      connect: async () => ({ fetchProviderSubagentTimeline: async () => { throw new Error("Update the host to view subagent conversations."); }, close: async () => {} }) as never,
    };
    await expect(invoke(await registerHandlers(refusing), "tasks.subagent-timeline", { parentAgentId: "p", subagentId: "s", direction: "tail", limit: 40 })).resolves.toEqual({
      rows: [],
      error: "Update the host to view subagent conversations.",
    });
  });
});

describe("Tasks server parent origins", () => {
  it("hands the parent's archive to the watch without holding the hook, wakes it on a new agent, and answers its origins", async () => {
    vi.resetModules();
    const { registerTasksServer } = await import("../../server/tasks/register");
    const { createStopMarks } = await import("../../server/tasks/stop-marks");
    type Hook = (event: unknown, context: { paseo: PaseoApi }) => unknown;
    const hooks = new Map<string, Hook>();
    const handlers = new Map<string, Handler>();
    const server = {
      registerSettings() {},
      addHook(name: string, hook: Hook) {
        hooks.set(name, hook);
        return () => {};
      },
      handle(contract: { name: string }, handler: Handler) {
        handlers.set(contract.name, handler);
      },
    } as unknown as PluginServerContext;
    // The re-reads after an archive run for seconds: the hook must not wait for them.
    const watch = {
      ensure: vi.fn(async () => {}),
      archived: vi.fn(() => new Promise<void>(() => {})),
      read: vi.fn(async () => ({ version: "v2", origins: [{ agentId: "child", parentAgentId: "parent" }] })),
      stop: vi.fn(),
    };
    registerTasksServer(server, createStopMarks(join(tempRoot, "tasks-stops.json")), undefined, noHost, createStopMarks(join(tempRoot, "tasks-reads.json")), undefined, watch, createStopMarks(join(tempRoot, "tasks-unreads.json")));
    const paseo = {} as PaseoApi;
    await hooks.get("agent.archive.after")!({ agent: { id: "parent" }, archivedAt: "2026-11-05T06:27:39.958Z" }, { paseo });
    expect(watch.archived).toHaveBeenCalledWith(paseo, "parent", "2026-11-05T06:27:39.958Z");
    await hooks.get("agent.create.after")!({ agent: { id: "child", parentAgentId: "parent" } }, { paseo });
    expect(watch.ensure).toHaveBeenCalledWith(paseo);
    await expect(handlers.get("tasks.parent-origins")!({ since: "v1" }, { paseo })).resolves.toEqual({ version: "v2", origins: [{ agentId: "child", parentAgentId: "parent" }] });
    expect(watch.read).toHaveBeenCalledWith(paseo, "v1");
  });

  it("batches ordinary marks and parent origins without provider marks", async () => {
    const handlers = await registerHandlers();
    await invoke(handlers, "tasks.unread", { agentIds: ["agent-a"] });
    await invoke(handlers, "tasks.read-subagent", { parentAgentId: "parent", id: "a", updatedAt: "2026-11-05T06:27:39.958Z" });
    const read = (name: string, input = {}) => handlers.get(name)!(input, {} as { paseo: PaseoApi });
    const origins = await read("tasks.parent-origins") as { version: string };
    expect(await read("tasks.reads")).toMatchObject({ reads: [{ agentId: expect.any(String) }] });
    expect(await read("tasks.sync")).toEqual({
      reads: [],
      ...await read("tasks.unreads", { agentOnly: true }) as object,
      origins,
    });
    const next = await read("tasks.sync", { originsSince: origins.version });
    expect(next).toMatchObject({ origins: { origins: null } });
  });

  it("gates subagent and parent-origin watches on tasks.enabled and stops them when disabled (#64)", async () => {
    vi.resetModules();
    const { registerTasksServer } = await import("../../server/tasks/register");
    const { createStopMarks } = await import("../../server/tasks/stop-marks");
    type Hook = (event: unknown, context: { paseo: PaseoApi }) => unknown;
    type SettingsState = { status: "ready"; revision: string; values: { enabled: boolean } } | { status: "invalid"; revision: string; error: string };
    const hooks = new Map<string, Hook>();
    const handlers = new Map<string, Handler>();
    let current: SettingsState = { status: "ready", revision: "1", values: { enabled: false } };
    const listeners = new Set<(state: SettingsState) => void>();
    const emitSettings = (next: SettingsState) => {
      current = next;
      for (const listener of [...listeners]) listener(next);
    };
    const server = {
      registerSettings(definition: { id: string }) {
        if (definition.id !== "tasks") return { read: async () => ({ status: "ready", revision: "1", values: {} }), subscribe: () => () => {} };
        return {
          read: async () => current,
          subscribe(listener: (state: SettingsState) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        };
      },
      addHook(name: string, hook: Hook) {
        hooks.set(name, hook);
        return () => {};
      },
      handle(contract: { name: string }, handler: Handler) {
        handlers.set(contract.name, handler);
      },
    } as unknown as PluginServerContext;
    const subagents = {
      registry: {} as never,
      ensure: vi.fn(async () => {}),
      loaded: vi.fn(),
      read: vi.fn(async () => ({ version: "s1", subagents: [] })),
      dropParent: vi.fn(),
      stop: vi.fn(),
    };
    const parentOrigins = {
      ensure: vi.fn(async () => {}),
      archived: vi.fn(async () => {}),
      read: vi.fn(async () => ({ version: "p1", origins: [] })),
      stop: vi.fn(),
    };
    const readStore = createStopMarks(join(tempRoot, "tasks-reads.json"));
    const unreadStore = createStopMarks(join(tempRoot, "tasks-unreads.json"));
    const stop = registerTasksServer(
      server,
      createStopMarks(join(tempRoot, "tasks-stops.json")),
      subagents,
      noHost,
      readStore,
      undefined,
      parentOrigins,
      unreadStore,
    );
    const paseo = {} as PaseoApi;
    // With tasks.enabled = false, hooks and RPCs must not start either watch.
    await hooks.get("agent.turn.before")!({ agent: { id: "a1" } }, { paseo });
    await hooks.get("agent.open.before")!({ request: { agentId: "a1", purpose: "interactive", reason: "resume" } }, { paseo });
    await hooks.get("agent.create.after")!({ agent: { id: "a2" } }, { paseo });
    await hooks.get("agent.archive.after")!({ agent: { id: "a1" }, archivedAt: "2026-12-06T00:00:00.000Z" }, { paseo });
    await expect(handlers.get("tasks.subagents")!({}, { paseo })).resolves.toEqual({ version: "disabled", subagents: [] });
    await expect(handlers.get("tasks.subagents")!({ since: "disabled" }, { paseo })).resolves.toEqual({ version: "disabled", subagents: null });
    await expect(handlers.get("tasks.parent-origins")!({}, { paseo })).resolves.toEqual({ version: "disabled", origins: [] });
    await expect(handlers.get("tasks.sync")!({}, { paseo })).resolves.toMatchObject({
      origins: { version: "disabled", origins: [] },
    });
    expect(subagents.ensure).not.toHaveBeenCalled();
    expect(subagents.loaded).not.toHaveBeenCalled();
    expect(subagents.read).not.toHaveBeenCalled();
    expect(parentOrigins.ensure).not.toHaveBeenCalled();
    expect(parentOrigins.archived).not.toHaveBeenCalled();
    expect(parentOrigins.read).not.toHaveBeenCalled();

    // Turning tasks.enabled on allows hooks and RPCs to run again.
    emitSettings({ status: "ready", revision: "2", values: { enabled: true } });
    await hooks.get("agent.turn.before")!({ agent: { id: "a1" } }, { paseo });
    await hooks.get("agent.open.before")!({ request: { agentId: "a1", purpose: "interactive", reason: "resume" } }, { paseo });
    await expect(handlers.get("tasks.subagents")!({}, { paseo })).resolves.toEqual({ version: "s1", subagents: [] });
    await expect(handlers.get("tasks.parent-origins")!({}, { paseo })).resolves.toEqual({ version: "p1", origins: [] });
    expect(subagents.ensure).toHaveBeenCalledWith(paseo);
    expect(subagents.loaded).toHaveBeenCalledWith(paseo, "a1");
    expect(subagents.read).toHaveBeenCalledTimes(1);
    expect(parentOrigins.ensure).toHaveBeenCalledWith(paseo);
    expect(parentOrigins.read).toHaveBeenCalledTimes(1);

    parentOrigins.ensure.mockClear();
    await expect(handlers.get("tasks.sync")!({ originsSince: "p0" }, { paseo })).resolves.toMatchObject({
      origins: { version: "p1", origins: [] },
    });
    expect(parentOrigins.ensure).toHaveBeenCalledWith(paseo);
    expect(parentOrigins.read).toHaveBeenLastCalledWith(undefined, "p0");
    expect(subagents.read).toHaveBeenCalledTimes(1);

    // One stalled field must not block or clear either of the other two.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (const field of ["reads", "unreads", "origins"] as const) {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        if (field === "origins") parentOrigins.read.mockImplementationOnce(async () => { await gate; return { version: "p2", origins: [] }; });
        else vi.spyOn(field === "reads" ? readStore : unreadStore, "list").mockImplementationOnce(async () => { await gate; return []; });
        const pending = handlers.get("tasks.sync")!({ originsSince: "p0" }, { paseo });
        await vi.advanceTimersByTimeAsync(2_000);
        const response = await Promise.race([pending, new Promise((resolve) => setImmediate(() => resolve("blocked")))]);
        release();
        expect(response).toEqual({ reads: [], unreads: [], origins: { version: "p1", origins: [] }, [field]: null });
        expect(error).toHaveBeenCalledWith("[better-paseo] tasks.sync", field, expect.any(Error));
      }
    } finally {
      vi.useRealTimers();
      error.mockRestore();
    }

    // Turning tasks.enabled back off stops both watches immediately.
    subagents.stop.mockClear();
    parentOrigins.stop.mockClear();
    emitSettings({ status: "ready", revision: "3", values: { enabled: false } });
    expect(subagents.stop).toHaveBeenCalledTimes(1);
    expect(parentOrigins.stop).toHaveBeenCalledTimes(1);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("handles settings read/subscribe races, read errors, invalid states, no-subscribe hosts, and teardown safely (#64)", async () => {
    vi.resetModules();
    const { registerTasksServer } = await import("../../server/tasks/register");
    const { createStopMarks } = await import("../../server/tasks/stop-marks");
    type Hook = (event: unknown, context: { paseo: PaseoApi }) => unknown;
    type SettingsState = { status: "ready"; revision: string; values: { enabled: boolean } } | { status: "invalid"; revision: string; error: string };

    // Case 1: subscribe update arrives before initial read settles, plus teardown while a read is in flight.
    {
      const handlers = new Map<string, Handler>();
      const hooks = new Map<string, Hook>();
      const listeners = new Set<(state: SettingsState) => void>();
      let resolveRead!: (state: SettingsState) => void;
      const read = vi.fn(() => new Promise<SettingsState>((resolve) => { resolveRead = resolve; }));
      const server = {
        registerSettings(definition: { id: string }) {
          if (definition.id !== "tasks") return { read: async () => ({ status: "ready", revision: "1", values: {} }), subscribe: () => () => {} };
          return {
            read,
            subscribe(listener: (state: SettingsState) => void) {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          };
        },
        addHook(name: string, hook: Hook) { hooks.set(name, hook); return () => {}; },
        handle(contract: { name: string }, handler: Handler) { handlers.set(contract.name, handler); },
      } as unknown as PluginServerContext;
      const subagents = { registry: {} as never, ensure: vi.fn(async () => {}), loaded: vi.fn(), read: vi.fn(async () => ({ version: "s1", subagents: [] })), dropParent: vi.fn(), stop: vi.fn() };
      const parentOrigins = { ensure: vi.fn(async () => {}), archived: vi.fn(async () => {}), read: vi.fn(async () => ({ version: "p1", origins: [] })), stop: vi.fn() };
      const stop = registerTasksServer(server, createStopMarks(join(tempRoot, "race-stops.json")), subagents, noHost, createStopMarks(join(tempRoot, "race-reads.json")), undefined, parentOrigins, createStopMarks(join(tempRoot, "race-unreads.json")));
      const paseo = {} as PaseoApi;

      // Start an RPC that triggers initial read, then emit subscribe(disabled) before read resolves true.
      const pendingRpc = handlers.get("tasks.subagents")!({}, { paseo });
      for (const l of listeners) l({ status: "ready", revision: "2", values: { enabled: false } });
      resolveRead({ status: "ready", revision: "1", values: { enabled: true } });
      await expect(pendingRpc).resolves.toEqual({ version: "disabled", subagents: [] });
      expect(subagents.read).not.toHaveBeenCalled();

      // Invalid settings state disables watches.
      for (const l of listeners) l({ status: "invalid", revision: "3", error: "broken" });
      await expect(handlers.get("tasks.parent-origins")!({}, { paseo })).resolves.toEqual({ version: "disabled", origins: [] });
      expect(parentOrigins.read).not.toHaveBeenCalled();

      stop();
    }

    // Case 2: teardown during an in-flight read does not restart watches when the read resolves enabled.
    {
      const handlers = new Map<string, Handler>();
      const hooks = new Map<string, Hook>();
      let resolveRead!: (state: SettingsState) => void;
      const server = {
        registerSettings(definition: { id: string }) {
          if (definition.id !== "tasks") return { read: async () => ({ status: "ready", revision: "1", values: {} }) };
          return { read: () => new Promise<SettingsState>((resolve) => { resolveRead = resolve; }) };
        },
        addHook(name: string, hook: Hook) { hooks.set(name, hook); return () => {}; },
        handle(contract: { name: string }, handler: Handler) { handlers.set(contract.name, handler); },
      } as unknown as PluginServerContext;
      const subagents = { registry: {} as never, ensure: vi.fn(async () => {}), loaded: vi.fn(), read: vi.fn(async () => ({ version: "s1", subagents: [] })), dropParent: vi.fn(), stop: vi.fn() };
      const parentOrigins = { ensure: vi.fn(async () => {}), archived: vi.fn(async () => {}), read: vi.fn(async () => ({ version: "p1", origins: [] })), stop: vi.fn() };
      const stop = registerTasksServer(server, createStopMarks(join(tempRoot, "stop-stops.json")), subagents, noHost, createStopMarks(join(tempRoot, "stop-reads.json")), undefined, parentOrigins, createStopMarks(join(tempRoot, "stop-unreads.json")));
      const paseo = {} as PaseoApi;
      const pendingRpc = handlers.get("tasks.subagents")!({}, { paseo });
      await hooks.get("agent.turn.before")!({ agent: { id: "a1" } }, { paseo });
      stop();
      resolveRead({ status: "ready", revision: "1", values: { enabled: true } });
      await expect(pendingRpc).resolves.toEqual({ version: "disabled", subagents: [] });
      await Promise.resolve();
      expect(subagents.ensure).not.toHaveBeenCalled();
      expect(subagents.read).not.toHaveBeenCalled();
    }

    // Case 3: host without subscribe re-reads on every call, and transient read failure keeps prior/default enabled state.
    {
      const handlers = new Map<string, Handler>();
      let mode: "off" | "on" | "throw" = "off";
      const server = {
        registerSettings(definition: { id: string }) {
          if (definition.id !== "tasks") return { read: async () => ({ status: "ready", revision: "1", values: {} }) };
          return {
            read: async () => {
              if (mode === "throw") throw new Error("transient");
              return { status: "ready", revision: "1", values: { enabled: mode === "on" } };
            },
          };
        },
        addHook() { return () => {}; },
        handle(contract: { name: string }, handler: Handler) { handlers.set(contract.name, handler); },
      } as unknown as PluginServerContext;
      const subagents = { registry: {} as never, ensure: vi.fn(async () => {}), loaded: vi.fn(), read: vi.fn(async () => ({ version: "s1", subagents: [] })), dropParent: vi.fn(), stop: vi.fn() };
      const parentOrigins = { ensure: vi.fn(async () => {}), archived: vi.fn(async () => {}), read: vi.fn(async () => ({ version: "p1", origins: [] })), stop: vi.fn() };
      const stop = registerTasksServer(server, createStopMarks(join(tempRoot, "nosub-stops.json")), subagents, noHost, createStopMarks(join(tempRoot, "nosub-reads.json")), undefined, parentOrigins, createStopMarks(join(tempRoot, "nosub-unreads.json")));
      const paseo = {} as PaseoApi;
      await expect(handlers.get("tasks.subagents")!({}, { paseo })).resolves.toEqual({ version: "disabled", subagents: [] });
      mode = "on";
      await expect(handlers.get("tasks.subagents")!({}, { paseo })).resolves.toEqual({ version: "s1", subagents: [] });
      mode = "throw";
      await expect(handlers.get("tasks.subagents")!({}, { paseo })).resolves.toEqual({ version: "s1", subagents: [] });
      mode = "off";
      await expect(handlers.get("tasks.subagents")!({}, { paseo })).resolves.toEqual({ version: "disabled", subagents: [] });
      stop();
    }
  });
});

it("shares only board presentation and code with workspace readers", async () => {
  const { registerTasksServer } = await import("../../server/tasks/register");
  const handlers = new Map<string, Handler>();
  const shared: string[] = [];
  const stop = registerTasksServer({
    registerSettings: () => ({ read: async () => ({ status: "ready", values: { enabled: true } }) }),
    addHook: () => () => {},
    handle(contract: { name: string; permissions?: string[] }, handler: Handler) {
      handlers.set(contract.name, handler);
      if (contract.permissions?.includes("workspace.read")) shared.push(contract.name);
    },
  } as never);
  try {
    expect(shared.sort()).toEqual(["tasks.access", "tasks.access.watch", "tasks.chunk"]);
    const { tasksChunkRpc, tasksAccessRpc } = await import("../../shared/tasks-rpc");
    expect(tasksChunkRpc).toMatchObject({ permissions: expect.arrayContaining(["daemon.manage", "workspace.read"]) });
    expect(tasksAccessRpc).toMatchObject({ permissions: ["workspace.read"] });
    const access = handlers.get("tasks.access")!;
    for (const [permissions, expected] of [
      [["workspace.read"], "read"], [["workspace.read", "workspace.write"], "write"],
      [["daemon.manage"], "invalid"],
      [["daemon.manage", "workspace.read"], "read"],
      [["daemon.manage", "workspace.read", "workspace.write"], "owner"],
    ] as const) {
      const result = await access({}, { account: { permissions } } as never);
      expect(result).toMatchObject(expected === "invalid" ? { status: "invalid" } :
        { status: "ready", access: expected, scoped: true, values: { enabled: true } });
    }
    expect(await access({}, {} as never)).toMatchObject({ access: "owner" });
    const push = vi.fn(async () => {});
    for (let index = 0; index < 2; index++) {
      const connection = new AbortController();
      await handlers.get("tasks.access.watch")!({}, { account: { id: "fixture" }, signal: connection.signal, push } as never);
      connection.abort();
    }
    expect(push).toHaveBeenCalledTimes(2);
    const manager = { account: { permissions: ["daemon.manage"] } };
    for (const name of ["conversation-search", "availability", "session-tokens", "session-tokens.watch", "subagents",
      "subagent-timeline", "sync", "reads", "unreads", "stopped", "parent-origins", "error-dismissals",
      "subagent-marks", "subagent-archives", "labels", "project-icons"]) {
      await expect(async () => handlers.get("tasks." + name)!({}, manager as never)).rejects.toThrow("workspace.read");
    }
    const restricted = { account: { permissions: ["daemon.manage", "workspace.read"] } };
    for (const name of ["tasks.stop", "tasks.read", "tasks.rename", "tasks.unarchive", "tasks.dismiss-error"]) {
      await expect(handlers.get(name)!({ agentIds: [], agentId: "task" }, restricted as never)).rejects.toThrow("workspace.write");
    }
  } finally {
    stop();
  }
});
