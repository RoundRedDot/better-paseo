import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Browser, Locator, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

const runnable = Boolean(paseoBin()) && webHostAvailable();
const MAX_URL_CHARS = 2 * 1024 * 1024;
/** Screenshots go here when set. */
const EVIDENCE = process.env.BP_IMAGE_MENU_EVIDENCE;

/** A synthetic RGB noise PNG: noise does not compress, so its size is about width × height × 3. */
function noisePng(width: number, height: number, seed: number): Buffer {
  let state = seed >>> 0;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let index = 0; index < raw.length; index++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    raw[index] = index % (width * 3 + 1) === 0 ? 0 : state >>> 24;
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Keeps every right click's event, caught on its way down; once dispatch is
 * over, `defaultPrevented` says whether a page listener took it from the
 * browser, even one that stopped it from bubbling.
 */
async function watchContextMenus(page: Page) {
  await page.evaluate(() => {
    const state = window as unknown as { __menus: Event[]; __drags: number };
    state.__menus = [];
    state.__drags = 0;
    window.addEventListener("contextmenu", (event) => state.__menus.push(event), true);
    window.addEventListener("dragstart", () => { state.__drags += 1; }, true);
  });
}

/** Whether the latest right click was taken from the browser; throws when there was no new one. */
async function lastMenuPrevented(page: Page) {
  const [count, prevented] = await page.evaluate(() => {
    const menus = (window as unknown as { __menus: Event[] }).__menus;
    return [menus.length, menus.at(-1)?.defaultPrevented] as const;
  });
  expect(count).toBeGreaterThan(menusSeen);
  menusSeen = count;
  return prevented;
}
let menusSeen = 0;
const dragStarts = (page: Page) => page.evaluate(() => (window as unknown as { __drags: number }).__drags);

/** The `<img>` React Native Web puts under each chat thumbnail, in order. */
const thumbnailSources = (page: Page) => page.getByTestId("timeline-image-frame").locator("img")
  .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).getAttribute("src") ?? ""));

/** Whether `url` still loads. Each dead one logs a failed load, which the error check expects. */
async function blobAlive(page: Page, url: string) {
  const alive = await page.evaluate((target) => fetch(target).then(() => true, () => false), url);
  if (!alive) deadProbes += 1;
  return alive;
}
let deadProbes = 0;

/** The viewer picture's translate and scale, read from its transformed box. */
async function viewerTransform(page: Page) {
  return page.getByTestId("image-viewer-layer").locator("img").evaluate((image) => {
    const box = (image.parentElement as HTMLElement).parentElement as HTMLElement;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(box).transform);
    return { x: matrix.e, y: matrix.f, scale: matrix.a };
  });
}

/**
 * Opens the viewer from `frame` and waits for its picture to be laid out:
 * before that the viewer has no geometry, and it takes no press.
 */
async function openViewer(page: Page, frame: Locator) {
  await frame.click();
  const picture = page.getByTestId("image-viewer-layer").locator("img");
  await expect.poll(async () => (await picture.boundingBox())?.width ?? 0, { timeout: 10_000 }).toBeGreaterThan(100);
}

/** What the pointer hits at the viewer's centre: the picture, or the canvas behind it. */
async function viewerHit(page: Page) {
  return page.getByTestId("image-viewer-layer").evaluate((layer) => {
    const bounds = layer.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    const picture = layer.querySelector("img")?.parentElement ?? null;
    return { onPicture: Boolean(hit && picture?.contains(hit)), x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  });
}

describe.skipIf(!runnable)("chat images keep the browser's image menu", () => {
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
    plugin = pluginCopy(process.env.BP_IMAGE_MENU_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    // Two images whose data URIs are longer than a URL may be, and one that is not.
    fs.writeFileSync(path.join(cwd, "wide.png"), noisePng(1100, 620, 1));
    fs.writeFileSync(path.join(cwd, "tall.png"), noisePng(620, 1100, 2));
    fs.writeFileSync(path.join(cwd, "small.png"), noisePng(96, 64, 3));
    if (EVIDENCE) fs.mkdirSync(EVIDENCE, { recursive: true });
    connection = await connect(daemon.host, "bp-image-menu");
    browser = await launchChrome();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await connection?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it("leaves a right click on a chat image, thumbnail or full screen, to the browser, and keeps the rest", async () => {
    for (const name of ["wide.png", "tall.png"]) {
      expect(fs.readFileSync(path.join(cwd, name)).toString("base64").length).toBeGreaterThan(MAX_URL_CHARS);
    }
    const agent = await connection.api.agents.create({
      config: { provider: "bp-lanes/lanes" },
      cwd,
      title: "Image menu test",
      prompt: "translation-test-echo Plain words before the pictures.\n\n![Wide](wide.png)\n\n![Tall](tall.png)\n\n![Small](small.png)\n\nClosing words after the pictures.",
    });
    await expect.poll(async () => (await connection.api.agents.list()).entries.find((entry) => entry.agent.id === agent.id)?.agent.status,
      { timeout: 15_000 }).toBe("idle");

    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host);
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
      await allowPlugin(page, 20_000);
      const frames = page.getByTestId("timeline-image-frame");
      await expect.poll(() => frames.count(), { timeout: 30_000 }).toBe(3);
      await watchContextMenus(page);

      // Long data URIs are shown through short blob URLs, the short one as it is.
      await expect.poll(async () => (await thumbnailSources(page)).map((src) => src.slice(0, 5)), { timeout: 10_000 })
        .toEqual(["blob:", "blob:", "data:"]);
      const [wideBlob] = await thumbnailSources(page);

      // A right click on a thumbnail stays with the browser; the reply menu does not open.
      const wide = frames.nth(0);
      await wide.scrollIntoViewIfNeeded();
      await wide.click({ button: "right" });
      expect(await lastMenuPrevented(page)).toBe(false);
      expect(await page.getByTestId("reply-block-menu").count()).toBe(0);
      if (EVIDENCE) await page.screenshot({ path: path.join(EVIDENCE, "thumbnail-right-click.png") });

      // A right click on the reply's words still opens the reply menu; with Shift it is the browser's.
      // The prompt and the title show the same words, so take the ones beside the images.
      const reply = page.locator("div", { has: frames.first(), hasText: "Closing words after the pictures." }).last();
      const words = reply.getByText("Closing words after the pictures.", { exact: true });
      await words.click({ button: "right" });
      expect(await lastMenuPrevented(page)).toBe(true);
      await page.getByTestId("reply-block-menu").first().waitFor({ state: "attached", timeout: 5_000 });
      if (EVIDENCE) await page.screenshot({ path: path.join(EVIDENCE, "text-right-click-reply-menu.png") });
      await page.keyboard.press("Escape");
      await page.getByTestId("reply-block-menu").first().waitFor({ state: "detached", timeout: 5_000 });
      await page.keyboard.down("Shift");
      await words.click({ button: "right" });
      await page.keyboard.up("Shift");
      expect(await lastMenuPrevented(page)).toBe(false);
      expect(await page.getByTestId("reply-block-menu").count()).toBe(0);

      // Full screen: the picture, not the canvas behind it, is under the pointer, and keeps the browser's menu.
      const layer = page.getByTestId("image-viewer-layer");
      await openViewer(page, wide);
      await expect.poll(() => layer.locator("img").getAttribute("src")).toBe(wideBlob);
      const centre = await viewerHit(page);
      expect(centre.onPicture).toBe(true);
      await page.mouse.click(centre.x, centre.y, { button: "right" });
      expect(await lastMenuPrevented(page)).toBe(false);
      expect(await layer.count()).toBe(1);
      if (EVIDENCE) await page.screenshot({ path: path.join(EVIDENCE, "viewer-right-click.png") });

      // A press on the picture keeps it open; zoom, then a drag pans by exactly the pointer's travel.
      await page.mouse.click(centre.x, centre.y);
      expect(await layer.count()).toBe(1);
      const zoomIn = page.getByRole("button", { name: "Zoom in" });
      for (let step = 0; step < 3; step++) await zoomIn.click();
      const before = await viewerTransform(page);
      expect(before.scale).toBeGreaterThan(1.9);
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down();
      await page.mouse.move(centre.x + 30, centre.y + 20, { steps: 6 });
      await page.mouse.move(centre.x + 60, centre.y + 40, { steps: 6 });
      await page.mouse.up();
      const after = await viewerTransform(page);
      expect(after.x - before.x).toBeCloseTo(60, 0);
      expect(after.y - before.y).toBeCloseTo(40, 0);
      expect(await dragStarts(page)).toBe(0);
      await page.getByRole("button", { name: "Reset zoom" }).click();

      // The next image gets its own blob URL; leaving it revokes that one, not the thumbnail's.
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => layer.locator("img").getAttribute("src"), { timeout: 10_000 }).toMatch(/^blob:/);
      const tallInViewer = await layer.locator("img").getAttribute("src");
      expect(tallInViewer).not.toBe(wideBlob);
      expect(await blobAlive(page, tallInViewer!)).toBe(true);
      await page.keyboard.press("ArrowLeft");
      await expect.poll(() => layer.locator("img").getAttribute("src")).toBe(wideBlob);
      await expect.poll(() => blobAlive(page, tallInViewer!)).toBe(false);
      expect(await blobAlive(page, wideBlob!)).toBe(true);

      // At the fit, a drag down carries the picture away and closes the viewer.
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down();
      await page.mouse.move(centre.x, centre.y + 80, { steps: 8 });
      await page.mouse.move(centre.x, centre.y + 160, { steps: 8 });
      await page.mouse.up();
      await layer.waitFor({ state: "hidden", timeout: 5_000 });
      expect(await blobAlive(page, wideBlob!)).toBe(true);

      // A press on the backdrop, clear of the picture and the buttons, closes it too.
      await openViewer(page, wide);
      const box = (await layer.boundingBox())!;
      await page.mouse.click(box.x + 12, box.y + 12);
      await layer.waitFor({ state: "hidden", timeout: 5_000 });

      // The only failed loads are this test's own probes of revoked URLs: no image ever loads one.
      expect(errors.filter((error) => !/favicon/i.test(error)))
        .toEqual(Array.from({ length: deadProbes }, () => "Failed to load resource: net::ERR_FILE_NOT_FOUND"));
    } finally {
      await page.close();
    }
  }, 240_000);
});
