/**
 * The question dialog's task card in the real web client: its content sits
 * the same distance in from every side, and its pills show the board card's
 * hover tips. The dialog is a host sheet outside the board, so the board's own
 * tip layer never sees it.
 */
import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDarkFavicon, installFaviconFixture } from "./helpers/favicon";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

const OUT = process.env.BP_QUESTION_CARD_OUT;
const PROVIDER = "bp-lanes";
const providerDir = path.resolve(__dirname, "lane-provider");

describe.skipIf(!paseoBin() || !webHostAvailable())("the question dialog's task card, in the real web client", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let a: PrivateDaemon;
  let b: PrivateDaemon;
  let browser: Browser;
  let plugin: string;
  let agentId: string;

  beforeAll(async () => {
    if (OUT) fs.mkdirSync(OUT, { recursive: true });
    web = await serveWebHost();
    const config = { daemon: { cors: { allowedOrigins: [web.url] }, relay: { enabled: false } } };
    a = await createPrivateDaemon({ config: { ...config, pluginsEnabled: true } });
    // A second host puts the host pill on the board's cards.
    b = await createPrivateDaemon({ config });
    await a.start();
    await b.start();
    plugin = pluginCopy(process.env.BP_QUESTION_CARD_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", a.home], 600_000);
    await installDirectoryPlugin(a, providerDir, PROVIDER);
    const cwd = path.join(a.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    const setup = await connect(a.host, "better-paseo-question-card");
    try {
      await setup.api.workspaces.open({ cwd });
      agentId = (await setup.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd, title: "Asks a question", prompt: "note:https://git.fixture-forge.dev/example/project question" })).id;
    } finally {
      await setup.close();
    }
    browser = await launchChrome();
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await a?.dispose();
    await b?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it("keeps the card's content equally far from every side, and shows the pills' tips", async () => {
    const second = await connectPage(browser, web.url, b.host);
    const entryB = { ...(await second.page.evaluate(() => JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]")[0])), label: "Second host" };
    await second.page.context().close();

    const { page, serverId, errors } = await connectPage(browser, web.url, a.host, { width: 1600, height: 1000 });
    await installFaviconFixture(page);
    await page.emulateMedia({ colorScheme: "dark" });
    const shot = async (name: string) => { if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` }); };
    await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
    await allowPlugin(page, 60_000);
    // The board's own host in a colour, named; the second host only joins the board.
    await page.evaluate(([own, entry]) => {
      const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]") as Array<Record<string, unknown>>;
      for (const item of registry) if (item.serverId === own) item.appearance = { color: "sky", icon: "laptop", badgeDisplay: "name" };
      registry.push(entry);
      localStorage.setItem("@paseo:daemon-registry", JSON.stringify(registry));
    }, [serverId, entryB] as const);
    const label = await page.evaluate((own) => (JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]") as { serverId: string; label?: string }[]).find((entry) => entry.serverId === own)?.label ?? "", serverId);
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await allowPlugin(page, 10_000);
    const card = page.getByTestId(`task-card-${agentId}`);
    await card.waitFor({ timeout: 120_000 }).catch(async (error: unknown) => { await shot("no-card"); throw error; });
    await card.getByTestId("task-card-host").waitFor({ timeout: 60_000 });
    await card.getByText(/^View questions$/).click({ timeout: 30_000 });
    const context = page.getByTestId("task-question-context");
    await context.waitFor({ timeout: 30_000 });
    await expectDarkFavicon(page.getByTestId("task-question-note").getByRole("link"));
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await shot("dialog");
    if (OUT) await context.screenshot({ path: `${OUT}/card.png` });

    // What the eye sees: icons, text and painted pills, not the Open button's empty circle at rest.
    const gaps = await context.evaluate((root) => {
      const box = root.getBoundingClientRect();
      const inner = { left: box.left + root.clientLeft, top: box.top + root.clientTop, right: box.left + root.clientLeft + root.clientWidth, bottom: box.top + root.clientTop + root.clientHeight };
      const seen = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
      const add = (rect: DOMRect) => {
        if (rect.width === 0 || rect.height === 0) return;
        seen.left = Math.min(seen.left, rect.left);
        seen.top = Math.min(seen.top, rect.top);
        seen.right = Math.max(seen.right, rect.right);
        seen.bottom = Math.max(seen.bottom, rect.bottom);
      };
      const painted = (node: Element) => {
        const style = getComputedStyle(node);
        return style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
      };
      for (const node of root.querySelectorAll("*")) {
        if (node.tagName.toLowerCase() === "svg" || node.tagName.toLowerCase() === "img" || painted(node)) add(node.getBoundingClientRect());
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        add(range.getBoundingClientRect());
      }
      return { left: seen.left - inner.left, top: seen.top - inner.top, right: inner.right - seen.right, bottom: inner.bottom - seen.bottom };
    });
    const sides = [gaps.left, gaps.top, gaps.right, gaps.bottom];
    expect.soft(Math.max(...sides) - Math.min(...sides), JSON.stringify(gaps)).toBeLessThanOrEqual(2);

    // The host pill: the board card's tip, in the dialog's own layer, once.
    const pill = page.getByTestId("task-question-host");
    expect((await pill.innerText()).trim()).toBe(label);
    // Like the board card's pills, it lifts under the pointer.
    const shadow = () => pill.evaluate((node) => getComputedStyle(node).boxShadow);
    expect(await shadow()).toBe("none");
    await pill.hover();
    await page.waitForTimeout(200);
    expect(await shadow()).not.toBe("none");
    const tip = page.getByTestId("board-tip");
    await tip.first().waitFor({ timeout: 5_000 }).catch(async (error: unknown) => { await shot("no-tip"); throw error; });
    expect(await tip.count()).toBe(1);
    expect((await tip.innerText()).trim()).toBe(`Host: ${label}`);
    await shot("host-tip");
    await page.getByTestId("task-question-model").hover();
    await page.waitForFunction(() => document.querySelector("[data-testid=board-tip]")?.textContent?.startsWith("Model:"), null, { timeout: 5_000 });
    expect(errors.filter((line) => !/favicon|Failed to load resource/.test(line))).toEqual([]);
  }, 600_000);

  it("keeps the pending count on one line inside a narrow card with a long command", async () => {
    const setup = await connect(a.host, "better-paseo-permission-card");
    let id: string;
    try {
      id = (await setup.api.agents.create({ config: { provider: `${PROVIDER}/lanes` }, cwd: path.join(a.home, "work"), title: "Inspect workspace", prompt: "batch" })).id;
    } finally {
      await setup.close();
    }
    const { page, serverId, errors } = await connectPage(browser, web.url, a.host);
    await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
    const card = page.getByTestId(`task-card-${id}`);
    const block = card.getByTestId("task-card-permission");
    await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
    await allowPlugin(page, 10_000);
    for (const [language, width] of [["en", 1400], ["zh-CN", 1400], ["zh-CN", 390]] as const) {
      await page.setViewportSize({ width, height: 940 });
      if (language === "zh-CN") {
        await page.evaluate(() => {
          const key = "@paseo:app-settings";
          localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), language: "zh-CN" }));
        });
        await page.reload();
      }
      const count = block.getByText(language === "en" ? "3 more" : "还有 3 条", { exact: true });
      await count.waitFor({ timeout: 30_000 });
      if (OUT) await card.screenshot({ path: `${OUT}/${language}-${width}.png` });
      const sizes = await count.evaluate((node) => {
        const label = node.getBoundingClientRect();
        const row = node.parentElement!.getBoundingClientRect();
        return { overflow: label.right - row.right, height: label.height, line: parseFloat(getComputedStyle(node).lineHeight) };
      });
      expect.soft(sizes.overflow).toBeLessThanOrEqual(0.5);
      expect.soft(sizes.height).toBeCloseTo(sizes.line, 0);
    }
    expect(errors.filter((line) => !/favicon|Failed to load resource/.test(line))).toEqual([]);
    await page.context().close();
  }, 180_000);
});
