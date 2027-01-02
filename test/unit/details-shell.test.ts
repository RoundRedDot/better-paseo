import React, { createElement, useContext, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { VirtualizedList } from "react-native";
import "./helpers/quiet-renderer";

// The block details shell (client/details/shell): the open block drawn as a
// bottom drawer, a floating bottom panel or a side panel, on native inside a
// Modal and on web in a top-layer popover. The stores are slice A's; here a
// small fake stands in for them.

const screen = vi.hoisted(() => {
  let width = 390;
  let height = 844;
  let snapshot = { width, height, scale: 3, fontScale: 1 };
  const listeners = new Set<() => void>();
  const sync = () => {
    if (snapshot.width === width && snapshot.height === height) return;
    snapshot = { width, height, scale: 3, fontScale: 1 };
    listeners.forEach((listener) => listener());
  };
  return {
    get width() { return width; },
    set width(next: number) { width = next; },
    get height() { return height; },
    set height(next: number) { height = next; },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot() {
      if (snapshot.width !== width || snapshot.height !== height) {
        snapshot = { width, height, scale: 3, fontScale: 1 };
      }
      return snapshot;
    },
    sync,
  };
});
const caps = vi.hoisted(() => ({ hover: false, touch: true }));
const motion = vi.hoisted(() => ({ reduced: false }));
const timings = vi.hoisted(() => [] as { toValue: number; duration: number; native?: boolean }[]);
const heldMotion = vi.hoisted(() => ({ enabled: false, holdOpen: false, pending: [] as {
  toValue: number; duration: number; stopped: boolean; finish(): void;
}[] }));

vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  const { createContext, useSyncExternalStore } = await import("react");
  return {
    ...rn,
    VirtualizedList: { contextType: createContext(null) },
    UIManager: { hasViewManagerConfig: () => false },
    useWindowDimensions: () => useSyncExternalStore(screen.subscribe, screen.snapshot, screen.snapshot),
    // Every animation lands at once, so a close or a switch completes inside `act`.
    Animated: {
      ...rn.Animated,
      timing: (value: { setValue(next: number): void }, config: { toValue: number; duration: number; useNativeDriver: boolean }) => ({
        start(done?: (result: { finished: boolean }) => void) {
          timings.push({ toValue: config.toValue, duration: config.duration, native: config.useNativeDriver });
          if (heldMotion.enabled && (config.duration === 240 || config.duration === 180 || (heldMotion.holdOpen && config.duration === 280))) {
            const pending = { toValue: config.toValue, duration: config.duration, stopped: false,
              finish() { if (!pending.stopped) { value.setValue(config.toValue); done?.({ finished: true }); } } };
            heldMotion.pending.push(pending);
            return;
          }
          value.setValue(config.toValue);
          done?.({ finished: true });
        },
        stop() { const pending = heldMotion.pending.findLast((item) => item.toValue === config.toValue && item.duration === config.duration && !item.stopped); if (pending) pending.stopped = true; },
      }),
    },
  };
});
vi.mock("../../client/ui/use-reduced-motion", () => ({ useReducedMotion: () => motion.reduced, getReducedMotion: () => motion.reduced }));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  useInputCapabilities: () => {
    const os = (globalThis as { __rnMockOS?: string }).__rnMockOS ?? "ios";
    const native = os === "ios" || os === "android";
    return { hover: caps.hover, touch: caps.touch, compact: native, native };
  },
}));
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}) }));
vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => "/home/test" }));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput,
    copyText: clipboard.copyText, useToast: () => ({ show: vi.fn(), error: vi.fn() }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null), usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));

type Entry = import("../../client/details/contracts").BlockEntry;
type State = import("../../client/details/contracts").DetailsState;

// Slice A's stores, as far as the shell uses them: one agent's open block and a lease queue.
const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const box = {
    state: { openId: null, independent: false, form: "drawer", detent: "fit", fullscreen: false, lingerId: null } as State,
    blocks: [] as Entry[],
  };
  const set = (patch: Partial<State>) => {
    box.state = { ...box.state, ...patch };
    emit();
  };
  const navigable = () => box.blocks.filter((entry) => entry.navigable && entry.hasBody);
  const api = {
    open: vi.fn((_agent: string, id: string, options?: { detent?: "fit" | "full"; form?: State["form"]; push?: boolean }) => set({
      openId: id, detent: options?.detent ?? "fit", fullscreen: false,
      docked: options?.form !== undefined ? options.form === "side" : box.state.openId !== null && box.state.docked === true,
      back: options?.push && box.state.openId !== null ? [...box.state.back ?? [], {
        id: box.state.openId, independent: box.state.independent, detent: box.state.detent,
        fullscreen: box.state.fullscreen, docked: box.state.docked === true, memory: null,
      }] : [],
      restored: null,
    })),
    close: vi.fn(() => set({ openId: null, lingerId: box.state.openId, back: [], restored: null })),
    back: vi.fn(() => {
      const frames = box.state.back ?? [];
      const frame = frames[frames.length - 1];
      if (box.state.openId === null || !frame) return false;
      set({ openId: frame.id, detent: frame.detent, back: frames.slice(0, -1), restored: { id: frame.id, memory: frame.memory } });
      return true;
    }),
    step: vi.fn((_agent: string, direction: -1 | 1) => {
      const list = navigable();
      const at = list.findIndex((entry) => entry.id === box.state.openId);
      const next = list[at + direction];
      if (next) set({ openId: next.id });
    }),
    setDetent: vi.fn((_agent: string, detent: "fit" | "full") => set({ detent })),
    setFullscreen: vi.fn((_agent: string, fullscreen: boolean) => set({ fullscreen })),
    setForm: vi.fn((_agent: string, form: State["form"]) => set({ form })),
  };
  const queue: { key: string; listeners: Set<() => void> }[] = [];
  const claim = vi.fn((_agent: string, key: string) => {
    const lease = { key, listeners: new Set<() => void>() };
    queue.push(lease);
    return {
      held: () => queue[0] === lease,
      release() {
        const at = queue.indexOf(lease);
        if (at < 0) return;
        queue.splice(at, 1);
        queue.forEach((other) => other.listeners.forEach((listener) => listener()));
      },
      subscribe(listener: () => void) {
        lease.listeners.add(listener);
        return () => lease.listeners.delete(listener);
      },
    };
  });
  return {
    box, api, claim, queue, emit, set,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset() {
      box.state = { openId: null, independent: false, form: "drawer", detent: "fit", fullscreen: false, lingerId: null };
      box.blocks = [];
      queue.length = 0;
    },
  };
});

vi.mock("../../client/details/details-store", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    detailsApi: fake.api,
    closeDetailsIfCurrent: (_agent: string, id: string) => { if (fake.box.state.openId === id) fake.api.close(); },
    useDetails: () => useSyncExternalStore(fake.subscribe, () => fake.box.state, () => fake.box.state),
    useIndependentDetails: () => useSyncExternalStore(fake.subscribe, () => fake.box.state.independent, () => fake.box.state.independent),
    useMarkerPhase: () => "off",
    claimHostLease: fake.claim,
    keepFrameMemory: (_agent: string, id: string, memory: unknown) => {
      const frame = fake.box.state.back?.find((candidate) => candidate.id === id);
      if (frame) (frame as { memory: unknown }).memory = memory;
      return Boolean(frame);
    },
  };
});
vi.mock("../../client/details/block-registry", async () => {
  const { useSyncExternalStore } = await import("react");
  const empty: Entry[] = [];
  const noop = () => () => {};
  const find = (id: string | null) => (id === null ? null : fake.box.blocks.find((entry) => entry.id === id) ?? null);
  return {
    registerBlock: () => ({ update() {}, release() {} }),
    setOrderShift: vi.fn(),
    useBlockList: (agentId: string | null) => useSyncExternalStore(
      agentId === null ? noop : fake.subscribe,
      () => (agentId === null ? empty : fake.box.blocks),
      () => (agentId === null ? empty : fake.box.blocks),
    ),
    useBlock: (_agent: string, id: string | null) => useSyncExternalStore(fake.subscribe, () => find(id), () => find(id)),
    getBlock: (_agent: string, id: string) => find(id),
  };
});

import { buildThemeTokens } from "../../client/components/theme-tokens";
import { DetailsHostSlot } from "../../client/details/shell/details-host-slot";
import { DetailsShellContext, type DetailsShellValue } from "../../client/details/contracts";
import { TranslationSettingsParentCloseContext } from "../../client/translation/navigation";
import { HoverPreviewContext, PreviewActionsContext, PreviewChromeContext, type PreviewActions } from "../../client/ui/hover-preview";
import { getEnhancerPreferences, resetEnhancerPreferences, subscribeEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { TextZoomContext, useZoomedTokens } from "../../client/ui/text-zoom";
import { resetSafeInsets } from "../../client/details/shell/safe-area";
import { resetSideWidth } from "../../client/details/shell/side-panel";
import { registerHostList, resetTimelineSync, syncDelta } from "../../client/details/shell/timeline-sync";
import { hasActiveDetailsKeyboard } from "../../client/details/keyboard";
import { useDetailsBodyScroll, type DetailsBodyReport } from "../../client/details/shell/body-handover";
import { claimContentTouch, contentOwnsTouch, resetContentTouches } from "../../client/details/touch-claim";
import { CONTENT_HOLD_MS } from "../../client/details/shell/gestures";
import { HoverPreviewBody, HoverPreviewHeader } from "../../client/ui/hover-preview";
import { PageFrame } from "../../client/details/page-frame";
import { ProseRedrawContext } from "../../client/ui/prose-text";
import { useLineSelection } from "../../client/ui/line-selection";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { PreviewLines } from "../../client/ui/preview-lines";
import { DiffPreview, ToolOutput } from "../../client/components/tool-output";
import { sidebarShadow, sidebarSurface } from "../../client/ui/tokens/sidebar-shadow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
const AGENT = "agent-1";

// What the open block's content sees of the shell.
const seen = {
  shell: null as DetailsShellValue | null,
  actions: null as PreviewActions | null,
  chrome: "",
  inPreview: false,
  body: undefined as DetailsBodyReport | undefined,
  closeForSettings: null as (() => void) | null,
};
function Probe({ id }: { id: string }) {
  seen.shell = useContext(DetailsShellContext);
  seen.actions = useContext(PreviewActionsContext);
  seen.chrome = useContext(PreviewChromeContext);
  seen.inPreview = useContext(HoverPreviewContext);
  seen.body = useDetailsBodyScroll();
  seen.closeForSettings = useContext(TranslationSettingsParentCloseContext);
  return createElement("Text", { testID: `content-${id}` }, id);
}

function block(id: string, at: number, patch: Partial<Entry> = {}): Entry {
  return {
    id, agentId: AGENT, at, kind: "tool", seq: at, navigable: true, hasBody: true, mounted: true,
    title: id, titleMono: false, subtitle: [], icon: "Terminal", readsImage: false,
    // In the details body, as a block's preview draws itself.
    render: () => createElement(HoverPreviewBody, null, createElement(Probe, { id })),
    copies: () => [{ id: "copy", label: "Copy output", icon: "Copy", text: `text of ${id}` }],
    ...patch,
  };
}

// Web: every host node is this element; the layer binds Escape on its window.
const web = {
  keydown: [] as ((event: unknown) => void)[],
  outside: new Map<string, Set<(event: unknown) => void>>(),
  openPreviews: [] as unknown[],
  hidden: false,
  /** Where a native body was scrolled to. */
  scrolls: [] as number[],
  /** Where it was sent gliding. */
  glides: [] as number[],
  row: 0,
  pane: null as { left: number; right: number; contentRight: number } | null,
  preview: false,
  previewWidth: 0,
  handle: new EventTarget(),
  reserveHost: false,
  timelinePadding: "16px",
  /** Each node's inline `-webkit-app-region`, by test ID. */
  appRegion: new Map<string, string>(),
};
const fakeDocument = {
  addEventListener: (type: string, listener: (event: unknown) => void) => {
    if (type === "keydown") web.keydown.push(listener);
  },
  removeEventListener: (type: string, listener: (event: unknown) => void) => {
    if (type === "keydown") web.keydown = web.keydown.filter((entry) => entry !== listener);
  },
  getSelection: () => ({ isCollapsed: true }),
  defaultView: { getComputedStyle: () => ({ overflowX: "visible", overflowY: "visible" }) },
  querySelectorAll: () => web.openPreviews,
};
function fakeElement(testID?: string): unknown {
  if (testID === "details-handle") return Object.assign(web.handle, { setPointerCapture() {} });
  const view = {
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "keydown") web.keydown.push(listener);
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "keydown") web.keydown = web.keydown.filter((entry) => entry !== listener);
    },
    getComputedStyle: (_element?: unknown) => ({ overflowY: "visible" }),
  };
  const scroller = {
    parentElement: null, ownerDocument: null as unknown,
    matches: () => web.reserveHost,
    firstElementChild: null as unknown,
    scrollTop: 0, scrollHeight: 3000, clientHeight: 750,
    getBoundingClientRect: () => ({ top: 100, bottom: 850, height: 750, left: web.pane!.left, right: web.pane!.right }),
  };
  const column = { ownerDocument: null as unknown, parentElement: scroller, matches: () => false, getBoundingClientRect: () => ({ right: web.pane!.contentRight }) };
  const content = { ownerDocument: null as unknown, closest: () => null, style: {
    getPropertyValue: () => "16px", getPropertyPriority: () => "",
    setProperty: (_name: string, value: string) => { web.timelinePadding = value; },
    removeProperty: () => { web.timelinePadding = ""; },
  } };
  scroller.firstElementChild = content;
  view.getComputedStyle = ((element: unknown) => ({
    overflowY: element === scroller ? "auto" : "visible",
    maxWidth: element === column ? "720px" : "none",
    paddingRight: "16px",
  })) as typeof view.getComputedStyle;
  const doc = { defaultView: view, querySelectorAll: () => web.openPreviews,
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (!web.outside.has(type)) web.outside.set(type, new Set());
      web.outside.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) { web.outside.get(type)?.delete(listener); },
  };
  scroller.ownerDocument = doc;
  column.ownerDocument = doc;
  content.ownerDocument = doc;
  return {
    setAttribute() {}, ownerDocument: doc,
    closest: (selector: string) => {
      if (!web.preview) return null;
      if (selector === '[data-bcdetailchat]') return {
        getBoundingClientRect: () => ({ top: 56 }),
        closest: (inner: string) => {
          if (!inner.includes("sidebar-inline")) return null;
          const left = web.pane!.right - (web.previewWidth || web.pane!.right - web.pane!.left);
          const width = web.previewWidth || web.pane!.right - web.pane!.left;
          return {
            getBoundingClientRect: () => ({ left: left - 12, top: 0, width: width + 28, height: screen.height }),
          };
        },
      };
      if (selector === '[data-bckeyowner]') return column;
      if (selector === '[data-testid="detail-chat"]') return {
        getBoundingClientRect: () => ({ top: 100, left: web.pane!.right - (web.previewWidth || web.pane!.right - web.pane!.left), right: web.pane!.right }),
      };
      return null;
    },
    get parentElement() {
      if (testID !== "details-pane-probe") return null;
      if (nativeViewport.current) {
        const { left, width, top } = nativeViewport.current;
        return {
          id: "",
          parentElement: {
            id: "agent-chat-scroll-native-virtualized",
            getBoundingClientRect: () => ({ left, right: left + width, top }),
            parentElement: nativeSidebar.current ? {
              id: "tasks-board-sidebar",
              getBoundingClientRect: () => nativeSidebar.current,
              parentElement: null,
            } : nativeSheet.current && {
              id: "tasks-board-sheet-clip",
              getBoundingClientRect: () => nativeSheet.current,
              parentElement: null,
            },
          },
        };
      }
      return web.pane ? column : null;
    },
    style: {
      setProperty(name: string, value: string, priority?: string) {
        if (name === "-webkit-app-region" && testID) web.appRegion.set(testID, `${value} ${priority ?? ""}`.trim());
      },
      removeProperty(name: string) {
        if (name === "-webkit-app-region" && testID) web.appRegion.delete(testID);
      },
    },
    showPopover() {}, hidePopover() {}, getClientRects: () => (web.hidden ? [] : [1]), contains: () => false,
    ...(testID === "details-floating" ? { getBoundingClientRect: () => ({ height: 220 }) } : {}),
    querySelector: () => null, addEventListener() {}, removeEventListener() {},
    measureInWindow: (done: (...box: number[]) => void) => testID === "details-pane-probe"
      ? done(nativePane.current?.left ?? 0, 300, nativePane.current?.width ?? screen.width, 0) : done(0, 300, 390, 28),
    // A phone body's place: 300 tall from 400 down, as the gutter in it.
    measure: (done: (...box: number[]) => void) => done(0, 0, 390, 300, 0, 400),
    scrollTo: (to: { y: number; animated?: boolean }) => { (to.animated ? web.glides : web.scrolls).push(to.y); },
    scrollToEnd() {},
    // A table's rows, measured in their frame: 30 apart.
    measureLayout: (_node: unknown, done: (left: number, top: number) => void) => done(0, (web.row++ % 3) * 30),
  };
}

const nativePane: { current: { left: number; width: number } | null } = { current: null };
const nativeSidebar: { current: { left: number; right: number } | null } = { current: null };
const nativeSheet: { current: { left: number; right: number; top: number; bottom: number } | null } = { current: null };
const nativeViewport: { current: { left: number; width: number; top?: number } | null } = { current: null };
const mounted: ReactTestRenderer[] = [];
function render(element: React.ReactElement): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(element, { createNodeMock: (node) => fakeElement((node.props as { testID?: string }).testID) });
  });
  const baseUpdate = renderer.update.bind(renderer);
  renderer.update = (nextElement: React.ReactElement) => {
    screen.sync();
    baseUpdate(nextElement);
  };
  mounted.push(renderer);
  return renderer;
}

function slot(key = "item-1") {
  return createElement(DetailsHostSlot, { key, agentId: AGENT, itemKey: key, tokens, compact: true });
}

function byTestId(renderer: ReactTestRenderer, id: string): ReactTestInstance | null {
  return renderer.root.findAll((node) => node.props.testID === id && typeof node.type === "string")[0] ?? null;
}

function flat(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flat));
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

function value(of: unknown): unknown {
  return of && typeof of === "object" && "__value" in of ? (of as { __value: number }).__value : of;
}

function layOut(renderer: ReactTestRenderer, id: string, height: number) {
  const node = byTestId(renderer, id)!;
  act(() => node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: screen.width, height } } }));
}

function open(id: string, options?: { detent?: "fit" | "full" }) {
  act(() => fake.api.open(AGENT, id, options));
}

/** Web on a desktop: the keyboard module binds on this document. */
function webDesktop() {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
  screen.width = 1440;
  screen.height = 900;
  caps.hover = true;
  caps.touch = false;
  Object.defineProperty(globalThis, "document", { value: fakeDocument, configurable: true, writable: true });
  return {
    press(key: string, modifiers: { metaKey?: boolean } = {}) {
      const target = { closest: () => null, isContentEditable: false, parentElement: null, style: {}, scrollWidth: 0, clientWidth: 0 };
      const keyEvent = {
        key, target, isComposing: false, defaultPrevented: false, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false,
        ...modifiers,
        preventDefault() { keyEvent.defaultPrevented = true; },
        stopPropagation() {},
        stopImmediatePropagation() {},
      };
      act(() => web.keydown.slice().forEach((listener) => listener(keyEvent)));
      return keyEvent;
    },
  };
}

const event = (pageX: number, pageY: number, timestamp = 0) => ({ nativeEvent: { pageX, pageY, timestamp } });

/**
 * A drag on the header from (100, 500) by `dy`, timed so the finger moves at
 * `vy` px/ms (2 s when 0). `reported` is the PanResponder's own velocity at
 * release, which the panel no longer trusts.
 */
function dragHeader(dy: number, vy: number, reported = vy): boolean {
  const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
  const ms = vy === 0 ? 2000 : Math.max(1, Math.abs(dy / vy));
  let claimed = false;
  act(() => {
    handlers.onStartShouldSetPanResponderCapture!(event(100, 500, 1000));
    claimed = Boolean(handlers.onMoveShouldSetPanResponder!(event(100, 500 + dy, 1000 + ms)));
    if (!claimed) return;
    handlers.onPanResponderGrant!(event(100, 500 + dy, 1000 + ms), {});
    handlers.onPanResponderMove!(event(100, 500 + dy, 1000 + ms), {});
    handlers.onPanResponderRelease!(event(100, 500 + dy, 1000 + ms), { vx: 0, vy: reported });
  });
  return claimed;
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.reset();
  resetEnhancerPreferences();
  updateEnhancerPreferences({ blockDetails: true });
  resetSafeInsets({ top: 47, bottom: 34 });
  resetSideWidth();
  resetTimelineSync();
  screen.width = 390;
  screen.height = 844;
  caps.hover = false;
  caps.touch = true;
  motion.reduced = false;
  web.keydown = [];
  web.outside.clear();
  web.openPreviews = [];
  web.hidden = false;
  web.pane = null;
  web.preview = false;
  web.previewWidth = 0;
  web.handle = new EventTarget();
  web.reserveHost = false;
  web.timelinePadding = "16px";
  web.appRegion.clear();
  web.scrolls = [];
  web.glides = [];
  resetContentTouches();
  timings.length = 0;
  seen.shell = null;
  seen.actions = null;
  seen.closeForSettings = null;
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
  fake.box.blocks = [block("a", 1), block("b", 2), block("c", 3)];
});
afterEach(() => {
  heldMotion.enabled = false;
  heldMotion.holdOpen = false;
  heldMotion.pending.length = 0;
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
  delete (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad;
  vi.useRealTimers();
});

describe("DetailsHostSlot", () => {
  it("closes a work side panel on an outside click and detaches its listener", async () => {
    vi.useFakeTimers();
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight: 1000 };
    fake.box.blocks = [block("work", 1, { dismissOnOutside: true })];
    const renderer = render(slot());
    await act(async () => fake.set({ openId: "work", independent: true }));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    const event = { button: 0, clientX: 10, clientY: 10, target: {}, composedPath: () => [] };
    act(() => { web.outside.get("pointerdown")?.forEach((fn) => fn(event)); web.outside.get("click")?.forEach((fn) => fn(event)); });
    expect(fake.api.close).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(0); });
    expect(fake.api.close).toHaveBeenCalledOnce();
    expect(fake.box.state.openId).toBeNull();
    expect(web.outside.get("click")?.size ?? 0).toBe(0);
  });
  it("closes an ordinary block side panel on an outside click", async () => {
    vi.useFakeTimers();
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight: 1000 };
    fake.box.blocks = [block("a", 1)];
    render(slot());
    await act(async () => fake.set({ openId: "a" }));
    const event = { button: 0, clientX: 10, clientY: 10, target: {}, composedPath: () => [] };
    act(() => { web.outside.get("pointerdown")?.forEach((fn) => fn(event)); web.outside.get("click")?.forEach((fn) => fn(event)); });
    act(() => { vi.advanceTimersByTime(0); });
    expect(fake.box.state.openId).toBeNull();
  });
  it("lets translation settings close the containing details drawer", () => {
    render(slot());
    open("a");
    expect(seen.closeForSettings).not.toBeNull();
    act(() => seen.closeForSettings!());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
    expect(fake.box.state.openId).toBeNull();
  });

  it("draws nothing and claims no lease with block details off", () => {
    updateEnhancerPreferences({ blockDetails: false });
    fake.set({ openId: "a" });
    const renderer = render(slot());
    expect(renderer.toJSON()).toBeNull();
    expect(fake.claim).not.toHaveBeenCalled();
  });

  it("draws the shell only in the slot that holds the lease", () => {
    const renderer = render(createElement("View", null, slot("one"), slot("two")));
    open("b");
    expect(renderer.root.findAll((node) => (node.type as unknown) === "Modal")).toHaveLength(1);
    expect(renderer.root.findAll((node) => node.props.testID === "content-b" && (node.type as unknown) === "Text")).toHaveLength(1);
  });

  it("wraps the block in the details chrome, the shell's actions and the header's controls", () => {
    render(slot());
    open("b");
    expect(seen.chrome).toBe("details");
    expect(seen.inPreview).toBe(true);
    expect(seen.actions).toMatchObject({ memoryKey: "b", fill: true, popped: false });
    expect(seen.actions!.wrap?.on).toBe(true);
    expect(seen.shell).toMatchObject({ agentId: AGENT, form: "drawer", detent: "fit", index: 2, count: 3, pointer: false });
    expect(seen.shell!.canStep).toEqual({ previous: true, next: true });
    expect(seen.shell!.entry.id).toBe("b");
    expect(seen.shell!.headerHandlers).toBeDefined();
  });

  it("steps with › and ‹ through the store, and counts only navigable blocks", () => {
    fake.box.blocks = [block("a", 1), block("inert", 2, { hasBody: false }), block("b", 3), block("code", 4, { navigable: false })];
    render(slot());
    open("b");
    expect(seen.shell).toMatchObject({ index: 2, count: 2 });
    expect(seen.shell!.canStep.next).toBe(false);
    act(() => seen.shell!.step(1));
    expect(fake.api.step).not.toHaveBeenCalled();
    act(() => seen.shell!.step(-1));
    expect(fake.api.step).toHaveBeenCalledWith(AGENT, -1);
    expect(seen.shell!.entry.id).toBe("a");
  });
});

describe("form", () => {
  it("slides the desktop side panel out and reverses an interrupted close", async () => {
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight: 1000 };
    fake.box.blocks = [block("work", 1, { dismissOnOutside: true })];
    heldMotion.enabled = true;
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "work"));
    expect(heldMotion.pending.map(({ toValue, duration }) => [toValue, duration])).toContainEqual([1, 240]);
    act(() => heldMotion.pending.at(-1)!.finish());
    act(() => fake.api.close());
    const closing = heldMotion.pending.at(-1)!;
    expect([closing.toValue, closing.duration]).toEqual([0, 180]);
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(byTestId(renderer, "details-side")!.props).toMatchObject({ pointerEvents: "none", "aria-hidden": true });
    act(() => fake.api.open(AGENT, "work"));
    expect(closing.stopped).toBe(true);
    expect(byTestId(renderer, "details-side")!.props).toMatchObject({ pointerEvents: "auto", "aria-hidden": false });
    expect(heldMotion.pending.at(-1)).toMatchObject({ toValue: 1, duration: 240 });
    act(() => closing.finish());
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    act(() => fake.api.close());
    act(() => heldMotion.pending.at(-1)!.finish());
    expect(byTestId(renderer, "details-side")).toBeNull();
  });

  it("closes the desktop side panel immediately with reduced motion", async () => {
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight: 1000 };
    motion.reduced = true;
    fake.box.blocks = [block("work", 1)];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "work"));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    act(() => fake.api.close());
    expect(byTestId(renderer, "details-side")).toBeNull();
  });

  it.each([
    { title: "/tmp/file.ts", compactTitle: true, subtitle: [], height: 38, hasTitleNode: true },
    { title: "/tmp/file.ts", compactTitle: true, subtitle: ["Ready"], height: 48, hasTitleNode: true },
    { title: "Work · 7 steps", compactTitle: false, subtitle: [], height: 38, hasTitleNode: true },
    { title: "", compactTitle: false, subtitle: ["Done", "Codex"], height: 38, hasTitleNode: false },
  ])("sizes the phone drawer header for %o", async ({ title, compactTitle, subtitle, height, hasTitleNode }) => {
    fake.box.blocks = [block("file", 1, {
      title, compactTitle, subtitle, navigable: false, icon: "FileText",
      render: () => createElement(HoverPreviewHeader, { tokens, icon: "FileText" }),
    })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "file"));
    expect(flat(byTestId(renderer, "details-header")!.props.style).minHeight).toBe(height);
    expect(byTestId(renderer, "details-header-title") !== null).toBe(hasTitleNode);
  });

  it("keeps a single-line file title compact on tablets", async () => {
    screen.width = 834;
    fake.box.blocks = [block("file", 1, {
      compactTitle: true, subtitle: [], navigable: false, icon: "FileText",
      render: () => createElement(HoverPreviewHeader, { tokens, icon: "FileText" }),
    })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "file"));
    expect(flat(byTestId(renderer, "details-header")!.props.style).minHeight).toBe(40);
  });

  it("reserves the desktop timeline for work details, aligns the chrome and restores it on close", async () => {
    webDesktop();
    screen.width = 1280;
    web.reserveHost = true;
    web.pane = { left: 240, right: 1280, contentRight: 1280 };
    fake.box.blocks = [block("work", 1, { reserveTimeline: true, render: () => createElement(React.Fragment, null,
      createElement(HoverPreviewHeader, { tokens, icon: "List" }),
      createElement(HoverPreviewBody, null, createElement(Probe, { id: "work" }))) })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "work"));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(byTestId(renderer, "details-floating")).toBeNull();
    expect(web.timelinePadding).toBe("calc(16px + 420px)");
    expect(flat(byTestId(renderer, "details-header")!.props.style)).toMatchObject({
      minHeight: 36, paddingVertical: 0, borderBottomWidth: 1, borderBottomColor: tokens.border,
    });
    expect(flat(byTestId(renderer, "details-toolbar")!.props.style)).toMatchObject({
      minHeight: 36, borderBottomWidth: 1, borderBottomColor: tokens.border,
    });
    expect(flat(byTestId(renderer, "details-side")!.props.style)).toMatchObject(sidebarSurface(tokens.surface0, tokens.isDark));
    expect(flat(byTestId(renderer, "hover-preview-body")!.props.style).marginTop).toBe(0);
    act(() => seen.shell!.toggleFullscreen!());
    expect(web.timelinePadding).toBe("calc(16px + 780px)");
    act(() => fake.api.close());
    expect(web.timelinePadding).toBe("16px");
  });

  it("aligns docked work details with the sidebar edge in a split window", async () => {
    webDesktop();
    web.preview = true;
    web.reserveHost = true;
    web.pane = { left: 200, right: 1200, contentRight: 1200 };
    fake.box.blocks = [block("work", 1, { reserveTimeline: true })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "work"));
    const stage = flat(byTestId(renderer, "details-stage")!.props.style);
    expect(Number(stage.left) + Number(stage.width)).toBe(1216);
    const panel = flat(byTestId(renderer, "details-side")!.props.style);
    expect(web.timelinePadding).toBe(`calc(16px + ${Number(panel.width) - 16}px)`);
  });

  it("docks an ordinary detail opened in the panel beside the timeline even without an empty gutter", async () => {
    webDesktop();
    screen.width = 1280;
    web.reserveHost = true;
    web.pane = { left: 240, right: 1280, contentRight: 1280 };
    fake.box.blocks = [block("a", 1)];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a", { form: "side" }));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(byTestId(renderer, "details-floating")).toBeNull();
    expect(web.timelinePadding).toBe("calc(16px + 420px)");
    act(() => fake.api.close());
    expect(web.timelinePadding).toBe("16px");
    // A plain open of the same detail keeps the floating form.
    await act(async () => fake.api.open(AGENT, "a"));
    expect(byTestId(renderer, "details-floating")).not.toBeNull();
    expect(web.timelinePadding).toBe("16px");
  });

  it.each([true, false])("limits desktop maximization to the scroll viewport only in the card preview (preview=%s)", async (preview) => {
    webDesktop();
    resetSafeInsets({ top: 0, bottom: 0 });
    web.preview = preview;
    web.pane = { left: 1080, right: 1440, contentRight: 1440 };
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    layOut(renderer, "details-floating", 220);
    act(() => byTestId(renderer, "details-handle")!.props.onPress());
    const frame = flat(byTestId(renderer, "details-floating-frame")!.props.style);
    const bottom = Number(frame.bottom);
    const height = Number(value(flat(byTestId(renderer, "details-floating")!.props.style).height));
    // The sidebar preview is a popup flush with the sidebar bottom; outside it the floating panel keeps its 12px gap.
    expect(bottom).toBe(preview ? 0 : 12);
    expect(screen.height - bottom - height).toBe(preview ? 112 : 24);
  });

  it.each([360, 640, 798])("aligns the popup to a %i px chat even above a narrower scroller", async (width) => {
    const keys = webDesktop();
    heldMotion.enabled = true;
    heldMotion.holdOpen = true;
    web.preview = true;
    web.previewWidth = width;
    web.pane = { left: 1140, right: 1440, contentRight: 1440 };
    // A fresh block per width avoids a quiet handover from a previously open preview.
    const id = `sidebar-slide-${width}`;
    fake.box.blocks = [block(id, 1)];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, id));
    layOut(renderer, "details-floating", 220);
    const frame = flat(byTestId(renderer, "details-floating-frame")!.props.style);
    expect(value((frame.transform as { translateY: unknown }[])[0]!.translateY)).toBe(220);
    expect(heldMotion.pending.some((item) => item.duration === 280)).toBe(true);
    expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 1440 - width, width });
    expect(frame).toMatchObject({ width, left: 0 });
    // The sidebar popup dims the whole sidebar surface, padding included, and sits on its bottom edge.
    expect(flat(byTestId(renderer, "details-outside")!.props.style)).toMatchObject({ left: -12, top: 0, width: width + 28, height: screen.height });
    expect(flat(byTestId(renderer, "details-floating-scrim")!.props.style).backgroundColor).toBe("rgba(0, 0, 0, 0.2)");
    expect(flat(byTestId(renderer, "details-floating-frame")!.props.style)).toMatchObject({ bottom: 0 });
    expect(keys.press("Backspace").defaultPrevented).toBe(true);
  });

  it("closes the sidebar popup from its outside catcher", async () => {
    webDesktop();
    web.preview = true;
    web.pane = { left: 1080, right: 1440, contentRight: 1440 };
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    layOut(renderer, "details-floating", 220);
    expect(byTestId(renderer, "details-floating-scrim")).not.toBeNull();
    act(() => byTestId(renderer, "details-outside")!.props.onPress());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it.each([420, 460])("uses the release position after a move to %i and accepts the next click before timers run", async (lastY) => {
    webDesktop();
    web.preview = true;
    web.pane = { left: 1080, right: 1440, contentRight: 1440 };
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    layOut(renderer, "details-floating", 220);
    vi.useFakeTimers();
    const pointer = (type: string, clientY: number) => {
      web.handle.dispatchEvent(Object.assign(new Event(type), { pointerType: "mouse", button: 0, pointerId: 1, clientY }));
    };
    const press = () => byTestId(renderer, "details-handle")!.props.onPress();
    act(() => {
      pointer("pointerdown", 500);
      pointer("pointermove", lastY);
      pointer("pointerup", 420);
      pointer("lostpointercapture", 420);
      press();
    });
    expect(value(flat(byTestId(renderer, "details-floating")!.props.style).height)).toBe(300);
    act(() => {
      pointer("pointerdown", 420);
      pointer("pointerup", 420);
      pointer("lostpointercapture", 420);
      press();
    });
    expect(fake.api.setDetent).toHaveBeenLastCalledWith(AGENT, "full");
  });

  it("keeps the floating form without reserving the timeline when the desktop pane is too narrow", async () => {
    webDesktop();
    screen.width = 1000;
    web.reserveHost = true;
    web.pane = { left: 240, right: 1000, contentRight: 1000 };
    fake.box.blocks = [block("work", 1, { reserveTimeline: true })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "work"));
    expect(byTestId(renderer, "details-floating")).not.toBeNull();
    expect(web.timelinePadding).toBe("16px");
  });

  it("releases the reserved timeline when switching from work to another detail", async () => {
    webDesktop();
    screen.width = 1280;
    web.reserveHost = true;
    web.pane = { left: 240, right: 1280, contentRight: 1280 };
    fake.box.blocks = [block("work", 1, { reserveTimeline: true }), block("other", 2)];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "work"));
    expect(web.timelinePadding).toBe("calc(16px + 420px)");
    await act(async () => fake.api.open(AGENT, "other"));
    expect(web.timelinePadding).toBe("16px");
    expect(byTestId(renderer, "details-floating")).not.toBeNull();
  });

  it("updates reserved space when the timeline pane narrows and widens", async () => {
    webDesktop();
    screen.width = 1280;
    web.reserveHost = true;
    web.pane = { left: 240, right: 1280, contentRight: 1280 };
    let changed!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { changed = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      fake.box.blocks = [block("work", 1, { reserveTimeline: true })];
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "work"));
      expect(web.timelinePadding).toBe("calc(16px + 420px)");
      web.pane.left = 500;
      await act(async () => changed());
      expect(byTestId(renderer, "details-floating")).not.toBeNull();
      expect(web.timelinePadding).toBe("16px");
      web.pane.left = 240;
      await act(async () => changed());
      expect(byTestId(renderer, "details-side")).not.toBeNull();
      expect(web.timelinePadding).toBe("calc(16px + 420px)");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([[1000, "details-side"], [1100, "details-floating"]] as const)("waits for desktop space before mounting %s", async (contentRight, panel) => {
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight };
    const renderer = render(slot());
    open("a");
    expect(byTestId(renderer, "details-floating")).toBeNull();
    await act(async () => {});
    expect(byTestId(renderer, panel)).not.toBeNull();
  });
  it.each([[1440, 1000, "details-side"], [1280, 1000, "details-floating"]] as const)(
    "shows independent work in %s px layout with ordinary details disabled", async (width, contentRight, panel) => {
      webDesktop();
      screen.width = width;
      web.pane = { left: 240, right: width, contentRight };
      updateEnhancerPreferences({ blockDetails: false });
      const renderer = render(slot());
      await act(async () => fake.set({ openId: "a", independent: true }));
      expect(byTestId(renderer, panel)).not.toBeNull();
      expect(byTestId(renderer, "content-a")).not.toBeNull();
    },
  );
  it.each(["ios", "android"])("resizes the %s tablet side panel and keeps its side shadow", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = os === "ios";
    screen.width = 1194;
    screen.height = 834;
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    const handle = byTestId(renderer, "details-side-native-edge")!.props;
    expect(byTestId(renderer, "details-side-grabber")).not.toBeNull();
    expect(flat(byTestId(renderer, "details-side-grabber")!.props.style)).toMatchObject({ opacity: 0.45, backgroundColor: tokens.foregroundMuted });
    const panelStyle = flat(byTestId(renderer, "details-side")!.props.style);
    expect(panelStyle).toMatchObject({ backgroundColor: tokens.surface0 });
    expect(panelStyle.boxShadow).toBeUndefined();
    expect(panelStyle.borderLeftWidth ?? 0).toBe(0);
    const rule = byTestId(renderer, "details-side-rule")!;
    expect(rule.props.pointerEvents).toBe("none");
    expect(flat(rule.props.style)).toMatchObject({ width: 1 });
    expect(flat(byTestId(renderer, "details-side-rule-top")!.props.style)).toMatchObject({ height: 44,
      experimental_backgroundImage: `linear-gradient(to bottom, transparent 0%, ${tokens.v2.border} 100%)` });
    expect(flat(byTestId(renderer, "details-side-rule-bottom")!.props.style)).toMatchObject({ height: 44,
      experimental_backgroundImage: `linear-gradient(to bottom, ${tokens.v2.border} 0%, transparent 100%)` });
    const shadow = byTestId(renderer, "details-side-shadow")!;
    expect(shadow.props.pointerEvents).toBe("none");
    expect(flat(shadow.props.style)).toMatchObject({ top: 47, bottom: 0, width: 32, right: Number(panelStyle.width) - 1, overflow: "hidden" });
    expect(flat(byTestId(renderer, "details-side-shadow-source")!.props.style)).toMatchObject({ top: 20, bottom: 20, left: 31, width: 32, boxShadow: sidebarShadow(tokens.isDark) });
    const initial = Number(flat(byTestId(renderer, "details-side")!.props.style).width);
    act(() => {
      handle.onStartShouldSetPanResponderCapture(event(800, 400));
      handle.onPanResponderGrant(event(800, 400));
    });
    act(() => handle.onPanResponderMove(event(700, 400)));
    act(() => handle.onPanResponderRelease(event(700, 400)));
    expect(flat(byTestId(renderer, "details-side")!.props.style).width).toBe(initial + 100);
    expect(flat(byTestId(renderer, "details-side-shadow")!.props.style).right).toBe(initial + 99);
    act(() => renderer.unmount());
    (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = false;
    screen.width = 844;
    screen.height = 390;
    const phone = render(slot());
    open("a");
    expect(byTestId(phone, "details-side")).not.toBeNull();
    expect(flat(byTestId(phone, "details-side")!.props.style)).toMatchObject(sidebarSurface(tokens.surface0, tokens.isDark));
    expect(byTestId(phone, "details-side-shadow")).toBeNull();
    expect(byTestId(phone, "details-side-rule")).toBeNull();
    expect(byTestId(phone, "details-side-native-edge")).toBeNull();
  });
  it.each(["ios", "android"])("restores a narrower %s panel even after dragging to the width limit", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = os === "ios";
    screen.width = 1200;
    screen.height = 834;
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    const width = () => flat(byTestId(renderer, "details-side")!.props.style).width;
    const drag = (x: number) => {
      const handle = byTestId(renderer, "details-side-native-edge")!.props;
      act(() => {
        handle.onStartShouldSetPanResponderCapture(event(800, 400));
        handle.onPanResponderGrant(event(800, 400));
        handle.onPanResponderRelease(event(x, 400));
      });
    };
    const toggle = () => act(() => seen.shell!.toggleFullscreen!());
    drag(700);
    toggle();
    expect(width()).toBe(900);
    toggle();
    expect(width()).toBe(532);
    drag(0);
    expect(width()).toBe(900);
    toggle();
    expect(seen.shell!.fullscreen).toBe(true);
    toggle();
    expect(width()).toBe(432);
  });
  it("clips the side shadow in a short iPad window", () => {
    (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = true;
    screen.width = 1194;
    screen.height = 480;
    const renderer = render(slot());
    open("a");
    expect(flat(byTestId(renderer, "details-side")!.props.style).boxShadow).toBeUndefined();
    expect(byTestId(renderer, "details-side-shadow")).not.toBeNull();
  });
  it.each([1280, 1400, 1560, 1799, 1800, 1920])("starts in empty space and widens on request at %i px", async (width) => {
    webDesktop();
    screen.width = width;
    web.pane = { left: 240, right: width, contentRight: (width + 240 + 720) / 2 };
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    const space = width - web.pane.contentRight;
    if (space < 420) {
      expect(byTestId(renderer, "details-floating")).not.toBeNull();
      expect(byTestId(renderer, "details-side")).toBeNull();
      return;
    }
    const panelWidth = () => Number(flat(byTestId(renderer, "details-side")!.props.style).width);
    const initial = panelWidth();
    expect(initial).toBeLessThanOrEqual(space);
    act(() => seen.shell!.toggleFullscreen!());
    expect(panelWidth()).toBe(Math.max(initial, Math.round((width - 240) * 0.75)));
    act(() => seen.shell!.toggleFullscreen!());
    expect(panelWidth()).toBe(initial);
  });

  it("remeasures the pane and column without a window resize and releases its observer", async () => {
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight: 1000 };
    const disconnect = vi.fn();
    const observe = vi.fn();
    let changed!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { changed = callback; }
      observe = observe;
      disconnect = disconnect;
    });
    try {
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "a"));
      expect(byTestId(renderer, "details-side")).not.toBeNull();
      expect(observe).toHaveBeenCalledTimes(2);
      web.pane.contentRight = 1021;
      await act(async () => changed());
      expect(byTestId(renderer, "details-floating")).not.toBeNull();
      expect(byTestId(renderer, "content-a")).not.toBeNull();
      web.pane.contentRight = 1020;
      await act(async () => changed());
      expect(byTestId(renderer, "details-side")).not.toBeNull();
      act(() => renderer.unmount());
      expect(disconnect).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["ios", "android"])("keeps the phone drawer full width despite timeline insets on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 390;
    screen.height = 844;
    nativePane.current = { left: 20, width: 350 };
    try {
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "a"));
      expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 0, width: 390 });
      expect(flat(byTestId(renderer, "details-drawer-frame")!.props.style)).toMatchObject({ left: 0, width: 390 });
    } finally {
      nativePane.current = null;
    }
  });

  it.each(["ios", "android"])("on %s aligns the floating panel to the viewport outside a padded timeline row", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 704;
    screen.height = 758;
    nativeViewport.current = { left: 198.5, width: 505.5 };
    nativePane.current = { left: 222.5, width: 457.5 };
    try {
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "a"));
      const stage = () => flat(byTestId(renderer, "details-stage")!.props.style);
      const frame = () => flat(byTestId(renderer, "details-floating-frame")!.props.style);
      expect(stage()).toMatchObject({ left: 198.5, width: 505.5 });
      expect(frame()).toMatchObject({ left: 8, width: 489.5 });
      act(() => seen.shell!.toggleFullscreen!());
      expect(frame()).toMatchObject({ left: 8, width: 489.5 });
      nativeViewport.current = { left: 0, width: 704 };
      nativePane.current = { left: 24, width: 656 };
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      expect(stage()).toMatchObject({ left: 0, width: 704 });
      expect(frame()).toMatchObject({ left: 8, width: 688 });
    } finally {
      nativeViewport.current = null;
      nativePane.current = null;
    }
  });

  it.each(["ios", "android"])("waits for the %s tablet chat width before starting the first entrance", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 1200;
    screen.height = 850;
    nativeSidebar.current = { left: 484, right: 1200 };
    nativeViewport.current = { left: 496, width: 694, top: 225 };
    try {
      const renderer = render(slot());
      open("a");
      expect(byTestId(renderer, "details-side")).toBeNull();
      await act(async () => {});
      expect(byTestId(renderer, "details-floating")).not.toBeNull();
      expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 484, width: 716 });
    } finally {
      nativeSidebar.current = null;
      nativeViewport.current = null;
    }
  });

  it.each(["ios", "android"])("dims both tablet sidebar gutters without moving the %s popup", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 1200;
    screen.height = 820;
    nativeSidebar.current = { left: 740, right: 1200 };
    nativeViewport.current = { left: 752, width: 438, top: 225 };
    try {
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "a"));
      const stage = () => flat(byTestId(renderer, "details-stage")!.props.style);
      const frame = () => flat(byTestId(renderer, "details-floating-frame")!.props.style);
      expect(stage()).toMatchObject({ left: 740, width: 460 });
      expect(frame()).toMatchObject({ left: 20, width: 422 });
      nativeSidebar.current = { left: 680, right: 1200 };
      nativeViewport.current = { left: 694, width: 502, top: 225 };
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      expect(stage()).toMatchObject({ left: 680, width: 520 });
      expect(frame()).toMatchObject({ left: 22, width: 486 });
      nativeSidebar.current = null;
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      expect(stage()).toMatchObject({ left: 694, width: 502 });
      expect(frame()).toMatchObject({ left: 8, width: 486 });
    } finally {
      nativeSidebar.current = null;
      nativeViewport.current = null;
    }
  });

  it.each(["ios", "android"])("bounds the embedded chat overlay to the board sheet on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 704;
    screen.height = 758;
    nativeViewport.current = { left: 218, width: 470, top: 225 };
    nativeSheet.current = { left: 210, right: 696, top: 124, bottom: 728 };
    const context = (VirtualizedList as unknown as { contextType: React.Context<unknown> }).contextType;
    const list = {
      getOutermostParentListRef: () => ({
        getScrollRef: () => ({ measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => done(218, 225, 470, 400) }),
      }),
    };
    try {
      const renderer = render(createElement(context.Provider, { value: os === "android" ? list : null }, slot()));
      await act(async () => fake.api.open(AGENT, "a"));
      const stage = () => flat(byTestId(renderer, "details-stage")!.props.style);
      const frame = () => flat(byTestId(renderer, "details-floating-frame")!.props.style);
      expect(stage()).toMatchObject({ left: 202, width: 502, top: 124, height: 608 });
      expect(frame()).toMatchObject({ left: 8, width: 486, bottom: 4 });
      nativeSheet.current = { left: 8, right: 696, top: 100, bottom: 744 };
      nativeViewport.current = { left: 16, width: 672, top: 201 };
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      expect(stage()).toMatchObject({ left: 0, width: 704, top: 100, height: 648 });
      expect(frame()).toMatchObject({ left: 8, width: 688, bottom: 4 });
    } finally {
      nativeSheet.current = null;
      nativeViewport.current = null;
    }
  });

  it("keeps the native panel inside the measured row without a host viewport", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    screen.width = 834;
    screen.height = 900;
    nativePane.current = { left: 260, width: 574 };
    try {
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "a"));
      expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 260, width: 574 });
      // The probe already sits inside the timeline's padding: no second gutter.
      expect(flat(byTestId(renderer, "details-floating-frame")!.props.style)).toMatchObject({ left: 0, width: 574 });
      nativePane.current = { left: 0, width: 834 };
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 0, width: 834 });
      expect(flat(byTestId(renderer, "details-floating-frame")!.props.style)).toMatchObject({ left: 37, width: 760 });
    } finally {
      nativePane.current = null;
    }
  });

  it.each(["ios", "android"])("keeps the panel inside the timeline as its sidebar and window change on %s", async (os) => {
    vi.useFakeTimers();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 834;
    screen.height = 1194;
    const pane = { left: 260, width: 574 };
    const context = (VirtualizedList as unknown as { contextType: React.Context<unknown> }).contextType;
    const list = {
      getOutermostParentListRef: () => ({
        getScrollRef: () => ({ measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => done(pane.left, 140, pane.width, 1000) }),
      }),
    };
    const element = () => createElement(context.Provider, { value: list }, slot());
    const renderer = render(element());
    await act(async () => fake.api.open(AGENT, "a"));
    const stage = () => flat(byTestId(renderer, "details-stage")!.props.style);
    const frame = () => flat(byTestId(renderer, "details-floating-frame")!.props.style);
    expect(stage()).toMatchObject({ left: 260, width: 574 });
    expect(stage().overflow).toBeUndefined();
    expect(frame()).toMatchObject({ left: 8, width: 558 });
    act(() => seen.shell!.toggleFullscreen!());
    expect(stage()).toMatchObject({ left: 260, width: 574 });
    expect(frame()).toMatchObject({ left: 8, width: 558 });
    pane.left = 0;
    pane.width = 834;
    await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
    expect(stage()).toMatchObject({ left: 0, width: 834 });
    expect(frame()).toMatchObject({ left: 37, width: 760 });
    screen.width = 1194;
    screen.height = 834;
    pane.left = 260;
    pane.width = 934;
    await act(async () => renderer.update(element()));
    act(() => { vi.advanceTimersByTime(200); });
    // The side panel slides in from the pane's right edge, never over a pane beside it.
    expect(stage()).toMatchObject({ left: 260, width: 934, overflow: "hidden" });
    const panel = flat(byTestId(renderer, "details-side")!.props.style);
    expect(Number(panel.width)).toBeLessThanOrEqual(934);
  });

  it.each([
    { os: "ios", width: 390, height: 844, hover: false, form: "drawer" },
    { os: "ios", width: 834, height: 1194, hover: false, form: "floating" },
    { os: "ios", width: 1194, height: 834, hover: false, form: "side" },
    { os: "web", width: 1440, height: 900, hover: true, form: "floating" },
  ])("$width×$height draws the $form", async ({ os, width, height, hover, form }) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = width;
    screen.height = height;
    caps.hover = hover;
    caps.touch = !hover;
    const renderer = render(slot());
    open("a");
    await act(async () => {});
    expect(byTestId(renderer, `details-${form}`)).not.toBeNull();
    expect(seen.shell!.form).toBe(form);
    expect(fake.box.state.form).toBe(form);
  });

  it("keeps the block, its wrap and its memory across a form change after the resize settles", () => {
    vi.useFakeTimers();
    const renderer = render(slot());
    open("b");
    act(() => seen.actions!.wrap!.toggle());
    expect(seen.actions!.wrap!.on).toBe(false);
    screen.width = 834;
    screen.height = 1194;
    act(() => renderer.update(slot()));
    // Still the drawer while the window may be moving.
    act(() => { vi.advanceTimersByTime(100); });
    expect(byTestId(renderer, "details-drawer")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(60); });
    expect(byTestId(renderer, "details-floating")).not.toBeNull();
    expect(byTestId(renderer, "details-drawer")).toBeNull();
    expect(seen.shell!.entry.id).toBe("b");
    expect(seen.actions!.wrap!.on).toBe(false);
    expect(seen.actions!.remembered).not.toBeNull();
  });

  it("drops full screen when the drawer turns into the side panel", () => {
    vi.useFakeTimers();
    const renderer = render(slot());
    open("b", { detent: "full" });
    screen.width = 1194;
    screen.height = 834;
    act(() => renderer.update(slot()));
    act(() => { vi.advanceTimersByTime(200); });
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(fake.api.setDetent).toHaveBeenCalledWith(AGENT, "fit");
  });
});

describe("drawer", () => {
  // 844 tall, 47 top inset: 797 available, a fit cap of 462, full at 789.
  it("opens at the content's height when it fits, and still offers full", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    const style = flat(byTestId(renderer, "details-drawer")!.props.style);
    expect(style.maxHeight).toBe(462);
    expect(style.height).toBeUndefined();
    expect(seen.shell!.toggleFullscreen).toBeDefined();
    expect(seen.actions!.maximizable).toBe(true);
    // Three long unwrapped lines want the room too.
    act(() => seen.shell!.toggleFullscreen!());
    expect(fake.box.state.detent).toBe("full");
    expect(seen.shell!.fullscreen).toBe(true);
    expect(seen.actions!.maximized).toBe(true);
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(789);
    act(() => seen.shell!.toggleFullscreen!());
    expect(fake.box.state.detent).toBe("fit");
    expect(flat(byTestId(renderer, "details-drawer")!.props.style).maxHeight).toBe(462);
  });

  it("goes full when the content passes 0.58 of the height", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 462);
    expect(seen.shell!.toggleFullscreen).toBeDefined();
    act(() => seen.shell!.toggleFullscreen!());
    expect(fake.box.state.detent).toBe("full");
    expect(fake.box.state.fullscreen).toBe(true);
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(789);
    expect(seen.shell!.fullscreen).toBe(true);
    act(() => seen.shell!.toggleFullscreen!());
    expect(fake.box.state.detent).toBe("fit");
    expect(flat(byTestId(renderer, "details-drawer")!.props.style).maxHeight).toBe(462);
  });

  it("opens straight at full when asked (a code block)", () => {
    const renderer = render(slot());
    open("a", { detent: "full" });
    // Full height is fixed from the very first render, before layout and reveal,
    // so the panel never pops from half-height or runs a redundant layout animation.
    const before = flat(byTestId(renderer, "details-drawer")!.props.style);
    expect(value(before.height)).toBe(789);
    expect(before.maxHeight).toBeUndefined();
    timings.length = 0;
    layOut(renderer, "details-drawer", 789);
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(789);
    expect(timings.filter((item) => item.native === false)).toEqual([]);
  });

  it("keeps full height on the first frame of a lease handover", () => {
    const first = render(slot("first"));
    const second = render(slot("second"));
    open("a", { detent: "full" });
    layOut(first, "details-drawer", 789);
    act(() => first.unmount());
    const handedOver = flat(byTestId(second, "details-drawer")!.props.style);
    expect(value(handedOver.height)).toBe(789);
    expect(handedOver.maxHeight).toBeUndefined();
    expect(value(flat(byTestId(second, "details-drawer-frame")!.props.style).opacity)).toBe(1);
  });

  it("does not redraw a non-navigable file preview when other timeline blocks update", () => {
    const renderPreview = vi.fn(() => createElement("Text", null, "file content"));
    fake.box.blocks = [block("file", 1, { navigable: false, render: renderPreview })];
    const renderer = render(slot());
    open("file", { detent: "full" });
    layOut(renderer, "details-drawer", 789);
    const draws = renderPreview.mock.calls.length;
    act(() => {
      fake.box.blocks = [...fake.box.blocks, block("live-tool", 2, { navigable: true })];
      fake.emit();
    });
    expect(renderPreview).toHaveBeenCalledTimes(draws);
  });

  it("attaches native-driver Animated.Values from mount on iOS/Android so entrance setValue does not trigger Fabric's 48 ms JS sync", () => {
    for (const os of ["ios", "android", "web"] as const) {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
      const renderer = render(slot());
      open("a", { detent: "full" });
      const frameStyle = flat(byTestId(renderer, "details-drawer-frame")!.props.style);
      const transform = frameStyle.transform as Array<{ translateY: { __native?: boolean } }>;
      const opacity = frameStyle.opacity as { __native?: boolean };
      const scrimParent = renderer.root.findAll((node) => String(node.type) === "Animated.View"
        && node.findAll((child) => child.props.testID === "details-scrim").length > 0)[0]!;
      const backdrop = flat(scrimParent.props.style).opacity as { __native?: boolean };
      const expected = os !== "web";
      expect(transform[0]!.translateY.__native).toBe(expected);
      expect(opacity.__native).toBe(expected);
      expect(backdrop.__native).toBe(expected);
      act(() => renderer.unmount());
      fake.api.close();
    }
  });

  it("does not redraw the drawer when its host timeline row re-renders or while a portrait phone pane settles", async () => {
    const renderPreview = vi.fn(() => createElement("Text", null, "file content"));
    fake.box.blocks = [block("file", 1, { navigable: false, render: renderPreview })];
    nativePane.current = { left: 20, width: 350 };
    try {
      const renderer = render(slot());
      open("file", { detent: "full" });
      layOut(renderer, "details-drawer", 789);
      const draws = renderPreview.mock.calls.length;
      const frameStyle = byTestId(renderer, "details-drawer-frame")!.props.style;
      // Portrait phone drawer skips async pane measurement and ignores parent row re-renders.
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      act(() => renderer.update(slot()));
      expect(renderPreview).toHaveBeenCalledTimes(draws);
      expect(byTestId(renderer, "details-drawer-frame")!.props.style).toBe(frameStyle);
    } finally {
      nativePane.current = null;
    }
  });

  it("measures and avoids the sidebar after unfolding from a portrait phone drawer", async () => {
    vi.useFakeTimers();
    screen.width = 390;
    screen.height = 844;
    nativeViewport.current = { left: 198.5, width: 505.5 };
    nativePane.current = { left: 222.5, width: 457.5 };
    try {
      const renderer = render(slot());
      open("a");
      expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 0, width: 390 });
      screen.width = 704;
      screen.height = 758;
      await act(async () => renderer.update(slot()));
      act(() => { vi.advanceTimersByTime(200); });
      expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 198.5, width: 505.5 });
      expect(flat(byTestId(renderer, "details-floating-frame")!.props.style)).toMatchObject({ left: 8, width: 489.5 });
      act(() => fake.api.close());
    } finally {
      nativeViewport.current = null;
      nativePane.current = null;
    }
  });

  it("defers fit-detent height re-measurements until the drawer finishes sliding in", () => {
    heldMotion.enabled = true;
    heldMotion.holdOpen = true;
    const renderer = render(slot());
    open("b");
    layOut(renderer, "details-drawer", 300);
    expect(heldMotion.pending.some((item) => item.duration === 280)).toBe(true);
    const frameStyle = byTestId(renderer, "details-drawer-frame")!.props.style;
    // Content growing mid-slide must not commit a React re-render on the animated frame.
    layOut(renderer, "details-drawer", 420);
    expect(byTestId(renderer, "details-drawer-frame")!.props.style).toBe(frameStyle);
    act(() => {
      for (const pending of heldMotion.pending) pending.finish();
    });
    // Once the slide finishes, the buffered height is committed so restingTop/detent stay accurate.
    expect(byTestId(renderer, "details-drawer-frame")!.props.style).not.toBe(frameStyle);
  });

  it.each([266, 462])("has the handle's tap switch between fit and full for content %i tall", (content) => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", content);
    act(() => byTestId(renderer, "details-handle")!.props.onPress());
    expect(fake.api.setDetent).toHaveBeenLastCalledWith(AGENT, "full");
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(789);
    act(() => byTestId(renderer, "details-handle")!.props.onPress());
    expect(fake.api.setDetent).toHaveBeenLastCalledWith(AGENT, "fit");
  });

  it.each([
    { from: "fit", dy: -80, vy: 0, to: "full" },
    { from: "fit", dy: -20, vy: -0.6, to: "full" },
    { from: "fit", dy: 30, vy: 0.1, to: "fit" },
    { from: "full", dy: 80, vy: 0.2, to: "fit" },
    { from: "full", dy: 30, vy: 1.4, to: "closed" },
    { from: "fit", dy: 80, vy: 0, to: "closed" },
  ] as const)("snaps a release from $from by $dy at $vy px/ms to $to", ({ from, dy, vy, to }) => {
    const renderer = render(slot());
    open("a", { detent: from });
    layOut(renderer, "details-drawer", 600);
    fake.api.setDetent.mockClear();
    expect(dragHeader(dy, vy)).toBe(true);
    if (to === "closed") {
      expect(fake.api.close).toHaveBeenCalledWith(AGENT);
      expect(byTestId(renderer, "details-drawer")).toBeNull();
    } else if (to === from) {
      expect(fake.api.setDetent).not.toHaveBeenCalled();
      expect(fake.api.close).not.toHaveBeenCalled();
    } else {
      expect(fake.api.setDetent).toHaveBeenCalledWith(AGENT, to);
    }
  });

  it("settles a slow pull down from full at fit, though the last move reads as a fling", () => {
    const renderer = render(slot());
    open("a", { detent: "full" });
    layOut(renderer, "details-drawer", 600);
    // 140 over 1.2 s, with PanResponder's two-move velocity spiking to 3 px/ms.
    expect(dragHeader(140, 140 / 1200, 3)).toBe(true);
    expect(fake.api.close).not.toHaveBeenCalled();
    expect(fake.api.setDetent).toHaveBeenCalledWith(AGENT, "fit");
  });

  it("still closes from full on a fast fling", () => {
    const renderer = render(slot());
    open("a", { detent: "full" });
    layOut(renderer, "details-drawer", 600);
    dragHeader(150, 2);
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("pulls short content up to full from the header", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    expect(dragHeader(-120, -1)).toBe(true);
    expect(fake.api.setDetent).toHaveBeenCalledWith(AGENT, "full");
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(789);
  });

  it("pulls short content up to full from the handle, damped past full", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    const handle = byTestId(renderer, "details-handle-zone")!.props as Record<string, (...args: unknown[]) => unknown>;
    const height = () => value(flat(byTestId(renderer, "details-drawer")!.props.style).height);
    act(() => {
      handle.onStartShouldSetPanResponderCapture!(event(100, 560, 1000));
      expect(handle.onMoveShouldSetPanResponder!(event(100, 540, 1020))).toBe(true);
      handle.onPanResponderGrant!(event(100, 540, 1020), {});
      handle.onPanResponderMove!(event(100, 400, 1100), {});
    });
    // 266 + 160 up: straight with the finger.
    expect(height()).toBe(426);
    // 266 + 623 up, 100 past full: a third of the overdrag.
    act(() => { handle.onPanResponderMove!(event(100, -63, 1300), {}); });
    expect(height()).toBe(819);
    act(() => { handle.onPanResponderRelease!(event(100, -63, 1400), { vx: 0, vy: 0 }); });
    expect(fake.api.setDetent).toHaveBeenCalledWith(AGENT, "full");
    expect(height()).toBe(789);
  });

  it("leaves a sideways drag that starts at the screen's left edge to the host", () => {
    render(slot());
    open("b");
    const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
    handlers.onStartShouldSetPanResponderCapture!(event(12, 500));
    expect(handlers.onMoveShouldSetPanResponder!(event(80, 502))).toBe(false);
    handlers.onStartShouldSetPanResponderCapture!(event(120, 500));
    expect(handlers.onMoveShouldSetPanResponder!(event(60, 502))).toBe(true);
  });

  it("steps on a header swipe past a quarter of the width", () => {
    render(slot());
    open("b");
    const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(300, 500));
      handlers.onMoveShouldSetPanResponder!(event(180, 502));
      handlers.onPanResponderGrant!(event(180, 502), {});
      handlers.onPanResponderMove!(event(180, 502), {});
      handlers.onPanResponderRelease!(event(180, 502), { vx: -0.1, vy: 0 });
    });
    expect(fake.api.step).toHaveBeenCalledWith(AGENT, 1);
    expect(seen.shell!.entry.id).toBe("c");
  });

  it.each([false, true])("shows the available direction while dragging and clears it on release or cancellation (reduced: %s)", (reduced) => {
    motion.reduced = reduced;
    const renderer = render(slot());
    open("b");
    const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
    const opacity = (direction: string) => value(flat(byTestId(renderer, `details-swipe-${direction}`)!.props.style).opacity);
    const shadow = (direction: string) => value(flat(byTestId(renderer, `details-swipe-${direction}-shadow`)!.props.style).opacity);
    expect(flat(byTestId(renderer, "details-swipe-previous")!.props.style).left).toBe(8);
    expect(flat(byTestId(renderer, "details-swipe-next")!.props.style).right).toBe(8);
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(200, 500, 1000));
      handlers.onMoveShouldSetPanResponder!(event(140, 500, 1100));
      handlers.onPanResponderGrant!(event(140, 500, 1100), {});
      handlers.onPanResponderMove!(event(140, 500, 1100), {});
    });
    expect(opacity("next")).toBeCloseTo(60 / 97.5);
    expect(shadow("next")).toBe(0);
    timings.length = 0;
    act(() => { handlers.onPanResponderMove!(event(80, 500, 1200), {}); });
    expect(opacity("next")).toBe(1);
    expect(opacity("previous")).toBe(0);
    expect(shadow("next")).toBeCloseTo(120 / 97.5 - 1);
    act(() => { handlers.onPanResponderMove!(event(60, 500, 1300), {}); });
    expect(opacity("next")).toBe(1);
    expect(shadow("next")).toBeCloseTo(140 / 97.5 - 1);
    act(() => { handlers.onPanResponderMove!(event(160, 500, 1400), {}); });
    expect(opacity("next")).toBeCloseTo(40 / 97.5);
    expect(shadow("next")).toBe(0);
    act(() => { handlers.onPanResponderMove!(event(320, 500, 1500), {}); });
    expect(opacity("previous")).toBe(1);
    expect(opacity("next")).toBe(0);
    expect(shadow("next")).toBe(0);
    expect(shadow("previous")).toBeCloseTo(120 / 97.5 - 1);
    act(() => { handlers.onPanResponderMove!(event(395, 500, 1600), {}); });
    expect(shadow("previous")).toBe(1);
    expect(timings).toHaveLength(0);
    act(() => { handlers.onPanResponderTerminate!(); });
    expect(opacity("previous")).toBe(0);
    expect(shadow("previous")).toBe(0);
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(200, 500, 2000));
      handlers.onMoveShouldSetPanResponder!(event(80, 500, 2100));
      handlers.onPanResponderGrant!(event(80, 500, 2100), {});
      handlers.onPanResponderMove!(event(80, 500, 2100), {});
      handlers.onPanResponderRelease!(event(80, 500, 2200), {});
    });
    expect(seen.shell!.entry.id).toBe("c");
    expect(opacity("next")).toBe(0);
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(200, 500, 3000));
      handlers.onMoveShouldSetPanResponder!(event(80, 500, 3100));
      handlers.onPanResponderGrant!(event(80, 500, 3100), {});
      handlers.onPanResponderMove!(event(80, 500, 3100), {});
    });
    expect(opacity("next")).toBe(0);
    act(() => { handlers.onPanResponderTerminate!(); });
  });

  it("steps to the previous block after the left hint appears", () => {
    const renderer = render(slot());
    open("b");
    const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(100, 500, 1000));
      handlers.onMoveShouldSetPanResponder!(event(220, 500, 2000));
      handlers.onPanResponderGrant!(event(220, 500, 2000), {});
      handlers.onPanResponderMove!(event(220, 500, 2000), {});
    });
    expect(value(flat(byTestId(renderer, "details-swipe-previous")!.props.style).opacity)).toBe(1);
    act(() => { handlers.onPanResponderRelease!(event(220, 500, 3000), {}); });
    expect(seen.shell!.entry.id).toBe("a");
    expect(value(flat(byTestId(renderer, "details-swipe-previous")!.props.style).opacity)).toBe(0);
    act(() => seen.shell!.close());
  });

  it("does not promise a previous block when the oldest block can only probe for older rows", () => {
    registerHostList(AGENT, { viewport: async () => null, scroll: () => 0 });
    const renderer = render(slot());
    open("a");
    expect(seen.shell!.canStep.previous).toBe(true);
    const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(100, 500, 1000));
      handlers.onMoveShouldSetPanResponder!(event(220, 500, 2000));
      handlers.onPanResponderGrant!(event(220, 500, 2000), {});
      handlers.onPanResponderMove!(event(220, 500, 2000), {});
    });
    expect(value(flat(byTestId(renderer, "details-swipe-previous")!.props.style).opacity)).toBe(0);
    act(() => { handlers.onPanResponderTerminate!(); });
    act(() => seen.shell!.close());
  });
});

describe("tablet swipe hints", () => {
  it.each([
    ["ios", 834, 1194, "floating", -1],
    ["ios", 834, 1194, "floating", 1],
    ["ios", 1194, 834, "side", -1],
    ["ios", 1194, 834, "side", 1],
    ["android", 834, 1194, "floating", -1],
    ["android", 1194, 834, "side", 1],
  ] as const)("shows the correct hint on %s %i×%i %s and steps in direction %i", async (os, width, height, form, direction) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = width;
    screen.height = height;
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "b"));
    expect(seen.shell!.form).toBe(form);
    const handlers = seen.shell!.headerHandlers as Record<string, (...args: unknown[]) => unknown>;
    const opacity = (name: string) => value(flat(byTestId(renderer, `details-swipe-${name}`)!.props.style).opacity);
    const endX = 400 - direction * 220;
    act(() => {
      handlers.onStartShouldSetPanResponderCapture!(event(400, 500, 1000));
      handlers.onMoveShouldSetPanResponder!(event(400 - direction * 50, 500, 1500));
      handlers.onPanResponderGrant!(event(400 - direction * 50, 500, 1500), {});
      handlers.onPanResponderMove!(event(400 - direction * 50, 500, 1500), {});
    });
    expect(opacity(direction === -1 ? "previous" : "next")).toBeGreaterThan(0);
    expect(opacity(direction === -1 ? "previous" : "next")).toBeLessThan(1);
    expect(opacity(direction === -1 ? "next" : "previous")).toBe(0);
    timings.length = 0;
    act(() => { handlers.onPanResponderMove!(event(endX, 500, 2000), {}); });
    expect(opacity(direction === -1 ? "previous" : "next")).toBe(1);
    expect(opacity(direction === -1 ? "next" : "previous")).toBe(0);
    expect(value(flat(byTestId(renderer, `details-swipe-${direction === -1 ? "previous" : "next"}-shadow`)!.props.style).opacity)).toBeGreaterThan(0);
    act(() => { handlers.onPanResponderMove!(event(endX, 500, 2500), {}); });
    expect(timings).toHaveLength(0);
    act(() => { handlers.onPanResponderRelease!(event(endX, 500, 3000), {}); });
    expect(seen.shell!.entry.id).toBe(direction === -1 ? "a" : "c");
    expect(opacity(direction === -1 ? "previous" : "next")).toBe(0);
    act(() => seen.shell!.close());
  });

  it("does not add swipe hints to a pointer-only desktop panel", async () => {
    webDesktop();
    const renderer = render(slot());
    open("b");
    await act(async () => {});
    expect(byTestId(renderer, "details-swipe-previous")).toBeNull();
    expect(byTestId(renderer, "details-swipe-next")).toBeNull();
    act(() => seen.shell!.close());
  });
});

describe("first open on a phone", () => {
  // Native text and images laid out while the drawer sat off the screen, under
  // JS-driven frames, stayed blank until a later layout (QA round 1, bug 1).
  it("lays the drawer out in place and unseen, then slides it up on the native driver", () => {
    const renderer = render(slot());
    open("a");
    const frame = () => flat(byTestId(renderer, "details-drawer-frame")!.props.style);
    expect(value(frame().opacity)).toBe(0);
    expect(value((frame().transform as { translateY: unknown }[])[0]!.translateY)).toBe(0);
    timings.length = 0;
    layOut(renderer, "details-drawer", 266);
    expect(value(frame().opacity)).toBe(1);
    expect(timings).toContainEqual({ toValue: 0, duration: 280, native: true });
    expect(timings.filter((timing) => !timing.native)).toEqual([]);
  });

  it("keeps the height on its own view, apart from the moving frame", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 462);
    act(() => seen.shell!.toggleFullscreen!());
    const frame = flat(byTestId(renderer, "details-drawer-frame")!.props.style);
    const box = flat(byTestId(renderer, "details-drawer")!.props.style);
    expect(frame.height).toBeUndefined();
    expect(value(box.height)).toBe(789);
    expect(box.transform).toBeUndefined();
  });

  it("moves the step's slide and the side panel on the native driver too", () => {
    render(slot());
    open("b");
    timings.length = 0;
    act(() => seen.shell!.step(1));
    expect(timings.length).toBeGreaterThan(0);
    expect(timings.every((timing) => timing.native)).toBe(true);
  });
});

describe("Android bottom inset", () => {
  it("keeps the drawer's last line above the navigation bar under edge-to-edge", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    resetSafeInsets(null);
    const renderer = render(slot());
    open("a");
    // The probe: the stage fills the screen (844, the window too: edge to edge), the status bar pads nothing here.
    const stage = renderer.root.findAll((node) => (node.type as unknown) === "View" && node.props.pointerEvents === "none" && typeof node.props.onLayout === "function")[0]!;
    act(() => {
      stage.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
      byTestId(renderer, "details-inset-probe")!.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } });
    });
    const drawer = byTestId(renderer, "details-drawer")!;
    // The handle's strip is 16 tall; the Android fallback bottom pad is 24.
    expect(flat(byTestId(renderer, "details-handle-zone")!.props.style)).toMatchObject({ height: 16 });
    expect(flat(byTestId(renderer, "details-handle")!.findAll((node) => (node.type as unknown) === "View")[0]!.props.style)).toMatchObject({ width: 30, height: 4, borderRadius: 2 });
    expect(flat(drawer.props.style).borderWidth).toBe(0);
    const pad = drawer.findAll((node) => (node.type as unknown) === "View" && flat(node.props.style).height === 24 && node.props.testID !== "details-handle-zone");

    expect(pad.length).toBe(1);
  });
});

describe("floating panel", () => {
  it.each(["ios", "android"])("on %s keeps the expanded panel below the timeline viewport top", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 704;
    screen.height = 758;
    nativeViewport.current = { left: 198, width: 506, top: 126 };
    try {
      const renderer = render(slot());
      await act(async () => fake.api.open(AGENT, "a"));
      layOut(renderer, "details-floating", 300);
      const panel = () => flat(byTestId(renderer, "details-floating")!.props.style);
      const bottom = flat(byTestId(renderer, "details-floating-frame")!.props.style).bottom as number;
      expect(bottom).toBe(38);
      expect(panel().maxHeight).toBe(390);
      const top = () => screen.height - bottom - Number(value(panel().height));
      act(() => seen.shell!.toggleFullscreen!());
      expect(top()).toBe(134);

      nativeViewport.current = { left: 198, width: 506, top: 140.25 };
      await act(async () => byTestId(renderer, "details-pane-probe")!.props.onLayout());
      expect(top()).toBe(149);
    } finally {
      nativeViewport.current = null;
    }
  });

  it.each([["ios", 34, 38], ["android", 24, 28], ["web", 0, 12]])("on %s keeps the same bottom gap at both detents", (os, inset, bottom) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 834;
    screen.height = 1194;
    resetSafeInsets({ top: 0, bottom: inset });
    const renderer = render(slot());
    open("a");
    const frame = () => flat(byTestId(renderer, "details-floating-frame")!.props.style);
    expect(frame().bottom).toBe(bottom);
    act(() => seen.shell!.toggleFullscreen!());
    expect(frame().bottom).toBe(bottom);
  });

  // 1194 tall, insets 47 / 34, 4 above the safe area: 1109 available, fit at 643 and full at 1101.
  it("opens at min(content, 0.58 × available) and goes full at available − 8", () => {
    screen.width = 834;
    screen.height = 1194;
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-floating", 300);
    expect(flat(byTestId(renderer, "details-floating")!.props.style).maxHeight).toBe(643);
    // Short content goes full too.
    act(() => seen.shell!.toggleFullscreen!());
    expect(value(flat(byTestId(renderer, "details-floating")!.props.style).height)).toBe(1101);
    act(() => seen.shell!.toggleFullscreen!());
    layOut(renderer, "details-floating", 643);
    act(() => seen.shell!.toggleFullscreen!());
    expect(value(flat(byTestId(renderer, "details-floating")!.props.style).height)).toBe(1101);
  });
});

describe("block switch height", () => {
  it.each([false, true])("keeps the phone drawer height across navigation (reduced motion: %s)", (reduced) => {
    motion.reduced = reduced;
    const renderer = render(slot());
    open("b");
    layOut(renderer, "details-drawer", 266);
    act(() => seen.shell!.step(1));
    expect(seen.shell!.entry.id).toBe("c");
    act(() => { seen.body!.laidOut(200); seen.body!.contentSized(500); });
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(266);
    act(() => seen.shell!.step(-1));
    act(() => seen.body!.contentSized(40));
    expect(seen.shell!.entry.id).toBe("b");
    expect(value(flat(byTestId(renderer, "details-drawer")!.props.style).height)).toBe(266);
  });

  it("fits the floating panel to the new content over 240 ms", () => {
    screen.width = 834;
    screen.height = 1194;
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-floating", 266);
    act(() => seen.body!.laidOut(200));
    act(() => seen.shell!.step(1));
    expect(seen.shell!.entry.id).toBe("b");
    expect(value(flat(byTestId(renderer, "details-floating")!.props.style).height)).toBe(266);
    timings.length = 0;
    act(() => seen.body!.contentSized(120));
    expect(timings).toContainEqual({ toValue: 186, duration: 240, native: false });
    // Settled: the panel lays itself out again.
    const style = flat(byTestId(renderer, "details-floating")!.props.style);
    expect(style.height).toBeUndefined();
    expect(style.maxHeight).toBe(643);
  });

  it("jumps under reduced motion", () => {
    motion.reduced = true;
    screen.width = 834;
    screen.height = 1194;
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-floating", 266);
    act(() => seen.shell!.step(1));
    expect(seen.shell!.entry.id).toBe("b");
    expect(flat(byTestId(renderer, "details-floating")!.props.style).height).toBeUndefined();
  });

  it("hands a pull down at the body's top to the drawer once the body reports", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 462);
    const panel = byTestId(renderer, "details-body")!.props as Record<string, (...args: unknown[]) => unknown>;
    const pull = () => {
      let moved;
      act(() => {
        panel.onTouchStartCapture!(event(100, 400));
        moved = panel.onTouchMoveCapture!(event(100, 440));
      });
      return moved;
    };
    act(() => seen.body!.scrolled(120));
    expect(pull()).toBe(false);
    act(() => seen.body!.scrolled(0));
    expect(pull()).toBe(true);
    // Upwards at its top the drawer takes it too, and scrolls the body itself.
    act(() => {
      panel.onTouchStartCapture!(event(100, 400));
      expect(panel.onTouchMoveCapture!(event(100, 360))).toBe(true);
    });
    // Scrolled down, upwards is the body's own scroll.
    act(() => seen.body!.scrolled(120));
    panel.onTouchStartCapture!(event(100, 400));
    expect(panel.onTouchMoveCapture!(event(100, 360))).toBe(false);
  });
});

describe("closing", () => {
  it("closes on the scrim", () => {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    act(() => byTestId(renderer, "details-scrim")!.props.onPress());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
    expect(renderer.root.findAll((node) => (node.type as unknown) === "Modal")).toHaveLength(0);
  });

  it("closes from the header's ×", () => {
    const renderer = render(slot());
    open("a");
    act(() => seen.shell!.close());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
    expect(byTestId(renderer, "details-drawer")).toBeNull();
  });

  it("closes on Android's back", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    const renderer = render(slot());
    open("a");
    act(() => renderer.root.findAll((node) => (node.type as unknown) === "Modal")[0]!.props.onRequestClose());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("returns to the view a link opened over, at its scroll, before Android's back closes", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    // As the work details and the file preview: different trees, so the work body mounts afresh on Back.
    fake.box.blocks = [block("work", 1, { navigable: false }), block("file", 2, { navigable: false,
      render: () => createElement("View", null, createElement(HoverPreviewBody, null, createElement(Probe, { id: "file" }))) })];
    const renderer = render(slot());
    open("work");
    layOut(renderer, "details-drawer", 462);
    const body = () => byTestId(renderer, "hover-preview-body")!.props as Record<string, (...args: unknown[]) => unknown>;
    act(() => {
      body().onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } } });
      body().onContentSizeChange!(390, 900);
      body().onScroll!({ nativeEvent: { contentOffset: { y: 240 }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } });
    });
    expect(seen.shell!.back).toBeUndefined();

    act(() => { fake.api.open(AGENT, "file", { detent: "full", push: true }); });
    expect(byTestId(renderer, "content-file")).not.toBeNull();
    expect(seen.shell!.back).toEqual(expect.any(Function));
    expect(fake.box.state.back?.[0]?.memory).toMatchObject({ offset: 240 });

    web.scrolls = [];
    const requestClose = () => renderer.root.findAll((node) => (node.type as unknown) === "Modal")[0]!.props.onRequestClose();
    act(() => requestClose());
    expect(fake.api.back).toHaveBeenCalledWith(AGENT);
    expect(fake.api.close).not.toHaveBeenCalled();
    expect(byTestId(renderer, "content-work")).not.toBeNull();
    expect(fake.box.state.detent).toBe("fit");
    expect(seen.shell!.back).toBeUndefined();
    act(() => {
      body().onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } } });
      body().onContentSizeChange!(390, 900);
    });
    expect(web.scrolls).toContain(240);

    act(() => requestClose());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("closes the floating panel on a tap outside it", () => {
    screen.width = 834;
    screen.height = 1194;
    const renderer = render(slot());
    open("a");
    act(() => byTestId(renderer, "details-outside")!.props.onPress());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("closes on Escape on web through the panel's keys, unless a hover preview is open to take it", () => {
    const keys = webDesktop();
    const renderer = render(slot());
    open("a");
    expect(byTestId(renderer, "details-layer")!.props.pointerEvents).toBe("box-none");
    // One handler for the panel's keys, the keyboard module's.
    expect(web.keydown).toHaveLength(1);
    web.openPreviews = [{ matches: () => true, getClientRects: () => [1] }];
    const first = keys.press("Escape");
    expect(fake.api.close).not.toHaveBeenCalled();
    expect(first.defaultPrevented).toBe(false);
    // The hover preview's own handler asks, and is told to take it.
    expect(hasActiveDetailsKeyboard(first as unknown as KeyboardEvent)).toBe(false);
    web.openPreviews = [];
    const second = keys.press("Escape");
    expect(second.defaultPrevented).toBe(true);
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
    expect(web.keydown).toHaveLength(0);
  });

  it("leaves the keys alone while its pane is hidden", () => {
    const keys = webDesktop();
    render(slot());
    open("a");
    web.hidden = true;
    keys.press("Escape");
    keys.press("ArrowRight");
    expect(fake.api.close).not.toHaveBeenCalled();
    expect(fake.api.step).not.toHaveBeenCalled();
  });

  it("steps on ← → with the panel's own step, and wraps, widens and copies from the keys", async () => {
    const keys = webDesktop();
    render(slot());
    open("b");
    await act(async () => {});
    keys.press("ArrowRight");
    expect(fake.api.step).toHaveBeenCalledWith(AGENT, 1);
    expect(seen.shell!.entry.id).toBe("c");
    keys.press("ArrowLeft");
    expect(seen.shell!.entry.id).toBe("b");
    keys.press("w");
    expect(seen.actions!.wrap!.on).toBe(false);
    keys.press("f");
    expect(fake.box.state.fullscreen).toBe(true);
    keys.press("c", { metaKey: true });
    await act(async () => {});
    expect(clipboard.copyText).toHaveBeenCalledWith("text of b");
  });

  it("limits the desktop floating scrim and its dismiss target to the conversation", async () => {
    webDesktop();
    web.pane = { left: 240, right: 1000, contentRight: 1000 };
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    layOut(renderer, "details-floating", 220);
    const outside = byTestId(renderer, "details-outside")!;
    expect(flat(byTestId(renderer, "details-stage")!.props.style)).toMatchObject({ left: 240, width: 760 });
    expect(flat(outside.props.style).top).toBe(100);
    expect(flat(byTestId(renderer, "details-floating-scrim")!.props.style).backgroundColor).toBe("rgba(0, 0, 0, 0.2)");
    expect(byTestId(renderer, "details-layer")!.props.pointerEvents).toBe("box-none");
    act(() => outside.props.onPress());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("catches the pointer on the phone-width web drawer's scrim", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const renderer = render(slot());
    open("a");
    expect(byTestId(renderer, "details-layer")!.props.pointerEvents).toBe("auto");
    layOut(renderer, "details-drawer", 266);
    act(() => byTestId(renderer, "details-scrim")!.props.onPress());
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });
});

// Paseo desktop takes everything in the timeline out of the window's
// regions (`[data-window-content] * { -webkit-app-region: initial !important }`)
// and the panel's DOM sits there, so over the pane header and the tab row a
// press went to the title bar drag: the toolbar's copy and width buttons did
// nothing in Electron.
describe("title bar drag on desktop web", () => {
  it("keeps the side panel out of it, not the stage the timeline shows through", async () => {
    webDesktop();
    web.pane = { left: 240, right: 1440, contentRight: 1000 };
    render(slot());
    open("a");
    await act(async () => {});
    expect(web.appRegion.get("details-side")).toBe("no-drag important");
    expect(web.appRegion.has("details-layer")).toBe(false);
  });

  it("keeps the floating panel out of it", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    screen.width = 834;
    screen.height = 1194;
    render(slot());
    open("a");
    expect(web.appRegion.get("details-floating")).toBe("no-drag important");
    expect(web.appRegion.has("details-layer")).toBe(false);
  });

  it("keeps the drawer's whole scrim out of it, and gives it back when the drawer turns into the side panel", () => {
    vi.useFakeTimers();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const renderer = render(slot());
    open("a");
    expect(web.appRegion.get("details-layer")).toBe("no-drag important");
    expect(web.appRegion.get("details-drawer")).toBe("no-drag important");
    screen.width = 1440;
    screen.height = 900;
    act(() => renderer.update(slot()));
    act(() => { vi.advanceTimersByTime(200); });
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(web.appRegion.has("details-layer")).toBe(false);
    expect(web.appRegion.get("details-side")).toBe("no-drag important");
  });

  it("sets nothing on native", async () => {
    screen.width = 1194;
    screen.height = 834;
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(web.appRegion.size).toBe(0);
  });
});

describe("lease handover", () => {
  it("brings the open block back in the next slot as it was", () => {
    const renderer = render(createElement("View", null, slot("one"), slot("two")));
    open("b");
    layOut(renderer, "details-drawer", 266);
    act(() => seen.actions!.wrap!.toggle());
    act(() => renderer.update(createElement("View", null, slot("two"))));
    expect(fake.queue.map((lease) => lease.key)).toEqual(["two"]);
    expect(renderer.root.findAll((node) => node.props.testID === "content-b" && (node.type as unknown) === "Text")).toHaveLength(1);
    expect(seen.shell!.entry.id).toBe("b");
    expect(seen.actions!.wrap!.on).toBe(false);
    expect(seen.actions!.remembered).not.toBeNull();
    // No entrance: the panel is there before it is measured.
    expect(value(flat(byTestId(renderer, "details-drawer-frame")!.props.style).opacity)).toBe(1);
    expect(fake.api.close).not.toHaveBeenCalled();
  });
});

describe("timeline sync", () => {
  it("scrolls the current row above the floating panel after leaving the side layout", async () => {
    vi.useFakeTimers();
    screen.width = 1194;
    screen.height = 834;
    const scroll = vi.fn((delta: number) => delta);
    registerHostList(AGENT, { viewport: async () => ({ top: 100, bottom: 800 }), scroll });
    fake.box.blocks = [block("a", 1, { measure: async () => ({ top: 600, height: 28 }) })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "a"));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    expect(scroll).not.toHaveBeenCalled();
    screen.width = 834;
    act(() => renderer.update(slot()));
    act(() => { vi.advanceTimersByTime(200); });
    layOut(renderer, "details-floating", 300);
    await act(async () => {});
    // The panel top is 496; leave the row's bottom at 472.
    expect(scroll).toHaveBeenCalledWith(156, 240);
  });

  it("scrolls the row up to 24 above the panel's top on open", async () => {
    const scroll = vi.fn((delta: number) => delta);
    registerHostList(AGENT, { viewport: async () => ({ top: 100, bottom: 800 }), scroll });
    fake.box.blocks = [block("a", 1, { measure: async () => ({ top: 600, height: 28 }) })];
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    await act(async () => {});
    // The panel's top is 844 − 266 = 578; the row's bottom 628 must come up to 554.
    expect(scroll).toHaveBeenCalledWith(74, 240);
  });

  it.each(["ios", "android"])("keeps the phone timeline still when stepping in either direction on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const scroll = vi.fn((delta: number) => delta);
    registerHostList(AGENT, { viewport: async () => ({ top: 100, bottom: 800 }), scroll });
    fake.box.blocks = [
      block("a", 1, { measure: async () => ({ top: 600, height: 28 }) }),
      block("b", 2, { measure: async () => ({ top: 700, height: 28 }) }),
    ];
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    await act(async () => {});
    expect(scroll).toHaveBeenCalledWith(74, 240);
    scroll.mockClear();
    await act(async () => seen.shell!.step(1));
    expect(seen.shell!.entry.id).toBe("b");
    await act(async () => seen.shell!.step(-1));
    expect(seen.shell!.entry.id).toBe("a");
    expect(scroll).not.toHaveBeenCalled();
  });

  it("leaves a row already in view, and a tombstone, alone", async () => {
    const scroll = vi.fn(() => 0);
    registerHostList(AGENT, { viewport: async () => ({ top: 100, bottom: 800 }), scroll });
    fake.box.blocks = [
      block("a", 1, { measure: async () => ({ top: 300, height: 28 }) }),
      block("b", 2, { mounted: false, measure: async () => ({ top: 700, height: 28 }) }),
    ];
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 266);
    await act(async () => {});
    open("b");
    await act(async () => {});
    expect(scroll).not.toHaveBeenCalled();
  });

  it("works out the move from the row and the band", () => {
    expect(syncDelta({ top: 300, height: 28 }, { top: 100, bottom: 578 })).toBe(0);
    expect(syncDelta({ top: 600, height: 28 }, { top: 100, bottom: 578 })).toBe(74);
    // Above the band: the content moves down.
    expect(syncDelta({ top: 60, height: 28 }, { top: 100, bottom: 578 })).toBe(-64);
    // Taller than the band: its top stays in view.
    expect(syncDelta({ top: 400, height: 900 }, { top: 100, bottom: 578 })).toBe(276);
  });

  it("probes once for older rows at the oldest known block", async () => {
    vi.useFakeTimers();
    const scroll = vi.fn((delta: number) => delta);
    registerHostList(AGENT, { viewport: async () => ({ top: 100, bottom: 800 }), scroll });
    render(slot());
    open("a");
    expect(seen.shell!.canStep.previous).toBe(true);
    await act(async () => seen.shell!.step(-1));
    expect(scroll).toHaveBeenCalledWith(-630, 0);
    // An older row mounts while the probe waits.
    act(() => {
      fake.box.blocks = [block("older", 0), ...fake.box.blocks];
      fake.emit();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(fake.api.step).toHaveBeenCalledWith(AGENT, -1);
    expect(seen.shell!.entry.id).toBe("older");
    // Back at "a", ‹ now steps to the row that mounted.
    act(() => fake.set({ openId: "a" }));
    expect(seen.shell!.canStep.previous).toBe(true);
  });
});

describe("content gestures in the drawer", () => {
  type Handlers = Record<string, (...args: unknown[]) => unknown>;
  // The drawer's pull rides on the body, not the panel.
  const panelOf = (renderer: ReactTestRenderer) => byTestId(renderer, "details-body")!.props as Handlers;
  const header = () => seen.shell!.headerHandlers as Handlers;
  /** A drawer at fit over a body that reports it is at its top. */
  function atTop() {
    const renderer = render(slot());
    open("a");
    layOut(renderer, "details-drawer", 462);
    act(() => seen.body!.scrolled(0));
    return renderer;
  }
  /** A body touch from (100, 400) at 1000 ms to (100 + dx, 400 + dy) at `at`: whether the drawer takes it. */
  function pull(panel: Handlers, dy: number, at = 1050, dx = 0): boolean {
    let moved = false;
    act(() => {
      panel.onTouchStartCapture!(event(100, 400, 1000));
      moved = Boolean(panel.onTouchMoveCapture!(event(100 + dx, 400 + dy, at)));
    });
    return moved;
  }

  it("moves the drawer on a pull down from an unclaimed body at its top", () => {
    const renderer = atTop();
    const panel = panelOf(renderer);
    act(() => {
      expect(pull(panel, 40)).toBe(true);
      panel.onTouchMoveCapture!(event(100, 500, 1100), {});
    });
    expect(value((flat(byTestId(renderer, "details-drawer-frame")!.props.style).transform as { translateY: unknown }[])[0]!.translateY)).toBe(100);
    act(() => { panel.onTouchEndCapture!(event(100, 500, 1100), { vx: 0, vy: 0 }); });
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("never moves the drawer for a touch a content zone claimed, by the body or the header", () => {
    const renderer = atTop();
    const panel = panelOf(renderer);
    const release = claimContentTouch();
    expect(pull(panel, 40)).toBe(false);
    expect(pull(panel, 120, 1300)).toBe(false);
    header().onStartShouldSetPanResponderCapture!(event(200, 300, 1000));
    expect(header().onMoveShouldSetPanResponder!(event(200, 380, 1050))).toBe(false);
    header().onStartShouldSetPanResponderCapture!(event(200, 300, 1000));
    expect(header().onMoveShouldSetPanResponder!(event(80, 302, 1050))).toBe(false);
    release();
    release();
    expect(contentOwnsTouch()).toBe(false);
    expect(pull(panel, 40)).toBe(true);
  });

  it("leaves a body touch that went sideways first to the code's scroll, even if it turns down", () => {
    const renderer = atTop();
    const panel = panelOf(renderer);
    panel.onTouchStartCapture!(event(100, 400, 1000));
    expect(panel.onTouchMoveCapture!(event(130, 403, 1030))).toBe(false);
    expect(panel.onTouchMoveCapture!(event(140, 480, 1100))).toBe(false);
  });

  it("leaves a body touch that rested before it moved to the content (a text selection)", () => {
    const renderer = atTop();
    const panel = panelOf(renderer);
    expect(pull(panel, 40, 1000 + CONTENT_HOLD_MS)).toBe(false);
    expect(pull(panel, 40, 1000 + CONTENT_HOLD_MS - 50)).toBe(true);
    // The header still drags after a rest.
    expect(dragHeader(80, 0)).toBe(true);
  });

  it("keeps the body's drags for the content after a long press, until a tap", () => {
    const renderer = atTop();
    const panel = panelOf(renderer);
    const press = (ms: number) => {
      panel.onTouchStartCapture!(event(100, 400, 1000));
      panel.onTouchEndCapture!(event(102, 401, 1000 + ms));
    };
    // A long press selects a word; the next drags take its handles.
    press(600);
    expect(pull(panel, 40)).toBe(false);
    expect(pull(panel, 40)).toBe(false);
    // A tap clears the selection.
    press(80);
    expect(pull(panel, 40)).toBe(true);
  });

  /** An embedded page that scrolls itself fills the body; the fake host frame hands its messages here. */
  const page = { send: null as ((value: unknown) => void) | null, load: null as (() => void) | null };
  function FakeFrame(props: { onMessage?(value: unknown): void; onLoad?(): void }) {
    page.send = props.onMessage ?? null;
    page.load = props.onLoad ?? null;
    return createElement("View", { testID: "page-frame" });
  }
  const PageBlock = () => createElement(HoverPreviewBody, { fillContent: true, children: [
    createElement(PageFrame, { key: "page", Frame: FakeFrame as never, html: "<p>page</p>", tokens, frameId: "page" }),
    createElement(Probe, { key: "probe", id: "a" }),
  ] });

  it("leaves a pull down to a page scrolled down, and takes it once the page is back at its top", () => {
    fake.box.blocks = [block("a", 1, { render: () => createElement(PageBlock) })];
    const renderer = atTop();
    const panel = panelOf(renderer);
    act(() => page.send!({ type: "bp-page-top", top: false }));
    expect(pull(panel, 40)).toBe(false);
    expect(pull(panel, 120, 1100)).toBe(false);
    act(() => page.send!({ type: "bp-page-more", more: true }));
    expect(byTestId(renderer, "details-bottom-fade")!.props.pointerEvents).toBe("none");
    act(() => page.send!({ type: "bp-page-more", more: false }));
    expect(byTestId(renderer, "details-bottom-fade")).toBeNull();
    act(() => page.send!({ type: "bp-page-top", top: true }));
    expect(pull(panel, 40)).toBe(true);
  });

  it("takes a pull down on a page that loaded a new document", () => {
    fake.box.blocks = [block("a", 1, { render: () => createElement(PageBlock) })];
    const renderer = atTop();
    const panel = panelOf(renderer);
    act(() => page.send!({ type: "bp-page-top", top: false }));
    act(() => page.load!());
    expect(pull(panel, 40)).toBe(true);
  });

  /** A gutter of six 18-tall lines, inside the details body and its scroller. */
  function Gutter() {
    const contentRef = useRef(null);
    const lines = ["one", "two", "three", "four", "five", "six"];
    const tops = [0, 18, 36, 54, 72, 90];
    const selection = useLineSelection({ enabled: true, lines, tops, bottom: 108, contentRef });
    gutter.state = selection;
    return createElement("View", { ref: selection.gutterRef, testID: "gutter", ...selection.gutterProps });
  }
  const GutterBlock = () => createElement(HoverPreviewBody, null, createElement(Gutter));
  const gutter = { state: null as ReturnType<typeof useLineSelection> | null };

  it("completes a line selection after the hold, jitter and a slide down included, without moving the drawer", () => {
    vi.useFakeTimers();
    fake.box.blocks = [block("a", 1, { render: () => createElement(GutterBlock) })];
    const renderer = atTop();
    const panel = panelOf(renderer);
    const props = () => byTestId(renderer, "gutter")!.props as Handlers;
    const frame = () => flat(byTestId(renderer, "details-drawer-frame")!.props.style);
    act(() => {
      panel.onTouchStartCapture!(event(20, 420, 1000));
      props().onTouchStart!(event(20, 420, 1000));
      expect(props().onStartShouldSetResponder!(event(20, 420, 1000))).toBe(true);
      props().onResponderGrant!({ nativeEvent: { locationY: 20, pageX: 20, pageY: 420, timestamp: 1000 } });
    });
    // Diagonal jitter during the hold: past the drawer's 10 px, inside the gutter's 8.
    expect(panel.onTouchMoveCapture!(event(27, 427.5, 1100))).toBe(false);
    act(() => { props().onResponderMove!(event(27, 427.5, 1100)); });
    act(() => { vi.advanceTimersByTime(400); });
    expect(gutter.state!.range).toEqual({ from: 1, to: 1 });
    expect(panel.onTouchMoveCapture!(event(20, 470, 1600))).toBe(false);
    act(() => { props().onResponderMove!(event(20, 470, 1600)); });
    expect(gutter.state!.range).toEqual({ from: 1, to: 3 });
    act(() => {
      props().onResponderRelease!(event(20, 470, 1700));
      props().onTouchEnd!(event(20, 470, 1700));
    });
    expect(gutter.state!.selectedText).toBe("two\nthree\nfour");
    expect(gutter.state!.menuTop).not.toBeNull();
    expect(fake.api.close).not.toHaveBeenCalled();
    expect(fake.api.setDetent).not.toHaveBeenCalled();
    expect(value((frame().transform as { translateY: unknown }[])[0]!.translateY)).toBe(0);
    // The touch over, the body's pull is the drawer's again.
    expect(contentOwnsTouch()).toBe(false);
    expect(pull(panel, 40, 1050)).toBe(true);
  });

  it("scrolls the drawer's body while a held gutter finger is past its bottom edge", () => {
    vi.useFakeTimers();
    const frames: Array<() => void> = [];
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => { frames.length = 0; });
    fake.box.blocks = [block("a", 1, { render: () => createElement(GutterBlock) })];
    const renderer = atTop();
    const body = byTestId(renderer, "hover-preview-body")!.props as Handlers;
    act(() => {
      body.onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } } });
      body.onContentSizeChange!(390, 600);
    });
    const props = () => byTestId(renderer, "gutter")!.props as Handlers;
    act(() => {
      props().onTouchStart!(event(20, 420, 1000));
      props().onResponderGrant!({ nativeEvent: { locationY: 20, pageX: 20, pageY: 420, timestamp: 1000 } });
    });
    act(() => { vi.advanceTimersByTime(400); });
    // The body shows 400..700; the finger goes 20 past its bottom.
    act(() => { props().onResponderMove!(event(20, 720, 1600)); });
    act(() => { frames.shift()?.(); });
    act(() => { frames.shift()?.(); });
    expect(web.scrolls.length).toBe(2);
    expect(web.scrolls[1]).toBeGreaterThan(web.scrolls[0]!);
    act(() => {
      props().onResponderRelease!(event(20, 720, 1700));
      props().onTouchEnd!(event(20, 720, 1700));
    });
    expect(gutter.state!.range).not.toBeNull();
    vi.unstubAllGlobals();
  });

  it("draws a table's held cell range and offers its copy menu without moving the drawer", () => {
    vi.useFakeTimers();
    const table = () => createElement(HoverPreviewBody, null, createElement(MarkdownView, {
      text: "| A | B |\n| --- | --- |\n| one | two |\n| three | four |", tokens, variant: "document", streaming: false,
    }));
    fake.box.blocks = [block("a", 1, { render: table })];
    const renderer = atTop();
    const panel = panelOf(renderer);
    const frame = () => renderer.root.findAll((node) => (node.type as unknown) === "View"
      && typeof node.props.onTouchStart === "function" && typeof node.props.onMoveShouldSetResponder === "function")[0]!.props as Handlers;
    const touch = (pageX: number, pageY: number, timestamp: number) => ({ nativeEvent: { pageX, pageY, timestamp, touches: [{}] }, stopPropagation: () => {} });
    const highlighted = () => renderer.root.findAll((node) => (node.type as unknown) === "Text"
      && node.props.testID === "markdown-table-cell" && flat(node.props.style).backgroundColor === tokens.textSelection).length;
    web.row = 0;
    act(() => {
      panel.onTouchStartCapture!(event(10, 440, 1000));
      frame().onTouchStart!(touch(10, 440, 1000));
    });
    act(() => { vi.advanceTimersByTime(350); });
    expect(contentOwnsTouch()).toBe(true);
    expect(highlighted()).toBe(1);
    // Down across the rows, at the body's top: still the table's. Stamped as
    // a quick drag, so only the table's claim keeps it from the drawer.
    expect(panel.onTouchMoveCapture!(event(10, 500, 1200))).toBe(false);
    act(() => { frame().onTouchMove!(touch(10, 500, 1500)); });
    act(() => { frame().onTouchEnd!(touch(10, 500, 1600)); });
    expect(contentOwnsTouch()).toBe(false);
    expect(highlighted()).toBeGreaterThan(1);
    expect(renderer.root.findAll((node) => (node.type as unknown) === "Pressable"
      && typeof node.props.accessibilityLabel === "string" && node.props.accessibilityLabel.startsWith("Copy selected"))).toHaveLength(1);
    expect(fake.api.close).not.toHaveBeenCalled();
    expect(fake.api.setDetent).not.toHaveBeenCalled();
  });

  it("keeps the phone body from bouncing or taking the finger at its top, and lets it scroll as usual once down", () => {
    fake.box.blocks = [block("a", 1, { render: () => createElement(HoverPreviewBody, null, createElement("Text", null, "out")) })];
    const renderer = atTop();
    const body = () => byTestId(renderer, "hover-preview-body")!.props as Record<string, unknown> & Handlers;
    expect(body()).toMatchObject({ bounces: false, disableScrollViewPanResponder: true });
    act(() => { body().onScroll!({ nativeEvent: { contentOffset: { y: 120 }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } }); });
    expect(body()).toMatchObject({ bounces: true, disableScrollViewPanResponder: false });
    // The drawer reads the same offset: no pull from here.
    expect(pull(panelOf(renderer), 40)).toBe(false);
    act(() => { body().onScroll!({ nativeEvent: { contentOffset: { y: 0 }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } }); });
    expect(body()).toMatchObject({ bounces: false, disableScrollViewPanResponder: true });
    expect(pull(panelOf(renderer), 40)).toBe(true);
  });
});

describe("a phone body at its top", () => {
  type Handlers = Record<string, (...args: unknown[]) => unknown>;
  const output = () => createElement(HoverPreviewBody, null, createElement("Text", null, "output"));
  /** A drawer at fit over a real details body that has never scrolled: no onScroll, no report seeded. */
  function fresh(id: string) {
    fake.box.blocks = [block(id, 1, { render: output })];
    const renderer = render(slot());
    open(id);
    layOut(renderer, "details-drawer", 462);
    const body = () => byTestId(renderer, "hover-preview-body")!.props as Record<string, unknown> & Handlers;
    act(() => {
      body().onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } } });
      body().onContentSizeChange!(390, 900);
    });
    return { renderer, body, panel: byTestId(renderer, "details-body")!.props as Handlers };
  }

  it.each(["ios", "android"])("only fades the %s drawer while content remains below", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const { renderer, body } = fresh(`fade-${os}`);
    expect(byTestId(renderer, "details-bottom-fade")!.props.pointerEvents).toBe("none");
    act(() => { body().onScroll!({ nativeEvent: { contentOffset: { y: 600 }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } }); });
    expect(byTestId(renderer, "details-bottom-fade")).toBeNull();
    act(() => { body().onContentSizeChange!(390, 1000); });
    expect(byTestId(renderer, "details-bottom-fade")).not.toBeNull();
  });

  it.each(["ios", "android"])("on %s moves the drawer for a pull down without any scroll event", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    const { renderer, body, panel } = fresh(`pull-${os}`);
    // At its top the body does not scroll natively, so nothing native takes the pull first.
    expect(body()).toMatchObject({ scrollEnabled: false, bounces: false, disableScrollViewPanResponder: true });
    act(() => {
      panel.onTouchStartCapture!(event(100, 560, 1000));
      expect(panel.onTouchMoveCapture!(event(100, 577, 1030))).toBe(true);
      panel.onTouchMoveCapture!(event(100, 780, 1200), {});
    });
    expect(value((flat(byTestId(renderer, "details-drawer-frame")!.props.style).transform as { translateY: unknown }[])[0]!.translateY)).toBe(220);
    act(() => { panel.onTouchEndCapture!(event(100, 780, 1230), { vx: 0, vy: 0 }); });
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("scrolls the body up with the finger from its top, glides on after a fling, and then scrolls natively", () => {
    const { body, panel } = fresh("lift");
    act(() => {
      panel.onTouchStartCapture!(event(100, 560, 1000));
      expect(panel.onTouchMoveCapture!(event(100, 540, 1020))).toBe(true);
      panel.onTouchMoveCapture!(event(100, 500, 1060), {});
      panel.onTouchMoveCapture!(event(100, 400, 1100), {});
    });
    expect(web.scrolls).toEqual([20, 60, 160]);
    act(() => { panel.onTouchEndCapture!(event(100, 380, 1110), { vx: 0, vy: 0 }); });
    // About 1.6 px/ms upwards over the last 100 ms: on by 300 ms of it, within the content.
    expect(web.glides).toHaveLength(1);
    expect(web.glides[0]).toBeGreaterThan(160);
    expect(web.glides[0]).toBeLessThanOrEqual(600);
    expect(fake.api.close).not.toHaveBeenCalled();
    act(() => { body().onScroll!({ nativeEvent: { contentOffset: { y: 400 }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } }); });
    expect(body()).toMatchObject({ scrollEnabled: true, bounces: true, disableScrollViewPanResponder: false });
    panel.onTouchStartCapture!(event(100, 560, 2000));
    expect(panel.onTouchMoveCapture!(event(100, 520, 2030))).toBe(false);
  });

  it("scrolls natively in the side panel, which takes no pulls", async () => {
    screen.width = 1194;
    screen.height = 834;
    fake.box.blocks = [block("side-body", 1, { render: output })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "side-body"));
    expect(byTestId(renderer, "hover-preview-body")!.props).toMatchObject({ scrollEnabled: true, bounces: true, disableScrollViewPanResponder: false });
  });
});

/**
 * React Native's responder negotiation for one finger along one path of
 * views, root first, as ResponderEventPlugin runs it. A start asks capture
 * handlers root to leaf, then bubble handlers leaf to root. While a view
 * holds the touch, a move asks only the views above it (capture from the
 * root down to its parent, then bubble back up): views below the holder are
 * never asked. Handlers are read under both their responder and PanResponder
 * names, since the test PanResponder passes its config through.
 */
function negotiation(path: Array<Record<string, unknown>>) {
  type Fn = (...args: unknown[]) => unknown;
  const call = (node: Record<string, unknown>, name: string, ...args: unknown[]) => {
    const fn = (node[name] ?? node[name.replace("Responder", "PanResponder").replace("onResponder", "onPanResponder")]) as Fn | undefined;
    return fn?.(...args);
  };
  let holder: number | null = null;
  const transfer = (to: number, event: unknown) => {
    if (holder !== null && holder !== to) {
      if (call(path[holder]!, "onResponderTerminationRequest", event, {}) === false) {
        call(path[to]!, "onResponderReject", event, {});
        return;
      }
      call(path[holder]!, "onResponderTerminate", event, {});
    }
    holder = to;
    call(path[to]!, "onResponderGrant", event, {});
  };
  const ask = (kind: "Start" | "Move", last: number, event: unknown) => {
    for (let index = 0; index <= last; index++) {
      if (call(path[index]!, `on${kind}ShouldSetResponderCapture`, event, {})) return index;
    }
    for (let index = last; index >= 0; index--) {
      if (call(path[index]!, `on${kind}ShouldSetResponder`, event, {})) return index;
    }
    return null;
  };
  const capture = (kind: string, event: unknown) => {
    path.forEach((node) => call(node, `onTouch${kind}Capture`, event));
  };
  return {
    get holder() { return holder; },
    start(event: unknown) {
      holder = null;
      capture("Start", event);
      const to = ask("Start", path.length - 1, event);
      if (to !== null) transfer(to, event);
    },
    move(event: unknown) {
      capture("Move", event);
      const to = ask("Move", holder === null ? path.length - 1 : holder - 1, event);
      if (to !== null) transfer(to, event);
      if (holder !== null) call(path[holder]!, "onResponderMove", event, {});
    },
    end(event: unknown) {
      capture("End", event);
      if (holder !== null) call(path[holder]!, "onResponderRelease", event, {});
      holder = null;
    },
  };
}

describe("the pull under the Modal's own responder", () => {
  // The native details layer is a Modal, whose root takes every touch no view inside took.
  const modal = { onStartShouldSetResponder: () => true };
  const longLine = `const value = "${"long-content-".repeat(30)}";`;
  const surfaces = [
    { kind: "diff", render: () => createElement(DiffPreview, { text: `-${longLine}\n+${longLine} changed`, filename: "x.ts", tokens, style: {} }) },
    { kind: "file", render: () => createElement(PreviewLines, { text: longLine, lines: [longLine], tokens, style: {} }) },
    { kind: "terminal", render: () => createElement(ToolOutput, { text: longLine, tokens, style: {}, preview: true }) },
    { kind: "raw", render: () => createElement(PreviewLines, { text: longLine, lines: [longLine], tokens, style: {}, numbered: false }) },
    { kind: "code", render: () => createElement(MarkdownView, { text: `\`\`\`ts\n${longLine}\n\`\`\``, tokens, variant: "document" }) },
    { kind: "table", render: () => createElement(MarkdownView, { text: `| A | B |\n| --- | --- |\n| ${longLine} | ${longLine} |`, tokens, variant: "document" }) },
  ];

  describe.each(["ios", "android"])("%s horizontal content", (os) => {
    describe.each([
      { width: 390, height: 844, form: "drawer" },
      { width: 834, height: 1194, form: "floating" },
    ])("$form", ({ width, height, form }) => {
      it.each(surfaces.flatMap((surface) => [0, 120].map((offset) => ({ ...surface, offset }))))(
        "keeps $kind scrolling free of an ancestor JS responder at offset $offset",
        ({ kind, render: content, offset }) => {
          (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
          screen.width = width;
          screen.height = height;
          // Code and tables own their sideways scrollers even when the body wraps.
          updateEnhancerPreferences({ previewWrap: kind === "code" || kind === "table" });
          const id = `horizontal-${os}-${form}-${kind}-${offset}`;
          fake.box.blocks = [block(id, 1, { render: () => createElement(HoverPreviewBody, null, content()) })];
          const renderer = render(slot());
          open(id);
          layOut(renderer, `details-${form}`, 462);
          if (kind === "code") {
            act(() => renderer.root.find((node) => (node.type as unknown) === "Pressable"
              && node.props.accessibilityLabel === "Do not wrap lines").props.onPress());
          }
          const scroller = renderer.root.find((node) => typeof node.type === "string" && node.props.horizontal);
          expect(scroller.props.scrollEnabled).not.toBe(false);
          const body = byTestId(renderer, "details-body")!.props;
          const scroll = byTestId(renderer, "hover-preview-body")!.props;
          act(() => scroll.onScroll({ nativeEvent: { contentOffset: { y: offset }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } }));
          const touch = negotiation([modal, body, scroll, scroller.props, {}]);
          act(() => {
            touch.start(event(240, 600, 1000));
            // iOS Fabric's touchesShouldCancelInContentView refuses a scroll
            // while an ancestor view is the JS responder. The presented Modal
            // host is outside that native ancestor chain; details-body is not.
            expect(touch.holder).toBe(0);
            touch.move(event(180, 602, 1030));
            expect(touch.holder).toBe(0);
            // A diagonal continuation must not turn into a drawer pull.
            touch.move(event(160, 690, 1100));
            touch.end(event(160, 690, 1200));
          });
          expect(web.scrolls).toEqual([]);
          expect(fake.api.close).not.toHaveBeenCalled();
          expect(fake.api.setDetent).not.toHaveBeenCalled();
        },
      );
    });
  });
  const swipeDown = (touch: ReturnType<typeof negotiation>, x: number, y: number) => {
    act(() => {
      touch.start(event(x, y, 1000));
      [17, 43, 78, 122, 174, 218].forEach((dy, index) => touch.move(event(x, y + dy, 1030 + index * 30)));
      touch.end(event(x, y + 218, 1220));
    });
  };

  it.each(["ios", "android"])("on %s moves the drawer from a body at its top that never scrolled", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    fake.box.blocks = [block(`modal-${os}`, 1)];
    const renderer = render(slot());
    open(`modal-${os}`);
    layOut(renderer, "details-drawer", 462);
    const body = byTestId(renderer, "details-body")!.props as Record<string, unknown>;
    const touch = negotiation([modal, byTestId(renderer, "details-drawer")!.props, body, {}]);
    swipeDown(touch, 240, 600);
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });

  it("scrolls a body at its top up with the finger, under the Modal", () => {
    fake.box.blocks = [block("modal-up", 1)];
    const renderer = render(slot());
    open("modal-up");
    layOut(renderer, "details-drawer", 462);
    const scroll = byTestId(renderer, "hover-preview-body")!.props as Record<string, (...args: unknown[]) => unknown>;
    act(() => {
      scroll.onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } } });
      scroll.onContentSizeChange!(390, 900);
    });
    const touch = negotiation([modal, byTestId(renderer, "details-body")!.props, {}]);
    act(() => {
      touch.start(event(240, 600, 1000));
      touch.move(event(240, 580, 1030));
      touch.move(event(240, 480, 1100));
      touch.end(event(240, 480, 1400));
    });
    expect(web.scrolls).toEqual([20, 120]);
    expect(fake.api.close).not.toHaveBeenCalled();
  });

  it("leaves a body scrolled down to its own scroll, under the Modal", () => {
    fake.box.blocks = [block("modal-scrolled", 1)];
    const renderer = render(slot());
    open("modal-scrolled");
    layOut(renderer, "details-drawer", 462);
    act(() => seen.body!.scrolled(200));
    const touch = negotiation([modal, byTestId(renderer, "details-body")!.props, {}]);
    swipeDown(touch, 240, 600);
    expect(fake.api.close).not.toHaveBeenCalled();
  });

  it("keeps a line-number drag in the gutter that took the touch at its start", () => {
    vi.useFakeTimers();
    const gutterBlock = () => createElement(HoverPreviewBody, null, createElement(() => {
      const contentRef = useRef(null);
      const selection = useLineSelection({ enabled: true, lines: ["a", "b", "c"], tops: [0, 18, 36], bottom: 54, contentRef });
      return createElement("View", { ref: selection.gutterRef, testID: "gutter", ...selection.gutterProps });
    }));
    fake.box.blocks = [block("modal-gutter", 1, { render: gutterBlock })];
    const renderer = render(slot());
    open("modal-gutter");
    layOut(renderer, "details-drawer", 462);
    const gutter = byTestId(renderer, "gutter")!.props as Record<string, (...args: unknown[]) => unknown>;
    const touch = negotiation([modal, byTestId(renderer, "details-body")!.props, gutter]);
    act(() => { gutter.onTouchStart!(event(20, 420, 1000)); touch.start({ nativeEvent: { locationY: 20, pageX: 20, pageY: 420, timestamp: 1000 } }); });
    expect(touch.holder).toBe(2);
    act(() => { vi.advanceTimersByTime(400); });
    act(() => { touch.move(event(20, 470, 1500)); });
    expect(touch.holder).toBe(2);
    act(() => { touch.end(event(20, 470, 1600)); gutter.onTouchEnd!(event(20, 470, 1600)); });
    expect(fake.api.close).not.toHaveBeenCalled();
  });

  it("drags the drawer from the header's icon tile, where no button takes the touch", () => {
    fake.box.blocks = [block("modal-header", 1)];
    const renderer = render(slot());
    open("modal-header");
    layOut(renderer, "details-drawer", 462);
    act(() => seen.body!.scrolled(200));
    const touch = negotiation([modal, byTestId(renderer, "details-drawer")!.props, seen.shell!.headerHandlers!, {}]);
    swipeDown(touch, 40, 300);
    expect(fake.api.close).toHaveBeenCalledWith(AGENT);
  });
});

describe("iOS text after the slide in", () => {
  const mounts = { count: 0 };
  // What the body's text sees of the slide: whether it was sliding as it
  // mounted (measured in place, before the slide), and each rest after one.
  const seen = { slidingAtMount: [] as boolean[], rests: 0 };
  function Counted() {
    const redraw = useContext(ProseRedrawContext);
    React.useEffect(() => {
      mounts.count += 1;
      seen.slidingAtMount.push(redraw?.sliding() ?? false);
    }, []);
    React.useEffect(() => redraw?.onRedraw(() => { seen.rests += 1; }), [redraw]);
    return createElement("Text", null, "code");
  }
  const counted = () => createElement(HoverPreviewBody, null, createElement(Counted));

  it.each([
    { os: "ios", reduced: false, rests: 1 },
    { os: "ios", reduced: true, rests: 0 },
    { os: "android", reduced: false, rests: 0 },
  ])("on $os (reduced motion $reduced) keeps the content mounted and tells its text of $rests rest(s)", ({ os, reduced, rests }) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    motion.reduced = reduced;
    mounts.count = 0;
    seen.slidingAtMount = [];
    seen.rests = 0;
    // Ids no earlier test left open, which a handover would take over without a slide.
    const id = `slid-${os}-${reduced}`;
    fake.box.blocks = [block(id, 1, { render: counted }), block(`${id}-next`, 2, { render: counted })];
    const renderer = render(slot());
    open(id);
    expect(mounts.count).toBe(1);
    // The measure lands the slide, which the fake timing finishes at once.
    layOut(renderer, "details-drawer", 266);
    // Mounting the whole body again at rest showed every iOS text view blank
    // for a frame: the drawer flashed as it settled. Only text that came or
    // changed during the slide draws again (prose-text.test.ts).
    expect(mounts.count).toBe(1);
    expect(seen.slidingAtMount).toEqual([false]);
    expect(seen.rests).toBe(rests);
    // A step to another block is no entrance.
    act(() => fake.api.step(AGENT, 1));
    const after = { mounts: mounts.count, rests: seen.rests };
    layOut(renderer, "details-drawer", 266);
    expect(mounts.count).toBe(after.mounts);
    expect(seen.rests).toBe(after.rests);
  });
});


describe("a pinch in the phone drawer", () => {
  type Handlers = Record<string, (...args: unknown[]) => unknown>;
  const zooms: (number | { scale: number })[] = [];
  let zoomMounts = 0;
  function ZoomProbe() {
    const zoom = useContext(TextZoomContext);
    React.useEffect(() => { zoomMounts += 1; }, []);
    zooms.push(typeof zoom === "number" ? zoom : { scale: zoom.scale });
    return createElement("Text", { testID: "zoom-probe" }, String(useZoomedTokens(tokens).typography.content.size));
  }
  const zoomed = () => createElement(HoverPreviewBody, null, createElement(ZoomProbe));
  it.each([
    { os: "ios", width: 390, height: 844 },
    { os: "ios", width: 844, height: 390 },
    { os: "ios", width: 834, height: 1194 },
    { os: "ios", width: 1194, height: 834 },
    { os: "android", width: 390, height: 844 },
    { os: "android", width: 844, height: 390 },
    { os: "android", width: 826, height: 889 },
    { os: "android", width: 1194, height: 834 },
  ])("sizes panel prose and code relative to the timeline on $os at $width×$height", async ({ os, width, height }) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = width;
    screen.height = height;
    const prose = "Panel prose follows the timeline";
    fake.box.blocks = [block("relative-prose", 1, {
      render: () => createElement("View", null,
        createElement(MarkdownView, { text: prose, tokens, variant: "compact", size: 30 }),
        createElement(PreviewLines, { text: "command output", lines: ["command output"], tokens,
          style: { fontSize: tokens.typography.mono.size, lineHeight: tokens.typography.mono.lineHeight } })),
    })];
    const element = (size: number) => createElement(DetailsHostSlot, {
      agentId: AGENT, itemKey: "relative-size", compact: true,
      tokens: { ...tokens, typography: { ...tokens.typography, content: { size, lineHeight: Math.round(size * 1.5) } } },
    });
    const renderer = render(element(16));
    await act(async () => fake.api.open(AGENT, "relative-prose"));
    const shown = () => renderer.root.findAll((node) => typeof node.type === "string" && flat(node.props.style).fontSize !== undefined)
      .map((node) => flat(node.props.style).fontSize);
    const mono = tokens.typography.mono.size;
    expect(shown()).toEqual(expect.arrayContaining([16, mono]));
    act(() => renderer.update(element(24)));
    expect(shown()).toEqual(expect.arrayContaining([24, mono]));
    expect(shown()).not.toContain(16);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 150 }));
    expect(shown()).toEqual(expect.arrayContaining([36, Math.round(mono * 1.5)]));
    act(() => renderer.update(element(20)));
    expect(shown()).toContain(30);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 100 }));
    expect(shown()).toEqual(expect.arrayContaining([20, mono]));
  });
  const fingers = (...ys: number[]) => ({ nativeEvent: { pageX: 100, pageY: ys[0], timestamp: 0, touches: ys.map((pageY) => ({ pageX: 100, pageY })) } });
  /** A drawer whose body is 300 tall from 400 down, over 900 of content scrolled to `offset`. */
  function drawer(id: string, offset = 300) {
    fake.box.blocks = [block(id, 1, { render: zoomed })];
    const renderer = render(slot());
    open(id);
    layOut(renderer, "details-drawer", 462);
    const body = () => byTestId(renderer, "hover-preview-body")!.props as Record<string, unknown> & Handlers;
    const panel = () => byTestId(renderer, "details-body")!.props as Handlers;
    act(() => {
      body().onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } } });
      body().onContentSizeChange!(390, 900);
      body().onScroll!({ nativeEvent: { contentOffset: { y: offset }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } });
    });
    const shown = () => byTestId(renderer, "zoom-probe")!.props.children as string;
    return { renderer, body, panel, shown };
  }

  beforeEach(() => {
    zooms.length = 0;
    zoomMounts = 0;
  });

  it("updates the capsule during repeated long-text steps without remounting text or notifying global readers", () => {
    vi.useFakeTimers();
    const { renderer, body, shown } = drawer("step-long");
    act(() => {
      body().onContentSizeChange!(390, 9000);
      const panel = byTestId(renderer, "details-body")!.props;
      panel.onTouchStart(fingers(500, 600));
      panel.onTouchEnd(fingers());
    });
    const mounts = zoomMounts;
    const notified = vi.fn();
    const unsubscribe = subscribeEnhancerPreferences(notified);
    try {
      for (let index = 0; index < 7; index++) {
        act(() => byTestId(renderer, "details-zoom-increase")!.props.onPress());
        act(() => { vi.advanceTimersByTime(149); });
      }
      expect(shown()).toBe("16");
      expect(zoomMounts).toBe(mounts);
      expect(notified).not.toHaveBeenCalled();
      const words = byTestId(renderer, "details-zoom-badge")!.findAll((node) => typeof node.props.children === "string").map((node) => node.props.children);
      expect(words).toContain("Text size 170%");
      act(() => { vi.advanceTimersByTime(1); });
      expect(shown()).toBe("27");
      expect(zoomMounts).toBe(mounts + 1);
      expect(notified).toHaveBeenCalledTimes(1);
      act(() => byTestId(renderer, "details-zoom-reset")!.props.onPress());
      act(() => { vi.advanceTimersByTime(150); });
      const afterReset = notified.mock.calls.length;
      act(() => byTestId(renderer, "details-zoom-reset")!.props.onPress());
      act(() => { vi.advanceTimersByTime(150); });
      expect(notified).toHaveBeenCalledTimes(afterReset);
    } finally {
      unsubscribe();
    }
  });

  it("sets the text size live, keeps the line under the fingers, and saves it as they lift", () => {
    vi.useFakeTimers();
    const { renderer, body, panel, shown } = drawer("pinch");
    expect(body().scrollEnabled).toBe(true);
    act(() => { panel().onTouchStart!(fingers(500, 600)); });
    // Held still: the fingers moving apart do not scroll the body.
    expect(body().scrollEnabled).toBe(false);
    expect(byTestId(renderer, "details-zoom-badge")).not.toBeNull();
    // 100 apart to 150: the relative zoom grows by 1.5, from 16 to 24.
    act(() => { panel().onTouchMove!(fingers(475, 625)); });
    expect(shown()).toBe("24");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    // The midpoint, 150 into the body, was half way down the content: still there at 1350.
    act(() => { body().onContentSizeChange!(390, 1350); });
    expect(web.scrolls.at(-1)).toBe(525);
    act(() => { panel().onTouchEnd!(fingers(475)); });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(150);
    expect(shown()).toBe("24");
    expect(body().scrollEnabled).toBe(true);
    const words = byTestId(renderer, "details-zoom-badge")!.findAll((node) => typeof node.props.children === "string").map((node) => node.props.children);
    expect(words).toEqual(expect.arrayContaining(["Text size 150%", "Reset"]));
    act(() => { (byTestId(renderer, "details-zoom-reset")!.props.onPress as () => void)(); });
    act(() => { vi.advanceTimersByTime(150); });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    expect(shown()).toBe("16");
    expect(byTestId(renderer, "details-zoom-badge")).not.toBeNull();
    expect(byTestId(renderer, "details-zoom-reset")).not.toBeNull();
  });

  it("lays a long body out only as the fingers lift", () => {
    const { renderer, body, panel, shown } = drawer("pinch-long", 3000);
    act(() => {
      body().onContentSizeChange!(390, 9000);
      body().onScroll!({ nativeEvent: { contentOffset: { y: 3000 }, layoutMeasurement: { height: 300 }, contentSize: { height: 9000 } } });
    });
    act(() => {
      panel().onTouchStart!(fingers(500, 600));
      panel().onTouchMove!(fingers(475, 625));
    });
    // The badge counts; the text waits.
    const words = () => byTestId(renderer, "details-zoom-badge")!.findAll((node) => typeof node.props.children === "string").map((node) => node.props.children);
    expect(words()).toContain("Text size 150%");
    expect(shown()).toBe("16");
    act(() => { panel().onTouchEnd!(fingers(475)); });
    expect(shown()).toBe("24");
    // 3150 of 9000 under the midpoint: at 13500 that is 4725, 150 into the body.
    act(() => { body().onContentSizeChange!(390, 13500); });
    expect(web.scrolls.at(-1)).toBe(4575);
  });

  it("keeps the saved size within 60% and 190%", () => {
    const { panel, shown } = drawer("pinch-far");
    act(() => {
      panel().onTouchStart!(fingers(500, 600));
      panel().onTouchMove!(fingers(300, 800));
      panel().onTouchEnd!(fingers());
    });
    expect(shown()).toBe("30");
    act(() => {
      panel().onTouchStart!(fingers(500, 600));
      panel().onTouchMove!(fingers(545, 555));
      panel().onTouchEnd!(fingers());
    });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(60);
    expect(shown()).toBe(String(Math.round(16 * 0.6)));
  });

  it("lets go of the drawer's pull once a second finger comes down", () => {
    const { renderer, panel } = drawer("pinch-pull", 0);
    act(() => {
      panel().onTouchStartCapture!(event(100, 560, 1000));
      expect(panel().onTouchMoveCapture!(event(100, 577, 1030))).toBe(true);
      panel().onTouchMoveCapture!(event(100, 700, 1100), {});
    });
    const frame = () => value((flat(byTestId(renderer, "details-drawer-frame")!.props.style).transform as { translateY: unknown }[])[0]!.translateY);
    expect(frame()).toBeGreaterThan(0);
    act(() => {
      panel().onTouchStart!(fingers(700, 760));
      panel().onTouchMoveCapture!({ nativeEvent: { ...fingers(700, 760).nativeEvent, timestamp: 1150 } }, {});
    });
    // Back at rest, and the rest of the touch moves nothing.
    expect(frame()).toBe(0);
    act(() => {
      panel().onTouchMoveCapture!(event(100, 820, 1200), {});
      panel().onTouchEndCapture!(event(100, 820, 1230), { vx: 0, vy: 0 });
    });
    expect(frame()).toBe(0);
    expect(fake.api.close).not.toHaveBeenCalled();
  });

  it("draws the saved size in the drawer and scales web details", async () => {
    updateEnhancerPreferences({ detailsZoomPercent: 140 });
    const { panel, shown } = drawer("pinch-saved");
    expect(shown()).toBe("22");
    expect(panel().onTouchStart).toBeDefined();
    act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
    webDesktop();
    fake.box.blocks = [block("pinch-side", 1, { render: zoomed })];
    const side = render(slot());
    open("pinch-side");
    await act(async () => {});
    expect(zooms.at(-1)).toEqual({ scale: 1.4 });
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 100 }));
    expect(zooms.at(-1)).toEqual({ scale: 1 });
    expect(byTestId(side, "details-body")!.props.onTouchStart).toBeUndefined();
  });

  it("applies desktop toolbar changes and keeps the size when changing blocks", async () => {
    webDesktop();
    const renderBlock = () => createElement(React.Fragment, null,
      createElement(HoverPreviewHeader, { tokens, icon: "FileText" }), zoomed());
    fake.box.blocks = [block("zoom-a", 1, { render: renderBlock }), block("zoom-b", 2, { render: renderBlock })];
    const renderer = render(slot());
    open("zoom-a");
    await act(async () => {});
    const button = (label: string) => renderer.root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === label);
    act(() => button("Increase text size").props.onPress());
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(110);
    expect(zooms.at(-1)).toEqual({ scale: 1.1 });
    act(() => fake.api.open(AGENT, "zoom-b"));
    expect(zooms.at(-1)).toEqual({ scale: 1.1 });
    act(() => button("Decrease text size").props.onPress());
    expect(zooms.at(-1)).toEqual({ scale: 1 });
    act(() => button("Increase text size").props.onPress());
    act(() => button("Reset zoom").props.onPress());
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    expect(zooms.at(-1)).toEqual({ scale: 1 });
  });

  it("leaves a rendered page's pinch to its frame in the phone drawer", () => {
    fake.box.blocks = [block("page-pinch", 1, {
      render: () => createElement(HoverPreviewBody, { fillContent: true, children: createElement("View") }),
    })];
    const renderer = render(slot());
    open("page-pinch");
    expect(byTestId(renderer, "details-body")!.props.onTouchStart).toBeUndefined();
    expect(byTestId(renderer, "details-body")!.props.onTouchMove).toBeUndefined();
  });

  it("directs desktop zoom keys to a rendered page while it owns the controls", async () => {
    const keys = webDesktop();
    fake.box.blocks = [block("page-keys", 1)];
    render(slot());
    open("page-keys");
    await act(async () => {});
    const page = seen.shell!.zoomControls!.attach({});
    const step = vi.fn();
    const reset = vi.fn();
    page.update({ size: 100, canDecrease: true, canIncrease: true, step, reset, showBadge: vi.fn() });
    keys.press("+");
    expect(step).toHaveBeenCalledWith(1);
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    keys.press("0");
    expect(reset).toHaveBeenCalledOnce();
    page.detach();
    keys.press("+");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(110);
  });

  it("changes and resets desktop text size from the keyboard within its bounds", async () => {
    const keys = webDesktop();
    fake.box.blocks = [block("keyboard-zoom", 1, { render: zoomed })];
    render(slot());
    open("keyboard-zoom");
    await act(async () => {});
    keys.press("+");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(110);
    expect(zooms.at(-1)).toEqual({ scale: 1.1 });
    keys.press("-");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 190 }));
    keys.press("+");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(190);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 60 }));
    keys.press("-");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(60);
    keys.press("0");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    expect(zooms.at(-1)).toEqual({ scale: 1 });
  });

  it.each([
    { os: "ios", width: 1194, height: 834, form: "side", hover: false },
    { os: "ios", width: 834, height: 1194, form: "floating", hover: false },
    { os: "ios", width: 1194, height: 834, form: "side", hover: true },
    { os: "android", width: 1194, height: 834, form: "side", hover: false },
    { os: "android", width: 834, height: 1194, form: "floating", hover: false },
  ])("supports saved zoom, pinch and badge controls in $os $form (hover $hover)", async ({ os, width, height, form, hover }) => {
    vi.useFakeTimers();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = width;
    screen.height = height;
    caps.hover = hover;
    updateEnhancerPreferences({ detailsZoomPercent: 140 });
    const id = `tablet-pinch-${os}-${form}-${hover}`;
    fake.box.blocks = [block(id, 1, { render: zoomed })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, id));
    expect(byTestId(renderer, `details-${form}`)).not.toBeNull();
    const shown = () => byTestId(renderer, "zoom-probe")!.props.children;
    const body = () => byTestId(renderer, "hover-preview-body")!.props;
    const panel = () => byTestId(renderer, "details-body")!.props;
    const press = (control: string) => {
      act(() => byTestId(renderer, `details-zoom-${control}`)!.props.onPress());
      act(() => { vi.advanceTimersByTime(150); });
    };
    expect(shown()).toBe("22");
    act(() => {
      body().onContentSizeChange(420, 900);
      body().onScroll({ nativeEvent: { contentOffset: { y: 100 }, layoutMeasurement: { height: 300 }, contentSize: { height: 900 } } });
      panel().onTouchStart(fingers(500, 600));
    });
    expect(body().scrollEnabled).toBe(false);
    expect(byTestId(renderer, "details-zoom-badge")).not.toBeNull();
    act(() => panel().onTouchMove(fingers(490, 610)));
    expect(shown()).toBe("27");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(140);
    act(() => panel().onTouchEnd(fingers()));
    expect(body().scrollEnabled).toBe(true);
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(170);
    press("increase");
    expect(shown()).toBe("29");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(180);
    press("decrease");
    expect(shown()).toBe("27");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(170);
    press("reset");
    expect(shown()).toBe("16");
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    expect(byTestId(renderer, "details-zoom-badge")).not.toBeNull();
    press("reset");
    expect(byTestId(renderer, "details-zoom-reset")).not.toBeNull();
  });

  it.each(["ios", "android"])("offers phone text size steps in the %s drawer toolbar, folding them where the copies need room", async (os) => {
    vi.useFakeTimers();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    screen.width = 390;
    screen.height = 844;
    updateEnhancerPreferences({ detailsZoomPercent: 90 });
    const renderBlock = () => createElement(React.Fragment, null,
      createElement(HoverPreviewHeader, { tokens, icon: "FileText" }), zoomed());
    fake.box.blocks = [block("phone-toolbar-zoom", 1, { render: renderBlock })];
    const renderer = render(slot());
    open("phone-toolbar-zoom");
    await act(async () => {});
    expect(byTestId(renderer, "details-drawer")).not.toBeNull();
    const button = (label: string) => renderer.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityLabel === label)[0];
    const startLabels = () => byTestId(renderer, "details-toolbar-zoom")!.findAll((node) => typeof node.type === "string"
      && typeof node.props.accessibilityLabel === "string").map((node) => node.props.accessibilityLabel);
    const size = () => byTestId(renderer, "details-toolbar-zoom")!.findAll((node) => typeof node.props.children === "string" && node.props.children.endsWith("%"))[0]!.props.children;
    expect(startLabels()).toEqual(["Decrease text size", "Reset zoom", "Increase text size"]);
    expect(size()).toBe("90%");
    act(() => button("Increase text size")!.props.onPress());
    // The toolbar counts the step at once and saves it once the presses pause; the badge stays down.
    expect(size()).toBe("100%");
    expect(byTestId(renderer, "details-zoom-badge")).toBeNull();
    act(() => { vi.advanceTimersByTime(150); });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    expect(byTestId(renderer, "zoom-probe")!.props.children).toBe("16");
    act(() => button("Increase text size")!.props.onPress());
    act(() => { vi.advanceTimersByTime(150); });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(110);
    act(() => button("Reset zoom")!.props.onPress());
    act(() => { vi.advanceTimersByTime(150); });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 60 }));
    expect(button("Decrease text size")!.props.accessibilityState?.disabled ?? button("Decrease text size")!.props.disabled).toBe(true);
    act(() => updateEnhancerPreferences({ detailsZoomPercent: 90 }));

    // A toolbar too narrow for − / size / + and one more button keeps one text size button.
    const layout = (id: string, width: number) => act(() => byTestId(renderer, id)!.props.onLayout({ nativeEvent: { layout: { width, height: 44 } } }));
    // Line wrap, then the three controls (including a 48-wide percentage); the copies need at least one 36 button after them; drawer buttons abut.
    layout("details-toolbar-start", 36 + 2 * 36 + 48);
    layout("details-toolbar-zoom", 2 * 36 + 48);
    // The drawer's insets are 7: its icons, not their buttons, sit on the sheet's content line.
    layout("details-toolbar", 2 * 7 + 36 + 2 * 36 + 48 + 8 + 36);
    expect(startLabels()).toEqual(["Decrease text size", "Reset zoom", "Increase text size"]);
    layout("details-toolbar", 2 * 7 + 36 + 2 * 36 + 48 + 8 + 35);
    expect(startLabels()).toEqual(["Text size"]);
    // Folded, the measured group is narrower; the choice does not flip back.
    layout("details-toolbar-zoom", 36);
    layout("details-toolbar-start", 36 + 36);
    expect(startLabels()).toEqual(["Text size"]);
    act(() => button("Text size")!.props.onPress());
    expect(byTestId(renderer, "details-zoom-badge")).not.toBeNull();
    act(() => byTestId(renderer, "details-zoom-increase")!.props.onPress());
    act(() => { vi.advanceTimersByTime(150); });
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
  });

  it("keeps tablet zoom across a side-to-floating layout change", async () => {
    vi.useFakeTimers();
    screen.width = 1194;
    screen.height = 834;
    fake.box.blocks = [block("tablet-rotate", 1, { render: zoomed })];
    const renderer = render(slot());
    await act(async () => fake.api.open(AGENT, "tablet-rotate"));
    expect(byTestId(renderer, "details-side")).not.toBeNull();
    act(() => {
      byTestId(renderer, "details-body")!.props.onTouchStart(fingers(500, 600));
      byTestId(renderer, "details-body")!.props.onTouchEnd(fingers());
    });
    act(() => byTestId(renderer, "details-zoom-increase")!.props.onPress());
    screen.width = 834;
    screen.height = 1194;
    act(() => renderer.update(slot()));
    act(() => { vi.advanceTimersByTime(150); });
    expect(byTestId(renderer, "details-floating")).not.toBeNull();
    expect(byTestId(renderer, "zoom-probe")!.props.children).toBe("18");
    expect(byTestId(renderer, "details-body")!.props.onTouchStart).toBeDefined();
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(110);
  });
});
