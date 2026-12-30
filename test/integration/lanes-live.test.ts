/**
 * Lanes through real turns: a private daemon runs the test provider
 * (`lane-provider/`), and the board follows each task render by render. A
 * card must never pass through a lane its daemon state does not call for:
 * a running task never shows as done, a finished one never as archived.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { connect, createPrivateDaemon, installDirectoryPlugin, listAllAgents, listAllWorkspaces, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { compareWithOracle, oracleLanes } from "./helpers/lane-oracle";
import { mountBoard, type MountedBoard } from "./helpers/mount-board";

vi.mock("react-native", () => import("../unit/helpers/rn-mock"));

const PROVIDER = "bp-lanes";
const providerDir = path.resolve(__dirname, "lane-provider");

describe.skipIf(!paseoBin())("lanes through real turns", () => {
  let daemon: PrivateDaemon;
  let connection: Connection;
  let other: Connection;
  let board: MountedBoard;
  let cwd: string;
  let count = 0;
  let storedId: string;

  beforeAll(async () => {
    // Its agent tools let a task hand work off to another and wait on it (the provider's `spawn`).
    daemon = await createPrivateDaemon({ config: { daemon: { mcp: { injectIntoAgents: true } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, providerDir, PROVIDER);
    cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    const setup = await connect(daemon.host, "better-paseo-restore-setup");
    try {
      const stored = await setup.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd, title: "Stored without a prompt" });
      storedId = stored.id;
    } finally {
      await setup.close();
    }
    await daemon.restart();
    connection = await connect(daemon.host, "better-paseo-integration-board");
    // Another device: reads and stops land on the board from outside, as from a phone.
    other = await connect(daemon.host, "better-paseo-integration-other");
    board = await mountBoard(connection.api);
    await board.until((current) => expect(current.ready).toBe(true));
  }, 600_000);

  afterAll(async () => {
    await board?.unmount();
    await other?.close();
    await connection?.close();
    await daemon?.dispose();
  }, 120_000);

  async function start(prompt: string, options: { parent?: PaseoAgentHandle; background?: boolean } = {}): Promise<PaseoAgentHandle> {
    count += 1;
    const handle = await other.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd, title: `lanes ${count}: ${prompt}`, prompt, ...(options.parent ? { parent: options.parent } : null), ...(options.background ? { background: true } : null) });
    return handle;
  }

  const card = (id: string) => board.current.byId.get(id);
  const lane = (id: string, expected: string, status?: string) => board.until(() => {
    expect(card(id)?.lane).toBe(expected);
    if (status) expect(card(id)?.status).toBe(status);
  }, 30_000);
  /** Its lanes since its card first showed on the board. */
  const path_ = (id: string) => board.history(id);

  it("keeps a stored task without a prompt in done while reading its history", async () => {
    await lane(storedId, "done");
    const workspaces = await connection.api.workspaces.list();
    const before = await connection.api.agents.list();
    const settledBefore = new Set(before.entries.filter(({ agent }) => agent.status === "idle" || agent.status === "closed").map(({ agent }) => agent.id));
    expect(settledBefore.has(storedId)).toBe(true);
    // Paseo 0.18 loaded a stored task to read its history: `ensureAgentLoaded` emitted initializing,
    // then idle, before it answered. Since 0.19 (upstream #11410) a stored timeline is served
    // without loading the task, and no update comes. The read's answer reaches `other` before the
    // board's connection has necessarily seen those updates, so the read is closed by a barrier:
    // a metadata write on the same task, made after the answer. The daemon queues each task's
    // updates to a connection in order (agent-updates-service `enqueueAgentUpdate`, per agent id),
    // and the load's updates were queued before the answer, so on the board's connection the
    // barrier comes after all of them. `setMetadata` never loads a stored task (it writes the
    // record) and moves the task's `updatedAt`, which the card shows: the board drawing that
    // `updatedAt` has drawn every update before it.
    const BARRIER = "better-paseo.test.history-read";
    const token = `${storedId}:${Date.now()}`;
    const expected: string[] = [];
    const states: string[] = [];
    const seen: { barrier: { index: number; updatedAt: string } | null } = { barrier: null };
    const off = connection.daemon.subscribeRawMessages((message) => {
      if (message.type !== "agent_update") return;
      const p = message.payload;
      if (p.kind !== "upsert" || p.agent.id !== storedId) return;
      if (!seen.barrier && p.agent.metadata?.[BARRIER] === token) seen.barrier = { index: states.length, updatedAt: p.agent.updatedAt };
      states.push(p.agent.status);
      expected.push(oracleLanes([p.agent], workspaces.entries, settledBefore).get(storedId)!.lane);
    });
    try {
      const fetched = await other.api.agents.ref(storedId).timeline.refetch({ direction: "tail", projection: "projected", limit: 12 });
      // The read answers with the stored task, settled, which the board puts in done.
      expect(fetched.error).toBeNull();
      expect(fetched.agent?.id).toBe(storedId);
      expect(oracleLanes([fetched.agent!], workspaces.entries, settledBefore).get(storedId)?.lane).toBe("done");
      await other.api.agents.ref(storedId).setMetadata({ [BARRIER]: token });
      await board.until(() => expect(seen.barrier).not.toBeNull());
      const closed = seen.barrier!;
      await board.until(() => expect(card(storedId)?.timing.updatedAt).toBe(closed.updatedAt));
      const read = states.slice(0, closed.index);
      if (read.length > 0) {
        // The host loads a task to read it: the whole load, initializing then idle, came before the barrier.
        expect(read.every((value) => value === "initializing" || value === "idle")).toBe(true);
        expect(read.indexOf("initializing")).toBeGreaterThanOrEqual(0);
        expect(read.lastIndexOf("idle")).toBeGreaterThan(read.indexOf("initializing"));
      }
      // Loaded or not, every update up to the barrier is one the board puts in done, and the card never left it.
      expect(expected.slice(0, closed.index + 1).every((value) => value === "done")).toBe(true);
      expect(card(storedId)?.lane).toBe("done");
      expect(path_(storedId)).toEqual(["done"]);
      await other.api.agents.ref(storedId).send("hold:1500");
      await lane(storedId, "running");
      await lane(storedId, "review");
    } finally {
      off();
    }
  });

  it("shows a new task running, then in review once its turn ends", async () => {
    const task = await start("hold:2500");
    await lane(task.id, "running", "running");
    expect(card(task.id)?.autoReadTimeline).toBe(true);
    await lane(task.id, "review", "unread");
    expect(path_(task.id)).toEqual(["running", "review"]);
  });

  it("asks for input in needs input, and goes on running once answered", async () => {
    const task = await start("hold:300 ask hold:1500");
    await lane(task.id, "needs_input", "needs_input");
    const permission = card(task.id)!.permission!;
    expect(permission.kind).toBe("tool");
    await other.api.agents.ref(task.id).respondToPermission({ requestId: permission.requestId, response: { behavior: "allow" } });
    await lane(task.id, "running");
    await lane(task.id, "review", "unread");
    expect(path_(task.id)).toEqual(["running", "needs_input", "running", "review"]);
  });

  it("puts a failed turn in review as failed", async () => {
    const task = await start("hold:500 fail");
    await lane(task.id, "review", "failed");
    expect(path_(task.id)).toEqual(["running", "review"]);
  });

  it("takes a stopped task out of running", async () => {
    const task = await start("wait");
    await lane(task.id, "running");
    await other.daemon.cancelAgent(task.id);
    await board.until(() => expect(["review", "done"]).toContain(card(task.id)?.lane), 30_000);
    expect(path_(task.id).slice(0, 1)).toEqual(["running"]);
    expect(path_(task.id)).not.toContain("archived");
  });

  it("moves a task read on another device to done, and back to running on its next prompt", async () => {
    const task = await start("hold:300");
    await lane(task.id, "review");
    await other.daemon.clearAgentAttention(task.id);
    await lane(task.id, "done", "done");
    await other.api.agents.ref(task.id).send("hold:2000");
    await lane(task.id, "running");
    await lane(task.id, "review", "unread");
    expect(path_(task.id)).toEqual(["running", "review", "done", "running", "review"]);
  });

  it("archives a task into the archived lane only when it is archived", async () => {
    const task = await start("hold:300");
    await lane(task.id, "review");
    await other.api.agents.ref(task.id).archive();
    await lane(task.id, "archived", "archived");
    expect(path_(task.id)).toEqual(["running", "review", "archived"]);
  });

  it("keeps a failed parent running until its last child stops", async () => {
    const parent = await start("hold:500 fail");
    await lane(parent.id, "review", "failed");
    const first = await start("wait", { parent });
    const last = await start("wait", { parent });
    await lane(first.id, "running");
    await lane(last.id, "running");
    await lane(parent.id, "running", "running");
    await other.daemon.cancelAgent(first.id);
    await board.until(() => expect(card(first.id)?.lane).not.toBe("running"), 30_000);
    expect(card(parent.id)).toMatchObject({ lane: "running", waitingOnSubtasks: true, failedWhileWaiting: true });
    await other.daemon.cancelAgent(last.id);
    await lane(parent.id, "review", "failed");
    expect(path_(parent.id)).toEqual(["running", "review", "running", "review"]);
  });

  it("keeps a parent running while its subtask runs, then puts both in review", async () => {
    const parent = await start("hold:200");
    await lane(parent.id, "review");
    const child = await start("hold:3000", { parent });
    await lane(child.id, "running");
    await lane(parent.id, "running");
    expect(card(parent.id)?.waitingOnSubtasks).toBe(true);
    await lane(child.id, "review");
    await lane(parent.id, "review");
    expect(path_(child.id)).toEqual(["running", "review"]);
  });

  it("keeps a task running while it waits on a task it handed off, and reviews it once the wait ends", async () => {
    // The task starts another through Paseo's agent tools, asks to hear when it finishes, and ends its
    // turn: idle and unread, with nothing on the board linking the two but the daemon's `waitingOn`.
    const task = await start("spawn");
    const spawnedTitle = `spawned by lanes ${count}: spawn`;
    const spawnedCard = () => board.current.lanes.running.cards.find((candidate) => candidate.title === spawnedTitle);
    await board.until(() => expect(spawnedCard()).toBeDefined(), 30_000);
    const spawned = spawnedCard()!;
    await board.until(() => expect(card(task.id)).toMatchObject({ lane: "running", waitingOn: 1, parent: null }), 30_000);
    expect(card(spawned.id)?.parent).toBeNull();
    const [raw] = (await listAllAgents(other.api, {})).filter(({ id }) => id === task.id);
    expect(raw).toMatchObject({ status: "idle", requiresAttention: true, waitingOn: 1 });
    const expected = oracleLanes([raw!], await listAllWorkspaces(other.api));
    expect(compareWithOracle(new Map([[task.id, card(task.id)!]]), expected, 86_400_000)).toEqual([]);
    // It stays: the daemon sends nothing more until the handed-off task settles.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(card(task.id)?.lane).toBe("running");
    await other.daemon.cancelAgent(spawned.id);
    await lane(task.id, "review");
    expect(card(task.id)?.waitingOn ?? 0).toBe(0);
    expect(path_(task.id)).toEqual(["running", "review"]);
  });

  it("never shows a background agent, and keeps its parent running while it runs", async () => {
    const parent = await start("hold:200");
    await lane(parent.id, "review");
    // Don't spend the helper's running window waiting for an unrelated create RPC.
    const orphan = await start("hold:3000", { background: true });
    const helper = await start("hold:3000", { parent, background: true });
    await lane(parent.id, "running");
    expect(card(parent.id)?.waitingOnSubtasks).toBe(true);
    await lane(parent.id, "review");
    // Both ran the same hold, and the board recorded every render since either was created.
    expect(board.everShown(helper.id)).toBe(false);
    expect(board.everShown(orphan.id)).toBe(false);
    // The helper stays reachable as the parent's subtask, for Stop and details.
    expect(card(parent.id)?.children.map((child) => child.id)).toContain(helper.id);
  });

  it("shows a dispatched background worker with its own workspace and no Paseo parent", async () => {
    const requester = await start("hold:200");
    await lane(requester.id, "review");
    const workerCwd = path.join(daemon.home, "dispatched-worker");
    fs.mkdirSync(workerCwd);
    const worker = await other.api.agents.create({
      config: { provider: `${PROVIDER}/lanes` }, cwd: workerCwd, title: "Dispatched worker", prompt: "hold:4000", background: true,
      labels: { "paseo-bots.asked-in": requester.id, "paseo-bots.session-role": "dispatched-worker" },
    });
    try {
      const agent = (await listAllAgents(other.api, { includeBackground: true })).find(({ id }) => id === worker.id);
      expect(agent?.labels?.["paseo.parent-agent-id"]).toBeUndefined();
      expect(agent?.workspaceId).toBeTruthy();
      const workspace = (await listAllWorkspaces(other.api)).find(({ id }) => id === agent?.workspaceId);
      expect(workspace?.background).toBe(true);
      const { entries: defaultEntries } = await other.daemon.fetchAgents({ page: { limit: 200 } });
      expect(defaultEntries.map(({ agent }) => agent.id)).not.toContain(worker.id);
      const { entries: inclusiveEntries } = await other.daemon.fetchAgents({ filter: { includeBackground: true }, page: { limit: 200 } });
      const rawWorker = { background: true, labels: { "paseo-bots.session-role": "dispatched-worker" } };
      expect(inclusiveEntries.find(({ agent }) => agent.id === worker.id)?.agent).toMatchObject(rawWorker);
      expect((await other.daemon.fetchAgent(worker.id))?.agent).toMatchObject(rawWorker);
      expect(oracleLanes([agent!], [workspace!]).get(worker.id)).toMatchObject({ hidden: false, parentId: null });
      await board.until((current) => {
        expect(current.lanes.running.cards.find(({ id }) => id === worker.id)).toMatchObject({
          parent: null, location: { workspaceId: workspace?.id },
        });
        expect(card(requester.id)?.lane).toBe("review");
        expect(current.workspaces.map(({ id }) => id)).toContain(workspace!.id);
      }, 3_000);
      // The daemon suppresses attention for background agents.
      await lane(worker.id, "done");
      await worker.archive();
      await lane(worker.id, "archived");
      expect(path_(worker.id)).toEqual(["running", "done", "archived"]);
      const settled = await listAllAgents(other.api, { includeBackground: true, includeArchived: true });
      const expected = oracleLanes(settled.filter(({ id }) => id === worker.id), await listAllWorkspaces(other.api));
      expect(compareWithOracle(new Map([[worker.id, card(worker.id)!]]), expected, 86_400_000)).toEqual([]);
    } finally {
      if (card(worker.id)?.lane === "running") await paseo(["agent", "stop", worker.id, "--home", daemon.home]);
    }
  });

  it("moves the tasks of an archived workspace to archived", async () => {
    const dir = path.join(daemon.home, "work-archived");
    fs.mkdirSync(dir, { recursive: true });
    count += 1;
    const task = await other.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd: dir, title: `lanes ${count}: archived workspace`, prompt: "hold:300" });
    await lane(task.id, "review");
    const workspaceId = card(task.id)!.location.workspaceId!;
    await paseo(["workspace", "archive", workspaceId, "--home", daemon.home]);
    await board.until(() => expect(["archived", undefined]).toContain(card(task.id)?.lane), 30_000);
    expect(path_(task.id).filter((value) => value !== "-")).not.toContain("done");
  });

  it("keeps many concurrent tasks in their lanes", async () => {
    const tasks = await Promise.all(Array.from({ length: 12 }, (_, index) => start(`hold:${1500 + index * 100}`)));
    await board.until(() => {
      for (const task of tasks) expect(card(task.id)?.lane).toBe("review");
    }, 60_000);
    for (const task of tasks) expect(path_(task.id)).toEqual(["running", "review"]);
  });
});
