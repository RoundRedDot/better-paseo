import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { LINK_HREF_ATTRIBUTE, LINK_PANE_ATTRIBUTE } from "../../client/components/link-card-model";

const copyText = vi.hoisted(() => vi.fn(async () => true));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText }));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => null, useRpc: () => vi.fn() }));

import type { LinkCardConfig } from "../../client/components/link-card";
const { retainLinkPane, updateLinkPane } = await import("../../client/components/link-card");
const { bindSelectionScopeElement, selectionScopeDataSet } = await import("../../client/translation/selection");
const {
  DEFAULT_TIMELINE_TRANSLATION_SETTINGS, createTranslationSettingsSync, resetTranslationSettingsStoreForTests,
} = await import("../../client/translation/settings-store");
const { resetTranslationStoreForTests } = await import("../../client/translation/store");

class MockNode extends EventTarget {
  nodeType = 1;
  dataset: Record<string, string> = {};
  children: MockNode[] = [];
  parentElement: MockNode | null = null;
  className = "";
  title = "";
  hidden = false;
  offsetWidth = 340;
  offsetHeight = 96;
  private ownText = "";
  private attrs = new Map<string, string>();
  private props = new Map<string, string>();
  style = {
    setProperty: (k: string, v: string) => this.props.set(k, v),
    getPropertyValue: (k: string) => this.props.get(k) ?? "",
    removeProperty: (k: string) => this.props.delete(k),
  };
  constructor(readonly tag = "div") { super(); }
  get isConnected(): boolean {
    for (let at: MockNode | null = this; at; at = at.parentElement) if (at === body) return true;
    return false;
  }
  get textContent(): string { return this.ownText + this.children.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.children = []; this.ownText = v; }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k.startsWith("data-")) this.dataset[k.slice(5)] = v;
  }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  toggleAttribute(k: string, on: boolean) { if (on) this.attrs.set(k, ""); else this.attrs.delete(k); }
  attachShadow() { const root = new MockNode("#shadow"); root.parentElement = this; this.children.push(root); return root; }
  appendChild(child: MockNode) { child.parentElement = this; this.children.push(child); return child; }
  append(...nodes: (MockNode | string)[]) {
    for (const n of nodes) {
      if (typeof n === "string") this.ownText += n;
      else this.appendChild(n);
    }
  }
  replaceChildren(...nodes: (MockNode | string)[]) { this.children = []; this.ownText = ""; this.append(...nodes); }
  remove() {
    if (!this.parentElement) return;
    const i = this.parentElement.children.indexOf(this);
    if (i >= 0) this.parentElement.children.splice(i, 1);
    this.parentElement = null;
  }
  contains(node: MockNode | null): boolean {
    for (let at = node; at; at = at.parentElement) if (at === this) return true;
    return false;
  }
  matches(selector: string): boolean {
    const attrMatch = /^\[([a-z0-9-]+)\]$/.exec(selector);
    if (attrMatch) {
      const name = attrMatch[1]!;
      return this.attrs.has(name) || (name.startsWith("data-") && name.slice(5) in this.dataset);
    }
    const attrVal = /^\[([a-z0-9-]+)="([^"]*)"\]$/.exec(selector);
    if (attrVal) {
      const name = attrVal[1]!;
      const val = this.attrs.get(name) ?? (name.startsWith("data-") ? this.dataset[name.slice(5)] : undefined);
      return val === attrVal[2];
    }
    if (selector.startsWith(".")) return this.className.split(" ").includes(selector.slice(1));
    return false;
  }
  closest(selector: string): MockNode | null {
    for (let at: MockNode | null = this; at; at = at.parentElement) if (at.matches(selector)) return at;
    return null;
  }
  all(predicate: (n: MockNode) => boolean): MockNode[] {
    return this.children.flatMap((c) => [...(predicate(c) ? [c] : []), ...c.all(predicate)]);
  }
  querySelectorAll(selector: string) { return this.all((n) => n.matches(selector)); }
  querySelector(selector: string) { return this.all((n) => n.matches(selector))[0] ?? null; }
  getClientRects() { return [{ left: 200, right: 320, top: 200, bottom: 220, width: 120, height: 20 }]; }
  getBoundingClientRect() { return { left: 200, right: 320, top: 200, bottom: 220, width: 120, height: 20 }; }
  focus() {}
  click() { this.dispatchEvent(new Event("click")); }
}

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#6b6b75", accent: "#3b6fe0",
  accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c",
});

let body: MockNode;
let doc: EventTarget;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("__rnMockOS", "web");
  body = new MockNode("body");
  doc = new EventTarget();
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1280,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (cb: () => void) => { cb(); return 1; },
    cancelAnimationFrame: () => {},
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("requestAnimationFrame", win.requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", win.cancelAnimationFrame);
  vi.stubGlobal("Node", MockNode);
  vi.stubGlobal("document", Object.assign(doc, {
    body,
    createElement: (tag: string) => new MockNode(tag),
    createElementNS: (_ns: string, tag: string) => new MockNode(tag),
    querySelectorAll: (sel: string) => body.querySelectorAll(sel),
  }));
  resetTranslationSettingsStoreForTests();
  resetTranslationStoreForTests();
});

afterEach(() => {
  (globalThis as unknown as Record<string, { dispose(): void } | undefined>).__betterPaseoLinkCard?.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("link hover card translation toggle", () => {
  it("hides Translate when translationAllowed is false and adds it live when toggled on", async () => {
    const pane = "pane-link-toggle";
    const hostSettings = createTranslationSettingsSync();
    hostSettings.report({ status: "ready", revision: "off", values: { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false } });
    const translateCall = vi.fn(async () => ({
      state: "done" as const,
      translation: "测试页面标题",
      targetLanguageCode: "zh-CN",
      origin: "https://api.example.test",
      model: "gpt-5",
    }));

    const baseConfig = (translationAllowed: boolean): LinkCardConfig => ({
      tokens,
      zh: false,
      googleAllowed: false,
      translationAllowed,
      lookup: async () => ({ title: "Example Page Title", retry: false }),
      openFolder: async () => {},
      fileBytes: async () => null,
    });

    const releasePane = retainLinkPane(pane, baseConfig(false));
    const scopeEl = new MockNode("div");
    const scope = {
      agentId: "agent-1",
      kind: "assistant_message" as const,
      streaming: false,
      lent: { translator: { call: translateCall }, paseo: {} as never, settings: hostSettings },
    };
    const data = selectionScopeDataSet(scope)!;
    for (const [k, v] of Object.entries(data)) scopeEl.setAttribute(`data-${k}`, v);
    bindSelectionScopeElement(scopeEl, scope);

    const link = new MockNode("a");
    link.setAttribute(LINK_HREF_ATTRIBUTE, "https://example.org/docs");
    link.setAttribute(LINK_PANE_ATTRIBUTE, pane);
    scopeEl.appendChild(link);
    body.appendChild(scopeEl);

    const over = new Event("mouseover");
    Object.defineProperty(over, "target", { value: link });
    doc.dispatchEvent(over);
    await vi.advanceTimersByTimeAsync(400);

    const cardHost = () => body.children.find((c) => c.getAttribute("data-bclinkcard") !== null)!;
    const translateBtn = () => cardHost().querySelector('[data-slot="translate"]');

    expect(cardHost()).toBeDefined();
    expect(cardHost().textContent).toContain("Example Page Title");
    expect(translateBtn()).toBeNull();

    // Turning translation on updates the already-open card without re-hovering.
    hostSettings.report({
      status: "ready",
      revision: "on",
      values: { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "gpt-5" },
    });
    updateLinkPane(pane, baseConfig(true));
    expect(translateBtn()).not.toBeNull();

    // Clicking Translate uses the pane's host settings store and translates the title.
    translateBtn()!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(translateCall).toHaveBeenCalledOnce();
    expect(cardHost().textContent).toContain("测试页面标题");

    // Turning translation back off removes the Translate button from the open card.
    updateLinkPane(pane, baseConfig(false));
    expect(translateBtn()).toBeNull();

    releasePane();
  });
});
