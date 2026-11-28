/**
 * A tall table's copy control pinned to the top of the host's timeline, in
 * the installed app's real web client. The browser pins it (`position:
 * sticky`), so any ancestor between the table and the timeline's scroller
 * that clips (`overflow`) would quietly stop it; only the host's real layout
 * shows that. A private daemon runs this checkout of the plugin and the test
 * provider (`footer-provider/`), whose `table:<rows>` step writes the table.
 *
 * Needs Paseo (the app's `app-dist` web build and its CLI) and Google Chrome;
 * skipped without them. `BP_TABLE_PLUGIN_REF=<commit>` installs that commit's
 * plugin instead of this checkout.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright-core";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";
import { pluginCopy } from "./helpers/plugin-copy";

const PROVIDER = "bp-footer";
const providerDir = path.resolve(__dirname, "footer-provider");
/** `STICKY_CORNER_GAP` in `markdown/render/table.tsx`. */
const GAP = 8;
/** `FLOAT.control`. */
const CONTROL = 30;
const TOLERANCE = 1;

const runnable = Boolean(paseoBin()) && webHostAvailable();

interface Place {
  /** The timeline scroller's top on the page. */
  scroller: number;
  /** The table's own view, the copy control's container. */
  table: { top: number; bottom: number };
  corner: { top: number; bottom: number };
}

/** Where the table, its corner control and the scroller holding them sit now; null before the table draws. */
function place(page: Page): Promise<Place | null> {
  return page.evaluate(() => {
    const corner = document.querySelector('[data-testid="table-sticky-corner"]');
    const table = corner?.parentElement;
    if (!corner || !table) return null;
    let scroller: HTMLElement | null = table.parentElement;
    while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) {
      scroller = scroller.parentElement;
    }
    if (!scroller) return null;
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    };
    return { scroller: scroller.getBoundingClientRect().top, table: box(table), corner: box(corner) };
  });
}

/**
 * Scrolls the timeline until the table's top is at `top` on the page. The
 * host's list may run either way, so each step corrects by what it moved.
 */
async function scrollTableTo(page: Page, top: number): Promise<Place> {
  let sign = 1;
  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await place(page);
    if (!before) throw new Error("table not drawn");
    const delta = before.table.top - top;
    if (Math.abs(delta) < 1) return before;
    await page.evaluate(({ delta }) => {
      const corner = document.querySelector('[data-testid="table-sticky-corner"]')!;
      let scroller: HTMLElement | null = corner.parentElement!.parentElement;
      while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) {
        scroller = scroller.parentElement;
      }
      scroller!.scrollTop += delta;
    }, { delta: delta * sign });
    await page.waitForTimeout(150);
    const after = await place(page);
    if (after && Math.abs(after.table.top - top) > Math.abs(delta)) sign = -sign;
  }
  const last = await place(page);
  if (!last) throw new Error("table not drawn");
  return last;
}

describe.skipIf(!runnable)("a table's copy control pinned in the real web client's timeline", () => {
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
    plugin = pluginCopy(process.env.BP_TABLE_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    connection = await connect(daemon.host, "better-paseo-table-sticky");
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd, title: "table sticky", prompt: "table:60" });
    await settle(agent.id);
    // Enough after the table for the timeline to scroll its end up to the top.
    await connection.api.agents.ref(agent.id).send("table:30");
    await settle(agent.id);

    browser = await launchChrome();
    const connected = await connectPage(browser, web.url, daemon.host, { width: 1400, height: 900 });
    page = connected.page;
    errors = connected.errors;
    await page.goto(`${web.url}/h/${connected.serverId}/agent/${agent.id}`);
    await page.locator('[data-testid="table-sticky-corner"]').first().waitFor({ state: "attached", timeout: 120_000 });
    await page.waitForTimeout(2_000);
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await connection?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }, 120_000);

  it("stays at the table's corner while the table's top is in view", async () => {
    const start = (await place(page))!;
    const at = await scrollTableTo(page, start.scroller + 200);
    expect(Math.abs(at.corner.top - at.table.top), `corner ${at.corner.top}, table ${at.table.top}`).toBeLessThanOrEqual(TOLERANCE);
  });

  it("pins under the timeline's top while the table passes under it", async () => {
    const start = (await place(page))!;
    for (const above of [100, 600, 1200]) {
      const at = await scrollTableTo(page, start.scroller - above);
      expect(Math.abs(at.corner.top - (at.scroller + GAP)), `${above} above: corner ${at.corner.top}, scroller ${at.scroller}`).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it("leaves with the table's end, never past it", async () => {
    const start = await scrollTableTo(page, (await place(page))!.scroller + 200);
    const height = start.table.bottom - start.table.top;
    // The table's end is 10 under the timeline's top: less room than the control needs.
    const at = await scrollTableTo(page, start.scroller + 10 - height);
    expect(Math.abs(at.table.bottom - (at.scroller + 10)), "scrolled to the table's end").toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(at.corner.bottom - at.table.bottom), `corner ${at.corner.bottom}, table end ${at.table.bottom}`).toBeLessThanOrEqual(TOLERANCE);
    expect(at.corner.bottom - at.corner.top).toBeCloseTo(CONTROL, 0);
  });

  it("raises no page errors", () => {
    expect(errors.filter((error) => !/favicon|Failed to load resource/.test(error))).toEqual([]);
  });
});
