import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn().mockResolvedValue({ state: "idle", entries: [], error: null }));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => rpc }));
import { useAgentUpdates, resetAgentUpdatesForTests } from "../../client/agent-updates";

import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";
vi.mock("react-native", async () => import("./helpers/rn-mock"));
import { setBoardAccess } from "../../client/tasks/board/access";
import { usePluginUpdateIndicator, useKnownPluginUpdate, usePendingRelease, desktopUpdateSurface, dismissRelease, recordPluginUpdate, resetUpdateIndicatorsForTests } from "../../client/tasks/board/update-indicator";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const newer = { state: "done" as const, source: "git" as const, current: "a", latest: "b", matches: false, checkedAt: 1,
  versions: { status: "available" as const, current: "1.0.0", latest: "1.1.0", currentBuild: 1, latestBuild: 2 },
  notes: { status: "missing" as const } };

function Indicator({ hostId, onChange }: { hostId: string; onChange(value: boolean): void }) {
  const available = usePluginUpdateIndicator(hostId, true);
  React.useEffect(() => onChange(available), [available, onChange]);
  return null;
}

describe("board update indicator", () => {
  afterEach(() => { resetUpdateIndicatorsForTests(); resetAgentUpdatesForTests(); vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

  it.each(["plugin", "agent"])("polls %s status after five idle minutes and every two seconds while checking", async (kind) => {
    vi.useFakeTimers();
    function Agent() { useAgentUpdates("one"); return null; }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(kind === "agent" ? <Agent /> : <Indicator hostId="one" onChange={vi.fn()} />); });
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(299_999); });
      expect(rpc).toHaveBeenCalledExactlyOnceWith({ action: "status" });
      rpc.mockResolvedValueOnce({ state: "checking", entries: [], error: null });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(rpc).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(rpc).toHaveBeenCalledTimes(3);
    } finally { act(() => renderer.unmount()); }
  });

  it("switches an idle agent poll to two seconds after a manual check", async () => {
    vi.useFakeTimers();
    let run!: () => Promise<void>;
    function Agent() { run = useAgentUpdates("one").run; return null; }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<Agent />); });
    try {
      rpc.mockResolvedValueOnce({ state: "checking", entries: [], error: null });
      await act(async () => { await run(); });
      expect(rpc).toHaveBeenLastCalledWith({ action: "check" });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(rpc).toHaveBeenCalledTimes(3);
      expect(rpc).toHaveBeenLastCalledWith({ action: "status" });
    } finally { act(() => renderer.unmount()); }
  });

  it("reports updates per host and retains known updates on failed checks", async () => {
    const first = vi.fn();
    const second = vi.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<><Indicator hostId="one" onChange={first} /><Indicator hostId="two" onChange={second} /></>); });
    await act(async () => { recordPluginUpdate("one", newer); });
    expect(first).toHaveBeenLastCalledWith(true);
    expect(second).toHaveBeenLastCalledWith(false);
    await act(async () => { recordPluginUpdate("one", { state: "failed" }); });
    expect(first).toHaveBeenLastCalledWith(true);
    await act(async () => { recordPluginUpdate("one", { ...newer, matches: true }); });
    expect(first).toHaveBeenLastCalledWith(false);
    await act(async () => { renderer.unmount(); });
  });

  it("hides cached owner release notes on downgrade", () => {
    function Pending() {
      const known = useKnownPluginUpdate("one");
      const release = usePendingRelease("one");
      return known ? release?.version ?? "stale" : release ? "stale" : null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      recordPluginUpdate("one", newer);
      renderer = TestRenderer.create(<Pending />);
    });
    try {
      expect(renderer.toJSON()).toBe("1.1.0");
      act(() => setBoardAccess("read"));
      expect(renderer.toJSON()).toBeNull();
      act(() => setBoardAccess("owner"));
      expect(renderer.toJSON()).toBe("1.1.0");
    } finally {
      act(() => renderer.unmount());
      setBoardAccess("owner");
    }
  });

  it("dismisses a build on one host without hiding another host or a later build", () => {
    function Pending({ host }: { host: string }) {
      return usePendingRelease(host)?.version ?? null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      recordPluginUpdate("a", newer);
      recordPluginUpdate("b", newer);
      dismissRelease("a", 2);
      recordPluginUpdate("a", newer);
      renderer = TestRenderer.create(<><Pending host="a" /><Pending host="b" /></>);
    });
    expect(renderer.toJSON()).toBe("1.1.0");
    act(() => recordPluginUpdate("a", { ...newer, versions: { ...newer.versions, latestBuild: 3 } }));
    expect(renderer.toJSON()).toEqual(["1.1.0", "1.1.0"]);
    act(() => renderer.unmount());
  });

  it.each([
    ["web", "MacIntel", "Macintosh", 5, false],
    ["web", "Linux", "Android", 1, false],
    ["web", "iPhone", "Mobile", 1, false],
    ["ios", "iPad", "iPad", 5, false],
    ["android", "Linux", "Android", 5, false],
    ["web", "Win32", "Windows", 5, true],
    ["web", "MacIntel", "Macintosh", 0, true],
  ])("gates %s %s %s with %i touch points", (os, platform, userAgent, maxTouchPoints, allowed) => {
    vi.stubGlobal("__rnMockOS", os);
    vi.stubGlobal("navigator", { platform, userAgent, maxTouchPoints });
    expect(desktopUpdateSurface()).toBe(allowed);
  });
});
