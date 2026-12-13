import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

const translate = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn(async (_text: string) => true));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon", copyText, useToast: () => ({ show() {}, error() {}, success() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ status: "loading" }), usePaseo: () => null,
  useRpc: ({ name }: { name: string }) => name === "translation.translate" ? translate : async () => null,
}));

import { SelectionTranslationContext } from "../../client/translation/selection";
import { publishTranslationSettings, reportTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";
import { resetTranslationStoreForTests } from "../../client/translation/store";
import { firstLinePosition } from "../../client/components/markdown/render/first-line";
import { variantMetrics } from "../../client/components/markdown/render/styles";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { SyntaxHighlightBlock } from "../../client/components/syntax-highlight";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});
const question = "先检查哪个平台？\n建议从手机开始。";
const options = ["先查手机（推荐）", "先查桌面", "暂缓"];
const source = JSON.stringify({ question, options, owner_only: false });
const fence = (raw: string, lang = "feishu-decision") => "```" + lang + "\n" + raw + "\n```";
const view = (text: string, reply = true, streaming = false) =>
  React.createElement(MarkdownView, { text, tokens, variant: "document", replyGutter: reply ? 28 : undefined, streaming });
let renderer: ReturnType<typeof TestRenderer.create>;
const toolbarLabels = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "button")
  .map((node) => node.props.accessibilityLabel);
const platform = globalThis as { __rnMockOS?: string };
afterEach(() => {
  act(() => renderer?.unmount());
  delete platform.__rnMockOS;
  resetTranslationSettingsStoreForTests();
  resetTranslationStoreForTests();
  vi.clearAllMocks();
});

describe("Feishu decision in a reply", () => {
  it.each(["ios", "android", "web"])("shows read-only choices in order and copies the original on %s", async (os) => {
    platform.__rnMockOS = os;
    act(() => { renderer = TestRenderer.create(view("Report.\n\n" + fence(source))); });
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(0);
    const texts = renderer.root.findAll((node) => String(node.type) === "Text").map((node) => node.props.children);
    expect(texts.filter((item) => item === question || options.includes(item))).toEqual([question, ...options]);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("owner_only");
    const buttons = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "button");
    expect(buttons().map((node) => node.props.accessibilityLabel)).toEqual(["Show raw data", "Copy code"]);
    await act(async () => { buttons()[1]!.props.onPress(); });
    expect(copyText).toHaveBeenCalledWith(source);
  });

  it.each(["ios", "android", "web"])("switches to the exact JSON and back on %s", async (os) => {
    platform.__rnMockOS = os;
    const original = JSON.stringify({ options, question: `  ${question}  ` }, null, 2);
    act(() => { renderer = TestRenderer.create(view(fence(original))); });
    const press = async (label: string) => {
      const button = renderer.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === label);
      await act(async () => { button.props.onPress(); });
    };
    await press("Show raw data");
    expect(renderer.root.findByType(SyntaxHighlightBlock).props).toMatchObject({ code: original, language: "json" });
    await press("Copy code");
    expect(copyText).toHaveBeenCalledWith(original);
    await press("Show questions");
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(0);
    expect(renderer.root.findAll((node) => String(node.type) === "Text" && node.props.children === question)).toHaveLength(1);
  });

  it("shows translation only after settings explicitly enable it", () => {
    const scope = { agentId: "decision-test", kind: "assistant_message" as const, streaming: false };
    act(() => { renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, { value: scope }, view(fence(source)))); });
    const basic = ["Show raw data", "Copy code"];
    expect(toolbarLabels()).toEqual(basic);
    act(() => { publishTranslationSettings({ enabled: true }, "on"); });
    expect(toolbarLabels()).toEqual([...basic, "Translate"]);
    act(() => { reportTranslationSettings({ status: "error", error: "test error" }); });
    expect(toolbarLabels()).toEqual(basic);
    act(() => { publishTranslationSettings({ enabled: false }, "off"); });
    expect(toolbarLabels()).toEqual(basic);
  });

  it.each(["ios", "android", "web"])("translates only question and choices and preserves raw JSON on %s", async (os) => {
    platform.__rnMockOS = os;
    const scope = { agentId: "decision-test", kind: "assistant_message" as const, streaming: false };
    publishTranslationSettings({ enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "test-model" }, "on");
    translate.mockImplementation(async ({ text }) => ({ state: "done", translation: "Translated " + text,
      targetLanguageCode: "en", origin: "https://api.example.test", model: "test-model" }));
    act(() => { renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, { value: scope }, view(fence(source)))); });
    const buttons = (label: string) => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === label);
    const press = async (label: string) => { await act(async () => buttons(label)[0]!.props.onPress()); };
    expect(toolbarLabels()).toEqual(["Show raw data", "Copy code", "Translate"]);
    expect(translate).not.toHaveBeenCalled();
    await press("Translate");
    expect(toolbarLabels()).toEqual(["Show raw data", "Copy code", "Show original"]);
    expect(translate.mock.calls.map(([request]) => request.text)).toEqual([question, ...options]);
    const texts = () => renderer.root.findAll((node) => String(node.type) === "Text").map((node) => node.props.children);
    for (const text of [question, ...options]) expect(texts()).toContain("Translated " + text);
    await press("Copy code");
    expect(copyText).toHaveBeenCalledWith(source);
    await press("Show raw data");
    expect(renderer.root.findByType(SyntaxHighlightBlock).props.code).toBe(source);
    expect(buttons("Translate")).toHaveLength(0);
    expect(buttons("Show original")).toHaveLength(0);
    await press("Show questions");
    expect(texts()).toContain("Translated " + question);
    await press("Show original");
    expect(texts()).toContain(question);
    act(() => { publishTranslationSettings({ enabled: false }, "off"); });
    expect(buttons("Translate")).toHaveLength(0);
  });

  it("gives only a complete decision its own translation action, including long questions", () => {
    const opening = (text: string) => firstLinePosition(text, {
      metrics: variantMetrics("document", 16), ruleHeight: 1, monoLineHeight: 20,
    }).openingCard;
    expect(opening(fence(source))).toBe("card");
    expect(opening(fence(JSON.stringify({ question: "长".repeat(1000), options })))).toBe("card");
    expect(opening(fence("{"))).toBeNull();
    expect(opening(fence(source).slice(0, -4))).toBeNull();
  });

  it("waits for the closing fence and defaults to owner-only", () => {
    const text = fence(JSON.stringify({ question, options }));
    act(() => { renderer = TestRenderer.create(view(text.slice(0, -4), true, true)); });
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(1);
    act(() => renderer.update(view(text, true, true)));
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).toMatch(/Owner only|仅限所有者/);
  });

  it.each([
    [fence(source), false], [fence(source, "json"), true], [fence(source).slice(0, -4), true],
    [fence("{"), true], [fence("null"), true],
    ...[{ question: " ", options }, { question, options: ["A"] }, { question, options: ["A", " A "] },
      { question, options: ["A", 2] }, { question, options, owner_only: "false" },
      { question, options: ["A", "B".repeat(41)] }].map((value) => [fence(JSON.stringify(value)), true] as const),
  ] as const)("keeps the code block for %s (reply %s)", (text, reply) => {
    act(() => { renderer = TestRenderer.create(view(text, reply)); });
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(1);
  });
});
