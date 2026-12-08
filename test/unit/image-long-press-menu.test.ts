import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import "./helpers/quiet-renderer";

// iOS and Android: a long press on a reply's image opens Copy path and Quote,
// since a phone has no right click; Quote writes the image's path into the message box.

vi.mock("react-native", async () => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
  return import("./helpers/rn-mock");
});
const host = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn(), error: vi.fn() }));
const imageSize = vi.hoisted(() => ({ width: 40, height: 30 }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, copyText: host.copyText, useToast: () => ({ show: host.show, error: host.error }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null),
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));
vi.mock("../../client/image-file", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/image-file")>();
  return {
    ...actual,
    useImageFile: (path?: string) => path ? { dataUri: "data:image/png;base64,AAAA", ...imageSize, bytes: 1024, error: null } : null,
  };
});
import { LocalImage } from "../../client/components/markdown/render/local-image";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { PathContext } from "../../client/ui/path-text";
import { ChatComposerContext, NoComposerContext, type ChatComposer } from "../../client/ui/chat-composer";
import { dismissSelections } from "../../client/components/markdown/render/selection-taps";
import { resetEnhancerPreferences } from "../../client/preferences";
import { measureHostTree } from "./helpers/yoga-host-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});

beforeEach(() => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
  vi.clearAllMocks();
  resetEnhancerPreferences();
  Object.assign(imageSize, { width: 40, height: 30 });
});

function render(composer?: ChatComposer, noComposer = false) {
  const path = "../shots/a.png";
  let renderer!: ReturnType<typeof TestRenderer.create>;
  act(() => {
    renderer = TestRenderer.create(React.createElement(NoComposerContext.Provider, { value: noComposer },
      React.createElement(ChatComposerContext.Provider, { value: composer },
        React.createElement(PathContext.Provider, { value: { cwd: "/workspace/task", roots: [], mode: "relative" } },
          React.createElement(LocalImage, { path, context: { tokens, imagePaths: [path] } })))));
  });
  return renderer;
}

const thumbnail = (renderer: ReturnType<typeof TestRenderer.create>) => renderer.root.find((node) =>
  (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "Open the image full screen");
const byId = (renderer: ReturnType<typeof TestRenderer.create>, id: string): ReactTestInstance[] =>
  renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === id);
const menuOpen = (renderer: ReturnType<typeof TestRenderer.create>) => byId(renderer, "timeline-image-menu").length > 0;
const pressEntry = async (renderer: ReturnType<typeof TestRenderer.create>, id: string) => {
  const entry = renderer.root.find((node) => (node.type as unknown) === "Pressable" && node.props.testID === id);
  await act(async () => { entry.props.onPress(); });
};

describe("an image's long-press menu", () => {
  it.each(["ios", "android"])("centers the timeline thumbnail on %s at phone and tablet widths", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    for (const size of [{ width: 40, height: 30 }, { width: 400, height: 1600 }, { width: 1600, height: 900 }]) {
      Object.assign(imageSize, size);
      const renderer = render();
      try {
        const wrapper = byId(renderer, "timeline-image-wrapper")[0]!;
        const root = renderer.root.find((node) => typeof node.type === "string" && String(node.type) === "View");
        for (const width of [280, 390, 768]) {
          const frame = measureHostTree(root, { width }).get(wrapper)!;
          expect(frame.width).toBeCloseTo(Math.min(width, size.width, 480 * size.width / size.height), 0);
          expect(frame.height).toBeCloseTo(frame.width * size.height / size.width, 0);
          expect(frame.left).toBeCloseTo((width - frame.width) / 2, 0);
        }
      } finally {
        act(() => renderer.unmount());
      }
    }
  });

  it("keeps the web timeline thumbnail at its existing inset", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const renderer = render();
    const wrapper = byId(renderer, "timeline-image-wrapper")[0]!;
    const root = renderer.root.find((node) => typeof node.type === "string" && String(node.type) === "View");
    expect(measureHostTree(root, { width: 390 }).get(wrapper)!.left).toBe(16);
    act(() => renderer.unmount());
  });

  it("opens on a long press with Copy path and Quote, and a tap elsewhere closes it", () => {
    const renderer = render();
    expect(menuOpen(renderer)).toBe(false);
    act(() => thumbnail(renderer).props.onLongPress());
    expect(menuOpen(renderer)).toBe(true);
    const labels = renderer.root.findAll((node) => (node.type as unknown) === "Pressable" && /^timeline-image-/.test(String(node.props.testID)))
      .map((node) => node.props.accessibilityLabel);
    expect(labels).toEqual(["Copy path", "Quote"]);
    act(() => dismissSelections());
    expect(menuOpen(renderer)).toBe(false);
    act(() => renderer.unmount());
  });

  it("leaves out Quote where no message box belongs, as in the Tasks details", () => {
    const renderer = render({ appendText: vi.fn(() => true) }, true);
    act(() => thumbnail(renderer).props.onLongPress());
    const labels = renderer.root.findAll((node) => (node.type as unknown) === "Pressable" && /^timeline-image-/.test(String(node.props.testID)))
      .map((node) => node.props.accessibilityLabel);
    expect(labels).toEqual(["Copy path"]);
    expect(byId(renderer, "translation-menu-separator")).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it("closes on a tap of the image instead of opening the viewer", () => {
    const renderer = render();
    act(() => thumbnail(renderer).props.onLongPress());
    act(() => thumbnail(renderer).props.onPress());
    expect(menuOpen(renderer)).toBe(false);
    expect(renderer.root.findAll((node) => (node.type as unknown) === "Modal")).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it("copies the absolute path", async () => {
    const renderer = render();
    act(() => thumbnail(renderer).props.onLongPress());
    await pressEntry(renderer, "timeline-image-copy-path");
    expect(host.copyText).toHaveBeenCalledWith("/workspace/shots/a.png");
    expect(menuOpen(renderer)).toBe(false);
    act(() => renderer.unmount());
  });

  it("quotes the absolute path into the message box, or copies it with no message box", async () => {
    const composer = { appendText: vi.fn(() => true) };
    const renderer = render(composer);
    act(() => thumbnail(renderer).props.onLongPress());
    await pressEntry(renderer, "timeline-image-quote");
    expect(composer.appendText).toHaveBeenCalledWith("/workspace/shots/a.png\n");
    expect(host.show).toHaveBeenCalledWith("Quoted in the message box");
    expect(menuOpen(renderer)).toBe(false);
    act(() => renderer.unmount());

    const bare = render();
    act(() => thumbnail(bare).props.onLongPress());
    await pressEntry(bare, "timeline-image-quote");
    expect(host.copyText).toHaveBeenCalledWith("/workspace/shots/a.png");
    act(() => bare.unmount());
  });
});
