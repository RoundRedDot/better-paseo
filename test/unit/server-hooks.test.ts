import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTurnUsageLedger, registerTurnUsageServer } from "../../server/turn-usage";

type Handler = (payload: unknown, context: unknown) => unknown;

describe("turn end hook", () => {
  let dir = "";
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "server-hooks-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("reads the turn from the timeline when the payload carries none", async () => {
    const added = new Map<string, Handler>();
    const server = {
      addHook(name: string, handler: Handler) { added.set(name, handler); },
      handle: vi.fn(),
    } as unknown as PluginServerContext;
    const ledger = createTurnUsageLedger(dir);
    registerTurnUsageServer(server, ledger, () => 1000);
    const limit = "You've hit your session limit · resets 5:20pm (Asia/Singapore)";
    const refetch = vi.fn(async () => ({ entries: [{ turnId: "turn-1", item: { type: "assistant_message", text: limit } }], error: null }));
    const refresh = vi.fn(async () => ({ agent: { lastUsage: undefined } }));
    const paseo = { agents: { ref: () => ({ refresh, timeline: { refetch } }) } };
    await added.get("agent.turn.after")!(
      { agent: { id: "agent-a", provider: "claude" }, turnId: "turn-1", outcome: { kind: "completed" } },
      { paseo, signal: new AbortController().signal },
    );
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(await ledger.read("agent-a")).toEqual([{ turnId: "turn-1", endedAt: 1000, error: limit }]);
  });
});
