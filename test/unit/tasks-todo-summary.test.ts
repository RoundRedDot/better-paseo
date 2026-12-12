import { describe, expect, it, vi } from "vitest";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";
import { createTodoSummaryStore, summarizePlan, useTodoSummary } from "../../client/tasks/data/todo-summary";

function todo(completed: number, total: number) {
  return { type: "todo", items: Array.from({ length: total }, (_, index) => ({ text: `Task ${index}`, completed: index < completed })) };
}

function planApproval(status: "running" | "completed") {
  return { type: "tool_call", name: "plan_approval", callId: "p1", status, error: null, detail: { type: "plan", text: "1. Inspect\n2. Test" } };
}

function fixture() {
  let deliver: (event: unknown) => void = () => {};
  const release = vi.fn();
  const timeline = {
    subscribe: vi.fn((callback: (event: unknown) => void) => {
      deliver = callback;
      return Object.assign(release, { ready: Promise.resolve() });
    }),
    refetch: vi.fn(),
  };
  const api = { agents: { ref: () => ({ timeline }) } } as unknown as Parameters<typeof createTodoSummaryStore>[0];
  return { api, timeline, release, emit: (event: unknown, seq?: number) => deliver({ event, seq, epoch: "e" }), store: createTodoSummaryStore(api) };
}

describe("task card todo summary", () => {
  it("parses plan steps, keeps checkbox state and bounds the list", () => {
    expect(summarizePlan("# Plan\nExplanation\n1. First\n- [x] Second\n* Third")).toEqual({ source: "plan", completed: 1, total: 3, items: [{ text: "First", completed: false }, { text: "Second", completed: true }, { text: "Third", completed: false }] });
    expect(summarizePlan("# Plan\nOnly prose")).toBeNull();
    expect(summarizePlan(Array.from({ length: 15 }, (_, i) => `${i + 1}. Step`).join("\n"))).toMatchObject({ total: 15, items: expect.arrayContaining([{ text: "Step", completed: false }]) });
    expect(summarizePlan(Array.from({ length: 15 }, () => "* Step").join("\n"))?.items).toHaveLength(12);
  });

  it("uses the latest plan or todo without another subscription", async () => {
    const f = fixture();
    const plan = { type: "tool_call", detail: { type: "plan", text: "# Plan\n1. First\n2. Second" } };
    f.timeline.refetch.mockResolvedValue({ entries: [{ item: todo(1, 1) }, { item: plan }], hasOlder: false });
    const stop = f.store.watch("parent");
    await vi.waitFor(() => expect(f.store.read("parent")).toMatchObject({ source: "plan", total: 2 }));
    f.emit({ type: "timeline", item: todo(0, 3) });
    expect(f.store.read("parent")).toEqual({ completed: 0, total: 3, items: todo(0, 3).items });
    f.emit({ type: "timeline", item: plan });
    expect(f.store.read("parent")).toMatchObject({ source: "plan", total: 2 });
    expect(f.timeline.subscribe).toHaveBeenCalledTimes(1);
    stop();
  });

  it("finds the latest todo across older pages and follows live updates", async () => {
    const f = fixture();
    f.timeline.refetch.mockResolvedValueOnce({ entries: [], hasOlder: true, startCursor: { epoch: "e", seq: 40 } })
      .mockResolvedValueOnce({ entries: [{ item: todo(3, 13) }], hasOlder: false });
    const stop = f.store.watch("parent");
    await vi.waitFor(() => expect(f.store.read("parent")).toEqual({ completed: 3, total: 13, items: todo(3, 13).items }));
    expect(f.timeline.refetch.mock.calls[1]?.[0]).toMatchObject({ direction: "before", cursor: { epoch: "e", seq: 40 } });
    f.emit({ type: "timeline", item: todo(4, 13) });
    expect(f.store.read("parent")).toEqual({ completed: 4, total: 13, items: todo(4, 13).items });
    stop();
    expect(f.release).toHaveBeenCalledOnce();
  });

  it("notifies when task text or status changes without changing counts", async () => {
    const f = fixture();
    f.timeline.refetch.mockResolvedValue({ entries: [{ item: todo(1, 2) }], hasOlder: false });
    const listener = vi.fn();
    f.store.subscribe("parent", listener);
    const stop = f.store.watch("parent");
    await vi.waitFor(() => expect(f.store.read("parent")?.total).toBe(2));
    const changed = todo(1, 2);
    changed.items[1]!.text = "Changed";
    f.emit({ type: "timeline", item: changed });
    expect(f.store.read("parent")?.items[1]?.text).toBe("Changed");
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("lets a motion copy read updates without acquiring or extending a watcher", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const f = fixture();
    f.timeline.refetch.mockResolvedValue({ entries: [{ item: todo(1, 2) }], hasOlder: false });
    const Reader = ({ watch }: { watch: boolean }) => React.createElement("value", { value: useTodoSummary(f.api as never, "parent", true, watch) });
    const tree = (live: boolean) => React.createElement(React.Fragment, null, live ? React.createElement(Reader, { key: "live", watch: true }) : null, React.createElement(Reader, { key: "copy", watch: false }));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(true)); });
    await vi.waitFor(() => expect(renderer.root.findAll((node) => (node.type as unknown) === "value")[1]!.props.value?.completed).toBe(1));
    expect(f.timeline.subscribe).toHaveBeenCalledTimes(1);
    await act(async () => { f.emit({ type: "timeline", item: todo(2, 2) }); });
    expect(renderer.root.findAll((node) => (node.type as unknown) === "value")[1]!.props.value.completed).toBe(2);
    await act(async () => renderer.update(tree(false)));
    expect(f.release).toHaveBeenCalledTimes(1);
    expect(renderer.root.find((node) => (node.type as unknown) === "value").props.value.completed).toBe(2);
    await act(async () => renderer.unmount());
    expect(f.timeline.subscribe).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite a newer live update with a delayed history response", async () => {
    const f = fixture();
    let finish: (page: unknown) => void = () => {};
    f.timeline.refetch.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const stop = f.store.watch("parent");
    await vi.waitFor(() => expect(f.timeline.refetch).toHaveBeenCalled());
    f.emit({ type: "timeline", item: todo(4, 13) });
    finish({ entries: [{ item: todo(3, 13) }], hasOlder: false });
    await Promise.resolve();
    expect(f.store.read("parent")).toEqual({ completed: 4, total: 13, items: todo(4, 13).items });
    stop();
  });

  it("drops a retired Todo immediately, even on a card without history reads", async () => {
    const f = fixture();
    const stop = f.store.watch("parent", false);
    await Promise.resolve();
    f.emit({ type: "timeline", item: todo(2, 3) }, 4);
    expect(f.store.read("parent")?.completed).toBe(2);
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 3, seq: 5 });
    expect(f.store.read("parent")).toBeNull();
    expect(f.timeline.refetch).not.toHaveBeenCalled();
    stop();
  });

  it.each([todo(1, 2), { type: "tool_call", detail: { type: "plan", text: "1. Keep" } }])("keeps a surviving $type without reading history", async (item) => {
    const f = fixture();
    const stop = f.store.watch("parent", false);
    await Promise.resolve();
    f.emit({ type: "timeline", item }, 2);
    const first = f.store.read("parent");
    expect(first).not.toBeNull();
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 5, seq: 10 });
    expect(f.store.read("parent")).toBe(first);
    // Identical text at a new position belongs to the new turn.
    f.emit({ type: "timeline", item, turnId: "next" }, 12);
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 12, seq: 15 });
    expect(f.store.read("parent")).toBeNull();
    expect(f.timeline.refetch).not.toHaveBeenCalled();
    stop();
  });

  it.each(["live", "history"] as const)("keeps the original %s plan anchor when a later prompt dismisses it", async (source) => {
    const f = fixture();
    const stop = f.store.watch("parent", false);
    await Promise.resolve();
    const proposal = { turnId: "t1", item: planApproval("running") };
    if (source === "history") {
      f.timeline.refetch.mockResolvedValueOnce({ epoch: "e", entries: [{ ...proposal, seqStart: 2, seqEnd: 2 }], hasOlder: false });
      const closeDetails = f.store.watch("parent");
      await vi.waitFor(() => expect(f.store.read("parent")?.total).toBe(2));
      closeDetails();
    } else f.emit({ type: "timeline", ...proposal }, 2);
    const first = f.store.read("parent");
    expect(first).toMatchObject({ source: "plan", total: 2 });
    // Codex reports the previous proposal's outcome after the new prompt was recorded.
    f.emit({ type: "timeline", turnId: "t2", item: { type: "user_message", text: "Revise" } }, 3);
    f.emit({ type: "timeline", turnId: "t1", item: planApproval("completed") }, 4);
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 3, seq: 5 });
    expect(f.store.read("parent")).toBe(first);
    expect(f.timeline.refetch).toHaveBeenCalledTimes(source === "history" ? 1 : 0);
    stop();
  });

  it("uses the projected anchor when the card missed the original proposal without waking a cold task", async () => {
    const f = fixture();
    const stop = f.store.watch("parent", false);
    await Promise.resolve();
    // Approval is a lifecycle update to a proposal from before this watch began.
    f.emit({ type: "timeline", turnId: "t2", item: { type: "user_message", text: "Revise" } }, 3);
    f.emit({ type: "timeline", turnId: "t1", item: planApproval("completed") }, 4);
    expect(f.store.read("parent")).toBeNull();
    expect(f.timeline.refetch).not.toHaveBeenCalled();
    f.timeline.refetch.mockResolvedValue({ epoch: "e", entries: [
      { turnId: "t1", item: planApproval("completed"), seqStart: 2, seqEnd: 4 },
    ], hasOlder: false });
    const release = f.store.allowHistory("parent");
    await vi.waitFor(() => expect(f.store.read("parent")?.total).toBe(2));
    release();
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 3, seq: 5 });
    expect(f.store.read("parent")?.total).toBe(2);
    expect(f.timeline.refetch).toHaveBeenCalledOnce();
    stop();
  });

  it("does not share a plan anchor across turns that reuse a call ID", async () => {
    const f = fixture();
    const stop = f.store.watch("parent", false);
    await Promise.resolve();
    f.emit({ type: "timeline", turnId: "t1", item: planApproval("running") }, 2);
    f.emit({ type: "timeline", turnId: "t2", item: { type: "user_message", text: "Revise" } }, 3);
    f.emit({ type: "timeline", turnId: "t2", item: planApproval("running") }, 4);
    f.emit({ type: "timeline", turnId: "t3", item: { type: "user_message", text: "Reconsider" } }, 5);
    f.emit({ type: "timeline", turnId: "t2", item: planApproval("completed") }, 6);
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 5, seq: 7 });
    expect(f.store.read("parent")).toMatchObject({ source: "plan", total: 2 });
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 3, seq: 8 });
    expect(f.store.read("parent")).toBeNull();
    expect(f.timeline.refetch).not.toHaveBeenCalled();
    stop();
  });

  it("discards a pre-rewind page and favors a live Todo over the new history", async () => {
    const f = fixture();
    let finish!: (page: unknown) => void;
    let next!: (page: unknown) => void;
    f.timeline.refetch.mockResolvedValueOnce({ entries: [], hasOlder: true, startCursor: { epoch: "e", seq: 40 } })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { next = resolve; }));
    const stop = f.store.watch("parent");
    await vi.waitFor(() => expect(finish).toBeDefined());
    f.emit({ type: "rewind", epoch: "e", retireFromSeq: 3, seq: 81 });
    finish({ entries: [{ item: todo(2, 3) }], hasOlder: false });
    await Promise.resolve();
    expect(f.store.read("parent")).toBeNull();
    f.emit({ type: "timeline", item: todo(1, 2) });
    next({ entries: [{ item: todo(0, 2) }], hasOlder: false });
    await Promise.resolve();
    expect(f.store.read("parent")?.completed).toBe(1);
    stop();
  });

  it("refreshes after reconnect and keeps a shared subscription until the last watcher leaves", async () => {
    const f = fixture();
    f.timeline.refetch.mockResolvedValueOnce({ entries: [{ item: todo(1, 2) }], hasOlder: false })
      .mockResolvedValueOnce({ entries: [{ item: todo(2, 2) }], hasOlder: false });
    const first = f.store.watch("parent");
    const second = f.store.watch("parent");
    await vi.waitFor(() => expect(f.store.read("parent")).toEqual({ completed: 1, total: 2, items: todo(1, 2).items }));
    first();
    expect(f.release).not.toHaveBeenCalled();
    f.emit({ type: "subscription_restored" });
    await vi.waitFor(() => expect(f.store.read("parent")).toEqual({ completed: 2, total: 2, items: todo(2, 2).items }));
    second();
    expect(f.release).toHaveBeenCalledOnce();
  });

  it("does not keep stale progress when a replacement has no todo in the readable window", async () => {
    const f = fixture();
    f.timeline.refetch.mockResolvedValueOnce({ entries: [{ item: todo(1, 2) }], hasOlder: false });
    const stop = f.store.watch("parent");
    await vi.waitFor(() => expect(f.store.read("parent")).toEqual({ completed: 1, total: 2, items: todo(1, 2).items }));
    let seq = 100;
    f.timeline.refetch.mockImplementation(async () => ({ entries: [], hasOlder: true, startCursor: { epoch: "e", seq: seq-- } }));
    f.emit({ type: "replacement" });
    await vi.waitFor(() => expect(f.store.read("parent")).toBeNull());
    expect(f.timeline.refetch).toHaveBeenCalledTimes(26);
    stop();
  });

  it("shares cold cards' live subscription and stops backfilling when their details close", async () => {
    const f = fixture();
    let finish!: (page: unknown) => void;
    f.timeline.refetch.mockResolvedValueOnce({ entries: [{ item: todo(1, 2) }], hasOlder: false })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const closeCard = f.store.watch("parent", false);
    await Promise.resolve();
    expect(f.timeline.refetch).not.toHaveBeenCalled();
    const closeDetails = f.store.watch("parent", true);
    await Promise.resolve();
    expect(f.store.read("parent")).toMatchObject({ completed: 1, total: 2 });
    f.emit({ type: "replacement" });
    expect(f.timeline.refetch).toHaveBeenCalledTimes(2);
    closeDetails();
    finish({ entries: [], hasOlder: true, startCursor: { epoch: "e", seq: 40 } });
    await Promise.resolve();
    f.emit({ type: "replacement" });
    expect(f.timeline.refetch).toHaveBeenCalledTimes(2);
    expect(f.timeline.subscribe).toHaveBeenCalledOnce();
    expect(f.release).not.toHaveBeenCalled();
    f.emit({ type: "timeline", item: todo(2, 2) });
    expect(f.store.read("parent")).toMatchObject({ completed: 2, total: 2 });
    closeCard();
    expect(f.release).toHaveBeenCalledOnce();
  });

  it.each(["card", "details"] as const)("shares live Todo between mounted card and details (first: %s)", async (first) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const f = fixture();
    let finish!: (page: unknown) => void;
    f.timeline.refetch.mockResolvedValueOnce({ entries: [{ item: todo(1, 2) }], hasOlder: false })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const Reader = ({ history }: { history: boolean }) => React.createElement("value", { summary: useTodoSummary(f.api as never, "parent", true, true, history) });
    const tree = (card: boolean, details: boolean) => React.createElement(React.Fragment, null,
      card ? React.createElement(Reader, { key: "card", history: false }) : null,
      details ? React.createElement(Reader, { key: "details", history: true }) : null,
    );
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(first === "card", first === "details")); });
    try {
      expect(f.timeline.refetch).toHaveBeenCalledTimes(first === "card" ? 0 : 1);
      await act(async () => renderer.update(tree(true, true)));
      expect(f.timeline.refetch).toHaveBeenCalledOnce();
      expect(f.timeline.subscribe).toHaveBeenCalledOnce();
      const values = () => renderer.root.findAll((node) => (node.type as unknown) === "value").map((node) => node.props.summary?.completed);
      expect(values()).toEqual([1, 1]);
      await act(async () => f.emit({ type: "replacement" }));
      expect(f.timeline.refetch).toHaveBeenCalledTimes(2);
      await act(async () => renderer.update(tree(true, false)));
      await act(async () => {
        finish({ entries: [], hasOlder: true, startCursor: { epoch: "e", seq: 40 } });
        f.emit({ type: "replacement" });
      });
      expect(f.timeline.refetch).toHaveBeenCalledTimes(2);
      expect(f.release).not.toHaveBeenCalled();
      await act(async () => f.emit({ type: "timeline", item: todo(2, 2) }));
      expect(values()).toEqual([2]);
    } finally {
      await act(async () => renderer.unmount());
    }
    expect(f.release).toHaveBeenCalledOnce();
  });
});
