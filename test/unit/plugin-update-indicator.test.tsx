import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn(async () => ({ state: "idle" as const })));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => rpc }));
vi.mock("../../client/agent-updates", () => ({ useAgentUpdates: () => ({ state: { entries: [] } }) }));

import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";
vi.mock("react-native", async () => import("./helpers/rn-mock"));
import { usePluginUpdateIndicator, usePendingRelease, desktopUpdateSurface, dismissRelease, recordPluginUpdate, resetUpdateIndicatorsForTests } from "../../client/tasks/board/update-indicator";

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
  afterEach(() => { resetUpdateIndicatorsForTests(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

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
