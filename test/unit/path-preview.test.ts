import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", async () => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
  return import("./helpers/rn-mock");
});
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async () => {}), show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: rn.View,
    copyText: clipboard.copyText,
    useToast: () => ({ show: clipboard.show, error: clipboard.error }),
  };
});
const homeState = vi.hoisted(() => ({ host: {}, home: "/home/alice" }));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  usePaseo: () => homeState.host,
  useRpc: () => async () => ({ home: homeState.home }),
}));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  noteHover() {},
  useInputCapabilities: () => ({ hover: true, touch: false, compact: false, native: false }),
}));
const pointer = vi.hoisted(() => ({ enter: null as null | (() => void), rowEnter: null as null | (() => void) }));
vi.mock("../../client/web", () => ({
  bindRowHover: (node: unknown, enter: () => void) => {
    if (node) pointer.rowEnter = enter;
    return () => {};
  },
  bindPreviewMaximize: () => () => {},
  dropSelectionIn: () => {},
  bindPreviewPointer: (_node: unknown, enter: () => void) => {
    pointer.enter = enter;
    return () => {};
  },
  openPreviewLayer: () => () => {},
  pinTooltipLayer: () => () => {},
}));
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { PathContext, PathText } from "../../client/ui/path-text";
import { PREVIEW_OPEN_MS } from "../../client/ui/hover-preview";
import { resetEnhancerPreferences } from "../../client/preferences";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetEnhancerPreferences();
  pointer.enter = null;
  pointer.rowEnter = null;
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
});
afterEach(() => {
  vi.useRealTimers();
});

describe("path action accessibility", () => {
  it("announces opening or revealing when the path is clickable", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(PathText, { path: "/tmp/project/a.ts", tokens, onReveal() {} })); });
    const path = renderer.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "/tmp/project/a.ts");
    expect(path.props.accessibilityHint).toBe("Opens or reveals the path");
    act(() => renderer.unmount());
  });
});

describe("home path display", () => {
  it("shows the shortened path while opening and copying the absolute path", async () => {
    const reveal = vi.fn();
    const path = "/home/alice/project/a.ts";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(PathContext.Provider,
      { value: { roots: [], mode: "absolute", home: "/home/alice", reveal } },
      React.createElement(PathText, { path, tokens }))); });
    expect(JSON.stringify(renderer.toJSON())).toContain("~/project/a.ts");
    const button = renderer.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === path);
    act(() => button.props.onPress());
    expect(reveal).toHaveBeenCalledWith(path);
    act(() => pointer.rowEnter?.());
    const copy = button.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Copy path");
    await act(async () => copy.props.onPress());
    expect(clipboard.copyText).toHaveBeenCalledWith(path);
    act(() => renderer.unmount());
  });
  it("shortens the daemon home directory even outside PathContext.Provider", async () => {
    const path = "/home/alice/project/a.ts";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(PathText, { path, tokens }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const label = renderer.root.find((node) => (node.type as unknown) === "Text");
    expect(label.children.join("")).toBe("~/project/a.ts");
    const button = renderer.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === path);
    expect(button).toBeTruthy();
    act(() => renderer.unmount());
  });
});

describe("path name emphasis", () => {
  it("bolds only the final segment while keeping the original path action", () => {
    const reveal = vi.fn();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(PathText, {
      path: "/tmp/project/.worktrees/work-details-dismiss", tokens, boldName: true, onReveal: reveal,
    })); });
    const button = renderer.root.find((node) => (node.type as unknown) === "Pressable" &&
      node.props.accessibilityLabel === "/tmp/project/.worktrees/work-details-dismiss");
    const bold = button.find((node) => (node.type as unknown) === "Text" && node.props.style?.fontWeight === "700");
    expect(bold.children).toEqual(["work-details-dismiss"]);
    expect(JSON.stringify(renderer.toJSON())).toContain("/tmp/project/.worktrees/");
    act(() => button.props.onPress());
    expect(reveal).toHaveBeenCalledWith("/tmp/project/.worktrees/work-details-dismiss");
    act(() => renderer.unmount());
  });
});

describe("a path's desktop preview", () => {
  it("can disable the hover panel while keeping the path action and copy affordance", () => {
    const path = "/tmp/project/a.ts";
    const onOpen = vi.fn(() => true);
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(
      React.createElement(PathText, { path, tokens, onOpen, hoverPreview: false }),
      { createNodeMock: () => ({}) },
    ); });
    try {
      act(() => { pointer.rowEnter?.(); pointer.enter?.(); vi.advanceTimersByTime(PREVIEW_OPEN_MS); });
      expect(renderer.root.findAllByProps({ testID: "hover-preview" })).toHaveLength(0);
      const link = renderer.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === path);
      const copy = link.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Copy path");
      expect(copy.props.disabled).toBe(false);
      act(() => link.props.onPress());
      expect(onOpen).toHaveBeenCalledWith(path, undefined);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("has the preview toolbar: copy the path, and maximize", async () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(PathText, { path: "/tmp/project/a.ts", tokens })); });
    act(() => pointer.enter?.());
    act(() => { vi.advanceTimersByTime(PREVIEW_OPEN_MS); });
    const panel = renderer.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "hover-preview");
    const button = (label: string) => panel.findAll((node) =>
      (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
    expect(panel.findAllByProps({ testID: "hover-preview-header" }).length).toBeGreaterThan(0);
    expect(button("Maximize preview")).toHaveLength(1);

    await act(async () => button("Copy path")[0]!.props.onPress());
    expect(clipboard.copyText).toHaveBeenCalledWith("/tmp/project/a.ts");

    act(() => button("Maximize preview")[0]!.props.onPress());
    expect(button("Close preview")).toHaveLength(1);
    act(() => renderer.unmount());
  });
});

describe("a path's hover copy icon", () => {
  it("stays pressable with the pointer on it: the hover is the path's whole DOM region", async () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => {
      renderer = TestRenderer.create(React.createElement(PathText, { path: "/tmp/project/a.ts", tokens }), { createNodeMock: () => ({}) });
    });
    const path = renderer.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "/tmp/project/a.ts");
    // RNW ends a Pressable's hover as the pointer moves onto a nested one, so
    // the path takes no hover callbacks of its own on web.
    expect(path.props.onHoverIn).toBeUndefined();
    expect(path.props.onHoverOut).toBeUndefined();
    const icon = () => path.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Copy path");
    expect(icon().props.disabled).toBe(true);
    act(() => pointer.rowEnter?.());
    expect(icon().props.disabled).toBe(false);
    await act(async () => icon().props.onPress());
    expect(clipboard.copyText).toHaveBeenCalledWith("/tmp/project/a.ts");
    act(() => renderer.unmount());
  });
});
