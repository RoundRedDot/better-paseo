/**
 * The prompt bubble wraps a word longer than itself, as Paseo's own bubble
 * does. Without it, the bubble's width is the longest word and a pasted line
 * of code pushes its left edge off the pane.
 */
import { afterEach, expect, it, vi } from "vitest";
import React from "react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  const scope = globalThis as Record<string, unknown>;
  delete scope.__rnMockOS;
  delete scope.document;
  delete scope.window;
  vi.doUnmock("react-native");
  vi.doUnmock("@getpaseo/plugin/client/ui");
  vi.doUnmock("@getpaseo/plugin/client");
});

it("lets the prompt text wrap inside a long unbroken word on web", async () => {
  vi.resetModules();
  // A desktop browser: a fine pointer that can hover, which is where Copy
  // used to wait for the pointer.
  const scope = globalThis as Record<string, unknown>;
  scope.__rnMockOS = "web";
  scope.document = {};
  scope.window = {
    matchMedia: (query: string) => ({
      matches: query.includes("hover: hover"),
      addEventListener() {},
      removeEventListener() {},
    }),
  };
  vi.doMock("react-native", () => import("./helpers/rn-mock"));
  vi.doMock("@getpaseo/plugin/client/ui", async () => {
    const rn = await import("./helpers/rn-mock");
    return {
      Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
      TextInput: rn.TextInput,
      ScrollView: rn.ScrollView,
      FlatList: rn.ScrollView,
      Modal: rn.View,
      copyText: () => Promise.resolve(true),
      useToast: () => ({ show() {}, error() {}, success() {} }),
    };
  });
  vi.doMock("@getpaseo/plugin/client", () => ({
    useAgent: () => undefined,
    useWorkspace: () => undefined,
    useRpc: () => () => new Promise(() => {}),
    usePaseo: () => ({}),
    useSettings: () => ({ data: undefined, status: "loading" }),
  }));
  await import("./helpers/quiet-renderer");
  const TestRenderer = (await import("react-test-renderer")).default;
  const { act } = await import("react-test-renderer");
  const { StyleSheet } = await import("./helpers/rn-mock");
  const { buildThemeTokens } = await import("../../client/components/theme-tokens");
  const { UserMessage } = await import("../../client/components/user-message");
  const tokens = buildThemeTokens({
    surface0: "#ffffff",
    surface1: "#f6f6f6",
    surface2: "#eeeeee",
    border: "#dddddd",
    foreground: "#111111",
    foregroundMuted: "#666666",
    accent: "#4f8cff",
    accentForeground: "#ffffff",
    statusSuccess: "#4cb782",
    statusWarning: "#d9a53f",
    statusDanger: "#e5484d",
  });
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(UserMessage, { text: "x".repeat(300), timestamp: new Date(), tokens }),
    );
  });
  const text = renderer!.root.find(
    (node) => typeof node.type === "string" && node.props.children === "x".repeat(300),
  );
  const style = StyleSheet.flatten(text.props.style) as { overflowWrap?: string };
  expect(style.overflowWrap).toBe("anywhere");
  act(() => renderer!.unmount());
});
