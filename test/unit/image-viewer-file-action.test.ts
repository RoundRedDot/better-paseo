import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import "./helpers/quiet-renderer";

// The viewer's file button does what it says. On a pointer device it opens the
// file in its default app (`file.reveal`, on the daemon's machine); on a
// touch-first device that would open it on the desktop, so the button copies
// the absolute path instead, and is drawn and labelled as a copy.

vi.mock("react-native", async () => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
  return import("./helpers/rn-mock");
});
const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: rn.View,
    ScrollView: rn.ScrollView,
    TextInput: rn.TextInput,
    copyText: clipboard.copyText,
    useToast: () => ({ show: clipboard.show, error: clipboard.error }),
  };
});
const hostRpcState = vi.hoisted(() => ({ supported: true }));
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null),
  useHostRpc: () => hostRpcState.supported ? () => Promise.resolve(null) : undefined,
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));
const device = vi.hoisted(() => ({ touchFirst: false }));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  noteHover() {},
  useInputCapabilities: () => ({
    hover: !device.touchFirst,
    touch: device.touchFirst,
    compact: false,
    native: false,
  }),
}));
const rowHovers = vi.hoisted(() => [] as Array<{ enter(): void; leave(): void }>);
const imageRead = vi.hoisted(() => vi.fn());
const imageSizes = vi.hoisted(() => new Map<string, { width: number; height: number }>());
vi.mock("../../client/web", () => ({
  bindRowHover: (_node: unknown, enter: () => void, leave: () => void) => {
    const entry = { enter, leave };
    rowHovers.push(entry);
    return () => {
      const index = rowHovers.indexOf(entry);
      if (index >= 0) rowHovers.splice(index, 1);
    };
  },
  bindPreviewMaximize: () => () => {},
  dropSelectionIn: () => {},
  bindPreviewPointer: () => () => {},
  openPreviewLayer: () => () => {},
  pinTooltipLayer: () => () => {},
  watchNextPointerMove: () => () => {},
}));
vi.mock("../../client/image-file", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/image-file")>();
  return {
    ...actual,
    useImageFile: (path?: string, cwd?: string | null) => {
      if (!path) return null;
      const pending = imageRead(path, cwd);
      if (pending) return pending;
      const size = imageSizes.get(path) ?? { width: 40, height: 30 };
      return {
        dataUri: `data:image/png;base64,${path.endsWith("/a.png") ? "AAAA" : "BBBB"}`,
        width: size.width, height: size.height, bytes: 1024, error: null,
      };
    },
  };
});
import { Image, StyleSheet } from "react-native";
import { LocalImage, ThumbnailPixelScale } from "../../client/components/markdown/render/local-image";
import { buildThemeTokens, radiusV2, space } from "../../client/components/theme-tokens";
import { PathContext } from "../../client/ui/path-text";
import { ImageViewer } from "../../client/components/image-viewer";
import { ImagePreview } from "../../client/components/image-preview";
import { ToolCallout } from "../../client/components/tool-callouts";
import { classifyTool } from "../../client/tools/classify";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { FLOAT, floatHover, floatShadow } from "../../client/ui/tokens/float";
import { edgeTone, floatEdge } from "../../client/ui/edge";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});
const PATH = "/tmp/shots/a.png";
const file = { dataUri: "data:image/png;base64,AAAA", width: 40, height: 30, bytes: 1024, error: null };

beforeEach(() => {
  vi.clearAllMocks();
  rowHovers.length = 0;
  imageSizes.clear();
  resetEnhancerPreferences();
  device.touchFirst = false;
  hostRpcState.supported = true;
});

function render(element: React.ReactElement, options?: Parameters<typeof TestRenderer.create>[1]) {
  let renderer!: ReturnType<typeof TestRenderer.create>;
  act(() => {
    renderer = TestRenderer.create(element, options);
  });
  return renderer;
}

/** The viewer's toolbar buttons, by their accessibility labels. */
function viewerButtons(renderer: ReturnType<typeof TestRenderer.create>): string[] {
  const modal = renderer.root.find((node) => (node.type as unknown) === "Modal");
  return modal
    .findAll((node) => (node.type as unknown) === "Pressable" && typeof node.props.accessibilityLabel === "string")
    .map((node) => node.props.accessibilityLabel as string);
}

function viewerButton(renderer: ReturnType<typeof TestRenderer.create>, label: string): ReactTestInstance {
  const modal = renderer.root.find((node) => (node.type as unknown) === "Modal");
  return modal.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
}

/** The icon names drawn inside a node (the host `Icon` is a View with `name`). */
function iconsIn(node: ReactTestInstance): string[] {
  return node
    .findAll((child) => typeof child.type === "string" && typeof child.props.name === "string")
    .map((child) => child.props.name as string);
}

async function press(node: ReactTestInstance) {
  await act(async () => {
    node.props.onPress();
  });
}

function openViewer(renderer: ReturnType<typeof TestRenderer.create>) {
  const thumbnail = renderer.root.find((node) =>
    (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Open the image full screen");
  act(() => thumbnail.props.onPress());
}

describe("the image viewer's file button", () => {
  it("opens the file in its default app on a hover device", async () => {
    const onReveal = vi.fn();
    const renderer = render(React.createElement(ImageViewer, {
      open: true, onClose() {}, uri: file.dataUri, width: 40, height: 30, label: PATH, path: PATH, tokens, onReveal,
    }));
    expect(viewerButtons(renderer)).toContain("Open file");
    expect(viewerButtons(renderer)).not.toContain("Copy path");
    const button = viewerButton(renderer, "Open file");
    expect(iconsIn(button)).toEqual(["ExternalLink"]);
    await press(button);
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(clipboard.copyText).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it("copies the absolute path on a touch-first device, and says so", async () => {
    device.touchFirst = true;
    const onReveal = vi.fn();
    const renderer = render(React.createElement(ImageViewer, {
      open: true, onClose() {}, uri: file.dataUri, width: 40, height: 30, label: PATH, path: PATH, tokens, onReveal,
    }));
    expect(viewerButtons(renderer)).toContain("Copy path");
    expect(viewerButtons(renderer)).not.toContain("Open file");
    expect(iconsIn(viewerButton(renderer, "Copy path"))).toEqual(["Copy"]);
    await press(viewerButton(renderer, "Copy path"));
    expect(clipboard.copyText).toHaveBeenCalledWith(PATH);
    expect(clipboard.show).toHaveBeenCalledWith("Copied path");
    expect(onReveal).not.toHaveBeenCalled();
    // The button confirms in place too: the toast may sit under the modal.
    expect(iconsIn(viewerButton(renderer, "Copied"))).toEqual(["Check"]);
    act(() => renderer.unmount());
  });

  it("says the copy in the settings page's language", async () => {
    device.touchFirst = true;
    updateEnhancerPreferences({ language: "zh" });
    const renderer = render(React.createElement(ImageViewer, {
      open: true, onClose() {}, uri: file.dataUri, width: 40, height: 30, label: PATH, path: PATH, tokens,
    }));
    // The button is spoken in Chinese too (image-viewer-labels.test.ts).
    await press(viewerButton(renderer, "复制路径"));
    expect(clipboard.show).toHaveBeenCalledWith("已复制路径");
    act(() => renderer.unmount());
  });

  it("shows no file button without a path on touch or a reveal on hover", () => {
    const renderer = render(React.createElement(ImageViewer, {
      open: true, onClose() {}, uri: file.dataUri, width: 40, height: 30, label: PATH, tokens,
    }));
    expect(viewerButtons(renderer)).toEqual(["Zoom in", "Zoom out", "Reset zoom", "Close the image"]);
    act(() => renderer.unmount());
  });
});

describe("an image's viewer from the timeline", () => {
  // A reply's local image hands the preview a bare `file.reveal`; on touch it
  // must not open the file on the desktop.
  it.each([
    [false, "Open file", "ExternalLink"],
    [true, "Copy path", "Copy"],
  ] as const)("in a reply (touch-first %s) draws %s", async (touchFirst, label, icon) => {
    device.touchFirst = touchFirst;
    const onReveal = vi.fn();
    const renderer = render(React.createElement(ImagePreview, { path: PATH, file, tokens, onReveal, bleed: true }));
    openViewer(renderer);
    const button = viewerButton(renderer, label);
    expect(iconsIn(button)).toEqual([icon]);
    await press(button);
    expect(onReveal).toHaveBeenCalledTimes(touchFirst ? 0 : 1);
    expect(clipboard.copyText).toHaveBeenCalledTimes(touchFirst ? 1 : 0);
    if (touchFirst) expect(clipboard.copyText).toHaveBeenCalledWith(PATH);
    act(() => renderer.unmount());
  });

  it.each([
    [false, "Open file", "ExternalLink"],
    [true, "Copy path", "Copy"],
  ] as const)("in an image read (touch-first %s) draws %s", async (touchFirst, label, icon) => {
    device.touchFirst = touchFirst;
    const onRevealPath = vi.fn();
    const data = classifyTool({ name: "Read", status: "completed", detail: { type: "read", filePath: PATH, content: "" } });
    const renderer = render(React.createElement(ToolCallout, {
      data, tokens, imageFile: file, defaultExpanded: true, onRevealPath,
    }));
    openViewer(renderer);
    const button = viewerButton(renderer, label);
    expect(iconsIn(button)).toEqual([icon]);
    await press(button);
    if (touchFirst) {
      expect(onRevealPath).not.toHaveBeenCalled();
      expect(clipboard.copyText).toHaveBeenCalledWith(PATH);
      expect(clipboard.show).toHaveBeenCalledWith("Copied path");
    } else {
      expect(onRevealPath).toHaveBeenCalledWith(PATH);
      expect(clipboard.copyText).not.toHaveBeenCalled();
    }
    act(() => renderer.unmount());
  });
});

describe("a timeline reply gallery", () => {
  it.each([
    ["/home/alice/shots/a.png", "~/shots/a.png"],
    ["/home/alice-other/shots/a.png", "/home/alice-other/shots/a.png"],
  ])("formats the import prompt for %s using the daemon home", async (importPath, label) => {
    const importImage = vi.fn().mockResolvedValue(undefined);
    imageRead.mockReturnValueOnce({ ...file, dataUri: null, importPath, importImage });
    const renderer = render(React.createElement(PathContext.Provider, {
      value: { home: "/home/alice", roots: [], mode: "relative" },
    }, React.createElement(LocalImage, { path: "../shots/a.png", context: { tokens } })));
    try {
      expect(renderer.root.findByProps({ selectable: true }).props.children).toBe(label);
      await press(renderer.root.findByProps({ testID: "import-reply-image" }));
      expect(importImage).toHaveBeenCalledOnce();
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("reads the thumbnail and the next image from the task directory", async () => {
    const cwd = "/workspace/task";
    const first = "../shots/a.png";
    const next = "../shots/b.png";
    const renderer = render(React.createElement(PathContext.Provider, {
      value: { cwd, roots: [], mode: "relative" },
    }, React.createElement(LocalImage, { path: first, context: { tokens, imagePaths: [first, next] } })));
    try {
      expect(imageRead).toHaveBeenCalledWith(first, cwd);
      openViewer(renderer);
      await press(viewerButton(renderer, "Next image"));
      expect(imageRead).toHaveBeenCalledWith(next, cwd);
      expect(renderer.root.findByType(ImageViewer).props.path).toBe("/workspace/shots/b.png");
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("starts at the pressed image, moves by button and arrow, and uses the active path", async () => {
    device.touchFirst = true;
    const earlier = "/tmp/shots/earlier.png";
    const later = "/tmp/shots/later.png";
    const keydown = new Set<EventListener>();
    const ownerDocument = {
      addEventListener: (type: string, listener: EventListener) => { if (type === "keydown") keydown.add(listener); },
      removeEventListener: (type: string, listener: EventListener) => { if (type === "keydown") keydown.delete(listener); },
    };
    const renderer = render(React.createElement(LocalImage, {
      path: PATH,
      context: { tokens, imagePaths: [earlier, PATH, later] },
    }), { createNodeMock: () => ({ ownerDocument }) });
    expect(renderer.root.findAll((node) => node.type === "Text" as never)).toHaveLength(0);
    openViewer(renderer);
    const viewer = renderer.root.findByType(ImageViewer);
    expect(viewer.props.path).toBe(PATH);
    await press(viewerButton(renderer, "Copy path"));
    expect(clipboard.copyText).toHaveBeenLastCalledWith(PATH);
    await press(viewerButton(renderer, "Next image"));
    expect(viewer.props.path).toBe(later);
    expect(viewer.props.uri).toBe("data:image/png;base64,BBBB");
    expect(viewerButton(renderer, "Next image").props.disabled).toBe(true);
    await press(viewerButton(renderer, "Copy path"));
    expect(clipboard.copyText).toHaveBeenLastCalledWith(later);

    const event = { key: "ArrowLeft", preventDefault: vi.fn(), stopPropagation: vi.fn() };
    await act(async () => {
      for (const listener of keydown) listener(event as unknown as Event);
    });
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(viewer.props.path).toBe(PATH);
    await press(viewerButton(renderer, "Previous image"));
    expect(viewer.props.path).toBe(earlier);
    expect(viewerButton(renderer, "Previous image").props.disabled).toBe(true);
    await press(viewerButton(renderer, "Close the image"));
    expect(keydown.size).toBe(0);
    act(() => renderer.unmount());
  });

  it.each([1, 2])("caps the sidebar thumbnail at one display pixel per source pixel at %sx", (scale) => {
    const element = React.createElement(LocalImage, { path: PATH, context: { tokens, imagePaths: [PATH] } });
    const renderer = render(React.createElement(ThumbnailPixelScale.Provider, { value: scale }, element));
    const wrapper = renderer.root.find((node) => node.props.testID === "timeline-image-wrapper");
    expect(StyleSheet.flatten(wrapper.props.style)).toMatchObject({
      width: "100%", maxWidth: file.width / scale, maxHeight: file.height / scale,
    });
    openViewer(renderer);
    expect(renderer.root.findByType(ImageViewer).props).toMatchObject({ width: file.width, height: file.height });
    act(() => renderer.unmount());
  });

  it("caps a sidebar image using its decoded size when its header has no dimensions", () => {
    const path = "/tmp/shots/no-size.webp";
    imageRead.mockImplementation((requested) => requested === path ? { ...file, width: null, height: null } : undefined);
    const getSize = vi.fn((_uri, success) => success(600, 240));
    Object.assign(Image, { getSize });
    try {
      const element = React.createElement(LocalImage, { path, context: { tokens, imagePaths: [path] } });
      const renderer = render(React.createElement(ThumbnailPixelScale.Provider, { value: 2 }, element));
      const wrapper = renderer.root.find((node) => node.props.testID === "timeline-image-wrapper");
      expect(StyleSheet.flatten(wrapper.props.style)).toMatchObject({ maxWidth: 300, maxHeight: 120 });
      expect(getSize).toHaveBeenCalledOnce();
      act(() => renderer.unmount());
    } finally {
      Reflect.deleteProperty(Image, "getSize");
      imageRead.mockReset();
    }
  });

  it("omits navigation for one image", () => {
    const renderer = render(React.createElement(LocalImage, {
      path: PATH,
      context: { tokens, imagePaths: [PATH] },
    }));
    openViewer(renderer);
    expect(viewerButtons(renderer)).not.toContain("Previous image");
    expect(viewerButtons(renderer)).not.toContain("Next image");
    act(() => renderer.unmount());
  });

  it("draws a reply's image bare with the hover expand button, not as a titled card", () => {
    const shot = "/tmp/shots/reply.png";
    imageSizes.set(shot, { width: 400, height: 240 });
    // Inside a reply the render context carries the reply gutter.
    const context = { tokens, imagePaths: [shot], replyGutter: space.lg };
    const renderer = render(React.createElement(LocalImage, { path: shot, context }));
    const texts = renderer.root.findAll((node) => String(node.type) === "Text").flatMap((node) => node.props.children);
    expect(texts).not.toContain("Image");
    expect(renderer.root.findAll((node) => node.props.testID === "timeline-image-expand")).toHaveLength(0);
    act(() => rowHovers[rowHovers.length - 1]!.enter());
    expect(renderer.root.findAll((node) => node.props.testID === "timeline-image-expand")).not.toHaveLength(0);
    act(() => renderer.unmount());
  });

  it("matches the floating table corner button style and keeps the button unclipped on small images", () => {
    const large = "/tmp/shots/large.png";
    const shortBanner = "/tmp/shots/banner.png";
    const tiny = "/tmp/shots/tiny.png";
    imageSizes.set(large, { width: 400, height: 240 });
    imageSizes.set(shortBanner, { width: 640, height: 34 });
    imageSizes.set(tiny, { width: 24, height: 24 });

    const edge = edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark);
    const styleOf = (node: ReactTestInstance, pressed = false) =>
      StyleSheet.flatten(typeof node.props.style === "function" ? node.props.style({ pressed }) : node.props.style);

    const largeRenderer = render(React.createElement(LocalImage, {
      path: large,
      context: { tokens, imagePaths: [large] },
    }));
    const wrapper = largeRenderer.root.find((node) => node.props.testID === "timeline-image-wrapper");
    const frame = largeRenderer.root.find((node) => node.props.testID === "timeline-image-frame");
    expect(styleOf(wrapper)).toMatchObject({ overflow: "visible" });
    expect(styleOf(frame)).toMatchObject({ overflow: "hidden", borderRadius: radiusV2.card });

    act(() => rowHovers[rowHovers.length - 1]!.enter());
    const expand = () => largeRenderer.root.find((node) => node.props.testID === "timeline-image-expand");
    expect(styleOf(expand())).toMatchObject({
      width: FLOAT.control,
      height: FLOAT.control,
      borderRadius: radiusV2.menu,
      right: space.sm,
      top: space.sm,
      backgroundColor: tokens.surface0,
      ...floatEdge(edge, floatShadow(tokens, false), "web"),
    });
    const icon = expand().find((node) => typeof node.type === "string" && node.props.name === "Maximize");
    expect(icon.props.size).toBe(FLOAT.iconSize);
    expect(icon.props.color).toBe(tokens.foregroundMuted);

    act(() => expand().props.onHoverIn());
    expect(styleOf(expand())).toMatchObject({
      backgroundColor: floatHover(tokens),
      ...floatEdge(edge, floatShadow(tokens, true), "web"),
    });
    act(() => rowHovers[rowHovers.length - 1]!.leave());
    act(() => rowHovers[rowHovers.length - 1]!.enter());
    expect(styleOf(expand())).toMatchObject({
      backgroundColor: tokens.surface0,
      ...floatEdge(edge, floatShadow(tokens, false), "web"),
    });
    act(() => largeRenderer.unmount());

    const bannerRenderer = render(React.createElement(LocalImage, {
      path: shortBanner,
      context: { tokens, imagePaths: [shortBanner] },
    }));
    act(() => rowHovers[rowHovers.length - 1]!.enter());
    const bannerExpand = bannerRenderer.root.find((node) => node.props.testID === "timeline-image-expand");
    expect(styleOf(bannerExpand)).toMatchObject({
      right: space.xs,
      top: "50%",
      transform: [{ translateY: -(FLOAT.control / 2) }],
    });
    act(() => bannerRenderer.unmount());

    const tinyRenderer = render(React.createElement(LocalImage, {
      path: tiny,
      context: { tokens, imagePaths: [tiny] },
    }));
    act(() => rowHovers[rowHovers.length - 1]!.enter());
    const tinyExpand = tinyRenderer.root.find((node) => node.props.testID === "timeline-image-expand");
    expect(styleOf(tinyExpand)).toMatchObject({
      left: "50%",
      top: "50%",
      transform: [{ translateX: -(FLOAT.control / 2) }, { translateY: -(FLOAT.control / 2) }],
    });
    act(() => tinyRenderer.unmount());
  });

  it("loads remote host images when useHostRpc is available without offering local reveal, and falls back otherwise", () => {
    const onRevealPath = vi.fn();
    const foreignPath = "/Users/dev/shot.webp";
    const remoteRenderer = render(React.createElement(PathContext.Provider, {
      value: { roots: [], cwd: "/Users/dev/repo", mode: "relative", foreign: true, remoteHostId: "build-host" },
    }, React.createElement(LocalImage, { path: foreignPath, context: { tokens, onRevealPath } })));
    expect(imageRead).toHaveBeenCalledWith(foreignPath, "/Users/dev/repo");
    const preview = remoteRenderer.root.findByType(ImagePreview);
    expect(preview.props.file?.dataUri).toMatch(/^data:image\/png;base64,/);
    expect(preview.props.onReveal).toBeUndefined();
    act(() => remoteRenderer.unmount());

    imageRead.mockClear();
    hostRpcState.supported = false;
    const legacyRenderer = render(React.createElement(PathContext.Provider, {
      value: { roots: [], cwd: "/Users/dev/repo", mode: "relative", foreign: true, remoteHostId: "build-host" },
    }, React.createElement(LocalImage, { path: foreignPath, context: { tokens, onRevealPath } })));
    expect(imageRead).not.toHaveBeenCalled();
    const fallbackPreview = legacyRenderer.root.findByType(ImagePreview);
    expect(fallbackPreview.props.file?.dataUri).toBeNull();
    expect(fallbackPreview.props.file?.error).toContain("another host");
    act(() => legacyRenderer.unmount());
  });
});

