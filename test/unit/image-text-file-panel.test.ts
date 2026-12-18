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
  act(() => renderer.update(element(text, "a.groovy")));
  expect(JSON.stringify(renderer.toJSON())).toContain("hello world");
  if (os !== "web") {
    read.mockReturnValue({ status: "ready", text: "<svg></svg>" });
    act(() => renderer.update(element(panels[1]!, "icon.svg")));
    expect(renderer.root.findByProps({ fill: true }).props.html).toContain("%3Csvg%3E");
  }
  for (const panel of panels.filter(p => p.id !== "image-preview")) {
    read.mockClear();
    act(() => renderer.update(element(panel, panel === text ? "a.txt" : "icon.svg", 1024 * 1024 + 1)));
    expect(read).not.toHaveBeenCalled();
    expect(JSON.stringify(renderer.toJSON())).toContain("1 MiB");
  }
  cleanup?.();
  cleanupText?.();
  expect(remove).toHaveBeenCalledTimes(panels.length);
});
