import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));

import {
  NO_SELECTION,
  SIDEBAR,
  TABLET_SIDEBAR,
  tabletSidebarWidth,
  clampWidth,
  escapeStep,
  readSidebarPreference,
  parseSidebarPreference,
  resetSidebarPreference,
  selectionReducer,
  sidebarMode,
  sidebarWidth,
  writeSidebarPreference,
  type SidebarSelection,
  sheetHeight,
  sheetRelease,
} from "../../client/tasks/board/sidebar-model";

describe("sidebar mode", () => {
  it("is inline on a wide board and floating on a narrow one", () => {
    expect(sidebarMode(2000, null)).toBe("inline");
    expect(sidebarMode(SIDEBAR.inlineFrom, "floating")).toBe("inline");
    expect(sidebarMode(SIDEBAR.floatBelow - 1, "inline")).toBe("floating");
    expect(sidebarMode(820, null)).toBe("floating");
  });

  it("keeps its mode inside the 24 px band", () => {
    expect(SIDEBAR.inlineFrom - SIDEBAR.floatBelow).toBe(24);
    expect(sidebarMode(1000, "inline")).toBe("inline");
    expect(sidebarMode(1000, "floating")).toBe("floating");
    expect(sidebarMode(1000, null)).toBe("inline");
  });

  it("rises from the bottom as a sheet on a board too narrow to float it, with its own 24 px band", () => {
    expect(sidebarMode(580, null)).toBe("sheet");
    expect(sidebarMode(SIDEBAR.sheetBelow - 1, "floating")).toBe("sheet");
    expect(SIDEBAR.floatFrom - SIDEBAR.sheetBelow).toBe(24);
    expect(sidebarMode(770, "sheet")).toBe("sheet");
    expect(sidebarMode(770, "floating")).toBe("floating");
    expect(sidebarMode(770, null)).toBe("floating");
    expect(sidebarMode(SIDEBAR.floatFrom, "sheet")).toBe("floating");
    // A sheet that widens past the floating band goes straight to floating, never to a stale sheet.
    expect(sidebarMode(1000, "sheet")).toBe("floating");
  });
});

describe("bottom sheet", () => {
  it("takes 58% of the lanes' area at half and leaves 8 at full", () => {
    expect(sheetHeight(700, "half")).toBe(406);
    expect(sheetHeight(700, "full")).toBe(692);
  });

  it("moves a height on a long drag or a flick, and closes from half", () => {
    expect(sheetRelease("half", -80, 0)).toBe("full");
    expect(sheetRelease("half", -20, -0.8)).toBe("full");
    expect(sheetRelease("half", 20, 0.1)).toBe("half");
    expect(sheetRelease("half", 90, 0)).toBe("closed");
    expect(sheetRelease("full", 90, 0)).toBe("half");
    expect(sheetRelease("full", -10, 0)).toBe("full");
  });
});

describe("sidebar width", () => {
  it.each(["inline", "floating"] as const)("allows a 260 px desktop sidebar in %s mode and clamps smaller widths", (mode) => {
    expect(sidebarWidth(2000, 260, mode)).toBe(260);
    expect(sidebarWidth(2000, 280, mode)).toBe(280);
    expect(sidebarWidth(2000, 259, mode)).toBe(260);
    expect(clampWidth(259)).toBe(260);
    expect(clampWidth(280)).toBe(280);
  });

  it("uses a separate compact tablet floating width and clamps its drag range", () => {
    expect(tabletSidebarWidth(900)).toBe(340);
    expect(tabletSidebarWidth(900, 100)).toBe(TABLET_SIDEBAR.min);
    expect(tabletSidebarWidth(900, 900)).toBe(675);
    expect(tabletSidebarWidth(900, 410)).toBe(410);
    expect(tabletSidebarWidth(834, 800)).toBe(625);
  });

  it.each([240, 260, 280, 300, 319])("allows a %i pt tablet floating sidebar", (width) => {
    expect(tabletSidebarWidth(900, width)).toBe(width);
    expect(tabletSidebarWidth(900, 209)).toBe(240);
  });
  it.each(["inline", "floating"] as const)("limits a native %s sidebar to 240 pt through 75% of the board without changing desktop", (mode) => {
    expect(sidebarWidth(2000, 200, mode, true)).toBe(240);
    expect(sidebarWidth(2000, 240, mode, true)).toBe(240);
    expect(sidebarWidth(1100, 900, mode, true)).toBe(825);
    expect(sidebarWidth(2000, 1600, mode, true)).toBe(1500);
    expect(sidebarWidth(2000, 240, mode)).toBe(260);
  });
  it.each(["ios", "android", "web"])("reads a saved narrow sidebar width for %s", (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    try {
      expect(parseSidebarPreference({ open: true, width: 1500, floatingWidth: 675 }))
        .toEqual({ open: true, width: os === "web" ? 1200 : 1500, floatingWidth: 675 });
      expect(parseSidebarPreference({ open: true, width: 240, floatingWidth: 210 }))
        .toEqual({ open: true, width: os === "web" ? 260 : 240, floatingWidth: 240 });
      expect(parseSidebarPreference({ open: true, width: 200, floatingWidth: 200 }))
        .toEqual({ open: true, width: os === "web" ? 260 : 240, floatingWidth: 240 });
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });
  it.each(["inline", "floating"] as const)("keeps the user's width up to 1200 px while there is room in %s mode", (mode) => {
    expect(sidebarWidth(2000, 380, mode)).toBe(380);
    expect(sidebarWidth(2000, 800, mode)).toBe(800);
    expect(sidebarWidth(2000, 1200, mode)).toBe(1200);
    expect(sidebarWidth(2000, 1300, mode)).toBe(1200);
    expect(sidebarWidth(2000, 100, mode)).toBe(SIDEBAR.min);
  });

  it("narrows an inline sidebar to its minimum before the lanes give way", () => {
    // 1024 wide: 1024 - 12 - 612 = 400 left, so 380 still fits; 1000 leaves 376.
    expect(sidebarWidth(1024, 380, "inline")).toBe(380);
    expect(sidebarWidth(1000, 380, "inline")).toBe(376);
    expect(sidebarWidth(SIDEBAR.inlineFrom, 1200, "inline")).toBe(SIDEBAR.inlineFrom - SIDEBAR.gap - SIDEBAR.lanesMin);
    expect(sidebarWidth(900, 380, "inline")).toBe(276);
    expect(sidebarWidth(860, 380, "inline")).toBe(260);
  });

  it("floats at the user's width, inside the board", () => {
    expect(sidebarWidth(820, 380, "floating")).toBe(380);
    expect(sidebarWidth(360, 380, "floating")).toBe(336);
  });
});

describe("sidebar selection", () => {
  const run = (...actions: Parameters<typeof selectionReducer>[1][]) => actions.reduce(selectionReducer, NO_SELECTION);

  it("shows the clicked card, and keeps it on a second click", () => {
    expect(run({ type: "click", id: "a" })).toEqual({ id: "a", tab: "messages", back: [] });
    const once = run({ type: "click", id: "a" });
    expect(selectionReducer(once, { type: "click", id: "a" })).toBe(once);
    expect(run({ type: "click", id: "a" }, { type: "click", id: "b" })).toEqual({ id: "b", tab: "messages", back: [] });
    expect(run({ type: "click", id: "a" }, { type: "clear" })).toBe(NO_SELECTION);
  });

  it("tells two hosts' tasks under one id apart", () => {
    const studio = run({ type: "click", id: "a", host: "studio" });
    expect(studio).toEqual({ id: "a", host: "studio", tab: "messages", back: [] });
    // The same id on another host is another task: a click shows it, not keeps the first.
    expect(selectionReducer(studio, { type: "click", id: "a", host: "mini" })).toEqual({ id: "a", host: "mini", tab: "messages", back: [] });
    expect(selectionReducer(studio, { type: "click", id: "a" })).toEqual({ id: "a", tab: "messages", back: [] });
    // A jump stays on the host, and going back returns to the card's host.
    const jumped = selectionReducer(studio, { type: "jump", id: "b" });
    expect(jumped).toEqual({ id: "b", host: "studio", tab: "messages", back: [{ id: "a", host: "studio", tab: "messages" }] });
    expect(selectionReducer(selectionReducer(run({ type: "click", id: "a" }), { type: "jump", id: "b" }), { type: "click", id: "c", host: "mini" })).toEqual({ id: "c", host: "mini", tab: "messages", back: [] });
    expect(selectionReducer(jumped, { type: "back" })).toEqual({ id: "a", host: "studio", tab: "messages", back: [] });
  });

  it("disambiguates two provider subagents sharing a child id under different parents, and separates them from a same-id real task", () => {
    const subUnderA = run({ type: "click", id: "child-1", subagentParentId: "parent-A" });
    expect(subUnderA).toEqual({ id: "child-1", subagentParentId: "parent-A", tab: "messages", back: [] });
    // Clicking same child-1 under parent-B updates selection instead of treating it as a no-op!
    const subUnderB = selectionReducer(subUnderA, { type: "click", id: "child-1", subagentParentId: "parent-B" });
    expect(subUnderB).toEqual({ id: "child-1", subagentParentId: "parent-B", tab: "messages", back: [] });
    // Clicking a real task with id "child-1" records `subagentParentId: null` so removing the real task never falls back to a subagent!
    const realTask = selectionReducer(subUnderB, { type: "click", id: "child-1", subagentParentId: null });
    expect(realTask).toEqual({ id: "child-1", subagentParentId: null, tab: "messages", back: [] });
    // Jumping from subUnderA to parent-A resolves to the real parent and going back restores `subagentParentId: "parent-A"`!
    const jumpedToParent = selectionReducer(subUnderA, { type: "jump", id: "parent-A" });
    expect(jumpedToParent).toEqual({
      id: "parent-A",
      tab: "messages",
      back: [{ id: "child-1", subagentParentId: "parent-A", tab: "messages" }],
    });
    expect(selectionReducer(jumpedToParent, { type: "back" })).toEqual(subUnderA);
    // Clicking a provider subagent whose id equals its parent's id still keeps the parent in `back`!
    const subSameAsParent = run({ type: "click", id: "parent-A", parent: "parent-A", subagentParentId: "parent-A" });
    expect(subSameAsParent).toEqual({
      id: "parent-A",
      subagentParentId: "parent-A",
      tab: "messages",
      back: [{ id: "parent-A", tab: "messages" }],
    });
  });


  it("jumps to a parent or subtask and goes back through the earlier cards", () => {
    const jumped = run({ type: "click", id: "a" }, { type: "jump", id: "b" }, { type: "jump", id: "c" });
    expect(jumped).toEqual({ id: "c", tab: "messages", back: [{ id: "a", tab: "messages" }, { id: "b", tab: "messages" }] });
    const once = selectionReducer(jumped, { type: "back" });
    expect(once).toEqual({ id: "b", tab: "messages", back: [{ id: "a", tab: "messages" }] });
    expect(selectionReducer(selectionReducer(once, { type: "back" }), { type: "back" })).toEqual({ id: "a", tab: "messages", back: [] });
    // A click on a card starts over.
    expect(selectionReducer(jumped, { type: "click", id: "c" })).toEqual({ id: "c", tab: "messages", back: [] });
  });

  it("keeps the parent to go back to when a card's subtask row shows the subtask", () => {
    const shown = run({ type: "click", id: "a" }, { type: "click", id: "child", parent: "p" });
    expect(shown).toEqual({ id: "child", tab: "messages", back: [{ id: "p", tab: "messages" }] });
    expect(selectionReducer(shown, { type: "click", id: "child", parent: "p" })).toBe(shown);
    expect(escapeStep(shown, false)).toBe("back");
    expect(selectionReducer(shown, { type: "back" })).toEqual({ id: "p", tab: "messages", back: [] });
    // A plain click on the same subtask drops the way back; a card is never its own parent.
    expect(selectionReducer(shown, { type: "click", id: "child" })).toEqual({ id: "child", tab: "messages", back: [] });
    expect(run({ type: "click", id: "p", parent: "p" })).toEqual({ id: "p", tab: "messages", back: [] });
  });

  it("restores each page when going back, including through Esc", () => {
    let state = run({ type: "click", id: "a" }, { type: "tab", tab: "info" }, { type: "jump", id: "b" });
    expect(state.tab).toBe("messages");
    state = selectionReducer(state, { type: "jump", id: "c" });
    state = selectionReducer(state, { type: "tab", tab: "info" });
    state = selectionReducer(state, { type: "back" });
    expect(state).toMatchObject({ id: "b", tab: "messages" });
    expect(escapeStep(state, true)).toBe("back");
    state = selectionReducer(state, { type: "back" });
    expect(state).toMatchObject({ id: "a", tab: "info" });
  });

  it("keeps at most twenty cards to go back to", () => {
    let state: SidebarSelection = NO_SELECTION;
    for (let index = 0; index < 30; index++) state = selectionReducer(state, { type: "jump", id: `c${index}` });
    expect(state.back).toHaveLength(SIDEBAR.history);
    expect(state.back[0]).toEqual({ id: "c9", tab: "messages" });
  });

  it("orders Esc: back, close the floating panel, let go of the card", () => {
    expect(escapeStep({ id: "b", tab: "messages", back: [{ id: "a", tab: "messages" }] }, true)).toBe("back");
    expect(escapeStep({ id: "b", tab: "messages", back: [] }, true)).toBe("close");
    expect(escapeStep({ id: "b", tab: "messages", back: [] }, false)).toBe("clear");
    expect(escapeStep(NO_SELECTION, false)).toBeNull();
  });
});

describe("sidebar preference", () => {
  afterEach(() => resetSidebarPreference());

  it("opens by default at 380 and remembers what was written", () => {
    expect(readSidebarPreference()).toEqual({ open: true, width: SIDEBAR.width });
    writeSidebarPreference({ open: false, width: 420 });
    expect(readSidebarPreference()).toEqual({ open: false, width: 420 });
  });

  it("remembers the tablet floating width separately from the desktop width", () => {
    writeSidebarPreference({ open: true, width: 420, floatingWidth: 350 });
    expect(readSidebarPreference()).toEqual({ open: true, width: 420, floatingWidth: 350 });
  });
});
