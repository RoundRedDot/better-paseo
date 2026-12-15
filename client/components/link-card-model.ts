import { normalizePath } from "../paths/format-path";
import { parseWebLink } from "../tools/web-link";
import { FILE_OPEN_LABELS, type FileOpenApp } from "../../shared/file-open-apps";
import { SYSTEM_APP_NAMES } from "../i18n/settings-strings";

export function fileOpenTip(app: FileOpenApp, zh: boolean): string {
  const name = app === "system" ? SYSTEM_APP_NAMES[zh ? "zh" : "en"] : FILE_OPEN_LABELS[app];
  if (!zh) return `Open with ${name}`;
  return app === "system" ? `用${name}打开` : `用 ${name} 打开`;
}

/** The link card's layout, as the design canvas draws it. */
export const LINK_CARD = {
  width: 340,
  /** Between the link and the card. */
  gap: 6,
  /** The card keeps this far from the window's edges. */
  margin: 8,
  /** The card starts this far left of the link, so its favicon lines up under the link's. */
  lead: 12,
  showDelay: 400,
  hideDelay: 150,
} as const;

/** The data attributes naming the target and the pane whose daemon handles it. */
export const LINK_HREF_ATTRIBUTE = "data-bclinkhref";
export const LINK_PANE_ATTRIBUTE = "data-bclinkpane";

export interface Rect { left: number; top: number; right: number; bottom: number }

/** Each wrapped inline fragment has its own viewport rectangle. Keyboard focus uses the first. */
export function linkFragmentIndex(rects: ArrayLike<Rect>, point?: Pick<MouseEvent, "clientX" | "clientY">, previous = 0): number {
  if (!point || rects.length <= 1) return 0;
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i]!;
    if (point.clientX >= rect.left && point.clientX <= rect.right &&
        point.clientY >= rect.top && point.clientY <= rect.bottom) return i;
  }
  return previous;
}

/**
 * Where the card goes: under the link, or over it when it would run off the
 * bottom and there is more room above; inside the window's margins.
 */
export function placeLinkCard(anchor: Rect, card: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number; above: boolean } {
  const { gap, margin, lead } = LINK_CARD;
  const width = Math.min(card.width, view.width - margin * 2);
  const left = Math.max(margin, Math.min(anchor.left - lead, view.width - margin - width));
  const below = anchor.bottom + gap;
  const fitsBelow = below + card.height <= view.height - margin;
  const above = !fitsBelow && anchor.top - gap - card.height >= margin;
  const top = above ? anchor.top - gap - card.height : Math.max(margin, Math.min(below, view.height - margin - card.height));
  return { left, top, above };
}

/** The card's site and address lines; null for anything but an http(s) link. */
export function linkCardText(url: string): { host: string; path: string } | null {
  const link = parseWebLink(url);
  if (!link) return null;
  return { host: link.host, path: link.path || "/" };
}

/** Tags a filesystem destination without URL parsing or another round of decoding. */
export function fileLinkCardTarget(path: string, home?: string): string | null {
  const expanded = home && (path === "~" || path.startsWith("~/"))
    ? normalizePath(home + path.slice(1)) : path;
  return fileLinkCardText(`file:${expanded}`) ? `file:${expanded}` : null;
}

export function fileLinkCardData(path: string, home: string | undefined, pane: string) {
  const target = fileLinkCardTarget(path, home);
  if (target === null) return;
  return {
    bcfilehome: home,
    [LINK_HREF_ATTRIBUTE.slice("data-".length)]: target,
    [LINK_PANE_ATTRIBUTE.slice("data-".length)]: pane,
  };
}

export function fileLinkCardText(target: string): { path: string; name: string; directory: string } | null {
  if (!target.startsWith("file:")) return null;
  const path = target.slice("file:".length);
  const root = /^(?:[A-Za-z]:)?\//.exec(path)?.[0];
  const slash = path.lastIndexOf("/");
  if (!root || path.length === root.length || slash === path.length - 1) return null;
  return { path, name: path.slice(slash + 1), directory: path.slice(0, Math.max(slash, root.length)) };
}

/** Looks a page's title up through the daemon: the title or none, and `retry` when there was no answer this time. */
export type TitleLookup = (url: string) => Promise<{ title: string | null; retry: boolean; maxAgeMs?: number }>;

/** A page's title as the card knows it: still being read, or read (a string, or null for none). */
export type CardTitle = { loading: true } | { loading: false; title: string | null };

/**
 * How long a read title is kept when the daemon does not say: an hour found,
 * ten minutes none, as the daemon keeps them. When it does say (`maxAgeMs`,
 * what is left of its own cache), the card keeps the answer no longer, so the
 * two caches never add up.
 */
const FOUND_TTL_MS = 60 * 60 * 1000;
const MISSING_TTL_MS = 10 * 60 * 1000;


/** Addresses remembered per pane; the oldest go first past this. */
const MAX_TITLES = 256;

/**
 * Titles per pane (the daemon a reply came from): one pane's answers never
 * show in another. Page-wide, shared by every copy of this module (a plugin
 * update or a lazy chunk can load another), so a title one copy asked for
 * reaches the card another copy draws, and a released pane is forgotten
 * whichever copy releases it last.
 */
interface TitleStore {
  titles: Map<string, Map<string, CardTitle>>;
  listeners: Set<(pane: string, key: string) => void>;
  /** When each read title stops being good, shared with the titles so every copy reads the same age. */
  expiresAt: WeakMap<CardTitle, number>;
}
// The key names the shape: a change of shape takes a new key.
const store: TitleStore = ((globalThis as unknown as { __betterPaseoLinkTitles2?: TitleStore }).__betterPaseoLinkTitles2 ??=
  { titles: new Map(), listeners: new Set(), expiresAt: new WeakMap() });
const { titles, listeners, expiresAt } = store;

/** The address a title is kept under: the page without its fragment. */
export function titleKey(url: string): string {
  return url.replace(/#.*$/, "");
}

/**
 * A page's title for the card. Asks the pane's daemon once per address; every
 * card showing that address hears the answer (`onCardTitle`), whichever link
 * asked first. An answer for a pane forgotten meanwhile, or for a request
 * evicted and asked again, is dropped. "No answer this time" shows no title
 * and is forgotten, so the next showing asks again.
 */
export function cardTitle(pane: string, url: string, lookup: TitleLookup): CardTitle {
  let known = titles.get(pane);
  if (!known) titles.set(pane, known = new Map());
  const key = titleKey(url);
  const cached = known.get(key);
  if (cached && !cached.loading) {
    if (Date.now() < (expiresAt.get(cached) ?? 0)) return cached;
    // Expired: a page that had no title may have one now.
    known.delete(key);
  } else if (cached) {
    return cached;
  }
  // This request's own loading state: an answer lands only while it is still the entry.
  const loading: CardTitle = { loading: true };
  known.set(key, loading);
  if (known.size > MAX_TITLES) known.delete(known.keys().next().value!);
  // An age the daemon reports runs from when it answered; counting from the
  // request keeps the trip there and back inside it, never added on top.
  const askedAt = Date.now();
  const settle = (title: string | null, retry: boolean, maxAgeMs?: number) => {
    const current = titles.get(pane);
    if (current?.get(key) !== loading) return;
    const read: CardTitle = { loading: false, title: typeof title === "string" && title.trim() ? title.trim() : null };
    expiresAt.set(read, maxAgeMs !== undefined ? askedAt + maxAgeMs : Date.now() + (read.title ? FOUND_TTL_MS : MISSING_TTL_MS));
    current.set(key, read);
    for (const listener of listeners) listener(pane, key);
    if (retry && current.get(key) === read) current.delete(key);
  };
  lookup(key).then((answer) => settle(answer.title, answer.retry, answer.maxAgeMs), () => settle(null, true));
  return loading;
}

/** Forgets a pane's titles: its last reply has gone. */
export function forgetPaneTitles(pane: string): void {
  titles.delete(pane);
}

/** Hears every title that arrives, with its pane and address key. */
export function onCardTitle(listener: (pane: string, key: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
