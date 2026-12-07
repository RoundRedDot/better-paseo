import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import type { PluginHostSummary } from "@getpaseo/plugin/client";

const mockHostsState: { hosts: PluginHostSummary[] | null; throwOnAccess: boolean } = {
  hosts: null,
  throwOnAccess: false,
};
const mockClients = new Map<string, PaseoApi>();
const mockRpcCalls: { name: string; input: unknown }[] = [];
const mockToast = { show: vi.fn(), error: vi.fn() };

vi.mock("react-native", () => import("./helpers/rn-mock"));

vi.mock("@getpaseo/plugin/client", () => {
  const base = {
    useHosts: () => {
      if (mockHostsState.throwOnAccess) throw new Error("unsupported");
      return mockHostsState.hosts;
    },
    getPaseoClient: (serverId: string) => {
      const api = mockClients.get(serverId);
      if (!api) throw new Error(`Host ${serverId} unavailable`);
      return api;
    },
    useRpc: (rpc: { name?: string }) => (input: unknown) => {
      mockRpcCalls.push({ name: rpc?.name ?? "rpc", input });
      return Promise.resolve({ entries: [], ids: [], labels: [], icons: {}, results: [], ok: true, subagents: {} });
    },
  };
  return base;
});

vi.mock("@getpaseo/plugin/client/ui", () => ({
  useToast: () => mockToast,
  Icon: "Icon",
  copyText: vi.fn(async () => {}),
  Modal: Object.assign(() => null, { Content: () => null }),
}));

import {
  ALL_HOSTS_SCOPE_KEY,
  DEFAULT_HOST_SCOPE,
  cardAgentId,
  cardHostId,
  isOwnHostCard,
  qualifyHostKey,
  splitHostKey,
  unqualifyHostKey,
} from "../../client/tasks/host-keys";
import { createDeviceTasksStore, deviceBoardPreferences } from "../../client/tasks/device-store";
import { DEFAULT_TASKS_SETTINGS } from "../../shared/tasks-settings";
import {
  EMPTY_PARAMS,
  activeFilterCount,
  decodeBoardParams,
  encodeBoardParams,
  resolveBoardParams,
  type BoardParams,
} from "../../client/tasks/board/params";
import {
  activeChips,
  buildFilterOptions,
  cardFilterState,
  clearedParams,
  filterToCard,
  groupChips,
  isChipGroup,
  shownFilterOptions,
} from "../../client/tasks/board/filter-options";
import { hostMenuSections } from "../../client/tasks/board/board-menus";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { cardMenuSections } from "../../client/tasks/cards/card-menu";
import { cardStrings } from "../../client/tasks/cards/strings";
import {
  filterLanes,
  setLabelDefinitionsLoader,
  setLastTurnLoader,
  setProjectIconsLoader,
  setReadMarksLoader,
  setSubagentLoader,
  setUnreadMarksLoader,
  type TasksHandle,
} from "../../client/tasks/data";
import {
  mergeHostCounts,
  mergeHostSnapshots,
  qualifyCardForHost,
  qualifyWorkspaceForHost,
  resolveHostTargets,
  scopeForHost,
  useMultiHostTaskCounts,
  useMultiHostTasks,
} from "../../client/tasks/data/multi-host";
import { withTaskAvailability } from "../../client/tasks/availability";
import { useArchiveControl } from "../../client/tasks/actions";
import { questionRequestKey } from "../../client/tasks/actions/question-dialog";
import { submitQuestion } from "../../client/tasks/actions/submit-question";
import { restoredStops } from "../../client/tasks/board/use-board";
import { EMPTY_FILTERS, LANE_ORDER, type LaneId, type LaneModel, type TaskCard } from "../../client/tasks/model";
import { createFakePaseo, makeAgent, makeWorkspace, at } from "./helpers/fake-paseo";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const theme = {
  colors: {
    surface0: "#ffffff",
    surface1: "#f4f4f5",
    surface2: "#e4e4e7",
    border: "#e2e2e6",
    foreground: "#1b1b1f",
    foregroundMuted: "#6b6b75",
    accent: "#2563eb",
    accentForeground: "#ffffff",
    statusSuccess: "#198754",
    statusWarning: "#a36a00",
    statusDanger: "#d92d20",
  },
} as never;

function makeCard(overrides: Partial<TaskCard> & { id: string }): TaskCard {
  return {
    id: overrides.id,
    title: overrides.title ?? `Task ${overrides.id}`,
    lane: overrides.lane ?? "running",
    status: overrides.status ?? "running",
    provider: overrides.provider ?? "claude",
    providerLabel: overrides.providerLabel ?? "Claude",
    providerMark: overrides.providerMark ?? "lobe:claude",
    model: overrides.model ?? "claude-opus",
    modelLabel: overrides.modelLabel ?? "Opus",
    thinkingLabel: overrides.thinkingLabel ?? null,
    modeLabel: overrides.modeLabel ?? null,
    location: overrides.location ?? {
      projectId: "proj-1",
      projectKey: "key-1",
      projectName: "demo-app",
      projectIcon: null,
      workspaceId: "ws-1",
      workspaceName: "main",
      workspaceTitle: "main",
      workspaceKind: "local_checkout",
      branch: "main",
      git: null,
      folder: "demo-app",
      folderName: "demo-app",
      cwd: "/Users/alice/code/demo-app",
      pullRequest: null,
    },
    labels: overrides.labels ?? [],
    timing: overrides.timing ?? {
      createdAt: at(0),
      updatedAt: at(5),
      turnStartedAt: at(4),
      attentionAt: null,
      lastUserMessageAt: at(4),
      lastTurnMs: null,
      lastTurnEndedAt: null,
    },
    context: overrides.context ?? null,
    usage: overrides.usage ?? null,
    error: overrides.error ?? null,
    permission: overrides.permission ?? null,
    parent: overrides.parent ?? null,
    children: overrides.children ?? [],
    openTab: overrides.openTab ?? false,
    stoppable: overrides.stoppable ?? true,
    readable: overrides.readable,
    archived: overrides.archived,
    rawId: overrides.rawId,
    hostId: overrides.hostId,
    hostLabel: overrides.hostLabel,
  };
}

function emptyLanes(): Record<LaneId, LaneModel> {
  return {
    needs_input: { id: "needs_input", cards: [], hasMore: false, loading: false },
    running: { id: "running", cards: [], hasMore: false, loading: false },
    review: { id: "review", cards: [], hasMore: false, loading: false },
    done: { id: "done", cards: [], hasMore: false, loading: false },
    archived: { id: "archived", cards: [], hasMore: false, loading: false },
  };
}

function makeHandle(cards: TaskCard[], overrides: Partial<TasksHandle> = {}): TasksHandle {
  const lanes = emptyLanes();
  const byId = new Map<string, TaskCard>();
  for (const card of cards) {
    lanes[card.lane].cards.push(card);
    byId.set(card.id, card);
  }
  return {
    lanes,
    counts: overrides.counts ?? {
      needsInput: lanes.needs_input.cards.length,
      running: lanes.running.cards.length,
      review: lanes.review.cards.length,
      done: lanes.done.cards.length,
      archived: lanes.archived.cards.length,
    },
    byId,
    workspaces: overrides.workspaces ?? [
      { id: "ws-1", name: "main", projectId: "proj-1", projectName: "demo-app", projectKey: "key-1", projectIcon: null, projectPath: "/Users/alice/code/demo-app", folder: "demo-app" },
    ],
    providers: overrides.providers ?? [{ id: "claude", label: "Claude" }],
    labels: overrides.labels ?? [{ name: "bug", color: "#ef4444" }],
    ready: overrides.ready ?? true,
    error: overrides.error ?? null,
    historyError: overrides.historyError ?? null,
    clearHistoryError: overrides.clearHistoryError ?? vi.fn(),
    refresh: overrides.refresh ?? vi.fn(async () => "done" as const),
    loadMoreDone: overrides.loadMoreDone ?? vi.fn(),
    resolveParent: overrides.resolveParent ?? vi.fn(),
    refreshParent: overrides.refreshParent ?? vi.fn(async () => false),
    requestProjectIcon: overrides.requestProjectIcon ?? vi.fn(),
    refreshReads: overrides.refreshReads ?? vi.fn(),
    refreshUnreads: overrides.refreshUnreads ?? vi.fn(),
  };
}

function clearRpcLoaders() {
  setReadMarksLoader(null);
  setUnreadMarksLoader(null);
  setLabelDefinitionsLoader(null);
  setProjectIconsLoader(null);
  setLastTurnLoader(null);
  setSubagentLoader(null);
}

beforeEach(() => {
  mockHostsState.hosts = null;
  mockHostsState.throwOnAccess = false;
  mockClients.clear();
  mockRpcCalls.length = 0;
  mockToast.show.mockClear();
  mockToast.error.mockClear();
  clearRpcLoaders();
});

afterEach(() => {
  clearRpcLoaders();
});

describe("host-keys helpers", () => {
  it("round-trips host-qualified keys including colons and :: inside raw ids", () => {
    const key = qualifyHostKey("srv:remote/1", "agent::sub::42");
    expect(splitHostKey(key)).toEqual({ hostId: "srv:remote/1", rawId: "agent::sub::42" });
    expect(unqualifyHostKey(key)).toBe("agent::sub::42");
    expect(splitHostKey("plain-agent-id")).toBeNull();
    expect(unqualifyHostKey("plain-agent-id")).toBe("plain-agent-id");
  });

  it("identifies own-host vs remote-host cards consistently", () => {
    const singleHostCard = makeCard({ id: "agent-1" });
    expect(cardAgentId(singleHostCard)).toBe("agent-1");
    expect(cardHostId(singleHostCard, "local")).toBe("local");
    expect(isOwnHostCard(singleHostCard, "local")).toBe(true);

    const remoteCard = qualifyCardForHost(singleHostCard, "remote-1", "Build Server");
    expect(remoteCard.id).toBe(qualifyHostKey("remote-1", "agent-1"));
    expect(cardAgentId(remoteCard)).toBe("agent-1");
    expect(cardHostId(remoteCard, "local")).toBe("remote-1");
    expect(isOwnHostCard(remoteCard, "local")).toBe(false);
    expect(isOwnHostCard(remoteCard, "remote-1")).toBe(true);
  });
});

describe("device preferences hostScope persistence", () => {
  it("decodes legacy records without hostScope and persists updates/restores", async () => {
    let saved = JSON.stringify({
      hideSubtasks: false,
      showArchived: true,
      showEmptyGroups: true,
      laneWidth: "default",
      titleLines: "2",
      openShortcut: null,
    });
    const store = createDeviceTasksStore({
      read: () => saved,
      write: (value) => {
        saved = value;
      },
    });
    store.load(deviceBoardPreferences(DEFAULT_TASKS_SETTINGS.board));
    expect(store.snapshot().ready).toBe(true);
    expect(store.snapshot().values?.hostScope ?? DEFAULT_HOST_SCOPE).toBe("current");

    await store.update({ hostScope: "all" });
    expect(store.snapshot().values?.hostScope).toBe("all");
    expect(JSON.parse(saved).hostScope).toBe("all");

    await store.restore(
      { ...deviceBoardPreferences(DEFAULT_TASKS_SETTINGS.board), hostScope: null },
      ["hostScope"],
    );
    expect(store.snapshot().values?.hostScope ?? DEFAULT_HOST_SCOPE).toBe("current");
  });

  it("rejects invalid hostScope values on decode", () => {
    const store = createDeviceTasksStore({
      read: () => JSON.stringify({
        hideSubtasks: false,
        showArchived: true,
        showEmptyGroups: true,
        laneWidth: "default",
        hostScope: "invalid-scope",
      }),
      write: vi.fn(),
    });
    store.load(deviceBoardPreferences(DEFAULT_TASKS_SETTINGS.board));
    expect(store.snapshot().error).toContain("Invalid device Tasks preferences");
  });
});

describe("multi-host params, filter options, chips and card menu", () => {
  it("round-trips hostIds in board params, counts them, and clears them", () => {
    const params: BoardParams = { ...EMPTY_PARAMS, hostIds: ["host-local", "srv,remote/1"] };
    const encoded = encodeBoardParams(params);
    expect(encoded.host).toBe("host-local,srv%2Cremote%2F1");
    expect(decodeBoardParams(encoded)).toEqual(params);
    expect(activeFilterCount(params, { hideSubtasks: false, doneWindow: "24h" })).toBe(2);
    expect(resolveBoardParams(params, { hideSubtasks: false, doneWindow: "24h" }).filters.hostIds).toEqual(["host-local", "srv,remote/1"]);
    expect(clearedParams(params).hostIds).toBeUndefined();
  });

  it("builds host filter options, folds host chips, and builds host menu sections", () => {
    const localCard = qualifyCardForHost(makeCard({ id: "a1", lane: "running" }), "host-local", "Workstation");
    const remoteCard = qualifyCardForHost(makeCard({ id: "a2", lane: "needs_input", status: "needs_input" }), "host-remote", "Build Server");
    const handle = makeHandle([localCard, remoteCard], {
      workspaces: [
        qualifyWorkspaceForHost({ id: "ws-1", name: "main", projectId: "p1", projectName: "repo", projectKey: "repo", projectIcon: null }, "host-local", "Workstation"),
        qualifyWorkspaceForHost({ id: "ws-1", name: "main", projectId: "p1", projectName: "repo", projectKey: "repo", projectIcon: null }, "host-remote", "Build Server"),
      ],
    });
    const hosts: PluginHostSummary[] = [
      { serverId: "host-local", label: "Workstation", status: "online" },
      { serverId: "host-remote", label: "Build Server", status: "online" },
      { serverId: "host-offline", label: "Lab Box", status: "offline" },
    ];
    const params: BoardParams = { ...EMPTY_PARAMS, hostIds: ["host-local", "host-remote"] };
    const options = buildFilterOptions(handle, params, hosts, "host-local");
    expect(options.hosts?.map((h) => [h.id, h.count, h.on, h.own, h.status])).toEqual([
      ["host-local", 1, true, true, "online"],
      ["host-remote", 1, true, false, "online"],
      ["host-offline", 0, false, false, "offline"],
    ]);

    const chips = activeChips(params, { hideSubtasks: false, doneWindow: "24h" }, options, BOARD_STRINGS.en);
    const grouped = groupChips(chips, BOARD_STRINGS.en);
    expect(grouped).toHaveLength(1);
    expect(isChipGroup(grouped[0]!)).toBe(true);
    if (isChipGroup(grouped[0]!)) {
      expect(grouped[0].kind).toBe("host");
      expect(grouped[0].label).toBe("2 hosts selected");
    }

    const onSelectScope = vi.fn();
    const onToggleHost = vi.fn();
    const sections = hostMenuSections({
      hostScope: "all",
      selectedHostIds: ["host-remote"],
      hosts: shownFilterOptions(options, true).hosts ?? [],
      theme,
      strings: BOARD_STRINGS.en,
      onSelectScope,
      onToggleHost,
    });
    expect(sections).toHaveLength(2);
    expect(sections[0]!.items.map((item) => item.key)).toEqual(["scope-all", "scope-current"]);
    expect(sections[1]!.items.find((item) => item.key === "host-remote")?.checked).toBe(true);
    expect(sections[1]!.items.find((item) => item.key === "host-offline")?.detail).toBe("Offline");
    sections[0]!.items[1]!.onSelect?.();
    expect(onSelectScope).toHaveBeenCalledWith("current");
    sections[1]!.items[0]!.onSelect?.();
    expect(onToggleHost).toHaveBeenCalledWith("host-local");
  });

  it("filters lanes by hostIds and searches by hostLabel and raw agent id", () => {
    const localCard = qualifyCardForHost(makeCard({ id: "agent-local-99", title: "Build UI" }), "host-local", "Workstation");
    const remoteCard = qualifyCardForHost(makeCard({ id: "agent-remote-77", title: "Run migrations" }), "host-remote", "Build Server");
    const lanes = makeHandle([localCard, remoteCard]).lanes;

    const onlyRemote = filterLanes(lanes, { ...EMPTY_FILTERS, hostIds: ["host-remote"] });
    expect(onlyRemote.running.cards.map((c) => c.id)).toEqual([remoteCard.id]);

    const byHostName = filterLanes(lanes, { ...EMPTY_FILTERS, query: "build server" });
    expect(byHostName.running.cards.map((c) => c.id)).toEqual([remoteCard.id]);

    const byRawId = filterLanes(lanes, { ...EMPTY_FILTERS, query: "agent-remote-77" });
    expect(byRawId.running.cards.map((c) => c.id)).toEqual([remoteCard.id]);
  });

  it("keeps copy-id raw and exposes Only this host in card menu without breaking single-host filterState", () => {
    const singleCard = makeCard({ id: "agent-1" });
    expect(cardFilterState(EMPTY_PARAMS, singleCard, [])).toEqual({ agent: false, workspace: false, project: null });

    const remoteCard = qualifyCardForHost(makeCard({ id: "agent-1", lane: "done", status: "done", stoppable: false }), "host-remote", "Build Server");
    const state = cardFilterState(EMPTY_PARAMS, remoteCard, []);
    expect(state.host).toBe(false);
    const filteredParams = filterToCard(EMPTY_PARAMS, remoteCard, [], "host");
    expect(filteredParams.hostIds).toEqual(["host-remote"]);
    expect(filterToCard(filteredParams, remoteCard, [], "host").hostIds).toEqual([]);

    const copied: [string, string][] = [];
    const sections = cardMenuSections(remoteCard, cardStrings("en"), {
      open: vi.fn(),
      archive: vi.fn(),
      children: 0,
      copy: (text, label) => copied.push([text, label]),
      filters: { state, select: vi.fn() },
    });
    const items = sections.flatMap((s) => s.items);
    expect(items.some((item) => item.key === "rename")).toBe(false);
    expect(items.some((item) => item.key === "auto-title")).toBe(false);
    expect(items.some((item) => item.key === "stop")).toBe(false);
    expect(items.some((item) => item.key === "open")).toBe(true);
    expect(items.some((item) => item.key === "archive")).toBe(true);
    items.find((item) => item.key === "copy-id")?.onSelect?.();
    expect(copied).toEqual([["agent-1", "Copy session ID"]]);
    const filterSub = items.find((item) => item.key === "filter")?.submenu?.[0]?.items ?? [];
    expect(filterSub.some((item) => item.key === "filter-host")).toBe(true);
  });
});

describe("multi-host snapshot qualification and merging", () => {
  it("prevents ID collisions across hosts while preserving raw projectKey and routing callbacks", async () => {
    const localParent = makeCard({ id: "parent-1", lane: "running", timing: { createdAt: at(0), updatedAt: at(10), turnStartedAt: at(2), attentionAt: null, lastUserMessageAt: at(2), lastTurnMs: null, lastTurnEndedAt: null } });
    const remoteParent = makeCard({
      id: "parent-1",
      lane: "running",
      title: "Remote parent",
      timing: { createdAt: at(0), updatedAt: at(12), turnStartedAt: at(1), attentionAt: null, lastUserMessageAt: at(1), lastTurnMs: null, lastTurnEndedAt: null },
      children: [{ id: "child-1", title: "Child", status: "running", provider: "claude", modelLabel: "Opus" }],
    });
    const localHandle = makeHandle([localParent], { error: null });
    const remoteHandle = makeHandle([remoteParent], { error: "timeout" });

    const merged = mergeHostSnapshots([
      { hostId: "host-local", hostLabel: "Workstation", own: true, snapshot: localHandle },
      { hostId: "host-remote", hostLabel: "Build Server", own: false, snapshot: remoteHandle },
    ]);

    expect(merged.lanes.running.cards).toHaveLength(2);
    // Running lane sorts by turnStartedAt ascending: remote (at(1)) comes before local (at(2)).
    expect(merged.lanes.running.cards.map((card) => card.id)).toEqual([
      qualifyHostKey("host-remote", "parent-1"),
      qualifyHostKey("host-local", "parent-1"),
    ]);
    // Raw projectKey is preserved so ProjectIcon hashes match Paseo's sidebar.
    expect(merged.lanes.running.cards[0]!.location.projectKey).toBe("key-1");
    expect(merged.lanes.running.cards[0]!.location.projectId).toBe(qualifyHostKey("host-remote", "proj-1"));
    expect(merged.lanes.running.cards[0]!.children[0]!.id).toBe(qualifyHostKey("host-remote", "child-1"));
    expect(merged.error).toBe("Build Server: timeout");

    // Routed callbacks unwrap host keys and forward to the owning host store.
    merged.resolveParent(qualifyHostKey("host-remote", "parent-1"));
    expect(remoteHandle.resolveParent).toHaveBeenCalledWith("parent-1");
    expect(localHandle.resolveParent).not.toHaveBeenCalled();

    merged.requestProjectIcon(qualifyHostKey("host-remote", "proj-1"));
    expect(remoteHandle.requestProjectIcon).toHaveBeenCalledWith("proj-1");
    expect(localHandle.requestProjectIcon).not.toHaveBeenCalled();

    await merged.refreshParent(qualifyHostKey("host-local", "parent-1"));
    expect(localHandle.refreshParent).toHaveBeenCalledWith("parent-1");

    await merged.refresh();
    expect(localHandle.refresh).toHaveBeenCalledTimes(1);
    expect(remoteHandle.refresh).toHaveBeenCalledTimes(1);
  });

  it("merges sidebar counts and hides tasks from hosts excluded by hostIds filter", () => {
    const scope = { filters: { ...EMPTY_FILTERS, hostIds: ["host-remote"] } };
    expect(scopeForHost(scope, "host-local", "Workstation").excluded).toBe(true);
    expect(scopeForHost(scope, "host-remote", "Build Server").excluded).toBe(false);

    const localCard = makeCard({ id: "l1", lane: "needs_input", status: "needs_input" });
    const remoteCard = makeCard({ id: "r1", lane: "running", status: "running" });
    const merged = mergeHostCounts([
      {
        hostId: "host-local",
        hostLabel: "Workstation",
        counts: { needsInput: 0, running: 0, review: 0, ready: true, hidden: [localCard], questions: [] },
        allHidden: true,
      },
      {
        hostId: "host-remote",
        hostLabel: "Build Server",
        counts: { needsInput: 0, running: 1, review: 0, ready: true, hidden: [], questions: [] },
        allHidden: false,
      },
    ]);
    expect(merged.needsInput).toBe(0);
    expect(merged.running).toBe(1);
    expect(merged.hidden?.map((card) => card.id)).toEqual([qualifyHostKey("host-local", "l1")]);
    expect(merged.hidden?.[0]!.hostLabel).toBe("Workstation");
  });
});

describe("live multi-host hooks and RPC isolation", () => {
  it("aggregates online hosts, tracks offline hosts, skips server RPCs on remote stores, and falls back when toggled off", async () => {
    const localFake = createFakePaseo({
      workspaces: [makeWorkspace({ id: "w-1", projectId: "p-1", projectDisplayName: "shared-repo", name: "main" })],
      agents: [makeAgent({ id: "agent-shared", title: "Local task", status: "running", workspaceId: "w-1", updatedAt: at(10), lastUserMessageAt: at(10) })],
    });
    const remoteFake = createFakePaseo({
      workspaces: [makeWorkspace({ id: "w-1", projectId: "p-1", projectDisplayName: "shared-repo", name: "main" })],
      agents: [makeAgent({ id: "agent-shared", title: "Remote task", status: "running", workspaceId: "w-1", updatedAt: at(12), lastUserMessageAt: at(12) })],
    });

    const unreadLoader = vi.fn(async () => []);
    const readLoader = vi.fn(async () => []);
    setUnreadMarksLoader(unreadLoader);
    setReadMarksLoader(readLoader);
    setLabelDefinitionsLoader(vi.fn(async () => []));
    setProjectIconsLoader(vi.fn(async () => []));
    setLastTurnLoader(vi.fn(async () => []));
    setSubagentLoader(vi.fn(async () => ({ version: "1", subagents: [] })));

    mockHostsState.hosts = [
      { serverId: "host-local", label: "Workstation", status: "online" },
      { serverId: "host-remote", label: "Build Server", status: "online" },
      { serverId: "host-offline", label: "Offline Node", status: "offline" },
    ];
    mockClients.set("host-remote", remoteFake.paseo);

    let boardState!: ReturnType<typeof useMultiHostTasks>;
    let countsState!: ReturnType<typeof useMultiHostTaskCounts>;
    const options = { doneWindow: "24h" as const, includeDone: true, includeArchived: false };

    function Probe({ allHosts }: { allHosts: boolean }) {
      boardState = useMultiHostTasks({
        ownHost: { id: "host-local", label: "Workstation" },
        ownPaseo: localFake.paseo,
        allHosts,
        options,
      });
      countsState = useMultiHostTaskCounts({
        ownHost: { id: "host-local", label: "Workstation" },
        ownPaseo: localFake.paseo,
        allHosts,
        review: true,
        questions: true,
      });
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(Probe, { allHosts: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(boardState.aggregating).toBe(true);
    expect(boardState.offlineHosts.map((h) => h.serverId)).toEqual(["host-offline"]);
    expect(boardState.tasks.lanes.running.cards.map((c) => [c.id, c.hostLabel, c.title])).toEqual([
      [qualifyHostKey("host-local", "agent-shared"), "Workstation", "Local task"],
      [qualifyHostKey("host-remote", "agent-shared"), "Build Server", "Remote task"],
    ]);
    expect(countsState.counts.running).toBe(2);
    // Server RPC loaders must only run once (for the local host store, never for remote stores).
    expect(unreadLoader).toHaveBeenCalledTimes(1);
    expect(readLoader).toHaveBeenCalledTimes(1);

    // Switching back to current host drops remote cards and restores raw IDs.
    await act(async () => {
      renderer.update(React.createElement(Probe, { allHosts: false }));
    });
    expect(boardState.aggregating).toBe(false);
    expect(boardState.offlineHosts).toEqual([]);
    expect(boardState.tasks.lanes.running.cards.map((c) => c.id)).toEqual(["agent-shared"]);
    expect(countsState.counts.running).toBe(1);

    act(() => renderer.unmount());
  });

  it("degrades cleanly to single-host when useHosts returns non-array or throws", async () => {
    const localFake = createFakePaseo({
      agents: [makeAgent({ id: "a1", title: "Solo", status: "running", updatedAt: at(1) })],
    });
    mockHostsState.hosts = null;

    let boardState!: ReturnType<typeof useMultiHostTasks>;
    const options = { doneWindow: "24h" as const, includeDone: true, includeArchived: false };
    function Probe() {
      boardState = useMultiHostTasks({
        ownHost: { id: "host-local", label: "Workstation" },
        ownPaseo: localFake.paseo,
        allHosts: true,
        options,
      });
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });
    expect(boardState.multiHostSupported).toBe(false);
    expect(boardState.aggregating).toBe(false);
    expect(boardState.tasks.lanes.running.cards.map((c) => c.id)).toEqual(["a1"]);
    act(() => renderer.unmount());

    expect(resolveHostTargets([{ serverId: "host-remote", label: "Remote", status: "online" }], "host-local", localFake.paseo).offline).toHaveLength(1);
  });
});

describe("cross-host actions, availability and restoredStops", () => {
  it("routes archive and permission question submission to the remote host API with raw agent IDs", async () => {
    const localArchive = vi.fn(async (_id: string) => {});
    const remoteArchive = vi.fn(async (_id: string) => {});
    const localRespond = vi.fn(async (_id: string, _opts: unknown) => {});
    const remoteRespond = vi.fn(async (_id: string, _opts: unknown) => {});
    const localApi = { agents: { ref: (id: string) => ({ archive: () => localArchive(id), respondToPermission: (opts: unknown) => localRespond(id, opts) }) } } as unknown as PaseoApi;
    const remoteApi = { agents: { ref: (id: string) => ({ archive: () => remoteArchive(id), respondToPermission: (opts: unknown) => remoteRespond(id, opts) }) } } as unknown as PaseoApi;

    let control!: ReturnType<typeof useArchiveControl>;
    function Probe() {
      control = useArchiveControl({
        paseo: localApi,
        resolvePaseo: (id) => (id.startsWith("host-remote::") ? remoteApi : localApi),
      });
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });
    await act(async () => {
      control.press(qualifyHostKey("host-remote", "agent-42"));
      await Promise.resolve();
    });
    expect(remoteArchive).toHaveBeenCalledWith("agent-42");
    expect(localArchive).not.toHaveBeenCalled();
    act(() => renderer.unmount());

    const remoteQuestionCard = qualifyCardForHost(
      makeCard({
        id: "agent-42",
        lane: "needs_input",
        status: "needs_input",
        permission: {
          requestId: "req-1",
          kind: "question",
          title: "Choose",
          summary: null,
          actions: [],
          remaining: 0,
          questions: [{ header: "Confirm", question: "Proceed?", options: [{ label: "Yes" }], multiSelect: false }],
        },
      }),
      "host-remote",
      "Build Server",
    );
    await submitQuestion(
      localApi,
      {
        key: questionRequestKey(remoteQuestionCard),
        agentId: remoteQuestionCard.id,
        permission: remoteQuestionCard.permission!,
        draft: {
          selections: { 0: [0] },
          texts: {},
        },
        pending: false,
        submitted: false,
        error: null,
      },
      "en",
      () => remoteQuestionCard,
      async () => undefined,
      (card) => (card.hostId === "host-remote" ? remoteApi : localApi),
    );
    expect(remoteRespond).toHaveBeenCalledWith("agent-42", expect.objectContaining({
      requestId: "req-1",
      response: expect.objectContaining({ behavior: "allow", updatedInput: { answers: { Confirm: "Yes" } } }),
    }));
    expect(localRespond).not.toHaveBeenCalled();
  });

  it("skips local availability checks on remote cards and maps own-host raw ids", () => {
    const ownCard = qualifyCardForHost(makeCard({ id: "agent-1" }), "host-local", "Workstation");
    const remoteCard = qualifyCardForHost(makeCard({ id: "agent-2" }), "host-remote", "Build Server");
    const handle = makeHandle([ownCard, remoteCard]);
    const checked = new Map([
      ["agent-1", { available: false, issue: { code: "agent_missing" as const, detail: null }, blocked: { rename: { code: "agent_missing" as const, detail: null } } }],
    ]);
    const out = withTaskAvailability(handle, checked, new WeakMap(), "host-local");
    expect(out.byId.get(ownCard.id)?.availability?.issue?.code).toBe("agent_missing");
    expect(out.byId.get(remoteCard.id)?.availability).toBeUndefined();
  });

  it("matches restoredStops against qualified own-host keys without touching remote cards", () => {
    const ownCard = qualifyCardForHost(makeCard({ id: "agent-1", lane: "done", status: "done", timing: { createdAt: at(0), updatedAt: at(1), turnStartedAt: null, attentionAt: null, lastUserMessageAt: null, lastTurnMs: null, lastTurnEndedAt: null } }), "host-local", "Workstation");
    const remoteCard = qualifyCardForHost(makeCard({ id: "agent-1", lane: "done", status: "done", timing: { createdAt: at(0), updatedAt: at(1), turnStartedAt: null, attentionAt: null, lastUserMessageAt: null, lastTurnMs: null, lastTurnEndedAt: null } }), "host-remote", "Build Server");
    const byId = new Map([
      [ownCard.id, ownCard],
      [remoteCard.id, remoteCard],
    ]);
    const restored = new Map([["agent-1", "2026-10-20T10:00:00.000Z"]]);
    const result = restoredStops(new Set(), restored, byId, "host-local");
    expect([...result]).toEqual([ownCard.id]);
    expect(result.has(remoteCard.id)).toBe(false);
  });
});
