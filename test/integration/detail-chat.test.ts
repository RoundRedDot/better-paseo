import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pluginCopy } from "./helpers/plugin-copy";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin, type PrivateDaemon } from "./helpers/real-daemon";
import { allowPlugin, composerDraft, composerInput, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";

describe.skipIf(!paseoBin() || !webHostAvailable())("conversation preview on the Tasks board", () => {
  let web: Awaited<ReturnType<typeof serveWebHost>>;
  let daemon: PrivateDaemon;
  let browser: Browser;
  let plugin: string;
  let id: string;
  let running: string;
  let cwd: string;

  beforeAll(async () => {
    web = await serveWebHost();
    daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "lane-provider"), "bp-lanes");
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "footer-provider"), "bp-footer");
    plugin = pluginCopy(process.env.BP_DETAIL_CHAT_PLUGIN_REF);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd);
    const setup = await connect(daemon.host);
    try {
      id = (await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Review export", prompt: "translation-test-echo Export ready" })).id;
      running = (await setup.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title: "Build index", prompt: "Indexing wait" })).id;
    } finally {
      await setup.close();
    }
    browser = await launchChrome();
  }, 600_000);

  afterAll(async () => {
    await browser?.close();
    await web?.close();
    await daemon?.dispose();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  });

  it.each([1600, 390])("supports the embedded composer at width %i", async (width) => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width, height: 900 });
    const client = await connect(daemon.host);
    const capture = async (name: string) => {
      if (process.env.BP_WEB_HOST_DEBUG) await page.screenshot({ path: path.join(process.env.BP_WEB_HOST_DEBUG, `chat-${width}-${name}.png`) });
    };
    try {
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      const desktop = width > 600;
      const card = page.getByTestId(`task-card-${desktop ? id : running}`);
      const unread = async () => (await client.daemon.fetchAgent(id))?.agent.requiresAttention;
      await card.waitFor({ timeout: 30_000 });
      if (desktop) expect(await unread()).toBe(true);
      await card.click();
      const chat = page.getByTestId("detail-chat");
      const open = page.getByTestId("detail-chat-open");
      await open.waitFor({ timeout: 12_000 });
      expect(await chat.count()).toBe(0);
      const bar = page.getByTestId("detail-action-bar");
      expect(await bar.getByTestId("detail-chat-open").count()).toBe(1);
      const background = () => open.evaluate((node) => getComputedStyle(node).backgroundColor);
      const rest = await background();
      await capture("summary");
      await open.hover();
      const openTip = page.getByTestId("board-tip").filter({ hasText: "View full conversation" });
      await openTip.waitFor({ timeout: 3000 });
      await page.mouse.move(0, 0);
      await openTip.waitFor({ state: "hidden", timeout: 3000 });
      if (desktop) {
        await expect.poll(background).toBe(rest);
        const frame = await open.boundingBox();
        await open.hover();
        await expect.poll(background).not.toBe(rest);
        expect(await open.boundingBox()).toEqual(frame);
        await capture("open-hover");
        await page.mouse.move(0, 0);
        await expect.poll(background).toBe(rest);
      }
      const originalBar = desktop ? await bar.boundingBox() : null;
      if (desktop) await page.keyboard.press("v");
      else await open.click();
      await chat.getByText(desktop ? /Export ready/ : /Indexing/).first().waitFor({ timeout: 15_000 });
      if (desktop) {
        await expect.poll(unread, { timeout: 10000 }).toBe(false);
        expect(originalBar).not.toBeNull();
        expect(await bar.count()).toBe(0);
        const pageBox = (await page.getByTestId("detail-chat-page").boundingBox())!;
        const replyBox = (await chat.getByText(/Export ready/).nth(1).boundingBox())!;
        const promptBox = await chat.evaluate((root) => {
          const text = Array.from(root.querySelectorAll("div, span"))
            .find((node) => node.childElementCount === 0 && node.textContent?.includes("translation-test-echo Export ready"));
          let bubble: HTMLElement | null = text instanceof HTMLElement ? text : text?.parentElement ?? null;
          while (bubble && getComputedStyle(bubble).backgroundColor === "rgba(0, 0, 0, 0)") bubble = bubble.parentElement;
          const rect = bubble?.getBoundingClientRect();
          return rect ? { x: rect.x, width: rect.width } : null;
        });
        expect(replyBox.x - pageBox.x).toBeCloseTo(12, 0);
        expect(promptBox).not.toBeNull();
        expect(pageBox.x + pageBox.width - (promptBox!.x + promptBox!.width)).toBeCloseTo(16, 0);
        expect(await page.getByTestId("detail-chat-page").evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
      } else {
        const pageBox = (await page.getByTestId("detail-chat-page").boundingBox())!;
        const promptBox = await chat.evaluate((root) => {
          const text = Array.from(root.querySelectorAll("div, span"))
            .find((node) => node.childElementCount === 0 && node.textContent?.includes("Indexing"));
          let bubble: HTMLElement | null = text instanceof HTMLElement ? text : text?.parentElement ?? null;
          while (bubble && getComputedStyle(bubble).backgroundColor === "rgba(0, 0, 0, 0)") bubble = bubble.parentElement;
          const rect = bubble?.getBoundingClientRect();
          return rect ? { x: rect.x, width: rect.width } : null;
        });
        expect(promptBox).not.toBeNull();
        expect(pageBox.x + pageBox.width - (promptBox!.x + promptBox!.width)).toBeCloseTo(16, 0);
      }
      await chat.getByTestId("message-input-root").waitFor({ timeout: 8000 });
      expect(await page.getByTestId("detail-chat-tab").count()).toBe(0);
      await capture("preview");
      const visibility = (hidden: boolean) => page.evaluate((hide) => {
        if (hide) Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        else Reflect.deleteProperty(document, "visibilityState");
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
      await visibility(true);
      await chat.waitFor({ state: "detached", timeout: 5000 });
      await visibility(false);
      await chat.getByText(desktop ? /Export ready/ : /Indexing/).first().waitFor({ timeout: 15_000 });
      await page.getByTestId("detail-chat-open-tab").hover();
      await page.getByTestId("board-tip").getByText("Open conversation").waitFor({ timeout: 3000 });
      await capture("hover");
      await page.mouse.move(0, 0);
      await page.getByTestId("board-tip").waitFor({ state: "hidden", timeout: 3000 });
      const editor = composerInput(chat);
      if (desktop) {
        await editor.click();
        await page.keyboard.type("translation-test-echo sidebar send!");
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Enter");
        await chat.getByText(/sidebar send/).nth(1).waitFor({ timeout: 15000 });
        // A new finish can raise attention again. Paseo acknowledges it on input focus.
        await editor.blur();
        await editor.focus();
        await expect.poll(unread, { timeout: 10000 }).toBe(false);
        await page.getByTestId("detail-chat-page").getByText("Review export", { exact: true }).first().click();
      } else {
        await editor.click();
        await page.keyboard.type("Mobile follow-up!");
        await page.keyboard.press("Backspace");
        await page.setViewportSize({ width, height: 540 });
        await expect.poll(async () => {
          const box = await editor.boundingBox();
          return box && box.y >= 0 && box.y + box.height <= 540;
        }).toBe(true);
        await capture("draft");
        await page.setViewportSize({ width, height: 900 });
        await page.keyboard.press("Meta+Enter");
        await chat.getByRole("list").getByText("Mobile follow-up", { exact: true }).waitFor({ timeout: 8000 });
        await capture("queued");
        // The modal handles Backspace only when focus is inside it and outside the editor.
        await page.getByTestId("detail-chat-back").focus();
      }
      const pressBack = async () => {
        const button = page.getByTestId("detail-chat-back");
        const fill = page.getByTestId("detail-chat-back-fill");
        const background = () => fill.evaluate((node) => getComputedStyle(node).backgroundColor);
        const frame = await button.boundingBox();
        const rest = await background();
        await button.hover();
        await expect.poll(background).not.toBe(rest);
        const hover = await background();
        await capture("back-hover");
        await page.mouse.down();
        await expect.poll(background).not.toBe(hover);
        expect(await background()).not.toBe(rest);
        expect(await button.boundingBox()).toEqual(frame);
        expect((await fill.boundingBox())!.height).toBe(32);
        await capture("back-pressed");
        await page.mouse.up();
      };
      const back = page.getByTestId("detail-chat-back");
      const backTip = page.getByTestId("board-tip").filter({ hasText: desktop ? "Back to messages (V / Backspace)" : "Back to messages (Backspace)" });
      await back.hover();
      await backTip.waitFor({ timeout: 3000 });
      await capture("back-tip");
      await page.mouse.move(width / 2, 450);
      await backTip.waitFor({ state: "hidden", timeout: 3000 });
      // A running agent owns Escape once the composer has focus.
      for (const key of desktop ? ["Backspace", "Escape"] : ["Backspace"]) {
        await page.keyboard.press(key);
        await chat.waitFor({ state: "detached", timeout: 5000 });
        await open.waitFor({ timeout: 5000 });
        expect(await page.getByTestId("detail-title").innerText()).toContain(desktop ? "Review export" : "Build index");
        if (desktop) expect(await unread()).toBe(false);
        if (key === "Backspace") {
          await open.click();
          await chat.waitFor({ timeout: 8000 });
          if (!desktop) await page.getByRole("dialog").filter({ has: chat }).waitFor({ timeout: 5000 });
        }
      }
      if (!desktop) {
        await pressBack();
        await open.waitFor({ timeout: 8000 });
        expect(await chat.count()).toBe(0);
      }
      if (desktop) {
        await page.getByTestId(`task-card-${running}`).getByTestId("task-card-title").click();
        await page.getByTestId("detail-title").filter({ hasText: "Build index" }).waitFor();
        const stop = bar.getByTestId("detail-bar-stop");
        // Narrow toolbars may show just the Stop icon.
        await stop.waitFor();
        const stopFrame = await stop.boundingBox();
        expect(stopFrame).not.toBeNull();
        await open.click();
        await chat.getByText(/Indexing/).first().waitFor({ timeout: 15_000 });
        expect(await bar.count()).toBe(0);
        await chat.getByTestId("message-input-root").waitFor({ timeout: 8000 });
        await capture("running");
        await back.focus();
        await page.keyboard.press("v");
        await expect.poll(() => stop.boundingBox()).toEqual(stopFrame);
        await page.keyboard.press("s");
        await expect.poll(() => stop.getAttribute("aria-label")).toMatch(/Confirm/i);
        const pending = await client.api.agents.create({
          config: { provider: "bp-lanes/lanes" }, cwd, title: "Check files", prompt: "hold:300 ask",
        });
        await page.getByTestId("lane-needs_input").getByTestId(`task-card-${pending.id}`).getByText("Check files", { exact: true }).click({ timeout: 15_000 });
        await page.getByTestId("detail-title").filter({ hasText: "Check files" }).waitFor({ timeout: 8000 });
        await page.keyboard.press("y");
        await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-bcdetailkey"))).toBe("Y");
        await page.keyboard.press("d");
        await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-bcdetailkey"))).toBe("D");
        await open.click();
        await chat.getByText(/echo lanes|Run echo/).first().waitFor({ timeout: 12_000 });
        expect(await bar.getByText(/^(Deny|Reject|Allow)$/).count()).toBe(0);
        await capture("permission");
        await chat.getByText(/^(Deny|Reject)$/).first().click({ timeout: 5000 });
        await chat.getByText("done", { exact: true }).first().waitFor({ timeout: 12_000 });
        await card.getByText("Review export", { exact: true }).click();
        await open.waitFor({ timeout: 8000 });
        expect(await chat.count()).toBe(0);

        const history = await client.api.agents.create({
          config: { provider: "bp-lanes/lanes" }, cwd, title: "Long history",
          prompt: "translation-test-echo\n" + Array.from({ length: 80 }, (_, i) => `Entry ${i} of the report`).join("\n"),
        });
        await page.getByTestId("lane-review").getByTestId(`task-card-${history.id}`).getByTestId("task-card-title").click();
        await page.getByTestId("detail-title").filter({ hasText: "Long history" }).waitFor();
        await page.getByTestId("detail-prompt-more").waitFor({ timeout: 8000 });
        await page.getByTestId("detail-message-more").filter({ hasText: "Show less" }).waitFor({ timeout: 8000 });
        // Markdown can grow after two identical scroll reads.
        const messages = page.getByTestId("detail-tab-messages-scroll");
        const bottom = () => messages.evaluate((scroll) => ({
          content: scroll.scrollHeight,
          viewport: scroll.clientHeight,
          remaining: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop,
        }));
        let lastHeight = 0;
        const atMessageEnd = async () => {
          const { content, viewport, remaining } = await bottom();
          const stable = content === lastHeight;
          lastHeight = content;
          return stable && content > viewport && Math.abs(remaining) <= 1;
        };
        await expect.poll(atMessageEnd, { timeout: 8000, message: "Long history opens at the bottom" }).toBe(true);
        const button = bar.getByTestId("detail-bar-open");
        const frame = (await open.boundingBox())!;
        const adjacent = (await button.boundingBox())!;
        expect(frame.y).toBe(adjacent.y);
        expect(frame.height).toBe(adjacent.height);
        expect(frame.x + frame.width).toBeLessThanOrEqual(adjacent.x);
        await messages.evaluate((scroll) => { scroll.scrollTop = 0; });
        await expect.poll(async () => (await bottom()).remaining).toBeGreaterThan(0);
        expect(await open.boundingBox()).toEqual(frame);
        await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
        await expect.poll(() => open.evaluate((node) => node.matches(":hover"))).toBe(true);
        await capture("pinned");
        await messages.evaluate((scroll) => { scroll.scrollTop = scroll.scrollHeight; });
        await expect.poll(atMessageEnd).toBe(true);
        expect(await button.getAttribute("data-bctip")).toBe("Open (Enter)");
        await open.click();
        await chat.getByText(/Entry 79/).first().waitFor({ timeout: 15_000 });
        const scrollable = () => chat.evaluate((root) => Array.from(root.querySelectorAll("div")).some((node) =>
          node.scrollHeight > node.clientHeight + 200 && ["auto", "scroll"].includes(getComputedStyle(node).overflowY)));
        await expect.poll(scrollable).toBe(true);
        if (process.env.BP_DETAIL_CHAT_OPEN_IN_TAB) {
          const action = chat.getByRole("button", { name: "Open conversation", exact: true });
          await editor.click();
          await page.keyboard.type("Keep my draft");
          await action.hover({ timeout: 5000 });
          await page.getByText("Open conversation", { exact: true }).first().waitFor({ timeout: 3000 });
          await capture("composer-tip");
          await action.click();
        } else {
          await page.getByTestId("detail-chat-open-tab").click();
        }
        await page.getByTestId("detail-chat-page").waitFor({ state: "hidden", timeout: 10_000 });
        await expect.poll(async () => (await client.daemon.fetchAgent(history.id))?.agent.requiresAttention, { timeout: 10_000 }).toBe(false);
        expect(await unread()).toBe(false);
        const tab = page.getByTestId(`workspace-tab-agent_${history.id}`);
        const returnToDetails = async () => {
          await page.getByTestId("plugin-sidebar-better-paseo-tasks").click();
          await page.getByTestId(`task-card-${history.id}`).getByTestId("task-card-title").click({ timeout: 15000 });
          await page.getByTestId("detail-title").filter({ hasText: "Long history" }).waitFor({ timeout: 8000 });
        };
        await tab.waitFor({ timeout: 10000 });
        if (process.env.BP_DETAIL_CHAT_OPEN_IN_TAB) {
          await expect.poll(() => composerDraft(composerInput(page.getByTestId("message-input-root"))))
            .toBe("Keep my draft");
        }
        const tabGutters = await page.getByTestId("agent-chat-scroll").filter({ visible: true }).first()
          .evaluate((node) => {
            const style = getComputedStyle(node.firstElementChild!);
            return [Number.parseFloat(style.paddingLeft), Number.parseFloat(style.paddingRight)];
          });
        expect(tabGutters[0]).toBeGreaterThanOrEqual(16);
        expect(tabGutters[1]).toBeGreaterThanOrEqual(16);
        await returnToDetails();
        // A scroll cancels the board tip. Let the restored history finish scrolling first.
        lastHeight = 0;
        await expect.poll(atMessageEnd, { timeout: 8000 }).toBe(true);
        await expect.poll(() => button.getAttribute("data-bctip")).toBe("Open (Enter)");
        // Scroll dismisses the current hint until the pointer leaves the mark.
        await page.mouse.move(0, 0);
        await button.scrollIntoViewIfNeeded();
        await button.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const bounds = (await button.boundingBox())!;
        const tip = page.getByTestId("board-tip").filter({ hasText: /^Open \(Enter\)$/ });
        for (const fraction of [0.2, 0.5, 0.96]) {
          const x = bounds.x + bounds.width * fraction;
          const y = bounds.y + bounds.height / 2;
          await page.mouse.move(x, y);
          await tip.waitFor({ timeout: 3000 });
          const right = await tip.evaluate((node) => (node as HTMLElement).offsetParent!.getBoundingClientRect().right);
          await expect.poll(async () => {
            const box = (await tip.boundingBox())!;
            const expected = Math.min(x - box.width / 2, right - 6 - box.width);
            return Math.abs(box.x - expected);
          }).toBeLessThanOrEqual(1.5);
          const box = (await tip.boundingBox())!;
          expect(Math.abs(box.y + box.height - y)).toBeLessThanOrEqual(20);
        }
        await capture("tab-open");
        await button.click();
        await tab.click({ button: "middle", timeout: 10000 });
        await tab.waitFor({ state: "detached", timeout: 8000 });
        await returnToDetails();
        // Closing the agent tab archives this fixture, so its Open action goes away.
        await page.getByTestId("detail-bar-unarchive").waitFor({ timeout: 8000 });
        expect(await button.count()).toBe(0);
      }
      expect(errors).toEqual([]);
    } catch (error) {
      await capture("error");
      throw new Error(`${String(error)}; ${errors.join(" | ")}; ${(await page.locator("body").innerText()).slice(-550)}`);
    } finally {
      await client.close();
      await page.close();
    }
  }, 240_000);

  it("sends a reply from the phone conversation and opens the same agent", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 390, height: 844 });
    const client = await connect(daemon.host);
    try {
      const agent = await client.api.agents.create({
        config: { provider: "bp-lanes/lanes" }, cwd, title: "Phone reply", prompt: "translation-test-echo Ready",
      });
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      await page.getByTestId("phone-stat-review").click({ timeout: 15000 });
      await page.getByTestId(`task-card-${agent.id}`).click({ timeout: 15000 });
      await page.getByTestId("detail-chat-open").click({ timeout: 10000 });
      const chat = page.getByTestId("detail-chat");
      await composerInput(chat).click({ timeout: 15000 });
      await page.keyboard.type("translation-test-echo phone reply");
      await page.keyboard.press("Enter");
      await chat.getByText(/phone reply/).nth(1).waitFor({ timeout: 15000 });
      if (process.env.BP_WEB_HOST_DEBUG) await page.screenshot({ path: path.join(process.env.BP_WEB_HOST_DEBUG, "chat-390-sent.png") });
      await page.getByTestId("detail-chat-open-tab").click();
      await chat.waitFor({ state: "detached", timeout: 8000 });
      await page.getByText(/phone reply/).nth(1).waitFor({ timeout: 15000 });
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  }, 120_000);

  it("keeps Todo titles clear of the sidebar preview scrollbar", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1490, height: 900 });
    const client = await connect(daemon.host);
    try {
      const agent = await client.api.agents.create({ config: { provider: "bp-footer/footer" }, cwd,
        title: "Preview checklist", prompt: "table:40 wait:20 todo:1 wait:20 reply:ready" });
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.evaluate(() => {
        const settings = JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "{}");
        localStorage.setItem("@paseo:app-settings", JSON.stringify({ ...settings, chatDisplay: "full" }));
      });
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      await page.getByTestId(`task-card-${agent.id}`).getByTestId("task-card-title").click({ timeout: 15000 });
      await page.getByTestId("detail-chat-open").click({ timeout: 10000 });
      const scroll = page.getByTestId("detail-chat").getByTestId("agent-chat-scroll");
      const title = scroll.getByText("2. Build the queue", { exact: true });
      const checklist = scroll.getByText("Tasks", { exact: true });
      await checklist.click({ timeout: 15_000 });
      await title.waitFor({ timeout: 15_000 });
      await expect.poll(() => scroll.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
      const bounds = (await scroll.boundingBox())!;
      const row = (await title.boundingBox())!;
      expect(bounds.x + bounds.width - row.x - row.width).toBeCloseTo(16, 0);
      await checklist.click();
      await title.waitFor({ state: "hidden" });
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  }, 120_000);

  it("opens local file links in the sidebar conversation preview", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1490, height: 900 });
    const client = await connect(daemon.host);
    try {
      const links = fs.mkdtempSync("/tmp/bp-chat-link-");
      fs.writeFileSync(path.join(links, "index.html"), "<h1>Linked HTML report</h1>");
      fs.writeFileSync(path.join(links, "report.md"), "# Linked report\n\nFile link body");
      fs.writeFileSync(path.join(links, "repro.sh"), "echo repro");
      const agent = await client.api.agents.create({
        config: { provider: "bp-footer/footer" }, cwd, title: "Chat links",
        prompt: `reply:见[独立_HTML_对照报告](file://${links}/index.html)、[实施报告](${links}/report.md)、[复现命令](${links}/repro.sh)`,
      });
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      await page.getByTestId(`task-card-${agent.id}`).getByTestId("task-card-title").click({ timeout: 20_000 });
      await page.getByTestId("detail-chat-open").click({ timeout: 10_000 });
      const chat = page.getByTestId("detail-chat");
      const panel = page.getByTestId("sidebar-file-panel");
      for (const [name, content] of [
        [`${links}/index.html`, "Linked HTML report"],
        [`${links}/report.md`, "Linked report"],
        [`${links}/repro.sh`, "echo repro"],
      ] as const) {
        const link = chat.getByRole("link", { name, exact: true });
        await link.waitFor({ timeout: 20_000 });
        await link.click();
        const floating = panel.getByTestId("details-floating");
        await floating.waitFor({ timeout: 5000 });
        if (name.endsWith("index.html")) await floating.locator("iframe").first().waitFor({ timeout: 5000 });
        else await floating.getByText(content, { exact: true }).waitFor({ timeout: 5000 });
        await floating.getByRole("button", { name: "Close details" }).click();
        await panel.waitFor({ state: "hidden", timeout: 5000 });
      }
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  }, 180_000);

  it("opens a file link from the phone conversation preview in its own drawer", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 390, height: 900 });
    const client = await connect(daemon.host);
    try {
      fs.writeFileSync(path.join(cwd, "chat-link-report.md"), "# Linked report\n\nFile link body");
      const agent = await client.api.agents.create({
        config: { provider: "bp-footer/footer" }, cwd, title: "Phone chat link",
        prompt: "reply:见[实施报告](chat-link-report.md) runcmd:60000",
      });
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      await page.getByTestId(`task-card-${agent.id}`).getByTestId("task-card-title").click({ timeout: 20_000 });
      await page.getByTestId("detail-chat-open").click({ timeout: 10_000 });
      const chat = page.getByTestId("detail-chat");
      const dialog = page.getByRole("dialog").filter({ has: chat });
      const link = chat.getByRole("link", { name: path.join(cwd, "chat-link-report.md"), exact: true });
      await link.waitFor({ timeout: 20_000 });
      await link.click();
      const floating = dialog.getByTestId("details-floating");
      await floating.waitFor({ timeout: 5000 });
      await floating.getByText("Linked report", { exact: true }).waitFor({ timeout: 5000 });
      await floating.getByRole("button", { name: "Close details" }).click();
      await floating.waitFor({ state: "hidden", timeout: 5000 });
      expect(await chat.isVisible()).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  }, 120_000);

  it("shows work in the preview after leaving the same running agent's tab", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1490, height: 900 });
    const client = await connect(daemon.host);
    try {
      const agent = await client.api.agents.create({ config: { provider: "bp-footer/footer" }, cwd,
        title: "Preview running work", prompt: "failcmd read:a.txt read:b.txt cmd runcmd:60000" });
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
      await page.locator("[data-bcworkdetails]").first().waitFor({ timeout: 15_000 });
      await page.getByTestId("plugin-sidebar-better-paseo-tasks").click();
      await page.getByTestId(`task-card-${agent.id}`).getByTestId("task-card-title").click();
      await page.getByTestId("detail-chat-open").click();
      const chat = page.getByTestId("detail-chat");
      const row = chat.getByText(/^Work · .*steps/).first();
      await row.click({ timeout: 15_000 });
      const steps = chat.getByTestId("work-step-list");
      await steps.waitFor({ timeout: 5000 });
      await chat.getByTestId("work-filter:file").click({ timeout: 5000 });
      await expect.poll(() => steps.getByTestId("work-step-cell").filter({ visible: true }).count()).toBe(2);
      if (process.env.BP_WEB_HOST_DEBUG) await page.screenshot({ path: path.join(process.env.BP_WEB_HOST_DEBUG, "preview-work.png") });
      const panel = chat.getByTestId("details-floating");
      const checkWidth = async () => {
        const pane = (await chat.boundingBox())!;
        const box = (await panel.boundingBox())!;
        expect(box.width).toBeCloseTo(pane.width, 0);
        expect(box.x + box.width / 2).toBeCloseTo(pane.x + pane.width / 2, 0);
      };
      await checkWidth();
      const scrim = chat.getByTestId("details-floating-scrim");
      await expect.poll(() => scrim.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
      await expect.poll(() => scrim.evaluate((node) => {
        const surface = node.closest('[data-testid="sidebar-inline"], [data-testid="sidebar-floating"]');
        if (!surface) return null;
        const mask = node.getBoundingClientRect();
        const box = surface.getBoundingClientRect();
        return [Math.round(mask.left - box.left), Math.round(mask.top - box.top), Math.round(mask.width - box.width), Math.round(mask.height - box.height)];
      })).toEqual([0, 0, 0, 0]);
      await expect.poll(async () => {
        const box = (await panel.boundingBox())!;
        return Math.round(box.y + box.height);
      }).toBe(page.viewportSize()!.height);
      const handle = chat.getByTestId("details-handle");
      const top = async () => Math.round((await panel.boundingBox())!.y);
      const limit = () => chat.getByTestId("agent-chat-scroll")
        .evaluate((node) => Math.ceil(node.getBoundingClientRect().top) + 12);
      const drag = async (dy: number) => {
        const box = (await handle.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + dy, { steps: 12 });
        await page.mouse.up();
      };
      const capture = async (name: string) => {
        if (process.env.BP_WEB_HOST_DEBUG) await page.screenshot({ path: path.join(process.env.BP_WEB_HOST_DEBUG, `handle-${name}.png`) });
      };
      const initial = await top();
      await handle.click();
      await page.waitForTimeout(400);
      await capture("full");
      const full = await top();
      await handle.click();
      await expect.poll(top).toBe(initial);
      await drag(-85);
      await page.waitForTimeout(400);
      await capture("drag");
      const dragged = await top();
      expect(full).toBe(await limit());
      expect(dragged).toBe(initial - 85);
      await handle.click();
      await expect.poll(top).toBe(await limit());
      await handle.click();
      await expect.poll(top).toBe(dragged);
      // Click at the release point without moving the mouse or waiting for a timer.
      await drag(40);
      await page.mouse.down();
      await page.mouse.up();
      await expect.poll(top).toBe(await limit());
      await handle.click();
      await expect.poll(top).toBe(dragged + 40);
      // A fast release can be farther up than the last delivered pointermove.
      const box = (await handle.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const session = await page.context().newCDPSession(page);
      const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", offset: number) =>
        session.send("Input.dispatchMouseEvent", { type, x, y: y - offset, button: "left",
          buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
      await mouse("mousePressed", 0);
      await mouse("mouseMoved", 40);
      await mouse("mouseReleased", 80);
      await session.detach();
      await expect.poll(top).toBe(dragged - 40);
      await page.mouse.click(x, y - 80);
      await expect.poll(top).toBe(await limit());
      await handle.click();
      await expect.poll(top).toBe(dragged - 40);
      await drag(-450);
      await expect.poll(top).toBe(await limit());
      await page.setViewportSize({ width: 1490, height: 780 });
      await expect.poll(top).toBe(await limit());
      const back = page.getByTestId("detail-chat-back");
      for (const action of ["Escape", "Backspace", "outside"]) {
        await checkWidth();
        if (action === "outside") {
          const button = (await back.boundingBox())!;
          await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
        } else {
          await page.keyboard.press(action);
        }
        await panel.waitFor({ state: "hidden", timeout: 3000 });
        expect(await chat.isVisible(), action).toBe(true);
        if (action === "Escape") {
          const edge = (await page.getByTestId("sidebar-resize").boundingBox())!;
          const before = (await chat.boundingBox())!.width;
          await page.mouse.move(edge.x + edge.width / 2, edge.y + 60);
          await page.mouse.down();
          await page.mouse.move(edge.x - 160, edge.y + 60, { steps: 10 });
          await page.mouse.up();
          await expect.poll(async () => (await chat.boundingBox())!.width).toBeGreaterThan(before + 50);
        }
        if (action !== "outside") {
          await row.click();
          await steps.waitFor();
        }
      }
      // The running agent's composer owns Escape after interaction with its timeline.
      await page.keyboard.press("Backspace");
      await chat.waitFor({ state: "hidden", timeout: 3000 });
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  });

  it("only folds Markdown that actually overflows the message preview", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1600, height: 1050 });
    const client = await connect(daemon.host);
    try {
      const create = (title: string, prompt: string) => client.api.agents.create({ config: { provider: "bp-lanes/lanes" }, cwd, title, prompt });
      const short = await create("Soft breaks", Array.from({ length: 11 }, (_, i) => `Line ${i}`).join("\n"));
      const wrapped = await create("Wrapped text", "自动换行的消息。".repeat(70));
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      const select = async (agentId: string) => {
        await page.getByTestId(`task-card-${agentId}`).click({ timeout: 20_000 });
        await page.getByTestId("detail-tab-messages").click();
      };
      const body = page.getByTestId("detail-prompt-text");
      const more = page.getByTestId("detail-prompt-more");
      const height = () => body.evaluate((node) => node.getBoundingClientRect().height);
      await select(short.id);
      await body.getByText(/Line 10/).waitFor();
      await expect.poll(() => more.count()).toBe(0);
      expect(await page.getByTestId("detail-prompt-fade").count()).toBe(0);

      await select(wrapped.id);
      await body.getByText(/自动换行/).waitFor();
      await more.waitFor({ timeout: 5000 });
      const folded = await height();
      const full = (await page.getByTestId("detail-prompt-measure").boundingBox())!.height;
      expect(full).toBeGreaterThan(folded);
      await more.click();
      await expect.poll(height).toBe(full);
      await more.click();
      await expect.poll(height).toBe(folded);
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  });

  it("supports quoting from right-click and text-selection menus in the sidebar conversation", async () => {
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1600, height: 900 });
    const client = await connect(daemon.host);
    try {
      await page.getByText(/^Skip setup$/).click({ timeout: 10_000 }).catch(() => {});
      await allowPlugin(page, 60_000);
      await page.goto(`${web.url}/h/${serverId}/plugin/better-paseo/surface/tasks`);
      await allowPlugin(page, 10_000);
      await page.getByTestId(`task-card-${id}`).click({ timeout: 20_000 });
      await page.getByTestId("detail-chat-open").click({ timeout: 10_000 });
      const chat = page.getByTestId("detail-chat");
      const reply = chat.getByText(/Export ready/).nth(1);
      await reply.waitFor({ timeout: 15_000 });
      const composer = composerInput(chat);
      const draft = () => composerDraft(composer);
      await composer.waitFor({ timeout: 10_000 });

      // 1. A quote preserves text already typed into the sidebar composer.
      await composer.click();
      await page.keyboard.type("Keep this draft ");
      await reply.click({ button: "right" });
      const menu = page.getByTestId("reply-block-menu");
      await menu.waitFor({ timeout: 5000 });
      await menu.getByText("Quote", { exact: true }).click();
      await expect.poll(draft).toMatch(/Keep this draft .*Export ready/);
      await composer.fill("");

      // 2. Drag-selecting text shows the floating selection bar with Add to chat,
      //    which inserts into the sidebar composer.
      const selectWord = () => reply.evaluate((node) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const textNode = walker.nextNode();
        if (!textNode || !textNode.textContent) return null;
        const start = textNode.textContent.indexOf("Export");
        if (start < 0) return null;
        const range = document.createRange();
        range.setStart(textNode, start);
        range.setEnd(textNode, start + "Export".length);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
        const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      const selectionPoint = await selectWord();
      expect(selectionPoint).not.toBeNull();
      const bar = page.locator("[data-bcselectionbar]");
      await bar.waitFor({ state: "attached", timeout: 5000 });
      await expect.poll(() => bar.evaluate((host) => {
        const buttons = Array.from(host.shadowRoot?.querySelectorAll("button") ?? []);
        const add = buttons.find((item) => item.dataset.label === "Add to chat");
        return add ? !add.hidden : false;
      })).toBe(true);
      await bar.evaluate((host) => {
        const buttons = Array.from(host.shadowRoot?.querySelectorAll("button") ?? []);
        const add = buttons.find((item) => item.dataset.label === "Add to chat");
        add?.click();
      });
      await expect.poll(draft).toMatch(/^Export\n?$/);
      await composer.fill("");

      // 3. Right-clicking the selection offers Quote selected and inserts into the sidebar composer.
      await page.mouse.move(0, 0);
      const point2 = await selectWord();
      expect(point2).not.toBeNull();
      const box = (await reply.boundingBox())!;
      await reply.click({
        button: "right",
        position: { x: Math.max(2, point2!.x - box.x), y: Math.max(2, point2!.y - box.y) },
      });
      await menu.getByText("Quote selected", { exact: true }).waitFor({ timeout: 5000 });
      await menu.getByText("Quote selected", { exact: true }).click();
      await expect.poll(draft).toContain("Export");
      expect(errors).toEqual([]);
    } finally {
      await client.close();
      await page.close();
    }
  }, 120_000);
});
