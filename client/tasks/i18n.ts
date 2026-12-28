import { getEnhancerPreferences, useEnhancerPreferences } from "../preferences";
import { type SettingsLanguage } from "../i18n/settings-strings";
import { deviceLocales, hostLanguageSetting, pickHostLanguage, resetHostLanguageForTests, useHostLanguageVersion } from "../i18n/host-language";
import { getI18nSnapshot, subscribeI18n, useI18nSnapshot, type I18nSnapshot } from "../i18n/loader";
import type { SupportedLocale } from "../../shared/i18n";

/**
 * The Tasks board's built-in catalog language (`en` or `zh`), backed by the
 * unified i18n snapshot (`client/i18n/loader.ts`) and Paseo's host language.
 */
export type TasksLanguage = SettingsLanguage;

/** The host's language as the board draws it. Pure over its inputs, for tests. */
export function hostLanguage(
  setting: unknown = hostLanguageSetting(),
  locale: readonly string[] | string | null = deviceLocales(),
): TasksLanguage {
  return pickHostLanguage(setting, locale) === "zh" ? "zh" : "en";
}

let current: TasksLanguage | null = null;
let currentRevision = 0;
const changeListeners = new Set<() => void>();

/** Full effective UI locale (e.g. `en`, `zh`, `ja`). */
export function resolveTasksLocale(): SupportedLocale {
  return getI18nSnapshot().resolvedLocale;
}

/** Monotonic snapshot revision for non-React registrants and memo caches. */
export function tasksI18nRevision(): number {
  return getI18nSnapshot().revision;
}

/**
 * The built-in language now, outside React (registration titles). A change
 * noticed here is announced to `onTasksLanguageChange` on the next microtask,
 * never during a render.
 */
export function resolveTasksLanguage(): TasksLanguage {
  const preference = getEnhancerPreferences().language;
  const snapshot = getI18nSnapshot();
  const next: TasksLanguage = preference === "en" || preference === "zh"
    ? preference
    : snapshot.resolvedLocale === "zh"
      ? "zh"
      : "en";
  if ((current !== null && next !== current) || (currentRevision !== 0 && snapshot.revision !== currentRevision)) {
    void Promise.resolve().then(() => {
      for (const listener of [...changeListeners]) listener();
    });
  }
  current = next;
  currentRevision = snapshot.revision;
  return next;
}

/** Called after the language or active locale snapshot changed. */
export function onTasksLanguageChange(listener: () => void): () => void {
  changeListeners.add(listener);
  const unsub = subscribeI18n(listener);
  return () => {
    changeListeners.delete(listener);
    unsub();
  };
}

export function useTasksI18nSnapshot(): I18nSnapshot {
  useEnhancerPreferences();
  useHostLanguageVersion();
  return useI18nSnapshot();
}

export function useTasksLanguage(): TasksLanguage {
  useEnhancerPreferences();
  useHostLanguageVersion();
  useI18nSnapshot();
  return resolveTasksLanguage();
}

/** Tests only. */
export function resetTasksLanguage(): void {
  current = null;
  currentRevision = 0;
  changeListeners.clear();
  resetHostLanguageForTests();
}
