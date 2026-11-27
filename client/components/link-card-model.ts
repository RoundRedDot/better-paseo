import { parseWebLink } from "../tools/web-link";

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

export interface Rect { left: number; top: number; right: number; bottom: number }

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

/** Looks a page's title up through the daemon; null when there is none. */
export type TitleLookup = (url: string) => Promise<string | null>;

/** A page's title as the card knows it: still being read, or read (a string, or null for none). */
export type CardTitle = { loading: true } | { loading: false; title: string | null };

const LOADING: CardTitle = { loading: true };
/** Addresses remembered per pane; the oldest go first past this. */
const MAX_TITLES = 256;

/** Titles per pane (the daemon a reply came from): one pane's answers never show in another. */
const titles = new WeakMap<object, Map<string, CardTitle>>();
const listeners = new Set<(pane: object, key: string) => void>();

/** The address a title is kept under: the page without its fragment. */
export function titleKey(url: string): string {
  return url.replace(/#.*$/, "");
}

/**
 * A page's title for the card. Asks the pane's daemon once per address; every
 * card showing that address hears the answer (`onCardTitle`), whichever link
 * asked first.
 */
export function cardTitle(pane: object, url: string, lookup: TitleLookup): CardTitle {
  let known = titles.get(pane);
  if (!known) titles.set(pane, known = new Map());
  const key = titleKey(url);
  const cached = known.get(key);
  if (cached) return cached;
  known.set(key, LOADING);
  if (known.size > MAX_TITLES) known.delete(known.keys().next().value!);
  const settle = (title: string | null) => {
    known!.set(key, { loading: false, title: typeof title === "string" && title.trim() ? title.trim() : null });
    for (const listener of listeners) listener(pane, key);
  };
  lookup(key).then(settle, () => settle(null));
  return LOADING;
}

/** Hears every title that arrives, with its pane and address key. */
export function onCardTitle(listener: (pane: object, key: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
