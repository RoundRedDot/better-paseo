import fs from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable, webHostVersion } from "./helpers/web-host";

// A real source file: indented, long enough that the dragged lines sit far down,
// and ending in a newline, as most files do (the last line is then empty).
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../client/details/file-preview.tsx"), "utf8");
const LINES = SOURCE.split("\n");
const FROM = 151;
const TO = 163;

describe.skipIf(!paseoBin() || !webHostAvailable())("selecting file lines from the gutter", () => {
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
    plugin = pluginCopy(process.env.BP_GUTTER_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    // Workspace files open in the host editor. Keep a separate file for the plugin preview.
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, "sample.tsx"), SOURCE);
    fs.writeFileSync(path.join(daemon.home, "preview.tsx"), SOURCE);
    fs.symlinkSync(path.resolve(__dirname, "../../client/details/file-preview.tsx"), path.join(cwd, "alias.tsx"));
    const connection = await connect(daemon.host, "gutter-selection");
    try {
      id = (await connection.api.agents.create({
        config: { provider: "bp-footer/footer" }, cwd, title: "Gutter selection",
        prompt: `reply:[Preview](../preview.tsx)_[Sample](sample.tsx)_[Jump](./sample.tsx#L${FROM}-L${TO})_[Alias](./alias.tsx#L${FROM})`,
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

  async function dragGutter(page: Page, scope: Locator) {
    const gutter = scope.getByTestId("preview-line-numbers");
    const from = gutter.getByText(String(FROM), { exact: true });
    const to = gutter.getByText(String(TO), { exact: true });
    await from.scrollIntoViewIfNeeded();
    const a = (await from.boundingBox())!;
    const b = (await to.boundingBox())!;
    const x = a.x + a.width / 2;
    await page.mouse.move(x, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    return page.evaluate(() => window.getSelection()?.toString() ?? "");
  }

  /** Source lines whose number does not sit level with the line's first character. */
  function misplaced(scope: Locator) {
    return scope.getByTestId("preview-lines").first().evaluate((root, checks) => {
      const text = root.querySelector("[data-bccode]")!;
      const numbers = Array.from(root.querySelector('[data-testid="preview-line-numbers"]')!.children)
        .filter((node) => /^\d+$/.test(node.textContent ?? ""));
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const starts: number[] = [];
      let start = true;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.nodeValue ?? "";
        for (let index = 0; index < value.length; index++) {
          if (start) {
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            starts.push(range.getClientRects()[0]?.top ?? Number.NaN);
          }
          start = value[index] === "\n";
        }
      }
      const off: string[] = [];
      for (const line of checks) {
        const label = numbers.find((node) => node.textContent === String(line));
        const top = starts[line - 1]!;
        if (!label || !Number.isFinite(top)) continue;
        const box = label.getBoundingClientRect();
        if (Math.abs(box.top + box.height / 2 - top) > box.height) off.push(`${line}: number ${Math.round(box.top)} text ${Math.round(top)}`);
      }
      return off;
    }, [2, 3, 50, 151]);
  }

  const expected = LINES.slice(FROM - 1, TO).join("\n");

  it("selects the dragged lines in the timeline details panel", async () => {
    const { page, serverId } = await connectPage(browser, web.url, daemon.host, { width: 1800, height: 1000 });
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page, 20_000);
      await page.getByText("Preview", { exact: true }).last().click({ timeout: 60_000 });
      const body = page.getByTestId("details-body");
      await body.getByTestId("preview-line-numbers").waitFor({ timeout: 15_000 });
      expect(await misplaced(body)).toEqual([]);
      expect(await dragGutter(page, body)).toBe(expected);
    } finally {
      await page.close();
    }
  });

  it.skipIf((webHostVersion() ?? "0").localeCompare("0.19.0", "en", { numeric: true }) < 0)("opens a reply's line range in Paseo's source editor", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1800, height: 1000 });
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page, 20_000);
      await page.getByText("Jump", { exact: true }).last().click({ timeout: 60_000 });
      await page.getByTestId("file-source-editor").waitFor({ timeout: 15_000 });
      await page.getByText(`Ln ${TO}, Col ${LINES[TO - 1]!.length + 1}`, { exact: true }).waitFor({ timeout: 15_000 });
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("keeps a line link through a symlink outside the workspace in the timeline preview", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1800, height: 1000 });
    try {
      await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
      await allowPlugin(page, 20_000);
      await page.getByText("Alias", { exact: true }).last().click({ timeout: 60_000 });
      await page.getByTestId("details-body").getByTestId("preview-line-numbers").waitFor({ timeout: 15_000 });
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("selects the dragged lines in the Tasks sidebar's file page", async () => {
    const { page, serverId } = await connectPage(browser, web.url, daemon.host, { width: 1800, height: 1000 });
    try {
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 20_000);
      await page.getByTestId(`task-card-${id}`).click({ timeout: 60_000 });
      const sidebar = page.getByTestId("details-sidebar");
      await sidebar.getByText("Sample", { exact: true }).last().click({ timeout: 30_000 });
      const panel = page.getByTestId("sidebar-file-panel");
      await panel.getByTestId("preview-line-numbers").waitFor({ timeout: 15_000 });
      expect(await misplaced(panel)).toEqual([]);
      expect(await dragGutter(page, panel)).toBe(expected);
    } finally {
      await page.close();
    }
  });
});
