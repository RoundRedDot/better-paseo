import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: vi.fn() }));

// The DOM is a system boundary: a tree of elements, each composer a textarea
// that is on screen unless its tab or pane is hidden.
class FakeElement {
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  constructor(public marked = false, public shown = true) {}
  add(...children: FakeElement[]) {
    for (const child of children) { child.parentElement = this; this.children.push(child); }
    return this;
  }
  querySelectorAll(): FakeElement[] {
    return this.children.flatMap((child) => [...(child.marked ? [child] : []), ...child.querySelectorAll()]);
  }
  querySelector(): null { return null; }
  getClientRects() {
    for (let node: FakeElement | null = this; node; node = node.parentElement) if (!node.shown) return [];
    return [{}];
  }
}
class FakeTextArea extends FakeElement {}
Object.assign(globalThis, { HTMLTextAreaElement: FakeTextArea, HTMLInputElement: class {} });
const { nearestComposer } = await import("../../client/components/selection-actions");

describe("Add to chat target", () => {
  it("takes the composer of the selection's own chat, not a hidden tab's that comes first", () => {
    const hiddenTab = new FakeElement(false, false);
    const hiddenComposer = new FakeTextArea(true);
    hiddenTab.add(new FakeElement().add(hiddenComposer));
    const timeline = new FakeElement();
    const selection = new FakeElement();
    timeline.add(new FakeElement().add(selection));
    const ownComposer = new FakeTextArea(true);
    const shownTab = new FakeElement().add(timeline, ownComposer);
    const otherPane = new FakeElement().add(new FakeTextArea(true));
    new FakeElement().add(hiddenTab, shownTab, otherPane);

    expect(nearestComposer(selection as unknown as Element)).toBe(ownComposer);
  });

  it.each(["data-bcnocomposer", "data-bccomposer", "data-testid"])(
    "never searches outside a %s boundary when its composer is missing", (attribute) => {
      const selection = new FakeElement();
      const pane = Object.assign(new FakeElement().add(selection), {
        hasAttribute: (name: string) => name === attribute,
      });
      Object.assign(selection, {
        closest: (selector: string) => selector.includes(attribute === "data-testid" ? 'data-testid^="workspace-pane-"' : attribute) ? pane : null,
      });
      new FakeElement().add(pane, new FakeElement().add(new FakeTextArea(true)));
      expect(nearestComposer(selection as unknown as Element)).toBeNull();
    },
  );

  it("finds nothing when every composer is hidden", () => {
    const selection = new FakeElement();
    new FakeElement().add(selection, new FakeElement(false, false).add(new FakeTextArea(true)));
    expect(nearestComposer(selection as unknown as Element)).toBeNull();
    expect(nearestComposer(null)).toBeNull();
  });
});

describe("rich prompt editor", () => {
  class Editor extends FakeElement {
    isContentEditable = true;
    hasAttribute(name: string) { return name === "data-prompt-editor"; }
    ownerDocument = { getSelection: () => null };
    childNodes = [{ textContent: "Keep this draft" }];
    focus = vi.fn();
    dispatchEvent = vi.fn(() => false);
  }

  it("pastes plain text into the current editor, preserving its draft and the neighboring pane", async () => {
    const { insertIntoComposer } = await import("../../client/components/selection-actions");
    const selection = new FakeElement();
    const editor = new Editor(true);
    const other = new Editor(true);
    new FakeElement().add(other, new FakeElement().add(selection, editor));
    const setData = vi.fn();
    vi.stubGlobal("HTMLElement", Editor);
    vi.stubGlobal("DataTransfer", class { setData = setData; });
    vi.stubGlobal("ClipboardEvent", class { constructor(public type: string, public init: ClipboardEventInit) {} });
    try {
      expect(insertIntoComposer("Quote", selection as unknown as Element)).toBe(true);
      expect(setData).toHaveBeenCalledWith("text/plain", "\n\nQuote\n");
      expect(editor.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "paste" }));
      expect(other.focus).not.toHaveBeenCalled();
      editor.childNodes = [{ textContent: "" }];
      expect(insertIntoComposer("Quote", selection as unknown as Element)).toBe(true);
      expect(setData).toHaveBeenLastCalledWith("text/plain", "Quote\n");
      editor.isContentEditable = false;
      expect(insertIntoComposer("Denied", selection as unknown as Element)).toBe(false);
      expect(editor.dispatchEvent).toHaveBeenCalledTimes(2);
      expect(other.dispatchEvent).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
