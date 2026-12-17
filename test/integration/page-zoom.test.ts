import fs from "node:fs";
import path from "node:path";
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
    fs.writeFileSync(path.join(daemon.home, "sample.html"), '<style>html{padding-top:3px}</style><input><span>Sample</span><svg width="100" height="20"></svg><div style="height:2000px"></div>');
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
    const edge = () => toolbar.evaluate((bar) => getComputedStyle(bar).boxShadow);
    const root = frame.locator("html");
    expect(await root.evaluate((node) => getComputedStyle(node).paddingTop)).toBe("11px");
    const frameBox = await page.getByTestId("file-html-preview").boundingBox();
    const barBox = await toolbar.boundingBox();
    expect(Math.abs(frameBox!.y - barBox!.y - barBox!.height)).toBeLessThan(2);
    expect(await edge()).toBe("none");
    await root.evaluate(() => window.scrollTo(0, 120));
    await expect.poll(edge).not.toBe("none");
    await root.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(edge).toBe("none");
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
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await web.close();
    await daemon.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }
}, 900_000);
