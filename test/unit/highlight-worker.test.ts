import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHighlightService, type HighlightService, type StartWorker, startNodeWorker } from "../../server/highlight-service";

// #95: a TextMate pattern can backtrack without end on ordinary code, and
// Shiki's time limit cannot interrupt a regex match in progress. An install
// tokenises in a worker thread (`server/highlight-service.ts`), so such a
// block holds the worker only: the plugin's own thread keeps serving, the
// block comes back unhighlighted at the deadline, and the next block goes to
// a fresh worker.

const root = path.resolve(__dirname, "../..");
const HANG = "__never_returns__";

/**
 * The worker as an install bundles it (`server/highlight-worker.ts`), with
 * Shiki's tokeniser made to spin forever on a block that holds `HANG`: a
 * stand-in for a regex that never returns, which no timer on that thread can
 * interrupt either.
 */
let workerSource: string;
beforeAll(async () => {
  const realCore = createRequire(path.join(root, "package.json")).resolve("@shikijs/core");
  const result = await build({
    absWorkingDir: root, entryPoints: ["server/highlight-worker.ts"], bundle: true,
    platform: "node", format: "cjs", target: "es2022", write: false,
    plugins: [{ name: "hanging-core", setup(b) {
      b.onResolve({ filter: /^@shikijs\/core$/ }, () => ({ path: "hanging-core", namespace: "hang" }));
      b.onLoad({ filter: /.*/, namespace: "hang" }, () => ({ resolveDir: root, loader: "js", contents: `
        export * from ${JSON.stringify(realCore)};
        import { createHighlighterCore as create } from ${JSON.stringify(realCore)};
        export async function createHighlighterCore(options) {
          const highlighter = await create(options);
          const tokenize = highlighter.codeToTokens;
          highlighter.codeToTokens = (code, opts) => {
            if (code.includes(${JSON.stringify(HANG)})) for (;;) {}
            return tokenize(code, opts);
          };
          return highlighter;
        }` }));
    } }],
  });
  workerSource = result.outputFiles[0]!.text;
}, 60_000);

let service: HighlightService | undefined;
afterEach(() => {
  service?.close();
  service = undefined;
});

/** Counts the workers started, so a test can tell a fresh worker from the same one. */
function counting(): { start: StartWorker; started: () => number } {
  let started = 0;
  return {
    start: (source, events) => {
      started += 1;
      return startNodeWorker(source, events);
    },
    started: () => started,
  };
}

const colored = (lines: { color: string | null }[][]) => lines.flat().some((token) => token.color !== null);

describe("highlight worker", () => {
  it("highlights in the worker", async () => {
    service = createHighlightService({ workerSource });
    const answer = await service.highlight({ code: "const a: number = 1;", language: "ts", dark: true });
    expect(answer.language).toBe("typescript");
    expect(colored(answer.lines)).toBe(true);
  }, 30_000);

  it("answers a block that never finishes unhighlighted at the deadline, keeps serving meanwhile, and starts a fresh worker for the next block", async () => {
    const workers = counting();
    service = createHighlightService({ workerSource, start: workers.start, jobDeadlineMs: 1_000 });
    await service.highlight({ code: "warm()", language: "js", dark: true });
    expect(workers.started()).toBe(1);

    const code = `const ${HANG} = 1;\nconst b = 2;`;
    const started = performance.now();
    const hung = service.highlight({ code, language: "ts", dark: true });
    // The plugin's thread is free while the worker spins: timers still fire on time.
    const ticked = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(performance.now() - ticked).toBeLessThan(500);

    const answer = await hung;
    expect(performance.now() - started).toBeGreaterThanOrEqual(900);
    expect(answer).toMatchObject({
      language: null,
      lines: [[{ text: `const ${HANG} = 1;`, color: null }], [{ text: "const b = 2;", color: null }]],
    });

    // The next block goes to a fresh worker and is highlighted.
    const next = await service.highlight({ code: "let c = 3;", language: "js", dark: true });
    expect(colored(next.lines)).toBe(true);
    expect(workers.started()).toBe(2);

    // The block that ran out is remembered: asking again neither waits nor costs a worker.
    const again = performance.now();
    expect(await service.highlight({ code, language: "ts", dark: true })).toEqual(answer);
    expect(performance.now() - again).toBeLessThan(200);
    expect(workers.started()).toBe(2);
  }, 30_000);

  // The block from #95: Go's grammar backtracks for minutes on an indented
  // anonymous struct literal inside a call once the type name passes ~20 characters.
  it("answers the Go block from #95 unhighlighted at the deadline and keeps highlighting other Go", async () => {
    service = createHighlightService({ workerSource, jobDeadlineMs: 1_500 });
    const name = "A".repeat(25);
    const code = `\tx := f(struct {\n\t\tField ${name}\n\t}{Field: ${name}{`;
    const started = performance.now();
    const answer = await service.highlight({ code, language: "go", dark: true });
    expect(performance.now() - started).toBeGreaterThanOrEqual(1_400);
    expect(answer.language).toBeNull();
    expect(colored(answer.lines)).toBe(false);

    const ordinary = await service.highlight({ code: 'package main\n\nfunc main() { fmt.Println("x") }', filename: "main.go", dark: true });
    expect(ordinary.language).toBe("go");
    expect(colored(ordinary.lines)).toBe(true);
  }, 30_000);

  it("serves the blocks queued behind a block that never finishes", async () => {
    service = createHighlightService({ workerSource, jobDeadlineMs: 1_000 });
    const [hung, after] = await Promise.all([
      service.highlight({ code: HANG, language: "ts", dark: true }),
      service.highlight({ code: "const d = 4;", language: "ts", dark: true }),
    ]);
    expect(hung.language).toBeNull();
    expect(after.language).toBe("typescript");
    expect(colored(after.lines)).toBe(true);
  }, 30_000);

  it("highlights the diff body in the worker too", async () => {
    service = createHighlightService({ workerSource });
    const answer = await service.highlight({
      code: "+const a = 1;", language: "diff", filename: "src/a.ts", diffBodyCode: "const a = 1;", dark: false,
    });
    expect(answer.language).toBe("diff");
    expect(answer.theme).toBe("github-light-default");
    expect(colored(answer.diffLines!)).toBe(true);
  }, 30_000);

  // Paseo stops a plugin by asking it to shut down and waits for its process
  // to end; a worker that held the process open would make the daemon wait
  // out its force-kill timeout on every quit.
  it("lets the plugin process end while the worker is idle", async () => {
    const entry = await build({
      absWorkingDir: root, bundle: true, platform: "node", format: "cjs", target: "es2022", write: false,
      stdin: { resolveDir: root, loader: "ts", contents: `
        import { createHighlightService } from "./server/highlight-service";
        const service = createHighlightService({ workerSource: process.env.BP_WORKER_SOURCE ?? null });
        // Stands in for Paseo's IPC channel, which keeps a plugin process alive until it is told to stop.
        const channel = setInterval(() => {}, 1_000);
        service.highlight({ code: "const a = 1;", language: "ts", dark: true }).then((answer) => {
          console.log(answer.language);
          clearInterval(channel);
        });
      ` },
    });
    const dir = mkdtempSync(path.join(tmpdir(), "bp-highlight-exit-"));
    try {
      writeFileSync(path.join(dir, "entry.cjs"), entry.outputFiles[0]!.text);
      writeFileSync(path.join(dir, "worker.cjs"), workerSource);
      const run = spawnSync(process.execPath, ["-e", `process.env.BP_WORKER_SOURCE = require("fs").readFileSync(${JSON.stringify(path.join(dir, "worker.cjs"))}, "utf8"); require(${JSON.stringify(path.join(dir, "entry.cjs"))});`], { encoding: "utf8", timeout: 20_000 });
      expect(run.signal).toBeNull();
      expect(run.status).toBe(0);
      expect(run.stdout.trim()).toBe("typescript");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
