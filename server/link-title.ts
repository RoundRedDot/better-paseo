import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { publicHost } from "./favicon";

/**
 * Reads a web page's title for the link card (`link.title`): one request per
 * address, kept for an hour when it found a title and ten minutes when not.
 */

const TIMEOUT_MS = 4_000;
const MAX_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const MAX_TITLE = 200;
const FOUND_TTL_MS = 60 * 60 * 1000;
const MISSING_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 256;

/** Loopback, private, link-local, carrier-grade NAT, unique-local and unspecified addresses. */
export function privateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const ip = mapped ?? address;
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const lower = ip.toLowerCase();
  return lower === "::" || lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[name.toLowerCase()] ?? whole;
  });
}

function metaContent(html: string, key: string): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (name?.toLowerCase() !== key) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = content?.[1] ?? content?.[2];
    if (value) return value;
  }
  return null;
}

/** The page's own title: `og:title`, then `twitter:title`, then `<title>`; null when blank. */
export function extractTitle(html: string): string | null {
  const head = html.slice(0, MAX_BYTES);
  const raw = metaContent(head, "og:title") ?? metaContent(head, "twitter:title")
    ?? /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? null;
  if (raw === null) return null;
  const title = decodeEntities(raw).replace(/\s+/g, " ").trim();
  if (!title) return null;
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;
}

/** The charset a page declares in its header or its first bytes; UTF-8 otherwise. */
export function pageCharset(contentType: string | null, head: Uint8Array): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const ascii = Buffer.from(head.subarray(0, 2048)).toString("latin1");
  return /<meta[^>]+charset=["']?([\w-]+)/i.exec(ascii)?.[1]?.toLowerCase() ?? "utf-8";
}

type Fetch = (url: string, init: { signal: AbortSignal; redirect: "manual"; headers: Record<string, string> }) => Promise<Response>;
type Resolve = (host: string) => Promise<string[]>;

const resolveAll: Resolve = async (host) => (await dnsLookup(host, { all: true })).map((entry) => entry.address);

/** Whether the daemon may read this address: http(s), a public name, no private address behind it. */
async function allowed(url: URL, resolve: Resolve): Promise<boolean> {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!publicHost(host)) return false;
  try {
    const addresses = await resolve(host);
    return addresses.length > 0 && !addresses.some(privateAddress);
  } catch {
    return false;
  }
}

async function readHead(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.length;
  }
  void reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}

export function createLinkTitleLookup(deps: { fetch: Fetch; resolve: Resolve; now(): number } = { fetch, resolve: resolveAll, now: Date.now }) {
  const cache = new Map<string, { title: string | null; at: number }>();
  const inflight = new Map<string, Promise<string | null>>();

  async function read(start: URL): Promise<string | null> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!(await allowed(url, deps.resolve))) return null;
      const response = await deps.fetch(url.href, { signal, redirect: "manual", headers: {
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        "user-agent": "Mozilla/5.0 (compatible; link-preview)",
      } });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        void response.body?.cancel().catch(() => {});
        if (!location) return null;
        url = new URL(location, url);
        continue;
      }
      const type = response.headers.get("content-type");
      if (!response.ok || !/^\s*(text\/html|application\/xhtml\+xml)/i.test(type ?? "")) {
        void response.body?.cancel().catch(() => {});
        return null;
      }
      const head = await readHead(response);
      let html: string;
      try {
        html = new TextDecoder(pageCharset(type, head)).decode(head);
      } catch {
        html = new TextDecoder("utf-8").decode(head);
      }
      return extractTitle(html);
    }
    return null;
  }

  return async function lookup(raw: string): Promise<string | null> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    url.hash = "";
    const key = url.href;
    const known = cache.get(key);
    if (known && deps.now() - known.at < (known.title ? FOUND_TTL_MS : MISSING_TTL_MS)) return known.title;
    const running = inflight.get(key);
    if (running) return running;
    const request = read(url).catch(() => null).then((title) => {
      inflight.delete(key);
      cache.delete(key);
      cache.set(key, { title, at: deps.now() });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return title;
    });
    inflight.set(key, request);
    return request;
  };
}
