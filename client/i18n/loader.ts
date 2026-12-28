/**
 * Central i18n runtime state:
 * - Tracks `requestedLocale` vs `resolvedLocale` and a monotonic `revision`
 *   snapshot so non-React registrants (settings screen title, Tasks sidebar
 *   title, permission button WeakMap caches) refresh when a remote locale pack
 *   finishes loading even if `requestedLocale` did not change.
 * - Built-in `en` and `zh` resolve synchronously with zero RPC.
 * - Additional locales (such as the `ja` pilot) load via `localePackSource`
 *   (source JSON in directory installs, canonical SHA-256 verified JSON RPC
 *   in managed installs).
 * - Manual language switches to a remote locale hold `pendingLocale` without
 *   calling `updateEnhancerPreferences` until the pack loads and validates,
 *   preventing failed switches from mutating host-shared preferences.
 */
import { useSyncExternalStore } from "react";
import {
  DEFAULT_LOCALE,
  formatTemplate,
  isSupportedLocale,
  selectActiveLocale,
  type SettingsLanguagePreference,
  type SupportedLocale,
} from "../../shared/i18n";
import type { LocalePackMessages } from "../../shared/locale-rpc";
import { getEnhancerPreferences, subscribeEnhancerPreferences, updateEnhancerPreferences } from "../preferences";
import { getActiveLocales, hostLanguage, subscribeHostLanguage } from "./host-language";
import { localePackSource, type LocalePackSource } from "./source";

const BUILTIN_LOCALES = new Set<SupportedLocale>(["en", "zh"]);

export interface I18nSnapshot {
  readonly requestedLocale: SupportedLocale;
  readonly resolvedLocale: SupportedLocale;
  readonly revision: number;
  readonly pendingLocale: SupportedLocale | null;
  readonly pendingError: string | null;
}

let activeSource: LocalePackSource = localePackSource;
const loadedPacks = new Map<SupportedLocale, LocalePackMessages>();
let revision = 1;
let pendingLocale: SupportedLocale | null = null;
let pendingError: string | null = null;
let switchSeq = 0;
let lastPreference: SettingsLanguagePreference = getEnhancerPreferences().language;
let cachedSnapshot: I18nSnapshot | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  revision++;
  cachedSnapshot = null;
  for (const listener of [...listeners]) listener();
}

function isBuiltin(locale: SupportedLocale): boolean {
  return BUILTIN_LOCALES.has(locale);
}

function readPackSync(locale: SupportedLocale): LocalePackMessages | null {
  const existing = loadedPacks.get(locale);
  if (existing) return existing;
  const cached = activeSource.readCached(locale);
  if (cached) {
    loadedPacks.set(locale, cached);
    return cached;
  }
  return null;
}

/** Resolves the target locale requested by preferences + host language. */
export function resolveRequestedLocale(
  preference: SettingsLanguagePreference = getEnhancerPreferences().language,
): SupportedLocale {
  if (preference === "system") return hostLanguage();
  if (!isSupportedLocale(preference)) return DEFAULT_LOCALE;
  return selectActiveLocale(preference, getActiveLocales());
}

/** Resolves the currently renderable locale (falls back to `en` while a remote pack is loading). */
export function resolveEffectiveLocale(
  preference: SettingsLanguagePreference = getEnhancerPreferences().language,
): SupportedLocale {
  const requested = resolveRequestedLocale(preference);
  if (isBuiltin(requested)) return requested;
  return readPackSync(requested) ? requested : DEFAULT_LOCALE;
}

export function getI18nSnapshot(): I18nSnapshot {
  const requestedLocale = resolveRequestedLocale();
  const resolvedLocale = resolveEffectiveLocale();
  if (
    cachedSnapshot &&
    cachedSnapshot.requestedLocale === requestedLocale &&
    cachedSnapshot.resolvedLocale === resolvedLocale &&
    cachedSnapshot.revision === revision &&
    cachedSnapshot.pendingLocale === pendingLocale &&
    cachedSnapshot.pendingError === pendingError
  ) {
    return cachedSnapshot;
  }
  cachedSnapshot = {
    requestedLocale,
    resolvedLocale,
    revision,
    pendingLocale,
    pendingError,
  };
  return cachedSnapshot;
}

/** Triggers a background load if the currently requested locale needs a remote pack. */
export function ensureRequestedLocaleLoaded(): void {
  const requested = resolveRequestedLocale();
  if (isBuiltin(requested)) return;
  if (readPackSync(requested)) return;
  if (!activeSource.hasPack(requested)) return;
  const seq = switchSeq;
  void activeSource
    .fetchPack(requested)
    .then((messages) => {
      loadedPacks.set(requested, messages);
      if (seq === switchSeq && resolveRequestedLocale() === requested) {
        pendingError = null;
        notify();
      }
    })
    .catch((error: unknown) => {
      if (seq === switchSeq && resolveRequestedLocale() === requested) {
        pendingError = error instanceof Error ? error.message : String(error);
        notify();
      }
    });
}

/**
 * Manual language change from the settings picker:
 * - Built-in locales (`system` resolving to `en`/`zh`, `en`, `zh`) commit immediately.
 * - Remote locales hold `pendingLocale` and only commit `updateEnhancerPreferences`
 *   after the JSON pack downloads and passes canonical SHA-256 verification.
 * - On failure, keeps the previous active language and host preference intact.
 */
export async function requestLanguageSwitch(nextPreference: SettingsLanguagePreference): Promise<boolean> {
  const seq = ++switchSeq;
  const target = resolveRequestedLocale(nextPreference);
  if (isBuiltin(target) || readPackSync(target)) {
    pendingLocale = null;
    pendingError = null;
    lastPreference = nextPreference;
    updateEnhancerPreferences({ language: nextPreference });
    notify();
    return true;
  }

  pendingLocale = target;
  pendingError = null;
  notify();

  try {
    const messages = await activeSource.fetchPack(target);
    loadedPacks.set(target, messages);
    if (seq !== switchSeq) return false;
    pendingLocale = null;
    pendingError = null;
    lastPreference = nextPreference;
    updateEnhancerPreferences({ language: nextPreference });
    notify();
    return true;
  } catch (error) {
    if (seq !== switchSeq) return false;
    pendingLocale = null;
    pendingError = error instanceof Error ? error.message : String(error);
    notify();
    return false;
  }
}

export function clearLanguageSwitchError(): void {
  if (pendingError === null) return;
  pendingError = null;
  notify();
}

export function getLoadedLocalePack(locale: SupportedLocale): LocalePackMessages | null {
  if (isBuiltin(locale)) return null;
  return readPackSync(locale);
}

/** Looks up a dotted path inside a loaded remote JSON pack, formatting `{{param}}` placeholders. */
export function getRemoteLocaleMessage(
  locale: SupportedLocale,
  path: string,
  params?: Readonly<Record<string, string | number>>,
): string | null {
  if (isBuiltin(locale)) return null;
  const pack = readPackSync(locale);
  if (!pack) return null;
  let cursor: unknown = pack;
  for (const segment of path.split(".")) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) return null;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return typeof cursor === "string" ? formatTemplate(cursor, params) : null;
}

export function setLocaleRpcClient(rpc: ((contract: unknown, input: unknown) => Promise<unknown>) | null): void {
  activeSource.setClient(rpc);
  if (rpc) ensureRequestedLocaleLoaded();
}

let detachExternal: (() => void) | null = null;

function ensureSubscriptions(): void {
  if (detachExternal) return;
  const unsubPrefs = subscribeEnhancerPreferences(() => {
    const nextPref = getEnhancerPreferences().language;
    if (nextPref !== lastPreference) {
      lastPreference = nextPref;
      // Remote host preference change invalidates any stale local pending switch.
      if (pendingLocale !== null) {
        switchSeq++;
        pendingLocale = null;
        pendingError = null;
      }
      notify();
      ensureRequestedLocaleLoaded();
    }
  });
  const unsubHost = subscribeHostLanguage(() => {
    notify();
    ensureRequestedLocaleLoaded();
  });
  detachExternal = () => {
    unsubPrefs();
    unsubHost();
  };
}

export function subscribeI18n(listener: () => void): () => void {
  ensureSubscriptions();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && detachExternal) {
      detachExternal();
      detachExternal = null;
    }
  };
}

export function useI18nSnapshot(): I18nSnapshot {
  return useSyncExternalStore(subscribeI18n, getI18nSnapshot, getI18nSnapshot);
}

/** Tests only: swap the locale source and reset runtime state. */
export function resetI18nLoaderForTests(source: LocalePackSource = localePackSource): void {
  activeSource = source;
  loadedPacks.clear();
  revision = 1;
  pendingLocale = null;
  pendingError = null;
  switchSeq = 0;
  lastPreference = getEnhancerPreferences().language;
  cachedSnapshot = null;
  listeners.clear();
  detachExternal?.();
  detachExternal = null;
}
