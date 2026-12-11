/**
 * The running work card in Paseo 0.20.3's chat footer slot, in the installed
 * app's real web client (`client/chat-footer-work.tsx`). At the standard
 * level, with the prompt drawn by the host, a turn of reads and commands has
 * no plugin row to hang the card under; the footer draws it there, and only
 * there. A turn with a reply keeps the card under the reply, and the footer
 * stays empty. A private daemon runs this checkout of the plugin and the test
 * provider (`footer-provider/`).
 *
 * Needs Paseo 0.20.3+ (the app's `app-dist` web build and its CLI) and Google
 * Chrome; skipped without them. `BP_CFW_PLUGIN_REF=<commit>` installs that
 * commit's plugin instead of this checkout; `BP_WEB_HOST_DEBUG=<dir>` saves
 * screenshots there.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright-core";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable, webHostVersion } from "./helpers/web-host";
import { pluginCopy } from "./helpers/plugin-copy";

const PROVIDER = "bp-footer";
const BUILTIN_PROVIDERS = ["claude", "codex", "copilot", "opencode", "pi", "omp", "antigravity", "grok", "fx", "goose", "hoplite", "muse"];
const providerDir = path.resolve(__dirname, "footer-provider");
const CARD = "[data-bcworkdetails]";
const FOOTER = '[data-testid="plugin-chat-footer-items"]';

function atLeast(version: string | null, minimum: [number, number, number]): boolean {
  if (!version) return false;
  const parts = version.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((parts[i] ?? 0) !== minimum[i]) return (parts[i] ?? 0) > minimum[i]!;
  }
  return true;
}

const runnable = Boolean(paseoBin()) && webHostAvailable() && atLeast(webHostVersion(), [0, 20, 3]);

describe.skipIf(!runnable)("running work card in the chat footer, in the real web client", () => {
  let daemon: PrivateDaemon;
  let connection: Connection;
  let browser: Browser;
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let plugin: string;
  let page: Page;
  let errors: string[];
  let agentId: string;

  async function settle(id: string) {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const listed = JSON.parse(await paseo(["ls", "-a", "--json", "--host", daemon.host])) as Array<{ id: string; status: string }>;
      if (listed.find((agent) => agent.id === id)?.status === "idle") return;
    }
    throw new Error(`agent ${id} never settled`);
  }

  async function shot(name: string) {
    const debug = process.env.BP_WEB_HOST_DEBUG;
    if (debug) await page.screenshot({ path: path.join(debug, `chat-footer-work-${name}.png`) });
  }

  /** Left and right edges of every work card, and whether the footer holds it. */
  const cards = () => page.locator(CARD).evaluateAll((nodes, footer) => nodes
    .filter((node) => (node as HTMLElement).offsetParent !== null)
    .map((node) => {
      const rect = node.getBoundingClientRect();
      return { left: Math.round(rect.left), right: Math.round(rect.right), inFooter: node.closest(footer) !== null };
    }), FOOTER);

  /** The running card's status line, wherever it is drawn: a card with no finished step has no title row. */
  const statusLines = () => page.getByText(/^Running command$/).evaluateAll((nodes, footer) => nodes
    .filter((node) => (node as HTMLElement).offsetParent !== null)
    .map((node) => ({ inFooter: node.closest(footer) !== null })), FOOTER);

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({
      config: {
        daemon: { cors: { allowedOrigins: [web.url] }, relay: { enabled: false }, usage: { enabled: false } },
        agents: { providers: Object.fromEntries(BUILTIN_PROVIDERS.map((id) => [id, { enabled: false }])) },
      },
      cleanEnv: true,
    });
    await daemon.start();
    await installDirectoryPlugin(daemon, providerDir, PROVIDER);
    plugin = pluginCopy(process.env.BP_CFW_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    connection = await connect(daemon.host, "better-paseo-chat-footer-work");
    // A first turn whose reply carries a settled card, to line the footer's card up against.
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd, title: "chat footer work",
      prompt: "read:seed.txt reply:ready" });
    agentId = agent.id;
    await settle(agentId);

    browser = await launchChrome();
    const connected = await connectPage(browser, web.url, daemon.host, { width: 1400, height: 900 });
    page = connected.page;
    errors = connected.errors;
    await page.goto(`${web.url}/h/${connected.serverId}/agent/${agentId}`);
    await allowPlugin(page);
    await page.getByText(/^ready$/).first().waitFor({ timeout: 120_000 });
    await page.locator(CARD).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await connection?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }, 120_000);

  it("draws the running card in the footer while the turn has no plugin row, lined up with the rows' cards", async () => {
    // The prompt is the host's (the enhanced bubble is off by default); reads and commands fold away.
    await connection.api.agents.ref(agentId).send("read:a.txt cmd runcmd:12000 reply:finished");
    await page.locator(`${FOOTER} ${CARD}`).first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(500);
    await shot("gap");
    const running = await cards();
    expect(running.filter((card) => card.inFooter)).toHaveLength(1);
    expect(running).toHaveLength(2);
    expect(await statusLines()).toEqual([{ inFooter: true }]);
    const [seed, inFooter] = running as [typeof running[0], typeof running[0]];
    expect(Math.abs(inFooter.left - seed.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(inFooter.right - seed.right)).toBeLessThanOrEqual(1);

    // The turn ends: its reply takes the card, settled, and the footer is empty again.
    await page.getByText(/^finished$/).first().waitFor({ timeout: 30_000 });
    await settle(agentId);
    await page.waitForTimeout(1_000);
    await shot("gap-settled");
    const settled = await cards();
    expect(settled.filter((card) => card.inFooter)).toHaveLength(0);
    expect(settled).toHaveLength(2);
    expect(await statusLines()).toEqual([]);
    expect(errors).toEqual([]);
  }, 120_000);

  it("leaves the running card under a reply of the turn", async () => {
    await connection.api.agents.ref(agentId).send("reply:looking runcmd:8000 reply:done_again");
    await page.getByText(/^looking$/).first().waitFor({ timeout: 15_000 });
    // Past the footer's wait, while the command still runs.
    await page.waitForTimeout(2_000);
    await shot("reply");
    expect(await statusLines()).toEqual([{ inFooter: false }]);
    expect((await cards()).filter((card) => card.inFooter)).toHaveLength(0);
    await page.getByText(/^done again$/).first().waitFor({ timeout: 30_000 });
    await settle(agentId);
    expect(errors).toEqual([]);
  }, 120_000);
});
