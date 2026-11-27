import { describe, expect, it, vi } from "vitest";
import { createTaskAvailability } from "../../server/tasks/availability";
import { titleGenerationSettingsSchema } from "../../shared/title-generation";
import { createFakePaseo, makeAgent, makeWorkspace } from "./helpers/fake-paseo";

function fixture() {
  const agents = Array.from({ length: 207 }, (_, index) => makeAgent({ id: `agent-${String(index).padStart(3, "0")}`, cwd: "/tmp", workspaceId: "ws", provider: "codex", model: "model" }));
  const fake = createFakePaseo({ agents, workspaces: [makeWorkspace({ id: "ws", background: true })], providerEntries: [{ provider: "codex", enabled: true, status: "ready" }], models: { codex: [{ id: "model", isSelectable: true } as never] } });
  const settings = { read: async () => ({ status: "ready" as const, revision: "1", values: titleGenerationSettingsSchema.parse({}) }), subscribe: () => () => {} };
  const read = createTaskAvailability(settings, () => true, async () => true, async () => null);
  return { fake, agents, read };
}

describe("availability round agent pages", () => {
  it("shares two daemon pages across 207 cards and reads no listed agent by id", async () => {
    const { fake, agents, read } = fixture();
    const ids = agents.map((agent) => agent.id);
    for (let i = 0; i < ids.length; i += 100) await read(fake.paseo, ids.slice(i, i + 100));
    expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(207);
    fake.calls.length = 0;
    for (let i = 0; i < ids.length; i += 100) {
      const result = await read(fake.paseo, ids.slice(i, i + 100), "round-1");
      expect(result.entries.every((entry) => entry.availability.issue === null)).toBe(true);
    }
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2);
    expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(0);
    const firstWorkspace = fake.calls.findIndex((call) => call.method === "workspaces.list");
    expect(firstWorkspace).toBeGreaterThan(fake.calls.map((call) => call.method).lastIndexOf("agents.list"));
    await read(fake.paseo, [ids[0]!], "round-2");
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
  });

  it("reads an agent archived between pages by id before reading its workspace", async () => {
    const { fake, agents, read } = fixture();
    const release = fake.holdPages();
    const result = read(fake.paseo, [agents[206]!.id], "archive-round");
    await vi.waitFor(() => expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2));
    fake.upsertAgent({ ...agents[206]!, archivedAt: "2026-11-27T00:00:00Z" });
    release();
    expect((await result).entries[0]!.availability.issue).toBeNull();
    expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(1);
    expect(fake.calls.findIndex((call) => call.method === "workspaces.list")).toBeGreaterThan(fake.calls.findIndex((call) => call.method === "agents.ref.refresh"));
  });

  it("rejects a failed second page and retries a complete list", async () => {
    const { fake, agents, read } = fixture();
    fake.failNextAgentList((options) => Boolean(options.page?.cursor), "page failed");
    await expect(read(fake.paseo, [agents[0]!.id], "failure-round")).rejects.toThrow("page failed");
    expect(fake.calls.some((call) => call.method === "workspaces.list")).toBe(false);
    expect((await read(fake.paseo, [agents[0]!.id], "failure-round")).entries[0]!.availability.issue).toBeNull();
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
  });

  it("expires a round snapshot after 30 seconds", async () => {
    const { fake, agents, read } = fixture();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      await read(fake.paseo, [agents[0]!.id], "bounded-round");
      now.mockReturnValue(31_000);
      await read(fake.paseo, [agents[0]!.id], "bounded-round");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps requests without a round id as exact per-id reads", async () => {
    const { fake, agents, read } = fixture();
    await read(fake.paseo, [agents[0]!.id]);
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(0);
    expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(1);
  });
});
