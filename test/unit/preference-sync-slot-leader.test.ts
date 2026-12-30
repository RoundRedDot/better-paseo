import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: vi.fn(() => ({ status: "loading", save: vi.fn(), reset: vi.fn(), reload: () => Promise.resolve() })),
}));

import { PreferenceSyncSlot } from "../../client/state/preference-sync-slot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Every plugin row mounts a slot, and one leads. While a
 * reader scrolls, the leader's row leaves the list over and over. On iOS each
 * slot that redrew for it was a synchronous re-render in the commit: with a
 * hundred rows mounted that cascaded into ~1900 nested updates per scroll and
 * 0.5-0.8 s stalls on the JS thread. A handover may only touch the slot that
 * leaves and the one that takes over.
 */
describe("PreferenceSyncSlot leader handover", () => {
  it("does not remount settings for each row of a rolling native window", async () => {
    const device = globalThis as { __rnMockOS?: string };
    const previous = device.__rnMockOS;
    device.__rnMockOS = "ios";
    const { useSettings } = await import("@getpaseo/plugin/client");
    const rows = (first: number) => React.createElement(React.Fragment, null,
      ...Array.from({ length: 16 }, (_, i) => React.createElement(PreferenceSyncSlot, { key: first + i })));
    let root!: ReactTestRenderer;
    try {
      await act(async () => { root = TestRenderer.create(rows(0)); });
      vi.mocked(useSettings).mockClear();
      for (let i = 1; i <= 12; i++) await act(async () => root.update(rows(i)));
      expect(useSettings).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
      device.__rnMockOS = previous;
    }
  });

  it("redraws only the new leader when the leader's row unmounts", async () => {
    const updates: string[] = [];
    // One root per row, as list cells are: unmounting one does not redraw the others.
    const roots = new Map<string, ReactTestRenderer>();
    const mount = async (id: string) => {
      await act(async () => {
        roots.set(id, TestRenderer.create(React.createElement(React.Profiler, {
          id,
          onRender: (_id: string, phase: string) => { if (phase !== "mount") updates.push(id); },
        }, React.createElement(PreferenceSyncSlot))));
      });
    };
    const unmount = async (id: string) => {
      await act(async () => roots.get(id)!.unmount());
      roots.delete(id);
    };
    for (const id of ["a", "b", "c", "d", "e"]) await mount(id);
    updates.length = 0;

    // "a" mounted first and leads; scrolling takes its row away.
    await unmount("a");
    expect(updates).toEqual(["e"]);

    updates.length = 0;
    // A new row arriving does not move the lead, and a follower leaving redraws no one.
    await mount("f");
    await unmount("d");
    expect(updates).toEqual([]);

    for (const id of [...roots.keys()]) await unmount(id);
  });
});
