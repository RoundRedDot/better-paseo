/**
 * Google's favicon service behind the `favicon.google` RPC: one request per
 * host, kept for a day when it found an icon and an hour when it did not.
 */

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

type Fetch = (url: string, init: { signal: AbortSignal; redirect: "follow" }) => Promise<Response>;

export function createFaviconLookup(deps: { fetch: Fetch; now(): number } = { fetch, now: Date.now }) {
  const cache = new Map<string, { dataUri: string | null; at: number }>();
  const inflight = new Map<string, Promise<string | null>>();

  async function ask(host: string): Promise<string | null> {
    try {
      const response = await deps.fetch(googleFaviconUrl(host), { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
      const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
      if (!response.ok || !type.startsWith("image/")) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
      return `data:${type};base64,${bytes.toString("base64")}`;
    } catch {
      return null;
    }
  }

  return async function lookup(rawHost: string): Promise<string | null> {
    const host = rawHost.trim().toLowerCase();
    if (!publicHost(host)) return null;
    const known = cache.get(host);
    if (known && deps.now() - known.at < (known.dataUri ? FOUND_TTL_MS : MISSING_TTL_MS)) return known.dataUri;
    const running = inflight.get(host);
    if (running) return running;
    const request = ask(host).then((dataUri) => {
      inflight.delete(host);
      cache.delete(host);
      cache.set(host, { dataUri, at: deps.now() });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return dataUri;
    });
    inflight.set(host, request);
    return request;
  };
}
