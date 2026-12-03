import { afterEach, describe, expect, it, vi } from "vitest";

const { enhancerPreferences } = vi.hoisted(() => ({
  enhancerPreferences: { assistantMarkdown: true, enhancedUserBubble: false },
}));

vi.mock("../../client/preferences", () => ({
  getEnhancerPreferences: () => enhancerPreferences,
}));
vi.mock("../../client/components/theme-tokens", () => ({
  radiusV2: { card: 10, chip: 8 },
}));

import { installChatFind } from "../../client/components/chat-find";

type FakeElement = {
  tag: string;
  hidden: boolean;
  value: string;
  listeners: Record<string, Array<(event: unknown) => void>>;
  children: unknown[];
  parentElement: FakeElement | null;
  isContentEditable: boolean;
  matches: (selector: string) => boolean;
  getClientRects: () => unknown[];
  getBoundingClientRect: () => { top: number; right: number };
  appendChild: ReturnType<typeof vi.fn>;
  append: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  setAttribute: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  contains: (node: unknown) => boolean;
  focus: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
  style: Record<string, string>;
};

function fakeElement(tag: string, overrides: Partial<FakeElement> = {}): FakeElement {
  const element: FakeElement = {
    tag,
    hidden: false,
    value: "",
    listeners: {},
    children: [],
    parentElement: null,
    isContentEditable: false,
    matches: () => false,
    getClientRects: () => [],
    getBoundingClientRect: () => ({ top: 0, right: 0 }),
    appendChild: vi.fn(),
    append: vi.fn((...nodes: unknown[]) => void element.children.push(...nodes)),
    addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => {
      (element.listeners[type] ??= []).push(listener);
    }),
    removeEventListener: vi.fn(),
    setAttribute: vi.fn(),
    remove: vi.fn(),
    contains: (node) => node === element || element.children.includes(node),
    focus: vi.fn(),
    select: vi.fn(),
    style: {},
    ...overrides,
  };
  return element;
}

type FakeEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  immediateStopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
};

function ctrlF(): FakeEvent {
  const event: FakeEvent = {
    key: "f",
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    immediateStopped: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {},
    stopImmediatePropagation() {
      event.immediateStopped = true;
    },
  };
  return event;
}

function setup() {
  const chat = fakeElement("div", {
    matches: (selector) => selector.includes("agent-chat-scroll"),
    getClientRects: () => [{}],
  });
  const created: FakeElement[] = [];
  const documentMock = {
    getElementById: vi.fn(() => null),
    createElement: vi.fn((tag: string) => {
      const element = fakeElement(tag);
      created.push(element);
      return element;
    }),
    head: fakeElement("head"),
    body: fakeElement("body"),
    querySelectorAll: vi.fn(() => [chat]),
    activeElement: null as unknown,
    defaultView: { getComputedStyle: vi.fn(() => ({ backgroundColor: "transparent" })) },
  };
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: vi.fn(() => ({ backgroundColor: "transparent" })),
    configurable: true,
    writable: true,
  });
  const listeners: Record<string, Array<(event: unknown) => void>> = {};
  const windowMock = {
    addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => {
      (listeners[type] ??= []).push(listener);
    }),
    removeEventListener: vi.fn(),
    innerWidth: 1200,
  };
  Object.defineProperty(globalThis, "document", { value: documentMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: windowMock, configurable: true, writable: true });
  Object.defineProperty(globalThis, "CSS", { value: { highlights: new Map() }, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Highlight", { value: class {}, configurable: true, writable: true });
  // chatFor narrows with these; the hand-built fakes are no instances, so the
  // single-visible-chat fallback picks the chat instead.
  Object.defineProperty(globalThis, "Node", { value: class {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Element", { value: class {}, configurable: true, writable: true });

  const remove = installChatFind();
  const bar = created.find((element) => element.tag === "div")!;
  const input = created.find((element) => element.tag === "input")!;
  const keydown = listeners["keydown"]![0]!;
  const key = (activeElement: unknown) => {
    documentMock.activeElement = activeElement;
    const event = ctrlF();
    keydown(event as unknown as KeyboardEvent);
    return event;
  };
  return { chat, bar, input, key, remove };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const name of ["document", "window", "CSS", "Highlight", "Node", "Element", "getComputedStyle"]) {
    delete (globalThis as Record<string, unknown>)[name];
  }
});

describe("chat find key routing", () => {
  it("leaves Ctrl+F to an editor that holds the caret", () => {
    const { bar, input, key, remove } = setup();
    try {
      const composer = fakeElement("div", { isContentEditable: true });
      const composerEvent = key(composer);
      expect(composerEvent.defaultPrevented).toBe(false);
      expect(composerEvent.immediateStopped).toBe(false);
      expect(bar.hidden).toBe(true);
      expect(input.focus).not.toHaveBeenCalled();

      const field = fakeElement("input", { matches: (selector) => selector === "input, textarea" });
      const fieldEvent = key(field);
      expect(fieldEvent.defaultPrevented).toBe(false);
      expect(fieldEvent.immediateStopped).toBe(false);
      expect(bar.hidden).toBe(true);
      expect(input.focus).not.toHaveBeenCalled();
    } finally {
      remove();
    }
  });

  it("still takes Ctrl+F over the chat, and again from the bar's own input", () => {
    const { chat, bar, input, key, remove } = setup();
    try {
      const event = key(chat);
      expect(event.defaultPrevented).toBe(true);
      expect(event.immediateStopped).toBe(true);
      expect(bar.hidden).toBe(false);
      expect(input.focus).toHaveBeenCalled();

      // The bar contains its input, so the editor guard does not return the
      // key to the host while the bar is open: Ctrl+F re-selects the field.
      const again = key(input);
      expect(again.defaultPrevented).toBe(true);
      expect(input.select).toHaveBeenCalledTimes(2);
    } finally {
      remove();
    }
  });
});
