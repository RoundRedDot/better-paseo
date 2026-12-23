import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon", copyText: async () => true, useToast: () => ({ show() {}, error() {}, success() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ status: "loading" }), usePaseo: () => null, useRpc: () => async () => null,
}));

import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { turnPhaseTag } from "../../client/components/markdown/turn-phase";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { updateEnhancerPreferences } from "../../client/preferences";
import { hostChildren, measureHostTree } from "./helpers/yoga-host-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});
const platform = globalThis as { __rnMockOS?: string };
let renderer: ReturnType<typeof TestRenderer.create>;
afterEach(() => {
  act(() => renderer?.unmount());
  delete platform.__rnMockOS;
  act(() => updateEnhancerPreferences({ language: "system" }));
});

function render(text: string, options: { assistantReply?: boolean; codexDirectives?: boolean; firstBlock?: boolean; streaming?: boolean } = {}) {
  act(() => {
    renderer = TestRenderer.create(React.createElement(MarkdownView, {
      text, tokens, variant: "document", replyGutter: 28, assistantReply: options.assistantReply ?? true, codexDirectives: options.codexDirectives ?? false,
      firstBlock: options.firstBlock, streaming: options.streaming,
    }));
  });
  return renderer;
}
const chips = () => renderer.root.findAll((node) => node.props.testID === "turn-phase-chip" && String(node.type) === "View");
const drawn = () => JSON.stringify(renderer.toJSON());

describe("turnPhaseTag", () => {
  it.each([
    ["[进度]\n还在跑", "progress", "还在跑"],
    ["[待确认]\n要继续吗？", "pending", "要继续吗？"],
    ["[完成] 录屏已上传。", "done", "录屏已上传。"],
    ["[异常]\r\n部署失败", "failed", "部署失败"],
    ["  [完成]  \n正文", "done", "正文"],
    ["[完成]", "done", ""],
  ])("reads %j", (raw, phase, rest) => {
    expect(turnPhaseTag(raw)).toEqual({ phase, rest });
  });

  it.each(["[完成]正文", "[完成了] 正文", "[done] text", "正文 [完成]", "    [完成] 代码缩进", "\\[完成] 转义"])("ignores %j", (raw) => {
    expect(turnPhaseTag(raw)).toBeNull();
  });
});

describe("turn phase chip in a reply", () => {
  it.each(["ios", "android", "web"])("draws the tag as a chip above the body on %s", (os) => {
    platform.__rnMockOS = os;
    act(() => updateEnhancerPreferences({ language: "zh" }));
    render("[完成]\n录屏和客户端日志都已经挂到 **ACME-123**。\n\n- 第二段");
    expect(chips()).toHaveLength(1);
    expect(chips()[0]!.props.accessibilityLabel).toBe("已完成");
    expect(drawn()).not.toContain("[完成]");
    expect(drawn()).toContain("录屏和客户端日志都已经挂到");
    expect(drawn()).toContain("ACME");
    expect(drawn()).toContain("第二段");
    // The body sits close under the chip instead of a whole block gap below it.
    expect(chips()[0]!.props.style.marginBottom).toBeLessThan(0);
  });

  it.each(["ios", "android", "web"])("lays the body out below the chip, not over it, on %s", (os) => {
    // On phones the block selection wraps the chip and the body in a View
    // without the root's gap; the chip's pull-up then sank the body into it.
    platform.__rnMockOS = os;
    render("[完成]\n好的，就保留已合进远程的完整版。");
    const root = hostChildren(renderer.root)[0]!;
    const frames = measureHostTree(root, { width: 360 });
    const chip = frames.get(chips()[0]!)!;
    let column = chips()[0]!.parent!;
    while (typeof column.type !== "string") column = column.parent!;
    const body = hostChildren(column).find((node) => node !== chips()[0]!)!;
    expect(body).toBeDefined();
    expect(frames.get(body)!.top - (chip.top + chip.height)).toBe(6);
  });

  it.each([
    ["en", ["In progress", "Needs confirmation", "Done", "Failed"]],
    ["zh", ["进行中", "待确认", "已完成", "异常"]],
  ] as const)("labels the chip in the %s settings language", (language, labels) => {
    act(() => updateEnhancerPreferences({ language }));
    ["进度", "待确认", "完成", "异常"].forEach((tag, index) => {
      render(`[${tag}]\n正文`);
      const chip = chips()[0]!;
      expect(chip.props.accessibilityLabel).toBe(labels[index]);
      expect(chip.findAllByProps({ testID: "spinner-ring" }).length > 0).toBe(tag === "进度");
      expect(chip.findAll((node) => String(node.type) === "Text").map((node) => node.props.children)).toEqual([labels[index]]);
      act(() => renderer.unmount());
    });
  });

  it("keeps a space-separated tag's text and a tag the stream has just ended", () => {
    act(() => updateEnhancerPreferences({ language: "en" }));
    render("[异常] 部署失败，日志见下。");
    expect(chips()[0]!.props.accessibilityLabel).toBe("Failed");
    expect(drawn()).toContain("部署失败，日志见下。");
    act(() => renderer.unmount());
    render("[进度]\n正在", { streaming: true });
    expect(chips()).toHaveLength(1);
    expect(drawn()).toContain("正在");
  });

  it("keeps the body's own blocks when the tag stands alone on its paragraph", () => {
    render("[待确认]\n\n## 方案\n\n要继续吗？");
    expect(chips()).toHaveLength(1);
    expect(chips()[0]!.props.style.marginBottom).toBe(0);
    expect(drawn()).toContain("方案");
    expect(drawn()).toContain("要继续吗？");
  });

  it("leaves the tag as text outside a reply's opening", () => {
    render("先说明。\n\n[完成] 中间这一句");
    expect(chips()).toHaveLength(0);
    expect(drawn()).toMatch(/\\*\[完成\\*\] 中间这一句/);
    act(() => renderer.unmount());
    render("[完成] 续行", { firstBlock: false });
    expect(chips()).toHaveLength(0);
    act(() => renderer.unmount());
    render("[完成] 用户消息", { assistantReply: false });
    expect(chips()).toHaveLength(0);
    act(() => renderer.unmount());
    // Codex directives alone do not make prose a reply.
    render("[完成] 用户消息", { assistantReply: false, codexDirectives: true });
    expect(chips()).toHaveLength(0);
  });

  it.each([false, true])("draws the chip whatever the provider (Codex directives %s)", (codexDirectives) => {
    // The Feishu bridge drives Claude, Grok and other providers, not only Codex.
    act(() => updateEnhancerPreferences({ language: "zh" }));
    render("[完成] 你的专用模拟器建好了。", { codexDirectives });
    expect(chips()).toHaveLength(1);
    expect(chips()[0]!.props.accessibilityLabel).toBe("已完成");
    expect(drawn()).not.toContain("[完成]");
  });
});
