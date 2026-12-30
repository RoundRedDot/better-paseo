/**
 * Paseo's own UI language, resolved with two-step alignment:
 *
 * 1. Resolve Paseo's active locale (one of Paseo's 9 locales):
 *    - Primary: Paseo v0.20.0+ plugin SDK (`client.i18n.locale` and React-side
 *      `useTranslation` updates reported via `reportSdkLocale`).
 *    - Fallback (tests or older runtimes): read `@paseo:app-settings` /
 *      `@paseo:settings` and device locales using Paseo's exact
 *      `resolveSupportedLocale` rules (unsupported variants like `zh-TW` or
 *      `pt-PT` continue walking the device locale list).
 * 2. Map Paseo's locale to Better Paseo's active locales (`ACTIVE_LOCALES`,
 *    plus `PILOT_LOCALES` when the internal pilot flag is enabled), falling
 *    back to English if that locale is not enabled yet.
 */
import { useSyncExternalStore } from "react";
import type { PluginI18n } from "@getpaseo/plugin/client";
import {
  ACTIVE_LOCALES,
  DEFAULT_LOCALE,
  PILOT_LOCALES,
  normalizeHostLocale,
  resolvePaseoHostLocale,
  selectActiveLocale,
  type SupportedLocale,
} from "../../shared/i18n";
import {
  APP_SETTINGS_KEY,
  LEGACY_SETTINGS_KEY,
  builtinNativeRead,
  type NativeSettingsRead,
  type SettingsPair,
} from "../ui/tokens/host-appearance-shim";

export type HostLanguage = SupportedLocale;

const PILOT_STORAGE_KEY = "bp:i18n-pilot";
let pilotOverride: boolean | null = null;

export function isPilotI18nEnabled(): boolean {
  if (pilotOverride !== null) return pilotOverride;
  if ((globalThis as { __BP_I18N_PILOT__?: unknown }).__BP_I18N_PILOT__ === true) return true;
  const storage = webStorage();
  return storage ? readWeb(storage, PILOT_STORAGE_KEY) === "1" : false;
}

export function getActiveLocales(): readonly SupportedLocale[] {
  if (!isPilotI18nEnabled()) return ACTIVE_LOCALES;
  return [...ACTIVE_LOCALES, ...PILOT_LOCALES];
}

export function isChineseLocale(locale: string | null | undefined): boolean {
  const normalized = normalizeHostLocale(locale);
  return normalized === "zh" || normalized === "zh-TW";
}

/**
 * Resolves Better Paseo's language for a host setting and device locales.
 * Step 1: resolve Paseo's own locale across all 9 Paseo locales.
 * Step 2: select from Better Paseo's enabled locales, else English.
 */
export function pickHostLanguage(
  setting: unknown,
  locales: readonly string[] | string | null | undefined,
  activeLocales: readonly SupportedLocale[] = getActiveLocales(),
): HostLanguage {
  const hostLocale = resolvePaseoHostLocale(setting, locales);
  return selectActiveLocale(hostLocale, activeLocales);
}

// --- Paseo SDK i18n bridge ------------------------------------------------

let sdkI18n: Pick<PluginI18n, "locale"> | null = null;
let sdkReportedLocale: SupportedLocale | null = null;

/** Wires the Paseo v0.20.0+ plugin SDK i18n handle from `contribute(client)`. */
export function setHostI18n(i18n: Pick<PluginI18n, "locale"> | null): void {
  const previous = sdkLocaleNow();
  sdkI18n = i18n;
  sdkReportedLocale = i18n ? normalizeHostLocale(i18n.locale) : null;
  if (sdkLocaleNow() !== previous) notify();
}

/**
 * Called from a React component mounted inside Paseo's plugin context when
 * `useTranslation` observes a `languageChanged` event (including same-window
 * desktop language switches that fire no DOM `storage` event).
 */
export function reportSdkLocale(rawLocale: string | null | undefined): void {
  const next = normalizeHostLocale(rawLocale);
  if (next === sdkReportedLocale) return;
  sdkReportedLocale = next;
  notify();
}

function sdkLocaleNow(): SupportedLocale | null {
  if (sdkI18n) {
    const live = normalizeHostLocale(sdkI18n.locale);
    if (live) return live;
  }
  return sdkReportedLocale;
}

// --- Device locales -------------------------------------------------------

interface ReactNativeLocaleModule {
  Platform?: { OS?: string };
  Settings?: { get?: (key: string) => unknown };
  I18nManager?: { getConstants?: () => { localeIdentifier?: string | null } };
}

declare function require(id: string): unknown;

function reactNative(): ReactNativeLocaleModule | null {
  try {
    return require("react-native") as ReactNativeLocaleModule;
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function navigatorLocales(): string[] {
  const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } }).navigator;
  const list = stringList(nav?.languages ? [...nav.languages] : []);
  return list.length > 0 ? list : stringList(nav?.language);
}

function expoLocales(): string[] {
  try {
    const module = (globalThis as {
      expo?: { modules?: { ExpoLocalization?: { getLocales?: () => Array<{ languageTag?: unknown }> } } };
    }).expo?.modules?.ExpoLocalization;
    const locales = typeof module?.getLocales === "function" ? module.getLocales() : null;
    return Array.isArray(locales) ? stringList(locales.map((locale) => locale?.languageTag)) : [];
  } catch {
    return [];
  }
}

function reactNativeLocales(rn: ReactNativeLocaleModule): string[] {
  try {
    if (rn.Platform?.OS === "ios" && typeof rn.Settings?.get === "function") {
      const languages = stringList(rn.Settings.get("AppleLanguages"));
      if (languages.length > 0) return languages;
      const locale = stringList(rn.Settings.get("AppleLocale"));
      if (locale.length > 0) return locale;
    }
    return stringList(rn.I18nManager?.getConstants?.().localeIdentifier);
  } catch {
    return [];
  }
}

function intlLocales(): string[] {
  try {
    return stringList(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return [];
  }
}

/** Test seam: where the locales and the native settings come from. */
interface Sources {
  deviceLocales?: () => string[];
  nativeRead?: NativeSettingsRead | null;
  /** Keep the last native read, as a bundle evaluated again in the same app does. */
  keepRemembered?: boolean;
  pilot?: boolean | null;
  sdkI18n?: Pick<PluginI18n, "locale"> | null;
}
let sources: Sources = {};

function readDeviceLocales(): string[] {
  if (sources.deviceLocales) return sources.deviceLocales();
  const fromNavigator = navigatorLocales();
  if (fromNavigator.length > 0) return fromNavigator;
  const fromExpo = expoLocales();
  if (fromExpo.length > 0) return fromExpo;
  const rn = reactNative();
  const fromNative = rn ? reactNativeLocales(rn) : [];
  return fromNative.length > 0 ? fromNative : intlLocales();
}

const READ_EVERY_MS = 1000;
let locales: string[] = [];
let localesAt = -Infinity;

/** The device's preferred locales, most preferred first; empty where none is exposed. */
export function deviceLocales(now: number = Date.now()): readonly string[] {
  if (now - localesAt >= READ_EVERY_MS) {
    localesAt = now;
    locales = readDeviceLocales();
  }
  return locales;
}

// --- The host setting (fallback when SDK locale is absent) ----------------

let settingRaw: string | null | undefined = undefined;
let setting: unknown = undefined;
let settingAt = -Infinity;
let nativeInflight = false;
let version = 0;
const listeners = new Set<() => void>();

function languageOf(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    const decoded = JSON.parse(raw) as unknown;
    return decoded && typeof decoded === "object" && !Array.isArray(decoded) ? (decoded as { language?: unknown }).language : undefined;
  } catch {
    return undefined;
  }
}

function settingOf(pair: SettingsPair): unknown {
  return languageOf(pair.current) ?? languageOf(pair.legacy);
}

function apply(pair: SettingsPair): boolean {
  const raw = `${pair.current}\u0000${pair.legacy}`;
  if (raw === settingRaw) return false;
  settingRaw = raw;
  const next = settingOf(pair);
  if (next === setting) return false;
  setting = next;
  return true;
}

function notify(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

const REMEMBERED = "__betterPaseoHostLanguagePair";

function rememberedPair(): SettingsPair | null {
  const pair = (globalThis as Record<string, unknown>)[REMEMBERED] as Partial<SettingsPair> | undefined;
  if (!pair || typeof pair !== "object") return null;
  const valid = (value: unknown) => value === null || typeof value === "string";
  return valid(pair.current) && valid(pair.legacy) ? { current: pair.current ?? null, legacy: pair.legacy ?? null } : null;
}

function rememberPair(pair: SettingsPair): void {
  (globalThis as Record<string, unknown>)[REMEMBERED] = { current: pair.current, legacy: pair.legacy };
}

type WebStorage = { getItem(key: string): string | null };

function webStorage(): WebStorage | null {
  try {
    const candidate = (globalThis as { localStorage?: WebStorage }).localStorage;
    return candidate && typeof candidate.getItem === "function" ? candidate : null;
  } catch {
    return null;
  }
}

function readWeb(storage: WebStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function hostLanguageSetting(now: number = Date.now()): unknown {
  if (now - settingAt < READ_EVERY_MS) return setting;
  settingAt = now;
  const storage = webStorage();
  if (storage) {
    apply({ current: readWeb(storage, APP_SETTINGS_KEY), legacy: readWeb(storage, LEGACY_SETTINGS_KEY) });
    return setting;
  }
  const read = sources.nativeRead !== undefined ? sources.nativeRead : builtinNativeRead();
  if (read && settingRaw === undefined) {
    const last = rememberedPair();
    if (last) apply(last);
  }
  if (read && !nativeInflight) {
    nativeInflight = true;
    void read()
      .then((pair) => {
        nativeInflight = false;
        if (!pair) return;
        rememberPair(pair);
        if (apply(pair)) notify();
      })
      .catch(() => {
        nativeInflight = false;
      });
  }
  return setting;
}

/** Paseo's own resolved locale across all 9 Paseo locales. */
export function hostResolvedLocale(): SupportedLocale {
  const fromSdk = sdkLocaleNow();
  if (fromSdk) return fromSdk;
  return resolvePaseoHostLocale(hostLanguageSetting(), deviceLocales());
}

/** Better Paseo's host-derived UI language (filtered by active locales). */
export function hostLanguage(): HostLanguage {
  return selectActiveLocale(hostResolvedLocale(), getActiveLocales());
}

let detachStorage: (() => void) | null = null;

function onStorage(event: { key?: string | null }): void {
  if (event.key !== null && event.key !== undefined && event.key !== APP_SETTINGS_KEY && event.key !== LEGACY_SETTINGS_KEY) return;
  settingAt = -Infinity;
  hostLanguageSetting();
  notify();
}

export function subscribeHostLanguage(listener: () => void): () => void {
  listeners.add(listener);
  const target = globalThis as {
    addEventListener?: (type: string, listener: (event: { key?: string | null }) => void) => void;
    removeEventListener?: (type: string, listener: (event: { key?: string | null }) => void) => void;
  };
  if (!detachStorage && webStorage() && typeof target.addEventListener === "function") {
    target.addEventListener("storage", onStorage);
    detachStorage = () => target.removeEventListener?.("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && detachStorage) {
      detachStorage();
      detachStorage = null;
    }
  };
}

const readVersion = () => version;

export function useHostLanguageVersion(): number {
  return useSyncExternalStore(subscribeHostLanguage, readVersion, readVersion);
}

/** Tests only: forget every cached look and replace the sources (none = the real ones). */
export function resetHostLanguageForTests(next: Sources = {}): void {
  sources = next;
  pilotOverride = next.pilot ?? null;
  sdkI18n = next.sdkI18n ?? null;
  sdkReportedLocale = sdkI18n ? normalizeHostLocale(sdkI18n.locale) : null;
  locales = [];
  localesAt = -Infinity;
  settingRaw = undefined;
  setting = undefined;
  settingAt = -Infinity;
  nativeInflight = false;
  listeners.clear();
  if (!next.keepRemembered) delete (globalThis as Record<string, unknown>)[REMEMBERED];
  detachStorage?.();
  detachStorage = null;
}

export { DEFAULT_LOCALE };
