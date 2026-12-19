import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import React from "react";
import TestRenderer from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { providerLane } from "./helpers/lane-oracle";
import { setReadMarksLoader, setSubagentArchiveMarksLoader, setSubagentLoader, setSubagentMarksLoader, setUnreadMarksLoader, useTaskCounts, withSubagentCards } from "../../client/tasks/data";
import { tasksSubagentsRpc } from "../../shared/tasks-rpc";
import { applySubagentUpdate, createSubagentRegistry, createSubagentWatch, type SubagentDescriptor } from "../../server/tasks/provider-subagents";
import { createSubagentMarks } from "../../server/tasks/stop-marks";

import { mountBoard, type MountedBoard } from "./helpers/mount-board";
import { connect, createPrivateDaemon, paseoBin, type Connection } from "./helpers/real-daemon";

vi.mock("react-native", () => import("../unit/helpers/rn-mock"));

it.skipIf(!paseoBin())("tracks a later seed batch through provider completion, failure and an independent read", async () => {
  const daemon = await createPrivateDaemon({ cleanEnv: true });
  let connection: Connection | undefined;
  let board: MountedBoard | undefined;
  let sidebar: TestRenderer.ReactTestRenderer | undefined;
  try {
    const cwd = path.join(daemon.home, "work");
    mkdirSync(cwd);
    await daemon.start();
    const setup = await connect(daemon.host);
    const workspace = await setup.api.workspaces.open({ cwd }).finally(() => setup.close());
    await daemon.stop();
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    for (let index = 0; index < 17; index++) {
      daemon.writeAgentRecord({
        id: randomUUID(), provider: "claude", cwd, workspaceId: workspace.id,
        title: `Settled parent ${index}`, createdAt: old, updatedAt: old, lastUserMessageAt: old, lastStatus: "closed",
      });
    }
    await daemon.start();
    connection = await connect(daemon.host);
    const api = connection.api;
    const seedConnection = connection.daemon;
    const seeds = await seedConnection.fetchAgents({ page: { limit: 200 } });
    expect(seeds.entries).toHaveLength(17);
    const seedOrder = (left: { agent: { id: string } }, right: { agent: { id: string } }) => left.agent.id.localeCompare(right.agent.id);
    const parentId = seeds.entries.sort(seedOrder).at(-1)!.agent.id;
    const now = new Date().toISOString();
    let subagent: SubagentDescriptor = {
      id: "provider-child", parentAgentId: parentId, provider: "claude", title: "General purpose",
      description: null, status: "running", createdAt: now, updatedAt: now, subtitle: null,
    };
    // The seed uses real daemon records with capabilities and subagents supplied by the test provider.
    const listProviderSubagents = vi.fn(async (id: string) => ({ subagents: id === parentId ? [subagent] : [] }));
    const fetchAgent = vi.fn(async (id: string) => {
      const response = await seedConnection.fetchAgent(id);
      return response && { agent: { ...response.agent, capabilities: { supportsStreaming: true } } };
    });
    const seedDaemon = {
      async fetchAgents(options: { page: { limit: number; cursor?: string } }) {
        const page = await seedConnection.fetchAgents(options);
        return { ...page, entries: page.entries.sort(seedOrder).map(({ agent }) => ({ agent: { ...agent, capabilities: { supportsStreaming: true } } })) };
      },
      fetchAgent,
      listProviderSubagents,
      close: async () => {},
    };
    const watch = createSubagentWatch(createSubagentRegistry(), async () => seedDaemon);
    setSubagentLoader(async (since) => tasksSubagentsRpc.output.parse(await watch.read(api, since)));
    let running: number | undefined;
    let review: number | undefined;
    function Counts() {
      const counts = useTaskCounts(api, true);
      running = counts.running;
      review = counts.review;
      return null;
    }
    sidebar = TestRenderer.create(React.createElement(Counts));
    await vi.waitFor(() => expect(running).toBe(2), { timeout: 23_000 });
    expect(fetchAgent).toHaveBeenCalledWith(parentId);
    expect(listProviderSubagents).toHaveBeenCalledWith(parentId);
    // The settled parent sends no agent update when the provider child completes.
    subagent = { ...subagent, status: "completed", updatedAt: new Date().toISOString() };
    applySubagentUpdate(watch.registry, {
      type: "agent.provider_subagents.update",
      payload: { kind: "upsert", subagent },
    });
    await vi.waitFor(() => expect(running).toBe(0), { timeout: 18_000 });
    board = await mountBoard(api, { archived: false, doneWindow: "all" });
    await board.until((current) => {
      expect(current.lanes.running.cards).toEqual([]);
      expect(withSubagentCards(current.lanes).running.cards).toEqual([]);
    }, 3_000);
    const updatedAt = new Date().toISOString();
    subagent = { ...subagent, status: "failed", updatedAt };
    applySubagentUpdate(watch.registry, { type: "agent.provider_subagents.update", payload: { kind: "upsert", subagent } });
    const check = (seen?: string) => board!.until(current => {
      const lane = providerLane(subagent.status, updatedAt, seen);
      expect(withSubagentCards(current.lanes)[lane].cards.find(card => card.id === subagent.id))
        .toMatchObject({ readable: !seen, status: "failed" });
      expect(current.byId.get(parentId)?.lane).toBe("review");
      expect(review).toBe(seen ? 1 : 2);
    }, 22_000);
    await check();
    const key = parentId + "/" + JSON.stringify([subagent.id, updatedAt]);
    const marksStore = createSubagentMarks(path.join(daemon.home, "tasks-subagent-marks.json"));
    setSubagentMarksLoader(() => marksStore.snapshot());
    await marksStore.markRead(key);
    expect(await board.current.refreshMarks?.("subagent")).toBe(true);
    await check(updatedAt);
    // Keeping unread returns the subagent card to review; archiving moves it out of active lanes into archived.
    await marksStore.markUnread(key);
    expect(await board.current.refreshMarks?.("subagent")).toBe(true);
    await board.until((current) => {
      const lane = providerLane(subagent.status, updatedAt, updatedAt, { unread: true });
      expect(withSubagentCards(current.lanes)[lane].cards.find((card) => card.id === subagent.id))
        .toMatchObject({ readable: true, status: "failed" });
      expect(review).toBe(2);
    }, 10_000);
    await marksStore.archive(key);
    expect(await board.current.refreshMarks?.("subagent")).toBe(true);
    await board.until((current) => {
      const lane = providerLane(subagent.status, updatedAt, updatedAt, { archived: true });
      expect(withSubagentCards(current.lanes, { showArchived: true })[lane].cards.find((card) => card.id === subagent.id))
        .toMatchObject({ archived: "agent", status: "archived" });
      const hiddenBoard = withSubagentCards(current.lanes, { showArchived: false });
      expect(hiddenBoard.done.cards.find((card) => card.id === subagent.id)).toBeUndefined();
      expect(hiddenBoard.archived.cards.find((card) => card.id === subagent.id)).toBeUndefined();
      expect(review).toBe(0);
    }, 10_000);
  } finally {
    sidebar?.unmount();
    await board?.unmount();
    setReadMarksLoader(null);
    setUnreadMarksLoader(null);
    setSubagentArchiveMarksLoader(null);
    setSubagentMarksLoader(null);
    setSubagentLoader(null);
    await connection?.close();
    await daemon.dispose();
  }
});
