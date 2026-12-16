/**
 * The Feishu bridge's turn phase tag: a reply may open with `[进度]`,
 * `[待确认]`, `[完成]` or `[异常]`, followed by a line break or a space. The
 * bridge reads it to set the task's status card; the reply draws it as a
 * status chip on its own line instead of bracketed text run into the body.
 * Pure module: no React.
 */
export type TurnPhase = "progress" | "pending" | "done" | "failed";

export interface TurnPhaseTag {
  phase: TurnPhase;
  /** The block's source after the tag and the whitespace that ends it. */
  rest: string;
}

/** The chip's English label; `toolbarLabel` gives the Chinese one. */
export const TURN_PHASE_LABELS: Readonly<Record<TurnPhase, string>> = {
  progress: "In progress",
  pending: "Needs confirmation",
  done: "Done",
  failed: "Failed",
};

// Escaped, in the order of the header comment: the bundle must stay ASCII
// for Hermes (`check:hermes`).
const PHASES: Record<string, TurnPhase> = {
  "\u8fdb\u5ea6": "progress",
  "\u5f85\u786e\u8ba4": "pending",
  "\u5b8c\u6210": "done",
  "\u5f02\u5e38": "failed",
};

// Up to three spaces of indent, as Markdown allows before a paragraph. The tag
// ends at whitespace, or at the end of a reply that is still arriving.
const TAG = /^ {0,3}\[(\u8fdb\u5ea6|\u5f85\u786e\u8ba4|\u5b8c\u6210|\u5f02\u5e38)\](?:[ \t]*(?:\r\n|\n|\r)|[ \t]+|$)/;

export function turnPhaseTag(raw: string): TurnPhaseTag | null {
  const match = TAG.exec(raw);
  if (!match) return null;
  return { phase: PHASES[match[1]!]!, rest: raw.slice(match[0].length).replace(/^[ \t]+/, "") };
}
