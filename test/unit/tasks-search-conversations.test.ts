import { describe, expect, it, vi } from "vitest";
import { createConversationSearch } from "../../client/tasks/data/search-conversations";
import { sampleCards } from "../../client/tasks/sample-cards";
import type { TaskCard } from "../../client/tasks/model";
import type { ConversationSearchPage } from "../../shared/conversation-search";

const card = (id: string, closed = false): TaskCard => ({ ...sampleCards()[0]!, id, closed, autoReadTimeline: !closed, children: [] });
const page: ConversationSearchPage = { match: null, nextCursor: null, unavailable: false, error: null };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const deferred = () => {
  let resolve!: (value: ConversationSearchPage) => void;
  const promise = new Promise<ConversationSearchPage>((done) => { resolve = done; });
  return { promise, resolve };
};

describe("incremental conversation search", () => {
  it("gives another host's card under an id none of this host's excerpt, and reads nothing for it", async () => {
    const load = vi.fn().mockResolvedValue({ ...page, match: "this host's excerpt" });
    const store = createConversationSearch(load);
    store.configure([card("x")], "target");
    await settle();
    expect(store.prompt(card("x")).state).toBe("ready");
    const remote = { ...card("x"), host: { id: "studio", label: "Studio", local: false, online: true } };
    // Not searched here at all: unavailable, not a search still loading.
    expect(store.prompt(remote)).toMatchObject({ state: "error", unavailable: true });
    const calls = load.mock.calls.length;
    await store.retryCard(remote);
    await settle();
    expect(load).toHaveBeenCalledTimes(calls);
  });
  it("pauses queued work and resumes without losing results", async () => {
    const pending = deferred();
    const load = vi.fn().mockResolvedValueOnce({ ...page, match: "target" }).mockImplementationOnce(() => pending.promise).mockResolvedValue(page);
    const store = createConversationSearch(load);
    store.configure([card("a"), card("b"), card("c")], "target");
    await settle();
    expect(store.messages().has("a")).toBe(true);
    store.setPaused(true);
    const before = load.mock.calls.length;
    pending.resolve({ ...page, match: "late" });
    await settle();
    expect(load).toHaveBeenCalledTimes(before);
    expect(store.messages().has("a")).toBe(true);
    expect(store.messages().has("b")).toBe(false);
    store.setPaused(false);
    await settle();
    expect(load.mock.calls.length).toBeGreaterThan(before);
    store.configure([], "");
    expect(store.messages().size).toBe(0);
  });
  it("keeps two page requests in flight, rotates between tasks and exposes matches immediately", async () => {
    const requests = Array.from({ length: 4 }, deferred);
    const load = vi.fn().mockImplementationOnce(() => requests[0]!.promise).mockImplementationOnce(() => requests[1]!.promise).mockImplementationOnce(() => requests[2]!.promise).mockImplementationOnce(() => requests[3]!.promise);
    const store = createConversationSearch(load);
    const cards = [card("a"), card("b"), card("c")];
    store.configure(cards, "target");
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.read()).toEqual({ pending: 3, loaded: 0 });
    requests[0]!.resolve({ ...page, nextCursor: { epoch: "one", seq: 16 } });
    await settle();
    expect(load.mock.calls[2]![0].agentId).toBe("c");
    requests[1]!.resolve({ ...page, match: "target in b" });
    await settle();
    expect([...store.messages()]).toEqual([["b", "target in b"]]);
    expect(load.mock.calls[3]![0]).toEqual({ agentId: "a", query: "target", cursor: { epoch: "one", seq: 16 } });
    requests[2]!.resolve(page);
    requests[3]!.resolve({ ...page, match: "target in a" });
    await settle();
    expect(store.read().pending).toBe(0);
    expect(store.prompt(cards[0]!)).toMatchObject({ state: "ready", field: "conversation" });
  });

  it("searches conversation for keywords missing from card metadata", async () => {
    const load = vi.fn(async () => ({ ...page, match: "refresh" }));
    const store = createConversationSearch(load);
    const task = { ...card("a"), title: "firmware task" };
    store.configure([task], "firmware refresh");
    await settle();
    expect(load).toHaveBeenCalledWith({ agentId: "a", query: "refresh" });
    expect(store.messages().get("a")).toBe("refresh");
  });

  it("drops old query results and shares its two slots across replacement searches", async () => {
    const first = deferred();
    const second = deferred();
    const load = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise).mockResolvedValue(page);
    const store = createConversationSearch(load);
    const cards = [card("a"), card("b")];
    store.configure(cards, "old");
    await settle();
    store.configure(cards, "new");
    expect(load).toHaveBeenCalledTimes(2);
    first.resolve({ ...page, match: "old target" });
    second.resolve({ ...page, nextCursor: { epoch: "old", seq: 16 } });
    await settle();
    expect(load.mock.calls.slice(2).every(([input]) => input.query === "new" && !input.cursor)).toBe(true);
    expect(store.messages().size).toBe(0);
    expect(store.read().pending).toBe(0);
  });

  it("clears all excerpts and stops pagination when full-text search is switched off", async () => {
    const pending = deferred();
    const load = vi.fn().mockImplementationOnce(() => pending.promise).mockResolvedValue({ ...page, match: "target" });
    const store = createConversationSearch(load);
    store.configure([card("a"), card("b"), card("c")], "target");
    await settle();
    expect(store.messages().size).toBe(2);
    store.configure([], "");
    pending.resolve({ ...page, nextCursor: { epoch: "history", seq: 16 } });
    await settle();
    expect(store.messages().size).toBe(0);
    expect(store.read()).toEqual({ pending: 0, loaded: 0 });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("skips closed owners and removed directories, and retries one temporary failure on demand", async () => {
    const load = vi.fn().mockResolvedValue({ ...page, error: "offline" });
    const store = createConversationSearch(load);
    const parent = card("parent", true);
    const child = { ...card("child"), subagent: { subtitle: null }, parent: { id: parent.id, title: "parent", missing: false, archived: false } };
    const removed = { ...card("removed"), availability: { issue: null, blocked: { read: { code: "directory_missing" as const, detail: "/removed" } } } };
    store.configure([card("a"), parent, child, removed], "target");
    await settle();
    expect(load.mock.calls.map(([input]) => input.agentId)).toEqual(["a"]);
    // Reads that cannot run and reads that failed are neither pending nor loaded.
    expect(store.read()).toEqual({ pending: 0, loaded: 0 });
    load.mockResolvedValue({ ...page, match: "target" });
    await store.retryCard(card("a"));
    expect(store.read()).toEqual({ pending: 0, loaded: 1 });
    expect(store.messages().get("a")).toBe("target");
  });

  it("retains a bounded match when a session closes and evicts removed cards", async () => {
    const load = vi.fn(async () => ({ ...page, match: "target" }));
    const store = createConversationSearch(load);
    store.configure([card("a")], "target");
    await settle();
    store.configure([card("a", true)], "target");
    expect(store.messages().get("a")).toBe("target");
    expect(load).toHaveBeenCalledTimes(1);
    store.configure([], "target");
    expect(store.messages().size).toBe(0);
  });

  it("stops reading after the owner closes between pages and restarts on recovery", async () => {
    const pending = deferred();
    const load = vi.fn().mockImplementationOnce(() => pending.promise).mockResolvedValue({ ...page, match: "target" });
    const store = createConversationSearch(load);
    store.configure([card("a")], "target");
    await settle();
    store.configure([card("a", true)], "target");
    pending.resolve({ ...page, nextCursor: { epoch: "history", seq: 16 } });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    // The closed owner's record can no longer be read, so it is neither pending nor loaded.
    expect(store.read()).toEqual({ pending: 0, loaded: 0 });
    store.configure([card("a")], "target");
    await settle();
    expect(store.messages().get("a")).toBe("target");
  });

  it("does not accumulate pages, previous queries, or loading-only list snapshots", async () => {
    let seq = 0;
    const load = vi.fn(async () => ++seq < 2000 ? { ...page, nextCursor: { epoch: "history", seq } } : { ...page, match: "target" });
    const store = createConversationSearch(load);
    const maps = new Set<ReadonlyMap<string, string>>();
    store.subscribe(() => maps.add(store.messages()));
    store.configure([card("long")], "target");
    while (store.read().pending) await settle();
    expect(load).toHaveBeenCalledTimes(2000);
    expect([...store.messages()]).toEqual([["long", "target"]]);
    expect(maps.size).toBe(2);
    store.configure([], "");
    expect(store.messages().size).toBe(0);
  });

  it("skips cold cards and child owners, then requeues fresh eligibility without losing matches", async () => {
    const parent = { ...card("parent"), autoReadTimeline: false };
    const child = { ...card("child"), autoReadTimeline: true, subagent: { subtitle: null }, parent: { id: parent.id, title: "Parent", missing: false, archived: false } };
    const cold = { ...card("cold"), autoReadTimeline: false };
    const cached = card("cached");
    const result = deferred();
    const load = vi.fn().mockResolvedValueOnce({ ...page, match: "cached target" }).mockImplementationOnce(() => result.promise).mockResolvedValue({ ...page, match: "target" });
    const store = createConversationSearch(load);
    store.configure([cached, parent, child, cold], "target");
    await settle();
    expect(load.mock.calls.map(([input]) => input.agentId)).toEqual(["cached"]);
    expect(store.read()).toEqual({ pending: 0, loaded: 1 });
    await store.retryCard(cold);
    expect(load).toHaveBeenCalledTimes(1);
    store.configure([{ ...cached, autoReadTimeline: false }, parent, child, { ...cold, autoReadTimeline: true }], "target");
    await settle();
    expect(load.mock.calls[1]?.[0].agentId).toBe(cold.id);
    store.configure([cached, parent, child, cold], "target");
    result.resolve({ ...page, nextCursor: { epoch: "history", seq: 16 } });
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect([...store.messages()]).toEqual([[cached.id, "cached target"]]);
    store.configure([cached, { ...parent, autoReadTimeline: true }, child, cold], "target");
    await settle();
    expect(load).toHaveBeenCalledWith({ agentId: child.id, parentAgentId: parent.id, query: "target" });
    expect(store.read()).toEqual({ pending: 0, loaded: 3 });
  });
});
