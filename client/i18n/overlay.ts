/**
 * Lightweight, revision-memoized JSON overlay helpers for non-builtin locales
 * (`ja`, `ko`, and future remote JSON packs). Built-in `en` and `zh` bypass
 * the overlay completely with zero runtime overhead.
 */
import {
  SUPPORTED_LOCALES,
  formatTemplate,
  plural,
  type PluralForms,
  type SupportedLocale,
} from "../../shared/i18n";
import type { LocalePackMessages, LocalePackValue, LocaleTipItem } from "../../shared/locale-rpc";
import { getI18nSnapshot, getLoadedLocalePack } from "./loader";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTipArray(value: unknown): value is readonly LocaleTipItem[] {
  return Array.isArray(value) && value.every((item) => isPlainObject(item) && typeof item.label === "string" && typeof item.text === "string");
}

/** Looks up a dotted path inside a loaded remote locale pack. */
export function lookupRemoteValue(locale: SupportedLocale, path: string): LocalePackValue | undefined {
  const pack = getLoadedLocalePack(locale);
  if (!pack) return undefined;
  let cursor: LocalePackValue | undefined = pack;
  for (const segment of path.split(".")) {
    if (!isPlainObject(cursor)) return undefined;
    cursor = (cursor as LocalePackMessages)[segment];
  }
  return cursor;
}

/** Looks up a string at `path` in a loaded remote pack, formatting `{{param}}` placeholders. */
export function remoteText(
  locale: SupportedLocale,
  path: string,
  fallback: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  const raw = lookupRemoteValue(locale, path);
  if (typeof raw !== "string") return fallback;
  return params ? formatTemplate(raw, params) : raw;
}

/** Looks up a plural forms object at `path` in a loaded remote pack and selects the locale form. */
export function remotePlural(
  locale: SupportedLocale,
  path: string,
  count: number,
  fallback: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  const raw = lookupRemoteValue(locale, path);
  if (typeof raw === "string") return formatTemplate(raw, { count, ...params });
  if (isPlainObject(raw) && typeof raw.other === "string") {
    return plural(locale, count, raw as PluralForms, params);
  }
  return fallback;
}

/**
 * Recursively overlays static strings, tip arrays, and nested plain objects
 * from a loaded remote pack domain onto an English fallback base object.
 * Function properties in `base` are preserved as-is unless replaced by the
 * caller's typed wrapper.
 */
function mergeValues<T>(base: T, overlay: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(overlay)) return base;
  const result: Record<string, unknown> = { ...base };
  for (const [key, baseValue] of Object.entries(base)) {
    const next = overlay[key];
    if (next === undefined) continue;
    if (typeof baseValue === "string" && typeof next === "string") {
      result[key] = next;
    } else if (isTipArray(baseValue) && isTipArray(next)) {
      result[key] = next;
    } else if (isPlainObject(baseValue) && isPlainObject(next)) {
      result[key] = mergeValues(baseValue, next);
    }
  }
  return result as T;
}

const domainCache = new WeakMap<object, Map<string, { revision: number; value: unknown }>>();

/**
 * Returns a revision-memoized overlaid dictionary for `locale` and `domain`.
 * `buildFunctions` (optional) binds dynamic template/plural functions on top
 * of the merged static fields.
 */
export function resolveLocaleDomain<T extends object>(
  locale: SupportedLocale,
  domain: string,
  enBase: T,
  zhBase: T,
  buildFunctions?: (locale: SupportedLocale, merged: T, rawDomain: LocalePackMessages) => Partial<T>,
): T {
  if (locale === "en") return enBase;
  if (locale === "zh") return zhBase;
  const pack = getLoadedLocalePack(locale);
  const rawDomain = pack?.[domain];
  if (!isPlainObject(rawDomain)) return enBase;
  const domainMessages = rawDomain as LocalePackMessages;

  const revision = getI18nSnapshot().revision;
  let byLocale = domainCache.get(enBase);
  if (!byLocale) {
    byLocale = new Map();
    domainCache.set(enBase, byLocale);
  }
  const cacheKey = `${locale}:${domain}`;
  const cached = byLocale.get(cacheKey);
  if (cached && cached.revision === revision) return cached.value as T;

  const merged = mergeValues(enBase, domainMessages);
  const finalValue = buildFunctions ? ({ ...merged, ...buildFunctions(locale, merged, domainMessages) } as T) : merged;
  byLocale.set(cacheKey, { revision, value: finalValue });
  return finalValue;
}

/**
 * Builds a `Record<SupportedLocale, T>` with direct `en`/`zh` properties and
 * revision-memoized getters for remote JSON locales (`ja`, `ko`, ...).
 */
export function createLocaleRecord<T extends object>(
  domain: string,
  en: T,
  zh: T,
  buildFunctions?: (locale: SupportedLocale, merged: T, rawDomain: LocalePackMessages) => Partial<T>,
): Readonly<Record<SupportedLocale, T>> {
  const record: Record<string, T> = { en, zh };
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === "en" || locale === "zh") continue;
    Object.defineProperty(record, locale, {
      enumerable: true,
      get: () => resolveLocaleDomain(locale, domain, en, zh, buildFunctions),
    });
  }
  return record as Readonly<Record<SupportedLocale, T>>;
}
