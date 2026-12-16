import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import type { ToolCallView } from "./classify";
import { readCodexAsyncQuestions } from "./codex-questions";

export interface UserQuestion {
  id?: string;
  question: string;
  header?: string;
  multiSelect: boolean;
  options: { label: string; description?: string; preview?: string }[];
  answer?: string;
  selected?: string[];
}

export interface UserQuestionData {
  questions: UserQuestion[];
  running: boolean;
  dismissed?: boolean;
  /** Preserve a response that does not contain the provider's answer summary. */
  response?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

const QUESTION_TOOLS = new Set(["askuserquestion", "request_user_input", "request_user_input_async", "ask", "ask_user", "ask_user_question", "question", "ask_question"]);

/**
 * A call to a tool that asks the user, by name alone. Some providers record
 * one with text only (OMP's `ask`, Pi's `ask_user`), which no card reads back,
 * yet it is still a question.
 */
export function isQuestionTool(name: string | null | undefined): boolean {
  return QUESTION_TOOLS.has(name?.toLowerCase() ?? "");
}

/**
 * The structured questions a call carries besides its detail, as its
 * timeline row reads them: the host's `metadata.questions` (Codex's
 * `request_user_input`), or the text of Codex's async questions.
 */
export function timelineQuestionData(item: ToolCallTimelineItem): Record<string, unknown> | undefined {
  const metadata = item.metadata;
  if (Array.isArray(metadata?.questions)) return {
    questions: metadata.questions,
    ...(metadata.answers !== undefined ? { answers: metadata.answers } : {}),
    ...(metadata.questionResult !== undefined ? { result: metadata.questionResult } : {}),
    ...(metadata.questionStatus !== undefined ? { status: metadata.questionStatus } : {}),
  };
  return item.name === "request_user_input_async" && item.detail.type === "plain_text"
    ? readCodexAsyncQuestions(item.detail.text) : undefined;
}

function answerValues(value: unknown): string[] | undefined {
  if (typeof value === "string") return [value];
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value;
  const nested = record(value)?.answers;
  if (Array.isArray(nested) && nested.every((item) => typeof item === "string")) return nested;
  return undefined;
}

function resultAnswer(result: Record<string, unknown> | undefined, question: UserQuestion, singleQuestion: boolean): string[] | undefined {
  const rows = Array.isArray(result?.answers) ? result.answers : result?.results;
  const answer = Array.isArray(rows) ? rows.map(record).find((row) => row?.question === question.question) :
    result?.question === question.question || (singleQuestion && result?.question === undefined) ? result : undefined;
  if (!answer) return undefined;
  const selected = answerValues(answer.selectedOptions ?? answer.selected);
  const custom = text(answer.customInput) ?? text(answer.answer);
  return selected ? [...selected, ...(custom ? [custom] : [])] : custom !== undefined ? [custom] : undefined;
}

/**
 * Antigravity answers in its result text, one line per question in order:
 * `A1: <option>`, a multi-select's options joined by ", ".
 */
function antigravityLineAnswers(output: string | undefined, questions: readonly UserQuestion[]): (string | string[])[] | undefined {
  if (!output) return undefined;
  const answers: (string | string[])[] = [];
  for (const line of output.split("\n")) {
    const match = /^A(\d+): (.*)$/.exec(line.trim());
    if (!match) continue;
    const index = Number(match[1]) - 1;
    const question = questions[index];
    if (!question) continue;
    answers[index] = splitOptions(match[2]!, question) ?? match[2]!;
  }
  return answers.length ? answers : undefined;
}

/** The options a joined answer names, read against the labels (a label may itself hold ", "); undefined when one is not an option. */
function splitOptions(answer: string, question: UserQuestion): string[] | undefined {
  const labels = question.options.map((option) => option.label).sort((a, b) => b.length - a.length);
  const selected: string[] = [];
  let rest = answer;
  while (rest) {
    const label = labels.find((candidate) => rest === candidate || rest.startsWith(`${candidate}, `));
    if (!label) return undefined;
    selected.push(label);
    rest = rest.slice(label.length + (rest === label ? 0 : 2));
  }
  return selected.length ? selected : undefined;
}

/** Antigravity's answered entries: `selected_option_ids` and a `write_in_response`. */
function antigravityEntryAnswers(rows: unknown[], optionIds: ReadonlyMap<string, string>): (string[] | undefined)[] | undefined {
  let any = false;
  const answers = rows.map((value, index) => {
    const row = record(value);
    const ids = row?.selected_option_ids ?? row?.selectedOptionIds;
    const custom = text(row?.write_in_response) ?? text(row?.writeInResponse);
    const selected = Array.isArray(ids) ? ids.map((id) => typeof id === "string" ? optionIds.get(`${index}:${id}`) ?? id : undefined)
      .filter((label): label is string => Boolean(label)) : [];
    if (!selected.length && !custom) return undefined;
    any = true;
    return [...selected, ...(custom ? [custom] : [])];
  });
  return any ? answers : undefined;
}

/** Tools whose answered calls Paseo records as plain question/answer text. */
const ANSWER_TEXT_TOOLS = new Set(["ask", "ask_user", "askuserquestion"]);

/**
 * An answered ask as Paseo records it for OMP and, since 0.21, Claude's
 * AskUserQuestion: plain text whose label is the first question and whose
 * text is one `question\nanswer` block per question, the answer being the
 * chosen option's text (Claude joins a multi-select's options with ", ").
 * The options it did not choose are not recorded, so each question shows
 * the one it chose. The label marks where the first question ends, so it
 * may span lines.
 */
function readAnswerText(call: ToolCallView): UserQuestionData | undefined {
  const name = call.name?.toLowerCase() ?? "";
  if (call.tool !== "plain_text" || !ANSWER_TEXT_TOOLS.has(name) || call.status === "running") return undefined;
  const label = text(call.label)?.trim();
  const body = text(call.text)?.trim();
  if (!label || !body?.startsWith(`${label}\n`)) return undefined;
  const [first = "", ...rest] = body.slice(label.length + 1).split(/\n\s*\n/);
  const blocks = [{ question: label, answer: first.trim() }, ...rest.map((block) => {
    const [question = "", ...lines] = block.split("\n");
    return { question: question.trim(), answer: lines.join("\n").trim() };
  })];
  if (blocks.some((block) => !block.question || !block.answer)) return undefined;
  return {
    questions: blocks.map(({ question, answer }) => answer === "No selection"
      ? { question, multiSelect: false, options: [] }
      : { question, multiSelect: false, options: [{ label: answer }], answer, selected: [answer] }),
    running: false,
  };
}

/** Structured timeline metadata is provider-independent; raw inputs require a known question tool. */
export function readUserQuestions(call: ToolCallView): UserQuestionData | undefined {
  if (!call.questionData && !QUESTION_TOOLS.has(call.name?.toLowerCase() ?? "")) return undefined;
  const input = call.questionData ?? record(jsonValue(call.input));
  if (!Array.isArray(input?.questions) || input.questions.length === 0) return call.questionData ? undefined : readAnswerText(call);
  const questions: UserQuestion[] = [];
  const optionIds = new Map<string, string>();
  for (const value of input.questions) {
    const row = record(value);
    const question = text(row?.question) ?? text(row?.title);
    if (!row || !question || (row.options !== undefined && !Array.isArray(row.options))) return undefined;
    if (call.name?.toLowerCase() === "askuserquestion" && !Array.isArray(row.options)) return undefined;
    const options: UserQuestion["options"] = [];
    const rawOptions = Array.isArray(row.options) ? row.options : [];
    for (const value of rawOptions) {
      const option = record(value);
      // Antigravity's options are `{ id, text }` when they come back with its answer.
      const label = text(value) ?? text(option?.label) ?? text(option?.text);
      if (!label) return undefined;
      options.push({ label, description: text(option?.description), ...(text(option?.preview) ? { preview: text(option?.preview) } : {}) });
      const id = text(option?.id);
      if (id) optionIds.set(`${questions.length}:${id}`, label);
    }
    questions.push({ id: text(row.id), question, header: text(row.header),
      multiSelect: row.multiSelect === true || row.multi === true || row.multiple === true || row.allowMultiple === true ||
        row.is_multi_select === true || row.isMultiSelect === true, options });
  }

  // The timeline can carry updated input answers or the tool's JSON output.
  const output = record(jsonValue(call.output));
  const result = record(input.result) ?? record(output?.details) ?? output;
  const answers = record(input.answers) ?? record(output?.answers);
  const positionalAnswers = Array.isArray(input.answers) ? input.answers : Array.isArray(output?.answers) ? output.answers :
    antigravityEntryAnswers(input.questions, optionIds) ?? antigravityLineAnswers(text(call.output), questions);
  const transcriptResponse = call.questionData && call.status !== "running" && input.status !== "pending" && input.status !== "dismissed" ? text(call.text) : undefined;
  const response = text(output?.output) ?? (output?.answers ? undefined : text(call.output)) ?? transcriptResponse;
  const summary = response?.match(/^(?:Your questions have been answered|User has answered your questions): ([\s\S]*)\. You can now continue with (?:the (?:user's )?|these )answers in mind\.$/)?.[1] ??
    response?.match(/^The user answered: ([\s\S]*)\. Read the answers carefully \u2014 they may request clarification, changes, or that you not proceed \u2014 and follow what they actually say\.$/)?.[1];
  for (const [index, question] of questions.entries()) {
    const value = (question.id ? answers?.[question.id] : undefined) ?? answers?.[question.question] ??
      (question.header ? answers?.[question.header] : undefined);
    const rawAnswer = value ?? positionalAnswers?.[index];
    const values = answerValues(rawAnswer) ?? resultAnswer(result, question, questions.length === 1);
    if (values !== undefined) {
      question.answer = values.join(", ");
      if (typeof rawAnswer !== "string") {
        question.selected = values.filter((answer) => question.options.some((option) => option.label === answer));
      }
    }
    if (question.answer !== undefined || summary === undefined) continue;
    // Match the exact question text. Quotes and commas inside a question or
    // answer are content, not generic delimiters to split on.
    const marker = `"${question.question}"="`;
    const start = summary.indexOf(marker);
    if (start < 0) continue;
    const valueStart = start + marker.length;
    let end = summary.length - 1;
    for (const next of questions) {
      const boundary = summary.indexOf(`", "${next.question}"="`, valueStart);
      if (boundary >= 0) end = Math.min(end, boundary);
    }
    if (summary[end] === '"') {
      question.answer = summary.slice(valueStart, end);
    }
  }
  return {
    questions,
    running: input.status === "pending" || call.status === "running",
    dismissed: input.status === "dismissed" || result?.cancelled === true,
    response: questions.every((q) => q.answer !== undefined) ? undefined : response,
  };
}
