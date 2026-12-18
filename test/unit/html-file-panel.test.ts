import { Pressable } from "react-native";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
import { registerHtmlFilePanel } from "../../client/details/html-file-panel";

const read = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({ useFileText: read }));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  HtmlFrame: (props: object) => React.createElement("HostFrame", props),
}));
vi.mock("../../client/i18n/host-language", () => ({
  useHostLanguageVersion: () => 0, hostLanguage: () => "en",
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const platform = globalThis as { __rnMockOS?: string };
let renderer: TestRenderer.ReactTestRenderer;
afterEach(() => {
  act(() => renderer?.unmount());
  delete platform.__rnMockOS;
  read.mockReset();
});

it("offers a web-only file panel and passes large HTML unchanged to the sandbox", () => {
  const cleanup = vi.fn();
  const addFilePanel = vi.fn((_panel: { Component: React.ComponentType<any> }) => cleanup);
  platform.__rnMockOS = "ios";
  expect(registerHtmlFilePanel({ addFilePanel })).toBeUndefined();
  platform.__rnMockOS = "web";
  expect(registerHtmlFilePanel({ addFilePanel })).toBe(cleanup);
  expect(addFilePanel).toHaveBeenCalledTimes(1);
  const panel = addFilePanel.mock.calls[0]![0];
  expect(panel).toMatchObject({ files: { extensions: ["html", "htm"] } });
  const text = "<p>demo</p>" + " ".repeat(2_300_000);
  read.mockReturnValue({ status: "ready", text });
  let notify!: () => void;
  const file = { size: 20 * 1024 * 1024 + 1, watch(fn: () => void) { notify = fn; return vi.fn(); } };
  const element = () => React.createElement(panel.Component, { file, theme: { colors: {} } });
  act(() => { renderer = TestRenderer.create(element()); });
  expect(read).not.toHaveBeenCalled();
  expect(JSON.stringify(renderer.toJSON())).toContain("20 MiB");
  file.size--;
  act(() => notify());
  const frame = () => renderer.root.findByProps({ testID: "html-file-frame" });
  expect(frame().props.html).toBe(text);
  const toggle = (index: number) => act(() => {
    renderer.root.findAllByType(Pressable)[index]!.props.onPress();
  });
  toggle(1);
  expect(renderer.root.findByProps({ selectable: true }).props.children).toBe(text);
  toggle(0);
  read.mockReturnValue({ status: "ready", text: "<p>updated</p>" });
  act(() => renderer.update(element()));
  expect(frame().props.html).toBe("<p>updated</p>");
  read.mockReturnValue({ status: "error", error: new Error("read failed") });
  act(() => renderer.update(element()));
  expect(JSON.stringify(renderer.toJSON())).toContain("read failed");
});
