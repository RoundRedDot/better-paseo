import { filterLanes, withSubagentCards, type TasksHandle, type WorkspaceOption } from "../data";
import { fallbackLabelColor, labelKey } from "../label-colors";
import { EMPTY_FILTERS, LANE_ORDER, type LaneId, type LaneModel, type TaskCard } from "../model";
import { canonicalizeLabels, toggleItem, toggleLabelItem, type BoardDefaults, type BoardParams } from "./params";
import { matchesSearch, searchWords } from "./search";
import type { BoardStrings } from "./strings";

/** One choice in a filter menu, the phone sheet or the sidebar; `count` counts loaded cards in every lane, including done and archived. */
export interface FilterOption {
  id: string;
  label: string;
  count: number;
  on: boolean;
  /** Labels: the dot colour; null for a neutral dot. */
  color?: string | null;
}

export interface FilterOptions {
  workspaceGroups: {
    projectId: string | null;
    projectName: string;
    projectKey: string | null;
    projectIcon: string | null;
    /** The project's root directory; null for the group of picked workspaces that are gone. */
    projectPath: string | null;
    /** The path is another host's (`WorkspaceOption.foreign`): this machine's home does not shorten it. */
    projectPathForeign?: boolean;
    items: FilterOption[];
  }[];
  agents: FilterOption[];
  labels: FilterOption[];
  /** The host filter's hosts; none while the board cannot show another host. */
  hosts?: HostOption[];
}

/**
 * One of Paseo's configured hosts in the host filter. Its count is its cards
 * on the board, as an agent's is; a host the filter leaves out counts the
 * cards it would bring (`offBoardLanes`).
 */
export interface HostOption extends FilterOption {
  online: boolean;
  /** The Lucide icon Paseo draws for the host (`host-badges.ts`). */
  glyph: string;
  /** The host's Paseo colour (`HOST_COLORS`): its icon's ink, as Paseo's host picker draws it; "none" draws it muted. */
  color: string;
  /** The board's own host. */
  local: boolean;
  /** A host the filter leaves out, still read: its own lanes, which its count comes from. */
  offBoardLanes?: Record<LaneId, LaneModel>;
  offBoardExtraParents?: readonly TaskCard[];
}

let lastOptions: { tasks: TasksHandle; params: BoardParams; hosts: readonly HostOption[]; options: FilterOptions } | null = null;

/**
 * `buildFilterOptions` for readers that only read it, shared while the data and
 * the params hold: every lane's filter hint asks in the same render.
 */
export function readFilterOptions(tasks: TasksHandle, params: BoardParams, hosts: readonly HostOption[] = NO_HOSTS): FilterOptions {
  if (lastOptions?.tasks !== tasks || lastOptions.params !== params || lastOptions.hosts !== hosts) lastOptions = { tasks, params, hosts, options: buildFilterOptions(tasks, params, hosts) };
  return lastOptions.options;
}

const NO_HOSTS: readonly HostOption[] = [];

/**
 * The filter menus' options from the data layer, with any selected id that is
 * gone kept so it can be cleared. `hosts` comes from the board
 * (`BoardController.hostOptions`): Paseo's configuration, not the cards.
 */
export function buildFilterOptions(tasks: TasksHandle, params: BoardParams, hosts: readonly HostOption[] = NO_HOSTS): FilterOptions {
  const byWorkspace = new Map<string, number>();
  const byProvider = new Map<string, number>();
  const byLabel = new Map<string, number>();
  const byHost = new Map<string, number>();
  // A card of the board's own host carries no host on a board of one host.
  const ownHost = hosts.find((host) => host.local)?.id;
  const lanes = filterLanes(
    withSubagentCards(tasks.lanes, {
      showArchived: tasks.showArchived,
      extraParents: tasks.extraProviderParents,
      historyWindowMs: tasks.historyWindowMs,
    }),
    { ...EMPTY_FILTERS, hideSubtasks: params.hideSubtasks ?? false },
  );
  for (const lane of LANE_ORDER) {
    for (const card of lanes[lane].cards) {
      const workspaceId = card.location.workspaceId;
      if (workspaceId) byWorkspace.set(workspaceId, (byWorkspace.get(workspaceId) ?? 0) + 1);
      byProvider.set(card.provider, (byProvider.get(card.provider) ?? 0) + 1);
      for (const label of card.labels) {
        const key = labelKey(label.name);
        if (key) byLabel.set(key, (byLabel.get(key) ?? 0) + 1);
      }
      const host = card.host?.id ?? ownHost;
      if (host !== undefined) byHost.set(host, (byHost.get(host) ?? 0) + 1);
    }
  }

  const groups = new Map<string | null, FilterOptions["workspaceGroups"][number]>();
  for (const workspace of tasks.workspaces) {
    let group = groups.get(workspace.projectId);
    if (!group) {
      group = {
        projectId: workspace.projectId,
        projectName: workspace.projectName,
        projectKey: workspace.projectKey ?? null,
        projectIcon: workspace.projectIcon ?? null,
        projectPath: workspace.projectPath ?? null,
        ...(workspace.foreign ? { projectPathForeign: true } : null),
        items: [],
      };
      groups.set(workspace.projectId, group);
    }
    group.items.push({
      id: workspace.id,
      label: workspace.name,
      count: byWorkspace.get(workspace.id) ?? 0,
      on: params.workspaceIds.includes(workspace.id),
    });
  }
  for (const group of groups.values()) group.items = distinctLabels(group.items, tasks.workspaces);
  const known = new Set(tasks.workspaces.map((workspace) => workspace.id));
  const missing = params.workspaceIds.filter((id) => !known.has(id));
  if (missing.length) {
    groups.set("", { projectId: "", projectName: "—", projectKey: null, projectIcon: null, projectPath: null, items: missing.map((id) => ({ id, label: id, count: 0, on: true })) });
  }

  const agents: FilterOption[] = tasks.providers.map((provider) => ({
    id: provider.id,
    label: provider.label,
    count: byProvider.get(provider.id) ?? 0,
    on: params.providers.includes(provider.id),
  }));
  for (const id of params.providers) if (!agents.some((agent) => agent.id === id)) agents.push({ id, label: id, count: 0, on: true });

  const selectedLabelKeys = new Set(params.labels.map(labelKey).filter(Boolean));
  const labels: FilterOption[] = tasks.labels.map((label) => {
    const key = labelKey(label.name);
    return {
      id: label.name,
      label: label.name,
      color: label.color,
      count: byLabel.get(key) ?? 0,
      on: selectedLabelKeys.has(key),
    };
  });
  const listedLabelKeys = new Set(labels.map((label) => labelKey(label.id)).filter(Boolean));
  for (const name of canonicalizeLabels(params.labels)) {
    const key = labelKey(name);
    if (!key || listedLabelKeys.has(key)) continue;
    listedLabelKeys.add(key);
    labels.push({ id: name, label: name, color: fallbackLabelColor(name), count: byLabel.get(key) ?? 0, on: true });
  }

  // Picked, a host's task under an id the board shows already stays with the
  // host merged first (the own host, then the others in order, as `hosts`
  // lists them): one shown by an earlier host adds no card, nor do its subtasks.
  const rank = new Map(hosts.map((host, index) => [host.id, index]));
  const offBoardCount = (hostId: string, lanes: Record<LaneId, LaneModel>, extraParents?: readonly TaskCard[]) => {
    const at = rank.get(hostId) ?? hosts.length;
    const joins = (card: TaskCard) => {
      const shown = tasks.byId.get(card.id);
      if (!shown) return true;
      const by = rank.get(shown.host?.id ?? ownHost ?? "");
      return by === undefined || by > at;
    };
    const own = Object.fromEntries(Object.entries(lanes).map(([lane, model]) => [lane, { ...model, cards: model.cards.filter(joins) }])) as Record<LaneId, LaneModel>;
    const counted = filterLanes(
      withSubagentCards(own, {
        showArchived: tasks.showArchived,
        extraParents: extraParents?.filter(joins),
        historyWindowMs: tasks.historyWindowMs,
      }),
      { ...EMPTY_FILTERS, hideSubtasks: params.hideSubtasks ?? false },
    );
    return LANE_ORDER.reduce((sum, lane) => sum + counted[lane].cards.length, 0);
  };
  return {
    workspaceGroups: [...groups.values()],
    agents,
    labels,
    // A host on the board counts its cards there; one the filter leaves out, the same way from its own store.
    hosts: hosts.map((host) => ({ ...host, count: host.offBoardLanes ? offBoardCount(host.id, host.offBoardLanes, host.offBoardExtraParents) : byHost.get(host.id) ?? 0 })),
  };
}

/** A project as one filter option: on while every one of its workspaces is picked. */
export interface ProjectOption extends FilterOption {
  group: FilterOptions["workspaceGroups"][number];
}

/**
 * The projects to filter by. Picking one picks all its workspaces, as the
 * sidebar's project rows do, so its chip reads "Project payments-svc";
 * `count` sums its workspaces' cards, including done and archived.
 */
export function projectOptions(options: FilterOptions): ProjectOption[] {
  return options.workspaceGroups
    .filter((group) => group.projectId !== "")
    .map((group) => ({
      id: group.projectId ?? "no-project",
      label: group.projectName,
      count: group.items.reduce((sum, item) => sum + item.count, 0),
      on: group.items.length > 0 && group.items.every((item) => item.on),
      group,
    }));
}

/** Picks every workspace of the project, or drops them all when every one is already picked. */
export function toggleProject(params: BoardParams, project: ProjectOption): BoardParams {
  const ids = project.group.items.map((item) => item.id);
  const on = ids.length > 0 && ids.every((id) => params.workspaceIds.includes(id));
  return {
    ...params,
    workspaceIds: on ? params.workspaceIds.filter((id) => !ids.includes(id)) : [...params.workspaceIds, ...ids.filter((id) => !params.workspaceIds.includes(id))],
  };
}

/**
 * Workspaces of one project that share a name (several worktrees on one
 * branch) get their folder after it, "fix/x · payments-svc-2"; where the
 * folders match too, the end of the id. Unique names stay as they are.
 */
export function distinctLabels(items: FilterOption[], workspaces: readonly { id: string; folder?: string | null }[]): FilterOption[] {
  const folders = new Map(workspaces.map((workspace) => [workspace.id, workspace.folder ?? null]));
  const named = new Map<string, FilterOption[]>();
  for (const item of items) named.set(item.label, [...(named.get(item.label) ?? []), item]);
  if ([...named.values()].every((same) => same.length < 2)) return items;
  return items.map((item) => {
    const same = named.get(item.label)!;
    if (same.length < 2) return item;
    const folder = folders.get(item.id);
    const folderUnique = folder && folder !== item.label && same.filter((other) => folders.get(other.id) === folder).length === 1;
    return { ...item, label: `${item.label} \u00b7 ${folderUnique ? folder : item.id.slice(-6)}` };
  });
}

/** The options a menu, the filter sheet or the sidebar's groups list. */
export interface ShownFilterOptions {
  workspaceGroups: FilterOptions["workspaceGroups"];
  projects: ProjectOption[];
  agents: FilterOption[];
  labels: FilterOption[];
  /** Every configured host, with a card on the board or not: Show all leaves the hosts alone. */
  hosts?: HostOption[];
}

/**
 * What to list of the options: every one with `board.showEmptyGroups` on;
 * off, those with a card on the board or picked, and a project left with
 * none drops out. Done and archived cards count. Projects come from the full
 * options, so picking one still picks the workspaces that are not listed.
 */
export function shownFilterOptions(options: FilterOptions, showEmpty: boolean): ShownFilterOptions {
  const projects = projectOptions(options);
  if (showEmpty) return { workspaceGroups: options.workspaceGroups, projects, agents: options.agents, labels: options.labels, hosts: options.hosts };
  const busy = (option: FilterOption) => option.count > 0 || option.on;
  return {
    workspaceGroups: options.workspaceGroups.flatMap((group) => {
      const items = group.items.filter(busy);
      return items.length ? [{ ...group, items }] : [];
    }),
    projects: projects.filter(busy),
    agents: options.agents.filter(busy),
    labels: options.labels.filter(busy),
    // The host menu has no Show all row: every configured host stays listed, with its count.
    hosts: options.hosts,
  };
}

/**
 * The workspace groups the phone sheet's search keeps, as the workspace
 * menu's search does: the workspaces whose name and project name together
 * hold every word, so a project's name keeps its whole group. A group left
 * without workspaces drops out; a blank query keeps everything.
 */
export function searchWorkspaceGroups(groups: FilterOptions["workspaceGroups"], query: string): FilterOptions["workspaceGroups"] {
  const words = searchWords(query);
  if (words.length === 0) return groups;
  return groups.flatMap((group) => {
    const items = group.items.filter((item) => matchesSearch([group.projectName, item.label], words));
    return items.length ? [{ ...group, items }] : [];
  });
}

/** An applied filter as a removable chip on the desktop filter bar. */
export interface ActiveChip {
  key: string;
  /** The muted prefix: "Workspace", "Agent", ... ; empty for a switch. */
  kind: string;
  value: string;
  clear(params: BoardParams): BoardParams;
  /** A multi-select filter's chip: several of one group fold into a `ChipGroup`. */
  group?: ChipGroupKind;
  /** A workspace chip: a whole project or workspaces in it. */
  unit?: "project" | "workspace";
  /** A label chip: the label's colour, for its tag. */
  color?: string | null;
  /** A host chip: the host's icon and Paseo colour, as the host menu draws its row. */
  host?: { glyph: string; color: string };
}

export type ChipGroupKind = "workspace" | "label" | "agent" | "host";

/** What a filter picks, as the folded chips and the sidebar's groups count it. */
export type FilterUnit = "agent" | "project" | "workspace" | "label" | "host";

/**
 * Agent, Labels, Project, Workspace. The filter bar, the sidebar's tabs,
 * the filter sheet and a card's filter menu all follow this order. A card
 * menu has no single label, so it keeps the other three in this sequence.
 */
export const FILTER_GROUP_ORDER = ["agent", "label", "project", "workspace"] as const satisfies readonly FilterUnit[];

/** Each unit's Lucide icon, the same in the filter buttons, folded chips, chip menus and the sidebar's groups. */
export const FILTER_ICONS: Readonly<Record<FilterUnit, string>> = {
  agent: "Bot",
  host: "Monitor",
  project: "FolderKanban",
  workspace: "FolderGit2",
  label: "Tag",
};

/**
 * The empty groups' switch uses a groups icon while all groups show and a
 * narrowing list while groups with no card on the board are left out.
 */
export const EMPTY_GROUPS_ICONS = { shown: "Layers", hidden: "ListFilter" } as const;

export function emptyGroupsIcon(showEmpty: boolean): string {
  return showEmpty ? EMPTY_GROUPS_ICONS.shown : EMPTY_GROUPS_ICONS.hidden;
}

/** Several chips of one filter as one "3 projects selected" chip; its menu lists them. */
export interface ChipGroup {
  key: `group:${ChipGroupKind}`;
  kind: ChipGroupKind;
  /** Read out: "3 projects and 1 workspace selected". */
  label: string;
  /** Drawn: an icon and a count per unit, projects before workspaces. */
  counts: { unit: FilterUnit; count: number }[];
  chips: ActiveChip[];
  clear(params: BoardParams): BoardParams;
}

export function activeChips(params: BoardParams, defaults: BoardDefaults, options: FilterOptions, strings: BoardStrings): ActiveChip[] {
  const name = (list: FilterOption[], id: string) => list.find((option) => option.id === id)?.label ?? id;
  const chips: ActiveChip[] = [
    ...canonicalizeLabels(params.labels).map((id) => {
      const key = labelKey(id);
      const matched = options.labels.find((label) => labelKey(label.id) === key);
      return {
        key: `label:${key}`,
        kind: strings.labels,
        value: matched?.label ?? id,
        group: "label" as const,
        color: matched?.color ?? null,
        clear: (p: BoardParams) => ({ ...p, labels: toggleLabelItem(p.labels, id) }),
      };
    }),
    ...workspaceChips(params.workspaceIds, options, strings),
    ...params.hosts.map((id) => {
      const host = options.hosts?.find((option) => option.id === id);
      return {
        key: `host:${id}`,
        kind: strings.host,
        value: host?.label ?? id,
        group: "host" as const,
        host: host ? { glyph: host.glyph, color: host.color } : undefined,
        clear: (p: BoardParams) => ({ ...p, hosts: toggleItem(p.hosts, id) }),
      };
    }),
    ...params.providers.map((id) => ({
      key: `agent:${id}`,
      kind: strings.agent,
      value: name(options.agents, id),
      group: "agent" as const,
      clear: (p: BoardParams) => ({ ...p, providers: toggleItem(p.providers, id) }),
    })),
  ];
  if (params.hideSubtasks ?? defaults.hideSubtasks) chips.push({ key: "sub", kind: "", value: strings.hideSubtasks, clear: (p) => ({ ...p, hideSubtasks: false }) });
  if (params.query.trim()) chips.push({ key: "q", kind: strings.searchContains, value: `「${params.query.trim()}」`, clear: (p) => ({ ...p, query: "" }) });
  if (params.doneWindow !== null && params.doneWindow !== defaults.doneWindow) {
    chips.push({ key: "win", kind: strings.doneWindowLabel, value: strings.windows[params.doneWindow], clear: (p) => ({ ...p, doneWindow: null }) });
  }
  return chips;
}

/**
 * The filters that leave cards out, as one line: "Agent: Claude · Hide
 * subtasks". The done window is left out: it picks which cards load, and the
 * history lanes' headers name it.
 */
export function filterSummary(params: BoardParams, defaults: BoardDefaults, options: FilterOptions, strings: BoardStrings): string {
  return activeChips(params, defaults, options, strings)
    .filter((chip) => chip.key !== "win")
    .map((chip) => (chip.kind ? `${chip.kind}: ${chip.value}` : chip.value))
    .join(" \u00b7 ");
}

/**
 * The workspace selection, one chip per project: a whole project picked (the
 * sidebar's project rows pick every workspace) is "Project payments-svc", a
 * few of its workspaces "payments-svc · 3", a single one "payments-svc / fix/refund".
 * Picking a few projects whole must not fill the bar with dozens of chips.
 */
function workspaceChips(selected: readonly string[], options: FilterOptions, strings: BoardStrings): ActiveChip[] {
  const groupOf = new Map<string, FilterOptions["workspaceGroups"][number]>();
  for (const group of options.workspaceGroups) for (const item of group.items) groupOf.set(item.id, group);
  const without = (ids: readonly string[]) => (p: BoardParams) => ({ ...p, workspaceIds: p.workspaceIds.filter((id) => !ids.includes(id)) });
  const chips: ActiveChip[] = [];
  const done = new Set<string>();
  for (const id of selected) {
    const group = groupOf.get(id);
    if (!group || !group.projectId) {
      const label = group?.items.find((item) => item.id === id)?.label ?? id;
      chips.push({ key: `ws:${id}`, kind: strings.workspace, value: label, group: "workspace", unit: "workspace", clear: without([id]) });
      continue;
    }
    if (done.has(group.projectId)) continue;
    done.add(group.projectId);
    const picked = group.items.filter((item) => selected.includes(item.id));
    const ids = picked.map((item) => item.id);
    if (picked.length > 1 && picked.length === group.items.length) {
      chips.push({ key: `prj:${group.projectId}`, kind: strings.sidebar.groups.project, value: group.projectName, group: "workspace", unit: "project", clear: without(ids) });
    } else if (picked.length > 1) {
      chips.push({ key: `prj:${group.projectId}`, kind: strings.workspace, value: `${group.projectName} \u00b7 ${picked.length}`, group: "workspace", unit: "workspace", clear: without(ids) });
    } else {
      const item = picked[0]!;
      chips.push({
        key: `ws:${id}`,
        kind: strings.workspace,
        value: group.projectName === item.label ? item.label : `${group.projectName} / ${item.label}`,
        group: "workspace",
        unit: "workspace",
        clear: without(ids),
      });
    }
  }
  return chips;
}

/**
 * The bar's chips with each multi-select filter that has more than one chip
 * folded into a group where its first chip stood: "2 projects and 1
 * workspace selected" instead of a row of project chips.
 */
export function groupChips(chips: readonly ActiveChip[], strings: BoardStrings): (ActiveChip | ChipGroup)[] {
  const members = new Map<ChipGroupKind, ActiveChip[]>();
  for (const chip of chips) if (chip.group) members.set(chip.group, [...(members.get(chip.group) ?? []), chip]);
  const entries: (ActiveChip | ChipGroup)[] = [];
  const placed = new Set<ChipGroupKind>();
  for (const chip of chips) {
    const same = chip.group ? members.get(chip.group)! : [];
    if (!chip.group || same.length < 2) {
      entries.push(chip);
      continue;
    }
    if (placed.has(chip.group)) continue;
    placed.add(chip.group);
    const kind = chip.group;
    const group: ChipGroup = {
      key: `group:${kind}`,
      kind,
      label: groupLabel(kind, same, strings),
      counts: groupCounts(kind, same),
      chips: same,
      clear: (params) => same.reduce((next, member) => member.clear(next), params),
    };
    entries.push(group);
  }
  return entries;
}

export function isChipGroup(entry: ActiveChip | ChipGroup): entry is ChipGroup {
  return "chips" in entry;
}

function groupCounts(kind: ChipGroupKind, chips: readonly ActiveChip[]): ChipGroup["counts"] {
  if (kind !== "workspace") return [{ unit: kind, count: chips.length }];
  const projects = chips.filter((chip) => chip.unit === "project").length;
  const workspaces = chips.length - projects;
  return [...(projects ? [{ unit: "project" as const, count: projects }] : []), ...(workspaces ? [{ unit: "workspace" as const, count: workspaces }] : [])];
}

function groupLabel(kind: ChipGroupKind, chips: readonly ActiveChip[], strings: BoardStrings): string {
  const units = strings.selectedUnits;
  if (kind === "label") return strings.selected([units.label(chips.length)]);
  if (kind === "agent") return strings.selected([units.agent(chips.length)]);
  if (kind === "host") return strings.selected([units.host(chips.length)]);
  const projects = chips.filter((chip) => chip.unit === "project").length;
  const workspaces = chips.length - projects;
  return strings.selected([...(projects ? [units.project(projects)] : []), ...(workspaces ? [units.workspace(workspaces)] : [])]);
}

/** "Clear filters": no selections, switches and window back to the settings. */
export function clearedParams(params: BoardParams): BoardParams {
  return { ...params, query: "", workspaceIds: [], providers: [], labels: [], hosts: [], hideSubtasks: null, doneWindow: null };
}

/** What a card's menu can filter the board to: its agent, its workspace or its project. */
export type CardFilterKind = "agent" | "workspace" | "project";

/** Per kind: null when the card lacks the value (no workspace, a project Paseo does not list), else whether the board shows only it now. */
export type CardFilterState = Record<CardFilterKind, boolean | null>;

/** The workspace ids "Only this project" picks: every workspace of the card's project, as a project filter does. */
function projectWorkspaceIds(card: TaskCard, workspaces: readonly WorkspaceOption[]): string[] {
  const projectId = card.location.projectId;
  return projectId ? workspaces.filter((workspace) => workspace.projectId === projectId).map((workspace) => workspace.id) : [];
}

const sameSet = (list: readonly string[], ids: readonly string[]): boolean =>
  ids.length > 0 && list.length === ids.length && ids.every((id) => list.includes(id));

function cardFilterValue(card: TaskCard, workspaces: readonly WorkspaceOption[], by: CardFilterKind): { key: "providers" | "workspaceIds"; ids: string[] } {
  if (by === "agent") return { key: "providers", ids: card.provider ? [card.provider] : [] };
  if (by === "workspace") return { key: "workspaceIds", ids: card.location.workspaceId ? [card.location.workspaceId] : [] };
  return { key: "workspaceIds", ids: projectWorkspaceIds(card, workspaces) };
}

export function cardFilterState(params: BoardParams, card: TaskCard, workspaces: readonly WorkspaceOption[]): CardFilterState {
  const state = (by: CardFilterKind) => {
    const { key, ids } = cardFilterValue(card, workspaces, by);
    return ids.length ? sameSet(params[key], ids) : null;
  };
  return { agent: state("agent"), workspace: state("workspace"), project: state("project") };
}

/**
 * The card menu's Filter: that one filter becomes the card's agent,
 * workspace or project, and the others stay, so the card stays in view.
 * Workspace and project share the workspace filter, so one replaces the
 * other. Chosen again while it is on, it clears that filter.
 */
export function filterToCard(params: BoardParams, card: TaskCard, workspaces: readonly WorkspaceOption[], by: CardFilterKind): BoardParams {
  const { key, ids } = cardFilterValue(card, workspaces, by);
  if (!ids.length) return params;
  return { ...params, [key]: sameSet(params[key], ids) ? [] : ids };
}
