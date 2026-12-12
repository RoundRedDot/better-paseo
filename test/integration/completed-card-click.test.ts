import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

describe.skipIf(!paseoBin() || !webHostAvailable())("opening a completed card in the Tasks board", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let daemon: PrivateDaemon;
  let browser: Browser;
  let plugin: string;
  let id: string;
  const title = "Stored without a prompt";

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "lane-provider"), "bp-lanes");
    plugin = pluginCopy(process.env.BP_CARD_CLICK_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd);
    const setup = await connect(daemon.host);
    try {
      id = (await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title })).id;
    } finally {
      await setup.close();
    }
    await daemon.restart();
    browser = await launchChrome();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it("keeps the clicked card in done throughout history restoration", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1800, height: 1050 });
    const statuses: string[] = [];
    const pending: Array<() => void> = [];
    let holdRestore = true;
    let storedReply = false;
    let clicked = false;
    const port = new URL(`ws://${daemon.host}`).port;
    await page.routeWebSocket((url) => url.port === port, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((frame) => {
        if (clicked && typeof frame === "string") {
          const { message } = JSON.parse(frame);
          // Since Paseo 0.19 a stored timeline can be read without starting the agent.
          if (message?.type === "fetch_agent_timeline_response" && message.payload.agent?.id === id
            && message.payload.agent.status === "closed" && !message.payload.error) storedReply = true;
          const agent = message?.type === "agent_update" && message.payload.kind === "upsert" ? message.payload.agent : null;
          if (agent?.id === id && statuses.at(-1) !== agent.status) statuses.push(agent.status);
        }
        // Keep FIFO ordering across all three lane subscriptions and the detail requests.
        if (holdRestore && (pending.length > 0 || storedReply || statuses.at(-1) === "idle")) pending.push(() => socket.send(frame));
        else socket.send(frame);
      });
    });
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await allowPlugin(page, 20_000);
    const card = page.getByTestId("lane-done").getByTestId(`task-card-${id}`);
    await card.waitFor();

    try {
      // Keep the whole trajectory: checking the final DOM alone misses done -> running -> done.
      const trace = await page.evaluateHandle((id) => {
        const lanes: string[] = [];
        function sample() {
          const card = document.querySelector(`[data-testid="task-card-${id}"]`);
          const lane = card?.closest('[data-testid^="lane-surface-"]')?.getAttribute("data-testid") ?? "missing";
          if (lanes.at(-1) !== lane) lanes.push(lane);
        }
        sample();
        const observer = new MutationObserver(sample);
        observer.observe(document.body, { childList: true, subtree: true });
        return lanes;
      }, id);
      clicked = true;
      await card.click();
      await expect.poll(() => pending.length, { timeout: 15_000 }).toBeGreaterThan(0);
      if (storedReply) expect(statuses).toEqual([]);
      else expect(statuses).toEqual(["initializing", "idle"]);
      // Model a slow restore so the desktop board has time to paint its deferred lane update.
      await page.waitForTimeout(1500);
      holdRestore = false;
      for (const send of pending.splice(0)) send();
      await page.getByTestId("detail-title").filter({ hasText: title }).waitFor();
      await card.waitFor();
      expect(await trace.jsonValue()).toEqual(["lane-surface-done"]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
