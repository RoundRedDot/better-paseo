import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

const OUT = process.env.BP_ALL_HOSTS_OUT;
const ID_A = "00000000-0000-4000-8000-0000000000a1";
const ID_B = "00000000-0000-4000-8000-0000000000b1";

/** One finished task on the daemon, stored before it starts. */
async function seedTask(daemon: PrivateDaemon, id: string, title: string): Promise<void> {
  await daemon.start();
  const cwd = path.join(daemon.home, "work");
  fs.mkdirSync(cwd, { recursive: true });
  const setup = await connect(daemon.host);
  let workspaceId: string;
  try {
    await setup.api.workspaces.open({ cwd });
    workspaceId = (await setup.api.workspaces.list({ filter: { includeBackground: true } })).entries.find((workspace) => workspace.workspaceDirectory === cwd)!.id;
  } finally {
    await setup.close();
  }
  await daemon.stop();
  const at = new Date(Date.now() - 60_000).toISOString();
  daemon.writeAgentRecord({ id, provider: "claude", cwd, workspaceId, title, createdAt: at, updatedAt: at, lastUserMessageAt: at, lastStatus: "closed" });
  await daemon.start();
}

describe.skipIf(!paseoBin() || !webHostAvailable())("the all-hosts board, in the real web client", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let a: PrivateDaemon;
  let b: PrivateDaemon;
  let browser: Browser;
  let plugin: string;

  beforeAll(async () => {
    if (OUT) fs.mkdirSync(OUT, { recursive: true });
    web = await serveWebHost();
    const config = { daemon: { cors: { allowedOrigins: [web.url] } } };
    // Only the board's own host runs the plugin: another host is read through Paseo's client.
    a = await createPrivateDaemon({ config: { ...config, pluginsEnabled: true } });
    b = await createPrivateDaemon({ config });
    await seedTask(a, ID_A, "Task on the board's host");
    await seedTask(b, ID_B, "Task on the second host");
    plugin = pluginCopy(process.env.BP_ALL_HOSTS_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", a.home], 600_000);
    browser = await launchChrome();
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await a?.dispose();
    await b?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it("offers All hosts only with a second host, and then shows that host's tasks with its pill", async () => {
    // B's registry entry, as the app writes it when it connects.
    const second = await connectPage(browser, web.url, b.host);
    const entryB = await second.page.evaluate(() => JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]")[0]);
    await second.page.context().close();

    const { page, serverId, errors } = await connectPage(browser, web.url, a.host, { width: 1600, height: 1000 });
    const shot = async (name: string) => { if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` }); };
    await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
    await allowPlugin(page, 60_000);
    const board = `${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`;
    const more = page.getByTestId("desktop-toolbar-more");
    const menu = page.getByTestId("desktop-more-menu");

    // One host: no toggle, the board's own task only.
    await page.goto(board);
    await page.getByTestId(`task-card-${ID_A}`).waitFor({ timeout: 120_000 }).catch(async (error: unknown) => { await shot("no-own"); throw error; });
    await more.click();
    await menu.waitFor();
    expect(await menu.innerText()).not.toMatch(/All hosts/);
    await page.keyboard.press("Escape");

    // A second host configured: the toggle appears, and turning it on brings B's task with B's pill.
    await page.evaluate((entry) => {
      const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]");
      registry.push(entry);
      localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
    }, entryB);
    await page.goto(board);
    await allowPlugin(page, 10_000);
    await page.getByTestId(`task-card-${ID_A}`).waitFor({ timeout: 120_000 });
    await more.click();
    await menu.waitFor();
    await shot("menu");
    await menu.getByText("All hosts", { exact: true }).click();
    const remote = page.getByTestId(`task-card-${ID_B}`);
    await remote.waitFor({ timeout: 60_000 }).catch(async (error: unknown) => { await shot("no-remote"); throw error; });
    await shot("merged");
    expect(await remote.getByTestId("task-card-host").count()).toBe(1);
    expect(await page.getByTestId(`task-card-${ID_A}`).getByTestId("task-card-host").count()).toBe(1);
    expect(errors).toEqual([]);
  }, 600_000);
});
