/**
 * TEST ONLY: the provider the lane integration tests drive
 * (`test/integration/lanes-live.test.ts`). It calls no model. A prompt is a
 * list of steps the turn takes, in order:
 *
 * - `hold:<ms>`  stay running this long
 * - `batch`      queue four tool permissions with long commands
 * - `ask`        request a tool permission and wait for the answer
 * - `note:<text>`  write an assistant message before a question
 * - `question`   ask a question with options and wait for the answer
 * - `wait`       stay running until stopped
 * - `fail`       end the turn failed
 * - `usage:<n>`  report n of 1000 context tokens used (the card's context ring)
 * - `spawn`      start a detached task (titled `spawned by <this title>`,
 *                waiting until stopped) through Paseo's agent tools and ask
 *                to hear when it finishes, as an agent hands work off: until
 *                then this one waits on it (`waitingOn`). The daemon must
 *                inject its tools (`daemon.mcp.injectIntoAgents`).
 * - `translation-test-echo`  echo the test prompt in the reply
 *
 * Anything else (or nothing) ends the turn at once. Only type imports, so the
 * plugin installs from its directory with no build.
 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ProviderConnection, ProviderEvent, ProviderInput, ProviderPermissionResponse, ProviderRegistration } from "@getpaseo/plugin/server/provider";

const SUPPORTED = ["prompt.message", "session.persistence", "permission"];

interface Session {
  turn: number;
  /** Paseo's agent tools for this session, as the daemon hands them over at open. */
  tools: { url: string; headers: Record<string, string> } | null;
  title: string | null;
  abort: AbortController | null;
  answers: Map<string, (response: ProviderPermissionResponse) => void>;
}

type Emit = (event: ProviderEvent) => void;

/** Start a detached task that waits until stopped, subscribed to, over Paseo's agent tools (MCP over HTTP). */
async function spawn(tools: NonNullable<Session["tools"]>, title: string): Promise<void> {
  let session: string | null = null;
  const call = async (body: Record<string, unknown>) => {
    const response = await fetch(tools.url, {
      method: "POST",
      headers: { ...tools.headers, "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : null) },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    session = response.headers.get("mcp-session-id") ?? session;
    const text = await response.text();
    if (!response.ok || text.includes('"isError":true')) throw new Error(`bp-lanes: ${String(body.method)} failed: ${response.status} ${text.slice(0, 300)}`);
    return text;
  };
  await call({ id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "bp-lanes", version: "1" } } });
  await call({ method: "notifications/initialized" });
  const catalog = await call({ id: 2, method: "tools/list" });
  const subscription = catalog.includes('"subscribe_agent"')
    ? { detached: true, subscribe: true }
    : { relationship: { kind: "detached" }, workspace: { kind: "current" }, notifyOnFinish: true };
  await call({ id: 3, method: "tools/call", params: { name: "create_agent", arguments: { provider: "bp-lanes/lanes", title, initialPrompt: "wait", ...subscription } } });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

async function prompt(input: Extract<ProviderInput, { type: "session.prompt" }>, session: Session, emit: Emit) {
  const sessionId = input.sessionId;
  const clientMessageId = input.prompt.clientMessageId;
  if (input.prompt.input.type !== "message") {
    emit({ type: "session.prompt_result", sessionId, clientMessageId, result: { type: "failed", error: { message: "Only messages" } } });
    return;
  }
  const text = input.prompt.input.content.filter((part) => part.type === "text").map((part) => (part as { text: string }).text).join("\n");
  session.turn += 1;
  const turnId = `turn-${session.turn}`;
  const abort = new AbortController();
  session.abort = abort;
  emit({ type: "session.prompt_result", sessionId, clientMessageId, result: { type: "turn", turnId } });
  emit({ type: "session.turn", sessionId, turnId, state: "started" });
  emit({ type: "timeline.item", sessionId, item: { type: "user_message", id: `${turnId}-user`, text, clientMessageId } });
  let failed: string | null = null;
  for (const step of text.trim().split(/\s+/)) {
    if (abort.signal.aborted) break;
    if (step.startsWith("hold:")) await sleep(Number(step.slice(5)) || 0, abort.signal);
    else if (step === "wait") await sleep(24 * 60 * 60 * 1000, abort.signal);
    else if (step === "fail") failed = "bp-lanes: failed on request";
    else if (step === "spawn") {
      if (!session.tools) failed = "bp-lanes: no Paseo agent tools to spawn with";
      else await spawn(session.tools, `spawned by ${session.title ?? sessionId}`).catch((error: unknown) => { failed = String(error); });
    }
    else if (step.startsWith("usage:")) emit({ type: "session.usage", sessionId, turnId, usage: { contextWindowUsedTokens: Number(step.slice(6)) || 0, contextWindowMaxTokens: 1000, totalCostUsd: 1.5 } });
    else if (step.startsWith("note:")) emit({ type: "timeline.item", sessionId, item: {
      type: "assistant_message", id: `${turnId}-note`, text: step.slice(5),
    } });
    else if (step === "batch") {
      const command = "cd /home/alice/workspace/acme-project/.worktrees/feature-branch/packages/client/components/permissions";
      for (let i = 0; i < 4; i++) {
        emit({ type: "session.permission", sessionId, request: { id: `${turnId}-batch-${i}`, name: "Bash", kind: "tool", title: "Allow tool: bash", input: { command } } });
      }
      await sleep(24 * 60 * 60 * 1000, abort.signal);
    }
    else if (step === "ask" || step === "question") {
      const id = `${turnId}-${step}`;
      const answered = new Promise<ProviderPermissionResponse>((resolve) => session.answers.set(id, resolve));
      if (step === "ask") emit({ type: "session.permission", sessionId, request: { id, name: "Bash", kind: "tool", title: "Run echo", input: { command: "echo lanes" } } });
      else emit({ type: "session.permission", sessionId, request: { id, name: "AskUserQuestion", kind: "question", title: "Question", input: { questions: [{ header: "Pick", question: "Which one?", multiSelect: false, options: [{ label: "First" }, { label: "Second" }, { label: "Third" }] }] } } });
      await Promise.race([answered, sleep(24 * 60 * 60 * 1000, abort.signal)]);
      session.answers.delete(id);
      emit({ type: "session.permission_resolved", sessionId, permissionId: id });
    }
  }
  const reply = text.includes("translation-test-echo") ? text : "done";
  if (!abort.signal.aborted) emit({ type: "timeline.item", sessionId, item: { type: "assistant_message", id: `${turnId}-reply`, text: failed ? "failing" : reply } });
  const state = abort.signal.aborted ? "canceled" : failed ? "failed" : "completed";
  emit({ type: "session.turn", sessionId, turnId, state, ...(failed ? { error: { message: failed } } : null) });
  if (session.abort === abort) session.abort = null;
}

function connection(capabilities: readonly string[]): ProviderConnection {
  const listeners = new Set<Emit>();
  const sessions = new Map<string, Session>();
  const emit: Emit = (event) => {
    for (const listener of listeners) listener(event);
  };
  const handle = async (input: ProviderInput) => {
    switch (input.type) {
      case "catalog":
        emit({ type: "catalog", requestId: input.requestId, catalog: { models: [
          { id: "lanes", label: "Lanes", isDefault: true },
          { id: "translation", label: "Translation" },
        ], modes: [{ id: "default", label: "Default" }], defaultModel: "lanes", defaultMode: "default" } });
        return;
      case "sessions":
        emit({ type: "sessions", requestId: input.requestId, sessions: [] });
        return;
      case "session.open": {
        const persistence = input.persistence ?? { version: 1, data: { lanes: input.sessionId } };
        const tools = Object.values(input.config.mcpServers ?? {}).find((server) => server.type === "http" && server.url.includes("/mcp/agents"));
        sessions.set(input.sessionId, { turn: 0, abort: null, answers: new Map(), tools: tools && tools.type === "http" ? { url: tools.url, headers: tools.headers ?? {} } : null, title: input.config.title ?? null });
        emit({ type: "session.opened", requestId: input.requestId, sessionId: input.sessionId, capabilities, restoration: "core", persistence, title: input.config.title, cwd: input.config.cwd });
        if (input.persistence && input.config.title === "Stored without a prompt") await new Promise((resolve) => setTimeout(resolve, 450));
        emit({ type: "session.ready", requestId: input.requestId, sessionId: input.sessionId });
        return;
      }
      case "session.prompt": {
        const session = sessions.get(input.sessionId);
        if (session) await prompt(input, session, emit);
        return;
      }
      case "session.permission":
        sessions.get(input.sessionId)?.answers.get(input.permissionId)?.(input.response);
        return;
      case "session.interrupt":
        sessions.get(input.sessionId)?.abort?.abort();
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      case "session.close":
        sessions.get(input.sessionId)?.abort?.abort();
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
      for (const session of sessions.values()) session.abort?.abort();
      sessions.clear();
      listeners.clear();
    },
  };
}

const provider: ProviderRegistration = {
  id: "bp-lanes",
  label: "BP Lanes (test)",
  description: "TEST ONLY: turns that run, ask, fail or wait on command. Prompt: hold:<ms> ask wait fail spawn",
  async connect(request) {
    if (!request.versions.includes(1)) throw new Error("Provider protocol version 1 is required");
    return connection(SUPPORTED.filter((capability) => request.capabilities.includes(capability as never)));
  },
};

export default function contribute(server: PluginServerContext) {
  server.registerProvider(provider);
  return () => {};
}
