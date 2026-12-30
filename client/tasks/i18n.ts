import { useEnhancerPreferences } from "../preferences";
import { deviceLocales, hostLanguageSetting, pickHostLanguage, resetHostLanguageForTests, useHostLanguageVersion } from "../i18n/host-language";
import { getI18nSnapshot, subscribeI18n, useI18nSnapshot } from "../i18n/loader";
import type { SupportedLocale } from "../../shared/i18n";

/**
 * The Tasks board's active UI locale (`en`, `zh`, `ja`, `ko`, ...), backed by
 * the unified i18n snapshot (`client/i18n/loader.ts`) and Paseo's host language.
 */
export type TasksLanguage = SupportedLocale;

/** The host's language as the board draws it. Pure over its inputs, for tests. */
export function hostLanguage(
  setting: unknown = hostLanguageSetting(),
  locale: readonly string[] | string | null = deviceLocales(),
): TasksLanguage {
  return pickHostLanguage(setting, locale);
}

let current: TasksLanguage | null = null;
let currentRevision = 0;
const changeListeners = new Set<() => void>();

/** Monotonic snapshot revision for non-React registrants and memo caches. */
export function tasksI18nRevision(): number {
  return getI18nSnapshot().revision;
}

/**
 * The active UI locale now, outside React (registration titles). A change
 * noticed here is announced to `onTasksLanguageChange` on the next microtask,
 * never during a render.
 */
export function resolveTasksLanguage(): TasksLanguage {
  const snapshot = getI18nSnapshot();
  const next: TasksLanguage = snapshot.resolvedLocale;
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
