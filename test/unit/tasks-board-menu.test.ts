import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import "./helpers/quiet-renderer";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../../client/ui/use-reduced-motion", () => ({ useReducedMotion: () => motion.reduced }));
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const React = await import("react");
  return {
    Icon: (props: { name: string; color?: string }) => React.createElement("Icon", { name: props.name, color: props.color }),
    ScrollView: rn.ScrollView,
    TextInput: rn.TextInput,
  };
});

import { Dimensions, StyleSheet } from "react-native";
import { CascadeMenu, MenuBoundsContext } from "../../client/ui/menu/cascade-menu";
import { PointMenu } from "../../client/ui/menu/point-menu";
import { MENU, MENU_EDGE, MENU_FOCUS, filterMenuSections, layoutMenu, menuChrome, menuRowHeight, menuSearchHeight, menuWidth, menuKeyReducer, panelMaxHeight, selectableItems, submenuPlacement, type MenuItem, type MenuSection } from "../../client/ui/menu/menu-model";
import { SORT_GROUPS, SORT_ICONS, projectMenuSections, sortMenuSections } from "../../client/tasks/board/board-menus";
import { SORT_KEYS, type BoardSort } from "../../client/tasks/board/sort";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { mix } from "../../client/components/theme-tokens";
import { taskTokens } from "../../client/tasks/cards/tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIGHT = { surface0: "#ffffff", surface1: "#fafafa", surface2: "#f4f4f5", border: "#e4e4e7", foreground: "#09090b", foregroundMuted: "#71717a", accent: "#18181b", accentForeground: "#ffffff", statusSuccess: "#16a34a", statusWarning: "#d97706", statusDanger: "#dc2626" };
const DARK = { ...LIGHT, surface0: "#181B1A", surface1: "#1E2120", surface2: "#272A29", border: "#252B2A", foreground: "#fafafa", foregroundMuted: "#A1A5A4" };
const SEPIA = { ...LIGHT, surface0: "#fbf6ec", surface1: "#f5eedf", surface2: "#ede3cf", border: "#e2d6bf", foreground: "#3b2f20", foregroundMuted: "#7a6a55" };
const theme = (colors: Record<string, string>) => ({ colors }) as never;

function textOf(node: ReactTestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(textOf).join("");
}

it("uses touch row heights in both menu layout and scaled hit targets", () => {
  const item: MenuItem = { key: "touch", label: "View", minHeight: 44 };
  expect(menuRowHeight(item)).toBe(44);
  expect(menuRowHeight(item, 1.5)).toBe(66);
  const layout = layoutMenu([{ key: "touch", items: [item, { ...item, key: "next" }] }]);
  expect(layout.rows.map((row) => row.top)).toEqual([MENU.padV, MENU.padV + 44]);
  expect(layout.height).toBe(2 * MENU.padV + 88);
  expect(menuRowHeight({ key: "desktop", label: "View" })).toBe(MENU.rowHeight);
});

it.each([
  [280, 1, 800, 280],
  [280, 0.75, 800, 280],
  [280, 1.5, 800, 420],
  [280, 1.5, 300, 300],
  [220, 1.25, 400, 275],
])("sizes a %i pt dropdown at scale %s within %i pt", (base, scale, available, expected) => {
  expect(menuWidth(base, scale, available)).toBe(expected);
});

describe("the sort menu's structure", () => {
  const choose = vi.fn();
  const sections = (current: BoardSort | null, language: "en" | "zh" = "en") => sortMenuSections(current, BOARD_STRINGS[language], choose);

  it("groups the default, the names, the times and the amounts, every field with its icon and a submenu", () => {
    const groups = sections(null);
    expect(groups.map((group) => group.items.map((item) => item.key))).toEqual([["default"], ...SORT_GROUPS.map((keys) => [...keys])]);
    expect([...SORT_GROUPS.flat()].sort()).toEqual([...SORT_KEYS].sort());
    const [defaults, ...fields] = groups;
    expect(defaults!.items[0]).toMatchObject({ label: "Default order", icon: "ListOrdered", checked: true });
    expect(defaults!.items[0]!.submenu).toBeUndefined();
    for (const item of fields.flatMap((group) => group.items)) {
      expect(item.icon).toBe(SORT_ICONS[item.key as keyof typeof SORT_ICONS]);
      expect(item.submenu?.[0]?.items).toHaveLength(2);
    }
    expect(fields.flatMap((group) => group.items).map((item) => item.icon)).toEqual([
      "FolderGit2", "FolderKanban", "GitBranch", "Folder", "Type", "CalendarPlus", "History", "Gauge", "Timer",
    ]);
  });

  it("shows the active field's direction as a hint and checks it in the submenu", () => {
    const groups = sections({ key: "branch", direction: "desc" });
    const branch = groups[1]!.items.find((item) => item.key === "branch")!;
    expect(branch.hint).toBe("Z→A");
    expect(groups[1]!.items.filter((item) => item.hint)).toHaveLength(1);
    expect(groups[0]!.items[0]!.checked).toBe(false);
    expect(branch.submenu![0]!.items.map((item) => [item.label, item.icon, item.checked])).toEqual([
      ["A→Z", "ArrowDownAZ", false],
      ["Z→A", "ArrowUpZA", true],
    ]);
  });

  it("words and draws every field's directions", () => {
    const directions = (key: string, language: "en" | "zh" = "en") =>
      sections(null, language).flatMap((group) => group.items).find((item) => item.key === key)!.submenu![0]!.items.map((item) => `${item.label}:${item.icon}`);
    expect(directions("updated")).toEqual(["Newest first:ArrowDownWideNarrow", "Oldest first:ArrowUpNarrowWide"]);
    expect(directions("updated", "zh")).toEqual(["最新在前:ArrowDownWideNarrow", "最早在前:ArrowUpNarrowWide"]);
    expect(directions("context", "zh")).toEqual(["高→低:ArrowDownWideNarrow", "低→高:ArrowUpNarrowWide"]);
    expect(directions("duration")).toEqual(["Longest first:ArrowDownWideNarrow", "Shortest first:ArrowUpNarrowWide"]);
    expect(directions("duration", "zh")).toEqual(["长→短:ArrowDownWideNarrow", "短→长:ArrowUpNarrowWide"]);
  });

  it("selecting a direction chooses that sort", () => {
    choose.mockClear();
    const title = sections(null).flatMap((group) => group.items).find((item) => item.key === "title")!;
    title.submenu![0]!.items[1]!.onSelect!();
    expect(choose).toHaveBeenCalledWith({ key: "title", direction: "desc" });
  });
});

describe("menu geometry and keys", () => {
  const leaf = (key: string, extra: Partial<MenuItem> = {}): MenuItem => ({ key, label: key, ...extra });
  const sub: MenuSection[] = [{ key: "s", items: [leaf("s1"), leaf("s2")] }];
  const sections: MenuSection[] = [
    { key: "a", items: [leaf("one")] },
    { key: "b", title: "Group", items: [leaf("two", { submenu: sub }), leaf("off", { disabled: true }), leaf("three")] },
  ];

  it("selects menu-local keys, enters submenus and leaves disabled or search keys alone", () => {
    const top = [leaf("open", { shortcut: "Enter" }), leaf("off", { shortcut: "T", disabled: true }), leaf("filter", { shortcut: "F", submenu: sub })];
    const subs = [leaf("project", { shortcut: "P" }), leaf("workspace", { shortcut: "W" })];
    expect(menuKeyReducer(MENU_FOCUS, "Enter", top, null).effect).toEqual({ type: "select", level: 0, index: 0 });
    expect(menuKeyReducer(MENU_FOCUS, "t", top, null).handled).toBe(false);
    const opened = menuKeyReducer(MENU_FOCUS, "f", top, null);
    expect(opened.focus).toEqual({ level: 1, top: 2, sub: 0, open: 2 });
    expect(opened.effect).toBeNull();
    expect(menuKeyReducer(opened.focus, "w", top, subs).effect).toEqual({ type: "select", level: 1, index: 1 });
    expect(menuKeyReducer(opened.focus, "f", top, subs).handled).toBe(false);
    expect(menuKeyReducer(MENU_FOCUS, "f", top, null, false).handled).toBe(false);
    // Enter continues to activate the highlighted row, instead of always choosing Open.
    expect(menuKeyReducer({ ...MENU_FOCUS, top: 2 }, "Enter", top, null).focus.open).toBe(2);
  });

  it("places every row from Linear's fixed metrics", () => {
    const { rows, height } = layoutMenu(sections);
    const firstGroup = MENU.padV;
    const secondGroup = firstGroup + MENU.rowHeight + MENU.separatorGap * 2 + 1 + MENU.titleHeight;
    expect(rows.map((row) => [row.item.key, row.top])).toEqual([
      ["one", firstGroup],
      ["two", secondGroup],
      ["three", secondGroup + 2 * MENU.rowHeight],
    ]);
    expect(height).toBe(secondGroup + 3 * MENU.rowHeight + MENU.padV);
    expect(selectableItems(sections).map((item) => item.key)).toEqual(["one", "two", "three"]);
  });

  it("makes a row with a second line taller, and the rows below it move down", () => {
    const { rows, height } = layoutMenu([{ key: "p", items: [leaf("a", { detail: "~/a" }), leaf("b")] }]);
    expect(rows.map((row) => row.top)).toEqual([MENU.padV, MENU.padV + MENU.detailRowHeight]);
    expect(height).toBe(MENU.padV * 2 + MENU.detailRowHeight + MENU.rowHeight);
    expect(menuRowHeight(leaf("a", { detail: "~/a" }), 1.5)).toBe(Math.round(MENU.detailRowHeight * 1.5));
  });

  it("puts each project's folder under its name, home as ~ and a long middle folded", () => {
    const project = (id: string, projectPath: string | null) => {
      const group = { projectId: id, projectName: id, projectKey: null, projectIcon: null, projectPath, items: [] };
      return { id, label: id, count: 0, on: false, group };
    };
    const projects = [
      project("beautiful-chat", "/Users/alice/workspace/org/beautiful-chat"),
      project("srv", "/srv/app"),
      project("deep", "/Users/alice/workspace/clients/acme/services/billing"),
      project("none", null),
    ];
    const [section] = projectMenuSections({ workspaceGroups: [], projects, agents: [], labels: [] }, BOARD_STRINGS.en, "host", () => {}, "/Users/alice");
    expect(section!.items.map((item) => item.detail)).toEqual(["~/workspace/…/beautiful-chat", "/srv/app", "~/workspace/…/billing", undefined]);
  });

  it("keeps the folder of a project only another host lists whole, not shortened with this machine's home", () => {
    const group = { projectId: "shared", projectName: "shared", projectKey: null, projectIcon: null, projectPath: "/Users/alice/shared", projectPathForeign: true, items: [] };
    const projects = [{ id: "shared", label: "shared", count: 0, on: false, group }];
    const [section] = projectMenuSections({ workspaceGroups: [], projects, agents: [], labels: [] }, BOARD_STRINGS.en, "host", () => {}, "/Users/alice");
    expect(section!.items.map((item) => item.detail)).toEqual(["/Users/alice/shared"]);
  });

  it("searches the label, the detail and the group title, every word, ignoring case", () => {
    const groups: MenuSection[] = [
      {
        key: "bc",
        title: "beautiful-chat",
        items: [
          { key: "main", label: "main" },
          { key: "fix", label: "fix/menu-search" },
        ],
      },
      { key: "ide", title: "acmeshell", items: [{ key: "ios", label: "acmeshell_ios", detail: "~/workspace/…/acmeshell_ios" }] },
    ];
    const keys = (query: string) => filterMenuSections(groups, query).map((section) => `${section.key}:${section.items.map((item) => item.key).join(",")}`);
    expect(keys("")).toEqual(["bc:main,fix", "ide:ios"]);
    expect(keys("  ")).toEqual(["bc:main,fix", "ide:ios"]);
    // The group's title matches every row under it.
    expect(keys("Beautiful")).toEqual(["bc:main,fix"]);
    expect(keys("beautiful MAIN")).toEqual(["bc:main"]);
    // Only what the row shows: a folder folded into "…/" does not match.
    expect(keys("workspace ios")).toEqual(["ide:ios"]);
    expect(keys("luoph")).toEqual([]);
    expect(keys("menu")).toEqual(["bc:fix"]);
    expect(keys("nothing")).toEqual([]);
  });

  it("moves with the arrows, wrapping, steps into and out of a submenu, chooses and closes", () => {
    const top = selectableItems(sections);
    const subs = selectableItems(sub);
    let state = menuKeyReducer(MENU_FOCUS, "ArrowDown", top, null);
    expect(state.focus.top).toBe(0);
    state = menuKeyReducer(menuKeyReducer(state.focus, "ArrowUp", top, null).focus, "ArrowUp", top, null);
    expect(state.focus.top).toBe(1);
    // Right (or Enter) on a row with a submenu opens it and steps in.
    state = menuKeyReducer(state.focus, "ArrowRight", top, null);
    expect(state.focus).toEqual({ level: 1, top: 1, sub: 0, open: 1 });
    state = menuKeyReducer(state.focus, "ArrowDown", top, subs);
    expect(state.focus.sub).toBe(1);
    const chosen = menuKeyReducer(state.focus, "Enter", top, subs);
    expect(chosen.effect).toEqual({ type: "select", level: 1, index: 1 });
    // Left steps back out; Escape closes one level at a time.
    expect(menuKeyReducer(state.focus, "ArrowLeft", top, subs).focus).toEqual({ level: 0, top: 1, sub: -1, open: null });
    const back = menuKeyReducer(state.focus, "Escape", top, subs);
    expect(back.focus.open).toBeNull();
    expect(menuKeyReducer(back.focus, "Escape", top, null).effect).toEqual({ type: "close" });
    // Enter on a plain row chooses it; Enter also opens a submenu.
    expect(menuKeyReducer({ ...MENU_FOCUS, top: 2 }, "Enter", top, null).effect).toEqual({ type: "select", level: 0, index: 2 });
    expect(menuKeyReducer({ ...MENU_FOCUS, top: 1 }, "Enter", top, null).focus.open).toBe(1);
    expect(menuKeyReducer(MENU_FOCUS, "x", top, null).handled).toBe(false);
  });
});

describe("menu chrome", () => {
  it.each([LIGHT, DARK, SEPIA])("follows the theme's own colours (%#)", (colors) => {
    const chrome = menuChrome(theme(colors));
    expect(chrome.background).toBe(colors.surface0);
    expect(chrome.border).toBe(colors.border);
    // Fills are the theme's foreground over its panel, a step stronger on dark.
    const dark = colors === DARK;
    expect(chrome.hover).toBe(mix(colors.surface0, colors.foreground, dark ? 0.07 : 0.05));
    expect(chrome.pressed).toBe(mix(colors.surface0, colors.foreground, dark ? 0.1 : 0.08));
    expect(chrome.dangerHover).toBe(mix(colors.surface0, taskTokens(theme(colors)).danger, dark ? 0.12 : 0.08));
    expect(chrome.subtle).toBe(mix(colors.surface0, colors.foreground, dark ? 0.45 : 0.4));
  });

  it("lifts the panel with a near and a far shadow, deeper on dark", () => {
    expect(menuChrome(theme(LIGHT)).shadow).toBe("0px 2px 4px rgba(17, 17, 26, 0.04), 0px 10px 28px rgba(17, 17, 26, 0.1)");
    expect(menuChrome(theme(DARK)).shadow).toBe("0px 2px 4px rgba(0, 0, 0, 0.3), 0px 12px 32px rgba(0, 0, 0, 0.5)");
  });
});

describe("CascadeMenu", () => {
  let renderer: ReturnType<typeof TestRenderer.create> | undefined;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const close = vi.fn();
  const picked = vi.fn();
  function render(sections: MenuSection[], colors = LIGHT) {
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(CascadeMenu, { sections, theme: theme(colors), width: 240, top: 34, align: "left", onClose: close }),
      );
    });
  }
  const row = (label: string) =>
    renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" && String(node.props.accessibilityRole).startsWith("menuitem") && textOf(node).startsWith(label))[0]!;
  const submenu = () => renderer!.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "menu-submenu");
  const sections = (): MenuSection[] => [
    {
      key: "fields",
      items: [
        { key: "branch", label: "Branch", icon: "GitBranch", hint: "A→Z", submenu: [{ key: "d", items: [{ key: "asc", label: "A→Z", onSelect: picked }] }] },
        { key: "plain", label: "Plain", icon: "Type", onSelect: picked },
        { key: "multi", label: "Multi", keepOpen: true, onSelect: picked },
      ],
    },
  ];

  it("animates web panels on entry unless reduced motion is enabled", () => {
    vi.stubGlobal("__rnMockOS", "web");
    try {
      render(sections());
      const panel = (id: string) => renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === id);
      expect(StyleSheet.flatten(panel("menu-panel").props.style)).toMatchObject({
        animationDuration: "100ms",
        animationKeyframes: [{ from: { opacity: 0.9, transform: "translateY(-3px) scale(0.98)" }, to: { opacity: 1, transform: "translateY(0px) scale(1)" } }],
      });
      act(() => row("Branch").props.onPress());
      expect(StyleSheet.flatten(panel("menu-submenu-panel").props.style)).toMatchObject({ animationDuration: "100ms" });
      act(() => renderer!.unmount());
      motion.reduced = true;
      render(sections());
      expect(StyleSheet.flatten(panel("menu-panel").props.style).animationDuration).toBeUndefined();
    } finally {
      motion.reduced = false;
      vi.unstubAllGlobals();
    }
  });

  it.each([undefined, 60])("keeps menu entry visible and actionable immediately, including a panel capped at %s", (maxHeight) => {
    vi.stubGlobal("__rnMockOS", "web");
    close.mockClear();
    picked.mockClear();
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, {
          sections: sections(), theme: theme(LIGHT), width: 280, top: 0, align: "left",
          maxHeight, onClose: close,
        }));
      });
      const panel = (id: string) => renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === id);
      expect(StyleSheet.flatten(panel("menu-panel").props.style)).toMatchObject({
        animationDuration: "100ms",
        animationKeyframes: [{ from: { opacity: 0.9, transform: "translateY(-3px) scale(0.98)" }, to: { opacity: 1, transform: "translateY(0px) scale(1)" } }],
        animationTimingFunction: "cubic-bezier(0.2, 0.8, 0.2, 1)",
        animationFillMode: "both",
      });
      // No clock advance: entry must not delay interaction or delay the submenu's entrance.
      act(() => row("Branch").props.onPress());
      expect(StyleSheet.flatten(panel("menu-submenu-panel").props.style)).toMatchObject({ animationDuration: "100ms" });
      act(() => row("Plain").props.onPress());
      expect(picked).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["left", 0, undefined, "left top"],
    ["right", -200, 60, "right bottom"],
  ] as const)("settles a pop menu from its %s anchor without delaying actions", (align, top, maxHeight, origin) => {
    vi.stubGlobal("__rnMockOS", "web");
    close.mockClear();
    picked.mockClear();
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, {
          sections: sections(), theme: theme(LIGHT), width: 280, top, align, maxHeight,
          onClose: close,
        }));
      });
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      const style = StyleSheet.flatten(panel.props.style);
      expect(style.transformOrigin).toBe(origin);
      expect(style.animationDuration).toBe("100ms");
      expect(style.animationKeyframes[0]).toEqual({
        from: { opacity: 0.9, transform: "translateY(-3px) scale(0.98)" },
        to: { opacity: 1, transform: "translateY(0px) scale(1)" },
      });
      // No timer advance: the entrance is visual and must not hold selection or dismissal.
      act(() => row("Plain").props.onPress());
      expect(picked).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([["web", true], ["ios", false], ["android", false]] as const)("skips pop menu entry on %s with reduced motion %s", (os, reduced) => {
    vi.stubGlobal("__rnMockOS", os);
    motion.reduced = reduced;
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, {
          sections: sections(), theme: theme(LIGHT), width: 280, top: 0, align: "left",
          onClose: close,
        }));
      });
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      expect(StyleSheet.flatten(panel.props.style).animationDuration).toBeUndefined();
    } finally {
      motion.reduced = false;
      vi.unstubAllGlobals();
    }
  });

  it.each([["web", true], ["ios", false], ["android", false]] as const)("skips menu entry on %s with reduced motion %s", (os, reduced) => {
    vi.stubGlobal("__rnMockOS", os);
    motion.reduced = reduced;
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, {
          sections: sections(), theme: theme(LIGHT), width: 280, top: 0, align: "left",
          onClose: close,
        }));
      });
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      expect(StyleSheet.flatten(panel.props.style).animationDuration).toBeUndefined();
    } finally {
      motion.reduced = false;
      vi.unstubAllGlobals();
    }
  });

  it.each(["left", "right"] as const)("anchors a content-sized submenu to the actual %s edge", (align) => {
    vi.stubGlobal("__rnMockOS", "web");
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, {
          sections: sections(), theme: theme(LIGHT), width: 280, fitContent: true,
          top: 0, align, onClose: close, testID: "fitted-menu",
        }));
      });
      const container = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "fitted-menu");
      expect(StyleSheet.flatten(container.props.style)).toMatchObject({ width: "max-content", maxWidth: 280 });
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      expect(StyleSheet.flatten(panel.props.style).width).toBeUndefined();
      act(() => row("Branch").props.onPress());
      expect(StyleSheet.flatten(submenu()[0]!.props.style)).toMatchObject(align === "left"
        ? { left: "100%", marginLeft: -MENU.overlap }
        : { right: "100%", marginRight: -MENU.overlap });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps native menu geometry when content fitting is requested", () => {
    act(() => {
      renderer = TestRenderer.create(React.createElement(CascadeMenu, {
        sections: sections(), theme: theme(LIGHT), width: 280, fitContent: true,
        top: 0, align: "left", onClose: close,
      }));
    });
    const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
    expect(StyleSheet.flatten(panel.props.style).width).toBe(280);
    act(() => row("Branch").props.onPress());
    expect(StyleSheet.flatten(submenu()[0]!.props.style).left).toBe(280 - MENU.overlap);
  });

  it("draws themed menu chrome with equal 4 pt top and side insets", () => {
    for (const colors of [LIGHT, DARK, SEPIA]) {
      render(sections(), colors);
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      expect(StyleSheet.flatten(panel.props.style)).toMatchObject({
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: menuChrome(theme(colors)).edge,
        backgroundColor: colors.surface0,
        paddingVertical: 4,
        boxShadow: menuChrome(theme(colors)).shadow,
      });
      expect(StyleSheet.flatten(row("Plain").props.style)).toMatchObject({ height: 30, marginHorizontal: 4, borderRadius: 6 });
      act(() => renderer!.unmount());
    }
    renderer = undefined;
  });

  it("draws its edge on web as a 0.5 px ring, since Chrome rounds a thinner border up to a whole pixel", () => {
    vi.stubGlobal("__rnMockOS", "web");
    try {
      for (const colors of [LIGHT, DARK]) {
        render(sections(), colors);
        const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
        const chrome = menuChrome(theme(colors));
        expect(StyleSheet.flatten(panel.props.style)).toMatchObject({ borderWidth: 0, boxShadow: `0px 0px 0px 0.5px ${chrome.edge}, ${chrome.shadow}` });
        act(() => renderer!.unmount());
      }
      renderer = undefined;
      // A half line of dark Paseo's border on its panel vanishes: the edge is drawn toward the text colour.
      expect(menuChrome(theme(DARK)).edge).toBe(mix(DARK.border, DARK.foreground, 0.2));
      expect(menuChrome(theme(LIGHT)).edge).toBe(mix(LIGHT.border, LIGHT.foreground, 0.05));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("parts its groups with a line one device pixel thin, on the web too, in a 1 pt box the layout counts", () => {
    for (const os of ["ios", "web"]) {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
      try {
        render([...sections(), { key: "more", items: [{ key: "other", label: "Other", onSelect: picked }] }]);
        const boxes = renderer!.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "menu-separator");
        expect(boxes).toHaveLength(1);
        expect(StyleSheet.flatten(boxes[0]!.props.style)).toMatchObject({ height: 1, marginVertical: MENU.separatorGap });
        const line = boxes[0]!.children[0] as ReactTestInstance;
        // The mock screen is 3x: react-native-web's hairlineWidth would be a whole CSS pixel, three device pixels.
        expect(StyleSheet.flatten(line.props.style)).toMatchObject({
          height: os === "web" ? 1 / 3 : StyleSheet.hairlineWidth,
          backgroundColor: LIGHT.border,
        });
        act(() => renderer!.unmount());
      } finally {
        delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
      }
    }
    renderer = undefined;
  });

  it("stays inside a short window: the panel scrolls above its bottom, the submenu shifts up", () => {
    // Android landscape: 360 high, the sort menu hung 150 down.
    expect(panelMaxHeight(null, 360)).toBe(MENU.maxHeight);
    expect(panelMaxHeight(150, 360)).toBe(360 - 150 - MENU_EDGE);
    expect(panelMaxHeight(20, 1000)).toBe(MENU.maxHeight);
    expect(panelMaxHeight(340, 360)).toBe(MENU.rowHeight * 3 + MENU.padV * 2);
    // A two-row submenu (76) beside a row 160 into the menu would end at 386: it moves up to end at 352.
    const two = layoutMenu([{ key: "d", items: [{ key: "a", label: "A" }, { key: "z", label: "Z" }] }]).height;
    expect(submenuPlacement(160, two, 150, 360)).toEqual({ top: 360 - MENU_EDGE - 150 - two, maxHeight: 360 - 2 * MENU_EDGE });
    // Room enough: beside its row.
    expect(submenuPlacement(40, two, 150, 900).top).toBe(40);
    // Never above the window's top edge.
    expect(submenuPlacement(0, 2000, 100, 360).top).toBe(MENU_EDGE - 100);

    const layout = { createNodeMock: () => ({ measureInWindow: (cb: (x: number, y: number, w: number) => void) => cb(100, 150, 240) }) };
    const many: MenuSection[] = [{ key: "all", items: Array.from({ length: 12 }, (_, at) => ({ key: `k${at}`, label: `Row ${at}`, submenu: [{ key: "d", items: [{ key: "a", label: "A" }, { key: "z", label: "Z" }] }] })) }];
    const dims = vi.spyOn(Dimensions, "get").mockReturnValue({ width: 800, height: 360, scale: 3, fontScale: 1 } as never);
    try {
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(CascadeMenu, { sections: many, theme: theme(LIGHT), width: 240, top: 34, align: "left", onClose: close }),
          layout,
        );
      });
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      expect(StyleSheet.flatten(panel.props.style).maxHeight).toBe(360 - 150 - MENU_EDGE);
      act(() => row("Row 5").props.onPress());
      const placed = submenu()[0]!;
      expect(StyleSheet.flatten(placed.props.style).top).toBe(360 - MENU_EDGE - 150 - two);
    } finally {
      dims.mockRestore();
    }
  });

  it("ends inside the board's frame when it has one, measured after layout", () => {
    // The window is 371 high, the board ends at 360: the board decides.
    expect(panelMaxHeight(178, 360)).toBe(360 - 178 - MENU_EDGE);
    expect(submenuPlacement(0, 2000, 100, 360, 40).top).toBe(40 + MENU_EDGE - 100);
    expect(submenuPlacement(0, 2000, 100, 360, 40).maxHeight).toBe(360 - 40 - 2 * MENU_EDGE);
    const many: MenuSection[] = [{ key: "all", items: Array.from({ length: 12 }, (_, at) => ({ key: `k${at}`, label: `Row ${at}` })) }];
    const dims = vi.spyOn(Dimensions, "get").mockReturnValue({ width: 800, height: 371, scale: 3, fontScale: 1 } as never);
    let laidOut = false;
    const menuNode = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(100, 178, laidOut ? 240 : 0, 300) };
    const boardNode = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 60, 800, 300) };
    const bounds = { current: boardNode as never };
    try {
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(
            MenuBoundsContext.Provider,
            { value: bounds },
            React.createElement(CascadeMenu, { sections: many, theme: theme(LIGHT), width: 240, top: 34, align: "left", onClose: close, testID: "m" }),
          ),
          { createNodeMock: () => menuNode },
        );
      });
      const panel = () => renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      // Not laid out at the first look (native): not measured yet.
      expect(StyleSheet.flatten(panel().props.style).maxHeight).toBeUndefined();
      laidOut = true;
      const container = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "m");
      act(() => container.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 240, height: 300 } } }));
      expect(StyleSheet.flatten(panel().props.style).maxHeight).toBe(360 - 178 - MENU_EDGE);
    } finally {
      dims.mockRestore();
    }
  });

  it("on Android scrolls a tall panel by dragging in JS, since a native ScrollView past its anchor gets no touches", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "android";
    const many: MenuSection[] = [{ key: "all", items: Array.from({ length: 12 }, (_, at) => ({ key: `k${at}`, label: `Row ${at}` })) }];
    const dims = vi.spyOn(Dimensions, "get").mockReturnValue({ width: 800, height: 360, scale: 3, fontScale: 1 } as never);
    const node = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(100, 150, 240, 300) };
    try {
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(CascadeMenu, { sections: many, theme: theme(LIGHT), width: 240, top: 34, align: "left", onClose: close }),
          { createNodeMock: () => node },
        );
      });
      const panel = () => renderer!.root.find((n) => (n.type as unknown) === "View" && n.props.testID === "menu-panel");
      expect(renderer!.root.findAll((n) => (n.type as unknown) === "ScrollView")).toHaveLength(0);
      const max = 360 - 150 - MENU_EDGE;
      expect(StyleSheet.flatten(panel().props.style).maxHeight).toBe(max);
      const at = (pageY: number) => ({ nativeEvent: { pageY } });
      expect(panel().props.onStartShouldSetResponderCapture(at(300))).toBe(false);
      // A press stays the row's; a drag past 6 takes the panel.
      expect(panel().props.onMoveShouldSetResponderCapture(at(304))).toBe(false);
      expect(panel().props.onMoveShouldSetResponderCapture(at(290))).toBe(true);
      act(() => panel().props.onResponderGrant(at(290)));
      act(() => panel().props.onResponderMove(at(200)));
      // The panel's first host child is the moving content.
      const content = () => StyleSheet.flatten(panel().findAll((n) => (n.type as unknown) === "View" && n !== panel())[0]!.props.style);
      expect(content().transform).toEqual([{ translateY: -90 }]);
      // Never past the end.
      act(() => panel().props.onResponderMove(at(-2000)));
      const range = layoutMenu(many).height - max;
      expect(content().transform).toEqual([{ translateY: -range }]);
    } finally {
      dims.mockRestore();
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });

  it("draws the icon, label, hint and a chevron for a submenu", () => {
    render(sections());
    const branch = row("Branch");
    expect(branch.findAll((node) => (node.type as unknown) === "Icon").map((icon) => icon.props.name)).toEqual(["GitBranch", "ChevronRight"]);
    expect(textOf(branch)).toBe("BranchA→Z");
  });

  it.each([LIGHT, DARK])("draws muted shortcut hints beside counts and submenu chevrons", (colors) => {
    vi.stubGlobal("__rnMockOS", "web");
    try {
      render([{ key: "actions", items: [
        { key: "open", label: "Open", shortcut: "Enter" },
        { key: "filter", label: "Filter", shortcut: "F", hint: "3", submenu: [] },
      ] }], colors);
      expect(textOf(row("Open"))).toBe("Open↵");
      expect(textOf(row("Filter"))).toBe("Filter3F");
      const shortcut = row("Filter").findAll((node) => (node.type as unknown) === "Text").at(-1)!;
      // Quieter than the icons, in the label's own face.
      expect(shortcut.props.style.color).toBe(menuChrome(theme(colors)).subtle);
      expect(shortcut.props.style.fontFamily).toBeUndefined();
      expect(row("Filter").findAll((node) => (node.type as unknown) === "Icon").at(-1)!.props.name).toBe("ChevronRight");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("runs shortcuts once through the menu action and ignores modifiers, composition and text entry", () => {
    const handlers: ((event: unknown) => void)[] = [];
    vi.stubGlobal("document", {
      addEventListener: (type: string, fn: (event: unknown) => void) => { if (type === "keydown") handlers.push(fn); },
      removeEventListener() {},
    });
    vi.stubGlobal("__rnMockOS", "web");
    close.mockClear();
    picked.mockClear();
    try {
      render([{ key: "actions", items: [
        { key: "filter", label: "Filter", shortcut: "F", submenu: [{ key: "filter", items: [{ key: "workspace", label: "Workspace", shortcut: "W", onSelect: picked }] }] },
        { key: "read", label: "Read", shortcut: "U", keepOpen: true, onSelect: picked },
      ] }]);
      const press = (key: string, flags: object = {}) => {
        const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags };
        act(() => handlers[0]!(event));
        return event;
      };
      for (const flags of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { repeat: true }, { target: { closest: () => ({}) } }]) press("u", flags);
      expect(picked).not.toHaveBeenCalled();
      expect(press("u").stopPropagation).toHaveBeenCalledOnce();
      expect(picked).toHaveBeenCalledOnce();
      expect(close).not.toHaveBeenCalled();
      press("f");
      expect(submenu()).toHaveLength(1);
      press("w");
      expect(picked).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("takes arrows, Enter and Escape from a focused message box when it owns the keys", () => {
    const handlers: ((event: unknown) => void)[] = [];
    vi.stubGlobal("document", {
      addEventListener: (type: string, fn: (event: unknown) => void) => { if (type === "keydown") handlers.push(fn); },
      removeEventListener() {},
    });
    vi.stubGlobal("__rnMockOS", "web");
    close.mockClear();
    picked.mockClear();
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, { sections: [{ key: "block", items: [
          { key: "copy", label: "Copy", onSelect: vi.fn() },
          { key: "quote", label: "Quote", onSelect: picked },
        ] }], theme: theme(LIGHT), width: 240, top: 0, align: "left", ownsKeys: true, onClose: close }));
      });
      // The chat's composer keeps focus under a right-click menu.
      const composer = { closest: () => ({}) };
      const press = (key: string) => {
        const event = { key, target: composer, preventDefault: vi.fn(), stopPropagation: vi.fn() };
        act(() => handlers.forEach((handler) => handler(event)));
        return event;
      };
      expect(press("ArrowDown").stopPropagation).toHaveBeenCalled();
      press("ArrowDown");
      press("Enter");
      expect(picked).toHaveBeenCalledOnce();
      close.mockClear();
      const escape = press("Escape");
      expect(escape.stopPropagation).toHaveBeenCalled();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("owns Enter before host and board activation, including a host-consumed event", () => {
    const add = vi.fn();
    const remove = vi.fn();
    vi.stubGlobal("document", { addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal("window", { addEventListener: add, removeEventListener: remove });
    vi.stubGlobal("__rnMockOS", "web");
    close.mockClear();
    picked.mockClear();
    try {
      render([{ key: "open", items: [{ key: "open", label: "Open", shortcut: "Enter", onSelect: picked }] }]);
      const [type, handler, capture] = add.mock.calls[0]!;
      expect([type, capture]).toEqual(["keydown", true]);
      const event = { key: "Enter", defaultPrevented: true, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      act(() => handler({ ...event, target: { closest: () => ({}) } }));
      expect(picked).not.toHaveBeenCalled();
      act(() => handler(event));
      expect(picked).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(event.stopPropagation).toHaveBeenCalledOnce();
      act(() => renderer!.unmount());
      renderer = undefined;
      expect(remove).toHaveBeenCalledWith("keydown", handler, true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens a submenu after 150 ms of hover, and fills the hovered row", () => {
    render(sections());
    act(() => row("Branch").props.onHoverIn());
    expect(StyleSheet.flatten(row("Branch").props.style).backgroundColor).toBe(menuChrome(theme(LIGHT)).hover);
    expect(submenu()).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(MENU.hoverMs);
    });
    expect(submenu()).toHaveLength(1);
    // Hovering a plain row closes it after the same delay.
    act(() => row("Plain").props.onHoverIn());
    expect(submenu()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(MENU.hoverMs);
    });
    expect(submenu()).toHaveLength(0);
  });

  it("keeps the submenu when the pointer reaches it within the delay", () => {
    render(sections());
    act(() => row("Branch").props.onPress());
    expect(submenu()).toHaveLength(1);
    // On the way across, the pointer grazes another row, then enters the submenu.
    act(() => row("Plain").props.onHoverIn());
    act(() => submenu()[0]!.props.onPointerEnter());
    act(() => {
      vi.advanceTimersByTime(MENU.hoverMs * 2);
    });
    expect(submenu()).toHaveLength(1);
  });

  it("follows the keys on web, ahead of the board's own", () => {
    close.mockClear();
    picked.mockClear();
    const handlers: { fn: (event: unknown) => void; capture: unknown }[] = [];
    (globalThis as { document?: unknown }).document = {
      addEventListener: (type: string, fn: (event: unknown) => void, capture: unknown) => {
        if (type === "keydown") handlers.push({ fn, capture });
      },
      removeEventListener: () => {},
    };
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    try {
      render(sections());
      expect(handlers).toHaveLength(1);
      expect(handlers[0]!.capture).toBe(true);
      const press = (key: string) => {
        const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() };
        act(() => handlers[0]!.fn(event));
        return event;
      };
      expect(press("ArrowDown").preventDefault).toHaveBeenCalled();
      expect(StyleSheet.flatten(row("Branch").props.style).backgroundColor).toBe(menuChrome(theme(LIGHT)).hover);
      press("ArrowRight");
      expect(submenu()).toHaveLength(1);
      press("ArrowLeft");
      expect(submenu()).toHaveLength(0);
      press("Enter");
      expect(submenu()).toHaveLength(1);
      press("Enter");
      expect(picked).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(press("q").preventDefault).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as { document?: unknown }).document;
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });

  it("closes on outside pointer presses on web, keeps both panels and the trigger, and removes the listener", () => {
    close.mockClear();
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const doc = { addEventListener, removeEventListener };
    vi.stubGlobal("document", doc);
    vi.stubGlobal("__rnMockOS", "web");
    const trigger = {};
    const mainRow = {};
    const subRow = {};
    const inside = new Set([trigger, mainRow, subRow]);
    const node = { parentElement: { contains: (target: unknown) => inside.has(target as object) } };
    try {
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(CascadeMenu, { sections: sections(), theme: theme(LIGHT), width: 240, top: 34, align: "left", onClose: close }),
          { createNodeMock: () => node },
        );
      });
      const registration = addEventListener.mock.calls.find(([type]) => type === "pointerdown")!;
      expect(registration[2]).toBe(true);
      const pointerDown = registration[1] as (event: { target: object }) => void;
      act(() => row("Branch").props.onPress());
      expect(submenu()).toHaveLength(1);
      for (const target of inside) act(() => pointerDown({ target }));
      expect(close).not.toHaveBeenCalled();
      // A sibling toolbar control or anything outside the board closes it,
      // even when that control stops the event from bubbling.
      act(() => pointerDown({ target: {} }));
      expect(close).toHaveBeenCalledTimes(1);
      const updatedClose = vi.fn();
      act(() => renderer!.update(
        React.createElement(CascadeMenu, { sections: sections(), theme: theme(LIGHT), width: 240, top: 34, align: "left", onClose: updatedClose }),
      ));
      act(() => pointerDown({ target: {} }));
      expect(updatedClose).toHaveBeenCalledTimes(1);
      act(() => renderer!.unmount());
      renderer = undefined;
      expect(removeEventListener).toHaveBeenCalledWith("pointerdown", pointerDown, true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens on a click, chooses in the submenu and closes; a multi-select row stays open", () => {
    close.mockClear();
    picked.mockClear();
    render(sections());
    act(() => row("Branch").props.onPress());
    const choice = submenu()[0]!.findAll((node) => (node.type as unknown) === "Pressable" && textOf(node) === "A→Z")[0]!;
    act(() => choice.props.onPress());
    expect(picked).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    act(() => row("Multi").props.onPress());
    expect(picked).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(1);
  });

  describe("with a search field", () => {
    const labels = BOARD_STRINGS.en.menuSearch;
    const projects = (): MenuSection[] => [
      {
        key: "projects",
        items: ["beautiful-chat", "acmeshell-agent", "acmeshell-ios", "html-video"].map((label) => ({ key: label, label, checked: false, keepOpen: true, onSelect: () => picked(label) })),
      },
    ];
    function renderSearch(sections: MenuSection[]) {
      act(() => {
        renderer = TestRenderer.create(
          React.createElement(CascadeMenu, { sections, theme: theme(LIGHT), width: 300, top: 34, align: "left", onClose: close, search: labels }),
        );
      });
    }
    const input = () => renderer!.root.find((node) => (node.type as unknown) === "TextInput");
    const type = (text: string) => act(() => input().props.onChangeText(text));
    const rows = () => renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" && String(node.props.accessibilityRole).startsWith("menuitem")).map(textOf);
    const clearButton = () => renderer!.root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.testID === "menu-search-clear");

    it("keeps the rows that match what is typed, says when none do, and its X empties it", () => {
      renderSearch(projects());
      expect(input().props.placeholder).toBe(labels.placeholder);
      expect(clearButton()).toHaveLength(0);
      type("acmeshell");
      expect(rows()).toEqual(["acmeshell-agent", "acmeshell-ios"]);
      type("zzz");
      expect(rows()).toEqual([labels.empty]);
      expect(clearButton()).toHaveLength(1);
      act(() => clearButton()[0]!.props.onPress());
      expect(input().props.value).toBe("");
      expect(rows()).toHaveLength(4);
      expect(clearButton()).toHaveLength(0);
    });

    it.each(["web", "ios", "android"])("pins actions outside long lists and empty search results on %s", (os) => {
      vi.stubGlobal("__rnMockOS", os);
      const reset = vi.fn();
      const footer = [{ key: "show", label: "Show all", checked: true }, { key: "reset", label: "Reset", keepOpen: true, onSelect: reset }];
      const sections = [{ key: "all", items: Array.from({ length: 20 }, (_, at) => ({ key: String(at), label: `Row ${at}` })) }];
      act(() => {
        renderer = TestRenderer.create(React.createElement(CascadeMenu, { sections, footer, theme: theme(LIGHT), width: 280, top: 34, align: "left", onClose: close, search: labels }));
      });
      const panel = renderer!.root.findByProps({ testID: "menu-panel" });
      const actions = panel.findByProps({ testID: "menu-footer" });
      expect(actions.parent?.props.testID).toBe("menu-panel");
      if (os !== "android") {
        const list = panel.find((node) => (node.type as unknown) === "ScrollView");
        expect(StyleSheet.flatten(list.props.style).maxHeight).toBe(MENU.maxHeight - menuSearchHeight() - MENU.rowHeight - MENU.padV * 2 - 1);
      }
      type("missing");
      expect(rows()).toEqual([labels.empty, "Show all", "Reset"]);
      act(() => row("Reset").props.onPress());
      expect(reset).toHaveBeenCalledOnce();
    });

    it("holds the field above the rows' scroll, and counts it in the panel's height", () => {
      const many: MenuSection[] = [{ key: "all", items: Array.from({ length: 20 }, (_, at) => ({ key: `k${at}`, label: `Row ${at}` })) }];
      renderSearch(many);
      const panel = renderer!.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-panel");
      const scroller = panel.find((node) => (node.type as unknown) === "ScrollView");
      expect(panel.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "menu-search")).toHaveLength(1);
      expect(scroller.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "menu-search")).toHaveLength(0);
      const search = panel.find((node) => (node.type as unknown) === "View" && node.props.testID === "menu-search");
      expect(StyleSheet.flatten(search.props.style).paddingTop).toBe(StyleSheet.flatten(row("Row 0").props.style).marginHorizontal);
      expect(StyleSheet.flatten(scroller.props.style).maxHeight).toBe(MENU.maxHeight - (MENU.padV + MENU.searchHeight + 1));
    });

    it("draws no field over a menu with nothing to filter", () => {
      renderSearch([{ key: "empty", items: [{ key: "empty", label: "Nothing to filter yet", disabled: true }] }]);
      expect(renderer!.root.findAll((node) => (node.type as unknown) === "TextInput")).toHaveLength(0);
    });

    it("on web: Enter picks the first match and keeps the field focused; Escape empties the field, then closes", () => {
      close.mockClear();
      picked.mockClear();
      const handlers: ((event: unknown) => void)[] = [];
      vi.stubGlobal("document", {
        addEventListener: (kind: string, fn: (event: unknown) => void) => {
          if (kind === "keydown") handlers.push(fn);
        },
        removeEventListener: () => {},
      });
      vi.stubGlobal("__rnMockOS", "web");
      const focus = vi.fn();
      try {
        act(() => {
          renderer = TestRenderer.create(
            React.createElement(CascadeMenu, { sections: projects(), footer: [{ key: "show", label: "Show all", keepOpen: true, onSelect: () => picked("show") }], theme: theme(LIGHT), width: 300, top: 34, align: "left", onClose: close, search: labels }),
            { createNodeMock: (element) => ((element.type as unknown) === "TextInput" ? { focus } : {}) },
          );
        });
        expect(input().props.autoFocus).toBe(true);
        const press = (key: string) => {
          const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() };
          act(() => handlers[0]!(event));
          return event;
        };
        type("html");
        press("Enter");
        expect(picked).toHaveBeenCalledWith("html-video");
        expect(close).not.toHaveBeenCalled();
        expect(focus).toHaveBeenCalled();
        type("missing");
        press("Enter");
        expect(picked).toHaveBeenCalledOnce();
        press("ArrowDown");
        press("Enter");
        expect(picked).toHaveBeenLastCalledWith("show");
        expect(press("Escape").preventDefault).toHaveBeenCalled();
        expect(input().props.value).toBe("");
        expect(close).not.toHaveBeenCalled();
        press("Escape");
        expect(close).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("PointMenu vertical clamping on short web windows", () => {
    it("caps maxHeight and keeps top inside the viewport when clicking near edges or in short windows", () => {
      vi.stubGlobal("__rnMockOS", "web");
      vi.spyOn(Dimensions, "get").mockReturnValue({ width: 1200, height: 220, scale: 1, fontScale: 1 });
      const items = Array.from({ length: 12 }, (_, index) => ({ key: `item-${index}`, label: `Item ${index}` }));
      const close = vi.fn();
      let renderer: TestRenderer.ReactTestRenderer | undefined;
      try {
        act(() => {
          renderer = TestRenderer.create(
            React.createElement(PointMenu, {
              point: { x: 200, y: 180 },
              sections: [{ key: "s", items }],
              theme: theme(LIGHT),
              width: 220,
              closeLabel: "Close",
              testID: "short-point-menu",
              onClose: close,
            }),
          );
        });
        const menu = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "short-point-menu");
        const style = StyleSheet.flatten(menu.props.style);
        // point.y = 180, window.height = 220 -> roomBelow = 32, roomAbove = 172 -> opens upward, top >= MENU_EDGE - point.y (-172)
        expect(Number(style.top)).toBeGreaterThanOrEqual(MENU_EDGE - 180);
        expect(180 + Number(style.top)).toBeGreaterThanOrEqual(MENU_EDGE);
        const panel = renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === "menu-panel");
        expect(StyleSheet.flatten(panel.props.style).maxHeight).toBeLessThanOrEqual(220 - MENU_EDGE * 2);
      } finally {
        act(() => renderer?.unmount());
        vi.unstubAllGlobals();
      }
    });
  });
});
