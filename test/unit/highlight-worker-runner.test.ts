import { afterEach, describe, expect, it, vi } from "vitest";
import { createHighlightService, type HighlightService, type StartWorker, type WorkerEvents } from "../../server/highlight-service";
import type { WorkerJob } from "../../server/highlight-protocol";

// How the server drives its highlight worker (`server/highlight-service.ts`),
// against a scripted worker: when it starts one, what happens at each
// deadline, and that a terminated worker's late events change nothing.

interface FakeWorker {
  events: WorkerEvents;
  jobs: WorkerJob[];
  terminated: boolean;
  ready(loaded?: string[]): void;
  reply(job: WorkerJob, text?: string): void;
}

function fakeWorkers(): { start: StartWorker; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const start: StartWorker = (_source, events) => {
    const worker: FakeWorker = {
      events,
      jobs: [],
      terminated: false,
      ready: (loaded = ["typescript", "ts"]) => events.message({ type: "ready", loaded }),
      reply: (job, text = job.code) => events.message({ type: "result", id: job.id, lines: [[{ text, color: "#ff0000" }]], complete: true }),
    };
    workers.push(worker);
    return {
      post: (job) => worker.jobs.push(job),
      terminate: () => { worker.terminated = true; },
    };
  };
  return { start, workers };
}

/** Lets pending promise callbacks run without moving the fake clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

let service: HighlightService | undefined;
afterEach(() => {
  service?.close();
  service = undefined;
  vi.useRealTimers();
});

const ts = (code: string) => ({ code, language: "ts", dark: true });
const PLAIN = (code: string) => ({ lines: [[{ text: code, color: null }]], language: null, theme: "github-dark-default" });

describe("highlight worker runner", () => {
  it("starts the worker on the first block and hands it one job at a time", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start });
    expect(workers).toHaveLength(0);

    const first = service.highlight(ts("a"));
    const second = service.highlight(ts("b"));
    await settle();
    expect(workers).toHaveLength(1);
    workers[0]!.ready();
    await settle();
    expect(workers[0]!.jobs.map((job) => job.code)).toEqual(["a"]);
    workers[0]!.reply(workers[0]!.jobs[0]!);
    await settle();
    expect(workers[0]!.jobs.map((job) => job.code)).toEqual(["a", "b"]);
    workers[0]!.reply(workers[0]!.jobs[1]!);
    expect((await first).language).toBe("typescript");
    expect((await second).lines).toEqual([[{ text: "b", color: "#ff0000" }]]);
    expect(workers).toHaveLength(1);
  });

  it("answers unhighlighted and waits before starting again when the worker does not get ready in time", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start, startupDeadlineMs: 1_000, restartDelayMs: 60_000 });
    const answer = service.highlight(ts("a"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await answer).toEqual(PLAIN("a"));
    expect(workers[0]!.terminated).toBe(true);

    // Within the delay no worker starts and blocks come back at once.
    expect(await service.highlight(ts("b"))).toEqual(PLAIN("b"));
    expect(workers).toHaveLength(1);
    // A failed start is not the block's fault, so it is not remembered.
    await vi.advanceTimersByTimeAsync(60_000);
    const later = service.highlight(ts("a"));
    await settle();
    expect(workers).toHaveLength(2);
    workers[1]!.ready();
    await settle();
    workers[1]!.reply(workers[1]!.jobs[0]!);
    expect((await later).language).toBe("typescript");
  });

  it("treats a worker that cannot build its highlighter, or cannot be created, as a failed start", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start });
    const answer = service.highlight(ts("a"));
    await settle();
    workers[0]!.events.message({ type: "failed", message: "no grammars" });
    expect(await answer).toEqual(PLAIN("a"));
    expect(workers[0]!.terminated).toBe(true);
    service.close();

    let calls = 0;
    service = createHighlightService({ workerSource: "worker", start: () => { calls += 1; throw new Error("no threads"); } });
    expect(await service.highlight(ts("a"))).toEqual(PLAIN("a"));
    expect(await service.highlight(ts("b"))).toEqual(PLAIN("b"));
    expect(calls).toBe(1);
  });

  it("terminates a worker past the job deadline, remembers the block, and ignores what the old worker sends later", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start, jobDeadlineMs: 5_000 });
    const slow = service.highlight(ts("slow"));
    const next = service.highlight(ts("next"));
    await settle();
    workers[0]!.ready();
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await slow).toEqual(PLAIN("slow"));
    expect(workers[0]!.terminated).toBe(true);

    // The block behind it goes to a fresh worker.
    expect(workers).toHaveLength(2);
    workers[1]!.ready();
    await settle();
    expect(workers[1]!.jobs.map((job) => job.code)).toEqual(["next"]);

    // The old worker's late reply and exit reach nothing.
    workers[0]!.reply(workers[0]!.jobs[0]!, "late");
    workers[0]!.events.exit();
    await settle();
    expect(workers[1]!.terminated).toBe(false);
    workers[1]!.reply(workers[1]!.jobs[0]!);
    expect((await next).language).toBe("typescript");

    // Asked again, the slow block comes back unhighlighted without a job.
    expect(await service.highlight(ts("slow"))).toEqual(PLAIN("slow"));
    expect(workers[1]!.jobs).toHaveLength(1);
  });

  it("answers a block that waits too long behind others unhighlighted, without remembering it", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start, jobDeadlineMs: 5_000, queueDeadlineMs: 2_000 });
    service.highlight(ts("first"));
    const waiting = service.highlight(ts("waiting"));
    await settle();
    workers[0]!.ready();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await waiting).toEqual(PLAIN("waiting"));
    expect(workers[0]!.jobs.map((job) => job.code)).toEqual(["first"]);
    workers[0]!.reply(workers[0]!.jobs[0]!);
    await settle();

    const again = service.highlight(ts("waiting"));
    await settle();
    expect(workers[0]!.jobs.map((job) => job.code)).toEqual(["first", "waiting"]);
    workers[0]!.reply(workers[0]!.jobs[1]!);
    expect((await again).language).toBe("typescript");
  });

  it("fails the job of a worker that exits during it, and starts a fresh worker for the next block", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start });
    const doomed = service.highlight(ts("doomed"));
    await settle();
    workers[0]!.ready();
    await settle();
    workers[0]!.events.exit();
    expect(await doomed).toEqual(PLAIN("doomed"));

    const next = service.highlight(ts("next"));
    await settle();
    expect(workers).toHaveLength(2);
    workers[1]!.ready();
    await settle();
    workers[1]!.reply(workers[1]!.jobs[0]!);
    expect((await next).language).toBe("typescript");
  });

  it("starts a fresh worker without a delay after an idle worker exits", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start });
    const first = service.highlight(ts("a"));
    await settle();
    workers[0]!.ready();
    await settle();
    workers[0]!.reply(workers[0]!.jobs[0]!);
    await first;
    workers[0]!.events.exit();

    const next = service.highlight(ts("b"));
    await settle();
    expect(workers).toHaveLength(2);
    workers[1]!.ready();
    await settle();
    workers[1]!.reply(workers[1]!.jobs[0]!);
    expect((await next).language).toBe("typescript");
  });

  it("does not ask the worker for plain text or a block past the size guards", async () => {
    vi.useFakeTimers();
    const { start, workers } = fakeWorkers();
    service = createHighlightService({ workerSource: "worker", start });
    const plain = service.highlight({ code: "x", language: "text", dark: true });
    await settle();
    workers[0]!.ready();
    expect(await plain).toEqual(PLAIN("x"));
    const long = "a".repeat(1_001);
    expect((await service.highlight(ts(long))).lines).toEqual([[{ text: long, color: null }]]);
    expect(workers[0]!.jobs).toEqual([]);
  });
});
