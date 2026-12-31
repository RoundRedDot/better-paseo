import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, composerDraft, composerInput, connectPage, launchChrome, serveWebHost, webHostAvailable, webHostVersion } from "./helpers/web-host";

describe.skipIf(!paseoBin() || !webHostAvailable())("the file details panel beside the composer", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let daemon: PrivateDaemon;
  let browser: Browser;
  let plugin: string;
  let id: string;

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "footer-provider"), "bp-footer");
    plugin = pluginCopy(undefined);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    // Workspace files open in a native tab. A link outside the workspace still uses the dock.
    fs.symlinkSync(path.resolve(__dirname, "README.md"), path.join(daemon.home, "guide.md"));
    const sample = path.join(plugin, "sample.html");
    fs.writeFileSync(sample, '<button onclick="this.textContent=1">Click</button>');
    fs.symlinkSync(sample, path.join(daemon.home, "sample.html"));
    const connection = await connect(daemon.host, "details-composer");
    try {
      id = (await connection.api.agents.create({
        config: { provider: "bp-footer/footer" }, cwd: daemon.home, title: "Document preview",
        prompt: "reply:Read_[Guide](./guide.md)_and_[Sample](./sample.html)_for_details.",
      })).id;
    } finally {
      await connection.close();
    }
    browser = await launchChrome();
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  const htmlFrame = (webHostVersion() ?? "0").localeCompare("0.21.0", "en", { numeric: true }) >= 0;
  it.skipIf(!htmlFrame)("shrinks across an HTML preview and restores clicks on release", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1550, height: 880 });
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page);
      await page.getByText("Sample", { exact: true }).last().click();
      const panel = page.getByTestId("details-side");
      const button = panel.frameLocator("iframe").getByRole("button");
      await button.waitFor();
      const handle = panel.getByTestId("details-side-edge");
      const width = async () => (await panel.boundingBox())!.width;
      const drag = async (dx: number) => {
        await handle.hover();
        const edge = (await handle.boundingBox())!;
        const x = edge.x + edge.width / 2;
        const y = edge.y + edge.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        // Cross into the frame in one move, before the edge can follow.
        await page.mouse.move(x + dx, y);
        await page.mouse.up();
      };
      await drag(-120);
      const expanded = await width();
      await drag(100);
      await expect.poll(width).toBe(expanded - 100);
      await button.click();
      expect(await button.textContent()).toBe("1");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("keeps an outside-workspace file visible while composing a reply until unpinned", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1550, height: 880 });
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page, 20_000);
      await page.getByText("Guide", { exact: true }).last().click();
      const panel = page.getByTestId("details-side");
      const draft = page.getByRole("textbox", { name: "Message agent..." }).first();
      await panel.getByRole("button", { name: "Pin panel", exact: true }).click();
      await draft.click();
      await page.keyboard.type("Compare the totals");
      await panel.getByRole("button", { name: "Unpin panel", exact: true }).click();
      await draft.click();
      await panel.waitFor({ state: "hidden" });
      expect(await draft.inputValue()).toBe("Compare the totals");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it.each([true, false])("keeps the draft and controls beside a resized preview (outline %s)", async (enabled) => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1550, height: 880 });
    try {
      await page.evaluate((chatOutlineEnabled) => {
        localStorage.setItem("@paseo:app-settings", JSON.stringify({ chatOutlineEnabled }));
      }, enabled);
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page, 20_000);
      const link = page.getByText("Guide", { exact: true }).last();
      await link.waitFor();
      const draft = composerInput(page);
      await draft.click();
      await page.keyboard.type("Keep this draft");
      const input = page.getByTestId("message-input-root");
      const track = page.getByTestId("composer-track-scroll");
      const panel = page.getByTestId("details-side");
      const send = page.getByRole("button", { name: "Send message", exact: true });
      const original = await input.boundingBox();
      const checkLayout = async () => {
        await expect.poll(async () => {
          const field = (await input.boundingBox())!;
          const side = (await panel.boundingBox())!;
          const right = await page.getByTestId("agent-chat-scroll").evaluate((scroll) => {
            const content = scroll.firstElementChild!;
            return content.getBoundingClientRect().right - parseFloat(getComputedStyle(content).paddingRight);
          });
          return field.x + field.width <= side.x && Math.abs(field.x + field.width - right) < 1
            && (await track.boundingBox())!.x === field.x;
        }).toBe(true);
        await send.click({ trial: true, timeout: 5_000 });
      };

      await link.click();
      const handle = page.getByTestId("details-side-edge");
      await handle.hover({ timeout: 15_000 });
      await checkLayout();
      const edge = (await handle.boundingBox())!;
      const width = (await panel.boundingBox())!.width;
      await page.mouse.move(edge.x + edge.width / 2, edge.y + 220);
      await page.mouse.down();
      await page.mouse.move(edge.x - 95, edge.y + 220, { steps: 12 });
      await page.mouse.up();
      await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(width);
      await checkLayout();
      await page.setViewportSize({ width: 1380, height: 880 });
      await checkLayout();
      await page.setViewportSize({ width: 1550, height: 880 });
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      await expect.poll(() => input.boundingBox()).toEqual(original);
      expect(await composerDraft(draft)).toBe("Keep this draft");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
});
