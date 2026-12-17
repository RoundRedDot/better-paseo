import { describe, expect, it } from "vitest";
import { PAGE_SCRIPT } from "../../client/details/page-script";
import { createBodyScroll } from "../../client/details/shell/body-handover";

type Listener = (event: unknown) => void;

interface FakeNode {
  nodeType: number;
  scrollTop: number;
  scrollHeight?: number;
  parentElement: FakeNode | null;
}

/** Runs the page script against a minimal window and document; returns what it posted and how to drive it. */
function loadPage() {
  const listeners = { window: new Map<string, Listener[]>(), document: new Map<string, Listener[]>() };
  const on = (map: Map<string, Listener[]>) => (type: string, listener: Listener) => {
    map.set(type, [...(map.get(type) ?? []), listener]);
  };
  const posted: unknown[] = [];
  const html: FakeNode = { nodeType: 1, scrollTop: 0, parentElement: null };
  const body: FakeNode = { nodeType: 1, scrollTop: 0, parentElement: html };
  const win = {
    scrollX: 0, scrollY: 0, innerWidth: 400, innerHeight: 800,
    addEventListener: on(listeners.window),
    parent: { postMessage: (value: unknown) => posted.push(value) },
    scrollTo() {},
  };
  const doc = {
    head: { appendChild() {} },
    createElement: () => ({ textContent: "" }),
    body,
    addEventListener: on(listeners.document),
  };
  const source = PAGE_SCRIPT.replace(/^<script>/, "").replace(/<\/script>$/, "");
  new Function("window", "document", source)(win, doc);
  const fire = (map: Map<string, Listener[]>, type: string, event: unknown = {}) => map.get(type)?.forEach((listener) => listener(event));
  return {
    win,
    body,
    edges: () => posted.filter((value): value is { scrolled: boolean } =>
      typeof value === "object" && value !== null && "scrolled" in value).map((value) => value.scrolled),
    more: () => posted.filter((value): value is { more: boolean } =>
      typeof value === "object" && value !== null && "more" in value).map((value) => value.more),
    tops: () => posted.filter((value): value is { type: string; top: boolean } =>
      typeof value === "object" && value !== null && (value as { type?: unknown }).type === "bp-page-top").map((value) => value.top),
    scroll: () => fire(listeners.document, "scroll"),
    touchStart: (target: unknown, fingers = 1) => fire(listeners.window, "touchstart", { target, touches: new Array(fingers).fill({ clientX: 0, clientY: 0 }), preventDefault() {} }),
    touchEnd: (fingersLeft = 0) => fire(listeners.window, "touchend", { touches: new Array(fingersLeft).fill({}) }),
  };
}

describe("the page script's top report", () => {
  it("casts the edge during a drag without giving the gesture back to the drawer", () => {
    const page = loadPage();
    page.touchStart(page.body);
    page.win.scrollY = 50;
    page.scroll();
    page.win.scrollY = 0;
    page.scroll();
    expect(page.edges()).toEqual([true, false]);
    expect(page.tops()).toEqual([]);
  });

  it("only fades the bottom while the page has more to scroll", () => {
    const page = loadPage();
    page.body.scrollHeight = 1200;
    page.scroll();
    page.win.scrollY = 100;
    page.scroll();
    page.win.scrollY = 400;
    page.scroll();
    page.win.scrollY = 100;
    page.scroll();
    expect(page.more()).toEqual([true, false, true]);
  });

  it("tells the drawer each time the page leaves or reaches its top", () => {
    const page = loadPage();
    page.win.scrollY = 300;
    page.scroll();
    page.scroll();
    page.win.scrollY = 0;
    page.scroll();
    expect(page.tops()).toEqual([false, true]);
  });

  it("counts a scroller around the touched element that has scrolled down", () => {
    const page = loadPage();
    const list: FakeNode = { nodeType: 1, scrollTop: 240, parentElement: page.body };
    const item: FakeNode = { nodeType: 1, scrollTop: 0, parentElement: list };
    page.touchStart(item);
    expect(page.tops()).toEqual([false]);
    page.touchEnd();
    // A touch outside that scroller is on a page at its top.
    page.touchStart({ nodeType: 3, scrollTop: 0, parentElement: null });
    expect(page.tops()).toEqual([false, true]);
  });

  it("holds the answer from the finger going down until every finger lifts", () => {
    const page = loadPage();
    page.win.scrollY = 300;
    page.scroll();
    page.touchStart(page.body);
    // The pull scrolls the page back to its top: the touch stays the page's.
    page.win.scrollY = 0;
    page.scroll();
    expect(page.tops()).toEqual([false]);
    // A second finger lifts first.
    page.touchStart(page.body, 2);
    page.touchEnd(1);
    expect(page.tops()).toEqual([false]);
    page.touchEnd(0);
    expect(page.tops()).toEqual([false, true]);
  });
});

describe("the drawer's view of an embedded page", () => {
  it("is at its top only while both the body and the page are", () => {
    const body = createBodyScroll();
    body.attach();
    expect(body.atTop()).toBe(true);
    const page = body.page();
    page.scrolled(false);
    expect(body.atTop()).toBe(false);
    page.scrolled(true);
    body.scrolled(40);
    expect(body.atTop()).toBe(false);
  });

  it("forgets the page as it unmounts, but not for a page that replaced it", () => {
    const body = createBodyScroll();
    body.attach();
    const first = body.page();
    first.scrolled(false);
    // A block switch mounts the next page before the last one lets go.
    const second = body.page();
    expect(body.atTop()).toBe(true);
    second.scrolled(false);
    first.scrolled(true);
    first.remove();
    expect(body.atTop()).toBe(false);
    second.remove();
    expect(body.atTop()).toBe(true);
  });
});
