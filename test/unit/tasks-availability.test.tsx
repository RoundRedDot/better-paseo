import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import { unavailableTask, type TaskAvailability } from "../../shared/task-availability";
import type { TasksHandle } from "../../client/tasks/data";
import { LANE_ORDER, type LaneModel } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";
import { TASK_AVAILABILITY_REFRESH_MS, useTaskAvailability } from "../../client/tasks/availability";

const rpc = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return { load: vi.fn(), paseo: {} as object };
});
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => rpc.load, usePaseo: () => rpc.paseo }));

function fixture() {
  const cards = sampleCards(0);
  return {
    lanes: Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id), hasMore: false, loading: false }])) as Record<(typeof LANE_ORDER)[number], LaneModel>,
    byId: new Map(cards.map((card) => [card.id, card])), counts: { needsInput: 0, running: 0, review: 0, done: 0, archived: 0 },
    workspaces: [], providers: [], labels: [], ready: true, error: null,
    refresh: async () => "done" as const, loadMoreDone() {}, resolveParent() {}, refreshParent: async () => false, refreshReads() {}, refreshUnreads() {}, refreshSubagents() {}, requestProjectIcon() {},
  } satisfies TasksHandle;
}

function sizedFixture(count: number) {
  const tasks = fixture();
  const card = [...tasks.byId.values()][0]!;
  const cards = Array.from({ length: count }, (_, index) => ({ ...card, id: `agent-${index}` }));
  return { ...tasks, byId: new Map(cards.map((entry) => [entry.id, entry])), lanes: Object.fromEntries(LANE_ORDER.map((id) => [id, { ...tasks.lanes[id], cards: tasks.lanes[id].cards.slice(0, 0) }])) as typeof tasks.lanes };
}

let tree: ReactTestRenderer;
let state: ReturnType<typeof useTaskAvailability>;
function Harness(props: { tasks: TasksHandle; visible: boolean; hostId?: string }) {
  state = useTaskAvailability(props.tasks, props.visible, props.hostId ?? "test-host");
  return null;
}
let states: Map<string, TaskAvailability>;
beforeEach(() => {
  vi.useFakeTimers();
  // A fresh client per test: the last availability is kept per client and host.
  rpc.paseo = {};
  states = new Map();
  rpc.load.mockReset().mockImplementation(async ({ agentIds }: { agentIds: string[] }) => ({ entries: agentIds.map((agentId) => ({ agentId, availability: states.get(agentId) ?? { issue: null, blocked: {} } })) }));
});
afterEach(async () => { await act(async () => tree?.unmount()); vi.useRealTimers(); });

describe("board availability checks", () => {
  it("rechecks a canceled periodic round after the changed card is read", async () => {
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(207)} visible />); });
    rpc.load.mockClear();
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    const changed = sizedFixture(207);
    changed.byId.set("agent-0", { ...changed.byId.get("agent-0")!, provider: "other" });
    await act(async () => tree.update(<Harness tasks={changed} visible />));
    expect(rpc.load.mock.calls[1]![0].agentIds).toEqual(["agent-0"]);
    expect(rpc.load.mock.calls[2]![0].roundId).toEqual(expect.any(String));
    expect(rpc.load.mock.calls[3]![0].agentIds).toContain("agent-100");
    await act(async () => finish({ entries: [] }));
  });

  it("rechecks a canceled small periodic batch even without queued periodic items", async () => {
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(2)} visible />); });
    rpc.load.mockClear();
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    const changed = sizedFixture(2);
    changed.byId.set("agent-0", { ...changed.byId.get("agent-0")!, provider: "other" });
    await act(async () => tree.update(<Harness tasks={changed} visible />));
    expect(rpc.load.mock.calls[1]![0].agentIds).toEqual(["agent-0"]);
    expect(rpc.load.mock.calls[2]![0].agentIds).toEqual(["agent-0", "agent-1"]);
    await act(async () => finish({ entries: [] }));
  });

  it("keeps added cards in arrival order ahead of queued periodic work", async () => {
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(207)} visible />); });
    rpc.load.mockClear();
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    await act(async () => tree.update(<Harness tasks={sizedFixture(208)} visible />));
    await act(async () => tree.update(<Harness tasks={sizedFixture(209)} visible />));
    await act(async () => finish({ entries: [] }));
    expect(rpc.load.mock.calls[1]![0].agentIds).toEqual(["agent-207", "agent-208"]);
    expect(rpc.load.mock.calls[2]![0].agentIds).toContain("agent-100");
  });
  it("does not reread unchanged cards when one card is removed", async () => {
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(3)} visible />); });
    rpc.load.mockClear();
    await act(async () => tree.update(<Harness tasks={sizedFixture(2)} visible />));
    expect(rpc.load).not.toHaveBeenCalled();
  });

  it("immediately rereads cards without successful results after an in-flight removal", async () => {
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(3)} visible />); });
    await act(async () => { await state.check("agent-0", "archive"); });
    states.set("agent-1", unavailableTask({ code: "directory_missing", detail: "/removed" }));
    await act(async () => tree.update(<Harness tasks={sizedFixture(2)} visible />));
    expect(rpc.load.mock.calls[2]![0].agentIds).toEqual(["agent-1"]);
    await act(async () => finish({ entries: [{ agentId: "agent-1", availability: { issue: null, blocked: {} } }] }));
    expect(state.tasks.byId.get("agent-1")?.availability?.issue?.code).toBe("directory_missing");
  });

  it("retries failed placeholders while preserving successfully checked cards", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      rpc.load.mockRejectedValueOnce(new Error("offline"));
      await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(3)} visible />); });
      await act(async () => { await state.check("agent-0", "archive"); });
      await act(async () => tree.update(<Harness tasks={sizedFixture(2)} visible />));
      expect(rpc.load.mock.calls[2]![0].agentIds).toEqual(["agent-1"]);
      expect(state.tasks.byId.get("agent-1")?.availability?.issue).toBeUndefined();
    } finally { report.mockRestore(); }
  });

  it("reads only the card whose fields changed and retains the periodic deadline", async () => {
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(3)} visible />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS - 1); });
    rpc.load.mockClear();
    const changed = sizedFixture(3);
    changed.byId.set("agent-1", { ...changed.byId.get("agent-1")!, provider: "other" });
    await act(async () => tree.update(<Harness tasks={changed} visible />));
    expect(rpc.load.mock.calls[0]![0]).toEqual({ agentIds: ["agent-1"] });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(rpc.load.mock.calls[1]![0].agentIds).toEqual(["agent-0", "agent-1", "agent-2"]);
  });

  it("prioritizes added cards over unsent periodic batches", async () => {
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(207)} visible />); });
    rpc.load.mockClear();
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    await act(async () => tree.update(<Harness tasks={sizedFixture(208)} visible />));
    await act(async () => finish({ entries: [] }));
    expect(rpc.load.mock.calls[1]![0]).toEqual({ agentIds: ["agent-207"] });
    expect(rpc.load.mock.calls[2]![0].agentIds).toContain("agent-100");
  });
  it("uses fresh id reads for initial and small periodic checks, and lists only larger periodic rounds", async () => {
    const small = sizedFixture(49);
    await act(async () => { tree = TestRenderer.create(<Harness tasks={small} visible />); });
    expect(rpc.load.mock.calls[0]![0].roundId).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(rpc.load.mock.calls[1]![0].roundId).toBeUndefined();
    await act(async () => tree.unmount());
    rpc.load.mockClear();
    await act(async () => { tree = TestRenderer.create(<Harness tasks={sizedFixture(50)} visible />); });
    expect(rpc.load.mock.calls[0]![0].roundId).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(rpc.load.mock.calls[1]![0].roundId).toEqual(expect.any(String));
  });

  it("reads a card added during a periodic list by id without reusing the old snapshot", async () => {
    const initial = sizedFixture(50);
    await act(async () => { tree = TestRenderer.create(<Harness tasks={initial} visible />); });
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(rpc.load.mock.calls[1]![0].roundId).toEqual(expect.any(String));
    await act(async () => tree.update(<Harness tasks={sizedFixture(51)} visible />));
    await act(async () => finish({ entries: [] }));
    expect(rpc.load.mock.calls[2]![0]).toEqual({ agentIds: ["agent-50"] });
  });

  it("discards an old periodic batch when card fields change", async () => {
    const initial = sizedFixture(50);
    await act(async () => { tree = TestRenderer.create(<Harness tasks={initial} visible />); });
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    states.set("agent-0", unavailableTask({ code: "directory_missing", detail: "/new" }));
    const changed = sizedFixture(50);
    changed.byId.set("agent-0", { ...changed.byId.get("agent-0")!, provider: "other" });
    await act(async () => tree.update(<Harness tasks={changed} visible />));
    expect(rpc.load.mock.calls[2]![0].roundId).toBeUndefined();
    await act(async () => finish({ entries: [{ agentId: "agent-0", availability: { issue: null, blocked: {} } }] }));
    expect(state.tasks.byId.get("agent-0")?.availability?.issue?.detail).toBe("/new");
  });

  it("runs a due periodic check after an added card finishes", async () => {
    const initial = sizedFixture(1);
    await act(async () => { tree = TestRenderer.create(<Harness tasks={initial} visible />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS - 1); });
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => tree.update(<Harness tasks={sizedFixture(2)} visible />));
    expect(rpc.load.mock.calls[1]![0].roundId).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(rpc.load).toHaveBeenCalledTimes(2);
    await act(async () => finish({ entries: [] }));
    expect(rpc.load.mock.calls[2]![0].agentIds).toEqual(["agent-0", "agent-1"]);
  });
  it("requests only added cards when membership grows during a batch", async () => {
    const all = fixture();
    const cards = [...all.byId.values()];
    const first = { ...all, byId: new Map([[cards[0]!.id, cards[0]!]]), lanes: Object.fromEntries(LANE_ORDER.map((id) => [id, { ...all.lanes[id], cards: all.lanes[id].cards.filter((card) => card.id === cards[0]!.id) }])) as typeof all.lanes };
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={first} visible />); });
    await act(async () => tree.update(<Harness tasks={all} visible />));
    expect(rpc.load).toHaveBeenCalledTimes(1);
    await act(async () => finish({ entries: [{ agentId: cards[0]!.id, availability: { issue: null, blocked: {} } }] }));
    expect(rpc.load).toHaveBeenCalledTimes(2);
    expect(rpc.load.mock.calls[1]![0].agentIds).not.toContain(cards[0]!.id);
    expect(rpc.load.mock.calls[1]![0].roundId).toBe(rpc.load.mock.calls[0]![0].roundId);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(rpc.load.mock.calls[2]![0].agentIds).toContain(cards[0]!.id);
    expect(rpc.load.mock.calls[2]![0].roundId).toBeUndefined();
  });

  it("keeps a check made before a later batch that shares the older round", async () => {
    const all = fixture();
    const cards = [...all.byId.values()];
    const first = { ...all, byId: new Map([[cards[0]!.id, cards[0]!]]), lanes: Object.fromEntries(LANE_ORDER.map((id) => [id, { ...all.lanes[id], cards: all.lanes[id].cards.filter((card) => card.id === cards[0]!.id) }])) as typeof all.lanes };
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={first} visible />); });
    await act(async () => tree.update(<Harness tasks={all} visible />));
    expect(rpc.load).toHaveBeenCalledTimes(1);
    states.set(cards[1]!.id, unavailableTask({ code: "directory_missing", detail: "/removed" }));
    await act(async () => { await state.check(cards[1]!.id, "archive"); });
    states.delete(cards[1]!.id);
    await act(async () => finish({ entries: [{ agentId: cards[0]!.id, availability: { issue: null, blocked: {} } }] }));
    expect(state.tasks.byId.get(cards[1]!.id)?.availability?.issue?.code).toBe("directory_missing");
  });

  it("does not postpone the periodic recheck when another card appears", async () => {
    const all = fixture();
    const cards = [...all.byId.values()];
    const first = { ...all, byId: new Map([[cards[0]!.id, cards[0]!]]), lanes: Object.fromEntries(LANE_ORDER.map((id) => [id, { ...all.lanes[id], cards: all.lanes[id].cards.filter((card) => card.id === cards[0]!.id) }])) as typeof all.lanes };
    await act(async () => { tree = TestRenderer.create(<Harness tasks={first} visible />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS - 1_000); });
    await act(async () => tree.update(<Harness tasks={all} visible />));
    expect(rpc.load.mock.calls[1]![0].agentIds).not.toContain(cards[0]!.id);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(rpc.load.mock.calls[2]![0].agentIds).toContain(cards[0]!.id);
  });

  it("ignores a batch after the board closes", async () => {
    const tasks = fixture();
    const first = [...tasks.byId.keys()][0]!;
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    expect(rpc.load.mock.calls[0]![0].roundId).toBeUndefined();
    await act(async () => tree.update(<Harness tasks={tasks} visible={false} />));
    await act(async () => finish({ entries: [{ agentId: first, availability: { issue: null, blocked: {} } }] }));
    expect(state.tasks.byId.get(first)?.availability?.issue?.code).toBe("checking");
  });
  it("does not let an older batch overwrite a later operation check", async () => {
    const tasks = fixture();
    const first = [...tasks.byId.keys()][0]!;
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    states.set(first, unavailableTask({ code: "directory_missing", detail: "/removed" }));
    await act(async () => { await state.check(first, "archive"); });
    await act(async () => finish({ entries: [{ agentId: first, availability: { issue: null, blocked: {} } }] }));
    expect(state.tasks.byId.get(first)?.availability?.issue?.code).toBe("directory_missing");
  });

  it("retains a previous result when a periodic batch fails", async () => {
    const tasks = fixture();
    const first = [...tasks.byId.keys()][0]!;
    states.set(first, unavailableTask({ code: "directory_missing", detail: "/removed" }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    rpc.load.mockRejectedValueOnce(new Error("offline"));
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(state.tasks.byId.get(first)?.availability?.issue?.code).toBe("directory_missing");
    expect(report).toHaveBeenCalled();
    report.mockRestore();
  });
  it("keeps a late response from the previous host from enabling writes on the selected host", async () => {
    const tasks = fixture();
    let finish!: (result: { entries: Array<{ agentId: string; availability: TaskAvailability }> }) => void;
    rpc.load.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible hostId="host-a" />); });
    expect(rpc.load.mock.calls[0]![0].roundId).toBeUndefined();
    const first = [...tasks.byId.keys()][0]!;
    states.set(first, unavailableTask({ code: "directory_missing", detail: "/host-b/removed" }));
    await act(async () => tree.update(<Harness tasks={tasks} visible hostId="host-b" />));
    await act(async () => finish({ entries: [...tasks.byId.keys()].map((agentId) => ({ agentId, availability: { issue: null, blocked: {} } })) }));
    expect(state.tasks.byId.get(first)?.availability?.issue?.detail).toBe("/host-b/removed");
  });
  it("updates only changed cards and re-enables actions after the directory recovers", async () => {
    const tasks = fixture();
    const first = [...tasks.byId.keys()][0]!;
    const second = [...tasks.byId.keys()][1]!;
    states.set(first, unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    expect(state.tasks.byId.get(first)?.availability?.blocked.rename?.code).toBe("directory_missing");
    expect(state.tasks.byId.get(second)).toBe(tasks.byId.get(second));
    const held = state.tasks.byId.get(first);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(state.tasks.byId.get(first)).toBe(held);
    states.delete(first);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    expect(state.tasks.byId.get(first)).toBe(tasks.byId.get(first));
  });

  it("pauses checks while hidden and performs a fresh check when shown", async () => {
    const tasks = fixture();
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    expect(rpc.load).toHaveBeenCalledTimes(1);
    await act(async () => tree.update(<Harness tasks={tasks} visible={false} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS * 2); });
    expect(rpc.load).toHaveBeenCalledTimes(1);
    await act(async () => tree.update(<Harness tasks={tasks} visible />));
    expect(rpc.load).toHaveBeenCalledTimes(2);
  });

  it("rechecks at activation so a recycled workspace cannot use an earlier enabled menu", async () => {
    const tasks = fixture();
    const first = [...tasks.byId.keys()][0]!;
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    states.set(first, unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }));
    await act(async () => { expect((await state.check(first, "archive"))?.code).toBe("directory_missing"); });
    expect(rpc.load).toHaveBeenLastCalledWith({ agentIds: [first] });
  });

  it("labels a failed connection as temporary and recovers without calling it a missing workspace", async () => {
    const tasks = fixture();
    rpc.load.mockRejectedValueOnce(new Error("Host disconnected"));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    for (const card of state.tasks.byId.values()) expect(card.availability?.issue?.code).toBe("host_unavailable");
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_AVAILABILITY_REFRESH_MS); });
    for (const [id, card] of state.tasks.byId) expect(card).toBe(tasks.byId.get(id));
  });

  it("shows the last answer at once when the board mounts again, kept per client", async () => {
    const tasks = fixture();
    const first = [...tasks.byId.keys()][0]!;
    states.set(first, unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }));
    await act(async () => { tree = TestRenderer.create(<Harness tasks={tasks} visible />); });
    await act(async () => tree.unmount());
    const seen: Array<string | undefined> = [];
    function Probe() {
      seen.push(useTaskAvailability(tasks, false, "test-host").tasks.byId.get(first)?.availability?.issue?.code);
      return null;
    }
    await act(async () => { tree = TestRenderer.create(<Probe />); });
    expect(seen[0]).toBe("directory_missing");
    expect(rpc.load).toHaveBeenCalledTimes(1);
    await act(async () => tree.unmount());
    rpc.paseo = {};
    seen.length = 0;
    await act(async () => { tree = TestRenderer.create(<Probe />); });
    expect(seen[0]).toBe("checking");
  });
});
