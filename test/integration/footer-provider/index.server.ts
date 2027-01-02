/**
 * TEST ONLY: the provider the reply footer integration test drives
 * (`test/integration/footer-layout.test.ts`) and the table corner test
 * (`test/integration/table-sticky.test.ts`) and the work card's tooltip
 * (`test/integration/work-kind-tip.test.ts`). It calls no model. A prompt is
 * a list of steps the turn takes, in order:
 *
 * - `reply:<words>`  an assistant reply, `_` for spaces
 * - `boundary:<words>`  a reply prefixed with the Markdown rule Codex inserts
 * - `read:<path>`    a successful read, which the standard level folds away
 * - `patch:<path>`   a successful single-file patch that stays on the timeline
 * - `parallelpatch`  two visible patches, the upper one completing last
 * - `cmd`            a successful command, which the standard level folds away
 * - `runcmd:<ms>`    a command that runs that long, then succeeds, so a
 *                    test can look at the chat mid-turn (`chat-footer-work.test.ts`)
 * - `failcmd`        a failed command, whose row stays on the list
 * - `failedit:<path>` a failed edit of that file, whose row stays on the list;
 *                    edits of one file in a row merge into one row
 * - `sentprompt`     a completed Paseo prompt dispatch
 * - `latefailcmd`    a failed command stamped after the next boundary reply
 * - `createplan`     Cursor's Create Plan as Paseo 0.19 saves it: a think row
 *                    labelled `CreatePlan`, which stays on the list (#68)
 * - `think`          an ordinary think row, which the standard level hides
 * - `bg`             after the turn ends, a run the agent starts itself: a
 *                    failed command, then a reply (a background job's report)
 * - `table:<rows>`   a reply holding a Markdown table of that many rows,
 *                    between two paragraphs (`table-sticky.test.ts`)
 * - `failread:<path>` a failed read, whose row stays on the list
 * - `question`       a Codex async question updated after the turn ends
 * - `ask`            omp's `ask` question, whose row stays on the list
 * - `todo:<done>`    a three-task todo update with that many done and the
 *                    next one started (`todo-row-gap.test.ts`)
 * - `todo:old`       a finished one-task list, so the next three-task update
 *                    adds three tasks: Paseo splits it into three items
 * - `wait:<ms>`      a pause, so the daemon stamps what follows later (it
 *                    stamps a burst of items with one millisecond)
 *
 * A turn without a `reply:` step ends with the reply "done". Only type
 * imports, so the plugin installs from its directory with no build.
 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ProviderConnection, ProviderEvent, ProviderInput, ProviderRegistration } from "@getpaseo/plugin/server/provider";

const SUPPORTED = ["prompt.message", "session.persistence"];

type Emit = (event: ProviderEvent) => void;

const failedCommand = (id: string) => ({
  type: "tool_call" as const, id, callId: id, name: "shell", status: "failed" as const, error: "exit 1",
  detail: { type: "shell" as const, command: "false", exitCode: 1 },
});

/** A paragraph, a table of `rows` rows, and a paragraph. */
function tableReply(rows: number, wide: boolean): string {
  const body = Array.from({ length: rows }, (_, row) => `| row ${row + 1} | value ${row + 1} |`);
  if (wide) {
    body.push("| [4b4e47e584](https://example.com/commit) | " + "Wide text ".repeat(24) + "|");
  }
  return ["Before the table.", "", "| Name | Value |", "| --- | --- |", ...body, "", "After the table."].join("\n");
}

async function prompt(input: Extract<ProviderInput, { type: "session.prompt" }>, session: { turn: number }, emit: Emit) {
  const sessionId = input.sessionId;
  const clientMessageId = input.prompt.clientMessageId;
  if (input.prompt.input.type !== "message") {
    emit({ type: "session.prompt_result", sessionId, clientMessageId, result: { type: "failed", error: { message: "Only messages" } } });
    return;
  }
  const text = input.prompt.input.content.filter((part) => part.type === "text").map((part) => (part as { text: string }).text).join("\n");
  session.turn += 1;
  const turnId = `turn-${session.turn}`;
  emit({ type: "session.prompt_result", sessionId, clientMessageId, result: { type: "turn", turnId } });
  emit({ type: "session.turn", sessionId, turnId, state: "started" });
  emit({ type: "timeline.item", sessionId, item: { type: "user_message", id: `${turnId}-user`, text, clientMessageId } });
  const questionId = `${turnId}-question`;
  const question = (answer: string) => emit({ type: "timeline.item", sessionId, item: {
    type: "tool_call", id: questionId, callId: questionId, name: "request_user_input_async", status: "completed", error: null,
    detail: { type: "plain_text", icon: "brain", text: `Proceed?\n${answer}` },
  } });
  let replied = false;
  let background = false;
  const timelineStart = Date.now();
  const steps = text.trim().split(/\s+/);
  for (const [index, step] of steps.entries()) {
    const id = `${turnId}-${index}`;
    if (step.startsWith("wait:")) {
      await new Promise((resolve) => setTimeout(resolve, Number(step.slice(5))));
      continue;
    }
    if (step === "followup") {
      emit({ type: "timeline.item", sessionId, item: { type: "user_message", id, text: "Follow up" } });
    } else if (step.startsWith("reply:")) {
      replied = true;
      emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id, text: step.slice(6).replaceAll("_", " ") } });
    } else if (step.startsWith("boundary:")) {
      replied = true;
      emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id, text: `\n\n---\n\n${step.slice(9).replaceAll("_", " ")}` }, timestamp: new Date(timelineStart + index * 10).toISOString() });
    } else if (step.startsWith("read:")) {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "read", status: "completed", error: null,
        detail: { type: "read", filePath: step.slice(5), content: "content" } } });
    } else if (step === "cmd") {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "shell", status: "completed", error: null,
        detail: { type: "shell", command: "npm test", output: "ok", exitCode: 0 } } });
    } else if (step.startsWith("runcmd:")) {
      const call = { type: "tool_call" as const, id, callId: id, name: "shell", error: null };
      emit({ type: "timeline.item", sessionId, item: { ...call, status: "running", detail: { type: "shell", command: "npx vitest run", output: "" } } });
      await new Promise((resolve) => setTimeout(resolve, Number(step.slice(7))));
      emit({ type: "timeline.item", sessionId, item: { ...call, status: "completed", detail: { type: "shell", command: "npx vitest run", output: "ok", exitCode: 0 } } });
    } else if (step.startsWith("table:")) {
      replied = true;
      emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id, text: tableReply(parseInt(step.slice(6), 10), step.endsWith("-wide")) } });
    } else if (step === "sentprompt") {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "mcp__paseo__send_agent_prompt",
        status: "completed", error: null, detail: { type: "unknown", input: { agentId: "reviewer", prompt: "Review" }, output: { success: true } } } });
    } else if (step === "latesentprompt") {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "mcp__paseo__send_agent_prompt",
        status: "completed", error: null, detail: { type: "unknown", input: { agentId: "reviewer", prompt: "Review" }, output: { success: true } } },
        timestamp: new Date(timelineStart + (index + 1) * 10 + 1).toISOString() });
    } else if (step === "latefailcmd") {
      emit({ type: "timeline.item", sessionId, item: failedCommand(id), timestamp: new Date(timelineStart + (index + 1) * 10 + 1).toISOString() });
    } else if (step === "createplan" || step === "think") {
      const label = step === "createplan" ? "CreatePlan" : "Thinking";
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "think", status: "completed", error: null,
        detail: { type: "plain_text", label, icon: "brain", text: step === "createplan" ? "# Plan\n\n- [ ] step" : "thought" },
        metadata: { title: label, kind: "think" } } });
    } else if (step === "parallelpatch") {
      const patch = (filePath: string, status: "running" | "completed") => emit({ type: "timeline.item", sessionId, item: {
        type: "tool_call", id: id + filePath, callId: id + filePath, name: "apply_patch", status, error: null,
        detail: { type: "edit", filePath, unifiedDiff: "@@ -1 +1 @@\n-old\n+new" },
      } });
      patch("slow.md", "running");
      patch("quick.md", "completed");
      await new Promise((resolve) => setTimeout(resolve, 30));
      patch("slow.md", "completed");
    } else if (step.startsWith("patch:")) {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "apply_patch", status: "completed", error: null,
        detail: { type: "edit", filePath: step.slice(6), unifiedDiff: "@@ -1 +1 @@\n-old\n+new" } } });
    } else if (step.startsWith("failedit:")) {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "edit", status: "failed", error: "anchor mismatch",
        detail: { type: "edit", filePath: step.slice(9) } } });
    } else if (step === "failcmd") {
      emit({ type: "timeline.item", sessionId, item: failedCommand(id) });
    } else if (step.startsWith("failread:")) {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "read", status: "failed", error: "not found",
        detail: { type: "read", filePath: step.slice(9) } } });
    } else if (step === "question") {
      question("Yes, No");
    } else if (step === "ask") {
      emit({ type: "timeline.item", sessionId, item: { type: "tool_call", id, callId: id, name: "ask", status: "completed", error: null,
        detail: { type: "plain_text", label: "1. Which layer?", text: "1. Which layer?\nThe queue\n\n2. And downloads?\nLeave them" } } });
    } else if (step.startsWith("todo:")) {
      const done = Number(step.slice(5));
      const items = step === "todo:old" ? [{ text: "Old task", completed: true, status: "completed" as const }] : ["Map the call chain", "Build the queue", "Run the checks"].map((text, task) => {
        const status = task < done ? "completed" as const : task === done ? "in_progress" as const : "pending" as const;
        return { text, completed: status === "completed", status };
      });
      emit({ type: "timeline.item", sessionId, item: { type: "todo", id, items } });
    } else if (step === "bg") {
      background = true;
    }
  }
  if (!replied) emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: `${turnId}-reply`, text: "done" } });
  emit({ type: "session.turn", sessionId, turnId, state: "completed" });
  if (steps.includes("question")) {
    // The answer arrives outside the finished turn, before the next prompt.
    question("Yes");
  }
  if (!background) return;
  const runId = `${turnId}-bg`;
  emit({ type: "session.turn", sessionId, turnId: runId, state: "started" });
  emit({ type: "timeline.item", sessionId, item: failedCommand(`${runId}-call`) });
  emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: `${runId}-reply`, text: "background done" } });
  emit({ type: "session.turn", sessionId, turnId: runId, state: "completed" });
}

function connection(capabilities: readonly string[]): ProviderConnection {
  const listeners = new Set<Emit>();
  const sessions = new Map<string, { turn: number }>();
  const emit: Emit = (event) => {
    for (const listener of listeners) listener(event);
  };
  const handle = async (input: ProviderInput) => {
    switch (input.type) {
      case "catalog":
        emit({ type: "catalog", requestId: input.requestId, catalog: { models: [{ id: "footer", label: "Footer", isDefault: true }],
          modes: [{ id: "default", label: "Default" }], defaultModel: "footer", defaultMode: "default" } });
        return;
      case "sessions":
        emit({ type: "sessions", requestId: input.requestId, sessions: [] });
        return;
      case "session.open": {
        const persistence = input.persistence ?? { version: 1, data: { footer: input.sessionId } };
        sessions.set(input.sessionId, { turn: 0 });
        emit({ type: "session.opened", requestId: input.requestId, sessionId: input.sessionId, capabilities, restoration: "core", persistence, title: input.config.title, cwd: input.config.cwd });
        emit({ type: "session.ready", requestId: input.requestId, sessionId: input.sessionId });
        return;
      }
      case "session.prompt": {
        const session = sessions.get(input.sessionId);
        if (session) await prompt(input, session, emit);
        return;
      }
      case "session.interrupt":
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      case "session.close":
        sessions.delete(input.sessionId);
        emit({ type: "session.closed", sessionId: input.sessionId });
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      default:
        if ("requestId" in input) emit({ type: "request.failed", requestId: input.requestId, error: { message: `Unsupported: ${input.type}` } });
    }
  };
  return {
    version: 1,
    capabilities,
    async send(input) {
      queueMicrotask(() => {
        handle(input).catch((error) => {
          if ("requestId" in input) emit({ type: "request.failed", requestId: input.requestId, error: { message: String(error) } });
        });
      });
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      sessions.clear();
      listeners.clear();
    },
  };
}

const provider: ProviderRegistration = {
  id: "bp-footer",
  label: "BP Footer (test)",
  description: "TEST ONLY: turns laid out on command. Prompt: reply:<words> read:<path> failcmd bg",
  async connect(request) {
    if (!request.versions.includes(1)) throw new Error("Provider protocol version 1 is required");
    return connection(SUPPORTED.filter((capability) => request.capabilities.includes(capability as never)));
  },
};

export default function contribute(server: PluginServerContext) {
  server.registerProvider(provider);
  return () => {};
}
