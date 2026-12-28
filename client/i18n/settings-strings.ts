/**
 * The settings page's language: the preference, Paseo's language, and the
 * page's title. The page's own text, in English and Chinese, is in
 * `settings-page-strings.ts`, which only the Tasks chunk's settings page
 * reads, so the bundle the app loads on every connect leaves it out.
 *
 * Additional locales (e.g. `ja` pilot) load as pure JSON packs via `loader.ts`
 * and override strings when loaded while keeping `en`/`zh` built-in.
 */
import {
  normalizeHostLocale,
  type SettingsLanguagePreference,
  type SupportedLocale,
} from "../../shared/i18n";
import { deviceLocales, hostLanguage } from "./host-language";
import { getRemoteLocaleMessage, resolveEffectiveLocale } from "./loader";

export type { SettingsLanguagePreference, SupportedLocale };
export type SettingsLanguage = "en" | "zh";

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
  return normalizeHostLocale(locale) === "zh" ? "zh" : "en";
}

/**
 * Built-in catalog language (`en` or `zh`) for modules whose static strings
 * are authored in English and Chinese.
 */
export function resolveLanguage(preference: SettingsLanguagePreference, locale?: string | null): SettingsLanguage {
  if (preference === "en" || preference === "zh") return preference;
  if (preference !== "system") return resolveEffectiveLocale(preference) === "zh" ? "zh" : "en";
  if (locale === undefined) return hostLanguage() === "zh" ? "zh" : "en";
  return normalizeHostLocale(locale) === "zh" ? "zh" : "en";
}

/** The settings screen's title, which the host lists before the page itself loads. */
export const SETTINGS_SCREEN_TITLES: Readonly<Record<SettingsLanguage, string>> = { en: "Settings", zh: "设置" };

export function settingsScreenTitle(locale: SupportedLocale): string {
  const remote = getRemoteLocaleMessage(locale, "core.settingsScreenTitle");
  if (remote) return remote;
  return locale === "zh" ? SETTINGS_SCREEN_TITLES.zh : SETTINGS_SCREEN_TITLES.en;
}

export const SYSTEM_APP_NAMES = { en: "System app", zh: "系统应用" };
