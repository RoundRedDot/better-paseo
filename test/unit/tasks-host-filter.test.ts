import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));

import { filterLanes } from "../../client/tasks/data";
import { EMPTY_FILTERS, LANE_ORDER, type LaneId, type LaneModel, type TaskCard, type TaskHost } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";
import { EMPTY_PARAMS, activeFilterCount, decodeBoardParams, encodeBoardParams, hostScope, pickedHosts } from "../../client/tasks/board/params";
import { activeChips, buildFilterOptions, clearedParams, filterSummary, groupChips, isChipGroup, shownFilterOptions, type HostOption } from "../../client/tasks/board/filter-options";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import type { TasksHandle } from "../../client/tasks/data";
import { chipGroupMenuSections, hostMenuSections } from "../../client/tasks/board/board-menus";
import { hostForeground } from "../../client/tasks/board/host-badges";
import type { MenuItem } from "../../client/ui/menu/menu-model";

const base = sampleCards()[0]!;
const host = (id: string, local: boolean): TaskHost => ({ id, label: id, local, online: true });
// On a merged board each card carries its host: the board's own ("own") or another one.
const own = { ...base, id: "own-1", host: host("own", true) };
const studio = { ...base, id: "studio-1", host: host("studio", false) };
const laptop = { ...base, id: "laptop-1", host: host("laptop", false) };
// A board of one host: its cards carry none.
const plain = { ...base, id: "plain-1" };

function lanesFor(...cards: TaskCard[]): Record<LaneId, LaneModel> {
  return Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id), hasMore: false, loading: false }])) as Record<LaneId, LaneModel>;
}

const LIGHT = { surface0: "#ffffff", surface1: "#fafafa", surface2: "#f4f4f5", border: "#e4e4e7", foreground: "#09090b", foregroundMuted: "#71717a", accent: "#18181b", accentForeground: "#ffffff", statusSuccess: "#16a34a", statusWarning: "#d97706", statusDanger: "#dc2626" };
const DARK = { ...LIGHT, surface0: "#181B1A", surface1: "#1E2120", surface2: "#272A29", border: "#252B2A", foreground: "#fafafa", foregroundMuted: "#A1A5A4" };

const shown = (filters: typeof EMPTY_FILTERS, ...cards: TaskCard[]) => filterLanes(lanesFor(...cards), filters)[base.lane].cards.map((card) => card.id);

describe("the host filter", () => {
  it("keeps the cards of the picked hosts, the board's own by its id", () => {
    const all = [own, studio, laptop];
    expect(shown({ ...EMPTY_FILTERS, hosts: null }, ...all)).toEqual(["own-1", "studio-1", "laptop-1"]);
    expect(shown({ ...EMPTY_FILTERS, hosts: hostScope(["studio"], "own") }, ...all)).toEqual(["studio-1"]);
    expect(shown({ ...EMPTY_FILTERS, hosts: hostScope(["own", "laptop"], "own") }, ...all)).toEqual(["own-1", "laptop-1"]);
    expect(shown({ ...EMPTY_FILTERS, hosts: hostScope(["own"], "own") }, ...all, plain)).toEqual(["own-1", "plain-1"]);
  });

  it("drops picks of hosts Paseo no longer configures, and shows every host once none is left", () => {
    expect(pickedHosts(["gone", "studio"], ["own", "studio"], true)).toEqual(["studio"]);
    expect(pickedHosts(["studio", "own"], ["own", "studio", "own"], true)).toEqual([]);
    expect(pickedHosts(["studio", "own"], ["own", "studio", "third"], true)).toEqual(["studio", "own"]);
    expect(pickedHosts(["gone"], ["own", "studio"], true)).toEqual([]);
    expect(hostScope([], "own")).toBeNull();
    expect(hostScope(["own", "studio"], "own")).toEqual({ own: true, remote: ["studio"] });
    // A board that cannot show another host has no host filter at all.
    expect(pickedHosts(["studio"], ["own", "studio"], false)).toEqual([]);
  });

  it("travels in the params, counts in the filter badge, and clears with the other filters", () => {
    const params = { ...EMPTY_PARAMS, hosts: ["studio", "own"], providers: ["codex"] };
    expect(encodeBoardParams(params).host).toBe("studio,own");
    expect(decodeBoardParams(encodeBoardParams(params)).hosts).toEqual(["studio", "own"]);
    expect(activeFilterCount(params, { hideSubtasks: false, doneWindow: "24h" })).toBe(3);
    expect(clearedParams(params).hosts).toEqual([]);
  });

  it("names each picked host in the chips and the lane hint, and folds several into one chip", () => {
    const strings = BOARD_STRINGS.zh;
    const defaults = { hideSubtasks: false, doneWindow: "24h" as const };
    const hosts: HostOption[] = [
      { id: "own", label: "This Mac", count: 0, on: true, online: true, local: true, glyph: "Laptop", color: "emerald" },
      { id: "studio", label: "Studio", count: 0, on: true, online: false, local: false, glyph: "Server", color: "none" },
    ];
    const tasks = { lanes: lanesFor(), workspaces: [], providers: [], labels: [] } as unknown as TasksHandle;
    const one = { ...EMPTY_PARAMS, hosts: ["studio"] };
    const options = buildFilterOptions(tasks, one, hosts);
    expect(options.hosts!.map((option) => option.id)).toEqual(["own", "studio"]);
    const chips = activeChips(one, defaults, options, strings);
    expect(chips.map((chip) => [chip.kind, chip.value])).toEqual([["主机", "Studio"]]);
    expect(chips[0]!.clear(one).hosts).toEqual([]);
    expect(filterSummary(one, defaults, options, strings)).toBe("主机: Studio");
    const two = { ...EMPTY_PARAMS, hosts: ["own", "studio"] };
    const folded = groupChips(activeChips(two, defaults, buildFilterOptions(tasks, two, hosts), strings), strings);
    expect(folded).toHaveLength(1);
    expect(isChipGroup(folded[0]!) && folded[0].label).toBe("已选择 2 台主机");
  });

  it("draws each host in the host menu and a folded host chip's menu with its Paseo icon and colour", () => {
    const strings = BOARD_STRINGS.zh;
    const defaults = { hideSubtasks: false, doneWindow: "24h" as const };
    const hosts: HostOption[] = [
      { id: "own", label: "luoph-mbp", count: 0, on: true, online: true, local: true, glyph: "Laptop", color: "emerald" },
      { id: "studio", label: "mac-studio", count: 0, on: true, online: true, local: false, glyph: "PcCase", color: "none" },
    ];
    // A row's leading mark, as the menu draws it beside the label.
    const mark = (item: MenuItem) => {
      const leading = typeof item.leading === "function" ? item.leading("#fff") : item.leading;
      const props = (leading as { props?: { name?: string; color?: string } } | undefined)?.props;
      return { icon: item.icon, name: props?.name, color: props?.color };
    };

    for (const [colors, dark] of [[LIGHT, false], [DARK, true]] as const) {
      const theme = { colors } as never;
      const rows = hostMenuSections(hosts, theme, strings, () => {})[0]!.items;
      expect(rows.map(mark)).toEqual([
        { icon: undefined, name: "Laptop", color: hostForeground("emerald", dark) },
        // A host with no colour is drawn muted, as Paseo draws it.
        { icon: undefined, name: "PcCase", color: colors.foregroundMuted },
      ]);
      const two = { ...EMPTY_PARAMS, hosts: ["own", "studio"] };
      const tasks = { lanes: lanesFor(), workspaces: [], providers: [], labels: [] } as unknown as TasksHandle;
      const group = groupChips(activeChips(two, defaults, buildFilterOptions(tasks, two, hosts), strings), strings)[0]!;
      expect(isChipGroup(group)).toBe(true);
      if (!isChipGroup(group)) return;
      const chipRows = chipGroupMenuSections(group, theme, strings, () => {})[0]!.items;
      expect(chipRows.map(mark)).toEqual(rows.map(mark));
    }
  });

  it("counts each host's cards and lists every host, a host with no card too, whatever Show all says", () => {
    const strings = BOARD_STRINGS.en;
    const hosts: HostOption[] = [
      { id: "own", label: "This Mac", count: 0, on: false, online: true, local: true, glyph: "Laptop", color: "emerald" },
      { id: "studio", label: "Studio", count: 0, on: false, online: false, local: false, glyph: "PcCase", color: "none" },
      { id: "laptop", label: "Laptop", count: 0, on: false, online: true, local: false, glyph: "Server", color: "none" },
    ];
    // The own host's cards count to it, with its pill or without one; a host with no card counts 0.
    const tasks = { lanes: lanesFor(own, plain, studio), workspaces: [], providers: [], labels: [] } as unknown as TasksHandle;
    const options = buildFilterOptions(tasks, EMPTY_PARAMS, hosts);
    expect(options.hosts!.map((host) => [host.id, host.count])).toEqual([["own", 2], ["studio", 1], ["laptop", 0]]);
    // The host menu has no Show all row: with the switch off, a host with no card still stays listed.
    expect(shownFilterOptions(options, false).hosts!.map((host) => host.id)).toEqual(["own", "studio", "laptop"]);
    expect(shownFilterOptions(options, true).hosts!.map((host) => host.id)).toEqual(["own", "studio", "laptop"]);
    const picked = buildFilterOptions(tasks, { ...EMPTY_PARAMS, hosts: ["studio"] }, hosts.map((host) => ({ ...host, on: host.id === "studio" })));
    expect(shownFilterOptions(picked, false).hosts!.map((host) => host.id)).toEqual(["own", "studio", "laptop"]);
    // Each row as an agent's: its count as the hint, checked while picked; an offline host says so in its label.
    const rows = hostMenuSections(shownFilterOptions(picked, false).hosts!, { colors: LIGHT } as never, strings, () => {})[0]!.items;
    expect(rows.map((row) => [row.label, row.hint, row.checked, row.accessibilityRole, row.keepOpen])).toEqual([
      ["This Mac", "2", false, "menuitemcheckbox", true],
      [`Studio \u00b7 ${strings.hostOffline}`, "1", true, "menuitemcheckbox", true],
      ["Laptop", "0", false, "menuitemcheckbox", true],
    ]);
    expect(hostMenuSections([], { colors: LIGHT } as never, strings, () => {})[0]!.items[0]!.label).toBe(strings.noOptions);
  });

  it("counts a host left out by the cards it would add, a task under an id an earlier host shows adding none", () => {
    const hosts = (offOwn: TaskCard[] | null, offStudio: TaskCard[] | null): HostOption[] => [
      { id: "own", label: "This Mac", count: 0, on: offOwn === null, online: true, local: true, glyph: "Laptop", color: "none", ...(offOwn ? { offBoardLanes: lanesFor(...offOwn) } : null) },
      { id: "studio", label: "Studio", count: 0, on: offStudio === null, online: true, local: false, glyph: "Server", color: "none", ...(offStudio ? { offBoardLanes: lanesFor(...offStudio) } : null) },
    ];
    const board = (...cards: TaskCard[]) => ({ lanes: lanesFor(...cards), byId: new Map(cards.map((card) => [card.id, card])), workspaces: [], providers: [], labels: [] }) as unknown as TasksHandle;
    const counts = (options: ReturnType<typeof buildFilterOptions>) => options.hosts!.map((host) => [host.id, host.count]);
    const shared = (on: TaskHost) => ({ ...base, id: "shared", host: on, children: [] });
    // Studio alone on the board shows "shared"; the own host, merged first, takes it back once picked.
    expect(counts(buildFilterOptions(board(shared(host("studio", false))), EMPTY_PARAMS, hosts([shared(host("own", true))], null)))).toEqual([["own", 1], ["studio", 1]]);
    // The own host shows "shared"; Studio's copy, and the provider subtask under it, would never show.
    const withSub = { ...shared(host("studio", false)), children: [{ id: "provider-child", title: "Provider child", status: base.status, kind: "provider" as const, lane: base.lane, timing: base.timing }] } as TaskCard;
    expect(counts(buildFilterOptions(board(shared(host("own", true))), EMPTY_PARAMS, hosts(null, [withSub])))).toEqual([["own", 1], ["studio", 0]]);
    // A task of its own counts with its provider subtask.
    expect(counts(buildFilterOptions(board(own), EMPTY_PARAMS, hosts(null, [{ ...withSub, id: "studio-only" } as TaskCard])))).toEqual([["own", 1], ["studio", 2]]);
  });
});
