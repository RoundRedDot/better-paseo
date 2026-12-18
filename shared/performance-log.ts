import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const agentListReads = [
  "agents.list.history", "agents.list.historyPage", "agents.list.subscriptionPage",
  "agents.list.loadMore", "agents.list.rereadDone",
] as const;

export const boardMetrics = [
  ...agentListReads, "agents.list.subscribe", "agents.list.resubscribe", "agents.list.retry",
  "agents.refresh.removed", "agents.refresh.gone", "agents.refresh.confirm",
  "agents.refresh.history", "agents.refresh.subagentParent", "agents.refresh.parent",
  // Earlier clients report only the method name.
  "agents.list", "agents.refresh", "workspaces.list", "projects.list", "providers.snapshot",
  "agents.update", "workspaces.update", "board.refresh", "board.snapshot", "board.notify",
  "board.render", "card.render",
];

const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const metric = z.object({
  name: z.string().max(100),
  count: integer,
  failed: integer,
  timeout: integer,
  peak: integer,
  totalMs: integer,
  maxMs: integer,
  // Upper bounds in ms, followed by the overflow bucket.
  buckets: z.array(integer).min(12).max(12),
});
export type Metric = z.infer<typeof metric>;
export const limits = [1, 4, 8, 16, 32, 64, 128, 256, 512, 1000, 3000];
export const performanceLogRpc = defineRpc({
  name: "debug.performance.batch",
  input: z.object({
    platform: z.enum(["web", "ios", "android", "other"]),
    metrics: z.array(metric).max(128),
  }),
  output: z.object({ accepted: z.boolean() }),
});

function failedResult(value: unknown) {
  return value !== null && typeof value === "object" &&
    (("ok" in value && value.ok === false) || ("error" in value && !!value.error));
}

export function createRecorder() {
  const metrics = new Map<string, Metric>();
  const active = new Map<string, number>();
  let enabled = false;
  let generation = 0;

  function get(name: string) {
    let row = metrics.get(name);
    if (!row) {
      row = { name, count: 0, failed: 0, timeout: 0, peak: 0, totalMs: 0, maxMs: 0, buckets: Array(limits.length + 1).fill(0) };
      metrics.set(name, row);
    }
    return row;
  }

  function begin(name: string) {
    if (!enabled) return;
    const epoch = generation;
    const started = Date.now();
    const concurrent = (active.get(name) ?? 0) + 1;
    active.set(name, concurrent);
    const current = get(name);
    current.peak = Math.max(current.peak, concurrent);
    return (failed = false, timedOut = false) => {
      if (epoch !== generation) return;
      active.set(name, active.get(name)! - 1);
      const row = get(name);
      const ms = Math.max(0, Date.now() - started);
      row.count++;
      row.totalMs += ms;
      row.maxMs = Math.max(row.maxMs, ms);
      if (failed) row.failed++;
      if (timedOut) row.timeout++;
      const index = limits.findIndex((limit) => ms <= limit);
      row.buckets[index < 0 ? limits.length : index]!++;
    };
  }

  return {
    begin,
    count(name: string) {
      if (enabled) get(name).count++;
    },
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      generation++;
      metrics.clear();
      active.clear();
    },
    drain() {
      const rows = Array.from(metrics.values());
      metrics.clear();
      // Calls still in flight set the starting concurrency of the next window.
      for (const [name, count] of active) if (count) get(name).peak = count;
      return rows;
    },
    measure<T>(name: string, call: () => T): T {
      const end = begin(name);
      if (!end) return call();
      const fail = (error: unknown) => end(true, error instanceof Error && /timeout|timed out/i.test(error.name + " " + error.message));
      try {
        const result = call();
        if (result instanceof Promise) {
          void result.then((value) => end(failedResult(value)), fail);
        } else {
          end(failedResult(result));
        }
        return result;
      } catch (error) {
        fail(error);
        throw error;
      }
    },
  };
}
