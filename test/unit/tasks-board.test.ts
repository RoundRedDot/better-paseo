import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));

import {
  EMPTY_PARAMS,
  activeFilterCount,
  decodeBoardParams,
  encodeBoardParams,
  isEmptyParams,
  lastBoardParams,
  rememberBoardParams,
  rememberBoardRoute,
  restoreBoardRoute,
  rememberLane,
  rememberedLane,
  resetBoardSessions,
  resolveBoardParams,
  toggleLabelItem,
  type BoardParams,
} from "../../client/tasks/board/params";
import {
  SWIPE,
  boardKeyReducer,
  clampFocus,
  defaultLane,
  laneAfter,
  sidebarCountParts,
  sidebarCountText,
  swallowsTap,
  swipeStep,
  tabsOverflow,
  LANES,
  LANE_SIZES,
  boardIsCompact,
  boardLaneLayout,
  laneLayout,
  type LaneShape,
} from "../../client/tasks/board/navigation";
import { activeChips, buildFilterOptions, cardFilterState, filterToCard, searchWorkspaceGroups, clearedParams, emptyGroupsIcon, groupChips, isChipGroup, projectOptions, shownFilterOptions, toggleProject, type ChipGroup } from "../../client/tasks/board/filter-options";
import { boardPalette, buttonOutline, cubicBezier } from "../../client/tasks/board/board-style";
import { hiddenSubtaskCount, holdRevealingTitles, keepSameLanes, restoredStops, withStopReasons } from "../../client/tasks/board/use-board";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { hostLanguage, resetTasksLanguage, resolveTasksLanguage } from "../../client/tasks/i18n";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { sampleCards } from "../../client/tasks/sample-cards";
import { ACTIVE_LANE_ORDER, EMPTY_FILTERS, LANE_ORDER, openOnHost, taskKey, type LaneId, type LaneModel, type TaskCard } from "../../client/tasks/model";
import { filterLanes, type TasksHandle } from "../../client/tasks/data";

const defaults = { hideSubtasks: false, doneWindow: "24h" as const };

describe("title refresh", () => {
  it("accepts timeline eligibility changes while holding the title and position", () => {
    const lanes = handle().lanes;
    const first = lanes.done.cards[0]!;
    const target = { ...first, id: "target", title: "Old title", autoReadTimeline: true };
    const updated = { ...target, title: "New title", autoReadTimeline: false };
    const last = { ...lanes, done: { ...lanes.done, cards: [first, target] } };
    const next = { ...last, done: { ...last.done, cards: [updated, first] } };
    expect(holdRevealingTitles(last, next, new Set([target.id])).done.cards)
      .toEqual([first, { ...target, autoReadTimeline: false }]);
  });

  it("lets another host's task under the id take the row at once, not held as the revealing one", () => {
    const lanes = handle().lanes;
    const first = lanes.done.cards[0]!;
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const target = { ...first, id: "target", title: "Old title" };
    const other = { ...target, title: "Studio's task", host: studio };
    const last = { ...lanes, done: { ...lanes.done, cards: [first, target] } };
    const next = { ...last, done: { ...last.done, cards: [other, first] } };
    expect(holdRevealingTitles(last, next, new Set([target.id])).done.cards).toEqual([other, first]);
  });

  it("does not hold another host's renamed task while the board's own task under its id reveals a title", () => {
    const lanes = handle().lanes;
    const first = lanes.done.cards[0]!;
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    // The board's own task left mid-reveal; Studio's task under the id took the row, and is renamed now.
    const other = { ...first, id: "target", title: "Studio's task", host: studio };
    const renamed = { ...other, title: "Studio's task, renamed" };
    const last = { ...lanes, done: { ...lanes.done, cards: [first, other] } };
    const next = { ...last, done: { ...last.done, cards: [renamed, first] } };
    expect(holdRevealingTitles(last, next, new Set([other.id])).done.cards).toEqual([renamed, first]);
  });

  it("opens a provider subagent's card on its parent's tab, judged on the card pressed", () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const sample = sampleCards().find((card) => card.id === "sample-done")!;
    const sub: TaskCard = { ...sample, id: "sub", subagent: { subtitle: null }, parent: { id: "parent", title: "Parent", missing: false, archived: false } };
    const open = vi.fn();
    openOnHost(sub.id, sub, open);
    openOnHost(sub.id, { ...sub, host: studio }, open);
    // Another id named from the card (a parent link) is opened as named.
    openOnHost("parent", sub, open);
    expect(open.mock.calls).toEqual([["parent"], ["parent", studio], ["parent"]]);
  });

  it("accepts availability and status while holding the title and position", () => {
    const lanes = handle().lanes;
    const first = lanes.done.cards[0]!;
    const target = { ...first, id: "target", title: "Old title", autoReadTimeline: true };
    const availability = { issue: null, blocked: { read: { code: "directory_missing" as const, detail: "/fixture/missing" } } };
    const updated = { ...target, title: "New title", status: "failed" as const, availability };
    const last = { ...lanes, done: { ...lanes.done, cards: [first, target] } };
    const next = { ...last, done: { ...last.done, cards: [updated, first] } };
    expect(holdRevealingTitles(last, next, new Set([target.id])).done.cards)
      .toEqual([first, { ...target, status: "failed", availability }]);
  });

  it("does not duplicate a historical child when its parent's old title is still revealing", () => {
    const sample = sampleCards().find((card) => card.id === "sample-done")!;
    const child: TaskCard = { ...sample, id: "child", title: "Child", lane: "archived", status: "archived", archived: "agent", children: [], parent: { id: "parent", title: "Old title", missing: false, archived: false } };
    const parent: TaskCard = { ...sample, id: "parent", title: "Old title", lane: "archived", status: "archived", archived: "agent", parent: null, children: [{ id: child.id, title: child.title, status: child.status, lane: child.lane, timing: child.timing }] };
    const lanes = handle().lanes;
    const previous = { ...lanes, archived: { ...lanes.archived, cards: [parent, child] } };
    const next = { ...lanes, archived: { ...lanes.archived, cards: [{ ...parent, title: "New title", children: [] }, { ...child, parent: { ...child.parent!, detached: true as const } }] } };
    const held = holdRevealingTitles(previous, next, new Set([parent.id]));
    const filtered = filterLanes(held, { ...EMPTY_FILTERS, hideSubtasks: true });
    expect(filtered.archived.cards.map((card) => card.id)).toEqual([parent.id]);
    expect(filtered.archived.cards[0]?.children.map((row) => row.id)).toEqual([child.id]);
  });

  it.each(LANE_ORDER)("holds only the revealing card at its old position, then accepts the final update once (%s)", (lane) => {
    const lanes = handle().lanes;
    const first = { ...lanes.done.cards[0]!, id: "first", lane };
    const target = { ...first, id: "target", title: "Old title" };
    const last = { ...lanes, [lane]: { ...lanes[lane], cards: [first, target] } };
    const updated = { ...target, title: "Complete generated title", timing: { ...target.timing, updatedAt: "2026-10-28T00:00:00Z" } };
    const next = { ...last, [lane]: { ...last[lane], cards: [updated, first] } };
    const held = holdRevealingTitles(last, next, new Set([target.id]));
    expect(held[lane].cards).toEqual([first, target]);
    expect(keepSameLanes(last, held)).toBe(last);
    for (const other of LANE_ORDER) if (other !== lane) expect(held[other]).toBe(last[other]);
    const released = holdRevealingTitles(held, next, new Set());
    expect(released).toBe(next);
    expect(released[lane].cards[0]).toBe(updated);
    expect(released[lane].cards[1]).toBe(first);
  });

  it.each(LANE_ORDER)("isolates a remote reveal from the same local id (%s)", (lane) => {
    const lanes = handle().lanes;
    const local = { ...lanes.done.cards[0]!, lane, title: "Local" };
    const remote = { ...local, title: "Remote", host: { id: "other", label: "Other", online: true, local: false } };
    const last = { ...lanes, [lane]: { ...lanes[lane], cards: [local, remote] } };
    const changed = { ...local, title: "Changed locally" };
    const next = { ...lanes, [lane]: { ...lanes[lane], cards: [{ ...remote, title: "Generated" }, changed] } };
    const held = holdRevealingTitles(last, next, new Set([taskKey(remote)]));
    expect(held[lane].cards[0]).toBe(changed);
    expect(held[lane].cards[1]).toBe(remote);
    expect(holdRevealingTitles(held, next, new Set())).toBe(next);
  });

  it("does not defer a status update or a move to another lane", () => {
    const lanes = handle().lanes;
    const target = lanes.running.cards[0]!;
    const status = { ...target, error: "Task status updated" };
    const next = { ...lanes, running: { ...lanes.running, cards: [status] } };
    expect(holdRevealingTitles(lanes, next, new Set([target.id]))).toBe(next);
    const moved = { ...next, running: { ...next.running, cards: [] }, done: { ...next.done, cards: [{ ...status, lane: "done" as const, title: "Generated title" }] } };
    expect(holdRevealingTitles(lanes, moved, new Set([target.id]))).toBe(moved);
  });

  it("keeps other card updates and paging live, and does not restore a removed card", () => {
    const lanes = handle().lanes;
    const first = { ...lanes.done.cards[0]!, id: "first", lane: "archived" as const };
    const target = { ...first, id: "target" };
    const last = { ...lanes, archived: { ...lanes.archived, cards: [first, target] } };
    const updatedFirst = { ...first, title: "Unrelated update" };
    const next = { ...last, archived: { ...last.archived, cards: [{ ...target, title: "Generated" }, updatedFirst], hasMore: true } };
    const held = holdRevealingTitles(last, next, new Set([target.id]));
    expect(held.archived.cards).toEqual([updatedFirst, target]);
    expect(held.archived.cards[0]).toBe(updatedFirst);
    expect(held.archived.hasMore).toBe(true);
    const removed = { ...next, archived: { ...next.archived, cards: [updatedFirst] } };
    expect(holdRevealingTitles(held, removed, new Set([target.id]))).toBe(removed);
  });
});

afterEach(() => resetBoardSessions());

describe("board params", () => {
  it("restores edits after a reload of the same route, but applies a different deep link", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
    try {
      for (const [from, to] of [["24h", "7d"], ["7d", "24h"]] as const) {
        const route = { win: from, q: "old" };
        const edited = { ...EMPTY_PARAMS, doneWindow: to, query: "new", labels: ["docs"] };
        rememberBoardRoute("h1", route, edited);
        expect(restoreBoardRoute("h1", route)).toEqual(edited);
        expect(restoreBoardRoute("h1", { win: "all" })).toEqual({ ...EMPTY_PARAMS, doneWindow: "all" });
        expect(restoreBoardRoute("h2", route)).toEqual({ ...EMPTY_PARAMS, doneWindow: from, query: "old" });
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("round-trips every field, including commas and non-ASCII in list items", () => {
    const params: BoardParams = {
      query: "迁移 脚本",
      workspaceIds: ["wks_1", "wks,2"],
      providers: ["claude", "codex"],
      labels: ["上游 PR", "a/b%c"],
      hosts: ["host-a", "host,b"],
      hideSubtasks: false,
      doneWindow: "7d",
      sort: { key: "branch", direction: "desc" },
    };
    const encoded = encodeBoardParams(params);
    expect(Object.values(encoded).every((value) => typeof value === "string")).toBe(true);
    expect(decodeBoardParams(encoded)).toEqual(params);
    expect(encodeBoardParams(decodeBoardParams(encoded))).toEqual(encoded);
  });

  it("leaves out empty and following values", () => {
    expect(encodeBoardParams(EMPTY_PARAMS)).toEqual({});
    expect(encodeBoardParams({ ...EMPTY_PARAMS, query: "  " })).toEqual({});
    expect(encodeBoardParams({ ...EMPTY_PARAMS, hideSubtasks: true })).toEqual({ sub: "1" });
    expect(isEmptyParams({})).toBe(true);
    expect(isEmptyParams({ other: "x", win: "1y" })).toBe(true);
    expect(isEmptyParams({ q: "x" })).toBe(false);
  });

  it("decodes garbage to empty values without throwing", () => {
    expect(decodeBoardParams(undefined)).toEqual(EMPTY_PARAMS);
    expect(decodeBoardParams({ ws: "%E0%A4%A,ok,,ok", sub: "maybe", win: "1y", tabs: "true" })).toEqual({
      ...EMPTY_PARAMS,
      workspaceIds: ["ok"],
    });
  });

  it("canonicalizes duplicate-key and blank label params across decode, toggle, chips, counts and filtering", () => {
    const decoded = decodeBoardParams({ label: "Urgent,URGENT,%20%20,Needs%20%20Review,needs%20review" });
    expect(decoded.labels).toEqual(["Urgent", "Needs Review"]);
    expect(activeFilterCount(decoded, defaults)).toBe(2);

    // Blank-only label params decode to empty so activeFilterCount is 0 (no "Clear filters" when unfiltered).
    const blankOnly = decodeBoardParams({ label: "%20%20, ,%09" });
    expect(blankOnly.labels).toEqual([]);
    expect(isEmptyParams({ label: "%20%20, " })).toBe(true);
    expect(activeFilterCount(blankOnly, defaults)).toBe(0);

    // Un-canonicalized params passed directly still produce one chip per key, accurate counts, and 0 for blanks.
    const rawParams: BoardParams = { ...EMPTY_PARAMS, labels: ["Urgent", "URGENT", "   "] };
    expect(activeFilterCount(rawParams, defaults)).toBe(1);
    expect(activeFilterCount({ ...EMPTY_PARAMS, labels: ["   ", "\t"] }, defaults)).toBe(0);
    const tasks = handle();
    tasks.labels = [{ name: "URGENT", color: "#d88381" }];
    const options = buildFilterOptions(tasks, rawParams);
    const chips = activeChips(rawParams, defaults, options, BOARD_STRINGS.en);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ value: "URGENT", color: "#d88381" });
    expect(chips[0]!.clear(rawParams).labels).toEqual([]);
    expect(activeChips({ ...EMPTY_PARAMS, labels: ["   "] }, defaults, options, BOARD_STRINGS.en)).toEqual([]);

    // Unknown selected labels use the normalized name for both option id and label.
    const unknownOptions = buildFilterOptions(tasks, { ...EMPTY_PARAMS, labels: ["  foo   bar  "] });
    const unknown = unknownOptions.labels.find((option) => option.label === "foo bar");
    expect(unknown).toMatchObject({ id: "foo bar", label: "foo bar", on: true });

    // toggleLabelItem normalizes on add, ignores blanks, and collapses duplicates on toggle.
    expect(toggleLabelItem(["  "], "  New   Tag  ")).toEqual(["New Tag"]);
    expect(toggleLabelItem(["Urgent"], "   ")).toEqual(["Urgent"]);
    expect(toggleLabelItem(["Urgent", "URGENT"], "urgent")).toEqual([]);
  });

  it("resolves switches that follow the settings", () => {
    expect(resolveBoardParams(EMPTY_PARAMS, { hideSubtasks: true, doneWindow: "all" })).toEqual({
      filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true },
      doneWindow: "all",
    });
    expect(resolveBoardParams({ ...EMPTY_PARAMS, hideSubtasks: false, doneWindow: "7d" }, { hideSubtasks: true, doneWindow: "all" }).doneWindow).toBe("7d");
  });

  it("counts active filters for the phone, tablet and desktop badges", () => {
    expect(activeFilterCount(EMPTY_PARAMS, defaults)).toBe(0);
    const params: BoardParams = { ...EMPTY_PARAMS, workspaceIds: ["a", "b"], providers: ["claude"], query: "x", doneWindow: "7d" };
    expect(activeFilterCount(params, defaults)).toBe(4);
    for (const doneWindow of ["24h", "7d", "all"] as const) {
      expect(activeFilterCount({ ...EMPTY_PARAMS, doneWindow }, defaults)).toBe(0);
      expect(activeFilterCount({ ...EMPTY_PARAMS, doneWindow }, { ...defaults, doneWindow: "all" })).toBe(0);
    }
  });

  it.each([null, false, true])("keeps the filter badge independent of hideSubtasks=%s", (hideSubtasks) => {
    for (const hiddenByDefault of [false, true]) {
      const settings = { ...defaults, hideSubtasks: hiddenByDefault };
      expect(activeFilterCount({ ...EMPTY_PARAMS, hideSubtasks }, settings)).toBe(0);
      expect(activeFilterCount({ ...EMPTY_PARAMS, hideSubtasks, providers: ["claude"], labels: ["docs"] }, settings)).toBe(2);
    }
  });

  it("keeps the last board state per host for the session", () => {
    expect(lastBoardParams("h1")).toBe(EMPTY_PARAMS);
    const one = { ...EMPTY_PARAMS, query: "one" };
    const two = { ...EMPTY_PARAMS, query: "two" };
    rememberBoardParams("h1", one);
    rememberBoardParams("h2", two);
    expect(lastBoardParams("h1")).toBe(one);
    expect(lastBoardParams()).toBe(two);
    rememberLane("h1", "review");
    expect(rememberedLane("h1")).toBe("review");
    expect(rememberedLane("h2")).toBeNull();
  });

  it("brings each host's board state back after the bundle is evaluated again", async () => {
    rememberBoardParams("h1", { ...EMPTY_PARAMS, query: "ring", providers: ["codex"], sort: { key: "title", direction: "desc" } });
    rememberLane("h1", "review");
    // A reconnect evaluates the bundle again: fresh module state, the same global.
    vi.resetModules();
    const again = await import("../../client/tasks/board/params");
    again.rememberCollapsed("h2", ["done"]);
    vi.resetModules();
    const third = await import("../../client/tasks/board/params");
    expect(again).not.toBe(third);
    expect(third.lastBoardParams("h1")).toEqual({ ...EMPTY_PARAMS, query: "ring", providers: ["codex"], sort: { key: "title", direction: "desc" } });
    expect(third.rememberedLane("h1")).toBe("review");
    expect(third.rememberedCollapsed("h2")).toEqual(["done"]);
    expect(third.lastBoardParams("h3")).toBe(third.EMPTY_PARAMS);
  });

  it("drops what an earlier version carried that no longer decodes", async () => {
    const carry = new Map([["h1", { session: { params: { q: 3 }, lane: "backlog", collapsed: ["done", "nope", 7] } }]]);
    (globalThis as Record<string, unknown>).__betterPaseoTasksCarry = carry;
    vi.resetModules();
    const fresh = await import("../../client/tasks/board/params");
    expect(fresh.lastBoardParams("h1")).toBe(fresh.EMPTY_PARAMS);
    expect(fresh.rememberedLane("h1")).toBeNull();
    expect(fresh.rememberedCollapsed("h1")).toEqual(["done"]);
  });
});

describe("board keyboard", () => {
  const lanes = (counts: Partial<Record<LaneId, number>>, collapsed: LaneId[] = []): LaneShape[] =>
    LANE_ORDER.map((id) => ({ id, count: counts[id] ?? 0, collapsed: collapsed.includes(id) }));

  it("lands on the first card of the first lane with cards", () => {
    expect(boardKeyReducer(null, "j", lanes({ running: 2, done: 1 }))).toEqual({ focus: { lane: "running", index: 0 }, effect: null, handled: true });
    expect(boardKeyReducer(null, "ArrowRight", lanes({}))).toEqual({ focus: null, effect: null, handled: false });
  });

  it("moves within a lane and stops at its ends", () => {
    const shape = lanes({ running: 3 });
    expect(boardKeyReducer({ lane: "running", index: 0 }, "j", shape).focus).toEqual({ lane: "running", index: 1 });
    expect(boardKeyReducer({ lane: "running", index: 2 }, "ArrowDown", shape).focus).toEqual({ lane: "running", index: 2 });
    expect(boardKeyReducer({ lane: "running", index: 1 }, "k", shape).focus).toEqual({ lane: "running", index: 0 });
    expect(boardKeyReducer({ lane: "running", index: 0 }, "ArrowUp", shape).focus).toEqual({ lane: "running", index: 0 });
  });

  it("moves across lanes, skipping empty and collapsed ones, and clamps the row", () => {
    const shape = lanes({ needs_input: 1, running: 4, review: 2, done: 5 }, ["review"]);
    expect(boardKeyReducer({ lane: "running", index: 3 }, "l", shape).focus).toEqual({ lane: "done", index: 3 });
    expect(boardKeyReducer({ lane: "running", index: 3 }, "h", shape).focus).toEqual({ lane: "needs_input", index: 0 });
    expect(boardKeyReducer({ lane: "needs_input", index: 0 }, "ArrowLeft", shape)).toEqual({ focus: { lane: "needs_input", index: 0 }, effect: null, handled: true });
    const gap = lanes({ needs_input: 1, done: 1 });
    expect(boardKeyReducer({ lane: "needs_input", index: 0 }, "ArrowRight", gap).focus).toEqual({ lane: "done", index: 0 });
  });

  it("maps Enter, Escape and slash to effects", () => {
    const shape = lanes({ running: 1 });
    expect(boardKeyReducer({ lane: "running", index: 0 }, "Enter", shape).effect).toBe("open");
    expect(boardKeyReducer(null, "Enter", shape)).toEqual({ focus: null, effect: null, handled: false });
    expect(boardKeyReducer({ lane: "running", index: 0 }, "Escape", shape).effect).toBe("cancel");
    expect(boardKeyReducer(null, "/", shape)).toEqual({ focus: null, effect: "search", handled: true });
    expect(boardKeyReducer(null, "x", shape).handled).toBe(false);
  });

  it("clamps a focus left behind by a shrinking or collapsed lane", () => {
    expect(clampFocus({ lane: "running", index: 4 }, lanes({ running: 2 }))).toEqual({ lane: "running", index: 1 });
    expect(clampFocus({ lane: "running", index: 0 }, lanes({}))).toBeNull();
    expect(clampFocus({ lane: "running", index: 0 }, lanes({ running: 2 }, ["running"]))).toBeNull();
    expect(boardKeyReducer({ lane: "running", index: 9 }, "Enter", lanes({ running: 2 })).focus).toEqual({ lane: "running", index: 1 });
  });
});

describe("phone lanes", () => {
  it("decides a swipe by distance and by angle", () => {
    expect(swipeStep(-SWIPE.distance, 0)).toBe(1);
    expect(swipeStep(SWIPE.distance, 0)).toBe(-1);
    expect(swipeStep(-(SWIPE.distance - 1), 0)).toBe(0);
    expect(swipeStep(-60, 40)).toBe(1);
    expect(swipeStep(-60, 41)).toBe(0);
    expect(swipeStep(0, 200)).toBe(0);
  });

  it("lets the tabs size to content only when one outgrows its fifth", () => {
    expect(tabsOverflow({}, 400)).toBe(false);
    expect(tabsOverflow({ running: { row: { x: 0, width: 80 } } }, 400)).toBe(false);
    expect(tabsOverflow({ waiting: { row: { x: 0, width: 81 } } }, 400)).toBe(true);
    expect(tabsOverflow({ running: { row: { x: 0, width: 112 } } }, 400)).toBe(true);
    expect(tabsOverflow({ running: { row: { x: 0, width: 112 } } }, 0)).toBe(false);
  });

  it("does not wrap past either end", () => {
    expect(laneAfter("needs_input", 1)).toBe("running");
    expect(laneAfter("running", 1)).toBe("waiting");
    expect(laneAfter("waiting", 1)).toBe("review");
    expect(laneAfter("needs_input", -1)).toBeNull();
    expect(laneAfter("done", 1)).toBeNull();
    expect(laneAfter("review", 0)).toBeNull();
  });

  it("swallows taps for 350 ms after a swipe", () => {
    expect(swallowsTap(null, 1000)).toBe(false);
    expect(swallowsTap(1000, 1349)).toBe(true);
    expect(swallowsTap(1000, 1350)).toBe(false);
  });

  it("opens on needs-input when it has cards, else running, unless the session picked one", () => {
    expect(defaultLane(2, null)).toBe("needs_input");
    expect(defaultLane(0, null)).toBe("running");
    expect(defaultLane(2, "done")).toBe("done");
  });
});

describe("sidebar counts", () => {
  const counts = { needsInput: 2, running: 3, waiting: 55, review: 4 };
  const input = (count: number) => ({ lane: "needs_input", count });
  const running = (count: number) => ({ lane: "running", count });
  const review = (count: number) => ({ lane: "review", count });
  it.each([
    ["all", counts, [input(2), running(3), { lane: "waiting", count: 55 }, review(4)], "2 need input, 3 running, 55 waiting, 4 to review", "2 个待输入，3 个运行中，55 个等待中，4 个待查看"],
    ["input-only", counts, [input(2)], "2 need input", "2 个待输入"],
    ["none", counts, [], "", ""],
    ["all", { needsInput: 1, running: 0, review: 0 }, [input(1)], "1 need input", "1 个待输入"],
    ["all", { needsInput: 0, running: 4, review: 1 }, [running(4), review(1)], "4 running, 1 to review", "4 个运行中，1 个待查看"],
    ["all", { needsInput: 0, running: 0, review: 5 }, [review(5)], "5 to review", "5 个待查看"],
    ["input-only", { needsInput: 0, running: 4, review: 1 }, [], "", ""],
    ["all", { needsInput: 0, running: 0, review: 0 }, [], "", ""],
  ] as const)("%s with %j", (mode, value, parts, en, zh) => {
    const result = sidebarCountParts({ waiting: 0, ...value }, mode);
    expect(result).toEqual(parts);
    expect(sidebarCountText(result, "en")).toBe(en);
    expect(sidebarCountText(result, "zh")).toBe(zh);
  });
});

function handle(): TasksHandle {
  const cards = sampleCards(Date.parse("2026-10-20T12:00:00Z"));
  const lanes = Object.fromEntries(
    LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id), hasMore: false, loading: false }]),
  ) as Record<LaneId, LaneModel>;
  return {
    lanes,
    counts: { needsInput: 1, running: 2, waiting: 0, review: 2, done: 1, archived: 0 },
    byId: new Map(cards.map((card) => [card.id, card])),
    workspaces: [
      { id: "wks_sample", name: "tasks-board", projectId: "prj_sample", projectName: "better-paseo", projectPath: "/Users/alice/better-paseo" },
      { id: "wks_other", name: "main", projectId: "prj_other", projectName: "paseo" },
    ],
    providers: [
      { id: "claude", label: "Claude" },
      { id: "codex", label: "Codex" },
    ],
    labels: [
      { name: "frontend", color: "#8b5cf6" },
      { name: "docs", color: "#0ea5e9" },
    ],
    ready: true,
    error: null,
    refresh: async () => "done" as const,
    loadMoreDone() {},
    resolveParent() {},
    refreshParent: async () => false,
    refreshReads() {},
    refreshUnreads() {},
    requestProjectIcon() {},
  };
}

describe("filter options", () => {
  it("counts visible subtasks across groups when their display is toggled", () => {
    const tasks = handle();
    const base = tasks.lanes.running.cards[0]!;
    tasks.labels = base.labels;
    const child = { ...base, id: "child", parent: { id: "parent", title: "Parent", missing: false, archived: false } };
    const parent = { ...base, id: "parent", parent: null, children: [
      { id: child.id, title: child.title, status: child.status },
      { id: "provider-child", title: "Provider child", status: base.status, kind: "provider" as const, lane: base.lane, timing: base.timing },
    ] };
    for (const lane of LANE_ORDER) tasks.lanes[lane] = { ...tasks.lanes[lane], cards: lane === "running" ? [parent, child] : [] };
    const shown = buildFilterOptions(tasks, { ...EMPTY_PARAMS, hideSubtasks: false });
    const hidden = buildFilterOptions(tasks, { ...EMPTY_PARAMS, hideSubtasks: true });
    expect(shown.agents.find((option) => option.id === base.provider)?.count).toBe(3);
    expect(hidden.agents.find((option) => option.id === base.provider)?.count).toBe(1);
    expect(shown.workspaceGroups[0]!.items[0]!.count).toBe(3);
    expect(hidden.workspaceGroups[0]!.items[0]!.count).toBe(1);
    expect(projectOptions(shown)[0]!.count).toBe(3);
    expect(projectOptions(hidden)[0]!.count).toBe(1);
    for (const label of base.labels) {
      expect(shown.labels.find((option) => option.id === label.name)?.count).toBe(3);
      expect(hidden.labels.find((option) => option.id === label.name)?.count).toBe(1);
    }
  });

  it("keeps the workspaces whose name and project name hold every word of a search", () => {
    const item = (id: string, label: string) => ({ id, label, count: 0, on: false });
    const group = (projectId: string, projectName: string, items: ReturnType<typeof item>[]) => ({ projectId, projectName, projectKey: null, projectIcon: null, projectPath: null, items });
    const groups = [group("pay", "payments-svc", [item("a", "main"), item("b", "fix/refund")]), group("web", "web-app", [item("c", "main")])];
    const kept = (query: string) => searchWorkspaceGroups(groups, query).map((g) => `${g.projectId}:${g.items.map((i) => i.id).join(",")}`);
    expect(searchWorkspaceGroups(groups, "  ")).toBe(groups);
    expect(kept("PAYMENTS")).toEqual(["pay:a,b"]);
    expect(kept("main")).toEqual(["pay:a", "web:c"]);
    expect(kept("web main")).toEqual(["web:c"]);
    expect(kept("refund web")).toEqual([]);
  });

  it("groups workspaces by project and counts every loaded card, including done and archived", () => {
    const tasks = handle();
    const done = tasks.lanes.done.cards[0]!;
    tasks.lanes.archived = {
      ...tasks.lanes.archived,
      cards: [{
        ...done,
        id: "archived-copy",
        lane: "archived",
        status: "archived",
        provider: "codex",
        labels: [{ name: "docs", color: "#0ea5e9" }],
        location: { ...done.location, workspaceId: "wks_other" },
      }],
    };
    const options = buildFilterOptions(tasks, { ...EMPTY_PARAMS, providers: ["codex", "gone"] });
    expect(options.workspaceGroups.map((group) => group.projectName)).toEqual(["better-paseo", "paseo"]);
    // Five active cards plus the done card in this workspace, and the archived copy in the other.
    expect(options.workspaceGroups[0]!.items[0]).toMatchObject({ id: "wks_sample", count: 6, on: false });
    expect(options.workspaceGroups[1]!.items[0]).toMatchObject({ id: "wks_other", count: 1, on: false });
    expect(options.workspaceGroups[0]!.projectPath).toBe("/Users/alice/better-paseo");
    expect(options.agents).toEqual([
      { id: "claude", label: "Claude", count: 5, on: false },
      { id: "codex", label: "Codex", count: 2, on: true },
      { id: "gone", label: "gone", count: 0, on: true },
    ]);
    expect(options.labels.find((label) => label.id === "docs")).toMatchObject({ count: 2, color: "#0ea5e9" });
  });

  it("lists the options with no active task only while empty groups show, a picked one always", () => {
    const tasks = {
      ...handle(),
      workspaces: [
        { id: "wks_sample", name: "tasks-board", projectId: "prj_sample", projectName: "better-paseo" },
        { id: "wks_idle", name: "idle", projectId: "prj_sample", projectName: "better-paseo" },
        { id: "wks_quiet", name: "main", projectId: "prj_quiet", projectName: "quiet" },
      ],
      providers: [...handle().providers, { id: "pi", label: "Pi" }],
      labels: [...handle().labels, { name: "unused", color: null }],
    };
    const options = buildFilterOptions(tasks, EMPTY_PARAMS);
    const all = shownFilterOptions(options, true);
    expect(all.workspaceGroups).toBe(options.workspaceGroups);
    expect(all.projects.map((project) => `${project.id}|${project.count}`)).toEqual(["prj_sample|6", "prj_quiet|0"]);
    expect(all.agents.map((agent) => agent.id)).toContain("pi");
    expect(all.labels.map((label) => label.id)).toContain("unused");

    const busy = shownFilterOptions(options, false);
    expect(busy.workspaceGroups.map((group) => `${group.projectId}:${group.items.map((item) => item.id).join(",")}`)).toEqual(["prj_sample:wks_sample"]);
    expect(busy.projects.map((project) => project.id)).toEqual(["prj_sample"]);
    expect(busy.agents.every((agent) => agent.count > 0)).toBe(true);
    expect(busy.labels.map((label) => label.id)).not.toContain("unused");
    // Picking the listed project still picks its workspace that is not listed.
    expect(toggleProject(EMPTY_PARAMS, busy.projects[0]!).workspaceIds).toEqual(["wks_sample", "wks_idle"]);
    // Picked, an empty one stays listed so it can be dropped.
    const picked = shownFilterOptions(buildFilterOptions(tasks, { ...EMPTY_PARAMS, providers: ["pi"], labels: ["unused"], workspaceIds: ["wks_quiet"] }), false);
    expect(picked.agents.map((agent) => agent.id)).toContain("pi");
    expect(picked.labels.map((label) => label.id)).toContain("unused");
    expect(picked.projects.map((project) => project.id)).toEqual(["prj_sample", "prj_quiet"]);
    expect(emptyGroupsIcon(true)).toBe("Layers");
    expect(emptyGroupsIcon(false)).toBe("ListFilter");
  });

  it("tells same-named workspaces of a project apart by folder, else by id", () => {
    const base = handle();
    const tasks = {
      ...base,
      workspaces: [
        { id: "wks_a00001", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc" },
        { id: "wks_a00002", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc-2" },
        { id: "wks_a00003", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc-2" },
        { id: "wks_a00004", name: "main", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc" },
        { id: "wks_other", name: "fix/refund", projectId: "prj_other", projectName: "paseo", folder: "paseo" },
      ],
    };
    const options = buildFilterOptions(tasks, EMPTY_PARAMS);
    const pay = options.workspaceGroups.find((group) => group.projectId === "prj_pay")!;
    expect(pay.items.map((item) => item.label)).toEqual([
      "fix/refund \u00b7 payments-svc",
      "fix/refund \u00b7 a00002",
      "fix/refund \u00b7 a00003",
      "main",
    ]);
    // The same name in another project is not a clash.
    expect(options.workspaceGroups.find((group) => group.projectId === "prj_other")!.items[0]!.label).toBe("fix/refund");
    expect(new Set(pay.items.map((item) => item.label)).size).toBe(pay.items.length);
  });

  it("folds a project's picked workspaces into one chip", () => {
    const base = handle();
    const tasks = {
      ...base,
      workspaces: [
        { id: "wks_p1", name: "main", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc" },
        { id: "wks_p2", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc-2" },
        { id: "wks_p3", name: "fix/ledger", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc-3" },
        { id: "wks_o1", name: "main", projectId: "prj_web", projectName: "web", folder: "web" },
        { id: "wks_o2", name: "feat/nav", projectId: "prj_web", projectName: "web", folder: "web-2" },
        { id: "wks_o3", name: "feat/footer", projectId: "prj_web", projectName: "web", folder: "web-3" },
        { id: "wks_s1", name: "solo", projectId: "prj_solo", projectName: "solo", folder: "solo" },
      ],
    };
    const params: BoardParams = { ...EMPTY_PARAMS, workspaceIds: ["wks_p1", "wks_o2", "wks_p2", "wks_s1", "wks_p3", "wks_o3", "wks_gone"] };
    const chips = activeChips(params, defaults, buildFilterOptions(tasks, params), BOARD_STRINGS.zh);
    expect(chips.map((chip) => `${chip.kind}|${chip.value}`)).toEqual(["项目|payments-svc", "工作区|web \u00b7 2", "工作区|solo", "工作区|wks_gone"]);
    expect(chips[0]!.clear(params).workspaceIds).toEqual(["wks_o2", "wks_s1", "wks_o3", "wks_gone"]);
    expect(chips[1]!.clear(params).workspaceIds).toEqual(["wks_p1", "wks_p2", "wks_s1", "wks_p3", "wks_gone"]);
    const one = { ...EMPTY_PARAMS, workspaceIds: ["wks_o2"] };
    expect(activeChips(one, defaults, buildFilterOptions(tasks, one), BOARD_STRINGS.zh).map((chip) => chip.value)).toEqual(["web / feat/nav"]);
  });

  it("selects projectless workspaces separately from stale workspace filters", () => {
    const tasks = { ...handle(), workspaces: [
      { id: "wks_a", name: "Notes", projectId: null, projectName: "No project", folder: "notes" },
      { id: "wks_b", name: "Review", projectId: null, projectName: "No project", folder: "review" },
    ] };
    const params = { ...EMPTY_PARAMS, workspaceIds: ["wks_gone"] };
    const options = buildFilterOptions(tasks, params);
    const projects = projectOptions(options);
    expect(projects.map(({ label }) => label)).toEqual(["No project"]);
    expect(toggleProject(params, projects[0]!).workspaceIds).toEqual(["wks_gone", "wks_a", "wks_b"]);
  });

  it("picks a project as all of its workspaces", () => {
    const tasks = {
      ...handle(),
      workspaces: [
        { id: "wks_p1", name: "main", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc" },
        { id: "wks_p2", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc-2" },
        { id: "wks_w1", name: "main", projectId: "prj_web", projectName: "web", folder: "web" },
      ],
    };
    const some: BoardParams = { ...EMPTY_PARAMS, workspaceIds: ["wks_p2", "wks_gone"] };
    const projects = projectOptions(buildFilterOptions(tasks, some));
    // The workspace nobody knows has no project to pick.
    expect(projects.map((project) => `${project.id}|${project.label}|${project.on}`)).toEqual(["prj_pay|payments-svc|false", "prj_web|web|false"]);
    // A project with only some workspaces picked picks the rest.
    const picked = toggleProject(some, projects[0]!);
    expect(picked.workspaceIds).toEqual(["wks_p2", "wks_gone", "wks_p1"]);
    const again = projectOptions(buildFilterOptions(tasks, picked));
    expect(again[0]!.on).toBe(true);
    expect(activeChips(picked, defaults, buildFilterOptions(tasks, picked), BOARD_STRINGS.zh).map((chip) => `${chip.kind}|${chip.value}`)).toEqual(["项目|payments-svc", "工作区|wks_gone"]);
    // Picked whole, it drops all its workspaces.
    expect(toggleProject(picked, again[0]!).workspaceIds).toEqual(["wks_gone"]);
  });

  it("filters the board to a card's agent, workspace or project from its menu", () => {
    const workspaces = [
      { id: "wks_p1", name: "main", projectId: "prj_pay", projectName: "payments-svc" },
      { id: "wks_p2", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc" },
      { id: "wks_w1", name: "main", projectId: "prj_web", projectName: "web" },
    ];
    const card = (provider: string, workspaceId: string | null, projectId: string | null) =>
      ({ ...sampleCards()[0]!, provider, location: { ...sampleCards()[0]!.location, workspaceId, projectId } }) as TaskCard;
    const pay = card("claude", "wks_p2", "prj_pay");
    const start: BoardParams = { ...EMPTY_PARAMS, query: "refund", labels: ["bug"], providers: ["codex"], workspaceIds: ["wks_w1"] };
    expect(cardFilterState(start, pay, workspaces)).toEqual({ agent: false, workspace: false, project: false });
    // One filter becomes the card's; search and labels stay.
    const agent = filterToCard(start, pay, workspaces, "agent");
    expect(agent).toEqual({ ...start, providers: ["claude"] });
    expect(cardFilterState(agent, pay, workspaces).agent).toBe(true);
    // Workspace and project share the workspace filter: each replaces the other.
    const workspace = filterToCard(agent, pay, workspaces, "workspace");
    expect(workspace.workspaceIds).toEqual(["wks_p2"]);
    const project = filterToCard(workspace, pay, workspaces, "project");
    expect(project.workspaceIds).toEqual(["wks_p1", "wks_p2"]);
    expect(cardFilterState(project, pay, workspaces)).toEqual({ agent: true, workspace: false, project: true });
    // Chosen again while on, it clears that filter only.
    expect(filterToCard(project, pay, workspaces, "project")).toEqual({ ...project, workspaceIds: [] });
    expect(filterToCard(project, pay, workspaces, "agent")).toEqual({ ...project, providers: [] });
    // A card without a workspace, or of a project Paseo does not list, has no such row and changes nothing.
    const loose = card("claude", null, "prj_gone");
    expect(cardFilterState(start, loose, workspaces)).toEqual({ agent: false, workspace: null, project: null });
    expect(filterToCard(start, loose, workspaces, "project")).toBe(start);
  });

  it("folds several chips of one filter into a group where its first chip stood", () => {
    const base = handle();
    const tasks = {
      ...base,
      workspaces: [
        { id: "wks_p1", name: "main", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc" },
        { id: "wks_p2", name: "fix/refund", projectId: "prj_pay", projectName: "payments-svc", folder: "payments-svc-2" },
        { id: "wks_w1", name: "main", projectId: "prj_web", projectName: "web", folder: "web" },
        { id: "wks_w2", name: "feat/nav", projectId: "prj_web", projectName: "web", folder: "web-2" },
        { id: "wks_s1", name: "solo", projectId: "prj_solo", projectName: "solo", folder: "solo" },
      ],
    };
    const params: BoardParams = { ...EMPTY_PARAMS, labels: ["docs", "api"], workspaceIds: ["wks_p1", "wks_p2", "wks_w1", "wks_w2", "wks_s1"], providers: ["claude"], query: "ring" };
    const entries = groupChips(activeChips(params, defaults, buildFilterOptions(tasks, params), BOARD_STRINGS.zh), BOARD_STRINGS.zh);
    expect(entries.map((entry) => (isChipGroup(entry) ? `[${entry.label}]` : `${entry.kind}|${entry.value}`))).toEqual([
      "[已选择 2 个标签]",
      "[已选择 2 个项目和 1 个工作区]",
      "Agent|Claude",
      "包含|「ring」",
    ]);
    const workspaces = entries[1] as ChipGroup;
    expect(workspaces.clear(params)).toMatchObject({ workspaceIds: [], labels: ["docs", "api"] });
    expect((entries[0] as ChipGroup).clear(params).labels).toEqual([]);
    const en = groupChips(activeChips(params, defaults, buildFilterOptions(tasks, params), BOARD_STRINGS.en), BOARD_STRINGS.en);
    expect((en[1] as ChipGroup).label).toBe("2 projects and 1 workspace selected");
  });

  it("lists applied filters as chips that clear one at a time", () => {
    const params: BoardParams = { ...EMPTY_PARAMS, workspaceIds: ["wks_sample"], labels: ["docs"], query: "ring", doneWindow: "all", hideSubtasks: true };
    const options = buildFilterOptions(handle(), params);
    const chips = activeChips(params, defaults, options, BOARD_STRINGS.zh);
    expect(chips.map((chip) => `${chip.kind}|${chip.value}`)).toEqual([
      "标签|docs",
      "工作区|better-paseo / tasks-board",
      "|隐藏子任务",
      "包含|「ring」",
      "已完成|全部",
    ]);
    expect(chips[0]!.clear(params).labels).toEqual([]);
    expect(chips.find((chip) => chip.key === "win")!.clear(params).doneWindow).toBeNull();
    expect(clearedParams(params)).toEqual(EMPTY_PARAMS);
  });
});

describe("action button outline", () => {
  afterEach(() => {
    delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
  });

  it("is a 0.5 pt border on a phone", () => {
    expect(buttonOutline("#f00")).toEqual({ borderWidth: 0.5, borderColor: "#f00" });
    expect(buttonOutline("#f00", { right: null, left: "#0f0" })).toEqual({
      borderTopWidth: 0.5,
      borderTopColor: "#f00",
      borderRightWidth: 0,
      borderBottomWidth: 0.5,
      borderBottomColor: "#f00",
      borderLeftWidth: 0.5,
      borderLeftColor: "#0f0",
    });
  });

  it("is an inset shadow on the web, where Chrome rounds a half-pixel border up to a whole one", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    expect(buttonOutline("#f00")).toEqual({ borderWidth: 0, boxShadow: "inset 0 0 0 0.5px #f00" });
    expect(buttonOutline("#f00", { right: null, left: "#0f0" })).toEqual({
      borderWidth: 0,
      boxShadow: "inset 0 0.5px 0 0 #f00, inset 0 -0.5px 0 0 #f00, inset 0.5px 0 0 0 #0f0",
    });
  });
});

describe("board easing", () => {
  it("is cubic-bezier(.2, 0, 0, 1): pinned ends, monotonic, front-loaded", () => {
    const ease = cubicBezier(0.2, 0, 0, 1);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    let previous = 0;
    for (let t = 0.05; t < 1; t += 0.05) {
      const value = ease(t);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    expect(ease(0.5)).toBeGreaterThan(0.8);
  });
});

describe("stops restored from the server", () => {
  it("keep a known card's marker until it is prompted again", () => {
    const byId = handle().byId;
    const card = (id: string, lastUserMessageAt: string | null) => ({ ...byId.get(id)!, timing: { ...byId.get(id)!.timing, lastUserMessageAt } });
    const cards = new Map([
      ["quiet", card("sample-done", "2026-10-20T09:00:00.000Z")],
      ["prompted", card("sample-unread", "2026-10-20T11:00:00.000Z")],
      ["never", card("sample-failed", null)],
    ]);
    const own = new Set(["mine"]);
    const restored = new Map([
      ["quiet", "2026-10-20T10:00:00.000Z"],
      ["prompted", "2026-10-20T10:00:00.000Z"],
      ["never", "2026-10-20T10:00:00.000Z"],
      ["unknown", "2026-10-20T10:00:00.000Z"],
    ]);
    expect([...restoredStops(own, restored, cards)].sort()).toEqual(["mine", "never", "quiet"]);
    expect(restoredStops(own, new Map(), cards)).toBe(own);
    expect(restoredStops(own, new Map([["unknown", "x"]]), cards)).toBe(own);
    // Another host's task under a stopped id is not the one stopped.
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    expect(restoredStops(own, new Map([["quiet", "2026-10-20T10:00:00.000Z"]]), new Map([["quiet", { ...cards.get("quiet")!, host: studio }]]))).toBe(own);
  });
});

describe("stopped manually", () => {
  it("says so on a review or done card without its own error, keeping its identity", () => {
    const lanes = handle().lanes;
    const stopped = new Set(["sample-unread", "sample-failed", "sample-running", "sample-done"]);
    const once = withStopReasons(lanes, stopped, "已手动停止");
    const unread = once.review.cards.find((card) => card.id === "sample-unread")!;
    expect(unread.error).toBe("已手动停止");
    expect(unread.stoppedManually).toBe(true);
    expect(once.review.cards.find((card) => card.id === "sample-failed")!.stoppedManually).toBeUndefined();
    expect(once.review.cards.find((card) => card.id === "sample-failed")!.error).toBe("Provider exited with code 1: rate limit reached");
    expect(once.running).toBe(lanes.running);
    // The daemon idles a stopped agent without asking for attention: it lands in done.
    const done = once.done.cards.find((card) => card.id === "sample-done")!;
    expect(done.error).toBe("已手动停止");
    expect(withStopReasons(lanes, stopped, "已手动停止").done.cards[0]).toBe(done);
    expect(withStopReasons(lanes, new Set(["sample-running"]), "x")).toBe(lanes);
    expect(withStopReasons(lanes, stopped, "已手动停止").review.cards.find((card) => card.id === "sample-unread")).toBe(unread);
    expect(withStopReasons(lanes, new Set(), "x")).toBe(lanes);
  });

  it("leaves another host's task under a stopped id unmarked", () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const lanes = handle().lanes;
    const remote = { ...lanes, done: { ...lanes.done, cards: lanes.done.cards.map((card) => ({ ...card, host: studio })) } };
    const out = withStopReasons(remote, new Set(["sample-done"]), "已手动停止");
    expect(out.done.cards.find((card) => card.id === "sample-done")!.stoppedManually).toBeUndefined();
  });
});

describe("lane widths", () => {
  const fixed = (lanes: number, collapsed: number) => 2 * LANES.edge + (lanes - 1) * LANES.gap + collapsed * LANES.collapsed;

  it.each(["narrow", "default", "wide"] as const)("sizes %s lanes independently of the sidebar's viewport", (size) => {
    for (const width of [1020, 1300, 1600, 2000]) {
      for (const order of [ACTIVE_LANE_ORDER, LANE_ORDER]) {
        for (const collapsed of [[], ["running"], ACTIVE_LANE_ORDER] as const) {
          const full = boardLaneLayout(width, order, collapsed, size);
          for (const sidebar of [0, 272, 392, 612, 812]) {
            const viewport = width - sidebar;
            const layout = boardLaneLayout(width, order, collapsed, size, viewport);
            const extent = fixed(order.length, collapsed.length) + (order.length - collapsed.length) * full.laneWidth;
            expect(layout).toEqual({ laneWidth: full.laneWidth, contentWidth: Math.max(viewport, extent), scroll: extent > viewport });
          }
        }
      }
    }
  });

  it.each(["narrow", "default", "wide"] as const)("keeps %s lane widths when archived is shown, hidden or folded", (size) => {
    for (const viewport of [200, 540, 600, 700, 1000, 1120, 1300, 1600, 2000]) {
      for (let count = 0; count < ACTIVE_LANE_ORDER.length; count++) {
        const collapsed = ACTIVE_LANE_ORDER.slice(0, count);
        const hidden = boardLaneLayout(viewport, ACTIVE_LANE_ORDER, collapsed, size);
        expect(hidden).toEqual(laneLayout(viewport, 5 - count, count, size));
        for (const folded of [false, true]) {
          const shown = boardLaneLayout(viewport, LANE_ORDER, folded ? [...collapsed, "archived"] : collapsed, size);
          expect(shown.laneWidth).toBe(hidden.laneWidth);
          const extent = fixed(6, count + Number(folded)) + (6 - count - Number(folded)) * hidden.laneWidth;
          expect(shown.contentWidth).toBe(Math.max(viewport, extent));
          expect(shown.scroll).toBe(extent > viewport);
        }
        expect(boardLaneLayout(viewport, ACTIVE_LANE_ORDER, [...collapsed, "archived"], size)).toEqual(hidden);
      }
    }
  });

  it("sizes archived beside five folded lanes and accounts for a row of only strips", () => {
    const shown = boardLaneLayout(540, LANE_ORDER, ACTIVE_LANE_ORDER);
    expect(shown).toEqual({ laneWidth: 276, contentWidth: 540, scroll: false });
    expect(boardLaneLayout(200, LANE_ORDER, LANE_ORDER)).toMatchObject({ contentWidth: 304, scroll: true });
    expect(boardLaneLayout(200, ACTIVE_LANE_ORDER, LANE_ORDER)).toMatchObject({ contentWidth: 256, scroll: true });
  });

  it("shares a window among four lanes with no scrolling, up to the maximum", () => {
    const layout = laneLayout(1300, 4, 0);
    expect(layout.scroll).toBe(false);
    expect(layout.contentWidth).toBe(1300);
    expect(layout.laneWidth).toBeCloseTo((1300 - fixed(4, 0)) / 4);
    expect(layout.laneWidth * 4 + fixed(4, 0)).toBeCloseTo(1300);
  });

  it("caps a lane at Linear's card width and leaves the rest of a wide window empty", () => {
    // On web the card is the lane less 8 + 4 of padding and the 6 scrollbar gutter.
    expect(LANES.max - 8 - 4 - 6).toBe(322);
    expect(laneLayout(2000, 4, 0)).toEqual({ laneWidth: LANES.max, contentWidth: 2000, scroll: false });
    expect(laneLayout(fixed(4, 0) + 4 * LANES.max, 4, 0).laneWidth).toBe(LANES.max);
    expect(laneLayout(fixed(4, 0) + 4 * LANES.max - 4, 4, 0).laneWidth).toBeCloseTo(LANES.max - 1);
    // Collapsing lanes does not widen the others past the cap.
    expect(laneLayout(1000, 2, 2).laneWidth).toBe(LANES.max);
  });

  it("keeps the minimum and scrolls when four lanes do not fit", () => {
    const layout = laneLayout(1000, 4, 0);
    expect(layout).toEqual({ laneWidth: LANES.min, contentWidth: fixed(4, 0) + 4 * LANES.min, scroll: true });
    // Exactly the minimum still fits.
    expect(laneLayout(fixed(4, 0) + 4 * LANES.min, 4, 0).scroll).toBe(false);
    // A card stays at least 280 wide while two lanes fit at 300: the panel pads 8 on each side.
    expect(LANES.min - 16).toBeGreaterThanOrEqual(280);
  });

  it.each([
    [700, 300],
    [632, 300],
    [600, 284],
    [540, 260],
    [480, 260],
    [472, 260],
    [400, 260],
    [280, 256],
    [200, 220],
  ])("adapts default lanes to a %d pt board at %d pt", (viewport, width) => {
    for (const expanded of [4, 5]) {
      const layout = laneLayout(viewport, expanded, 0);
      expect(layout).toEqual({ laneWidth: width, contentWidth: fixed(expanded, 0) + expanded * width, scroll: true });
      if (viewport >= 552) expect(2 * width + fixed(2, 0)).toBeLessThanOrEqual(viewport);
    }
  });

  it("fits two expanded lanes on a small board and scrolls below the readability floor", () => {
    expect(laneLayout(480, 2, 0)).toEqual({ laneWidth: 260, contentWidth: 552, scroll: true });
    expect(laneLayout(552, 2, 0)).toEqual({ laneWidth: 260, contentWidth: 552, scroll: false });
    expect(laneLayout(551, 2, 0)).toEqual({ laneWidth: 260, contentWidth: 552, scroll: true });
    expect(laneLayout(280, 1, 0)).toEqual({ laneWidth: 256, contentWidth: 280, scroll: false });
    expect(laneLayout(200, 1, 0)).toEqual({ laneWidth: 220, contentWidth: 244, scroll: true });
  });

  it("reserves collapsed strips when fitting two default lanes", () => {
    expect(laneLayout(540, 2, 1)).toEqual({ laneWidth: 260, contentWidth: 600, scroll: true });
    expect(laneLayout(540, 3, 1)).toEqual({ laneWidth: 260, contentWidth: fixed(4, 1) + 3 * 260, scroll: true });
    expect(laneLayout(480, 2, 2)).toEqual({ laneWidth: 260, contentWidth: 648, scroll: true });
  });

  it("gives collapsed lanes 40 and the rest to the expanded ones", () => {
    const one = laneLayout(1000, 3, 1);
    expect(one.scroll).toBe(false);
    expect(one.laneWidth).toBeCloseTo((1000 - fixed(4, 1)) / 3);
    const two = laneLayout(700, 2, 2);
    expect(two).toEqual({ laneWidth: 286, contentWidth: 700, scroll: false });
    expect(laneLayout(700, 2, 1).laneWidth).toBeCloseTo((700 - fixed(3, 1)) / 2);
    expect(laneLayout(1000, 0, 4)).toEqual({ laneWidth: 0, contentWidth: 1000, scroll: false });
  });

  it("uses the default lane width when no preset is supplied", () => {
    expect(LANE_SIZES.default).toEqual({ min: LANES.min, max: LANES.max });
    for (const viewport of [400, 480, 632, 1000, 1300, 2000]) {
      expect(laneLayout(viewport, 4, 0, "default")).toEqual(laneLayout(viewport, 4, 0));
    }
  });

  it("caps and scrolls narrow and wide lanes at their own widths", () => {
    // Narrow: four lanes fit a 1440 laptop's board (1120 beside the host's sidebar) without scrolling, where the default scrolls.
    expect(laneLayout(1120, 4, 0, "narrow")).toEqual({ laneWidth: 268, contentWidth: 1120, scroll: false });
    expect(laneLayout(1120, 4, 0, "default").scroll).toBe(true);
    // And a 1920 screen's with the details sidebar open (1208): capped at 280.
    expect(laneLayout(1208, 4, 0, "narrow")).toEqual({ laneWidth: 280, contentWidth: 1208, scroll: false });
    expect(laneLayout(fixed(4, 0) + 4 * 260, 4, 0, "narrow").scroll).toBe(false);
    expect(laneLayout(1000, 4, 0, "narrow")).toEqual({ laneWidth: 260, contentWidth: fixed(4, 0) + 4 * 260, scroll: true });
    // Wide: lanes grow to 400 on a big screen and scroll at 340 below it.
    expect(laneLayout(2000, 4, 0, "wide")).toEqual({ laneWidth: 400, contentWidth: 2000, scroll: false });
    expect(laneLayout(1600, 4, 0, "wide").laneWidth).toBeCloseTo((1600 - fixed(4, 0)) / 4);
    expect(laneLayout(1300, 4, 0, "wide")).toEqual({ laneWidth: 340, contentWidth: fixed(4, 0) + 4 * 340, scroll: true });
    // Every width keeps its cards readable: the narrow preset's widest card is 262 on web.
    expect(LANE_SIZES.narrow.max - 8 - 4 - 6).toBe(262);
    expect(LANE_SIZES.wide.max - 8 - 4 - 6).toBe(382);
  });

  it("shows each lane width on a tablet's narrow board, scrolling the row", () => {
    // An iPad in landscape with the host's sidebar open: about 700 for the board.
    expect(laneLayout(700, 4, 0, "wide").laneWidth).toBe(340);
    expect(laneLayout(700, 4, 0, "default").laneWidth).toBe(LANES.min);
    expect(laneLayout(700, 4, 0, "narrow").laneWidth).toBe(260);
    // Narrow stays a step below the adaptive default on a smaller tablet.
    expect((["narrow", "default", "wide"] as const).map((size) => laneLayout(540, 4, 0, size).laneWidth)).toEqual([220, 260, 300]);
  });

  it.each([400, 480, 540, 600, 631])("keeps wide lanes at 300 on a %i pt small tablet board", (viewport) => {
    for (const [expanded, collapsed] of [[4, 0], [5, 0], [3, 1], [1, 0]] as const) {
      expect(laneLayout(viewport, expanded, collapsed, "wide").laneWidth).toBe(300);
    }
    expect(laneLayout(632, 4, 0, "wide").laneWidth).toBe(340);
  });

  it.each([
    [400, 220, 260], [480, 220, 260], [540, 220, 260], [560, 224, 264],
    [600, 244, 284], [632, 260, 300], [700, 260, 300],
  ])("keeps narrow and default distinct on a %i pt tablet board", (viewport, narrow, normal) => {
    for (const expanded of [4, 5]) {
      expect(laneLayout(viewport, expanded, 0, "narrow").laneWidth).toBe(narrow);
      expect(laneLayout(viewport, expanded, 0, "default").laneWidth).toBe(normal);
      expect(normal - narrow).toBeGreaterThanOrEqual(40);
    }
    expect(laneLayout(viewport, 3, 1, "default").laneWidth - laneLayout(viewport, 3, 1, "narrow").laneWidth).toBeGreaterThanOrEqual(40);
  });
});

describe("compact board", () => {
  it("draws the phone layout only on a compact host; a narrow board keeps its lanes and scrolls them", () => {
    expect(boardIsCompact(true)).toBe(true);
    expect(boardIsCompact(false)).toBe(false);
    const narrow = laneLayout(400, 4, 0);
    expect(narrow.laneWidth).toBe(260);
    expect(narrow.scroll).toBe(true);
  });
});

describe("board palette", () => {
  const theme = (colors: Record<string, string>) => ({ colors }) as never;
  const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const PASEO_LIGHT = { surface0: "#ffffff", surface1: "#fafafa", surface2: "#f4f4f5", foreground: "#09090b", foregroundMuted: "#71717a", border: "#e4e4e7", accent: "#18181b" };
  const PASEO_DARK = { surface0: "#181B1A", surface1: "#1E2120", surface2: "#272A29", foreground: "#fafafa", foregroundMuted: "#A1A5A4", border: "#252B2A", accent: "#fafafa" };
  // Made-up themes: the palette must follow whatever the host hands over.
  const SEPIA_LIGHT = { surface0: "#fbf6ec", surface1: "#f5eedf", surface2: "#ede3cf", foreground: "#3b2f20", foregroundMuted: "#7a6a55", border: "#e2d6bf", accent: "#a0522d" };
  const BLUE_DARK = { surface0: "#0f1729", surface1: "#16203a", surface2: "#1e2a48", foreground: "#e6ecff", foregroundMuted: "#93a0c4", border: "#25324f", accent: "#5b8cff" };

  it("lands near Linear's lane colour on Paseo's default light theme", () => {
    const light = boardPalette(theme(PASEO_LIGHT));
    expect(light).toEqual({ page: "#ffffff", panel: "#f7f7f8", panelHover: "#f4f4f5" });
    // Linear: lanes #f6f6f7. A calibration target, not a literal in the code.
    const target = channels("#f6f6f7");
    channels(light.panel).forEach((value, at) => expect(Math.abs(value - target[at]!)).toBeLessThanOrEqual(2));
  });

  it("uses surface1 for the panel on Paseo's dark theme", () => {
    expect(boardPalette(theme(PASEO_DARK))).toEqual({ page: "#181B1A", panel: "#1E2120", panelHover: "#272A29" });
  });

  it("follows a non-default light and dark theme", () => {
    expect(boardPalette(theme(SEPIA_LIGHT))).toEqual({ page: "#fbf6ec", panel: "#f1e9d7", panelHover: "#ede3cf" });
    expect(boardPalette(theme(BLUE_DARK))).toEqual({ page: "#0f1729", panel: "#16203a", panelHover: "#1e2a48" });
    // rgb() colours are read too, so a dark theme written that way still gets surface1.
    expect(boardPalette(theme({ ...BLUE_DARK, surface0: "rgb(15, 23, 41)" })).panel).toBe("#16203a");
  });
});

describe("tasks language", () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
    delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    resetTasksLanguage();
    resetEnhancerPreferences();
  });

  it("maps the host's language setting to zh or en", () => {
    expect(hostLanguage("zh-CN", "en-US")).toBe("zh");
    expect(hostLanguage("en", "zh-CN")).toBe("en");
    expect(hostLanguage("ja", "zh-CN")).toBe("ja");
    expect(hostLanguage("ko", "zh-CN")).toBe("ko");
    // Unenabled host languages fall back to English, whatever the device says.
    for (const other of ["ar", "es", "fr", "pt-BR", "ru", 42]) expect(hostLanguage(other, "zh-CN")).toBe("en");
    // "system" (or no setting) follows Paseo's device locale resolution rules.
    expect(hostLanguage("zh-TW", "en-US")).toBe("zh-TW");
    expect(hostLanguage("system", "zh-TW")).toBe("en");
    expect(hostLanguage("system", ["zh-Hant-TW", "zh-CN"])).toBe("zh");
    expect(hostLanguage("system", "zh_Hans")).toBe("zh");
    expect(hostLanguage("system", "en-GB")).toBe("en");
    expect(hostLanguage(undefined, "zh")).toBe("zh");
    expect(hostLanguage(undefined, null)).toBe("en");
  });

  function hostSettings(raw: string | null) {
    // The stored settings are read at most once a second; start each case fresh.
    resetTasksLanguage();
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (key: string) => (key === "@paseo:app-settings" ? raw : null) };
  }

  it("reads Paseo's app settings from localStorage on web when following the system", () => {
    hostSettings(JSON.stringify({ theme: "dark", language: "zh-CN" }));
    expect(resolveTasksLanguage()).toBe("zh");
    hostSettings(JSON.stringify({ language: "ja" }));
    expect(resolveTasksLanguage()).toBe("ja");
    hostSettings(JSON.stringify({ language: "fr" }));
    expect(resolveTasksLanguage()).toBe("en");
  });

  it("falls back to the locale on unreadable settings, and an explicit preference wins", () => {
    hostSettings("{not json");
    expect(resolveTasksLanguage()).toBe(hostLanguage(undefined));
    hostSettings(JSON.stringify({ language: "zh-CN" }));
    updateEnhancerPreferences({ language: "en" });
    expect(resolveTasksLanguage()).toBe("en");
  });

  it("names the board 任务 in Chinese", () => {
    expect(BOARD_STRINGS.zh.name).toBe("任务");
    expect(BOARD_STRINGS.zh.openBoard).toBe("打开任务");
    expect(BOARD_STRINGS.en.name).toBe("Tasks");
  });
});

describe("hiddenSubtaskCount", () => {
  const cards = sampleCards(Date.parse("2026-10-22T10:00:00.000Z"));
  const lanes = () => {
    const out = {} as Record<LaneId, LaneModel>;
    for (const id of LANE_ORDER) out[id] = { id, cards: cards.filter((card) => card.lane === id), hasMore: false, loading: false };
    return out;
  };

  it("counts the waiting, running and review cards hidden subtasks leave out, under the other filters", () => {
    const all = lanes();
    const hidden = { ...EMPTY_FILTERS, hideSubtasks: true };
    expect(hiddenSubtaskCount(all, filterLanes(all, hidden), hidden)).toBe(1);
    // A filter that already hides the child leaves nothing for the switch to hide.
    const codex = { ...hidden, providers: ["codex"] };
    expect(hiddenSubtaskCount(all, filterLanes(all, codex), codex)).toBe(0);
  });
});
