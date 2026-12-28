/**
 * The settings page's language: the preference, Paseo's language, and the
 * page's title. Built-in `en` and `zh` stay in TS modules; additional active
 * locales (`ja`, `ko`, ...) load as pure JSON packs via `loader.ts`.
 */
import {
  normalizeHostLocale,
  selectActiveLocale,
  type SettingsLanguagePreference,
  type SupportedLocale,
} from "../../shared/i18n";
import { deviceLocales, getActiveLocales } from "./host-language";
import { getRemoteLocaleMessage, resolveEffectiveLocale } from "./loader";

export type { SettingsLanguagePreference, SupportedLocale };
export type SettingsLanguage = SupportedLocale;

/** The device locale, e.g. `zh-CN`, or null where the runtime exposes none. */
export function systemLanguage(): string | null {
  return deviceLocales()[0] ?? null;
}

/**
 * The effective UI locale across all supported/enabled languages.
 * Falls back to `en` while a remote JSON locale pack is still loading.
 */
export function resolveUiLocale(preference: SettingsLanguagePreference, locale?: string | null): SupportedLocale {
  if (preference !== "system") return resolveEffectiveLocale(preference);
  if (locale === undefined) return resolveEffectiveLocale("system");
  const normalized = normalizeHostLocale(locale);
  if (!normalized) return "en";
  return selectActiveLocale(normalized, getActiveLocales());
}

/**
 * Resolves the active UI language (`en`, `zh`, `ja`, `ko`, ...).
 * When an explicit `locale` string is supplied (tests), resolves via Paseo's
 * two-step rule against active locales.
 */
export function resolveLanguage(preference: SettingsLanguagePreference, locale?: string | null): SettingsLanguage {
  return resolveUiLocale(preference, locale);
}

/** The settings screen's title, which the host lists before the page itself loads. */
export const SETTINGS_SCREEN_TITLES: Readonly<Record<"en" | "zh", string>> = { en: "Settings", zh: "设置" };

export function settingsScreenTitle(locale: SupportedLocale): string {
  if (locale === "zh") return SETTINGS_SCREEN_TITLES.zh;
  if (locale === "en") return SETTINGS_SCREEN_TITLES.en;
  return getRemoteLocaleMessage(locale, "core.settingsScreenTitle") ?? SETTINGS_SCREEN_TITLES.en;
}

export const SYSTEM_APP_NAMES: Readonly<Record<"en" | "zh", string>> = { en: "System app", zh: "系统应用" };

export function systemAppName(locale: SupportedLocale): string {
  if (locale === "zh") return SYSTEM_APP_NAMES.zh;
  if (locale === "en") return SYSTEM_APP_NAMES.en;
  return getRemoteLocaleMessage(locale, "core.systemApp") ?? SYSTEM_APP_NAMES.en;
}
