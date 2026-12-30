import { createHostClient } from "@getpaseo/client/node";
import { rmSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { agentUpdatesRpc } from "../../shared/agent-updates";
import { pluginCopy } from "./helpers/plugin-copy";
import { createPrivateDaemon, installDirectoryPlugin, paseoBin } from "./helpers/real-daemon";

it.skipIf(!paseoBin())("reads enabled agents before the daemon closes the initiating RPC client", async () => {
  const daemon = await createPrivateDaemon({ cleanEnv: true, config: { daemon: { relay: { enabled: false }, usage: { enabled: false } } } });
  const client = createHostClient(daemon.host, { clientType: "cli", clientId: "bp-agent-updates", reconnect: { enabled: false } });
  let plugin: string | undefined;
  try {
    plugin = pluginCopy(undefined);
    await daemon.start();
    await installDirectoryPlugin(daemon, plugin);
    await client.connect();
    const enabled = (await client.getProvidersSnapshot()).entries.filter((entry) => entry.enabled);
    expect(enabled.length).toBeGreaterThan(0);
    const read = async (action: "status" | "check") => agentUpdatesRpc.output.parse(
      await client.invokePluginRpc("better-paseo", agentUpdatesRpc.name, { action }),
    );
    await read("check");
    const result = await vi.waitFor(async () => {
      const current = await read("status");
      expect(current.state).not.toBe("checking");
      return current;
    }, { timeout: 60_000, interval: 300 });
    expect(result.state).toBe("done");
    expect(result.entries.map((row) => row.provider).sort()).toEqual(enabled.map((entry) => entry.provider).sort());
  } finally {
    await client.close();
    await daemon.dispose();
    if (plugin) rmSync(plugin, { recursive: true, force: true });
  }
}, 600_000);
