/**
 * The reply footer against Paseo 0.17.5+'s own turn footer, measured in the
 * installed app's real web client. A private daemon runs this checkout of the
 * plugin and the test provider (`footer-provider/`), which lays out each turn
 * shape that once left the two rows apart or pressed them together. The host
 * lays the timeline out with its own code; the test reads where both footers
 * end up on the page.
 *
 * Every fix of this gap so far was right about the plugin's own model of the
 * host and wrong about the host: its margins, its turn rule, the items it
 * never lays out, the space the plugin had already taken back. Unit tests
 * share that model; this test does not.
 *
 * Needs Paseo (the app's `app-dist` web build and its CLI) and Google Chrome;
 * skipped without them, and when the app is older than 0.17.5.
 * `BP_FOOTER_PLUGIN_REF=<commit>` installs that commit's plugin instead of
 * this checkout, to show a regression test fails on the code it guards.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright-core";
import { connect, createPrivateDaemon, disabledBuiltinProviders, installDirectoryPlugin, paseo, paseoBin, type Connection, type PrivateDaemon } from "./helpers/real-daemon";
import { connectPage, launchChrome, serveWebHost, webHostAvailable, webHostVersion } from "./helpers/web-host";
import { pluginCopy } from "./helpers/plugin-copy";

const PROVIDER = "bp-footer";
const providerDir = path.resolve(__dirname, "footer-provider");
/** Between the reply footer and the host footer right under it (`HOST_FOOTER_GAP`). */
const GAP = 4;
const TOLERANCE = 1;

function atLeast(version: string | null, minimum: [number, number, number]): boolean {
  if (!version) return false;
  const parts = version.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((parts[i] ?? 0) !== minimum[i]) return (parts[i] ?? 0) > minimum[i]!;
  }
  return true;
}

const runnable = Boolean(paseoBin()) && webHostAvailable() && atLeast(webHostVersion(), [0, 17, 5]);

interface Box { top: number; bottom: number }
interface Placement {
  reply: Box | null;
  /** The reply footer under the reply. */
  plugin: Box | null;
  /** The host's turn footer under the reply footer. */
  host: Box | null;
  /** The element with the `between` text, when asked for. */
  between: Box | null;
  /** How far the web-only measured correction moved the reply footer (`host-footer-gap.ts`). */
  correction: string | null;
}

/** Where the footers below the reply whose whole text is `text` sit. */
function placement(page: Page, text: string, between?: string): Promise<Placement> {
  return page.evaluate(({ text, between }) => {
    const box = (element: Element | undefined) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return rect.height > 0 ? { top: rect.top, bottom: rect.bottom } : null;
    };
    const visible = (selector: string) => [...document.querySelectorAll(selector)]
      .filter((element) => element.getBoundingClientRect().height > 0)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    const byText = (value: string) => [...document.querySelectorAll("div, span")]
      .filter((element) => element.childElementCount === 0 && element.textContent?.trim() === value)
      .find((element) => element.getBoundingClientRect().height > 0);
    const reply = box(byText(text));
    if (!reply) return { reply: null, plugin: null, host: null, between: null, correction: null };
    const toolbar = visible('[data-testid="footer-toolbar"]').find((element) => element.getBoundingClientRect().top >= reply.bottom);
    const plugin = box(toolbar);
    const host = plugin ? box(visible('[data-testid="turn-footer"]').find((element) => element.getBoundingClientRect().top >= plugin.top)) : null;
    const middle = between && plugin ? box(byText(between)) : null;
    return { reply, plugin, host, between: middle, correction: toolbar?.getAttribute("data-hostgapcorrection") ?? null };
  }, { text, between });
}

describe.skipIf(!runnable)("reply footer over the host's turn footer, in the real web client", () => {
  let daemon: PrivateDaemon;
  let connection: Connection;
  let browser: Browser;
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let plugin: string;
  let cwd: string;
  let page: Page;
  let agentUrl: string;
  let errors: string[];

  /** Waits until the agent's turns, including a run it starts itself, have settled. */
  async function settle(agentId: string) {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const listed = JSON.parse(await paseo(["ls", "-a", "--json", "--host", daemon.host])) as Array<{ id: string; status: string }>;
      if (listed.find((agent) => agent.id === agentId)?.status === "idle") return;
    }
    throw new Error(`agent ${agentId} never settled`);
  }

  beforeAll(async () => {
    web = await serveWebHost();
    // The web client connects from its own origin.
    // Only the test provider runs: no relay, usage polling or built-in (real) provider.
    daemon = await createPrivateDaemon({
      config: {
        daemon: { cors: { allowedOrigins: [web.url] }, relay: { enabled: false }, usage: { enabled: false } },
        agents: { providers: disabledBuiltinProviders },
      },
      cleanEnv: true,
    });
    const settings = path.join(daemon.home, "plugin-settings", "better-paseo");
    fs.mkdirSync(settings, { recursive: true });
    fs.writeFileSync(path.join(settings, "timeline-translation.json"), JSON.stringify({
      version: 1,
      values: { enabled: true, mode: "openai" },
    }));
    await daemon.start();
    // Give only this suite a second plugin's visible chat footer.
    const fixture = path.join(daemon.home, "footer-fixture");
    fs.cpSync(providerDir, fixture, { recursive: true });
    fs.writeFileSync(path.join(fixture, "index.client.ts"), `
      import React from "react";
      import { View } from "react-native";
      import { useAgent } from "@getpaseo/plugin/client";
      function Memo({ agentId }) {
        const title = useAgent(agentId, agent => agent.title);
        return title === "footer memo" ? React.createElement(View, { testID: "fixture-memo", style: { height: 54 } }) : null;
      }
      export default function contribute(client) {
        return client.addChatFooterItem?.({ id: "memo", Component: Memo });
      }
    `);
    await installDirectoryPlugin(daemon, fixture, PROVIDER);
    plugin = pluginCopy(process.env.BP_FOOTER_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    connection = await connect(daemon.host, "better-paseo-footer-layout");
    const providers = await connection.api.providers.snapshot();
    expect(providers.entries.filter((entry) => entry.enabled).map((entry) => entry.provider)).toEqual([PROVIDER]);

    // One conversation holding every turn shape, oldest first.
    const prompts = [
      "read:notes.txt reply:carded",          // the work card above the reply, a prompt next
      "reply:folded read:a.txt read:b.txt",   // calls the work card folds follow the reply (Grok)
      "reply:kept failcmd",                   // a failed command folded into the work card follows the reply
      "reply:runs bg",                        // the agent's own next run opens with a folded failed command
      "reply:expanded sentprompt boundary:expanded-rule", // a folded turn: its rows indent, its closing rule reply does not
      "reply:planned createplan",             // Cursor's CreatePlan think row stays after the reply (#68)
      "reply:pondered think",                 // ordinary thinking after the reply is still dropped
      ...(atLeast(webHostVersion(), [0, 22, 0]) ? ["reply:before-followup wait:100 followup wait:100 reply:after-followup"] : []),
      "reply:merged ask ask",                 // consecutive rows that remain visible at standard
      "sentprompt boundary:after-tool latesentprompt boundary:`SyncTests`_分割线之间的文字 read:a.txt read:b.txt boundary:newest",
    ];
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd, title: "footer layout", prompt: prompts[0]! });
    await settle(agent.id);
    for (const prompt of prompts.slice(1)) {
      await connection.api.agents.ref(agent.id).send(prompt);
      await settle(agent.id);
    }

    browser = await launchChrome();
    // Tall enough that the whole conversation is laid out at once.
    const connected = await connectPage(browser, web.url, daemon.host, { width: 1400, height: 3600 });
    page = connected.page;
    errors = connected.errors;
    agentUrl = `${web.url}/h/${connected.serverId}/agent/`;
    await page.goto(agentUrl + agent.id);
    // Paseo 0.19 asks before it runs a plugin in the app; this checkout's copy is the one under test.
    const toolbars = page.locator('[data-testid="footer-toolbar"]');
    const allow = page.getByText("Allow", { exact: true });
    await Promise.race([allow.first().waitFor({ timeout: 60_000 }), toolbars.first().waitFor({ timeout: 60_000 })]).catch(() => {});
    for (let i = 0; i < 2 && await allow.first().isVisible(); i++) await allow.first().click();
    await toolbars.nth(5).waitFor({ timeout: 120_000 });
    // Footers settle a layout pass after they mount.
    await page.waitForTimeout(2_000);
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await connection?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }, 120_000);

  it.skipIf(!atLeast(webHostVersion(), [0, 22, 0]))("separates a second prompt within one runtime turn", async () => {
    const first = await placement(page, "before-followup");
    const next = await placement(page, "after-followup");
    expect(first.plugin!.bottom).toBeLessThan(next.reply!.top);
    expect(Math.abs(first.host!.top - first.plugin!.bottom - GAP)).toBeLessThanOrEqual(TOLERANCE);
    expect(first.correction).toBe("0");
  });

  it.each([
    { reply: "carded", why: "a prompt next, under the work card" },
    { reply: "folded", why: "only calls the work card folds follow it" },
    { reply: "runs", why: "the agent's next run opens with a row, which the reply already took 12pt back for" },
    { reply: "background done", why: "a run the agent started itself, a prompt next" },
    { reply: "pondered", why: "only hidden thinking follows it" },
    { reply: "newest", why: "the newest turn" },
  ])("puts the host footer 4pt under the reply footer: $reply ($why)", async ({ reply }) => {
    const at = await placement(page, reply);
    expect(at.reply, `reply "${reply}" on the page`).not.toBeNull();
    expect(at.plugin, "reply footer").not.toBeNull();
    expect(at.host, "host turn footer").not.toBeNull();
    const gap = at.host!.top - at.plugin!.bottom;
    expect(Math.abs(gap - GAP), `gap ${gap}`).toBeLessThanOrEqual(TOLERANCE);
    // The model alone placed it: the measured correction, which phones do not have, did no work.
    // (An older plugin under BP_FOOTER_PLUGIN_REF has no correction to read.)
    if (!process.env.BP_FOOTER_PLUGIN_REF) expect(at.correction, "the row reports its correction").not.toBeNull();
    if (at.correction !== null) expect(Number(at.correction), "measured correction").toBe(0);
  });

  it("puts the host footer 4pt under the reply footer when a failed command after the reply folds into the work card", async () => {
    const at = await placement(page, "kept");
    expect(at.plugin && at.host).toBeTruthy();
    const gap = at.host!.top - at.plugin!.bottom;
    expect(Math.abs(gap - GAP), `gap ${gap}`).toBeLessThanOrEqual(TOLERANCE);
    if (!process.env.BP_FOOTER_PLUGIN_REF) expect(at.correction, "the row reports its correction").not.toBeNull();
    if (at.correction !== null) expect(Number(at.correction), "measured correction").toBe(0);
  });

  it("leaves the host footer under Cursor's CreatePlan row after the reply (#68)", async () => {
    // Drawn as a think row: its first line is the row text.
    const at = await placement(page, "planned", "# Plan …");
    expect(at.plugin, "reply footer").not.toBeNull();
    expect(at.between, "CreatePlan row").not.toBeNull();
    expect(at.host, "host turn footer").not.toBeNull();
    expect(at.between!.top).toBeGreaterThanOrEqual(at.plugin!.bottom);
    expect(at.host!.top).toBeGreaterThanOrEqual(at.between!.bottom);
  });

  it("spaces Codex boundaries after tools and between replies", async () => {
    await page.getByTestId("turn-summary").last().click();
    await page.getByText("SyncTests", { exact: true }).waitFor({ timeout: 5_000 });
    const gaps = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll("[data-bcblock]")];
      const reply = blocks.find((block) => block.textContent === "SyncTests 分割线之间的文字")!.firstElementChild!;
      const afterTool = blocks.find((block) => block.textContent === "after-tool")!;
      const rule = afterTool.previousElementSibling!.firstElementChild!;
      const roots = [...document.querySelectorAll("[data-bcroot]")];
      const tool = roots.find((root) => root.textContent?.includes("Sent prompt"))!;
      const toolGap = rule.getBoundingClientRect().top - tool.getBoundingClientRect().bottom;
      const next = blocks.find((block) => block.textContent === "newest")!;
      const above = reply.parentElement!.previousElementSibling!.firstElementChild!.getBoundingClientRect();
      const below = next.previousElementSibling!.firstElementChild!.getBoundingClientRect();
      const text = reply.getBoundingClientRect();
      const lateTool = roots.filter((root) => root.textContent?.includes("Sent prompt") && (root.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1)!;
      return { lateToolGap: above.top - lateTool.getBoundingClientRect().bottom, toolGap, top: text.top - above.bottom, bottom: below.top - text.bottom };
    });
    expect(gaps).toEqual({ lateToolGap: 12, toolGap: 12, top: 12, bottom: 12 });
  });

  it("reveals a reply's translate control for keyboard and pointer without moving it", async () => {
    const slot = page.getByTestId("reply-translation-slot").last();
    const button = slot.getByTestId("reply-translate");
    await page.mouse.move(0, 0);
    const previous = await button.boundingBox();
    expect(previous?.width).toBe(24);
    expect(await slot.evaluate((element) => getComputedStyle(element).opacity)).toBe("0");

    await page.keyboard.press("Tab");
    await button.focus();
    await expect.poll(() => slot.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    expect(await button.boundingBox()).toEqual(previous);
    expect(await button.evaluate((element) => getComputedStyle(element).borderRadius)).toBe("6px");

    await button.blur();
    await expect.poll(() => slot.evaluate((element) => getComputedStyle(element).opacity)).toBe("0");
    await slot.locator("..").hover({ position: { x: 8, y: 8 } });
    await expect.poll(() => slot.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
    await button.hover();
    expect(await button.boundingBox()).toEqual(previous);
    await expect.poll(() => button.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("spaces a Codex boundary below a row in an expanded turn", async () => {
    // With turns collapsed, an expanded turn indents its rows; the reply
    // closing the turn stays in the wider column outside them.
    const summary = await page.evaluateHandle(() => {
      const reply = [...document.querySelectorAll("[data-bcblock]")].find((block) => block.textContent === "expanded-rule")!;
      return [...document.querySelectorAll('[data-testid="turn-summary"]')]
        .filter((element) => element.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)!;
    });
    await summary.asElement()!.click();
    await page.getByText("expanded", { exact: true }).waitFor({ timeout: 5_000 });
    await page.waitForTimeout(500);
    const gap = await page.evaluate(() => {
      const block = [...document.querySelectorAll("[data-bcblock]")].find((element) => element.textContent === "expanded-rule")!;
      const rule = block.previousElementSibling!.firstElementChild!.getBoundingClientRect();
      const row = [...document.querySelectorAll("[data-bcroot]")]
        .filter((root) => root.textContent?.includes("Sent prompt") && (root.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING))
        .at(-1)!.getBoundingClientRect();
      return { gap: rule.top - row.bottom, indented: row.left > rule.left };
    });
    expect(gap).toEqual({ gap: 12, indented: true });
  });

  it("spaces consecutive visible rows after a reply consistently", async () => {
    const summary = await page.evaluateHandle(() => {
      const reply = [...document.querySelectorAll("[data-bcblock]")].find((block) => block.textContent === "merged")!;
      return [...document.querySelectorAll('[data-testid="turn-summary"]')]
        .filter((element) => element.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1)!;
    });
    await summary.asElement()!.click();
    await page.getByText("merged", { exact: true }).waitFor({ timeout: 5_000 });
    await page.waitForTimeout(500);
    const gap = await page.evaluate(() => {
      const reply = [...document.querySelectorAll("[data-bcblock]")].find((block) => block.textContent === "merged")!;
      const rows = [...document.querySelectorAll("[data-bcroot]")]
        .filter((root) => root.getBoundingClientRect().height > 0 && (reply.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING))
        .map((root) => ({ text: root.textContent ?? "", box: root.getBoundingClientRect() }));
      const [first, second] = rows.filter((row) => row.text.includes("Which layer?"));
      return Math.round(second!.box.top - first!.box.bottom);
    });
    // Projected calls join the native tool sequence in Paseo 0.23.
    expect(gap).toBe(atLeast(webHostVersion(), [0, 23, 0]) ? 0 : 4);
  });

  it("keeps the footer tight when a resolved Codex question repeats after the reply", async () => {
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd,
      title: "async question", prompt: "reply:proposal cmd question wait:100 boundary:waiting" });
    await settle(agent.id);
    await connection.api.agents.ref(agent.id).send("reply:accepted");
    await settle(agent.id);
    await page.evaluate(() => {
      const key = "@paseo:app-settings";
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), chatDisplay: "full" }));
    });
    await page.goto(agentUrl + agent.id);
    await page.getByText("waiting", { exact: true }).waitFor();
    await page.waitForTimeout(2_000);
    const at = await placement(page, "waiting");
    expect(at.host!.top - at.plugin!.bottom).toBeCloseTo(GAP, 0);
    expect(Number(at.correction)).toBe(0);
    await expect.poll(() => page.getByText("Proceed?", { exact: true }).count()).toBe(1);
    await page.getByText("Proceed?", { exact: true }).click();
    const options = page.getByTestId("user-question-option");
    await expect.poll(() => options.allTextContents()).toEqual(["Yes", "No"]);
    expect(await options.first().getByTestId("question-selected-mark").isVisible()).toBe(true);
    expect(await options.last().getByTestId("question-selected-mark").count()).toBe(0);
  });

  it.skipIf(!atLeast(webHostVersion(), [0, 20, 3]))("measures to another plugin's chat footer before the host controls", async () => {
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd,
      title: "footer memo", prompt: "reply:memo-ready" });
    await settle(agent.id);
    await page.goto(agentUrl + agent.id);
    const memo = page.getByTestId("fixture-memo");
    await memo.waitFor();
    await page.getByTestId("footer-toolbar").first().waitFor();
    await page.waitForTimeout(2_000);
    const at = await placement(page, "memo-ready");
    const box = await memo.boundingBox();
    expect(box!.y - at.plugin!.bottom).toBeCloseTo(GAP, 0);
    expect(at.host!.top).toBeGreaterThanOrEqual(box!.y + box!.height);
    expect(at.correction).toBe("0");
  });

  it("keeps a compact block gap under a wrapped reply during and after a command", async () => {
    const viewport = page.viewportSize()!;
    const text = "所有检查都已通过，接下来会在测试环境中重新验证多行回复和工作过程之间的间距。";
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      const agent = await connection.api.agents.create({ config: { provider: PROVIDER + "/footer" }, cwd,
        title: "wrapped reply", prompt: "failcmd reply:" + text + " runcmd:10000" });
      await page.goto(agentUrl + agent.id);
      const reply = page.locator("[data-bcblock]").getByText(text, { exact: true });
      const header = page.locator("[data-bcworkdetails]").filter({ has: page.getByTestId("work-failed-pill") });
      const gap = async () => {
        const body = await reply.boundingBox();
        const card = await header.boundingBox();
        expect(body!.height).toBeGreaterThan(30);
        return Math.round(card!.y - body!.y - body!.height);
      };
      await header.waitFor({ timeout: 8_000 });
      expect(await page.getByTestId("footer-toolbar").count()).toBe(0);
      expect.soft(await gap()).toBe(16);
      await settle(agent.id);
      await page.getByTestId("footer-toolbar").waitFor();
      expect(await gap()).toBe(16);
    } finally {
      await page.setViewportSize(viewport);
    }
  });

  it("raises no page errors", () => {
    expect(errors.filter((error) => !/favicon|Failed to load resource/.test(error))).toEqual([]);
  });
});
