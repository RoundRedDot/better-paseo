import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";

const { copyText } = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}) }));
const attachments = vi.hoisted(() => ({ calls: [] as { view: unknown; event: string; mapping: unknown; detached: boolean }[] }));
vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    ...rn,
    Animated: {
      ...rn.Animated,
      attachNativeEvent(view: unknown, event: string, mapping: unknown) {
        const call = { view, event, mapping, detached: false };
        attachments.calls.push(call);
        return { detach() { call.detached = true; } };
      },
    },
  };
});
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
    TextInput: rn.TextInput,
    ScrollView: rn.ScrollView,
    Modal: Object.assign((props: React.ComponentProps<typeof rn.View>) => React.createElement(rn.View, props), { Content: rn.View }),
    copyText,
    useToast: () => ({ show() {}, error() {}, success() {} }),
  };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => vi.fn(),
  usePaseo: () => ({}),
  useSettings: () => ({ data: undefined, status: "loading" }),
}));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { StyleSheet } = await import("./helpers/rn-mock");
const { ScrollStickyContext, useScrollSticky } = await import("../../client/ui/scroll-sticky");
const { STICKY_CORNER_GAP } = await import("../../client/components/markdown/render/table");
type StickyScroll = import("../../client/ui/scroll-sticky").StickyScroll;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tokens = buildThemeTokens({
  surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#6b6b75", accent: "#3b6fe0",
  accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00",
  statusDanger: "#d23c3c",
});
const TABLE = "| A | B |\n| --- | --- |\n| one | two |\n| three | four |";

type Range = { inputRange: number[]; outputRange: number[]; extrapolate?: string };

/** A scroller whose offset records the interpolations taken from it. */
function fakeSource(top = 400) {
  const ranges: Range[] = [];
  const node = (): { interpolate(range: Range): unknown } => ({
    interpolate(range: Range) {
      ranges.push(range);
      return node();
    },
  });
  const listeners = new Set<() => void>();
  const state = { top };
  const source = {
    scrollY: node(),
    locate: vi.fn((_node: unknown, done: (top: number) => void) => done(state.top)),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  } as unknown as StickyScroll;
  const changed = () => act(() => Array.from(listeners).forEach((listener) => listener()));
  return { source, ranges, state, changed, listeners };
}

let renderer: ReturnType<typeof TestRenderer.create> | undefined;
/** Enough of a native view or a DOM element for the table's bindings. */
function nodeMock() {
  const target = { addEventListener() {}, removeEventListener() {} };
  return {
    ...target,
    measureLayout() {},
    contains: () => false,
    style: { setProperty() {}, removeProperty() {} },
    ownerDocument: { ...target, defaultView: target },
  };
}
function render(sticky: { source: StickyScroll | null; inset: number } | null) {
  const markdown = React.createElement(MarkdownView, { text: TABLE, tokens, variant: "document" });
  const view = sticky ? React.createElement(ScrollStickyContext.Provider, { value: sticky }, markdown) : markdown;
  act(() => {
    if (renderer) renderer.update(view);
    else renderer = TestRenderer.create(view, { createNodeMock: nodeMock });
  });
  return renderer!;
}

const corner = () => renderer!.root.findAll((node) => node.props.testID === "table-sticky-corner"
  && (String(node.type) === "View" || String(node.type) === "Animated.View"))[0]!;
const copyButtons = () => renderer!.root.findAll((node) => String(node.type) === "Pressable"
  && node.props.accessibilityLabel === "Copy Markdown table");
/** The table's own view: the corner's host parent. */
const outer = () => {
  let node = corner().parent!;
  while (String(node.type) !== "View") node = node.parent!;
  return node;
};
const layOut = (height: number) => act(() => outer().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } }));
const lastRange = (ranges: Range[]) => ranges[ranges.length - 1]!;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  attachments.calls.length = 0;
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

describe("Markdown table sticky corner", () => {
  it.each(["ios", "android"])("on %s moves the copy control with the scroller until its bottom meets the table's", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const { source, ranges } = fakeSource(400);
    render({ source, inset: 0 });
    expect(corner().findAll((node) => node === copyButtons()[0])).toHaveLength(1);
    layOut(200);
    // Pins once the scroller's top, less the gap, passes the table's top; travels until 200 - 30.
    const start = 400 - STICKY_CORNER_GAP;
    expect(lastRange(ranges)).toEqual({ inputRange: [start, start + 170], outputRange: [0, 170], extrapolate: "clamp" });
    const style = StyleSheet.flatten(corner().props.style);
    expect(style).toMatchObject({ position: "absolute", top: 0, left: 0, height: 30 });
    expect(style.transform).toEqual([{ translateY: expect.anything() }]);
    expect(corner().props.pointerEvents).toBe("box-none");
  });

  it("pins under the scroller's own pinned header", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    const { source, ranges } = fakeSource(400);
    render({ source, inset: 52 });
    layOut(200);
    const start = 400 - 52 - STICKY_CORNER_GAP;
    expect(lastRange(ranges).inputRange).toEqual([start, start + 170]);
  });

  it("locates the table again when the scroller's content moves it", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    const { source, ranges, state, changed } = fakeSource(400);
    render({ source, inset: 0 });
    layOut(200);
    state.top = 640;
    changed();
    const start = 640 - STICKY_CORNER_GAP;
    expect(lastRange(ranges).inputRange).toEqual([start, start + 170]);
  });

  it("keeps the control still when the table is no taller than it", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    const { source, ranges } = fakeSource(400);
    render({ source, inset: 0 });
    layOut(30);
    expect(lastRange(ranges)).toEqual({ inputRange: [0, 1], outputRange: [0, 0], extrapolate: "clamp" });
  });

  it.each(["ios", "android"])("on %s leaves the control at the table's corner in a scroller without an offset (the host's timeline)", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    render(null);
    // No view around the control: a reply can hold dozens of tables.
    expect(renderer!.root.findAll((node) => node.props.testID === "table-sticky-corner")).toHaveLength(0);
    const slot = renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "table-native-copy-slot")[0]!;
    expect(StyleSheet.flatten(slot.props.style)).toMatchObject({ position: "absolute", top: 0, left: 0 });
    expect(copyButtons()).toHaveLength(1);
  });

  it("lets the browser pin the control on the web, below the scroller's pinned header, taking no room", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    render({ source: null, inset: 40 });
    const node = corner();
    expect(String(node.type)).toBe("View");
    // First in the table's flow, so the browser can pin it; over the scroller after it.
    const first = outer().children[0] as typeof node;
    expect(first === node || first.findAll((child) => child === node).length === 1).toBe(true);
    expect(StyleSheet.flatten(node.props.style)).toMatchObject({
      position: "sticky", top: 40 + STICKY_CORNER_GAP, height: 30, zIndex: 1,
    });
    // The scroller runs under it; a negative margin on the corner would carry it past the table's end.
    expect(StyleSheet.flatten(node.props.style).marginBottom).toBeUndefined();
    const scroller = outer().findAll((child) => String(child.type) === "ScrollView")[0]!;
    expect(StyleSheet.flatten(scroller.props.style)).toMatchObject({ marginTop: -30 });
    expect(node.props.pointerEvents).toBe("box-none");
  });

  it("pins to the top of any web scroller, the host's timeline included", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    render(null);
    expect(StyleSheet.flatten(corner().props.style)).toMatchObject({ position: "sticky", top: STICKY_CORNER_GAP });
  });
});

describe("useScrollSticky", () => {
  let hook: ReturnType<typeof useScrollSticky> | undefined;
  function Probe({ inset }: { inset?: number }) {
    hook = useScrollSticky(inset);
    return null;
  }
  const mount = (inset?: number) => act(() => { renderer = TestRenderer.create(React.createElement(Probe, { inset })); });

  it("attaches the scroller's own scroll event to the offset on the native driver, once per scroller", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    mount();
    const nativeScroll = { tag: 7 };
    const first = { getNativeScrollRef: () => nativeScroll };
    hook!.ref(first);
    hook!.ref(first);
    expect(attachments.calls).toHaveLength(1);
    expect(attachments.calls[0]).toMatchObject({ view: nativeScroll, event: "onScroll",
      mapping: [{ nativeEvent: { contentOffset: { y: hook!.value.source!.scrollY } } }] });
    // A new scroller (a new card's key) moves the attachment; unmounting drops it.
    const second = {};
    hook!.ref(second);
    expect(attachments.calls[0]!.detached).toBe(true);
    expect(attachments.calls[1]).toMatchObject({ view: second, detached: false });
    hook!.ref(null);
    expect(attachments.calls[1]!.detached).toBe(true);
  });

  it("measures a node against the scroller's content and tells tables to measure again", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    mount(12);
    expect(hook!.value.inset).toBe(12);
    const content = {};
    hook!.ref({ getInnerViewRef: () => content });
    const done = vi.fn();
    const measureLayout = vi.fn((relative: unknown, success: (x: number, y: number) => void) => {
      expect(relative).toBe(content);
      success(0, 320);
    });
    hook!.value.source!.locate({ measureLayout }, done);
    expect(done).toHaveBeenCalledWith(320);
    const listener = vi.fn();
    hook!.value.source!.subscribe(listener);
    hook!.changed();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("hands the web no offset: the browser pins there", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    mount(8);
    hook!.ref({});
    expect(attachments.calls).toHaveLength(0);
    expect(hook!.value).toEqual({ source: null, inset: 8 });
  });
});

describe("Markdown selected block menu pinned", () => {
  /** A paragraph 300 tall in the scroller, its menu 34. */
  function renderBlock(sticky: { source: StickyScroll | null; inset: number } | null) {
    const markdown = React.createElement(MarkdownView, { text: "Paragraph.", tokens, variant: "document" });
    const view = sticky ? React.createElement(ScrollStickyContext.Provider, { value: sticky }, markdown) : markdown;
    act(() => {
      renderer = TestRenderer.create(view, { createNodeMock: () => ({
        ...nodeMock(), measure: (done: (...args: number[]) => void) => done(0, 0, 320, 300, 0, 0),
      }) });
    });
    const block = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "markdown-block-selection")[0]!;
    const touch = (timestamp: number) => ({ stopPropagation() {}, nativeEvent: { timestamp, pageX: 10, pageY: 10, touches: [{}] } });
    for (const time of [100, 230]) {
      act(() => block().props.onTouchStart(touch(time)));
      act(() => block().props.onTouchEnd(touch(time + 30)));
    }
  }
  const slot = () => renderer!.root.findAll((node) => node.props.testID === "markdown-block-menu-slot"
    && (String(node.type) === "View" || String(node.type) === "Animated.View"))[0]!;

  it.each(["ios", "android"])("on %s moves the menu with the scroller until its bottom meets the block's", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const { source, ranges, state, changed } = fakeSource(400);
    renderBlock({ source, inset: 52 });
    act(() => slot().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 160, height: 34 } } }));
    const start = 400 - 52 - STICKY_CORNER_GAP;
    expect(lastRange(ranges)).toEqual({ inputRange: [start, start + 266], outputRange: [0, 266], extrapolate: "clamp" });
    expect(StyleSheet.flatten(slot().props.style)).toMatchObject({ position: "absolute", top: 0, right: 0 });
    expect(StyleSheet.flatten(slot().props.style).transform).toEqual([{ translateY: expect.anything() }]);
    // The content moving the block above it, a reply streaming in: the menu follows.
    state.top = 700;
    changed();
    expect(lastRange(ranges).inputRange[0]).toBe(700 - 52 - STICKY_CORNER_GAP);
  });

  it("stays at the block's corner in the host's timeline, which gives plugins no offset", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    renderBlock(null);
    expect(String(slot().type)).toBe("View");
    expect(StyleSheet.flatten(slot().props.style).transform).toBeUndefined();
  });
});

