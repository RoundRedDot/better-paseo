import type { HighlightLine } from "../shared/highlight-rpc";

/** One block for the highlight worker (`server/highlight-worker.ts`) to tokenise. */
export interface WorkerJob {
  id: number;
  code: string;
  lang: string;
  theme: string;
}

/** What the highlight worker posts back. */
export type WorkerReply =
  /** The highlighter is built; `loaded` is every grammar name and alias it answers to. */
  | { type: "ready"; loaded: string[] }
  /** The highlighter could not be built. */
  | { type: "failed"; message: string }
  | { type: "result"; id: number; lines: HighlightLine[]; complete: boolean }
  | { type: "error"; id: number; message: string };
