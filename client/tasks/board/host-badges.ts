/**
 * How Paseo draws each configured host's badge (Settings, Hosts, a host,
 * Appearance): its colour, its icon and whether the badge shows the name,
 * the icon alone or nothing. The host pill on an all-hosts board follows it.
 *
 * Paseo's plugin API (`useHosts`) has no appearance yet, so this module reads
 * it from the host's persisted host list, `@paseo:daemon-registry`: through
 * `localStorage` on web and desktop, and through the host's AsyncStorage
 * (`RNCAsyncStorage`) on iOS and Android. A host summary that carries
 * `appearance` (a later Paseo) wins over the stored list.
 *
 * What it keeps, and nothing else: each entry's `serverId` and the three
 * appearance fields, validated like Paseo's `HostAppearanceSchema`. The list
 * also holds each host's connections and credentials. They are parsed with
 * the rest of the JSON and dropped at once: neither the raw string nor any
 * other field is kept, compared or logged. It never writes.
 *
 * Two of Paseo's defaults need what a plugin cannot see. An icon left on
 * "Auto" follows the machine kind the host's daemon reports; here it is
 * Paseo's default server icon. A badge left untouched is hidden on Paseo
 * desktop's own machine and shows the name elsewhere; here it shows the name.
 */
import { useEffect, useSyncExternalStore } from "react";
import { hostAsyncStorageGet, readHostAsyncKey } from "../../ui/tokens/host-appearance-shim";
import type { TaskHostBadge } from "../model";

export const DAEMON_REGISTRY_KEY = "@paseo:daemon-registry";

/** Paseo's host colours (`IDENTITY_COLOR_NAMES`); "none" draws the badge neutral. */
export const HOST_COLORS = ["none", "violet", "sky", "emerald", "orange", "pink", "indigo", "teal", "red", "amber", "blue"] as const;
export type HostColor = (typeof HOST_COLORS)[number];

/** Paseo's host icons (`HOST_ICONS`) and the Lucide glyph each draws (`host-icon-glyph.tsx`). */
export const HOST_ICON_GLYPHS = {
  server: "Server",
  laptop: "Laptop",
  desktop: "Monitor",
  mini: "Computer",
  workstation: "PcCase",
  cloud: "Cloud",
  container: "Container",
  board: "Cpu",
  terminal: "Terminal",
} as const;
export type HostIcon = keyof typeof HOST_ICON_GLYPHS;
const DEFAULT_HOST_ICON: HostIcon = "server";

export type HostBadgeDisplay = TaskHostBadge["display"];

/** A host's badge as the board draws it. */
export interface HostBadge extends TaskHostBadge {
  color: HostColor;
}

/** The badge of a host with nothing set: Paseo's defaults, as far as a plugin sees them. */
export const DEFAULT_HOST_BADGE: HostBadge = { color: "none", glyph: HOST_ICON_GLYPHS[DEFAULT_HOST_ICON], display: "name" };

/** A stored appearance, as Paseo's `HostAppearanceSchema` reads it; null when it would fall back to the default. */
export function parseHostAppearance(value: unknown): HostBadge | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  // Paseo's schema is strict: a colour or display it does not know drops the whole appearance.
  if (!HOST_COLORS.includes(record.color as HostColor)) return null;
  const display = record.badgeDisplay;
  if (display !== null && display !== undefined && display !== "name" && display !== "icon" && display !== "hidden") return null;
  if (record.icon !== undefined && record.icon !== null && typeof record.icon !== "string") return null;
  const icon = typeof record.icon === "string" ? record.icon.trim() : "";
  return {
    color: record.color as HostColor,
    // An icon a newer Paseo wrote falls back, as Paseo's `resolveHostIcon` does.
    glyph: HOST_ICON_GLYPHS[(Object.prototype.hasOwnProperty.call(HOST_ICON_GLYPHS, icon) ? icon : DEFAULT_HOST_ICON) as HostIcon],
    display: (display as HostBadgeDisplay | null | undefined) ?? "name",
  };
}

/** Each stored host's badge by server id, from the registry's raw JSON; empty when it is missing or unreadable. */
export function parseRegistryBadges(raw: string | null): Map<string, HostBadge> {
  const out = new Map<string, HostBadge>();
  if (!raw) return out;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!Array.isArray(decoded)) return out;
  for (const entry of decoded) {
    if (!entry || typeof entry !== "object") continue;
    const { serverId, appearance } = entry as { serverId?: unknown; appearance?: unknown };
    if (typeof serverId !== "string" || !serverId.trim()) continue;
    const badge = parseHostAppearance(appearance);
    if (badge) out.set(serverId.trim(), badge);
  }
  return out;
}

// --- Store ---------------------------------------------------------------

/** Look at the stored list at most this often. */
const RECHECK_MS = 500;
/** While a board shows a host pill, look this often: Paseo changes the list in its own settings, with no event a plugin sees. */
const POLL_MS = 3_000;

type BadgeMap = ReadonlyMap<string, HostBadge>;
const EMPTY: BadgeMap = new Map();

const state: { badges: BadgeMap; key: string; checkedAt: number; inflight: boolean; again: boolean } = {
  badges: EMPTY,
  key: "",
  checkedAt: -Infinity,
  inflight: false,
  again: false,
};
const listeners = new Set<() => void>();
let poll: ReturnType<typeof setInterval> | null = null;

/** Test seam: the stored list's raw JSON, read once per look. `null` reads the host's storage. */
let readerOverride: (() => string | null | Promise<string | null>) | null = null;

export function setRegistryReaderForTests(reader: (() => string | null | Promise<string | null>) | null): void {
  readerOverride = reader;
  state.checkedAt = -Infinity;
}

function webRegistry(): string | null | undefined {
  try {
    const storage = (globalThis as { localStorage?: Pick<Storage, "getItem"> }).localStorage;
    if (!storage || typeof storage.getItem !== "function") return undefined;
    return storage.getItem(DAEMON_REGISTRY_KEY);
  } catch {
    // Reading `localStorage` throws where storage is blocked.
    return null;
  }
}

let notifyQueued = false;

/**
 * Tells the subscribers, after the code that looked has run: a look can
 * happen while a board renders (`snapshot`), and another mounted board must
 * not be told to update during that render.
 */
function notifyLater(): void {
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const listener of listeners) listener();
  });
}

/** Takes one read's badges. The map keeps its identity while nothing in it changed. */
function apply(raw: string | null): void {
  const next = parseRegistryBadges(raw);
  const key = JSON.stringify([...next].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  if (key === state.key) return;
  state.key = key;
  state.badges = next.size ? next : EMPTY;
  notifyLater();
}

function readNow(): string | null | undefined | Promise<string | null> {
  if (readerOverride) return readerOverride();
  const web = webRegistry();
  if (web !== undefined) return web;
  const multiGet = hostAsyncStorageGet();
  return multiGet ? readHostAsyncKey(multiGet, DAEMON_REGISTRY_KEY) : null;
}

/** Looks at the stored list unless it looked within `RECHECK_MS`. */
export function checkHostBadges(now: number = Date.now()): void {
  if (now - state.checkedAt < RECHECK_MS) return;
  if (state.inflight) {
    state.again = true;
    return;
  }
  state.checkedAt = now;
  let raw: ReturnType<typeof readNow>;
  try {
    raw = readNow();
  } catch {
    raw = null;
  }
  if (!(raw instanceof Promise)) {
    apply(raw ?? null);
    return;
  }
  state.inflight = true;
  raw.then(
    (value) => {
      state.inflight = false;
      apply(value);
      if (state.again) {
        state.again = false;
        state.checkedAt = -Infinity;
        checkHostBadges();
      }
    },
    () => {
      state.inflight = false;
      state.again = false;
    },
  );
}

const lookNow = () => checkHostBadges();

function onVisibility() {
  if (typeof document === "undefined" || document.visibilityState === "visible") lookNow();
}

function onStorage(event: Event) {
  const key = (event as StorageEvent).key;
  if (key === null || key === DAEMON_REGISTRY_KEY) lookNow();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const target = globalThis as { addEventListener?: Window["addEventListener"]; removeEventListener?: Window["removeEventListener"] };
  if (listeners.size === 1) {
    if (typeof target.addEventListener === "function") {
      target.addEventListener("focus", lookNow);
      target.addEventListener("storage", onStorage);
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    }
    poll = setInterval(lookNow, POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    if (typeof target.removeEventListener === "function") {
      target.removeEventListener("focus", lookNow);
      target.removeEventListener("storage", onStorage);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    }
    if (poll !== null) clearInterval(poll);
    poll = null;
  };
}

function snapshot(): BadgeMap {
  checkHostBadges();
  return state.badges;
}

const serverSnapshot = (): BadgeMap => EMPTY;
const noSubscribe = () => () => {};
const noSnapshot = (): BadgeMap => EMPTY;

/**
 * Every stored host's badge by server id, kept fresh while mounted. `enabled`
 * false reads and subscribes nothing: a board with one host draws no pill.
 */
export function useHostBadges(enabled: boolean): BadgeMap {
  const badges = useSyncExternalStore(enabled ? subscribe : noSubscribe, enabled ? snapshot : noSnapshot, serverSnapshot);
  useEffect(() => {
    if (enabled) lookNow();
  }, [enabled]);
  return badges;
}

/** A host's badge: the one its host summary carries, else the stored one, else the defaults. */
export function hostBadgeOf(badges: BadgeMap, serverId: string, summary?: { appearance?: unknown } | null): HostBadge {
  return parseHostAppearance(summary?.appearance) ?? badges.get(serverId) ?? DEFAULT_HOST_BADGE;
}

/** Test seam: forget what was read and stop looking. */
export function resetHostBadgesForTests(): void {
  state.badges = EMPTY;
  state.key = "";
  state.checkedAt = -Infinity;
  state.inflight = false;
  state.again = false;
  notifyQueued = false;
  readerOverride = null;
  if (poll !== null) clearInterval(poll);
  poll = null;
}

/** Paseo's host colours as a glyph or a label on a row (`identityForeground`), light and dark. */
const HOST_FOREGROUND: Record<Exclude<HostColor, "none">, { light: string; dark: string }> = {
  violet: { light: "#6d49b5", dark: "#a392d5" },
  sky: { light: "#3d6985", dark: "#6aa6ce" },
  emerald: { light: "#3e6e5d", dark: "#6cae96" },
  orange: { light: "#845838", dark: "#cc8f64" },
  pink: { light: "#974168", dark: "#d87da3" },
  indigo: { light: "#5251c2", dark: "#9299d5" },
  teal: { light: "#3e6d6c", dark: "#6cacab" },
  red: { light: "#9c4243", dark: "#d88381" },
  amber: { light: "#716239", dark: "#b29d64" },
  blue: { light: "#39649e", dark: "#7ba1d5" },
};

/** The ink of a host's colour on this scheme; null for "none" (or a colour Paseo does not have): the badge is neutral. */
export function hostForeground(color: string, dark: boolean): string | null {
  const entry = (HOST_FOREGROUND as Record<string, { light: string; dark: string } | undefined>)[color];
  return entry ? (dark ? entry.dark : entry.light) : null;
}
