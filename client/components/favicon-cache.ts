import { useSyncExternalStore } from "react";
import { Image } from "react-native";
import { faviconUrl } from "../tools/web-link";

/**
 * What this session knows about each host's favicon, shared by every row and
 * link that shows one, so a site is asked once:
 *
 * - loaded: later favicons draw at once, from the platform's image cache
 *   (the browser's HTTP cache, Fresco on Android, the native prose cache on iOS);
 * - failed: later ones show the globe and send no request;
 * - pending: a prefetch already in flight is not sent again;
 * - Google's answer, when the user allows it and the site's own failed
 *   (`googleFavicons`): asked once per host through the daemon.
 *
 * Plain module state: nothing here depends on a mount, and a link that
 * remounts must not ask again.
 */
const failedHosts = new Set<string>();
const loadedHosts = new Set<string>();
const pendingHosts = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** Google's answer per host: a data URI, null for none, "pending" while asked. */
const google = new Map<string, string | null | "pending">();

function bump(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function faviconFailed(host: string): boolean {
  return failedHosts.has(host);
}

/** Whether the host's favicon has drawn this session. */
export function faviconLoaded(host: string): boolean {
  return loadedHosts.has(host);
}

/** Records the first outcome for a host; later reports change nothing. */
export function settleFavicon(host: string, ok: boolean): void {
  pendingHosts.delete(host);
  if (loadedHosts.has(host) || failedHosts.has(host)) return;
  (ok ? loadedHosts : failedHosts).add(host);
  bump();
}

/** Looks a host up in Google's favicon service; null when it has none. */
export type FaviconLookup = (host: string) => Promise<string | null>;

/**
 * The address to draw for a host: the site's own favicon until it fails,
 * then Google's (when allowed and found), else null for the globe. Asks
 * Google once per host, the first time it is needed.
 */
export function faviconSource(host: string, lookup: FaviconLookup | null): string | null {
  if (!failedHosts.has(host)) return faviconUrl(host);
  if (!lookup) return null;
  const known = google.get(host);
  if (known === undefined) {
    google.set(host, "pending");
    lookup(host).then((dataUri) => settleGoogle(host, dataUri), () => settleGoogle(host, null));
    return null;
  }
  return known === "pending" ? null : known;
}

function settleGoogle(host: string, dataUri: string | null): void {
  google.set(host, typeof dataUri === "string" && dataUri.startsWith("data:image/") ? dataUri : null);
  bump();
}

/**
 * What a host already showed, without asking anything: the site's own unless
 * it failed, then Google's if it was found, else null for the globe.
 */
export function knownFavicon(host: string): string | null {
  if (!failedHosts.has(host)) return faviconUrl(host);
  const known = google.get(host);
  return typeof known === "string" && known !== "pending" ? known : null;
}

/** Google's icon for a host could not be drawn after all: show the globe. */
export function dropGoogleFavicon(host: string): void {
  if (google.get(host) === null) return;
  google.set(host, null);
  bump();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => version;

/** Bumps whenever a host's favicon is first known to load or fail. */
export function useFaviconVersion(): number {
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Asks for a host's favicon ahead of drawing it, for a renderer that cannot
 * show a stand-in: iOS native prose draws an image that never loads as an
 * empty box, so it only places favicons already known to load.
 */
export function prefetchFavicon(host: string): void {
  if (loadedHosts.has(host) || failedHosts.has(host) || pendingHosts.has(host)) return;
  pendingHosts.add(host);
  Image.prefetch(faviconUrl(host)).then(
    (ok) => settleFavicon(host, ok !== false),
    () => settleFavicon(host, false),
  );
}

/** Tests only: forget every host. */
export function resetFaviconCache(): void {
  failedHosts.clear();
  loadedHosts.clear();
  pendingHosts.clear();
  google.clear();
  version += 1;
}
