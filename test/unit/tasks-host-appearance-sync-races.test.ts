import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

// The app's foreground state, as React Native's `AppState` reports it.
const appState = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    currentState: "active",
    addEventListener(_type: "change", listener: (state: string) => void) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    emit(state: string) {
      for (const listener of [...listeners]) listener(state);
    },
    count: () => listeners.size,
  };
});
vi.mock("react-native", async () => ({ ...(await import("./helpers/rn-mock")), AppState: appState }));

import { hostAppearancesRpc, publishHostAppearancesRpc, type HostAppearanceEntry } from "../../shared/host-appearance-rpc";

type Badges = typeof import("../../client/tasks/board/host-badges");
type Sync = typeof import("../../client/tasks/board/host-appearance-sync");

/**
 * One copy of the plugin: Paseo evaluates the bundle once per host, so each
 * copy has its own modules (and here its own React), sharing only `globalThis`.
 */
async function pluginCopy() {
  vi.resetModules();
  const React = (await import("react")).default;
  const TestRenderer = (await import("react-test-renderer")).default;
  const { act } = await import("react-test-renderer");
  const badges: Badges = await import("../../client/tasks/board/host-badges");
  const sync: Sync = await import("../../client/tasks/board/host-appearance-sync");
  let seen: ReadonlyMap<string, unknown> = new Map();
  /** A board showing host badges in this copy; returns its cleanup. */
  const showBoard = async () => {
    function Probe() {
      seen = badges.useHostBadges(true);
      return null;
    }
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });
    await act(async () => {
      await flush();
    });
    return () => act(() => renderer.unmount());
  };
  return { badges, sync, act, showBoard, seen: () => seen };
}

const entry = (serverId: string, appearance: unknown) => ({ serverId, label: serverId, connections: [], appearance });
const list = (...entries: unknown[]) => JSON.stringify(entries);
const DEVICE = "phone-device-0001";

/** A host's plugin server with calls that can be held: each held call waits for its release. */
function fakeHost(shared: HostAppearanceEntry[] = []) {
  const published: HostAppearanceEntry[][] = [];
  let store = shared;
  const holds: Partial<Record<string, Array<() => void>>> = {};
  let holding: Partial<Record<string, boolean>> = {};
  const rpc = vi.fn(async (def: { name: string }, input: unknown) => {
    // The answer is what the server holds when the call reaches it.
    let answer: HostAppearanceEntry[];
    if (def.name === publishHostAppearancesRpc.name) {
      const sent = (input as { entries: HostAppearanceEntry[] }).entries;
      published.push(sent);
      store = sent;
      answer = store;
    } else if (def.name === hostAppearancesRpc.name) {
      answer = store;
    } else {
      throw new Error(`unexpected rpc ${def.name}`);
    }
    if (holding[def.name]) await new Promise<void>((resolve) => (holds[def.name] ??= []).push(resolve));
    return { entries: answer };
  });
  return {
    client: { rpc } as never,
    rpc,
    published,
    hold(name: string, on = true) {
      holding = { ...holding, [name]: on };
    },
    release(name: string) {
      const waiting = holds[name] ?? [];
      holds[name] = [];
      for (const resolve of waiting) resolve();
    },
  };
}

const flush = async () => {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
};

let copies: Array<Awaited<ReturnType<typeof pluginCopy>>> = [];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  for (const copy of copies) copy.badges.resetHostBadgesForTests();
  copies = [];
  delete (globalThis as Record<string, unknown>).__betterPaseoHostAppearanceHub_v1;
  delete (globalThis as Record<string, unknown>).__betterPaseoDeviceId;
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function copy() {
  const next = await pluginCopy();
  copies.push(next);
  return next;
}

describe("host colour sharing across the plugin's copies and races", () => {
  it("sends to every host and draws every host's answer, whichever copy shows the board", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    const hostA = fakeHost();
    const hostB = fakeHost([{ serverId: "mbp", color: "sky", icon: null }]);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    // Only copy A's board shows: host B still takes the set.
    const hideA = await a.showBoard();
    expect(hostA.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    expect(hostB.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    // A change read by copy A's board reaches host B too.
    stored = list(entry("studio", { color: "teal", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(hostB.published.at(-1)).toEqual([{ serverId: "studio", color: "teal", icon: null }]);
    hideA();
    // Host B's own answer, fetched by its sync while copy B's board shows, is drawn by copy B.
    await b.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    const hideB = await b.showBoard();
    expect(b.badges.hostBadgeOf(b.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "teal" });
    hideB();
  });

  it("never clears the shared set on a read that failed or found a damaged list", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let read: () => string | null | Promise<string | null> = () => list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => read());
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    for (const bad of [() => "{not json", () => "{}", () => Promise.reject(new Error("storage error"))]) {
      read = bad;
      await a.act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
    }
    expect(host.published).toHaveLength(1);
    // The pill keeps its colour through the bad reads.
    expect(a.seen().get("studio")).toMatchObject({ color: "red" });
    // A good read of a list with no colours does clear it.
    read = () => list(entry("studio", { color: "none", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(host.published.at(-1)).toEqual([]);
    hide();
  });

  it("sends the last choice when it goes back to what the host took while another send is out", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.published).toHaveLength(1);
    host.hold(publishHostAppearancesRpc.name);
    stored = list(entry("studio", { color: "blue", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(host.published.at(-1)).toEqual([{ serverId: "studio", color: "blue", icon: null }]);
    stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    host.hold(publishHostAppearancesRpc.name, false);
    await a.act(async () => {
      host.release(publishHostAppearancesRpc.name);
      await flush();
    });
    expect(host.published.at(-1)).toEqual([{ serverId: "studio", color: "red", icon: null }]);
    hide();
  });

  it("drops an answer to an earlier request that arrives after the answer to a later one", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    // The other device's teal is on the host; this device then sets and clears red.
    const host = fakeHost([{ serverId: "mbp", color: "teal", icon: null }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    // A refresh leaves and is held with the red set as its answer.
    host.hold(hostAppearancesRpc.name);
    hide();
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    const hideAgain = await a.showBoard();
    // This device clears red; the clear's answer comes back first.
    stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(host.published.at(-1)).toEqual([]);
    expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    await a.act(async () => {
      host.release(hostAppearancesRpc.name);
      await flush();
    });
    expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hideAgain();
  });

  it("asks again when the native app comes back to the front with a board still mounted", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "none", badgeDisplay: "name" })));
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    const asks = () => host.rpc.mock.calls.filter(([def]) => (def as { name: string }).name === hostAppearancesRpc.name).length;
    expect(asks()).toBe(1);
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(asks()).toBe(1);
    await a.act(async () => {
      appState.emit("background");
      appState.emit("active");
      await flush();
    });
    expect(asks()).toBe(2);
    hide();
    expect(appState.count()).toBe(0);
  });

  it("sends nothing under a device id that could not be read or kept, and tries again later", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const a = await copy();
    const items = new Map<string, string>([["@better-paseo:device-id", "stored-device-0001"]]);
    let readFails = true;
    let writeFails = false;
    vi.stubGlobal("localStorage", {
      getItem(key: string) {
        if (readFails) throw new Error("storage blocked");
        return items.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (writeFails) throw new Error("storage full");
        items.set(key, value);
      },
    });
    await expect(a.sync.deviceId()).rejects.toThrow();
    // The stored id is kept, not replaced by a fresh one.
    expect(items.get("@better-paseo:device-id")).toBe("stored-device-0001");
    readFails = false;
    await expect(a.sync.deviceId()).resolves.toBe("stored-device-0001");
    a.sync.resetDeviceIdForTests();
    items.clear();
    writeFails = true;
    await expect(a.sync.deviceId()).rejects.toThrow();
    writeFails = false;
    const id = await a.sync.deviceId();
    expect(items.get("@better-paseo:device-id")).toBe(id);
  });
});
