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
  it("shares one scan across disposable APIs from the same session only", async () => {
    const { fake, agents, read } = fixture();
    const batch = (index: number, session: string) =>
      read({ ...fake.paseo }, [agents[index]!.id], "round", ["workspace.read", "daemon.read"], session);
    await batch(0, "one");
    await batch(101, "one");
    await batch(206, "one");
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2);
    await batch(0, "two");
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
  });
  it("remembers a failed list for concurrent and later batches until the round expires", async () => {
    const { fake, agents, read } = fixture();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const release = fake.holdPages();
      fake.failNextAgentList((options) => Boolean(options.page?.cursor), "page failed");
      const first = read(fake.paseo, [agents[0]!.id], "failed-round");
      await vi.waitFor(() => expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2));
      const second = read(fake.paseo, [agents[1]!.id], "failed-round");
      release();
      await Promise.all([first, second]);
      await read(fake.paseo, [agents[2]!.id], "failed-round");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2);
      expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(3);
      expect(report).toHaveBeenCalledTimes(1);
      now.mockReturnValue(31_001);
      await read(fake.paseo, [agents[3]!.id], "failed-round");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
    } finally { now.mockRestore(); report.mockRestore(); }
  });
  it("does not extend the absolute 30-second deadline when repeatedly reused", async () => {
    const { fake, agents, read } = fixture();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      const release = fake.holdPages();
      const first = read(fake.paseo, [agents[0]!.id], "absolute");
      await vi.waitFor(() => expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2));
      now.mockReturnValue(21_000);
      release();
      await first;
      for (let time = 23_000; time <= 49_000; time += 2_000) {
        now.mockReturnValue(time);
        await read(fake.paseo, [agents[0]!.id], "absolute");
        expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2);
      }
      now.mockReturnValue(51_001);
      await read(fake.paseo, [agents[0]!.id], "absolute");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
    } finally { now.mockRestore(); }
  });

  it("reports a failed page and rereads the entire batch by id", async () => {
    const { fake, agents, read } = fixture();
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fake.failNextAgentList((options) => Boolean(options.page?.cursor), "page failed");
      const result = await read(fake.paseo, [agents[0]!.id, agents[206]!.id], "failure-direct");
      expect(result.entries.every((entry) => entry.availability.issue === null)).toBe(true);
      expect(report).toHaveBeenCalled();
      expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(2);
      expect(fake.calls.findIndex((call) => call.method === "workspaces.list")).toBeGreaterThan(fake.calls.map((call) => call.method).lastIndexOf("agents.ref.refresh"));
    } finally { report.mockRestore(); }
  });

  it("propagates an id-read failure after a list failure", async () => {
    const { fake, agents, read } = fixture();
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fake.failNextAgentList(() => true, "list failed");
      fake.failRefreshes(new Error("id read failed"));
      await expect(read(fake.paseo, [agents[0]!.id], "fallback-failure")).rejects.toThrow("id read failed");
      expect(report).toHaveBeenCalled();
    } finally { report.mockRestore(); }
  });

  it.each(["repeat", "limit"])("reports the %s guard and rereads all ids", async (kind) => {
    const { fake, agents, read } = fixture();
    const page = await fake.paseo.agents.list({ page: { limit: 200 } });
    let calls = 0;
    vi.spyOn(fake.paseo.agents, "list").mockImplementation(async () => {
      if (++calls > 1001) throw new Error("test overflow");
      return { ...page, entries: kind === "repeat" ? page.entries : [], pageInfo: { ...page.pageInfo, nextCursor: kind === "repeat" ? "same" : `cursor-${calls}` } };
    });
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await read(fake.paseo, [agents[0]!.id, agents[206]!.id], `guard-${kind}`);
      expect(result.entries.every((entry) => entry.availability.issue === null)).toBe(true);
      expect(report).toHaveBeenCalled();
      expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(2);
    } finally { report.mockRestore(); }
  });
  it("shares an in-flight list between batches and expires it after short idle", async () => {
    const { fake, agents, read } = fixture();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      const release = fake.holdPages();
      const first = read(fake.paseo, [agents[0]!.id], "concurrent");
      await vi.waitFor(() => expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2));
      const second = read(fake.paseo, [agents[1]!.id], "concurrent");
      release();
      await Promise.all([first, second]);
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2);
      now.mockReturnValue(5_001);
      await read(fake.paseo, [agents[2]!.id], "concurrent");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(4);
    } finally { now.mockRestore(); }
  });

  it("evicts the oldest of 16 rounds and expires reused rounds after short idle", async () => {
    const { fake, agents, read } = fixture();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      for (let index = 0; index < 17; index++) await read(fake.paseo, [agents[0]!.id], `round-${index}`);
      await read(fake.paseo, [agents[0]!.id], "round-0");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(36);
      now.mockReturnValue(5_001);
      await read(fake.paseo, [agents[0]!.id], "round-0");
      expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(38);
    } finally { now.mockRestore(); }
  });

  it("reports repeated cursors without consuming a partial list", async () => {
    const { fake, agents, read } = fixture();
    const page = await fake.paseo.agents.list({ page: { limit: 200 } });
    let calls = 0;
    vi.spyOn(fake.paseo.agents, "list").mockImplementation(async () => {
      if (++calls > 3) throw new Error("test overflow");
      return { ...page, pageInfo: { ...page.pageInfo, nextCursor: "repeat" } };
    });
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await read(fake.paseo, [agents[0]!.id], "repeat");
      expect(report.mock.calls[0]![1]).toEqual(expect.objectContaining({ message: expect.stringContaining("repeated cursor") }));
      expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(1);
    } finally { report.mockRestore(); }
  });

  it("reports a list exceeding 1000 pages", async () => {
    const { fake, agents, read } = fixture();
    let calls = 0;
    vi.spyOn(fake.paseo.agents, "list").mockImplementation(async () => {
      if (++calls > 1001) throw new Error("test overflow");
      return { requestId: "page", entries: [], pageInfo: { nextCursor: `cursor-${calls}`, prevCursor: null, hasMore: true } };
    });
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await read(fake.paseo, [agents[0]!.id], "too-many");
      expect(report.mock.calls[0]![1]).toEqual(expect.objectContaining({ message: expect.stringContaining("page limit") }));
      expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(1);
    } finally { report.mockRestore(); }
  });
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

  it("falls back on a failed second page and retries the list in a new round", async () => {
    const { fake, agents, read } = fixture();
    fake.failNextAgentList((options) => Boolean(options.page?.cursor), "page failed");
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await read(fake.paseo, [agents[0]!.id], "failure-round")).entries[0]!.availability.issue).toBeNull();
      expect(report).toHaveBeenCalled();
      expect(fake.calls.filter((call) => call.method === "agents.ref.refresh")).toHaveLength(1);
    } finally { report.mockRestore(); }
    expect((await read(fake.paseo, [agents[0]!.id], "failure-round")).entries[0]!.availability.issue).toBeNull();
    expect(fake.calls.filter((call) => call.method === "agents.list")).toHaveLength(2);
    expect((await read(fake.paseo, [agents[0]!.id], "new-round")).entries[0]!.availability.issue).toBeNull();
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
