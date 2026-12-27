import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

describe.skipIf(!paseoBin() || !webHostAvailable())("Agent steps composer pill", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let daemon: PrivateDaemon;
  let browser: Browser;
  let plugin: string;
  let id: string;

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "lane-provider"), "bp-lanes");
    plugin = pluginCopy(undefined);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd);
    const setup = await connect(daemon.host);
    try {
      id = (await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Review export", prompt: "translation-test-echo Export ready" })).id;
    } finally {
      await setup.close();
    }
    browser = await launchChrome();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it("changes the level from the pill and reflects the selection when reopened", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1600, height: 900 });
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page, 60_000);
      const pill = page.getByLabel(/^(Agent steps|工作过程)$/);
      await pill.click({ timeout: 30_000 });
      const menu = page.getByTestId("timeline-level-menu");
      const detailed = menu.getByRole("radio", { name: /^(Detailed|详细)/ });
      await detailed.click();
      await menu.waitFor({ state: "hidden" });
      await expect.poll(() => pill.textContent()).toMatch(/Detailed|详细/);
      await pill.click();
      await expect.poll(() => detailed.getAttribute("aria-checked")).toBe("true");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
