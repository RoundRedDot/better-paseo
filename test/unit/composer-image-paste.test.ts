import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => null, useRpc: () => vi.fn() }));

const { dataUriFile, pasteImagesIntoComposer } = await import("../../client/components/selection-actions");

// The composer's own paste listener: it takes image files and cancels the paste, as Paseo's does.
function fakeComposer(takesImages: boolean) {
  class FakeTextArea {
    pasted: File[] = [];
    focused = false;
    getClientRects() { return [{}]; }
    focus() { this.focused = true; }
    dispatchEvent(event: { type: string; clipboardData: FakeTransfer; preventDefault(): void; defaultPrevented: boolean }) {
      const files = event.clipboardData.items.map((item) => item.file).filter((file) => file.type.startsWith("image/"));
      if (event.type === "paste" && takesImages && files.length > 0) {
        this.pasted = files;
        event.preventDefault();
      }
      return !event.defaultPrevented;
    }
  }
  class FakeTransfer {
    items: Array<{ kind: "file"; file: File }> & { add?: (file: File) => void } = Object.assign([], {});
    constructor() {
      const items = this.items;
      (items as { add?: (file: File) => void }).add = (file: File) => { items.push({ kind: "file", file }); };
    }
  }
  class FakeClipboardEvent {
    type: string; clipboardData: FakeTransfer; defaultPrevented = false;
    constructor(type: string, init: { clipboardData: FakeTransfer }) { this.type = type; this.clipboardData = init.clipboardData; }
    preventDefault() { this.defaultPrevented = true; }
  }
  const input = new FakeTextArea();
  vi.stubGlobal("HTMLTextAreaElement", FakeTextArea);
  vi.stubGlobal("HTMLInputElement", class {});
  vi.stubGlobal("DataTransfer", FakeTransfer);
  vi.stubGlobal("ClipboardEvent", FakeClipboardEvent);
  const from = { querySelectorAll: () => [input], parentElement: null } as unknown as Element;
  return { input, from };
}

const PNG = "data:image/png;base64,iVBORw0KGgo=";

afterEach(() => { vi.unstubAllGlobals(); });

describe("quoting reply images into the composer", () => {
  it("turns a data URI into a file named after its path", async () => {
    const file = dataUriFile(PNG, "/Users/dev/shots/cover.png")!;
    expect(file.name).toBe("cover.png");
    expect(file.type).toBe("image/png");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(dataUriFile("not a data uri", "a.png")).toBeNull();
  });

  it("hands the images to the composer as a paste and reports that it took them", () => {
    const { input, from } = fakeComposer(true);
    const file = dataUriFile(PNG, "cover.png")!;
    expect(pasteImagesIntoComposer([file], from)).toBe(true);
    expect(input.focused).toBe(true);
    expect(input.pasted).toEqual([file]);
  });

  it("reports failure when the composer ignores the paste or there is nothing to paste", () => {
    const { from } = fakeComposer(false);
    expect(pasteImagesIntoComposer([dataUriFile(PNG, "cover.png")!], from)).toBe(false);
    expect(pasteImagesIntoComposer([], from)).toBe(false);
    expect(pasteImagesIntoComposer([dataUriFile(PNG, "cover.png")!], null)).toBe(false);
  });
});
