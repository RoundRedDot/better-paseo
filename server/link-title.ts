import { publicHost } from "./favicon";
import { createLimiter, createSafeGet, OVERLOADED, transientError, type SafeGet } from "./safe-fetch";

/**
 * Reads a web page's title for the link card (`link.title`): one request per
 * address, kept for an hour when it found a title and ten minutes when not.
 * Requests go through `safe-fetch.ts` (the addresses behind a name are
 * checked as the connection is made), at most four at a time.
 */

const TIMEOUT_MS = 4_000;
const MAX_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const MAX_TITLE = 200;
const FOUND_TTL_MS = 60 * 60 * 1000;
const MISSING_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 256;
/** At most this many pages read at once, and this many waiting. */
const CONCURRENCY = 4;
const QUEUE = 32;
const HTML = /^\s*(text\/html|application\/xhtml\+xml)/i;

export { privateAddress } from "./safe-fetch";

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

/**
 * Whether the daemon may ask for this address at all: http(s), no
 * credentials, a public DNS name.
 */
function allowed(url: URL): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  return publicHost(url.hostname.toLowerCase());
}

/** A page's title, or none; `retry` when there was no answer this time (never cached). */
export type LinkTitle = { title: string | null; retry: boolean };
const NONE: LinkTitle = { title: null, retry: false };
const RETRY: LinkTitle = { title: null, retry: true };

export function createLinkTitleLookup(deps: { get: SafeGet; now(): number } = { get: createSafeGet(), now: Date.now }) {
  const cache = new Map<string, { title: string | null; at: number }>();
  const inflight = new Map<string, Promise<LinkTitle>>();
  const limit = createLimiter(CONCURRENCY, QUEUE);

  /**
   * The page's title, none, or no answer this time: the deadline ran out, or
   * the site said it was busy or down (429, 5xx). Only a definite answer is
   * cached.
   */
  async function read(start: URL): Promise<LinkTitle> {
    // One deadline for the whole chain, redirects included.
    const deadline = deps.now() + TIMEOUT_MS;
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!allowed(url)) return NONE;
      const left = deadline - deps.now();
      if (left <= 0) return RETRY;
      const response = await deps.get(url, { timeoutMs: left, maxBytes: MAX_BYTES, headers: {
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        "user-agent": "Mozilla/5.0 (compatible; link-preview)",
      }, wantBody: (status, headers) => status >= 200 && status < 300 && HTML.test(String(headers["content-type"] ?? "")) });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.location;
        if (!location) return NONE;
        url = new URL(location, url);
        continue;
      }
      if (response.status === 408 || response.status === 429 || response.status >= 500) return RETRY;
      const type = response.headers["content-type"] ?? null;
      if (response.status < 200 || response.status >= 300 || !HTML.test(type ?? "")) return NONE;
      const head = new Uint8Array(response.body);
      let html: string;
      try {
        html = new TextDecoder(pageCharset(type, head)).decode(head);
      } catch {
        html = new TextDecoder("utf-8").decode(head);
      }
      return { title: extractTitle(html), retry: false };
    }
    // Too many redirects: a definite answer about this address.
    return NONE;
  }

  return async function lookup(raw: string): Promise<LinkTitle> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return { title: null, retry: false };
    }
    url.hash = "";
    const key = url.href;
    const known = cache.get(key);
    if (known && deps.now() - known.at < (known.title ? FOUND_TTL_MS : MISSING_TTL_MS)) return { title: known.title, retry: false };
    const running = inflight.get(key);
    if (running) return running;
    const request = limit(() => read(url)).then(
      (answer): LinkTitle => (answer === OVERLOADED ? RETRY : answer),
      (error: unknown): LinkTitle => ({ title: null, retry: transientError(error) }),
    ).then((answer) => {
      inflight.delete(key);
      // No answer this time (busy, slow, down): nothing to remember.
      if (answer.retry) return answer;
      cache.delete(key);
      cache.set(key, { title: answer.title, at: deps.now() });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return answer;
    });
    inflight.set(key, request);
    return request;
  };
}
