import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
vi.mock("react-native", () => import("./helpers/rn-mock"));

import { useTodoSummary } from "../../client/tasks/data/todo-summary";
import { firstPromptStoreFor } from "../../client/tasks/data/first-prompt";
import { retrySearchPrompt, searchPromptFor, useSearchFirstPrompts } from "../../client/tasks/data/search-first-prompts";
import { setSubagentTimelineLoader } from "../../client/tasks/data/subagent-timeline";
import { filterLanes } from "../../client/tasks/data";
import { EMPTY_FILTERS, LANE_ORDER, type LaneId, type LaneModel, type TaskCard } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";
import { setHostApi } from "../../client/tasks/data/route-owner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const subscribeTimeline = () => Object.assign(() => {}, { ready: Promise.resolve() });
const makeCard = (id: string, closed = false): TaskCard => ({ ...sampleCards()[0]!, id, closed, autoReadTimeline: !closed });
const lanesFor = (cards: TaskCard[]) => Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id), hasMore: false, loading: false }])) as Record<LaneId, LaneModel>;
const page = (text: string) => ({ error: null, entries: [
  { item: { type: "user_message", text } },
  { item: { type: "assistant_message", text: "only in an assistant reply" } },
  { item: { type: "user_message", text: "only in a later prompt" } },
] });

let renderer: ReturnType<typeof TestRenderer.create> | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; setSubagentTimelineLoader(null); vi.useRealTimers(); });

function mount(refetch: (id: string) => Promise<unknown>, initialCards: TaskCard[], initialQuery = "dragonfruit") {
  const api = { agents: { ref: (id: string) => ({ timeline: { subscribe: subscribeTimeline, refetch: () => refetch(id) } }) } };
  let current!: ReturnType<typeof useSearchFirstPrompts>;
  let lanes = lanesFor(initialCards);
  let query = initialQuery;
  function Probe() { current = useSearchFirstPrompts(api as never, lanes, query); return null; }
  act(() => { renderer = TestRenderer.create(<Probe />); });
  return {
    api,
    get current() { return current; },
    update(cards: TaskCard[], nextQuery = query) {
      lanes = lanesFor(cards); query = nextQuery;
      act(() => renderer!.update(<Probe />));
    },
    shown() { return LANE_ORDER.flatMap((id) => filterLanes(lanes, { ...EMPTY_FILTERS, query }, current.messages)[id].cards.map((card) => card.id)); },
  };
}

describe("first-message search", () => {
  it("finishes a read for the card on screen, and queues no read for a task a render has yet to commit", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remoteRead = vi.fn(async () => page("Dragonfruit from Studio"));
    setHostApi(studio, { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: remoteRead } }) } } as never);
    let answer!: (value: unknown) => void;
    const localRead = vi.fn((_id: string) => new Promise((resolve) => { answer = resolve; }));
    const api = { agents: { ref: (id: string) => ({ timeline: { subscribe: subscribeTimeline, refetch: () => localRead(id) } }) } };
    const own = makeCard("shared");
    const studios = { ...own, host: studio };
    let control!: ReturnType<typeof useSearchFirstPrompts>;
    const never = new Promise<never>(() => {});
    function Suspends(): null { throw never; }
    function Probe(props: { cards: TaskCard[]; suspend: boolean }) {
      control = useSearchFirstPrompts(api as never, lanesFor(props.cards), "dragonfruit");
      return props.suspend ? <Suspends /> : null;
    }
    const tree = (cards: TaskCard[], suspend: boolean) => <React.Suspense fallback={null}><Probe cards={cards} suspend={suspend} /></React.Suspense>;
    await act(async () => { renderer = TestRenderer.create(tree([own], false), { unstable_isConcurrent: true } as never); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(localRead).toHaveBeenCalledTimes(1);
    // Studio's task under the id takes the row in a render that suspends; the board's own read answers meanwhile.
    await act(async () => { React.startTransition(() => renderer!.update(tree([studios], true))); });
    await act(async () => { answer(page("Dragonfruit here")); await vi.advanceTimersByTimeAsync(200); });
    expect(remoteRead).not.toHaveBeenCalled();
    expect(firstPromptStoreFor(api as never).read("shared")).toMatchObject({ state: "ready", text: "Dragonfruit here" });
    expect(control).toBeDefined();
  });

  it("retries the card pressed against the cards on screen, not a render that has yet to commit", async () => {
    vi.useRealTimers();
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remoteRead = vi.fn(async () => page("Dragonfruit from Studio"));
    setHostApi(studio, { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: remoteRead } }) } } as never);
    const localRead = vi.fn(async (_id: string) => page("Dragonfruit here"));
    const api = { agents: { ref: (id: string) => ({ timeline: { subscribe: subscribeTimeline, refetch: () => localRead(id) } }) } };
    const own = makeCard("shared");
    const studios = { ...own, host: studio };
    let control!: ReturnType<typeof useSearchFirstPrompts>;
    // What a lookup that reads the latest render sees: the board's own lookup before this fix.
    let renderTime = new Map<string, TaskCard>();
    const never = new Promise<never>(() => {});
    function Suspends(): null { throw never; }
    function Probe(props: { cards: TaskCard[]; suspend: boolean }) {
      control = useSearchFirstPrompts(api as never, lanesFor(props.cards), "", false);
      renderTime = new Map(props.cards.map((card) => [card.id, card]));
      return props.suspend ? <Suspends /> : null;
    }
    const tree = (cards: TaskCard[], suspend: boolean) => <React.Suspense fallback={null}><Probe cards={cards} suspend={suspend} /></React.Suspense>;
    await act(async () => { renderer = TestRenderer.create(tree([own], false), { unstable_isConcurrent: true } as never); });
    const retry = control.retryCard;
    // Studio's task under the id takes the row in a render that suspends: the screen keeps the board's own card.
    await act(async () => { React.startTransition(() => renderer!.update(tree([studios], true))); });
    expect(renderTime.get("shared")).toBe(studios);
    // The lookup of the latest render refuses the card on screen.
    await act(async () => { await retrySearchPrompt(api as never, own, (_key, id) => renderTime.get(id ?? "")); });
    expect(localRead).not.toHaveBeenCalled();
    await act(async () => { await retry(own); });
    expect(localRead).toHaveBeenCalledTimes(1);
    expect(remoteRead).not.toHaveBeenCalled();
  });

  it("reads a same-id card again when it now runs on another host, and never shows the other host's prompt for it", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remoteRead = vi.fn(async () => page("Dragonfruit from Studio"));
    setHostApi(studio, { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: remoteRead } }) } } as never);
    const localRead = vi.fn(async () => page("Dragonfruit here"));
    const remoteCard = { ...makeCard("shared"), host: studio };
    const mounted = mount(localRead, [remoteCard]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(mounted.current.messages.get("studio\u0000shared")).toBe("Dragonfruit from Studio");
    expect(mounted.current.messages.get("shared")).toBeUndefined();
    expect(localRead).not.toHaveBeenCalled();
    // This host's card with that id now shows in its place (the board draws one card per id).
    mounted.update([makeCard("shared")]);
    expect(mounted.current.messages.get("shared")).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(localRead).toHaveBeenCalled();
    expect(mounted.current.messages.get("shared")).toBe("Dragonfruit here");
  });

  it("queues and resolves a local provider subagent and a same-id remote task simultaneously without queue overwrite or pending stalls", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remoteRead = vi.fn(async (_id: string) => page("Dragonfruit from Studio"));
    setHostApi(studio, { agents: { ref: (id: string) => ({ timeline: { subscribe: subscribeTimeline, refetch: () => remoteRead(id) } }) } } as never);
    const localRead = vi.fn(async () => page("Other local parent"));
    const subRead = vi.fn(async () => ({ error: null, rows: [{ type: "user_message", text: "Dragonfruit local subagent" }] }));
    setSubagentTimelineLoader(subRead);

    const localParent = makeCard("local-parent");
    const localSub: TaskCard = {
      ...makeCard("shared-id"),
      subagent: { subtitle: "Explore" },
      parent: { id: localParent.id, title: "Local Parent", missing: false, archived: false },
    };
    const remoteTask: TaskCard = {
      ...makeCard("shared-id"),
      host: studio,
    };

    const mounted = mount(localRead, [localParent, localSub, remoteTask]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });

    expect(remoteRead).toHaveBeenCalledWith("shared-id");
    expect(subRead).toHaveBeenCalledWith(expect.objectContaining({ parentAgentId: localParent.id, subagentId: "shared-id" }));
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 3 });
    expect(mounted.current.messages.get(`shared-id\u0000sub\u0000${localParent.id}`)).toBe("Dragonfruit local subagent");
    expect(mounted.current.messages.get("studio\u0000shared-id")).toBe("Dragonfruit from Studio");
    expect(mounted.shown()).toHaveLength(2);
  });

  it("isolates two local provider subagents sharing the same child id under different parents AND a local real task sharing that id", async () => {
    const localRead = vi.fn(async (id: string) => page(id === "child-1" ? "Real task pineapple" : "Parent task"));
    const subRead = vi.fn(async (input: { parentAgentId: string; subagentId: string }) => ({
      error: null,
      rows: [{
        type: "user_message",
        text: input.parentAgentId === "parent-A" ? "Dragonfruit from parent A" : "Banana from parent B",
      }],
    }));
    setSubagentTimelineLoader(subRead);

    const parentA = { ...makeCard("parent-A"), title: "Parent A" };
    const parentB = { ...makeCard("parent-B"), title: "Parent B" };
    const realChild1 = { ...makeCard("child-1"), title: "Real Child 1" };
    const subA: TaskCard = {
      ...makeCard("child-1"),
      title: "Sub under A",
      subagent: { subtitle: "Explore" },
      parent: { id: "parent-A", title: "Parent A", missing: false, archived: false },
    };
    const subB: TaskCard = {
      ...makeCard("child-1"),
      title: "Sub under B",
      subagent: { subtitle: "Explore" },
      parent: { id: "parent-B", title: "Parent B", missing: false, archived: false },
    };

    const allCards = [parentA, parentB, realChild1, subA, subB];
    const mounted = mount(localRead, allCards, "dragonfruit");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });

    // Every one of the 5 distinct cards was loaded without colliding or stalling!
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 5 });
    expect(subRead).toHaveBeenCalledWith(expect.objectContaining({ parentAgentId: "parent-A", subagentId: "child-1" }));
    expect(subRead).toHaveBeenCalledWith(expect.objectContaining({ parentAgentId: "parent-B", subagentId: "child-1" }));
    expect(localRead).toHaveBeenCalledWith("child-1");

    // Only subA matches "dragonfruit"; subB ("banana") and realChild1 ("pineapple") MUST NOT inherit subA's hit!
    const matchedDragonfruit = LANE_ORDER.flatMap((id) =>
      filterLanes(lanesFor(allCards), { ...EMPTY_FILTERS, query: "dragonfruit" }, mounted.current.messages)[id].cards,
    );
    expect(matchedDragonfruit.map((c) => c.title)).toEqual(["Sub under A"]);

    // Switching query to "banana" matches only subB; "pineapple" matches only realChild1!
    mounted.update(allCards, "banana");
    const matchedBanana = LANE_ORDER.flatMap((id) =>
      filterLanes(lanesFor(allCards), { ...EMPTY_FILTERS, query: "banana" }, mounted.current.messages)[id].cards,
    );
    expect(matchedBanana.map((c) => c.title)).toEqual(["Sub under B"]);

    mounted.update(allCards, "pineapple");
    const matchedPineapple = LANE_ORDER.flatMap((id) =>
      filterLanes(lanesFor(allCards), { ...EMPTY_FILTERS, query: "pineapple" }, mounted.current.messages)[id].cards,
    );
    expect(matchedPineapple.map((c) => c.title)).toEqual(["Real Child 1"]);

    // Mid-load / legacy bare-key fallback order invariance (Round 3 M1 regression):
    // When subagents have NOT loaded yet (zero scoped subagent keys in `firstMessages`) and only the
    // real task `"child-1"` has a legacy bare entry `"child-1" -> "Real task pineapple"`, neither an
    // unrelated unloaded subagent `"unique"` placed ahead of `"child-1"` nor `"child-1"` itself can
    // cause `subA`/`subB` to falsely inherit `"Real task pineapple"`, regardless of card ordering!
    const uniqueSub: TaskCard = {
      ...makeCard("unique-sub"),
      title: "Unique Unloaded Sub",
      subagent: { subtitle: "Explore" },
      parent: { id: "parent-A", title: "Parent A", missing: false, archived: false },
    };
    const partialMap = new Map<string, string>([["child-1", "Real task pineapple"]]);
    const order1 = [uniqueSub, subA, realChild1];
    const order2 = [subA, uniqueSub, realChild1];
    const hitsOrder1 = LANE_ORDER.flatMap((id) =>
      filterLanes(lanesFor(order1), { ...EMPTY_FILTERS, query: "pineapple" }, partialMap)[id].cards.map((c) => c.title),
    );
    const hitsOrder2 = LANE_ORDER.flatMap((id) =>
      filterLanes(lanesFor(order2), { ...EMPTY_FILTERS, query: "pineapple" }, partialMap)[id].cards.map((c) => c.title),
    );
    expect(hitsOrder1).toEqual(["Real Child 1"]);
    expect(hitsOrder2).toEqual(["Real Child 1"]);
  });


  it("reads a card again when its host comes back on the same connection, through the API its cards now read", async () => {
    // Away, the host's reads never answer; back, its cards carry a new host object (the same id) and a new API.
    const away = { id: "studio", label: "Studio", local: false, online: true };
    const back = { ...away };
    const awayRead = vi.fn(() => new Promise<never>(() => {}));
    const backRead = vi.fn(async () => page("Dragonfruit from Studio"));
    const awayApi = { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: awayRead } }) } } as never;
    setHostApi(away, awayApi);
    setHostApi(back, { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: backRead } }) } } as never);
    // One card, its timing held: only its host object changes.
    const card = makeCard("studio-1");
    const mounted = mount(vi.fn(async () => page("Dragonfruit here")), [{ ...card, host: away }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(awayRead).toHaveBeenCalled();
    expect(firstPromptStoreFor(awayApi).read("studio-1").state).toBe("loading");
    mounted.update([{ ...card, host: back }]);
    // No card reads into the old store now: the search lets go of what it held there.
    expect(firstPromptStoreFor(awayApi).read("studio-1").state).toBe("idle");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(backRead).toHaveBeenCalled();
    expect(mounted.current.messages.get("studio\u0000studio-1")).toBe("Dragonfruit from Studio");
    expect(mounted.shown()).toEqual(["studio-1"]);
  });

  it("gives a store's read slots back once no card reads into it, so a host back on a new API is read at once", async () => {
    const away = { id: "studio", label: "Studio", local: false, online: true };
    const back = { ...away };
    const awayRead = vi.fn(() => new Promise<never>(() => {}));
    const backRead = vi.fn(async () => page("Dragonfruit from Studio"));
    setHostApi(away, { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: awayRead } }) } } as never);
    setHostApi(back, { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: backRead } }) } } as never);
    // Four reads fill every slot, and never answer.
    const cards = ["s-1", "s-2", "s-3", "s-4"].map((id) => makeCard(id));
    const mounted = mount(vi.fn(async () => page("Dragonfruit here")), cards.map((card) => ({ ...card, host: away })));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(awayRead).toHaveBeenCalledTimes(4);
    mounted.update(cards.map((card) => ({ ...card, host: back })));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(backRead).toHaveBeenCalledTimes(4);
  });

  it("gives the read slots back when the search is cleared, so searching again reads at once", async () => {
    // The first four reads never answer; later ones do.
    let calls = 0;
    const read = vi.fn(() => (++calls <= 4 ? new Promise<never>(() => {}) : Promise.resolve(page("Dragonfruit here"))));
    const cards = ["l-1", "l-2", "l-3", "l-4"].map((id) => makeCard(id));
    const mounted = mount(read, cards);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(4);
    mounted.update(cards, "");
    mounted.update(cards, "dragonfruit");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(8);
    expect(mounted.current.messages.get("l-1")).toBe("Dragonfruit here");
  });

  it("gives the read slots back when the board's API is replaced", async () => {
    let calls = 0;
    const read = vi.fn(() => (++calls <= 4 ? new Promise<never>(() => {}) : Promise.resolve(page("Dragonfruit here"))));
    const cards = ["r-1", "r-2", "r-3", "r-4"].map((id) => makeCard(id));
    const first = { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: read } }) } };
    const second = { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: read } }) } };
    let api: object = first;
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { current = useSearchFirstPrompts(api as never, lanesFor(cards), "dragonfruit"); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(4);
    api = second;
    act(() => renderer!.update(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(8);
    expect(current.messages.get("r-1")).toBe("Dragonfruit here");
  });

  it("retains each card's own claim while the last card loses eligibility", async () => {
    const finish = new Map<string, (value: unknown) => void>();
    const read = vi.fn((id: string) => new Promise((resolve) => finish.set(id, resolve)));
    const one = makeCard("one");
    const two = makeCard("two");
    const mounted = mount(read, [one, two]);
    const claim = vi.spyOn(firstPromptStoreFor(mounted.api as never), "claim");
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      mounted.update([one, { ...two, autoReadTimeline: false }]);
      const claims = new Map(claim.mock.calls.map(([id, , allowed]) => [id, allowed]));
      expect(claims.get(one.id)?.()).toBe(true);
      expect(claims.get(two.id)?.()).toBe(false);
      await act(async () => { finish.get(one.id)!(page("Dragonfruit")); finish.get(two.id)!(page("old")); });
      expect([...mounted.current.messages]).toEqual([[one.id, "Dragonfruit"]]);
    } finally {
      claim.mockRestore();
    }
  });

  it("removes a cached hit when the live watch fails and recovers on an explicit retry", async () => {
    let emit!: (update: unknown) => void;
    const subscribe = vi.fn((callback: typeof emit) => {
      emit = callback;
      return Object.assign(() => {}, { ready: Promise.resolve() });
    });
    let text = "Old Dragonfruit";
    const refetch = vi.fn(async () => page(text));
    const api = { agents: { ref: () => ({ timeline: { subscribe, refetch } }) } } as never;
    const task = makeCard("lost-watch");
    const lanes = lanesFor([task]);
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { current = useSearchFirstPrompts(api, lanes, "dragonfruit"); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(current.messages.get(task.id)).toBe(text);
    await act(async () => emit({ event: { type: "error", error: "observation failed" } }));
    expect(current.status.prompt(task).state).toBe("error");
    expect(current.messages.has(task.id)).toBe(false);
    expect(subscribe).toHaveBeenCalledOnce();
    text = "New head";
    await act(async () => { await current.retryCard(task); });
    expect(current.messages.get(task.id)).toBe(text);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("resubscribes on retry after the first observation failed without reopening search", async () => {
    let emit!: (update: unknown) => void;
    const release = vi.fn();
    const subscribe = vi.fn((listener: typeof emit) => {
      emit = listener;
      return Object.assign(release, { ready: Promise.resolve() });
    }).mockImplementationOnce(() => Object.assign(vi.fn(), { ready: Promise.reject(new Error("offline")) }));
    const refetch = vi.fn(async () => page("Dragonfruit"));
    const api = { agents: { ref: () => ({ timeline: { subscribe, refetch } }) } } as never;
    const task = makeCard("retry-search");
    const lanes = lanesFor([task]);
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { current = useSearchFirstPrompts(api, lanes, "dragonfruit"); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(current.status.prompt(task)).toMatchObject({ state: "error" });
    expect(subscribe).toHaveBeenCalledOnce();
    expect(refetch).not.toHaveBeenCalled();
    await act(async () => { await current.retryCard(task); });
    expect(current.messages.get(task.id)).toBe("Dragonfruit");
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(refetch).toHaveBeenCalledOnce();
    await act(async () => emit({ event: { type: "subscription_restored" } }));
    expect(refetch).toHaveBeenCalledTimes(2);
    act(() => { renderer!.unmount(); renderer = null; });
    expect(release).toHaveBeenCalledOnce();
  });

  it("hides a retired details hit through debounce and queueing, without waking a fifth task", async () => {
    const finish: Array<() => void> = [];
    const queued = makeCard("queued");
    const cards = [...Array.from({ length: 4 }, (_, index) => makeCard(`blocker-${index}`)), queued];
    let text = "Dragonfruit before rewind";
    const read = vi.fn((id: string) => id === queued.id ? Promise.resolve(page(text))
      : new Promise((resolve) => finish.push(() => resolve(page("other")))));
    const mounted = mount(read, cards, "");
    const store = firstPromptStoreFor(mounted.api as never);
    const close = store.observe(queued.id, () => Promise.resolve());
    await act(async () => { await store.request(queued.id); });
    close();
    text = "Replacement prompt";
    read.mockClear();
    mounted.update(cards, "dragonfruit");
    expect(mounted.shown()).toEqual([]);
    expect(mounted.current.status.prompt(queued).state).toBe("idle");
    expect(mounted.current.status.read()).toEqual({ pending: 5, loaded: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(read).toHaveBeenCalledTimes(4);
    expect(mounted.shown()).toEqual([]);
    expect(mounted.current.status.read()).toEqual({ pending: 5, loaded: 0 });
    await act(async () => { finish[0]!(); });
    expect(read).toHaveBeenCalledWith(queued.id);
    expect(mounted.current.messages.get(queued.id)).toBe(text);
    expect(mounted.current.status.read()).toEqual({ pending: 3, loaded: 2 });
  });

  it("keeps a queued hit only while a reader continuously observes its timeline", async () => {
    const task = makeCard("open-details");
    const mounted = mount(async () => page("Dragonfruit"), [task], "");
    const store = firstPromptStoreFor(mounted.api as never);
    const closeA = store.observe(task.id, () => Promise.resolve());
    const closeB = store.observe(task.id, () => Promise.resolve());
    await act(async () => { await store.request(task.id); });
    mounted.update([task], "dragonfruit");
    expect(mounted.shown()).toEqual([task.id]);
    act(() => closeA());
    expect(mounted.shown()).toEqual([task.id]);
    act(() => closeB());
    expect(mounted.shown()).toEqual([]);
    expect(mounted.current.status.read()).toEqual({ pending: 1, loaded: 0 });
    expect(store.readForDetails(task.id).state).toBe("ready");
    mounted.update([{ ...task, closed: true }]);
    expect(mounted.shown()).toEqual([task.id]);
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 1 });
  });

  it("stops with the same published hits on rows, filters and the sidebar, and rechecks on resume", async () => {
    const tasks = Array.from({ length: 8 }, (_, index) => makeCard(`paused-${index}`));
    const lanes = lanesFor(tasks);
    let finish!: () => void;
    const blocked = new Promise((resolve) => { finish = () => resolve(page("other")); });
    const release = vi.fn();
    let text = "Dragonfruit";
    const api = { agents: { ref: (id: string) => ({ timeline: {
      subscribe: () => Object.assign(release, { ready: Promise.resolve() }),
      refetch: () => tasks.slice(0, 4).some((card) => card.id === id) ? Promise.resolve(page(text)) : blocked,
    } }) } } as never;
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe({ enabled }: { enabled: boolean }) {
      current = useSearchFirstPrompts(api, lanes, "dragonfruit", enabled);
      return null;
    }
    act(() => { renderer = TestRenderer.create(<Probe enabled />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    const first = tasks[0]!;
    expect(current.messages.size).toBe(4);
    const notify = vi.fn();
    const stop = current.status.subscribe(notify);
    try {
      act(() => renderer!.update(<Probe enabled={false} />));
      expect(release).toHaveBeenCalledTimes(8);
      expect(current.messages.get(first.id)).toBe(text);
      expect(current.status.prompt(first)).toMatchObject({ state: "ready", text });
      expect(searchPromptFor(api, first, "dragonfruit")).toMatchObject({ state: "ready", text });
      expect(searchPromptFor(api, first, "different").state).toBe("idle");
      expect(notify.mock.calls.length).toBeLessThanOrEqual(2);
      text = "Replacement";
      act(() => renderer!.update(<Probe enabled />));
      expect(current.messages.size).toBe(0);
      expect(current.status.prompt(first).state).toBe("idle");
      expect(searchPromptFor(api, first, "dragonfruit").state).toBe("idle");
      await act(async () => { finish(); await vi.advanceTimersByTimeAsync(200); });
      expect(current.messages.get(first.id)).toBe(text);
    } finally {
      stop();
    }
  });

  it("publishes one change when several watches leave a search together", async () => {
    const tasks = ["kept", "removed", "closed", "cold"].map((id) => makeCard(id));
    const mounted = mount(async () => page("Dragonfruit"), tasks);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    const changed = vi.fn();
    const stop = mounted.current.status.subscribe(changed);
    try {
      mounted.update([tasks[0]!, { ...tasks[2]!, closed: true }, { ...tasks[3]!, autoReadTimeline: false }]);
      expect(changed).toHaveBeenCalledOnce();
      expect(mounted.shown()).toEqual(["kept", "closed", "cold"]);
      expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 3 });
    } finally {
      stop();
    }
  });

  it("shares the coverage pass across subscribers until the prompts or cards change", async () => {
    const cards = [makeCard("one"), makeCard("two")];
    const mounted = mount(async () => page("hello"), cards);
    const { status } = mounted.current;
    const reads = vi.spyOn(firstPromptStoreFor(mounted.api as never), "read");
    try {
      const initial = status.read();
      expect(initial).toEqual({ pending: 2, loaded: 0 });
      expect(status.read()).toBe(initial);
      expect(reads).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(status.read()).toEqual({ pending: 0, loaded: 2 });
      mounted.update([cards[0]!]);
      expect(status.read()).toEqual({ pending: 0, loaded: 1 });
      mounted.update([cards[0]!], "");
      expect(status.read()).toEqual({ pending: 0, loaded: 0 });
    } finally {
      reads.mockRestore();
    }
  });

  it("discards a details request still in flight across a gap before search observes the task", async () => {
    let ready!: () => void;
    const barrier = new Promise<void>((resolve) => { ready = resolve; });
    const subscribe = vi.fn(() => Object.assign(() => {}, { ready: barrier }));
    let finish!: (value: unknown) => void;
    const refetch = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue(page("New question"));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } as never;
    const task = makeCard("old-details-request");
    const pending = firstPromptStoreFor(api).request(task.id);
    const lanes = lanesFor([task]);
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { current = useSearchFirstPrompts(api, lanes, "dragonfruit"); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    // Details closed. Another client rewound while the old page was already on its way.
    await act(async () => { finish(page("Old Dragonfruit")); await pending; });
    expect(refetch).toHaveBeenCalledOnce();
    await act(async () => ready());
    expect(current.messages.get(task.id)).toBe("New question");
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("reads only after observation starts, including a retired details hit (cached=%s)", async (cached) => {
    let ready!: () => void;
    const barrier = new Promise<void>((resolve) => { ready = resolve; });
    const subscribe = vi.fn(() => Object.assign(() => {}, { ready: barrier }));
    let text = "Old Dragonfruit";
    const refetch = vi.fn(async () => page(text));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } as never;
    const task = makeCard("between-watches");
    if (cached) await firstPromptStoreFor(api).request(task.id);
    const lanes = lanesFor([task]);
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { current = useSearchFirstPrompts(api, lanes, "dragonfruit"); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(subscribe).toHaveBeenCalledOnce();
    expect(refetch).toHaveBeenCalledTimes(cached ? 1 : 0);
    // A rewind and the new first question happened before the subscription could deliver events.
    text = "New question";
    await act(async () => ready());
    expect(current.messages.get(task.id)).toBe(text);
    expect(refetch).toHaveBeenCalledTimes(cached ? 2 : 1);
  });

  it("watches first prompts without a plan field, sharing and releasing the card subscription", async () => {
    let emit!: (update: unknown) => void;
    const release = vi.fn();
    const subscribe = vi.fn((listener: typeof emit) => { emit = listener; return Object.assign(release, { ready: Promise.resolve() }); });
    let text = "Dragonfruit";
    const refetch = vi.fn(async () => ({ entries: [{ seqStart: 2, item: { type: "user_message", text } }] }));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } as never;
    const task = makeCard("search-only");
    const lanes = lanesFor([task, makeCard("closed", true)]);
    let current!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe({ plan, query }: { plan: boolean; query: string }) {
      current = useSearchFirstPrompts(api, lanes, query);
      useTodoSummary(api, task.id, plan, true, false);
      return null;
    }
    act(() => { renderer = TestRenderer.create(<Probe plan={false} query="dragonfruit" />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(current.messages.get(task.id)).toBe("Dragonfruit");
    expect(subscribe).toHaveBeenCalledOnce();
    await act(async () => emit({ agentId: task.id, event: { type: "rewind", epoch: "e", retireFromSeq: 2, seq: 5 } }));
    expect(current.messages.has(task.id)).toBe(false);
    text = "New question";
    await act(async () => emit({ agentId: task.id, epoch: "e", seq: 6, event: { type: "timeline", item: { type: "user_message", text } } }));
    expect(current.messages.get(task.id)).toBe(text);
    expect(refetch).toHaveBeenCalledTimes(2);
    act(() => renderer!.update(<Probe plan query="dragonfruit" />));
    expect(subscribe).toHaveBeenCalledOnce();
    act(() => renderer!.update(<Probe plan query="" />));
    expect(release).not.toHaveBeenCalled();
    act(() => renderer!.update(<Probe plan={false} query="" />));
    expect(release).toHaveBeenCalledOnce();
  });

  it("requeues a missed rewind for an active search even with unchanged card timestamps", async () => {
    const read = vi.fn().mockResolvedValueOnce(page("Dragonfruit before")).mockResolvedValue(page("Different prompt"));
    const task = makeCard("rewound");
    const mounted = mount(read, [task]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(mounted.shown()).toEqual([task.id]);
    await act(async () => firstPromptStoreFor(mounted.api as never).onPromptChange(task.id, { type: "subscription_restored" }));
    expect(mounted.current.messages.get(task.id)).toBe("Different prompt");
    expect(mounted.shown()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("does not invalidate a search hit just because its card starts watching Todos", async () => {
    const task = makeCard("watch-result");
    const read = vi.fn(async () => page("Dragonfruit"));
    const subscribe = () => Object.assign(() => {}, { ready: Promise.resolve() });
    const api = { agents: { ref: () => ({ timeline: { refetch: read, subscribe } }) } } as never;
    const store = firstPromptStoreFor(api);
    await store.request(task.id);
    const hit = store.read(task.id);
    function Cell() { useTodoSummary(api, task.id, true, true, false); return null; }
    await act(async () => { renderer = TestRenderer.create(<Cell />); });
    expect(store.read(task.id)).toBe(hit);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("shows loading while details read a cold card outside automatic search", async () => {
    let finish!: (value: unknown) => void;
    const read = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const task = { ...makeCard("cold-details"), autoReadTimeline: false };
    const mounted = mount(read, [task]);
    let request!: Promise<void>;
    act(() => { request = firstPromptStoreFor(mounted.api as never).request(task.id); });
    expect(mounted.current.status.prompt(task)).toMatchObject({ state: "loading" });
    await act(async () => { finish(page("Dragonfruit")); await request; });
    expect(mounted.current.messages.get(task.id)).toBe("Dragonfruit");
  });

  it("counts a shared details refresh as pending while keeping its cached empty result for details", async () => {
    let finish!: (value: unknown) => void;
    const read = vi.fn().mockResolvedValueOnce({ error: null, entries: [] }).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const task = makeCard("details-empty-refresh");
    const mounted = mount(read, [task], "");
    const store = firstPromptStoreFor(mounted.api as never);
    await act(async () => { await store.request(task.id); });
    // The open details keep observing the same timeline while search joins.
    const closeDetails = store.observe(task.id, () => Promise.resolve());
    let refresh!: Promise<void>;
    act(() => { refresh = store.request(task.id); });
    expect(store.readForDetails(task.id)).toEqual({ state: "none" });
    mounted.update([task], "dragonfruit");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(mounted.current.status.read()).toEqual({ pending: 1, loaded: 0 });
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => { finish(page("Dragonfruit")); await refresh; });
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 1 });
    expect(mounted.shown()).toContain(task.id);
    closeDetails();
  });
  it("keeps a cached prompt while another search still uses it", async () => {
    const read = vi.fn(async () => page("Dragonfruit"));
    const api = { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: read } }) } } as never;
    const cards = lanesFor([makeCard("shared")]);
    let a = "dragonfruit", b = "";
    let result!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { useSearchFirstPrompts(api, cards, a); result = useSearchFirstPrompts(api, cards, b); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    b = "dragonfruit";
    act(() => renderer!.update(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(result.messages.get("shared")).toContain("Dragonfruit");
    a = "";
    act(() => renderer!.update(<Probe />));
    expect(result.messages.get("shared")).toContain("Dragonfruit");
    expect(read).toHaveBeenCalledTimes(1);
    b = "";
    act(() => renderer!.update(<Probe />));
    expect(firstPromptStoreFor(api).read("shared").state).toBe("idle");
  });
  it("keeps a shared in-flight prompt when its first search ends", async () => {
    let finish!: (value: unknown) => void;
    const read = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const api = { agents: { ref: () => ({ timeline: { subscribe: subscribeTimeline, refetch: read } }) } } as never;
    const cards = lanesFor([makeCard("shared-flight")]);
    let a = "dragonfruit", b = "dragonfruit";
    let result!: ReturnType<typeof useSearchFirstPrompts>;
    function Probe() { useSearchFirstPrompts(api, cards, a); result = useSearchFirstPrompts(api, cards, b); return null; }
    act(() => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(1);
    a = "";
    act(() => renderer!.update(<Probe />));
    await act(async () => { finish(page("Dragonfruit")); });
    expect(result.messages.get("shared-flight")).toContain("Dragonfruit");
    expect(read).toHaveBeenCalledTimes(1);
  });
  it.each(["closed", "removed", "ineligible"] as const)("reads a task again when it becomes eligible after being %s", async (change) => {
    let finish!: (value: unknown) => void;
    const read = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue(page("Dragonfruit"));
    const task = makeCard(`return-${change}`);
    const mounted = mount(read, [task]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    mounted.update(change === "closed" ? [{ ...task, closed: true }] : change === "ineligible" ? [{ ...task, autoReadTimeline: false }] : []);
    await act(async () => { finish(page("old")); });
    mounted.update([task]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(mounted.shown()).toContain(task.id);
  });

  it("skips cold parents and children, keeps details' cache, and starts on a positive snapshot", async () => {
    const read = vi.fn(async () => page("Dragonfruit"));
    const subRead = vi.fn(async () => ({ error: null, rows: [{ type: "user_message", text: "Dragonfruit subtask" }] }));
    setSubagentTimelineLoader(subRead);
    const parent = { ...makeCard("cold-parent"), autoReadTimeline: false };
    const child = { ...makeCard("cold-sub"), autoReadTimeline: false, subagent: { subtitle: null }, parent: { id: parent.id, title: "Parent", missing: false, archived: false } };
    const cached = { ...makeCard("opened-without-streaming"), autoReadTimeline: false };
    const mounted = mount(read, [parent, child, cached], "");
    await act(async () => { await firstPromptStoreFor(mounted.api as never).request(cached.id); });
    read.mockClear();
    mounted.update([parent, child, cached], "dragonfruit");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).not.toHaveBeenCalled();
    expect(subRead).not.toHaveBeenCalled();
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 1 });
    expect(mounted.shown()).toEqual([cached.id]);
    expect(mounted.current.status.prompt(parent)).toMatchObject({ state: "error", unavailable: true });
    await act(async () => { await retrySearchPrompt(mounted.api as never, parent, () => parent); });
    expect(read).not.toHaveBeenCalled();
    mounted.update([{ ...parent, autoReadTimeline: true }, { ...child, autoReadTimeline: true }, cached]);
    await act(async () => { await Promise.resolve(); });
    expect(read.mock.calls).toEqual([[parent.id]]);
    expect(subRead).toHaveBeenCalledWith(expect.objectContaining({ parentAgentId: parent.id, subagentId: child.id }));
    expect(mounted.shown()).toEqual([parent.id, child.id, cached.id]);
  });

  it("drops a queued task on a negative snapshot and requeues it on a positive snapshot", async () => {
    const release: Array<() => void> = [];
    const read = vi.fn((id: string) => id === "queued" ? Promise.resolve(page("Dragonfruit")) : new Promise((resolve) => release.push(() => resolve(page("other")))));
    const blockers = Array.from({ length: 4 }, (_, index) => makeCard(`blocker-${index}`));
    const queued = makeCard("queued");
    const mounted = mount(read, [...blockers, queued]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    mounted.update([...blockers, { ...queued, autoReadTimeline: false }]);
    await act(async () => { release[0]!(); });
    expect(read).not.toHaveBeenCalledWith(queued.id);
    mounted.update([...blockers, queued]);
    await act(async () => { await Promise.resolve(); });
    expect(read.mock.calls.filter(([id]) => id === queued.id)).toHaveLength(1);
  });
  it("keeps reading earlier pages while new cards arrive", async () => {
    const read = vi.fn(async (id: string) => page(id === "early" ? "Dragonfruit" : "other"));
    const early = makeCard("early");
    const closed = makeCard("closed", true);
    const mounted = mount(read, [early, closed]);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    mounted.update([early, closed, makeCard("page-2")]);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(mounted.shown()).toContain("early");
    expect(read).not.toHaveBeenCalledWith("closed");
    mounted.update([early, closed, makeCard("page-2"), makeCard("page-3")]);
    await act(async () => { await Promise.resolve(); });
    expect(read).toHaveBeenCalledWith("page-3");
  });
  it("reads only loaded sessions, shares details' cache, and never searches later messages", async () => {
    const read = vi.fn(async (id: string) => page(id === "cached" ? "Cached Dragonfruit" : "First line\nFresh Dragonfruit"));
    const cached = makeCard("cached", true);
    const closed = makeCard("closed", true);
    const loaded = makeCard("loaded");
    const mounted = mount(read, [cached, closed, loaded], "");
    await act(async () => { await firstPromptStoreFor(mounted.api as never).request("cached"); });
    read.mockClear();
    mounted.update([cached, closed, loaded], "dragonfruit");
    expect(mounted.current.status.read()).toEqual({ pending: 1, loaded: 1 });
    expect(mounted.shown()).toEqual(["cached"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read.mock.calls).toEqual([["loaded"]]);
    expect(mounted.shown()).toEqual(["cached", "loaded"]);
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 2 });
    expect(firstPromptStoreFor(mounted.api as never).read("loaded")).toMatchObject({ state: "ready", text: "First line\nFresh Dragonfruit" });
    mounted.update([cached, closed, loaded], "only in");
    expect(mounted.shown()).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("bounds concurrency and stops queued reads when search is cleared", async () => {
    const finish: Array<() => void> = [];
    const read = vi.fn(() => new Promise((resolve) => finish.push(() => resolve(page("Dragonfruit")))));
    const cards = Array.from({ length: 10 }, (_, index) => makeCard(`task-${index}`));
    const mounted = mount(read, cards);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(4);
    mounted.update([...cards, makeCard("extra")]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(read).toHaveBeenCalledTimes(4);
    mounted.update(cards, "");
    await act(async () => { finish.forEach((resolve) => resolve()); await vi.advanceTimersByTimeAsync(500); });
    expect(read).toHaveBeenCalledTimes(4);
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 0 });
    expect(mounted.current.messages.size).toBe(0);
  });

  it("treats a failed read as neither pending nor loaded; a new query reads again, and late results use the current query", async () => {
    let resolve!: (value: unknown) => void;
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const cards = [makeCard("loaded")];
    const mounted = mount(read, cards);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 0 });
    mounted.update(cards, "");
    mounted.update(cards, "dragonfruit");
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    mounted.update(cards, "different query");
    await act(async () => { resolve(page("Dragonfruit")); });
    expect(mounted.shown()).toEqual([]);
    mounted.update(cards, "dragonfruit");
    expect(mounted.shown()).toEqual(["loaded"]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads a provider subagent's own first message and skips one whose parent is closed", async () => {
    const load = vi.fn(async () => ({ error: null, rows: [{ type: "user_message", text: "Subagent Dragonfruit" }] }));
    setSubagentTimelineLoader(load);
    const parent = makeCard("loaded-parent");
    const closedParent = makeCard("closed-parent", true);
    const child = (id: string, parentId: string): TaskCard => ({ ...makeCard(id), subagent: { subtitle: null }, parent: { id: parentId, title: "Parent", missing: false, archived: false } });
    const mounted = mount(async () => page("Parent message"), [parent, closedParent, child("loaded-sub", parent.id), child("closed-sub", closedParent.id)]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(load.mock.calls).toEqual([[{ subagentId: "loaded-sub", parentAgentId: parent.id, direction: "after", limit: 8 }]]);
    expect(mounted.shown()).toEqual(["loaded-sub"]);
    expect(mounted.current.status.read()).toEqual({ pending: 0, loaded: 2 });
  });
});
