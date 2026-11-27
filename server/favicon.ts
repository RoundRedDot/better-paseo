/**
 * Google's favicon service behind the `favicon.google` RPC: one request per
 * host, kept for a day when it found an icon and an hour when it did not.
 * Requests go through `safe-fetch.ts` (a streamed size cap and one deadline),
 * at most four at a time; no redirect is followed.
 */
import { createLimiter, createSafeGet, OVERLOADED, resolvesPublicForThirdParty, type SafeGet } from "./safe-fetch";

const SERVICE = "https://t1.gstatic.com/faviconV2";
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 64 * 1024;
const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
const MISSING_TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 512;

/** A public DNS name: no IP address, no single label, no local-only suffix. */
const PUBLIC_HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
const PRIVATE_SUFFIX = /\.(?:local|localhost|internal|intranet|lan|home|corp|test|invalid|example)$/;

/** Whether a host may be sent to Google at all: an intranet name never is. */
export function publicHost(host: string): boolean {
  return PUBLIC_HOST.test(host) && !PRIVATE_SUFFIX.test(host);
}

export function googleFaviconUrl(host: string): string {
  return `${SERVICE}?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${host}`)}&size=32`;
}

/** At most this many Google requests at once, and this many waiting. */
const CONCURRENCY = 4;
const QUEUE = 64;

export function createFaviconLookup(deps: { get: SafeGet; isPublic(host: string): Promise<boolean>; now(): number } = {
  get: createSafeGet(), isPublic: (host) => resolvesPublicForThirdParty(host), now: Date.now,
}) {
  const cache = new Map<string, { dataUri: string | null; at: number }>();
  const inflight = new Map<string, Promise<string | null>>();
  const limit = createLimiter(CONCURRENCY, QUEUE);

  async function ask(host: string): Promise<string | null> {
    // A company name under a public suffix can still be internal: a name the
    // daemon resolves to a private address, or behind a fake-IP proxy where
    // the answer cannot tell, is never sent to Google.
    if (!(await deps.isPublic(host))) return null;
    const response = await deps.get(new URL(googleFaviconUrl(host)), {
      timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES, wantBody: (status) => status === 200,
    });
    const raw = response.headers["content-type"];
    const type = (Array.isArray(raw) ? raw[0] : raw)?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (response.status !== 200 || !type.startsWith("image/") || response.truncated || response.body.length === 0) return null;
    return `data:${type};base64,${response.body.toString("base64")}`;
  }

  return async function lookup(rawHost: string): Promise<string | null> {
    const host = rawHost.trim().toLowerCase();
    if (!publicHost(host)) return null;
    const known = cache.get(host);
    if (known && deps.now() - known.at < (known.dataUri ? FOUND_TTL_MS : MISSING_TTL_MS)) return known.dataUri;
    const running = inflight.get(host);
    if (running) return running;
    const request = limit(() => ask(host)).catch(() => null).then((dataUri) => {
      inflight.delete(host);
      // Turned away by a full queue: no answer, so nothing to remember.
      if (dataUri === OVERLOADED) return null;
      cache.delete(host);
      cache.set(host, { dataUri, at: deps.now() });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return dataUri;
    });
    inflight.set(host, request);
    return request;
  };
}
