import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";
import { MAX_HTML_BYTES } from "../../server/text-file";
import { LINK_CARD } from "../../client/components/link-card-model";
import { expectDarkFavicon, installFaviconFixture } from "./helpers/favicon";
import { pluginCopy } from "./helpers/plugin-copy";

const runnable = process.platform === "darwin" && Boolean(paseoBin()) && webHostAvailable();

it.skipIf(!runnable)("shows a Markdown file card with its size and runs its actions in the real web client", async () => {
  const web = await serveWebHost();
  const env = { PATH: process.env.PATH ?? "" };
  const daemon = await createPrivateDaemon({
    config: { daemon: { cors: { allowedOrigins: [web.url] } } },
    env,
  });
  let cwd: string | undefined;
  let plugin: string | undefined;
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  let connection: Awaited<ReturnType<typeof connect>> | undefined;
  try {
    // Exercise the real reveal RPC and record the system opener's arguments.
    const bin = path.join(daemon.home, "bin");
    const opened = path.join(daemon.home, "opened");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "open"), '#!/bin/sh\nprintf "%s\\n" "$@" > "${0%/*}/../opened"\n', { mode: 0o700 });
    env.PATH = `${bin}:${env.PATH}`;
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "footer-provider"), "bp-footer");
    plugin = pluginCopy(undefined);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);

    cwd = fs.mkdtempSync(path.join(homedir(), ".bp-file-link-test-"));
    const directory = path.join(cwd, "build output");
    const filename = "app release.apk";
    const file = path.join(directory, filename);
    fs.mkdirSync(directory, { recursive: true });
    const firstImage = "build output/first.png";
    const nextImage = "build output/next.png";
    fs.copyFileSync(path.resolve(__dirname, "../../assets/icon.png"), path.join(cwd, firstImage));
    fs.copyFileSync(path.resolve(__dirname, "../../assets/editor-marks/vscode.png"), path.join(cwd, nextImage));
    // Workspace files go straight to the host file panel, regardless of size.
    const html = path.join(daemon.home, "report page.html");
    const preview = path.join(daemon.home, "preview.html");
    fs.writeFileSync(preview, "<!doctype html>" + " ".repeat(2 * 1024 * 1024) + "<input value='ab'><p>Preview body</p>");
    const configDirectory = path.join(cwd, ".config");
    fs.mkdirSync(configDirectory);
    const homeConfig = `~/${path.relative(homedir(), configDirectory)}/config`;
    fs.writeFileSync(path.join(configDirectory, "config"), Buffer.alloc(1024));
    fs.mkdirSync(path.join(directory, "verification.xcresult"));
    fs.writeFileSync(path.join(directory, "notes.md"), "# Sidebar report");
    fs.writeFileSync(path.join(directory, "guide.md"), "# Relative guide\n\n" + "Before\n\n".repeat(80) + "### WS 通知\n\n" + "After\n\n".repeat(80));
    // Above the HTML preview limit, desktop links still open in the external browser.
    fs.writeFileSync(html, "<title>Report</title>" + " ".repeat(MAX_HTML_BYTES));
    fs.writeFileSync(file, "");
    fs.truncateSync(file, 198 * 1024 * 1024);
    connection = await connect(daemon.host, "better-paseo-file-link");
    // The footer provider turns `_` in reply steps into spaces; keep temp-path underscores encoded.
    const encodedPath = (value: string) => encodeURI(value).replaceAll("_", "%5F");
    const agent = await connection.api.agents.create({
      config: { provider: "bp-footer/footer" }, cwd, title: "File card",
      prompt: `reply:打开[插件首页预览](build%20output/app%20release.apk)，请在[我的工单](https://example.com/)查看_[Report](${encodedPath(html)})_已提交至[\`abcdef0\`](https://git.fixture-forge.dev/example/project/commit/abcdef0)。[Results](build%20output/verification.xcresult)，[Guide](build%20output/guide.md#ws-通知)，[Notes](sandbox:${encodedPath(path.join(directory, "notes.md"))})。[Preview](${encodedPath(preview)})。配置位于\`${homeConfig}\`。`,
    });

    browser = await launchChrome();
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host);
    await installFaviconFixture(page);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
    await allowPlugin(page);

    const link = page.getByRole("link", { name: file, exact: true });
    await link.waitFor({ timeout: 60_000 });
    const fileMargins = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      const range = document.createRange();
      range.setStart(element.previousSibling!, 0);
      range.setEnd(element.nextSibling!, 1);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      return [style.marginLeft, style.marginRight];
    });
    expect(fileMargins.every((value) => parseFloat(value) > 0)).toBe(true);
    await page.keyboard.press("ControlOrMeta+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("打开插件首页预览，");
    const originalStyle = await link.evaluate((element) => {
      window.getSelection()!.removeAllRanges();
      const paragraph = element.parentElement!;
      const originalStyle = paragraph.style.cssText;
      paragraph.style.display = "block";
      paragraph.style.width = "7em";
      return originalStyle;
    });
    // Reflow can move the first link above the visible part of a bottom-aligned reply.
    await link.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await link.scrollIntoViewIfNeeded();
    const fragments = await link.evaluate((element) =>
      Array.from(element.getClientRects(), ({ left, right, top, bottom }) => ({ left, right, top, bottom })));
    expect(fragments.length).toBeGreaterThan(1);
    const card = page.getByRole("dialog", { name: filename, exact: true });
    for (const fragment of [fragments[0]!, fragments[1]!]) {
      await page.mouse.move((fragment.left + fragment.right) / 2, (fragment.top + fragment.bottom) / 2);
      await expect.poll(() => card.boundingBox()).toMatchObject({
        x: Math.round(Math.max(LINK_CARD.margin, fragment.left - LINK_CARD.lead)),
        y: Math.round(fragment.bottom + LINK_CARD.gap),
      });
    }
    await card.getByText("198 MB", { exact: true }).waitFor();
    const displayPath = `~/${path.relative(homedir(), file)}`;
    expect(await card.getByText(displayPath, { exact: true }).isVisible()).toBe(true);
    // A browser has no desktop daemon, even over a loopback connection.
    expect(await card.getByRole("button").count()).toBe(2);
    const copy = card.getByRole("button", { name: "Copy path" });
    await copy.hover();
    // Crossing the gap must cancel the close timer, even if the reader pauses.
    await page.waitForTimeout(LINK_CARD.hideDelay * 2);
    expect(await card.isVisible()).toBe(true);
    await copy.click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(displayPath);
    await card.getByRole("button", { name: "Open containing folder" }).click();
    await expect.poll(() => fs.existsSync(opened) ? fs.readFileSync(opened, "utf8").trimEnd().split("\n") : null).toEqual(["-R", file]);

    await page.keyboard.press("Escape");
    await link.evaluate((element, style) => { element.parentElement!.style.cssText = style; }, originalStyle);
    await page.getByRole("link", { name: homeConfig, exact: true }).hover();
    const configCard = page.getByRole("dialog", { name: "config", exact: true });
    await configCard.getByText("1 KB", { exact: true }).waitFor();
    expect(await configCard.getByText(homeConfig, { exact: true }).isVisible()).toBe(true);
    await configCard.getByRole("button", { name: "Copy path" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(homeConfig);
    await page.keyboard.press("Escape");
    const htmlLink = page.getByRole("link", { name: html, exact: true });
    expect(await htmlLink.evaluate(element => getComputedStyle(element, "::after").maskImage)).toContain("image/svg+xml");
    expect(await htmlLink.textContent()).toBe("Report");
    await htmlLink.click();
    await expect.poll(() => fs.readFileSync(opened, "utf8").trimEnd().split("\n")).toEqual([
      "-a", expect.stringMatching(/\.app$/), pathToFileURL(html).href,
    ]);

    const site = page.getByRole("link", { name: "我的工单" });
    const margins = await site.evaluate((element) => {
      const style = getComputedStyle(element);
      const before = element.previousSibling!;
      const after = element.nextSibling!;
      const range = document.createRange();
      range.setStart(before, before.textContent!.length - 1);
      range.setEnd(after, 2);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      return [style.marginLeft, style.marginRight];
    });
    expect(margins.every((value) => parseFloat(value) > 0)).toBe(true);
    await page.keyboard.press("ControlOrMeta+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("在我的工单查看");
    await site.hover();
    const webCard = page.getByRole("dialog", { name: "example.com", exact: true });
    await webCard.getByRole("button", { name: "Open in browser" }).waitFor();
    expect(await webCard.getByRole("button", { name: "Copy link" }).isVisible()).toBe(true);
    // A web host has no side browser. Record opens without navigating away from the test.
    const opens = await page.evaluateHandle(() => {
      const urls: string[] = [];
      window.open = (url) => {
        urls.push(String(url));
        return null;
      };
      window.getSelection()?.removeAllRanges();
      return urls;
    });
    await site.click();
    await page.mouse.move(0, 0);
    await site.hover();
    await webCard.locator('[data-slot="path"]').click();
    await page.mouse.move(0, 0);
    await site.hover();
    await webCard.getByRole("button", { name: "Open in browser" }).click();
    expect(await opens.jsonValue()).toEqual(Array(3).fill("https://example.com/"));
    await page.setViewportSize({ width: 1800, height: 1050 });
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await page.getByTestId(`task-card-${agent.id}`).click();
    await page.getByTestId("detail-tab-messages").click();
    const reply = page.getByTestId("detail-message-text");
    const panel = page.getByTestId("sidebar-file-panel");
    const bundle = path.join(directory, "verification.xcresult");
    await reply.getByRole("link", { name: bundle, exact: true }).click();
    await panel.getByText(bundle, { exact: true }).waitFor();
    fs.unlinkSync(opened);
    await panel.getByRole("button", { name: "Open containing folder" }).click();
    await expect.poll(() => fs.existsSync(opened) && fs.readFileSync(opened, "utf8").trimEnd()).toBe(directory);
    await panel.getByTestId("details-floating").getByRole("button", { name: "Close details" }).click();
    await reply.getByRole("link", { name: path.join(directory, "notes.md"), exact: true }).click();
    await panel.getByText("Sidebar report", { exact: true }).waitFor();
    const floating = panel.getByTestId("details-floating");
    const handle = floating.getByTestId("details-handle");
    const available = (await panel.boundingBox())!.height;
    const height = async () => (await floating.boundingBox())!.height;
    await expect.poll(height).toBeCloseTo(Math.round(available * 0.5), 0);
    await handle.click();
    await expect.poll(height).toBeCloseTo(Math.round(available - 24), 0);
    await handle.click();
    await expect.poll(height).toBeCloseTo(Math.round(available * 0.5), 0);
    await handle.hover();
    const grip = (await handle.boundingBox())!;
    const x = grip.x + grip.width / 2;
    await page.mouse.move(x, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, grip.y + 160, { steps: 15 });
    await page.mouse.up();
    await panel.waitFor({ state: "hidden", timeout: 3000 });
    const guide = reply.getByRole("link", { name: path.join(directory, "guide.md"), exact: true });
    await guide.hover();
    const guideCard = page.getByRole("dialog", { name: "guide.md", exact: true });
    await guideCard.getByRole("button", { name: "Copy path" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`~/${path.relative(homedir(), path.join(directory, "guide.md"))}`);
    await guide.click();
    await panel.getByText("Relative guide", { exact: true }).waitFor();
    await floating.waitFor();
    const section = panel.getByTestId("markdown-location");
    await expect.poll(() => section.evaluate((node) => {
      const body = node.closest('[data-testid="hover-preview-body"]')!;
      const offset = node.getBoundingClientRect().top - body.getBoundingClientRect().top;
      return body.scrollTop > 0 && offset >= -1 && offset < 40 && node.textContent?.includes("WS 通知");
    })).toBe(true);
    const scrim = panel.getByTestId("details-floating-scrim");
    expect(await scrim.count()).toBe(1);
    await expect.poll(() => scrim.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
    await expect.poll(async () => {
      const box = (await floating.boundingBox())!;
      return Math.round(box.y + box.height);
    }).toBe(Math.round((await panel.boundingBox())!.y + available));
    await panel.getByTestId("details-outside").click({ position: { x: 40, y: 24 } });
    await panel.waitFor({ state: "hidden", timeout: 3000 });
    const previewLink = reply.getByRole("link", { name: preview, exact: true });
    for (const inside of [false, true]) {
      for (const key of ["Escape", "Backspace"]) {
        await previewLink.click();
        const frame = panel.frameLocator("iframe");
        await frame.getByText("Preview body").waitFor();
        if (!inside && key === "Escape") {
          await expect.poll(height).toBeCloseTo(Math.round(available * 0.5), 0);
          const before = (await panel.locator("iframe").boundingBox())!.height;
          await handle.click();
          await expect.poll(height).toBeCloseTo(Math.round(available - 24), 0);
          expect((await panel.locator("iframe").boundingBox())!.height).toBeGreaterThan(before);
        }
        if (inside) {
          const field = frame.locator("input");
          await field.press("End");
          await field.press("Backspace");
          expect(await field.inputValue()).toBe("a");
          await frame.getByText("Preview body").click();
        }
        await page.keyboard.press(key);
        await panel.waitFor({ state: "hidden", timeout: 3000 });
        await previewLink.waitFor();
      }
    }
    const report = reply.getByRole("link", { name: html, exact: true });
    await report.hover();
    await page.getByRole("dialog", { name: path.basename(html), exact: true }).waitFor();
    fs.unlinkSync(opened);
    await report.click();
    await expect.poll(() => fs.existsSync(opened) && fs.readFileSync(opened, "utf8").trimEnd().split("\n")).toEqual([
      "-a", expect.stringMatching(/\.app$/), pathToFileURL(html).href,
    ]);
    await reply.getByRole("link", { name: file, exact: true }).hover();
    await card.getByRole("button", { name: "Open containing folder" }).click();
    await expect.poll(() => fs.readFileSync(opened, "utf8").trimEnd().split("\n")).toEqual(["-R", file]);
    await reply.getByRole("link", { name: "我的工单" }).hover();
    await webCard.getByRole("button", { name: "Copy link" }).waitFor();
    await page.mouse.move(0, 0);
    await webCard.waitFor({ state: "hidden" });
    const commit = reply.getByRole("link", { name: "abcdef0" });
    await commit.hover();
    await page.getByRole("dialog", { name: "git.fixture-forge.dev", exact: true }).waitFor();
    const underline = await commit.evaluate((element) => {
      const label = element.querySelector("[data-bclinklabel]")!;
      const chip = label.querySelector("[data-pmono]")!;
      const style = getComputedStyle(label);
      const height = parseFloat(style.backgroundSize.split(" ")[1]!);
      return {
        chipBackground: getComputedStyle(chip).backgroundImage,
        gap: label.getBoundingClientRect().bottom - height - chip.getBoundingClientRect().bottom,
      };
    });
    expect(underline.chipBackground).toBe("none");
    expect(underline.gap).toBeGreaterThanOrEqual(2);
    const forge = page.getByRole("dialog", { name: "git.fixture-forge.dev", exact: true });
    const favicon = forge.locator("img.icon");
    const inline = page.getByRole("link", { name: "abcdef0" });
    for (const colorScheme of ["dark", "light"] as const) {
      await page.mouse.move(0, 0);
      await page.emulateMedia({ colorScheme });
      await page.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
      await inline.waitFor({ timeout: 60_000 });
      const dark = colorScheme === "dark";
      await expect.poll(() => inline.getByTestId("favicon-plate").count(), { timeout: 5000 }).toBe(dark ? 1 : 0);
      if (dark) await expectDarkFavicon(inline);
      await inline.hover();
      const style = await favicon.evaluate((image) => {
        const css = getComputedStyle(image);
        return [css.backgroundColor, css.width, css.height, css.borderRadius];
      });
      expect(style).toEqual([dark ? "rgb(180, 184, 189)" : "rgba(0, 0, 0, 0)", "16px", "16px", "50%"]);
    }
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await page.getByTestId(`task-card-${agent.id}`).click();
    await page.getByTestId("detail-tab-messages").click();
    await expectDarkFavicon(commit);
    const images = await connection.api.agents.create({
      config: { provider: "bp-footer/footer" }, cwd, title: "Relative images",
      prompt: "reply:![First](build%20output/first.png)_![Next](build%20output/next.png)",
    });
    await page.goto(`${web.url}/h/${serverId}/agent/${images.id}`);
    await page.getByTestId("timeline-image-frame").getByRole("button", { name: "Open the image full screen" }).first().click();
    await page.getByRole("button", { name: "Next image", exact: true }).click();
    await page.getByRole("button", { name: "Open file", exact: true }).click();
    await expect.poll(() => fs.readFileSync(opened, "utf8").trimEnd()).toBe(path.join(cwd!, nextImage));
    await page.getByRole("button", { name: "Close the image" }).click();
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await page.getByTestId(`task-card-${images.id}`).click();
    await page.getByTestId("detail-tab-messages").click();
    const imageReply = page.getByTestId("detail-message-text");
    await imageReply.getByRole("img", { name: firstImage, exact: true }).waitFor();
    await imageReply.getByRole("button", { name: "Open the image full screen" }).first().click();
    await page.getByRole("button", { name: "Open file", exact: true }).click();
    await expect.poll(() => fs.readFileSync(opened, "utf8").trimEnd()).toBe(path.join(cwd!, firstImage));
    await page.getByRole("button", { name: "Close the image" }).click();
    expect(errors.filter((error) => !/favicon|Failed to load resource/i.test(error))).toEqual([]);
  } finally {
    await browser?.close();
    await web.close();
    await connection?.close();
    await daemon.dispose();
    if (cwd) fs.rmSync(cwd, { recursive: true, force: true });
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }
}, 900_000);
