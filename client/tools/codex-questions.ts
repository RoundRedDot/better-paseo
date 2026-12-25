/**
 * Codex asks its async questions in a message and Paseo records them as a
 * `request_user_input_async` call whose only content is text
 * (`codex/async-questions.ts`): per question its title, then on the next line
 * the answer, or the options joined by ", " while none was given; questions
 * are separated by a blank line, and "Dismissed" ends a set the reader
 * dismissed. The structured questions are read back here, so the call draws
 * as the question card the other providers' questions get.
 */

const DISMISSED = /\n\nDismissed$/;

export function readCodexAsyncQuestions(text: unknown): Record<string, unknown> | undefined {
  if (typeof text !== "string" || !text.trim()) return undefined;
  const dismissed = DISMISSED.test(text);
  const blocks = text.replace(DISMISSED, "").split("\n\n").filter((block) => block.trim());
  if (!blocks.length) return undefined;
  const questions: Array<{ question: string; options: Array<{ label: string }> }> = [];
  const answers: Array<string | null> = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    // A question without options and without an answer is its title alone.
    const last = lines.length > 1 ? lines.pop()! : undefined;
    const question = lines.join("\n");
    questions.push({ question, options: dismissed && last ? last.split(", ").map((label) => ({ label })) : [] });
    answers.push(dismissed ? null : last ?? null);
  }
  return { codexPlainText: true, questions, ...(dismissed ? { status: "dismissed" } : { answers }) };
}

/** Legacy Codex emits the option list and the resolution as separate calls. */
export function pairCodexQuestions(prompt: string, response: string): Record<string, unknown> | undefined {
  if (DISMISSED.test(prompt) || DISMISSED.test(response)) return undefined;
  const blocks = prompt.split("\n\n");
  const replies = response.split("\n\n");
  if (blocks.length !== replies.length) return undefined;
  const questions = [];
  const answers = [];
  for (const [index, block] of blocks.entries()) {
    const reply = replies[index]!;
    const boundary = block.lastIndexOf("\n");
    const question = boundary < 0 || reply.startsWith(block + "\n") ? block : block.slice(0, boundary);
    if (!question || !reply.startsWith(question + "\n")) return undefined;
    const answer = reply.slice(question.length + 1);
    if (!answer) return undefined;
    const labels = block.slice(question.length + 1);
    // A comma in the answer could span several labels. Keep the source
    // intact rather than claiming the reader selected several choices.
    const options = !labels ? [] : answer.includes(", ") ? [labels] : labels.split(", ");
    questions.push({ question, options });
    answers.push(answer.includes(", ") ? answer : [answer]);
  }
  return { questions, answers };
}
