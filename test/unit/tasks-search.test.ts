import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));

import { filterLanes } from "../../client/tasks/data";
import { matchesTaskSearch } from "../../client/tasks/data/search";
import { EMPTY_FILTERS, LANE_ORDER, type LaneId, type LaneModel, type TaskCard } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";

const card: TaskCard = {
  ...sampleCards()[0]!,
  id: "task-uuid-123",
  title: "Fix search behavior",
  provider: "omp",
  providerLabel: "Oh My Pi",
  model: "vendor/model-v3",
  modelLabel: "Example Model 3",
  location: {
    ...sampleCards()[0]!.location,
    projectName: "Project Apple",
    workspaceName: null,
    workspaceTitle: "Raw Workspace",
    branch: "feature/search",
    folder: null,
    folderName: "HiddenFolder",
    cwd: "/Users/dev/Projects/HiddenFolder",
    pullRequest: { number: 987, title: "Improve find behavior", url: "https://github.com/team/repo/pull/987" },
  },
  labels: [{ name: "Needs QA", color: null }],
};

function lanesFor(...cards: TaskCard[]): Record<LaneId, LaneModel> {
  return Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id), hasMore: false, loading: false }])) as Record<LaneId, LaneModel>;
}

describe("task search fields", () => {
  const titles = ["Saffron", "龙眼", "İzmir", "🌱", "Saffron"];

  // 9452aaf62: a title edit can reuse a card object.
  it("invalidates only the previous title across repeated in-place edits", () => {
    const changing = { ...card };
    for (const title of titles) {
      changing.title = title;
      for (const term of titles) expect(matchesTaskSearch(changing, term.toLowerCase())).toBe(term === title);
    }
  });

  // a2b924e8a: a remote card's path belongs to that host.
  it("agrees with a fresh card across host changes and query permutations", () => {
    const home = "/Users/dev";
    const changing = { ...card };
    for (const local of [true, false]) {
      changing.host = { id: "source", label: "Source", local, online: true };
      for (const title of titles) {
        changing.title = title;
        for (const term of titles) {
          for (const query of [term + " SECOND", "second\t" + term, term + " second " + term]) {
            const filters = { ...EMPTY_FILTERS, query };
            const messages = new Map([[local ? card.id : "source\u0000" + card.id, "Second line"]]);
            const matches = (value: TaskCard) => filterLanes(lanesFor(value), filters, messages, home)[value.lane].cards.length;
            expect(matches(changing)).toBe(matches({ ...changing }));
            expect(matches(changing)).toBe(Number(term === title));
          }
        }
        expect(matchesTaskSearch(changing, "~/projects/hiddenfolder", undefined, home)).toBe(local);
        expect(matchesTaskSearch(changing, "/users/dev/projects/hiddenfolder", undefined, home)).toBe(true);
      }
    }
  });

  it.each([false, true])("searches the current title after renaming (replace snapshot: %s)", (replaceSnapshot) => {
    let renamed = { ...card, title: "Original task name" };
    const search = (query: string) => filterLanes(lanesFor(renamed), { ...EMPTY_FILTERS, query })[renamed.lane].cards;
    expect(search("original task name")).toEqual([renamed]);
    expect(search("改名后的任务")).toEqual([]);

    if (replaceSnapshot) renamed = { ...renamed, title: "改名后的任务" };
    else renamed.title = "改名后的任务";

    expect(search("改名后的任务")).toEqual([renamed]);
    expect(search("original task name")).toEqual([]);
  });

  it.each([
    ["title", "search behavior"], ["project", "project apple"], ["raw workspace name", "raw workspace"],
    ["branch", "feature/search"], ["folder hidden by deduplication", "hiddenfolder"],
    ["complete path", "/users/dev/projects/hiddenfolder"], ["label", "needs qa"],
    ["provider id", "omp"], ["provider display name", "oh my pi"],
    ["model id", "vendor/model-v3"], ["model display name", "example model 3"],
    ["task id", "uuid-123"], ["PR number", "987"], ["PR hash and number", "#987"],
    ["PR title", "improve find behavior"], ["PR URL", "https://github.com/team/repo/pull/987"],
  ])("matches %s", (_field, query) => {
    expect(filterLanes(lanesFor(card), { ...EMPTY_FILTERS, query: `  ${query.toUpperCase()}  ` })[card.lane].cards).toEqual([card]);
  });

  it("matches every keyword in any order across fields without interpreting regex syntax", () => {
    expect(matchesTaskSearch(card, "fix search")).toBe(true);
    expect(matchesTaskSearch(card, "behavior fix")).toBe(true);
    expect(matchesTaskSearch(card, "apple   behavior")).toBe(true);
    expect(matchesTaskSearch(card, "apple missing")).toBe(false);
    expect(matchesTaskSearch(card, "fix dragonfruit", "Dragonfruit")).toBe(true);
    expect(matchesTaskSearch(card, "fix.*behavior")).toBe(false);
    expect(matchesTaskSearch(card, "")).toBe(true);
    const unknown = { ...card, model: null, modelLabel: null, labels: [], location: { ...card.location, pullRequest: null } };
    expect(matchesTaskSearch(unknown, "null")).toBe(false);
    expect(matchesTaskSearch(unknown, "#987")).toBe(false);
  });

  it("does not match another host's path by this machine's home", () => {
    const home = "/Users/dev";
    const remote = { ...card, host: { id: "studio", label: "Studio", local: false, online: true } };
    expect(filterLanes(lanesFor(remote), { ...EMPTY_FILTERS, query: "~/projects/hiddenfolder" }, undefined, home)[remote.lane].cards).toEqual([]);
    expect(filterLanes(lanesFor(remote), { ...EMPTY_FILTERS, query: "/users/dev/projects" }, undefined, home)[remote.lane].cards).toEqual([remote]);
  });

  it("searches both the original and displayed path using the daemon home", () => {
    const home = "/Users/dev";
    expect(filterLanes(lanesFor(card), { ...EMPTY_FILTERS, query: "~/projects/hiddenfolder" }, undefined, home)[card.lane].cards).toEqual([card]);
    expect(filterLanes(lanesFor(card), { ...EMPTY_FILTERS, query: "/users/dev/projects" }, undefined, home)[card.lane].cards).toEqual([card]);
    expect(filterLanes(lanesFor(card), { ...EMPTY_FILTERS, query: "~/projects/hiddenfolder" }, undefined, "/Users/other")[card.lane].cards).toEqual([]);
  });

  it("matches the full first message while retaining the other filters", () => {
    const messages = new Map([[card.id, "First line\nOnly this first message mentions Dragonfruit."]]);
    const filters = { ...EMPTY_FILTERS, query: "DRAGONFRUIT", providers: ["omp"], labels: ["Needs QA"], workspaceIds: [card.location.workspaceId!] };
    expect(filterLanes(lanesFor(card), filters, messages)[card.lane].cards).toEqual([card]);
    expect(filterLanes(lanesFor(card), { ...filters, providers: ["codex"] }, messages)[card.lane].cards).toEqual([]);
    expect(filterLanes(lanesFor(card), { ...filters, labels: ["other"] }, messages)[card.lane].cards).toEqual([]);
    expect(filterLanes(lanesFor(card), { ...filters, workspaceIds: ["other"] }, messages)[card.lane].cards).toEqual([]);
    expect(filterLanes(lanesFor(card), filters)[card.lane].cards).toEqual([]);
  });

  it("shows a first-message match on a child alone only when subtasks are shown", () => {
    const running = { ...card, lane: "running" as const, status: "running" as const };
    const child = { ...running, id: "child", parent: { id: running.id, title: running.title, missing: false, archived: false } };
    // Its card lists the child as a row, as the store builds it.
    const parent = { ...running, children: [{ id: child.id, title: child.title, status: child.status }] };
    const lanes = lanesFor(parent, child);
    const filters = { ...EMPTY_FILTERS, query: "dragonfruit", hideSubtasks: true };
    const childOnly = new Map([[child.id, "Dragonfruit"]]);
    expect(filterLanes(lanes, filters, childOnly).running.cards).toEqual([]);
    expect(filterLanes(lanes, { ...filters, hideSubtasks: false }, childOnly).running.cards).toEqual([child]);
    expect(filterLanes(lanes, filters, new Map([[child.id, "Dragonfruit"], [parent.id, "Dragonfruit"]])).running.cards).toEqual([parent]);
  });
});
