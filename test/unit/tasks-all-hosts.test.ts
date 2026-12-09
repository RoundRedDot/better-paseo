import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { LANE_ORDER, type LaneId, type LaneModel, type TaskCard, type TaskHost } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";
import { laneCompare, routeAgentsApi, setLastTurnLoader, useTasks, type TasksHandle, type TasksOptions } from "../../client/tasks/data";
import { setHostsApiForTests, useAllHostsBoard, type AllHostsBoard } from "../../client/tasks/board/all-hosts";
import { createFakePaseo, makeAgent, makeWorkspace } from "./helpers/fake-paseo";
import "./helpers/quiet-renderer";
import { mergeHosts, ownerOf, tagHost, type HostPart } from "../../client/tasks/data/all-hosts";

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

  it("takes Stop and Mark read off another host's card, and keeps them on the board's own", () => {
    const card = { ...sampleCards(NOW).find((candidate) => candidate.lane === "running")!, stoppable: true, readable: true };
    expect(tagHost(card, OWN)).toMatchObject({ stoppable: true, readable: true });
    expect(tagHost({ ...card }, STUDIO)).toMatchObject({ stoppable: false, readable: false, host: STUDIO });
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
    expect(merged.workspaces.map((workspace) => workspace.id)).toEqual(["w1", "w2"]);
    // A project's icon is asked of the hosts that have it.
    merged.requestProjectIcon("p2");
    expect(remoteTasks.requestProjectIcon).toHaveBeenCalledWith("p2");
    expect(ownTasks.requestProjectIcon).not.toHaveBeenCalled();
  });

  it("sends each call to the host it concerns", async () => {
    const { own, remote } = twoHosts();
    const ownTasks = handle(own);
    const remoteTasks = handle([...remote, { ...remote[0]!, id: "studio-child", parent: { id: "studio-gone" } as never }], { refresh: vi.fn(async () => "failed" as const) });
    const merged = mergeHosts([{ host: OWN, tasks: ownTasks }, { host: STUDIO, tasks: remoteTasks }]);
    merged.resolveParent(remote[0]!.id);
    expect(remoteTasks.resolveParent).toHaveBeenCalledWith(remote[0]!.id);
    // A parent no host has on its board belongs to the host whose card names it.
    merged.resolveParent("studio-gone");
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
  });
});

describe("useAllHostsBoard", () => {
  const OPTIONS: TasksOptions = { doneWindow: "24h", includeDone: true };
  const recent = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
  const agent = (id: string) => makeAgent({ id, workspaceId: "ws", status: "running", lastUserMessageAt: recent(1_000), updatedAt: recent(1_000), activeTurn: { turnId: "t", startedAt: recent(1_000) } } as never);
  const space = () => makeWorkspace({ id: "ws", projectId: "project-id", projectDisplayName: "Project", name: "project" });

  async function mount(on: boolean) {
    const own = createFakePaseo({ agents: [agent("own-1")], workspaces: [space()] });
    const remote = createFakePaseo({ agents: [agent("studio-1")], workspaces: [space()] });
    const hosts = [
      { serverId: "own", label: "This Mac", status: "online" },
      { serverId: "studio", label: "Studio", status: "online" },
    ];
    setHostsApiForTests({
      useHosts: () => hosts,
      getPaseoClient: (serverId) => {
        if (serverId !== "studio") throw new Error(`not connected: ${serverId}`);
        return remote.paseo;
      },
    });
    let current!: AllHostsBoard;
    function Probe(props: { on: boolean }) {
      const tasks = useTasks(own.paseo, OPTIONS);
      current = useAllHostsBoard({ id: "own", label: "This Mac" }, own.paseo, tasks, OPTIONS, props.on);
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
      get current() { return current; },
      settle,
      set: (next: boolean) => act(async () => renderer.update(React.createElement(Probe, { on: next }))),
      unmount: () => act(() => renderer.unmount()),
    };
  }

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
      const remoteRef = vi.spyOn(mounted.remote.paseo.agents, "ref");
      const ownRef = vi.spyOn(mounted.own.paseo.agents, "ref");
      mounted.current.paseo.agents.ref("studio-1");
      mounted.current.paseo.agents.ref("own-1");
      expect(remoteRef).toHaveBeenCalledWith("studio-1");
      expect(ownRef).toHaveBeenCalledWith("own-1");
      expect(ownRef).not.toHaveBeenCalledWith("studio-1");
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
