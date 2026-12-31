import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { createPrivateDaemon, installDirectoryPlugin, paseoBin } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

it.skipIf(!paseoBin() || !webHostAvailable())("opens release details from Tasks and dismisses the same build", async () => {
  const web = await serveWebHost();
  const daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
  const browser = await launchChrome();
  let plugin: string | undefined;
  try {
    plugin = pluginCopy(undefined);
    // A directory installation has no market revision. Supply only the RPC result in this private copy.
    const text = { zh: "在看板回复", en: "Reply from the board" };
    const longTitle = { en: "Board screenshot ".repeat(16).trim(), zh: "看板长标题".repeat(20) };
    const details = { summary: text, subtitle: text, sections: [{ title: text, body: text,
      images: [{ file: "example.png", width: 100, height: 100, alt: longTitle }] },
      { title: { zh: "更多更新", en: "More updates" }, body: { zh: "说明\n".repeat(80), en: "Details\n".repeat(80) }, images: [] }] };
    const result = {
      state: "done", source: "git", current: "1".repeat(40), latest: "2".repeat(40), checkedAt: 1, matches: false,
      versions: { status: "available", current: "1.10.1", latest: "1.11.0", currentBuild: 202612230001, latestBuild: 202612271659 },
      notes: { status: "available", releases: [{ version: "1.11.0", zh: [text.zh], en: [text.en], details }] },
    };
    const entry = path.join(plugin, "index.server.ts");
    const source = fs.readFileSync(entry, "utf8");
    expect(source).toContain("({ action }) => checkUpdate(action)");
    fs.writeFileSync(entry, source.replace("({ action }) => checkUpdate(action)", `() => (${JSON.stringify(result)})`));
    await daemon.start();
    await installDirectoryPlugin(daemon, plugin);
    const { page, serverId } = await connectPage(browser, web.url, daemon.host, { width: 1440, height: 900 });
    const image = path.join(plugin, "assets/icon.png");
    await page.route("**/media-assets/example.png", route => route.fulfill({ path: image }));
    await page.getByText(/^Skip setup$/).click({ timeout: 5000 }).catch(() => {});
    await allowPlugin(page, 30_000);
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await allowPlugin(page, 5000);
    const notice = page.getByTestId("board-release-notice");
    await notice.waitFor({ timeout: 20_000 });
    expect(await notice.innerText()).toContain("1.11.0");
    await page.evaluate(() => Object.assign(window, { paseoDesktop: { windowChromeMode: "native-mac" } }));
    await page.getByTestId("release-action").click();
    await page.getByTestId("release-reader").waitFor({ timeout: 8000 });
    expect(await notice.count()).toBe(0);
    const panel = page.getByTestId("release-reader");
    expect(await panel.boundingBox()).toMatchObject({ x: 200, y: 70, width: 1040, height: 760 });
    const heading = await page.getByTestId("release-window-title").boundingBox();
    expect(Math.abs(heading!.x + heading!.width / 2 - 720)).toBeLessThan(1);
    const contents = page.getByTestId("release-contents");
    const secondHeading = page.getByRole("heading", { name: "More updates" });
    const originalY = (await secondHeading.boundingBox())!.y;
    await contents.getByRole("button").last().click();
    await expect.poll(async () => (await secondHeading.boundingBox())!.y).toBeLessThan(originalY - 100);
    await contents.getByRole("button").first().click();
    await page.getByTestId("release-image-0-0").click();
    await page.getByTestId("release-zoom").waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
    await page.getByTestId("release-zoom").waitFor({ state: "hidden", timeout: 5000 });
    await page.getByTestId("release-close").click();
    await page.getByTestId("release-reader").waitFor({ state: "hidden", timeout: 5000 });
    expect(await notice.count()).toBe(0);

    await page.goto(`${web.url}/settings/hosts/${serverId}/plugins/better-paseo/chat-presentation`);
    await page.getByText("Version", { exact: true }).first().click();
    await page.getByTestId("release-details-1.11.0").waitFor();
    expect(await notice.count()).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => Object.assign(window, { paseoDesktop: { windowChromeMode: "native-mac" } }));
    await page.getByTestId("release-details-1.11.0").click();
    await page.getByTestId("release-reader").waitFor();
    await page.getByTestId("release-image-0-0").click();
    await page.getByTestId("release-zoom").waitFor();
    const title = await page.getByTestId("release-window-title").boundingBox();
    const close = await page.getByTestId("release-close").boundingBox();
    expect(Math.abs(title!.x + title!.width / 2 - 195)).toBeLessThan(1);
    const narrowPanel = (await panel.boundingBox())!;
    expect(narrowPanel.x).toBeGreaterThan(0);
    expect(narrowPanel.y).toBeGreaterThanOrEqual(40);
    expect(narrowPanel.width + narrowPanel.x * 2).toBe(390);
    expect(title!.x).toBeGreaterThan(narrowPanel.x);
    expect(title!.x + title!.width).toBeLessThanOrEqual(close!.x);
    expect(await contents.count()).toBe(0);
    await page.getByTestId("release-close").click();
    await page.getByTestId("release-zoom").waitFor({ state: "hidden" });
    await page.getByTestId("release-close").click();
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await page.getByTestId("phone-more").waitFor();
    expect(await notice.count()).toBe(0);
  } finally {
    await browser.close();
    await daemon.dispose();
    await web.close();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }
}, 240_000);
