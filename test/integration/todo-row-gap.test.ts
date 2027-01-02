/**
 * Todo updates among the folded rows of a turn, measured in the installed
 * app's real web client (setup as in `footer-layout.test.ts`). An omp turn at
 * the standard level, as reported on 2026-12-09: a failed read, a question,
 * three todo updates with hidden reads between them, the final checklist, a
 * failed command and the reply.
 *
 * Before 0.23 Paseo splits a todo update into an item per change and hangs 16pt under
 * every plugin item. Each checklist kept that gap where calls take 12 of it
 * back, and the first update, split three ways, left more than its row could
 * take back. `BP_FOOTER_PLUGIN_REF=<commit>` installs that commit's plugin
 * instead of this checkout, to show the test fails on the code it guards.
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

function atLeast(version: string | null, minimum: [number, number, number]): boolean {
  if (!version) return false;
  const parts = version.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((parts[i] ?? 0) !== minimum[i]) return (parts[i] ?? 0) > minimum[i]!;
  }
  return true;
}

const runnable = Boolean(paseoBin()) && webHostAvailable() && atLeast(webHostVersion(), [0, 17, 5]);

interface Row { text: string; top: number; bottom: number }

/** The plugin items drawn from the one whose text starts with `first` down to the one holding `last`. */
function rowsBetween(page: Page, first: string, last: string): Promise<Row[]> {
  return page.evaluate(({ first, last }) => {
    const drawn = [...document.querySelectorAll("[data-bcroot]")]
      .filter((root) => root.getBoundingClientRect().height > 0 && !root.parentElement?.closest("[data-bcroot]"))
      .map((root) => {
        const box = root.getBoundingClientRect();
        return { text: root.textContent ?? "", top: box.top, bottom: box.bottom };
      })
      .sort((a, b) => a.top - b.top);
    const start = drawn.findIndex((row) => row.text.startsWith(first));
    const end = drawn.findIndex((row, index) => index > start && row.text.includes(last));
    return start < 0 || end < 0 ? [] : drawn.slice(start, end + 1);
  }, { first, last });
}

describe.skipIf(!runnable)("todo updates among folded rows, in the real web client", () => {
  let daemon: PrivateDaemon;
  let connection: Connection;
  let browser: Browser;
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let plugin: string;
  let page: Page;
  let checklistOnlyPage: Page;
  let errors: string[];
  let checklistOnlyErrors: string[];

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
    // Only the test provider runs: no relay, usage polling or built-in (real) provider.
    daemon = await createPrivateDaemon({
      config: {
        daemon: { cors: { allowedOrigins: [web.url] }, relay: { enabled: false }, usage: { enabled: false } },
        agents: { providers: disabledBuiltinProviders },
      },
      cleanEnv: true,
    });
    await daemon.start();
    await installDirectoryPlugin(daemon, providerDir, PROVIDER);
    plugin = pluginCopy(process.env.BP_FOOTER_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd, { recursive: true });
    connection = await connect(daemon.host, "better-paseo-todo-row-gap");

    // An earlier list, so the first update of the reported turn adds three
    // tasks and Paseo splits it three ways. The daemon stamps a burst of items
    // with one millisecond; real updates come seconds apart (`wait:`).
    const prompts = [
      "todo:old wait:20 reply:earlier",
      "sentprompt ask wait:20 todo:0 wait:20 read:a.rs read:b.rs wait:20 todo:1 wait:20 read:c.rs wait:20 todo:2 wait:20 read:d.rs wait:20 todo:3 wait:20 failcmd reply:finished",
      "todo:1 wait:20 boundary:after-todo",
      "reply:before-inversion wait:20 parallelpatch wait:20 reply:after-inversion",
    ];
    const agent = await connection.api.agents.create({ config: { provider: `${PROVIDER}/footer` }, cwd, title: "todo rows", prompt: prompts[0]! });
    await settle(agent.id);
    for (const prompt of prompts.slice(1)) {
      await connection.api.agents.ref(agent.id).send(prompt);
      await settle(agent.id);
    }

    // A conversation whose standard-level rows are only todo updates (every
    // read and failed command folds into the turn's work card), opened in its
    // own browser context so `hostStacksRows` starts unmeasured.
    const checklistOnlyPrompts = [
      "todo:old wait:20 reply:checklist-intro",
      "read:a.rs wait:20 todo:0 wait:20 read:b.rs wait:20 todo:1 wait:20 read:c.rs wait:20 todo:2 wait:20 failcmd reply:checklist-only-done",
    ];
    const checklistOnlyAgent = await connection.api.agents.create({
      config: { provider: `${PROVIDER}/footer` },
      cwd,
      title: "todo only rows",
      prompt: checklistOnlyPrompts[0]!,
    });
    await settle(checklistOnlyAgent.id);
    for (const prompt of checklistOnlyPrompts.slice(1)) {
      await connection.api.agents.ref(checklistOnlyAgent.id).send(prompt);
      await settle(checklistOnlyAgent.id);
    }

    browser = await launchChrome();
    const connected = await connectPage(browser, web.url, daemon.host, { width: 1400, height: 3000 });
    page = connected.page;
    errors = connected.errors;
    // Every turn laid out in full, as the report shows them.
    await page.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "{}") as Record<string, unknown>;
      localStorage.setItem("@paseo:app-settings", JSON.stringify({ ...settings, chatDisplay: "full" }));
    });
    await page.goto(`${web.url}/h/${connected.serverId}/agent/${agent.id}`);
    // Paseo 0.19 asks before it runs a plugin in the app.
    const toolbars = page.locator('[data-testid="footer-toolbar"]');
    const allow = page.getByText("Allow", { exact: true });
    await Promise.race([allow.waitFor({ timeout: 60_000 }), toolbars.first().waitFor({ timeout: 60_000 })]).catch(() => {});
    if (await allow.isVisible()) await allow.click();
    await page.getByText("after-todo", { exact: true }).waitFor({ timeout: 120_000 });
    await page.getByText("Sent prompt", { exact: true }).waitFor({ timeout: 10_000 });
    // Rows settle a layout pass after they mount.
    await page.waitForTimeout(2_000);

    const checklistConnected = await connectPage(browser, web.url, daemon.host, { width: 1400, height: 3000 });
    checklistOnlyPage = checklistConnected.page;
    checklistOnlyErrors = checklistConnected.errors;
    await checklistOnlyPage.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "{}") as Record<string, unknown>;
      localStorage.setItem("@paseo:app-settings", JSON.stringify({ ...settings, chatDisplay: "full" }));
    });
    await checklistOnlyPage.goto(`${web.url}/h/${checklistConnected.serverId}/agent/${checklistOnlyAgent.id}`);
    const checklistToolbars = checklistOnlyPage.locator('[data-testid="footer-toolbar"]');
    const checklistAllow = checklistOnlyPage.getByText("Allow", { exact: true });
    await Promise.race([checklistAllow.waitFor({ timeout: 60_000 }), checklistToolbars.first().waitFor({ timeout: 60_000 })]).catch(() => {});
    if (await checklistAllow.isVisible()) await checklistAllow.click();
    await checklistOnlyPage.getByText("checklist-only-done", { exact: true }).waitFor({ timeout: 120_000 });
    await checklistOnlyPage.getByText("checklist-intro", { exact: true }).waitFor({ timeout: 10_000 });
    await checklistOnlyPage.waitForTimeout(2_000);
  }, 900_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await connection?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }, 120_000);

  it("stacks folded todo rows like calls and leaves 4pt before the reply", async () => {
    const drawn = await rowsBetween(page, "Sent prompt", "finished");
    const pairs = drawn.slice(1).map((row, index) => ({
      from: drawn[index]!.text.slice(0, 32),
      to: row.text.slice(0, 32),
      gap: Math.round(row.top - drawn[index]!.bottom),
    }));
    // Sent prompt, question, three folded updates, the checklist, reply (failed command folded into the reply's work card).
    expect(drawn, JSON.stringify(pairs)).toHaveLength(7);
    // Since 0.23 projected work items stay in Paseo's native tool sequence.
    const workGap = atLeast(webHostVersion(), [0, 23, 0]) ? 0 : 4;
    expect(pairs.map((pair) => pair.gap), JSON.stringify(pairs)).toEqual([workGap, workGap, workGap, workGap, workGap, 4]);
  });

  it("keeps consecutive tools flush when the first one finishes last", async () => {
    const rows = await rowsBetween(page, "before-inversion", "after-inversion");
    expect(rows).toHaveLength(4);
    expect(rows[1]!.text).toContain("slow.md");
    expect(rows[2]!.text).toContain("quick.md");
    const gaps = rows.slice(2).map((row, index) => Math.round(row.top - rows[index + 1]!.bottom));
    expect(gaps).toEqual([atLeast(webHostVersion(), [0, 23, 0]) ? 0 : 4, 4]);
  });

  it("stacks checklist-only standard turns without -12pt overlap when no tool pair precedes them", async () => {
    const drawn = await rowsBetween(checklistOnlyPage, "Map the call chain", "checklist-only-done");
    const pairs = drawn.slice(1).map((row, index) => ({
      from: drawn[index]!.text.slice(0, 32),
      to: row.text.slice(0, 32),
      gap: Math.round(row.top - drawn[index]!.bottom),
    }));
    // Two folded todo updates, the final checklist, and the reply.
    expect(drawn, JSON.stringify(pairs)).toHaveLength(4);
    const workGap = atLeast(webHostVersion(), [0, 23, 0]) ? 0 : 4;
    expect(pairs.map((pair) => pair.gap), JSON.stringify(pairs)).toEqual([workGap, workGap, 4]);
  });

  it("keeps the host gap under a checklist above a Codex rule", async () => {
    const gap = await page.evaluate(() => {
      const block = [...document.querySelectorAll("[data-bcblock]")].find((element) => element.textContent === "after-todo")!;
      const rule = block.previousElementSibling!.firstElementChild!.getBoundingClientRect();
      const checklist = [...document.querySelectorAll("[data-bcroot]")]
        .filter((root) => root.getBoundingClientRect().height > 0 && !root.contains(block) &&
          (root.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING))
        .at(-1)!;
      const box = checklist.getBoundingClientRect();
      return { text: checklist.textContent?.slice(0, 5), gap: Math.round(rule.top - box.bottom) };
    });
    expect(gap).toEqual({ text: "Tasks", gap: 12 });
  });

  it("leaves 4pt after a merged patch on first load without another pair of tool rows", async () => {
    const agent = await connection.api.agents.create({
      config: { provider: `${PROVIDER}/footer` },
      cwd: path.join(daemon.home, "work"),
      title: "merged patches",
      prompt: "reply:before-patch wait:20 patch:guide.md wait:20 patch:guide.md wait:20 reply:after-patch",
    });
    await settle(agent.id);
    // A new context starts with no session-wide row gap measurement.
    const { page: fresh, serverId, errors: patchErrors } = await connectPage(browser, web.url, daemon.host);
    try {
      await fresh.evaluate(() => {
        const settings = JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "{}");
        localStorage.setItem("@paseo:app-settings", JSON.stringify({ ...settings, chatDisplay: "full" }));
      });
      await fresh.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
      const allow = fresh.getByText("Allow", { exact: true });
      await allow.or(fresh.locator('[data-testid="footer-toolbar"]')).first().waitFor();
      if (await allow.isVisible()) await allow.click();
      await fresh.getByText("after-patch", { exact: true }).waitFor();
      await expect.poll(async () => {
        const rows = await rowsBetween(fresh, "before-patch", "after-patch");
        return rows.length === 3 && rows[1]!.text.includes("guide.md")
          ? Math.round(rows[2]!.top - rows[1]!.bottom) : rows.map((row) => row.text);
      }).toBe(4);
      expect(patchErrors.filter((error) => !/favicon|Failed to load resource/.test(error))).toEqual([]);
    } finally {
      await fresh.context().close();
    }
  }, 90_000);

  it("raises no page errors", () => {
    expect(errors.filter((error) => !/favicon|Failed to load resource/.test(error))).toEqual([]);
    expect(checklistOnlyErrors.filter((error) => !/favicon|Failed to load resource/.test(error))).toEqual([]);
  });
});
