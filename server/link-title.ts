import { publicHost } from "../shared/public-host";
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

/** A tag longer than this is not one a title lives in; it is skipped unread. */
const MAX_TAG = 2048;

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? match[1] ?? match[2] ?? null : null;
}

/**
 * Where the tag opening at `at` ends: its ">" outside quotes; null when it runs
 * past MAX_TAG; -1 when the page ends first.
 */
function tagEnd(text: string, at: number): number | null {
  let quote = "";
  const limit = Math.min(text.length, at + MAX_TAG);
  for (let i = at + 1; i < limit; i += 1) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === "\"" || c === "'") {
      quote = c;
    } else if (c === ">") {
      return i;
    }
  }
  return limit === text.length ? -1 : null;
}

/** Whether `<name` at `at` opens that tag (not `<metadata` or `<titles`). */
function opensTag(lower: string, at: number, name: string): boolean {
  const next = lower.charAt(at + name.length + 1);
  return next === ">" || next === "/" || /\s/.test(next);
}

/**
 * The page's own title: `og:title`, then `twitter:title`, then `<title>`; null
 * when blank. One linear pass with `indexOf` over the lower-cased page: a page
 * of unclosed tags costs the same as a page of closed ones (a regex that
 * restarts at every `<meta` would scan the rest of the page each time).
 */
export function extractTitle(html: string): string | null {
  const head = html.slice(0, MAX_BYTES);
  // ASCII letters only: a full toLowerCase can change the length (Turkish
  // dotted I), and offsets found here cut the original.
  const lower = head.replace(/[A-Z]+/g, (run) => run.toLowerCase());
  const found: Record<string, string> = {};
  // A forward cursor: each tag is read up to its closing ">" outside quotes
  // (a title may say "v2 > v1"), at most MAX_TAG long, and the search goes on
  // after it, so every character is looked at once.
  let comment = lower.indexOf("<!--");
  for (let at = lower.indexOf("<meta"); at !== -1; ) {
    // A <meta inside an HTML comment is not a tag: jump past the comment.
    if (comment !== -1 && comment < at) {
      const close = lower.indexOf("-->", comment + 4);
      if (close === -1) break;
      if (close > at) {
        at = lower.indexOf("<meta", close + 3);
        comment = lower.indexOf("<!--", close + 3);
        continue;
      }
      comment = lower.indexOf("<!--", close + 3);
      continue;
    }
    if (!opensTag(lower, at, "meta")) {
      at = lower.indexOf("<meta", at + 5);
      continue;
    }
    const end = tagEnd(lower, at);
    if (end === -1) break;
    if (end === null) {
      at = lower.indexOf("<meta", at + MAX_TAG);
      continue;
    }
    const tag = head.slice(at, end + 1);
    const key = (attribute(tag, "property") ?? attribute(tag, "name"))?.toLowerCase();
    if ((key === "og:title" || key === "twitter:title") && !(key in found)) {
      const content = attribute(tag, "content");
      if (content) found[key] = content;
    }
    if ("og:title" in found) break;
    at = lower.indexOf("<meta", end + 1);
  }
  let raw: string | null = found["og:title"] ?? found["twitter:title"] ?? null;
  if (raw === null) {
    let at = lower.indexOf("<title");
    while (at !== -1 && !opensTag(lower, at, "title")) at = lower.indexOf("<title", at + 6);
    const open = at === -1 ? -1 : lower.indexOf(">", at);
    const close = open === -1 ? -1 : lower.indexOf("</title", open);
    raw = close === -1 ? null : head.slice(open + 1, close);
  }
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

/**
 * A page's title, or none; `retry` when there was no answer this time (never
 * cached); `maxAgeMs` how much longer a definite answer stays good, so the
 * client keeps it no longer than the daemon does.
 */
export type LinkTitle = { title: string | null; retry: boolean; maxAgeMs?: number };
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
    if (known) {
      const left = known.at + (known.title ? FOUND_TTL_MS : MISSING_TTL_MS) - deps.now();
      if (left > 0) return { title: known.title, retry: false, maxAgeMs: left };
    }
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
      return { ...answer, maxAgeMs: answer.title ? FOUND_TTL_MS : MISSING_TTL_MS };
    });
    inflight.set(key, request);
    return request;
  };
}
