import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
import { bindTimelineSpace } from "../../client/details/shell/web-layer";

afterEach(() => { delete (globalThis as { __rnMockOS?: string }).__rnMockOS; });

describe("desktop timeline space", () => {
  it("reserves and updates space on a non-overflowing host list, then restores its inline style", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    let padding = "16px";
    let priority = "important";
    const doc = { defaultView: { getComputedStyle: () => ({ overflowY: "auto", paddingRight: "16px" }) } };
    const content = { ownerDocument: doc, closest: () => null, style: {
      getPropertyValue: () => padding, getPropertyPriority: () => priority,
      setProperty: (_key: string, value: string, rank: string) => { padding = value; priority = rank; },
      removeProperty: () => { padding = ""; },
    } };
    const scroller = { ownerDocument: doc, parentElement: null, firstElementChild: content,
      scrollHeight: 600, clientHeight: 600, matches: () => true };
    const reservation = bindTimelineSpace({ parentElement: scroller });
    reservation.setWidth(420);
    expect(padding).toBe("calc(16px + 420px)");
    expect(priority).toBe("important");
    reservation.setWidth(500);
    expect(padding).toBe("calc(16px + 500px)");
    reservation.release();
    expect(padding).toBe("16px");
    expect(priority).toBe("important");
  });

  it("shares the timeline inset with visible dock lanes and releases their own inline styles", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const lane = (visible = true) => ({
      closest: (): unknown => pane,
      getClientRects: () => visible ? [{}] : [],
      style: {
        getPropertyValue: () => "", getPropertyPriority: () => "",
        setProperty: vi.fn(), removeProperty: vi.fn(),
      },
    });
    const composer = lane();
    const tracks = lane();
    const hidden = lane(false);
    const nested = lane();
    const other = { ...lane(), closest: () => null };
    const pane = { querySelectorAll: () => [composer, tracks, hidden, nested, other] };
    const doc = { defaultView: { getComputedStyle: () => ({ overflowY: "auto", paddingRight: "60px" }) } };
    const content = { ownerDocument: doc, closest: () => pane, contains: (node: unknown) => node === nested, style: lane().style };
    const scroller = { ownerDocument: doc, firstElementChild: content, matches: () => true };
    const reservation = bindTimelineSpace({ parentElement: scroller });
    reservation.setWidth(420);
    reservation.setWidth(500);
    reservation.release();
    for (const { style } of [composer, tracks]) {
      expect(style.setProperty.mock.calls).toEqual([
        ["padding-right", "calc(60px + 420px)", "important"],
        ["padding-right", "calc(60px + 500px)", "important"],
      ]);
      expect(style.removeProperty).toHaveBeenCalledWith("padding-right");
    }
    for (const { style } of [hidden, nested, other]) {
      expect(style.setProperty).not.toHaveBeenCalled();
      expect(style.removeProperty).not.toHaveBeenCalled();
    }
  });
});
