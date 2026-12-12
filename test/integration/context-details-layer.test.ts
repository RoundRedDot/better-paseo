import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

const OUT = process.env.BP_CONTEXT_LAYER_OUT;

/**
 * The context ring's details card opens downwards past the card's bottom edge.
 * The lane's own rows under the card (the filter hint, the next card) come
 * later in the list; the card must still paint over them while it shows.
 */
describe.skipIf(!paseoBin() || !webHostAvailable())("the context details card, in the real web client", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let daemon: PrivateDaemon;
  let browser: Browser;
  let plugin: string;
  let ringId: string;

  beforeAll(async () => {
    if (OUT) fs.mkdirSync(OUT, { recursive: true });
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "lane-provider"), "bp-lanes");
    plugin = pluginCopy(process.env.BP_CONTEXT_LAYER_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd);
    const setup = await connect(daemon.host);
    try {
      const parent = await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Ring task", prompt: "usage:250 wait" });
      ringId = parent.id;
      await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Child", parent, prompt: "wait" });
      // The ring shows while a turn runs. The search below hides this one, so the lane shows its filter hint under the ring's card.
      await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Other task", prompt: "wait" });
    } finally {
      await setup.close();
    }
    browser = await launchChrome();
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it("keeps the whole tip visible over wrapped pills and the filter hint, inside the lane", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1600, height: 1000 });
    await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
    await allowPlugin(page, 60_000);
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await allowPlugin(page, 10_000);
    const card = page.getByTestId(`task-card-${ringId}`);
    await card.waitFor({ timeout: 120_000 });
    await page.getByPlaceholder("Search tasks").fill("Ring task");
    const ring = card.getByTestId("task-card-context");
    await ring.waitFor({ timeout: 60_000 }).catch(async (error: unknown) => {
      if (OUT) await page.screenshot({ path: `${OUT}/no-ring.png` });
      throw error;
    });
    const lane = await card.evaluate((node) => node.closest('[data-testid^="lane-surface-"]')?.getAttribute("data-testid")?.slice("lane-surface-".length) ?? null);
    await page.getByTestId(`lane-filter-hint-${lane}`).waitFor({ timeout: 30_000 });
    for (const size of ["short", "long", "wrapped"]) {
      if (size !== "short") {
        // Keep the ring at the end of the simulated model and effort label.
        await card.getByTestId("pill-model").evaluate((pill, width) => {
          pill.style.width = width;
          pill.style.justifyContent = "flex-end";
        }, size === "long" ? "100%" : "70%");
      }
      if (size === "wrapped") {
        // Simulate a model followed by a second line of subtask counts.
        await card.getByTestId("pill-subtasks").evaluate((pill) => { pill.style.width = "40%"; });
      }
      await ring.hover();
      const details = page.getByTestId("task-card-context-details");
      await details.waitFor();
      if (OUT) await page.screenshot({ path: `${OUT}/details-${size}.png` });

      // Check the entire tip, including its right edge and the area below the card. It takes
      // no pointer events, which hit testing would see through, so it takes them for this check only.
      const covered = await page.evaluate(([cardId]) => {
        const card = document.querySelector(`[data-testid="task-card-${cardId}"]`)!.getBoundingClientRect();
        const box = document.querySelector('[data-testid="task-card-context-details"]')!;
        const probe = document.createElement("style");
        probe.textContent = '[data-testid="task-card-context-details"], [data-testid="task-card-context-details"] * { pointer-events: auto !important; }';
        document.head.append(probe);
        const rect = box.getBoundingClientRect();
        const out: string[] = [];
        for (let y = rect.top + 5; y < rect.bottom - 2; y += 6) {
          for (let x = rect.left + 4; x < rect.right - 2; x += 12) {
            const hit = document.elementFromPoint(x, y);
            if (!box.contains(hit)) out.push(`${Math.round(x)},${Math.round(y)} ${hit?.closest("[data-testid]")?.getAttribute("data-testid") ?? hit?.tagName}`);
          }
        }
        probe.remove();
        return { below: rect.bottom > card.bottom, out };
      }, [ringId]);
      expect(covered.below).toBe(true);
      expect(covered.out).toEqual([]);
      await page.mouse.move(0, 0);
      await details.waitFor({ state: "hidden" });
    }
    expect(errors).toEqual([]);
  }, 600_000);
});
