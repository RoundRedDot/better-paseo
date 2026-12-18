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
import { IMAGE_PADDING } from "../../client/ui/element-image";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";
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
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd, title: "table sticky", prompt: "table:60-wide" });
    await settle(agent.id);
    // Enough after the table for the timeline to scroll its end up to the top.
    await connection.api.agents.ref(agent.id).send("table:30");
    await settle(agent.id);

    browser = await launchChrome();
    const connected = await connectPage(browser, web.url, daemon.host, { width: 1400, height: 900 });
    page = connected.page;
    errors = connected.errors;
    await page.goto(`${web.url}/h/${connected.serverId}/agent/${agent.id}`);
    await allowPlugin(page);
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

  it("wraps long prose beside a linked hash without horizontal scrolling", async () => {
    const frame = page.getByTestId("markdown-table-frame").first();
    const dimensions = await frame.evaluate((element) => {
      const cells = Array.from(element.querySelectorAll<HTMLElement>('[data-table-cell-column="1"]'));
      let scroll = element.parentElement!;
      while (!/auto|scroll/.test(getComputedStyle(scroll).overflowX)) scroll = scroll.parentElement!;
      scroll.scrollLeft = scroll.scrollWidth;
      const offset = scroll.scrollLeft;
      scroll.scrollLeft = 0;
      return {
        offset,
        hash: element.querySelectorAll<HTMLElement>('[data-table-cell-column="0"]').item(cells.length - 1).innerText,
        heights: cells.slice(1).map((cell) => cell.offsetHeight),
        widths: cells.map((cell) => cell.offsetWidth),
      };
    });
    expect(dimensions.hash).toContain("4b4e47e584");
    expect(dimensions.offset).toBe(0);
    expect(new Set(dimensions.widths).size).toBe(1);
    expect(Math.max(...dimensions.heights)).toBeGreaterThan(dimensions.heights[0]! + 2);
  });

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

  it("keeps selected cells and their menu pinned while the timeline scrolls, until a click elsewhere", async () => {
    const start = await scrollTableTo(page, (await place(page))!.scroller + 200);
    const menu = page.locator('[aria-label="Copy selected cell"]');
    const cell = page.locator('[data-testid="markdown-table-cell"][data-table-cell-row="2"][data-table-cell-column="0"]').first();
    // At the cell's place on screen: Playwright's own dblclick may scroll the page first. The
    // host's timeline still nudges its scroller as the cell is picked, which once closed the menu.
    const box = (await cell.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await menu.waitFor({ state: "visible", timeout: 5_000 });
    // Lifted like the hover menu: the ring and, outside it, the floating shadow.
    await page.waitForTimeout(400);
    const shadow = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="table-selection-menu-animation"]')!).boxShadow);
    expect(shadow.split(/,(?![^(]*\))/).length, shadow).toBe(2);
    // A wheel over the table, then the table carried well under the timeline's top.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(300);
    expect(await menu.isVisible(), "menu after the wheel").toBe(true);
    let at = await scrollTableTo(page, start.scroller - 600);
    expect(await menu.isVisible(), "menu after the scroll").toBe(true);
    const menuTop = (await menu.boundingBox())!.y;
    expect(Math.abs(menuTop - (at.scroller + GAP)), `menu ${menuTop}, scroller ${at.scroller}`).toBeLessThanOrEqual(TOLERANCE + 1);
    // A press on the timeline's own scrollbar is a scroll as well.
    const bar = await page.evaluate(() => {
      const corner = document.querySelector('[data-testid="table-sticky-corner"]')!;
      let scroller: HTMLElement | null = corner.parentElement!.parentElement;
      while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) {
        scroller = scroller.parentElement;
      }
      const rect = scroller!.getBoundingClientRect();
      const width = scroller!.offsetWidth - scroller!.clientWidth;
      return width > 0 ? { x: rect.right - width / 2, y: rect.top + rect.height / 2 } : null;
    });
    if (bar) {
      await page.mouse.click(bar.x, bar.y);
      await page.waitForTimeout(200);
      expect(await menu.isVisible(), "menu after a scrollbar press").toBe(true);
    }
    at = (await place(page))!;
    expect(Math.abs(at.corner.top - (at.scroller + GAP)), "still pinned").toBeLessThanOrEqual(TOLERANCE);
    // The pinned menu's entries answer the pointer as the hover menu's do.
    const fill = () => menu.evaluate((element) => getComputedStyle(element).backgroundColor);
    const rest = await fill();
    await menu.hover();
    // The web host may commit the hover fill on a later animation frame.
    await menu.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.waitForTimeout(250);
    const hovered = await fill();
    expect(hovered, `at rest ${rest}`).not.toBe(rest);
    // The fill sits as far from the frame's top as from its bottom.
    const gaps = await menu.evaluate((element) => {
      const frame = element.closest('[data-testid="table-selection-menu-animation"]')!.getBoundingClientRect();
      const entry = element.getBoundingClientRect();
      return { top: entry.top - frame.top, bottom: frame.bottom - entry.bottom };
    });
    expect(Math.abs(gaps.top - gaps.bottom), JSON.stringify(gaps)).toBeLessThanOrEqual(0.5);
    if (process.env.BP_TABLE_SHOT) {
      const shown = (await menu.boundingBox())!;
      await page.screenshot({ path: process.env.BP_TABLE_SHOT, clip: { x: Math.max(0, shown.x - 40), y: Math.max(0, shown.y - 30), width: 420, height: 100 } });
    }
    if (process.env.BP_TABLE_SHOT) {
      const shown = (await menu.boundingBox())!;
      await page.screenshot({ path: process.env.BP_TABLE_SHOT, clip: { x: Math.max(0, shown.x - 40), y: Math.max(0, shown.y - 30), width: 420, height: 120 } });
    }
    // A click anywhere else drops the cells and the menu.
    await page.mouse.click(box.x + box.width / 2, at.scroller + 200);
    await menu.waitFor({ state: "detached", timeout: 5_000 });
  });

  it("raises no page errors", () => {
    expect(errors.filter((error) => !/favicon|Failed to load resource/.test(error))).toEqual([]);
  });

  it("copies the header and nonconsecutive selected rows without selection highlights", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await scrollTableTo(page, (await place(page))!.scroller + 200);
    const frame = page.getByTestId("markdown-table-frame").first();
    const cell = (row: number) => frame.locator(`[data-table-cell-row="${row}"][data-table-cell-column="0"]`);
    const size = await frame.evaluate((element) => {
      const rows = Array.from(element.querySelectorAll('[data-table-cell-column="0"]'));
      const height = [0, 1, 4].reduce((sum, row) => sum + rows[row]!.parentElement!.getBoundingClientRect().height, 0);
      // The picture is the frame's inside; its border is redrawn as a hairline on the edge.
      const { borderLeftWidth, borderRightWidth } = getComputedStyle(element);
      return {
        width: Math.ceil((element as HTMLElement).offsetWidth - parseFloat(borderLeftWidth) - parseFloat(borderRightWidth)),
        height: Math.ceil(height),
        scale: Math.max(2, devicePixelRatio),
      };
    });
    const rowBackground = (row: number) => cell(row).evaluate((node) => getComputedStyle(node.parentElement!).backgroundColor);
    const rowBackgrounds = [await rowBackground(0), await rowBackground(1), await rowBackground(4)];
    expect(rowBackgrounds[1]).not.toBe(rowBackgrounds[2]);
    const original = await cell(1).evaluate((node) => getComputedStyle(node).backgroundColor);
    await cell(4).dblclick();
    const modifier = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
    await cell(1).click({ modifiers: [modifier] });
    expect(await cell(1).evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(original);

    const capture = await page.evaluateHandle(() => {
      const decode = HTMLImageElement.prototype.decode;
      const rows: string[][] = [];
      const rowFills: string[] = [];
      const cellFills: string[] = [];
      HTMLImageElement.prototype.decode = function () {
        const prefix = "data:image/svg+xml;charset=utf-8,";
        if (this.src.startsWith(prefix)) {
          const svg = new DOMParser().parseFromString(decodeURIComponent(this.src.slice(prefix.length)), "image/svg+xml");
          for (const cell of svg.querySelectorAll<HTMLElement>('[data-table-cell-column="0"]')) {
            const row = cell.parentElement!;
            rows.push(Array.from(row.children, (child) => child.textContent ?? ""));
            rowFills.push(row.style.backgroundColor);
            cellFills.push(cell.style.backgroundColor);
          }
        }
        return decode.call(this);
      };
      return { rows, rowFills, cellFills, restore: () => { HTMLImageElement.prototype.decode = decode; } };
    });
    try {
      const imageButton = page.getByTestId("table-selection-menu-row").getByRole("button", { name: "Copy as image" });
      await imageButton.click();
      await imageButton.waitFor({ state: "detached" });
      expect(await capture.evaluate(({ rows, rowFills, cellFills }) => ({ rows, rowFills, cellFills }))).toEqual({
        rows: [["Name", "Value"], ["row 1", "value 1"], ["row 4", "value 4"]],
        rowFills: rowBackgrounds, cellFills: [original, "", ""],
      });
      const png = await page.evaluate(async ({ padding, scale }) => {
        const items = await navigator.clipboard.read();
        const item = items.find((candidate) => candidate.types.includes("image/png"));
        if (!item) return null;
        const image = await createImageBitmap(await item.getType("image/png"));
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const alpha = (x: number, y: number) => context.getImageData(Math.round(x), Math.round(y), 1, 1).data[3];
        const size = {
          width: image.width, height: image.height,
          outside: alpha(0, 0),
          // A task card's resting shadow (0 1px 2px) just under the bottom edge.
          shadow: alpha(image.width / 2, image.height - padding * scale + 1),
          inside: alpha((padding + 3) * scale, image.height / 2),
        };
        image.close();
        return size;
      }, { padding: IMAGE_PADDING, scale: size.scale });
      expect(png?.outside).toBe(0);
      expect(png?.inside).toBe(255);
      expect(png?.shadow).toBeGreaterThan(0);
      expect(png?.shadow).toBeLessThan(255);
      expect(png).toMatchObject({
        width: Math.round((size.width + 2 * IMAGE_PADDING) * size.scale),
        height: Math.round((size.height + 2 * IMAGE_PADDING) * size.scale),
      });
    } finally {
      await capture.evaluate(({ restore }) => restore());
      await capture.dispose();
    }
  });
});
