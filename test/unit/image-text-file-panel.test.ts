import React from "react";
import { Pressable } from "react-native";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
const { read, open } = vi.hoisted(() => ({ read: vi.fn(), open: vi.fn() }));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({
  useFileText: read, useFileUrl: () => ({ status: "ready", url: "blob:example" }),
  useWorkspaceLayout: () => ({ open }),
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => async () => ({}),
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => ({
  Markdown: "Markdown",
  FlatList: ({ data, renderItem, ListEmptyComponent }: any) => data.length
    ? data.map((item: unknown, index: number) => React.createElement(React.Fragment, { key: index }, renderItem({ item, index })))
    : ListEmptyComponent,
  DocumentFrame: () => null, HtmlFrame: () => null, Icon: "Icon", ScrollView: (await import("./helpers/rn-mock")).ScrollView,
  TextInput: "TextInput", copyText: vi.fn(), useToast: () => ({ show() {}, error() {}, success() {} }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const platform = globalThis as { __rnMockOS?: string };
const theme = { colors: {
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
} };
let renderer: TestRenderer.ReactTestRenderer;
afterEach(() => {
  act(() => renderer?.unmount());
  delete platform.__rnMockOS;
  vi.clearAllMocks();
});

import { Image } from "react-native";
import { registerPdfFilePanel } from "../../client/details/host-frames";
import { registerHtmlFilePanel } from "../../client/details/html-file-panel";
import { registerMarkdownFilePanel } from "../../client/details/markdown-file-panel";
import { registerImageFilePanel } from "../../client/details/image-file-panel";
import { registerTextFilePanel } from "../../client/details/text-file-panel";
import { ImageViewer } from "../../client/components/image-viewer";
import { previewsAsText } from "../../shared/text-file-rpc";
vi.mock("../../client/components/image-viewer", () => ({ ImageViewer: () => null }));

it.each(["web", "ios", "android"])("offers image and text viewers without expanding chat permissions on %s", (os) => {
  platform.__rnMockOS = os;
  const remove = vi.fn();
  type Panel = { id: string; title: unknown; files: { extensions: readonly string[]; filenames?: readonly string[] }; Component: React.ComponentType<any> };
  const addFilePanel = vi.fn((_panel: Panel) => remove);
  const cleanup = registerImageFilePanel({ addFilePanel });
  const cleanupText = registerTextFilePanel({ addFilePanel });
  const panels = addFilePanel.mock.calls.map(([panel]) => panel);
  const text = panels.find(p => p.id === "text-preview")!;
  expect(text.files).toEqual({ extensions: ["json", "csv", "tsv", "mermaid", "mmd"] });
  const other = [registerPdfFilePanel, registerHtmlFilePanel, registerMarkdownFilePanel].map(register => register({ addFilePanel }));
  const all = addFilePanel.mock.calls.map(([panel]) => panel.files);
  expect(addFilePanel.mock.calls.map(([panel]) => [panel.id, panel.title])).toEqual([
    ["image-preview", "Image"],
    ...(os === "web" ? [] : [["svg-preview", "SVG"]]),
    ["text-preview", "Text"],
    ["pdf-preview", "PDF"],
    ["html-preview", "HTML"],
    ["markdown-preview", "Markdown"],
  ]);
  expect(all.flatMap(files => files.filenames ?? [])).toEqual([]);
  expect(all.flatMap(files => files.extensions).sort()).toEqual([
    "avif", "bmp", "csv", "gif", "htm", "html", "ico", "jpeg", "jpg", "json", "markdown",
    "md", "mdown", "mdx", "mermaid", "mkd", "mmd", "pdf", "png", "svg", "tsv", "webp",
  ]);
  expect(previewsAsText(".env")).toBe(false);
  expect(previewsAsText("a.groovy")).toBe(false);
  const element = (panel: Panel, path: string, size = 128) => React.createElement(panel.Component, {
    file: { path, size, watch: () => vi.fn() }, theme, workspaceId: "workspace",
  });
  act(() => { renderer = TestRenderer.create(element(panels[0]!, "photo.png")); });
  expect(renderer.root.findByType(Image).props.source.uri).toBe("blob:example");
  act(() => renderer.root.findByType(Pressable).props.onPress());
  expect(renderer.root.findByType(ImageViewer).props.label).toBe("photo.png");
  act(() => renderer.root.findByType(ImageViewer).props.onClose());
  act(() => renderer.root.findByType(Image).props.onError());
  expect(renderer.root.findAllByType(Image)).toHaveLength(0);
  read.mockReturnValue({ status: "ready", text: "hello,world" });
  act(() => renderer.update(element(text, "a.csv", 2 * 1024 * 1024)));
  expect(JSON.stringify(renderer.toJSON())).toContain("hello");
  if (os !== "web") {
    read.mockReturnValue({ status: "ready", text: "<svg></svg>" });
    act(() => renderer.update(element(panels[1]!, "icon.svg")));
    expect(renderer.root.findByProps({ fill: true }).props.html).toContain("%3Csvg%3E");
  }
  for (const panel of panels.filter(p => p.id !== "image-preview")) {
    const limit = panel === text ? 2 : 1;
    read.mockClear();
    act(() => renderer.update(element(panel, panel === text ? "a.csv" : "icon.svg", limit * 1024 * 1024 + 1)));
    expect(read).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain(`${limit} MiB`);
  }
  cleanup?.();
  cleanupText?.();
  for (const unregister of other) unregister?.();
  expect(remove).toHaveBeenCalledTimes(all.length);
});

it.each(["web", "ios", "android"])("renders structured files and switches to the original text on %s", os => {
  platform.__rnMockOS = os;
  const addFilePanel = vi.fn((_panel: { Component: React.ComponentType<any> }) => vi.fn());
  registerTextFilePanel({ addFilePanel });
  const { Component } = addFilePanel.mock.calls[0]![0];
  const show = (path: string, text: string) => {
    read.mockReturnValue({ status: "ready", text });
    const view = React.createElement(Component, { file: { path, size: 2 * 1024 * 1024, watch: () => vi.fn() }, theme });
    act(() => { renderer = TestRenderer.create(view); });
  };
  const snapshot = () => JSON.stringify(renderer.toJSON());
  const search = (q: string) => act(() => renderer.root.findByProps({ value: "" }).props.onChangeText(q));
  const toggle = (index: number) => act(() => {
    renderer.root.findAllByType(Pressable).filter(node => node.props.accessibilityState?.selected !== undefined)[index]!.props.onPress();
  });
  show("data.json", '{"a":{"b":"inside"}}');
  expect(snapshot()).not.toContain("inside");
  act(() => renderer.root.findAllByType(Pressable).find(node => node.props.accessibilityState?.expanded === false)!.props.onPress());
  expect(snapshot()).toContain("inside");
  search("absent");
  expect(snapshot()).not.toContain("inside");
  toggle(1);
  expect(snapshot()).toContain("inside");
  toggle(0);
  expect(snapshot()).not.toContain("inside");
  act(() => renderer.unmount());
  show("graph.mmd", "graph TD; A-->B");
  expect(renderer.root.findByType("Markdown" as any).props.children).toContain("```mermaid\ngraph TD; A-->B");
  act(() => renderer.unmount());
  show("wide.csv", Array.from({ length: 17 }, (_, i) => "col" + i).join(","));
  expect(snapshot()).not.toContain("col16");
  act(() => renderer.root.findAllByType(Pressable).at(-1)!.props.onPress());
  expect(snapshot()).toContain("col16");
  act(() => renderer.unmount());
  show("a.tsv", "Name\tCount\nFirst\t12");
  expect(snapshot()).toContain("First");
});
