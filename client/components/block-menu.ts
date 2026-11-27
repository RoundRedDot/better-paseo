/**
 * The right-click menu of a reply block, on web. It is plain DOM in a shadow
 * root, as the selection bar is, so the timeline does not load the board's
 * menu component; its look follows that menu (`tasks/board/menu-model.ts`):
 * a 12 pt corner, a hairline border and a soft wide shadow, rows 32 high
 * inset 10 from the edges with a 6 pt hover fill, a 16 icon, 8, a 14 label.
 *
 * One menu is open at a time. A press outside, a scroll, a resize, leaving
 * the window or Escape closes it; arrows move between rows and Enter runs one.
 */
import { mix, type ExtendedThemeTokens } from "./theme-tokens";

const ICONS = {
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  quote: '<path d="M17 6H3"/><path d="M21 12H8"/><path d="M21 18H8"/><path d="M3 12v6"/>',
  translate: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  original: '<path d="M15.5 7.5V5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3"/><path d="M6.5 7h6"/><path d="M6.5 10.5h5"/><path d="M6.5 14h3.5"/><path d="m12 21 4.5-10 4.5 10"/><path d="M13.5 18h6"/>',
  retry: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
} as const;

export type BlockMenuIcon = keyof typeof ICONS;

export interface BlockMenuItem {
  /** Drawn as given: the caller translates it. */
  label: string;
  icon: BlockMenuIcon;
  /** The row's test hook, `data-testid`. */
  id: string;
  disabled?: boolean;
  run(): void;
}

export const BLOCK_MENU = { radius: 12, padV: 6, inset: 6, rowHeight: 32, rowRadius: 6, icon: 16, gap: 8, fontSize: 14, minWidth: 180, edge: 8 } as const;

/** Where a menu of `size` opens for a click at `point`: at the point, flipped up or pulled in to stay on screen. */
export function placeBlockMenu(point: { x: number; y: number }, size: { width: number; height: number },
  viewport: { width: number; height: number }, edge: number = BLOCK_MENU.edge): { left: number; top: number } {
  const left = Math.max(edge, Math.min(point.x, viewport.width - size.width - edge));
  const below = point.y + size.height <= viewport.height - edge;
  const top = below ? point.y : Math.max(edge, Math.min(point.y - size.height, viewport.height - size.height - edge));
  return { left: Math.round(left), top: Math.round(top) };
}

/** The next enabled row from `from` in `step`'s direction, wrapping; -1 when none is enabled. */
export function nextMenuRow(items: readonly Pick<BlockMenuItem, "disabled">[], from: number, step: 1 | -1): number {
  for (let offset = 1; offset <= items.length; offset += 1) {
    const index = ((from + step * offset) % items.length + items.length) % items.length;
    if (!items[index]!.disabled) return index;
  }
  return -1;
}

const CSS = `
:host { all: initial; }
.menu {
  box-sizing: border-box;
  min-width: ${BLOCK_MENU.minWidth}px;
  padding: ${BLOCK_MENU.padV}px ${BLOCK_MENU.inset}px;
  border: 1px solid var(--bm-border);
  border-radius: ${BLOCK_MENU.radius}px;
  background: var(--bm-bg);
  box-shadow: var(--bm-shadow);
  color: var(--bm-text);
  font-size: ${BLOCK_MENU.fontSize}px;
  line-height: 20px;
  user-select: none;
  -webkit-user-select: none;
  opacity: 0;
  transform: scale(0.98);
  transform-origin: var(--bm-origin, top left);
  transition: opacity 100ms ease-out, transform 100ms ease-out;
}
.menu.shown { opacity: 1; transform: none; }
.row {
  display: flex;
  align-items: center;
  gap: ${BLOCK_MENU.gap}px;
  height: ${BLOCK_MENU.rowHeight}px;
  padding: 0 12px 0 8px;
  border-radius: ${BLOCK_MENU.rowRadius}px;
  cursor: default;
  white-space: nowrap;
}
.row.active { background: var(--bm-hover); }
.row[aria-disabled="true"] { color: var(--bm-subtle); }
.row svg {
  width: ${BLOCK_MENU.icon}px;
  height: ${BLOCK_MENU.icon}px;
  flex: 0 0 auto;
  fill: none;
  stroke: var(--bm-icon);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.row[aria-disabled="true"] svg { stroke: var(--bm-subtle); }
@media (prefers-reduced-motion: reduce) { .menu { transition: none; transform: none; } }
`;

interface OpenMenu { close(): void }
let open: OpenMenu | null = null;

/** Closes the open block menu, if any. */
export function closeBlockMenu(): void { open?.close(); }

/**
 * Opens the menu at a window point; a menu already open closes first.
 * `onClose` runs once, however the menu closes, before a chosen row runs.
 */
export function openBlockMenu(point: { x: number; y: number }, items: readonly BlockMenuItem[], tokens: ExtendedThemeTokens, onClose?: () => void): () => void {
  open?.close();
  if (typeof document === "undefined" || items.length === 0) { onClose?.(); return () => {}; }

  const host = document.createElement("div");
  host.setAttribute("data-bcblockmenu", "");
  // Host-app rules can match a bare `div`; everything else is in the shadow root.
  for (const [property, value] of [["position", "fixed"], ["top", "0"], ["left", "0"], ["z-index", "2147483001"], ["margin", "0"], ["padding", "0"],
    ["background", "none"], ["border", "0"], ["right", "auto"], ["bottom", "auto"], ["overflow", "visible"]] as const) {
    host.style.setProperty(property, value, "important");
  }
  // Above open preview popovers, as the selection bar is.
  const topLayer = typeof host.showPopover === "function";
  if (topLayer) host.setAttribute("popover", "manual");
  host.style.setProperty("--bm-bg", tokens.surface0);
  host.style.setProperty("--bm-border", tokens.v2.border);
  host.style.setProperty("--bm-hover", mix(tokens.surface0, tokens.foreground, 0.05));
  host.style.setProperty("--bm-text", tokens.foreground);
  host.style.setProperty("--bm-icon", tokens.foregroundMuted);
  host.style.setProperty("--bm-subtle", tokens.foregroundSubtle);
  host.style.setProperty("--bm-shadow", tokens.isDark
    ? "0px 4px 24px rgba(0, 0, 0, 0.45), 0px 1px 3px rgba(0, 0, 0, 0.3)"
    : "0px 4px 24px rgba(0, 0, 0, 0.08), 0px 1px 3px rgba(0, 0, 0, 0.04)");

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = CSS;
  shadow.appendChild(style);
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.setAttribute("role", "menu");
  // The menu sits on document.body, outside the host's UI font rule.
  menu.style.fontFamily = tokens.fontUi ?? "var(--paseo-ui-font, system-ui, sans-serif)";
  shadow.appendChild(menu);

  let active = -1;
  const rows = items.map((item, index) => {
    const row = document.createElement("div");
    row.className = "row";
    row.setAttribute("role", "menuitem");
    row.setAttribute("data-testid", item.id);
    if (item.disabled) row.setAttribute("aria-disabled", "true");
    row.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[item.icon]}</svg>`;
    const label = document.createElement("span");
    label.textContent = item.label;
    row.appendChild(label);
    row.addEventListener("pointermove", () => setActive(item.disabled ? -1 : index));
    row.addEventListener("pointerleave", () => setActive(-1));
    row.addEventListener("click", () => choose(index));
    menu.appendChild(row);
    return row;
  });
  const setActive = (index: number) => {
    if (index === active) return;
    rows[active]?.classList.remove("active");
    active = index;
    rows[active]?.classList.add("active");
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("contextmenu", onContextMenu, true);
    window.removeEventListener("scroll", close, true);
    window.removeEventListener("wheel", close, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    if (topLayer && host.matches(":popover-open")) host.hidePopover();
    host.remove();
    if (open === handle) open = null;
    onClose?.();
  };
  const choose = (index: number) => {
    const item = items[index];
    if (!item || item.disabled) return;
    close();
    item.run();
  };
  const inside = (event: Event) => event.composedPath().includes(host);
  // Pressing a row must not move focus or the selection it acts on.
  const onPointerDown = (event: PointerEvent) => {
    if (inside(event)) { event.preventDefault(); return; }
    close();
  };
  const onContextMenu = (event: MouseEvent) => { if (inside(event)) event.preventDefault(); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") setActive(nextMenuRow(items, active < 0 && event.key === "ArrowUp" ? 0 : active, event.key === "ArrowDown" ? 1 : -1));
    else if ((event.key === "Enter" || event.key === " ") && active >= 0) choose(active);
    else {
      // Any other key (a shortcut, typing) goes on to the page with the menu gone.
      if (event.key !== "Shift" && event.key !== "Meta" && event.key !== "Control" && event.key !== "Alt") close();
      return;
    }
    // The keys the menu used do not reach the composer or the page: Escape
    // here must not also stop the agent.
    event.preventDefault();
    event.stopPropagation();
  };

  document.body.appendChild(host);
  if (topLayer) host.showPopover();
  const { left, top } = placeBlockMenu(point, { width: menu.offsetWidth, height: menu.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
  host.style.setProperty("left", `${left}px`, "important");
  host.style.setProperty("top", `${top}px`, "important");
  menu.style.setProperty("--bm-origin", `${top < point.y ? "bottom" : "top"} ${left < point.x ? "right" : "left"}`);
  void menu.offsetWidth;
  menu.classList.add("shown");

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("contextmenu", onContextMenu, true);
  window.addEventListener("scroll", close, true);
  window.addEventListener("wheel", close, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  const handle: OpenMenu = { close };
  open = handle;
  return close;
}
