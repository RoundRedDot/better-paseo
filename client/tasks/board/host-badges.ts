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

/**
 * What a device set for a host, apart from Paseo's defaults: `color` and
 * `icon` are null where the device left "none" or "Auto" (or an icon this
 * plugin does not know), so another device's choice can show there.
 */
export interface HostAppearanceChoice {
  color: Exclude<HostColor, "none"> | null;
  icon: HostIcon | null;
  display: HostBadgeDisplay;
}

const isHostIcon = (icon: unknown): icon is HostIcon => typeof icon === "string" && Object.prototype.hasOwnProperty.call(HOST_ICON_GLYPHS, icon);
const isHostColor = (color: unknown): color is Exclude<HostColor, "none"> => color !== "none" && HOST_COLORS.includes(color as HostColor);

/** A stored appearance's choices, as Paseo's `HostAppearanceSchema` reads it; null when Paseo would drop it. */
export function parseHostAppearanceChoice(value: unknown): HostAppearanceChoice | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  // Paseo's schema is strict: a colour or display it does not know drops the whole appearance.
  if (!HOST_COLORS.includes(record.color as HostColor)) return null;
  const display = record.badgeDisplay;
  if (display !== null && display !== undefined && display !== "name" && display !== "icon" && display !== "hidden") return null;
  if (record.icon !== undefined && record.icon !== null && typeof record.icon !== "string") return null;
  const icon = typeof record.icon === "string" ? record.icon.trim() : "";
  return {
    color: isHostColor(record.color) ? record.color : null,
    // An icon a newer Paseo wrote falls back, as Paseo's `resolveHostIcon` does.
    icon: isHostIcon(icon) ? icon : null,
    display: (display as HostBadgeDisplay | null | undefined) ?? "name",
  };
}

/** Another device's colour and icon for a host (`host-appearance-rpc.ts`), as far as this plugin knows them. */
export interface SharedHostAppearance {
  color: Exclude<HostColor, "none"> | null;
  icon: HostIcon | null;
}

/** A shared entry's known colour and icon; unknown names (a newer plugin's) are dropped. */
export function sharedHostAppearance(entry: { color: string | null; icon: string | null }): SharedHostAppearance | null {
  const color = isHostColor(entry.color) ? entry.color : null;
  const icon = isHostIcon(entry.icon) ? entry.icon : null;
  return color || icon ? { color, icon } : null;
}

/** The badge drawn: this device's choice where it made one, else another device's, else Paseo's default. */
export function mergeHostBadge(choice: HostAppearanceChoice | null, shared: SharedHostAppearance | null | undefined): HostBadge {
  return {
    color: choice?.color ?? shared?.color ?? "none",
    glyph: HOST_ICON_GLYPHS[choice?.icon ?? shared?.icon ?? DEFAULT_HOST_ICON],
    display: choice?.display ?? "name",
  };
}

/** A stored appearance, as Paseo's `HostAppearanceSchema` reads it; null when it would fall back to the default. */
export function parseHostAppearance(value: unknown): HostBadge | null {
  const choice = parseHostAppearanceChoice(value);
  return choice ? mergeHostBadge(choice, null) : null;
}

/** Each stored host's badge by server id, from the registry's raw JSON; empty when it is missing or unreadable. */
export function parseRegistryBadges(raw: string | null): Map<string, HostBadge> {
  return new Map([...parseRegistryChoices(raw)].map(([id, choice]) => [id, mergeHostBadge(choice, null)]));
}

/** Each stored host's choices by server id, from the registry's raw JSON; empty when it is missing or unreadable. */
export function parseRegistryChoices(raw: string | null): Map<string, HostAppearanceChoice> {
  const out = new Map<string, HostAppearanceChoice>();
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
    const choice = parseHostAppearanceChoice(appearance);
    if (choice) out.set(serverId.trim(), choice);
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

type ChoiceMap = ReadonlyMap<string, HostAppearanceChoice>;
type SharedMap = ReadonlyMap<string, SharedHostAppearance>;
const NO_CHOICES: ChoiceMap = new Map();
const NO_SHARED: SharedMap = new Map();

const state: {
  badges: BadgeMap;
  key: string;
  /** This device's choices, as last read from Paseo's stored host list, and their key. */
  choices: ChoiceMap;
  choicesKey: string;
  /** Other devices' colours and icons, from the board's host (`host-appearance-sync.ts`), and their key. */
  shared: SharedMap;
  sharedKey: string;
  checkedAt: number;
  inflight: boolean;
  again: boolean;
} = {
  badges: EMPTY,
  key: "",
  choices: NO_CHOICES,
  choicesKey: "",
  shared: NO_SHARED,
  sharedKey: "",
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

const sortedKey = (map: ReadonlyMap<string, unknown>) => JSON.stringify([...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** This device's choices changed: what follows them (`onHostChoices`). */
const choiceWatchers = new Set<(choices: ChoiceMap) => void>();

/** The badges drawn, from this device's choices and the shared ones. The map keeps its identity while nothing in it changed. */
function remerge(): void {
  const next = new Map<string, HostBadge>();
  for (const id of new Set([...state.choices.keys(), ...state.shared.keys()])) next.set(id, mergeHostBadge(state.choices.get(id) ?? null, state.shared.get(id)));
  const key = sortedKey(next);
  if (key === state.key) return;
  state.key = key;
  state.badges = next.size ? next : EMPTY;
  notifyLater();
}

/** Takes one read of the stored list. */
function apply(raw: string | null): void {
  const next = parseRegistryChoices(raw);
  const key = sortedKey(next);
  if (key === state.choicesKey) return;
  state.choicesKey = key;
  state.choices = next.size ? next : NO_CHOICES;
  remerge();
  for (const watch of choiceWatchers) watch(state.choices);
}

/** This device's choices as last read (`checkHostBadges` reads them again); null before the first read. */
export function hostChoices(): ChoiceMap | null {
  return state.choicesKey === "" ? null : state.choices;
}

/** Calls `watch` each time a read finds this device's choices changed; returns the cleanup. */
export function onHostChoices(watch: (choices: ChoiceMap) => void): () => void {
  choiceWatchers.add(watch);
  return () => {
    choiceWatchers.delete(watch);
  };
}

/** Takes the colours and icons the user's other devices set, as the board's host keeps them. */
export function setSharedHostAppearances(entries: readonly { serverId: string; color: string | null; icon: string | null }[]): void {
  const next = new Map<string, SharedHostAppearance>();
  for (const entry of entries) {
    const shared = sharedHostAppearance(entry);
    if (shared) next.set(entry.serverId, shared);
  }
  const key = sortedKey(next);
  if (key === state.sharedKey) return;
  state.sharedKey = key;
  state.shared = next.size ? next : NO_SHARED;
  remerge();
}

/**
 * The syncs that share colours through each host's plugin server
 * (`host-appearance-sync.ts`), one per host this plugin runs on. A board
 * showing badges, or a focus while one shows, pokes each: it sends this
 * device's set if the host has not taken it yet, and asks for the shared set.
 */
const sharedSyncs = new Set<() => void>();
export function addSharedHostAppearanceSync(poke: () => void): () => void {
  sharedSyncs.add(poke);
  return () => {
    sharedSyncs.delete(poke);
  };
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

const lookNow = () => {
  checkHostBadges();
  for (const poke of [...sharedSyncs]) poke();
};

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
    // Paseo's list is read every few seconds (a change there is sent by the syncs); the shared colours only on a showing or a focus.
    poll = setInterval(() => checkHostBadges(), POLL_MS);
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

/**
 * A host's badge: the choices its host summary carries, else the stored
 * ones, each filled in with the colour and icon another device set where
 * this one left Paseo's default; else the defaults.
 */
export function hostBadgeOf(badges: BadgeMap, serverId: string, summary?: { appearance?: unknown } | null): HostBadge {
  const choice = parseHostAppearanceChoice(summary?.appearance);
  if (choice) return mergeHostBadge(choice, state.shared.get(serverId));
  return badges.get(serverId) ?? DEFAULT_HOST_BADGE;
}

/** Test seam: forget what was read and stop looking. */
export function resetHostBadgesForTests(): void {
  state.badges = EMPTY;
  state.key = "";
  state.choices = NO_CHOICES;
  state.choicesKey = "";
  state.shared = NO_SHARED;
  state.sharedKey = "";
  choiceWatchers.clear();
  sharedSyncs.clear();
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
