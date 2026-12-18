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
  HtmlFrame: () => null, Icon: "Icon", ScrollView: (await import("./helpers/rn-mock")).ScrollView,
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
import { registerImageFilePanel } from "../../client/details/image-file-panel";
import { registerTextFilePanel } from "../../client/details/text-file-panel";
import { ImageViewer } from "../../client/components/image-viewer";
import { previewsAsText } from "../../shared/text-file-rpc";
vi.mock("../../client/components/image-viewer", () => ({ ImageViewer: () => null }));

it.each(["web", "ios", "android"])("offers image and text viewers without expanding chat permissions on %s", (os) => {
  platform.__rnMockOS = os;
  const remove = vi.fn();
  type Panel = { id: string; files: { extensions: string[]; filenames?: string[] }; Component: React.ComponentType<any> };
  const addFilePanel = vi.fn((_panel: Panel) => remove);
  const cleanup = registerImageFilePanel({ addFilePanel });
  const cleanupText = registerTextFilePanel({ addFilePanel });
  const panels = addFilePanel.mock.calls.map(([panel]) => panel);
  const text = panels.find(p => p.id === "text-preview")!;
  const commonText = `txt text log out rst adoc org tex
    csv tsv
    json jsonl ndjson json5 jsonc geojson
    yaml yml toml ini cfg conf properties xml plist lock
    css scss sass less styl
    js jsx mjs cjs ts tsx mts cts
    vue svelte astro
    py pyi pyx ipynb
    java kt kts groovy scala gradle
    swift m mm xcconfig pbxproj xcstrings strings entitlements
    c h cc cpp hpp cxx hh hxx
    cs csx fs fsx
    rb go rs php lua dart r jl pl pm ex exs erl hrl clj hs zig nim v sol
    sh bash zsh fish ps1 bat cmd
    sql graphql graphqls gql proto prisma
    cmake mk tf hcl nix
    diff patch
    srt vtt`.split(/\s+/);
  expect(text.files.extensions).toEqual(expect.arrayContaining(commonText));
  expect(text.files.filenames).toEqual(expect.arrayContaining(["Dockerfile", ".gitignore", "README"]));
  for (const name of [".env", ".npmrc", ".eslintrc", ".prettierrc"]) {
    expect(text.files.filenames).toContain(name);
    expect(previewsAsText("/repo/" + name)).toBe(false);
  }
  expect(previewsAsText("a.groovy")).toBe(false);
  const images = panels.filter(p => p !== text).flatMap(p => p.files.extensions);
  expect(images.sort()).toEqual(["avif", "bmp", "gif", "ico", "jpeg", "jpg", "png", "svg", "webp"]);
  for (const ext of [...images, "pdf", "html", "htm", "md", "mdx", "icns", "usdz"]) expect(text.files.extensions).not.toContain(ext);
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
  read.mockReturnValue({ status: "ready", text: "hello world" });
  act(() => renderer.update(element(text, "a.txt", 2 * 1024 * 1024)));
  expect(JSON.stringify(renderer.toJSON())).toContain("hello world");
  if (os !== "web") {
    read.mockReturnValue({ status: "ready", text: "<svg></svg>" });
    act(() => renderer.update(element(panels[1]!, "icon.svg")));
    expect(renderer.root.findByProps({ fill: true }).props.html).toContain("%3Csvg%3E");
  }
  for (const panel of panels.filter(p => p.id !== "image-preview")) {
    const limit = panel === text ? 2 : 1;
    read.mockClear();
    act(() => renderer.update(element(panel, panel === text ? "a.txt" : "icon.svg", limit * 1024 * 1024 + 1)));
    expect(read).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain(`${limit} MiB`);
  }
  cleanup?.();
  cleanupText?.();
  expect(remove).toHaveBeenCalledTimes(panels.length);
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
  act(() => renderer.unmount());
  show("sample.ts", "const alpha = 1;\nconst beta = 2;");
  expect(snapshot()).toContain("alpha");
  search("beta");
  expect(snapshot()).not.toContain("alpha");
  expect(snapshot()).toContain("beta");
});
