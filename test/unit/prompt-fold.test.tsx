/**
 * Long user prompts fold under the shared FoldedText clip, matching Paseo's
 * own prompt bubble collapse, while short prompts stay whole and attached
 * images remain visible below the text clip.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";

vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock("react-native", async () => import("./helpers/rn-mock"));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const react = await import("react");
  return {
    Icon: (props: Record<string, unknown>) => react.createElement("Icon", props),
    TextInput: rn.TextInput,
    ScrollView: rn.ScrollView,
    FlatList: rn.ScrollView,
    Modal: rn.View,
    copyText: () => Promise.resolve(true),
    useToast: () => ({ show() {}, error() {}, success() {} }),
  };
});

vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => new Promise(() => {}),
  usePaseo: () => ({}),
  useSettings: () => ({ data: undefined, status: "loading" }),
}));

import "./helpers/quiet-renderer";
import TestRenderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { View } from "react-native";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { UserMessage } from "../../client/components/user-message";
import { resetDisclosureStore } from "../../client/state/disclosure-store";
import { updateEnhancerPreferences } from "../../client/preferences";
import { settleHostLayout, type Frame } from "./helpers/yoga-host-layout";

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

const LINE_HEIGHT = Math.round(tokens.typography.content.size * 1.4);
const FOLD_LINES = 10;
const LONG_PROMPT = Array.from(
  { length: 18 },
  (_, i) => `Line ${i + 1}: Please review the layout behavior when a long user prompt spans multiple lines.`,
).join("\n");
const SHORT_PROMPT = "Fix the broken prompt fold.";

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  resetDisclosureStore();
  updateEnhancerPreferences({ language: "en" });
});

afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = null;
  resetDisclosureStore();
  updateEnhancerPreferences({ language: "system" });
});

const host = (testID: string) =>
  renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === testID);
const hosts = (testID: string) =>
  renderer!.root.findAll((node) => typeof node.type === "string" && node.props.testID === testID);
const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");

async function mount(element: React.ReactElement) {
  await act(async () => {
    renderer = TestRenderer.create(<View testID="root">{element}</View>);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

const settle = (width = 480): Promise<Map<ReactTestInstance, Frame>> =>
  settleHostLayout(() => host("root"), { width, wrapText: true, wordWrap: true, clampText: true });

describe("UserMessage folding", () => {
  it("folds a long prompt past the line limit and toggles open and shut", async () => {
    await mount(<UserMessage text={LONG_PROMPT} timestamp={new Date()} tokens={tokens} />);
    let frames = await settle();
    const fullHeight = frames.get(host("prompt-body-measure"))!.height;
    const totalLines = Math.round(fullHeight / LINE_HEIGHT);
    expect(totalLines).toBeGreaterThan(FOLD_LINES);
    expect(frames.get(host("prompt-body-text"))!.height).toBe(FOLD_LINES * LINE_HEIGHT);
    expect(hosts("prompt-body-fade")).toHaveLength(1);
    expect(textOf(host("prompt-body-more"))).toBe(`Show all · ${totalLines} lines`);

    await act(async () => host("prompt-body-more").props.onPress());
    frames = await settle();
    expect(frames.get(host("prompt-body-text"))!.height).toBe(fullHeight);
    expect(hosts("prompt-body-fade")).toHaveLength(0);
    expect(textOf(host("prompt-body-more"))).toBe("Show less");

    await act(async () => host("prompt-body-more").props.onPress());
    frames = await settle();
    expect(frames.get(host("prompt-body-text"))!.height).toBe(FOLD_LINES * LINE_HEIGHT);
    expect(hosts("prompt-body-fade")).toHaveLength(1);
  });

  it("keeps a short prompt whole without a fade or fold button", async () => {
    await mount(<UserMessage text={SHORT_PROMPT} timestamp={new Date()} tokens={tokens} />);
    const frames = await settle();
    expect(frames.get(host("prompt-body-text"))!.height).toBe(frames.get(host("prompt-body-measure"))!.height);
    expect(hosts("prompt-body-more")).toHaveLength(0);
    expect(hosts("prompt-body-fade")).toHaveLength(0);
  });

  it("remembers an expanded prompt in the disclosure store across remounts when foldKey is given", async () => {
    const foldKey = "prompt:agent-1:msg-42:fold";
    await mount(<UserMessage text={LONG_PROMPT} timestamp={new Date()} tokens={tokens} foldKey={foldKey} />);
    await settle();
    await act(async () => host("prompt-body-more").props.onPress());
    await settle();
    expect(textOf(host("prompt-body-more"))).toBe("Show less");

    await act(async () => renderer!.unmount());
    renderer = null;

    await mount(<UserMessage text={LONG_PROMPT} timestamp={new Date()} tokens={tokens} foldKey={foldKey} />);
    const frames = await settle();
    expect(frames.get(host("prompt-body-text"))!.height).toBe(frames.get(host("prompt-body-measure"))!.height);
    expect(textOf(host("prompt-body-more"))).toBe("Show less");
  });

  it("keeps attached images outside the text clip while the prompt text is folded", async () => {
    await mount(
      <UserMessage
        text={LONG_PROMPT}
        images={["https://example.com/a.png"]}
        timestamp={new Date()}
        tokens={tokens}
      />,
    );
    await settle();
    const clippedText = host("prompt-body-text");
    expect(clippedText.findAll((node) => String(node.type) === "Image")).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "Image")).toHaveLength(1);
  });

  it("uses the localized fold labels for Chinese preferences", async () => {
    updateEnhancerPreferences({ language: "zh" });
    await mount(<UserMessage text={LONG_PROMPT} timestamp={new Date()} tokens={tokens} />);
    const frames = await settle();
    const totalLines = Math.round(frames.get(host("prompt-body-measure"))!.height / LINE_HEIGHT);
    expect(textOf(host("prompt-body-more"))).toBe(`展开全部 · 共 ${totalLines} 行`);

    await act(async () => host("prompt-body-more").props.onPress());
    await settle();
    expect(textOf(host("prompt-body-more"))).toBe("收起");
  });
});
