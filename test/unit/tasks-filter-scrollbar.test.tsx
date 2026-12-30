vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => undefined }));
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import { Animated, LayoutAnimation, StyleSheet } from "react-native";
import "./helpers/quiet-renderer";

vi.mock("react-native", async () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { ScrollView: rn.ScrollView, TextInput: rn.TextInput, Icon: () => null };
});
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => ({}), useRpc: () => vi.fn() }));
// Each render of the sheet body draws its done-range segments once: counting them counts the body's renders.
const sheetRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../client/tasks/board/board-parts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/tasks/board/board-parts")>();
  return {
    ...actual,
    WindowSegments: (props: Parameters<typeof actual.WindowSegments>[0]) => {
      sheetRenders.count++;
      return actual.WindowSegments(props);
    },
  };
});

import { FilterSheetBody } from "../../client/tasks/board/filter-sheet";
import { EMPTY_PARAMS, type BoardParams } from "../../client/tasks/board/params";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import type { FilterOptions } from "../../client/tasks/board/filter-options";
import type { BoardController } from "../../client/tasks/board/use-board";
import { setTasksSettingsOpener } from "../../client/tasks/board/enabled";

const theme = {
  colors: {
    surface0: "#ffffff", surface1: "#fafafa", surface2: "#eeeeee", border: "#dddddd",
    foreground: "#111111", foregroundMuted: "#777777", accent: "#20744a", accentForeground: "#ffffff",
    statusSuccess: "#20744a", statusWarning: "#aa7700", statusDanger: "#dd3333",
  },
};
const board = {
  params: EMPTY_PARAMS, hosts: { options: [], merged: false }, defaults: { hideSubtasks: false, doneWindow: "24h" }, strings: BOARD_STRINGS.en,
  showEmptyGroups: false, total: 0, tasks: { requestProjectIcon() {} }, setParams() {},
} as unknown as BoardController;

let renderer: TestRenderer.ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  setTasksSettingsOpener(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function render(controller = board, options: FilterOptions = { agents: [], labels: [], workspaceGroups: [] }) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  act(() => {
    renderer = TestRenderer.create(<FilterSheetBody board={controller} theme={theme} options={options} onDone={() => {}} />);
  });
  return renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-scroll");
}

describe("filter sheet reset", () => {
  it("closes the sheet and opens Tasks settings from the footer", () => {
    const calls: string[] = [];
    setTasksSettingsOpener(() => calls.push("settings"));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act(() => {
      renderer = TestRenderer.create(<FilterSheetBody board={board} theme={theme} options={{ agents: [], labels: [], workspaceGroups: [] }} onDone={() => calls.push("close")} />);
    });
    const button = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-settings");
    expect(button.props.accessibilityLabel).toBe(BOARD_STRINGS.en.openSettings);
    const footer = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-footer");
    expect(footer.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button").map((node) => node.props.testID)).toEqual(["filter-sheet-reset", undefined, "filter-sheet-settings"]);
    expect(button.findAll((node) => (node.type as unknown) === "Text").map((node) => node.children.join(""))).toContain("Settings");
    act(() => button.props.onPress());
    expect(calls).toEqual(["close", "settings"]);
  });

  it.each(["ios", "android", "web"])("clears active filters and keeps sorting on %s", (os) => {
    vi.stubGlobal("__rnMockOS", os);
    const params: BoardParams = {
      ...EMPTY_PARAMS, query: "监控", providers: ["codex"], labels: ["linear"], workspaceIds: ["workspace"],
      doneWindow: "7d", sort: { key: "title", direction: "asc" },
    };
    const setParams = vi.fn();
    const scroll = render({ ...board, params, setParams });
    const reset = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-reset");
    expect(scroll.findAll((node) => node === reset)).toHaveLength(0);
    expect(renderer!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-clear-all")).toHaveLength(0);
    act(() => reset.props.onPress());
    expect(setParams).toHaveBeenCalledOnce();
    expect(setParams.mock.calls[0]![0](params)).toEqual({ ...EMPTY_PARAMS, sort: params.sort });
  });
});

describe("filter sheet groups", () => {
  it.each([
    { phone: false, dark: false },
    { phone: false, dark: true },
    { phone: true, dark: false },
    { phone: true, dark: true },
  ])("matches the modal surface for the sticky workspace header ($phone, dark: $dark)", ({ phone, dark }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const palette = dark ? { ...theme, colors: { ...theme.colors, surface0: "#181818", surface1: "#202020" } } : theme;
    act(() => {
      renderer = TestRenderer.create(<FilterSheetBody board={board} theme={palette} options={{ agents: [], labels: [], workspaceGroups: [] }} phone={phone} onDone={() => {}} />);
    });
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    const background = phone ? palette.colors.surface0 : palette.colors.surface1;
    expect(find("filter-sheet-scroll").props.stickyHeaderIndices).toEqual([1, 3, 5]);
    expect(find("filter-sheet-workspace-header").props.style.backgroundColor).toBe(background);
    act(() => find("filter-sheet-workspaces-toggle").props.onPress());
    expect(find("filter-sheet-workspace-header").props.style.backgroundColor).toBe(background);
  });

  it("places lane width and time range between switches and agents on the board filter panel", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act(() => {
      renderer = TestRenderer.create(<FilterSheetBody board={board} theme={theme} options={{ agents: [], labels: [], workspaceGroups: [] }} showEmptyGroupsToggle laneWidth={{ value: "default", onChange() {} }} onDone={() => {}} />);
    });
    const ids = renderer!.root.findAll((node) => typeof node.type === "string" && ["filter-sheet-subtasks", "filter-sheet-empty-groups", "filter-sheet-lane-width", "filter-sheet-range-toggle", "filter-sheet-agents-toggle"].includes(node.props.testID)).map((node) => node.props.testID);
    expect(ids).toEqual(["filter-sheet-subtasks", "filter-sheet-lane-width", "filter-sheet-range-toggle", "filter-sheet-agents-toggle", "filter-sheet-empty-groups"]);
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    expect(find("filter-sheet-lane-width").findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "radio")).toHaveLength(3);
    expect(find("filter-sheet-range-toggle").props.accessibilityState.expanded).toBe(true);
    expect(find("filter-sheet-range-content").props.accessibilityElementsHidden).toBe(false);
    for (const group of ["agents", "projects", "workspaces", "labels", "sort-group"]) expect(find(`filter-sheet-${group}-toggle`).props.accessibilityState.expanded).toBe(false);
    act(() => find("filter-sheet-range-toggle").props.onPress());
    expect(find("filter-sheet-range-content").props.accessibilityElementsHidden).toBe(true);
    act(() => find("filter-sheet-range-toggle").props.onPress());
    expect(find("filter-sheet-range-toggle").props.accessibilityState.expanded).toBe(true);
  });

  it("folds the time range, sort and workspaces independently without changing filters", () => {
    const setParams = vi.fn();
    render({ ...board, setParams }, {
      agents: [], labels: [],
      workspaceGroups: [{ projectId: "p", projectName: "Project", items: [{ id: "w", label: "main", count: 1, on: true }] }] as FilterOptions["workspaceGroups"],
    });
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    expect(find("filter-sheet-workspaces").props.style.paddingBottom).toBe(0);
    act(() => find("filter-sheet-workspaces-toggle").props.onPress());
    expect(find("filter-sheet-workspaces").props.style.paddingBottom).toBe(8);
    act(() => find("filter-sheet-workspaces-toggle").props.onPress());
    for (const group of ["range", "sort-group", "workspaces"]) {
      const toggle = find(`filter-sheet-${group}-toggle`);
      expect(toggle.props.accessibilityState.expanded).toBe(false);
      act(() => toggle.props.onPress());
      expect(toggle.props.accessibilityState.expanded).toBe(true);
      act(() => toggle.props.onPress());
      expect(toggle.props.accessibilityState.expanded).toBe(false);
    }
    expect(find("filter-sheet-range-content").props.accessibilityElementsHidden).toBe(true);
    expect(find("filter-sheet-sort-group-content").props.accessibilityElementsHidden).toBe(true);
    expect(renderer!.root.findAll((node) => node.props.testID === "filter-sheet-search")).toHaveLength(0);
    act(() => find("filter-sheet-workspaces-toggle").props.onPress());
    expect(find("filter-sheet-search")).toBeDefined();
    expect(renderer!.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox")[0]!.props.accessibilityState.checked).toBe(true);
    expect(setParams).not.toHaveBeenCalled();
  });

  it("folds each group independently without changing selected filters", () => {
    const params = { ...EMPTY_PARAMS, providers: ["codex"], labels: ["bug"] };
    const setParams = vi.fn();
    const timing = vi.spyOn(Animated, "timing");
    render({ ...board, params, setParams }, {
      agents: [{ id: "codex", label: "Codex", count: 1, on: true }],
      labels: [{ id: "bug", label: "bug", count: 1, on: true }],
      workspaceGroups: [],
    });
    const toggle = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    const choices = () => renderer!.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox");
    expect(choices()).toHaveLength(2);
    act(() => toggle("filter-sheet-agents-toggle").props.onPress());
    act(() => toggle("filter-sheet-labels-toggle").props.onPress());
    act(() => toggle("filter-sheet-agents-toggle").props.onPress());
    expect(toggle("filter-sheet-agents-toggle").props.accessibilityState.expanded).toBe(false);
    expect(toggle("filter-sheet-labels-toggle").props.accessibilityState.expanded).toBe(true);
    expect(toggle("filter-sheet-agents-content").props.accessibilityElementsHidden).toBe(true);
    expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 0, duration: 140, useNativeDriver: true }));
    act(() => toggle("filter-sheet-labels-toggle").props.onPress());
    expect(choices()).toHaveLength(2);
    act(() => toggle("filter-sheet-agents-toggle").props.onPress());
    act(() => toggle("filter-sheet-labels-toggle").props.onPress());
    expect(choices()).toHaveLength(2);
    expect(choices().every((choice) => choice.props.accessibilityState.checked)).toBe(true);
    expect(setParams).not.toHaveBeenCalled();
    expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, duration: 180 }));
    timing.mockRestore();
  });
});

describe("filter sheet fold motion", () => {
  it("configures the native layout transaction before the group's state flips, and fades on the native driver", () => {
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    const seen: string[] = [];
    // The transaction must be configured while the committed tree still shows the old state.
    const configure = vi.spyOn(LayoutAnimation, "configureNext").mockImplementation((config) => { seen.push(`${(config as { duration: number }).duration}:${find("filter-sheet-agents-toggle").props.accessibilityState.expanded}`); });
    const timing = vi.spyOn(Animated, "timing");
    render(board, { agents: [{ id: "codex", label: "Codex", count: 1, on: false }], labels: [], workspaceGroups: [] });
    const content = () => find("filter-sheet-agents-content");
    expect(StyleSheet.flatten(content().props.style)).toMatchObject({ height: 0, overflow: "hidden" });
    act(() => find("filter-sheet-agents-toggle").props.onPress());
    expect(seen).toEqual(["180:false"]);
    expect(find("filter-sheet-agents-toggle").props.accessibilityState.expanded).toBe(true);
    // Height follows the state directly: no JS-driven height animation.
    expect(StyleSheet.flatten(content().props.style).height).toBeUndefined();
    expect(timing.mock.calls.every(([, config]) => (config as { useNativeDriver: boolean }).useNativeDriver)).toBe(true);
    act(() => find("filter-sheet-agents-toggle").props.onPress());
    expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({ duration: 140 }));
    expect(StyleSheet.flatten(content().props.style).height).toBe(0);
    configure.mockRestore();
    timing.mockRestore();
  });

  it("keeps the measured height animation on web, where no layout transaction exists", () => {
    vi.stubGlobal("__rnMockOS", "web");
    const configure = vi.spyOn(LayoutAnimation, "configureNext");
    const timing = vi.spyOn(Animated, "timing");
    render(board, { agents: [{ id: "codex", label: "Codex", count: 1, on: false }], labels: [], workspaceGroups: [] });
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    act(() => find("filter-sheet-agents-toggle").props.onPress());
    expect(configure).not.toHaveBeenCalled();
    expect(timing).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ toValue: 1, duration: 180, useNativeDriver: false }));
    configure.mockRestore();
    timing.mockRestore();
  });

  it("does not configure a layout transaction with reduced motion", async () => {
    const motion = await import("../../client/ui/use-reduced-motion");
    const reduced = vi.spyOn(motion, "useReducedMotion").mockReturnValue(true);
    const configure = vi.spyOn(LayoutAnimation, "configureNext");
    render(board, { agents: [], labels: [], workspaceGroups: [] });
    act(() => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-agents-toggle").props.onPress());
    expect(configure).not.toHaveBeenCalled();
    configure.mockRestore();
    reduced.mockRestore();
  });
});

describe("filter sheet row highlight", () => {
  it.each([true, false])("draws group titles, switches and sort rows as a rounded rectangle that bleeds past the content edge (phone: %s)", (phone) => {
    act(() => {
      renderer = TestRenderer.create(<FilterSheetBody board={board} theme={theme} options={{ agents: [], labels: [], workspaceGroups: [] }} phone={phone} showEmptyGroupsToggle onDone={() => {}} />);
    });
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    act(() => find("filter-sheet-sort-group-toggle").props.onPress());
    const pressable = (match: (props: Record<string, unknown>) => boolean) => renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" && match(node.props))[0]!;
    const rows = [
      ...["filter-sheet-agents-toggle", "filter-sheet-workspaces-toggle", "filter-sheet-empty-groups"].map((id) => pressable((props) => props.testID === id)),
      pressable((props) => props.accessibilityRole === "menuitem"),
    ];
    for (const row of rows) {
      expect(StyleSheet.flatten(row.props.style)).toMatchObject({ marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 6 });
    }
    // A fold's clip widens by the same bleed so the rows inside keep their corners.
    expect(StyleSheet.flatten(find("filter-sheet-sort-group-content").props.style).marginHorizontal).toBe(-8);
    // The phone sheet's content line and the narrow web panel's padding are both 16.
    expect(StyleSheet.flatten(find("filter-sheet-workspace-header").props.style).paddingHorizontal).toBe(16);
    expect(StyleSheet.flatten(find("filter-sheet-footer").props.style).paddingHorizontal).toBe(16);
  });
});

describe("filter sheet group folding cost", () => {
  it("folds a group and follows its height change without rendering the rest of the sheet", () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const scrollTo = vi.fn();
    const options: FilterOptions = {
      agents: [{ id: "codex", label: "Codex", count: 1, on: false }],
      labels: [{ id: "bug", label: "bug", count: 1, on: false }],
      workspaceGroups: [{ projectId: "p", projectName: "Project", items: [{ id: "w", label: "main", count: 1, on: false }] }] as FilterOptions["workspaceGroups"],
    };
    act(() => {
      renderer = TestRenderer.create(<FilterSheetBody board={board} theme={theme} options={options} onDone={() => {}} />, { createNodeMock: () => ({ scrollTo }) });
    });
    const find = (match: (props: Record<string, unknown>) => boolean) => renderer!.root.find((node) => typeof node.type === "string" && match(node.props));
    const before = sheetRenders.count;
    expect(before).toBeGreaterThan(0);

    act(() => (find((props) => props.testID === "filter-sheet-agents-toggle").props.onPress as () => void)());
    act(() => (find((props) => props.testID === "filter-sheet-agents-toggle").props.onPress as () => void)());
    expect(find((props) => props.testID === "filter-sheet-agents-toggle").props.accessibilityState).toEqual({ expanded: false });
    // While the group folds, the block above the workspaces reports a new height on every frame.
    const top = find((props) => !props.testID && typeof props.onLayout === "function" && (props.style as { paddingHorizontal?: number } | undefined)?.paddingHorizontal === 16);
    for (const height of [520, 470, 430]) act(() => (top.props.onLayout as (event: unknown) => void)({ nativeEvent: { layout: { height } } }));
    expect(sheetRenders.count).toBe(before);

    act(() => (find((props) => props.testID === "filter-sheet-workspace-header").props.onLayout as (event: unknown) => void)({ nativeEvent: { layout: { y: 430 } } }));
    // The search still scrolls to where the workspaces start now.
    act(() => (find((props) => props.testID === "filter-sheet-workspaces-toggle").props.onPress as () => void)());
    const field = find((props) => props.accessibilityLabel === BOARD_STRINGS.en.sheetSearch);
    act(() => (field.props.onFocus as () => void)());
    act(() => {
      vi.runAllTimers();
    });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 430, animated: true });
  });
});

describe("project filter", () => {
  it("follows desktop order, searches names and paths, and selects all project workspaces", () => {
    const setParams = vi.fn();
    render({ ...board, strings: BOARD_STRINGS.zh, setParams }, {
      agents: [], labels: [], workspaceGroups: [
        { projectId: "p", projectName: "Alpha", projectKey: null, projectIcon: null, projectPath: "/code/payments", items: [{ id: "a", label: "main", count: 1, on: false }, { id: "b", label: "other", count: 0, on: false }] },
        { projectId: "q", projectName: "Beta", projectKey: null, projectIcon: null, projectPath: "/code/other", items: [{ id: "c", label: "main", count: 1, on: false }] },
      ],
    });
    const find = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    const order = renderer!.root.findAll((node) => typeof node.type === "string" && ["filter-sheet-agents-toggle", "filter-sheet-projects-toggle", "filter-sheet-workspaces-toggle", "filter-sheet-labels-toggle"].includes(node.props.testID)).map((node) => node.props.testID);
    expect(order).toEqual(["filter-sheet-agents-toggle", "filter-sheet-labels-toggle", "filter-sheet-projects-toggle", "filter-sheet-workspaces-toggle"]);
    expect(find("filter-sheet-projects-toggle").props.accessibilityLabel).toBe("项目");
    act(() => find("filter-sheet-projects-toggle").props.onPress());
    const input = find("filter-sheet-project-header").find((node) => typeof node.type === "string" && node.props.accessibilityLabel === BOARD_STRINGS.zh.sheetSearch);
    act(() => input.props.onChangeText("payments"));
    const choices = find("filter-sheet-projects").findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox");
    expect(choices).toHaveLength(1);
    act(() => choices[0]!.props.onPress());
    expect(setParams.mock.calls[0]![0](EMPTY_PARAMS).workspaceIds).toEqual(["a", "b"]);
  });
});

describe("filter sheet scrollbar", () => {
  it("starts hidden on web, stays visible through scrolling, and hides after the last scroll", () => {
    vi.useFakeTimers();
    vi.stubGlobal("__rnMockOS", "web");
    const listeners = new Map<string, EventListener>();
    const styles = new Map<string, { id: string; textContent: string; remove(): void }>();
    vi.stubGlobal("document", {
      getElementById: (id: string) => styles.get(id),
      createElement: () => ({ id: "", textContent: "", remove() { styles.delete(this.id); } }),
      head: { appendChild: (style: { id: string; textContent: string; remove(): void }) => styles.set(style.id, style) },
      addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    });
    class Element {
      attrs = new Map<string, string>();
      hasAttribute(name: string) { return this.attrs.has(name); }
      setAttribute(name: string, value: string) { this.attrs.set(name, value); }
      removeAttribute(name: string) { this.attrs.delete(name); }
    }
    vi.stubGlobal("Element", Element);

    const scroll = render();
    expect(scroll.props.showsVerticalScrollIndicator).toBe(true);
    expect(scroll.props.dataSet).toEqual({ bcdetails: "inset" });
    const element = new Element();
    element.setAttribute("data-bcdetails", scroll.props.dataSet.bcdetails);
    const css = styles.get("better-paseo-lane-scrollbar")!.textContent;
    expect(css).toMatch(/\[data-bcdetails="inset"\] \{[^}]*--bc-scroll-thumb: transparent;/);
    expect(css).toContain('[data-bcdetails="inset"][data-bcscrolling]');
    expect(css).toContain('[data-bcdetails="inset"][data-bcscrolling]::-webkit-scrollbar-thumb:hover');
    expect(css).not.toContain('[data-bcdetails="inset"]::-webkit-scrollbar-thumb:hover');
    expect(css).toMatch(/\[data-bcdetailchat\] \[data-testid="agent-chat-scroll"\] > div \{[^}]*padding-left: 4px !important;[^}]*padding-right: 8px !important;/);
    expect(css).not.toContain('[data-testid="chat-outline-rail"]');
    expect(css).toMatch(/\[data-bcdetailchat\] \[data-chat-rail-active="true"\] \{[^}]*--paseo-chat-rail-left: 44px !important;[^}]*--paseo-chat-rail-right: 44px !important;/);
    expect(css).toMatch(/\[data-bcdetailchat\] \[data-chat-rail-active="true"\] \[data-testid="agent-chat-scroll"\] > div \{[^}]*padding-left: 44px !important;[^}]*padding-right: 44px !important;/);
    expect(element.hasAttribute("data-bcscrolling")).toBe(false);

    const scrollEvent = () => listeners.get("scroll")!({ target: element } as unknown as Event);
    scrollEvent();
    expect(element.hasAttribute("data-bcscrolling")).toBe(true);
    vi.advanceTimersByTime(700);
    scrollEvent();
    vi.advanceTimersByTime(799);
    expect(element.hasAttribute("data-bcscrolling")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(element.hasAttribute("data-bcscrolling")).toBe(false);

    // Each details column has its own idle timer; scrolling one leaves the other hidden.
    const other = new Element();
    other.setAttribute("data-bcdetails", "inset");
    scrollEvent();
    expect(other.hasAttribute("data-bcscrolling")).toBe(false);
    vi.advanceTimersByTime(300);
    listeners.get("scroll")!({ target: other } as unknown as Event);
    vi.advanceTimersByTime(500);
    expect(element.hasAttribute("data-bcscrolling")).toBe(false);
    expect(other.hasAttribute("data-bcscrolling")).toBe(true);
    vi.advanceTimersByTime(300);
    expect(other.hasAttribute("data-bcscrolling")).toBe(false);

    const footer = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-footer");
    expect(scroll.findAll((node) => node === footer)).toHaveLength(0);
    act(() => renderer!.unmount());
    renderer = undefined;
    expect(listeners.has("scroll")).toBe(false);
    expect(styles.size).toBe(0);
  });

  it.each(["ios", "android"])("keeps the platform's transient indicator on %s", (os) => {
    vi.stubGlobal("__rnMockOS", os);
    const scroll = render();
    expect(scroll.props.showsVerticalScrollIndicator).toBe(true);
    expect(scroll.props.dataSet).toBeUndefined();
    expect(scroll.props.scrollIndicatorInsets).toEqual({ bottom: 8 });
  });
});

describe("filter sheet hosts", () => {
  const hostOption = (id: string, label: string, on: boolean, online = true, count = 1) => ({ id, label, count, on, online, local: id === "own", glyph: "Server", color: "none" });
  const groups = () => renderer!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-hosts-toggle");
  const content = () => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "filter-sheet-hosts-content");

  it("hides the host group with one configured host", () => {
    render({ ...board, hosts: { options: [hostOption("own", "This Mac", false)], merged: false } } as unknown as BoardController);
    expect(groups()).toHaveLength(0);
  });

  it("lists every host before the Agent group, and picks one", () => {
    let params: BoardParams = EMPTY_PARAMS;
    const controller = {
      ...board,
      hosts: { options: [hostOption("own", "This Mac", false), hostOption("studio", "Studio", false, false), hostOption("laptop", "Laptop", false)], merged: true },
      setParams: (update: (current: BoardParams) => BoardParams) => { params = update(params); },
    } as unknown as BoardController;
    // The sheet lists every configured host, a host with no card too, with Show all off.
    render(controller, { agents: [], labels: [], workspaceGroups: [], hosts: [hostOption("own", "This Mac", false), hostOption("studio", "Studio", false, false), hostOption("laptop", "Laptop", false, true, 0)] });
    expect(groups()).toHaveLength(1);
    const ids = renderer!.root.findAll((node) => typeof node.type === "string" && /^filter-sheet-(hosts|agents)-toggle$/.test(node.props.testID ?? "")).map((node) => node.props.testID);
    expect(ids).toEqual(["filter-sheet-hosts-toggle", "filter-sheet-agents-toggle"]);
    act(() => groups()[0]!.props.onPress());
    const chips = content().findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox");
    expect(chips.map((chip) => chip.findAll((node) => (node.type as unknown) === "Text").map((node) => node.children.join("")).join(""))).toEqual(["This Mac", `Studio · ${BOARD_STRINGS.en.hostOffline}`, "Laptop"]);
    act(() => chips[1]!.props.onPress());
    expect(params.hosts).toEqual(["studio"]);
  });
});
