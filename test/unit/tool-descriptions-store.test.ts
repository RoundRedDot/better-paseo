import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToolDescriptions } from "../../client/tools/tool-descriptions";

let store: ReturnType<typeof createToolDescriptions>;

beforeEach(() => { vi.useFakeTimers(); store = createToolDescriptions(); });
afterEach(() => { store.dispose(); vi.useRealTimers(); });

describe("tool description store", () => {
  it("batches requests from rows of one agent into one RPC", async () => {
    const rpc = vi.fn(async () => ({ descriptions: { a: "描述 a" } }));
    store.request("agent", "a", rpc, false);
    store.request("agent", "b", rpc, false);
    expect(rpc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith({ agentId: "agent", callIds: ["a", "b"] });
    expect(store.get("agent", "a")).toBe("描述 a");
    expect(store.get("agent", "b")).toBeUndefined();
  });

  it("notifies listeners when a description arrives", async () => {
    const listener = vi.fn();
    const unsubscribe = store.subscribe("agent", listener);
    const rpc = vi.fn(async () => ({ descriptions: { a: "描述 a" } }));
    store.request("agent", "a", rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it("asks again for a fresh request that lands inside the recent-ask window", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ descriptions: {} })
      .mockResolvedValueOnce({ descriptions: { a: "描述 a" } });
    store.request("agent", "a", rpc, true);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    // The row settles right after the batch was answered with nothing yet.
    store.request("agent", "a", rpc, true);
    await vi.advanceTimersByTimeAsync(350);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(store.get("agent", "a")).toBe("描述 a");
  });

  it("asks again when a fresh request arrives while the first request is in flight", async () => {
    let resolveFirst!: (value: { descriptions: Record<string, string> }) => void;
    const rpc = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ descriptions: { a: "描述 a" } });
    store.request("agent", "a", rpc, true);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    store.request("agent", "a", rpc, true);
    resolveFirst({ descriptions: {} });
    await vi.advanceTimersByTimeAsync(350);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(store.get("agent", "a")).toBe("描述 a");
  });

  it("does not mark a call answered when the RPC fails", async () => {
    const rpc = vi.fn()
      .mockRejectedValueOnce(new Error("daemon unreachable"))
      .mockResolvedValueOnce({ descriptions: { a: "描述 a" } });
    store.request("agent", "a", rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    // A row remounting later asks again after the recent-ask gap.
    store.request("agent", "a", rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(store.get("agent", "a")).toBe("描述 a");
  });

  it("does not re-ask for an absent call on remount, but does on a fresh request", async () => {
    const rpc = vi.fn(async () => ({ descriptions: {} }));
    store.request("agent", "a", rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    store.request("agent", "a", rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    store.request("agent", "a", rpc, true);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("splits more than one batch's worth of calls", async () => {
    const rpc = vi.fn(async (_input: { agentId: string; callIds: string[] }) => ({ descriptions: {} }));
    for (let index = 0; index < 401; index++) store.request("agent", `call-${index}`, rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]?.[0]?.callIds).toHaveLength(400);
    await vi.advanceTimersByTimeAsync(25);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]?.[0]?.callIds).toEqual(["call-400"]);
  });

  it("drops an agent's descriptions after its last row unmounts", async () => {
    const rpc = vi.fn(async () => ({ descriptions: { a: "描述 a" } }));
    const unsubscribe = store.subscribe("agent", () => {});
    store.request("agent", "a", rpc, false);
    await vi.advanceTimersByTimeAsync(25);
    expect(store.get("agent", "a")).toBe("描述 a");
    unsubscribe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(store.get("agent", "a")).toBeUndefined();
  });
});
