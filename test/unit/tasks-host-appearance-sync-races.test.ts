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

import { hostAppearancesRpc, publishHostAppearancesRpc, type DeviceRecord } from "../../shared/host-appearance-rpc";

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
  // Every copy keeps its id and record in the same device storage.
  sync.setDeviceStorageForTests({ get: (key) => deviceStorage.get(key) ?? null, set: (key, value) => void deviceStorage.set(key, value) });
  let seen: ReadonlyMap<string, unknown> = new Map();
  /** A board showing host badges in this copy; returns its cleanup. */
  const showBoard = async (pills = true) => {
    function Probe() {
      // A board of one host draws no pill, and still shares.
      seen = badges.useHostBadges(pills);
      badges.useHostAppearanceSharing(true);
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
const DEVICE = "000000000000000000f0be01";
const DESK = "0000000000000000000d35c1";
/** The device storage every copy shares in a test. */
let deviceStorage = new Map<string, string>();

/**
 * A host's plugin server, keeping each device's latest record as the real
 * store does (`server/tasks/host-appearances.ts`). Calls can be held until
 * released, a publish can fail after it was taken, and the host can be off.
 */
function fakeHost(preset: Array<{ device: string; serverId: string; color: string | null; icon: string | null; at: number }> = []) {
  const published: Array<Array<{ serverId: string; color: string | null; icon: string | null }>> = [];
  const records = new Map<string, DeviceRecord>();
  for (const each of preset) {
    const held = records.get(each.device) ?? { device: each.device, version: 0, entries: [] };
    held.version = Math.max(held.version, each.at);
    held.entries.push({ serverId: each.serverId, color: each.color, icon: each.icon, colorAt: each.at, iconAt: each.at });
    records.set(each.device, held);
  }
  const holds: Partial<Record<string, Array<() => void>>> = {};
  let holding: Partial<Record<string, boolean>> = {};
  let failAfterTaking = false;
  let off = false;
  const rpc = vi.fn(async (def: { name: string }, input: unknown) => {
    if (off) throw new Error("host off");
    if (def.name === publishHostAppearancesRpc.name) {
      const sent = input as DeviceRecord;
      published.push(sent.entries.map(({ serverId, color, icon }) => ({ serverId, color, icon })));
      const held = records.get(sent.device);
      if (!held || held.version < sent.version) records.set(sent.device, sent);
    } else if (def.name !== hostAppearancesRpc.name) {
      throw new Error(`unexpected rpc ${def.name}`);
    }
    // The answer is what the host holds when the call reaches it.
    const answer = [...records.values()];
    if (holding[def.name]) await new Promise<void>((resolve) => (holds[def.name] ??= []).push(resolve));
    if (def.name === publishHostAppearancesRpc.name && failAfterTaking) throw new Error("connection dropped after the host took it");
    return { records: answer };
  });
  return {
    client: { rpc } as never,
    rpc,
    published,
    /** A device's latest record here. */
    record: (device = DEVICE) => records.get(device),
    /** What a device's latest record here says, colour and icon only. */
    shared: (device = DEVICE) => (records.get(device)?.entries ?? []).map(({ serverId, color, icon }) => ({ serverId, color, icon })),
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
    /** The host loses a device's record (its device limit, a restored backup). */
    forget(device: string) {
      records.delete(device);
    },
    off(on: boolean) {
      off = on;
    },
  };
}

const flush = async () => {
  for (let index = 0; index < 30; index += 1) await Promise.resolve();
};

let copies: Array<Awaited<ReturnType<typeof pluginCopy>>> = [];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  deviceStorage = new Map();
});
afterEach(() => {
  for (const copy of copies) {
    copy.badges.resetHostBadgesForTests();
    copy.sync.resetDeviceIdForTests();
  }
  copies = [];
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
    const hostB = fakeHost([{ device: DESK, serverId: "mbp", color: "sky", icon: null, at: 1 }]);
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
    // Host B's own record, which only it holds, is drawn.
    expect(b.badges.hostBadgeOf(b.seen() as never, "mbp", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "sky" });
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
    a.sync.setDeviceStorageForTests(null);
    const items = new Map<string, string>([["@better-paseo:device-id", "00000000000000000000beef"]]);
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
    expect(items.get("@better-paseo:device-id")).toBe("00000000000000000000beef");
    readFails = false;
    await expect(a.sync.deviceId()).resolves.toBe("00000000000000000000beef");
    a.sync.resetDeviceIdForTests();
    a.sync.setDeviceStorageForTests(null);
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
      const hosts = { A: fakeHost([{ device: DESK, serverId: "studio", color: "emerald", icon: null, at: 5 }]), B: fakeHost() };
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
    const hostB = fakeHost([{ device: DESK, serverId: "mbp", color: "sky", icon: null, at: 1 }]);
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
    a.sync.setDeviceStorageForTests(null);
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
    a.sync.setDeviceStorageForTests(null);
    const second = a.sync.deviceId();
    const [one, two] = await Promise.all([first, second]);
    expect(one).toBe(two);
    expect(items.get("@better-paseo:device-id")).toBe(one);
    expect(request).toHaveBeenCalled();
  });

  it("keeps a colour cleared while a host was off cleared, whatever that host's clock", async () => {
    vi.useFakeTimers();
    // The desk set red at 100 and reached both hosts; then it cleared red at 200, reaching host A only.
    // Host A's clock runs far behind host B's: nothing here may rest on either.
    const hostA = fakeHost();
    const hostB = fakeHost([{ device: DESK, serverId: "studio", color: "red", icon: null, at: 100 }]);
    await hostA.rpc(publishHostAppearancesRpc, { device: DESK, version: 200, entries: [] });
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hide();
  });

  it("takes the choice the other device made last by its own clock, whichever host answers last", async () => {
    vi.useFakeTimers();
    for (const order of [["A", "B"], ["B", "A"]] as const) {
      const a = await copy();
      const b = await copy();
      const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
      a.badges.setRegistryReaderForTests(() => stored);
      b.badges.setRegistryReaderForTests(() => stored);
      // The desk changed the studio to teal at 300 (reaching host A); the pad set amber at 200 (host B).
      const hosts = {
        A: fakeHost([{ device: DESK, serverId: "studio", color: "teal", icon: null, at: 300 }]),
        B: fakeHost([{ device: "0000000000000000000000ad", serverId: "studio", color: "amber", icon: null, at: 200 }]),
      };
      for (const host of Object.values(hosts)) host.hold(hostAppearancesRpc.name);
      a.sync.startHostAppearanceSync(hosts.A.client, { device: async () => DEVICE });
      b.sync.startHostAppearanceSync(hosts.B.client, { device: async () => DEVICE });
      const hide = await a.showBoard();
      for (const name of order) {
        await a.act(async () => {
          hosts[name].release(hostAppearancesRpc.name);
          await flush();
        });
      }
      expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "teal" });
      hide();
      for (const each of copies) each.badges.resetHostBadgesForTests();
      copies = [];
    }
  });

  it("sends a choice unchanged across a restart under its old stamps, taking nothing back from a later change elsewhere", async () => {
    vi.useFakeTimers();
    let a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    let stop = a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    const before = host.record()!;
    hide();
    stop();
    // The phone restarts a minute later: a new runtime with the same device storage, and one more host coloured.
    // (The device storage, as a restart keeps it, stays.)
    for (const each of copies) {
      each.badges.resetHostBadgesForTests();
      each.sync.resetDeviceIdForTests();
    }
    copies = [];
    await vi.advanceTimersByTimeAsync(60_000);
    a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" }), entry("mbp", { color: "teal", badgeDisplay: "name" })));
    stop = a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    hide = await a.showBoard();
    const after = host.record()!;
    expect(after.version).toBeGreaterThan(before.version);
    // The studio keeps the stamp of when it was set: a desk's change between the two still wins.
    expect(after.entries.find((each) => each.serverId === "studio")).toEqual(before.entries.find((each) => each.serverId === "studio"));
    expect(after.entries.find((each) => each.serverId === "mbp")!.colorAt).toBe(after.version);
    hide();
    stop();
  });

  it("never lets a read that began earlier replace a later one's set, across copies", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    // One stored list, as every copy reads it; copy A's first read is slow and finds red, set before.
    const stored = list(entry("studio", { color: "blue", badgeDisplay: "name" }));
    let releaseA!: (value: string) => void;
    let slow = true;
    a.badges.setRegistryReaderForTests(() => {
      if (!slow) return stored;
      slow = false;
      return new Promise<string>((resolve) => (releaseA = resolve));
    });
    b.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    // Copy A's board begins a slow read and closes; copy B's reads blue.
    const hideA = await a.showBoard();
    hideA();
    const hideB = await b.showBoard();
    hideB();
    expect(host.published.at(-1)).toEqual([{ serverId: "studio", color: "blue", icon: null }]);
    await a.act(async () => {
      releaseA(list(entry("studio", { color: "red", badgeDisplay: "name" })));
      await flush();
    });
    expect(host.published.at(-1)).toEqual([{ serverId: "studio", color: "blue", icon: null }]);
  });

  it("sends nothing where the stored list cannot be read at all", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.published).toHaveLength(1);
    // No reader: no page storage here, and no native storage module.
    a.badges.setRegistryReaderForTests(null);
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(host.published).toHaveLength(1);
    hide();
  });

  it("shares from a board that draws no host pill", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "emerald", badgeDisplay: "name" })));
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard(false);
    expect(host.published).toEqual([[{ serverId: "studio", color: "emerald", icon: null }]]);
    hide();
  });

  it("draws the defaults again once the last host's answer goes, on a board shown while hosts are off", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const hostB = fakeHost([{ device: DESK, serverId: "studio", color: "emerald", icon: null, at: 1 }]);
    const stopB = b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "emerald" });
    hide();
    stopB();
    const hostA = fakeHost();
    hostA.off(true);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    hide = await a.showBoard();
    expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hide();
  });

  it("never sends a stored device id of another shape", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const a = await copy();
    a.sync.setDeviceStorageForTests(null);
    const items = new Map<string, string>([["@better-paseo:device-id", "name@example.com"]]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) });
    const id = await a.sync.deviceId();
    expect(id).toMatch(/^[0-9a-f]{24}$/);
  });

  it("never draws this device's own older record as another device's choice", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    // Host B still holds the red this phone cleared while B was off; host A, which took the clear, is off now.
    const hostA = fakeHost();
    hostA.off(true);
    const hostB = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 1 }]);
    hostB.hold(publishHostAppearancesRpc.name);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(a.badges.hostBadgeOf(a.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hide();
  });

  it("stamps nothing anew for a change another window of this device made", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    const red = host.record()!;
    // Another window of this device sets blue: it keeps its record in the storage they share.
    // (It had seen stamps this window has not: its version is well above this window's.)
    const blue = { version: red.version + 7, entries: [{ serverId: "studio", color: "blue", icon: null, colorAt: red.version + 7, iconAt: red.entries[0]!.iconAt }] };
    deviceStorage.set("@better-paseo:host-appearance-record", JSON.stringify(blue));
    stored = list(entry("studio", { color: "blue", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    // This window reads blue too, and sends the other window's record as it is.
    expect(host.record()).toEqual({ device: DEVICE, ...blue });
    hide();
  });

  it("stamps the set as it is once it holds the record, not as read before another window changed it", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    // The next read of this device's record waits: meanwhile another window clears red and keeps its record.
    const RECORD = "@better-paseo:host-appearance-record";
    let release!: () => void;
    let holding = true;
    a.sync.setDeviceStorageForTests({
      get: (key) => {
        if (key !== RECORD || !holding) return deviceStorage.get(key) ?? null;
        holding = false;
        return new Promise((resolve) => (release = () => resolve(deviceStorage.get(key) ?? null)));
      },
      set: (key, value) => void deviceStorage.set(key, value),
    });
    // Back in front: a pass starts with the set this window read, red.
    await a.act(async () => {
      appState.emit("active");
      await flush();
    });
    expect(holding).toBe(false);
    stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    const cleared = { version: 9, entries: [] };
    deviceStorage.set(RECORD, JSON.stringify(cleared));
    await a.act(async () => {
      release();
      await flush();
      await vi.advanceTimersByTimeAsync(10_000);
    });
    // Red never goes out again: stamped above the other window's clear, it would come back on every device.
    expect(host.published.slice(1).some((set) => set.some((each) => each.color === "red"))).toBe(false);
    expect(host.record()).toEqual({ device: DEVICE, ...cleared });
    hide();
  });

  it("keeps a clear it saw once the host that held it goes", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    // The desk set red (version 1) on both hosts, then cleared it (version 2) on host A only.
    const hostA = fakeHost();
    await hostA.rpc(publishHostAppearancesRpc, { device: DESK, version: 2, entries: [] });
    const hostB = fakeHost([{ device: DESK, serverId: "studio", color: "red", icon: null, at: 1 }]);
    const stopA = a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await b.showBoard();
    const studio = () => b.badges.hostBadgeOf(b.seen() as never, "studio", { appearance: { color: "none", badgeDisplay: "name" } });
    expect(studio()).toMatchObject({ color: "none" });
    // Host A's plugin goes away; host B still holds the desk's older red.
    await b.act(async () => {
      stopA();
      await flush();
    });
    expect(studio()).toMatchObject({ color: "none" });
    hide();
  });

  it("brings a slow host to the same version as a fast one after quick changes", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    const slow = fakeHost();
    const fast = fakeHost();
    slow.hold(publishHostAppearancesRpc.name);
    a.sync.startHostAppearanceSync(slow.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(fast.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    // Red, then blue, then red again while the slow host's first answer is out.
    for (const color of ["blue", "red"]) {
      stored = list(entry("studio", { color, badgeDisplay: "name" }));
      await a.act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });
    }
    slow.hold(publishHostAppearancesRpc.name, false);
    await a.act(async () => {
      slow.release(publishHostAppearancesRpc.name);
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fast.record()!.entries[0]!.color).toBe("red");
    expect(slow.record()).toEqual(fast.record());
    hide();
  });

  it("draws the defaults once the only host stops answering, with the same plugin copy", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost([{ device: DESK, serverId: "mbp", color: "emerald", icon: null, at: 1 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    const mbp = () => a.badges.hostBadgeOf(a.seen() as never, "mbp", { appearance: { color: "none", badgeDisplay: "name" } });
    expect(mbp()).toMatchObject({ color: "emerald" });
    hide();
    host.off(true);
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    hide = await a.showBoard();
    expect(mbp()).toMatchObject({ color: "none" });
    hide();
  });

  it("stamps a change above what it saw, with counters, whatever the clocks say", async () => {
    vi.useFakeTimers();
    // This device's clock is years behind; the desk's teal carries a high stamp.
    vi.setSystemTime(new Date("2001-01-01T00:00:00Z"));
    const a = await copy();
    let stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost([{ device: DESK, serverId: "studio", color: "teal", icon: null, at: 41 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    // Nothing set here yet: nothing to share.
    expect(host.published).toEqual([]);
    stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    // The record carries counters only: one above the desk's stamp.
    expect(host.record()).toEqual({ device: DEVICE, version: 42, entries: [{ serverId: "studio", color: "red", icon: null, colorAt: 42, iconAt: 42 }] });
    hide();
  });

  it("sends a clear above what a host holds from this device after the record here was lost", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "none", badgeDisplay: "name" })));
    // The host holds this phone's red at 7; the phone's own record is gone.
    const host = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 7 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.record()).toEqual({ device: DEVICE, version: 8, entries: [] });
    hide();
  });

  it("sends its record again when the host no longer holds what it confirmed", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    expect(host.published).toHaveLength(1);
    hide();
    host.forget(DEVICE);
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    hide = await a.showBoard();
    expect(host.published).toHaveLength(2);
    expect(host.record()!.entries).toEqual([{ serverId: "studio", color: "red", icon: null, colorAt: 1, iconAt: 1 }]);
    hide();
  });

  it("leaves out a host id too long to share, and shares the rest", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const long = "h".repeat(201);
    a.badges.setRegistryReaderForTests(() => list(entry(long, { color: "red", badgeDisplay: "name" }), entry("studio", { color: "teal", badgeDisplay: "name" })));
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.published).toEqual([[{ serverId: "studio", color: "teal", icon: null }]]);
    expect(publishHostAppearancesRpc.input.safeParse(host.record()).success).toBe(true);
    hide();
  });

  it("goes on above a newer record of this device a second host answers with after the first", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    // The phone's record is gone; it had sent red at 3 to host A and later at 10 to host B. Red is cleared now.
    const hostA = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 3 }]);
    const hostB = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 10 }]);
    hostB.hold(hostAppearancesRpc.name);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    // Host A took the clear above its red; host B answers now with the red at 10.
    expect(hostA.record()).toEqual({ device: DEVICE, version: 4, entries: [] });
    await a.act(async () => {
      hostB.hold(hostAppearancesRpc.name, false);
      hostB.release(hostAppearancesRpc.name);
      await flush();
    });
    expect(hostB.record()!.entries).toEqual([]);
    expect(hostB.record()!.version).toBeGreaterThan(10);
    // Host A follows on the next look.
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
      appState.emit("active");
      await flush();
    });
    expect(hostA.record()).toEqual(hostB.record());
    hide();
  });

  it("stamps a change above a stamp a host brought while it waited for the record", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    let stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    const hostA = fakeHost();
    // Host B holds the desk's blue at 40; its answer is slow.
    const hostB = fakeHost([{ device: DESK, serverId: "studio", color: "blue", icon: null, at: 40 }]);
    hostB.hold(hostAppearancesRpc.name);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(hostA.published).toEqual([]);
    // The next read of this device's record waits; meanwhile host B answers, and the user sets red.
    const RECORD = "@better-paseo:host-appearance-record";
    let release!: () => void;
    let holding = true;
    a.sync.setDeviceStorageForTests({
      get: (key) => {
        if (key !== RECORD || !holding) return deviceStorage.get(key) ?? null;
        holding = false;
        return new Promise((resolve) => (release = () => resolve(deviceStorage.get(key) ?? null)));
      },
      set: (key, value) => void deviceStorage.set(key, value),
    });
    stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    await a.act(async () => {
      appState.emit("active");
      await flush();
    });
    expect(holding).toBe(false);
    await a.act(async () => {
      hostB.hold(hostAppearancesRpc.name, false);
      hostB.release(hostAppearancesRpc.name);
      await flush();
      release();
      await flush();
    });
    // Red was chosen after the desk's blue: stamped below it, every device would keep blue.
    expect(hostA.record()!.entries).toEqual([expect.objectContaining({ serverId: "studio", color: "red" })]);
    expect(hostA.record()!.entries[0]!.colorAt).toBeGreaterThan(40);
    hide();
  });

  it("keeps a clear one host answers with when the device has gone from memory and another host answers with its older red", async () => {
    vi.useFakeTimers();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    // Host A holds the desk's clear at 2; host B its red at 1. With four more hosts, 249 other devices with newer records
    // (each host keeps at most 50), more than this device remembers.
    const hostA = fakeHost();
    await hostA.rpc(publishHostAppearancesRpc, { device: DESK, version: 2, entries: [] });
    const others = Array.from({ length: 249 }, (_, index) => ({ device: (index + 0x1000).toString(16).padStart(24, "0"), serverId: `other-${index}`, color: "teal", icon: null, at: index + 3 }));
    const rest = [fakeHost([{ device: DESK, serverId: "studio", color: "red", icon: null, at: 1 }, ...others.slice(0, 49)])];
    for (let index = 49; index < others.length; index += 50) rest.push(fakeHost(others.slice(index, index + 50)));
    for (const host of [hostA, ...rest]) expect(hostAppearancesRpc.output.safeParse(await host.rpc(hostAppearancesRpc, {})).success).toBe(true);
    const copies = [];
    for (const host of [hostA, ...rest]) {
      const each = await copy();
      each.badges.setRegistryReaderForTests(() => stored);
      copies.push(each);
      if (host !== hostA) host.hold(hostAppearancesRpc.name);
      each.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    }
    const a = copies[0]!;
    const hide = await a.showBoard();
    await a.act(async () => {
      for (const host of rest) {
        host.hold(hostAppearancesRpc.name, false);
        host.release(hostAppearancesRpc.name);
      }
      await flush();
    });
    expect(a.seen().get("other-248")).toMatchObject({ color: "teal" });
    expect((a.seen().get("studio") as { color?: string } | undefined)?.color ?? "none").toBe("none");
    hide();
  });

  it("sends nothing for a read that ends after the last board closed", async () => {
    vi.useFakeTimers();
    const a = await copy();
    let release!: (value: string) => void;
    let first = true;
    const stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => {
      if (!first) return stored;
      first = false;
      return new Promise<string>((resolve) => (release = resolve));
    });
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    hide();
    await a.act(async () => {
      release(stored);
      await flush();
    });
    expect(host.rpc).not.toHaveBeenCalled();
    expect(deviceStorage.size).toBe(0);
  });

  it("sends nothing after a restart to a host that holds this device's record as kept here", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    deviceStorage.set("@better-paseo:host-appearance-record", JSON.stringify({ version: 5, entries: [{ serverId: "studio", color: "red", icon: null, colorAt: 5, iconAt: 5 }] }));
    const host = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 5 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.rpc).toHaveBeenCalledTimes(1);
    expect(host.published).toEqual([]);
    hide();
  });

  it("asks no host when another window changes only how a badge shows", async () => {
    vi.useFakeTimers();
    const windowListeners = new Map<string, Set<(event: Event) => void>>();
    vi.stubGlobal("addEventListener", (type: string, listener: (event: Event) => void) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type)!.add(listener);
    });
    vi.stubGlobal("removeEventListener", (type: string, listener: (event: Event) => void) => windowListeners.get(type)?.delete(listener));
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost();
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.published).toHaveLength(1);
    const calls = host.rpc.mock.calls.length;
    // Past the gap between asks, and before the next poll of the list (every 3 s): only the storage event reads it.
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(5_500);
    });
    stored = list(entry("studio", { color: "red", badgeDisplay: "icon" }));
    await a.act(async () => {
      for (const listener of windowListeners.get("storage") ?? []) listener({ key: "@paseo:daemon-registry" } as unknown as Event);
      await flush();
    });
    expect(a.seen().get("studio")).toMatchObject({ display: "icon" });
    expect(host.rpc.mock.calls.length).toBe(calls);
    hide();
  });

  it("gives a new version where a host holds another record of this device under the same one", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    // The phone's record is gone; it had sent red at 3 to host A and red at 4 to host B. Red is cleared now.
    const hostA = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 3 }]);
    const hostB = fakeHost([{ device: DEVICE, serverId: "studio", color: "red", icon: null, at: 4 }]);
    hostB.hold(hostAppearancesRpc.name);
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    // Host A took the clear as version 4, the version host B holds red under.
    expect(hostA.record()).toEqual({ device: DEVICE, version: 4, entries: [] });
    await a.act(async () => {
      hostB.hold(hostAppearancesRpc.name, false);
      hostB.release(hostAppearancesRpc.name);
      await flush();
    });
    expect(hostB.record()).toEqual({ device: DEVICE, version: 5, entries: [] });
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
      appState.emit("active");
      await flush();
    });
    expect(hostA.record()).toEqual(hostB.record());
    hide();
  });

  it("keeps the highest stamp seen for every window, and stamps above what another window saw", async () => {
    vi.useFakeTimers();
    const SEEN = "@better-paseo:host-appearance-seen";
    const a = await copy();
    let stored = list(entry("studio", { color: "none", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    const host = fakeHost([{ device: DESK, serverId: "studio", color: "blue", icon: null, at: 40 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    expect(deviceStorage.get(SEEN)).toBe("40");
    hide();
    // Another window of this device saw a stamp at 70 that this one never saw; then the user sets red.
    deviceStorage.set(SEEN, "70");
    stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    await a.act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    hide = await a.showBoard();
    expect(host.record()!.entries).toEqual([expect.objectContaining({ serverId: "studio", color: "red" })]);
    expect(host.record()!.entries[0]!.colorAt).toBe(71);
    hide();
  });

  it("sends nothing once the last board closed while the host's records were on the way", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    host.hold(hostAppearancesRpc.name);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.rpc).toHaveBeenCalledTimes(1);
    hide();
    await a.act(async () => {
      host.hold(hostAppearancesRpc.name, false);
      host.release(hostAppearancesRpc.name);
      await flush();
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(host.published).toEqual([]);
    // The next board sends it.
    const again = await a.showBoard();
    expect(host.published).toEqual([[{ serverId: "studio", color: "red", icon: null }]]);
    again();
  });

  it("takes no record with a version that cannot be counted past, from a host or from storage", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" }), entry("mbp", { color: "none", badgeDisplay: "name" })));
    deviceStorage.set("@better-paseo:host-appearance-record", JSON.stringify({ version: 1e20, entries: [{ serverId: "studio", color: "blue", icon: null, colorAt: 1e20, iconAt: 1e20 }] }));
    const host = fakeHost([{ device: DESK, serverId: "mbp", color: "teal", icon: null, at: 1e20 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(host.record()).toEqual({ device: DEVICE, version: 1, entries: [{ serverId: "studio", color: "red", icon: null, colorAt: 1, iconAt: 1 }] });
    expect(a.badges.hostBadgeOf(a.seen() as never, "mbp", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hide();
  });

  it("keeps counting within what a host takes, after a record at the bound from a host or in storage", async () => {
    vi.useFakeTimers();
    const SEEN = "@better-paseo:host-appearance-seen";
    const a = await copy();
    let stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    // A record at the highest a host takes, and one at the highest counted on from.
    const host = fakeHost([
      { device: DESK, serverId: "mbp", color: "teal", icon: null, at: 2 ** 48 },
      { device: "00000000000000000000bad0", serverId: "mini", color: "amber", icon: null, at: 2 ** 47 },
    ]);
    deviceStorage.set(SEEN, String(2 ** 48));
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = await a.showBoard();
    expect(host.record()!.version).toBe(2 ** 47 + 1);
    expect(publishHostAppearancesRpc.input.safeParse(host.record()).success).toBe(true);
    hide();
    // Two more changes, the second after a restart of the runtime.
    for (const color of ["blue", "teal"]) {
      stored = list(entry("studio", { color, badgeDisplay: "name" }));
      await a.act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      a.sync.resetDeviceIdForTests();
      a.sync.setDeviceStorageForTests({ get: (key) => deviceStorage.get(key) ?? null, set: (key, value) => void deviceStorage.set(key, value) });
      hide = await a.showBoard();
      await a.act(async () => {
        await flush();
      });
      expect(host.record()!.entries).toEqual([expect.objectContaining({ color })]);
      hide();
    }
    expect(host.record()!.version).toBe(2 ** 47 + 3);
    expect(publishHostAppearancesRpc.input.safeParse(host.record()).success).toBe(true);
  });

  it("goes on from this device's record a host brought while it waited for the record", async () => {
    vi.useFakeTimers();
    const a = await copy();
    const b = await copy();
    const stored = list(entry("studio", { color: "red", badgeDisplay: "name" }));
    a.badges.setRegistryReaderForTests(() => stored);
    b.badges.setRegistryReaderForTests(() => stored);
    // The phone's record is gone; host B holds its red at 4, and the desk's blue at 10, chosen later.
    const hostA = fakeHost();
    const hostB = fakeHost([
      { device: DEVICE, serverId: "studio", color: "red", icon: null, at: 4 },
      { device: DESK, serverId: "studio", color: "blue", icon: null, at: 10 },
    ]);
    hostB.hold(hostAppearancesRpc.name);
    const RECORD = "@better-paseo:host-appearance-record";
    let release!: () => void;
    let holding = true;
    a.sync.setDeviceStorageForTests({
      get: (key) => {
        if (key !== RECORD || !holding) return deviceStorage.get(key) ?? null;
        holding = false;
        return new Promise((resolve) => (release = () => resolve(deviceStorage.get(key) ?? null)));
      },
      set: (key, value) => void deviceStorage.set(key, value),
    });
    a.sync.startHostAppearanceSync(hostA.client, { device: async () => DEVICE });
    b.sync.startHostAppearanceSync(hostB.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(holding).toBe(false);
    await a.act(async () => {
      hostB.hold(hostAppearancesRpc.name, false);
      hostB.release(hostAppearancesRpc.name);
      await flush();
      release();
      await flush();
    });
    // The red was never changed again: stamped anew above the desk's blue, it would win on every device.
    expect(hostA.record()).toEqual({ device: DEVICE, version: 4, entries: [{ serverId: "studio", color: "red", icon: null, colorAt: 4, iconAt: 4 }] });
    hide();
  });

  it("keeps for every window a stamp first seen in a host's answer to a send", async () => {
    vi.useFakeTimers();
    const SEEN = "@better-paseo:host-appearance-seen";
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    const RECORD = "@better-paseo:host-appearance-record";
    // The first read of the record waits for the test; a second pass's until the end, so only the send can keep the stamp.
    let release!: () => void;
    let releaseLater: (() => void) | null = null;
    let reads = 0;
    a.sync.setDeviceStorageForTests({
      get: (key) => {
        if (key !== RECORD) return deviceStorage.get(key) ?? null;
        reads += 1;
        if (reads === 1) return new Promise((resolve) => (release = () => resolve(deviceStorage.get(key) ?? null)));
        return new Promise((resolve) => (releaseLater = () => resolve(deviceStorage.get(key) ?? null)));
      },
      set: (key, value) => void deviceStorage.set(key, value),
    });
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(reads).toBe(1);
    // Between this device's list and its send, the desk sends blue at 70.
    await host.rpc(publishHostAppearancesRpc, { device: DESK, version: 70, entries: [{ serverId: "mbp", color: "blue", icon: null, colorAt: 70, iconAt: 70 }] });
    await a.act(async () => {
      release();
      await flush();
    });
    expect(host.record()!.version).toBe(1);
    expect(deviceStorage.get(SEEN)).toBe("70");
    hide();
    // Let the waiting pass go: it holds the record's lock, which outlasts the test.
    await a.act(async () => {
      (releaseLater as (() => void) | null)?.();
      await flush();
    });
  });

  it("asks no host when the device id comes after the last board closed", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" })));
    const host = fakeHost();
    let give!: (id: string) => void;
    a.sync.startHostAppearanceSync(host.client, { device: () => new Promise<string>((resolve) => (give = resolve)) });
    const hide = await a.showBoard();
    hide();
    await a.act(async () => {
      give(DEVICE);
      await flush();
    });
    expect(host.rpc).not.toHaveBeenCalled();
  });

  it("draws another device's record past what it counts on from, without counting on from it", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("studio", { color: "red", badgeDisplay: "name" }), entry("mbp", { color: "none", badgeDisplay: "name" })));
    const host = fakeHost([{ device: DESK, serverId: "mbp", color: "teal", icon: null, at: 2 ** 47 + 1 }]);
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(a.badges.hostBadgeOf(a.seen() as never, "mbp", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "teal" });
    expect(host.record()!.version).toBe(1);
    hide();
  });

  it("takes no record with a field stamped above its version", async () => {
    vi.useFakeTimers();
    const a = await copy();
    a.badges.setRegistryReaderForTests(() => list(entry("mbp", { color: "none", badgeDisplay: "name" })));
    const host = fakeHost();
    await host.rpc(publishHostAppearancesRpc, { device: DESK, version: 1, entries: [{ serverId: "mbp", color: "teal", icon: null, colorAt: 100, iconAt: 1 }] });
    a.sync.startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = await a.showBoard();
    expect(a.badges.hostBadgeOf(a.seen() as never, "mbp", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hide();
  });
});
