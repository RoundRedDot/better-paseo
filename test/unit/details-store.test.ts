import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BlockEntry, DetailsState } from "../../client/details/contracts";
import { registerBlock } from "../../client/details/block-registry";
import { MARKER_LINGER_MS, claimHostLease, detailsApi, keepFrameMemory, readDetails, useDetails, useMarkerPhase } from "../../client/details/details-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function entry(id: string, agentId: string, options: Partial<BlockEntry> = {}): BlockEntry {
  return {
    id,
    agentId,
    at: 1,
    kind: "tool",
    seq: 0,
    navigable: true,
    hasBody: true,
    mounted: true,
    title: id,
    titleMono: false,
    subtitle: [],
    icon: "file",
    readsImage: false,
    render: () => null,
    copies: () => [],
    ...options,
  };
}

describe("details store", () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("pins only the current agent's panel through navigation until it closes", () => {
    vi.useFakeTimers();
    const agent = "pin-panel";
    detailsApi.open(agent, "file", { form: "side" });
    detailsApi.togglePin(agent);
    detailsApi.open(agent, "next", { push: true });
    expect(readDetails(agent).pinned).toBe(true);
    expect(readDetails("other-agent").pinned).not.toBe(true);
    detailsApi.close(agent);
    detailsApi.open(agent, "next", { form: "side" });
    expect(readDetails(agent).pinned).toBe(false);
    detailsApi.close(agent, { clearMarker: true });
  });

  it("docks a panel opened at the side, keeps it docked while stepping, and not on a later plain open", () => {
    const agentId = "details-docked";
    const registrations = [
      registerBlock(entry("one", agentId, { seq: 1 })),
      registerBlock(entry("two", agentId, { seq: 2 })),
    ];
    let state!: DetailsState;
    function StateProbe() {
      state = useDetails(agentId);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(StateProbe)); });

    act(() => { detailsApi.open(agentId, "one"); });
    expect(state.docked).toBe(false);
    act(() => { detailsApi.open(agentId, "one", { form: "side" }); });
    expect(state.docked).toBe(true);
    act(() => { detailsApi.step(agentId, 1); });
    expect(state).toMatchObject({ openId: "two", docked: true });
    act(() => { detailsApi.close(agentId); });
    // Still docked while the exit plays, so the closing panel keeps its form.
    expect(state).toMatchObject({ openId: null, docked: true });
    act(() => { detailsApi.open(agentId, "one"); });
    expect(state.docked).toBe(false);
    act(() => { detailsApi.open(agentId, "two", { form: "floating" }); });
    expect(state.docked).toBe(false);

    act(() => renderer.unmount());
    registrations.forEach((registration) => registration.release());
  });

  it("opens, changes fields, steps over inert entries, and stops at the ends", () => {
    const agentId = "details-api";
    const openFirst = vi.fn();
    const openNext = vi.fn();
    const registrations = [
      registerBlock(entry("first", agentId, { seq: 1, onOpen: openFirst })),
      registerBlock(entry("merged-member", agentId, { seq: 2, navigable: false })),
      registerBlock(entry("inert", agentId, { seq: 3, hasBody: false })),
      registerBlock(entry("next", agentId, { seq: 4, onOpen: openNext })),
    ];
    let state!: DetailsState;
    function StateProbe() {
      state = useDetails(agentId);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(StateProbe)); });

    act(() => { detailsApi.open(agentId, "first", { detent: "full", form: "side" }); });
    expect(state.openId).toBe("first");
    expect(state.detent).toBe("full");
    expect(state.form).toBe("side");
    expect(openFirst).toHaveBeenCalledTimes(1);
    act(() => { detailsApi.open(agentId, "first"); });
    expect(openFirst).toHaveBeenCalledTimes(1);

    act(() => { detailsApi.step(agentId, 1); });
    expect(state.openId).toBe("next");
    expect(state.lingerId).toBe("first");
    expect(openNext).toHaveBeenCalledTimes(1);
    act(() => { detailsApi.step(agentId, 1); });
    expect(state.openId).toBe("next");
    act(() => { detailsApi.step(agentId, -1); });
    expect(state.openId).toBe("first");

    act(() => {
      detailsApi.setDetent(agentId, "fit");
      detailsApi.setFullscreen(agentId, true);
      detailsApi.setForm(agentId, "floating");
    });
    expect(state).toMatchObject({ detent: "fit", fullscreen: true, form: "floating" });
    act(() => { detailsApi.close(agentId); });
    expect(state.openId).toBeNull();
    expect(state.lingerId).toBe("first");

    act(() => { renderer.unmount(); });
    registrations.forEach((registration) => registration.release());
  });

  it("keeps the current marker on and lingers only the previous row for 1.2 seconds", () => {
    vi.useFakeTimers();
    const agentId = "details-markers";
    const renders = { a: 0, b: 0, other: 0 };
    const phases: Record<string, string> = {};

    function Marker({ id }: { id: keyof typeof renders }) {
      phases[id] = useMarkerPhase(agentId, id);
      renders[id] += 1;
      return React.createElement("Marker", { phase: phases[id] });
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(Marker, { id: "a" }),
        React.createElement(Marker, { id: "b" }),
        React.createElement(Marker, { id: "other" }),
      ));
    });
    const initial = { ...renders };

    act(() => { detailsApi.open(agentId, "a"); });
    expect(phases.a).toBe("on");
    expect(renders.a).toBe(initial.a + 1);
    expect(renders.b).toBe(initial.b);
    expect(renders.other).toBe(initial.other);

    const afterA = { ...renders };
    act(() => { detailsApi.open(agentId, "b"); });
    expect(phases.a).toBe("linger");
    expect(phases.b).toBe("on");
    expect(renders.a).toBe(afterA.a + 1);
    expect(renders.b).toBe(afterA.b + 1);
    expect(renders.other).toBe(initial.other);
    expect(MARKER_LINGER_MS).toBe(1200);

    act(() => { vi.advanceTimersByTime(MARKER_LINGER_MS - 1); });
    expect(phases.a).toBe("linger");
    act(() => { vi.advanceTimersByTime(1); });
    expect(phases.a).toBe("off");
    expect(phases.b).toBe("on");
    expect(renders.other).toBe(initial.other);

    act(() => { detailsApi.close(agentId); });
    expect(phases.b).toBe("linger");
    act(() => { vi.advanceTimersByTime(MARKER_LINGER_MS); });
    expect(phases.b).toBe("off");
    expect(renders.other).toBe(initial.other);
    act(() => { renderer.unmount(); });
  });

  it("clears the marker immediately but keeps an independent host through the exit", () => {
    vi.useFakeTimers();
    const agentId = "details-independent-exit";
    let state!: DetailsState;
    let phase = "";
    function Probe() {
      state = useDetails(agentId);
      phase = useMarkerPhase(agentId, "work");
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe)); });
    act(() => { detailsApi.open(agentId, "work", { independent: true }); });
    act(() => { detailsApi.close(agentId, { clearMarker: true }); });
    expect(state).toMatchObject({ openId: null, lingerId: null, independent: true });
    expect(phase).toBe("off");
    act(() => { vi.advanceTimersByTime(180); });
    expect(state.independent).toBe(true);
    act(() => { detailsApi.open(agentId, "work", { independent: true }); });
    act(() => { vi.advanceTimersByTime(MARKER_LINGER_MS); });
    expect(state).toMatchObject({ openId: "work", independent: true });
    act(() => { detailsApi.close(agentId, { clearMarker: true }); });
    act(() => { vi.advanceTimersByTime(MARKER_LINGER_MS); });
    expect(state).toMatchObject({ openId: null, independent: false });
    act(() => renderer.unmount());
  });

  it("keeps the view a link inside the panel opened over, and returns to it as it was left", () => {
    const agentId = "details-back";
    const registrations = [
      registerBlock(entry("work", agentId, { navigable: false })),
      registerBlock(entry("file-a", agentId, { navigable: false })),
      registerBlock(entry("file-b", agentId, { navigable: false })),
    ];
    detailsApi.open(agentId, "work", { independent: true, navigable: false, form: "side" });
    detailsApi.setFullscreen(agentId, true);
    detailsApi.open(agentId, "file-a", { navigable: false, detent: "full", push: true });
    expect(readDetails(agentId)).toMatchObject({ openId: "file-a", independent: true, detent: "full" });
    expect(readDetails(agentId).back?.map((frame) => frame.id)).toEqual(["work"]);
    // The shell records the work view's scroll as it lets go of it; never scrolled is its top.
    const memory = { pinned: false, maximized: false, placed: false, popped: false, box: null, wrap: null, offset: 180, tail: false };
    expect(keepFrameMemory(agentId, "work", memory)).toBe(true);
    expect(keepFrameMemory(agentId, "file-b", memory)).toBe(false);

    detailsApi.open(agentId, "file-b", { navigable: false, detent: "full", push: true });
    expect(readDetails(agentId).back?.map((frame) => frame.id)).toEqual(["work", "file-a"]);
    keepFrameMemory(agentId, "file-a", { ...memory, offset: 0, tail: true });
    expect(readDetails(agentId).back?.[1]?.memory).toMatchObject({ offset: 0, tail: false });

    expect(detailsApi.back(agentId)).toBe(true);
    expect(readDetails(agentId)).toMatchObject({ openId: "file-a", restored: { id: "file-a" } });
    expect(detailsApi.back(agentId)).toBe(true);
    expect(readDetails(agentId)).toMatchObject({
      openId: "work", independent: true, fullscreen: true, docked: true, back: [],
      restored: { id: "work", memory: { offset: 180, tail: false } },
    });
    expect(detailsApi.back(agentId)).toBe(false);
    expect(readDetails(agentId).openId).toBe("work");

    // An open from anywhere else, and a close, start afresh.
    detailsApi.open(agentId, "file-a", { push: true });
    detailsApi.open(agentId, "file-b");
    expect(readDetails(agentId).back).toEqual([]);
    detailsApi.open(agentId, "file-a", { push: true });
    detailsApi.close(agentId);
    expect(readDetails(agentId).back).toEqual([]);
    expect(detailsApi.back(agentId)).toBe(false);

    // Opening a view already on the stack returns to it rather than stacking it twice.
    detailsApi.open(agentId, "work");
    detailsApi.open(agentId, "file-a", { push: true });
    detailsApi.open(agentId, "file-b", { push: true });
    detailsApi.open(agentId, "work", { push: true });
    expect(readDetails(agentId)).toMatchObject({ openId: "work", back: [] });
    detailsApi.close(agentId);
    registrations.forEach((registration) => registration.release());
  });

  it("hands the host lease to the next claimant and notifies subscribers", () => {
    const agentId = "details-lease";
    const first = claimHostLease(agentId, "slot-1");
    const second = claimHostLease(agentId, "slot-2");
    const changed = vi.fn();
    second.subscribe(changed);

    expect(first.held()).toBe(true);
    expect(second.held()).toBe(false);
    first.release();
    expect(first.held()).toBe(false);
    expect(second.held()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    second.release();
    expect(second.held()).toBe(false);
  });
  it("rechecks a retained tab when a preview opens work before the hidden layout arrives", () => {
    const agentId = "details-retained-tab";
    let shown = true;
    const tab = claimHostLease(agentId, "row", true, () => shown);
    const preview = claimHostLease(agentId, "row", false, () => true);
    expect(tab.held()).toBe(true);
    shown = false;
    detailsApi.open(agentId, "work", { independent: true });
    expect(preview.held()).toBe(true);
    expect(tab.held()).toBe(false);
    shown = true;
    preview.release();
    expect(tab.held()).toBe(true);
    tab.release();
    detailsApi.close(agentId, { clearMarker: true });
  });

  it("moves the shell from a retained hidden host without losing the open view", () => {
    const agentId = "details-hidden-lease";
    const hidden = claimHostLease(agentId, "retained", false);
    const visible = claimHostLease(agentId, "visible");
    const other = claimHostLease(agentId, "other", false);
    const changed = vi.fn();
    const unsubscribe = visible.subscribe(changed);
    detailsApi.open(agentId, "work", { independent: true });
    expect(visible.held()).toBe(true);
    expect(hidden.held()).toBe(false);

    hidden.setEligible(true);
    expect(visible.held()).toBe(true);
    expect(changed).not.toHaveBeenCalled();
    visible.setEligible(false);
    expect(hidden.held()).toBe(true);
    expect(visible.held()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);

    hidden.setEligible(false);
    expect(hidden.held()).toBe(false);
    expect(readDetails(agentId).openId).toBe("work");
    other.setEligible(true);
    expect(other.held()).toBe(true);
    expect(readDetails(agentId).openId).toBe("work");

    unsubscribe();
    [hidden, visible, other].forEach((claim) => claim.release());
    detailsApi.close(agentId, { clearMarker: true });
  });
});
