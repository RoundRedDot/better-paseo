/**
 * Opening a card in the details reads its three messages at once, including
 * a closed agent. Search still leaves closed agents alone.
 */
import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: () => null,
  TextInput: () => null,
  ScrollView: () => null,
  copyText: vi.fn(),
  useToast: () => ({ show() {}, error() {} }),
}));

import { useDetailReads } from "../../client/tasks/board/details-sidebar";
import type { BoardController } from "../../client/tasks/board/use-board";
import type { TaskCard } from "../../client/tasks/model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PAGE = {
  error: null,
  entries: [
    { timestamp: "2026-10-25T08:13:00Z", seqStart: 1, seqEnd: 1, item: { type: "user_message", text: "First prompt" } },
    { timestamp: "2026-10-25T09:00:00Z", seqStart: 2, seqEnd: 2, item: { type: "user_message", text: "Last sent" } },
    { timestamp: "2026-10-25T09:01:00Z", seqStart: 3, seqEnd: 3, item: { type: "assistant_message", text: "Last reply" } },
  ],
  hasNewer: false,
  hasOlder: false,
  epoch: "history",
  endCursor: { epoch: "history", seq: 3 },
  window: { nextSeq: 4 },
};

function timeline() {
  const refetch = vi.fn(async (_options: { direction?: string }) => PAGE);
  const api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => Object.assign(() => {}, { ready: Promise.resolve() }) } }) } };
  return { refetch, api };
}

function card(id: string, closed: boolean): TaskCard {
  return {
    id,
    closed,
    lane: closed ? "archived" : "done",
    status: closed ? "archived" : "done",
    timing: {
      createdAt: "2026-10-25T08:00:00Z",
      updatedAt: "2026-10-25T09:01:00Z",
      turnStartedAt: null,
      attentionAt: null,
      lastUserMessageAt: "2026-10-25T09:00:00Z",
      lastTurnMs: 60_000,
      lastTurnEndedAt: "2026-10-25T09:01:00Z",
    },
  } as TaskCard;
}

describe("detail timeline reads", () => {
  it("keeps cached empty messages visible on repeated parent and child visits while refreshing", async () => {
    let hold = false;
    type Page = Omit<typeof PAGE, "error"> & { error: string | null };
    const pending: ((value: Page) => void)[] = [];
    const empty = { ...PAGE, entries: [] };
    const refetch = vi.fn(() => hold ? new Promise<Page>((resolve) => pending.push(resolve)) : Promise.resolve(empty));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => Object.assign(() => {}, { ready: Promise.resolve() }) } }) } };
    const board = { paseo: api, visible: true } as unknown as BoardController;
    const seen: Record<string, string[][]> = {};
    function Probe(props: { card: TaskCard }) {
      const reads = useDetailReads(board, props.card);
      (seen[props.card.id] ??= []).push([reads.firstPrompt!.prompt.state, reads.humanMessage!.prompt.state, reads.lastMessage!.prompt.state]);
      return null;
    }
    const parent = card("cache-parent", false);
    const child = card("cache-child", false);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe card={parent} />); });
    await act(async () => renderer.update(<Probe card={child} />));
    expect(seen[parent.id]!.at(-1)).toEqual(["none", "none", "none"]);
    expect(seen[child.id]!.at(-1)).toEqual(["none", "none", "none"]);
    hold = true;
    seen[parent.id] = [];
    await act(async () => renderer.update(<Probe card={parent} />));
    expect(seen[parent.id]!.every((states) => states.every((state) => state === "none"))).toBe(true);
    expect(pending).toHaveLength(4);
    await act(async () => { for (const resolve of pending.splice(0)) resolve(PAGE); });
    expect(seen[parent.id]!.at(-1)).toEqual(["ready", "ready", "ready"]);
    seen[child.id] = [];
    await act(async () => renderer.update(<Probe card={child} />));
    expect(seen[child.id]!.every((states) => states.every((state) => state === "none"))).toBe(true);
    await act(async () => { for (const resolve of pending.splice(0)) resolve({ ...empty, error: "offline" }); });
    expect(seen[child.id]!.at(-1)).toEqual(["error", "error", "error"]);
    await act(async () => renderer.update(<Probe card={parent} />));
    await act(async () => renderer.update(<Probe card={child} />));
    expect(seen[child.id]!.at(-1)).toEqual(["loading", "loading", "loading"]);
    await act(async () => { for (const resolve of pending.splice(0)) resolve(PAGE); });
    expect(seen[child.id]!.at(-1)).toEqual(["ready", "ready", "ready"]);
    act(() => renderer.unmount());
  });
  it("loads the first prompt, last sent message and last reply when a closed card opens", async () => {
    const { refetch, api } = timeline();
    const board = { paseo: api, visible: true } as unknown as BoardController;
    let reads: ReturnType<typeof useDetailReads> | null = null;
    function Probe(props: { card: TaskCard | undefined }) {
      reads = useDetailReads(board, props.card);
      return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe card={undefined} />); });
    expect(refetch).not.toHaveBeenCalled();

    await act(async () => { renderer.update(<Probe card={card("closed-1", true)} />); });
    expect(refetch.mock.calls.map(([options]) => options.direction)).toEqual(["tail", "tail", "tail", "after", "tail"]);
    expect(reads!.firstPrompt?.prompt).toEqual({ state: "ready", text: "First prompt", timestamp: "2026-10-25T08:13:00Z" });
    expect(reads!.humanMessage?.prompt).toEqual({ state: "ready", text: "Last sent", timestamp: "2026-10-25T09:00:00Z", position: { epoch: "history", seq: 2 } });
    expect(reads!.lastMessage?.prompt).toEqual({ state: "ready", text: "Last reply", timestamp: "2026-10-25T09:01:00Z", position: { epoch: "history", seq: 3 } });

    await act(async () => { renderer.update(<Probe card={undefined} />); });
    expect(refetch).toHaveBeenCalledTimes(5);
    act(() => renderer.unmount());
  });

  it("retries a failed initial subscription in place and observes later rewinds", async () => {
    let emit!: (update: unknown) => void;
    const release = vi.fn();
    const subscribe = vi.fn((callback: typeof emit) => {
      emit = callback;
      return Object.assign(release, { ready: Promise.resolve() });
    }).mockImplementationOnce(() => Object.assign(vi.fn(), { ready: Promise.reject(new Error("offline")) }));
    let entries = PAGE.entries;
    const refetch = async () => ({ ...PAGE, entries });
    const board = { visible: true, paseo: { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } } as unknown as BoardController;
    const task = card("retry-open", false);
    let reads!: ReturnType<typeof useDetailReads>;
    function Probe() { reads = useDetailReads(board, task); return null; }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe />); });
    expect(reads.firstPrompt!.prompt.state).toBe("error");
    expect(subscribe).toHaveBeenCalledOnce();
    // The second turn was rewound during the outage. Tail reads had succeeded before it.
    entries = [PAGE.entries[0]!];
    await act(async () => { reads.firstPrompt!.load(); });
    expect(reads.firstPrompt!.prompt).toMatchObject({ text: "First prompt" });
    expect(reads.lastMessage!.prompt.state).toBe("none");
    expect(reads.humanMessage!.prompt.state).toBe("first");
    expect(subscribe).toHaveBeenCalledTimes(2);
    entries = [];
    await act(async () => emit({ event: { type: "rewind", epoch: "history", retireFromSeq: 1, seq: 4 } }));
    expect(reads.firstPrompt!.prompt.state).toBe("none");
    act(() => renderer.unmount());
    expect(release).toHaveBeenCalledOnce();
  });

  it("attaches the details watch before reading history and shares its readiness with the head read", async () => {
    let ready!: () => void;
    const barrier = new Promise<void>((resolve) => { ready = resolve; });
    const subscribe = vi.fn(() => Object.assign(() => {}, { ready: barrier }));
    const refetch = vi.fn(async (_options: { direction: string }) => PAGE);
    const board = { visible: true, paseo: { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } } as unknown as BoardController;
    const task = card("observe-first", false);
    function Probe() { useDetailReads(board, task); return null; }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe />); });
    expect(subscribe.mock.invocationCallOrder[0]).toBeLessThan(refetch.mock.invocationCallOrder[0]!);
    const heads = () => refetch.mock.calls.filter(([options]) => options.direction === "after");
    expect(heads()).toHaveLength(0);
    await act(async () => ready());
    expect(heads()).toHaveLength(1);
    expect(subscribe).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
  });

  it("updates an idle task from its existing Todo subscription when history rewinds without another turn", async () => {
    let notify!: (update: unknown) => void;
    const subscribe = vi.fn((listener: typeof notify) => {
      notify = listener;
      return Object.assign(() => {}, { ready: Promise.resolve() });
    });
    let rows = PAGE.entries;
    const refetch = vi.fn(async (_input: { direction: string }) => ({ ...PAGE, entries: rows }));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } };
    const board = { paseo: api, visible: true } as unknown as BoardController;
    const task = card("idle", false);
    let reads!: ReturnType<typeof useDetailReads>;
    function Probe() { reads = useDetailReads(board, task); return null; }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe />); });
    expect(reads.lastMessage?.prompt).toMatchObject({ text: "Last reply" });
    const headReads = () => refetch.mock.calls.filter(([input]) => input.direction === "after").length;
    rows = rows.slice(0, 1);
    await act(async () => notify({ agentId: task.id, event: { type: "rewind", epoch: "history", retireFromSeq: 2, seq: 4 } }));
    expect(reads.lastMessage?.prompt).toMatchObject({ state: "none" });
    expect(reads.humanMessage?.prompt).toEqual({ state: "first" });
    expect(reads.firstPrompt?.prompt).toMatchObject({ text: "First prompt" });
    expect(headReads()).toBe(1);
    rows = [];
    await act(async () => notify({ agentId: task.id, event: { type: "rewind", epoch: "history", retireFromSeq: 1, seq: 5 } }));
    expect(reads.firstPrompt?.prompt).toEqual({ state: "none" });
    expect(reads.humanMessage?.prompt).toEqual({ state: "none" });
    const sent = { ...PAGE.entries[0]!, seqStart: 6, seqEnd: 6, item: { type: "user_message", text: "Replacement prompt" } };
    rows = [sent];
    await act(async () => notify({ agentId: task.id, epoch: "history", seq: 6, event: { type: "timeline", item: sent.item } }));
    expect(reads.firstPrompt?.prompt).toMatchObject({ text: "Replacement prompt" });
    expect(headReads()).toBe(2);
    expect(subscribe).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
  });

  it("keeps a new first prompt when both head reads around a rewind finish late", async () => {
    let notify!: (update: unknown) => void;
    const subscribe = (listener: typeof notify) => {
      notify = listener;
      return Object.assign(() => {}, { ready: Promise.resolve() });
    };
    const delayed: ((page: typeof PAGE) => void)[] = [];
    const sent = { ...PAGE.entries[0]!, seqStart: 5, seqEnd: 5, item: { type: "user_message", text: "New question" } };
    const refetch = async ({ direction }: { direction: string }) => {
      if (direction === "after" && delayed.length < 2) return new Promise<typeof PAGE>((resolve) => delayed.push(resolve));
      return { ...PAGE, entries: [sent] };
    };
    const board = { visible: true, paseo: { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } } as unknown as BoardController;
    const task = card("pending", false);
    let reads!: ReturnType<typeof useDetailReads>;
    function Probe() { reads = useDetailReads(board, task); return null; }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe />); });
    await act(async () => notify({ agentId: task.id, event: { type: "rewind", epoch: "history", retireFromSeq: 1, seq: 4 } }));
    expect(delayed).toHaveLength(2);
    await act(async () => notify({ agentId: task.id, epoch: "history", seq: 5, event: { type: "timeline", item: sent.item } }));
    await act(async () => { delayed[1]!({ ...PAGE, entries: [] }); delayed[0]!(PAGE); });
    expect(reads.firstPrompt?.prompt).toMatchObject({ text: "New question" });
    act(() => renderer.unmount());
  });

  it.each(["error", "none"])("revalidates both tails on reopen even when the previous head was %s", async (state) => {
    let reopened = false;
    const refetch = async ({ direction }: { direction: string }) => {
      if (reopened) return { ...PAGE, entries: [PAGE.entries[0]!] };
      if (direction !== "after") return PAGE;
      return { ...PAGE, entries: [], error: state === "error" ? "read failed" : null };
    };
    const subscribe = () => Object.assign(() => {}, { ready: Promise.resolve() });
    const board = { visible: true, paseo: { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } } as unknown as BoardController;
    const task = card("independent-tails", false);
    let reads!: ReturnType<typeof useDetailReads>;
    function Probe({ shown }: { shown: boolean }) { reads = useDetailReads(board, shown ? task : undefined); return null; }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe shown />); });
    expect(reads.firstPrompt?.prompt.state).toBe(state);
    expect(reads.humanMessage?.prompt).toMatchObject({ text: "Last sent" });
    expect(reads.lastMessage?.prompt).toMatchObject({ text: "Last reply" });
    await act(async () => renderer.update(<Probe shown={false} />));
    // Another client rewound while no one was watching and the card version stayed unchanged.
    reopened = true;
    await act(async () => renderer.update(<Probe shown />));
    expect(reads.firstPrompt?.prompt).toMatchObject({ text: "First prompt" });
    expect(reads.lastMessage?.prompt).toEqual({ state: "none" });
    expect(reads.humanMessage?.prompt).toEqual({ state: "first" });
    act(() => renderer.unmount());
  });

  it.each(["subscription_restored", "replacement", "reopen"])("refreshes a prompt retired during a gap (%s)", async (gap) => {
    let notify!: (update: unknown) => void;
    const subscribe = (listener: typeof notify) => {
      notify = listener;
      return Object.assign(() => {}, { ready: Promise.resolve() });
    };
    let rows = PAGE.entries;
    const refetch = vi.fn(async (_input: { direction: string }) => ({ ...PAGE, entries: rows }));
    const board = { visible: true, paseo: { agents: { ref: () => ({ timeline: { refetch, subscribe } }) } } } as unknown as BoardController;
    const task = card("missed", false);
    let reads!: ReturnType<typeof useDetailReads>;
    function Probe({ shown }: { shown: boolean }) { reads = useDetailReads(board, shown ? task : undefined); return null; }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe shown />); });
    expect(reads.firstPrompt?.prompt).toMatchObject({ text: "First prompt" });
    if (gap === "reopen") await act(async () => renderer.update(<Probe shown={false} />));
    rows = [{ ...PAGE.entries[0]!, seqStart: 5, seqEnd: 5, item: { type: "user_message", text: "Asked while offline" } }];
    if (gap === "reopen") await act(async () => renderer.update(<Probe shown />));
    else await act(async () => notify({ agentId: task.id, event: { type: gap } }));
    expect(reads.firstPrompt?.prompt).toMatchObject({ text: "Asked while offline" });
    expect(reads.humanMessage?.prompt).toEqual({ state: "first" });
    expect(reads.lastMessage?.prompt).toEqual({ state: "none" });
    expect(refetch.mock.calls.filter(([input]) => input.direction === "after")).toHaveLength(2);
    act(() => renderer.unmount());
  });

  it("re-reads the sent message when the reply moves to another epoch", async () => {
    let epoch = "history";
    const refetch = vi.fn(async () => ({ ...PAGE, epoch, endCursor: { epoch, seq: 3 } }));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => Object.assign(() => {}, { ready: Promise.resolve() }) } }) } };
    const board = { paseo: api, visible: true } as unknown as BoardController;
    let reads: ReturnType<typeof useDetailReads> | null = null;
    function Probe(props: { card: TaskCard }) { reads = useDetailReads(board, props.card); return null; }
    const first = card("epoch-change", false);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe card={first} />); });
    expect(reads!.humanMessage?.prompt).toMatchObject({ position: { epoch: "history", seq: 2 } });
    epoch = "new-history";
    const updated = { ...first, timing: { ...first.timing, updatedAt: "2026-10-25T09:02:00Z" } };
    await act(async () => { renderer.update(<Probe card={updated} />); });
    expect(reads!.humanMessage?.prompt).toMatchObject({ position: { epoch: "new-history", seq: 2 } });
    expect(reads!.lastMessage?.prompt).toMatchObject({ position: { epoch: "new-history", seq: 3 } });
    act(() => renderer.unmount());
  });

  it("draws a closed card's reads loading in one synchronous render, then their results", async () => {
    const { refetch, api } = timeline();
    const board = { paseo: api, visible: true } as unknown as BoardController;
    const seen: (string | undefined)[][] = [];
    function Probe(props: { card: TaskCard | undefined }) {
      const reads = useDetailReads(board, props.card);
      seen.push([reads.firstPrompt?.prompt.state, reads.humanMessage?.prompt.state, reads.lastMessage?.prompt.state]);
      return null;
    }
    let renderer!: ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(<Probe card={undefined} />); });
    seen.length = 0;
    // All three show loading immediately. The head request waits for the watch to be ready.
    act(() => renderer.update(<Probe card={card("closed-2", true)} />));
    expect(refetch.mock.calls.map(([options]) => options.direction)).toEqual(["tail", "tail"]);
    expect(seen).toEqual([["loading", "loading", "loading"]]);
    await act(async () => {});
    expect(seen.at(-1)).toEqual(["ready", "ready", "ready"]);
    act(() => renderer.unmount());
  });

  it("still loads an open card", async () => {
    const { refetch, api } = timeline();
    const board = { paseo: api, visible: true } as unknown as BoardController;
    function Probe() {
      useDetailReads(board, card("open-1", false));
      return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Probe />); });
    expect(refetch.mock.calls.map(([options]) => options.direction)).toEqual(["tail", "tail", "tail", "after", "tail"]);
    act(() => renderer.unmount());
  });
});
