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

const MAC = {
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Paseo/0.19.1",
  platform: "MacIntel",
};
const WINDOWS = {
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Paseo/0.19.1",
  platform: "Win32",
};
const LINUX = {
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Paseo/0.19.1",
  platform: "Linux x86_64",
};

/** `chatFor` narrows with `instanceof Node` / `Element`, so every fake is one. */
class FakeNode {}

class FakeElement extends FakeNode {
  hidden = false;
  value = "";
  id = "";
  title = "";
  textContent = "";
  type = "";
  placeholder = "";
  isContentEditable = false;
  visible = true;
  chat = false;
  parentElement: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly style: Record<string, string> = {};
  readonly listeners: Record<string, Array<(event: unknown) => void>> = {};
  readonly focus = vi.fn();
  readonly select = vi.fn();

  constructor(readonly tag: string) {
    super();
  }

  matches(selector: string): boolean {
    if (selector.includes("agent-chat-scroll")) return this.chat;
    if (selector === "input, textarea") return this.tag === "input" || this.tag === "textarea";
    return false;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const found: FakeElement[] = [];
    const visit = (element: FakeElement) => {
      for (const child of element.children) {
        if (child.matches(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  getClientRects(): unknown[] {
    return this.visible ? [{}] : [];
  }

  getBoundingClientRect() {
    return { top: 0, right: 800, bottom: 600 };
  }

  append(...nodes: FakeElement[]) {
    nodes.forEach((node) => {
      node.parentElement = this;
      this.children.push(node);
    });
  }

  appendChild(node: FakeElement) {
    this.append(node);
    return node;
  }

  contains(node: unknown): boolean {
    let element = node instanceof FakeElement ? node : null;
    for (; element; element = element.parentElement) if (element === this) return true;
    return false;
  }

  remove() {
    const parent = this.parentElement;
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(this), 1);
    this.parentElement = null;
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(listener);
  }

  removeEventListener() {}
  setAttribute() {}
}

function element(tag: string, init: Partial<Pick<FakeElement, "chat" | "isContentEditable" | "visible">> = {}) {
  return Object.assign(new FakeElement(tag), init);
}

type Modifiers = { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean };

type FakeEvent = Required<Modifiers> & {
  key: string;
  defaultPrevented: boolean;
  immediateStopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
};

function keyF(modifiers: Modifiers, key = "f"): FakeEvent {
  const event: FakeEvent = {
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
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

/**
 * A workspace with one agent pane (chat scroll area plus composer beside it),
 * and outside it a terminal-like textarea, a file editor and a plain button.
 * `secondChat` adds another visible agent pane, so the page holds two chats.
 */
function setup(navigatorValue: { userAgent: string; platform: string }, { secondChat = false } = {}) {
  const body = element("body");
  const head = element("head");
  const workspace = element("div");
  const agentPane = element("div");
  const chat = element("div", { chat: true });
  const message = element("p");
  chat.append(message);
  const composer = element("textarea");
  agentPane.append(chat, composer);
  const sidePane = element("div");
  const terminal = element("textarea");
  const fileEditor = element("div", { isContentEditable: true });
  const settingsField = element("input");
  const button = element("button");
  sidePane.append(terminal, fileEditor, settingsField, button);
  workspace.append(agentPane);
  body.append(workspace, sidePane);
  if (secondChat) {
    const otherPane = element("div");
    otherPane.append(element("div", { chat: true }), element("textarea"));
    workspace.append(otherPane);
  }

  const created: FakeElement[] = [];
  const documentMock = {
    head,
    body,
    activeElement: body as FakeElement | null,
    getElementById: () => null,
    createElement: (tag: string) => {
      const made = element(tag);
      created.push(made);
      return made;
    },
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    // The search walks text; these cases only open the bar with an empty field.
    createTreeWalker: () => ({ nextNode: () => null }),
  };
  const listeners: Record<string, Array<(event: unknown) => void>> = {};
  const windowMock = {
    innerWidth: 1200,
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      (listeners[type] ??= []).push(listener);
    },
    removeEventListener: () => {},
  };
  const globals: Record<string, unknown> = {
    document: documentMock,
    window: windowMock,
    navigator: navigatorValue,
    CSS: { highlights: new Map() },
    Highlight: class {},
    Node: FakeNode,
    Element: FakeElement,
    NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: () => ({ backgroundColor: "transparent" }),
  };
  for (const [name, value] of Object.entries(globals)) {
    if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }

  const remove = installChatFind();
  const bar = created.find((made) => made.tag === "div" && made.parentElement === body)!;
  const input = created.find((made) => made.tag === "input")!;

  /** Press F with `modifiers` while `focused` holds focus; returns the event. */
  const press = (focused: FakeElement | null, modifiers: Modifiers, key = "f") => {
    documentMock.activeElement = focused;
    const event = keyF(modifiers, key);
    for (const listener of listeners["keydown"] ?? []) listener(event);
    return event;
  };
  const click = (target: FakeElement) => {
    for (const listener of listeners["pointerdown"] ?? []) listener({ target });
  };
  return {
    body,
    chat,
    message,
    composer,
    terminal,
    fileEditor,
    settingsField,
    button,
    bar,
    input,
    press,
    click,
    remove,
  };
}

const installed: Array<() => void> = [];
/** Globals the fakes replace, with what was there before (Node has its own `navigator`). */
const saved = new Map<string, PropertyDescriptor | undefined>();

function install(...args: Parameters<typeof setup>) {
  const page = setup(...args);
  installed.push(page.remove);
  return page;
}

afterEach(() => {
  installed.splice(0).forEach((remove) => remove());
  enhancerPreferences.assistantMarkdown = true;
  enhancerPreferences.enhancedUserBubble = false;
  saved.forEach((descriptor, name) => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  });
  saved.clear();
});

function expectTaken(event: FakeEvent, bar: FakeElement, input: FakeElement) {
  expect(event.defaultPrevented).toBe(true);
  expect(event.immediateStopped).toBe(true);
  expect(bar.hidden).toBe(false);
  expect(input.focus).toHaveBeenCalled();
}

function expectLeft(event: FakeEvent, bar: FakeElement, input: FakeElement) {
  expect(event.defaultPrevented).toBe(false);
  expect(event.immediateStopped).toBe(false);
  expect(bar.hidden).toBe(true);
  expect(input.focus).not.toHaveBeenCalled();
}

describe("chat find on macOS", () => {
  it("opens with Command+F from the chat composer", () => {
    const { composer, bar, input, press } = install(MAC);
    expectTaken(press(composer, { metaKey: true }), bar, input);
  });

  it("opens with Command+F over the chat", () => {
    const { message, bar, input, press } = install(MAC);
    expectTaken(press(message, { metaKey: true }), bar, input);
  });

  it("leaves Control+F to the composer, which moves the caret forward", () => {
    const { composer, bar, input, press } = install(MAC);
    expectLeft(press(composer, { ctrlKey: true }), bar, input);
  });

  it("leaves Control+F everywhere, not only in editors", () => {
    const { message, body, bar, input, press } = install(MAC);
    expectLeft(press(message, { ctrlKey: true }), bar, input);
    expectLeft(press(body, { ctrlKey: true }), bar, input);
  });

  it("ignores Control+Command+F, Shift and Alt variants", () => {
    const { composer, bar, input, press } = install(MAC);
    expectLeft(press(composer, { metaKey: true, ctrlKey: true }), bar, input);
    expectLeft(press(composer, { metaKey: true, shiftKey: true }), bar, input);
    expectLeft(press(composer, { metaKey: true, altKey: true }), bar, input);
  });

  it("re-selects the find field on Command+F and lets Control+F edit it", () => {
    const { message, bar, input, press } = install(MAC);
    expectTaken(press(message, { metaKey: true }), bar, input);
    const again = press(input, { metaKey: true });
    expect(again.defaultPrevented).toBe(true);
    expect(input.select).toHaveBeenCalledTimes(2);

    const caret = press(input, { ctrlKey: true });
    expect(caret.defaultPrevented).toBe(false);
    expect(input.select).toHaveBeenCalledTimes(2);
  });
});

describe.each([
  ["Windows", WINDOWS],
  ["Linux", LINUX],
])("chat find on %s", (_name, platform) => {
  it("opens with Control+F from the chat composer", () => {
    const { composer, bar, input, press } = install(platform);
    expectTaken(press(composer, { ctrlKey: true }), bar, input);
  });

  it("opens with Control+F over the chat", () => {
    const { message, bar, input, press } = install(platform);
    expectTaken(press(message, { ctrlKey: true }), bar, input);
  });

  it("ignores Meta+F and Control+Meta+F", () => {
    const { composer, message, bar, input, press } = install(platform);
    expectLeft(press(composer, { metaKey: true }), bar, input);
    expectLeft(press(message, { metaKey: true }), bar, input);
    expectLeft(press(message, { ctrlKey: true, metaKey: true }), bar, input);
  });

  it("re-selects the find field on Control+F", () => {
    const { message, bar, input, press } = install(platform);
    expectTaken(press(message, { ctrlKey: true }), bar, input);
    const again = press(input, { ctrlKey: true });
    expect(again.defaultPrevented).toBe(true);
    expect(input.select).toHaveBeenCalledTimes(2);
  });
});

describe.each([
  ["macOS", MAC, { metaKey: true }],
  ["Windows", WINDOWS, { ctrlKey: true }],
  ["Linux", LINUX, { ctrlKey: true }],
] as const)("editors outside every chat on %s", (_name, platform, modifiers) => {
  // Two chats on screen, so an editor in the side pane belongs to neither.
  it("leave the key to the host", () => {
    const { terminal, fileEditor, settingsField, bar, input, press } = install(platform, {
      secondChat: true,
    });
    expectLeft(press(terminal, modifiers), bar, input);
    expectLeft(press(fileEditor, modifiers), bar, input);
    expectLeft(press(settingsField, modifiers), bar, input);
  });

  it("do not fall back to the last-clicked chat", () => {
    const { message, terminal, fileEditor, settingsField, bar, input, press, click } = install(
      platform,
      { secondChat: true },
    );
    click(message);
    expectLeft(press(terminal, modifiers), bar, input);
    expectLeft(press(fileEditor, modifiers), bar, input);
    expectLeft(press(settingsField, modifiers), bar, input);
  });

  it("still fall back for focus that is not an editor", () => {
    const { message, button, body, bar, input, press, click } = install(platform, {
      secondChat: true,
    });
    // A focused button outside both chats has no owner, and nothing was clicked yet.
    expectLeft(press(button, modifiers), bar, input);
    click(message);
    expectTaken(press(body, modifiers), bar, input);
  });

  it("an editor inside the chat itself still opens it", () => {
    const { chat, bar, input, press } = install(platform, { secondChat: true });
    const answer = element("input");
    chat.append(answer);
    expectTaken(press(answer, modifiers), bar, input);
  });

  it("opens on an uppercase F from a shifted layout", () => {
    const { message, bar, input, press } = install(platform);
    expectTaken(press(message, modifiers, "F"), bar, input);
  });
});

describe("chat find preferences", () => {
  it("leaves the key to Paseo when it draws every prompt and reply", () => {
    enhancerPreferences.assistantMarkdown = false;
    enhancerPreferences.enhancedUserBubble = false;
    const { composer, bar, input, press } = install(WINDOWS);
    expectLeft(press(composer, { ctrlKey: true }), bar, input);
  });
});
