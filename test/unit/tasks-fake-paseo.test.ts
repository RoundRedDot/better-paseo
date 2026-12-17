import { describe, expect, it } from "vitest";
import { at, createFakePaseo, makeAgent, makeWorkspace } from "./helpers/fake-paseo";

describe("fake PaseoApi", () => {
  it("omits background workspaces and their agents unless explicitly included, on snapshots and live updates", async () => {
    const hidden = makeWorkspace({ id: "hidden", background: true });
    const agent = makeAgent({ id: "child", workspaceId: hidden.id, status: "running" });
    const fake = createFakePaseo({ agents: [agent], workspaces: [hidden] });
    expect((await fake.paseo.agents.list()).entries).toEqual([]);
    expect((await fake.paseo.workspaces.list()).entries).toEqual([]);
    expect((await fake.paseo.workspaces.list({ filter: { includeBackground: true } })).entries).toEqual([hidden]);
    const defaultList = await fake.paseo.agents.list({ subscribe: {} });
    const inclusiveList = await fake.paseo.agents.list({ filter: { includeBackground: true }, subscribe: {} });
    const messages: unknown[] = [];
    defaultList.subscription.subscribe({ snapshot() {}, update: (message) => messages.push(message) });
    inclusiveList.subscription.subscribe({ snapshot() {}, update: (message) => messages.push(message) });
    try {
      expect(inclusiveList.entries.map(({ agent }) => agent.id)).toEqual(["child"]);
      fake.upsertAgent({ ...agent, updatedAt: at(11) });
      // The default list never told of it, so it sends no remove either.
      expect(messages).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ kind: "upsert", agent: expect.objectContaining({ id: "child" }) }) }),
      ]);
    } finally {
      await defaultList.subscription.release();
      await inclusiveList.subscription.release();
    }
  });

  it("answers a subscribed list only once its subscription is ready, with that snapshot, and rejects it when ready fails", async () => {
    const fake = createFakePaseo({ agents: [makeAgent({ id: "a", status: "running" })], workspaces: [makeWorkspace({ id: "ws" })] });
    const release = fake.holdReady();
    let agentsAnswered = false;
    let workspacesAnswered = false;
    const agents = fake.paseo.agents.list({ subscribe: {} }).then((result) => { agentsAnswered = true; return result; });
    const workspaces = fake.paseo.workspaces.list({ subscribe: {} }).then((result) => { workspacesAnswered = true; return result; });
    for (let index = 0; index < 16; index += 1) await Promise.resolve();
    expect([agentsAnswered, workspacesAnswered]).toEqual([false, false]);
    release();
    const [agentList, workspaceList] = await Promise.all([agents, workspaces]);
    expect(await agentList.subscription.ready).toEqual(expect.objectContaining({ entries: agentList.entries }));
    expect(workspaceList.entries.map((entry) => entry.id)).toEqual(["ws"]);
    await agentList.subscription.release();
    await workspaceList.subscription.release();
    fake.failNextReady(() => true, "subscription failed");
    await expect(fake.paseo.agents.list({ subscribe: {} })).rejects.toThrow("subscription failed");
    expect(fake.openSubscriptions()).toBe(0);
  });

  it.each(["index", "predicate", "all", "failure"] as const)("supersedes a held bootstrap on reconnect by %s", async (how) => {
    const agent = makeAgent({ id: "a", title: "first" });
    const fake = createFakePaseo({ agents: [agent] });
    const release = fake.holdSnapshotAnswers();
    const pending = fake.paseo.agents.list({ subscribe: {} });
    const answer = pending.then((list) => list.entries[0]?.agent.title, (error: Error) => error.message);
    await new Promise<void>((resolve) => setImmediate(resolve));
    fake.upsertAgent({ ...agent, title: "buffered" });
    fake.setAgentSilently({ ...agent, title: "fresh" });
    if (how === "failure") fake.failAgentResubscribeWhere(() => true);
    if (how === "index") fake.reconnectAgentSubscription();
    if (how === "predicate") fake.reconnectAgentSubscriptionWhere(() => true);
    if (how === "all") fake.reconnectSubscriptions();
    fake.upsertAgent({ ...agent, title: "live" });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const beforeRelease = await Promise.race([answer, Promise.resolve("still pending")]);
    release();
    expect(beforeRelease).toBe(how === "failure" ? "resubscribe failed" : "fresh");
    if (how !== "failure") {
      const { subscription } = await pending;
      const messages: unknown[] = [];
      subscription.subscribe({ snapshot: (snapshot) => messages.push(snapshot), update: (update) => messages.push(update) });
      expect(messages).toMatchObject([{ entries: [{ agent: { title: "fresh" } }] }, { payload: { agent: { title: "live" } } }]);
      await subscription.release();
    }
    expect(fake.openSubscriptions()).toBe(0);
  });

  it.each(["all", "oldest", "failure"] as const)("settles a held workspace list on reconnect by %s", async (how) => {
    const fake = createFakePaseo();
    const release = fake.holdReady();
    const pending = fake.paseo.workspaces.list({ subscribe: {} });
    const answer = pending.then((list) => list.entries[0]?.id, (error: Error) => error.message);
    await new Promise<void>((resolve) => setImmediate(resolve));
    fake.upsertWorkspace(makeWorkspace({ id: "fresh" }));
    if (how === "failure") fake.failWorkspaceResubscribe();
    if (how === "oldest") fake.reconnectOldestWorkspaceSubscription();
    if (how === "all") fake.reconnectSubscriptions();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const beforeRelease = await Promise.race([answer, Promise.resolve("still pending")]);
    release();
    expect(beforeRelease).toBe(how === "failure" ? "resubscribe failed" : "fresh");
    if (how !== "failure") await (await pending).subscription.release();
    expect(fake.openSubscriptions()).toBe(0);
  });

  it("waits for the fresh label snapshot on reconnect and discards old updates before replay", async () => {
    const fake = createFakePaseo({ withLabelsAndIcons: true });
    const workspaces = fake.paseo.workspaces as unknown as {
      listLabels(options: { subscribe: {} }): Promise<{ labels: unknown[]; subscription: {
        ready: Promise<unknown>;
        subscribe(observer: { snapshot(value: unknown): void; update(value: unknown): void }): void;
        release(): Promise<void>;
      } }>;
    };
    const release = fake.holdReady();
    const pending = workspaces.listLabels({ subscribe: {} });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(await Promise.race([pending, Promise.resolve("still pending")])).toBe("still pending");
    const labels = [{ name: "fresh", color: "red" }];
    fake.setLabels(labels);
    fake.reconnectSubscriptions();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const answer = await Promise.race([pending, Promise.resolve("still pending")]);
    release();
    expect(answer).toMatchObject({ labels });
    const { subscription } = await pending;
    expect(await subscription.ready).toMatchObject({ labels });
    fake.setLabels([]);
    fake.setLabels(labels);
    fake.reconnectSubscriptions();
    const messages: unknown[] = [];
    subscription.subscribe({ snapshot: (value) => messages.push(value), update: (value) => messages.push(value) });
    expect(messages).toMatchObject([{ labels }]);
    await subscription.release();
  });

  it("sends incremental upsert, rename and remove label updates matching the daemon shape", async () => {
    const fake = createFakePaseo({
      withLabelsAndIcons: true,
      workspaces: [makeWorkspace({ id: "ws-1", labels: ["Bug", "ops"] })],
      labels: [{ name: "Bug", color: "red" }],
    });
    const workspaces = fake.paseo.workspaces as unknown as {
      list(options: { subscribe: {} }): Promise<{ subscription: { subscribe(observer: { snapshot(value: unknown): void; update(value: unknown): void }): () => void; release(): Promise<void> } }>;
      listLabels(options: { subscribe: {} }): Promise<{ labels: unknown[]; sync: { mode: string; generation: string; headSeq: number }; subscription: {
        ready: Promise<unknown>;
        subscribe(observer: { snapshot(value: unknown): void; update(value: unknown): void; error?(error: unknown): void }): () => void;
        release(): Promise<void>;
      } }>;
    };
    const wsResult = await workspaces.list({ subscribe: {} });
    const result = await workspaces.listLabels({ subscribe: {} });
    const snapshots: unknown[] = [];
    const orderedEvents: string[] = [];
    const updates: unknown[] = [];
    const errors: unknown[] = [];
    wsResult.subscription.subscribe({
      snapshot: () => {},
      update: (value) => {
        const msg = value as { type: string; payload: { workspace?: { labels?: string[] } } };
        orderedEvents.push(`${msg.type}:${(msg.payload.workspace?.labels ?? []).join(",")}`);
      },
    });
    result.subscription.subscribe({
      snapshot: (value) => snapshots.push(value),
      update: (value) => {
        updates.push(value);
        const msg = value as { type: string; payload: { kind: string; label?: { name: string }; name?: string } };
        orderedEvents.push(`${msg.type}:${msg.payload.kind}:${msg.payload.label?.name ?? msg.payload.name}`);
      },
      error: (value) => errors.push(value),
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toBe(await result.subscription.ready);
    expect(result.sync.mode).toBe("snapshot");

    // Recoloring an existing key preserves its catalog casing ("Bug").
    fake.upsertLabel({ name: "bug", color: "blue" });
    fake.upsertLabel({ name: "  ops  ", color: "teal" });
    // Renaming onto another existing key is rejected.
    expect(() => fake.renameLabel("Bug", { name: "OPS", color: "amber" })).toThrow("label_name_taken");
    // Rename emits workspace_update before workspace.label.update, and uses the stored previousName ("Bug").
    fake.renameLabel("BUG", { name: "defect", color: "amber" });
    // Remove emits workspace_update before workspace.label.update, and uses the stored name ("ops").
    fake.removeLabel("OPS");
    expect(updates).toEqual([
      expect.objectContaining({ type: "workspace.label.update", payload: expect.objectContaining({ kind: "upsert", label: { name: "Bug", color: "blue" }, seq: 1 }) }),
      expect.objectContaining({ type: "workspace.label.update", payload: expect.objectContaining({ kind: "upsert", label: { name: "ops", color: "teal" }, seq: 2 }) }),
      expect.objectContaining({ type: "workspace.label.update", payload: expect.objectContaining({ kind: "upsert", label: { name: "defect", color: "amber" }, previousName: "Bug", seq: 3 }) }),
      expect.objectContaining({ type: "workspace.label.update", payload: expect.objectContaining({ kind: "remove", name: "ops", seq: 4 }) }),
    ]);
    expect(orderedEvents).toEqual([
      "workspace.label.update:upsert:Bug",
      "workspace.label.update:upsert:ops",
      "workspace_update:defect,ops",
      "workspace.label.update:upsert:defect",
      "workspace_update:defect",
      "workspace.label.update:remove:ops",
    ]);

    fake.reconnectOldestLabelSubscription();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toMatchObject({ labels: [{ name: "defect", color: "amber" }] });

    fake.failLabelResubscribe("label resubscribe failed");
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("label resubscribe failed");
    await wsResult.subscription.release();
    expect(fake.openSubscriptions()).toBe(0);
  });

  it("enforces daemon label rules in setLabels (normalize, reject empty/duplicate, rewrite workspaces before remove)", async () => {
    const fake = createFakePaseo({
      withLabelsAndIcons: true,
      workspaces: [makeWorkspace({ id: "ws-1", labels: ["Bug", "Ops"] })],
      labels: [{ name: "Bug", color: "red" }, { name: "Ops", color: "teal" }],
    });
    const workspaces = fake.paseo.workspaces as unknown as {
      list(options: { subscribe: {} }): Promise<{ subscription: { subscribe(observer: { snapshot(value: unknown): void; update(value: unknown): void }): () => void; release(): Promise<void> } }>;
      listLabels(options: { subscribe: {} }): Promise<{ subscription: { subscribe(observer: { snapshot(value: unknown): void; update(value: unknown): void }): () => void; release(): Promise<void> } }>;
    };
    const wsResult = await workspaces.list({ subscribe: {} });
    const labelResult = await workspaces.listLabels({ subscribe: {} });
    const events: string[] = [];
    wsResult.subscription.subscribe({
      snapshot: () => {},
      update: (value) => {
        const msg = value as { type: string; payload: { workspace?: { labels?: string[] } } };
        events.push(`${msg.type}:${(msg.payload.workspace?.labels ?? []).join(",")}`);
      },
    });
    labelResult.subscription.subscribe({
      snapshot: () => {},
      update: (value) => {
        const msg = value as { type: string; payload: { kind: string; label?: { name: string }; name?: string } };
        events.push(`${msg.type}:${msg.payload.kind}:${msg.payload.label?.name ?? msg.payload.name}`);
      },
    });

    expect(() => fake.setLabels([{ name: "   ", color: "red" }])).toThrow("label_name_empty");
    expect(() => fake.setLabels([{ name: "Bug", color: "red" }, { name: "bug", color: "blue" }])).toThrow("label_name_taken");

    fake.setLabels([{ name: "  Bug  ", color: "red" }, { name: "New   Tag", color: "blue" }]);
    expect(events).toEqual([
      "workspace_update:Bug",
      "workspace.label.update:remove:Ops",
      "workspace.label.update:upsert:New Tag",
    ]);

    await wsResult.subscription.release();
    await labelResult.subscription.release();
  });

  it("normalizes and validates initial labels on createFakePaseo", async () => {
    expect(() => createFakePaseo({ withLabelsAndIcons: true, labels: [{ name: "   ", color: "red" }] })).toThrow("label_name_empty");
    expect(() => createFakePaseo({ withLabelsAndIcons: true, labels: [{ name: "Bug", color: "red" }, { name: "bug", color: "blue" }] })).toThrow("label_name_taken");

    const fake = createFakePaseo({
      withLabelsAndIcons: true,
      labels: [{ name: "  Bug  ", color: "red" }, { name: "Ops   Team", color: "teal" }],
    });
    const workspaces = fake.paseo.workspaces as unknown as {
      listLabels(options?: { subscribe?: {} }): Promise<{ labels: Array<{ name: string; color: string }> }>;
    };
    expect((await workspaces.listLabels()).labels).toEqual([
      { name: "Bug", color: "red" },
      { name: "Ops Team", color: "teal" },
    ]);
  });

  it("filters, sorts and pages agents", async () => {
    const fake = createFakePaseo({
      agents: [
        makeAgent({ id: "a", status: "idle", updatedAt: at(1) }),
        makeAgent({ id: "b", status: "idle", updatedAt: at(3) }),
        makeAgent({ id: "c", status: "running", updatedAt: at(2) }),
        makeAgent({ id: "d", status: "idle", updatedAt: at(4), archivedAt: at(5) }),
      ],
    });
    const first = await fake.paseo.agents.list({
      filter: { statuses: ["idle", "closed"] },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: 1 },
    });
    expect(first.entries.map((entry) => entry.agent.id)).toEqual(["b"]);
    expect(first.pageInfo.hasMore).toBe(true);
    const second = await fake.paseo.agents.list({
      filter: { statuses: ["idle", "closed"] },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: 1, cursor: first.pageInfo.nextCursor! },
    });
    expect(second.entries.map((entry) => entry.agent.id)).toEqual(["a"]);
    expect(second.pageInfo.hasMore).toBe(false);
  });

  it("pushes an upsert while an agent matches and a remove only for one it told of, as the daemon", async () => {
    const fake = createFakePaseo({ agents: [makeAgent({ id: "a", status: "running" })] });
    const result = await fake.paseo.agents.list({ filter: { statuses: ["running"] }, subscribe: {} });
    const messages: unknown[] = [];
    result.subscription.subscribe({ snapshot() {}, update: (message) => messages.push(message) });
    fake.upsertAgent(makeAgent({ id: "b", status: "running" }));
    fake.upsertAgent(makeAgent({ id: "a", status: "idle" }));
    fake.upsertAgent(makeAgent({ id: "c", status: "idle" }));
    expect(messages).toEqual([
      expect.objectContaining({ type: "agent_update", payload: expect.objectContaining({ kind: "upsert", agent: expect.objectContaining({ id: "b" }) }) }),
      expect.objectContaining({ type: "agent_update", payload: expect.objectContaining({ kind: "remove", agentId: "a" }) }),
    ]);
    // Told of once, removed once: a second remove is not sent either.
    fake.upsertAgent(makeAgent({ id: "a", status: "closed" }));
    expect(messages).toHaveLength(2);
    await result.subscription.release();
    expect(fake.openSubscriptions()).toBe(0);
  });

  it("answers a held snapshot as it was taken, then each agent's last update, dropping one older than its copy", async () => {
    const fake = createFakePaseo({ agents: [makeAgent({ id: "a", status: "running", updatedAt: at(10) })] });
    const release = fake.holdSnapshotAnswers();
    const listed = fake.paseo.agents.list({ filter: { statuses: ["running"] }, subscribe: {} });
    // The daemon took the request: its snapshot is read.
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    const messages: unknown[] = [];
    fake.upsertAgent(makeAgent({ id: "a", status: "running", updatedAt: at(11), title: "first" }));
    fake.upsertAgent(makeAgent({ id: "a", status: "running", updatedAt: at(12), title: "last" }));
    fake.pushAgentSnapshot(makeAgent({ id: "b", status: "running", updatedAt: at(1) }));
    fake.upsertAgent(makeAgent({ id: "c", status: "idle" }));
    release();
    const result = await listed;
    result.subscription.subscribe({ snapshot() {}, update: (message) => messages.push(message) });
    expect(result.entries.map(({ agent }) => agent.updatedAt)).toEqual([at(10)]);
    expect(messages).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ kind: "upsert", agent: expect.objectContaining({ id: "a", title: "last" }) }) }),
      expect.objectContaining({ payload: expect.objectContaining({ kind: "upsert", agent: expect.objectContaining({ id: "b" }) }) }),
    ]);
    await result.subscription.release();
  });

  it("drops a held update older than the snapshot's copy, and keeps one of the same time", async () => {
    const same = { ...makeAgent({ id: "same", status: "idle", updatedAt: at(10) }), waitingOn: 0 };
    const fake = createFakePaseo({ agents: [makeAgent({ id: "older", status: "idle", updatedAt: at(10) }), same] });
    const release = fake.holdSnapshotAnswers();
    const listed = fake.paseo.agents.list({ filter: { statuses: ["idle"] }, subscribe: {} });
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    const messages: unknown[] = [];
    // Taken before the snapshot: an older copy, sent late. Then a wait that began, same update time.
    fake.pushAgentSnapshot(makeAgent({ id: "older", status: "idle", updatedAt: at(9) }));
    fake.upsertAgent({ ...makeAgent({ id: "same", status: "idle", updatedAt: at(10) }), waitingOn: 1 } as never);
    release();
    const result = await listed;
    result.subscription.subscribe({ snapshot() {}, update: (message) => messages.push(message) });
    expect(messages).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ kind: "upsert", agent: expect.objectContaining({ id: "same", waitingOn: 1 }) }) }),
    ]);
    await result.subscription.release();
  });

  it("sends every remove to a subscription whose snapshot had more pages", async () => {
    const fake = createFakePaseo({ agents: [makeAgent({ id: "a", status: "running" }), makeAgent({ id: "b", status: "running" })] });
    const result = await fake.paseo.agents.list({ filter: { statuses: ["running"] }, page: { limit: 1 }, subscribe: {} });
    expect(result.pageInfo.hasMore).toBe(true);
    const messages: unknown[] = [];
    result.subscription.subscribe({ snapshot() {}, update: (message) => messages.push(message) });
    fake.upsertAgent(makeAgent({ id: "c", status: "idle" }));
    expect(messages).toEqual([
      expect.objectContaining({ type: "agent_update", payload: expect.objectContaining({ kind: "remove", agentId: "c" }) }),
    ]);
    await result.subscription.release();
  });

  it("replays a replacement snapshot after reconnect", async () => {
    const fake = createFakePaseo({ agents: [makeAgent({ id: "a", status: "running" })] });
    const result = await fake.paseo.agents.list({ filter: { statuses: ["running"] }, subscribe: {} });
    const snapshots: unknown[] = [];
    result.subscription.subscribe({ snapshot: (snapshot) => snapshots.push(snapshot), update() {} });
    // As the SDK does, subscribing replays the snapshot `ready` resolves with, the very object.
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toBe(await result.subscription.ready);
    fake.setAgentSilently(makeAgent({ id: "a", status: "idle" }));
    fake.reconnectSubscriptions();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toEqual(expect.objectContaining({ entries: [], pageInfo: expect.objectContaining({ hasMore: false }) }));
    await result.subscription.release();
  });

  it("lists the agents of an archived workspace but not those whose workspace record is gone", async () => {
    const fake = createFakePaseo({
      agents: [makeAgent({ id: "kept", workspaceId: "ws-archived" }), makeAgent({ id: "orphan", workspaceId: "ws-gone" }), makeAgent({ id: "live", workspaceId: "ws" })],
      workspaces: [makeWorkspace({ id: "ws" })],
      archivedWorkspaceIds: ["ws-archived"],
    });
    const listed = await fake.paseo.agents.list({ filter: { includeBackground: true } });
    expect(listed.entries.map((entry) => entry.agent.id).sort()).toEqual(["kept", "live"]);
    const workspaces = await fake.paseo.workspaces.list({ filter: { includeBackground: true } });
    expect(workspaces.entries.map((workspace) => workspace.id)).toEqual(["ws"]);
  });

  it("pages workspaces by key, so one archived after the first page does not shift the next", async () => {
    const fake = createFakePaseo({
      workspaces: ["w0", "w1", "w2", "w3"].map((id) => makeWorkspace({ id })),
      workspacePageSize: 2,
    });
    const first = await fake.paseo.workspaces.list({ filter: { includeBackground: true } });
    expect(first.entries.map((workspace) => workspace.id)).toEqual(["w0", "w1"]);
    fake.removeWorkspace("w0");
    const next = await fake.paseo.workspaces.list({ filter: { includeBackground: true }, page: { limit: 2, cursor: first.pageInfo.nextCursor! } });
    expect(next.entries.map((workspace) => workspace.id)).toEqual(["w2", "w3"]);
  });

  it("offers label definitions and project icons only on new hosts", async () => {
    const old = createFakePaseo();
    expect("listLabels" in old.paseo.workspaces).toBe(false);
    expect("icon" in old.paseo.projects).toBe(false);
    const fresh = createFakePaseo({ withLabelsAndIcons: true, labels: [{ name: "bug", color: "red" }] });
    const workspaces = fresh.paseo.workspaces as unknown as { listLabels(): Promise<{ labels: unknown[] }> };
    expect((await workspaces.listLabels()).labels).toEqual([{ name: "bug", color: "red" }]);
  });

  it("records permission responses", async () => {
    const fake = createFakePaseo({ agents: [makeAgent({ id: "a" })] });
    await fake.paseo.agents.ref("a").respondToPermission({ requestId: "p1", response: { behavior: "allow" } });
    expect(fake.permissionResponses).toEqual([{ agentId: "a", requestId: "p1", response: { behavior: "allow" } }]);
  });
});
