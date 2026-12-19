import { mkdir, mkdtemp, readFile, rm, writeFile, readdir } from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execCommand } = vi.hoisted(() => ({ execCommand: vi.fn() }));
vi.mock("@getpaseo/plugin/server", () => ({ execCommand }));

import { registerTasksServer } from "../../server/tasks/register";
import { subagentReadKey } from "../../shared/subagent-read";
import { createSubagentArchives, createSubagentMarks, createSubagentReads, createSubagentUnreads, createStopMarks, STOP_MARK_MAX_AGE_MS, STOPS_KEPT } from "../../server/tasks/stop-marks";
import { createSubagentRegistry, createSubagentWatch } from "../../server/tasks/provider-subagents";
import type { PaseoApi } from "../../server/paseo-types";

const DAY = 24 * 60 * 60 * 1000;
let dir = "";
let path = "";
let clock = Date.parse("2026-10-21T00:00:00Z");
const now = () => clock;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "stop-marks-"));
  path = join(dir, "data", "tasks-stops.json");
  clock = Date.parse("2026-10-21T00:00:00Z");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ids = async (marks: ReturnType<typeof createStopMarks>) => (await marks.list()).map((stop) => stop.agentId);

describe("tasks stop marks", () => {
  it("saves a mark and a fresh instance loads it, oldest first", async () => {
    const marks = createStopMarks(path, now);
    await marks.mark("agent-a");
    clock += 1000;
    await marks.mark("agent-b");
    clock += 1000;
    await marks.mark("agent-a");
    expect(await ids(createStopMarks(path, now))).toEqual(["agent-b", "agent-a"]);
    const [stop] = await createStopMarks(path, now).list();
    expect(stop).toEqual({ agentId: "agent-b", stoppedAt: new Date(clock - 1000).toISOString() });
    expect((await readdir(join(dir, "data"))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("starts empty from a missing file, and from corrupt or mis-shaped ones", async () => {
    expect(await createStopMarks(path, now).list()).toEqual([]);
    await createStopMarks(path, now).mark("agent-a");
    for (const text of ["{not json", "[]", '{"stops":"x"}', '{"stops":[{"agentId":1}]}', ""]) {
      await writeFile(path, text);
      const marks = createStopMarks(path, now);
      expect(await marks.list()).toEqual([]);
      await marks.mark("agent-b");
      expect(await ids(createStopMarks(path, now))).toEqual(["agent-b"]);
    }
  });

  it("drops entries older than 30 days, with unsafe ids and bad times, on load", async () => {
    const at = (age: number) => new Date(clock - age).toISOString();
    await createStopMarks(path, now).mark("seed");
    await writeFile(path, JSON.stringify({ stops: [
      { agentId: "old", stoppedAt: at(STOP_MARK_MAX_AGE_MS + DAY) },
      { agentId: "../evil", stoppedAt: at(DAY) },
      { agentId: "bad-time", stoppedAt: "yesterday" },
      { agentId: "edge", stoppedAt: at(STOP_MARK_MAX_AGE_MS - 1000) },
      { agentId: "fresh", stoppedAt: at(DAY) },
    ] }));
    const marks = createStopMarks(path, now);
    expect(await ids(marks)).toEqual(["edge", "fresh"]);
    // A mark ages out while the server runs, too.
    clock += 2000;
    expect(await ids(marks)).toEqual(["fresh"]);
  });

  it("keeps 501 individual provider reads across parents until the provider retention window passes", async () => {
    const reads = createSubagentReads(path, now);
    const keys = Array.from({ length: 501 }, (_, i) =>
      subagentReadKey("parent-" + i, { id: "child", updatedAt: new Date(clock).toISOString() }));
    for (const key of keys) await reads.mark(key);
    expect(await ids(reads)).toEqual(keys);
    clock += 7 * DAY - 1;
    expect(await ids(createSubagentReads(path, now))).toEqual(keys);
    clock += 2;
    expect(await ids(reads)).toEqual([]);
  });

  it("keeps the newest marks within the cap", async () => {
    const stops = Array.from({ length: STOPS_KEPT + 20 }, (_, index) => ({ agentId: `agent-${index}`, stoppedAt: new Date(clock - 1000 + index).toISOString() }));
    await createStopMarks(path, now).mark("seed");
    await writeFile(path, JSON.stringify({ stops }));
    const marks = createStopMarks(path, now);
    const kept = await ids(marks);
    expect(kept).toHaveLength(STOPS_KEPT);
    expect(kept[0]).toBe("agent-20");
    await marks.mark("one-more");
    const saved = JSON.parse(await readFile(path, "utf8")).stops;
    expect(saved).toHaveLength(STOPS_KEPT);
    expect(saved[saved.length - 1].agentId).toBe("one-more");
  });

  it("writes only when a mark changes", async () => {
    const marks = createStopMarks(path, now);
    await marks.mark("agent-a");
    const written = await readFile(path, "utf8");
    await writeFile(path, "sentinel");
    await marks.clear("agent-unknown");
    await marks.list();
    expect(await readFile(path, "utf8")).toBe("sentinel");
    await marks.clear("agent-a");
    expect(await readFile(path, "utf8")).not.toBe("sentinel");
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ stops: [] });
    expect(written).toContain("agent-a");
  });

  it("serializes overlapping writes so the file ends with the final state", async () => {
    const marks = createStopMarks(path, now);
    await Promise.all(Array.from({ length: 30 }, (_, index) => marks.mark(`agent-${index}`)));
    await Promise.all([marks.clear("agent-3"), marks.mark("agent-3"), marks.clear("agent-4")]);
    expect(await ids(createStopMarks(path, now))).toEqual(await ids(marks));
    expect(await ids(marks)).not.toContain("agent-4");
    expect(await ids(marks)).toContain("agent-3");
  });

  it("survives a write that fails", async () => {
    const marks = createStopMarks(join(dir, "blocked", "tasks-stops.json"), now);
    await writeFile(join(dir, "blocked"), "not a directory");
    await expect(marks.mark("agent-a")).resolves.toBeUndefined();
    expect(await ids(marks)).toEqual(["agent-a"]);
  });
});

describe("tasks stop marks on the server", () => {
  const readsPath = () => join(dir, "tasks-reads.json");
  const unreadsPath = () => join(dir, "tasks-unreads.json");
  const subagentMarksFile = () => join(dir, "tasks-subagent-marks.json");

  function setup() {
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const events = new Map<string, (event: unknown) => unknown>();
    const server = {
      registerSettings() {},
      on(name: string, handler: (event: unknown) => unknown) { events.set(name, handler); return () => {}; },
      before() { return () => {}; },
      handle(contract: { name: string }, handler: (input: unknown) => Promise<unknown>) { handlers.set(contract.name, handler); },
    } as unknown as PluginServerContext;
    registerTasksServer(
      server,
      createStopMarks(path, now),
      undefined,
      undefined,
      createStopMarks(readsPath(), now),
      undefined,
      undefined,
      createStopMarks(unreadsPath(), now),
      createSubagentMarks(subagentMarksFile(), now),
    );
    return {
      call: async (name: string, input: unknown) => handlers.get(name)!(input),
      stopped: async () => ((await handlers.get("tasks.stopped")!({})) as { stops: Array<{ agentId: string }> }).stops.map((stop) => stop.agentId),
      reads: async () => ((await handlers.get("tasks.reads")!({})) as { reads: Array<{ agentId: string }> }).reads.map((read) => read.agentId),
      unreads: async () => ((await handlers.get("tasks.unreads")!({})) as { unreads: Array<{ agentId: string }> }).unreads.map((mark) => mark.agentId),
      subagentArchives: async () => ((await handlers.get("tasks.subagent-archives")!({})) as { archives: Array<{ agentId: string }> }).archives.map((mark) => mark.agentId),
      subagentMarks: async () => (await handlers.get("tasks.subagent-marks")!({})) as {
        reads: Array<{ agentId: string; readAt: string }>;
        unreads: Array<{ agentId: string; unreadAt: string }>;
        archives: Array<{ agentId: string; archivedAt: string }>;
      },
      event: async (name: string, id: string) => { await events.get(name)!({ agent: { id } }); },
    };
  }

  it("clears a mark when the agent starts a new turn or is archived, and keeps the others", async () => {
    const marks = createStopMarks(path, now);
    await marks.mark("agent-a");
    await marks.mark("agent-b");
    await marks.mark("agent-c");
    // A restarted server reads them back from the file.
    const server = setup();
    expect(await server.stopped()).toEqual(["agent-a", "agent-b", "agent-c"]);
    await server.event("agent.turn_started", "agent-a");
    await server.event("agent.archived", "agent-c");
    await server.event("agent.turn_started", "agent-unknown");
    expect(await server.stopped()).toEqual(["agent-b"]);
    expect(await ids(createStopMarks(path, now))).toEqual(["agent-b"]);
  });

  it("clears a read mark the same way: the next turn or the archive", async () => {
    const reads = createStopMarks(readsPath(), now);
    await reads.mark("agent-a");
    await reads.mark("agent-b");
    await reads.mark("agent-c");
    const server = setup();
    expect(await server.reads()).toEqual(["agent-a", "agent-b", "agent-c"]);
    await server.event("agent.turn_started", "agent-a");
    await server.event("agent.archived", "agent-c");
    expect(await server.reads()).toEqual(["agent-b"]);
  });

  it("clears an unread mark the same way: the next turn or the archive", async () => {
    const unreads = createStopMarks(unreadsPath(), now);
    await unreads.mark("agent-a");
    await unreads.mark("agent-b");
    await unreads.mark("agent-c");
    const server = setup();
    expect(await server.unreads()).toEqual(["agent-a", "agent-b", "agent-c"]);
    await server.event("agent.turn_started", "agent-a");
    await server.event("agent.archived", "agent-c");
    expect(await server.unreads()).toEqual(["agent-b"]);
  });

  it("handles provider subagent unread, read, archive, and unarchive marks in mutual exclusion", async () => {
    const server = setup();
    const ref = { parentAgentId: "parent-1", id: "sub-1", updatedAt: "2026-10-21T00:00:00.000Z" };
    const key = subagentReadKey(ref.parentAgentId, ref);

    expect(await server.call("tasks.unread-subagent", ref)).toEqual({ ok: true, error: null });
    expect(await server.unreads()).toEqual([key]);

    // Marking read clears the unread mark and records a read mark.
    expect(await server.call("tasks.read-subagent", ref)).toEqual({ ok: true, error: null });
    expect(await server.unreads()).toEqual([]);
    expect(await server.reads()).toEqual([key]);

    // Marking unread again, then archiving clears unread and records archive.
    expect(await server.call("tasks.unread-subagent", ref)).toEqual({ ok: true, error: null });
    expect(await server.call("tasks.archive-subagent", ref)).toEqual({ ok: true, error: null });
    expect(await server.unreads()).toEqual([]);
    expect(await server.subagentArchives()).toEqual([key]);

    // Unarchiving clears the archive mark.
    expect(await server.call("tasks.unarchive-subagent", ref)).toEqual({ ok: true, error: null });
    expect(await server.subagentArchives()).toEqual([]);
  });

  it("serializes concurrent unread and archive on the same subagent occurrence in one atomic store", async () => {
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const server = {
      registerSettings() {},
      on() { return () => {}; },
      before() { return () => {}; },
      handle(contract: { name: string }, handler: (input: unknown) => Promise<unknown>) { handlers.set(contract.name, handler); },
    } as unknown as PluginServerContext;
    const base = createSubagentMarks(subagentMarksFile(), now);
    let releaseFirst!: () => void;
    let enteredFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const firstEntered = new Promise<void>((resolve) => { enteredFirst = resolve; });
    let blockedOnce = false;
    const delayed = {
      ...base,
      async markUnread(key: string) {
        if (!blockedOnce) {
          blockedOnce = true;
          enteredFirst();
          await firstGate;
        }
        return base.markUnread(key);
      },
    };
    registerTasksServer(
      server,
      createStopMarks(path, now),
      undefined,
      undefined,
      createStopMarks(readsPath(), now),
      undefined,
      undefined,
      createStopMarks(unreadsPath(), now),
      delayed,
    );
    const ref = { parentAgentId: "parent-1", id: "sub-race", updatedAt: "2026-10-21T00:00:00.000Z" };
    const key = subagentReadKey(ref.parentAgentId, ref);
    const p1 = handlers.get("tasks.unread-subagent")!(ref);
    await firstEntered;
    const p2 = handlers.get("tasks.archive-subagent")!(ref);
    releaseFirst();
    expect(await p1).toEqual({ ok: true, error: null });
    expect(await p2).toEqual({ ok: true, error: null });
    // Second call (archive) ran strictly after first (unread): archive kept, unread cleared.
    const snap = await base.snapshot();
    expect(snap.unreads).toEqual([]);
    expect(snap.archives.map((e) => e.agentId)).toEqual([key]);
    // Reload from disk confirms persisted state matches and unarchive never resurrects unread.
    const reloaded = await createSubagentMarks(subagentMarksFile(), now).snapshot();
    expect(reloaded.unreads).toEqual([]);
    expect(reloaded.archives.map((e) => e.agentId)).toEqual([key]);
    expect(await handlers.get("tasks.unarchive-subagent")!(ref)).toEqual({ ok: true, error: null });
    expect(await base.snapshot()).toEqual({ reads: [], unreads: [], archives: [] });
  });

  it("preserves prior unread on real writeAtomic failure, handles batch parent read in one write, and preserves newer subagent unread", async () => {
    const marksPath = join(dir, "atomic-subagent", "marks.json");
    let failWrites = false;
    let writeCount = 0;
    const store = createSubagentMarks(marksPath, now, {
      io: {
        async writeAtomic(filePath, content) {
          writeCount += 1;
          if (failWrites) throw new Error("EIO write failed");
          await writeFile(filePath, content);
        },
      },
    });
    await mkdir(join(dir, "atomic-subagent"), { recursive: true });

    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const server = {
      registerSettings() {},
      on() { return () => {}; },
      before() { return () => {}; },
      handle(contract: { name: string }, handler: (input: unknown) => Promise<unknown>) { handlers.set(contract.name, handler); },
    } as unknown as PluginServerContext;
    let releaseAttention!: () => void;
    let enteredAttention!: () => void;
    let holdAttention = false;
    const host = {
      available: () => true,
      connect: async () => ({
        fetchAgent: async () => ({ agent: { cwd: dir, status: "idle" } }),
        clearAgentAttention: async () => {
          if (holdAttention) {
            enteredAttention();
            await new Promise<void>((resolve) => { releaseAttention = resolve; });
          }
        },
        close: async () => {},
      }),
    } as unknown as Parameters<typeof registerTasksServer>[3];
    registerTasksServer(
      server,
      createStopMarks(path, now),
      undefined,
      host,
      createStopMarks(readsPath(), now),
      undefined,
      undefined,
      createStopMarks(unreadsPath(), now),
      store,
    );
    const ref1 = { parentAgentId: "parent-1", id: "sub-1", updatedAt: "2026-10-21T00:00:00.000Z" };
    const ref2 = { parentAgentId: "parent-1", id: "sub-2", updatedAt: "2026-10-21T00:00:00.000Z" };
    const key1 = subagentReadKey(ref1.parentAgentId, ref1);
    const key2 = subagentReadKey(ref2.parentAgentId, ref2);
    expect(await handlers.get("tasks.unread-subagent")!(ref1)).toEqual({ ok: true, error: null });
    // Real write failure during archive leaves prior unread intact on disk and in memory.
    failWrites = true;
    const res = await handlers.get("tasks.archive-subagent")!(ref1) as { ok: boolean; error: string | null };
    expect(res.ok).toBe(false);
    expect(res.error).toContain("EIO");
    expect((await store.snapshot()).archives).toEqual([]);
    expect((await store.snapshot()).unreads.map((e) => e.agentId)).toEqual([key1]);
    expect((await createSubagentMarks(marksPath, now).snapshot()).unreads.map((e) => e.agentId)).toEqual([key1]);

    // Parent tasks.read with failing write returns error, commits zero partial failures, and leaks no unhandledRejection.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const readRes = await handlers.get("tasks.read")!({
        agentIds: ["parent-1"],
        failures: [
          { id: ref1.id, updatedAt: ref1.updatedAt },
          { id: ref2.id, updatedAt: ref2.updatedAt },
        ],
      }) as { ok: boolean; error: string | null };
      expect(readRes.ok).toBe(false);
      expect(readRes.error).toContain("EIO");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
      expect((await store.snapshot()).reads).toEqual([]);

      // Batch parent read succeeds in a SINGLE atomic write for multiple failures.
      failWrites = false;
      const writesBefore = writeCount;
      expect(await handlers.get("tasks.read")!({
        agentIds: ["parent-1"],
        failures: [
          { id: ref1.id, updatedAt: ref1.updatedAt },
          { id: ref2.id, updatedAt: ref2.updatedAt },
        ],
      })).toEqual({ ok: true, error: null });
      expect(writeCount - writesBefore).toBe(1);
      expect((await store.snapshot()).reads.map((e) => e.agentId).sort()).toEqual([key1, key2].sort());
      expect((await store.snapshot()).unreads).toEqual([]);

      // While parent read awaits daemon attention clear, a newer subagent unread is preserved.
      holdAttention = true;
      const attentionEntered = new Promise<void>((resolve) => { enteredAttention = resolve; });
      const parentReadPromise = handlers.get("tasks.read")!({
        agentIds: ["parent-1"],
        failures: [{ id: ref1.id, updatedAt: ref1.updatedAt }],
      });
      await attentionEntered;
      clock += 1000;
      expect(await handlers.get("tasks.unread-subagent")!(ref1)).toEqual({ ok: true, error: null });
      releaseAttention();
      expect(await parentReadPromise).toEqual({ ok: true, error: null });
      expect((await store.snapshot()).unreads.map((e) => e.agentId)).toEqual([key1]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("keeps concurrent key B intact when key A fails inside writeAtomic, and never falls back to legacy on transient unified read errors", async () => {
    const storeDir = join(dir, "concurrent-unified");
    await mkdir(storeDir, { recursive: true });
    const marksPath = join(storeDir, "tasks-subagent-marks.json");
    let releaseA!: () => void;
    let enteredA!: () => void;
    const aEntered = new Promise<void>((resolve) => { enteredA = resolve; });
    const aGate = new Promise<void>((resolve) => { releaseA = resolve; });
    let calls = 0;
    const store = createSubagentMarks(marksPath, now, {
      io: {
        async writeAtomic(filePath, content) {
          calls += 1;
          if (calls === 1) {
            enteredA();
            await aGate;
            throw new Error("EIO on A");
          }
          await writeFile(filePath, content);
        },
      },
    });
    const keyA = subagentReadKey("p1", { id: "a", updatedAt: "2026-10-21T00:00:00.000Z" });
    const keyB = subagentReadKey("p1", { id: "b", updatedAt: "2026-10-21T00:00:00.000Z" });
    // Truly concurrent: submit B while A is blocked inside writeAtomic, then fail A.
    const pA = store.archive(keyA);
    await aEntered;
    const pB = store.archive(keyB);
    releaseA();
    await expect(pA).rejects.toThrow("EIO on A");
    await pB;
    expect((await store.snapshot()).archives.map((e) => e.agentId)).toEqual([keyB]);
    expect((await createSubagentMarks(marksPath, now).snapshot()).archives.map((e) => e.agentId)).toEqual([keyB]);

    // Transient read error on existing unified file MUST NOT fall back to legacy files or clobber A/B on later write.
    const migDir = join(dir, "h4-transient");
    await mkdir(migDir, { recursive: true });
    const unifiedPath = join(migDir, "tasks-subagent-marks.json");
    const legacyArchivesPath = join(migDir, "tasks-subagent-archives.json");
    const keyC = subagentReadKey("p1", { id: "c", updatedAt: "2026-10-21T00:00:00.000Z" });
    const legacyOld = createSubagentArchives(legacyArchivesPath, now);
    await legacyOld.mark(keyA);
    const seedUnified = createSubagentMarks(unifiedPath, now);
    await seedUnified.archive(keyA);
    await seedUnified.archive(keyB);

    let failFirstRead = true;
    const restarted = createSubagentMarks(unifiedPath, now, {
      io: {
        async readFile(filePath) {
          if (failFirstRead && filePath === unifiedPath) {
            failFirstRead = false;
            const err = Object.assign(new Error("EIO transient"), { code: "EIO" });
            throw err;
          }
          return readFile(filePath, "utf8");
        },
      },
    });
    await expect(restarted.snapshot()).rejects.toThrow("EIO transient");
    // Once filesystem recovers, subsequent archive(C) reloads real unified file and preserves A, B, and C.
    await restarted.archive(keyC);
    const afterRecover = (await createSubagentMarks(unifiedPath, now).snapshot()).archives.map((e) => e.agentId).sort();
    expect(afterRecover).toEqual([keyA, keyB, keyC].sort());

    // Legacy file migration persists unified file atomically and enforces archive > unread; regular reads/unreads isolate from subagent store failure.
    const mig2Dir = join(dir, "legacy-mig2");
    const legacyReads = createSubagentReads(join(mig2Dir, "tasks-subagent-reads.json"), now);
    const legacyUnreads = createSubagentUnreads(join(mig2Dir, "tasks-subagent-unreads.json"), now);
    const legacyArchives2 = createSubagentArchives(join(mig2Dir, "tasks-subagent-archives.json"), now);
    await legacyReads.mark(keyA);
    await legacyUnreads.mark(keyA);
    await legacyArchives2.mark(keyA);
    const unified2 = join(mig2Dir, "tasks-subagent-marks.json");
    const migrated = await createSubagentMarks(unified2, now).snapshot();
    expect(migrated.reads.map((e) => e.agentId)).toEqual([keyA]);
    expect(migrated.archives.map((e) => e.agentId)).toEqual([keyA]);
    expect(migrated.unreads).toEqual([]);
    // Unified file was persisted during migration.
    expect(JSON.parse(await readFile(unified2, "utf8")).entries[keyA]).toMatchObject({ readAt: expect.any(String), archivedAt: expect.any(String) });

    // Corrupt legacy file fails migration instead of writing an incomplete unified file; fixing it allows full migration.
    const badMigDir = join(dir, "legacy-bad");
    await mkdir(badMigDir, { recursive: true });
    await createSubagentReads(join(badMigDir, "tasks-subagent-reads.json"), now).mark(keyA);
    const badArchivesPath = join(badMigDir, "tasks-subagent-archives.json");
    await writeFile(badArchivesPath, "{broken-json");
    const badUnified = join(badMigDir, "tasks-subagent-marks.json");
    const badStore = createSubagentMarks(badUnified, now);
    await expect(badStore.snapshot()).rejects.toThrow("Invalid legacy subagent marks JSON");
    // Unified file was NOT created on failed migration.
    await expect(readFile(badUnified, "utf8")).rejects.toThrow();
    await writeFile(badArchivesPath, JSON.stringify({ stops: [{ agentId: keyB }] }));
    await expect(badStore.snapshot()).rejects.toThrow("Invalid legacy subagent marks schema");
    await expect(readFile(badUnified, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    // Fixing the corrupt legacy archive file lets subsequent load complete full migration.
    await writeFile(badArchivesPath, JSON.stringify({ stops: [{ agentId: keyB, stoppedAt: new Date(clock).toISOString() }] }));
    const fixedMig = await badStore.snapshot();
    expect(fixedMig.reads.map((e) => e.agentId)).toEqual([keyA]);
    expect(fixedMig.archives.map((e) => e.agentId)).toEqual([keyB]);
  });

  it.each(["reject", "hang"])("isolates ordinary marks when provider reads %s", async (failure) => {
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const server = {
      registerSettings() {},
      on() { return () => {}; },
      before() { return () => {}; },
      handle(contract: { name: string }, handler: (input: unknown) => Promise<unknown>) { handlers.set(contract.name, handler); },
    } as unknown as PluginServerContext;
    const providerMarks = createSubagentMarks(join(dir, "hanging-marks.json"), now, {
      io: {
        readFile: () => failure === "hang" ? new Promise<string>(() => {}) : Promise.reject(new Error("EIO broken")),
      },
    });
    const agentReads = createStopMarks(readsPath(), now);
    const agentUnreads = createStopMarks(unreadsPath(), now);
    await agentReads.mark("agent-ok");
    await agentUnreads.mark("agent-unread");
    registerTasksServer(
      server,
      createStopMarks(path, now),
      undefined,
      undefined,
      agentReads,
      undefined,
      undefined,
      agentUnreads,
      providerMarks,
    );
    if (failure === "reject") {
      await expect(handlers.get("tasks.subagent-marks")!({})).rejects.toThrow("EIO broken");
      expect(await handlers.get("tasks.reads")!({})).toEqual({ reads: [{ agentId: "agent-ok", readAt: new Date(clock).toISOString() }] });
      expect(await handlers.get("tasks.unreads")!({})).toEqual({ unreads: [{ agentId: "agent-unread", unreadAt: new Date(clock).toISOString() }] });
    }
    expect(await handlers.get("tasks.reads")!({ agentOnly: true })).toEqual({
      reads: [{ agentId: "agent-ok", readAt: new Date(clock).toISOString() }],
    });
    expect(await handlers.get("tasks.unreads")!({ agentOnly: true })).toEqual({
      unreads: [{ agentId: "agent-unread", unreadAt: new Date(clock).toISOString() }],
    });
  });

  it("validates unknown, running, stale, empty-scan, and batched-scan occurrences accurately", async () => {
    const updatedAt = "2026-10-21T00:00:00.000Z";
    const fakePaseo = {
      observeEvents: () => ({
        subscribe: () => () => {},
        release: async () => {},
      }),
    } as unknown as PaseoApi;

    // 1) Empty initial scan completes -> parentSeeded becomes true and rejects unknown occurrences.
    const emptyWatch = createSubagentWatch(
      createSubagentRegistry(now),
      async () => ({
        fetchAgents: async () => ({ entries: [], hasMore: false, nextCursor: null }),
        fetchAgent: async () => null,
        listProviderSubagents: async () => ({ subagents: [] }),
        close: async () => {},
      }),
      now,
    );
    await emptyWatch.read(fakePaseo);
    expect(emptyWatch.parentSeeded("parent-any")).toBe(true);

    // 2) Batched scan (>16 parents): first batch parents are seeded while remaining pending parents are not prematurely rejected.
    const parentIds = Array.from({ length: 17 }, (_, i) => `parent-${String(i).padStart(2, "0")}`);
    const batchedWatch = createSubagentWatch(
      createSubagentRegistry(now),
      async () => ({
        fetchAgents: async () => ({
          entries: parentIds.map((id) => ({
            agent: { id, status: "running", updatedAt, capabilities: { supportsStreaming: true } },
          })),
          hasMore: false,
          nextCursor: null,
        }),
        fetchAgent: async (id) => ({ agent: { id, status: "running", updatedAt, capabilities: { supportsStreaming: true } } }),
        listProviderSubagents: async (id) => ({
          subagents: id === "parent-00"
            ? [
                { id: "sub-done", parentAgentId: id, provider: "claude", title: "Done", description: null, status: "completed", createdAt: updatedAt, updatedAt, subtitle: null },
                { id: "sub-run", parentAgentId: id, provider: "claude", title: "Run", description: null, status: "running", createdAt: updatedAt, updatedAt, subtitle: null },
              ]
            : [],
        }),
        close: async () => {},
      }),
      now,
    );
    await batchedWatch.read(fakePaseo);
    expect(batchedWatch.parentSeeded("parent-00")).toBe(true);
    expect(batchedWatch.parentSeeded("parent-16")).toBe(false);

    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const server = {
      registerSettings() {},
      on() { return () => {}; },
      before() { return () => {}; },
      handle(contract: { name: string }, handler: (input: unknown) => Promise<unknown>) { handlers.set(contract.name, handler); },
    } as unknown as PluginServerContext;
    registerTasksServer(
      server,
      createStopMarks(path, now),
      batchedWatch,
      undefined,
      createStopMarks(readsPath(), now),
      undefined,
      undefined,
      createStopMarks(unreadsPath(), now),
      createSubagentMarks(subagentMarksFile(), now),
    );
    // Known parent-00: rejects missing, running, stale; accepts valid completed.
    expect(await handlers.get("tasks.archive-subagent")!({ parentAgentId: "parent-00", id: "sub-missing", updatedAt })).toMatchObject({ ok: false });
    expect(await handlers.get("tasks.archive-subagent")!({ parentAgentId: "parent-00", id: "sub-run", updatedAt })).toMatchObject({ ok: false });
    expect(await handlers.get("tasks.archive-subagent")!({ parentAgentId: "parent-00", id: "sub-done", updatedAt: "2026-10-20T00:00:00.000Z" })).toMatchObject({ ok: false });
    expect(await handlers.get("tasks.archive-subagent")!({ parentAgentId: "parent-00", id: "sub-done", updatedAt })).toEqual({ ok: true, error: null });
    // Unscanned parent-16 in second batch is NOT falsely rejected as missing.
    expect(await handlers.get("tasks.archive-subagent")!({ parentAgentId: "parent-16", id: "sub-later", updatedAt })).toEqual({ ok: true, error: null });
    // Unarchive still allows clearing a persisted mark even if missing from registry.
    expect(await handlers.get("tasks.unarchive-subagent")!({ parentAgentId: "parent-00", id: "sub-missing", updatedAt })).toEqual({ ok: true, error: null });
    // Archiving (dropping) the last pending parent marks initial scan complete so unknown parents are rejected.
    batchedWatch.dropParent("parent-16");
    expect(batchedWatch.parentSeeded("parent-unknown")).toBe(true);
    expect(await handlers.get("tasks.archive-subagent")!({ parentAgentId: "parent-unknown", id: "sub-ghost", updatedAt })).toMatchObject({ ok: false });
  });

});
