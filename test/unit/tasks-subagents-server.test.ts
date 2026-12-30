import type { PaseoApi } from "@getpaseo/client";
import { describe, expect, it, vi } from "vitest";
import {
  applySubagentUpdate,
  createSubagentRegistry,
  createSubagentWatch,
  type SeedDaemon,
  type SubagentDescriptor,
} from "../../server/tasks/provider-subagents";

const BASE = Date.parse("2026-10-22T09:00:00.000Z");
const iso = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();

function descriptor(id: string, overrides: Partial<SubagentDescriptor> = {}): SubagentDescriptor {
  return {
    id,
    parentAgentId: "parent",
    provider: "claude",
    title: "general-purpose",
    description: `Task ${id}`,
    status: "running",
    createdAt: iso(0),
    updatedAt: iso(1),
    subtitle: "general-purpose · Opus 5.5",
    ...overrides,
  };
}

function upsert(subagent: SubagentDescriptor) {
  return { type: "agent.provider_subagents.update", payload: { kind: "upsert", subagent } };
}

type Agent = { id: string; archivedAt?: string | null; capabilities?: { supportsStreaming?: boolean }; background?: boolean; internal?: boolean; labels?: Record<string, string>; backgroundWorkspace?: boolean };

function fakeDaemon(agents: Agent[], lists: Record<string, SubagentDescriptor[]>, pageSize = 200, backgroundDiscovery = false) {
  const daemon = {
    supportsBackgroundWorkspaces: () => backgroundDiscovery,
    fetchAgents: vi.fn(async ({ page, filter }: { page: { limit: number; cursor?: string }; filter?: { includeBackground: boolean; labels: Record<string, string> } }) => {
      const entries = agents.filter((agent) => (
        !agent.internal && (filter?.includeBackground || (!agent.background && !agent.backgroundWorkspace)) &&
        Object.entries(filter?.labels ?? {}).every(([key, value]) => agent.labels?.[key] === value)
      ));
      const start = page.cursor ? Number(page.cursor) : 0;
      const size = Math.min(page.limit, pageSize);
      const next = start + size < entries.length ? String(start + size) : null;
      return { entries: entries.slice(start, start + size).map((agent) => ({ agent })), pageInfo: { nextCursor: next } };
    }),
    fetchAgent: vi.fn(async (id: string) => {
      const agent = agents.find((candidate) => candidate.id === id);
      return agent ? { agent } : null;
    }),
    listProviderSubagents: vi.fn(async (id: string) => {
      if (!(id in lists)) throw new Error(`Agent not found: ${id}`);
      return { subagents: lists[id]! };
    }),
    close: vi.fn(async () => {}),
  };
  return daemon satisfies SeedDaemon;
}

function fakeEvents() {
  const observers: Array<{ snapshot(value: unknown): void; update(message: unknown): void; error?(error: unknown): void }> = [];
  const observeEvents = vi.fn(() => ({
    subscriptionId: "events",
    ready: Promise.resolve({}),
    subscribe(observer: (typeof observers)[number]) {
      observers.push(observer);
      return () => {};
    },
    release: async () => {},
  }));
  return {
    paseo: { observeEvents } as unknown as PaseoApi,
    observeEvents,
    emit: (message: unknown) => observers.forEach((observer) => observer.update(message)),
    resubscribe: () => observers.forEach((observer) => observer.snapshot({})),
    fail: () => observers.forEach((observer) => observer.error?.(new Error("disconnected"))),
  };
}

const live = { capabilities: { supportsStreaming: true } };

async function readSeed(registry: ReturnType<typeof createSubagentRegistry>, daemon: SeedDaemon, now = () => BASE) {
  await createSubagentWatch(registry, async () => daemon, now).read(fakeEvents().paseo);
}

function heldList() {
  let release!: () => void;
  const promise = new Promise<{ subagents: SubagentDescriptor[] }>((resolve) => {
    release = () => resolve({ subagents: [] });
  });
  return { promise, release };
}

describe("provider subagent registry", () => {
  it("keeps running, failed, completed and canceled subagents", () => {
    const registry = createSubagentRegistry(() => BASE);
    registry.upsert(descriptor("a"));
    registry.upsert(descriptor("b", { status: "failed", updatedAt: iso(2) }));
    registry.upsert(descriptor("c", { status: "completed" }));
    registry.upsert(descriptor("d", { status: "canceled" }));
    expect(registry.read().subagents?.map((subagent) => [subagent.id, subagent.status])).toEqual([["a", "running"], ["b", "failed"], ["c", "completed"], ["d", "canceled"]]);

    registry.upsert(descriptor("a", { status: "completed", updatedAt: iso(3) }));
    expect(registry.read().subagents?.find((subagent) => subagent.id === "a")?.status).toBe("completed");
  });

  it("answers null while the version holds, and a new version when the list moves", () => {
    const registry = createSubagentRegistry(() => BASE);
    registry.upsert(descriptor("a"));
    const first = registry.read();
    expect(registry.read(first.version)).toEqual({ version: first.version, subagents: null });
    // The same descriptor again is the same news.
    registry.upsert(descriptor("a"));
    expect(registry.read(first.version).subagents).toBeNull();
    registry.upsert(descriptor("a", { status: "failed", updatedAt: iso(2) }));
    const second = registry.read(first.version);
    expect(second.version).not.toBe(first.version);
    expect(second.subagents?.[0]?.status).toBe("failed");
  });

  it("never lets an older copy undo a newer one", () => {
    const registry = createSubagentRegistry(() => BASE);
    registry.upsert(descriptor("a", { status: "completed", updatedAt: iso(5) }));
    registry.upsert(descriptor("a", { status: "running", updatedAt: iso(1) }));
    expect(registry.read().subagents?.[0]?.status).toBe("completed");
  });

  it("forgets finished subagents after a week, and a parent once it is archived", () => {
    let now = BASE;
    const registry = createSubagentRegistry(() => now);
    registry.upsert(descriptor("old", { status: "failed", updatedAt: iso(0) }));
    registry.upsert(descriptor("complete", { status: "completed", updatedAt: iso(0) }));
    registry.upsert(descriptor("still-running", { status: "running", updatedAt: iso(0) }));
    registry.upsert(descriptor("other", { parentAgentId: "archived", status: "failed", updatedAt: iso(0) }));
    registry.dropParent("archived");
    expect(registry.read().subagents?.map((subagent) => subagent.id)).toEqual(["old", "complete", "still-running"]);
    now = BASE + 8 * 24 * 60 * 60_000;
    expect(registry.read().subagents?.map((subagent) => subagent.id)).toEqual(["still-running"]);
  });

  it("reads upserts and removes off the update feed, and ignores timeline items", () => {
    const registry = createSubagentRegistry(() => BASE);
    applySubagentUpdate(registry, upsert(descriptor("a")));
    applySubagentUpdate(registry, { type: "agent.provider_subagents.update", payload: { kind: "timeline", parentAgentId: "parent", subagentId: "a" } });
    expect(registry.read().subagents?.map((subagent) => subagent.id)).toEqual(["a"]);
    applySubagentUpdate(registry, { type: "agent.provider_subagents.update", payload: { kind: "remove", parentAgentId: "parent", subagentId: "a" } });
    expect(registry.read().subagents).toEqual([]);
  });
});

describe("provider subagent seed", () => {
  it("restores a completed subagent from a loaded parent's daemon list", async () => {
    const registry = createSubagentRegistry(() => BASE);
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [descriptor("NoticeRowDesign", { status: "completed", updatedAt: iso(3) })] });
    await readSeed(registry, daemon);
    expect(registry.read().subagents).toMatchObject([{ id: "NoticeRowDesign", parentAgentId: "parent", status: "completed" }]);
  });

  it("lists only loaded, unarchived agents, across pages", async () => {
    const registry = createSubagentRegistry(() => BASE);
    const daemon = fakeDaemon(
      [
        { id: "parent", ...live },
        // A stored record: listing it would load and resume the agent.
        { id: "stored", capabilities: { supportsStreaming: false } },
        { id: "archived", archivedAt: iso(0), ...live },
        { id: "second-page", ...live },
      ],
      {
        parent: [descriptor("a", { status: "failed" })],
        "second-page": [descriptor("b", { parentAgentId: "second-page" })],
      },
      2,
    );
    await readSeed(registry, daemon);
    expect(daemon.listProviderSubagents.mock.calls.map(([id]) => id).sort()).toEqual(["parent", "second-page"]);
    expect(registry.read().subagents?.map((subagent) => subagent.id).sort()).toEqual(["a", "b"]);
  });

  it("drops what a parent's list no longer has, but keeps what changed after the seed began", async () => {
    const registry = createSubagentRegistry(() => BASE);
    registry.upsert(descriptor("gone", { updatedAt: iso(1) }));
    registry.upsert(descriptor("newer", { updatedAt: iso(20) }));
    await readSeed(registry, fakeDaemon([{ id: "parent", ...live }], { parent: [] }), () => BASE + 10 * 60_000);
    expect(registry.read().subagents?.map((subagent) => subagent.id)).toEqual(["newer"]);
  });
});

// Let the fake daemon finish its background work before advancing the board clock.
async function pollAndFlush(watch: ReturnType<typeof createSubagentWatch>, paseo: PaseoApi) {
  await watch.read(paseo);
  await new Promise<void>((done) => setImmediate(done));
}

describe("provider subagent watch", () => {
  it("serves the cached version during a slow refresh and reuses the seed connection until idle", async () => {
    vi.useFakeTimers();
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [descriptor("child", { updatedAt: iso(0) })] });
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(), connect);
    const slow = heldList();
    try {
      const first = await watch.read(events.paseo);
      events.resubscribe();
      daemon.listProviderSubagents.mockImplementationOnce(() => slow.promise);
      await vi.advanceTimersByTimeAsync(4_000);
      const answer = vi.fn();
      void watch.read(events.paseo, first.version).then(answer);
      await vi.advanceTimersByTimeAsync(0);
      expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(2);
      expect(answer).toHaveBeenCalledWith({ version: first.version, subagents: null });
      expect(connect).toHaveBeenCalledOnce();
      expect(daemon.close).not.toHaveBeenCalled();
      slow.release();
      await vi.advanceTimersByTimeAsync(0);
      expect((await watch.read(events.paseo, first.version)).subagents).toEqual([]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(daemon.close).toHaveBeenCalledOnce();
      events.resubscribe();
      await watch.read(events.paseo);
      await vi.advanceTimersByTimeAsync(0);
      expect(connect).toHaveBeenCalledTimes(2);
      watch.stop();
      expect(daemon.close).toHaveBeenCalledTimes(2);
    } finally {
      slow.release();
      watch.stop();
      vi.useRealTimers();
    }
  });

  it("prepares just one more seed batch for the next poll and cancels it on stop", async () => {
    vi.useFakeTimers();
    const events = fakeEvents();
    const agents = Array.from({ length: 33 }, (_, i) => ({ id: String(i), ...live }));
    const daemon = fakeDaemon(agents, { ...Object.fromEntries(agents.map(({ id }) => [id, []])),
      "16": [descriptor("child", { parentAgentId: "16" })] });
    const watch = createSubagentWatch(createSubagentRegistry(), async () => daemon);
    try {
      const first = await watch.read(events.paseo);
      expect(first.subagents).toEqual([]);
      await vi.advanceTimersByTimeAsync(3_999);
      expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
      await vi.advanceTimersByTimeAsync(11_001);
      expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(32);
      expect((await watch.read(events.paseo, first.version)).subagents).toMatchObject([{ id: "child" }]);
      await vi.advanceTimersByTimeAsync(0);
      watch.stop();
      daemon.listProviderSubagents.mockClear();
      await watch.read(events.paseo);
      watch.stop();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
    } finally {
      watch.stop();
      vi.useRealTimers();
    }
  });

  it("discards a failed connection and retries pending parents on a fresh one", async () => {
    let now = BASE;
    const events = fakeEvents();
    const first = fakeDaemon([{ id: "parent", ...live }], { parent: [] });
    const next = fakeDaemon([{ id: "parent", ...live }], { parent: [descriptor("child")] });
    const connect = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(next);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), connect, () => now);
    await watch.read(events.paseo);
    events.resubscribe();
    first.listProviderSubagents.mockRejectedValueOnce(new Error("Transport closed"));
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(first.close).toHaveBeenCalledOnce();
    now += 30_000;
    await pollAndFlush(watch, events.paseo);
    expect(watch.registry.read().subagents).toMatchObject([{ id: "child" }]);
    expect(next.fetchAgent).toHaveBeenCalledWith("parent");
    watch.stop();
  });

  it("discovers independent dispatched workers without sweeping other background agents", async () => {
    let now = BASE;
    const events = fakeEvents();
    const dispatch = { "paseo-bots.session-role": "dispatched-worker", "paseo-bots.asked-in": "requester" };
    const agents: Agent[] = [
      { id: "normal", ...live },
      { id: "background-worker", ...live, background: true, labels: dispatch },
      { id: "workspace-worker", ...live, backgroundWorkspace: true, labels: dispatch },
      { id: "linked-worker", ...live, backgroundWorkspace: true, labels: { ...dispatch, "paseo.parent-agent-id": "parent" } },
      { id: "helper", ...live, background: true },
      { id: "private-worker", ...live, background: true, internal: true, labels: dispatch },
    ];
    const daemon = fakeDaemon(agents, Object.fromEntries(agents.map(({ id }) => [id, []])), 2, true);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);

    await watch.read(events.paseo);
    expect(daemon.fetchAgents.mock.calls).toContainEqual([{ page: { limit: 200 }, filter: { includeBackground: true, labels: { "paseo-bots.session-role": "dispatched-worker" } } }]);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["normal", "background-worker", "workspace-worker"]);
    events.resubscribe();
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    watch.loaded(events.paseo, "background-worker");
    watch.loaded(events.paseo, "helper");
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat().slice(3)).toEqual(["normal", "background-worker", "workspace-worker", "background-worker"]);
  });

  it("rechecks a workspace-only worker's parent link before listing it on a later batch", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents: Agent[] = Array.from({ length: 16 }, (_, i) => ({ id: String(i), ...live }));
    const worker = { id: "worker", ...live, backgroundWorkspace: true, labels: { "paseo-bots.session-role": "dispatched-worker" } };
    agents.push(worker);
    const daemon = fakeDaemon(agents, Object.fromEntries(agents.map(({ id }) => [id, []])), 200, true);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);
    await watch.read(events.paseo);
    agents[16] = { ...worker, labels: { ...worker.labels, "paseo.parent-agent-id": "parent" } };
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgent).toHaveBeenCalledExactlyOnceWith("worker");
    expect(daemon.listProviderSubagents).not.toHaveBeenCalledWith("worker");
  });

  it("seeds unrelated active parents on the first board read without listing an unfinished replay", async () => {
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }, { id: "replaying", ...live }], { parent: [descriptor("child")], replaying: [] });
    vi.useFakeTimers();
    const watch = createSubagentWatch(createSubagentRegistry(), async () => daemon);
    try {
      watch.loaded(events.paseo, "replaying");
      expect((await watch.read(events.paseo)).subagents?.map(({ id }) => id)).toEqual(["child"]);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["parent"]);
      await watch.read(events.paseo);
      await vi.advanceTimersByTimeAsync(0);
      expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["parent", "replaying"]);
    } finally {
      watch.stop();
      vi.useRealTimers();
    }
  });

  it("retries a failed seed with a healthy feed without listing parents already read", async () => {
    let now = BASE;
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }, { id: "other", ...live }], { parent: [descriptor("child")], other: [] });
    daemon.listProviderSubagents.mockRejectedValueOnce(new Error("connection closed"));
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);

    expect((await watch.read(events.paseo)).subagents).toEqual([]);
    now += 30_000;
    await pollAndFlush(watch, events.paseo);
    expect(watch.registry.read().subagents?.map(({ id }) => id)).toEqual(["child"]);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["parent", "other", "parent"]);
  });

  it("retains a failed replay after the seed is complete and drops a parent confirmed ineligible", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents: Agent[] = [];
    const daemon = fakeDaemon(agents, { parent: [descriptor("child")], removed: [] });
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);
    await watch.read(events.paseo);
    watch.loaded(events.paseo, "parent");
    watch.loaded(events.paseo, "removed");
    agents.push({ id: "parent", ...live }, { id: "removed", ...live });
    daemon.listProviderSubagents.mockRejectedValueOnce(new Error("timed out")).mockRejectedValueOnce(new Error("timed out"));
    now += 4_000;
    expect((await watch.read(events.paseo)).subagents).toEqual([]);
    agents.pop();
    now += 30_000;
    expect((await watch.read(events.paseo)).subagents?.map(({ id }) => id)).toEqual(["child"]);
    now += 30_000;
    await watch.read(events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["parent", "removed", "parent"]);
  });

  it("advances a healthy list batch after slow discovery even if one parent keeps failing", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents = Array.from({ length: 18 }, (_, i) => ({ id: String(i), ...live }));
    const daemon = fakeDaemon(agents, Object.fromEntries(agents.map(({ id }) => [id, []])));
    const fetch = daemon.fetchAgents.getMockImplementation()!;
    daemon.fetchAgents.mockImplementationOnce(async (input) => {
      now += 10_000;
      return fetch(input);
    });
    const list = daemon.listProviderSubagents.getMockImplementation()!;
    daemon.listProviderSubagents.mockImplementation((id) => id === "0" ? Promise.reject(new Error("Parent unavailable")) : list(id));
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);
    await watch.read(events.paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual([...agents.map(({ id }) => id), "0"]);
  });

  it("advances healthy batches with no feed, reuses discovery and polls a completed scan after 30 seconds", async () => {
    let now = BASE;
    const paseo = { observeEvents: () => { throw new Error("not allowed"); } } as unknown as PaseoApi;
    const agents = Array.from({ length: 34 }, (_, i) => ({ id: String(i), ...live }));
    const daemon = fakeDaemon(agents, Object.fromEntries(agents.map(({ id }) => [id, []])), 10);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);

    await watch.read(paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
    now += 4_000;
    await pollAndFlush(watch, paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(32);
    now += 4_000;
    await pollAndFlush(watch, paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(34);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(4);
    now += 29_999;
    await watch.read(paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(34);
    now += 1;
    await pollAndFlush(watch, paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(50);
  });

  it("rechecks cached parents before listing and leaves a slow metadata read pending", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents: Agent[] = Array.from({ length: 19 }, (_, i) => ({ id: String(i), ...live }));
    const daemon = fakeDaemon(agents, Object.fromEntries(agents.map(({ id }) => [id, []])));
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);
    await watch.read(events.paseo);
    agents[16] = { id: "16", capabilities: { supportsStreaming: false } };
    const lookup = daemon.fetchAgent.getMockImplementation()!;
    daemon.fetchAgent.mockImplementation(async (id) => {
      if (id === "17") now += 10_000;
      return lookup(id);
    });
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgent.mock.calls.flat()).toEqual(["16", "17"]);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
    daemon.fetchAgent.mockImplementation(lookup);
    now += 30_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat().slice(16)).toEqual(["17", "18"]);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(1);
  });

  it("allows a new scan without a feed when the last pending parent is archived", async () => {
    let now = BASE;
    const paseo = { observeEvents: () => { throw new Error("not allowed"); } } as unknown as PaseoApi;
    const agents: Agent[] = [{ id: "old", ...live }];
    const daemon = fakeDaemon(agents, { old: [], new: [descriptor("child", { parentAgentId: "new" })] });
    daemon.listProviderSubagents.mockRejectedValueOnce(new Error("timed out"));
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);
    await watch.read(paseo);
    watch.dropParent("old");
    agents.splice(0, 1, { id: "new", ...live });
    now += 30_000;
    expect((await watch.read(paseo)).subagents?.map(({ id }) => id)).toEqual(["child"]);
  });

  it("discovers once per scan and skips repeated reads while the only parent is replaying", async () => {
    let now = BASE;
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [descriptor("child")] });
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), connect, () => now);

    watch.loaded(events.paseo, "parent");
    expect((await watch.read(events.paseo)).subagents).toEqual([]);
    expect(connect).toHaveBeenCalledTimes(1);
    await watch.read(events.paseo);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(daemon.listProviderSubagents).not.toHaveBeenCalled();
    now += 4_000;
    await watch.read(events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(1);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(1);

    now += 4_000;
    events.resubscribe();
    watch.loaded(events.paseo, "parent");
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(2);
    await watch.read(events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(2);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(1);
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(2);
  });

  it("bounds replay hints while the board is closed and recovers the oldest through discovery", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents: Agent[] = [];
    const daemon = fakeDaemon(agents, { oldest: [], newest: [] });
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);
    await watch.read(events.paseo);

    const ids = ["oldest", ...Array.from({ length: 199 }, (_, i) => `closed-${i}`), "newest"];
    for (const id of ids) watch.loaded(events.paseo, id);
    agents.push({ id: "oldest", ...live }, { id: "newest", ...live });
    expect(daemon.listProviderSubagents).not.toHaveBeenCalled();
    now += 4_000;
    await watch.read(events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["newest", "oldest"]);
  });

  it("does not list subagents from turn and open hooks without a board request", async () => {
    vi.useFakeTimers();
    try {
      const events = fakeEvents();
      const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [] });
      const connect = vi.fn(async () => daemon);
      const watch = createSubagentWatch(createSubagentRegistry(() => BASE), connect, () => BASE);
      await watch.ensure(events.paseo);
      watch.loaded(events.paseo, "parent");
      await vi.advanceTimersByTimeAsync(4_000);
      events.resubscribe();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(connect).not.toHaveBeenCalled();
      expect(daemon.listProviderSubagents).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds a seed batch and advances to the remaining parents on board requests", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents = Array.from({ length: 20 }, (_, i) => ({ id: String(i), ...live }));
    const daemon = fakeDaemon(agents, Object.fromEntries(agents.map(({ id }) => [id, []])), 10);
    let inFlight = 0;
    let peak = 0;
    daemon.listProviderSubagents.mockImplementation(async () => {
      peak = Math.max(peak, ++inFlight);
      await Promise.resolve();
      inFlight--;
      return { subagents: [] };
    });
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);

    await watch.read(events.paseo);
    expect(peak).toBe(2);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
    await watch.read(events.paseo);
    expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(16);
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(agents.map(({ id }) => id));
  });

  it("coalesces slow seed callers and waits after completion before retrying without a feed", async () => {
    let now = BASE;
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [] });
    const slow = heldList();
    daemon.listProviderSubagents.mockImplementationOnce(() => slow.promise);
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), connect, () => now);

    const first = watch.read(events.paseo);
    await vi.waitFor(() => expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(1));
    events.resubscribe();
    events.fail();
    now += 60_000;
    const second = vi.fn();
    const concurrent = watch.read(events.paseo).then(second);
    await vi.waitFor(() => expect(second).toHaveBeenCalledWith({ version: expect.any(String), subagents: [] }));
    slow.release();
    await Promise.all([first, concurrent]);
    expect(connect).toHaveBeenCalledTimes(1);
    now += 29_999;
    await watch.read(events.paseo);
    expect(connect).toHaveBeenCalledTimes(1);
    now += 1;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(2);
    now += 30_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(3);
    events.resubscribe();
    now += 30_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(4);
  });

  it("stops sending new lists after a slow batch and keeps the remaining parent for another read", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents = ["first", "second", "third"].map((id) => ({ id, ...live }));
    const daemon = fakeDaemon(agents, { first: [], second: [], third: [] });
    const slow = heldList();
    daemon.listProviderSubagents.mockImplementationOnce(() => slow.promise).mockImplementationOnce(() => slow.promise);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);

    const first = watch.read(events.paseo);
    await vi.waitFor(() => expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(2));
    now += 10_000;
    slow.release();
    await first;
    now += 4_000;
    await watch.read(events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["first", "second"]);
    now += 26_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["first", "second", "third"]);
  });

  it("starts the feed and a seed with the first request, and answers after the seed", async () => {
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [descriptor("a", { status: "failed" })] });
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(() => BASE), connect, () => BASE);

    const first = await watch.read(events.paseo);
    expect(events.observeEvents).toHaveBeenCalledWith(["agent.provider_subagents.update"]);
    expect(first.subagents?.map((subagent) => subagent.id)).toEqual(["a"]);
    expect(daemon.close).not.toHaveBeenCalled();

    // Live from then on: no second seed for the next request.
    events.emit(upsert(descriptor("b", { status: "running", updatedAt: iso(5) })));
    const second = await watch.read(events.paseo, first.version);
    expect(second.subagents?.map((subagent) => subagent.id)).toEqual(["a", "b"]);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("seeds on the next eligible board request when the feed resubscribes", async () => {
    let now = BASE;
    const events = fakeEvents();
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [] });
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), connect, () => now);
    await watch.read(events.paseo);
    events.fail();
    events.resubscribe();
    await watch.read(events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(1);
    now += 4_000;
    await pollAndFlush(watch, events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(2);
    now += 60_000;
    await watch.read(events.paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(2);
  });

  it("without the feed, seeds again on request at most every 30 seconds", async () => {
    let now = BASE;
    const paseo = { observeEvents: () => { throw new Error("not allowed"); } } as unknown as PaseoApi;
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [] });
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), connect, () => now);
    await watch.read(paseo);
    now += 10_000;
    await watch.read(paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(1);
    now += 30_000;
    await pollAndFlush(watch, paseo);
    expect(daemon.fetchAgents).toHaveBeenCalledTimes(2);
  });

  it("reads an agent opened from storage once its replay is done, several in one connection", async () => {
    let now = BASE;
    const events = fakeEvents();
    const agents: Agent[] = [];
    const daemon = fakeDaemon(agents, {
      first: [descriptor("a", { parentAgentId: "first", status: "failed" })],
      second: [descriptor("b", { parentAgentId: "second", status: "failed" })],
    });
    const connect = vi.fn(async () => daemon);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), connect, () => now);
    await watch.read(events.paseo);
    watch.loaded(events.paseo, "first");
    watch.loaded(events.paseo, "second");
    watch.loaded(events.paseo, "stored");
    agents.push({ id: "first", ...live }, { id: "second", ...live }, { id: "stored" });
    now += 3_999;
    expect((await watch.read(events.paseo)).subagents).toEqual([]);
    expect(connect).toHaveBeenCalledTimes(1);
    now += 1;
    expect((await watch.read(events.paseo)).subagents?.map((subagent) => subagent.id)).toEqual(["a", "b"]);
    expect(connect).toHaveBeenCalledOnce();
    expect(daemon.listProviderSubagents.mock.calls.flat()).toEqual(["first", "second"]);
  });

  it("answers an empty list where the host's daemon cannot be reached", async () => {
    const events = fakeEvents();
    const watch = createSubagentWatch(createSubagentRegistry(() => BASE), async () => null, () => BASE);
    expect((await watch.read(events.paseo)).subagents).toEqual([]);
    // No API yet (a test harness, an older host): nothing starts.
    expect((await createSubagentWatch(undefined, async () => null).read(undefined)).subagents).toEqual([]);
  });

  it("releases the event feed on stop and ignores in-flight refreshes", async () => {
    let now = BASE;
    const released = vi.fn(async () => {});
    let unsubscribed = 0;
    const observers: Array<{ snapshot(value: unknown): void; update(message: unknown): void; error?(error: unknown): void }> = [];
    const paseo = {
      observeEvents: vi.fn(() => ({
        subscriptionId: "events",
        ready: Promise.resolve({}),
        subscribe(observer: (typeof observers)[number]) {
          observers.push(observer);
          return () => { unsubscribed += 1; };
        },
        release: released,
      })),
    } as unknown as PaseoApi;
    const daemon = fakeDaemon([{ id: "parent", ...live }], { parent: [descriptor("a")] });
    const slow = heldList();
    daemon.listProviderSubagents.mockImplementationOnce(() => slow.promise);
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => daemon, () => now);

    const inFlight = watch.read(paseo);
    await vi.waitFor(() => expect(daemon.listProviderSubagents).toHaveBeenCalledTimes(1));
    watch.stop();
    expect(unsubscribed).toBe(1);
    expect(released).toHaveBeenCalledTimes(1);
    expect(daemon.close).toHaveBeenCalledTimes(1);
    slow.release();
    await inFlight;
    // Late feed events after stop are ignored and cached subagents are cleared on stop.
    observers[0]?.update(upsert(descriptor("late", { updatedAt: iso(10) })));
    expect(watch.registry.read().subagents).toEqual([]);

    // Starting again opens a fresh feed and seeds cleanly.
    const next = await watch.read(paseo);
    expect(paseo.observeEvents).toHaveBeenCalledTimes(2);
    expect(next.subagents?.map((s) => s.id)).toEqual(["a"]);
  });

  it("releases an event feed only once when stop arrives while subscription.ready is pending", async () => {
    const now = Date.parse("2026-11-11T10:00:00.000Z");
    const released = vi.fn(async () => {});
    let unsubscribed = 0;
    let resolveReady!: (value: unknown) => void;
    const paseo = {
      observeEvents: vi.fn(() => ({
        subscriptionId: "events",
        ready: new Promise((resolve) => { resolveReady = resolve; }),
        subscribe() {
          return () => { unsubscribed += 1; };
        },
        release: released,
      })),
    } as unknown as PaseoApi;
    const watch = createSubagentWatch(createSubagentRegistry(() => now), async () => null, () => now);
    const pending = watch.ensure(paseo);
    watch.stop();
    resolveReady({});
    await pending;
    expect(unsubscribed).toBe(1);
    expect(released).toHaveBeenCalledTimes(1);
  });
});
