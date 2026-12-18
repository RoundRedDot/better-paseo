import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { connect, createPrivateDaemon, installDirectoryPlugin, paseo, paseoBin } from "./helpers/real-daemon";
import { allowPlugin, connectPage, launchChrome, serveWebHost, webHostAvailable } from "./helpers/web-host";
import { pluginCopy } from "./helpers/plugin-copy";

it.skipIf(!paseoBin() || !webHostAvailable())("streams both a file selection and a whole reply block from their right-click menus", async () => {
  const web = await serveWebHost();
  const daemon = await createPrivateDaemon({ config: { daemon: { cors: { allowedOrigins: [web.url] } } } });
  let plugin: string | undefined;
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined;
  let connection: Awaited<ReturnType<typeof connect>> | undefined;
  let requestText = "";
  let streamRequested = false;
  let sendChunk: ((text: string) => void) | undefined;
  let finishTranslation: (() => void) | undefined;
  let autoCadence = false;
  const endpoint = http.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    requestText = body.messages.at(-1).content;
    streamRequested = body.stream === true;
    const event = (content: string, finish: string | null = null) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] })}\n\n`;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const wholeBlock = requestText.includes("Fixture");
    const secondReply = requestText.includes("Second");
    if (autoCadence && (wholeBlock || secondReply)) {
      // Replay realistic multi-chunk burst cadence (~600ms total): must show multiple intermediate frames before done.
      const parts = ["第一段内容，", "继续流式输出，", "第三段内容，", "第四段内容，", "最终完成。"];
      let index = 0;
      const pump = () => {
        if (index < parts.length) {
          response.write(event(parts[index++]!));
          setTimeout(pump, 110);
        } else {
          response.end(event("", "stop") + "data: [DONE]\n\n");
        }
      };
      setTimeout(pump, 60);
      return;
    }
    response.write(event(wholeBlock ? "整块" : "示例"));
    sendChunk = (text: string) => response.write(event(text));
    finishTranslation = () => response.end(event("译文", "stop") + "data: [DONE]\n\n");
  });
  try {
    await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
    const settings = path.join(daemon.home, "plugin-settings", "better-paseo");
    fs.mkdirSync(settings, { recursive: true });
    fs.writeFileSync(path.join(settings, "timeline-translation.json"), JSON.stringify({
      version: 1, values: { enabled: true, mode: "openai", endpointModel: "test-model",
        endpoint: `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}/v1` },
    }));
    await daemon.start();
    await installDirectoryPlugin(daemon, path.resolve(__dirname, "footer-provider"), "bp-footer");
    plugin = pluginCopy(undefined);
    await paseo(["plugin", "install", plugin, "--home", daemon.home], 600_000);
    // Workspace files open in the host editor. Exercise the plugin's details preview.
    const cwd = path.join(daemon.home, "work");
    fs.mkdirSync(cwd);
    const file = path.join(daemon.home, "selection.txt");
    fs.writeFileSync(file, "first example\nsecond example\nthird example");
    connection = await connect(daemon.host, "details-selection");
    const agent = await connection.api.agents.create({
      config: { provider: "bp-footer/footer" }, cwd, title: "File selection",
      prompt: "reply:[Fixture](../selection.txt)",
    });
    browser = await launchChrome();
    const { page, serverId, errors } = await connectPage(browser, web.url, daemon.host, { width: 1800, height: 1000 });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`${web.url}/h/${serverId}/agent/${agent.id}`);
    await allowPlugin(page);
    await page.getByText("Fixture", { exact: true }).click({ timeout: 30_000 });
    const body = page.getByTestId("details-body");
    await body.getByText(/first example/).last().waitFor({ timeout: 10_000 });
    await body.getByText(/first example/).last().click({ trial: true });
    await page.mouse.move(0, 0);
    const point = await body.evaluate((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let first: Node | undefined;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.textContent!;
        if (value.includes("first example")) first = node;
        if (!first || !value.includes("second example")) continue;
        const range = document.createRange();
        range.setStart(first, first.textContent!.indexOf("first") + 6);
        range.setEnd(node, value.indexOf("second") + 6);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        const rect = range.getClientRects()[0]!;
        return { x: rect.x + 3, y: rect.y + rect.height / 2 };
      }
      throw new Error("File text missing");
    });
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("example\nsecond");
    await page.mouse.click(point.x, point.y, { button: "right" });
    const menu = page.getByTestId("reply-block-menu");
    await menu.getByText("Translate selected", { exact: true }).waitFor({ timeout: 5_000 });
    await menu.getByText("Copy selected", { exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("example\nsecond");
    const gutter = body.getByTestId("preview-line-numbers");
    const first = (await gutter.getByText("1", { exact: true }).boundingBox())!;
    const second = (await gutter.getByText("2", { exact: true }).boundingBox())!;
    const x = first.x + first.width / 2;
    await page.mouse.move(x, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, second.y + second.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.mouse.click(x, second.y + second.height / 2, { button: "right" });
    await menu.getByText("Translate selected", { exact: true }).click();
    await page.getByText("示例", { exact: true }).waitFor({ timeout: 10_000 });
    expect(streamRequested).toBe(true);
    expect(await page.getByRole("button", { name: "Copy translation", exact: true }).count()).toBe(0);
    finishTranslation!();
    await page.getByText("示例译文", { exact: true }).waitFor({ timeout: 10_000 });
    expect(requestText).toContain("first example\nsecond example");
    expect(requestText).not.toContain("third example");

    await page.keyboard.press("Escape");
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.getByText("Fixture", { exact: true }).click({ button: "right" });
    await menu.getByText("Translate", { exact: true }).click();
    const reply = page.locator("[data-bcblock]").filter({ hasText: "整块" }).first();
    await reply.getByText("整块", { exact: true }).waitFor({ timeout: 10_000 });
    expect(requestText).toContain("Fixture");
    sendChunk!("流式");
    await reply.getByText("整块流式", { exact: true }).waitFor({ timeout: 10_000 });
    finishTranslation!();
    await reply.getByText("整块流式译文", { exact: true }).click({ button: "right", timeout: 10_000 });
    await menu.getByText("Show original", { exact: true }).click();
    await page.getByText("Fixture", { exact: true }).waitFor({ timeout: 10_000 });

    // Realistic un-gated cadence (~600ms total) on a second reply via footer whole-reply translate button:
    // verifies continuous intermediate frames appear well before completion instead of jumping straight to done.
    autoCadence = true;
    await connection.api.agents.ref(agent.id).send("reply:Second_streaming_reply");
    await page.getByText("Second streaming reply", { exact: true }).waitFor({ timeout: 15_000 });
    await page.evaluate(() => {
      const records: Array<{ t: number; text: string }> = [];
      // Exclude button discovery and automation waits, but include the entire click handler.
      let start: number | undefined;
      document.addEventListener("click", () => { start = performance.now(); }, { capture: true, once: true });
      const observer = new MutationObserver(() => {
        const blocks = [...document.querySelectorAll("[data-bcblock]")].map((el) => el.textContent ?? "").join("\n");
        if (start !== undefined && blocks.includes("第一段内容") && records.at(-1)?.text !== blocks) {
          records.push({ t: Math.round(performance.now() - start), text: blocks });
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      (window as unknown as { __bpStreamTrace?: { records: typeof records; stop(): void } }).__bpStreamTrace = {
        records,
        stop: () => observer.disconnect(),
      };
    });
    await expect.poll(() => page.getByTestId("footer-translate").count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await page.getByTestId("footer-translate").last().click();
    await page.getByText("第一段内容，继续流式输出，第三段内容，第四段内容，最终完成。", { exact: true }).waitFor({ timeout: 10_000 });
    const trace = await page.evaluate(() => {
      const holder = (window as unknown as { __bpStreamTrace?: { records: Array<{ t: number; text: string }>; stop(): void } }).__bpStreamTrace;
      holder?.stop();
      return holder?.records ?? [];
    });
    const intermediate = trace.filter((entry) => !entry.text.includes("最终完成。"));
    expect(intermediate.length, JSON.stringify(trace.map(({ t }) => t))).toBeGreaterThanOrEqual(2);
    expect(trace[0]!.t).toBeLessThan(400);
    expect(errors.filter((error) => !/favicon|Failed to load resource/i.test(error))).toEqual([]);
  } finally {
    endpoint.close();
    endpoint.closeAllConnections();
    await browser?.close();
    await connection?.close();
    await daemon.dispose();
    await web.close();
    if (plugin) fs.rmSync(plugin, { recursive: true, force: true });
  }
}, 900_000);
