import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => async () => ({}) }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => ({ show() {}, error() {}, success() {} }) }));
import { bindSidebarFileEscape } from "../../client/details/file-preview";
import { KEY_OWNER } from "../../client/ui/key-owner";

type Listener = (event: KeyboardEvent) => void;

function setup(options: { os?: string; shown?: boolean; focus?: "body" | "board" | "elsewhere"; editing?: boolean; menu?: boolean; hoverPreview?: boolean } = {}) {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = options.os ?? "web";
  const listeners: Array<{ listener: Listener; capture: boolean }> = [];
  const body = { id: "body" };
  const inBoard = { id: "card", isContentEditable: options.editing };
  const elsewhere = { id: "composer" };
  const preview = { matches: (selector: string) => selector === ":popover-open" && options.hoverPreview === true, getClientRects: () => [] };
  const doc = {
    body,
    activeElement: options.focus === "board" ? inBoard : options.focus === "elsewhere" ? elsewhere : body,
    addEventListener: vi.fn((type: string, listener: Listener, capture: boolean) => { if (type === "keydown") listeners.push({ listener, capture }); }),
    removeEventListener: vi.fn((_type: string, listener: Listener) => {
      const index = listeners.findIndex((entry) => entry.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    }),
    querySelectorAll: (selector: string) => selector === '[data-testid="hover-preview"]' ? [preview] : [],
  };
  const board = {
    contains: (node: unknown) => node === inBoard,
    querySelector: (selector: string) => selector === '[data-testid="task-card-menu"]' && options.menu ? {} : null,
  };
  const panel = {
    ownerDocument: doc,
    getClientRects: () => options.shown === false ? [] : [{}],
    closest: (selector: string) => selector === KEY_OWNER ? board : null,
  };
  const close = vi.fn();
  const release = bindSidebarFileEscape(panel, close);
  const press = (key = "Escape", extra: Partial<KeyboardEvent> = {}) => {
    const event = {
      key, isComposing: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, defaultPrevented: false,
      preventDefault: vi.fn(function (this: { defaultPrevented: boolean }) { this.defaultPrevented = true; }),
      stopPropagation: vi.fn(),
      ...extra,
    };
    for (const { listener } of [...listeners]) listener(event as unknown as KeyboardEvent);
    return event;
  };
  return { close, release, press, listeners };
}

describe("sidebar file Escape", () => {
  afterEach(() => { (globalThis as { __rnMockOS?: string }).__rnMockOS = undefined; });

  it.each(["Escape", "Backspace"])("closes the shown file on %s before the board handles it", (key) => {
    const { close, press, listeners } = setup({ focus: "board" });
    expect(listeners).toHaveLength(1);
    // Caught on the way down, so the board's bubbling Escape sees it handled and keeps the task.
    expect(listeners[0]!.capture).toBe(true);
    const event = press(key);
    expect(close).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
  });

  it("takes Escape with nothing focused", () => {
    const { close, press } = setup({ focus: "body" });
    press();
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ["editing", { focus: "board" as const, editing: true }, "Backspace", {}],
    ["held key", {}, "Backspace", { repeat: true }],
    ["another key", {}, "Enter", {}],
    ["a hidden pane", { shown: false }, "Escape", {}],
    ["focus in another surface", { focus: "elsewhere" as const }, "Escape", {}],
    ["an open card menu", { menu: true }, "Escape", {}],
    ["an open hover preview", { hoverPreview: true }, "Escape", {}],
    ["a key already handled", {}, "Escape", { defaultPrevented: true }],
    ["IME composition", {}, "Escape", { isComposing: true }],
    ["a modifier", {}, "Escape", { metaKey: true }],
  ])("leaves the key alone for %s", (_name, options, key, extra) => {
    const { close, press } = setup(options);
    const event = press(key, extra as Partial<KeyboardEvent>);
    expect(close).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it("binds nothing off the web and unbinds on release", () => {
    expect(setup({ os: "ios" }).listeners).toHaveLength(0);
    const { release, press, close, listeners } = setup();
    release();
    expect(listeners).toHaveLength(0);
    press();
    expect(close).not.toHaveBeenCalled();
  });
});
