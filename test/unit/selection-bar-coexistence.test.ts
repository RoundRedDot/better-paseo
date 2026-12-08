import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => null, useRpc: () => vi.fn() }));

const { avoidOverlappingPopovers } = await import("../../client/components/selection-actions");
import type { FloatingBox } from "../../client/components/selection-actions";

describe("avoidOverlappingPopovers", () => {
  const anchor = { top: 200, bottom: 222 };
  const box = { left: 300, top: 162, width: 180, height: 30 };

  it("keeps the default position above the selection when nothing overlaps", () => {
    expect(avoidOverlappingPopovers(box, anchor, [], 800)).toEqual({ top: 162, below: false });
    const farAway: FloatingBox = { left: 20, top: 160, right: 200, bottom: 192 };
    expect(avoidOverlappingPopovers(box, anchor, [farAway], 800)).toEqual({ top: 162, below: false });
  });

  it("moves below the selection when another plugin toolbar occupies the space above", () => {
    const annotations: FloatingBox = { left: 280, top: 158, right: 500, bottom: 194 };
    expect(avoidOverlappingPopovers(box, anchor, [annotations], 800)).toEqual({ top: 230, below: true });
  });

  it("stacks above the competing toolbar when there is no room below the selection", () => {
    const lowAnchor = { top: 760, bottom: 782 };
    const lowBox = { left: 300, top: 722, width: 180, height: 30 };
    const annotations: FloatingBox = { left: 290, top: 720, right: 510, bottom: 754 };
    expect(avoidOverlappingPopovers(lowBox, lowAnchor, [annotations], 800)).toEqual({ top: 682, below: false });
  });

  it("stacks below the competing toolbar when neither above nor below the selection is free", () => {
    const highAnchor = { top: 44, bottom: 64 };
    const highBox = { left: 300, top: 72, width: 180, height: 30 };
    const annotations: FloatingBox = { left: 280, top: 70, right: 500, bottom: 104 };
    expect(avoidOverlappingPopovers(highBox, highAnchor, [annotations], 800)).toEqual({ top: 112, below: true });
  });
});
