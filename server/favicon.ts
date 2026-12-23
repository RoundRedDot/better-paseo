/**
 * Google's favicon service behind the `favicon.google` RPC: one request per
 * host, kept for a day when it found an icon and an hour when it did not.
 * Requests go through `safe-fetch.ts` (a streamed size cap and one deadline),
 * at most four at a time; no redirect is followed.
 */
import { extractIcon } from "./link-title";
import { publicHost } from "../shared/public-host";
import { createLimiter, createSafeGet, OVERLOADED, transientError, thirdPartyVerdict, type SafeGet, type ThirdPartyVerdict } from "./safe-fetch";

const SERVICE = "https://t1.gstatic.com/faviconV2";
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 64 * 1024;
const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
const MISSING_TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 512;

/** A public DNS name: no IP address, no single label, no local-only suffix. */
export { publicHost } from "../shared/public-host";

export function googleFaviconUrl(host: string): string {
  return `${SERVICE}?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${host}`)}&size=32`;
}

/** At most this many Google requests at once, and this many waiting. */
const CONCURRENCY = 4;
const QUEUE = 64;

/** Google's answer: an icon, none, or no answer this time (ask again; never cached). */
export type FaviconAnswer = { dataUri: string | null; retry: boolean };

export function createFaviconLookup(deps: { get: SafeGet; verdict(host: string): Promise<ThirdPartyVerdict>; now(): number } = {
  get: createSafeGet(), verdict: (host) => thirdPartyVerdict(host), now: Date.now,
}) {
  async function ask(host: string): Promise<FaviconAnswer> {
    // One budget for the DNS check and Google's answer.
    const deadline = deps.now() + TIMEOUT_MS;
    // A company name under a public suffix can still be internal: a name the
    // daemon resolves to a private address, or behind a fake-IP proxy where
    // the answer cannot tell, is never sent to Google.
    const verdict = await deps.verdict(host);
    if (verdict === "unknown") return { dataUri: null, retry: true };
    if (verdict === "private") return { dataUri: null, retry: false };
    const left = deadline - deps.now();
    if (left <= 0) return { dataUri: null, retry: true };
    try {
      const response = await deps.get(new URL(googleFaviconUrl(host)), {
        timeoutMs: left, maxBytes: MAX_BYTES, wantBody: (status) => status === 200,
      });
      const raw = response.headers["content-type"];
      const type = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0]?.trim().toLowerCase() ?? "";
      // Google busy or down says nothing about the site: ask again later.
      if (response.status === 408 || response.status === 429 || response.status >= 500) return { dataUri: null, retry: true };
      if (response.status !== 200 || !type.startsWith("image/") || response.truncated || response.body.length === 0) {
        return { dataUri: null, retry: false };
      }
      return { dataUri: `data:${type};base64,${response.body.toString("base64")}`, retry: false };
    } catch {
      // Any failure reaching Google (its own DNS included) says nothing about the site.
      return { dataUri: null, retry: true };
    }
  }

  return cachedLookup(ask, deps.now);
}

export function createSiteIconLookup(get: SafeGet = createSafeGet(), now = Date.now) {
  return cachedLookup(async (host) => {
    const page = new URL(`https://${host}/`);
    const deadline = now() + TIMEOUT_MS;
    const none = { dataUri: null, retry: false };
    const retry = { dataUri: null, retry: true };
    try {
      const html = await get(page, {
        timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES,
        headers: { accept: "text/html", "accept-encoding": "identity" },
        wantBody: (status, headers) => status === 200 && /^text\/html\b/i.test(String(headers["content-type"])),
      });
      if (html.status === 408 || html.status === 429 || html.status >= 500) return retry;
      if (html.status !== 200 || !html.body.length) return none;
      const icon = extractIcon(html.body.toString("utf8"), page);
      if (!icon || (icon.origin === page.origin && icon.pathname === "/favicon.ico" && !icon.search)) return none;
      const left = deadline - now();
      if (left <= 0) return retry;
      const image = await get(icon, {
        timeoutMs: left, maxBytes: MAX_BYTES, wantBody: (status) => status === 200,
      });
      if (image.status === 408 || image.status === 429 || image.status >= 500) return retry;
      const type = String(image.headers["content-type"]).split(";")[0]!.trim().toLowerCase();
      if (image.status !== 200 || !/^image\/(png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon)$/.test(type)
        || image.truncated || !image.body.length) return none;
      return { dataUri: `data:${type};base64,${image.body.toString("base64")}`, retry: false };
    } catch (error) {
      return { dataUri: null, retry: transientError(error) };
    }
  }, now);
}

function cachedLookup(ask: (host: string) => Promise<FaviconAnswer>, now: () => number) {
  const cache = new Map<string, { dataUri: string | null; at: number }>();
  const inflight = new Map<string, Promise<FaviconAnswer>>();
  const limit = createLimiter(CONCURRENCY, QUEUE);

  return async function lookup(rawHost: string): Promise<FaviconAnswer> {
    const host = rawHost.trim().toLowerCase();
    if (!publicHost(host)) return { dataUri: null, retry: false };
    const known = cache.get(host);
    if (known && now() - known.at < (known.dataUri ? FOUND_TTL_MS : MISSING_TTL_MS)) return { dataUri: known.dataUri, retry: false };
    const running = inflight.get(host);
    if (running) return running;
    const request = limit(() => ask(host)).then(
      (answer) => (answer === OVERLOADED ? { dataUri: null, retry: true } : answer),
      () => ({ dataUri: null, retry: true }),
    ).then((answer) => {
      inflight.delete(host);
      // No answer this time (busy, slow, down): nothing to remember.
      if (answer.retry) return answer;
      cache.delete(host);
      cache.set(host, { dataUri: answer.dataUri, at: now() });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return answer;
    });
    inflight.set(host, request);
    return request;
  };
}
