import React from "react";
import { Pressable } from "react-native";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import { registerMarkdownFilePanel } from "../../client/details/markdown-file-panel";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { useImageFile } from "../../client/image-file";
vi.mock("../../client/image-file", async (original) => ({ ...await original<typeof import("../../client/image-file")>(), useImageFile: vi.fn(() => null) }));
vi.mock("../../client/ui/use-input-capabilities", () => ({ useInputCapabilities: () => ({ hover: platform.__rnMockOS === "web", touch: platform.__rnMockOS !== "web", compact: false, native: platform.__rnMockOS !== "web" }) }));

const { read, open, readSection } = vi.hoisted(() => ({ readSection: vi.fn(), read: vi.fn(), open: vi.fn() }));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({
  useFileText: read,
  useWorkspaceLayout: () => ({ open }),
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: (rpc: { name: string }) => rpc.name === "file.text" ? readSection : async () => ({}),
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => ({
  Icon: "Icon", ScrollView: (await import("./helpers/rn-mock")).ScrollView,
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

it.each(["web", "ios", "android"])("renders workspace documents on %s", async (os) => {
  platform.__rnMockOS = os;
  const cleanup = vi.fn();
  const addFilePanel = vi.fn((_panel: { Component: React.ComponentType<any> }) => cleanup);
  expect(registerMarkdownFilePanel({})).toBeUndefined();
  expect(registerMarkdownFilePanel({ addFilePanel })).toBe(cleanup);
  const panel = addFilePanel.mock.calls[0]![0];
  expect(panel).toMatchObject({ id: "markdown-preview", title: "Markdown", files: { extensions: ["md", "markdown", "mdx", "mdown", "mkd"] } });
  const text = "# Guide\n\n[Next](./next.md) [Section](./other.md#ws-通知)\n\n![Logo](./logo.png)\n\n|a|b|\n|---|---|\n|1|2|\n\n```js\nlet x = 1;\n```";
  read.mockReturnValue({ status: "ready", text });
  let notify!: () => void;
  const file = { path: "/repo/docs/start.md", size: 5 * 1024 * 1024 + 1, watch(fn: () => void) { notify = fn; return vi.fn(); } };
  const element = () => React.createElement(panel.Component, { file, theme, params: { lineStart: 3 }, workspaceId: "workspace" });
  act(() => { renderer = TestRenderer.create(element()); });
  expect(read).not.toHaveBeenCalled();
  expect(JSON.stringify(renderer.toJSON())).toContain("5 MiB");
  file.size--;
  await act(async () => notify());
  expect(renderer.root.findByType(MarkdownView).props.variant).toBe("document");
  expect(renderer.root.findByProps({ testID: "markdown-location" })).toBeTruthy();
  expect(useImageFile).toHaveBeenCalledWith("./logo.png", "/repo/docs");
  if (os === "web") {
    const link = renderer.root.findByProps({ accessibilityLabel: "/repo/docs/next.md" });
    act(() => link.props.onPress());
    expect(open).toHaveBeenCalledWith({ panelId: "paseo/file", params: { path: "/repo/docs/next.md" } });
    readSection.mockResolvedValueOnce({ text: "# Guide\n\n## WS 通知", path: "/repo/docs/other.md" });
    await act(async () => renderer.root.findByProps({ accessibilityLabel: "/repo/docs/other.md" }).props.onPress());
    expect(open).toHaveBeenLastCalledWith({ panelId: "paseo/file", params: { path: "/repo/docs/other.md", lineStart: 3 } });
  }
  const toggle = (index: number) => act(() => {
    renderer.root.findAllByType(Pressable).filter((button) => button.props.accessibilityState?.selected !== undefined)[index]!.props.onPress();
  });
  toggle(1);
  expect(renderer.root.findByProps({ selectable: true }).props.children).toBe(text);
  toggle(0);
  read.mockReturnValue({ status: "ready", text: "# Updated" });
  act(() => renderer.update(element()));
  expect(renderer.root.findByType(MarkdownView).props.text).toBe("# Updated");
  read.mockReturnValue({ status: "error", error: new Error("read failed") });
  act(() => renderer.update(element()));
  expect(JSON.stringify(renderer.toJSON())).toContain("read failed");
});
