import { constants as zlib, createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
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

/** A <meta> longer than this is not one a title lives in; its attributes are not read. */
const MAX_TAG = 2048;

function space(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
}

interface Tag {
  /** Offset of the tag's ">"; -1 when the page ends first. */
  end: number;
  /** Ends in "/>" outside any attribute value. */
  selfClosing: boolean;
  /** Each attribute's first value, by lower-case name, when asked for. */
  attributes: Map<string, string> | null;
}

/**
 * Reads the attributes of the tag opening at `tagStart`, whose name ends at
 * `at`, as a browser does:
 * one name at a time, each value consumed whole (quoted, or up to white space
 * or ">"), so text inside a value is never taken for an attribute and a "/" in
 * an unquoted value does not close the tag. Looks at each character once.
 */
function readTag(head: string, lower: string, tagStart: number, at: number, collect: boolean): Tag {
  let attributes = collect ? new Map<string, string>() : null;
  // Past the cap the tag is not read, only passed over: collect nothing more.
  // The same bound the caller keeps: the tag from its "<" on.
  const collectUntil = tagStart + MAX_TAG;
  let i = at;
  const done = (end: number, selfClosing: boolean): Tag => ({ end, selfClosing, attributes });
  for (;;) {
    while (i < lower.length && space(lower.charCodeAt(i))) i += 1;
    if (i >= lower.length) return done(-1, false);
    const c = lower[i];
    if (c === ">") return done(i, false);
    if (c === "/") {
      if (lower[i + 1] === ">") return done(i + 1, true);
      i += 1;
      continue;
    }
    // A name runs to white space, "/", ">" or "="; a leading "=" belongs to it.
    const start = i;
    i += 1;
    while (i < lower.length) {
      const n = lower.charCodeAt(i);
      if (space(n) || n === 47 || n === 62 || n === 61) break;
      i += 1;
    }
    const nameEnd = i;
    while (i < lower.length && space(lower.charCodeAt(i))) i += 1;
    let from = -1;
    let to = -1;
    if (lower[i] === "=") {
      i += 1;
      while (i < lower.length && space(lower.charCodeAt(i))) i += 1;
      const q = lower[i];
      if (q === "\"" || q === "'") {
        const close = lower.indexOf(q, i + 1);
        if (close === -1) return done(-1, false);
        from = i + 1;
        to = close;
        i = close + 1;
      } else {
        from = i;
        while (i < lower.length && !space(lower.charCodeAt(i)) && lower[i] !== ">") i += 1;
        to = i;
      }
    }
    // Offsets first, text only for an attribute inside the cap: a long one is never copied.
    if (attributes && i >= collectUntil) attributes = null;
    if (attributes) {
      const name = lower.slice(start, nameEnd);
      if (!attributes.has(name)) attributes.set(name, from === -1 ? "" : head.slice(from, to));
    }
  }
}

/** Whether `c` ends a tag name: white space, "/" or ">". */
function endsName(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 12 || c === 13 || c === 47 || c === 62;
}

/**
 * The whole name of the tag opening at `at` ("meta", "meta-data", "title"...),
 * lower case; "" when `<` opens none.
 */
function tagName(lower: string, at: number): string {
  const first = lower.charCodeAt(at + 1);
  if (!(first >= 97 && first <= 122)) return "";
  let end = at + 2;
  while (end < lower.length && !endsName(lower.charCodeAt(end))) end += 1;
  return lower.slice(at + 1, end);
}

/** Where `</name>` closes raw text from `from` on, the whole name only; -1 when it never does. */
function closingTag(lower: string, name: string, from: number): number {
  const open = `</${name}`;
  for (let at = lower.indexOf(open, from); at !== -1; at = lower.indexOf(open, at + 1)) {
    const after = at + open.length;
    if (after === lower.length || endsName(lower.charCodeAt(after))) return at;
  }
  return -1;
}

/** Elements whose contents are text, not markup. */
const RAW_TEXT = new Set(["title", "script", "style", "textarea"]);

/**
 * Walks a page's markup in one forward pass, as a browser reads it: a comment
 * is recognised only between tags, a tag is read attribute by attribute to its
 * ">", a tag is known by its whole name, and the contents of <title>, <script>,
 * <style> and <textarea> are text, not markup, unless the tag closes itself
 * ("/>"); a <title> inside an inline <svg> is the drawing's, not the page's.
 * `meta` gets each <meta> shorter than MAX_TAG with its attributes; `title`
 * gets the text of each <title>. Either returns true to stop. Every character
 * is looked at about once, so a page of unclosed tags, quotes or comments costs
 * the same as an ordinary one.
 */
function scanMarkup(
  head: string,
  visit: { link?(attributes: Map<string, string>): boolean; meta(attributes: Map<string, string>): boolean; title?(text: string): boolean },
): void {
  // ASCII letters only: a full toLowerCase can change the length (Turkish
  // dotted I), and offsets found here cut the original.
  const lower = head.replace(/[A-Z]+/g, (run) => run.toLowerCase());
  // Inside an inline <svg>, a <title> names a drawing (a logo), not the page.
  let svgDepth = 0;
  let at = lower.indexOf("<");
  while (at !== -1) {
    if (lower.startsWith("<!--", at)) {
      const close = lower.indexOf("-->", at + 4);
      if (close === -1) return;
      at = lower.indexOf("<", close + 3);
      continue;
    }
    if (svgDepth > 0 && lower.startsWith("<![cdata[", at)) {
      // Text inside SVG: a "</svg>" written there closes nothing.
      const close = lower.indexOf("]]>", at + 9);
      if (close === -1) return;
      at = lower.indexOf("<", close + 3);
      continue;
    }
    if (svgDepth > 0 && lower.startsWith("</svg", at) && (at + 5 === lower.length || endsName(lower.charCodeAt(at + 5)))) {
      svgDepth -= 1;
      at = lower.indexOf("<", at + 5);
      continue;
    }
    const name = tagName(lower, at);
    if (!name) {
      at = lower.indexOf("<", at + 1);
      continue;
    }
    const tag = readTag(head, lower, at, at + 1 + name.length, name === "meta" || (name === "link" && !!visit.link));
    const end = tag.end;
    if (end === -1) return;
    let next = end + 1;
    if (name === "svg") {
      if (!tag.selfClosing) svgDepth += 1;
    } else if (name === "meta") {
      if (tag.attributes && end - at < MAX_TAG && visit.meta(tag.attributes)) return;
    } else if (svgDepth > 0) {
      // Inside SVG, <title>, <script> and <style> hold markup and CDATA, not
      // raw text: read on through them, CDATA skipped above.
    } else if (name === "link") {
      if (tag.attributes && visit.link?.(tag.attributes)) return;
    } else if (RAW_TEXT.has(name) && !tag.selfClosing) {
      const close = closingTag(lower, name, next);
      if (close === -1) return;
      if (name === "title" && visit.title?.(head.slice(next, close))) return;
      next = close + name.length + 2;
    }
    at = lower.indexOf("<", next);
  }
}

/** First HTTPS icon declared by the site, including a CDN or relative path. */
export function extractIcon(html: string, page: URL): URL | null {
  let icon: URL | null = null;
  scanMarkup(html, {
    meta: () => false,
    link(attributes) {
      if (!attributes.get("rel")?.toLowerCase().split(/\s+/).includes("icon")) return false;
      const href = decodeEntities(attributes.get("href")?.trim() ?? "");
      if (!href || !URL.canParse(href, page)) return false;
      const url = new URL(href, page);
      if (!allowed(url) || url.protocol !== "https:" || url.port) return false;
      icon = url;
      return true;
    },
  });
  return icon;
}

/** The page's own title: `og:title`, then `twitter:title`, then the first `<title>`; null when blank. */
export function extractTitle(html: string): string | null {
  const found: Record<string, string> = {};
  let titleText: string | null = null;
  scanMarkup(html.slice(0, MAX_BYTES), {
    meta(attributes) {
      const key = (attributes.get("property") ?? attributes.get("name"))?.toLowerCase();
      if ((key === "og:title" || key === "twitter:title") && !(key in found)) {
        const content = attributes.get("content");
        if (content) found[key] = content;
      }
      return "og:title" in found;
    },
    title(text) {
      titleText ??= text;
      return false;
    },
  });
  const raw = found["og:title"] ?? found["twitter:title"] ?? titleText;
  if (raw === null) return null;
  const title = decodeEntities(raw).replace(/\s+/g, " ").trim();
  if (!title) return null;
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;
}

/** The charset a page declares in its header or its first bytes; UTF-8 otherwise. */
export function pageCharset(contentType: string | null, head: Uint8Array): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  return metaCharset(Buffer.from(head.subarray(0, 2048)).toString("latin1")) ?? "utf-8";
}

/**
 * The charset a page's own <meta> declares: its `charset` attribute, or the
 * `content` of `http-equiv="content-type"`. Read as the title is, so neither
 * "charset=" in another attribute's text nor a <meta> inside a script counts.
 */
function metaCharset(text: string): string | null {
  let charset: string | null = null;
  scanMarkup(text, {
    meta(attributes) {
      const declared = attributes.get("charset")
        ?? (attributes.get("http-equiv")?.toLowerCase() === "content-type"
          ? /charset=["']?([\w-]+)/i.exec(attributes.get("content") ?? "")?.[1] : undefined);
      const value = declared?.trim().toLowerCase();
      if (value && /^[\w-]+$/.test(value)) charset = value;
      return charset !== null;
    },
  });
  return charset;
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
 * A body in plain bytes: as sent, or inflated from gzip, deflate or br, kept
 * to MAX_BYTES of output (a truncated download inflates as far as it goes);
 * null for an encoding it cannot read.
 */
function decompressed(body: Buffer, encoding: string): Promise<Buffer | null> {
  const kind = encoding.trim().toLowerCase();
  if (!kind || kind === "identity") return Promise.resolve(body);
  const inflater = kind === "gzip" || kind === "x-gzip" ? createGunzip({ finishFlush: zlib.Z_SYNC_FLUSH })
    : kind === "deflate" ? createInflate({ finishFlush: zlib.Z_SYNC_FLUSH })
      : kind === "br" ? createBrotliDecompress({ finishFlush: zlib.BROTLI_OPERATION_FLUSH })
        : null;
  if (!inflater) return Promise.resolve(null);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const done = (value: Buffer | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    inflater.on("data", (chunk: Buffer) => {
      const room = MAX_BYTES - size;
      chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
      size += Math.min(chunk.length, room);
      if (size >= MAX_BYTES) {
        done(Buffer.concat(chunks));
        inflater.destroy();
      }
    });
    inflater.on("end", () => done(Buffer.concat(chunks)));
    inflater.on("error", () => done(size > 0 ? Buffer.concat(chunks) : null));
    inflater.end(body);
  });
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
        "accept-encoding": "identity",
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
      // Asked for plain bytes, but a server may still send a compressed file.
      const body = await decompressed(response.body, String(response.headers["content-encoding"] ?? ""));
      if (!body) return NONE;
      const head = new Uint8Array(body);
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
