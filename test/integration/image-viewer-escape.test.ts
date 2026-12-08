import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

const runnable = Boolean(paseoBin()) && webHostAvailable();
// Use a real non-tiny synthetic PNG (existing repo icon) so the thumbnail frame has non-zero layout dimensions.
const SYNTHETIC_PNG = fs.readFileSync(path.resolve(__dirname, "../../assets/icon.png"));

describe.skipIf(!runnable)("fullscreen image viewer Escape handling while agent is running (#107)", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let daemon: PrivateDaemon;
  let connection: Connection;
  let browser: Browser;
  let plugin: string;
  let cwd: string;

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "lane-provider"), "bp-lanes");
    plugin = pluginCopy(process.env.BP_IMAGE_ESC_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, "sample.png"), SYNTHETIC_PNG);
    connection = await connect(daemon.host, "bp-image-esc");
    browser = await launchChrome();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await connection?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  async function agentStatus(agentId: string): Promise<string | undefined> {
    const listed = await connection.api.agents.list();
    return listed.entries.find((entry) => entry.agent.id === agentId)?.agent.status;
  }

  it("closes fullscreen image on Escape without interrupting a running agent, then allows Escape to interrupt once closed", async () => {
    // Turn 1: emit an assistant message referencing the synthetic local image via translation-test-echo
    const agent = await connection.api.agents.create({
      config: { provider: "bp-lanes/lanes" },
      cwd,
      title: "Image Esc test",
      prompt: "translation-test-echo ![Sample](sample.png)",
    });
    await expect.poll(() => agentStatus(agent.id), { timeout: 15_000 }).toBe("idle");

    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host);
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
      await allowPlugin(page, 20_000);

      // Wait for the timeline image thumbnail to render
      const openBtn = page.getByTestId("timeline-image-frame").getByRole("button", { name: "Open the image full screen" }).first();
      await openBtn.waitFor({ timeout: 30_000 });

      // Start turn 2 that stays running until interrupted
      void agent.run("wait").catch(() => {});
      await expect.poll(() => agentStatus(agent.id), { timeout: 15_000 }).toBe("running");

      // Open fullscreen image viewer
      await openBtn.click();
      const closeBtn = page.getByRole("button", { name: "Close the image" });
      await closeBtn.waitFor({ timeout: 10_000 });

      // Press Escape: must close image viewer ONLY, agent must stay running
      await page.keyboard.press("Escape");
      await closeBtn.waitFor({ state: "hidden", timeout: 10_000 });
      await page.waitForTimeout(500);
      expect(await agentStatus(agent.id)).toBe("running");
      // Now that the image viewer is closed, pressing Escape again should interrupt the running agent
      await page.keyboard.press("Escape");
      await expect.poll(() => agentStatus(agent.id), { timeout: 10_000 }).toBe("idle");

      expect(errors.filter((error) => !/favicon|Failed to load resource/i.test(error))).toEqual([]);
    } finally {
      await page.close();
    }
  }, 180_000);
});
