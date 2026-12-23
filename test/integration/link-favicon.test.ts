import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

/**
 * A reply's web links in the installed web client: a link to a site whose
 * favicon ships with the plugin draws it at once and asks the site nothing
 * (app.notion.com/favicon.ico is a 404, so it used to keep the link
 * placeholder); a site that is not listed still asks its own /favicon.ico.
 * `BP_FAVICON_PLUGIN_REF=<commit>` installs that commit's plugin instead.
 */
// Optional live fixture: a site with a missing /favicon.ico and a declared PNG.
const iconHost = process.env.BP_FAVICON_TEST_HOST;
const runnable = Boolean(paseoBin()) && webHostAvailable();
let web: Awaited<ReturnType<typeof serveWebHost>>;
let daemon: PrivateDaemon;
let browser: Browser;
let plugin: string;
let id: string;

beforeAll(async () => {
  if (!runnable) return;
  web = await serveWebHost();
  daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
  await daemon.start();
  await installDirectoryPlugin(daemon, path.resolve(__dirname, "footer-provider"), "bp-footer");
  plugin = pluginCopy(process.env.BP_FAVICON_PLUGIN_REF);
  await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
  const connection = await connect(daemon.host, "link-favicon");
  try {
    id = (await connection.api.agents.create({
      config: { provider: "bp-footer/footer" }, cwd: daemon.home, title: "Link favicons",
      prompt: "reply:See_[Notion_page](https://app.notion.com/p/abc)_and_[Other_site](https://docs.unlisted-site.example.org/p)_now." +
        (iconHost ? `_[Homepage](https://${iconHost}/a)_[Second](https://${iconHost}/b)` : ""),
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

it.skipIf(!runnable)("draws a shipped favicon without a request, and still asks an unlisted site", async () => {
  const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host);
  try {
    await page.goto(`${web.url}/h/${serverId}/agent/${id}`);
    await allowPlugin(page, 20_000);
    const notion = page.locator('[data-bclinkhref="https://app.notion.com/p/abc"]').last();
    const other = page.locator('[data-bclinkhref="https://docs.unlisted-site.example.org/p"]').last();
    await notion.waitFor({ timeout: 60_000 });
    await other.waitFor();
    await page.waitForTimeout(1_000);
    const look = async (link: typeof notion) => link.evaluate((node) => {
      const image = node.querySelector('[data-testid="inline-favicon-image"]');
      const painted = image ? [image, ...image.querySelectorAll("*")]
        .map((element) => getComputedStyle(element).backgroundImage).find((value) => value !== "none") ?? "" : "";
      return {
        placeholder: node.querySelectorAll('[data-testid="inline-favicon-placeholder"]').length,
        painted: painted.slice(0, 27),
        opacity: image ? getComputedStyle(image).opacity : null,
      };
    });
    expect(await look(notion)).toEqual({ placeholder: 0, painted: 'url("data:image/png;base64,', opacity: "1" });
    // The unlisted site (it does not resolve) asks its own favicon and keeps
    // the link placeholder. Image loads are read from Resource Timing:
    // Playwright's routes do not see them on this host.
    expect((await look(other)).placeholder).toBe(1);
    const asked = await page.evaluate(() => performance.getEntriesByType("resource")
      .map((entry) => entry.name).filter((name) => /notion|unlisted-site/.test(name)));
    expect(asked).toEqual(["https://docs.unlisted-site.example.org/favicon.ico"]);
    if (iconHost) {
      for (const path of ["a", "b"]) {
        const link = page.locator(`[data-bclinkhref="https://${iconHost}/${path}"]`).last();
        await expect.poll(() => look(link), { timeout: 15_000 })
          .toEqual({ placeholder: 0, painted: 'url("data:image/png;base64,', opacity: "1" });
      }
    }
    expect(errors.filter((error) => !/favicon|ERR_FAILED/.test(error))).toEqual([]);
  } finally {
    await page.context().close();
  }
}, 180_000);
