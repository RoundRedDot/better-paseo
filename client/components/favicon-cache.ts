import { useMemo, useSyncExternalStore } from "react";
import { Image } from "react-native";
import { faviconUrl } from "../tools/web-link";
import { builtinFavicon } from "./favicon-builtin";

/**
 * What this session knows about each site's favicon, shared by every row and
 * link that shows one, so a site is asked once:
 *
 * - loaded: later favicons draw at once, from the platform's image cache
 *   (the browser's HTTP cache, Fresco on Android, the native prose cache on iOS);
 * - failed: later ones show the globe and send no request, for ten minutes;
 * - pending: a prefetch already in flight is not sent again;
 * - homepage icon, then Google when allowed: asked once through the daemon.
 *
 * A site whose favicon ships with the plugin (`favicon-builtin.ts`) is
 * always loaded: it draws the shipped icon and nothing is asked for it.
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
 * Daemon answer per site, one bounded record: asked (with the request that
 * may answer), found, or none until a retry time (ten minutes, or half a
 * minute when the daemon had no answer this time). Only the request a record
 * names, or a load error of the icon it holds, can change it, so a late
 * answer for an evicted or re-asked site changes nothing.
 */
type ResolvedIcon = { googleAllowed: boolean } & (
  | { state: "asked"; request: number }
  | { state: "found"; uri: string; fromSite: boolean }
  | { state: "none"; retryAt: number; timer?: ReturnType<typeof setTimeout> }
);
const resolved = new Map<string, ResolvedIcon>();
let requests = 0;
const RETRY_SOON_MS = 30 * 1000;
const listeners = new Map<string, Set<() => void>>();

/**
 * Keeps a store to MAX_SITES by forgetting its oldest site that nothing on
 * screen watches. A watched site is moved to the back instead: what a mounted
 * link shows stays known (forgetting it would redraw the link without its
 * icon, ask again, and push out the next one), so a store holds at most
 * MAX_SITES plus the sites on screen.
 */
function capped(store: Set<string> | Map<string, unknown>): void {
  // A few watched sites skipped per call, never the whole store: while more
  // than MAX_SITES are on screen the store runs over a little, and every
  // addition still costs the same.
  let tries = 8;
  while (store.size > MAX_SITES && tries > 0) {
    tries -= 1;
    const oldest = store.keys().next().value as string;
    if (listeners.has(oldest)) {
      if (store instanceof Set) {
        store.delete(oldest);
        store.add(oldest);
      } else {
        const value = store.get(oldest);
        store.delete(oldest);
        store.set(oldest, value);
      }
      continue;
    }
    if (store === resolved) setResolved(oldest, undefined);
    else store.delete(oldest);
  }
}

/** Replaces (or, with undefined, drops) a site's lookup record, cancelling the retry timer the old one held. */
function setResolved(site: string, record: ResolvedIcon | undefined): void {
  const previous = resolved.get(site);
  if (previous?.state === "none" && previous.timer !== undefined) clearTimeout(previous.timer);
  if (record) resolved.set(site, record);
  else resolved.delete(site);
}

function notify(site: string): void {
  for (const listener of listeners.get(site) ?? []) listener();
}

/**
 * The favicon's address for a site: the shipped icon when there is one, else
 * `<origin>/favicon.ico`, or by host for a key without a scheme.
 */
export function siteFaviconUrl(site: string): string {
  return builtinFavicon(site) ?? (/^https?:\/\//.test(site) ? `${site}/favicon.ico` : faviconUrl(site));
}

/**
 * The host to name to Google for a site: the link's own full host name, the
 * very name the daemon checks before asking (a "www." name and the bare name
 * can resolve to different networks).
 */
function siteHost(site: string): string {
  if (!/^https?:\/\//.test(site)) return site;
  try {
    return new URL(site).hostname.toLowerCase();
  } catch {
    return site;
  }
}

export function faviconFailed(site: string): boolean {
  if (builtinFavicon(site) !== null) return false;
  const at = failed.get(site);
  if (at === undefined) return false;
  if (Date.now() - at < FAILED_TTL_MS) return true;
  // A failure is not forever: the next showing asks again.
  failed.delete(site);
  return false;
}

/** Whether the site's favicon has drawn this session. */
export function faviconLoaded(site: string): boolean {
  return loaded.has(site) || builtinFavicon(site) !== null;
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

export type FaviconLookup = {
  (host: string): Promise<{ dataUri: string | null; retry: boolean; fromSite?: boolean }>;
  googleAllowed?: boolean;
};

/** After the direct image fails, share one lookup per site across all links. */
export function faviconSource(site: string, lookup: FaviconLookup | null): string | null {
  if (!faviconFailed(site)) return siteFaviconUrl(site);
  if (!lookup) return null;
  let record = resolved.get(site);
  const googleAllowed = lookup.googleAllowed ?? true;
  if (record?.state === "found" && record.fromSite) return record.uri;
  if (record && (record.googleAllowed !== googleAllowed || (record.state === "none" && Date.now() >= record.retryAt))) {
    setResolved(site, undefined);
    record = undefined;
  }
  if (!record) {
    const request = ++requests;
    setResolved(site, { state: "asked", request, googleAllowed });
    capped(resolved);
    lookup(siteHost(site)).then(
      (answer) => settleResolved(site, request, answer.dataUri, answer.retry, answer.fromSite),
      () => settleResolved(site, request, null, true),
    );
    return null;
  }
  return record.state === "found" ? record.uri : null;
}

function settleResolved(site: string, request: number, dataUri: string | null, retry: boolean, fromSite = false): void {
  const record = resolved.get(site);
  if (record?.state !== "asked" || record.request !== request) return;
  const found = typeof dataUri === "string" && dataUri.startsWith("data:image/") ? dataUri : null;
  const { googleAllowed } = record;
  const next: ResolvedIcon = found
    ? { state: "found", uri: found, fromSite, googleAllowed }
    : { state: "none", googleAllowed, retryAt: Date.now() + (retry ? RETRY_SOON_MS : FAILED_TTL_MS) };
  // No answer this time: when the short wait is up, what shows the site asks
  // again. The timer goes with the record (evicted or replaced).
  if (!found && retry && next.state === "none") {
    next.timer = setTimeout(() => {
      next.timer = undefined;
      if (resolved.get(site) === next) notify(site);
    }, RETRY_SOON_MS + 50);
  }
  setResolved(site, next);
  notify(site);
}

/**
 * What a site already showed, without asking anything: its own favicon unless
 * it failed, then the homepage icon or an allowed Google icon, else
 * null for the globe.
 */
export function knownFavicon(site: string, googleAllowed: boolean): string | null {
  if (!faviconFailed(site)) return siteFaviconUrl(site);
  const record = resolved.get(site);
  return record?.state === "found" && (record.fromSite || googleAllowed) ? record.uri : null;
}

/**
 * The resolved icon for a site could not be drawn after all: show the globe. Only
 * the icon the site still holds counts; an error from one evicted or replaced
 * meanwhile changes nothing.
 */
export function dropGoogleFavicon(site: string, uri: string): void {
  const record = resolved.get(site);
  if (record?.state !== "found" || record.uri !== uri) return;
  setResolved(site, { state: "none", googleAllowed: record.googleAllowed, retryAt: Date.now() + FAILED_TTL_MS });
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
    // Sites kept past the limit while on screen are ordinary again: make room
    // now, a few at a time, rather than only when the next site arrives.
    capped(loaded);
    capped(failed);
    capped(resolved);
  };
}

/** Hears a site's favicon state change (outside React: the link card). Returns the unsubscribe. */
export function subscribeFaviconSite(site: string, listener: () => void): () => void {
  return subscribeSites([site], listener);
}

/** A short key for what is known about a site; it changes only when that site's state does. */
function siteState(site: string): string {
  const own = loaded.has(site) ? "l" : faviconFailed(site) ? "f" : "-";
  const record = resolved.get(site);
  if (record?.state === "none") return own + (Date.now() >= record.retryAt ? "" : "n");
  return own + (record === undefined ? "" : record.state === "asked" ? "p" : "g");
}

const NONE: readonly string[] = [];
const subscribeNothing = () => () => {};

/** How often a block of many sites is told about them at most: their answers arrive one by one. */
const SITES_NOTIFY_MS = 50;

/**
 * Re-renders the caller when one of these sites' favicon state changes, and
 * only then; an empty list subscribes to nothing. Returns a version that
 * changes with that state: use it as a dependency, read the state itself from
 * the cache. Each site is watched on its own, so an answer re-reads only its
 * site; changes close together are told once (the first straight away, the
 * rest together at most every SITES_NOTIFY_MS); and all sites are read again
 * on subscribing (an answer may have come between render and subscription)
 * and at most once a second besides, for what ends with time (a failure or a
 * miss). A block linking N sites whose favicons arrive one by one costs N.
 */
export function useFaviconSites(sites: readonly string[] = NONE): string {
  const key = sites.join("\n");
  const store = useMemo(() => {
    if (!key) return { subscribe: subscribeNothing, read: () => "" };
    const list = key.split("\n");
    const states = list.map(siteState);
    let version = 0;
    let checkedAt = Date.now();
    const recheck = (index: number) => {
      const state = siteState(list[index]!);
      if (state === states[index]) return false;
      states[index] = state;
      version += 1;
      return true;
    };
    const recheckAll = () => {
      checkedAt = Date.now();
      let changed = false;
      for (let i = 0; i < list.length; i += 1) changed = recheck(i) || changed;
      return changed;
    };
    return {
      subscribe(listener: () => void) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let last = -Infinity;
        const tell = () => {
          timer = null;
          last = performance.now();
          listener();
        };
        const changed = () => {
          if (timer !== null) return;
          const wait = last + SITES_NOTIFY_MS - performance.now();
          if (wait <= 0) tell();
          else timer = setTimeout(tell, wait);
        };
        const offs = list.map((site, index) => subscribeSites([site], () => { if (recheck(index)) changed(); }));
        // An answer that came after the render read the sites, before this subscription.
        if (recheckAll()) changed();
        return () => {
          for (const off of offs) off();
          if (timer !== null) clearTimeout(timer);
        };
      },
      read: () => {
        if (Date.now() - checkedAt > 1000) recheckAll();
        return String(version);
      },
    };
  }, [key]);
  return useSyncExternalStore(store.subscribe, store.read, store.read);
}

/**
 * Asks for a site's favicon ahead of drawing it, for a renderer that cannot
 * show a stand-in: iOS native prose draws an image that never loads as an
 * empty box, so it only places favicons already known to load.
 */
export function prefetchFavicon(site: string): void {
  if (builtinFavicon(site) !== null || loaded.has(site) || faviconFailed(site) || pending.has(site)) return;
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
  for (const site of [...resolved.keys()]) setResolved(site, undefined);
}
