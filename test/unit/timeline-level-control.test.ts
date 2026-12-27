import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { vi } from "vitest";
import "./helpers/quiet-renderer";
vi.mock("react-native", () => import("./helpers/rn-mock"));
const toast = { show: vi.fn(), error: vi.fn() };
vi.mock("@getpaseo/plugin/client/ui", () => ({
  ComposerPill: (props: unknown) => React.createElement("ComposerPill", props as never),
  Icon: (props: unknown) => React.createElement("Icon", props as never),
  useToast: () => toast,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, describe, expect, it } from "vitest";
import { StyleSheet } from "react-native";
import { MENU } from "../../client/ui/menu/menu-model";
import type { PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import {
  installTimelineLevelControl,
  parseTimelineLevelArgument,
  setTimelineLevelToast,
  timelineLevelStrings,
} from "../../client/timeline-level-control";
import { SETTINGS_STRINGS } from "../../client/i18n/settings-page-strings";
import { setSettingsTab, settingsTab } from "../../client/settings-tab";
import { DEFAULT_PREFERENCES, getEnhancerPreferences, resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";

type Item = { id: string; title: string; Component: React.ComponentType<{ openPopover(content: React.ComponentType<PluginComposerPillPopoverProps>): void }> };

function itemClient() {
  const commands: { name: string; onSubmit: (context: never) => void; removed: boolean }[] = [];
  const opened: string[] = [];
  const items = new Set<Item>();
  const addComposerPillItem = vi.fn((item: Item) => {
    items.add(item);
    return () => { items.delete(item); };
  });
  return {
    opened,
    openSettings(id: string) { opened.push(id); },
    commands, items, addComposerPillItem,
    addSlashCommand(contribution: { name: string; onSubmit: (context: never) => void }) {
      const entry = { ...contribution, removed: false };
      commands.push(entry);
      return () => {
        entry.removed = true;
      };
    },
  };
}

const MENU_THEME = { colors: { surface0: "#ffffff", surface1: "#f7f7f7", surface2: "#eeeeee", border: "#e5e5e5", foreground: "#111111", foregroundMuted: "#737373",
  accent: "#2f7d4f", accentForeground: "#ffffff", statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#c2412f" } };

function menuProps(compact: boolean, close = () => {}): PluginComposerPillPopoverProps {
  return { theme: MENU_THEME, layout: { compact, platform: "web" }, host: { id: "h", label: "h" },
    agentId: "a", workspaceId: "w", openScreen: vi.fn(), close };
}

function openMenu(client = itemClient()) {
  const remove = installTimelineLevelControl(client as never);
  const [item] = client.items;
  const openPopover = vi.fn<(content: React.ComponentType<PluginComposerPillPopoverProps>) => void>();
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(item!.Component, { openPopover })); });
  const pill = renderer.root.findByType("ComposerPill" as never).props;
  pill.onPress();
  act(() => renderer.unmount());
  remove();
  return { title: pill.title, label: pill.label, icon: pill.icon, Content: openPopover.mock.calls[0]![0] };
}

function menuItems({ Content }: { Content: React.ComponentType<PluginComposerPillPopoverProps> }, close = () => {}, compact = false) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(React.createElement(Content, menuProps(compact, close))); });
  const rows = renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "radio");
  const result = rows.map((node, index) => ({ id: ["simple", "standard", "detailed"][index], title: node.findAllByType("Text" as never)[0]!.props.children as string, description: node.findAllByType("Text" as never)[1]!.props.children as string,
    icon: node.findAllByType("Icon" as never)[0]!.props.name as string, checked: node.props.accessibilityState.checked as boolean, press: node.props.onPress as () => void }));
  const settings = renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === (getEnhancerPreferences().language === "zh" ? "聊天设置" : "Chat settings"))[0]!.props.onPress as () => void;
  act(() => renderer.unmount());
  return { rows: result, settings };
}

afterEach(() => {
  resetEnhancerPreferences();
  setTimelineLevelToast(null);
  vi.clearAllMocks();
});

describe("declarative agent steps pill", () => {
  it("registers one pill without reading agents", () => {
    updateEnhancerPreferences({ language: "en" });
    const client = itemClient();
    const remove = installTimelineLevelControl(client as never);
    expect(client.items.size).toBe(1);
    const [item] = client.items;
    expect(item).toMatchObject({ id: "better-paseo-timeline-level", title: "Agent steps" });
    const openPopover = vi.fn<(content: React.ComponentType<PluginComposerPillPopoverProps>) => void>();
    const command = client.commands.find((entry) => entry.name === "bp-timeline")!;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(item!.Component, { openPopover })); });
    const pill = () => renderer.root.findByType("ComposerPill" as never).props;
    expect(pill()).toMatchObject({ label: "Standard", title: "Agent steps", icon: "ListCollapse" });
    const first = pill();
    act(() => updateEnhancerPreferences({ chatEnabled: false }));
    expect(pill()).toBe(first);
    act(() => command.onSubmit({ args: "3", agent: { id: "a1", workspaceId: "w1" } } as never));
    expect(pill().label).toBe("Detailed");
    expect(toast.show).toHaveBeenCalledWith("Agent steps: Detailed");
    command.onSubmit({ args: "0", agent: { id: "a1", workspaceId: "w1" } } as never);
    expect(toast.error).toHaveBeenCalledWith("/bp-timeline 1 simple | 2 standard | 3 detailed");
    expect(client.addComposerPillItem).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
    updateEnhancerPreferences({ language: "zh" });
    expect([...client.items].map((item) => item.title)).toEqual(["工作过程"]);
    remove();
    expect(client.items.size).toBe(0);
    expect(command.removed).toBe(true);
    updateEnhancerPreferences({ language: "en" });
    expect(client.items.size).toBe(0);
  });

  it("opens the same menu from an empty chat and confirms changes without a timeline row", () => {
    updateEnhancerPreferences({ language: "zh" });
    const client = itemClient();
    const remove = installTimelineLevelControl(client as never);
    const [item] = client.items;
    expect(item).toBeDefined();
    const openPopover = vi.fn<(content: React.ComponentType<PluginComposerPillPopoverProps>) => void>();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(item!.Component, { openPopover })); });
    const pill = () => renderer.root.findByType("ComposerPill" as never).props;
    pill().onPress();
    const close = vi.fn();
    const Content = openPopover.mock.calls[0]![0];
    let menu!: TestRenderer.ReactTestRenderer;
    act(() => { menu = TestRenderer.create(React.createElement(Content, menuProps(true, close))); });
    const levels = menu.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "radio");
    act(() => levels[0]!.props.onPress());
    expect(close).toHaveBeenCalledOnce();
    expect(pill().label).toBe("简洁");
    expect(toast.show).toHaveBeenCalledWith("工作过程：简洁");
    menu.root.findByProps({ accessibilityLabel: "聊天设置" }).props.onPress();
    expect(client.opened).toEqual(["chat-presentation"]);
    act(() => { renderer.unmount(); menu.unmount(); });
    remove();
  });
});

describe("timeline level pill", () => {
  it.each(["en", "zh"] as const)("uses the same chat switch label in the menu and settings for %s", (language) => {
    expect(timelineLevelStrings({ ...DEFAULT_PREFERENCES, language }).chat).toBe(SETTINGS_STRINGS[language].chatEnabledTitle);
  });

  it.each([false, true])("draws the plugin's one menu row for compact=%s", (compact) => {
    const { Content } = openMenu();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Content, menuProps(compact))); });
    const rows = renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "radio");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      // A task card's menu row: 6 pt corner, a 44 two-line row (a finger's 44 on phones too).
      const style = StyleSheet.flatten(row.props.style);
      // Grown with the host's UI size, as every task board menu row is.
      expect(style.height).toBeGreaterThanOrEqual(MENU.detailRowHeight);
      expect(style).toMatchObject({ borderRadius: MENU.rowRadius, marginHorizontal: MENU.inset });
      expect(StyleSheet.flatten(row.findAllByType("Text" as never)[0]!.props.style).fontSize).toBeGreaterThanOrEqual(MENU.fontSize);
      expect(row.findAllByType("Icon" as never)[0]!.props.size).toBe(MENU.icon);
    }
    // The compact sheet header already carries the title, so the menu draws it only on wide layouts.
    const titles = renderer.root.findAll((node) => String(node.type) === "Text" && node.props.children === "Agent steps");
    expect(titles).toHaveLength(compact ? 0 : 1);
    const settings = renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Chat settings")[0]!;
    expect(settings.findByType("Icon" as never).props).toMatchObject({ name: "Settings", size: MENU.icon });
    const toggle = renderer.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "switch");
    const toggleStyle = StyleSheet.flatten(toggle.props.style);
    expect(toggleStyle.height).toBeGreaterThanOrEqual(compact ? 44 : MENU.rowHeight);
    expect(toggleStyle.borderRadius).toBe(MENU.rowRadius);
    const menu = renderer.root.findAll((node) => String(node.type) === "View" && node.props.testID === "timeline-level-menu")[0]!;
    // Wide: the host hands popovers a raw canvas, so the menu adds only its own vertical padding without negative margins.
    expect(menu.props.style).toEqual(compact ? undefined : { paddingVertical: MENU.padV });
    const children = menu.findAll((node) => String(node.type) === "Pressable" || (String(node.type) === "View" && node.props.testID === "chat-switch-divider"));
    const divider = children.find((node) => node.props.testID === "chat-switch-divider")!;
    expect(children.indexOf(divider)).toBeGreaterThan(children.indexOf(rows[2]!));
    expect(children.indexOf(toggle)).toBe(children.indexOf(divider) + 1);
    // Chat settings is the last row in both layouts, under the switch.
    expect(children.indexOf(settings)).toBe(children.indexOf(toggle) + 1);
    act(() => renderer.unmount());
  });

  it.each([false, true])("closes the popover and opens chat settings even after another tab was selected (compact=%s)", (compact) => {
    updateEnhancerPreferences({ language: "zh" });
    setSettingsTab("tasks");
    const client = itemClient();
    let closed = 0;
    menuItems(openMenu(client), () => { closed++; }, compact).settings();
    expect(closed).toBe(1);
    expect(client.opened).toEqual(["chat-presentation"]);
    expect(settingsTab()).toBe("display");
  });


  it("shows the current level and checks it in the menu", () => {
    updateEnhancerPreferences({ language: "zh" });
    const button = openMenu();
    expect(button.title).toBe("工作过程");
    expect(button.label).toBe("标准");
    expect(button.icon).toBe("ListCollapse");
    expect(menuItems(button).rows.map(({ id, title, description, icon }) => [id, title, description, icon])).toEqual([
      ["simple", "简洁", "只看对话和结果", "MessageSquareText"],
      ["standard", "标准", "汇总工作过程与文件改动", "FileText"],
      ["detailed", "详细", "显示每一步", "ListChecks"],
    ]);
  });

  it.each([false, true])("shows English descriptions in both layouts (compact=%s)", (compact) => {
    updateEnhancerPreferences({ language: "en" });
    const rows = menuItems(openMenu(), () => {}, compact).rows;
    expect(rows.map((row) => row.description)).toEqual(["Conversation and results", "Summarize work and file changes", "Every step"]);
  });

  it.each([false, true])("keeps the switch accessible and synchronized (compact=%s)", (compact) => {
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    const { Content } = openMenu();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(React.createElement(Content, menuProps(compact))); });
    const toggle = () => renderer.root.findByProps({ accessibilityRole: "switch" });
    const levels = () => renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "radio");
    expect(levels()).toHaveLength(3);
    expect(toggle().props.accessibilityState.checked).toBe(true);
    act(() => toggle().props.onPress());
    expect(getEnhancerPreferences().chatEnabled).toBe(false);
    expect(toggle().props.accessibilityState.checked).toBe(false);
    expect(levels()).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: "chat-switch-divider" })).toHaveLength(0);
    expect(renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Chat settings")).toHaveLength(1);
    expect(getEnhancerPreferences().timelineLevel).toBe("detailed");
    act(() => toggle().props.onPress());
    expect(toggle().props.accessibilityState.checked).toBe(true);
    expect(levels()).toHaveLength(3);
    expect(levels()[2]!.props.accessibilityState.checked).toBe(true);
    act(() => renderer.unmount());
  });
});

describe("/bp-timeline", () => {
  it("cycles with no argument and sets a named level in either language", () => {
    expect(parseTimelineLevelArgument("", "simple")).toBe("standard");
    expect(parseTimelineLevelArgument(" ", "standard")).toBe("detailed");
    expect(parseTimelineLevelArgument("", "detailed")).toBe("simple");
    expect(parseTimelineLevelArgument("Detailed", "simple")).toBe("detailed");
    expect(parseTimelineLevelArgument("简洁", "detailed")).toBe("simple");
    expect(parseTimelineLevelArgument("verbose", "standard")).toBeNull();
  });

  it("picks a level by its number in the menu", () => {
    expect(parseTimelineLevelArgument("1", "detailed")).toBe("simple");
    expect(parseTimelineLevelArgument(" 2 ", "simple")).toBe("standard");
    expect(parseTimelineLevelArgument("3", "simple")).toBe("detailed");
    expect(parseTimelineLevelArgument("0", "simple")).toBeNull();
    expect(parseTimelineLevelArgument("4", "simple")).toBeNull();
  });

  it("says which level it switched to, or how to use it", () => {
    updateEnhancerPreferences({ language: "zh" });
    const shown: string[] = [];
    const errors: string[] = [];
    setTimelineLevelToast({ show: (message) => shown.push(message), error: (message) => errors.push(message) });
    const client = itemClient();
    const remove = installTimelineLevelControl(client as never);
    const command = client.commands.find((entry) => entry.name === "bp-timeline")!;
    command.onSubmit({ args: "3", agent: { id: "a1", workspaceId: "w1" } } as never);
    expect(getEnhancerPreferences().timelineLevel).toBe("detailed");
    expect(shown).toEqual(["工作过程：详细"]);
    command.onSubmit({ args: "9", agent: { id: "a1", workspaceId: "w1" } } as never);
    expect(getEnhancerPreferences().timelineLevel).toBe("detailed");
    expect(errors).toEqual(["/bp-timeline 1 简洁 | 2 标准 | 3 详细"]);
    remove();
    setTimelineLevelToast(null);
  });
});
