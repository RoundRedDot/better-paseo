import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
vi.mock("react-native", () => import("./helpers/rn-mock"));

import { DAEMON_REGISTRY_KEY, DEFAULT_HOST_BADGE, hostBadgeOf, parseRegistryBadges, resetHostBadgesForTests, setRegistryReaderForTests, useHostBadges } from "../../client/tasks/board/host-badges";

// A stored host list as Paseo writes it: the connections and credentials sit beside the appearance.
const entry = (serverId: string, appearance: unknown) => ({
  serverId,
  label: serverId,
  connections: [{ type: "directTcp", endpoint: "127.0.0.1:6767", password: "fixture-secret-not-real" }], // gitleaks:allow -- fake key
  appearance,
});

afterEach(() => {
  resetHostBadgesForTests();
  vi.useRealTimers();
});

describe("host badges from Paseo's host list", () => {
  it("keeps each host's colour, icon and badge display, and nothing else", () => {
    const badges = parseRegistryBadges(JSON.stringify([
      entry("studio", { color: "emerald", icon: "laptop", badgeDisplay: "icon" }),
      entry("mbp", { color: "none", badgeDisplay: null }),
    ]));
    expect(badges.get("studio")).toEqual({ color: "emerald", glyph: "Laptop", display: "icon" });
    // Untouched: the icon is Paseo's default, and the badge shows the name.
    expect(badges.get("mbp")).toEqual({ color: "none", glyph: "Server", display: "name" });
    expect(JSON.stringify([...badges])).not.toMatch(/fixture-secret|127\.0\.0\.1|directTcp/);
  });

  it("falls back as Paseo does: an unknown icon to the server, a bad appearance to the defaults", () => {
    const badges = parseRegistryBadges(JSON.stringify([
      entry("future", { color: "teal", icon: "quantum", badgeDisplay: "hidden" }),
      entry("odd", { color: "magenta", badgeDisplay: "name" }),
      entry("strict", { color: "red", badgeDisplay: "loud" }),
      { label: "no id", appearance: { color: "red", badgeDisplay: "name" } },
    ]));
    expect(badges.get("future")).toEqual({ color: "teal", glyph: "Server", display: "hidden" });
    expect(badges.has("odd")).toBe(false);
    expect(badges.has("strict")).toBe(false);
    expect(badges.size).toBe(1);
    expect(hostBadgeOf(badges, "odd")).toEqual(DEFAULT_HOST_BADGE);
    for (const raw of [null, "", "not json", "{}", "[1, null]"]) expect(parseRegistryBadges(raw).size).toBe(0);
  });

  it("prefers the appearance a host summary carries over the stored one", () => {
    const badges = parseRegistryBadges(JSON.stringify([entry("studio", { color: "emerald", badgeDisplay: "name" })]));
    expect(hostBadgeOf(badges, "studio", { appearance: { color: "blue", icon: "cloud", badgeDisplay: "icon" } })).toEqual({ color: "blue", glyph: "Cloud", display: "icon" });
    expect(hostBadgeOf(badges, "studio", { appearance: undefined })).toEqual({ color: "emerald", glyph: "Server", display: "name" });
  });

  it("tells a second board of a change one board's render found, after that render", async () => {
    vi.useFakeTimers();
    let stored = JSON.stringify([entry("studio", { color: "emerald", badgeDisplay: "name" })]);
    setRegistryReaderForTests(() => stored);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: Record<string, unknown> = {};
    function Probe(props: { name: string; tick: number }) {
      seen[props.name] = useHostBadges(true).get("studio");
      return null;
    }
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const both = (tick: number) => [React.createElement(Probe, { key: "a", name: "a", tick }), React.createElement(Probe, { key: "b", name: "b", tick: 0 })];
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(React.Fragment, null, ...both(0))); });
    stored = JSON.stringify([entry("studio", { color: "red", badgeDisplay: "icon" })]);
    // Past the look's throttle, before the poll: board a's next render looks.
    vi.setSystemTime(Date.now() + 1_000);
    await act(async () => { renderer.update(React.createElement(React.Fragment, null, ...both(1))); });
    expect(seen.a).toMatchObject({ color: "red" });
    expect(seen.b).toMatchObject({ color: "red" });
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/while rendering a different component/);
    act(() => renderer.unmount());
    errors.mockRestore();
  });

  it("follows a change Paseo writes while a board shows, and reads nothing while off", async () => {
    vi.useFakeTimers();
    let stored = JSON.stringify([entry("studio", { color: "emerald", badgeDisplay: "name" })]);
    const reads = vi.fn(() => stored);
    setRegistryReaderForTests(reads);
    let current: ReadonlyMap<string, unknown> = new Map();
    function Probe(props: { on: boolean }) {
      current = useHostBadges(props.on);
      return null;
    }
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe, { on: false })); });
    expect(reads).not.toHaveBeenCalled();
    act(() => renderer.update(React.createElement(Probe, { on: true })));
    expect(current.get("studio")).toMatchObject({ color: "emerald", display: "name" });
    const first = current;
    // A look that finds the same badges keeps the map.
    await act(async () => { vi.advanceTimersByTime(3_000); });
    expect(current).toBe(first);
    stored = JSON.stringify([entry("studio", { color: "red", icon: "cloud", badgeDisplay: "icon" })]);
    await act(async () => { vi.advanceTimersByTime(3_000); });
    expect(current.get("studio")).toEqual({ color: "red", glyph: "Cloud", display: "icon" });
    act(() => renderer.unmount());
    const count = reads.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(reads.mock.calls.length).toBe(count);
    expect(DAEMON_REGISTRY_KEY).toBe("@paseo:daemon-registry");
  });
});
