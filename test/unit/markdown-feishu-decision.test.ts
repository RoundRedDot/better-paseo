import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

const translate = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn(async (_text: string) => true));
const toastShow = vi.hoisted(() => vi.fn());
const insertIntoComposer = vi.hoisted(() => vi.fn(() => false));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon", copyText, useToast: () => ({ show: toastShow, error() {}, success() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ status: "loading" }), usePaseo: () => null,
  useRpc: ({ name }: { name: string }) => name === "translation.translate" ? translate : async () => null,
}));
vi.mock("../../client/components/selection-actions", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, insertIntoComposer };
});

import { SelectionTranslationContext } from "../../client/translation/selection";
import { publishTranslationSettings, reportTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";
import { resetTranslationStoreForTests } from "../../client/translation/store";
import { ChatComposerContext, NoComposerContext } from "../../client/ui/chat-composer";
import { splitFeishuQuestion } from "../../client/components/markdown/render/feishu-decision";
import { firstLinePosition } from "../../client/components/markdown/render/first-line";
import { StyleSheet } from "react-native";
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
const question = "第二次延期还没提交，现网余额没读到。下一步做哪件？";
const questionContext = "第二次延期还没提交，现网余额没读到。";
const questionPrompt = "下一步做哪件？";
const options = ["先查手机（推荐）", "先查桌面", "暂缓"];
const source = JSON.stringify({ question, options, owner_only: false });
const fence = (raw: string, lang = "feishu-decision") => "```" + lang + "\n" + raw + "\n```";
const view = (text: string, reply = true, streaming = false) =>
  React.createElement(MarkdownView, { text, tokens, variant: "document", replyGutter: reply ? 28 : undefined, streaming });
let renderer: ReturnType<typeof TestRenderer.create>;
const toolbarLabels = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "button")
  .map((node) => node.props.accessibilityLabel);
const optionNodes = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "radio");
const platform = globalThis as { __rnMockOS?: string };
afterEach(() => {
  act(() => renderer?.unmount());
  delete platform.__rnMockOS;
  resetTranslationSettingsStoreForTests();
  resetTranslationStoreForTests();
  vi.clearAllMocks();
});

describe("Feishu decision in a reply", () => {
  it("splits multi-sentence questions into leading context and final prompt", () => {
    expect(splitFeishuQuestion(question)).toEqual({ context: questionContext, prompt: questionPrompt });
    expect(splitFeishuQuestion("清掉测试服绑定吗？")).toEqual({ context: null, prompt: "清掉测试服绑定吗？" });
    expect(splitFeishuQuestion("先检查哪个平台？\n建议从手机开始。")).toEqual({
      context: null,
      prompt: "先检查哪个平台？\n建议从手机开始。",
    });
  });

  it.each(["ios", "android", "web"])("shows interactive radio choices in order and copies the original on %s", async (os) => {
    platform.__rnMockOS = os;
    act(() => { renderer = TestRenderer.create(view("Report.\n\n" + fence(source))); });
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(0);
    const texts = renderer.root.findAll((node) => String(node.type) === "Text").map((node) => node.props.children);
    expect(texts).toContain(questionContext);
    expect(texts).toContain(questionPrompt);
    for (const option of options) expect(texts).toContain(option);
    expect(optionNodes().map((node) => node.props.accessibilityLabel)).toEqual(options);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("owner_only");
    const buttons = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "button");
    expect(buttons().map((node) => node.props.accessibilityLabel)).toEqual(["Show raw data", "Copy code"]);
    await act(async () => { buttons()[1]!.props.onPress(); });
    expect(copyText).toHaveBeenCalledWith(source);
  });

  it("prefills the native host composer on choice press and falls back to clipboard when absent or suppressed", async () => {
    platform.__rnMockOS = "ios";
    const appendText = vi.fn(() => true);
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(ChatComposerContext.Provider, { value: { appendText } }, view(fence(source))),
      );
    });
    expect(optionNodes()[0]!.props.accessibilityState).toMatchObject({ selected: false, checked: false });
    await act(async () => { optionNodes()[0]!.props.onPress(); });
    expect(appendText).toHaveBeenCalledWith(`${options[0]}\n`);
    expect(toastShow).toHaveBeenCalledTimes(1);
    expect(copyText).not.toHaveBeenCalled();
    expect(optionNodes()[0]!.props.accessibilityState).toMatchObject({ selected: true, checked: true });

    // Inside a surface with NoComposerContext (e.g. Tasks details), copy instead of touching any composer.
    act(() => {
      renderer.update(
        React.createElement(
          NoComposerContext.Provider,
          { value: true },
          React.createElement(ChatComposerContext.Provider, { value: { appendText } }, view(fence(source))),
        ),
      );
    });
    await act(async () => { optionNodes()[1]!.props.onPress(); });
    expect(appendText).toHaveBeenCalledTimes(1);
    expect(copyText).toHaveBeenCalledWith(options[1]);
  });

  it("prefills the web DOM composer when available and copies otherwise", async () => {
    platform.__rnMockOS = "web";
    insertIntoComposer.mockReturnValueOnce(true);
    act(() => { renderer = TestRenderer.create(view(fence(source))); });
    await act(async () => { optionNodes()[2]!.props.onPress(); });
    expect(insertIntoComposer).toHaveBeenCalledWith(options[2], null, false);
    expect(toastShow).toHaveBeenCalledTimes(1);
    expect(copyText).not.toHaveBeenCalled();

    insertIntoComposer.mockReturnValueOnce(false);
    await act(async () => { optionNodes()[0]!.props.onPress(); });
    expect(copyText).toHaveBeenCalledWith(options[0]);
  });

  it.each(["ios", "android", "web"])("switches to the exact JSON and back on %s", async (os) => {
    platform.__rnMockOS = os;
    const singleQuestion = "清掉测试服绑定吗？";
    const original = JSON.stringify({ options, question: `  ${singleQuestion}  ` }, null, 2);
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
    expect(renderer.root.findAll((node) => String(node.type) === "Text" && node.props.children === singleQuestion)).toHaveLength(1);
  });

  it("offers translation consistently with translationOffered across loading, enabled, error, and disabled", () => {
    const scope = { agentId: "decision-test", kind: "assistant_message" as const, streaming: false };
    act(() => { renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, { value: scope }, view(fence(source)))); });
    const basic = ["Show raw data", "Copy code"];
    expect(toolbarLabels()).toEqual([...basic, "Translate"]);
    act(() => { publishTranslationSettings({ enabled: false }, "off"); });
    expect(toolbarLabels()).toEqual(basic);
    act(() => { publishTranslationSettings({ enabled: true }, "on"); });
    expect(toolbarLabels()).toEqual([...basic, "Translate"]);
    act(() => { reportTranslationSettings({ status: "error", error: "test error" }); });
    expect(toolbarLabels()).toEqual([...basic, "Translate"]);
    act(() => { publishTranslationSettings({ enabled: false }, "off-2"); });
    expect(toolbarLabels()).toEqual(basic);
  });

  it.each(["ios", "android", "web"])("translates only question and choices and preserves raw JSON and original option payload on %s", async (os) => {
    platform.__rnMockOS = os;
    const appendText = vi.fn(() => true);
    const scope = { agentId: "decision-test", kind: "assistant_message" as const, streaming: false };
    publishTranslationSettings({ enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "test-model" }, "on");
    translate.mockImplementation(async ({ text }) => ({ state: "done", translation: "Translated " + text,
      targetLanguageCode: "en", origin: "https://api.example.test", model: "test-model" }));
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(
          ChatComposerContext.Provider,
          { value: { appendText } },
          React.createElement(SelectionTranslationContext.Provider, { value: scope }, view(fence(source))),
        ),
      );
    });
    const buttons = (label: string) => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === label);
    const press = async (label: string) => { await act(async () => buttons(label)[0]!.props.onPress()); };
    expect(toolbarLabels()).toEqual(["Show raw data", "Copy code", "Translate"]);
    expect(translate).not.toHaveBeenCalled();
    await press("Translate");
    expect(toolbarLabels()).toEqual(["Show raw data", "Copy code", "Show original"]);
    expect(translate.mock.calls.map(([request]) => request.text)).toEqual([question, ...options]);
    const texts = () => renderer.root.findAll((node) => String(node.type) === "Text").map((node) => node.props.children);
    expect(texts()).toContain("Translated " + questionContext);
    expect(texts()).toContain(questionPrompt);
    for (const text of options) expect(texts()).toContain("Translated " + text);

    // Pressing a translated option still sends/copies the original decision option text.
    if (os === "web") insertIntoComposer.mockReturnValueOnce(true);
    await act(async () => { optionNodes()[0]!.props.onPress(); });
    if (os === "web") expect(insertIntoComposer).toHaveBeenCalledWith(options[0], null, false);
    else expect(appendText).toHaveBeenCalledWith(`${options[0]}\n`);

    await press("Copy code");
    expect(copyText).toHaveBeenCalledWith(source);
    await press("Show raw data");
    expect(renderer.root.findByType(SyntaxHighlightBlock).props.code).toBe(source);
    expect(buttons("Translate")).toHaveLength(0);
    expect(buttons("Show original")).toHaveLength(0);
    await press("Show questions");
    expect(texts()).toContain("Translated " + questionContext);
    await press("Show original");
    expect(texts()).toContain(questionContext);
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

  it("derives question, context, and choice text sizes from host typography instead of hardcoded pixels", () => {
    const renderWithContentSize = (contentSize: number, variant: "document" | "compact" | "terminal" = "document") => {
      const scaledTokens = buildThemeTokens(
        {
          surface0: "#fff", surface1: "#f5f5f5", surface2: "#eee", border: "#ddd",
          foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
          statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
        },
        undefined,
        { platform: "ios", theme: { fontSize: { base: 14, content: contentSize, code: 12 } } },
      );
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(MarkdownView, {
            text: fence(source),
            tokens: scaledTokens,
            variant,
            replyGutter: 28,
          }),
        );
      });
      const styleOf = (text: string) => {
        const node = renderer.root.find((candidate) => String(candidate.type) === "Text" && candidate.props.children === text);
        return StyleSheet.flatten(node.props.style);
      };
      const result = {
        context: styleOf(questionContext),
        prompt: styleOf(questionPrompt),
        option: styleOf(options[0]!),
      };
      act(() => renderer.unmount());
      return result;
    };

    platform.__rnMockOS = "ios";
    const small = renderWithContentSize(12);
    const smallMetrics = variantMetrics("document", 12);
    expect(small.prompt).toMatchObject({ fontSize: smallMetrics.bodySize, lineHeight: smallMetrics.bodyLineHeight });
    expect(small.context).toMatchObject({ fontSize: smallMetrics.cellSize, lineHeight: smallMetrics.cellLineHeight });
    expect(small.option).toMatchObject({ fontSize: smallMetrics.cellSize, lineHeight: smallMetrics.cellLineHeight });

    const large = renderWithContentSize(18);
    const largeMetrics = variantMetrics("document", 18);
    expect(large.prompt).toMatchObject({ fontSize: largeMetrics.bodySize, lineHeight: largeMetrics.bodyLineHeight });
    expect(large.context).toMatchObject({ fontSize: largeMetrics.cellSize, lineHeight: largeMetrics.cellLineHeight });
    expect(large.option).toMatchObject({ fontSize: largeMetrics.cellSize, lineHeight: largeMetrics.cellLineHeight });
    expect(large.prompt.fontSize).toBeGreaterThan(small.prompt.fontSize!);
    expect(large.option.fontSize).toBeGreaterThan(small.option.fontSize!);

    const terminal = renderWithContentSize(14, "terminal");
    const terminalMetrics = variantMetrics("terminal", 14);
    expect(terminal.prompt).toMatchObject({ fontSize: terminalMetrics.bodySize, lineHeight: terminalMetrics.bodyLineHeight });
    expect(terminal.option).toMatchObject({ fontSize: terminalMetrics.cellSize, lineHeight: terminalMetrics.cellLineHeight });

    // Android content text disables OS double-scaling just like prose blocks.
    platform.__rnMockOS = "android";
    const androidTokens = buildThemeTokens(
      {
        surface0: "#fff", surface1: "#f5f5f5", surface2: "#eee", border: "#ddd",
        foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
        statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
      },
      undefined,
      { platform: "android", theme: { fontSize: { base: 14, content: 14, code: 12 } } },
    );
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(MarkdownView, { text: fence(source), tokens: androidTokens, variant: "document", replyGutter: 28 }),
      );
    });
    const androidOption = renderer.root.find((candidate) => String(candidate.type) === "Text" && candidate.props.children === options[0]!);
    expect(androidOption.props.allowFontScaling).toBe(false);
  });

  it("waits for the closing fence and defaults to owner-only badge", () => {
    const text = fence(JSON.stringify({ question, options }));
    act(() => { renderer = TestRenderer.create(view(text.slice(0, -4), true, true)); });
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(1);
    act(() => renderer.update(view(text, true, true)));
    expect(renderer.root.findAllByType(SyntaxHighlightBlock)).toHaveLength(0);
    expect(renderer.root.findAll((node) => node.props.testID === "feishu-decision-owner-badge").length).toBeGreaterThan(0);
    expect(JSON.stringify(renderer.toJSON())).toMatch(/Owner only|仅所有者/);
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
