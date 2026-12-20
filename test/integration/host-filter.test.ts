import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

const OUT = process.env.BP_HOST_FILTER_OUT;
const ID_A = "00000000-0000-4000-8000-0000000000a1";
const ID_B = "00000000-0000-4000-8000-0000000000b1";

/** One finished task on the daemon, stored before it starts. */
async function seedTask(daemon: PrivateDaemon, id: string, title: string, archived = false): Promise<void> {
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
  daemon.writeAgentRecord({ id, provider: "claude", cwd, workspaceId, title, createdAt: at, updatedAt: at, lastUserMessageAt: at, lastStatus: "closed", archivedAt: archived ? at : null });
  await daemon.start();
}

describe.skipIf(!paseoBin() || !webHostAvailable())("the host filter, in the real web client", () => {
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
    plugin = pluginCopy(process.env.BP_HOST_FILTER_PLUGIN_REF);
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

  it("shows only with a second host, shows every host's tasks with their own pills, and narrows to the picked hosts", async () => {
    // B's registry entry, as the app writes it when it connects.
    const second = await connectPage(browser, web.url, b.host);
    // Both private daemons run on this machine under its name: B gets a name of its own, and a badge set in Paseo's
    // host settings to draw its icon alone, in a colour.
    const entryB = {
      ...(await second.page.evaluate(() => JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]")[0])),
      label: "Second host",
      appearance: { color: "emerald", icon: "cloud", badgeDisplay: "icon" },
    };
    await second.page.context().close();

    const { page, serverId, errors } = await connectPage(browser, web.url, a.host, { width: 1600, height: 1000 });
    const shot = async (name: string) => { if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` }); };
    await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
    await allowPlugin(page, 60_000);
    const board = `${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`;
    const hostButton = page.getByTestId("filter-bar-host");
    const cardA = page.getByTestId(`task-card-${ID_A}`);
    const cardB = page.getByTestId(`task-card-${ID_B}`);

    // One host: no host filter, the board's own task only, without a pill.
    await page.goto(board);
    await cardA.waitFor({ timeout: 120_000 }).catch(async (error: unknown) => { await shot("no-own"); throw error; });
    expect(await hostButton.count()).toBe(0);
    expect(await cardB.count()).toBe(0);
    expect(await cardA.getByTestId("task-card-host").count()).toBe(0);

    // A second host configured: the filter shows, and with no pick both hosts' tasks show, each with its own host's pill.
    await page.evaluate((entry) => {
      const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]");
      registry.push(entry);
      localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
    }, entryB);
    const labels = await page.evaluate(() => Object.fromEntries((JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]") as { serverId: string; label?: string }[]).map((entry) => [entry.serverId, entry.label ?? ""])));
    await page.goto(board);
    await allowPlugin(page, 10_000);
    await cardA.waitFor({ timeout: 120_000 });
    await hostButton.waitFor({ timeout: 30_000 });
    await cardB.waitFor({ timeout: 60_000 }).catch(async (error: unknown) => { await shot("no-remote"); throw error; });
    await shot("all-hosts");
    if (OUT) {
      await cardA.screenshot({ path: `${OUT}/card-own.png` });
      await cardB.screenshot({ path: `${OUT}/card-second.png` });
    }
    // A's badge is untouched: its name. B's draws its icon alone, named for assistive tech, in its colour.
    const pillA = cardA.getByTestId("task-card-host");
    const pillB = cardB.getByTestId("task-card-host");
    expect((await pillA.innerText()).trim()).toBe(labels[serverId]);
    expect((await pillB.innerText()).trim()).toBe("");
    expect(await pillB.getAttribute("aria-label")).toBe("Second host");
    const background = (pill: typeof pillA) => pill.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(await background(pillB)).not.toBe(await background(pillA));

    // Pick the second host only: the board's own task leaves.
    // Each host is a pick on or off: a screen reader reads the state off this role.
    const option = (label: string) => page.getByRole("menuitemcheckbox").filter({ hasText: label });
    await hostButton.click();
    expect(await option(labels[entryB.serverId]!).getAttribute("aria-checked")).toBe("false");
    // Each row draws its host's icon in the host's colour, as Paseo's host picker does: B's in emerald's ink, A's (no colour) muted.
    const ink = (label: string) => option(label).locator("svg").first().evaluate((node) => getComputedStyle(node).stroke);
    const emerald = ["rgb(62, 110, 93)", "rgb(108, 174, 150)"];
    expect(emerald).toContain(await ink(labels[entryB.serverId]!));
    expect(emerald).not.toContain(await ink(labels[serverId]!));
    await shot("host-menu");
    // Each row as an agent's: its count of the host's cards on the board. The menu has no Show all row.
    expect((await option(labels[entryB.serverId]!).innerText()).replace(/\s+/g, " ").trim()).toBe(`${labels[entryB.serverId]} 1`);
    expect((await option(labels[serverId]!).innerText()).replace(/\s+/g, " ").trim()).toBe(`${labels[serverId]} 1`);
    expect(await page.getByText(/^Show all$/).count()).toBe(0);
    await option(labels[entryB.serverId]!).click();
    expect(await option(labels[entryB.serverId]!).getAttribute("aria-checked")).toBe("true");
    await page.keyboard.press("Escape");
    await cardA.waitFor({ state: "detached", timeout: 30_000 });
    expect(await cardB.count()).toBe(1);
    await shot("second-only");

    // Checking both restores the unfiltered toolbar without losing either check.
    const summary = page.getByTestId("desktop-toolbar-search-summary");
    await summary.waitFor();
    await hostButton.click();
    await option(labels[serverId]!).click();
    await summary.waitFor({ state: "detached" });
    await cardA.waitFor();
    expect(await cardB.count()).toBe(1);
    expect(await option(labels[serverId]!).getAttribute("aria-checked")).toBe("true");
    expect(await option(labels[entryB.serverId]!).getAttribute("aria-checked")).toBe("true");
    await shot("all-checked");

    // Uncheck the second host: only the board's own task stays.
    await option(labels[entryB.serverId]!).click();
    await summary.waitFor();
    await page.keyboard.press("Escape");
    await cardB.waitFor({ state: "detached", timeout: 30_000 });
    await cardA.waitFor({ timeout: 30_000 });
    await shot("own-only");

    // Seed Paseo's own sidebar independently of the plugin's host picker.
    await page.evaluate((id) => {
      localStorage.setItem("sidebar-view", JSON.stringify({ version: 8, state: {
        hostFilters: [id], projectFilters: ["work"], labelFilter: { labels: [""] },
      } }));
    }, serverId);
    await page.reload();
    await cardA.waitFor({ timeout: 30_000 });
    await hostButton.click();
    const remote = option(labels[entryB.serverId]!);
    if (await remote.getAttribute("aria-checked") !== "true") await remote.click();
    const local = option(labels[serverId]!);
    if (await local.getAttribute("aria-checked") === "true") await local.click();
    await page.keyboard.press("Escape");
    await cardB.waitFor({ timeout: 30_000 });
    await cardA.waitFor({ state: "detached", timeout: 10_000 });
    const sidebar = () => page.evaluate(() => JSON.parse(localStorage.getItem("sidebar-view")!).state);
    const initial = await sidebar();
    expect(initial).toMatchObject({ hostFilters: [serverId], projectFilters: ["work"], labelFilter: { labels: [""] } });
    const openMenu = async (label: string) => {
      // Bringing the last lane into view can dismiss a menu during horizontal scrolling.
      await cardB.scrollIntoViewIfNeeded();
      const item = page.getByRole("menuitem", { name: label, exact: true });
      await expect.poll(async () => {
        if (!await item.isVisible()) await cardB.click({ button: "right", position: { x: 8, y: 10 } });
        // Scroll restoration can dismiss a visible menu before its entry is actionable.
        await item.click({ trial: true, timeout: 750 });
        return item.isVisible();
      }, { timeout: 5000 }).toBe(true);
      return item;
    };
    const chooseFocus = async (accept: boolean) => {
      const item = await openMenu("Open and focus host…");
      await shot("focus-menu");
      const answer = page.waitForEvent("dialog", { timeout: 5000 }).then(async (dialog) => {
        const message = dialog.message();
        if (accept) await dialog.accept();
        else await dialog.dismiss();
        return message;
      });
      const [message] = await Promise.all([answer, item.click()]);
      expect(message).toContain("Second host");
      expect(message).toContain("project and label filters");
    };
    await chooseFocus(false);
    expect(await sidebar()).toEqual(initial);
    await cardB.waitFor();
    const open = await openMenu("Open");
    await open.click({ timeout: 5000 });
    await page.waitForURL((url) => url.pathname.includes("/h/" + entryB.serverId + "/"), { timeout: 10000 });
    await shot("ordinary-open");
    expect(await sidebar()).toEqual(initial);
    await page.getByTestId("plugin-sidebar-better-paseo-tasks").click({ timeout: 8000 });
    await cardB.waitFor({ timeout: 30_000 });
    expect(await cardA.count()).toBe(0);
    await chooseFocus(true);
    await page.waitForURL((url) => url.pathname.includes("/h/" + entryB.serverId + "/"), { timeout: 10000 });
    await expect.poll(sidebar).toMatchObject({ hostFilters: [entryB.serverId], projectFilters: [], labelFilter: { labels: [] } });
    await page.getByTestId("plugin-sidebar-better-paseo-tasks").click({ timeout: 8000 });
    await cardB.waitFor({ timeout: 30_000 });
    expect(await cardA.count()).toBe(0);
    await shot("focus-return");
    expect(errors).toEqual([]);
  }, 600_000);
  it("unarchives a task on the second host without touching the same id on the board's host", async () => {
    await installDirectoryPlugin(b, path.resolve(__dirname, "lane-provider"), "bp-lanes");
    const remote = await connect(b.host);
    try {
      const workspace = await remote.api.workspaces.open({ cwd: path.join(b.home, "work") });
      const agent = await workspace.agents.create({
        config: { provider: "bp-lanes/lanes" }, title: "Archived on the second host", prompt: "hold:300",
      });
      expect((await agent.waitForFinish(30_000)).status).toBe("idle");
      await agent.archive();
      expect((await agent.refresh())?.agent.archivedAt).toBeTruthy();
      await seedTask(a, agent.id, "Same id on the board's host", true);
      const own = await connect(a.host);
      try {
        expect((await own.api.agents.ref(agent.id).refresh())?.agent.archivedAt).toBeTruthy();
        const second = await connectPage(browser, web.url, b.host);
        const entry = {
          ...(await second.page.evaluate(() => JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]")[0])),
          label: "Second host",
        };
        await second.page.context().close();

        const { page, serverId, errors } = await connectPage(browser, web.url, a.host, { width: 2000, height: 1000 });
        try {
          await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
          await allowPlugin(page, 60_000);
          await page.evaluate((entry) => {
            const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]");
            registry.push(entry);
            localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
          }, entry);
          await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
          await allowPlugin(page, 10_000);
          const ownCard = page.getByTestId(`task-card-${agent.id}`).filter({ hasText: "Same id on the board's host" });
          await ownCard.waitFor({ timeout: 30_000 });
          await page.getByTestId("filter-bar-host").click();
          await page.getByRole("menuitemcheckbox").filter({ hasText: "Second host" }).click();
          await page.keyboard.press("Escape");
          await ownCard.waitFor({ state: "detached", timeout: 30_000 });
          const card = page.getByTestId(`task-card-${agent.id}`).filter({ hasText: "Archived on the second host" });
          await card.hover({ timeout: 30_000 });
          const button = card.getByTestId("task-card-unarchive");
          await button.waitFor({ timeout: 5_000 });
          await button.click();
          await vi.waitFor(async () => {
            const snapshot = await agent.refresh();
            expect(snapshot).not.toBeNull();
            expect(snapshot?.agent.archivedAt ?? null).toBeNull();
          }, { timeout: 30_000 });
          expect((await own.api.agents.ref(agent.id).refresh())?.agent.archivedAt).toBeTruthy();
          expect(errors).toEqual([]);
        } finally {
          await page.context().close();
        }
      } finally {
        await own.close();
      }
    } finally {
      await remote.close();
    }
  }, 360_000);

  it("opens a file link in another host's task conversation preview on that host", async () => {
    await installDirectoryPlugin(b, path.resolve(__dirname, "footer-provider"), "bp-footer");
    // The user's deployments carry Better Paseo on every host, so the second host's own copy draws its timeline rows.
    await paseo(["plugin", "install", plugin, "--home", b.home], 600_000);
    await b.restart();
    const remoteCwd = path.join(b.home, "remote-work");
    fs.mkdirSync(remoteCwd, { recursive: true });
    const report = "remote-report.md";
    fs.writeFileSync(path.join(remoteCwd, report), "# Remote report\n\nBody from the second host");
    const remote = await connect(b.host);
    let agentId: string;
    try {
      agentId = (await remote.api.agents.create({
        config: { provider: "bp-footer/footer" }, cwd: remoteCwd, title: "Remote file link",
        prompt: "reply:见[报告](remote-report.md) runcmd:60000",
      })).id;
    } finally {
      await remote.close();
    }
    const second = await connectPage(browser, web.url, b.host);
    const entry = {
      ...(await second.page.evaluate(() => JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]")[0])),
      label: "Second host",
    };
    await second.page.context().close();
    const { page, serverId, errors } = await connectPage(browser, web.url, a.host, { width: 1600, height: 1000 });
    try {
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.evaluate((entry) => {
        const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]");
        registry.push(entry);
        localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
      }, entry);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      const card = page.getByTestId(`task-card-${agentId}`);
      await card.waitFor({ timeout: 120_000 });
      await card.click();
      await page.getByTestId("detail-chat-open").click({ timeout: 10_000 });
      const chat = page.getByTestId("detail-chat");
      const link = chat.getByRole("link", { name: path.join(remoteCwd, report), exact: true });
      await link.waitFor({ timeout: 30_000 });
      await link.click();
      const floating = page.getByTestId("sidebar-file-panel").getByTestId("details-floating");
      await floating.waitFor({ timeout: 5_000 });
      await floating.getByText("Remote report", { exact: true }).waitFor({ timeout: 5_000 });
      expect(errors).toEqual([]);
    } finally {
      await page.context().close();
    }
  }, 240_000);

});
