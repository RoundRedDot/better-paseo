import { useMemo, useSyncExternalStore } from "react";
import { Image } from "react-native";
import { faviconUrl } from "../tools/web-link";

/**
 * What this session knows about each site's favicon, shared by every row and
 * link that shows one, so a site is asked once:
 *
 * - loaded: later favicons draw at once, from the platform's image cache
 *   (the browser's HTTP cache, Fresco on Android, the native prose cache on iOS);
 * - failed: later ones show the globe and send no request, for ten minutes;
 * - pending: a prefetch already in flight is not sent again;
 * - Google's answer, when the user allows it and the site's own failed
 *   (`googleFavicons`): asked once per site through the daemon.
 *
 * A site is the link's origin (`https://www.example.com:8443`), so the
 * favicon is asked of the server the link points at; a tool row may key by
 * host alone (`web-favicon.tsx`). Listeners are per site: a favicon that
 * settles re-renders only what shows that site, not every link on screen.
 *
 * Plain module state: nothing here depends on a mount, and a link that
 * remounts must not ask again.
 */

const FAILED_TTL_MS = 10 * 60 * 1000;
/** Sites remembered; the oldest go first past this. */
const MAX_SITES = 512;

const loaded = new Set<string>();
const failed = new Map<string, number>();
const pending = new Set<string>();
/**
 * Google's answer per site: a data URI, null for none (asked again after ten
 * minutes, like a failed site), "pending" while asked.
 */
const google = new Map<string, string | null | "pending">();
const googleMissedAt = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();

function capped<K>(store: Set<K> | Map<K, unknown>): void {
  if (store.size <= MAX_SITES) return;
  const oldest = store.keys().next().value as K;
  store.delete(oldest);
}

function notify(site: string): void {
  for (const listener of listeners.get(site) ?? []) listener();
}

/** The favicon's address for a site: `<origin>/favicon.ico`, or by host for a key without a scheme. */
export function siteFaviconUrl(site: string): string {
  return /^https?:\/\//.test(site) ? `${site}/favicon.ico` : faviconUrl(site);
}

/** The host to name to Google for a site. */
function siteHost(site: string): string {
  if (!/^https?:\/\//.test(site)) return site;
  try {
    return new URL(site).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return site;
  }
}

export function faviconFailed(site: string): boolean {
  const at = failed.get(site);
  if (at === undefined) return false;
  if (Date.now() - at < FAILED_TTL_MS) return true;
  // A failure is not forever: the next showing asks again.
  failed.delete(site);
  return false;
}

/** Whether the site's favicon has drawn this session. */
export function faviconLoaded(site: string): boolean {
  return loaded.has(site);
}

/** Records the first outcome for a site; later reports change nothing. */
export function settleFavicon(site: string, ok: boolean): void {
  pending.delete(site);
  if (loaded.has(site) || faviconFailed(site)) return;
  if (ok) {
    loaded.add(site);
    capped(loaded);
  } else {
    failed.set(site, Date.now());
    capped(failed);
  }
  notify(site);
}

/** Looks a host up in Google's favicon service; null when it has none. */
export type FaviconLookup = (host: string) => Promise<string | null>;

/**
 * The address to draw for a site: its own favicon until it fails, then
 * Google's (when allowed and found), else null for the globe. Asks Google
 * once per site, the first time it is needed.
 */
export function faviconSource(site: string, lookup: FaviconLookup | null): string | null {
  if (!faviconFailed(site)) return siteFaviconUrl(site);
  if (!lookup) return null;
  let known = google.get(site);
  if (known === null && Date.now() - (googleMissedAt.get(site) ?? 0) >= FAILED_TTL_MS) {
    google.delete(site);
    googleMissedAt.delete(site);
    known = undefined;
  }
  if (known === undefined) {
    google.set(site, "pending");
    capped(google);
    lookup(siteHost(site)).then((dataUri) => settleGoogle(site, dataUri), () => settleGoogle(site, null));
    return null;
  }
  return known === "pending" ? null : known;
}

function settleGoogle(site: string, dataUri: string | null): void {
  // Evicted while asked (past the cap): the late answer is dropped, not added back.
  if (google.get(site) !== "pending") return;
  const found = typeof dataUri === "string" && dataUri.startsWith("data:image/") ? dataUri : null;
  google.set(site, found);
  if (found === null) {
    googleMissedAt.set(site, Date.now());
    capped(googleMissedAt);
  }
  notify(site);
}

/**
 * What a site already showed, without asking anything: its own favicon unless
 * it failed, then Google's if it was found and Google is still allowed, else
 * null for the globe.
 */
export function knownFavicon(site: string, googleAllowed: boolean): string | null {
  if (!faviconFailed(site)) return siteFaviconUrl(site);
  if (!googleAllowed) return null;
  const known = google.get(site);
  return typeof known === "string" && known !== "pending" ? known : null;
}

/** Google's icon for a site could not be drawn after all: show the globe. */
export function dropGoogleFavicon(site: string): void {
  if (google.get(site) === null) return;
  google.set(site, null);
  googleMissedAt.set(site, Date.now());
  capped(googleMissedAt);
  notify(site);
}

function subscribeSites(sites: readonly string[], listener: () => void): () => void {
  for (const site of sites) {
    let set = listeners.get(site);
    if (!set) listeners.set(site, set = new Set());
    set.add(listener);
  }
  return () => {
    for (const site of sites) {
      const set = listeners.get(site);
      set?.delete(listener);
      if (set?.size === 0) listeners.delete(site);
    }
  };
}

/** A short key for what is known about a site; it changes only when that site's state does. */
function siteState(site: string): string {
  const own = loaded.has(site) ? "l" : faviconFailed(site) ? "f" : "-";
  const answer = google.get(site);
  return own + (answer === undefined ? "" : answer === "pending" ? "p" : answer === null ? "n" : "g");
}

const NONE: readonly string[] = [];
const subscribeNothing = () => () => {};

/**
 * Re-renders the caller when one of these sites' favicon state changes, and
 * only then; an empty list subscribes to nothing.
 */
export function useFaviconSites(sites: readonly string[] = NONE): string {
  const key = sites.join("\n");
  const subscribe = useMemo(
    () => key ? (listener: () => void) => subscribeSites(key.split("\n"), listener) : subscribeNothing,
    [key],
  );
  const read = () => (key ? key.split("\n").map(siteState).join("|") : "");
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Asks for a site's favicon ahead of drawing it, for a renderer that cannot
 * show a stand-in: iOS native prose draws an image that never loads as an
 * empty box, so it only places favicons already known to load.
 */
export function prefetchFavicon(site: string): void {
  if (loaded.has(site) || faviconFailed(site) || pending.has(site)) return;
  pending.add(site);
  Image.prefetch(siteFaviconUrl(site)).then(
    (ok) => settleFavicon(site, ok !== false),
    () => settleFavicon(site, false),
  );
}

/** Tests only: forget every site. */
export function resetFaviconCache(): void {
  loaded.clear();
  failed.clear();
  pending.clear();
  google.clear();
  googleMissedAt.clear();
}
