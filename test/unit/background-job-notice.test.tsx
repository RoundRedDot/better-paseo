import React from "react";
import { Text } from "react-native";
import { describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: (props: object) => React.createElement("Icon", props) }));
vi.mock("../../client/ui/fade-in", () => ({ FadeIn: ({ children }: { children: React.ReactNode }) => children }));

const { NoticeCallout } = await import("../../client/components/notice-callout");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { getEnhancerPreferences, updateEnhancerPreferences } = await import("../../client/preferences");
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", foreground: "#111", foregroundMuted: "#777", accent: "#00f", accentForeground: "#fff", statusDanger: "#f00", border: "#ccc" } as Parameters<typeof buildThemeTokens>[0]);

describe("background job notice", () => {
  it.each([
    { compact: false, status: "has completed." },
    { compact: true, status: "has failed." },
  ])("shows the job status and reveals only its command (compact $compact)", ({ compact, status }) => {
    const command = "printf \"(done)\"";
    const message = `Background job bg_1 (${command}) ${status}`;
    const summary = `Background job bg_1 ${status}`;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(<NoticeCallout data={{ id: "n", level: "info", message }} tokens={tokens} compact={compact} />); });
    const button = renderer.root.findByProps({ accessibilityRole: "button" });
    const visibleText = () => renderer.root.findAllByType(Text)
      .map((node) => node.props.children)
      .filter((child) => typeof child === "string")
      .join(" ");
    expect(button.props["aria-expanded"]).toBe(false);
    expect(button.props.accessibilityLabel).toContain(message);
    expect(visibleText()).toBe(summary);
    act(() => { button.props.onPress(); });
    expect(button.props["aria-expanded"]).toBe(true);
    expect(visibleText()).toBe(`${summary} ${command}`);
    act(() => { button.props.onPress(); });
    expect(visibleText()).toBe(summary);
    act(() => { renderer.unmount(); });
  });

  it("keeps ordinary and unstructured job notices intact", () => {
    for (const message of ["A normal notification", "Background job bg_4 has completed."]) {
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => { renderer = TestRenderer.create(<NoticeCallout data={{ id: "n", level: "info", message }} tokens={tokens} />); });
      expect(JSON.stringify(renderer.toJSON())).toContain(message);
      expect(renderer.root.findAllByProps({ name: "ChevronRight" })).toHaveLength(0);
      act(() => { renderer.unmount(); });
    }
  });

  it("updates job labels when the plugin language changes, preserving the command", () => {
    const { language } = getEnhancerPreferences();
    const command = "git log -n 15 --oneline";
    const message = `Background job bg_1 (${command}) has completed.`;
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      act(() => {
        updateEnhancerPreferences({ language: "en" });
        renderer = TestRenderer.create(<NoticeCallout data={{ id: "n", level: "info", message }} tokens={tokens} />);
      });
      const button = renderer.root.findByProps({ accessibilityRole: "button" });
      act(() => { button.props.onPress(); });
      act(() => updateEnhancerPreferences({ language: "zh" }));
      expect(button.props.accessibilityLabel).toBe(`信息: 后台任务 bg_1 (${command}) 已完成`);
      expect(renderer.root.findAllByType(Text).map((node) => node.props.children))
        .toEqual(["后台任务", "bg_1", "已完成", command]);
      act(() => updateEnhancerPreferences({ language: "en" }));
      expect(button.props.accessibilityLabel).toBe(`Info: ${message}`);
    } finally {
      act(() => {
        renderer?.unmount();
        updateEnhancerPreferences({ language });
      });
    }
  });

  it("localizes status-only job notices without adding a command disclosure", () => {
    const { language } = getEnhancerPreferences();
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      act(() => {
        updateEnhancerPreferences({ language: "zh" });
        renderer = TestRenderer.create(<NoticeCallout data={{ id: "n", level: "warning", message: "Background job bg_2 cancelled" }} tokens={tokens} />);
      });
      expect(renderer.root.findAllByType(Text).map((node) => node.props.children))
        .toEqual(["后台任务 bg_2 已取消"]);
      expect(renderer.root.findAllByProps({ name: "ChevronRight" })).toHaveLength(0);
    } finally {
      act(() => {
        renderer?.unmount();
        updateEnhancerPreferences({ language });
      });
    }
  });
});
