import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderSubagent } from "../../shared/tasks-rpc";
import { createSubagentDismissals } from "../../server/tasks/subagent-dismissals";

const now = Date.parse("2026-12-06T12:00:00.000Z");
const child: ProviderSubagent = {
  id: "child", parentAgentId: "parent", provider: "codex", title: "Explain", description: "explain",
  status: "failed", createdAt: "2026-12-06T11:00:00.000Z", updatedAt: "2026-12-06T11:01:00.000Z", subtitle: null,
};
const target = { parentAgentId: child.parentAgentId, subagentId: child.id, createdAt: child.createdAt, updatedAt: child.updatedAt };
const snapshot = (subagents = [child]) => ({ version: "provider:1", subagents });
let root: string;
let file: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "better-paseo-dismissals-")); file = join(root, "dismissals.json"); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("provider failure dismissals", () => {
  it("persists one observed failure across reloads without rewriting its outcome", async () => {
    const store = createSubagentDismissals(file, () => now);
    const before = await store.project(snapshot());
    expect(await store.dismiss(target, () => child)).toEqual({ ok: true, error: null });
    const after = await store.project(snapshot(), before.version);
    expect(after.version).not.toBe(before.version);
    expect(after.subagents).toEqual([{ ...child, failureDismissed: true }]);
    expect(await store.project(snapshot(), after.version)).toEqual({ version: after.version, subagents: null });
    const reload = createSubagentDismissals(file, () => now);
    expect((await reload.project(snapshot())).subagents).toEqual(after.subagents);
    expect(child).not.toHaveProperty("failureDismissed");
    expect(JSON.parse(await readFile(file, "utf8"))).toHaveLength(1);
  });

  it("does not dismiss another parent, a new failure, a reused ID, or a running child", async () => {
    const store = createSubagentDismissals(file, () => now);
    await store.dismiss(target, () => child);
    const others: ProviderSubagent[] = [
      { ...child, parentAgentId: "another-parent" },
      { ...child, updatedAt: "2026-12-06T11:02:00.000Z" },
      { ...child, createdAt: "2026-12-06T11:00:30.000Z" },
      { ...child, status: "running" },
    ];
    expect((await store.project(snapshot(others))).subagents).toEqual(others);
    for (const current of [...others, { ...child, status: "completed" as const }, undefined]) {
      expect(await store.dismiss(target, () => current)).toMatchObject({ ok: false });
    }
  });

  it("serializes concurrent dismissals and checks the current failure inside the write queue", async () => {
    const store = createSubagentDismissals(file, () => now);
    const sibling = { ...child, id: "sibling" };
    let current = child;
    const first = store.dismiss(target, () => child);
    const second = store.dismiss({ ...target, subagentId: sibling.id }, () => sibling);
    const stale = store.dismiss(target, () => current);
    current = { ...child, updatedAt: "2026-12-06T11:03:00.000Z" };
    expect(await first).toMatchObject({ ok: true });
    expect(await second).toMatchObject({ ok: true });
    expect(await stale).toMatchObject({ ok: false });
    expect((await store.project(snapshot([child, sibling]))).subagents?.every((entry) => entry.failureDismissed)).toBe(true);
    const version = (await store.project(snapshot())).version;
    await store.dismiss(target, () => child);
    expect((await store.project(snapshot())).version).toBe(version);
  });

  it("does not report success or change visible state when persistence fails; a retry can succeed", async () => {
    const store = createSubagentDismissals(file, () => now);
    const before = await store.project(snapshot());
    await mkdir(file); // The atomic rename cannot replace a directory.
    await expect(store.dismiss(target, () => child)).rejects.toThrow();
    expect(await store.project(snapshot())).toEqual(before);
    await rm(file, { recursive: true });
    expect(await store.dismiss(target, () => child)).toMatchObject({ ok: true });
  });

  it("does not silently overwrite a corrupt persistence file", async () => {
    await writeFile(file, "invalid json");
    const store = createSubagentDismissals(file, () => now);
    await expect(store.project(snapshot())).rejects.toThrow();
    await expect(store.dismiss(target, () => child)).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe("invalid json");
  });

  it("prunes marks after their failure is outside the provider retention window", async () => {
    const store = createSubagentDismissals(file, () => now);
    await store.dismiss(target, () => child);
    const reload = createSubagentDismissals(file, () => now + 8 * 24 * 60 * 60 * 1000);
    expect((await reload.project(snapshot())).subagents).toEqual([child]);
  });
});
