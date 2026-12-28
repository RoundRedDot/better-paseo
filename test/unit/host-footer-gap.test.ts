import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));

import { MAX_CORRECTION, hostFooterGap, isImmediatelyBeforeHostFooter, useHostFooterGapCorrection, useIsImmediatelyBeforeHostFooter } from "../../client/components/host-footer-gap";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A page in document order: each element has a box, maybe a parent row. */
interface Fake { id: string; top: number; height: number; row?: Fake; testId?: string; isRow?: boolean }
function page(elements: Fake[]) {
  const index = (element: Fake) => elements.indexOf(element);
  const wrap = (element: Fake): unknown => ({
    getAttribute: (key: string) => key === "data-testid" ? element.testId : null,
    getBoundingClientRect: () => ({ top: element.top, bottom: element.top + element.height, height: element.height }),
    closest: (selector: string) => selector === "[data-history-row-id]" && element.row ? wrap(element.row) : null,
    compareDocumentPosition: (other: { __fake: Fake }) => index(other.__fake) > index(element) ? 4 : 2,
    contains: (other: { __fake: Fake }) => other.__fake.row === element,
    __fake: element,
  });
  const cache = new Map(elements.map((element) => [element, wrap(element)]));
  const doc = {
    querySelectorAll: (selector: string) => elements.filter((element) =>
      selector === "[data-history-row-id]" ? element.isRow : selector.split(", ").some((one) => one === `[data-testid="${element.testId}"]`))
      .map((element) => cache.get(element)),
  };
  return { node: (element: Fake) => cache.get(element) as never, doc: doc as never };
}

describe("hostFooterGap", () => {
  it("reads the gap to the footer in the reply's own row (a turn in history)", () => {
    const row: Fake = { id: "row", top: 0, height: 120, isRow: true };
    const ours: Fake = { id: "ours", top: 60, height: 24, row };
    const host: Fake = { id: "host", top: 120, height: 32, row, testId: "turn-footer" };
    const { node, doc } = page([row, ours, host]);
    expect(hostFooterGap(node(ours), doc)).toEqual({ distance: 36, itemsFirst: false });
  });

  it("reads the gap to the list's own footer under the newest row", () => {
    const row: Fake = { id: "row", top: 0, height: 84, isRow: true };
    const ours: Fake = { id: "ours", top: 60, height: 24, row };
    const host: Fake = { id: "host", top: 88, height: 32, testId: "turn-footer" };
    const { node, doc } = page([row, ours, host]);
    expect(hostFooterGap(node(ours), doc)).toEqual({ distance: 4, itemsFirst: false });
  });

  it("reads nothing when a row with content sits between: that row carries the footer", () => {
    const row: Fake = { id: "row", top: 0, height: 100, isRow: true };
    const ours: Fake = { id: "ours", top: 60, height: 24, row };
    const call: Fake = { id: "call", top: 100, height: 40, isRow: true };
    const host: Fake = { id: "host", top: 160, height: 32, testId: "turn-footer" };
    const { node, doc } = page([row, ours, call, host]);
    expect(hostFooterGap(node(ours), doc)).toBeNull();
  });

  it("reads the gap to other plugins' chat footer items that sit before the list's footer", () => {
    const row: Fake = { id: "row", top: 0, height: 84, isRow: true };
    const ours: Fake = { id: "ours", top: 60, height: 24, row };
    const items: Fake = { id: "items", top: 88, height: 54, testId: "plugin-chat-footer-items" };
    const host: Fake = { id: "host", top: 142, height: 32, testId: "turn-footer" };
    const { node, doc } = page([row, ours, items, host]);
    expect(hostFooterGap(node(ours), doc)).toEqual({ distance: 4, itemsFirst: true });
    // Items that render nothing leave the gap to the host's footer.
    const none: Fake = { ...items, height: 0 };
    const empty = page([row, ours, none, { ...host, top: 88 }]);
    expect(hostFooterGap(empty.node(ours), empty.doc)).toEqual({ distance: 4, itemsFirst: false });
  });

  it("passes over an empty row between, and reads nothing with no footer yet or from a hidden row", () => {
    const row: Fake = { id: "row", top: 0, height: 84, isRow: true };
    const ours: Fake = { id: "ours", top: 60, height: 24, row };
    const empty: Fake = { id: "empty", top: 84, height: 0, isRow: true };
    const host: Fake = { id: "host", top: 104, height: 32, testId: "turn-footer" };
    expect(hostFooterGap(page([row, ours, empty, host]).node(ours), page([row, ours, empty, host]).doc)).toEqual({ distance: 20, itemsFirst: false });
    const alone = page([row, ours]);
    expect(hostFooterGap(alone.node(ours), alone.doc)).toBeNull();
    const hidden: Fake = { ...ours, height: 0 };
    const off = page([row, hidden, host]);
    expect(hostFooterGap(off.node(hidden), off.doc)).toBeNull();
  });

  it("detects when a visible row sits immediately before plugin-chat-footer-items or turn-footer (#159)", () => {
    const row: Fake = { id: "row", top: 0, height: 40, isRow: true };
    const card: Fake = { id: "card", top: 0, height: 40, row };
    const items: Fake = { id: "items", top: 44, height: 24, testId: "plugin-chat-footer-items" };
    const host: Fake = { id: "host", top: 72, height: 32, testId: "turn-footer" };
    const direct = page([row, card, items, host]);
    expect(isImmediatelyBeforeHostFooter(direct.node(card), direct.doc)).toBe(true);
    const nextRow: Fake = { id: "next", top: 56, height: 40, isRow: true };
    const withBetween = page([row, card, nextRow, items, host]);
    expect(isImmediatelyBeforeHostFooter(withBetween.node(card), withBetween.doc)).toBe(false);
    expect(isImmediatelyBeforeHostFooter(null, direct.doc)).toBe(false);
  });
});

describe("useHostFooterGapCorrection", () => {
  const globals = globalThis as { __rnMockOS?: string; document?: unknown; requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
  afterEach(() => {
    delete globals.__rnMockOS; delete globals.document; delete globals.requestAnimationFrame; delete globals.cancelAnimationFrame;
  });

  it("moves the row until the host footer sits at the target, within its bound", () => {
    globals.__rnMockOS = "web";
    const frames: Array<() => void> = [];
    globals.requestAnimationFrame = (callback: () => void) => frames.push(callback);
    globals.cancelAnimationFrame = () => {};
    // The host's footer moves with the row's bottom margin, which the correction lowers.
    const layout = { correction: 0, modelGap: 36 };
    const row: Fake = { id: "row", top: 0, height: 120, isRow: true };
    const ours: Fake = { id: "ours", top: 60, height: 24, row };
    const host: Fake = { id: "host", top: 0, height: 32, row, testId: "turn-footer" };
    Object.defineProperty(host, "top", { get: () => 84 + layout.modelGap - layout.correction });
    const { node, doc } = page([row, ours, host]);
    globals.document = doc;
    const ref = { current: node(ours) };
    const seen: number[] = [];
    function Probe() {
      const { correction } = useHostFooterGapCorrection(ref, true, 4);
      layout.correction = correction;
      seen.push(correction);
      return null;
    }
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe)); });
    for (let i = 0; i < 5 && frames.length; i++) act(() => { frames.splice(0).forEach((frame) => frame()); });
    expect(seen.at(-1)).toBe(32);
    // A far larger reading is not this footer's: the correction stops at its bound.
    layout.modelGap = 200;
    layout.correction = 0;
    act(() => renderer.update(React.createElement(Probe)));
    for (let i = 0; i < 5 && frames.length; i++) act(() => { frames.splice(0).forEach((frame) => frame()); });
    expect(Math.abs(seen.at(-1)!)).toBeLessThanOrEqual(MAX_CORRECTION);
    act(() => renderer.unmount());
  });

  it("stays 0 off web", () => {
    globals.__rnMockOS = "ios";
    let value = -1;
    function Probe() { value = useHostFooterGapCorrection({ current: null }, true, 4).correction; return null; }
    act(() => { TestRenderer.create(React.createElement(Probe)); });
    expect(value).toBe(0);
  });

  it("re-checks on subsequent frames when the host footer mounts after the last tool row (I2)", () => {
    globals.__rnMockOS = "web";
    const frames: Array<() => void> = [];
    globals.requestAnimationFrame = (callback: () => void) => frames.push(callback);
    globals.cancelAnimationFrame = () => {};
    const row: Fake = { id: "row", top: 0, height: 40, isRow: true };
    const card: Fake = { id: "card", top: 0, height: 40, row };
    const host: Fake = { id: "host", top: 44, height: 32, testId: "turn-footer" };
    // Frame 1: footer not mounted yet.
    const before = page([row, card]);
    globals.document = before.doc;
    const ref = { current: before.node(card) };
    let immediate = false;
    function Probe() { immediate = useIsImmediatelyBeforeHostFooter(ref, true); return null; }
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(Probe)); });
    expect(immediate).toBe(false);
    act(() => { frames.splice(0).forEach((frame) => frame()); });
    expect(immediate).toBe(false);
    expect(frames.length).toBe(1);
    // Frame 2: host footer mounts below the card with no stream row between.
    const after = page([row, card, host]);
    globals.document = after.doc;
    ref.current = after.node(card);
    act(() => { frames.splice(0).forEach((frame) => frame()); });
    expect(immediate).toBe(true);
    expect(frames.length).toBe(0);
    act(() => renderer.unmount());
  });
});
