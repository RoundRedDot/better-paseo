import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import { createFirstPromptStore, firstPromptMessage, useFirstPrompt, type FirstPrompt } from "../../client/tasks/data/first-prompt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Page = { error: string | null; entries: { timestamp?: string; item: { type: string; text?: string } }[]; hasNewer?: boolean; endCursor?: { epoch: string; seq: number }; reset?: boolean };

function fakeApi(pages: (Page | Error)[]) {
  const refetch = vi.fn(async () => {
    const next = pages.shift();
    if (!next) throw new Error("no page");
    if (next instanceof Error) throw next;
    return next;
  });
  return { refetch, api: { agents: { ref: () => ({ timeline: { refetch } }) } } };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("first prompt", () => {
  it("reads every page of one request through the handle it began with", async () => {
    // A routed board API answers `ref` by where the card is now: once the card leaves its host, a later ref goes elsewhere.
    const first = vi.fn(async () => ({ error: null, entries: [{ item: { type: "assistant_message", text: "hi" } }], hasNewer: true, endCursor: { epoch: "e", seq: 8 } }));
    const later = vi.fn(async () => ({ error: null, entries: [{ item: { type: "user_message", text: "Start here" } }], hasNewer: false }));
    let refs = 0;
    const timeline = { refetch: vi.fn(async (options: { cursor?: unknown }) => (options.cursor ? later() : first())) };
    const elsewhere = { refetch: vi.fn(async () => ({ error: null, entries: [{ item: { type: "user_message", text: "Another host's" } }], hasNewer: false })) };
    const api = { agents: { ref: () => (++refs === 1 ? { timeline } : { timeline: elsewhere }) } };
    const store = createFirstPromptStore(api as never);
    await store.request("moved");
    expect(store.read("moved")).toMatchObject({ state: "ready", text: "Start here" });
    expect(elsewhere.refetch).not.toHaveBeenCalled();
    expect(timeline.refetch).toHaveBeenCalledTimes(2);
  });
  it("marks a search-owned refresh of an empty prompt as loading", async () => {
    const held = heldApi();
    const store = createFirstPromptStore(held.api as never);
    const first = store.request("search-empty");
    await held.answer({ error: null, entries: [] });
    await first;
    const next = store.request("search-empty", () => true, {});
    expect(store.read("search-empty")).toEqual({ state: "loading" });
    await held.answer(prompt("Fresh prompt"));
    await next;
    expect(store.read("search-empty")).toMatchObject({ state: "ready", text: "Fresh prompt" });
  });
  it.each(["error", "none"] as const)("restores an existing details %s if a search read is interrupted", async (initial) => {
    let resolve!: (value: Page) => void;
    let calls = 0;
    const api = { agents: { ref: () => ({ timeline: { refetch: () => {
      calls++;
      if (calls === 1) return Promise.resolve({ error: initial === "error" ? "offline" : null, entries: [] });
      return new Promise<Page>((done) => { resolve = done; });
    } } }) } };
    const store = createFirstPromptStore(api as never);
    await store.request("shared");
    const owner = {};
    let active = true;
    const request = store.request("shared", () => active, owner);
    active = false;
    store.release(owner);
    resolve({ error: null, entries: [{ item: { type: "user_message", text: "late" } }] });
    await request;
    expect(store.read("shared").state).toBe(initial);
  });
  it("restores a shared empty result if an interrupted search read throws", async () => {
    let reject!: (error: Error) => void;
    let calls = 0;
    const api = { agents: { ref: () => ({ timeline: { refetch: () => ++calls === 1
      ? Promise.resolve({ error: null, entries: [] })
      : new Promise<Page>((_resolve, fail) => { reject = fail; }) } }) } };
    const store = createFirstPromptStore(api as never);
    await store.request("shared");
    let active = true;
    const request = store.request("shared", () => active, {});
    active = false;
    reject(new Error("offline"));
    await request;
    expect(store.read("shared")).toEqual({ state: "none" });
  });
  it("releases search-owned prompts, preserves retained ones and ignores late responses", async () => {
    let resolve!: (value: Page) => void;
    const api = { agents: { ref: () => ({ timeline: { refetch: () => new Promise<Page>((done) => { resolve = done; }) } }) } };
    const store = createFirstPromptStore(api as never);
    const owner = {};
    const late = store.request("late", () => true, owner);
    store.release(owner);
    resolve({ error: null, entries: [{ item: { type: "user_message", text: "late" } }] });
    await late;
    expect(store.read("late").state).toBe("idle");
    const kept = store.request("kept", () => true, owner);
    store.retain("kept");
    store.release(owner);
    resolve({ error: null, entries: [{ item: { type: "user_message", text: "shared" } }] });
    await kept;
    expect(store.read("kept")).toMatchObject({ state: "ready", text: "shared" });
  });
  it("continues an in-flight search read adopted by details after search ends", async () => {
    let resolve!: (value: Page) => void;
    const api = { agents: { ref: () => ({ timeline: { refetch: () => new Promise<Page>((done) => { resolve = done; }) } }) } };
    const store = createFirstPromptStore(api as never);
    const owner = {};
    let active = true;
    const request = store.request("shared", () => active, owner);
    store.retain("shared");
    active = false;
    store.release(owner);
    resolve({ error: null, entries: [{ item: { type: "user_message", text: "details prompt" } }] });
    await request;
    expect(store.read("shared")).toMatchObject({ state: "ready", text: "details prompt" });
  });
  it("ignores tool data before the first user message", async () => {
    const { api } = fakeApi([{ error: null, entries: [
      { item: { type: "tool_call", text: "tool-only keyword" } },
      { item: { type: "user_message", text: "user prompt" } },
    ] }]);
    const store = createFirstPromptStore(api as never);
    await store.request("a");
    expect(store.read("a")).toMatchObject({ state: "ready", text: "user prompt" });
  });
  it.each([
    "Working directory does not exist: /repo/.worktrees/removed: ENOENT: no such file or directory",
    "Agent old-agent references unavailable provider 'cursor'",
  ])("recognizes unavailable session prerequisites from returned and thrown errors: %s", async (message) => {
    for (const failure of [new Error(message), { error: message, entries: [] }]) {
      const { api } = fakeApi([failure, { error: null, entries: [{ item: { type: "user_message", text: "Restored prompt" } }] }]);
      const store = createFirstPromptStore(api as never);
      await store.request("a");
      expect(store.read("a")).toEqual({ state: "error", unavailable: true });
      await store.request("a");
      expect(store.read("a")).toMatchObject({ state: "ready", text: "Restored prompt" });
    }
  });

  it.each(["offline", "Request timed out", "Permission denied", "Unknown provider error"])("keeps transient and unknown failures retryable: %s", async (message) => {
    const { api } = fakeApi([{ error: message, entries: [] }]);
    const store = createFirstPromptStore(api as never);
    await store.request("a");
    expect(store.read("a")).toEqual({ state: "error" });
  });

  it("pages past harness rows, preserving the first user's complete message", async () => {
    const { api, refetch } = fakeApi([
      { error: null, entries: Array.from({ length: 8 }, () => ({ item: { type: "tool_call" } })), hasNewer: true, endCursor: { epoch: "history", seq: 8 } },
      { error: null, entries: [{ item: { type: "user_message", text: "First line\nSearch the entire first message" } }, { item: { type: "user_message", text: "Later" } }] },
    ]);
    const store = createFirstPromptStore(api as never);
    await store.request("a");
    expect(store.read("a")).toMatchObject({ state: "ready", text: "First line\nSearch the entire first message" });
    expect(refetch).toHaveBeenLastCalledWith({ direction: "after", projection: "projected", limit: 8, cursor: { epoch: "history", seq: 8 } });
  });

  it("does not read another page after search ends or the agent closes", async () => {
    let allowed = true;
    const refetch = vi.fn(async () => {
      allowed = false;
      return { error: null, entries: [], hasNewer: true, endCursor: { epoch: "history", seq: 8 } };
    });
    const store = createFirstPromptStore({ agents: { ref: () => ({ timeline: { refetch } }) } } as never);
    await store.request("a", () => allowed);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(store.read("a")).toEqual({ state: "error" });
  });

  it("reports a reset or non-advancing cursor rather than searching an incomplete head", async () => {
    for (const reset of [true, false]) {
      const cursor = { epoch: "history", seq: 8 };
      const { api, refetch } = fakeApi([
        { error: null, entries: [], hasNewer: true, endCursor: cursor },
        { error: null, entries: [], hasNewer: true, endCursor: cursor, reset },
      ]);
      const store = createFirstPromptStore(api as never);
      await store.request("a");
      expect(store.read("a")).toEqual({ state: "error" });
      expect(refetch).toHaveBeenCalledTimes(2);
    }
  });

  it("takes the first user message from the timeline's head", () => {
    expect(firstPromptMessage([
      { item: { type: "assistant_message", text: "hi" } },
      { timestamp: "2026-10-25T08:13:00Z", item: { type: "user_message", text: "  Fix the board\nand the sidebar  " } },
      { timestamp: "2026-10-25T09:00:00Z", item: { type: "user_message", text: "later" } },
    ])).toEqual({ state: "ready", text: "Fix the board\nand the sidebar", timestamp: "2026-10-25T08:13:00Z" });
    expect(firstPromptMessage([{ item: { type: "tool_call" } }])).toBeNull();
    expect(firstPromptMessage([{ item: { type: "user_message", text: "  " } }])).toBeNull();
    expect(firstPromptMessage([{ item: { type: "user_message", text: "No timestamp" } }])).toEqual({ state: "ready", text: "No timestamp" });
  });

  it("reads the head once, keeps a found prompt, and asks again after a miss or a failure", async () => {
    const { api, refetch } = fakeApi([
      new Error("offline"),
      { error: null, entries: [] },
      { error: null, entries: [{ timestamp: "2026-10-25T08:13:00Z", item: { type: "user_message", text: "Ship it" } }] },
    ]);
    const store = createFirstPromptStore(api as never);
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.read("a")).toEqual({ state: "idle" });

    store.request("a");
    store.request("a");
    expect(store.read("a")).toEqual({ state: "loading" });
    await flush();
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenLastCalledWith({ direction: "after", projection: "projected", limit: 8 });
    expect(store.read("a")).toEqual({ state: "error" });

    store.request("a");
    await flush();
    expect(store.read("a")).toEqual({ state: "none" });

    store.request("a");
    await flush();
    expect(store.read("a")).toEqual({ state: "ready", text: "Ship it", timestamp: "2026-10-25T08:13:00Z" });
    store.request("a");
    expect(refetch).toHaveBeenCalledTimes(3);
    expect(listener).toHaveBeenCalled();
  });
});

/** A timeline whose reads wait until the test answers them, in order. */
function heldApi() {
  const answers: ((page: Page | Error) => void)[] = [];
  const refetch = vi.fn(() => new Promise<Page>((resolve, reject) => {
    answers.push((page) => (page instanceof Error ? reject(page) : resolve(page)));
  }));
  const answer = async (page: Page | Error) => {
    answers.shift()!(page);
    await flush();
  };
  return { refetch, answer, api: { agents: { ref: () => ({ timeline: { refetch } }) } } };
}

const prompt = (text: string): Page => ({ error: null, entries: [{ item: { type: "user_message", text } }] });

describe("first prompt, what a request shows at once", () => {
  type Held = ReturnType<typeof heldApi>;
  const states: [string, (store: ReturnType<typeof createFirstPromptStore>, held: Held) => Promise<unknown>][] = [
    ["missing", async () => {}],
    ["loading", async (store) => { void store.request("a"); }],
    ["ready", async (store, held) => { void store.request("a"); await held.answer(prompt("Ship it")); }],
    ["none", async (store, held) => { void store.request("a"); await held.answer({ error: null, entries: [] }); }],
    ["error", async (store, held) => { void store.request("a"); await held.answer({ error: "offline", entries: [] }); }],
    ["unavailable", async (store, held) => { void store.request("a"); await held.answer(new Error("Agent a references unavailable provider 'x'")); }],
    ["released by its search", async (store) => { const owner = {}; void store.request("a", () => true, owner); store.release(owner); }],
  ];

  it.each(states)("%s: the same object read returns after the request, and nothing changes before it", async (_name, reach) => {
    const held = heldApi();
    const store = createFirstPromptStore(held.api as never);
    await reach(store, held);
    const listener = vi.fn();
    store.subscribe(listener);
    const read = store.read("a");
    const revision = store.version();
    const calls = held.refetch.mock.calls.length;
    const shown = store.readRequested("a");
    expect(store.read("a")).toBe(read);
    expect(store.version()).toBe(revision);
    expect(held.refetch).toHaveBeenCalledTimes(calls);
    expect(listener).not.toHaveBeenCalled();
    void store.request("a");
    expect(store.read("a")).toBe(shown);
  });

  it("shows what is held while an interrupted search read is still finishing", async () => {
    const held = heldApi();
    const store = createFirstPromptStore(held.api as never);
    let active = true;
    const search = store.request("a", () => active, {});
    active = false;
    const seen: { shown: FirstPrompt; after: FirstPrompt }[] = [];
    store.subscribe(() => {
      // The interrupted read put the prompt back; its request has not finished yet.
      const shown = store.readRequested("a");
      void store.request("a");
      seen.push({ shown, after: store.read("a") });
    });
    held.answer(prompt("late"));
    await search;
    expect(seen).toHaveLength(1);
    expect(seen[0]!.shown).toEqual({ state: "idle" });
    expect(seen[0]!.after).toBe(seen[0]!.shown);
    expect(held.refetch).toHaveBeenCalledTimes(1);
  });

  it("extracts validated structured user_message images including image-only prompts", () => {
    const valid = {
      id: "upload_01234567-0123-4123-8123-0123456789ab",
      fileName: "shot.png",
      mimeType: "image/png",
      size: 128,
      path: "/home/alice/.paseo/uploads/upload_01234567-0123-4123-8123-0123456789ab/shot.png",
    };
    const invalid = {
      id: "upload_01234567-0123-4123-8123-0123456789ab",
      fileName: "other.png",
      mimeType: "image/png",
      size: 128,
      path: "/home/alice/.paseo/uploads/upload_01234567-0123-4123-8123-0123456789ab/shot.png",
    };
    expect(firstPromptMessage([{
      timestamp: "2026-12-18T16:00:00Z",
      item: { type: "user_message", text: "报错了", images: [valid, invalid, valid] },
    }])).toEqual({
      state: "ready",
      text: "报错了",
      images: [{ name: "shot.png", path: valid.path, mime: "image/png", size: 128 }],
      timestamp: "2026-12-18T16:00:00Z",
    });
    expect(firstPromptMessage([{
      timestamp: "2026-12-18T16:01:00Z",
      item: { type: "user_message", text: "   ", images: [valid] },
    }])).toEqual({
      state: "ready",
      text: "",
      images: [{ name: "shot.png", path: valid.path, mime: "image/png", size: 128 }],
      timestamp: "2026-12-18T16:01:00Z",
    });
    expect(firstPromptMessage([{
      item: { type: "user_message", text: "   ", images: [invalid] },
    }])).toBeNull();
  });
});


describe("useFirstPrompt", () => {
  function mount(api: unknown, auto: boolean) {
    const seen: FirstPrompt[] = [];
    let load = () => {};
    function Probe() {
      const read = useFirstPrompt(api as never, "a", auto);
      seen.push(read.prompt);
      load = read.load;
      return null;
    }
    let renderer!: ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe)); });
    return { seen, load: () => load(), renderer };
  }

  it("waits for load() when not auto", async () => {
    const held = heldApi();
    const { seen, load, renderer } = mount(held.api, false);
    expect(seen.map((read) => read.state)).toEqual(["idle"]);
    expect(held.refetch).not.toHaveBeenCalled();
    act(() => { load(); });
    expect(seen.at(-1)!.state).toBe("loading");
    await act(async () => held.answer(prompt("Ship it")));
    expect(seen.at(-1)).toMatchObject({ state: "ready", text: "Ship it" });
    act(() => renderer.unmount());
  });

  it("draws a fresh auto read loading from its first render, then its result", async () => {
    const held = heldApi();
    const { seen, renderer } = mount(held.api, true);
    expect(seen.map((read) => read.state)).toEqual(["loading"]);
    expect(held.refetch).toHaveBeenCalledTimes(1);
    await act(async () => held.answer(prompt("Ship it")));
    expect(seen.map((read) => read.state)).toEqual(["loading", "ready"]);
    act(() => renderer.unmount());
  });

  it("shows a found prompt without reading again", async () => {
    const held = heldApi();
    const first = mount(held.api, true);
    await act(async () => held.answer(prompt("Ship it")));
    act(() => first.renderer.unmount());
    const { seen, renderer } = mount(held.api, true);
    expect(seen.map((read) => read.state)).toEqual(["ready"]);
    expect(held.refetch).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });

  it.each([
    ["none", { error: null, entries: [] } as Page],
    ["error", { error: "offline", entries: [] } as Page],
  ])("asks again after %s on the next open, and keeps a repeated miss on screen", async (state, miss) => {
    const held = heldApi();
    const first = mount(held.api, true);
    await act(async () => held.answer(miss));
    expect(first.seen.at(-1)!.state).toBe(state);
    act(() => first.renderer.unmount());
    const { seen, renderer } = mount(held.api, true);
    expect(seen.map((read) => read.state)).toEqual([state === "none" ? "none" : "loading"]);
    expect(held.refetch).toHaveBeenCalledTimes(2);
    // The answer replaces the loading state: the request already ran, so nothing projects it any more.
    await act(async () => held.answer(miss));
    expect(seen.at(-1)!.state).toBe(state);
    act(() => renderer.unmount());
  });
});
