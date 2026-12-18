import type { PluginServerContext } from "@getpaseo/plugin/server";
import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { boardMetrics, createRecorder, limits, performanceLogRpc, type Metric } from "../shared/performance-log";
import { pluginDataDir } from "./plugin-data";

export function createLogWriter(dir = pluginDataDir(), maxBytes = 5 * 1024 * 1024) {
  const path = join(dir, "performance.jsonl");
  let tail = Promise.resolve();
  return (source: string, metrics: Metric[], live: () => boolean) => {
    const line = JSON.stringify({ at: new Date().toISOString(), source, limits, metrics }) + "\n";
    const write = tail.then(async () => {
      if (!live()) return false;
      await mkdir(dir, { recursive: true });
      const size = await stat(path).then((file) => file.size, (error) => {
        if (error.code === "ENOENT") return 0;
        throw error;
      });
      if (!live()) return false;
      if (size + Buffer.byteLength(line) > maxBytes && size) await rename(path, path + ".1");
      if (!live()) return false;
      await appendFile(path, line, { mode: 0o600 });
      return true;
    });
    tail = write.then(() => {}, () => console.warn("[better-paseo] performance log write failed"));
    return write;
  };
}

type State = { status: "ready"; values: { performanceLog: boolean } } | { status: "invalid" };

export function startServerLog(host: PluginServerContext, settings: {
  read(): Promise<State>;
  subscribe?(listener: (state: State) => void): () => void;
}) {
  const recorder = createRecorder();
  const allowed = new Set(boardMetrics);
  const write = createLogWriter();
  let timer: ReturnType<typeof setInterval> | undefined;
  let revision = 0;
  function append(source: string, metrics: Metric[]) {
    const current = revision;
    return write(source, metrics, () => timer !== undefined && current === revision);
  }
  function sync(state: State) {
    const enabled = state.status === "ready" && state.values.performanceLog;
    if (revision && enabled === (timer !== undefined)) return;
    revision++;
    recorder.setEnabled(enabled);
    if (enabled && !timer) timer = setInterval(() => {
      const rows = recorder.drain();
      if (rows.length) void append("server", rows);
    }, 5000);
    if (!enabled) {
      clearInterval(timer);
      timer = undefined;
    }
  }
  const unsubscribe = settings.subscribe?.(sync);
  void settings.read().then((state) => {
    if (!revision) sync(state);
  }, () => console.warn("[better-paseo] performance settings read failed"));
  host.handle(performanceLogRpc, async ({ platform, metrics }) => {
    if (!timer) return { accepted: false };
    const rows = metrics.filter((row) => allowed.has(row.name));
    return { accepted: rows.length > 0 && await append(platform, rows) };
  });
  // The SDK overloads handle for subscriptions. Leave their lifecycle untouched.
  const handle = ((contract, handler) => {
    if ("event" in contract) return host.handle(contract, handler);
    allowed.add(contract.name);
    host.handle(contract, (input, context) => recorder.measure(contract.name, () => handler(input, context)));
  }) as (...args: Parameters<PluginServerContext["handle"]>) => void;
  return {
    server: Object.create(host, { handle: { value: handle } }) as PluginServerContext,
    stop() {
      unsubscribe?.();
      sync({ status: "invalid" });
    },
  };
}
