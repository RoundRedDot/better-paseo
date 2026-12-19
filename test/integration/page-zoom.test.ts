import fs from "node:fs";
import path from "node:path";
import type { Locator } from "playwright-core";
import { expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable, webHostVersion } from "./helpers/web-host";

const htmlFrame = (webHostVersion() ?? "0").localeCompare("0.21.0", "en", { numeric: true }) >= 0;

it.skipIf(!paseoBin() || !webHostAvailable() || !htmlFrame)("scales a rendered page without reloading it and restores text controls for source", async () => {
  const web = await serveWebHost();
  const daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
  const browser = await launchChrome();
  let plugin: string | undefined;
  try {
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "footer-provider"), "bp-footer");
    plugin = pluginCopy(undefined);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    // A workspace file opens in a host tab. Use an external page for the chat preview.
    const sample = path.join(plugin, "sample.html");
    fs.symlinkSync(sample, path.join(daemon.home, "sample.html"));
    fs.writeFileSync(sample, '<!doctype html><style>html{padding-top:3px}body{margin:0;height:200vh}</style><input><span>Sample</span><svg width="100" height="20"></svg>');
    const connection = await connect(daemon.host, "page-zoom");
    let id: string;
    try {
      id = (await connection.api.agents.create({
        config: { provider: "bp-footer/footer" }, cwd: daemon.home, title: "Page zoom",
        prompt: "reply:[Sample](sample.html)",
      })).id;
    } finally {
      await connection.close();
    }
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1440, height: 900 });
    page.setDefaultTimeout(12_000);
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await allowPlugin(page, 20_000);
    await page.getByTestId(`task-card-${id}`).click({ timeout: 60_000 });
    await page.getByTestId("details-sidebar").getByText("Sample", { exact: true }).last().click({ timeout: 60_000 });
    const toolbar = page.getByTestId("sidebar-file-panel").getByTestId("details-toolbar");
    const frame = page.getByTestId("file-html-preview").frameLocator("iframe");
    const widths = () => frame.locator("span,svg").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
    await frame.locator("input").fill("retained");
    const sidebar = page.getByTestId("sidebar-file-panel");
    await checkScroll(sidebar.getByTestId("details-floating"));
    await checkSidebarPopup(sidebar);
    const [text, image] = await widths();
    expect(image).toBe(100);
    await toolbar.getByLabel("Zoom in", { exact: true }).click();
    await toolbar.getByText("110%").waitFor();
    const [largerText, largerImage] = await widths();
    expect(largerImage).toBeCloseTo(110);
    expect(largerText).toBeCloseTo(text! * 1.1);
    expect(await frame.locator("input").inputValue()).toBe("retained");
    await toolbar.getByLabel("Zoom out", { exact: true }).click();
    await toolbar.getByText("100%").waitFor();
    expect(await widths()).toEqual([text, image]);
    const source = toolbar.getByLabel("View source", { exact: true });
    if (await source.isVisible()) {
      await source.click();
    } else {
      await toolbar.getByLabel("More", { exact: true }).click();
      await page.getByTestId("details-copy-menu").getByText("View source", { exact: true }).click();
    }
    await toolbar.getByLabel("Increase text size", { exact: true }).waitFor();
    await page.setViewportSize({ width: 860, height: 900 });
    await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
    await page.getByText("Sample", { exact: true }).last().click({ timeout: 60_000 });
    await checkScroll(page.getByTestId("details-floating"));
    const stage = page.getByTestId("details-stage");
    await checkScrim(stage);
    await stage.getByTestId("details-outside").click({ position: { x: 4, y: 4 } });
    await stage.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1550, height: 900 });
    await page.getByText("Sample", { exact: true }).last().click();
    await checkScroll(page.getByTestId("details-side"));
    expect(await stage.getByTestId("details-floating-scrim").count()).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await web.close();
    await daemon.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }
}, 900_000);

async function checkSidebarPopup(stage: Locator) {
  const scrim = stage.getByTestId("details-floating-scrim");
  expect(await scrim.count()).toBe(1);
  await expect.poll(() => scrim.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await expect.poll(() => scrim.evaluate((node) => {
    const surface = node.closest('[data-testid="sidebar-inline"], [data-testid="sidebar-floating"]');
    if (!surface) return null;
    const mask = node.getBoundingClientRect();
    const box = surface.getBoundingClientRect();
    return [Math.round(mask.left - box.left), Math.round(mask.top - box.top), Math.round(mask.width - box.width), Math.round(mask.height - box.height)];
  })).toEqual([0, 0, 0, 0]);
  const area = (await stage.boundingBox())!;
  const panel = (await stage.getByTestId("details-floating").boundingBox())!;
  expect(panel.width).toBeCloseTo(Math.min(area.width - 32, 760), 0);
  await expect.poll(async () => {
    const current = (await stage.getByTestId("details-floating").boundingBox())!;
    return Math.round(area.y + area.height - current.y - current.height);
  }).toBe(0);
}

async function checkScrim(stage: Locator) {
  const scrim = stage.getByTestId("details-floating-scrim");
  await expect.poll(() => scrim.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  const area = (await stage.boundingBox())!;
  const mask = (await scrim.boundingBox())!;
  const panel = (await stage.getByTestId("details-floating").boundingBox())!;
  expect(mask.x).toBeCloseTo(area.x, 0);
  expect(mask.width).toBeCloseTo(area.width, 0);
  expect(panel.width).toBeCloseTo(Math.min(area.width - 32, 760), 0);
  expect(area.y + area.height - panel.y - panel.height).toBeCloseTo(12, 0);
}

async function checkScroll(panel: Locator) {
  const toolbar = panel.getByTestId("details-toolbar");
  const frame = panel.getByTestId("file-html-preview").frameLocator("iframe");
  await frame.locator("input").waitFor();
  const shadow = () => toolbar.evaluate((node) => getComputedStyle(node).boxShadow);
  const pageTop = () => frame.locator("body").evaluate((node) => node.getBoundingClientRect().top);
  const scroll = (y: number) => frame.locator("body").evaluate((_, offset) => window.scrollTo(0, offset), y);
  // The panel slides in. Read both edges in the same animation frame.
  const gap = await panel.evaluate((root) => {
    const bar = root.querySelector('[data-testid="details-toolbar"]')!;
    const iframe = root.querySelector('[data-testid="file-html-preview"] iframe')!;
    return iframe.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
  });
  expect(gap).toBeCloseTo(0, 0);
  // The document keeps its own 3px in addition to the preview's 8px.
  expect(await frame.locator("html").evaluate((node) => getComputedStyle(node).paddingTop)).toBe("11px");
  expect(await pageTop()).toBe(11);
  expect(await shadow()).toBe("none");
  await scroll(80);
  await expect.poll(shadow).not.toBe("none");
  expect(await pageTop()).toBe(-69);
  await scroll(0);
  await expect.poll(shadow).toBe("none");
}
