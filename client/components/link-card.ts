import { Platform } from "react-native";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { floatShadow, previewHeaderLook } from "../ui/tokens/float";
import { openLink } from "./open-link";
import { knownFavicon } from "./favicon-cache";
import { cardTitle, LINK_CARD, linkCardText, placeLinkCard, type TitleLookup } from "./link-card-model";

/**
 * The card a resting pointer opens over a web link in a reply (desktop web):
 * the site's favicon and domain with an Open button, then the page's title in
 * bold and the address under it. Design: better-paseo-media
 * `designs/link-hover-card-20261127`.
 *
 * Raw DOM in a shadow root on `document.body`, as the selection bar is
 * (`selection-actions.ts`): the plugin has no portal, the timeline clips its
 * content, and the host's global rules must not reach the card. One card for
 * the page, driven by pointer events on `[data-bclinkhref]` links.
 */

export interface LinkCardConfig {
  tokens: ExtendedThemeTokens;
  /** The daemon's title reader, or null when titles are turned off. */
  lookup: TitleLookup | null;
  zh: boolean;
}

/** The data attribute a web link carries its address in. */
export const LINK_HREF_ATTRIBUTE = "data-bclinkhref";

const CSS = `
:host { all: initial; }
.card { box-sizing: border-box; width: ${LINK_CARD.width}px; max-width: calc(100vw - ${LINK_CARD.margin * 2}px);
  background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 12px;
  box-shadow: var(--shadow); overflow: hidden; font-family: var(--font); -webkit-font-smoothing: antialiased; }
.head { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; background: var(--head-bg);
  border-bottom: 1px solid var(--head-border); }
.icon { flex: none; width: 16px; height: 16px; border-radius: 4px; object-fit: contain; }
.globe { flex: none; width: 16px; height: 16px; color: var(--muted); }
.host { flex: 1; min-width: 0; font-size: 12px; line-height: 16px; font-weight: 500; color: var(--muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.open { flex: none; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px 0 10px;
  border: 0; border-radius: 12px; background: transparent; color: var(--fg); font: inherit; font-size: 12px;
  line-height: 16px; font-weight: 500; cursor: pointer; }
.open:hover { background: var(--hover); }
.open:focus-visible { outline: 2px solid var(--link); outline-offset: 1px; }
.body { display: flex; flex-direction: column; gap: 4px; padding: 12px; }
.title { font-size: 14px; line-height: 20px; font-weight: 600; color: var(--fg); overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.skeleton { height: 14px; margin: 3px 0; width: 78%; border-radius: 4px;
  background: linear-gradient(90deg, var(--skeleton) 0%, var(--head-bg) 40%, var(--skeleton) 80%);
  background-size: 250% 100%; animation: sweep 1.4s linear infinite; }
@keyframes sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
@media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
.path { font-family: var(--mono); font-size: 11.5px; line-height: 16px; color: var(--muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

const SVG_NS = "http://www.w3.org/2000/svg";

function svg(paths: string[], className: string): SVGSVGElement {
  const icon = document.createElementNS(SVG_NS, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "1.5");
  icon.setAttribute("stroke-linecap", "round");
  icon.setAttribute("stroke-linejoin", "round");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("class", className);
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    icon.appendChild(path);
  }
  return icon;
}

const GLOBE = ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z", "M3 12h18", "M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"];
const ARROW = ["M7 17 17 7", "M8 7h9v9"];

interface Card {
  host: HTMLElement;
  card: HTMLElement;
  show(link: HTMLElement, url: string): void;
  hide(): void;
  shownFor(): HTMLElement | null;
  refresh(): void;
}

let config: LinkCardConfig | null = null;
let card: Card | null = null;

function theme(host: HTMLElement, tokens: ExtendedThemeTokens): void {
  const head = previewHeaderLook(tokens);
  const vars: Array<[string, string]> = [
    ["--bg", tokens.surface0], ["--fg", tokens.foreground], ["--muted", tokens.foregroundMuted],
    ["--border", tokens.v2.border], ["--head-bg", head.backgroundColor], ["--head-border", head.borderBottomColor],
    ["--shadow", floatShadow(tokens)], ["--hover", tokens.row.hover], ["--skeleton", tokens.surface2],
    ["--link", tokens.link], ["--font", tokens.fontUi ?? "system-ui, sans-serif"], ["--mono", tokens.fontMono],
  ];
  for (const [name, value] of vars) host.style.setProperty(name, value);
}

function createCard(): Card {
  const host = document.createElement("div");
  host.setAttribute("data-bclinkcard", "");
  for (const [property, value] of [["position", "fixed"], ["top", "0"], ["left", "0"], ["z-index", "2147483000"],
    ["display", "none"], ["margin", "0"], ["padding", "0"], ["background", "none"], ["border", "0"],
    ["right", "auto"], ["bottom", "auto"], ["overflow", "visible"]] as const) {
    host.style.setProperty(property, value, "important");
  }
  const topLayer = typeof (host as { showPopover?: unknown }).showPopover === "function";
  if (topLayer) host.setAttribute("popover", "manual");
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = CSS;
  shadow.appendChild(style);

  const box = document.createElement("div");
  box.className = "card";
  box.setAttribute("role", "dialog");
  shadow.appendChild(box);
  const head = document.createElement("div");
  head.className = "head";
  const body = document.createElement("div");
  body.className = "body";
  box.append(head, body);

  let anchor: HTMLElement | null = null;
  let url = "";

  const render = () => {
    const text = linkCardText(url);
    if (!text || !config) return;
    box.setAttribute("aria-label", text.host);
    head.replaceChildren();
    // The globe holds the slot until the favicon has loaded, and stays when it fails.
    const globe = svg(GLOBE, "globe");
    head.appendChild(globe);
    const favicon = knownFavicon(text.host);
    if (favicon) {
      const image = document.createElement("img");
      image.className = "icon";
      image.alt = "";
      image.addEventListener("load", () => { if (globe.isConnected) globe.replaceWith(image); }, { once: true });
      image.src = favicon;
    }
    const site = document.createElement("span");
    site.className = "host";
    site.textContent = text.host;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.textContent = config.zh ? "打开" : "Open";
    open.appendChild(svg(ARROW, "arrow"));
    open.querySelector("svg")!.setAttribute("width", "14");
    open.querySelector("svg")!.setAttribute("height", "14");
    const target = url;
    open.addEventListener("click", () => { hide(); openLink(target); });
    head.append(site, open);

    body.replaceChildren();
    const title = config.lookup ? cardTitle(url, config.lookup, () => { if (url === target) render(); }) : null;
    if (title === "pending") {
      const skeleton = document.createElement("div");
      skeleton.className = "skeleton";
      skeleton.setAttribute("aria-label", config.zh ? "正在读取标题" : "Loading title");
      body.appendChild(skeleton);
    } else if (title) {
      const line = document.createElement("div");
      line.className = "title";
      line.textContent = title;
      body.appendChild(line);
    }
    const path = document.createElement("div");
    path.className = "path";
    path.textContent = text.path;
    path.title = url;
    body.appendChild(path);
    place();
  };

  const place = () => {
    if (!anchor) return;
    const rect = anchor.getClientRects()[0] ?? anchor.getBoundingClientRect();
    const spot = placeLinkCard(rect, { width: box.offsetWidth || LINK_CARD.width, height: box.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight });
    host.style.setProperty("left", `${Math.round(spot.left)}px`, "important");
    host.style.setProperty("top", `${Math.round(spot.top)}px`, "important");
  };

  const hide = () => {
    if (!anchor) return;
    anchor = null;
    host.style.setProperty("display", "none", "important");
    if (topLayer) (host as unknown as { hidePopover(): void }).hidePopover?.();
  };

  document.body.appendChild(host);
  return {
    host, card: box,
    show(link, next) {
      anchor = link;
      url = next;
      host.style.setProperty("display", "block", "important");
      if (topLayer) {
        try { (host as unknown as { showPopover(): void }).showPopover(); } catch { /* already open */ }
      }
      render();
    },
    hide,
    shownFor: () => anchor,
    refresh: () => { if (anchor) render(); },
  };
}

function linkFrom(target: EventTarget | null): HTMLElement | null {
  const element = target as Element | null;
  return (element?.closest?.(`[${LINK_HREF_ATTRIBUTE}]`) as HTMLElement | null) ?? null;
}

let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { clearTimeout(showTimer); clearTimeout(hideTimer); };
  const inCard = (node: EventTarget | null) => Boolean(card && node && (card.host === node || card.host.contains(node as Node)));
  const hideSoon = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => card?.hide(), LINK_CARD.hideDelay);
  };

  document.addEventListener("mouseover", (event) => {
    if (inCard(event.target)) { clearTimeout(hideTimer); return; }
    const link = linkFrom(event.target);
    if (!link) return;
    clearTimeout(hideTimer);
    if (card?.shownFor() === link) return;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => {
      const href = link.getAttribute(LINK_HREF_ATTRIBUTE);
      if (!href || !config || !link.isConnected) return;
      card ??= createCard();
      theme(card.host, config.tokens);
      card.show(link, href);
    }, LINK_CARD.showDelay);
  }, true);
  document.addEventListener("mouseout", (event) => {
    const from = linkFrom(event.target) ?? (inCard(event.target) ? card!.host : null);
    if (!from) return;
    const to = event.relatedTarget;
    if (to && (from.contains(to as Node) || inCard(to) || (card?.shownFor() && card.shownFor()!.contains(to as Node)))) return;
    hideSoon();
  }, true);
  const now = () => { clear(); card?.hide(); };
  document.addEventListener("scroll", (event) => { if (!inCard(event.target)) now(); }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") now(); }, true);
  document.addEventListener("pointerdown", (event) => { if (!inCard(event.target)) now(); }, true);
  window.addEventListener("blur", now);
}

/**
 * Starts the card for the page, or brings it up to date (theme, language,
 * whether titles are read). Web only; called by every web link as it mounts.
 */
export function configureLinkCard(next: LinkCardConfig): void {
  if (Platform.OS !== "web" || typeof document === "undefined" || !document.body) return;
  const changed = !config || config.tokens !== next.tokens || config.zh !== next.zh || Boolean(config.lookup) !== Boolean(next.lookup);
  config = next;
  install();
  if (changed && card) {
    theme(card.host, next.tokens);
    card.refresh();
  }
}
