import React, { useLayoutEffect, useMemo } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { LANE_ORDER, type LaneId, type LaneModel, type TaskCard, type TaskHost } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";
import { holdTasks, releaseTasksHolds, laneCompare, ownerApi, routeAgentsApi, setLastTurnLoader, useHostsTasks, useTasks, type CountScope, type SidebarCounts, type TasksHandle, type TasksOptions } from "../../client/tasks/data";
import { setHostsApiForTests, useAllHostsBoard, useAllHostsCounts, type AllHostsBoard, type ConfiguredHost } from "../../client/tasks/board/all-hosts";
import { canWriteBoard, setBoardAccess } from "../../client/tasks/board/access";
import { resetHostBadgesForTests, setRegistryReaderForTests } from "../../client/tasks/board/host-badges";
import { useSearchHistory } from "../../client/tasks/board/search-history";
import { remoteApi } from "../../client/tasks/data/remote-api";
import { cardApi, setHostApi } from "../../client/tasks/data/route-owner";
import { createFakePaseo, makeAgent, makeWorkspace } from "./helpers/fake-paseo";
import "./helpers/quiet-renderer";
import { projectViewKey, type ProjectIconLocation } from "../../client/tasks/cards/project-icon";
import { cardOnHost, mergeHostCounts, mergeHosts, ownerOf, tagHost, type CountHostPart, type HostPart } from "../../client/tasks/data/all-hosts";

vi.mock("react-native", () => import("./helpers/rn-mock"));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-10-20T09:00:00.000Z");
const OWN: TaskHost = { id: "own", label: "This Mac", local: true, online: true };
const STUDIO: TaskHost = { id: "studio", label: "Studio", local: false, online: true };

function handle(cards: TaskCard[], patch: Partial<TasksHandle> = {}): TasksHandle {
  const lanes = {} as Record<LaneId, LaneModel>;
  for (const id of LANE_ORDER) {
    lanes[id] = { id, cards: cards.filter((card) => card.lane === id).sort(laneCompare(id)), hasMore: false, initialLoading: false, loading: false };
  }
  return {
    lanes,
    counts: { needsInput: 0, running: 0, review: 0, done: 0, archived: 0 },
    byId: new Map(cards.map((card) => [card.id, card])),
    workspaces: [],
    providers: [],
    labels: [],
    ready: true,
    error: null,
    refresh: vi.fn(async () => "done" as const),
    loadMoreDone: vi.fn(),
    resolveParent: vi.fn(),
    refreshParent: vi.fn(async () => null),
    refreshReads: vi.fn(),
    refreshUnreads: vi.fn(),
    requestProjectIcon: vi.fn(),
    ...patch,
  } as TasksHandle;
}

/** The samples split over two hosts, with fresh ids on the second so none collide. */
function twoHosts(): { own: TaskCard[]; remote: TaskCard[] } {
  const cards = sampleCards(NOW);
  const own = cards.filter((_, index) => index % 2 === 0);
  const remote = cards.filter((_, index) => index % 2 === 1).map((card) => ({ ...card, id: `studio-${card.id}`, parent: null }));
  return { own, remote };
}

describe("tagHost", () => {
  it("keeps a card's identity while the card and its host hold", () => {
    const card = sampleCards(NOW)[0]!;
    const tagged = tagHost(card, OWN);
    expect(tagged).not.toBe(card);
    expect(tagged.host).toBe(OWN);
    expect(tagHost(card, OWN)).toBe(tagged);
    // A host that went offline is a new host object: the card is drawn again.
    const offline = { ...STUDIO, online: false };
    expect(tagHost(card, offline)).not.toBe(tagged);
  });

  it("allows only an online writable host with cancel to stop a remote turn", () => {
    const card = sampleCards(NOW).find((candidate) => candidate.id === "sample-running")!;
    const legacy = { ...STUDIO };
    setHostApi(legacy, remoteApi(createFakePaseo({ agents: [] }).paseo));
    expect(tagHost(card, legacy).stoppable).toBe(false);
    const api = remoteApi({ agents: { ref: () => ({ cancel: vi.fn() }) } } as unknown as PaseoApi);
    for (const host of [{ ...STUDIO }, { ...STUDIO, online: false }, { ...STUDIO, writable: false }]) {
      setHostApi(host, api);
      expect(tagHost(card, host).stoppable).toBe(host.online && host.writable !== false);
      expect(tagHost({ ...card, stoppable: false }, host).stoppable).toBe(false);
    }
  });

  it("takes Stop and Mark read off another host's card, and keeps them on the board's own", () => {
    const card = { ...sampleCards(NOW).find((candidate) => candidate.lane === "running")!, stoppable: true, readable: true };
    expect(tagHost(card, OWN)).toMatchObject({ stoppable: true, readable: true });
    expect(tagHost({ ...card }, STUDIO)).toMatchObject({ stoppable: false, readable: false, host: STUDIO });
  });
});

describe("mergeHosts with the board's own host left out by the host filter", () => {
  const lanesWith = (base: TasksHandle, lane: LaneId, initialLoading: boolean) => ({ ...base.lanes, [lane]: { ...base.lanes[lane], initialLoading, loading: initialLoading } });

  it("shows only the picked hosts' cards and options, and waits on them alone", () => {
    const { own, remote } = twoHosts();
    // The own host has not read its cards; the picked one has.
    const ownTasks = handle(own, { ready: false, workspaces: [{ id: "ws-own", name: "own", projectId: "p-own", projectName: "Own" } as never] });
    const studio = handle(remote, { workspaces: [{ id: "ws-studio", name: "studio", projectId: "p-studio", projectName: "Studio" } as never] });
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks, hidden: true }, { host: STUDIO, tasks: studio }]);
    expect(merged.ready).toBe(true);
    expect([...merged.byId.keys()].sort()).toEqual(remote.map((card) => card.id).sort());
    expect(LANE_ORDER.flatMap((id) => merged.lanes[id].cards).every((card) => card.host === STUDIO)).toBe(true);
    expect(merged.workspaces.map((workspace) => workspace.id)).toEqual(["ws-studio"]);
    expect(merged.cardOn!(own[0]!.id, null)).toBeUndefined();
    // The own host ready, the picked one still reading: its lanes wait, those it has read too (another of its lists may bring their cards).
    const reading = handle(remote, { ready: false });
    const waiting = mergeHosts([{ host: OWN, tasks: handle(own), hidden: true }, { host: STUDIO, tasks: { ...reading, lanes: lanesWith(reading, "done", true) } }]);
    expect(waiting.ready).toBe(false);
    expect(waiting.lanes.done.initialLoading).toBe(true);
    expect(waiting.lanes.running.initialLoading).toBe(true);
    // Read: no lane waits.
    expect(mergeHosts([{ host: OWN, tasks: handle(own, { ready: false }), hidden: true }, { host: STUDIO, tasks: handle(remote) }]).lanes.running.initialLoading).toBe(false);
    // Nothing else picked (or reachable): an empty board, ready.
    expect(mergeHosts([{ host: OWN, tasks: handle(own, { ready: false }), hidden: true }]).ready).toBe(true);
  });

  it("reads, pages and searches only the picked hosts, and routes a shared id to the picked host", () => {
    const { own, remote } = twoHosts();
    const shared = { ...remote[0]!, id: own[0]!.id };
    const ownTasks = handle(own);
    const studio = handle([shared, ...remote.slice(1)]);
    const parts = [{ host: OWN, tasks: ownTasks, hidden: true }, { host: STUDIO, tasks: studio }];
    const merged = mergeHosts(parts);
    void merged.refresh();
    merged.loadMoreDone();
    for (const call of ["refresh", "loadMoreDone"] as const) {
      expect(ownTasks[call]).not.toHaveBeenCalled();
      expect(studio[call]).toHaveBeenCalled();
    }
    expect(merged.searchStores!.map((store) => store.tasks)).toEqual([studio]);
    expect(merged.byId.get(shared.id)!.host).toBe(STUDIO);
    expect(ownerOf(parts, shared.id)!.host).toBe(STUDIO);
  });

  it("shows the board once one picked host has read, and holds a selection on a slower host until that host has", () => {
    const { own, remote } = twoHosts();
    const MINI: TaskHost = { id: "mini", label: "Mini", local: false, online: true };
    const slow = handle([], { ready: false });
    const slowLanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { ...slow.lanes[id], initialLoading: true, loading: true }])) as Record<LaneId, LaneModel>;
    const merged = mergeHosts([{ host: OWN, tasks: handle(own, { ready: false }), hidden: true }, { host: STUDIO, tasks: handle(remote) }, { host: MINI, tasks: { ...slow, lanes: slowLanes } }]);
    // Studio's cards show while Mini still reads; a lane with nothing yet waits on Mini.
    expect(merged.ready).toBe(true);
    expect(merged.byId.size).toBe(remote.length);
    for (const id of LANE_ORDER) expect(merged.lanes[id].initialLoading).toBe(true);
    expect(merged.readyOn!("studio")).toBe(true);
    expect(merged.readyOn!("mini")).toBe(false);
    // The own host's task is not on the board, nor a host not picked: no card of theirs is coming.
    expect(merged.readyOn!(null)).toBe(true);
    expect(merged.readyOn!("gone")).toBe(true);
    // An offline host that never read sends nothing either.
    const offline = mergeHosts([{ host: OWN, tasks: handle(own) }, { host: { ...MINI, online: false }, tasks: slow }]);
    expect(offline.readyOn!("mini")).toBe(true);
    expect(offline.readyOn!(null)).toBe(true);
    // A host offline with its last cards shows them while the only host online still reads.
    const cached = mergeHosts([{ host: OWN, tasks: handle(own), hidden: true }, { host: { ...STUDIO, online: false }, tasks: handle(remote) }, { host: MINI, tasks: { ...slow, lanes: slowLanes } }]);
    expect(cached.ready).toBe(true);
    expect(cached.byId.size).toBe(remote.length);
  });

});

describe("mergeHosts", () => {
  it("merges each lane in its own order and counts the merged lanes", () => {
    const { own, remote } = twoHosts();
    const merged = mergeHosts([{ host: OWN, tasks: handle(own) }, { host: STUDIO, tasks: handle(remote) }]);
    for (const id of LANE_ORDER) {
      const cards = merged.lanes[id].cards;
      expect(cards.map((card) => card.id).sort()).toEqual([...own, ...remote].filter((card) => card.lane === id).map((card) => card.id).sort());
      expect([...cards].sort(laneCompare(id))).toEqual(cards);
    }
    expect(merged.counts).toEqual({
      needsInput: merged.lanes.needs_input.cards.length,
      running: merged.lanes.running.cards.length,
      review: merged.lanes.review.cards.length,
      done: merged.lanes.done.cards.length,
      archived: merged.lanes.archived.cards.length,
    });
    expect(merged.byId.size).toBe(own.length + remote.length);
    expect(merged.byId.get(remote[0]!.id)!.host).toBe(STUDIO);
    expect(merged.byId.get(own[0]!.id)!.host).toBe(OWN);
  });

  it("waits for the board's own host only before dropping the skeletons", () => {
    const { own, remote } = twoHosts();
    const slow = handle(remote);
    slow.lanes.running = { ...slow.lanes.running, initialLoading: true, loading: true, hasMore: true };
    const merged = mergeHosts([{ host: OWN, tasks: handle(own) }, { host: STUDIO, tasks: slow }]);
    expect(merged.lanes.running).toMatchObject({ initialLoading: false, loading: true, hasMore: true });
    const ownSlow = handle(own);
    ownSlow.lanes.done = { ...ownSlow.lanes.done, initialLoading: true };
    expect(mergeHosts([{ host: OWN, tasks: ownSlow }, { host: STUDIO, tasks: handle(remote) }]).lanes.done).toMatchObject({ initialLoading: true, loading: true });
  });

  it("shows the hosts online while the board's own host is offline with nothing read", () => {
    const { own, remote } = twoHosts();
    const away = { ...OWN, online: false };
    const empty = handle([], { ready: false, error: "Paseo host is disconnected: own" });
    for (const id of LANE_ORDER) empty.lanes[id] = { ...empty.lanes[id], initialLoading: true, loading: true };
    const merged = mergeHosts([{ host: away, tasks: empty }, { host: STUDIO, tasks: handle(remote) }]);
    expect(merged.ready).toBe(true);
    expect(merged.lanes.running).toMatchObject({ initialLoading: false });
    expect(merged.lanes.running.cards.length).toBeGreaterThan(0);
    expect(merged.error).toBeNull();
    // Nothing anywhere is ready yet: still waiting.
    expect(mergeHosts([{ host: away, tasks: empty }, { host: STUDIO, tasks: handle(remote, { ready: false }) }]).ready).toBe(false);
    // The other host went offline too: its last cards still show, marked offline, not skeletons.
    const both = mergeHosts([{ host: away, tasks: empty }, { host: { ...STUDIO, online: false }, tasks: handle(remote) }]);
    expect(both.ready).toBe(true);
    expect(both.lanes.running.initialLoading).toBe(false);
    // Online but not ready: the board waits for its own host, as before.
    expect(mergeHosts([{ host: OWN, tasks: handle(own, { ready: false }) }, { host: STUDIO, tasks: handle(remote) }]).ready).toBe(false);
  });

  it("names the host of another host's error, and prefers the board's own", () => {
    const { own, remote } = twoHosts();
    const failing = handle(remote, { error: "connection lost" });
    expect(mergeHosts([{ host: OWN, tasks: handle(own) }, { host: STUDIO, tasks: failing }]).error).toBe("Studio: connection lost");
    expect(mergeHosts([{ host: OWN, tasks: handle(own, { error: "own failed" }) }, { host: STUDIO, tasks: failing }]).error).toBe("own failed");
    expect(mergeHosts([{ host: OWN, tasks: handle(own, { ready: false }) }, { host: STUDIO, tasks: handle(remote) }]).ready).toBe(false);
  });

  it("pools the filter options, keeping the first of each provider and label", () => {
    const ownTasks = handle([], {
      providers: [{ id: "claude", label: "Claude" }],
      labels: [{ name: "bug", color: "red" } as never],
      workspaces: [{ id: "w1", projectId: "p1" } as never],
    });
    const remoteTasks = handle([], {
      providers: [{ id: "claude", label: "Claude (studio)" }, { id: "codex", label: "Codex" }],
      labels: [{ name: "bug", color: "blue" } as never, { name: "docs", color: "green" } as never],
      workspaces: [{ id: "w2", projectId: "p2" } as never],
    });
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: remoteTasks }]);
    expect(merged.providers).toEqual([{ id: "claude", label: "Claude" }, { id: "codex", label: "Codex" }]);
    expect(merged.labels).toEqual([{ name: "bug", color: "red" }, { name: "docs", color: "green" }]);
    // Two hosts carrying the same label under different casings dedupe by daemon key, keeping the first host's display name.
    const cased = mergeHosts([
      { host: OWN, tasks: handle([], { labels: [{ name: "Urgent", color: "#d88381" }] }) },
      { host: STUDIO, tasks: handle([], { labels: [{ name: "URGENT", color: "#7ba1d5" }] }) },
    ]);
    expect(cased.labels).toEqual([{ name: "Urgent", color: "#d88381" }]);
    expect(merged.workspaces.map((workspace) => workspace.id)).toEqual(["w1", "w2"]);
    // Another host's workspace is marked: its project path is that machine's.
    expect(merged.workspaces.map((workspace) => workspace.foreign === true)).toEqual([false, true]);
    // A project's icon is asked of the hosts that have it.
    merged.requestProjectIcon("p2");
    expect(remoteTasks.requestProjectIcon).toHaveBeenCalledWith("p2");
    expect(ownTasks.requestProjectIcon).not.toHaveBeenCalled();
  });

  it("colours another host's project by that host, as Paseo does there", () => {
    const base = sampleCards(NOW)[0]!;
    const place = (projectKey: string | null) => ({ ...base.location, projectId: "p1", projectKey });
    const own = { ...base, id: "a", location: place(null) };
    const bare = { ...base, id: "b", location: place(null) };
    const keyed = { ...base, id: "c", location: place("remote:example.com/acme") };
    const merged = mergeHosts([
      { host: OWN, tasks: handle([own], { workspaces: [{ id: "w1", projectId: "p1", projectKey: null } as never] }) },
      { host: STUDIO, tasks: handle([bare, keyed], { workspaces: [{ id: "w2", projectId: "p2", projectKey: null } as never, { id: "w3", projectId: "p3", projectKey: "k3" } as never] }) },
    ]);
    // The board passes its own host id; a card or filter row without a key would take this machine's colour.
    const colourKey = (location: ProjectIconLocation) => projectViewKey(location, OWN.id);
    expect(colourKey(merged.byId.get("a")!.location)).toBe(JSON.stringify(["own", "p1"]));
    expect(colourKey(merged.byId.get("b")!.location)).toBe(JSON.stringify(["studio", "p1"]));
    expect(colourKey(merged.byId.get("c")!.location)).toBe("remote:example.com/acme");
    expect(merged.workspaces.map((workspace) => colourKey({ projectId: workspace.projectId, projectKey: workspace.projectKey ?? null, projectName: workspace.projectName, projectIcon: null }))).toEqual([
      JSON.stringify(["own", "p1"]),
      JSON.stringify(["studio", "p2"]),
      "k3",
    ]);
  });

  it("asks a card's project icon of the card's own host, never of the board's own for another host's project", () => {
    // Neither host lists the project among its workspaces (Studio's workspace is archived): only the card names its host.
    const ownTasks = handle([]);
    const remoteTasks = handle([]);
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: remoteTasks }]);
    merged.requestProjectIcon("studio-project", { host: STUDIO });
    expect(remoteTasks.requestProjectIcon).toHaveBeenCalledWith("studio-project");
    expect(ownTasks.requestProjectIcon).not.toHaveBeenCalled();
    merged.requestProjectIcon("own-project", { host: OWN });
    expect(ownTasks.requestProjectIcon).toHaveBeenCalledWith("own-project");
    // A filter menu's project no host lists is asked of none.
    merged.requestProjectIcon("nobody");
    expect(ownTasks.requestProjectIcon).not.toHaveBeenCalledWith("nobody");
    expect(remoteTasks.requestProjectIcon).not.toHaveBeenCalledWith("nobody");
  });

  it("sends each call to the host it concerns", async () => {
    const { own, remote } = twoHosts();
    const ownTasks = handle(own);
    const remoteTasks = handle([...remote, { ...remote[0]!, id: "studio-child", parent: { id: "studio-gone" } as never }], { refresh: vi.fn(async () => "failed" as const) });
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: remoteTasks }]);
    // A parent is read on the host of the card that names it (`via`), never guessed from the board.
    merged.resolveParent(remote[0]!.id, STUDIO);
    expect(remoteTasks.resolveParent).toHaveBeenCalledWith(remote[0]!.id);
    merged.resolveParent("studio-gone", STUDIO);
    expect(remoteTasks.resolveParent).toHaveBeenCalledWith("studio-gone");
    merged.resolveParent("nowhere");
    expect(ownTasks.resolveParent).toHaveBeenCalledWith("nowhere");
    // Marks live on the board's own plugin server.
    merged.refreshReads();
    merged.refreshUnreads();
    expect(ownTasks.refreshReads).toHaveBeenCalledOnce();
    expect(remoteTasks.refreshReads).not.toHaveBeenCalled();
    expect(remoteTasks.refreshUnreads).not.toHaveBeenCalled();
    // One failed refresh fails the board's.
    await expect(merged.refresh()).resolves.toBe("failed");
    expect(ownTasks.refresh).toHaveBeenCalledOnce();
    merged.loadMoreDone();
    expect(ownTasks.loadMoreDone).toHaveBeenCalledOnce();
    expect(remoteTasks.loadMoreDone).toHaveBeenCalledOnce();
  });

  it("reads a parent on the host its card names, and nowhere while that host is off the board", () => {
    const { own, remote } = twoHosts();
    const ownTasks = handle(own);
    const remoteTasks = handle(remote);
    const MINI: TaskHost = { id: "mini", label: "Mini", local: false, online: true };
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: remoteTasks }]);
    // The card left the board (its host reconnecting): its parent is still asked of its host, not the board's own.
    merged.resolveParent("studio-gone", STUDIO);
    expect(remoteTasks.resolveParent).toHaveBeenCalledWith("studio-gone");
    expect(ownTasks.resolveParent).not.toHaveBeenCalled();
    merged.resolveParent("own-gone", OWN);
    expect(ownTasks.resolveParent).toHaveBeenCalledWith("own-gone");
    merged.resolveParent("mini-gone", MINI);
    expect(ownTasks.resolveParent).not.toHaveBeenCalledWith("mini-gone");
    expect(remoteTasks.resolveParent).not.toHaveBeenCalledWith("mini-gone");
    // No host named: the board's own, never guessed from the board.
    merged.resolveParent("own-off-board");
    expect(ownTasks.resolveParent).toHaveBeenCalledWith("own-off-board");
    expect(remoteTasks.resolveParent).not.toHaveBeenCalledWith("own-off-board");
    // An id another host's task shows under hides this host's copy: nothing reads it, on either host.
    merged.resolveParent(remote[0]!.id);
    expect(ownTasks.resolveParent).not.toHaveBeenCalledWith(remote[0]!.id);
    expect(remoteTasks.resolveParent).not.toHaveBeenCalledWith(remote[0]!.id);
    // A task this host draws under the id hides Studio's copy: a Studio card naming that id as parent reads nothing.
    merged.resolveParent(own[0]!.id, STUDIO);
    expect(remoteTasks.resolveParent).not.toHaveBeenCalledWith(own[0]!.id);
    expect(ownTasks.resolveParent).not.toHaveBeenCalledWith(own[0]!.id);
  });

  it("reads no parent on one host's board for a card of another host", async () => {
    const own = createFakePaseo({ agents: [] });
    const ref = vi.spyOn(own.paseo.agents, "ref");
    let tasks!: TasksHandle;
    function Probe() {
      tasks = useTasks(own.paseo, { doneWindow: "24h", includeDone: true });
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    try {
      ref.mockClear();
      tasks.resolveParent("parent-x", STUDIO);
      expect(ref).not.toHaveBeenCalledWith("parent-x");
      tasks.resolveParent("parent-y", OWN);
      expect(ref).toHaveBeenCalledWith("parent-y");
    } finally {
      await act(() => renderer.unmount());
    }
  });

  it("finds the owner by the board first, then by a card naming the agent as its parent", () => {
    const { own, remote } = twoHosts();
    const parts: HostPart[] = [
      { host: OWN, tasks: handle(own) },
      { host: STUDIO, tasks: handle([{ ...remote[0]!, parent: { id: "studio-parent" } as never }]) },
    ];
    expect(ownerOf(parts, own[0]!.id)?.host).toBe(OWN);
    expect(ownerOf(parts, "studio-parent")?.host).toBe(STUDIO);
    expect(ownerOf(parts, "nowhere")).toBeUndefined();
  });
});

describe("mergeHosts, shared ids and offline hosts", () => {
  it("draws an id two hosts share once, from the host every call for it goes to", () => {
    const card = sampleCards(NOW).find((candidate) => candidate.lane === "running")!;
    const ownTasks = handle([card]);
    const remoteTasks = handle([{ ...card, title: "Studio copy" }]);
    const parts: HostPart[] = [{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: remoteTasks }];
    const merged = mergeHosts(parts);
    expect(merged.lanes.running.cards.filter((shown) => shown.id === card.id)).toHaveLength(1);
    expect(merged.byId.get(card.id)!.host).toBe(OWN);
    expect(merged.byId.get(card.id)!.title).toBe(card.title);
    expect(ownerOf(parts, card.id)!.host).toBe(OWN);
    expect(merged.counts.running).toBe(1);
    merged.resolveParent(card.id);
    expect(ownTasks.resolveParent).toHaveBeenCalledWith(card.id);
    expect(remoteTasks.resolveParent).not.toHaveBeenCalled();
  });

  it("has one task per id: another host's copy under a shared id is not on the board", () => {
    const card = sampleCards(NOW).find((candidate) => candidate.lane === "running")!;
    const other = sampleCards(NOW).find((candidate) => candidate.id !== card.id)!;
    const merged = mergeHosts([{ host: OWN, tasks: handle([card]) }, { host: STUDIO, tasks: handle([{ ...card, title: "Studio copy" }, other]) }]);
    expect(merged.cardOn!(card.id, null)).toBe(merged.byId.get(card.id));
    expect(merged.cardOn!(card.id, null)!.host).toBe(OWN);
    // The Studio copy is neither drawn nor found: nothing can select or act on it.
    expect(merged.cardOn!(card.id, "studio")).toBeUndefined();
    const studio = merged.cardOn!(other.id, "studio")!;
    expect(studio.host).toBe(STUDIO);
    expect(merged.cardOn!(other.id, "studio")).toBe(studio);
    expect(merged.cardOn!(other.id, null)).toBeUndefined();
    expect(merged.cardOn!(card.id, "mini")).toBeUndefined();
    expect(merged.cardOn!("missing", null)).toBeUndefined();
    // A board on its own host has no `cardOn`: its `byId` is its own host's.
    expect(cardOnHost({ byId: new Map([[card.id, card]]) }, card.id, null)).toBe(card);
    expect(cardOnHost({ byId: new Map([[card.id, card]]) }, card.id, "studio")).toBeUndefined();
  });

  it("offers one workspace option for a workspace id two hosts share", () => {
    const shared = { id: "w1", projectId: "p1" } as never;
    const merged = mergeHosts([{ host: OWN, tasks: handle([], { workspaces: [shared] }) }, { host: STUDIO, tasks: handle([], { workspaces: [{ id: "w1", projectId: "p1" } as never] }) }]);
    expect(merged.workspaces).toEqual([shared]);
  });

  it("neither reports nor refreshes an offline host, whose cards stay", async () => {
    const { own, remote } = twoHosts();
    const offline = { ...STUDIO, online: false };
    const remoteTasks = handle(remote, { error: "Paseo host is disconnected: studio", refresh: vi.fn(async () => "failed" as const) });
    const merged = mergeHosts([{ host: OWN, tasks: handle(own) }, { host: offline, tasks: remoteTasks }]);
    expect(merged.error).toBeNull();
    expect(merged.byId.get(remote[0]!.id)!.host).toBe(offline);
    await expect(merged.refresh()).resolves.toBe("done");
    expect(remoteTasks.refresh).not.toHaveBeenCalled();
  });
});

describe("remoteApi", () => {
  const offline = new Error("Paseo host is disconnected: studio");
  const gone = () => { throw offline; };

  it("hands out a handle with nothing to say when the host is gone before the handle is made", async () => {
    const raw = { agents: { ref: gone } } as unknown as PaseoApi;
    const ref = remoteApi(raw).agents.ref("studio-1");
    expect(ref.id).toBe("studio-1");
    expect(ref.current()).toBeNull();
    expect(ref.status).toBeNull();
    expect(ref.archivedAt).toBeNull();
    // A timeline subscription keeps its type: an unsubscribe with a `ready` that rejects.
    const subscription = ref.timeline.subscribe(() => {});
    expect(typeof subscription).toBe("function");
    expect(() => subscription()).not.toThrow();
    await expect(subscription.ready).rejects.toBe(offline);
    const onError = vi.fn();
    expect(typeof ref.backgroundWork.subscribe(() => {}, { onError })).toBe("function");
    expect(onError).toHaveBeenCalledWith(offline);
    await expect(ref.archive()).rejects.toBe(offline);
    await expect(ref.timeline.refetch()).rejects.toBe(offline);
    expect(typeof ref.subscribe(() => {})).toBe("function");
  });

  it("answers the same way when a live handle's host drops, and reads its snapshot through", async () => {
    let down = false;
    const call = <T>(value: T) => () => { if (down) throw offline; return value; };
    const live = {
      id: "studio-1",
      status: "running",
      timeline: { append: call(Promise.resolve({ seq: 1, epoch: "e" })), refetch: call(Promise.resolve({})), subscribe: call(Object.assign(() => {}, { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} })) },
      backgroundWork: { stop: call(Promise.resolve()), list: call(Promise.resolve([])), subscribe: call(() => {}) },
      current: call({ id: "studio-1" }),
      archive: call(Promise.resolve({ archivedAt: "now" })),
      subscribe: call(() => {}),
    };
    const raw = { agents: { ref: () => live } } as unknown as PaseoApi;
    const ref = remoteApi(raw).agents.ref("studio-1");
    expect(ref.status).toBe("running");
    expect(ref.current()).toEqual({ id: "studio-1" });
    await expect(ref.timeline.subscribe(() => {}).ready).resolves.toBeUndefined();
    down = true;
    expect(ref.current()).toBeNull();
    await expect(ref.timeline.subscribe(() => {}).ready).rejects.toBe(offline);
    await expect(ref.archive()).rejects.toBe(offline);
    expect(typeof ref.subscribe(() => {})).toBe("function");
  });

  it("passes what a request returns on untouched, and turns a request's synchronous throw into a rejection", async () => {
    const snapshot = { entries: [], pageInfo: { hasMore: false }, subscription: { close() {} } };
    const raw = {
      agents: { list: async () => snapshot },
      projects: { list: gone, subscribe: gone },
      providers: { snapshot: gone, subscribe: gone },
      workspaces: { list: async () => snapshot },
    } as unknown as PaseoApi;
    const api = remoteApi(raw);
    // The store compares a list's snapshot with the one its subscription replays: the same object.
    expect(await api.agents.list({})).toBe(snapshot);
    expect(await api.workspaces.list({})).toBe(snapshot);
    await expect(api.projects.list()).rejects.toBe(offline);
    await expect(api.providers.snapshot()).rejects.toBe(offline);
    expect(typeof api.projects.subscribe(() => {})).toBe("function");
    expect(typeof api.providers.subscribe(() => {})).toBe("function");
    // One facade per API, with stable members, so a store keyed on it stays one store.
    expect(remoteApi(raw)).toBe(api);
    expect(api.agents).toBe(api.agents);
    expect(api.agents.list).toBe(api.agents.list);
  });
});

describe("the history search on the all-hosts board", () => {
  const MINI: TaskHost = { id: "mini", label: "Mini", local: false, online: true };
  /** A host's store that has older done tasks to read, with its search calls recorded in `log`. */
  function searchable(name: string, log: string[], cards: TaskCard[] = [], patch: Partial<TasksHandle> = {}): TasksHandle {
    const tasks = handle(cards, {
      beginHistorySearch: vi.fn(() => { log.push(`begin ${name}`); }),
      endHistorySearch: vi.fn(() => { log.push(`end ${name}`); }),
      loadMoreSearch: vi.fn(() => { log.push(`page ${name}`); }),
      ...patch,
    });
    tasks.lanes.done = { ...tasks.lanes.done, hasMore: true };
    return tasks;
  }
  // The board as it renders: a new merged handle (and calls) each time, as when the host filter replaces the routing.
  function Probe(props: { parts: HostPart[]; query: string }) {
    useSearchHistory(mergeHosts(props.parts), props.query, true);
    return null;
  }
  const lastAlive = (tasks: TasksHandle) => vi.mocked(tasks.loadMoreSearch!).mock.calls.at(-1)![0];

  it("holds the search on each shown host's store, and a host left out ends its hold and drops the page it reads", async () => {
    const log: string[] = [];
    const ownTasks = searchable("own", log, twoHosts().own);
    const studio = searchable("studio", log, twoHosts().remote);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { parts: [{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: studio }], query: "needle" })); });
    expect(log).toEqual(["begin own", "begin studio", "page own", "page studio"]);
    const studioPage = lastAlive(studio);
    const ownPage = lastAlive(ownTasks);
    // Only the own host now: Studio's hold ends, and its page still on the way lands nothing, nor its error.
    log.length = 0;
    await act(async () => { renderer.update(React.createElement(Probe, { parts: [{ host: OWN, tasks: ownTasks }], query: "needle" })); });
    // (The own store is asked again: it reads one page at a time, and ignores the ask while it reads.)
    expect(log.filter((entry) => entry.endsWith("studio"))).toEqual(["end studio"]);
    expect(studioPage()).toBe(false);
    expect(ownPage()).toBe(true);
    // Only Studio: the own host leaves the same way, and Studio joins afresh before it pages.
    log.length = 0;
    await act(async () => { renderer.update(React.createElement(Probe, { parts: [{ host: OWN, tasks: ownTasks, hidden: true }, { host: STUDIO, tasks: studio }], query: "needle" })); });
    expect([...log].sort()).toEqual(["begin studio", "end own", "page studio"]);
    expect(log.indexOf("begin studio")).toBeLessThan(log.indexOf("page studio"));
    expect(ownPage()).toBe(false);
    expect(studioPage()).toBe(false);
    expect(lastAlive(studio)()).toBe(true);
    // The query cleared, then the board gone: every hold ends once.
    log.length = 0;
    await act(async () => { renderer.update(React.createElement(Probe, { parts: [{ host: OWN, tasks: ownTasks, hidden: true }, { host: STUDIO, tasks: studio }], query: "" })); });
    expect(log).toEqual(["end studio"]);
    expect(lastAlive(studio)()).toBe(false);
    act(() => renderer.unmount());
    expect(log).toEqual(["end studio"]);
  });

  it("lands nothing of a page a host asked before it went offline, so the search goes on once it is back", async () => {
    const log: string[] = [];
    const studio = searchable("studio", log, twoHosts().remote);
    const parts = (online: boolean): HostPart[] => [{ host: OWN, tasks: handle([]), hidden: true }, { host: { ...STUDIO, online }, tasks: studio }];
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { parts: parts(true), query: "needle" })); });
    const asked = lastAlive(studio);
    expect(asked()).toBe(true);
    await act(async () => { renderer.update(React.createElement(Probe, { parts: parts(false), query: "needle" })); });
    expect(asked()).toBe(false);
    // Back on the same store: still holding the search, it pages again, and that page lands.
    await act(async () => { renderer.update(React.createElement(Probe, { parts: parts(true), query: "needle" })); });
    expect(asked()).toBe(false);
    expect(studio.loadMoreSearch).toHaveBeenCalledTimes(2);
    expect(lastAlive(studio)()).toBe(true);
    expect(log.filter((entry) => entry.startsWith("begin") || entry.startsWith("end"))).toEqual(["begin studio"]);
    act(() => renderer.unmount());
  });

  it("voids a page asked before its host went offline as the screen shows it offline, before a failure could land", async () => {
    const log: string[] = [];
    const studio = searchable("studio", log, twoHosts().remote);
    const parts = (online: boolean): HostPart[] => [{ host: OWN, tasks: handle([]), hidden: true }, { host: { ...STUDIO, online }, tasks: studio }];
    const seen: boolean[] = [];
    // Its layout effect runs in the commit, after the search's: what a page failing right then would find.
    function Witness(props: { online: boolean }) {
      React.useLayoutEffect(() => {
        const calls = vi.mocked(studio.loadMoreSearch!).mock.calls;
        if (!props.online && calls.length) seen.push(calls[0]![0]());
      }, [props.online]);
      return null;
    }
    const tree = (online: boolean) => React.createElement(React.Fragment, null, React.createElement(Probe, { parts: parts(online), query: "needle" }), React.createElement(Witness, { online }));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(true)); });
    await act(async () => { renderer.update(tree(false)); });
    expect(seen).toEqual([false]);
    act(() => renderer.unmount());
  });

  it("clears the history error of the search's hosts only, and says the board is settled once each host online has read", () => {
    const { own, remote } = twoHosts();
    const ownTasks = handle(own, { clearHistoryError: vi.fn() });
    const studio = handle(remote, { clearHistoryError: vi.fn() });
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks, hidden: true }, { host: STUDIO, tasks: studio }]);
    merged.clearHistoryError!();
    expect(studio.clearHistoryError).toHaveBeenCalledOnce();
    expect(ownTasks.clearHistoryError).not.toHaveBeenCalled();
    // The own host has read and has nothing; Studio has not read yet.
    const reading = mergeHosts([{ host: OWN, tasks: handle([]) }, { host: STUDIO, tasks: handle([], { ready: false }) }]);
    expect(reading.ready).toBe(true);
    expect(reading.settled).toBe(false);
    expect(mergeHosts([{ host: OWN, tasks: handle([]) }, { host: { ...STUDIO, online: false }, tasks: handle([], { ready: false }) }]).settled).toBe(true);
    // Studio has read its lists but not its first done page.
    const history = handle([]);
    history.lanes.done = { ...history.lanes.done, initialLoading: true, loading: true };
    const paging = mergeHosts([{ host: OWN, tasks: handle([]) }, { host: STUDIO, tasks: history }]);
    expect(paging.lanes.done.initialLoading).toBe(false);
    expect(paging.settled).toBe(false);
  });

  it.each([
    ["still reads its first", { ready: false }],
    ["failed its last page", { historyError: "page failed" }],
    ["reads its archived list again", { historyBlocked: true }],
  ] as const)("pages a host with more while another %s", async (_label, slowPatch) => {
    const log: string[] = [];
    const studio = searchable("studio", log, twoHosts().remote);
    const slow = searchable("mini", log, [], slowPatch);
    if ("ready" in slowPatch) slow.lanes.done = { ...slow.lanes.done, initialLoading: true, loading: true };
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { parts: [{ host: OWN, tasks: handle([]), hidden: true }, { host: STUDIO, tasks: studio }, { host: MINI, tasks: slow }], query: "needle" })); });
    expect(studio.loadMoreSearch).toHaveBeenCalledOnce();
    expect(slow.loadMoreSearch).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it("holds the search on an offline host without paging it, and pages it once it is back", async () => {
    const log: string[] = [];
    const ownTasks = searchable("own", log, twoHosts().own);
    const studio = searchable("studio", log, twoHosts().remote, { historyError: "Paseo host is disconnected: studio", historyBlocked: true });
    const offline = { ...STUDIO, online: false };
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks }, { host: offline, tasks: studio }]);
    // Its failed reads are not the board's.
    expect(merged.historyError).toBeNull();
    expect(merged.historyBlocked).toBe(false);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { parts: [{ host: OWN, tasks: ownTasks }, { host: offline, tasks: studio }], query: "needle" })); });
    expect(log).toEqual(["begin own", "begin studio", "page own"]);
    const back = { ...studio, historyError: null, historyBlocked: false } as TasksHandle;
    log.length = 0;
    await act(async () => { renderer.update(React.createElement(Probe, { parts: [{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: back }], query: "needle" })); });
    // Its hold carried over: it pages under the search it began with.
    expect(log.filter((entry) => entry.endsWith("studio"))).toEqual(["page studio"]);
    log.length = 0;
    act(() => renderer.unmount());
    expect(log).toEqual(["end own", "end studio"]);
  });
});

describe("routeAgentsApi", () => {
  it("sends an agent's handle to the host that runs it, and everything else to the board's own API", () => {
    const ownRef = vi.fn((id: string) => ({ host: "own", id }));
    const remoteRef = vi.fn((id: string) => ({ host: "studio", id }));
    const own = { agents: { ref: ownRef, list: vi.fn(() => "own list") }, workspaces: { name: "own workspaces" } } as unknown as PaseoApi;
    const remote = { agents: { ref: remoteRef } } as unknown as PaseoApi;
    const routed = routeAgentsApi(own, (id) => (id.startsWith("studio-") ? remote : undefined));
    expect(routed.agents.ref("studio-1")).toEqual({ host: "studio", id: "studio-1" });
    expect(routed.agents.ref({ id: "studio-2" } as never)).toEqual({ host: "studio", id: "studio-2" });
    expect(routed.agents.ref("local-1")).toEqual({ host: "own", id: "local-1" });
    expect((routed.agents as unknown as { list(): string }).list()).toBe("own list");
    expect(routed.workspaces).toBe(own.workspaces);
    expect(ownRef).toHaveBeenCalledOnce();
    expect(remoteRef).toHaveBeenCalledTimes(2);
    // Work beyond the agent's handle (listing its children to archive them) takes the owner's whole API.
    expect(ownerApi(routed, "studio-1")).toBe(remote);
    // The board's own API itself, not the router: a board that changes later cannot move the work.
    expect(ownerApi(routed, "local-1")).toBe(own);
    expect(ownerApi(own, "studio-1")).toBe(own);
  });
});

describe("useAllHostsBoard", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(1_000), updatedAt: recent(1_000), activeTurn: { turnId: "t", startedAt: recent(1_000) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });

  async function mount(on: boolean, access?: { status(): Promise<unknown> }, extra?: PaseoApi, linger?: (api: PaseoApi) => void) {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const remoteRef = vi.spyOn(remote.paseo.agents, "ref");
    if (access) Object.assign(remote.paseo, { access });
    const extraHost = { serverId: "extra", label: "Extra", status: "online" };
    const hosts = [
      { serverId: "own", label: "This Mac", status: "online" },
      { serverId: "studio", label: "Studio", status: "online" },
    ];
    if (extra) hosts.push(extraHost);
    let disconnected = false;
    setHostsApiForTests({
      useHosts: () => hosts,
      getPaseoClient: (serverId) => {
        if (serverId === "extra" && extra) return extra;
        if (disconnected || serverId !== "studio" || hosts[1]!.status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
        return remote.paseo;
      },
    });
    let current!: AllHostsBoard;
    function Probe(props: { on: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, props.on ? null : { own: true, remote: [] }, linger);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    const settle = async () => {
      for (let round = 0; round < 4; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          for (let index = 0; index < 32; index += 1) await Promise.resolve();
        });
      }
    };
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(Probe, { on }));
    });
    await settle();
    return {
      own,
      remote,
      remoteRef,
      get current() { return current; },
      settle,
      connection: hosts[1]!, extraHost,
      disconnect: () => { disconnected = true; },
      async secondBoard() {
        let second!: TestRenderer.ReactTestRenderer;
        await act(async () => { second = TestRenderer.create(React.createElement(Probe, { on })); });
        return () => act(() => second.unmount());
      },
      set: (next: boolean) => act(async () => renderer.update(React.createElement(Probe, { on: next }))),
      unmount: () => act(() => renderer.unmount()),
    };
  }

  it.each(["owner", "read"] as const)("follows the target host's write access on the %s board and after reconnect", async (role) => {
    setBoardAccess(role);
    let writable = role === "read";
    const status = vi.fn(async () => ({ currentAccount: { id: "test", permissions: writable ? ["workspace.read", "workspace.write"] : ["workspace.read"] } }));
    const mounted = await mount(true, { status });
    const remote = () => mounted.current.tasks.byId.get("studio-1")!.host;
    try {
      expect(canWriteBoard(remote())).toBe(writable);
      expect(canWriteBoard()).toBe(!writable);
      mounted.connection.status = "offline";
      await mounted.set(true);
      expect(remote()).toMatchObject({ online: false, writable: false });
      writable = !writable;
      mounted.connection.status = "online";
      await mounted.set(true);
      await mounted.settle();
      expect(status).toHaveBeenCalledTimes(2);
      expect(canWriteBoard(remote())).toBe(writable);
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
      setBoardAccess("owner");
    }
  });

  it("hides an unverified reconnect but keeps its last read-only view if the same connection drops mid-probe", async () => {
    const status = vi.fn(async () => ({ currentAccount: { id: "one", permissions: ["workspace.read"] } }));
    const mounted = await mount(true, { status }, undefined, (api) => holdTasks(api, "linger", 30_000));
    const card = () => mounted.current.tasks.byId.get("studio-1");
    try {
      mounted.connection.status = "offline";
      await mounted.set(true);
      expect(card()?.host).toMatchObject({ online: false, writable: false });
      status.mockReturnValueOnce(new Promise(() => {}));
      mounted.connection.status = "online";
      await mounted.set(true);
      expect(card()).toBeUndefined();
      mounted.connection.status = "offline";
      await mounted.set(true);
      expect(card()?.host).toMatchObject({ online: false, writable: false });
      status.mockResolvedValueOnce({ currentAccount: { id: "two", permissions: [] } });
      mounted.connection.status = "online";
      await mounted.set(true);
      await mounted.settle();
      mounted.connection.status = "offline";
      await mounted.set(true);
      expect(card()).toBeUndefined();
    } finally {
      await mounted.unmount();
      releaseTasksHolds();
      setHostsApiForTests(null);
    }
  });

  it.each(["DAEMON_CONNECTION_LOST", "DAEMON_REQUEST_TIMEOUT", "disconnected", "access_denied", "DAEMON_IDENTITY_MISMATCH"])(
    "keeps offline access only on an interrupted reconnect (%s)", async (code) => {
      const status = vi.fn(async () => ({ currentAccount: { id: "one", permissions: ["workspace.read"] } }));
      const mounted = await mount(true, { status }, undefined, (api) => holdTasks(api, "linger", 30_000));
      const card = () => mounted.current.tasks.byId.get("studio-1");
      try {
        mounted.connection.status = "offline";
        await mounted.set(true);
        const error = new Error("Paseo host is disconnected: studio");
        status.mockRejectedValueOnce(code === "disconnected" ? error : Object.assign(error, { code }));
        mounted.connection.status = "online";
        await mounted.set(true);
        await mounted.settle();
        expect(card()).toBeUndefined();
        mounted.connection.status = "offline";
        await mounted.set(true);
        if (code === "access_denied" || code === "DAEMON_IDENTITY_MISMATCH") expect(card()).toBeUndefined();
        else expect(card()?.host).toMatchObject({ online: false, writable: false });
      } finally {
        await mounted.unmount();
        releaseTasksHolds();
        setHostsApiForTests(null);
      }
    },
  );

  it.each(["access_denied", "DAEMON_IDENTITY_MISMATCH", "no read", "new account", "superseded"])(
    "applies an access result across a simultaneous disconnect (%s)", async (reason) => {
      const granted = { currentAccount: { id: "one", permissions: ["workspace.read"] } };
      const status = vi.fn(async () => granted);
      const mounted = await mount(true, { status }, undefined, (api) => holdTasks(api, "linger", 30_000));
      const card = () => mounted.current.tasks.byId.get("studio-1");
      try {
        mounted.connection.status = "offline";
        await mounted.set(true);
        let finish!: () => void;
        status.mockImplementationOnce(() => new Promise((resolve, reject) => {
          finish = () => {
            if (reason === "no read") resolve({ currentAccount: { id: "one", permissions: [] } });
            else if (reason === "new account") resolve({ currentAccount: { id: "two", permissions: ["workspace.read"] } });
            else reject(Object.assign(new Error(reason), { code: reason === "superseded" ? "access_denied" : reason }));
          };
        }));
        mounted.connection.status = "online";
        await mounted.set(true);
        expect(card()).toBeUndefined();
        if (reason === "DAEMON_IDENTITY_MISMATCH") mounted.disconnect();
        else {
          mounted.connection.status = "offline";
          await mounted.set(true);
          await mounted.settle();
          expect(card()?.host?.online).toBe(false);
        }
        if (reason === "superseded") {
          mounted.connection.status = "online";
          await mounted.set(true);
          await mounted.settle();
          mounted.connection.status = "offline";
          await mounted.set(true);
        }
        await act(async () => finish());
        await mounted.settle();
        if (reason === "superseded") expect(card()?.host?.online).toBe(false);
        else {
          expect(card()).toBeUndefined();
          expect(mounted.remote.openSubscriptions()).toBe(0);
        }
      } finally {
        await mounted.unmount();
        releaseTasksHolds();
        setHostsApiForTests(null);
      }
    },
  );

  it("uses only the offline view when borrowing fails before the host status changes", async () => {
    const status = vi.fn(async () => ({ currentAccount: { id: "one", permissions: ["workspace.read", "workspace.write"] } }));
    const mounted = await mount(true, { status });
    try {
      mounted.disconnect();
      await mounted.set(true);
      expect(mounted.current.tasks.byId.get("studio-1")?.host).toMatchObject({ online: false, writable: false });
      expect(status).toHaveBeenCalledOnce();
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
    }
  });

  it("retains a remote card and its access watch while another host disconnects", async () => {
    const status = vi.fn(async () => ({ currentAccount: { id: "test", permissions: ["workspace.read"] } }));
    const extra = createFakePaseo({ agents: [agent("extra-1")], workspaces: [space()] });
    Object.assign(extra.paseo, { access: { status: async () => ({ currentAccount: { id: "other", permissions: ["workspace.read"] } }) } });
    const mounted = await mount(true, { status }, extra.paseo);
    try {
      const first = mounted.current.tasks.byId.get("studio-1");
      expect(first).toBeDefined();
      mounted.extraHost.status = "offline";
      await mounted.set(true);
      await mounted.settle();
      expect(status).toHaveBeenCalledOnce();
      expect(mounted.current.tasks.byId.get("studio-1")).toBe(first);
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
    }
  });

  it("releases lingering remote subscriptions with the last account observer", async () => {
    const status = async () => ({ currentAccount: { id: "test", permissions: ["workspace.read"] } });
    const mounted = await mount(true, { status }, undefined, (api) => holdTasks(api, "linger", 30_000));
    try {
      expect(mounted.remote.openSubscriptions()).toBeGreaterThan(0);
      await mounted.unmount();
      expect(mounted.remote.openSubscriptions()).toBe(0);
    } finally {
      releaseTasksHolds();
      setHostsApiForTests(null);
    }
  });

  it("shares one permission watch and stops after the last board unmounts", async () => {
    const status = vi.fn(async () => ({ currentAccount: { id: "test", permissions: ["workspace.read"] } }));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const mounted = await mount(true, { status });
    const release = await mounted.secondBoard();
    const initial = status.mock.calls.length;
    await release();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    await mounted.unmount();
    await vi.advanceTimersByTimeAsync(15_000);
    setHostsApiForTests(null);
    vi.useRealTimers();
    expect(initial).toBe(1);
    expect(status).toHaveBeenCalledTimes(2);
  });

  it("checks the same borrowed connection again while it stays online", async () => {
    const status = vi.fn(async () => ({ currentAccount: { id: "test", permissions: ["workspace.read"] } }));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const mounted = await mount(true, { status });
    try {
      const remote = () => mounted.current.tasks.byId.get("studio-1")!.host;
      expect(canWriteBoard(remote())).toBe(false);
      status.mockResolvedValue({ currentAccount: { id: "test", permissions: ["workspace.read", "workspace.write"] } });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(canWriteBoard(remote())).toBe(true);
      status.mockResolvedValue({ currentAccount: { id: "test", permissions: ["workspace.read"] } });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(canWriteBoard(remote())).toBe(false);
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
      vi.useRealTimers();
    }
  });

  it("removes a remote from the board on read revocation and reloads on a new grant", async () => {
    const status = vi.fn(async () => ({ currentAccount: { id: "test", permissions: ["workspace.read"] } }));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const mounted = await mount(true, { status }, undefined, (api) => holdTasks(api, "linger", 30_000));
    try {
      const visible = () => mounted.current.tasks.byId.has("studio-1");
      expect(visible()).toBe(true);
      status.mockResolvedValue({ currentAccount: { id: "test", permissions: ["daemon.read"] } });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      await mounted.settle();
      expect(visible()).toBe(false);
      expect(mounted.remote.openSubscriptions()).toBe(0);
      mounted.connection.status = "offline";
      await mounted.set(true);
      expect(visible()).toBe(false);
      mounted.connection.status = "online";
      await mounted.set(true);
      status.mockResolvedValue({ currentAccount: { id: "test", permissions: ["workspace.read"] } });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      await mounted.settle();
      expect(visible()).toBe(true);
    } finally {
      await mounted.unmount();
      releaseTasksHolds();
      setHostsApiForTests(null);
      vi.useRealTimers();
    }
  });

  it.each(["unsupported_capability", "access_denied"])("only treats explicit legacy status as pre-account access (%s)", async (code) => {
    const mounted = await mount(true, { status: async () => { throw Object.assign(new Error(code), { code }); } });
    try {
      const card = mounted.current.tasks.byId.get("studio-1");
      if (code === "access_denied") expect(card).toBeUndefined();
      else expect(canWriteBoard(card!.host)).toBe(true);
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
    }
  });

  it("leaves the board's own handle and API alone while off", async () => {
    const mounted = await mount(false);
    try {
      expect(mounted.current.merged).toBe(false);
      expect(mounted.current.paseo).toBe(mounted.own.paseo);
      expect([...mounted.current.tasks.byId.keys()]).toEqual(["own-1"]);
      expect(mounted.current.tasks.byId.get("own-1")!.host).toBeUndefined();
      expect(mounted.current.hosts.map((host) => host.serverId)).toEqual(["studio"]);
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
    }
  });

  it("reads every host's daemon on, and keeps this plugin's server calls to the own host's agents", async () => {
    const lastTurns = vi.fn(async () => []);
    setLastTurnLoader(lastTurns);
    const mounted = await mount(true);
    try {
      expect(mounted.current.merged).toBe(true);
      const ids = mounted.current.tasks.lanes.running.cards.map((card) => card.id).sort();
      expect(ids).toEqual(["own-1", "studio-1"]);
      const studio = mounted.current.tasks.byId.get("studio-1")!;
      expect(studio.host).toMatchObject({ id: "studio", label: "Studio", local: false, online: true });
      expect(studio).toMatchObject({ stoppable: false, readable: false });
      expect(mounted.current.tasks.byId.get("own-1")!.host).toMatchObject({ id: "own", local: true });
      // The server-side reads only ever name the own host's agents.
      const asked = lastTurns.mock.calls.flatMap((call) => (call as unknown as [string[]])[0]);
      expect(asked).not.toContain("studio-1");
      // An action on a card reaches the host that runs it.
      const remoteRef = mounted.remoteRef.mockClear();
      const ownRef = vi.spyOn(mounted.own.paseo.agents, "ref");
      mounted.current.paseo.agents.ref("studio-1");
      mounted.current.paseo.agents.ref("own-1");
      expect(remoteRef).toHaveBeenCalledWith("studio-1");
      expect(ownRef).toHaveBeenCalledWith("own-1");
      expect(ownRef).not.toHaveBeenCalledWith("studio-1");
      // Archiving a remote task with its children lists them on its own host.
      expect(ownerApi(mounted.current.paseo, "studio-1")).toBe(remoteApi(mounted.remote.paseo));
      expect(ownerApi(mounted.current.paseo, "own-1")).toBe(mounted.own.paseo);
      // Off again: the own board, untouched.
      await mounted.set(false);
      await mounted.settle();
      expect(mounted.current.merged).toBe(false);
      expect([...mounted.current.tasks.byId.keys()]).toEqual(["own-1"]);
    } finally {
      await mounted.unmount();
      setHostsApiForTests(null);
      setLastTurnLoader(null);
    }
  });
});

describe("useAllHostsBoard with the host filter", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(1_000), updatedAt: recent(1_000), activeTurn: { turnId: "t", startedAt: recent(1_000) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });

  it("shows only the hosts it picks, and keeps the others read for their counts", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const studio = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const laptop = createFakePaseo({ agents: [agent("laptop-1")], workspaces: [space()] });
    const borrowed: string[] = [];
    setRegistryReaderForTests(() => JSON.stringify([{ serverId: "studio", label: "Studio", appearance: { color: "emerald", icon: "laptop", badgeDisplay: "icon" } }]));
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status: "online" },
        { serverId: "laptop", label: "Laptop", status: "online" },
      ],
      getPaseoClient: (serverId) => {
        borrowed.push(serverId);
        return serverId === "studio" ? studio.paseo : laptop.paseo;
      },
    });
    let current!: AllHostsBoard;
    function Probe(props: { picked: readonly string[] | null; own?: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, props.picked ? { own: props.own ?? true, remote: props.picked } : null);
      return null;
    }
    const settle = async () => {
      for (let round = 0; round < 4; round += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          for (let index = 0; index < 32; index += 1) await Promise.resolve();
        });
      }
    };
    const ids = () => [...current.tasks.byId.keys()].sort();
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(Probe, { picked: ["studio"] }));
      });
      await settle();
      expect(ids()).toEqual(["own-1", "studio-1"]);
      // The host left out is still read, off the board, so its count is real.
      expect(borrowed).toContain("laptop");
      expect(current.offBoard.map((host) => host.id)).toEqual(["laptop"]);
      expect([...current.offBoard[0]!.tasks.byId.keys()]).toEqual(["laptop-1"]);
      await act(async () => renderer.update(React.createElement(Probe, { picked: null })));
      await settle();
      expect(ids()).toEqual(["laptop-1", "own-1", "studio-1"]);
      expect(current.offBoard).toEqual([]);
      // Each host's cards carry its badge as Paseo stores it, and the defaults without one.
      expect(current.tasks.byId.get("studio-1")!.host!.badge).toEqual({ color: "emerald", glyph: "Laptop", display: "icon" });
      expect(current.tasks.byId.get("own-1")!.host!.badge).toEqual({ color: "none", glyph: "Server", display: "name" });
      // The other host alone: none of the own host's cards.
      await act(async () => renderer.update(React.createElement(Probe, { picked: ["studio"], own: false })));
      await settle();
      expect(ids()).toEqual(["studio-1"]);
      expect(current.offBoard.map((host) => host.id).sort()).toEqual(["laptop", "own"]);
      // Only the board's own host picked: its own handle, untouched.
      await act(async () => renderer.update(React.createElement(Probe, { picked: [] })));
      await settle();
      expect(current.merged).toBe(false);
      expect(ids()).toEqual(["own-1"]);
      expect(current.offBoard.map((host) => host.id).sort()).toEqual(["laptop", "studio"]);
    } finally {
      await act(async () => renderer?.unmount());
      setHostsApiForTests(null);
      resetHostBadgesForTests();
    }
  });
});

describe("useAllHostsBoard over time", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string, ageMs = 1_000) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(ageMs), updatedAt: recent(ageMs), activeTurn: { turnId: "t", startedAt: recent(ageMs) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let index = 0; index < 32; index += 1) await Promise.resolve();
      });
    }
  };

  it("keeps the merged calls and the routed API across snapshots and renames, and a host's cards while it is offline", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let studio: ConfiguredHost = {
      serverId: "studio",
      label: "Studio",
      status: "online",
      activeConnection: { type: "directTcp", address: "studio.example.com:6767" },
    };
    // As Paseo's borrowed client does: every call throws once the host is offline (the SDK's `ref` reads the server id).
    const ref = remote.paseo.agents.ref.bind(remote.paseo.agents);
    const remoteRef = vi.spyOn(remote.paseo.agents, "ref").mockImplementation((agent) => {
      if (studio.status !== "online") throw new Error("Paseo host is disconnected: studio");
      return ref(agent);
    });
    const getPaseoClient = vi.fn((serverId: string) => {
      if (serverId !== "studio" || studio.status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
      return remote.paseo;
    });
    setHostsApiForTests({ useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, studio], getPaseoClient });
    let current!: AllHostsBoard;
    function Probe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      const first = current;
      expect(first.merged).toBe(true);
      // A new snapshot from the other host: new lanes, the same calls and API.
      await act(async () => { remote.upsertAgent(agent("studio-2", 500)); });
      await settle();
      expect(current.tasks).not.toBe(first.tasks);
      expect(current.tasks.byId.has("studio-2")).toBe(true);
      for (const key of ["beginHistorySearch", "endHistorySearch", "clearHistoryError", "loadMoreSearch", "refresh", "resolveParent"] as const) {
        expect(current.tasks[key]).toBe(first.tasks[key]);
      }
      expect(current.paseo).toBe(first.paseo);
      expect(current.tasks.byId.get("studio-1")!.host!.activeConnection).toEqual({
        type: "directTcp", address: "studio.example.com:6767",
      });
      studio = { ...studio, activeConnection: { type: "relay", address: "relay.example.com:443" } };
      await act(async () => { renderer.update(React.createElement(Probe)); });
      expect(current.tasks.byId.get("studio-1")!.host!.activeConnection).toEqual({
        type: "relay", address: "relay.example.com:443",
      });
      expect(current.paseo).toBe(first.paseo);
      // Renamed: the pill changes, the routed API does not.
      studio = { ...studio, label: "Studio M4" };
      await act(async () => { renderer.update(React.createElement(Probe)); });
      expect(current.tasks.byId.get("studio-1")!.host!.label).toBe("Studio M4");
      expect(current.paseo).toBe(first.paseo);
      expect(current.tasks.beginHistorySearch).toBe(first.tasks.beginHistorySearch);
      // Offline: its cards stay, marked offline, and nothing on the board throws.
      studio = { ...studio, status: "offline" };
      await act(async () => { renderer.update(React.createElement(Probe)); });
      await settle();
      const card = current.tasks.byId.get("studio-1")!;
      expect(card.host).toMatchObject({ id: "studio", online: false });
      expect(card.host?.activeConnection).toBeUndefined();
      expect(current.tasks.error).toBeNull();
      const handle = current.paseo.agents.ref("studio-1");
      expect(handle.current()).toBeNull();
      const subscription = handle.timeline.subscribe(() => {});
      await expect(subscription.ready).rejects.toThrow("disconnected");
      expect(remoteRef).toHaveBeenCalledWith("studio-1");
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("keeps a read under way on the host it started on when the pick moves, and redraws nothing for a host off the board", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const studio = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let studioNow = studio;
    const laptop = createFakePaseo({ agents: [agent("laptop-1")], workspaces: [space()] });
    const studioRef = vi.spyOn(studio.paseo.agents, "ref");
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status: "online" },
        { serverId: "laptop", label: "Laptop", status: "online" },
      ],
      getPaseoClient: (serverId) => (serverId === "studio" ? studioNow.paseo : laptop.paseo),
    });
    let current!: AllHostsBoard;
    function Probe(props: { picked: readonly string[] }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, { own: true, remote: props.picked });
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { picked: ["studio"] })); });
    await settle();
    try {
      const first = current;
      expect([...first.tasks.byId.keys()].sort()).toEqual(["own-1", "studio-1"]);
      // The pick moves from Studio to Laptop: a read begun on the board before still reads Studio.
      await act(async () => { renderer.update(React.createElement(Probe, { picked: ["laptop"] })); });
      await settle();
      expect([...current.tasks.byId.keys()].sort()).toEqual(["laptop-1", "own-1"]);
      expect(current.paseo).not.toBe(first.paseo);
      studioRef.mockClear();
      const ownRef = vi.spyOn(own.paseo.agents, "ref");
      first.paseo.agents.ref("studio-1");
      expect(studioRef).toHaveBeenCalledWith("studio-1");
      expect(ownRef).not.toHaveBeenCalledWith("studio-1");
      // Studio, now off the board, changes and then gets a new connection: the board's handle, calls and API stay.
      const before = current;
      await act(async () => { studio.upsertAgent(agent("studio-2", 500)); });
      await settle();
      expect(current.tasks).toBe(before.tasks);
      expect([...current.offBoard.find((host) => host.id === "studio")!.tasks.byId.keys()].sort()).toEqual(["studio-1", "studio-2"]);
      studioNow = createFakePaseo({ agents: [agent("studio-3")], workspaces: [space()] });
      await act(async () => { renderer.update(React.createElement(Probe, { picked: ["laptop"] })); });
      await settle();
      expect(current.paseo).toBe(before.paseo);
      for (const key of ["beginHistorySearch", "endHistorySearch", "clearHistoryError", "loadMoreSearch", "refresh", "resolveParent"] as const) {
        expect(current.tasks[key]).toBe(before.tasks[key]);
      }
      expect([...current.offBoard.find((host) => host.id === "studio")!.tasks.byId.keys()]).toEqual(["studio-3"]);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("keeps a read under way on the host it started on when the own host joins the board", async () => {
    const own = createFakePaseo({ agents: [agent("shared")], workspaces: [space()] });
    const studio = createFakePaseo({ agents: [agent("shared")], workspaces: [space()] });
    const studioRef = vi.spyOn(studio.paseo.agents, "ref");
    setHostsApiForTests({ useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status: "online" }], getPaseoClient: () => studio.paseo });
    let current!: AllHostsBoard;
    function Probe(props: { own: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, { own: props.own, remote: ["studio"] });
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { own: false })); });
    await settle();
    try {
      const first = current;
      expect(first.tasks.byId.get("shared")!.host!.id).toBe("studio");
      await act(async () => { renderer.update(React.createElement(Probe, { own: true })); });
      await settle();
      expect(current.tasks.byId.get("shared")!.host!.id).toBe("own");
      studioRef.mockClear();
      const ownRef = vi.spyOn(own.paseo.agents, "ref");
      first.paseo.agents.ref("shared");
      expect(studioRef).toHaveBeenCalledWith("shared");
      expect(ownRef).not.toHaveBeenCalled();
      current.paseo.agents.ref("shared");
      expect(ownRef).toHaveBeenCalledWith("shared");
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("keeps the board's routing and calls through a pick React dropped, and through a host off the board renamed", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const studio = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const laptop = createFakePaseo({ agents: [agent("laptop-1")], workspaces: [space()] });
    let laptopLabel = "Laptop";
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status: "online" },
        { serverId: "laptop", label: laptopLabel, status: "online" },
      ],
      getPaseoClient: (serverId) => (serverId === "studio" ? studio.paseo : laptop.paseo),
    });
    let committed!: AllHostsBoard;
    const never = new Promise<never>(() => {});
    function Suspends(): null {
      throw never;
    }
    function Probe(props: { picked: readonly string[]; suspend: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      const board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, { own: true, remote: props.picked });
      useLayoutEffect(() => { committed = board; });
      return props.suspend ? React.createElement(Suspends) : null;
    }
    const tree = (picked: readonly string[], suspend: boolean) => React.createElement(React.Suspense, { fallback: null }, React.createElement(Probe, { picked, suspend }));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(["studio"], false), { unstable_isConcurrent: true } as never); });
    await settle();
    try {
      const before = committed;
      expect([...before.tasks.byId.keys()].sort()).toEqual(["own-1", "studio-1"]);
      // A render picks Laptop, suspends and never commits; the screen keeps Studio.
      await act(async () => { React.startTransition(() => renderer.update(tree(["laptop"], true))); });
      await act(async () => { renderer.update(tree(["studio"], false)); });
      await settle();
      expect(committed.paseo).toBe(before.paseo);
      expect(committed.tasks.clearHistoryError).toBe(before.tasks.clearHistoryError);
      // Laptop, off the board, renamed: the board's handle stays.
      const kept = committed;
      laptopLabel = "Laptop Pro";
      await act(async () => { renderer.update(tree(["studio"], false)); });
      await settle();
      expect(committed.tasks).toBe(kept.tasks);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("reads nothing anew on a host one board leaves out when that board searches and another shows the host", async () => {
    const old = new Date(Date.now() - 30 * 24 * 3_600_000).toISOString();
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const studio = createFakePaseo({ agents: [agent("studio-1"), ...Array.from({ length: 3 }, (_, index) => makeAgent({ id: `studio-old-${index}`, workspaceId: "ws", status: "idle", requiresAttention: false, updatedAt: old }))], workspaces: [space()] });
    setHostsApiForTests({ useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status: "online" }], getPaseoClient: () => studio.paseo });
    const ALL: TasksOptions = { ...OPTIONS, doneWindow: "all" };
    function Board(props: { picked: readonly string[] | null; searching: boolean }) {
      const options = props.searching ? ALL : OPTIONS;
      const tasks = useTasks(own.paseo, options);
      useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, options, props.picked ? { own: true, remote: props.picked } : null, undefined, OPTIONS);
      return null;
    }
    const tree = (searching: boolean) => React.createElement(React.Fragment, null,
      React.createElement(Board, { key: "out", picked: [], searching }),
      React.createElement(Board, { key: "all", picked: null, searching: true }));
    const lists = () => studio.calls.filter((call) => call.method === "agents.list").length;
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(false)); });
    await settle();
    try {
      const before = lists();
      await act(async () => { renderer.update(tree(true)); });
      await settle();
      await act(async () => { renderer.update(tree(false)); });
      await settle();
      expect(lists()).toBe(before);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("lets go of no other host's store when a host off the board gets a new connection", async () => {
    const old = new Date(Date.now() - 30 * 24 * 3_600_000).toISOString();
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const studio = createFakePaseo({ agents: [agent("studio-1"), ...Array.from({ length: 3 }, (_, index) => makeAgent({ id: `studio-old-${index}`, workspaceId: "ws", status: "idle", requiresAttention: false, updatedAt: old }))], workspaces: [space()] });
    let laptop = createFakePaseo({ agents: [agent("laptop-1")], workspaces: [space()] });
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status: "online" },
        { serverId: "laptop", label: "Laptop", status: "online" },
      ],
      getPaseoClient: (serverId) => (serverId === "studio" ? studio.paseo : laptop.paseo),
    });
    const ALL: TasksOptions = { ...OPTIONS, doneWindow: "all" };
    const released: PaseoApi[] = [];
    const release = (api: PaseoApi) => { released.push(api); };
    // Two boards on Studio's store, in two windows: neither shows Laptop.
    function Board(props: { options: TasksOptions; tick: number }) {
      const tasks = useTasks(own.paseo, props.options);
      useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, props.options, { own: true, remote: ["studio"] }, release, OPTIONS);
      return null;
    }
    const tree = (tick: number) => React.createElement(React.Fragment, null,
      React.createElement(Board, { key: "day", options: OPTIONS, tick }),
      React.createElement(Board, { key: "all", options: ALL, tick }));
    const lists = () => studio.calls.filter((call) => call.method === "agents.list").length;
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(0)); });
    await settle();
    try {
      const before = lists();
      laptop = createFakePaseo({ agents: [agent("laptop-2")], workspaces: [space()] });
      await act(async () => { renderer.update(tree(1)); });
      await settle();
      // Only Laptop's old connection is let go, once per board; Studio reads nothing anew.
      expect(released).toHaveLength(2);
      expect(released[0]).toBe(released[1]);
      expect(lists()).toBe(before);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("lets each host's store go through the callback it was taken with when the hosts and the callback change at once", async () => {
    const first = createFakePaseo({ agents: [agent("a-1")], workspaces: [space()] });
    const second = createFakePaseo({ agents: [agent("b-1")], workspaces: [space()] });
    const calls: string[] = [];
    const name = (api: PaseoApi) => (api === first.paseo ? "A" : api === second.paseo ? "B" : "?");
    const f1 = (api: PaseoApi) => { calls.push(`f1:${name(api)}`); };
    const f2 = (api: PaseoApi) => { calls.push(`f2:${name(api)}`); };
    const lists = () => second.calls.filter((call) => call.method === "agents.list").length;
    function Probe(props: { apis: readonly PaseoApi[]; release: (api: PaseoApi) => void }) {
      useHostsTasks(props.apis, OPTIONS, props.release);
      return null;
    }
    const A = [first.paseo];
    const B = [second.paseo];
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { apis: A, release: f1 })); });
    await settle();
    await act(async () => { renderer.update(React.createElement(Probe, { apis: B, release: f2 })); });
    await settle();
    expect(calls).toEqual(["f1:A"]);
    const read = lists();
    await act(async () => { renderer.unmount(); });
    expect(calls).toEqual(["f1:A", "f2:B"]);
    // B was taken once: it read what a board taking it alone reads.
    const alone = createFakePaseo({ agents: [agent("b-1")], workspaces: [space()] });
    let solo!: TestRenderer.ReactTestRenderer;
    await act(async () => { solo = TestRenderer.create(React.createElement(Probe, { apis: [alone.paseo], release: f2 })); });
    await settle();
    expect(read).toBe(alone.calls.filter((call) => call.method === "agents.list").length);
    await act(async () => { solo.unmount(); });
  });
});

describe("useAllHostsBoard and the cards it draws", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string, ageMs = 1_000) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(ageMs), updatedAt: recent(ageMs), activeTurn: { turnId: "t", startedAt: recent(ageMs) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let index = 0; index < 32; index += 1) await Promise.resolve();
      });
    }
  };

  it("reads a card new to a mounted board from its host in the card's own layout effect", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status: "online" }],
      getPaseoClient: () => remote.paseo,
    });
    const ownRef = vi.spyOn(own.paseo.agents, "ref");
    const remoteRef = vi.spyOn(remote.paseo.agents, "ref");
    // What each card's layout effect reached: through the board's routed API, and through the card's own.
    const reads: string[] = [];
    function Card(props: { board: AllHostsBoard; card: TaskCard }) {
      const { board, card } = props;
      useLayoutEffect(() => {
        ownRef.mockClear();
        remoteRef.mockClear();
        board.paseo.agents.ref(card.id);
        const routed = remoteRef.mock.calls.length > 0 ? "studio" : ownRef.mock.calls.length > 0 ? "own" : "none";
        ownRef.mockClear();
        remoteRef.mockClear();
        cardApi(board.paseo, card).agents.ref(card.id);
        const direct = remoteRef.mock.calls.length > 0 ? "studio" : ownRef.mock.calls.length > 0 ? "own" : "none";
        reads.push(`${card.id}:${routed}/${direct}`);
      }, [board.paseo, card]);
      return null;
    }
    function Board() {
      const tasks = useTasks(own.paseo, OPTIONS);
      const board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return React.createElement(React.Fragment, null, [...board.tasks.byId.values()].map((card) => React.createElement(Card, { key: card.id, board, card })));
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Board)); });
    await settle();
    try {
      expect(reads).toContain("studio-1:studio/studio");
      reads.length = 0;
      // The other host starts a task: its card mounts, and its layout effect runs before the board's.
      await act(async () => { remote.upsertAgent(agent("studio-2", 500)); });
      await settle();
      expect(reads.filter((read) => read.startsWith("studio-2:"))).toEqual(["studio-2:studio/studio"]);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("gives a host's cards a new API when it comes back on the same connection, so what they subscribed while it was away subscribes again", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let studio = { serverId: "studio", label: "Studio", status: "online" };
    const remoteRef = vi.spyOn(remote.paseo.agents, "ref");
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, studio],
      getPaseoClient: (serverId) => {
        if (serverId !== "studio" || studio.status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
        return remote.paseo;
      },
    });
    let current!: AllHostsBoard;
    function Probe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      const online = cardApi(current.paseo, current.tasks.byId.get("studio-1"));
      expect(online).toBe(remoteApi(remote.paseo));
      studio = { ...studio, status: "offline" };
      await act(async () => { renderer.update(React.createElement(Probe)); });
      const away = cardApi(current.paseo, current.tasks.byId.get("studio-1"));
      // Away: the cards keep their API, and the board keeps its store.
      expect(away).toBe(online);
      const board = current.paseo;
      studio = { ...studio, status: "online" };
      await act(async () => { renderer.update(React.createElement(Probe)); });
      await settle();
      const back = cardApi(current.paseo, current.tasks.byId.get("studio-1"));
      expect(back).not.toBe(away);
      expect(current.paseo).toBe(board);
      // Still that host's daemon.
      remoteRef.mockClear();
      back.agents.ref("studio-1");
      expect(remoteRef).toHaveBeenCalledWith("studio-1");
      // A card of the board's own host reads the board's own API, not the router.
      expect(cardApi(current.paseo, current.tasks.byId.get("own-1"))).toBe(own.paseo);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("marks the board's own host offline when Paseo does, and refreshes the hosts still online", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let ownStatus = "online";
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: ownStatus }, { serverId: "studio", label: "Studio", status: "online" }],
      getPaseoClient: () => remote.paseo,
    });
    const ownRefresh = vi.fn(async () => "done" as const);
    let current!: AllHostsBoard;
    function Probe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      const withRefresh = useMemo(() => ({ ...tasks, refresh: ownRefresh }), [tasks]);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, withRefresh, OPTIONS, null);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(current.tasks.byId.get("own-1")!.host).toMatchObject({ local: true, online: true });
      ownStatus = "offline";
      await act(async () => { renderer.update(React.createElement(Probe)); });
      expect(current.tasks.byId.get("own-1")!.host).toMatchObject({ local: true, online: false });
      ownRefresh.mockClear();
      await act(async () => { await current.tasks.refresh(); });
      expect(ownRefresh).not.toHaveBeenCalled();
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });
});

describe("useAllHostsBoard across reconnects", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(1_000), updatedAt: recent(1_000), activeTurn: { turnId: "t", startedAt: recent(1_000) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let index = 0; index < 32; index += 1) await Promise.resolve();
      });
    }
  };

  it("reads a host's cards afresh through the new API once Paseo replaced its connection", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const first = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const second = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let client = first.paseo;
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status: "online" }],
      getPaseoClient: () => client,
    });
    let current!: AllHostsBoard;
    function Probe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return null;
    }
    const tree = () => React.createElement(Probe);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree()); });
    await settle();
    try {
      expect(current.tasks.byId.has("studio-1")).toBe(true);
      // Paseo replaced the connection: a new API, and a new store that reads the host's cards again.
      client = second.paseo;
      await act(async () => { renderer.update(tree()); });
      await settle();
      expect(current.tasks.byId.has("studio-1")).toBe(true);
      expect(cardApi(current.paseo, current.tasks.byId.get("studio-1"))).toBe(remoteApi(second.paseo));
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("forgets a host taken off the configuration, so one added back offline under its id shows nothing of it", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let studio: { serverId: string; label: string; status: string } | null = { serverId: "studio", label: "Studio", status: "online" };
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, ...(studio ? [studio] : [])],
      getPaseoClient: (serverId) => {
        if (studio?.status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
        return remote.paseo;
      },
    });
    let current!: AllHostsBoard;
    function Probe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(current.tasks.byId.has("studio-1")).toBe(true);
      studio = null;
      await act(async () => { renderer.update(React.createElement(Probe)); });
      await settle();
      expect(current.merged).toBe(false);
      studio = { serverId: "studio", label: "Studio", status: "offline" };
      await act(async () => { renderer.update(React.createElement(Probe)); });
      await settle();
      expect(current.tasks.byId.has("studio-1")).toBe(false);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("shows nothing of an offline host on a board mounted anew, whatever became of it while no board was mounted", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let status = "online";
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status }],
      getPaseoClient: (serverId) => {
        if (status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
        return remote.paseo;
      },
    });
    let current!: AllHostsBoard;
    function Probe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(current.tasks.byId.has("studio-1")).toBe(true);
      await act(() => renderer.unmount());
      // With no board mounted, the host was taken off and added back, offline: no board saw it go.
      status = "offline";
      await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
      await settle();
      expect(current.tasks.byId.has("studio-1")).toBe(false);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("starts nothing anew for a host offline only in a render React never committed", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let status = "online";
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status }],
      getPaseoClient: (serverId) => {
        if (status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
        return remote.paseo;
      },
    });
    let committed!: AllHostsBoard;
    const never = new Promise<never>(() => {});
    function Suspends(): null {
      throw never;
    }
    function Probe(props: { suspend: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      const board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      useLayoutEffect(() => { committed = board; });
      return props.suspend ? React.createElement(Suspends) : null;
    }
    const tree = (suspend: boolean) => React.createElement(React.Suspense, { fallback: null }, React.createElement(Probe, { suspend }));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(false), { unstable_isConcurrent: true } as never); });
    await settle();
    try {
      const before = cardApi(committed.paseo, committed.tasks.byId.get("studio-1"));
      expect(before).toBe(remoteApi(remote.paseo));
      // The host drops for one render that suspends and never commits, then is back.
      status = "offline";
      await act(async () => { React.startTransition(() => renderer.update(tree(true))); });
      status = "online";
      await act(async () => { renderer.update(tree(false)); });
      await settle();
      expect(cardApi(committed.paseo, committed.tasks.byId.get("studio-1"))).toBe(before);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("keeps an offline host on the API the screen showed, not one a render React dropped borrowed", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const shown = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const dropped = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    let status = "online";
    let raw = shown.paseo;
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status }],
      getPaseoClient: (serverId) => {
        if (status !== "online") throw new Error(`Paseo host is disconnected: ${serverId}`);
        return raw;
      },
    });
    let committed!: AllHostsBoard;
    const never = new Promise<never>(() => {});
    function Suspends(): null {
      throw never;
    }
    function Probe(props: { suspend: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      const board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      useLayoutEffect(() => { committed = board; });
      return props.suspend ? React.createElement(Suspends) : null;
    }
    const tree = (suspend: boolean) => React.createElement(React.Suspense, { fallback: null }, React.createElement(Probe, { suspend }));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree(false), { unstable_isConcurrent: true } as never); });
    await settle();
    try {
      const before = cardApi(committed.paseo, committed.tasks.byId.get("studio-1"));
      expect(before).toBe(remoteApi(shown.paseo));
      // A render borrows a new connection, then suspends and never commits; then the host drops.
      raw = dropped.paseo;
      await act(async () => { React.startTransition(() => renderer.update(tree(true))); });
      status = "offline";
      await act(async () => { renderer.update(tree(false)); });
      await settle();
      const card = committed.tasks.byId.get("studio-1");
      expect(card?.host?.online).toBe(false);
      expect(cardApi(committed.paseo, card)).toBe(before);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });
});

describe("useAllHostsBoard routing after a change", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(1_000), updatedAt: recent(1_000), activeTurn: { turnId: "t", startedAt: recent(1_000) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });

  it("keeps a replaced routed API on the daemon it chose, so a read under way does not move to another host", async () => {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const remoteRef = vi.spyOn(remote.paseo.agents, "ref");
    const ownRef = vi.spyOn(own.paseo.agents, "ref");
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, { serverId: "studio", label: "Studio", status: "online" }],
      getPaseoClient: () => remote.paseo,
    });
    let current!: AllHostsBoard;
    function Probe(props: { on: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, props.on ? null : { own: true, remote: [] });
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { on: true })); });
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let index = 0; index < 32; index += 1) await Promise.resolve();
      });
    }
    try {
      expect(current.merged).toBe(true);
      // A first page read through the board's API, then the other host dropped before the next page.
      const routed = current.paseo;
      await act(async () => { renderer.update(React.createElement(Probe, { on: false })); });
      expect(current.paseo).toBe(own.paseo);
      remoteRef.mockClear();
      ownRef.mockClear();
      routed.agents.ref("studio-1");
      expect(remoteRef).toHaveBeenCalledWith("studio-1");
      expect(ownRef).not.toHaveBeenCalled();
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });
});

describe("mergeHostCounts", () => {
  const emptyScope = (patch: Partial<CountScope["filters"]> = {}): CountScope => ({
    filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null, ...patch },
  });
  const countPart = (host: TaskHost, cards: TaskCard[], options: { ready?: boolean; hidden?: boolean; knownIds?: ReadonlySet<string>; providerParents?: readonly TaskCard[]; reviewKnown?: boolean } = {}): CountHostPart => ({
    host,
    counts: {
      lanes: handle(cards).lanes,
      knownIds: options.knownIds ?? new Set(cards.map((card) => card.id)),
      providerParents: options.providerParents ?? [],
      reviewKnown: options.reviewKnown ?? true,
      ready: options.ready ?? true,
    },
    ...(options.hidden ? { hidden: true } : null),
  });

  it("sums active lane counts across hosts and tags cards with their host", () => {
    const { own, remote } = twoHosts();
    const parts = [countPart(OWN, own), countPart(STUDIO, remote)];
    const counts = mergeHostCounts(parts, emptyScope({ hideSubtasks: false }));
    const active = [...own, ...remote];
    expect(counts.ready).toBe(true);
    expect(counts.needsInput).toBe(active.filter((card) => card.lane === "needs_input").length);
    expect(counts.running).toBe(active.filter((card) => card.lane === "running").length);
    expect(counts.review).toBe(active.filter((card) => card.lane === "review").length);
    expect(counts.hidden).toEqual([]);
    // The local running child has no parent on the board. Only the remote root counts.
    expect(mergeHostCounts(parts, emptyScope())).toMatchObject({ running: 1, hidden: [] });
  });

  it("deduplicates shared agent ids in host precedence order (own wins unless own is excluded)", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "running")!;
    const ownCard: TaskCard = { ...base, id: "shared-1", lane: "running", status: "running", title: "Own task" };
    const remoteCardCopy: TaskCard = { ...base, id: "shared-1", lane: "running", status: "running", title: "Remote task" };

    const all = mergeHostCounts([countPart(OWN, [ownCard]), countPart(STUDIO, [remoteCardCopy])], emptyScope());
    expect(all.running).toBe(1);
    expect(all.hidden).toEqual([]);

    // When own is excluded by the host filter, the remote copy is counted instead of being shadowed by own,
    // while own's copy (which would win if filters were cleared) is reported as hidden by the host filter.
    const remoteOnly = mergeHostCounts(
      [countPart(OWN, [ownCard], { hidden: true }), countPart(STUDIO, [remoteCardCopy])],
      emptyScope({ hosts: { own: false, remote: [STUDIO.id] } }),
    );
    expect(remoteOnly.running).toBe(1);
    expect(remoteOnly.hidden?.map((card) => [card.id, card.host?.id])).toEqual([["shared-1", "own"]]);
  });

  it("applies the host filter and reports filtered-out hosts' active tasks in hidden", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "running")!;
    const ownRunning: TaskCard = { ...base, id: "own-r", lane: "running", status: "running" };
    const remoteRunning: TaskCard = { ...base, id: "studio-r", lane: "running", status: "running" };

    const onlyOwn = mergeHostCounts(
      [countPart(OWN, [ownRunning]), countPart(STUDIO, [remoteRunning])],
      emptyScope({ hosts: { own: true, remote: [] } }),
    );
    expect(onlyOwn.running).toBe(1);
    expect(onlyOwn.hidden?.map((card) => [card.id, card.host?.id])).toEqual([["studio-r", "studio"]]);

    const onlyRemote = mergeHostCounts(
      [countPart(OWN, [ownRunning], { hidden: true }), countPart(STUDIO, [remoteRunning])],
      emptyScope({ hosts: { own: false, remote: ["studio"] } }),
    );
    expect(onlyRemote.running).toBe(1);
    expect(onlyRemote.hidden?.map((card) => [card.id, card.host?.id])).toEqual([["own-r", "own"]]);
  });

  it("keeps readiness consistent with boardReady when own host is offline or filtered out", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "running")!;
    const remoteCardCopy: TaskCard = { ...base, id: "studio-r", lane: "running", status: "running" };

    // Own online and not ready -> not ready yet.
    expect(mergeHostCounts([countPart(OWN, [], { ready: false }), countPart(STUDIO, [remoteCardCopy], { ready: true })], emptyScope()).ready).toBe(false);
    // Own offline and not ready, remote ready -> ready.
    expect(mergeHostCounts([countPart({ ...OWN, online: false }, [], { ready: false }), countPart(STUDIO, [remoteCardCopy], { ready: true })], emptyScope()).ready).toBe(true);
    // Own filtered out, picked remote ready -> ready even if own is not ready.
    expect(mergeHostCounts(
      [countPart(OWN, [], { ready: false, hidden: true }), countPart(STUDIO, [remoteCardCopy], { ready: true })],
      emptyScope({ hosts: { own: false, remote: ["studio"] } }),
    ).ready).toBe(true);
  });

  it("shadows a remote active card when own host owns that agent id in done (matching mergeHosts)", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "needs_input")!;
    const questionPermission = { requestId: "q-dup", kind: "question" as const, name: "AskUserQuestion", title: "Question", summary: "Pick", actions: [], remaining: 0, questions: [{ header: "H", question: "Pick", options: [{ label: "A" }], multiSelect: false, allowOther: false, allowEmpty: false }] };
    const ownDone: TaskCard = { ...base, id: "dup-1", lane: "done", status: "done", permission: null };
    const remoteWaiting: TaskCard = { ...base, id: "dup-1", lane: "needs_input", status: "needs_input", permission: questionPermission };

    const all = mergeHostCounts([countPart(OWN, [ownDone]), countPart(STUDIO, [remoteWaiting])], emptyScope());
    expect(all.needsInput).toBe(0);
    expect(all.questions).toEqual([]);

    // Excluding own host lets the remote copy surface again.
    const remoteOnly = mergeHostCounts(
      [countPart(OWN, [ownDone], { hidden: true }), countPart(STUDIO, [remoteWaiting])],
      emptyScope({ hosts: { own: false, remote: [STUDIO.id] } }),
    );
    expect(remoteOnly.needsInput).toBe(1);
    expect(remoteOnly.questions?.map((card) => card.id)).toEqual(["dup-1"]);
  });

  it("refreshes hidden cards when a filtered-out remote host changes online status or label", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "running")!;
    const ownRunning: TaskCard = { ...base, id: "own-r", lane: "running", status: "running" };
    const remoteRunning: TaskCard = { ...base, id: "studio-r", lane: "running", status: "running" };
    const scope = emptyScope({ hosts: { own: true, remote: [] } });

    const first = mergeHostCounts([countPart(OWN, [ownRunning]), countPart(STUDIO, [remoteRunning])], scope);
    expect(first.hidden?.[0]?.host?.online).toBe(true);
    expect(first.hidden?.[0]?.host?.label).toBe("Studio");

    const offlineRenamed: TaskHost = { ...STUDIO, online: false, label: "Studio 2" };
    const second = mergeHostCounts([countPart(OWN, [ownRunning]), countPart(offlineRenamed, [remoteRunning])], scope, first, first.questions);
    expect(second).not.toBe(first);
    expect(second.hidden?.[0]?.host?.online).toBe(false);
    expect(second.hidden?.[0]?.host?.label).toBe("Studio 2");
  });

  it("does not let a provider subagent card shadow a real remote agent with the same id", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "needs_input")!;
    const questionPermission = { requestId: "q-sub", kind: "question" as const, name: "AskUserQuestion", title: "Question", summary: "Pick", actions: [], remaining: 0, questions: [{ header: "H", question: "Pick", options: [{ label: "A" }], multiSelect: false, allowOther: false, allowEmpty: false }] };
    const ownParent: TaskCard = {
      ...base,
      id: "own-parent",
      lane: "running",
      status: "running",
      permission: null,
      children: [{
        id: "shared-sub-id",
        title: "Provider subagent",
        status: "running",
        kind: "provider",
        lane: "running",
        timing: base.timing,
      }],
    };
    const remoteWaiting: TaskCard = { ...base, id: "shared-sub-id", lane: "needs_input", status: "needs_input", permission: questionPermission };

    // All hosts: ownParent stays in running (with its provider subagent folded into ownParent when hideSubtasks=true),
    // while remoteWaiting (a real agent with the same id as the provider subagent) is NOT shadowed.
    const all = mergeHostCounts([countPart(OWN, [ownParent]), countPart(STUDIO, [remoteWaiting])], emptyScope());
    expect(all.running).toBe(1);
    expect(all.needsInput).toBe(1);
    expect(all.questions?.map((card) => [card.id, card.host?.id])).toEqual([["shared-sub-id", "studio"]]);

    // Remote only: remoteWaiting still shows.
    const remoteOnly = mergeHostCounts(
      [countPart(OWN, [ownParent], { hidden: true }), countPart(STUDIO, [remoteWaiting])],
      emptyScope({ hosts: { own: false, remote: [STUDIO.id] } }),
    );
    expect(remoteOnly.needsInput).toBe(1);
    expect(remoteOnly.questions?.map((card) => card.id)).toEqual(["shared-sub-id"]);
  });

  it("computes hidden tasks using all-hosts ownership so cleared filters match what hidden lists", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "running")!;
    const hostB: TaskHost = { id: "host-b", label: "Host B", local: false, online: true };
    const hostC: TaskHost = { id: "host-c", label: "Host C", local: false, online: true };
    const ownDone: TaskCard = { ...base, id: "dup-bc", lane: "done", status: "done" };
    const bRunning: TaskCard = { ...base, id: "dup-bc", lane: "running", status: "running" };
    const bOther: TaskCard = { ...base, id: "b-only", lane: "running", status: "running" };
    const cRunning: TaskCard = { ...base, id: "c-only", lane: "running", status: "running" };

    // Pick only Host C: Host B's `dup-bc` would be shadowed by ownDone if filters were cleared,
    // so hidden must only report `b-only` (the task that would actually appear after clearing filters).
    const counts = mergeHostCounts(
      [countPart(OWN, [ownDone], { hidden: true }), countPart(hostB, [bRunning, bOther]), countPart(hostC, [cRunning])],
      emptyScope({ hosts: { own: false, remote: ["host-c"] } }),
    );
    expect(counts.running).toBe(1);
    expect(counts.hidden?.map((card) => card.id)).toEqual(["b-only"]);
  });

  it("counts provider subagents of an off-board parent only when subtasks are shown", () => {
    const base = sampleCards(NOW).find((card) => card.lane === "running")!;
    const doneParent: TaskCard = {
      ...base,
      id: "done-parent",
      lane: "done",
      status: "done",
      children: [{
        id: "bg-provider-sub",
        title: "Running provider subagent",
        status: "running",
        kind: "provider",
        lane: "running",
        timing: base.timing,
      }],
    };
    const parts = [countPart(OWN, [], { knownIds: new Set(), providerParents: [doneParent] }), countPart(STUDIO, [])];
    expect(mergeHostCounts(parts, emptyScope({ hideSubtasks: false })).running).toBe(1);
    expect(mergeHostCounts(parts, emptyScope())).toMatchObject({ running: 0, hidden: [] });
  });
});

describe("useAllHostsCounts", () => {
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const runningAgent = (id: string, title = id) => makeAgent({ id, title, workspaceId: "ws", status: "running", lastUserMessageAt: recent(1_000), updatedAt: recent(1_000), activeTurn: { turnId: "t", startedAt: recent(1_000) } } as never);
  const questionAgent = (id: string, requestId: string) => makeAgent({
    id,
    title: id,
    workspaceId: "ws",
    status: "running",
    lastUserMessageAt: recent(1_000),
    updatedAt: recent(1_000),
    pendingPermissions: [{
      id: requestId,
      kind: "question",
      name: "AskUserQuestion",
      title: "Question",
      input: { questions: [{ header: "Q", question: "Pick one", options: [{ label: "A" }] }] },
    }],
  } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });

  async function settle() {
    for (let round = 0; round < 6; round += 1) {
      await act(async () => {
        for (let index = 0; index < 32; index += 1) await Promise.resolve();
      });
    }
  }

  it("combines active counts across hosts, updates live, and applies the host filter", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1"), runningAgent("own-2")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [runningAgent("studio-1"), runningAgent("studio-2"), questionAgent("studio-q", "req-remote")], workspaces: [space()] });
    const hosts: ConfiguredHost[] = [
      { serverId: "own", label: "This Mac", status: "online" },
      { serverId: "studio", label: "Studio", status: "online" },
    ];
    setHostsApiForTests({ useHosts: () => hosts, getPaseoClient: () => remote.paseo });

    let current!: SidebarCounts;
    function Probe(props: { picked?: string[] }) {
      const scope = useMemo<CountScope>(() => ({
        filters: {
          query: "",
          workspaceIds: [],
          providers: [],
          labels: [],
          hideSubtasks: true,
          hosts: props.picked ? { own: props.picked.includes("own"), remote: props.picked.filter((id) => id !== "own") } : null,
        },
      }), [props.picked]);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, {})); });
    await settle();
    try {
      expect(current.ready).toBe(true);
      expect(current.running).toBe(4);
      expect(current.needsInput).toBe(1);
      expect(current.questions?.map((card) => [card.id, card.host?.id])).toEqual([["studio-q", "studio"]]);
      // Sidebar uses lightweight demand only — no done/history or board-only (projects/labels/providers) subscriptions on remote.
      // The waiting list (settled agents in Paseo's status order) is the counts' own.
      const remoteAgentLists = remote.calls.filter((call) => call.method === "agents.list");
      expect(remoteAgentLists.length).toBeGreaterThan(0);
      expect(remoteAgentLists.every((call) => {
        const input = call.input as { filter?: { statuses?: string[]; requiresAttention?: boolean }; sort?: Array<{ key: string }> } | undefined;
        const filter = input?.filter;
        return Boolean(filter?.statuses?.includes("running") || filter?.requiresAttention === true || input?.sort?.[0]?.key === "status_priority");
      })).toBe(true);
      expect(remote.calls.some((call) => call.method === "projects.list" || call.method === "workspaces.listLabels" || call.method === "providers.snapshot")).toBe(false);
      await act(async () => { remote.upsertAgent(runningAgent("studio-3")); });
      await settle();
      expect(current.running).toBe(5);

      // Restrict to own host only -> running drops to 2, remote tasks move to hidden.
      await act(async () => { renderer.update(React.createElement(Probe, { picked: ["own"] })); });
      expect(current.running).toBe(2);
      expect(current.needsInput).toBe(0);
      expect(current.hidden?.map((card) => card.id).sort()).toEqual(["studio-1", "studio-2", "studio-3", "studio-q"]);
    } finally {
      await act(() => renderer.unmount());
      expect(remote.openSubscriptions()).toBe(0);
      expect(own.openSubscriptions()).toBe(0);
      setHostsApiForTests(null);
    }
  });

  it("keeps an offline remote host's last counts and tags its questions with its remote API", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [runningAgent("studio-1"), questionAgent("studio-q", "req-r1")], workspaces: [space()] });
    let status = "online";
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status },
      ],
      getPaseoClient: () => remote.paseo,
    });

    let current!: SidebarCounts;
    function Probe() {
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(current.running).toBe(2);
      expect(current.needsInput).toBe(1);
      const q = current.questions?.[0];
      expect(q?.host?.online).toBe(true);
      expect(cardApi(own.paseo, q)).toBe(remoteApi(remote.paseo));

      status = "offline";
      await act(async () => { renderer.update(React.createElement(Probe)); });
      await settle();
      expect(current.running).toBe(2);
      expect(current.needsInput).toBe(1);
      expect(current.questions?.[0]?.host?.online).toBe(false);
      expect(cardApi(own.paseo, current.questions?.[0])).toBe(remoteApi(remote.paseo));
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("preserves offline remote counts when toggling review mode (consumers never drops to 0)", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [runningAgent("studio-1"), questionAgent("studio-q", "req-r1")], workspaces: [space()] });
    let status = "online";
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status },
      ],
      getPaseoClient: () => {
        if (status !== "online") throw new Error("disconnected");
        return remote.paseo;
      },
    });

    let current!: SidebarCounts;
    function Probe(props: { review: boolean }) {
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, props.review, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { review: true })); });
    await settle();
    try {
      expect(current.running).toBe(2);
      expect(current.needsInput).toBe(1);
      status = "offline";
      await act(async () => { renderer.update(React.createElement(Probe, { review: true })); });
      await settle();
      // Switch sidebar mode from all (review=true) to input-only (review=false) while remote is offline.
      await act(async () => { renderer.update(React.createElement(Probe, { review: false })); });
      await settle();
      expect(current.needsInput).toBe(1);
      expect(current.questions?.map((card) => card.id)).toEqual(["studio-q"]);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("retains completed cards while offline across a quick board reopen with only sidebar counts", async () => {
    const own = createFakePaseo();
    const now = new Date().toISOString();
    const done = makeAgent({ id: "done", workspaceId: "ws", status: "idle", updatedAt: now, lastUserMessageAt: now });
    const remote = createFakePaseo({ agents: [done], workspaces: [space()] });
    Object.assign(remote.paseo, { access: { status: async () => ({ currentAccount: { id: "test", permissions: ["workspace.read"] } }) } });
    let online = true;
    setHostsApiForTests({
      useHosts: () => [{ serverId: "studio", label: "Studio", status: online ? "online" : "offline" }],
      getPaseoClient: () => remote.paseo,
    });
    const options: TasksOptions = { doneWindow: "all", includeDone: true };
    const scope: CountScope = { filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null } };
    const linger = (api: PaseoApi) => holdTasks(api, "linger", 30_000);
    let board!: AllHostsBoard;
    function Sidebar() {
      useAllHostsCounts({ id: "own", label: "Local" }, own.paseo, false, scope);
      return null;
    }
    function Board() {
      const tasks = useTasks(own.paseo, options);
      board = useAllHostsBoard({ id: "own", label: "Local" }, own.paseo, tasks, options, null, linger);
      return null;
    }
    const view = (open: boolean) => React.createElement(React.Fragment, null, React.createElement(Sidebar), open && React.createElement(Board));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(view(true)); });
    await settle();
    let remaining: number;
    try {
      expect(board.tasks.byId.get("done")?.lane).toBe("done");
      online = false;
      await act(async () => { renderer.update(view(true)); });
      const release = remote.holdSnapshotAnswers();
      await act(async () => { renderer.update(view(false)); });
      await act(async () => { renderer.update(view(true)); });
      expect(board.tasks.byId.get("done")?.host).toMatchObject({ online: false, writable: false });
      release();
    } finally {
      await act(async () => { renderer.unmount(); });
      remaining = remote.openSubscriptions();
      releaseTasksHolds();
      setHostsApiForTests(null);
    }
    expect(remaining).toBe(0);
  });

  it("shares an offline remote connection between mounted sidebar and newly mounted board, and forgets on removal", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [runningAgent("studio-1")], workspaces: [space()] });
    let studio: ConfiguredHost | null = { serverId: "studio", label: "Studio", status: "online" };
    setHostsApiForTests({
      useHosts: () => [{ serverId: "own", label: "This Mac", status: "online" }, ...(studio ? [studio] : [])],
      getPaseoClient: () => {
        if (studio?.status !== "online") throw new Error("disconnected");
        return remote.paseo;
      },
    });

    const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
    let counts!: SidebarCounts;
    let board: AllHostsBoard | null = null;
    function SidebarProbe() {
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      counts = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }
    function BoardProbe() {
      const tasks = useTasks(own.paseo, OPTIONS);
      board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, null);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(SidebarProbe)); });
    await settle();
    try {
      expect(counts.running).toBe(2);
      // Remote goes offline while sidebar is mounted; then board mounts for the first time.
      studio = { serverId: "studio", label: "Studio", status: "offline" };
      await act(async () => { renderer.update(React.createElement(React.Fragment, null, React.createElement(SidebarProbe), React.createElement(BoardProbe))); });
      await settle();
      expect(counts.running).toBe(2);
      expect(board!.tasks.lanes.running.cards.map((card) => card.id).sort()).toEqual(["own-1", "studio-1"]);

      // Removing the host from configuration clears the shared connection, so re-adding offline shows nothing.
      studio = null;
      await act(async () => { renderer.update(React.createElement(React.Fragment, null, React.createElement(SidebarProbe), React.createElement(BoardProbe))); });
      await settle();
      studio = { serverId: "studio", label: "Studio", status: "offline" };
      await act(async () => { renderer.update(React.createElement(React.Fragment, null, React.createElement(SidebarProbe), React.createElement(BoardProbe))); });
      await settle();
      expect(counts.running).toBe(1);
      expect(board!.tasks.lanes.running.cards.map((card) => card.id)).toEqual(["own-1"]);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("does not re-render the sidebar consumer on streaming token updates that leave counts unchanged", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [runningAgent("studio-1")], workspaces: [space()] });
    const hosts: ConfiguredHost[] = [
      { serverId: "own", label: "This Mac", status: "online" },
      { serverId: "studio", label: "Studio", status: "online" },
    ];
    setHostsApiForTests({ useHosts: () => hosts, getPaseoClient: () => remote.paseo });

    let renders = 0;
    let current!: SidebarCounts;
    function Probe() {
      renders += 1;
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(current.running).toBe(2);
      const settledRenders = renders;
      // Pure usage/timestamp update on remote running agent should not trigger a re-render.
      await act(async () => {
        remote.upsertAgent(makeAgent({
          id: "studio-1",
          title: "studio-1",
          workspaceId: "ws",
          status: "running",
          lastUserMessageAt: recent(500),
          updatedAt: recent(100),
          activeTurn: { turnId: "t", startedAt: recent(1_000) },
          contextUsage: { inputTokens: 9999, outputTokens: 500, totalTokens: 10499, maxContextTokens: 200000 },
        } as never));
      });
      await settle();
      expect(renders).toBe(settledRenders);
      // Adding a new question does trigger an update.
      await act(async () => { remote.upsertAgent(questionAgent("studio-q", "req-new")); });
      await settle();
      expect(current.needsInput).toBe(1);
      expect(renders).toBeGreaterThan(settledRenders);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("respects doneWindow when resolving shared-id ownership with own done tasks", async () => {
    const threeDaysAgo = recent(3 * 24 * 60 * 60 * 1000);
    const oldDoneOwn = makeAgent({ id: "dup-old", title: "Old done on own", workspaceId: "ws", status: "idle", lastUserMessageAt: threeDaysAgo, updatedAt: threeDaysAgo } as never);
    const remoteQ = questionAgent("dup-old", "req-dup-old");
    const own = createFakePaseo({ agents: [oldDoneOwn], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [remoteQ], workspaces: [space()] });
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status: "online" },
      ],
      getPaseoClient: () => remote.paseo,
    });

    let current!: SidebarCounts;
    let board!: AllHostsBoard;
    function Probe(props: { doneWindow: "24h" | "all" }) {
      const options = useMemo<TasksOptions>(() => ({ doneWindow: props.doneWindow, includeDone: true }), [props.doneWindow]);
      const tasks = useTasks(own.paseo, options);
      board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, options, null);
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
        doneWindow: props.doneWindow,
        showArchived: false,
      }), [props.doneWindow]);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { doneWindow: "24h" })); });
    await settle();
    try {
      // At 24h window, own's 3-day-old done task is outside the board's window -> remote question shows on both board & sidebar.
      expect(board.tasks.lanes.needs_input.cards.map((card) => card.id)).toEqual(["dup-old"]);
      expect(current.needsInput).toBe(1);
      expect(current.questions?.map((card) => card.id)).toEqual(["dup-old"]);

      // At "all" window, own's done task enters board's byId -> shadows remote copy on both board & sidebar.
      await act(async () => { renderer.update(React.createElement(Probe, { doneWindow: "all" })); });
      await settle();
      expect(board.tasks.lanes.needs_input.cards).toEqual([]);
      expect(current.needsInput).toBe(0);
      expect(current.questions).toEqual([]);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("matches board ownership when own host has transitive hidden background descendants sharing an id with a remote task", async () => {
    const parent = runningAgent("own-parent");
    const bgChild = makeAgent({
      id: "own-bg-child",
      title: "Own bg child",
      workspaceId: "ws",
      status: "running",
      background: true,
      labels: { "paseo.parent-agent-id": "own-parent" },
      lastUserMessageAt: recent(1_000),
      updatedAt: recent(1_000),
      activeTurn: { turnId: "t", startedAt: recent(1_000) },
    } as never);
    const bgGrandchild = makeAgent({
      id: "shared-bg",
      title: "Own bg grandchild",
      workspaceId: "ws",
      status: "running",
      background: true,
      labels: { "paseo.parent-agent-id": "own-bg-child" },
      lastUserMessageAt: recent(1_000),
      updatedAt: recent(1_000),
      activeTurn: { turnId: "t", startedAt: recent(1_000) },
    } as never);
    const remoteQ = questionAgent("shared-bg", "req-bg");
    const own = createFakePaseo({ agents: [parent, bgChild, bgGrandchild], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [remoteQ], workspaces: [space()] });
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status: "online" },
      ],
      getPaseoClient: () => remote.paseo,
    });

    let current!: SidebarCounts;
    let board!: AllHostsBoard;
    function Probe() {
      const options = useMemo<TasksOptions>(() => ({ doneWindow: "24h", includeDone: true }), []);
      const tasks = useTasks(own.paseo, options);
      board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, options, null);
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
        doneWindow: "24h",
        showArchived: false,
      }), []);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(board.tasks.lanes.running.cards.map((card) => card.id)).toEqual(["own-parent"]);
      expect(board.tasks.lanes.needs_input.cards).toEqual([]);
      expect(current.running).toBe(1);
      expect(current.needsInput).toBe(0);
      expect(current.questions).toEqual([]);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("keeps own host's cached counts intact without resubscribing when the last remote host is removed", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [runningAgent("studio-1")], workspaces: [space()] });
    let hosts: ConfiguredHost[] = [
      { serverId: "own", label: "This Mac", status: "online" },
      { serverId: "studio", label: "Studio", status: "online" },
    ];
    setHostsApiForTests({ useHosts: () => hosts, getPaseoClient: () => remote.paseo });

    let current!: SidebarCounts;
    function Probe() {
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      current = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    await settle();
    try {
      expect(current.running).toBe(2);
      const ownCallsBefore = own.calls.length;
      // Own goes offline (cannot refetch), and the last remote host is removed -> falls back to single-host mode without clearing own store.
      hosts = [{ serverId: "own", label: "This Mac", status: "offline" }];
      await act(async () => { renderer.update(React.createElement(Probe)); });
      await settle();
      expect(current.running).toBe(1);
      expect(own.calls.length).toBe(ownCallsBefore);
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("does not leak an uncommitted render's remote projection into a committed snapshot, and shares committed offline api even after a dropped borrow", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const shown = createFakePaseo({ agents: [runningAgent("studio-1")], workspaces: [space()] });
    const dropped = createFakePaseo({ agents: [runningAgent("studio-2")], workspaces: [space()] });
    let raw = shown.paseo;
    let status = "online";
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status },
      ],
      getPaseoClient: () => {
        if (status !== "online") throw new Error("disconnected");
        return raw;
      },
    });

    const never = new Promise<never>(() => {});
    function Suspends(): null {
      throw never;
    }
    let committed!: SidebarCounts;
    let board: AllHostsBoard | null = null;
    function SidebarProbe(props: { hang: boolean }) {
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      const value = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      useLayoutEffect(() => { committed = value; });
      return props.hang ? React.createElement(Suspends) : null;
    }
    function BoardProbe() {
      const options = useMemo<TasksOptions>(() => ({ doneWindow: "24h", includeDone: true }), []);
      const tasks = useTasks(own.paseo, options);
      board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, options, null);
      return null;
    }
    const tree = (hang: boolean, withBoard = false) => React.createElement(
      React.Suspense,
      { fallback: null },
      React.createElement(SidebarProbe, { hang }),
      withBoard ? React.createElement(BoardProbe) : null,
    );

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(tree(false), { unstable_isConcurrent: true } as never);
    });
    await settle();
    try {
      expect(committed.running).toBe(2);
      // An uncommitted render borrows `dropped`, then suspends; committed sidebar must keep `shown`.
      raw = dropped.paseo;
      await act(async () => {
        React.startTransition(() => renderer.update(tree(true)));
      });
      // Push a new question to `shown` while the suspended render is pending -> committed sidebar must still tag it with `shown`, not `dropped`.
      raw = shown.paseo;
      await act(async () => { shown.upsertAgent(questionAgent("studio-q", "req-shown")); });
      await settle();
      expect(committed.needsInput).toBe(1);
      expect(cardApi(own.paseo, committed.questions?.[0])).toBe(remoteApi(shown.paseo));

      // Another uncommitted render borrows `dropped` and suspends; then host goes offline and board mounts.
      raw = dropped.paseo;
      await act(async () => {
        React.startTransition(() => renderer.update(tree(true)));
      });
      status = "offline";
      await act(async () => { renderer.update(tree(false, true)); });
      await settle();
      // Newly mounted board inherits the committed `shown` connection, not zero cards.
      expect(board!.tasks.byId.has("studio-1")).toBe(true);
      expect(cardApi(board!.paseo, board!.tasks.byId.get("studio-1"))).toBe(remoteApi(shown.paseo));
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });

  it("keeps sidebar and board on the same latest online-committed connection when only one observed a reconnect before going offline", async () => {
    const own = createFakePaseo({ agents: [runningAgent("own-1")], workspaces: [space()] });
    const connA = createFakePaseo({ agents: [runningAgent("studio-a")], workspaces: [space()] });
    const connB = createFakePaseo({ agents: [runningAgent("studio-b"), questionAgent("studio-qb", "req-b")], workspaces: [space()] });
    let raw = connA.paseo;
    let status = "online";
    setHostsApiForTests({
      useHosts: () => [
        { serverId: "own", label: "This Mac", status: "online" },
        { serverId: "studio", label: "Studio", status },
      ],
      getPaseoClient: () => {
        if (status !== "online") throw new Error("disconnected");
        return raw;
      },
    });

    let counts!: SidebarCounts;
    let board!: AllHostsBoard;
    const SidebarProbe = React.memo(function SidebarProbe(props: { tick: number }) {
      void props.tick;
      const scope = useMemo<CountScope>(() => ({
        filters: { query: "", workspaceIds: [], providers: [], labels: [], hideSubtasks: true, hosts: null },
      }), []);
      counts = useAllHostsCounts({ id: "own", label: "This Mac" }, own.paseo, true, scope);
      return null;
    });
    const BoardProbe = React.memo(function BoardProbe(props: { tick: number }) {
      void props.tick;
      const options = useMemo<TasksOptions>(() => ({ doneWindow: "24h", includeDone: true }), []);
      const tasks = useTasks(own.paseo, options);
      board = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, options, null);
      return null;
    });

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null, React.createElement(SidebarProbe, { tick: 0 }), React.createElement(BoardProbe, { tick: 0 })));
    });
    await settle();
    try {
      expect(counts.running).toBe(2);
      expect(board.tasks.byId.has("studio-a")).toBe(true);

      // Only the board re-renders while online on connB (sidebar memo skips render).
      raw = connB.paseo;
      await act(async () => {
        renderer.update(React.createElement(React.Fragment, null, React.createElement(SidebarProbe, { tick: 0 }), React.createElement(BoardProbe, { tick: 1 })));
      });
      await settle();
      expect(board.tasks.byId.has("studio-b")).toBe(true);

      // Host drops offline, then both re-render -> sidebar adopts latest online-committed connB instead of staying on stale connA.
      status = "offline";
      await act(async () => {
        renderer.update(React.createElement(React.Fragment, null, React.createElement(SidebarProbe, { tick: 1 }), React.createElement(BoardProbe, { tick: 2 })));
      });
      await settle();
      expect(counts.running).toBe(2);
      expect(counts.needsInput).toBe(1);
      expect(cardApi(own.paseo, counts.questions?.[0])).toBe(remoteApi(connB.paseo));
      expect(cardApi(board.paseo, board.tasks.byId.get("studio-b"))).toBe(remoteApi(connB.paseo));
    } finally {
      await act(() => renderer.unmount());
      setHostsApiForTests(null);
    }
  });
});
