import { parentPort } from "node:worker_threads";
import { buildEngine } from "./highlight-dependencies";
import { tokenizeBlock } from "./highlight";
import type { WorkerJob, WorkerReply } from "./highlight-protocol";

// The highlight worker's entry. `scripts/build-client.mjs --install` bundles
// this file, Shiki and its grammars into one script (`HIGHLIGHT_WORKER`), and
// the plugin server starts it with `new Worker(code, { eval: true })`. The
// server never imports this file: Paseo compiles only what `index.server.ts`
// reaches, and a worker started from a file path has no file to point at,
// because the server itself runs from a string Paseo evaluates.
//
// The worker owns the highlighter so that a grammar whose pattern backtracks
// without end (#95) blocks this thread only. The server gives each job a
// deadline and terminates the worker when one runs past it.

const port = parentPort;
if (!port) throw new Error("highlight-worker: not running in a worker thread");

const post = (reply: WorkerReply) => port.postMessage(reply);

buildEngine().then(
  ({ highlighter, loaded }) => {
    const warm = new Set<string>();
    port.on("message", (job: WorkerJob) => {
      try {
        const { lines, complete } = tokenizeBlock(highlighter, warm, job.code, job.lang, job.theme);
        post({ type: "result", id: job.id, lines, complete });
      } catch (error) {
        post({ type: "error", id: job.id, message: error instanceof Error ? error.message : String(error) });
      }
    });
    post({ type: "ready", loaded: [...loaded] });
  },
  (error: unknown) => post({ type: "failed", message: error instanceof Error ? error.message : String(error) }),
);
