import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

// A chat image keeps the desktop's own image menu (Copy Image, Save Image As).
// Its right click is left to the browser, and a base64 data URI longer than a
// URL may be is shown through a blob URL, so that menu has a source. The URL
// is revoked when the image stops showing it and never shown once revoked.

vi.mock("react-native", async () => import("./helpers/rn-mock"));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The image marker is chosen on import.
(globalThis as { __rnMockOS?: string }).__rnMockOS = "web";

const { MAX_URL_CHARS, useShownImageUri } = await import("../../client/components/shown-image-uri");
const { nativeMenuProps, useBlockContextMenu } = await import("../../client/components/use-block-context-menu");

const long = (fill: string) => `data:image/png;base64,${fill.repeat(Math.ceil((MAX_URL_CHARS + 4) / 4))}`;
const A = long("AAAA");
const B = long("BBBB");
const SHORT = "data:image/png;base64,AAAA";

let made: string[];
let revoked: string[];

beforeEach(() => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
  made = [];
  revoked = [];
  let next = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:test/${++next}`;
    made.push(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => { revoked.push(url); });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

function mount(uri: string | undefined) {
  const shown: Array<string | undefined> = [];
  /** URLs a render returned after they had been revoked: a broken picture. */
  const deadRenders: string[] = [];
  function Probe({ uri }: { uri: string | undefined }) {
    const url = useShownImageUri(uri);
    shown.push(url);
    if (url !== undefined && revoked.includes(url)) deadRenders.push(url);
    return null;
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(Probe, { uri })); });
  return {
    current: () => shown.at(-1),
    shown,
    deadRenders,
    update: (next: string | undefined) => act(() => renderer.update(React.createElement(Probe, { uri: next }))),
    unmount: () => act(() => renderer.unmount()),
  };
}

describe("useShownImageUri", () => {
  it("shows a long data URI through one blob URL of its bytes, and revokes it on unmount", async () => {
    let blob: Blob | undefined;
    vi.mocked(URL.createObjectURL).mockImplementationOnce((value) => {
      blob = value as Blob;
      made.push("blob:test/a");
      return "blob:test/a";
    });
    const image = mount(A);
    expect(image.shown[0]).toBe(A);
    expect(image.current()).toBe("blob:test/a");
    expect(blob?.type).toBe("image/png");
    expect(new Uint8Array(await blob!.arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([0, 0, 0]));
    image.unmount();
    expect(revoked).toEqual(["blob:test/a"]);
  });

  it("never shows a revoked URL when the image goes away and comes back", () => {
    // A viewer closed and opened again passes undefined in between; a gallery passes another image.
    const image = mount(A);
    for (const next of [undefined, A, SHORT, A, B, A, B]) image.update(next);
    expect(image.deadRenders).toEqual([]);
    expect(image.current()).toBe(made.at(-1));
    image.unmount();
    expect([...revoked].sort()).toEqual([...made].sort());
  });

  it("leaves short URIs, other platforms and browsers without blob URLs alone", () => {
    expect(mount(SHORT).current()).toBe(SHORT);
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    expect(mount(A).current()).toBe(A);
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const create = URL.createObjectURL;
    (URL as { createObjectURL?: unknown }).createObjectURL = undefined;
    try {
      expect(mount(A).current()).toBe(A);
    } finally {
      URL.createObjectURL = create;
    }
    expect(made).toEqual([]);
  });
});

describe("a right click in a reply block", () => {
  type Listener = (event: MouseEvent) => void;
  function block() {
    const listeners = new Map<string, Listener>();
    const element = {
      addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    let request: unknown = null;
    function Probe() {
      [request] = useBlockContextMenu({ current: element }, () => ({ block: true }));
      return null;
    }
    act(() => { TestRenderer.create(React.createElement(Probe)); });
    const rightClick = (target: { closest(selector: string): unknown }, shiftKey = false) => {
      const event = { button: 2, shiftKey, defaultPrevented: false, target, clientX: 4, clientY: 4,
        preventDefault: vi.fn(), stopPropagation: vi.fn() };
      act(() => listeners.get("contextmenu")!(event as unknown as MouseEvent));
      return { prevented: event.preventDefault.mock.calls.length > 0, request };
    };
    return { rightClick };
  }
  // The marker as React Native Web writes it to the DOM: `dataSet` → `data-*`.
  const marker = Object.keys((nativeMenuProps as { dataSet: Record<string, string> }).dataSet)[0];
  const inside = (marked: boolean) => ({ closest: (selector: string) => (marked && selector === `[data-${marker}]` ? {} : null) });

  it("opens the reply menu over text, and leaves a marked chat image to the browser", () => {
    expect(block().rightClick(inside(false))).toEqual({ prevented: true, request: { point: { x: 4, y: 4 }, data: { block: true } } });
    expect(block().rightClick(inside(true))).toEqual({ prevented: false, request: null });
  });

  it("keeps the browser's menu with Shift, as before", () => {
    expect(block().rightClick(inside(false), true)).toEqual({ prevented: false, request: null });
  });
});
