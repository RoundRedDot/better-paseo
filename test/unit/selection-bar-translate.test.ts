import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";

const copy = vi.hoisted(() => vi.fn(async () => true));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: copy }));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => null, useRpc: () => vi.fn() }));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { useSelectionActions, createMessageTranslationBar, selectionMenuTarget } = await import("../../client/components/selection-actions");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { resetEnhancerPreferences, updateEnhancerPreferences } = await import("../../client/preferences");
const {
  DEFAULT_TIMELINE_TRANSLATION_SETTINGS, createTranslationSettingsSync, publishTranslationSettings, resetTranslationSettingsStoreForTests,
} = await import("../../client/translation/settings-store");
const { resetTranslationStoreForTests } = await import("../../client/translation/store");
const { clearTranslationSettingsTarget, registerTranslationSettingsOpener, translationSettingsTarget } = await import("../../client/translation/navigation");
const { bindSelectionScopeElement, selectionScopeDataSet } = await import("../../client/translation/selection");

/**
 * Only the DOM boundary is simulated, as in selection-bar-scroll: enough of
 * an element tree for the bar's shadow root, its panel, and `closest`.
 */
class ElementMock extends EventTarget {
  static ELEMENT_NODE = 1;
  nodeType = 1;
  dataset: Record<string, string> = {};
  children: ElementMock[] = [];
  parentElement: ElementMock | null = null;
  className = "";
  hidden = false;
  offsetWidth = 180;
  offsetHeight = 30;
  scrollTop = 0;
  html = "";
  private ownText = "";
  constructor(readonly tag = "") { super(); }
  get ownerDocument() { return document; }
  private classes = new Set<string>();
  private attributes = new Map<string, string>();
  classList = {
    add: (...names: string[]) => names.forEach((name) => this.classes.add(name)),
    remove: (...names: string[]) => names.forEach((name) => this.classes.delete(name)),
    contains: (name: string) => this.classes.has(name),
  };
  private properties = new Map<string, string>();
  style = {
    setProperty: (key: string, value: string) => this.properties.set(key, value),
    getPropertyValue: (key: string) => this.properties.get(key) ?? "",
    removeProperty: (key: string) => this.properties.delete(key),
  } as Record<string, unknown> & { setProperty(key: string, value: string): void; getPropertyValue(key: string): string };
  get textContent(): string { return this.ownText + this.children.map((child) => child.textContent).join(""); }
  set textContent(value: string) { this.children = []; this.ownText = value; }
  set innerHTML(value: string) { this.children = []; this.ownText = ""; this.html = value; }
  get innerHTML() { return this.html; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  toggleAttribute(name: string, on: boolean) { if (on) this.attributes.set(name, ""); else this.attributes.delete(name); }
  attachShadow() { const root = new ElementMock(); root.parentElement = this; this.children.push(root); return root; }
  appendChild(child: ElementMock) { child.parentElement = this; this.children.push(child); return child; }
  replaceChildren() { this.children = []; }
  remove() { this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1); }
  contains(node: ElementMock | null): boolean {
    for (let at = node; at; at = at.parentElement) if (at === this) return true;
    return false;
  }
  matches(selector: string): boolean {
    if (selector.startsWith(".")) return this.className.split(" ").includes(selector.slice(1));
    const data = /^\[data-([a-z]+)\]$/.exec(selector);
    return data ? data[1]! in this.dataset : false;
  }
  closest(selector: string): ElementMock | null {
    for (let at: ElementMock | null = this; at; at = at.parentElement) if (at.matches(selector)) return at;
    return null;
  }
  all(predicate: (node: ElementMock) => boolean): ElementMock[] {
    return this.children.flatMap((child) => [...(predicate(child) ? [child] : []), ...child.all(predicate)]);
  }
  querySelectorAll(selector: string) { return this.all((node) => node.matches(selector)); }
  querySelector(selector: string) { return this.all((node) => node.matches(selector))[0] ?? null; }
  click() { this.dispatchEvent(new Event("click")); }
}

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#6b6b75", accent: "#3b6fe0",
  accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c",
});
function Actions() { useSelectionActions(tokens, true); return null; }

let renderer: ReturnType<typeof TestRenderer.create> | undefined;
let page: EventTarget & { innerWidth: number; innerHeight: number };
let doc: EventTarget;
let body: ElementMock;
/**
 * `text` is what `Selection.toString()` returns (line breaks between blocks);
 * `rangeText` what `Range.toString()` returns for the part inside the surface
 * (no breaks, as in Chromium); `outsideText` the selected text beyond it.
 */
let selected: { text: string; node: ElementMock; focus?: ElementMock; rangeText?: string; outsideText?: string; textNodes?: ElementMock[]; startOffset?: number; endOffset?: number } | null;
const call = vi.fn();

type Scope = { agentId: string; kind: "assistant_message" | "user_message" | "reasoning" | "tool_output"; streaming: boolean };
const hosts = new Map<typeof call, object>();
/** One API object per translator: each stands for a host. */
const lent = (fn: typeof call) => {
  if (!hosts.has(fn)) hosts.set(fn, {});
  return { translator: { call: fn }, paseo: hosts.get(fn) as never };
};

/** A scoped Markdown root as `MarkdownView` binds it, translator included (`via`, null for none). */
function surface(scope: Scope | null, via: typeof call | null = call) {
  const root = new ElementMock();
  root.dataset = { bcselection: "true", ...(selectionScopeDataSet(scope) ?? {}) };
  if (scope) bindSelectionScopeElement(root, { ...scope, ...(via ? { lent: lent(via) } : null) });
  const text = new ElementMock();
  root.appendChild(text);
  body.appendChild(root);
  return text;
}
function select(text: string, node: ElementMock) {
  selected = { text, node };
  doc.dispatchEvent(new Event("selectionchange"));
  vi.advanceTimersByTime(0);
}
const host = () => body.children.find((child) => "bcselectionbar" in child.dataset || child.getAttribute("data-bcselectionbar") !== null)!;
const bar = () => host().all((node) => node.className === "bar")[0]!;
const panel = () => host().all((node) => node.className === "panel")[0]!;
const button = (label: string) => host().all((node) => node.className.split(" ").includes("btn") && node.getAttribute("aria-label") === label)[0];
const display = () => host().style.getPropertyValue("display");
async function flush() {
  await act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
}
function done(translation: string) {
  return { state: "done", translation, targetLanguageCode: "zh-CN", origin: "https://api.example.test", model: "gpt-5" };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__rnMockOS", "web");
  vi.stubGlobal("Node", ElementMock);
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
  page = Object.assign(new EventTarget(), { innerWidth: 1024, innerHeight: 768 });
  doc = new EventTarget();
  body = new ElementMock();
  vi.stubGlobal("window", Object.assign(page, {
    setTimeout, clearTimeout,
    getComputedStyle: (node: ElementMock) => ({ overflowX: "visible", overflowY: "visible", userSelect: node.dataset.unselectable ? "none" : "text" }),
    getSelection: () => {
      const current = selected;
      return current && {
        isCollapsed: false, toString: () => current.text, rangeCount: 1,
        anchorNode: current.node, focusNode: current.focus ?? current.node,
        getRangeAt: () => ({ commonAncestorContainer: current.textNodes ? body : current.node, startContainer: current.textNodes?.[0] ?? current.node,
          startOffset: current.startOffset ?? 0, endContainer: current.textNodes?.at(-1), endOffset: current.endOffset ?? current.textNodes?.at(-1)?.textContent.length,
          intersectsNode: () => true,
          getClientRects: () => [{ left: 120, right: 220, top: 200, bottom: 220, width: 100, height: 20 }],
          cloneRange: () => {
            let part = current.rangeText ?? current.text;
            const beyond = () => { part = current.outsideText ?? ""; };
            const inside = () => { part = current.rangeText ?? current.text; };
            return { commonAncestorContainer: current.node,
              setStartBefore: inside, setEndAfter: inside, setStartAfter: beyond, setEndBefore: beyond, toString: () => part,
              getClientRects: () => [{ left: 120, right: 220, top: 200, bottom: 220, width: 100, height: 20 }] };
          } }),
      };
    },
  }));
  vi.stubGlobal("document", Object.assign(doc, { body, createElement: (tag: string) => new ElementMock(tag),
    createTextNode: (text: string) => {
      const node = new ElementMock();
      node.nodeType = 3;
      node.textContent = text;
      return node;
    }, createTreeWalker: () => {
    const nodes = selected?.textNodes ?? [];
    let index = 0;
    return { nextNode: () => nodes[index++] ?? null };
  } }));
  resetEnhancerPreferences();
  updateEnhancerPreferences({ language: "en" });
  resetTranslationSettingsStoreForTests();
  // A configured endpoint and model: the bar needs no conversation model read.
  publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5" }, "custom");
  resetTranslationStoreForTests();
  call.mockReset();
  copy.mockClear();
  act(() => { renderer = TestRenderer.create(React.createElement(Actions)); });
});

afterEach(() => {
  doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("selection bar Translate", () => {
  it("renders successive job updates without resetting the reading position and retries with a clean result", async () => {
    call.mockResolvedValueOnce({ state: "running" })
      .mockResolvedValueOnce({ state: "running", text: "第一段" })
      .mockResolvedValueOnce({ state: "running", text: "第一段\n\n第二段" })
      .mockResolvedValueOnce(done("第一段\n\n第二段"))
      .mockResolvedValueOnce(done("重新翻译"));
    select("selected text", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段");
    expect(button("Copy translation")).toBeUndefined();
    panel().querySelector(".panel-body")!.scrollTop = 45;
    await vi.advanceTimersByTimeAsync(80);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段\n\n第二段");
    expect(panel().querySelector(".panel-body")?.scrollTop).toBe(45);
    await vi.advanceTimersByTimeAsync(80);
    expect(panel().querySelector(".panel-body")?.scrollTop).toBe(45);
    expect(button("Copy translation")).toBeDefined();
    button("Retry")!.click();
    await flush();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("重新翻译");
    expect(panel().querySelector(".panel-body")?.scrollTop).toBe(0);
    expect(call.mock.calls.at(-1)?.[0].jobId).not.toBe(call.mock.calls[0]?.[0].jobId);
  });

  it("keeps the copy bar for unscoped paragraphs within one surface", () => {
    const root = surface(null);
    const first = new ElementMock(); first.dataset.bcblock = ""; root.appendChild(first);
    const second = new ElementMock(); second.dataset.bcblock = ""; root.appendChild(second);
    const firstText = new ElementMock(); firstText.nodeType = 3; firstText.textContent = "First"; first.appendChild(firstText);
    const secondText = new ElementMock(); secondText.nodeType = 3; secondText.textContent = "Second"; second.appendChild(secondText);
    selected = { text: "First\nSecond", node: firstText, focus: secondText, textNodes: [firstText, secondText] };
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(0);
    expect(display()).toBe("block");
    expect(button("Copy")).toBeDefined();
    expect(button("Translate")!.hidden).toBe(true);
  });
  it.each([false, true])("preserves paragraph boundaries within one message (reverse: %s)", async (reverse) => {
    call.mockResolvedValueOnce(done("第一段")).mockResolvedValueOnce(done("第二段"));
    const root = surface({ agentId: "agent-1", kind: "assistant_message", streaming: false });
    const first = new ElementMock(); first.dataset.bcblock = ""; root.appendChild(first);
    const second = new ElementMock(); second.dataset.bcblock = ""; root.appendChild(second);
    const firstText = new ElementMock(); firstText.nodeType = 3; firstText.textContent = "prefix First"; first.appendChild(firstText);
    const secondText = new ElementMock(); secondText.nodeType = 3; secondText.textContent = "Second suffix"; second.appendChild(secondText);
    selected = { text: "First\nSecond", node: reverse ? secondText : firstText,
      focus: reverse ? firstText : secondText, textNodes: [firstText, secondText], startOffset: 7, endOffset: 6 };
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(0);
    button("Translate")!.click();
    await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["First", "Second"]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段\n\n第二段");
    button("Copy translation")!.click();
    expect(copy).toHaveBeenCalledWith("第一段\n\n第二段");
    button("Show original")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("First\n\nSecond");
  });
  it.each([false, true])("translates a cross-block selection in either direction (reverse: %s)", async (reverse) => {
    call.mockResolvedValueOnce(done("第一段")).mockResolvedValueOnce(done("第二段"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope);
    const second = surface(scope);
    const firstText = new ElementMock(); firstText.nodeType = 3; firstText.textContent = "prefix First"; first.appendChild(firstText);
    const secondText = new ElementMock(); secondText.nodeType = 3; secondText.textContent = "Second suffix"; second.appendChild(secondText);
    selected = { text: "First\n\nSecond", node: reverse ? secondText : firstText,
      focus: reverse ? firstText : secondText, textNodes: [firstText, secondText], startOffset: 7, endOffset: 6 };
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(0);
    expect(display()).toBe("block");
    button("Translate")!.click();
    await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["First", "Second"]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段\n\n第二段");
    button("Copy translation")!.click();
    expect(copy).toHaveBeenCalledWith("第一段\n\n第二段");
    button("Show original")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("First\n\nSecond");
    button("Copy original")!.click();
    expect(copy).toHaveBeenCalledWith("First\n\nSecond");
  });

  it("rejects a cross-block selection containing host text", () => {
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = "text"; parent.appendChild(node); return node; };
    const firstText = text(first); const outside = text(body); const secondText = text(second);
    selected = { text: "text text text", node: firstText, focus: secondText, textNodes: [firstText, outside, secondText] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    expect(display()).toBe("none");
  });

  it("preserves browser-rendered spaces and line breaks inside each block", async () => {
    call.mockResolvedValueOnce(done("一")).mockResolvedValueOnce(done("二"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock, value: string) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = value; parent.appendChild(node); return node; };
    const a = text(first, "Hi  🌍"); const b = text(second, "line one\nline two");
    selected = { text: "Hi 🌍\n\nline one\nline two", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["Hi 🌍", "line one\nline two"]);
  });

  it("ignores unselectable interface text between selected prose and code", async () => {
    call.mockResolvedValueOnce(done("正文")).mockResolvedValueOnce(done("代码"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface({ ...scope, kind: "tool_output" });
    second.parentElement!.dataset.bccode = "";
    const text = (parent: ElementMock) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = "text"; parent.appendChild(node); return node; };
    const a = text(first); const chrome = new ElementMock(); chrome.dataset.unselectable = "1"; body.appendChild(chrome);
    const ignored = text(chrome); const b = text(second);
    selected = { text: "text\ntext", node: a, focus: b, textNodes: [a, ignored, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    expect(call.mock.calls.map((args) => ({ text: args[0].text, sourceKind: args[0].sourceKind }))).toEqual([
      { text: "text", sourceKind: "assistant_message" }, { text: "text", sourceKind: "tool_output" },
    ]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("正文\n\n代码");
  });

  it.each(["conversation", "host"])("rejects selections across a different %s", (difference) => {
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope);
    const second = surface({ ...scope, agentId: difference === "conversation" ? "agent-2" : scope.agentId }, difference === "host" ? vi.fn() : call);
    const text = (parent: ElementMock) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = "text"; parent.appendChild(node); return node; };
    const a = text(first); const b = text(second);
    selected = { text: "text text", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    expect(display()).toBe("none");
  });

  it("translates each selected block while streaming", async () => {
    call.mockResolvedValue(done("译文"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: true };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = "text"; parent.appendChild(node); return node; };
    const a = text(first); const b = text(second);
    selected = { text: "text text", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    await flush(); expect(call).toHaveBeenCalledTimes(2);
  });

  it("retains completed blocks and retries only the failed block", async () => {
    call.mockResolvedValueOnce(done("第一段")).mockRejectedValueOnce(new Error("quota")).mockResolvedValueOnce(done("第二段"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock, value: string) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = value; parent.appendChild(node); return node; };
    const a = text(first, "First"); const b = text(second, "Second");
    selected = { text: "First\n\nSecond", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    expect(panel().textContent).toContain("第一段");
    expect(panel().textContent).toContain("quota");
    button("Retry")!.click(); await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["First", "Second", "Second"]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段\n\n第二段");
  });

  it("retries all blocks when a completed translation is retried", async () => {
    call.mockResolvedValueOnce(done("一")).mockResolvedValueOnce(done("二"))
      .mockResolvedValueOnce(done("壱")).mockResolvedValueOnce(done("弐"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock, value: string) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = value; parent.appendChild(node); return node; };
    const a = text(first, "First"); const b = text(second, "Second");
    selected = { text: "First\n\nSecond", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    button("Retry")!.click(); await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["First", "Second", "First", "Second"]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("壱\n\n弐");
  });

  it("keeps identical blocks separate while retrying", async () => {
    call.mockResolvedValueOnce(done("一")).mockResolvedValueOnce(done("二"))
      .mockResolvedValueOnce(done("壱")).mockResolvedValueOnce(done("弐"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = "Same"; parent.appendChild(node); return node; };
    const a = text(first); const b = text(second);
    selected = { text: "Same\n\nSame", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("一\n\n二");
    button("Retry")!.click(); await flush();
    expect(call).toHaveBeenCalledTimes(4);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("壱\n\n弐");
  });

  it("shows completed blocks before the next block finishes", async () => {
    let finish!: (value: unknown) => void;
    call.mockResolvedValueOnce(done("第一段")).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock, value: string) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = value; parent.appendChild(node); return node; };
    const a = text(first, "First"); const b = text(second, "Second");
    selected = { text: "First\n\nSecond", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["First", "Second"]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段");
    await act(async () => finish(done("第二段"))); await flush();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第一段\n\n第二段");
  });

  it("retries every stale block only after the reader asks", async () => {
    call.mockResolvedValueOnce(done("一")).mockResolvedValueOnce(done("二"))
      .mockResolvedValueOnce(done("壱")).mockResolvedValueOnce(done("弐"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const first = surface(scope); const second = surface(scope);
    const text = (parent: ElementMock, value: string) => { const node = new ElementMock(); node.nodeType = 3; node.textContent = value; parent.appendChild(node); return node; };
    const a = text(first, "First"); const b = text(second, "Second");
    selected = { text: "First\n\nSecond", node: a, focus: b, textNodes: [a, b] };
    doc.dispatchEvent(new Event("selectionchange")); vi.advanceTimersByTime(0);
    button("Translate")!.click(); await flush();
    expect(call).toHaveBeenCalledTimes(2);
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5", targetLanguage: "ja" }, "changed");
    await flush(); expect(call).toHaveBeenCalledTimes(2);
    button("Retry")!.click(); await flush();
    expect(call.mock.calls.map((args) => args[0].text)).toEqual(["First", "Second", "First", "Second"]);
    expect(panel().querySelector(".panel-body")?.textContent).toBe("壱\n\n弐");
  });
  it.each(["selection bar", "right-click selection", "code selection bar"])(
    "inserts from the %s and moves the caret to a new line",
    (entry) => {
      class Composer extends ElementMock {
        value = "Existing draft";
        selectionStart = 0;
        selectionEnd = 0;
        focus() {}
        getClientRects() { return [{}]; }
        setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; }
      }
      const input = new Composer();
      body.appendChild(input);
      Object.assign(body, { querySelectorAll: () => [input] });
      vi.stubGlobal("HTMLTextAreaElement", Composer);
      vi.stubGlobal("HTMLInputElement", class {});
      Object.assign(doc, { execCommand: (_command: string, _ui: boolean, snippet: string) => {
        input.value = input.value.slice(0, input.selectionStart) + snippet + input.value.slice(input.selectionEnd);
        return true;
      } });
      const node = surface(null);
      if (entry === "code selection bar") node.dataset.bccode = "";
      select("left > right\nsecond line", node);
      if (entry === "right-click selection") {
        expect(selectionMenuTarget({ x: 130, y: 205 })?.quote?.()).toBe(true);
      } else button("Add to chat")!.click();

      const snippet = entry === "code selection bar"
        ? "```\nleft > right\nsecond line\n```\n"
        : "left > right\nsecond line\n";
      expect(input.value).toBe(snippet + "Existing draft");
      expect(input.selectionStart).toBe(snippet.length);
    },
  );

  it("uses the highlighted detail text for copy and translation even if menu focus clears the selection", async () => {
    const node = surface({ agentId: "detail-agent", kind: "tool_output", streaming: false });
    const details = { body: node.parentElement as unknown as HTMLElement, tokens };
    const text = "  first line\n\nlast line";
    select(text, node);
    const target = selectionMenuTarget({ x: 130, y: 205 }, details);
    expect(target?.text).toBe(text);
    expect(target?.quote).toBeNull();
    expect(selectionMenuTarget({ x: 300, y: 205 }, details)).toBeNull();
    expect(selectionMenuTarget({ x: 130, y: 205 }, { ...details, body: new ElementMock() as unknown as HTMLElement })).toBeNull();
    selected = null;
    call.mockResolvedValue(done("译文"));
    target!.translate!();
    await flush();
    expect(call.mock.calls[0]?.[0].text).toContain("first line\n\nlast line");
    expect(panel().querySelector(".panel-body")?.textContent).toBe("译文");
  });

  it("does not enable the selection bar after a detail-only translation", async () => {
    act(() => renderer?.unmount());
    renderer = undefined;
    const node = surface({ agentId: "detail-agent", kind: "tool_output", streaming: false });
    const details = { body: node.parentElement as unknown as HTMLElement, tokens };
    selected = { text: "original", node };
    const action = selectionMenuTarget({ x: 130, y: 205 }, details)?.translate;
    expect(action).toBeTypeOf("function");
    call.mockResolvedValue(done("译文"));
    action!();
    await flush();
    expect(call).toHaveBeenCalledOnce();
    select("another selection", node);
    expect(host()).toBeUndefined();
  });

  it("offers copy and translate in a details sidebar and restores Add to chat in the conversation", async () => {
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const sidebar = new ElementMock();
    sidebar.dataset.bcnocomposer = "";
    body.appendChild(sidebar);
    const details = surface(scope);
    const root = details.parentElement!;
    root.remove();
    sidebar.appendChild(root);
    const chat = surface(scope);

    select("same reply", details);
    const selectionSource = () => (host() as ElementMock & { bcSelectionSource(): ElementMock | null }).bcSelectionSource();
    expect(selectionSource()).toBe(root);
    expect(button("Copy")!.hidden).toBe(false);
    expect(button("Translate")!.hidden).toBe(false);
    expect(button("Add to chat")!.hidden).toBe(true);
    expect(host().all((node) => node.className === "row-separator" && !node.hidden)).toHaveLength(1);
    button("Add to chat")!.click();
    expect(copy).not.toHaveBeenCalled();

    call.mockResolvedValue(done("译文"));
    button("Translate")!.click();
    await flush();
    selected = null;
    expect(selectionSource()).toBe(root);

    select("same reply", chat);
    expect(selectionSource()).toBe(chat.parentElement);
    expect(button("Add to chat")!.hidden).toBe(false);
    expect(host().all((node) => node.className === "row-separator" && !node.hidden)).toHaveLength(2);
  });

  it("restores Add to chat and selection-menu quote inside a sidebar detail chat", () => {
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: false };
    const sidebar = new ElementMock();
    sidebar.dataset.bcnocomposer = "";
    body.appendChild(sidebar);
    const detailChat = new ElementMock();
    detailChat.dataset.bccomposer = "";
    sidebar.appendChild(detailChat);
    const chatNode = surface(scope);
    chatNode.parentElement!.remove();
    detailChat.appendChild(chatNode.parentElement!);

    select("sidebar chat reply", chatNode);
    expect(button("Add to chat")!.hidden).toBe(false);
    expect(host().all((node) => node.className === "row-separator" && !node.hidden)).toHaveLength(2);
    expect(selectionMenuTarget({ x: 130, y: 205 })?.quote).toBeTypeOf("function");

    const nestedNoComposer = new ElementMock();
    nestedNoComposer.dataset.bcnocomposer = "";
    detailChat.appendChild(nestedNoComposer);
    const blockedNode = surface(scope);
    blockedNode.parentElement!.remove();
    nestedNoComposer.appendChild(blockedNode.parentElement!);

    select("blocked inside detail chat", blockedNode);
    expect(button("Add to chat")!.hidden).toBe(true);
    expect(selectionMenuTarget({ x: 130, y: 205 })?.quote).toBeNull();
  });

  it("shows the toolbar when a whole paragraph ends at the next element boundary", () => {
    const node = surface({ agentId: "session-1", kind: "assistant_message", streaming: false });
    selected = { text: "Fix version update checks.\n", node, focus: new ElementMock(), rangeText: "Fix version update checks." };
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(0);
    expect(display()).toBe("block");
    expect(button("Translate")).toBeDefined();
  });

  it("keeps the toolbar and the block breaks for several whole paragraphs ending at the next element", async () => {
    // Chromium (checked headless): Selection gives "A\n\nB", Range gives "AB".
    call.mockResolvedValue(done("译文"));
    const node = surface({ agentId: "session-1", kind: "assistant_message", streaming: false });
    selected = { text: "First paragraph.\n\nSecond paragraph.\n\n", node, focus: new ElementMock(),
      rangeText: "First paragraph.Second paragraph." };
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(0);
    expect(display()).toBe("block");
    button("Translate")!.click();
    await flush();
    expect(call.mock.calls[0]![0]).toMatchObject({ text: "First paragraph.\n\nSecond paragraph." });
  });

  it("does not show the toolbar when a selection includes text outside the surface", () => {
    const node = surface({ agentId: "session-1", kind: "assistant_message", streaming: false });
    selected = { text: "Reply outside text", node, focus: new ElementMock(), rangeText: "Reply", outsideText: "outside text" };
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(0);
    expect(display()).toBe("none");
  });

  it("resizes from either side and the bottom while keeping the opposite edge fixed", () => {
    act(() => renderer?.unmount());
    renderer = undefined;
    const anchor = Object.assign(new ElementMock(), {
      getBoundingClientRect: () => ({ left: 400, top: 200, bottom: 220, width: 100, height: 20 }),
    });
    body.appendChild(anchor);
    const popup = createMessageTranslationBar(anchor as unknown as HTMLElement, tokens, { close() {}, retry() {}, settings() {} }, "Original");
    popup.setView({ status: "running", targetCode: "zh-CN", text: "译文" });
    bar().offsetWidth = 500;
    const pointer = (type: string, x: number, y: number) => Object.assign(new Event(type, { cancelable: true }), { button: 0, clientX: x, clientY: y });
    const drag = (edge: string, x: number, y: number) => {
      host().querySelector(`.resize-${edge}`)!.dispatchEvent(pointer("pointerdown", 100, 100));
      page.dispatchEvent(pointer("pointermove", x, y));
      page.dispatchEvent(pointer("pointerup", x, y));
    };
    const left = parseFloat(host().style.getPropertyValue("left"));
    drag("left", 50, 100);
    expect(parseFloat(host().style.getPropertyValue("left"))).toBe(left - 50);
    expect(bar().style.getPropertyValue("--bc-panel-width")).toBe("550px");
    bar().offsetWidth = 550;
    drag("right", 140, 100);
    expect(parseFloat(host().style.getPropertyValue("left"))).toBe(left - 50);
    expect(bar().style.getPropertyValue("--bc-panel-width")).toBe("590px");
    const top = host().style.getPropertyValue("top");
    drag("bottom", 100, 140);
    expect(host().style.getPropertyValue("top")).toBe(top);
    expect(bar().style.getPropertyValue("--bc-panel-height")).toBe("70px");
    popup.dispose();
  });
  it("draws the translation panel as the hover preview: corner, shadow, header strip and buttons", async () => {
    const { FLOAT, floatShadow, PREVIEW_HEADER, scrollEdgeShadow } = await import("../../client/ui/tokens/float");
    const { previewPanelCss, previewPanelVars } = await import("../../client/ui/preview-panel-dom");
    const { edgeShadow, edgeTone } = await import("../../client/ui/edge");
    act(() => renderer?.unmount());
    renderer = undefined;
    const anchor = Object.assign(new ElementMock(), {
      getBoundingClientRect: () => ({ left: 120, top: 200, bottom: 220, width: 100, height: 20 }),
    });
    body.appendChild(anchor);
    const popup = createMessageTranslationBar(anchor as unknown as HTMLElement, tokens, { close: vi.fn(), retry: vi.fn(), settings: vi.fn() }, "Original");
    popup.setView({ status: "done", result: done("译文") as never });
    // The panel's shadow carries its half-point edge as the first ring (`ui/edge.ts`).
    expect(host().style.getPropertyValue("--bc-panel-shadow")).toBe(edgeShadow(edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark), floatShadow(tokens)));
    // The hover preview's header, buttons and scroll body, from the one shared module.
    for (const [name, value] of previewPanelVars(tokens)) expect(host().style.getPropertyValue(name)).toBe(value);
    expect(host().style.getPropertyValue("--bc-preview-head-shadow")).toBe(scrollEdgeShadow(tokens.isDark));
    const css = host().all((node) => node.textContent.includes(".bar.translating"))[0]!.textContent.replace(/\s+/g, " ");
    expect(css).toContain(`.bar.translating { width: var(--bc-panel-width); padding: 0; border-radius: ${FLOAT.radius}px; box-shadow: var(--bc-panel-shadow); }`);
    const shared = previewPanelCss({ head: ".bar.translating .row", button: ".bar.translating :is(.row, .panel-actions) .btn", body: ".panel-body", bodyBottom: 0 })
      .replace(/\s+/g, " ").trim();
    expect(css).toContain(shared);
    expect(shared).toContain(`padding: ${PREVIEW_HEADER.paddingY}px ${PREVIEW_HEADER.paddingX}px; border-bottom: ${PREVIEW_HEADER.border}px solid var(--bc-preview-head-border);`);
    // The body's top inset is inside its scroller, so text scrolls up under the header.
    expect(shared).toContain(`padding: ${PREVIEW_HEADER.bodyInset}px ${PREVIEW_HEADER.bodyInset}px 0px;`);
    expect(css).toContain(`padding: 0 ${PREVIEW_HEADER.bodyInset}px ${PREVIEW_HEADER.footerInset}px;`);
    // The host's thin scrollbar, not a scrollbar of its own.
    expect(shared).toContain("scrollbar-width: thin; scrollbar-color: var(--bc-preview-thumb) transparent;");
    expect(css).not.toContain("::-webkit-scrollbar");
    for (const name of ["panel-toggle", "panel-settings"]) {
      expect(css).toContain(`.row .${name} { ${name === "panel-settings" ? "margin-left: auto; " : ""}padding: 0; width: ${FLOAT.item}px; height: ${FLOAT.item}px;`);
    }
    expect(css).toContain(`.panel-actions .btn { position: relative; width: ${FLOAT.item}px; height: ${FLOAT.item}px;`);
    expect(css).not.toMatch(/28px/);
    expect(PREVIEW_HEADER.footerInset).toBeLessThan(PREVIEW_HEADER.bodyInset);
    popup.dispose();
  });
  it("casts the header's shadow only while the translation is scrolled under it", () => {
    act(() => renderer?.unmount());
    renderer = undefined;
    const anchor = Object.assign(new ElementMock(), {
      getBoundingClientRect: () => ({ left: 120, top: 200, bottom: 220, width: 100, height: 20 }),
    });
    body.appendChild(anchor);
    const popup = createMessageTranslationBar(anchor as unknown as HTMLElement, tokens, { close: vi.fn(), retry: vi.fn(), settings: vi.fn() }, "Original");
    popup.setView({ status: "done", result: done("译文") as never });
    const header = host().all((node) => node.matches(".row"))[0]!;
    const scroller = () => host().all((node) => node.className.startsWith("panel-body"))[0]! as ElementMock & { scrollTop?: number };
    const scrollTo = (offset: number) => { scroller().scrollTop = offset; scroller().dispatchEvent(new Event("scroll")); };
    expect(header.getAttribute("data-scrolled")).toBeNull();
    scrollTo(40);
    expect(header.getAttribute("data-scrolled")).toBe("");
    scrollTo(0);
    expect(header.getAttribute("data-scrolled")).toBeNull();
    scrollTo(40);
    // A redraw puts in a new body at its top, and the header goes flat with it.
    popup.setView({ status: "done", result: done("新的译文") as never });
    expect(header.getAttribute("data-scrolled")).toBeNull();
    scrollTo(40);
    popup.setView({ status: "running" } as never);
    expect(header.getAttribute("data-scrolled")).toBeNull();
    popup.dispose();
  });
  it("shows a free service's greyscale logo before its name once the daemon sends it", async () => {
    const { setMarkLoader } = await import("../../client/components/marks");
    act(() => renderer?.unmount());
    renderer = undefined;
    let answer!: (marks: Record<string, string>) => void;
    const loader = vi.fn(() => new Promise<Record<string, string>>((resolve) => { answer = resolve; }));
    setMarkLoader(loader);
    try {
      const anchor = Object.assign(new ElementMock(), {
        getBoundingClientRect: () => ({ left: 120, top: 200, bottom: 220, width: 100, height: 20 }),
      });
      body.appendChild(anchor);
      const popup = createMessageTranslationBar(anchor as unknown as HTMLElement, tokens, { close: vi.fn(), retry: vi.fn(), settings: vi.fn() }, "Original");
      popup.setView({
        status: "done", result: done("译文") as never,
        modelInfo: { provider: "https://edge.microsoft.com", model: "Microsoft Translator", mode: "free", mark: "service-gray:microsoft" },
      });
      const model = () => panel().querySelector(".panel-model")!;
      expect(model().children[0]!.className).toBe("model-mark");
      expect(model().textContent).toBe("Microsoft Translator");
      await flush();
      expect(loader).toHaveBeenCalledWith(["service-gray:microsoft"]);
      await act(async () => answer({ "service-gray:microsoft": "data:image/png;base64,AAAA" }));
      await flush();
      expect((model().children[0] as unknown as { src: string }).src).toBe("data:image/png;base64,AAAA");
      popup.setView({ status: "error", error: "failed", targetCode: "zh", modelInfo: { provider: "https://api.example.test", model: "test-model", mode: "openai" } });
      expect(model().innerHTML).toContain('<svg viewBox="0 0 24 24" aria-hidden="true">');
      expect(model().textContent).toBe("test-model");
      popup.dispose();
    } finally {
      setMarkLoader(null);
    }
  });
  it("uses the same movable panel for whole messages and cleans it up", () => {
    act(() => renderer?.unmount());
    renderer = undefined;
    const anchor = Object.assign(new ElementMock(), {
      getBoundingClientRect: () => ({ left: 120, top: 200, bottom: 220, width: 100, height: 20 }),
    });
    body.appendChild(anchor);
    const close = vi.fn();
    const retry = vi.fn();
    const settings = vi.fn();
    const popup = createMessageTranslationBar(anchor as unknown as HTMLElement, tokens, { close, retry, settings }, "Original message");
    popup.setView({ status: "done", result: done("完整译文") as never });
    expect(bar().classList.contains("standalone")).toBe(true);
    expect(host().querySelector(".panel-heading")?.textContent).toBe("Translate");
    button("Show original")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("Original message");
    button("Copy original")!.click();
    expect(copy).toHaveBeenCalledWith("Original message");
    button("Show translation")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("完整译文");
    updateEnhancerPreferences({ language: "zh" });
    popup.setView({ status: "running", targetCode: "zh-CN", text: "译文" });
    expect(host().querySelector(".panel-heading")?.textContent).toBe("翻译");
    popup.setView({ status: "done", result: done("完整译文") as never });
    expect(panel().textContent).toContain("完整译文");
    const bodyPress = new Event("mousedown", { cancelable: true });
    Object.defineProperty(bodyPress, "target", { value: panel().querySelector(".panel-body") });
    bar().dispatchEvent(bodyPress);
    expect(bodyPress.defaultPrevented).toBe(false);
    const headerPress = new Event("mousedown", { cancelable: true });
    Object.defineProperty(headerPress, "target", { value: button("Translate") });
    bar().dispatchEvent(headerPress);
    expect(headerPress.defaultPrevented).toBe(true);
    button("Retry")!.click();
    button("Copy translation")!.click();
    expect(retry).toHaveBeenCalledOnce();
    expect(copy).toHaveBeenCalledWith("完整译文");
    const pointer = (type: string, x: number, y: number) => Object.assign(new Event(type, { cancelable: true }), { button: 0, clientX: x, clientY: y });
    const left = parseFloat(host().style.getPropertyValue("left"));
    host().all((node) => node.className === "drag-handle")[0]!.dispatchEvent(pointer("pointerdown", 100, 100));
    page.dispatchEvent(pointer("pointermove", 160, 140));
    page.dispatchEvent(pointer("pointerup", 160, 140));
    host().all((node) => node.className === "resize-handle")[0]!.dispatchEvent(pointer("pointerdown", 100, 100));
    page.dispatchEvent(pointer("pointermove", 200, 170));
    page.dispatchEvent(pointer("pointerup", 200, 170));
    popup.setView({ status: "running", targetCode: "zh-CN", text: "新译文" });
    expect(parseFloat(host().style.getPropertyValue("left"))).toBe(left + 60);
    expect(bar().style.getPropertyValue("--bc-panel-width")).toBe("360px");
    expect(panel().textContent).toContain("新译文");
    button("Translation settings")!.click();
    expect(settings).toHaveBeenCalledOnce();
    doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    expect(close).toHaveBeenCalledOnce();
    popup.dispose();
    expect(body.children.some((child) => child.getAttribute("data-bcselectionbar") !== null)).toBe(false);
  });
  it("keeps the translation visible when the page scrolls", async () => {
    call.mockResolvedValue(done("译文"));
    select("selected text", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    const position = [host().style.getPropertyValue("left"), host().style.getPropertyValue("top")];
    page.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(150);
    expect(display()).toBe("block");
    expect(panel().textContent).toContain("译文");
    expect([host().style.getPropertyValue("left"), host().style.getPropertyValue("top")]).toEqual(position);
  });

  it("keeps the translation after the selected content is replaced and its renderer unmounts", async () => {
    call.mockResolvedValue(done("译文"));
    select("selected text", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    selected = null;
    doc.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(150);
    expect(display()).toBe("block");
    expect(button("Copy")!.hidden).toBe(true);
    expect(button("Add to chat")!.hidden).toBe(true);
    act(() => renderer?.unmount());
    renderer = undefined;
    expect(display()).toBe("block");
    expect(panel().textContent).toContain("译文");
    doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    vi.advanceTimersByTime(150);
    expect(body.children.some((child) => child.getAttribute("data-bcselectionbar") !== null)).toBe(false);
  });

  it("moves and resizes the translation while preserving its text and selection", async () => {
    call.mockResolvedValue(done("译文"));
    select("selected text", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    expect(button("Translate")!.textContent).toBe("Translate");
    expect(host().querySelector(".drag-handle")?.textContent).toBe("");
    const pointer = (type: string, x: number, y: number) => Object.assign(new Event(type, { cancelable: true }), { button: 0, clientX: x, clientY: y });
    const startLeft = parseFloat(host().style.getPropertyValue("left"));
    const startTop = parseFloat(host().style.getPropertyValue("top"));
    host().all((node) => node.className === "drag-handle")[0]!.dispatchEvent(pointer("pointerdown", 100, 100));
    page.dispatchEvent(pointer("pointermove", 160, 140));
    page.dispatchEvent(pointer("pointerup", 160, 140));
    expect(parseFloat(host().style.getPropertyValue("left"))).toBe(startLeft + 60);
    expect(parseFloat(host().style.getPropertyValue("top"))).toBe(startTop + 40);
    host().all((node) => node.className === "resize-handle")[0]!.dispatchEvent(pointer("pointerdown", 100, 100));
    page.dispatchEvent(pointer("pointermove", 200, 170));
    page.dispatchEvent(pointer("pointerup", 200, 170));
    expect(bar().style.getPropertyValue("--bc-panel-width")).toBe("360px");
    expect(bar().style.getPropertyValue("--bc-panel-height")).toBe("100px");
    expect(panel().textContent).toContain("译文");
    expect(selected!.text).toBe("selected text");
    expect(display()).toBe("block");
  });
  it("translates only the selected tool error on its own host and agent", async () => {
    call.mockResolvedValue(done("执行超时"));
    const node = surface({ agentId: "tool-agent", kind: "tool_output", streaming: false });
    select("js execution timed out; kernel reset", node);
    expect(button("Translate")!.hidden).toBe(false);
    button("Translate")!.click();
    await flush();
    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]![0]).toMatchObject({
      action: "start", agentId: "tool-agent", sourceKind: "tool_output",
      text: "js execution timed out; kernel reset",
    });
    expect(panel().textContent).toContain("执行超时");
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "tool-off");
    select("other output", node);
    expect(button("Translate")!.hidden).toBe(true);
  });
  it("translates a selected user message through its own session", async () => {
    call.mockResolvedValue(done("请检查日志"));
    select("check logs", surface({ agentId: "session-1", kind: "user_message", streaming: false }));
    expect(button("Translate")!.hidden).toBe(false);
    button("Translate")!.click();
    await flush();
    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]![0]).toMatchObject({ agentId: "session-1", sourceKind: "user_message", text: "check logs" });
    expect(panel().textContent).toContain("请检查日志");
  });

  it("offers Translate only for a reply or thought selection while translation is on", () => {
    select("tool output", surface(null));
    expect(display()).toBe("block");
    expect(button("Translate")!.hidden).toBe(true);
    expect(button("Translation settings")!.hidden).toBe(true);
    expect(host().all((node) => node.className === "row-separator").map((node) => node.hidden)).toEqual([false, true]);
    select("reply words", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    expect(button("Translate")!.hidden).toBe(false);
    expect(host().all((node) => node.className === "row-separator").map((node) => node.hidden)).toEqual([false, false]);
    expect(host().all((node) => node.textContent.includes(".row-separator { width: 0.5px"))).not.toHaveLength(0);
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "off");
    select("reply words again", surface({ agentId: "agent-1", kind: "reasoning", streaming: false }));
    expect(button("Translate")!.hidden).toBe(true);
    expect(host().all((node) => node.className === "row-separator").map((node) => node.hidden)).toEqual([false, true]);
    expect(call).not.toHaveBeenCalled();
  });

  it("updates an already-open selection bar and reads the selected host's own translation settings", async () => {
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "host-a-off");
    const nodeA = surface({ agentId: "agent-1", kind: "assistant_message", streaming: false });
    select("live toggle words", nodeA);
    expect(display()).toBe("block");
    expect(button("Translate")!.hidden).toBe(true);

    // Turning translation on reveals Translate on the already-open bar without a new selection.
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5" }, "host-a-on");
    vi.advanceTimersByTime(0);
    expect(button("Translate")!.hidden).toBe(false);

    // Turning it back off hides Translate on the open bar.
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "host-a-off-2");
    vi.advanceTimersByTime(0);
    expect(button("Translate")!.hidden).toBe(true);

    // A selection from another host follows that host's own settings store, not this bundle's.
    const otherSettings = createTranslationSettingsSync();
    otherSettings.report({
      status: "ready",
      revision: "host-b-on",
      values: { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5" },
    });
    const otherCall = vi.fn(async () => ({ ...done("另一台译文"), state: "done" as const }));
    const rootB = new ElementMock();
    rootB.dataset = { bcselection: "true", ...selectionScopeDataSet({ agentId: "agent-2", kind: "assistant_message", streaming: false })! };
    bindSelectionScopeElement(rootB, {
      agentId: "agent-2",
      kind: "assistant_message",
      streaming: false,
      lent: { translator: { call: otherCall }, paseo: {} as never, settings: otherSettings },
    });
    const nodeB = new ElementMock();
    rootB.appendChild(nodeB);
    body.appendChild(rootB);

    select("host b words", nodeB);
    expect(button("Translate")!.hidden).toBe(false);
    expect(selectionMenuTarget({ x: 130, y: 205 })?.translate).toBeTypeOf("function");

    otherSettings.report({ status: "ready", revision: "host-b-off", values: { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false } });
    vi.advanceTimersByTime(0);
    expect(button("Translate")!.hidden).toBe(true);
    expect(selectionMenuTarget({ x: 130, y: 205 })?.translate).toBeNull();

    otherSettings.report({
      status: "ready",
      revision: "host-b-on-2",
      values: { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5" },
    });
    vi.advanceTimersByTime(0);
    expect(button("Translate")!.hidden).toBe(false);
    button("Translate")!.click();
    await flush();
    expect(otherCall).toHaveBeenCalledOnce();
    expect(panel().textContent).toContain("另一台译文");
  });

  it("translates exactly the selection and displays raw HTML as text in the bounded panel", async () => {
    let firstToken!: (value: unknown) => void;
    let finish!: (value: unknown) => void;
    call.mockImplementationOnce(() => new Promise((resolve) => { firstToken = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    page.innerWidth = 300;
    select("  the selected words  ", surface({ agentId: "agent-1", kind: "reasoning", streaming: false }));
    page.innerHeight = 200;
    button("Translate")!.click();
    await flush();
    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]![0]).toMatchObject({ action: "start", agentId: "agent-1", text: "the selected words", sourceKind: "reasoning" });
    expect(bar().classList.contains("translating")).toBe(true);
    expect(button("Copy")!.hidden).toBe(true);
    expect(button("Add to chat")!.hidden).toBe(true);
    expect(host().all((node) => node.className === "row-separator").every((node) => node.hidden)).toBe(true);
    expect(panel().textContent).toContain("Translating...");
    const loading = panel().querySelector(".activity-grid")!;
    expect(loading.children).toHaveLength(6);
    expect(loading.parentElement?.className).toBe("panel-message");
    const head = panel().querySelector(".panel-head")!;
    expect(head.querySelector(".activity-grid")).toBeNull();
    expect(head.querySelector(".panel-model")?.textContent).toBe("gpt-5");
    expect(head.querySelector(".panel-title")?.textContent).toBe("English");
    expect(head.parentElement?.className).toBe("panel-footer");
    expect(panel().querySelector(".panel-footer")?.children[0]).toBe(head);
    expect(head.querySelector(".model-mark")).toBeNull();
    expect(head.textContent).not.toContain("Translation ·");
    expect(button("Translation settings")?.parentElement?.className).toBe("row");
    expect(button("Translation settings")?.hidden).toBe(false);
    expect(panel().textContent).toContain("gpt-5");
    expect(panel().textContent).not.toContain("Codex");

    await act(async () => firstToken({ state: "running", text: "第" }));
    await flush();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("第");
    expect(panel().querySelector(".panel-message")).toBeNull();
    expect(button("Copy translation")).toBeUndefined();

    const markup = '<img src=x onerror="alert(1)">';
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2), { timeout: 2500 });
    await act(async () => finish(done(markup)));
    await flush();
    const text = panel().querySelector(".panel-body")!;
    expect(text.textContent).toBe(markup);
    expect(text.all((node) => node.tag === "img")).toHaveLength(0);
    expect(panel().textContent).not.toContain("Thinking was NOT disabled");
    expect(panel().all((node) => node.html.includes("img"))).toEqual([]);
    button("Show original")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("the selected words");
    button("Copy original")!.click();
    expect(copy).toHaveBeenCalledWith("the selected words");
    button("Show translation")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe(markup);
    expect(button("Copy translation")?.dataset.tip).toBe("Copy translation");
    expect(button("Retry")?.dataset.tip).toBe("Retry");
    expect(button("Retry")?.dataset.icon).toBe("retry");
    button("Copy translation")!.click();
    expect(button("Copy translation")?.dataset.tip).toBe("Copied");
    expect(copy).toHaveBeenCalledWith(markup);
    // Still up after copying the translation.
    expect(display()).toBe("block");

    // Width and body height fit a small window; the bar stays on screen.
    expect(bar().style.getPropertyValue("--bc-panel-width")).toBe("284px");
    const max = Number.parseInt(bar().style.getPropertyValue("--bc-panel-max"), 10);
    expect(max).toBeLessThanOrEqual(200 - 16);
    expect(Number.parseInt(host().style.getPropertyValue("top"), 10)).toBeGreaterThanOrEqual(8);
  });

  it("renders translated and original Markdown independently from the source view and clipboard", async () => {
    const original = "| Item |\n| --- |\n| **Seed** |";
    const translated = "| 内容 |\n| --- |\n| **种子** |\n\n1. 步骤\n\n```sh\necho ok\n```";
    call.mockResolvedValueOnce(done(translated));
    select(original, surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    const content = () => panel().querySelector(".panel-body")!;
    const elements = (tag: string) => content().all((node) => node.tag === tag);
    expect(elements("td")[0]?.textContent).toBe("种子");
    expect(elements("strong")[0]?.textContent).toBe("种子");
    expect(elements("li")[0]?.textContent).toBe("步骤");
    expect(elements("pre")[0]?.textContent).toBe("echo ok");
    button("Copy translation")!.click();
    expect(copy).toHaveBeenLastCalledWith(translated);

    button("Show raw text")!.click();
    expect(content().textContent).toBe(translated);
    expect(elements("table")).toHaveLength(0);
    button("Show original")!.click();
    expect(content().textContent).toBe(original);
    button("Render Markdown")!.click();
    expect(elements("strong")[0]?.textContent).toBe("Seed");
    button("Copy original")!.click();
    expect(copy).toHaveBeenLastCalledWith(original);
  });

  it("keeps a fading panel stable after its selection is gone", async () => {
    const { seedMarkBitmaps } = await import("../../client/components/marks");
    call.mockResolvedValue(done("译文"));
    select("the selected words", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    button("Show original")!.click();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("the selected words");
    // A press elsewhere clears the selection and starts the fade out; the model's
    // mark answers within it and redraws the panel.
    selected = null;
    doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    expect(() => seedMarkBitmaps({ "lobe:codex": "data:image/png;base64,AA==" })).not.toThrow();
    expect(panel().querySelector(".panel-body")?.textContent).toBe("the selected words");
    expect(button("Copy original")).toBeDefined();
    vi.advanceTimersByTime(200);
    expect(display()).toBe("none");
  });

  it("opens settings on the selected host", async () => {
    const open = vi.fn();
    const release = registerTranslationSettingsOpener(lent(call).paseo, open);
    call.mockResolvedValue(done("好"));
    select("words", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    expect(panel().textContent).toContain("gpt-5");
    expect(panel().textContent).not.toContain("Codex");
    button("Translation settings")!.click();
    expect(open).toHaveBeenCalledWith("chat-presentation");
    expect(translationSettingsTarget()).toBe(true);
    clearTranslationSettingsTarget();
    release();
  });

  it("never shows one selection's result on another, and leaves with the bar", async () => {
    let finish!: (value: unknown) => void;
    call.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue(done("其他"));
    const node = surface({ agentId: "agent-1", kind: "assistant_message", streaming: false });
    select("first", node);
    button("Translate")!.click();
    await flush();
    select("second", node);
    expect(bar().classList.contains("translating")).toBe(false);
    expect(button("Copy")!.hidden).toBe(false);
    expect(button("Add to chat")!.hidden).toBe(false);
    await act(async () => finish(done("第一")));
    await flush();
    expect(panel().textContent).not.toContain("第一");
    expect(bar().classList.contains("translating")).toBe(false);

    // Back to the first selection: no panel until pressed, then its cached result.
    select("first", node);
    expect(panel().textContent).toBe("");
    button("Translate")!.click();
    await flush();
    expect(panel().textContent).toContain("第一");
    expect(call).toHaveBeenCalledOnce();

    // Escape dismisses the bar and its panel together.
    doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    vi.advanceTimersByTime(150);
    expect(display()).toBe("none");
    expect(panel().textContent).toBe("");
  });

  it("sends through the pane the text was selected in, also for one agent id on two hosts", async () => {
    const other = vi.fn(async () => done("另一台"));
    call.mockResolvedValue(done("本机"));
    const scope = { agentId: "agent-1", kind: "tool_output" as const, streaming: false };
    const here = surface(scope, call);
    const there = surface(scope, other);
    select("same words", there);
    button("Translate")!.click();
    await flush();
    expect(other).toHaveBeenCalledOnce();
    expect(call).not.toHaveBeenCalled();
    expect(panel().textContent).toContain("另一台");
    select("same words", here);
    // A different surface is a different selection: no panel until pressed.
    expect(panel().textContent).toBe("");
    button("Translate")!.click();
    await flush();
    // Another host is another cache entry: its own request, its own result.
    expect(call).toHaveBeenCalledOnce();
    expect(other).toHaveBeenCalledOnce();
    expect(panel().textContent).toContain("本机");
    expect(panel().textContent).not.toContain("另一台");

    // A marked element nobody bound (the attributes alone) routes nowhere.
    const forged = new ElementMock();
    forged.dataset = { bcselection: "true", ...selectionScopeDataSet(scope)! };
    const text = new ElementMock();
    forged.appendChild(text);
    body.appendChild(forged);
    select("forged", text);
    expect(button("Translate")!.hidden).toBe(true);
  });

  it("sends the selected text while streaming and does not resend when it settles", async () => {
    call.mockResolvedValue(done("好了"));
    const scope = { agentId: "agent-1", kind: "assistant_message" as const, streaming: true };
    const text = surface(scope);
    const root = text.parentElement!;
    select("settling words", text);
    button("Translate")!.click();
    await flush();
    expect(call).toHaveBeenCalledOnce();
    // What MarkdownView's ref does when the reply completes: rebind the same
    // element (cleanup, then the new scope). No selectionchange follows.
    bindSelectionScopeElement(root, null);
    bindSelectionScopeElement(root, { ...scope, streaming: false, lent: lent(call) });
    await flush();
    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]![0]).toMatchObject({ text: "settling words" });
    expect(panel().textContent).toContain("好了");
  });

  it("explains a missing translator and retries errors", async () => {
    call.mockRejectedValueOnce(new Error("quota")).mockResolvedValue(done("好"));
    select("no translator", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }, null));
    button("Translate")!.click();
    await flush();
    expect(panel().textContent).toContain("Translation is unavailable for this conversation");

    select("fails once", surface({ agentId: "agent-1", kind: "assistant_message", streaming: false }));
    button("Translate")!.click();
    await flush();
    expect(panel().textContent).toContain("Translation failed: quota");
    button("Retry")!.click();
    await flush();
    expect(panel().textContent).toContain("好");
    expect(call).toHaveBeenCalledTimes(2);
  });
});
