/**
 * The work card's tooltip in the installed app's real web client: a pointer
 * resting on the card's title brings up the turn's tool calls by kind. The
 * host draws every timeline row in its own stacking context and may clip
 * it, which unit tests cannot show; this test reads what the page paints at
 * the tooltip's place. A private daemon runs this checkout of the plugin
 * and the test provider (`footer-provider/`).
 *
 * Needs Paseo (the app's `app-dist` web build and its CLI) and Google Chrome;
 * skipped without them. `BP_TIP_PLUGIN_REF=<commit>` installs that commit's
 * plugin instead of this checkout.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright-core";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";
import { pluginCopy } from "./helpers/plugin-copy";

const PROVIDER = "bp-footer";
const providerDir = path.resolve(__dirname, "footer-provider");
const TITLE = /^Work · \d+ steps? · 4 tool calls$/;

const runnable = Boolean(paseoBin()) && webHostAvailable();

describe.skipIf(!runnable)("work card, in the real web client", () => {
  let daemon: PrivateDaemon;
  let connection: Connection;
  let browser: Browser;
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let plugin: string;
  let page: Page;
  let errors: string[];

  async function settle(agentId: string) {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const listed = JSON.parse(await paseo(["ls", "-a", "--json", "--host", daemon.host])) as Array<{ id: string; status: string }>;
      if (listed.find((agent) => agent.id === agentId)?.status === "idle") return;
    }
    throw new Error(`agent ${agentId} never settled`);
  }

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, providerDir, PROVIDER);
    plugin = pluginCopy(process.env.BP_TIP_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    connection = await connect(daemon.host, "better-paseo-work-kind-tip");
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd, title: "work kind tip",
      prompt: "reply:First_host_row" });
    await settle(agent.id);

    browser = await launchChrome();
    const connected = await connectPage(browser, web.url, daemon.host, { width: 1700, height: 900 });
    page = connected.page;
    errors = connected.errors;
    await page.goto(`${web.url}/h/${connected.serverId}/agent/${agent.id}`);
    await allowPlugin(page);
    // Establish a separate lease holder before the work card mounts. A single turn
    // can put both the work and its details layer in the same row on Paseo 0.21.
    await page.getByText("First host row", { exact: true }).first().waitFor();
    await connection.api.agents.ref(agent.id).send("failcmd read:a.txt read:b.txt cmd reply:carded");
    await settle(agent.id);
    await page.getByText(TITLE).first().waitFor({ timeout: 120_000 }).catch(async (error: unknown) => {
      const debug = process.env.BP_WEB_HOST_DEBUG;
      if (debug) await page.screenshot({ path: path.join(debug, "work-kind-tip-missing.png") });
      throw new Error(`${String(error)}; page: ${(await page.locator("body").innerText()).slice(-600)}`);
    });
    await page.waitForTimeout(1_000);
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await connection?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }, 120_000);

  it("keeps the work title medium and the counts regular", async () => {
    const title = page.getByText(TITLE).first();
    expect(await title.evaluate((node) => getComputedStyle(node).fontWeight)).toBe("500");
    expect(await title.getByText(/steps? · 4 tool calls$/).evaluate((node) => getComputedStyle(node).fontWeight)).toBe("400");
  });

  it("lists the calls by kind over everything else, and closes when the pointer leaves", async () => {
    const title = page.getByText(TITLE).first();
    const box = (await title.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const tip = page.locator('[data-testid="work-kind-tip"]');
    await tip.waitFor({ timeout: 5_000 });
    expect(await tip.innerText()).toMatch(/^Failed 1\s*·\s*File I\/O 2\s*·\s*Command 1$/);

    // The whole bubble is in the window, clear of the title, and nothing paints over it.
    if (process.env.BP_WEB_HOST_DEBUG) await page.screenshot({ path: path.join(process.env.BP_WEB_HOST_DEBUG, "work-kind-tip.png") });
    const placed = await tip.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      // The bubble lets the pointer through; take hits for the probe only.
      const probe = element.ownerDocument.createElement("style");
      probe.textContent = '[data-testid="hover-tip"], [data-testid="hover-tip"] * { pointer-events: auto !important; }';
      element.ownerDocument.head.append(probe);
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      probe.remove();
      return { top: rect.top, bottom: rect.bottom, height: rect.height, covered: !element.contains(hit) };
    });
    expect(placed.covered).toBe(false);
    expect(placed.height).toBeLessThanOrEqual(24);
    expect(placed.top).toBeGreaterThanOrEqual(0);
    expect(placed.bottom).toBeLessThanOrEqual(900);
    expect(placed.bottom <= box.y || placed.top >= box.y + box.height).toBe(true);

    await page.mouse.move(5, 5);
    await tip.waitFor({ state: "detached", timeout: 5_000 });
    expect(errors).toEqual([]);
  });

  it("folds the failed command into the × N work card pill, shows '1 failed' on hover, and opens details pre-filtered to Failed", async () => {
    expect(await page.getByText("exit 1").count()).toBe(0);
    const pill = page.getByTestId("work-failed-pill").first();
    expect((await pill.innerText()).trim()).toBe("1");
    const pillStyle = await pill.evaluate((el) => {
      const s = getComputedStyle(el);
      return { borderTopWidth: s.borderTopWidth, borderTopStyle: s.borderTopStyle, backgroundColor: s.backgroundColor };
    });
    expect(pillStyle.borderTopWidth).toBe("0px");
    expect(pillStyle.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    const pillBox = (await pill.boundingBox())!;
    await page.mouse.move(pillBox.x + pillBox.width / 2, pillBox.y + pillBox.height / 2);
    const failedTip = page.getByTestId("work-failed-tip");
    await failedTip.waitFor({ timeout: 5_000 });
    expect((await failedTip.innerText()).trim()).toBe("1 failed");
    expect(await page.locator('[data-testid="work-kind-tip"]').count()).toBe(0);
    await pill.click();
    const sidebar = page.getByTestId("details-side");
    await sidebar.waitFor({ timeout: 5_000 });
    expect(await page.getByTestId("work-filter:failed").getAttribute("aria-selected")).toBe("true");
    const visibleSteps = await page.getByTestId("work-step-cell").evaluateAll((cells) =>
      cells.filter((cell) => getComputedStyle(cell).display !== "none").length);
    expect(visibleSteps).toBe(1);
    await pill.click();
    await sidebar.waitFor({ state: "detached", timeout: 5_000 });
    await page.mouse.move(5, 5);
    expect(errors).toEqual([]);
  });

  it("restores work panel width when the saved drag width reaches the limit", async () => {
    await page.getByText(TITLE).first().click();
    const panel = page.getByTestId("details-side");
    const width = async () => (await panel.boundingBox())!.width;
    const handle = panel.getByTestId("details-side-edge");
    await handle.hover();
    const initial = await width();
    const edge = (await handle.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(5, edge.y + edge.height / 2);
    await page.mouse.up();
    await expect.poll(width).toBeGreaterThan(initial);
    await panel.getByRole("button", { name: "Widen panel" }).click();
    await panel.getByRole("button", { name: "Restore panel width" }).click();
    await expect.poll(width).toBe(initial);
    await panel.getByRole("button", { name: "Close details" }).click();
    await panel.waitFor({ state: "detached" });
    expect(errors).toEqual([]);
  });

  it("opens work details while the original host row is hidden but still mounted", async () => {
    const title = page.getByText(TITLE).first();
    const sidebar = page.getByTestId("details-side");
    await title.click();
    await sidebar.waitFor({ timeout: 5_000 });
    const owner = await sidebar.evaluateHandle((panel) => {
      const layer = panel.closest('[data-testid="details-layer"]')!;
      return layer.closest('[data-plugin-row], [data-message-id]') ?? layer.parentElement!;
    });
    const work = title.locator('xpath=ancestor::*[@data-bcworkdetails][1]');
    const carriesWork = await work.evaluate((card, row) => row.contains(card), owner);
    expect(carriesWork).toBe(false);
    await title.click();
    await sidebar.waitFor({ state: "detached", timeout: 5_000 });

    // The host can keep rows from an inactive pane mounted under display: none.
    // Keep the original owner mounted to distinguish this from normal unmount handover.
    await owner.evaluate((row) => (row as HTMLElement).style.setProperty("display", "none"));
    try {
      await title.click();
      expect(await work.getAttribute("aria-pressed")).toBe("true");
      await expect.poll(() => sidebar.evaluate((panel) => {
        const rect = panel.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return panel.contains(hit);
      }, undefined, { timeout: 1_000 }), { timeout: 5_000 }).toBe(true);
      await page.getByTestId("work-step-list").waitFor({ timeout: 5_000 });
      expect(errors).toEqual([]);
    } finally {
      await owner.evaluate((row) => (row as HTMLElement).style.removeProperty("display"));
      await owner.dispose();
    }
  });
});
