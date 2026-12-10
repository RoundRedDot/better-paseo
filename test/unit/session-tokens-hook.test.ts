import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { retainSessionTokens, readSessionTokens, sessionTokensWatcher, setSessionTokensLoader, setSessionTokensWatcher, useSessionTokens, type SessionTokensWatcher } from "../../client/tasks/data/session-tokens";
import type { SessionTokens } from "../../shared/tasks-rpc";
import "./helpers/quiet-renderer";

afterEach(() => {
  setSessionTokensLoader(null);
  setSessionTokensWatcher(null);
  vi.useRealTimers();
});

async function mount(agentId: string, active: boolean) {
  let current: SessionTokens | null = null;
  function Probe(props: { agentId: string; active: boolean }) {
    current = useSessionTokens(props.agentId, props.active);
    return null;
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Probe, { agentId, active }));
  });
  return {
    get current() { return current; },
    update: (next: { agentId: string; active: boolean }) => act(async () => renderer.update(React.createElement(Probe, next))),
    unmount: () => act(() => renderer.unmount()),
  };
}

const flush = () => act(async () => { for (let index = 0; index < 4; index += 1) await Promise.resolve(); });

describe("session tokens hook", () => {
  it("reads while active, again every 5 s, and stops when no longer active", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let total = 1_000;
    const loader = vi.fn(async () => ({ total, cached: 400 }));
    setSessionTokensLoader(loader);
    const hook = await mount("a", true);
    await flush();
    expect(hook.current).toEqual({ total: 1_000, cached: 400 });
    total = 2_000;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await flush();
    expect(hook.current).toEqual({ total: 2_000, cached: 400 });
    expect(loader).toHaveBeenCalledTimes(2);
    // Not running: no figure, no more reads.
    await hook.update({ agentId: "a", active: false });
    expect(hook.current).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(loader).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("shows the last figure at once when the card opens again, and none from a failed read", async () => {
    setSessionTokensLoader(async (agentId) => (agentId === "b" ? { total: 7, cached: 0 } : null));
    const first = await mount("b", true);
    await flush();
    first.unmount();
    setSessionTokensLoader(() => new Promise(() => {}));
    const again = await mount("b", true);
    expect(again.current).toEqual({ total: 7, cached: 0 });
    again.unmount();
    setSessionTokensLoader(async () => { throw new Error("older server"); });
    const failed = await mount("c", true);
    await flush();
    expect(failed.current).toBeNull();
    failed.unmount();
  });

  it("never shows the previous agent's figure on the first render after switching", async () => {
    setSessionTokensLoader(async (agentId) => (agentId === "switch-a" ? { total: 11, cached: 1 } : null));
    const seen: Array<SessionTokens | null> = [];
    function Probe(props: { agentId: string }) {
      seen.push(useSessionTokens(props.agentId, true));
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { agentId: "switch-a" })); });
    await flush();
    expect(seen.at(-1)).toEqual({ total: 11, cached: 1 });
    setSessionTokensLoader(() => new Promise(() => {}));
    seen.length = 0;
    await act(async () => renderer.update(React.createElement(Probe, { agentId: "switch-b" })));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((tokens) => tokens === null)).toBe(true);
    act(() => renderer.unmount());
  });

  it("polls once per agent and updates every card showing it together", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let total = 100;
    const loader = vi.fn(async () => ({ total, cached: 0 }));
    setSessionTokensLoader(loader);
    const current: Record<string, SessionTokens | null> = {};
    function Probe(props: { id: string }) {
      current[props.id] = useSessionTokens("shared", true);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(Probe, { id: "card" }), React.createElement(Probe, { id: "details" })));
    });
    await flush();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(current).toEqual({ card: { total: 100, cached: 0 }, details: { total: 100, cached: 0 } });
    total = 200;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await flush();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(current).toEqual({ card: { total: 200, cached: 0 }, details: { total: 200, cached: 0 } });
    act(() => renderer.unmount());
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(loader).toHaveBeenCalledTimes(2);
  });
});

/** A fake of the host's subscriptions: each open one by agent, driven by the test. */
function fakeWatcher() {
  const open: Array<{ agentId: string; send(tokens: SessionTokens | null): void; end(): void; released: boolean }> = [];
  const watcher: SessionTokensWatcher = vi.fn((agentId, onTokens, onEnd) => {
    const entry = { agentId, send: onTokens, end: onEnd, released: false };
    open.push(entry);
    return () => { entry.released = true; };
  });
  return { watcher, open, live: () => open.filter((entry) => !entry.released) };
}

describe("session tokens pushed by the server", () => {
  it("subscribes once per agent, shows each push on every card, never polls, and releases with the last card", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const loader = vi.fn(async () => ({ total: 1, cached: 0 }));
    setSessionTokensLoader(loader);
    const fake = fakeWatcher();
    setSessionTokensWatcher(fake.watcher);
    const current: Record<string, SessionTokens | null> = {};
    function Probe(props: { id: string }) {
      current[props.id] = useSessionTokens("push-a", true);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(Probe, { id: "card" }), React.createElement(Probe, { id: "details" })));
    });
    expect(fake.watcher).toHaveBeenCalledTimes(1);
    await act(async () => fake.open[0]!.send({ total: 50, cached: 5 }));
    expect(current).toEqual({ card: { total: 50, cached: 5 }, details: { total: 50, cached: 5 } });
    await act(async () => fake.open[0]!.send({ total: 80, cached: 5 }));
    expect(current.details).toEqual({ total: 80, cached: 5 });
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(loader).not.toHaveBeenCalled();
    act(() => renderer.unmount());
    expect(fake.live()).toEqual([]);
  });

  it("polls when the host refuses, and the next card tries the subscription again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const loader = vi.fn(async () => ({ total: 3, cached: 0 }));
    setSessionTokensLoader(loader);
    const fake = fakeWatcher();
    setSessionTokensWatcher(fake.watcher);
    const first = await mount("refused-a", true);
    await act(async () => fake.open[0]!.end());
    await flush();
    expect(first.current).toEqual({ total: 3, cached: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(loader).toHaveBeenCalledTimes(2);
    // A passing refusal (the plugin restarting) leaves later cards their pushes.
    const second = await mount("refused-b", true);
    expect(fake.watcher).toHaveBeenCalledTimes(2);
    await act(async () => fake.open[1]!.send({ total: 12, cached: 0 }));
    expect(second.current).toEqual({ total: 12, cached: 0 });
    expect(loader).toHaveBeenCalledTimes(2);
    first.unmount();
    second.unmount();
  });

  it("polls a card whose subscription ends after it was taken, and still subscribes for the next", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const loader = vi.fn(async () => ({ total: 9, cached: 0 }));
    setSessionTokensLoader(loader);
    const fake = fakeWatcher();
    setSessionTokensWatcher(fake.watcher);
    const first = await mount("ended-a", true);
    await act(async () => fake.open[0]!.send({ total: 4, cached: 0 }));
    await act(async () => fake.open[0]!.end());
    await flush();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(first.current).toEqual({ total: 9, cached: 0 });
    // A push from the ended subscription is not taken.
    await act(async () => fake.open[0]!.send({ total: 1, cached: 0 }));
    expect(first.current).toEqual({ total: 9, cached: 0 });
    const second = await mount("ended-b", true);
    expect(fake.watcher).toHaveBeenCalledTimes(2);
    first.unmount();
    second.unmount();
  });

  it("ignores a late push after the card closed, and the closed subscription's after it opened again", async () => {
    const fake = fakeWatcher();
    setSessionTokensWatcher(fake.watcher);
    const release = retainSessionTokens("late-a");
    release();
    expect(fake.live()).toEqual([]);
    fake.open[0]!.send({ total: 7, cached: 0 });
    expect(readSessionTokens("late-a")).toBeNull();
    const again = retainSessionTokens("late-a");
    fake.open[0]!.send({ total: 8, cached: 0 });
    expect(readSessionTokens("late-a")).toBeNull();
    fake.open[1]!.send({ total: 9, cached: 0 });
    expect(readSessionTokens("late-a")).toEqual({ total: 9, cached: 0 });
    again();
  });

  it("polls when subscribing throws or ends before it returns", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const loader = vi.fn(async (agentId: string) => ({ total: agentId === "throw-a" ? 1 : 2, cached: 0 }));
    setSessionTokensLoader(loader);
    setSessionTokensWatcher(() => { throw new Error("no subscriptions"); });
    const thrown = await mount("throw-a", true);
    await flush();
    expect(thrown.current).toEqual({ total: 1, cached: 0 });
    thrown.unmount();
    const released = vi.fn();
    setSessionTokensWatcher((_agentId, _onTokens, onEnd) => { onEnd(); return released; });
    const early = await mount("early-b", true);
    await flush();
    expect(early.current).toEqual({ total: 2, cached: 0 });
    expect(released).toHaveBeenCalledTimes(1);
    early.unmount();
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("releases the open subscriptions when the board's data stops", () => {
    const fake = fakeWatcher();
    setSessionTokensWatcher(fake.watcher);
    const release = retainSessionTokens("stop-a");
    expect(fake.live()).toHaveLength(1);
    setSessionTokensLoader(null);
    setSessionTokensWatcher(null);
    expect(fake.live()).toEqual([]);
    release();
  });

  it("subscribes again for a card still open when the board's data starts over", () => {
    const before = fakeWatcher();
    setSessionTokensWatcher(before.watcher);
    const old = retainSessionTokens("restart-a");
    setSessionTokensLoader(null);
    setSessionTokensWatcher(null);
    const after = fakeWatcher();
    setSessionTokensLoader(async () => null);
    setSessionTokensWatcher(after.watcher);
    // The card that stayed open, and one that opens now, share the new subscription.
    expect(after.live()).toHaveLength(1);
    const again = retainSessionTokens("restart-a");
    expect(after.watcher).toHaveBeenCalledTimes(1);
    after.open[0]!.send({ total: 21, cached: 0 });
    expect(readSessionTokens("restart-a")).toEqual({ total: 21, cached: 0 });
    old();
    expect(after.live()).toHaveLength(1);
    again();
    expect(after.live()).toEqual([]);
    expect(before.live()).toEqual([]);
  });
});

describe("session tokens watcher over the host's subscribe", () => {
  type Options = { onClosed?: (closed: { error?: Error }) => void };
  function host() {
    let options: Options = {};
    let onEvent: (event: unknown) => void = () => {};
    let settle!: { resolve(): void; reject(error: Error): void };
    const handle = Object.assign(vi.fn(), {
      ready: new Promise<void>((resolve, reject) => { settle = { resolve, reject }; }),
      release: vi.fn(async () => {}),
    });
    const subscribe = vi.fn((_contract: unknown, _input: unknown, next: (event: unknown) => void, given: Options) => {
      onEvent = next;
      options = given;
      return handle;
    });
    return { client: { subscribe } as never, subscribe, handle, settle, close: (error?: Error) => options.onClosed?.(error ? { error } : {}), event: (event: unknown) => onEvent(event) };
  }

  it("tries the subscription again for the next card after the host refused one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setSessionTokensLoader(async () => ({ total: 1, cached: 0 }));
    let calls = 0;
    const events: Array<(event: unknown) => void> = [];
    const subscribe = vi.fn((_contract: unknown, _input: unknown, onEvent: (event: unknown) => void) => {
      calls += 1;
      events.push(onEvent);
      // The first is refused (the plugin restarting); the next is taken.
      const ready = calls === 1 ? Promise.reject(new Error("plugin stopped")) : Promise.resolve();
      ready.catch(() => {});
      return Object.assign(vi.fn(), { ready, release: vi.fn(async () => {}) });
    });
    setSessionTokensWatcher(sessionTokensWatcher({ subscribe } as never));
    const first = await mount("retry-a", true);
    await flush();
    expect(first.current).toEqual({ total: 1, cached: 0 });
    const second = await mount("retry-b", true);
    await flush();
    expect(subscribe).toHaveBeenCalledTimes(2);
    await act(async () => events[1]!({ tokens: { total: 33, cached: 3 } }));
    expect(second.current).toEqual({ total: 33, cached: 3 });
    first.unmount();
    second.unmount();
  });

  it("is null on a host without subscriptions", () => {
    expect(sessionTokensWatcher({})).toBeNull();
  });

  it("hands on each event's tokens and releases the handle", async () => {
    const fake = host();
    const seen: Array<SessionTokens | null> = [];
    const release = sessionTokensWatcher(fake.client)!("a", (tokens) => seen.push(tokens), () => {});
    expect(fake.subscribe.mock.calls[0]![0]).toMatchObject({ name: "tasks.session-tokens.watch" });
    expect(fake.subscribe.mock.calls[0]![1]).toEqual({ agentId: "a" });
    fake.event({ tokens: { total: 2, cached: 1 } });
    fake.event({ tokens: null });
    expect(seen).toEqual([{ total: 2, cached: 1 }, null]);
    release();
    expect(fake.handle).toHaveBeenCalledTimes(1);
  });

  it("reports a refusal or a close once, and nothing after the release", async () => {
    const rejected = host();
    const onRejected = vi.fn();
    sessionTokensWatcher(rejected.client)!("a", () => {}, onRejected);
    rejected.close(new Error("Update the host"));
    rejected.settle.reject(new Error("Update the host"));
    await flush();
    expect(onRejected).toHaveBeenCalledTimes(1);

    const ended = host();
    const onEnded = vi.fn();
    sessionTokensWatcher(ended.client)!("a", () => {}, onEnded);
    ended.settle.resolve();
    await flush();
    expect(onEnded).not.toHaveBeenCalled();
    ended.close(new Error("plugin stopped"));
    expect(onEnded).toHaveBeenCalledTimes(1);

    const released = host();
    const onReleased = vi.fn();
    const release = sessionTokensWatcher(released.client)!("a", () => {}, onReleased);
    release();
    released.settle.reject(new Error("released"));
    await flush();
    expect(onReleased).not.toHaveBeenCalled();
  });
});
