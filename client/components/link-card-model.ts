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

const titles = new Map<string, string | null | "pending">();

/**
 * A page's title for the card: a string, null for none, or "pending" while the
 * daemon reads it. Asks once per address; `done` runs when an answer arrives.
 */
export function cardTitle(url: string, lookup: TitleLookup, done: () => void): string | null | "pending" {
  const key = url.replace(/#.*$/, "");
  const known = titles.get(key);
  if (known !== undefined) return known;
  titles.set(key, "pending");
  lookup(key).then(
    (title) => { titles.set(key, typeof title === "string" && title.trim() ? title.trim() : null); done(); },
    () => { titles.set(key, null); done(); },
  );
  return "pending";
}

/** Tests only. */
export function resetCardTitles(): void {
  titles.clear();
}
