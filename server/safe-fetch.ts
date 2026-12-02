import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * GET requests the daemon makes for a reply's links (page titles, favicons),
 * safe against reaching the user's own network:
 *
 * - The DNS answer is checked inside the connection's own `lookup`, so the
 *   address the socket connects to is the one that was checked. A name that
 *   resolves to a public address for a check and to a private one for the
 *   connection (DNS rebinding) cannot slip through; Host, SNI and the
 *   certificate check still use the name.
 * - One deadline covers DNS, connect, headers and body, and the body is
 *   counted as it streams: the request is dropped once it passes `maxBytes`.
 * - No redirect is followed here; a caller that follows one checks the next
 *   address again by calling `safeGet` with it.
 */

// 198.18.0.0/15 (benchmarking) is left out on purpose: proxies in fake-IP
// mode (Clash and the like) answer every name with an address there, so
// refusing it would refuse every page behind such a proxy.
const PRIVATE = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], // privacy:allow -- the private ranges this filter refuses
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], // privacy:allow -- the private ranges this filter refuses
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8], ["2001:db8::", 32], ["100::", 64],
] as const) PRIVATE.addSubnet(network, prefix, "ipv6");

/** The IPv4 address inside an IPv4-mapped or -compatible IPv6 address, in any spelling. */
function embeddedIPv4(address: string): string | null {
  let canonical: string;
  try {
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
  const match = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!match) return null;
  const high = parseInt(match[1]!, 16);
  const low = parseInt(match[2]!, 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

/** Loopback, private, link-local, shared, reserved, documentation and multicast addresses, in any spelling. */
export function privateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return PRIVATE.check(address, "ipv4");
  if (family !== 6) return true;
  const v4 = embeddedIPv4(address);
  if (v4) return PRIVATE.check(v4, "ipv4");
  return PRIVATE.check(address, "ipv6");
}

type Resolve = (host: string) => Promise<Array<{ address: string; family: number }>>;

/** System lookups still running, at most; past that a lookup fails at once. */
const MAX_LOOKUPS = 2;
const LOOKUP_TIMEOUT_MS = 3_000;
let lookups = 0;

/**
 * The system resolver (it honours /etc/hosts and a proxy's fake-IP DNS), with
 * a deadline. `getaddrinfo` runs on libuv's small thread pool and cannot be
 * cancelled: a resolver that hangs would hold those threads and slow the
 * daemon's file work. So at most two lookups run at a time, counted until the
 * system really answers, and the caller stops waiting after three seconds.
 */
const resolveAll: Resolve = (host) => new Promise((resolve, reject) => {
  if (lookups >= MAX_LOOKUPS) {
    reject(Object.assign(new Error("busy: too many DNS lookups running"), { code: "EBUSY" }));
    return;
  }
  lookups += 1;
  const timer = setTimeout(() => reject(Object.assign(new Error(`timeout: resolving ${host}`), { code: "ETIMEOUT" })), LOOKUP_TIMEOUT_MS);
  dnsLookup(host, { all: true }, (error, addresses) => {
    lookups -= 1;
    clearTimeout(timer);
    if (error) reject(error);
    else resolve(addresses);
  });
});

/**
 * A `lookup` for `http.request` that refuses a name with any private address
 * and hands the connection only the addresses it checked.
 */
export function publicOnlyLookup(resolve: Resolve = resolveAll, refuse: (address: string) => boolean = privateAddress): LookupFunction {
  return ((hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    resolve(hostname).then((addresses) => {
      if (addresses.length === 0 || addresses.some((entry) => refuse(entry.address))) {
        callback(Object.assign(new Error(`refused: ${hostname} resolves to a private address`), { code: "EPRIVATE" }));
        return;
      }
      if (options?.all) callback(null, addresses);
      else callback(null, addresses[0]!.address, addresses[0]!.family);
    }, (error: unknown) => callback(error));
  }) as LookupFunction;
}

const FAKE_IP = new BlockList();
FAKE_IP.addSubnet("198.18.0.0", 15, "ipv4");

/** A DNS answer for a third party: every address public, one private (or a fake-IP stand-in), or no answer yet. */
export type ThirdPartyVerdict = "public" | "private" | "unknown";

function fakeIp(address: string): boolean {
  const v4 = isIP(address) === 4 ? address : isIP(address) === 6 ? embeddedIPv4(address) : null;
  return v4 !== null && FAKE_IP.check(v4, "ipv4");
}

/**
 * Whether a name may be named to a third party (Google's favicon service).
 * Behind a fake-IP proxy every name resolves into 198.18.0.0/15, an internal
 * one included (in either IPv4 or IPv4-mapped IPv6 form), so such an answer
 * keeps the name here. A resolver that is busy or slow gives "unknown": ask
 * again later, but do not remember it as an answer.
 */
export async function thirdPartyVerdict(host: string, resolve: Resolve = resolveAll): Promise<ThirdPartyVerdict> {
  if (isIP(host)) return "private";
  try {
    const addresses = await resolve(host);
    if (addresses.length === 0) return "private";
    return addresses.some((entry) => privateAddress(entry.address) || fakeIp(entry.address)) ? "private" : "public";
  } catch (error) {
    return transientError(error) ? "unknown" : "private";
  }
}

/** A failure that says nothing about the site: the resolver or the network was busy, slow or down. */
export function transientError(error: unknown): boolean {
  const code = (error as { code?: string; name?: string } | null)?.code;
  const name = (error as { name?: string } | null)?.name;
  if (code === "EPRIVATE" || code === "ENOTFOUND" || code === "ENODATA") return false;
  return code !== undefined || name === "AbortError" || name === "TimeoutError";
}

/** Whether every address a name resolves to is public; false when it does not resolve in time. */
export async function resolvesPublic(host: string, resolve: Resolve = resolveAll): Promise<boolean> {
  if (isIP(host)) return !privateAddress(host);
  try {
    const addresses = await resolve(host);
    return addresses.length > 0 && !addresses.some((entry) => privateAddress(entry.address));
  } catch {
    return false;
  }
}

export interface SafeResponse {
  status: number;
  headers: IncomingHttpHeaders;
  /** At most `maxBytes`; `truncated` says whether the page went on. */
  body: Buffer;
  truncated: boolean;
}

export interface SafeGetOptions {
  timeoutMs: number;
  maxBytes: number;
  headers?: Record<string, string>;
  /**
   * Whether the body is wanted, decided from the status and headers; a
   * redirect or a page of the wrong type ends there, unread.
   */
  wantBody?(status: number, headers: IncomingHttpHeaders): boolean;
}

export type SafeGet = (url: URL, options: SafeGetOptions) => Promise<SafeResponse>;

/** `refuse` is the private-address filter; tests pass a looser one to reach a local server. */
export function createSafeGet(resolve: Resolve = resolveAll, refuse: (address: string) => boolean = privateAddress): SafeGet {
  const lookup = publicOnlyLookup(resolve, refuse);
  return (url, { timeoutMs, maxBytes, headers, wantBody }) => new Promise<SafeResponse>((resolvePromise, reject) => {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      reject(new Error(`refused: ${url.protocol}`));
      return;
    }
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
      method: "GET", headers, lookup, signal: AbortSignal.timeout(timeoutMs),
    }, (response) => {
      const status = response.statusCode ?? 0;
      if (wantBody && !wantBody(status, response.headers)) {
        resolvePromise({ status, headers: response.headers, body: Buffer.alloc(0), truncated: false });
        response.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      const finish = () => resolvePromise({ status, headers: response.headers, body: Buffer.concat(chunks), truncated });
      response.on("data", (chunk: Buffer) => {
        // Keep no more than the cap: the rest of a chunk is dropped as it arrives.
        const room = maxBytes - size;
        if (chunk.length >= room) {
          if (room > 0) chunks.push(chunk.subarray(0, room));
          size = maxBytes;
          truncated = chunk.length > room;
          if (truncated) {
            finish();
            response.destroy();
          }
          return;
        }
        chunks.push(chunk);
        size += chunk.length;
      });
      response.on("end", finish);
      response.on("error", (error) => (truncated ? undefined : reject(error)));
    });
    request.on("error", reject);
    request.end();
  });
}

/** A task the limiter turned away: the queue was full. Not an answer, so never cached. */
export const OVERLOADED = Symbol("overloaded");

/**
 * At most `concurrency` tasks at once, at most `queue` waiting; past that a
 * task is refused (resolves to `OVERLOADED`) instead of piling up. A finishing
 * task hands its slot straight to the next waiting one, so nothing arriving
 * in between can take it.
 */
export function createLimiter(concurrency: number, queue: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async function limit<T>(task: () => Promise<T>): Promise<T | typeof OVERLOADED> {
    if (running >= concurrency) {
      if (waiting.length >= queue) return OVERLOADED;
      // The slot is handed over still counted: `running` stays as it was.
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      running += 1;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
