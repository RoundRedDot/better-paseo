import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureTurnRef } from "../../server/turn-refs";
import { createTurnUsageLedger, registerTurnUsageServer, turnError } from "../../server/turn-usage";

type TurnEnded = (event: unknown, context: unknown) => Promise<void>;
type TurnStarted = (event: unknown, context: unknown) => void;

let dir = "";

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "turn-usage-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

interface RegisterOptions {
  settings?: { turnReferences: boolean; turnReferencesDir: string } | null;
  snapshot?: Record<string, unknown>;
  ensureRef?: typeof ensureTurnRef;
}

function register(lastUsage: () => unknown, options: RegisterOptions = {}) {
  const ledger = createTurnUsageLedger(dir);
  let ended: TurnEnded | null = null;
  let started: TurnStarted | null = null;
  const handlers = new Map<string, (input: unknown, context: unknown) => Promise<unknown>>();
  const server = {
    on(name: string, handler: TurnEnded & TurnStarted) {
      if (name === "agent.turn_ended") ended = handler;
      if (name === "agent.turn_started") started = handler;
      return () => {};
    },
    handle(contract: { name: string }, handler: (input: unknown, context: unknown) => Promise<unknown>) { handlers.set(contract.name, handler); },
  } as unknown as PluginServerContext;
  let clock = 1000;
  registerTurnUsageServer(server, ledger, () => clock, options.settings === undefined ? {} : {
    readSettings: async () => options.settings ?? null,
    ...(options.ensureRef ? { ensureRef: options.ensureRef } : {}),
  });
  const refresh = vi.fn(async (): Promise<unknown> => ({ agent: { provider: "claude", status: "idle", capabilities: { supportsStreaming: true }, lastUsage: lastUsage(), labels: {}, ...options.snapshot } }));
  const refetch = vi.fn(async (): Promise<{ entries: Array<{ turnId: string; item: unknown }>; error: null }> => ({ entries: [], error: null }));
  const paseo = { agents: { ref: () => ({ refresh, timeline: { refetch } }) } };
  return {
    refresh,
    refetch,
    start: (turnId: string | null, at: number, agentId = "agent-a") => {
      clock = at;
      started!({ agent: { id: agentId }, turnId }, { paseo });
    },
    end: (turnId: string | null, kind = "completed", at = clock, agentId = "agent-a", extra: { provider?: string; timeline?: unknown[]; error?: string; agent?: Record<string, unknown> } = {}) => {
      clock = at;
      const outcome = extra.error ? { kind, error: { message: extra.error } } : { kind };
      return ended!({ agent: { id: agentId, provider: extra.provider ?? "claude", ...extra.agent }, turnId, outcome, timeline: extra.timeline ?? [] }, { paseo });
    },
    read: (input: unknown) => handlers.get("turns.usage")!(input, { paseo }) as Promise<{ turns: unknown[] }>,
    last: (agentIds: string[]) => handlers.get("turns.last")!({ agentIds }, { paseo }) as Promise<{ turns: unknown[] }>,
  };
}

describe("turn usage ledger", () => {
  it("records each completed turn's usage and survives a fresh ledger", async () => {
    let usage: unknown = { inputTokens: 10, outputTokens: 2, extra: "dropped" };
    const server = register(() => usage);
    await server.end("foreground-turn-1", "completed", 1000);
    usage = { inputTokens: 30, outputTokens: 5 };
    await server.end("foreground-turn-2", "completed", 2000);
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([
      { turnId: "foreground-turn-1", endedAt: 1000, usage: { inputTokens: 10, outputTokens: 2 } },
      { turnId: "foreground-turn-2", endedAt: 2000, usage: { inputTokens: 30, outputTokens: 5 } },
    ]);
    expect(await createTurnUsageLedger(dir).read("agent-a")).toHaveLength(2);
    expect((await server.read({ agentId: "agent-a", since: 1500 })).turns).toHaveLength(1);
  });

  it("retains ends and skips figures for failed, canceled, unnamed, stale and unreported turns", async () => {
    let usage: unknown = { outputTokens: 2 };
    const server = register(() => usage);
    await server.end("t1", "failed");
    await server.end("t2", "canceled");
    await server.end(null);
    await server.end("t3");
    await server.end("t4");
    usage = undefined;
    await server.end("t5");
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([
      { turnId: "t1", endedAt: 1000 },
      { turnId: "t2", endedAt: 1000 },
      { turnId: "t3", endedAt: 1000, usage: { outputTokens: 2 } },
      { turnId: "t4", endedAt: 1000 },
      { turnId: "t5", endedAt: 1000 },
    ]);
  });

  it("never throws from the hook, and reads nothing for an unsafe or unreadable agent", async () => {
    const server = register(() => ({ outputTokens: 1 }));
    server.refresh.mockRejectedValueOnce(new Error("disconnected"));
    await expect(server.end("t1")).resolves.toBeUndefined();
    expect((await server.read({ agentId: "../agent-a" })).turns).toEqual([]);
    await writeFile(join(dir, "agent-b.json"), "{not json");
    expect((await server.read({ agentId: "agent-b" })).turns).toEqual([]);
  });

  it("preserves unreadable history when recording an end with no start or usage", async () => {
    const path = join(dir, "agent-a.json");
    const original = '[{"turnId":"old","endedAt":500,"usage":{"outputTokens":12}},{"turnId":"invalid"}]';
    await writeFile(path, original);
    const server = register(() => undefined);
    await server.end("next", "canceled", 1000, "agent-a", { provider: "antigravity" });
    expect(await readFile(path, "utf8")).toBe(original);
  });

  it("keeps the newest turns and writes concurrent turns in order", async () => {
    const ledger = createTurnUsageLedger(dir);
    await Promise.all(Array.from({ length: 510 }, (_, index) =>
      ledger.record("agent-a", { turnId: `t${index}`, endedAt: index, usage: { outputTokens: index } })));
    const turns = JSON.parse(await readFile(join(dir, "agent-a.json"), "utf8"));
    expect(turns).toHaveLength(500);
    expect(turns[0].turnId).toBe("t10");
    expect(turns[499].turnId).toBe("t509");
  });
});

describe("turn timing ledger", () => {
  it("records when each turn started, including turns no prompt started", async () => {
    let usage: unknown = { outputTokens: 2 };
    const server = register(() => usage);
    server.start("foreground-turn-1", 1000);
    await server.end("foreground-turn-1", "completed", 4000);
    // A background task notification wakes the agent; its usage did not change.
    server.start("autonomous-turn-2", 9000);
    server.start("other-turn", 9100, "agent-b");
    await server.end("autonomous-turn-2", "completed", 15000);
    usage = { outputTokens: 5 };
    server.start("foreground-turn-3", 20000);
    await server.end("foreground-turn-3", "canceled", 21000);
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([
      { turnId: "foreground-turn-1", startedAt: 1000, endedAt: 4000, usage: { outputTokens: 2 } },
      { turnId: "autonomous-turn-2", startedAt: 9000, endedAt: 15000 },
      { turnId: "foreground-turn-3", startedAt: 20000, endedAt: 21000 },
    ]);
    // The canceled turn's figure was never read, so a later turn's still counts.
    await server.end("foreground-turn-4", "completed", 30000);
    expect((await server.read({ agentId: "agent-a" })).turns.at(-1)).toEqual(
      { turnId: "foreground-turn-4", endedAt: 30000, usage: { outputTokens: 5 } });
  });

  it("keeps the timing when the usage read fails", async () => {
    const server = register(() => ({ outputTokens: 1 }));
    server.refresh.mockRejectedValueOnce(new Error("disconnected"));
    server.start("t1", 500);
    await server.end("t1", "completed", 800);
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([{ turnId: "t1", startedAt: 500, endedAt: 800 }]);
  });

  it("answers each agent's latest turn, leaving out agents without one", async () => {
    const server = register(() => undefined);
    server.start("turn-1", 1000);
    await server.end("turn-1", "completed", 4000);
    server.start("turn-2", 9000);
    await server.end("turn-2", "completed", 12_000);
    server.start("turn-b", 2000, "agent-b");
    await server.end("turn-b", "completed", 2500, "agent-b");
    expect((await server.last(["agent-a", "agent-b", "agent-none", "agent-a"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 9000, endedAt: 12_000 },
      { agentId: "agent-b", startedAt: 2000, endedAt: 2500 },
    ]);
  });

  it("reads the latest turn's recorded tokens after restart, including zero cached tokens", async () => {
    const tokens = { inputTokens: 12, cachedInputTokens: 0, outputTokens: 3 };
    const server = register(() => ({ ...tokens, contextWindowUsedTokens: 20 }));
    server.start("agy-turn", 1000);
    await server.end("agy-turn", "completed", 2000, "agent-a", { provider: "antigravity" });

    const restarted = register(() => undefined);
    expect((await restarted.last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 1000, endedAt: 2000, tokens },
    ]);
    expect(restarted.refresh).not.toHaveBeenCalled();

    restarted.start("next-turn", 3000);
    await restarted.end("next-turn", "completed", 4000);
    expect((await restarted.last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 3000, endedAt: 4000 },
    ]);
  });

  it("answers the latest end even when an older completed turn was written late", async () => {
    const server = register(() => undefined);
    let release!: (snapshot: unknown) => void;
    server.refresh.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    server.start("slow-turn", 1000);
    const slow = server.end("slow-turn", "completed", 2000, "agent-a", { provider: "antigravity" });
    server.start("next-turn", 3000);
    await server.end("next-turn", "canceled", 4000);
    release({ agent: { lastUsage: { outputTokens: 20 } } });
    await slow;

    expect((await register(() => undefined).last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 3000, endedAt: 4000 },
    ]);
  });

  it("keeps an end without a start or usage so the previous turn does not resurface", async () => {
    const server = register(() => ({ outputTokens: 12 }));
    server.start("reported-turn", 1000);
    await server.end("reported-turn", "completed", 2000, "agent-a", { provider: "antigravity" });
    await server.end("unobserved-turn", "canceled", 3000, "agent-a", { provider: "antigravity" });
    expect((await register(() => undefined).last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", endedAt: 3000 },
    ]);
  });

  it("takes the most recent recorded cost even when an older cost arrives late", async () => {
    const ledger = createTurnUsageLedger(dir);
    await ledger.record("agent-a", { turnId: "newer", endedAt: 3000, usage: { totalCostUsd: 2 } });
    await ledger.record("agent-a", { turnId: "older", endedAt: 2000, usage: { totalCostUsd: 1 } });
    expect((await register(() => undefined).last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", endedAt: 3000, totalCostUsd: 2 },
    ]);
  });

  it("answers the cost the latest costed turn ended on", async () => {
    let usage: unknown = { outputTokens: 5, totalCostUsd: 0.25 };
    const server = register(() => usage);
    await server.end("turn-1", "completed", 1000);
    // A turn without a new figure keeps the earlier cost.
    usage = undefined;
    server.start("turn-2", 2000);
    await server.end("turn-2", "completed", 3000);
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", startedAt: 2000, endedAt: 3000, totalCostUsd: 0.25 }]);
    usage = { outputTokens: 9, totalCostUsd: 0.4 };
    await server.end("turn-3", "completed", 4000);
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", endedAt: 4000, totalCostUsd: 0.4, tokens: { outputTokens: 9 } }]);
  });
});

describe("turn errors", () => {
  const limit = "You've hit your session limit · resets 5:20pm (Asia/Singapore)";
  const reply = (text: string) => ({ type: "assistant_message", text });

  it("reads Claude's error reply and the daemon's failure, and nothing else", () => {
    const completed = { kind: "completed" } as const;
    expect(turnError("claude", completed, [{ type: "tool_call" }, reply(limit)])).toBe(limit);
    expect(turnError("claude", completed, [reply("API Error: 529 Overloaded")])).toBe("API Error: 529 Overloaded");
    expect(turnError("claude", completed, [reply("Claude AI usage limit reached|1792660800")])).toBe("Claude AI usage limit reached|1792660800");
    // A real answer that quotes the error, an error the turn moved past, another provider.
    expect(turnError("claude", completed, [reply(`The banner said: ${limit}`)])).toBeUndefined();
    expect(turnError("claude", completed, [reply(limit), { type: "tool_call" }])).toBeUndefined();
    expect(turnError("codex", completed, [reply(limit)])).toBeUndefined();
    expect(turnError("claude", completed, [])).toBeUndefined();
    expect(turnError("codex", { kind: "failed", error: { message: " You've hit your usage limit. " } }, [])).toBe("You've hit your usage limit.");
  });

  it.each([
    ["claude", "API Error: 529 Overloaded"],
    ["codex", "Connection closed before response completed"],
    ["grok", "Provider exited with code 1"],
    ["cursor", "Please authenticate to continue. Run `/login` to log in."],
  ])("records a %s failure without relying on its wording", async (provider, message) => {
    const server = register(() => undefined);
    server.start("failed-turn", 1000);
    await server.end("failed-turn", "failed", 2000, "agent-a", { provider, error: message });
    expect((await server.last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 1000, endedAt: 2000, error: message },
    ]);
    server.start("next-turn", 3000);
    await server.end("next-turn", "canceled", 4000, "agent-a", { provider });
    expect((await server.last(["agent-a"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 3000, endedAt: 4000 },
    ]);
  });

  it("records the error with the turn and answers it as the latest turn's", async () => {
    // The limit reply arrives with zero usage, so the turn has no new figure.
    const server = register(() => ({ inputTokens: 0, outputTokens: 0 }));
    await server.end("turn-1", "completed", 1000, "agent-a", { timeline: [reply("Done.")] });
    server.start("turn-2", 2000);
    await server.end("turn-2", "completed", 2500, "agent-a", { timeline: [reply(limit)] });
    await server.end("turn-b", "failed", 3000, "agent-b", { provider: "codex", error: "You've hit your usage limit." });
    expect((await server.read({ agentId: "agent-a" })).turns.at(-1)).toEqual({ turnId: "turn-2", startedAt: 2000, endedAt: 2500, error: limit });
    expect((await server.last(["agent-a", "agent-b"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 2000, endedAt: 2500, error: limit },
      { agentId: "agent-b", endedAt: 3000, error: "You've hit your usage limit." },
    ]);
  });

  it("reads the ended turn from the timeline when the host sends an empty timeline", async () => {
    const server = register(() => undefined);
    const monthly = "You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage?from=cc_cli_limit_message · your 5-hour limit resets 5:30pm (Asia/Singapore)";
    server.refetch.mockResolvedValueOnce({ entries: [{ turnId: "turn-1", item: reply(monthly) }], error: null });
    await server.end("turn-1", "completed", 1000);
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", endedAt: 1000, error: monthly }]);
    server.refetch.mockResolvedValueOnce({ entries: [{ turnId: "turn-2", item: reply(monthly) }], error: null });
    server.start("turn-3", 2000);
    await server.end("turn-3", "completed", 3000);
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", startedAt: 2000, endedAt: 3000 }]);
  });

  it("recovers an already recorded zero-token Claude limit on card read", async () => {
    const server = register(() => ({ inputTokens: 0, outputTokens: 0 }));
    await server.end("turn-1", "completed", 1000);
    server.refetch.mockResolvedValueOnce({ entries: [{ turnId: "turn-1", item: reply(limit) }], error: null });
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", endedAt: 1000, error: limit }]);
  });

  it("answers a turn end that is still being recorded", async () => {
    const server = register(() => ({ outputTokens: 0 }));
    let release!: () => void;
    server.refresh.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ agent: {} }); }));
    const ending = server.end("turn-1", "completed", 1000, "agent-a", { timeline: [reply(limit)] });
    const asked = server.last(["agent-a"]);
    release();
    await ending;
    expect((await asked).turns).toEqual([{ agentId: "agent-a", endedAt: 1000, error: limit }]);
  });

  it("returns recorded times, tokens, cost and errors without reading a cold Claude tail", async () => {
    const server = register(() => ({ inputTokens: 0, outputTokens: 0, totalCostUsd: 0.02 }));
    server.start("turn-1", 900);
    await server.end("turn-1", "completed", 1000);
    await server.end("turn-2", "failed", 1100, "agent-b", { error: "recorded failure" });
    server.refetch.mockClear().mockResolvedValue({ entries: [{ turnId: "turn-1", item: reply(limit) }], error: null });
    server.refresh.mockResolvedValueOnce({ agent: { provider: "claude", status: "idle", capabilities: { supportsStreaming: false } } });
    expect((await server.last(["agent-a", "agent-b"])).turns).toEqual([
      { agentId: "agent-a", startedAt: 900, endedAt: 1000, tokens: { inputTokens: 0, outputTokens: 0 }, totalCostUsd: 0.02 },
      { agentId: "agent-b", endedAt: 1100, error: "recorded failure" },
    ]);
    expect(server.refetch).not.toHaveBeenCalled();
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", startedAt: 900, endedAt: 1000, totalCostUsd: 0.02, error: limit }]);
    expect(server.refetch).toHaveBeenCalledOnce();
  });
});

describe("turn references", () => {
  const settings = { turnReferences: true, turnReferencesDir: "/never/used" };
  const answer = [{ type: "assistant_message", text: "All done." }];
  const refStub = () => {
    const calls: Array<Record<string, unknown>> = [];
    const ensureRef = vi.fn(async (input: Record<string, unknown>) => { calls.push(input); return `CLAUDE-${calls.length}`; });
    return { calls, ensureRef: ensureRef as never };
  };

  it("records the reference with the turn and answers it from both RPCs", async () => {
    const { calls, ensureRef } = refStub();
    const server = register(() => ({ outputTokens: 4 }), { settings, ensureRef });
    await server.end("t1", "completed", 1000, "agent-a", { timeline: answer });
    await server.end("t2", "completed", 2000, "agent-a", { timeline: answer });
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([
      { turnId: "t1", endedAt: 1000, usage: { outputTokens: 4 }, ref: "CLAUDE-1" },
      { turnId: "t2", endedAt: 2000, ref: "CLAUDE-2" },
    ]);
    expect((await server.last(["agent-a"])).turns).toEqual([{ agentId: "agent-a", endedAt: 2000, ref: "CLAUDE-2" }]);
    expect(calls[1]).toMatchObject({ refsDir: "/never/used", provider: "claude", agentId: "agent-a", turnId: "t2", assistantText: "All done.", existingAgentRefs: ["CLAUDE-1"] });
  });

  it("issues nothing while the setting is off or unreadable", async () => {
    const { ensureRef } = refStub();
    for (const [agentId, state] of [["agent-off", { turnReferences: false, turnReferencesDir: "" }], ["agent-unreadable", null]] as const) {
      const server = register(() => undefined, { settings: state, ensureRef });
      await server.end("t1", "completed", 1000, agentId, { timeline: answer });
      expect((await server.read({ agentId })).turns).toEqual([{ turnId: "t1", endedAt: 1000 }]);
    }
    expect(ensureRef).not.toHaveBeenCalled();
  });

  it.each([
    ["a background agent", { agent: { background: true } }],
    ["a child agent", { agent: { parentAgentId: "agent-parent" } }],
    ["a Herald agent", { snapshot: { labels: { "herald.role": "summary" } } }],
    ["a subagent", { snapshot: { labels: { "paseo.parent-agent-id": "agent-parent" } } }],
    ["a plugin helper", { snapshot: { labels: { "better-paseo.purpose": "title" } } }],
    ["a Herald summary title", { agent: { title: "Herald summary" } }],
  ])("never issues a reference to %s", async (_name, patch) => {
    const { ensureRef } = refStub();
    const server = register(() => undefined, { settings, ensureRef, snapshot: (patch as { snapshot?: Record<string, unknown> }).snapshot });
    await server.end("t1", "completed", 1000, "agent-a", { timeline: answer, agent: (patch as { agent?: Record<string, unknown> }).agent });
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([{ turnId: "t1", endedAt: 1000 }]);
    expect(ensureRef).not.toHaveBeenCalled();
  });

  it("issues nothing for failed, canceled, empty, placeholder and card-only turns", async () => {
    const { ensureRef } = refStub();
    const server = register(() => undefined, { settings, ensureRef });
    await server.end("t1", "failed", 1000, "agent-a", { error: "boom", timeline: answer });
    await server.end("t2", "canceled", 1100, "agent-a", { timeline: answer });
    await server.end("t3", "completed", 1200, "agent-a", { timeline: [] });
    await server.end("t4", "completed", 1300, "agent-a", { timeline: [{ type: "assistant_message", text: "." }] });
    await server.end("t5", "completed", 1400, "agent-a", { timeline: [{ type: "plugin", text: "herald-summary" }] });
    await server.end("t6", "completed", 1500, "agent-a", { timeline: [{ type: "assistant_message", text: "You've hit your session limit · resets 5pm" }] });
    expect(ensureRef).not.toHaveBeenCalled();
    expect(((await server.read({ agentId: "agent-a" })).turns as Array<Record<string, unknown>>).some((turn) => "ref" in turn)).toBe(false);
  });

  it("issues nothing when the daemon snapshot with the agent's labels cannot be read", async () => {
    const { ensureRef } = refStub();
    const server = register(() => undefined, { settings, ensureRef });
    server.refresh.mockRejectedValueOnce(new Error("disconnected"));
    await server.end("t1", "completed", 1000, "agent-a", { timeline: answer });
    expect(ensureRef).not.toHaveBeenCalled();
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([{ turnId: "t1", endedAt: 1000 }]);
  });

  it("reads the turn's own reply from the timeline tail for any provider, past a trailing card", async () => {
    const { calls, ensureRef } = refStub();
    const server = register(() => undefined, { settings, ensureRef });
    server.refetch.mockResolvedValueOnce({ entries: [
      { turnId: "other", item: { type: "assistant_message", text: "Older" } },
      { turnId: "t1", item: { type: "assistant_message", text: "The answer" } },
      { turnId: "t1", item: { type: "plugin", text: "card" } },
    ], error: null });
    await server.end("t1", "completed", 1000, "agent-a", { provider: "codex" });
    expect(server.refetch).toHaveBeenCalledWith(expect.objectContaining({ direction: "tail", limit: 20 }));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ provider: "codex", assistantText: "The answer" });
    server.refetch.mockResolvedValueOnce({ entries: [{ turnId: "t2", item: { type: "plugin", text: "herald-summary" } }], error: null });
    await server.end("t2", "completed", 2000, "agent-a", { provider: "codex" });
    expect(calls).toHaveLength(1);
  });

  it("does not read the timeline for another provider while references are off", async () => {
    const server = register(() => undefined, { settings: { turnReferences: false, turnReferencesDir: "" } });
    await server.end("t1", "completed", 1000, "agent-a", { provider: "codex" });
    expect(server.refetch).not.toHaveBeenCalled();
  });

  it("keeps the turn's timing and usage when a reference cannot be issued", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ensureRef = vi.fn(async () => { throw new Error("lock failed"); }) as never;
    const server = register(() => ({ outputTokens: 3 }), { settings, ensureRef });
    server.start("t1", 500);
    await server.end("t1", "completed", 900, "agent-a", { timeline: answer });
    expect((await server.read({ agentId: "agent-a" })).turns).toEqual([{ turnId: "t1", startedAt: 500, endedAt: 900, usage: { outputTokens: 3 } }]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does not issue a second reference when the ledger already holds one for the turn", async () => {
    const { ensureRef } = refStub();
    const ledger = createTurnUsageLedger(dir);
    await ledger.record("agent-a", { turnId: "t1", endedAt: 500, ref: "CLAUDE-9" });
    const server = register(() => undefined, { settings, ensureRef });
    await server.end("t1", "completed", 1000, "agent-a", { timeline: answer });
    expect(ensureRef).not.toHaveBeenCalled();
    expect((await server.read({ agentId: "agent-a" })).turns.at(-1)).toEqual({ turnId: "t1", endedAt: 1000, ref: "CLAUDE-9" });
  });

  it("answers turns.usage only after the agent's pending turn end is recorded", async () => {
    const { ensureRef } = refStub();
    const server = register(() => undefined, { settings, ensureRef });
    let release!: () => void;
    server.refresh.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ agent: { labels: {}, lastUsage: undefined } });
    }));
    const ending = server.end("t1", "completed", 1000, "agent-a", { timeline: answer });
    const asked = server.read({ agentId: "agent-a" });
    const other = await server.read({ agentId: "agent-b" });
    expect(other.turns).toEqual([]);
    release();
    await ending;
    expect((await asked).turns).toEqual([{ turnId: "t1", endedAt: 1000, ref: "CLAUDE-1" }]);
  });
});
