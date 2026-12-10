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

/**
 * A host's plugin server, keeping what each device set as the real store
 * does (`server/tasks/host-appearances.ts`): per device, each field stamped
 * when it changed, answered per field by the latest stamp. Calls can be held
 * until released, and a publish can fail after it was taken.
 */
function fakeHost(preset: Array<{ device: string; serverId: string; color: string | null; icon: string | null; at: number }> = []) {
  const published: HostAppearanceEntry[][] = [];
  const kept = new Map<string, { serverId: string; device: string; color: string | null; icon: string | null; colorAt: number; iconAt: number }>();
  let clock = 100;
  for (const entry of preset) kept.set(`${entry.serverId}\u0000${entry.device}`, { ...entry, colorAt: entry.at, iconAt: entry.at });
  const answer = (): HostAppearanceEntry[] => {
    const hosts = new Map<string, Required<HostAppearanceEntry>>();
    for (const entry of kept.values()) {
      const held = hosts.get(entry.serverId) ?? { serverId: entry.serverId, color: null, icon: null, colorAt: 0, iconAt: 0 };
      if (entry.color !== null && (held.color === null || entry.colorAt > held.colorAt)) Object.assign(held, { color: entry.color, colorAt: entry.colorAt });
      if (entry.icon !== null && (held.icon === null || entry.iconAt > held.iconAt)) Object.assign(held, { icon: entry.icon, iconAt: entry.iconAt });
      hosts.set(entry.serverId, held);
    }
    return [...hosts.values()];
  };
  const holds: Partial<Record<string, Array<() => void>>> = {};
  let holding: Partial<Record<string, boolean>> = {};
  let failAfterTaking = false;
  const rpc = vi.fn(async (def: { name: string }, input: unknown) => {
    let result: HostAppearanceEntry[];
    if (def.name === publishHostAppearancesRpc.name) {
      const { device, entries } = input as { device: string; entries: HostAppearanceEntry[] };
      published.push(entries);
      clock += 1;
      for (const [key, entry] of [...kept]) if (entry.device === device && !entries.some((sent) => sent.serverId === entry.serverId)) kept.delete(key);
      for (const sent of entries) {
        const key = `${sent.serverId}\u0000${device}`;
        const held = kept.get(key);
        kept.set(key, {
          serverId: sent.serverId,
          device,
          color: sent.color,
          icon: sent.icon,
          colorAt: held && held.color === sent.color ? held.colorAt : clock,
          iconAt: held && held.icon === sent.icon ? held.iconAt : clock,
        });
      }
      result = answer();
    } else if (def.name === hostAppearancesRpc.name) {
      result = answer();
    } else {
      throw new Error(`unexpected rpc ${def.name}`);
    }
    if (holding[def.name]) await new Promise<void>((resolve) => (holds[def.name] ??= []).push(resolve));
    if (def.name === publishHostAppearancesRpc.name && failAfterTaking) throw new Error("connection dropped after the host took it");
    return { entries: result };
  });
  return {
    client: { rpc } as never,
    rpc,
    published,
    shared: () => answer().map(({ serverId, color, icon }) => ({ serverId, color, icon })),
    hold(name: string, on = true) {
      holding = { ...holding, [name]: on };
    },
    release(name: string) {
      const waiting = holds[name] ?? [];
      holds[name] = [];
      for (const resolve of waiting) resolve();
    },
    failAfterTaking(on: boolean) {
      failAfterTaking = on;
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
    const hostB = fakeHost([{ device: "desk-device-0001", serverId: "mbp", color: "sky", icon: null, at: 1 }]);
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
    const host = fakeHost([{ device: "desk-device-0001", serverId: "mbp", color: "teal", icon: null, at: 1 }]);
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

  it("keeps a colour only one host holds, whichever host answers last", async () => {
    vi.useFakeTimers();
    for (const order of [["A", "B"], ["B", "A"]] as const) {
      const a = await copy();
      const b = await copy();
      // This phone set nothing; the desk reached host A only.
      const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
      a.badges.setRegistryReaderForTests(() => stored);
      b.badges.setRegistryReaderForTests(() => stored);
      const hosts = { A: fakeHost([{ device: "desk-device-0001", serverId: "studio", color: "emerald", icon: null, at: 5 }]), B: fakeHost() };
      for (const host of Object.values(hosts)) {
        host.hold(hostAppearancesRpc.name);
        host.hold(publishHostAppearancesRpc.name);
      }
      a.sync.startHostAppearanceSync(hosts.A.client, { device: async () => DEVICE });
      b.sync.startHostAppearanceSync(hosts.B.client, { device: async () => DEVICE });
      const hide = await a.showBoard();
      for (const name of order) {
        await a.act(async () => {
          hosts[name].release(hostAppearancesRpc.name);
          hosts[name].release(publishHostAppearancesRpc.name);
          await flush();
        });
      }
      expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "emerald" });
      hide();
      for (const each of copies) each.badges.resetHostBadgesForTests();
      copies = [];
    }
  });

  it("sends the set again after a send whose answer was lost, even one equal to what the host took before", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    expect(host.shared()).toEqual([{ serverId: "studio", color: "red", icon: null }]);
    // Blue reaches the host, but the answer is lost.
    host.failAfterTaking(true);
    stored = list(entry("studio", { color: "blue", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(host.shared()).toEqual([{ serverId: "studio", color: "blue", icon: null }]);
    host.failAfterTaking(false);
    // Back to red, which the host took before blue.
    stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    hide();
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    hide = await a.showBoard();
    expect(host.shared()).toEqual([{ serverId: "studio", color: "red", icon: null }]);
    hide();
  });

  it("syncs a host that comes up while a board already shows", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    const hostA = fakeHost();
    const hostB = fakeHost([{ device: "desk-device-0001", serverId: "mbp", color: "sky", icon: null, at: 1 }]);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    // Host B's plugin loads later; nothing read since changes, and no focus comes.
    await a.act(async () => {
      b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
      await flush();
    });
    expect(hostB.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    expect(a.badges.hostBadgeOf(a.seen() as never, "mbp", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "sky" });
    hide();
  });

  it("sends nothing from a sync stopped while it read the device id", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    let giveId!: (id: string) => void;
    const stop = a.sync.startHostAppearanceSync(host.client, { device: () => new Promise((resolve) => (giveId = resolve)) });
    const hide = await a.showBoard();
    stop();
    await a.act(async () => {
      giveId(DEVICE);
      await flush();
    });
    expect(host.rpc.mock.calls.filter(([def]) => (def as { name: string }).name === publishHostAppearancesRpc.name)).toEqual([]);
    hide();
  });

  it("takes an empty stored value as a failed read, not as no colours", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    stored = "";
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(host.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    hide();
  });

  it("makes no device id where there is no storage, and makes one id under a lock", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const a = await copy();
    vi.stubGlobal("localStorage", undefined);
    await expect(a.sync.deviceId()).rejects.toThrow();
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) });
    let tail: Promise<unknown> = Promise.resolve();
    const request = vi.fn(<T>(_name: string, make: () => Promise<T>) => {
      const run = tail.then(make);
      tail = run.catch(() => {});
      return run;
    });
    vi.stubGlobal("navigator", { locks: { request } });
    // Two windows of a fresh install: each starts without the other's id in hand.
    const first = a.sync.deviceId();
    a.sync.resetDeviceIdForTests();
    const second = a.sync.deviceId();
    const [one, two] = await Promise.all([first, second]);
    expect(one).toBe(two);
    expect(items.get("@better-paseo:device-id")).toBe(one);
    expect(request).toHaveBeenCalled();
  });
});
