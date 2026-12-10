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
import * as ReactNative from "react-native";
import { Platform } from "react-native";
import { HOST_APPEARANCES_MAX, HOST_SERVER_ID_MAX } from "../../../shared/host-appearance-rpc";
import { hostAsyncStorageGet } from "../../ui/tokens/host-appearance-shim";
import { beginRead, boardShown, pokeSyncs, resetHostAppearanceHubForTests, setDeviceSet, watchShared, type DeviceChoice } from "./host-appearance-hub";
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

/**
 * Whether a read of the stored list is one to act on: a list (its odd
 * entries are skipped), or no list at all. Anything else is a damaged or
 * half-written value, which must not read as "no colours set": the sync
 * would clear what this device shared.
 */
export function registryReadable(raw: string | null): boolean {
  // No stored list: no host set anything. An empty value is not a list Paseo writes.
  if (raw === null) return true;
  try {
    return Array.isArray(JSON.parse(raw));
  } catch {
    return false;
  }
}

/** The device's set as shared: hosts with a colour or an icon chosen, in server id order, at most the RPC's cap. */
export function appearanceEntries(choices: ReadonlyMap<string, HostAppearanceChoice>): DeviceChoice[] {
  return [...choices]
    // A host id longer than the RPC takes is left out rather than failing the whole set.
    .filter(([serverId, choice]) => (choice.color !== null || choice.icon !== null) && serverId.length <= HOST_SERVER_ID_MAX)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, HOST_APPEARANCES_MAX)
    .map(([serverId, choice]) => ({ serverId, color: choice.color, icon: choice.icon }));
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
let appStateSubscription: { remove(): void } | null = null;
let stopShared: (() => void) | null = null;
let stopShown: (() => void) | null = null;

/** Test seam: the stored list's raw JSON, read once per look. `null` reads the host's storage. */
let readerOverride: (() => string | null | Promise<string | null>) | null = null;

export function setRegistryReaderForTests(reader: (() => string | null | Promise<string | null>) | null): void {
  readerOverride = reader;
  state.checkedAt = -Infinity;
}

function webRegistry(): Read | undefined {
  try {
    const storage = (globalThis as { localStorage?: Pick<Storage, "getItem"> }).localStorage;
    if (!storage || typeof storage.getItem !== "function") return undefined;
    return storage.getItem(DAEMON_REGISTRY_KEY);
  } catch {
    // Reading `localStorage` throws where storage is blocked.
    return READ_FAILED;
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

/** The badges drawn, from this device's choices and the shared ones. The map keeps its identity while nothing in it changed. */
function remerge(): void {
  const next = new Map<string, HostBadge>();
  for (const id of new Set([...state.choices.keys(), ...state.shared.keys()])) next.set(id, mergeHostBadge(state.choices.get(id) ?? null, state.shared.get(id)));
  // The shared colours count on their own: a pill coloured through its host summary (`hostBadgeOf`) draws them
  // where this device's stored choice keeps the merged badge as it was.
  const key = `${sortedKey(next)}|${state.sharedKey}`;
  if (key === state.key) return;
  state.key = key;
  state.badges = next.size ? next : EMPTY;
  notifyLater();
}

/** A read that failed: nothing read, nothing changes. */
const READ_FAILED = Symbol("read failed");
type Read = string | null | typeof READ_FAILED;

/** Takes one read of the stored list; a failed or unreadable one changes nothing. */
function apply(raw: Read, read: number): void {
  if (raw === READ_FAILED || !registryReadable(raw)) return;
  const next = parseRegistryChoices(raw);
  const key = sortedKey(next);
  if (key !== state.choicesKey) {
    state.choicesKey = key;
    state.choices = next.size ? next : NO_CHOICES;
    remerge();
  }
  // Every copy of the plugin sends what any copy read (`host-appearance-hub.ts`).
  setDeviceSet(appearanceEntries(state.choices), read);
}

/** This device's choices as last read (`checkHostBadges` reads them again); null before the first read. */
export function hostChoices(): ChoiceMap | null {
  return state.choicesKey === "" ? null : state.choices;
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

/** The stored list through the host's AsyncStorage; a storage error fails the read rather than reading as no list. */
function readNative(multiGet: NonNullable<ReturnType<typeof hostAsyncStorageGet>>): Promise<Read> {
  return new Promise((resolve) => {
    try {
      multiGet([DAEMON_REGISTRY_KEY], (errors, result) => {
        if (Array.isArray(errors) && errors.length > 0) {
          resolve(READ_FAILED);
          return;
        }
        // Only a row for the key says what is stored; no row at all is a read that did not work.
        const row = Array.isArray(result) ? result.find((each) => Array.isArray(each) && each[0] === DAEMON_REGISTRY_KEY) : undefined;
        if (!row) {
          resolve(READ_FAILED);
          return;
        }
        resolve(typeof row[1] === "string" ? row[1] : null);
      });
    } catch {
      resolve(READ_FAILED);
    }
  });
}

function readNow(): Read | Promise<Read> {
  if (readerOverride) {
    const read = readerOverride();
    return read instanceof Promise ? read.then((value) => value, () => READ_FAILED) : read;
  }
  const web = webRegistry();
  if (web !== undefined) return web;
  const multiGet = hostAsyncStorageGet();
  // No storage to read: nothing is known, which is not the same as no colours.
  return multiGet ? readNative(multiGet) : READ_FAILED;
}

/**
 * This device's set as Paseo's list holds it now, read afresh; null where
 * the read failed. The record is stamped from this read, under the lock
 * every window of this device takes (`host-appearance-sync.ts`): a set read
 * before taking it may be one another window has changed since.
 */
export async function readDeviceChoices(): Promise<DeviceChoice[] | null> {
  let raw: Read;
  try {
    raw = await readNow();
  } catch {
    return null;
  }
  if (raw === READ_FAILED || !registryReadable(raw)) return null;
  return appearanceEntries(parseRegistryChoices(raw));
}

/** Looks at the stored list unless it looked within `RECHECK_MS`. */
export function checkHostBadges(now: number = Date.now()): void {
  if (now - state.checkedAt < RECHECK_MS) return;
  if (state.inflight) {
    state.again = true;
    return;
  }
  state.checkedAt = now;
  const read = beginRead();
  let raw: ReturnType<typeof readNow>;
  try {
    raw = readNow();
  } catch {
    raw = READ_FAILED;
  }
  if (!(raw instanceof Promise)) {
    apply(raw, read);
    return;
  }
  state.inflight = true;
  raw.then(
    (value) => {
      state.inflight = false;
      apply(value, read);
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
  pokeSyncs();
};

/** React Native's `AppState`, where there is one (absent on web and in tests that leave it out). */
function appState(): { addEventListener(type: "change", listener: (state: string) => void): { remove(): void } } | null {
  try {
    const value = (ReactNative as { AppState?: unknown }).AppState as { addEventListener?: unknown } | undefined;
    return value && typeof value.addEventListener === "function" ? (value as ReturnType<typeof appState>) : null;
  } catch {
    return null;
  }
}

function onVisibility() {
  if (typeof document === "undefined" || document.visibilityState === "visible") lookNow();
}

function onStorage(event: Event) {
  const key = (event as StorageEvent).key;
  // Another window changed the list: read it again; the syncs hear of it only where colours or icons changed.
  if (key === null || key === DAEMON_REGISTRY_KEY) checkHostBadges();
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
    // A native app back in front: a board left mounted asks again, as a web page's focus does.
    if (Platform.OS !== "web") {
      appStateSubscription = appState()?.addEventListener("change", (next) => {
        if (next === "active") lookNow();
      }) ?? null;
    }
    // Every copy's board draws what any host handed back; a host's sync coming up now syncs at once.
    stopShared = watchShared(setSharedHostAppearances);
    stopShown = boardShown();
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
    appStateSubscription?.remove();
    appStateSubscription = null;
    stopShared?.();
    stopShared = null;
    stopShown?.();
    stopShown = null;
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

/** Subscribes without drawing: reading Paseo's list and sharing what it finds, while a board shows. */
const subscribeQuietly = () => subscribe(() => {});

/**
 * Shares this device's host colours while a board shows (`host-appearance-sync.ts`),
 * also on a board that draws no host pill: a device with one host still
 * colours the hosts the user's other devices show.
 */
export function useHostAppearanceSharing(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const stop = subscribeQuietly();
    lookNow();
    return stop;
  }, [active]);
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
  appStateSubscription?.remove();
  appStateSubscription = null;
  stopShared?.();
  stopShared = null;
  stopShown?.();
  stopShown = null;
  resetHostAppearanceHubForTests();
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
