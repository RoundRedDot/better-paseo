/**
 * The installed Paseo app's own web build (`app-dist` in the app bundle),
 * served locally and driven by Chrome through playwright-core, against a
 * private daemon. The host's real layout code lays the timeline out, so a
 * measurement here checks the plugin against what Paseo actually draws,
 * not against the plugin's own idea of it.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Browser, Locator, Page } from "playwright-core";

/** Textarea before 0.23, rich prompt editor since 0.23. */
export function composerInput(scope: Page | Locator) {
  return scope.locator('[data-composer-input]:visible, [data-prompt-editor][contenteditable="true"]:visible');
}

export function composerDraft(input: Locator) {
  return input.evaluate((node) =>
    node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement ? node.value : node.textContent);
}

const APP = process.env.PASEO_APP ?? "/Applications/Paseo.app";
const DIST = path.join(APP, "Contents/Resources/app-dist");
const CHROME = "/Applications/Google Chrome.app";

/** The app's version, read from its bundle; null when it cannot be read. */
export function webHostVersion(): string | null {
  try {
    return execFileSync("/usr/bin/defaults", ["read", path.join(APP, "Contents/Info"), "CFBundleShortVersionString"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

/** Whether this machine can run a web host: the app's web build and Chrome. */
export function webHostAvailable(): boolean {
  return fs.existsSync(path.join(DIST, "index.html")) && fs.existsSync(CHROME);
}

const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

/** Serves the web build; any path that is not a file gets `index.html`, as the app's router expects. */
export async function serveWebHost(): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    let file = path.join(DIST, pathname);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function launchChrome(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  return chromium.launch({ channel: "chrome", headless: true });
}

/**
 * A page connected to the daemon at `daemonHost` ("127.0.0.1:port") through
 * the app's direct connection screen. Returns the page and the host's server
 * id, which the app's routes take (`/h/<serverId>/agent/<agentId>`).
 */
export async function connectPage(browser: Browser, webUrl: string, daemonHost: string,
  viewport = { width: 1400, height: 1000 }): Promise<{ page: Page; serverId: string; errors: string[] }> {
  const context = await browser.newContext({ viewport, locale: "en-US", colorScheme: "light" });
  // Never reach a daemon on the default port: the test owns its own.
  await context.route(/:6767\//, (route) => route.abort());
  await context.routeWebSocket(/:6767/, (socket) => socket.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text().slice(0, 300)); });
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 300)));
  await page.goto(`${webUrl}/`);
  const [hostName, port] = daemonHost.split(":") as [string, string];
  const direct = page.getByText(/Direct connection/).filter({ visible: true }).first();
  await direct.waitFor({ timeout: 180_000 });
  await direct.click();
  await page.locator("input").nth(0).fill(hostName);
  await page.locator("input").nth(1).fill(port);
  await page.getByText(/^Connect$/).last().click();
  const serverId = await waitFor(page, () => page.evaluate(() => {
    const registry = JSON.parse(localStorage.getItem("@paseo:daemon-registry") ?? "[]") as Array<{ serverId?: string }>;
    return registry[0]?.serverId ?? null;
  }), 60_000).catch(async (error: unknown) => {
    await page.screenshot({ path: path.join(process.env.BP_WEB_HOST_DEBUG ?? "/tmp", "bp-web-host-connect.png") }).catch(() => {});
    const storage = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)?.slice(0, 400)])));
    throw new Error(`${String(error)}; localStorage: ${JSON.stringify(storage)}; errors: ${errors.slice(0, 5).join(" | ")}`);
  });
  return { page, serverId, errors };
}

async function waitFor<T>(page: Page, read: () => Promise<T | null>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    await page.waitForTimeout(250);
  }
  throw new Error("timed out waiting on the web host");
}

/**
 * Newer hosts ask once per app before they run a plugin ("Allow plugin in
 * this app?"). Allows it when the question comes up within `timeoutMs`.
 */
export async function allowPlugin(page: Page, timeoutMs = 60_000): Promise<void> {
  const allow = page.getByText(/^Allow$/).last();
  await allow.waitFor({ timeout: timeoutMs }).then(() => allow.click(), () => {});
}
