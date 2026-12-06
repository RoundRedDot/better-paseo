import { Worker } from "node:worker_threads";
import type { HighlightLine } from "../shared/highlight-rpc";
import { buildEngine, type HighlightEngine } from "./highlight-dependencies";
import {
  DARK_THEME,
  LIGHT_THEME,
  plainLines,
  resolveLanguage,
  tokenizeBlock,
  tooBigToHighlight,
  type TokenizedBlock,
} from "./highlight";
import type { WorkerJob, WorkerReply } from "./highlight-protocol";

// `highlight.tokens` on the server side.
//
// An install highlights in a worker thread (`server/highlight-worker.ts`). A
// TextMate pattern can backtrack without end on ordinary code (#95), and
// Shiki's time limit cannot interrupt a regex match in progress, so on the
// plugin's own event loop one such block froze every RPC and lifecycle hook
// the plugin serves until the daemon quit. In the worker it holds only the
// worker: each job gets a deadline, and a job that runs past it is answered
// unhighlighted, remembered as such, and the worker is terminated and started
// again for the next block.
//
// A checkout has no worker bundle (`HIGHLIGHT_WORKER` is null) and highlights
// in-process as before.

export interface HighlightRequest {
  code: string;
  language?: string;
  filename?: string;
  dark: boolean;
  diffBodyCode?: string;
}

export interface HighlightResponse {
  lines: HighlightLine[];
  diffLines?: HighlightLine[];
  language: string | null;
  theme: string;
}

/** How one block came out. `failed` is the block's own fault and is remembered; `skipped` is not. */
type Outcome =
  | { kind: "done"; block: TokenizedBlock }
  | { kind: "failed" }
  | { kind: "skipped" };

interface Backend {
  /** Every grammar name and alias the highlighter answers to, or null when it cannot highlight now. */
  loaded(): Promise<Set<string> | null>;
  tokenize(code: string, lang: string, theme: string): Promise<Outcome>;
  close(): void;
}

/** The events a highlight worker reports to its runner. */
export interface WorkerEvents {
  message(reply: WorkerReply): void;
  exit(): void;
}

/** A started highlight worker, as its runner drives it. */
export interface WorkerHandle {
  post(job: WorkerJob): void;
  terminate(): void;
}

export type StartWorker = (source: string, events: WorkerEvents) => WorkerHandle;

/**
 * A job may run this long once it reaches the worker. A 4000-line TypeScript
 * block, the largest the size guards let through, took 1.5 s on an M-series Mac.
 */
export const JOB_DEADLINE_MS = 5_000;
/** A new worker may take this long to load its grammars and say it is ready. */
export const STARTUP_DEADLINE_MS = 20_000;
/** A job may wait this long for the worker before it is answered unhighlighted, unremembered. */
export const QUEUE_DEADLINE_MS = 10_000;
/** After a worker fails to start, blocks come back unhighlighted for this long before the next start. */
export const RESTART_DELAY_MS = 60_000;

/**
 * The worker's heap cap. Its own heap holds the grammars, the themes and the
 * compiled patterns, well under this; a block that makes it grow past the cap
 * ends the worker, not the plugin.
 */
const WORKER_HEAP_MB = 512;

/** Starts the bundled worker with Node's `worker_threads`. */
export const startNodeWorker: StartWorker = (source, events) => {
  const worker = new Worker(source, { eval: true, resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB } });
  worker.on("message", (reply: WorkerReply) => events.message(reply));
  // An `error` event without a listener would throw on the plugin's thread;
  // `exit` follows it and is where the runner reacts.
  worker.on("error", () => {});
  worker.on("exit", () => events.exit());
  // Neither an idle worker nor one stuck in a pattern may hold the plugin
  // process open once Paseo asks it to stop. Last, because adding a `message`
  // listener refs the worker's port again.
  worker.unref();
  return {
    post: (job) => worker.postMessage(job),
    terminate: () => void worker.terminate(),
  };
};

/** A timer that never holds the plugin process open on its own. */
function later(run: () => void, ms: number): ReturnType<typeof setTimeout> {
  const timer = setTimeout(run, ms);
  // The client's DOM types make this a number; on the plugin's Node it is a
  // Timeout, and test fake timers return one too.
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

interface WorkerOptions {
  source: string;
  start?: StartWorker;
  jobDeadlineMs?: number;
  startupDeadlineMs?: number;
  queueDeadlineMs?: number;
  restartDelayMs?: number;
  now?: () => number;
}

interface Pending {
  job: WorkerJob;
  settle(outcome: Outcome): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Runs one worker at a time and hands it one job at a time, so each job's
 * deadline measures that job alone. Every event checks that it comes from the
 * current worker: a terminated worker can still post a reply or exit late.
 */
class WorkerBackend implements Backend {
  private readonly source: string;
  private readonly start: StartWorker;
  private readonly jobDeadlineMs: number;
  private readonly startupDeadlineMs: number;
  private readonly queueDeadlineMs: number;
  private readonly restartDelayMs: number;
  private readonly now: () => number;

  private worker: WorkerHandle | null = null;
  /** The current worker's grammars, once it is ready. */
  private grammars: Set<string> | null = null;
  private starting: Promise<Set<string> | null> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private finishStartup: ((loaded: Set<string> | null) => void) | null = null;
  private restartAt = 0;
  private readonly queue: Pending[] = [];
  private current: Pending | null = null;
  private nextId = 1;

  constructor(options: WorkerOptions) {
    this.source = options.source;
    this.start = options.start ?? startNodeWorker;
    this.jobDeadlineMs = options.jobDeadlineMs ?? JOB_DEADLINE_MS;
    this.startupDeadlineMs = options.startupDeadlineMs ?? STARTUP_DEADLINE_MS;
    this.queueDeadlineMs = options.queueDeadlineMs ?? QUEUE_DEADLINE_MS;
    this.restartDelayMs = options.restartDelayMs ?? RESTART_DELAY_MS;
    this.now = options.now ?? Date.now;
  }

  loaded(): Promise<Set<string> | null> {
    if (this.grammars) return Promise.resolve(this.grammars);
    if (this.starting) return this.starting;
    if (this.now() < this.restartAt) return Promise.resolve(null);
    return this.spawn();
  }

  tokenize(code: string, lang: string, theme: string): Promise<Outcome> {
    if (!this.worker && !this.starting && this.now() < this.restartAt) return Promise.resolve({ kind: "skipped" });
    return new Promise((resolve) => {
      const pending: Pending = {
        job: { id: this.nextId++, code, lang, theme },
        settle: resolve,
        timer: later(() => {
          const at = this.queue.indexOf(pending);
          if (at < 0) return;
          this.queue.splice(at, 1);
          resolve({ kind: "skipped" });
        }, this.queueDeadlineMs),
      };
      this.queue.push(pending);
      // A worker replaced after a deadline starts again for the jobs behind it.
      if (!this.worker && !this.starting) void this.spawn();
      this.pump();
    });
  }

  close(): void {
    this.restartAt = Number.POSITIVE_INFINITY;
    this.drop();
    this.failQueue();
  }

  private spawn(): Promise<Set<string> | null> {
    let worker: WorkerHandle | null = null;
    // Events and timers act only for the worker they belong to, and never
    // before `start` has returned it.
    const current = () => worker !== null && this.worker === worker;
    const starting = new Promise<Set<string> | null>((resolve) => {
      this.finishStartup = resolve;
    });
    this.starting = starting;
    this.startupTimer = later(() => {
      if (current()) this.startupFailed();
    }, this.startupDeadlineMs);
    try {
      worker = this.start(this.source, {
        message: (reply) => {
          if (current()) this.receive(reply);
        },
        exit: () => {
          if (current()) this.exited();
        },
      });
      this.worker = worker;
    } catch {
      this.startupFailed();
    }
    return starting;
  }

  private receive(reply: WorkerReply): void {
    switch (reply.type) {
      case "ready":
        this.grammars = new Set(reply.loaded);
        this.endStartup(this.grammars);
        this.pump();
        return;
      case "failed":
        this.startupFailed();
        return;
      case "result":
      case "error": {
        const current = this.current;
        if (!current || current.job.id !== reply.id) return;
        clearTimeout(current.timer);
        this.current = null;
        current.settle(reply.type === "result" ? { kind: "done", block: { lines: reply.lines, complete: reply.complete } } : { kind: "failed" });
        this.pump();
        return;
      }
    }
  }

  /** The worker ended on its own: out of memory, or a fault outside a job. */
  private exited(): void {
    if (!this.grammars) {
      this.startupFailed();
      return;
    }
    this.abandon();
  }

  private pump(): void {
    if (this.current || !this.grammars || !this.worker) return;
    const next = this.queue.shift();
    if (!next) return;
    clearTimeout(next.timer);
    this.current = next;
    next.timer = later(() => {
      if (this.current === next) this.abandon();
    }, this.jobDeadlineMs);
    this.worker.post(next.job);
  }

  /**
   * Gives up on the current worker: the job it holds fails and is remembered,
   * and the jobs behind it go to a fresh worker.
   */
  private abandon(): void {
    const current = this.current;
    this.current = null;
    this.drop();
    if (current) {
      clearTimeout(current.timer);
      current.settle({ kind: "failed" });
    }
    if (this.queue.length > 0) void this.spawn();
  }

  /** The worker could not start: everything waiting comes back unhighlighted, and no start is tried for a while. */
  private startupFailed(): void {
    this.restartAt = this.now() + this.restartDelayMs;
    this.drop();
    this.failQueue();
  }

  private failQueue(): void {
    for (const pending of this.queue.splice(0)) {
      clearTimeout(pending.timer);
      pending.settle({ kind: "skipped" });
    }
    const current = this.current;
    this.current = null;
    if (current) {
      clearTimeout(current.timer);
      current.settle({ kind: "skipped" });
    }
  }

  private endStartup(loaded: Set<string> | null): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
    const finish = this.finishStartup;
    this.finishStartup = null;
    this.starting = null;
    finish?.(loaded);
  }

  /** Terminates the current worker, if any, and forgets it. */
  private drop(): void {
    const worker = this.worker;
    this.worker = null;
    this.grammars = null;
    this.endStartup(null);
    worker?.terminate();
  }
}

/** Highlights on the plugin's own event loop: a checkout, which has no worker bundle. */
class InProcessBackend implements Backend {
  private engine: Promise<HighlightEngine> | null = null;
  private readonly warm = new Set<string>();

  async loaded(): Promise<Set<string> | null> {
    this.engine ??= buildEngine().catch((error: unknown) => {
      // Drop the memo so the next request retries. A promise that already
      // rejected would otherwise disable highlighting for the daemon's life.
      this.engine = null;
      throw error;
    });
    try {
      return (await this.engine).loaded;
    } catch {
      return null;
    }
  }

  async tokenize(code: string, lang: string, theme: string): Promise<Outcome> {
    try {
      const { highlighter } = await this.engine!;
      return { kind: "done", block: tokenizeBlock(highlighter, this.warm, code, lang, theme) };
    } catch {
      return { kind: "failed" };
    }
  }

  close(): void {}
}

/**
 * Holds the last few results.
 *
 * A chat timeline mounts the same code block again on every re-render and on
 * every scroll back, so without this the daemon re-tokenises text it has
 * already seen. The key covers everything that changes the output. Map
 * iteration yields the oldest insertion first, which is the entry to evict.
 * A block that failed is kept too, as unhighlighted, so a block that ran past
 * the deadline does not take the worker down again on every mount.
 */
const CACHE_LIMIT = 200;

interface Cached {
  lines: HighlightLine[];
  failed: boolean;
}

/** Fast 32-bit FNV-1a string hashing for compact cache keys. */
function fnv1a(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

export interface HighlightServiceOptions {
  /** The bundled worker (`HIGHLIGHT_WORKER`), or null to highlight in-process. */
  workerSource: string | null;
  start?: StartWorker;
  jobDeadlineMs?: number;
  startupDeadlineMs?: number;
  queueDeadlineMs?: number;
  restartDelayMs?: number;
  now?: () => number;
}

export interface HighlightService {
  highlight(input: HighlightRequest): Promise<HighlightResponse>;
  close(): void;
}

export function createHighlightService(options: HighlightServiceOptions): HighlightService {
  const backend: Backend = options.workerSource === null
    ? new InProcessBackend()
    : new WorkerBackend({ ...options, source: options.workerSource });
  const cache = new Map<string, Cached>();

  const remember = (key: string, entry: Cached) => {
    if (cache.size >= CACHE_LIMIT) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    cache.set(key, entry);
  };

  /** One block's lines; `failed` when it came back unhighlighted because the highlighter gave up on it. */
  async function block(code: string, lang: string | null, dark: boolean, theme: string): Promise<Cached> {
    if (lang === null || tooBigToHighlight(code)) return { lines: plainLines(code), failed: false };
    const key = `${dark ? "d" : "l"}:${lang}:${fnv1a(code)}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const outcome = await backend.tokenize(code, lang, theme);
    if (outcome.kind === "done") {
      const entry = { lines: outcome.block.lines, failed: false };
      // A partial result would keep its cold-start colours for the daemon's life.
      if (outcome.block.complete) remember(key, entry);
      return entry;
    }
    const entry = { lines: plainLines(code), failed: true };
    if (outcome.kind === "failed") remember(key, entry);
    return entry;
  }

  return {
    async highlight(input) {
      const theme = input.dark ? DARK_THEME : LIGHT_THEME;
      const plain = (): HighlightResponse => ({
        lines: plainLines(input.code),
        ...(input.diffBodyCode !== undefined ? { diffLines: plainLines(input.diffBodyCode) } : {}),
        language: null,
        theme,
      });
      try {
        const loaded = await backend.loaded();
        if (!loaded) return plain();
        const language = resolveLanguage(loaded, input.language, input.filename);
        const main = await block(input.code, language, input.dark, theme);
        let diffLines: HighlightLine[] | undefined;
        if (input.diffBodyCode !== undefined) {
          const diffLanguage = input.filename ? resolveLanguage(loaded, undefined, input.filename) : null;
          diffLines = (await block(input.diffBodyCode, diffLanguage, input.dark, theme)).lines;
        }
        return {
          lines: main.lines,
          ...(diffLines !== undefined ? { diffLines } : {}),
          // Null tells the client the text came back unhighlighted, so it
          // keeps its own colouring for the block.
          language: main.failed ? null : language,
          theme,
        };
      } catch {
        // A grammar fault must not kill the daemon, and the client still needs
        // its text, so any failure degrades to the unhighlighted rendering.
        return plain();
      }
    },
    close: () => backend.close(),
  };
}
