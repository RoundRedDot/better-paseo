import { shortenHome } from "../paths/format-path";
import { Platform } from "react-native";
import { fileSize } from "../file-stat";
import { DARK_FAVICON_PLATE, type ExtendedThemeTokens } from "./theme-tokens";
import { FLOAT, floatShadow, PREVIEW_HEADER, PREVIEW_ICON_STROKE, previewHeaderLook } from "../ui/tokens/float";
import { previewPanelCss, previewPanelVars } from "../ui/preview-panel-dom";
import { timelineActionRadius } from "../ui/timeline-actions";
import { SYNCED_LOADER_FRAMES } from "../ui/synced-loader";
import { CARD_SHADOW } from "../ui/tokens/card";
import { copiedToast, toolbarLabel } from "../i18n/toolbar-strings";
import { copyText } from "@getpaseo/plugin/client/ui";
import { getEnhancerPreferences } from "../preferences";
import {
  createSelectionTranslation, SELECTION_SCOPE_ATTRIBUTES, selectionScopeForElement, selectionViewMessage, selectionViewRetryable,
  type SelectionTranslation, type SelectionTranslationScopeValue,
} from "../translation/selection";
import { openLink, type OpenBrowserBeside } from "./open-link";
import { knownFavicon, subscribeFaviconSite } from "./favicon-cache";
import { publicHost } from "../../shared/public-host";
import { parseWebLink } from "../tools/web-link";
import { edgeShadow, edgeTone } from "../ui/edge";
import {
  cardTitle, fileLinkCardText, forgetPaneTitles, LINK_CARD, LINK_HREF_ATTRIBUTE, LINK_PANE_ATTRIBUTE,
  linkFragmentIndex, linkCardText, onCardTitle, placeLinkCard, titleKey, type TitleLookup,
} from "./link-card-model";

/**
 * The card a resting pointer opens over a web link in a reply (desktop web):
 * the site's favicon and domain with an Open button, then the page's title in
 * bold and the address under it. Design: better-paseo-media
 * `designs/link-hover-card-20261127`.
 *
 * Raw DOM in a shadow root on `document.body`, as the selection bar is
 * (`selection-actions.ts`): the plugin has no portal, the timeline clips its
 * content, and the host's global rules must not reach the card. One card for
 * the page, driven by pointer events on web and file links.
 */

export interface LinkCardConfig {
  openBrowserBeside?: OpenBrowserBeside;
  tokens: ExtendedThemeTokens;
  /** The pane's daemon title reader, or null when titles are turned off. */
  lookup: TitleLookup | null;
  zh: boolean;
  /** Whether the card may show a favicon Google supplied. */
  googleAllowed: boolean;
  /** Whether Translate is offered for web link titles in this pane (undefined = legacy/allowed). */
  translationAllowed?: boolean;
  opener?: { icon: readonly string[]; tip: string; open(path: string, cwd: string): void };
  openFolder(path: string, directory: string): Promise<void>;
  fileBytes(path: string, cwd: string): Promise<number | null>;
}

/** How often an open card checks that its link is still there and unchanged. */
const LINK_WATCH_MS = 400;

const CSS = `
:host { all: initial; }
.card { box-sizing: border-box; width: ${LINK_CARD.width}px; max-width: calc(100vw - ${LINK_CARD.margin * 2}px);
  background: var(--bg); color: var(--fg); border: 0; border-radius: 12px;
  box-shadow: var(--shadow); font-family: var(--font); -webkit-font-smoothing: antialiased; }
/* The card's and the tips' half-point edge is the first ring of their shadows (ui/edge.ts). */
/* The hover preview's header and toolbar buttons (ui/preview-panel-dom.ts). */
${previewPanelCss({ head: ".head", button: ".btn" })}
/* As far from the site as a preview's title glyph from its name, in a button's box. */
.icon { flex: none; width: 16px; height: 16px; margin-right: ${(FLOAT.item - 16) / 2}px; border-radius: 50%; object-fit: contain;
  background-color: var(--favicon-plate); box-shadow: 0 0 0 1px var(--favicon-plate); }
.globe { flex: none; width: 16px; height: 16px; margin-right: ${(FLOAT.item - 16) / 2}px; color: var(--muted); }
.host { flex: 1; min-width: 0; font-size: 12px; line-height: 16px; font-weight: 500; color: var(--muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* The buttons sit as the preview toolbar's do, each with its tip above. */
.actions { display: flex; flex: none; gap: ${PREVIEW_HEADER.gap}px; }
.btn { position: relative; display: inline-flex; margin: 0; font: inherit; appearance: none; border-radius: ${timelineActionRadius}px; }
.btn:hover, .btn:focus-visible { background-color: color-mix(in srgb, var(--fg) 9%, transparent); color: var(--fg); }
.btn:active { background-color: color-mix(in srgb, var(--fg) 14%, transparent); color: var(--fg); }
.btn:focus { outline: none; }
.btn:focus-visible { outline: 1px solid var(--muted); outline-offset: 2px; }
.btn svg { flex: none; }
.btn::after { content: attr(data-tip); position: absolute; bottom: calc(100% + 4px); right: 0; z-index: 1;
  padding: 4px 6px; border: 0; border-radius: 4px; background: var(--bg); color: var(--fg);
  box-shadow: var(--tip-shadow); font-size: 11.5px; line-height: 16px; font-weight: 400; white-space: nowrap;
  pointer-events: none; visibility: hidden; opacity: 0; }
.btn:hover::after, .btn:focus-visible::after { visibility: visible; opacity: 1; }
.btn[data-active] { color: var(--fg); }
.btn[data-done] { color: var(--done); }
.body { display: flex; flex-direction: column; gap: 4px; padding: ${PREVIEW_HEADER.bodyInset}px; }
.title { font-size: 14px; line-height: 20px; font-weight: 600; color: var(--fg); overflow-wrap: anywhere;
  user-select: text; -webkit-user-select: text; }
/* The title and the address open the page too; the dashes are the reply links' hover line. */
.go { cursor: pointer; border-radius: 3px; }
.go:hover { background-image: linear-gradient(to right, currentColor 0px, currentColor 3px, transparent 3px, transparent 5px);
  background-size: 5px 0.5px; background-repeat: repeat-x; background-position: 0 100%; }
.go:focus { outline: none; }
.go:focus-visible { outline: 1px solid var(--muted); outline-offset: 2px; }

.message { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 16px; color: var(--muted); overflow-wrap: anywhere; }
.message[data-tone="error"] { color: var(--danger); }
.dots { display: grid; grid-template-columns: repeat(2, ${10 / 3}px); grid-template-rows: repeat(3, ${10 / 3}px); gap: 2px;
  width: ${26 / 3}px; height: 14px; flex: none; }
.dot { width: ${10 / 3}px; height: ${10 / 3}px; border-radius: 50%; background: var(--fg); animation-duration: 950ms;
  animation-timing-function: steps(1, end); animation-iteration-count: infinite; animation-delay: var(--phase); }
${SYNCED_LOADER_FRAMES[0]!.map((opacity, index) => `.dot:nth-child(${index + 1}) { opacity: ${opacity}; animation-name: d${index}; } @keyframes d${index} { ${SYNCED_LOADER_FRAMES.map((frame, step) => `${step * 100 / 6}% { opacity: ${frame[index]}; }`).join(" ")} 100% { opacity: ${opacity}; } }`).join("\n")}
.skeleton { height: 14px; margin: 3px 0; width: 78%; border-radius: 4px;
  background: linear-gradient(90deg, var(--skeleton) 0%, var(--head-bg) 40%, var(--skeleton) 80%);
  background-size: 250% 100%; animation: sweep 1.4s linear infinite; }
@keyframes sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
@media (prefers-reduced-motion: reduce) { .skeleton, .dot { animation: none; } .btn { transition: none; } }
.file-size { flex: none; margin-inline: 8px; color: var(--muted); font-size: 12px; white-space: nowrap; }
.file-path { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
.path, .file-path { font-family: var(--mono); font-size: 11.5px; line-height: 16px; color: var(--muted); }
.path { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

const SVG_NS = "http://www.w3.org/2000/svg";
/** How long Copy link shows its check, as the translation panel's Copy does. */
const COPIED_MS = 1200;

function svg(paths: string[], className: string, strokeWidth = PREVIEW_ICON_STROKE): SVGSVGElement {
  const icon = document.createElementNS(SVG_NS, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", String(strokeWidth));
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
/** Lucide's shapes, as the translation panel draws them (`selection-actions.ts` ICONS). */
const ICON = {
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z", "M14 2v6h6"],
  folder: ["M3 19V5a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v2H7l-4 9Z", "M3 19h16a2 2 0 0 0 2-1.4l2-6.6"],
  open: ["M7 7h10v10", "M7 17 17 7"],
  translate: ["m5 8 6 6", "m4 14 6-6 2-3", "M2 5h12", "M7 2h1", "m22 22-5-10-5 10", "M14 18h6"],
  copy: ["M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
  check: ["M20 6 9 17l-5-5"],
  retry: ["M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"],
  original: ["M15.5 7.5V5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3", "M6.5 7h6", "M6.5 10.5h5", "M6.5 14h3.5", "m12 21 4.5-10 4.5 10", "M13.5 18h6"],
} as const;

const label = (english: string) => toolbarLabel(english, getEnhancerPreferences().language ?? "system");

/** The translation scope bound to the reply holding the link, as the selection bar reads it. */
export function scopeForLink(link: Element): SelectionTranslationScopeValue | null {
  const marked = link.closest(`[data-${SELECTION_SCOPE_ATTRIBUTES.agent}]`);
  return marked ? selectionScopeForElement(marked) : null;
}

/**
 * Page-wide, shared by every copy of this module (a plugin update or a lazy
 * chunk can load another): pane ids, each pane's settings with how many
 * replies hold them, and every copy's translation-scope reader. A link names
 * its pane on its own element, so the card asks that pane's daemon whatever
 * copy owns the card, and a pane's settings go when its last reply unmounts.
 */
type ScopeReader = (link: Element) => SelectionTranslationScopeValue | null;
interface PaneEntry {
  config: LinkCardConfig;
  refs: number;
  /**
   * The translation-scope readers of the module copies holding the pane, with
   * how many of their views hold it: a reply's binding lives in the copy that
   * rendered it, so each is asked until one knows the link.
   */
  readers: Map<ScopeReader, number>;
}
interface Registry {
  panes: Map<string, PaneEntry>;
}
/** Versioned with the shape of its entries: a build with another shape keeps its own. */
function registry(): Registry {
  const scope = globalThis as unknown as { __betterPaseoLinkPanes6?: Registry };
  return scope.__betterPaseoLinkPanes6 ??= { panes: new Map() };
}

/**
 * Pane ids, in one space for every build and copy of this module (never
 * versioned): two builds on one page never hand out the same id for two panes,
 * so a link of an older build finds no settings here rather than another
 * pane's.
 */
interface PaneIds { ids: WeakMap<object, string>; next: number; prefix: string }
/**
 * Keyed by the shape it holds: a change of shape takes a new key, never the
 * old one, or a build that created the old shape first would hand this one a
 * store without the fields it reads.
 */
function paneIds(): PaneIds {
  const scope = globalThis as unknown as { __betterPaseoLinkPaneIds3?: PaneIds };
  return scope.__betterPaseoLinkPaneIds3 ??= {
    ids: new WeakMap(), next: 0,
    // Random per id space: another build keeping its ids elsewhere draws its
    // own prefix, so two builds on one page never name two panes alike.
    prefix: Math.random().toString(36).slice(2, 8),
  };
}

/** A stable id for a pane (its `usePaseo()`), the same in every copy of this module. */
export function paneIdFor(pane: object): string {
  const space = paneIds();
  let id = space.ids.get(pane);
  if (!id) space.ids.set(pane, id = `lp-${space.prefix}-${++space.next}`);
  return id;
}

/** What a link is shown with, read from the link each time: its pane's settings and its reply's scope. */
interface LinkContext { pane: string; config: LinkCardConfig; scope: SelectionTranslationScopeValue | null }

function contextFor(link: Element): LinkContext | null {
  const shared = registry();
  const pane = link.getAttribute(LINK_PANE_ATTRIBUTE);
  const entry = pane ? shared.panes.get(pane) : undefined;
  if (!pane || !entry) return null;
  let scope: SelectionTranslationScopeValue | null = null;
  for (const read of entry.readers.keys()) {
    scope = read(link);
    if (scope) break;
  }
  return { pane, config: entry.config, scope };
}

interface Card {
  host: HTMLElement;
  card: HTMLElement;
  show(link: HTMLElement, url: string, fragment: number): void;
  moveToFragment(index: number): void;
  hide(): void;
  shownFor(): HTMLElement | null;
  /** The address the open card shows, or null when closed. */
  shownUrl(): string | null;
  /** Redraws an open card whose link belongs to this pane, or only closes it if its link has left the page. */
  refreshPane(pane: string, onlyIfGone: boolean): void;
  /** Focuses the card's first control; false when it has none. */
  focusFirst(): boolean;
  dispose(): void;
}

let card: Card | null = null;

/** The CSS variables the card is drawn with, from a theme. */
function themeVars(tokens: ExtendedThemeTokens): Array<[string, string]> {
  const edge = edgeTone(tokens.v2.border, tokens.foreground, tokens.isDark);
  return [
    ...previewPanelVars(tokens),
    ["--bg", tokens.surface0], ["--fg", tokens.foreground], ["--muted", tokens.foregroundMuted],
    ["--border", tokens.v2.border], ["--head-bg", previewHeaderLook(tokens).backgroundColor],
    ["--shadow", edgeShadow(edge, floatShadow(tokens))], ["--hover", tokens.row.hover], ["--skeleton", tokens.surface2],
    ["--favicon-plate", tokens.isDark ? DARK_FAVICON_PLATE : "transparent"],
    ["--link", tokens.link], ["--font", tokens.fontUi ?? "system-ui, sans-serif"], ["--mono", tokens.fontMono],
    ["--tip-shadow", edgeShadow(edge, CARD_SHADOW[tokens.isDark ? "dark" : "light"].rest)], ["--danger", tokens.danger], ["--done", tokens.success],
  ];
}

function theme(host: HTMLElement, tokens: ExtendedThemeTokens): void {
  for (const [name, value] of themeVars(tokens)) host.style.setProperty(name, value);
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

  // The card sits at the end of the page: Tab past its last control (or
  // Shift+Tab before its first) closes it and hands focus back to its link,
  // so the next Tab carries on through the reply instead of the page's end.
  box.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const controls = [...shadow.querySelectorAll<HTMLElement>(".btn, .go")];
    const at = controls.indexOf(shadow.activeElement as HTMLElement);
    if (at === -1) return;
    if ((event.shiftKey && at === 0) || (!event.shiftKey && at === controls.length - 1)) {
      event.preventDefault();
      hide();
    }
  });

  let anchorFragment = 0;
  let anchor: HTMLElement | null = null;
  let url = "";
  /** Read again from the link on every draw, so a settings change reaches an open card. */
  let current: LinkContext | null = null;
  /** The favicon slot, kept across redraws while its source is the same, so it does not flash the globe. */
  let icon: { key: string; node: Element } | null = null;
  let placing = 0;
  let themed = "";
  let watching = 0;
  /** The site whose favicon the open card follows: a Google icon arriving redraws it. */
  let iconWatch: { site: string; stop(): void } | null = null;
  const watchIcon = (site: string | null) => {
    if (iconWatch?.site === site) return;
    iconWatch?.stop();
    iconWatch = site ? { site, stop: subscribeFaviconSite(site, () => { if (anchor) render(true); }) } : null;
  };
  /** The title's translation, for the link the card is showing. */
  let translation: { title: string; job: SelectionTranslation; release(): void } | null = null;
  let showingOriginal = false;
  let copiedTimer = 0;
  let copyAttempt = 0;
  /** The last copy's result while its check or failure still shows. */
  let copied: { target: string; ok: boolean } | null = null;
  /** Draws the copy button as copied (true), failed (false) or ready (null). */
  const showCopied = (copy: HTMLElement, copyLabel: string, ok: boolean | null) => {
    copy.replaceChildren(svg([...(ok ? ICON.check : ICON.copy)], ""));
    copy.dataset.tip = ok === null ? label(copyLabel)
      : ok ? copiedToast(copyLabel, getEnhancerPreferences().language ?? "system") : label("Couldn't copy");
    copy.toggleAttribute("data-done", ok === true);
  };

  const endTranslation = () => {
    if (!translation) return;
    translation.release();
    translation.job.dispose();
    translation = null;
    showingOriginal = false;
  };

  /**
   * Whether the link still says what the card shows. A stream can rewrite it
   * between two checks of the watch; acting then would open or copy the old
   * address, so the card redraws (or closes) instead and the press does nothing.
   */
  const stillShowing = (target: string) => {
    if (!anchor || !anchor.isConnected || !anchor.getAttribute(LINK_HREF_ATTRIBUTE)) { hide(); return false; }
    if (anchor.getAttribute(LINK_HREF_ATTRIBUTE) === target && url === target) return true;
    endTranslation();
    url = anchor.getAttribute(LINK_HREF_ATTRIBUTE)!;
    render(true);
    return false;
  };

  const button = (english: string, icon: readonly string[], onPress: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "btn";
    element.setAttribute("aria-label", english);
    element.dataset.tip = label(english);
    element.appendChild(svg([...icon], ""));
    element.addEventListener("click", onPress);
    return element;
  };

  /**
   * Makes a line open the page: a click or Enter, as a link. A click that
   * ends a text selection inside the card (copying the title) does not.
   */
  const opens = (element: HTMLElement, target: string) => {
    const activate = () => {
      if (!stillShowing(target)) return;
      const openBrowserBeside = current?.config.openBrowserBeside;
      hide();
      openLink(target, openBrowserBeside);
    };
    element.setAttribute("role", "link");
    element.tabIndex = 0;
    element.addEventListener("click", () => {
      const selected = (box.getRootNode() as ShadowRoot & { getSelection?(): Selection | null }).getSelection?.() ?? window.getSelection();
      if (selected && !selected.isCollapsed && selected.toString().trim()) return;
      activate();
    });
    element.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      activate();
    });
  };

  const siteIcon = (site: string, googleAllowed: boolean): Element => {
    const favicon = knownFavicon(site, googleAllowed);
    const key = `${site}\n${favicon ?? ""}`;
    if (icon?.key === key) return icon.node;
    // The globe holds the slot until the favicon has loaded, and stays when it fails.
    const slot = document.createElement("span");
    slot.style.display = "contents";
    const globe = svg(GLOBE, "globe");
    slot.appendChild(globe);
    if (favicon) {
      const image = document.createElement("img");
      image.className = "icon";
      image.alt = "";
      image.addEventListener("load", () => { if (globe.isConnected) globe.replaceWith(image); }, { once: true });
      image.src = favicon;
    }
    icon = { key, node: slot };
    return slot;
  };

  const translate = (title: string, target: string) => {
    if (!stillShowing(target)) return;
    if (translation?.title === title) {
      const view = translation.job.view();
      if (view?.status === "done") showingOriginal = !showingOriginal;
      else if (view && selectionViewRetryable(view)) translation.job.start();
      render();
      return;
    }
    endTranslation();
    const scope = current?.scope ?? null;
    if (!scope) return;
    const job = createSelectionTranslation({
      agentId: scope.agentId, kind: scope.kind, text: title, streaming: false,
      translator: scope.lent?.translator, host: scope.lent?.paseo, settings: scope.lent?.settings,
    });
    const release = job.subscribe(() => { if (translation?.job === job) render(true); });
    translation = { title, job, release };
    job.start();
    render();
  };

  const copyButton = (copyLabel: string, text: string, target: string) => {
    // Copy, as the translation panel's Copy translation: a check and "Copied" for
    // a moment, once the copy went through; a failure says so instead. The
    // result outlives a redraw of the card (a title arriving meanwhile).
    const copy = button(copyLabel, ICON.copy, () => {
      if (!stillShowing(target)) return;
      const attempt = ++copyAttempt;
      Promise.resolve().then(() => copyText(text)).then(() => true, () => false).then((ok) => {
        if (attempt !== copyAttempt || !stillShowing(target)) return;
        copied = { target, ok };
        window.clearTimeout(copiedTimer);
        copiedTimer = window.setTimeout(() => {
          copied = null;
          const current = shadow.querySelector<HTMLElement>('[data-slot="copy"]');
          if (current) showCopied(current, copyLabel, null);
        }, COPIED_MS);
        const current = shadow.querySelector<HTMLElement>('[data-slot="copy"]');
        if (current) showCopied(current, copyLabel, ok);
      });
    });
    if (copied && copied.target === target) showCopied(copy, copyLabel, copied.ok);
    copy.dataset.slot = "copy";
    return copy;
  };

  const renderFile = (file: NonNullable<ReturnType<typeof fileLinkCardText>>, config: LinkCardConfig, target: string) => {
    watchIcon(null);
    box.setAttribute("aria-label", file.name);
    const name = document.createElement("span");
    name.className = "host";
    name.textContent = file.name;
    name.title = file.name;
    const actions = document.createElement("div");
    actions.className = "actions";
    const folder = button("Open containing folder", ICON.folder, () => {
      if (stillShowing(target)) void current?.config.openFolder(file.path, file.directory);
    });
    folder.dataset.slot = "open";
    const displayPath = shortenHome(file.path, anchor?.dataset.bcfilehome);
    actions.append(copyButton("Copy path", displayPath, target), folder);
    if (config.opener) {
      const open = button(config.opener.tip, config.opener.icon, () => {
        if (stillShowing(target)) current?.config.opener?.open(file.path, file.directory);
      });
      open.dataset.slot = "app";
      actions.append(open);
    }
    const size = document.createElement("span");
    size.className = "file-size";
    size.hidden = true;
    head.replaceChildren(svg([...ICON.file], "globe"), name, size, actions);
    const showSize = (text: string) => {
      if (!size.isConnected || !anchor?.isConnected || anchor.getAttribute(LINK_HREF_ATTRIBUTE) !== target) return;
      size.textContent = text;
      size.hidden = false;
    };
    void config.fileBytes(file.path, file.directory).then(
      (bytes) => { if (bytes !== null) showSize(fileSize(bytes)); },
      () => showSize(config.zh ? "大小不可用" : "Size unavailable"),
    );
    const path = document.createElement("div");
    path.className = "file-path";
    path.textContent = displayPath;
    body.replaceChildren(path);
  };

  /**
   * Draws the card for the current link. A redraw after the card is up (a
   * title or a translation arriving) keeps the focused control focused and
   * places the card on the next frame, so a burst of updates measures once.
   */
  const render = (later = false) => {
    const file = fileLinkCardText(url);
    const text = file ? null : linkCardText(url);
    // A link whose reply was taken away (its view closed) has nothing to show.
    current = anchor?.isConnected ? contextFor(anchor) : null;
    const config = current?.config;
    if ((!text && !file) || !config) {
      if (anchor) hide();
      return;
    }
    const focused = (shadow.activeElement as HTMLElement | null)?.dataset.slot;
    const look = themeKey(config);
    if (look !== themed) {
      theme(host, config.tokens);
      themed = look;
    }
    if (file) renderFile(file, config, url);
    else if (text) renderWeb(text, config, url);
    if (focused) {
      // The control may be gone (a title the stream took away): keep focus in the card.
      const again = shadow.querySelector<HTMLElement>(`[data-slot="${focused}"]`) ?? shadow.querySelector<HTMLElement>(".btn, .go");
      again?.focus();
    }
    if (!later) {
      place();
      return;
    }
    if (placing) return;
    placing = requestAnimationFrame(() => {
      placing = 0;
      place();
    });
  };

  const renderWeb = (text: NonNullable<ReturnType<typeof linkCardText>>, config: LinkCardConfig, target: string) => {
    box.setAttribute("aria-label", text.host);
    const state = config.lookup ? cardTitle(current!.pane, url, config.lookup) : null;
    const title = state && !state.loading ? state.title : null;
    const view = translation && translation.title === title ? translation.job.view() : null;
    const translated = view?.status === "done" && !showingOriginal ? view.result.translation : null;

    head.replaceChildren();
    const site = document.createElement("span");
    site.className = "host";
    site.textContent = text.host;
    const actions = document.createElement("div");
    actions.className = "actions";
    // Translate only where the pane allows translation, the reply lends a translator, and there is a title to send.
    if (config.translationAllowed !== false && typeof title === "string" && current?.scope) {
      const done = view?.status === "done";
      const translateButton = done
        ? button(showingOriginal ? "Show translation" : "Show original", showingOriginal ? ICON.translate : ICON.original, () => translate(title, target))
        : view && selectionViewRetryable(view)
          ? button("Retry", ICON.retry, () => translate(title, target))
          : button("Translate", ICON.translate, () => translate(title, target));
      if (translated) translateButton.toggleAttribute("data-active", true);
      translateButton.dataset.slot = "translate";
      actions.appendChild(translateButton);
    }
    actions.appendChild(copyButton("Copy link", target, target));
    const open = button("Open in browser", ICON.open, () => {
      if (!stillShowing(target)) return;
      hide();
      openLink(target);
    });
    open.dataset.slot = "open";
    actions.appendChild(open);
    const origin = parseWebLink(url)?.origin;
    // A favicon is asked of a public site only, never of this machine or the local network.
    const iconSite = origin && publicHost(new URL(origin).hostname) ? origin : null;
    watchIcon(iconSite);
    head.append(iconSite ? siteIcon(iconSite, config.googleAllowed) : svg(GLOBE, "globe"), site, actions);

    body.replaceChildren();
    if (state?.loading) {
      const skeleton = document.createElement("div");
      skeleton.className = "skeleton";
      skeleton.setAttribute("aria-label", config.zh ? "正在读取标题" : "Loading title");
      body.appendChild(skeleton);
    } else if (title) {
      const line = document.createElement("div");
      line.className = "title";
      // Inline, so a wrapped title is underlined on every line it takes.
      const words = document.createElement("span");
      words.className = "go";
      words.textContent = translated ?? title;
      if (translated) words.title = title;
      opens(words, target);
      words.dataset.slot = "title";
      line.appendChild(words);
      body.appendChild(line);
    }
    const message = view && view.status !== "done" ? selectionViewMessage(view) : null;
    if (view && message) {
      const line = document.createElement("div");
      line.className = "message";
      if (view.status === "running" || view.status === "settings-loading") {
        const dots = document.createElement("span");
        dots.className = "dots";
        dots.setAttribute("aria-hidden", "true");
        dots.style.setProperty("--phase", `${-(Date.now() % 950)}ms`);
        for (let index = 0; index < 6; index += 1) {
          const dot = document.createElement("span");
          dot.className = "dot";
          dots.appendChild(dot);
        }
        line.appendChild(dots);
      }
      const words = document.createElement("span");
      words.textContent = label(message) + (view.status === "error" ? `: ${view.error}` : "");
      line.appendChild(words);
      line.setAttribute("role", view.status === "error" ? "alert" : "status");
      if (view.status === "error") line.dataset.tone = "error";
      body.appendChild(line);
    }
    const path = document.createElement("div");
    path.className = "path";
    const address = document.createElement("span");
    address.className = "go";
    address.textContent = text.path;
    address.title = url;
    opens(address, target);
    address.dataset.slot = "path";
    path.appendChild(address);
    body.appendChild(path);
  };

  // A title read for the link the card shows, whichever link asked for it.
  const releaseTitles = onCardTitle((pane, key) => {
    if (anchor && current?.pane === pane && titleKey(url) === key) render(true);
  });

  const place = () => {
    if (!anchor) return;
    const rects = anchor.getClientRects();
    const rect = rects[anchorFragment] ?? rects[0] ?? anchor.getBoundingClientRect();
    const spot = placeLinkCard(rect, { width: box.offsetWidth || LINK_CARD.width, height: box.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight });
    host.style.setProperty("left", `${Math.round(spot.left)}px`, "important");
    host.style.setProperty("top", `${Math.round(spot.top)}px`, "important");
  };

  const hide = () => {
    if (!anchor) return;
    const returnTo = shadow.activeElement ? anchor : null;
    anchor = null;
    // Let go of the pane's settings, translator and host API until the next showing.
    current = null;
    watchIcon(null);
    window.clearInterval(watching);
    window.clearTimeout(copiedTimer);
    copyAttempt += 1;
    copied = null;
    head.replaceChildren();
    body.replaceChildren();
    icon = null;
    endTranslation();
    // Focus inside the card goes back to its link rather than to the page.
    if (returnTo) {
      returningFocus = true;
      try { returnTo.focus?.(); } finally { returningFocus = false; }
    }
    host.style.setProperty("display", "none", "important");
    if (topLayer) (host as unknown as { hidePopover(): void }).hidePopover?.();
  };

  document.body.appendChild(host);
  return {
    host, card: box,
    moveToFragment(index) {
      if (index === anchorFragment) return;
      anchorFragment = index;
      place();
    },
    show(link, next, fragment) {
      anchorFragment = fragment;
      if (next !== url || link !== anchor) {
        endTranslation();
        // A copy still pending for the link shown before answers nobody now.
        copyAttempt += 1;
        copied = null;
        window.clearTimeout(copiedTimer);
      }
      anchor = link;
      url = next;
      // While open, the link can go or change under the card with no event
      // (a streamed reply rewrites its tail): close it if the link left the
      // page, redraw it if the link now points elsewhere.
      window.clearInterval(watching);
      watching = window.setInterval(() => {
        if (!anchor) return;
        if (!anchor.isConnected) { hide(); return; }
        const href = anchor.getAttribute(LINK_HREF_ATTRIBUTE);
        if (!href) { hide(); return; }
        if (href !== url) {
          endTranslation();
          url = href;
          render(true);
        }
      }, LINK_WATCH_MS);
      host.style.setProperty("display", "block", "important");
      if (topLayer) {
        try { (host as unknown as { showPopover(): void }).showPopover(); } catch { /* already open */ }
      }
      render();
    },
    hide,
    shownFor: () => anchor,
    shownUrl: () => (anchor ? url : null),
    refreshPane: (pane, onlyIfGone) => {
      if (!anchor || anchor.getAttribute(LINK_PANE_ATTRIBUTE) !== pane) return;
      if (!onlyIfGone) render(true);
      else if (!anchor.isConnected) hide();
    },
    focusFirst: () => {
      const first = shadow.querySelector<HTMLElement>(".btn, .go");
      first?.focus();
      return Boolean(first);
    },
    dispose: () => {
      releaseTitles();
      cancelAnimationFrame(placing);
      window.clearInterval(watching);
      hide();
      host.remove();
    },
  };
}

function linkFrom(target: EventTarget | null): HTMLElement | null {
  const element = target as Element | null;
  return (element?.closest?.(`[${LINK_HREF_ATTRIBUTE}]`) as HTMLElement | null) ?? null;
}

let installed = false;
/** Set while the card returns focus to its link, so that focus does not reopen it. */
let returningFocus = false;

/**
 * The page keeps one card. A plugin update swaps the bundle without reloading
 * the page, and a lazily loaded chunk can carry its own copy of this module:
 * each would add its own listeners and card, and a hover would open two
 * cards on top of each other. The copy that installs last takes over and
 * tears the previous one down.
 */
const OWNER_KEY = "__betterPaseoLinkCard";
/**
 * The page's card owner. `configure` is the call a copy of the first released
 * build (before the pane registry) makes on whichever owner took over; its
 * links carry no pane, so there is nothing to apply, but the call must not throw.
 */
type Owner = { dispose(): void; paneChanged(pane: string, onlyIfGone: boolean): void; configure(next: unknown): void };

function install(): void {
  if (installed) return;
  installed = true;
  const scope = globalThis as unknown as Record<string, Owner | undefined>;
  scope[OWNER_KEY]?.dispose();
  // A card an older build left (it had no dispose) goes too.
  for (const stale of document.querySelectorAll("[data-bclinkcard]")) stale.remove();

  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => { clearTimeout(showTimer); clearTimeout(hideTimer); };
  const inCard = (node: EventTarget | null) => Boolean(card && node && (card.host === node || card.host.contains(node as Node)));
  const hideSoon = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => card?.hide(), LINK_CARD.hideDelay);
  };

  let wrappedLink: HTMLElement | null = null;
  let fragment = 0;
  const showSoon = (link: HTMLElement, pointer?: MouseEvent) => {
    const rects = link.getClientRects();
    wrappedLink = pointer && rects.length > 1 ? link : null;
    fragment = linkFragmentIndex(rects, pointer);
    clearTimeout(hideTimer);
    // A link pending before (A, then B, then back to A) must not open now.
    clearTimeout(showTimer);
    if (card?.shownFor() === link && card.shownUrl() === link.getAttribute(LINK_HREF_ATTRIBUTE)) {
      card.moveToFragment(fragment);
      return;
    }
    showTimer = setTimeout(() => {
      const href = link.getAttribute(LINK_HREF_ATTRIBUTE);
      if (!href || !link.isConnected || !contextFor(link)) return;
      card ??= createCard();
      card.show(link, href, fragment);
    }, LINK_CARD.showDelay);
  };
  // Moving into the open card keeps it, and cancels a link passed on the way.
  const enterCard = () => { clearTimeout(hideTimer); clearTimeout(showTimer); };
  const onOver = (event: Event) => {
    if (inCard(event.target)) { enterCard(); return; }
    const link = linkFrom(event.target);
    if (link) showSoon(link, event as MouseEvent);
  };
  // Crossing a line within the same inline element need not fire mouseover.
  const onMove = (event: Event) => {
    if (!wrappedLink || !wrappedLink.contains(event.target as Node)) return;
    fragment = linkFragmentIndex(wrappedLink.getClientRects(), event as MouseEvent, fragment);
    if (card?.shownFor() === wrappedLink) card.moveToFragment(fragment);
  };
  // The keyboard reaches the card too: focusing a link opens it, and Tab
  // moves on into its buttons; focus leaving both puts it away.
  const onFocusIn = (event: Event) => {
    if (inCard(event.target)) { enterCard(); return; }
    // Focus the card hands back to its link on close does not open it again.
    if (returningFocus) return;
    const link = linkFrom(event.target);
    if (link) showSoon(link);
  };
  const onFocusOut = (event: Event) => {
    const to = (event as FocusEvent).relatedTarget;
    if (inCard(to) || (to && card?.shownFor()?.contains(to as Node))) return;
    if (linkFrom(event.target) || inCard(event.target)) hideSoon();
  };
  const onOut = (event: Event) => {
    const from = linkFrom(event.target) ?? (inCard(event.target) ? card!.host : null);
    if (!from) return;
    const to = (event as MouseEvent).relatedTarget;
    if (to && (from.contains(to as Node) || inCard(to) || (card?.shownFor() && card.shownFor()!.contains(to as Node)))) return;
    wrappedLink = null;
    hideSoon();
  };
  const now = () => { wrappedLink = null; clear(); card?.hide(); };
  const onScroll = (event: Event) => { if (!inCard(event.target)) now(); };
  const onKey = (event: Event) => {
    const key = event as KeyboardEvent;
    if (key.key === "Escape") { now(); return; }
    // The card sits at the end of the page: Tab on its link steps straight into it.
    if (key.key === "Tab" && !key.shiftKey && card && card.shownFor() && card.shownFor() === linkFrom(key.target)) {
      if (card.focusFirst()) key.preventDefault();
    }
  };
  const onPress = (event: Event) => { if (!inCard(event.target)) now(); };
  const listeners: Array<[string, (event: Event) => void]> = [
    ["mousemove", onMove], ["mouseover", onOver], ["mouseout", onOut], ["scroll", onScroll], ["keydown", onKey], ["pointerdown", onPress],
    ["focusin", onFocusIn], ["focusout", onFocusOut],
  ];
  for (const [type, listener] of listeners) document.addEventListener(type, listener, true);
  window.addEventListener("blur", now);

  const owner: Owner = {
    paneChanged: (pane, onlyIfGone) => card?.refreshPane(pane, onlyIfGone),
    configure: () => {},
    dispose() {
      clear();
      for (const [type, listener] of listeners) document.removeEventListener(type, listener, true);
      window.removeEventListener("blur", now);
      card?.dispose();
      card = null;
      if (scope[OWNER_KEY] === owner) scope[OWNER_KEY] = undefined;
    },
  };
  scope[OWNER_KEY] = owner;
}

/** What a config changes in the card's look: the very values it writes, so a new tokens object with the same values changes nothing. */
function themeKey(config: LinkCardConfig): string {
  return themeVars(config.tokens).map(([, value]) => value).join("|");
}

/** What the card shows differently under another config; another lookup function alone changes nothing on screen. */
function visibleKey(config: LinkCardConfig): string {
  return [themeKey(config), config.zh, Boolean(config.lookup), config.googleAllowed, config.translationAllowed !== false, config.opener?.tip].join("|");
}

/**
 * Holds a pane while one of its replies is mounted, and starts the page's card
 * (web only). Returns the release: the pane, its settings and its titles go
 * when its last reply releases it.
 */
export function retainLinkPane(pane: string, config: LinkCardConfig): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined" || !document.body) return () => {};
  install();
  const shared = registry();
  let entry = shared.panes.get(pane);
  if (entry) entry.refs += 1;
  else shared.panes.set(pane, entry = { config, refs: 1, readers: new Map() });
  entry.readers.set(scopeForLink, (entry.readers.get(scopeForLink) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const held = shared.panes.get(pane);
    if (!held) return;
    const readers = (held.readers.get(scopeForLink) ?? 1) - 1;
    if (readers > 0) held.readers.set(scopeForLink, readers);
    else held.readers.delete(scopeForLink);
    held.refs -= 1;
    if (held.refs <= 0) {
      shared.panes.delete(pane);
      forgetPaneTitles(pane);
    }
    // A view going away may take the open card's link with it.
    paneChanged(pane, held.refs > 0);
  };
}

/** A pane's new settings; an open card of that pane is redrawn only when something it shows changed. */
export function updateLinkPane(pane: string, config: LinkCardConfig): void {
  const entry = registry().panes.get(pane);
  if (!entry || entry.config === config) return;
  const visible = visibleKey(entry.config) !== visibleKey(config);
  entry.config = config;
  if (visible) paneChanged(pane);
}

/** Tells the card a pane changed: redraw an open card of it, or (`onlyIfGone`) just close it if its link left the page. */
function paneChanged(pane: string, onlyIfGone = false): void {
  (globalThis as unknown as Record<string, Owner | undefined>)[OWNER_KEY]?.paneChanged(pane, onlyIfGone);
}
