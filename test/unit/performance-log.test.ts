import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createLogWriter, startServerLog } from "../../server/performance-log";
import { createRecorder, performanceLogRpc } from "../../shared/performance-log";
import { preferencesSchema } from "../../shared/preferences-settings";

vi.mock("react-native", async () => import("./helpers/rn-mock"));
vi.mock("../../client/preferences", () => ({
  getEnhancerPreferences: () => ({ performanceLog: true }),
  subscribeEnhancerPreferences: () => () => {},
}));

it("backs off failed performance batches and warns again only after recovery", async () => {
  const { startPerformanceLog } = await import("../../client/debug/performance-log");
  const { performanceLog } = await import("../../client/debug/metrics");
  vi.useFakeTimers();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const rpc = vi.fn().mockRejectedValue(new Error("offline"));
  const log = startPerformanceLog({ rpc } as unknown as Parameters<typeof startPerformanceLog>[0]);
  try {
    for (const calls of [1, 1, 2, 2, 2, 2]) {
      performanceLog.count("board.notify");
      await vi.advanceTimersByTimeAsync(5000);
      expect(rpc).toHaveBeenCalledTimes(calls);
    }
    expect(warn).toHaveBeenCalledExactlyOnceWith("[better-paseo] performance batch failed");
    rpc.mockResolvedValueOnce({ accepted: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(rpc).toHaveBeenCalledTimes(3);
    performanceLog.count("board.notify");
    await vi.advanceTimersByTimeAsync(5000);
    expect(rpc).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledTimes(2);
  } finally {
    log.stop();
    warn.mockRestore();
    vi.useRealTimers();
  }
});

it("defaults off and preserves promise identity and completion order across toggles", async () => {
  expect(preferencesSchema.parse({}).performanceLog).toBe(false);
  const log = createRecorder();
  log.count("board.notify");
  expect(log.drain()).toEqual([]);
  log.setEnabled(true);
  let release!: () => void;
  const old = new Promise<void>((resolve) => { release = resolve; });
  expect(log.measure("agents.list", () => old)).toBe(old);
  log.setEnabled(false);
  log.setEnabled(true);
  const order: string[] = [];
  const result = Promise.resolve("private");
  log.measure("agents.list", () => result).then(() => order.push("new"));
  queueMicrotask(() => order.push("next"));
  release();
  await old;
  expect(order).toEqual(["new", "next"]);
  expect(log.drain()).toMatchObject([{ name: "agents.list", count: 1, peak: 1 }]);
});

it("counts overlapping calls and failures without persisting payloads or error text", async () => {
  const log = createRecorder();
  log.setEnabled(true);
  await Promise.allSettled([
    log.measure("tasks.labels", () => Promise.reject(new Error("timeout private"))),
    log.measure("tasks.labels", () => Promise.resolve({ error: "private" })),
  ]);
  const metrics = log.drain();
  expect(metrics).toMatchObject([{ count: 2, failed: 2, timeout: 1, peak: 2 }]);
  expect(metrics[0]!.buckets.reduce((a, b) => a + b)).toBe(2);
  const input = performanceLogRpc.input.parse({ platform: "web", metrics: [{ ...metrics[0], text: "private" }] });
  expect(JSON.stringify(input)).not.toContain("private");
  expect(log.drain()).toEqual([]);
});

it("serializes rotation, retains only the last two files and discards disabled writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bp-log-"));
  try {
    const write = createLogWriter(dir, 1);
    await Promise.all(["first", "second", "third"].map((name) => write(name, [], () => true)));
    expect(await write("disabled", [], () => false)).toBe(false);
    const path = join(dir, "performance.jsonl");
    expect(JSON.parse(await readFile(path, "utf8")).source).toBe("third");
    expect(JSON.parse(await readFile(path + ".1", "utf8")).source).toBe("second");
  } finally {
    await rm(dir, { recursive: true });
  }
});

it("gates client and server batches on host settings and excludes unknown names and the logging RPC", async () => {
  const home = await mkdtemp(join(tmpdir(), "bp-log-"));
  vi.stubEnv("PASEO_HOME", home);
  vi.useFakeTimers();
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const host = {
    handle(contract: { name: string }, handler: (input: unknown) => Promise<unknown>) {
      handlers.set(contract.name, handler);
    },
  } as unknown as Parameters<typeof startServerLog>[0];
  type Ready = { status: "ready"; values: { performanceLog: boolean } };
  let notify!: (state: Ready) => void;
  const state = (performanceLog: boolean): Ready => ({ status: "ready", values: { performanceLog } });
  const { server, stop } = startServerLog(host, {
    read: async () => state(false),
    subscribe(listener) { notify = listener; return () => {}; },
  });
  const { perfDumpRpc } = await import("../../shared/perf-rpc");
  server.handle(perfDumpRpc, () => ({ path: "private", error: null }));
  const log = createRecorder();
  log.setEnabled(true);
  log.count("private");
  log.count("agents.list.historyPage");
  log.count("agents.refresh.confirm");
  log.count("agents.refresh.private");
  log.count("board.notify");
  const input = { platform: "web", metrics: log.drain() };
  const send = handlers.get(performanceLogRpc.name)!;
  try {
    expect(await send(input)).toEqual({ accepted: false });
    notify(state(true));
    await handlers.get(perfDumpRpc.name)!({});
    await vi.advanceTimersByTimeAsync(5000);
    const queued = send(input);
    notify(state(true));
    expect(await queued).toEqual({ accepted: true });
    notify(state(false));
    expect(await send(input)).toEqual({ accepted: false });
    const lines = await readFile(join(home, "plugin-data/better-paseo/performance.jsonl"), "utf8");
    expect(lines).not.toContain("private");
    expect(lines).not.toContain(performanceLogRpc.name);
    expect(lines).toContain(perfDumpRpc.name);
    expect(lines).toContain("board.notify");
    expect(lines).toContain("agents.list.historyPage");
    expect(lines).toContain("agents.refresh.confirm");
    expect(lines.trim().split("\n")).toHaveLength(2);
  } finally {
    stop();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await rm(home, { recursive: true });
  }
});

it("attributes peak concurrency to each batch even when calls finish out of order", () => {
  const log = createRecorder();
  log.setEnabled(true);
  const first = log.begin("agents.list")!;
  const second = log.begin("agents.list")!;
  first();
  expect(log.drain()).toMatchObject([{ count: 1, peak: 2 }]);
  second();
  expect(log.drain()).toMatchObject([{ count: 1, peak: 1 }]);
  expect(log.drain()).toEqual([]);
});
