import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
vi.mock("react-native", () => import("./helpers/rn-mock"));

import { hostBadgeOf, hostChoices, mergeHostBadge, resetHostBadgesForTests, setRegistryReaderForTests, setSharedHostAppearances, useHostBadges } from "../../client/tasks/board/host-badges";
import { appearanceEntries, resetDeviceIdForTests, setDeviceStorageForTests, startHostAppearanceSync } from "../../client/tasks/board/host-appearance-sync";
import { hostAppearancesRpc, publishHostAppearancesRpc, type DeviceRecord } from "../../shared/host-appearance-rpc";

const entry = (serverId: string, appearance: unknown) => ({ serverId, label: serverId, connections: [], appearance });
const DEVICE = "000000000000000000f0be01";
const DESK = "0000000000000000000d35c1";
type Plain = { serverId: string; color: string | null; icon: string | null };
const plain = (entries: readonly Plain[]): Plain[] => entries.map(({ serverId, color, icon }) => ({ serverId, color, icon }));

/** A host's plugin server as the sync reaches it: another device's record, and every record this device sent. */
function fakeHost(shared: Plain[] = []) {
  const published: { device: string; entries: Plain[] }[] = [];
  const records = new Map<string, DeviceRecord>();
  if (shared.length) records.set(DESK, { device: DESK, version: 1, entries: shared.map((each) => ({ ...each, colorAt: 1, iconAt: 1 })) });
  let fail = false;
  const rpc = vi.fn(async (def: { name: string }, input: unknown) => {
    if (fail) throw new Error("plugin server without sharing");
    if (def.name === publishHostAppearancesRpc.name) {
      const sent = input as DeviceRecord;
      published.push({ device: sent.device, entries: plain(sent.entries) });
      const held = records.get(sent.device);
      if (!held || held.version < sent.version) records.set(sent.device, sent);
      return { records: [...records.values()] };
    }
    if (def.name === hostAppearancesRpc.name) return { records: [...records.values()] };
    throw new Error(`unexpected rpc ${def.name}`);
  });
  return {
    client: { rpc } as never,
    rpc,
    published,
    fail(on: boolean) {
      fail = on;
    },
  };
}

const flush = async () => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

beforeEach(() => {
  const items = new Map<string, string>();
  setDeviceStorageForTests({ get: (key) => items.get(key) ?? null, set: (key, value) => void items.set(key, value) });
});

afterEach(() => {
  resetHostBadgesForTests();
  resetDeviceIdForTests();
  vi.useRealTimers();
});

describe("host colours shared between devices", () => {
  it("draws another device's colour and icon where this device left Paseo's default, and keeps this device's own", () => {
    expect(mergeHostBadge({ color: null, icon: null, display: "icon" }, { color: "emerald", icon: "laptop" })).toEqual({ color: "emerald", glyph: "Laptop", display: "icon" });
    expect(mergeHostBadge({ color: "red", icon: null, display: "name" }, { color: "emerald", icon: "laptop" })).toEqual({ color: "red", glyph: "Laptop", display: "name" });
    expect(mergeHostBadge(null, { color: "emerald", icon: null })).toEqual({ color: "emerald", glyph: "Server", display: "name" });
    expect(mergeHostBadge(null, null)).toEqual({ color: "none", glyph: "Server", display: "name" });
  });

  it("colours a pill this device never set, from the board's map and from a host summary", async () => {
    vi.useFakeTimers();
    // The phone's Paseo list: the studio at its defaults, the laptop with only a badge display set.
    setRegistryReaderForTests(() => JSON.stringify([entry("studio", { color: "none", badgeDisplay: "name" }), entry("mbp", { color: "none", badgeDisplay: "icon" })]));
    let current: ReturnType<typeof useHostBadges> = new Map();
    function Probe() {
      current = useHostBadges(true);
      return null;
    }
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe)); });
    expect(current.get("studio")).toMatchObject({ color: "none" });
    await act(async () => { setSharedHostAppearances([{ serverId: "studio", color: "emerald", icon: "workstation" }, { serverId: "mbp", color: "sky", icon: "laptop" }, { serverId: "odd", color: "magenta", icon: "quantum" }]); });
    expect(current.get("studio")).toEqual({ color: "emerald", glyph: "PcCase", display: "name" });
    expect(current.get("mbp")).toEqual({ color: "sky", glyph: "Laptop", display: "icon" });
    // A colour or icon this plugin does not know is dropped.
    expect(current.has("odd")).toBe(false);
    expect(hostBadgeOf(current, "studio", { appearance: { color: "none", badgeDisplay: "icon" } })).toEqual({ color: "emerald", glyph: "PcCase", display: "icon" });
    expect(hostBadgeOf(current, "studio", { appearance: { color: "violet", icon: "cloud", badgeDisplay: "name" } })).toEqual({ color: "violet", glyph: "Cloud", display: "name" });
    act(() => renderer.unmount());
  });

  /** A board showing host badges: what drives the reads the sync rides on. */
  function showBoard() {
    function Probe() {
      useHostBadges(true);
      return null;
    }
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe)); });
    return () => act(() => renderer.unmount());
  }

  it("does nothing while no board shows host badges", async () => {
    vi.useFakeTimers();
    const reads = vi.fn(() => JSON.stringify([entry("studio", { color: "red", badgeDisplay: "name" })]));
    setRegistryReaderForTests(reads);
    const host = fakeHost();
    const stop = startHostAppearanceSync(host.client, { device: async () => DEVICE });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(host.rpc).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it("sends nothing before Paseo's list is read, then this device's set once and again only when it changes", async () => {
    vi.useFakeTimers();
    let stored: string | null = null;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    setRegistryReaderForTests(async () => {
      await gate;
      return stored;
    });
    const host = fakeHost([{ serverId: "studio", color: "emerald", icon: null }]);
    const stop = startHostAppearanceSync(host.client, { device: async () => DEVICE });
    const hide = showBoard();
    await act(async () => { await flush(); });
    // The list is still being read: an empty set now would clear what this device sent before.
    expect(hostChoices()).toBeNull();
    expect(host.rpc).not.toHaveBeenCalled();
    stored = JSON.stringify([entry("studio", { color: "red", icon: "cloud", badgeDisplay: "name" }), entry("mbp", { color: "none", badgeDisplay: "name" })]);
    await act(async () => {
      release();
      await flush();
    });
    // The host's records were read before this device's record was stamped and sent.
    expect(host.rpc.mock.calls.map(([def]) => (def as { name: string }).name)).toEqual([hostAppearancesRpc.name, publishHostAppearancesRpc.name]);
    expect(host.published).toEqual([{ device: DEVICE, entries: [{ serverId: "studio", color: "red", icon: "cloud" }] }]);
    // The board's reads that find the same set send nothing.
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(host.published).toHaveLength(1);
    stored = JSON.stringify([entry("studio", { color: "none", badgeDisplay: "name" })]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(host.published).toEqual([expect.anything(), { device: DEVICE, entries: [] }]);
    stop();
    stored = JSON.stringify([entry("studio", { color: "teal", badgeDisplay: "name" })]);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(host.published).toHaveLength(2);
    hide();
  });

  it("sends a set a host could not take on the next showing, and leaves the shared colours alone meanwhile", async () => {
    vi.useFakeTimers();
    setRegistryReaderForTests(() => JSON.stringify([entry("studio", { color: "red", badgeDisplay: "name" })]));
    const host = fakeHost([{ serverId: "mbp", color: "sky", icon: null }]);
    host.fail(true);
    const stop = startHostAppearanceSync(host.client, { device: async () => DEVICE });
    let hide = showBoard();
    await act(async () => { await flush(); });
    expect(host.published).toEqual([]);
    // The host did not answer its records: nothing is stamped or sent.
    expect(new Set(host.rpc.mock.calls.map(([def]) => (def as { name: string }).name))).toEqual(new Set([hostAppearancesRpc.name]));
    expect(hostBadgeOf(new Map(), "mbp", { appearance: { color: "none", badgeDisplay: "name" } })).toMatchObject({ color: "none" });
    hide();
    host.fail(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    hide = showBoard();
    await act(async () => { await flush(); });
    expect(host.published).toEqual([{ device: DEVICE, entries: [{ serverId: "studio", color: "red", icon: null }] }]);
    hide();
    stop();
  });

  it("pokes every host's sync on a showing, and one host stopping leaves the others", async () => {
    vi.useFakeTimers();
    setRegistryReaderForTests(() => JSON.stringify([entry("studio", { color: "red", badgeDisplay: "name" })]));
    const a = fakeHost();
    const b = fakeHost();
    const c = fakeHost();
    const stopA = startHostAppearanceSync(a.client, { device: async () => DEVICE });
    let hide = showBoard();
    await act(async () => { await flush(); });
    expect(a.published).toHaveLength(1);
    hide();
    // Two more hosts come up after the list was read: nothing read since tells them of a change.
    const stopB = startHostAppearanceSync(b.client, { device: async () => DEVICE });
    const stopC = startHostAppearanceSync(c.client, { device: async () => DEVICE });
    stopA();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    hide = showBoard();
    await act(async () => { await flush(); });
    const sent = [{ device: DEVICE, entries: [{ serverId: "studio", color: "red", icon: null }] }];
    expect(b.published).toEqual(sent);
    expect(c.published).toEqual(sent);
    expect(a.published).toHaveLength(1);
    hide();
    stopB();
    stopC();
  });

  it("lists only the hosts with a colour or an icon, in server id order", () => {
    const choices = new Map([
      ["b", { color: null, icon: "cloud" as const, display: "name" as const }],
      ["c", { color: null, icon: null, display: "icon" as const }],
      ["a", { color: "teal" as const, icon: null, display: "name" as const }],
    ]);
    expect(appearanceEntries(choices)).toEqual([{ serverId: "a", color: "teal", icon: null }, { serverId: "b", color: null, icon: "cloud" }]);
  });

  it("redraws a pill coloured through its host summary when only the shared colour changes", async () => {
    vi.useFakeTimers();
    // This device stored red for the studio; the host summary the board has carries the default.
    setRegistryReaderForTests(() => JSON.stringify([entry("studio", { color: "red", badgeDisplay: "name" })]));
    const drawn: string[] = [];
    function Pill() {
      const badges = useHostBadges(true);
      drawn.push(hostBadgeOf(badges, "studio", { appearance: { color: "none", badgeDisplay: "name" } }).color);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(Pill));
      await flush();
    });
    await act(async () => {
      setSharedHostAppearances([{ serverId: "studio", color: "blue", icon: null }]);
      await flush();
    });
    expect(drawn.at(-1)).toBe("blue");
    await act(async () => {
      setSharedHostAppearances([{ serverId: "studio", color: "emerald", icon: null }]);
      await flush();
    });
    expect(drawn.at(-1)).toBe("emerald");
    act(() => renderer.unmount());
  });
});
