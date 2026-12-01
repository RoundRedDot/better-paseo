import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { PaseoApi, PaseoAgentListOptions, PaseoProject } from "@getpaseo/client";
import { filterLanes, setReadMarksLoader, type TasksHandle, type TasksOptions } from "../../client/tasks/data";
import { useMultiHostTasks } from "../../client/tasks/data/multi-host";
import { EMPTY_FILTERS, LANE_ORDER, workspaceKey } from "../../client/tasks/model";
import { at, createFakePaseo, makeAgent, makeWorkspace } from "./helpers/fake-paseo";
import "./helpers/quiet-renderer";

/**
 * `useHosts` and `getPaseoClient` are supplied by the app's bundle loader.
 * The test plays that loader: `hostState.hosts` is what `useHosts` returns
 * and `hostState.clients` is the table `getPaseoClient` reads.
 */
const hostState = vi.hoisted(() => ({
  hosts: [] as Array<{ serverId: string; label: string; status: "idle" | "connecting" | "online" | "offline" | "error" }>,
  clients: new Map<string, unknown>(),
}));

vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => hostState.hosts,
  getPaseoClient: (serverId: string) => {
    const client = hostState.clients.get(serverId);
    if (!client) throw new Error(`no client for ${serverId}`);
    return client;
  },
}));

vi.mock("react-native", () => import("./helpers/rn-mock"));

// React 19 wants the act environment flag; the test process is the whole renderer.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Fake = {
  paseo: PaseoApi;
  calls: ReadonlyArray<{ method: string; input: unknown }>;
  openSubscriptions(): number;
  failNextAgentList(match?: (options: PaseoAgentListOptions) => boolean, message?: string): void;
};

const LOCAL = "host-1";
const REMOTE = "host-2";

const OPTIONS: TasksOptions = { doneWindow: "all", includeDone: true };

function mount(fake: Fake, selectedHostIds?: readonly string[], beforeRelease?: (paseo: PaseoApi) => void) {
  let current!: TasksHandle;
  function Probe() {
    current = useMultiHostTasks(fake.paseo, LOCAL, OPTIONS, selectedHostIds, beforeRelease);
    return null;
  }
  let renderer!: ReactTestRenderer;
  return {
    async render() {
      await act(async () => {
        renderer = create(React.createElement(Probe));
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
    },
    get current() {
      return current;
    },
    /** The app's host list changed: the board re-reads it. */
    async rerender() {
      await act(async () => {
        renderer.update(React.createElement(Probe));
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
    },
    unmount: () => act(() => renderer.unmount()),
  };
}

function localFake(): Fake {
  const workspace = makeWorkspace({ id: "ws-local" });
  return createFakePaseo({
    agents: [makeAgent({ id: "local-agent", workspaceId: "ws-local", status: "running", updatedAt: at(1) })],
    workspaces: [workspace],
  });
}

function remoteFake(): Fake {
  const workspace = makeWorkspace({ id: "ws-remote" });
  return createFakePaseo({
    agents: [
      makeAgent({ id: "remote-running", workspaceId: "ws-remote", status: "running", updatedAt: at(2) }),
      makeAgent({ id: "remote-review", workspaceId: "ws-remote", status: "idle", requiresAttention: true, attentionReason: "finished", updatedAt: at(3) }),
    ],
    workspaces: [workspace],
  });
}

function twoHosts() {
  const local = localFake();
  const remote = remoteFake();
  hostState.hosts = [
    { serverId: LOCAL, label: "Here", status: "online" },
    { serverId: REMOTE, label: "Remote", status: "online" },
  ];
  hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
  return { local, remote, mounted: mount(local) };
}

describe("multi-host board", () => {
  it("merges both hosts' cards into unified lanes, tagged with their host", async () => {
    const { local, mounted } = twoHosts();
    await mounted.render();
    try {
      expect(mounted.current.lanes.running.cards.map((card) => card.id).sort()).toEqual(["local-agent", "remote-running"]);
      expect(mounted.current.byId.get("local-agent")).toMatchObject({ hostId: LOCAL, hostLabel: "Here" });
      expect(mounted.current.byId.get("remote-running")).toMatchObject({ hostId: REMOTE, hostLabel: "Remote" });
      expect(mounted.current.byId.get("remote-review")).toMatchObject({ hostId: REMOTE, hostLabel: "Remote" });
      expect(mounted.current.ready).toBe(true);
      expect(mounted.current.error).toBeNull();
      // The remote's subscriptions stay open alongside the local board's.
      expect(local.openSubscriptions()).toBeGreaterThan(0);
    } finally {
      await mounted.unmount();
    }
  });

  it("sums lane counts across hosts", async () => {
    const { mounted } = twoHosts();
    await mounted.render();
    try {
      expect(mounted.current.counts).toEqual({
        needsInput: mounted.current.lanes.needs_input.cards.length,
        running: 2,
        review: 1,
        done: mounted.current.lanes.done.cards.length,
        archived: mounted.current.lanes.archived.cards.length,
      });
      expect(LANE_ORDER.every((lane) => mounted.current.lanes[lane].cards.every((card) => card.hostId !== undefined))).toBe(true);
    } finally {
      await mounted.unmount();
    }
  });

  it("narrows to the selected hosts through filterLanes", async () => {
    const { mounted } = twoHosts();
    await mounted.render();
    try {
      const shown = filterLanes(mounted.current.lanes, { ...EMPTY_FILTERS, hostIds: [LOCAL] });
      const ids = LANE_ORDER.flatMap((lane) => shown[lane].cards.map((card) => card.id));
      expect(ids).toContain("local-agent");
      expect(ids).not.toContain("remote-running");
      expect(ids).not.toContain("remote-review");
    } finally {
      await mounted.unmount();
    }
  });

  it("reads only the selected hosts when the board is opened with host params", async () => {
    const local = localFake();
    const remote = remoteFake();
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mounted = mount(local, [LOCAL]);
    await mounted.render();
    try {
      expect(mounted.current.byId.has("local-agent")).toBe(true);
      expect(mounted.current.byId.has("remote-running")).toBe(false);
    } finally {
      await mounted.unmount();
    }
  });

  it("refreshes every host", async () => {
    const { local, remote, mounted } = twoHosts();
    await mounted.render();
    const beforeLocal = local.calls.filter((call) => call.method === "agents.list").length;
    const beforeRemote = remote.calls.filter((call) => call.method === "agents.list").length;
    try {
      let result: string | undefined;
      await act(async () => {
        void mounted.current.refresh().then((value) => { result = value; });
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
      expect(result).toBe("done");
      expect(local.calls.filter((call) => call.method === "agents.list").length).toBeGreaterThan(beforeLocal);
      expect(remote.calls.filter((call) => call.method === "agents.list").length).toBeGreaterThan(beforeRemote);
      expect(mounted.current.byId.has("remote-review")).toBe(true);
    } finally {
      await mounted.unmount();
    }
  });

  it("reports no error while one host answers, and all their errors once every host fails", async () => {
    const local = localFake();
    const remote = remoteFake();
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mounted = mount(local);
    await mounted.render();
    try {
      // The local list still lands, so a remote failure alone does not blank the board.
      remote.failNextAgentList(() => true, "remote down");
      await act(async () => {
        void mounted.current.refresh();
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
      expect(mounted.current.error).toBeNull();
      expect(mounted.current.byId.has("local-agent")).toBe(true);

      local.failNextAgentList(() => true, "local down");
      remote.failNextAgentList(() => true, "remote down");
      await act(async () => {
        void mounted.current.refresh();
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
      expect(mounted.current.error).toBe("local down; remote down");
    } finally {
      await mounted.unmount();
    }
  });

  it("includes the local host even when useHosts does not list it yet", async () => {
    hostState.hosts = [];
    hostState.clients = new Map();
    const local = localFake();
    const mounted = mount(local);
    await mounted.render();
    try {
      expect(mounted.current.byId.get("local-agent")).toMatchObject({ hostId: LOCAL, hostLabel: "This host" });
    } finally {
      await mounted.unmount();
    }
  });

  it("keeps two hosts' agents with the same id apart", async () => {
    const local = createFakePaseo({
      agents: [makeAgent({ id: "agent-dup", workspaceId: "ws-shared", status: "running", updatedAt: at(1) })],
      workspaces: [makeWorkspace({ id: "ws-shared" })],
    });
    const remote = createFakePaseo({
      agents: [makeAgent({ id: "agent-dup", workspaceId: "ws-shared", status: "running", updatedAt: at(2) })],
      workspaces: [makeWorkspace({ id: "ws-shared" })],
    });
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mounted = mount(local);
    await mounted.render();
    try {
      // Both cards are on the board, each carrying its own host.
      const cards = mounted.current.lanes.running.cards.filter((card) => card.id === "agent-dup");
      expect(cards.map((card) => card.hostId).sort()).toEqual([REMOTE, LOCAL].sort());
      // An id alone resolves to the local host's card; the host names the other.
      expect(mounted.current.byId.get("agent-dup")?.hostId).toBe(LOCAL);
      // A parent lookup names the daemon that owns the id.
      mounted.current.resolveParent("agent-dup", REMOTE);
      await act(async () => {
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
      expect(remote.calls.some((call) => call.method === "agents.ref.refresh")).toBe(true);
      expect(local.calls.some((call) => call.method === "agents.ref.refresh")).toBe(false);
    } finally {
      await mounted.unmount();
    }
  });

  it("never reads another host's same-id parent when the owner is disconnected", async () => {
    const local = createFakePaseo({
      agents: [makeAgent({ id: "agent-dup", workspaceId: "ws-shared", status: "running", updatedAt: at(1) })],
      workspaces: [makeWorkspace({ id: "ws-shared" })],
    });
    const remote = createFakePaseo({
      agents: [makeAgent({ id: "agent-dup", workspaceId: "ws-shared", status: "running", updatedAt: at(2) })],
      workspaces: [makeWorkspace({ id: "ws-shared" })],
    });
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mounted = mount(local);
    const refreshes = (fake: Fake) => fake.calls.filter((call) => call.method === "agents.ref.refresh").length;
    const settle = async () => act(async () => {
      for (let index = 0; index < 12; index += 1) await Promise.resolve();
    });
    await mounted.render();
    try {
      const localBefore = refreshes(local);
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "offline" },
      ];
      await mounted.rerender();
      mounted.current.resolveParent("agent-dup", REMOTE);
      await settle();
      expect(refreshes(local)).toBe(localBefore);
      await expect(mounted.current.refreshParent("agent-dup", REMOTE)).resolves.toBeNull();
      await settle();
      expect(refreshes(local)).toBe(localBefore);
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "online" },
      ];
      await mounted.rerender();
      const remoteBefore = refreshes(remote);
      mounted.current.resolveParent("agent-dup", REMOTE);
      await settle();
      expect(refreshes(remote)).toBe(remoteBefore + 1);
      expect(refreshes(local)).toBe(localBefore);
    } finally {
      await mounted.unmount();
    }
  });

  it("fetches a project's icon from its owner host only, never a same-id local project", async () => {
    const project: PaseoProject = {
      projectId: "prj-shared",
      projectKey: "prj-shared",
      projectDisplayName: "Shared",
      projectRootPath: "/Users/dev/code/shared",
      projectKind: "git",
      projectIconRevision: "rev-1",
    };
    const local = createFakePaseo({
      agents: [makeAgent({ id: "local-agent", workspaceId: "ws-local", status: "running", updatedAt: at(1) })],
      workspaces: [makeWorkspace({ id: "ws-local", projectId: "prj-shared" })],
      projects: [project],
      withLabelsAndIcons: true,
    });
    const remote = createFakePaseo({
      agents: [makeAgent({ id: "remote-agent", workspaceId: "ws-remote", status: "running", updatedAt: at(2) })],
      workspaces: [makeWorkspace({ id: "ws-remote", projectId: "prj-shared" })],
      projects: [project],
      withLabelsAndIcons: true,
    });
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mounted = mount(local);
    const iconReads = (fake: Fake) => fake.calls.filter((call) => call.method === "projects.icon").length;
    const settle = async () => act(async () => {
      for (let index = 0; index < 12; index += 1) await Promise.resolve();
    });
    await mounted.render();
    try {
      const localBefore = iconReads(local);
      const remoteBefore = iconReads(remote);
      mounted.current.requestProjectIcon("prj-shared", REMOTE);
      await settle();
      expect(iconReads(remote)).toBe(remoteBefore + 1);
      expect(iconReads(local)).toBe(localBefore);

      // A disconnected owner fetches nothing: its project is not the local one of the same id.
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "offline" },
      ];
      await mounted.rerender();
      const localBeforeOffline = iconReads(local);
      const remoteBeforeOffline = iconReads(remote);
      mounted.current.requestProjectIcon("prj-shared", REMOTE);
      await settle();
      expect(iconReads(remote)).toBe(remoteBeforeOffline);
      expect(iconReads(local)).toBe(localBeforeOffline);

      // Back online, the owner answers again; the local host still never does.
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "online" },
      ];
      await mounted.rerender();
      mounted.current.requestProjectIcon("prj-shared", REMOTE);
      await settle();
      expect(iconReads(remote)).toBe(remoteBeforeOffline + 1);
      expect(iconReads(local)).toBe(localBeforeOffline);

      // A bare id is this board's local project, never a broadcast to every host.
      mounted.current.requestProjectIcon("prj-shared");
      await settle();
      expect(iconReads(local)).toBe(localBeforeOffline + 1);
      expect(iconReads(remote)).toBe(remoteBeforeOffline + 1);

      // An unknown owner fails closed too.
      mounted.current.requestProjectIcon("prj-shared", "host-missing");
      await settle();
      expect(iconReads(local)).toBe(localBeforeOffline + 1);
      expect(iconReads(remote)).toBe(remoteBeforeOffline + 1);
    } finally {
      await mounted.unmount();
    }
  });

  it("keeps two hosts' workspaces with the same id apart", async () => {
    const local = createFakePaseo({
      agents: [makeAgent({ id: "agent-local", workspaceId: "ws-shared", status: "running", updatedAt: at(1) })],
      workspaces: [makeWorkspace({ id: "ws-shared", name: "api" })],
    });
    const remote = createFakePaseo({
      agents: [makeAgent({ id: "agent-remote", workspaceId: "ws-shared", status: "running", updatedAt: at(2) })],
      workspaces: [makeWorkspace({ id: "ws-shared", name: "api" })],
    });
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mounted = mount(local);
    await mounted.render();
    try {
      const ids = mounted.current.workspaces.map((workspace) => workspace.id).sort();
      expect(ids).toEqual([workspaceKey(LOCAL, "ws-shared"), workspaceKey(REMOTE, "ws-shared")].sort());
      const remoteOnly = filterLanes(mounted.current.lanes, { ...EMPTY_FILTERS, workspaceIds: [workspaceKey(REMOTE, "ws-shared")] });
      expect(LANE_ORDER.flatMap((lane) => remoteOnly[lane].cards.map((card) => card.id))).toEqual(["agent-remote"]);
    } finally {
      await mounted.unmount();
    }
  });

  it("keeps one host's read marks off another host's same-id card", async () => {
    const attention = { status: "idle" as const, requiresAttention: true, attentionReason: "finished" as const, lastUserMessageAt: at(1), updatedAt: at(1) };
    const local = createFakePaseo({
      agents: [makeAgent({ id: "agent-dup", workspaceId: "ws-shared", ...attention })],
      workspaces: [makeWorkspace({ id: "ws-shared" })],
    });
    const remote = createFakePaseo({
      agents: [makeAgent({ id: "agent-dup", workspaceId: "ws-shared", ...attention })],
      workspaces: [makeWorkspace({ id: "ws-shared" })],
    });
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo], [REMOTE, remote.paseo]]);
    const mark = vi.fn(async () => [{ agentId: "agent-dup", readAt: at(2) }]);
    setReadMarksLoader(mark);
    const mounted = mount(local);
    await mounted.render();
    try {
      mounted.current.refreshReads();
      await act(async () => {
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
      // The installation's mark answers for the local daemon only: the remote
      // host's same-id card is still waiting, and its store never asked.
      expect(mounted.current.lanes.done.cards.filter((card) => card.id === "agent-dup").map((card) => card.hostId)).toEqual([LOCAL]);
      expect(mounted.current.lanes.review.cards.filter((card) => card.id === "agent-dup").map((card) => card.hostId)).toEqual([REMOTE]);
      expect(mark).toHaveBeenCalledTimes(1);
    } finally {
      setReadMarksLoader(null);
      await mounted.unmount();
    }
  });

  it("omits a host whose client cannot be borrowed, and adds it back on reconnect", async () => {
    const local = localFake();
    const remote = remoteFake();
    const beforeRelease = vi.fn();
    hostState.hosts = [
      { serverId: LOCAL, label: "Here", status: "online" },
      { serverId: REMOTE, label: "Remote", status: "online" },
    ];
    // The host list is a moment ahead of the client table: borrowing throws.
    hostState.clients = new Map<string, unknown>([[LOCAL, local.paseo]]);
    const mounted = mount(local, undefined, beforeRelease);
    await mounted.render();
    try {
      expect(mounted.current.byId.has("local-agent")).toBe(true);
      expect(mounted.current.byId.has("remote-running")).toBe(false);
      // Healthy local work is unaffected while the remote is skipped.
      const localBefore = local.calls.filter((call) => call.method === "agents.ref.refresh").length;
      mounted.current.resolveParent("local-agent", LOCAL);
      await act(async () => {
        for (let index = 0; index < 12; index += 1) await Promise.resolve();
      });
      expect(local.calls.filter((call) => call.method === "agents.ref.refresh").length).toBe(localBefore + 1);
      // The status changes, then the client is available: the host comes back.
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "offline" },
      ];
      await mounted.rerender();
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "online" },
      ];
      hostState.clients.set(REMOTE, remote.paseo);
      await mounted.rerender();
      expect(mounted.current.byId.get("remote-running")?.hostId).toBe(REMOTE);
    } finally {
      await mounted.unmount();
    }
    // The linger reaches this installation's client only, never the borrowed one.
    expect(beforeRelease).toHaveBeenCalled();
    expect(beforeRelease.mock.calls.every(([api]) => api === local.paseo)).toBe(true);
  });

  it("drops an offline host's cards and brings them back when it reconnects", async () => {
    const { remote, mounted } = twoHosts();
    await mounted.render();
    try {
      expect(mounted.current.byId.has("remote-running")).toBe(true);
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "offline" },
      ];
      await mounted.rerender();
      expect(mounted.current.byId.has("remote-running")).toBe(false);
      expect(mounted.current.byId.has("local-agent")).toBe(true);
      // The dropped host's subscriptions are released, not left streaming.
      expect(remote.openSubscriptions()).toBe(0);
      hostState.hosts = [
        { serverId: LOCAL, label: "Here", status: "online" },
        { serverId: REMOTE, label: "Remote", status: "online" },
      ];
      await mounted.rerender();
      expect(mounted.current.byId.get("remote-running")?.hostId).toBe(REMOTE);
      // The reconnected host's list is asked again.
      expect(remote.calls.filter((call) => call.method === "agents.list").length).toBeGreaterThan(1);
    } finally {
      await mounted.unmount();
    }
  });
});
