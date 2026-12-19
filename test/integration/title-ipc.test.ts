import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createHostClient } from "@getpaseo/client/node";
import { createPaseoApi } from "@getpaseo/client";
import { createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin } from "./helpers/real-daemon";
import { pluginCopy } from "./helpers/plugin-copy";

describe.skipIf(!paseoBin())("Tasks on a password-protected private daemon", () => {
  it("saves the generated title and removes its helper", async () => {
    const password = "synthetic-test-pass"; // gitleaks:allow -- fake key
    const daemon = await createPrivateDaemon({ cleanEnv: true, config: {
      daemon: {
        auth: { password: "$2b$06$2/C6DD9.rSOORxvqW0ZmpO7I6EdpGucoOrznU7ZP7Q6nGWtIiHw2." }, // gitleaks:allow -- fake key
        relay: { enabled: false }, usage: { enabled: false },
      },
    } });
    const client = createHostClient(daemon.host, { password, clientType: "cli", clientId: "bp-title-test", reconnect: { enabled: false } });
    const api = createPaseoApi(client);
    let plugin: string | undefined;
    try {
      await daemon.start();
      await installDirectoryPlugin(daemon, path.resolve(__dirname, "lane-provider"), "bp-lanes");
      plugin = pluginCopy(process.env.BP_TITLE_PLUGIN_REF);
      await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000, {}, true);
      await client.connect();
      const cwd = path.join(daemon.home, "work");
      fs.mkdirSync(cwd);
      const agent = await api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Original" });
      await agent.run("Generate a title", { timeoutMs: 30_000 });
      const title = (action: string, agentId = agent.id) => client.invokePluginRpc("better-paseo", "tasks.title-update", { agentId, action });
      await title("start");
      const result = await vi.waitFor(async () => {
        const state = await title("status") as { state: string };
        expect(state.state).not.toBe("running");
        return state;
      }, { timeout: 75_000, interval: 300 });
      expect(result, JSON.stringify(result)).toMatchObject({ state: "done", title: "done" });
      expect((await agent.refresh())?.agent.title).toBe("done");
      const page = await api.agents.list({ filter: { includeArchived: true, includeBackground: true } });
      expect(page.entries.map(({ agent }) => agent.id)).toEqual([agent.id]);
      const pid = JSON.parse(fs.readFileSync(path.join(daemon.home, "paseo.pid"), "utf8"));
      if (pid.ownerEndpoint) {
        const cli = async (...args: string[]) => JSON.parse(await paseo([...args, "--home", daemon.home, "--json"], 120_000, {}, true));
        const { workspaceId } = await cli("workspace", "create", "--isolation", "managed");
        const { agentId } = await cli("run", "--workspace", workspaceId, "--provider", "bp-lanes/lanes", "--title", "Managed", "hello");
        expect(await client.invokePluginRpc("better-paseo", "tasks.rename", { agentId, title: "Renamed" })).toMatchObject({ ok: true });
        await title("start", agentId);
        await vi.waitFor(async () => {
          const state = await title("status", agentId);
          expect(state, JSON.stringify(state)).toMatchObject({ state: "done", title: "done" });
        }, { timeout: 30_000, interval: 300 });
      }
    } finally {
      await api.dispose();
      await client.close();
      await daemon.dispose();
      if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
    }
  }, 600_000);
});
