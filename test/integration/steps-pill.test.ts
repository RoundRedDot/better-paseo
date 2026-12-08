/**
 * The Agent steps pill goes up before its chat opens (`watchAgentPills`):
 * the daemon's list must take the one-shot request as sent (sort, page,
 * background workspaces) without opening a persistent subscription (#94).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connect, createPrivateDaemon, installDirectoryPlugin, listAllAgents, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { watchAgentPills, type TimelineLevelControl } from "../../client/timeline-level-control";

vi.mock("react-native", () => import("../unit/helpers/rn-mock"));

const PROVIDER = "bp-lanes";
const providerDir = path.resolve(__dirname, "lane-provider");

describe.skipIf(!paseoBin())("agent steps pills from the daemon's agent list", () => {
  let daemon: PrivateDaemon;
  let connection: Connection;
  let other: Connection;
  let cwd: string;

  beforeAll(async () => {
    daemon = await createPrivateDaemon();
    await daemon.start();
    await installDirectoryPlugin(daemon, providerDir, PROVIDER);
    cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    connection = await connect(daemon.host, "better-paseo-integration-pills");
    // The agents come from another device, as a schedule or a phone would start them.
    other = await connect(daemon.host, "better-paseo-integration-other");
  }, 600_000);

  afterAll(async () => {
    await other?.close();
    await connection?.close();
    await daemon?.dispose();
  }, 120_000);

  function recorder() {
    const requests: [string, string][] = [];
    const control: TimelineLevelControl = { request: (agentId, workspaceId) => { requests.push([agentId, workspaceId]); }, remove() {} };
    return { requests, control };
  }

  async function workspaceOf(agentId: string): Promise<string> {
    const agent = (await listAllAgents(other.api, { includeBackground: true })).find((candidate) => candidate.id === agentId);
    expect(agent?.workspaceId).toBeTruthy();
    return agent!.workspaceId!;
  }

  it("gives existing agents (including in background workspaces) their pills from the one-shot first page without subscribing", async () => {
    const existing = await other.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd, title: "pills: existing", prompt: "hold:200" });
    const background = await other.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd, title: "pills: background", prompt: "hold:20000", background: true });
    const existingWorkspace = await workspaceOf(existing.id);
    const backgroundWorkspace = await workspaceOf(background.id);
    const { requests, control } = recorder();
    const stop = watchAgentPills(connection.api, control);
    try {
      await vi.waitFor(() => {
        expect(requests).toContainEqual([existing.id, existingWorkspace]);
        expect(requests).toContainEqual([background.id, backgroundWorkspace]);
      }, { timeout: 15_000 });

      // No persistent subscription: verify on the same connection that no agent_update frame arrives for a newly created agent.
      const updates: unknown[] = [];
      const off = connection.daemon.subscribeRawMessages((message) => {
        if (message.type === "agent_update") updates.push(message);
      });
      try {
        const before = requests.length;
        const later = await other.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd, title: "pills: later", prompt: "hold:200" });
        // Round-trip barrier on `connection` so any queued daemon push would already have arrived.
        await connection.api.agents.ref(later.id).refresh();
        expect(updates).toEqual([]);
        expect(requests).toHaveLength(before);
      } finally {
        off();
      }
    } finally {
      stop();
    }
  });
});
