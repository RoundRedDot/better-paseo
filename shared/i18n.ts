/**
 * Shared locale definitions, Paseo-aligned locale resolution, template
 * interpolation, pluralization, and canonical JSON SHA-256 hashing.
 *
 * Keep comments and regexes strictly ASCII for Hermes bundle compilation.
 */

export const SUPPORTED_LOCALES = ["en", "zh", "zh-TW", "ja", "ko", "es", "fr", "pt-BR", "ru", "ar"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type SettingsLanguagePreference = "system" | SupportedLocale;

/** Locales formally enabled in the current release. */
export const ACTIVE_LOCALES: readonly SupportedLocale[] = ["en", "zh", "zh-TW", "ja", "ko"];

/** Internal pilot locales wired through the JSON RPC loader. */
export const PILOT_LOCALES: readonly SupportedLocale[] = [];

export const DEFAULT_LOCALE: SupportedLocale = "en";

const SUPPORTED_SET: ReadonlySet<string> = new Set(SUPPORTED_LOCALES);

/** BCP 47 tags for Intl formatting APIs. */
export const BCP47_LOCALE: Readonly<Record<SupportedLocale, string>> = {
  en: "en-US",
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja-JP",
  ko: "ko-KR",
  es: "es-ES",
  fr: "fr-FR",
  "pt-BR": "pt-BR",
  ru: "ru-RU",
  ar: "ar-SA",
};

/** English language names for LLM prompts (manual title generation). */
export const LOCALE_PROMPT_NAMES: Readonly<Record<SupportedLocale, string>> = {
  en: "English",
  zh: "Simplified Chinese",
  "zh-TW": "Traditional Chinese",
  ja: "Japanese",
  ko: "Korean",
  es: "Spanish",
  fr: "French",
  "pt-BR": "Brazilian Portuguese",
  ru: "Russian",
  ar: "Arabic",
};

/** Mapping from UI locale to timeline translation target language code. */
export const LOCALE_TO_TRANSLATION_TARGET: Readonly<Record<SupportedLocale, string>> = {
  en: "en",
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja",
  ko: "ko",
  es: "es",
  fr: "fr",
  "pt-BR": "pt",
  ru: "ru",
  ar: "ar",
};

/** Native display name for each supported locale. */
export const LOCALE_NATIVE_NAMES: Readonly<Record<SupportedLocale, string>> = {
  en: "English",
  zh: "\u7b80\u4f53\u4e2d\u6587",
  "zh-TW": "\u7e41\u9ad4\u4e2d\u6587",
  ja: "\u65e5\u672c\u8a9e",
  ko: "\ud55c\uad6d\uc5b4",
  es: "Espa\u00f1ol",
  fr: "Fran\u00e7ais",
  "pt-BR": "Portugu\u00eas brasileiro",
  ru: "\u0420\u0443\u0441\u0441\u043a\u0438\u0439",
  ar: "\u0627\u0644\u0639\u0631\u0628\u064a\u0629",
};

/** Localized display names for the language picker ("Native - Active"). */
export const LOCALE_NAMES_BY_LOCALE: Readonly<Record<SupportedLocale, Readonly<Record<SupportedLocale, string>>>> = {
  en: {
    en: "English",
    zh: "Simplified Chinese",
    "zh-TW": "Traditional Chinese",
    ja: "Japanese",
    ko: "Korean",
    es: "Spanish",
    fr: "French",
    "pt-BR": "Brazilian Portuguese",
    ru: "Russian",
    ar: "Arabic",
  },
  zh: {
    en: "\u82f1\u8bed",
    zh: "\u7b80\u4f53\u4e2d\u6587",
    "zh-TW": "\u7e41\u4f53\u4e2d\u6587",
    ja: "\u65e5\u8bed",
    ko: "\u97e9\u8bed",
    es: "\u897f\u73ed\u7259\u8bed",
    fr: "\u6cd5\u8bed",
    "pt-BR": "\u5df4\u897f\u8461\u8404\u7259\u8bed",
    ru: "\u4fc4\u8bed",
    ar: "\u963f\u62c9\u4f2f\u8bed",
  },
  "zh-TW": {
    en: "\u82f1\u8a9e",
    zh: "\u7c21\u9ad4\u4e2d\u6587",
    "zh-TW": "\u7e41\u9ad4\u4e2d\u6587",
    ja: "\u65e5\u8a9e",
    ko: "\u97d3\u8a9e",
    es: "\u897f\u73ed\u7259\u8a9e",
    fr: "\u6cd5\u8a9e",
    "pt-BR": "\u5df4\u897f\u8461\u8404\u7259\u8a9e",
    ru: "\u4fc4\u8a9e",
    ar: "\u963f\u62c9\u4f2f\u8a9e",
  },
  ja: {
    en: "\u82f1\u8a9e",
    zh: "\u7c21\u4f53\u5b57\u4e2d\u56fd\u8a9e",
    "zh-TW": "\u7e41\u4f53\u5b57\u4e2d\u56fd\u8a9e",
    ja: "\u65e5\u672c\u8a9e",
    ko: "\u97d3\u56fd\u8a9e",
    es: "\u30b9\u30da\u30a4\u30f3\u8a9e",
    fr: "\u30d5\u30e9\u30f3\u30b9\u8a9e",
    "pt-BR": "\u30d6\u30e9\u30b8\u30eb\u30dd\u30eb\u30c8\u30ac\u30eb\u8a9e",
    ru: "\u30ed\u30b7\u30a2\u8a9e",
    ar: "\u30a2\u30e9\u30d3\u30a2\u8a9e",
  },
  ko: {
    en: "\uc601\uc5b4",
    zh: "\uc911\uad6d\uc5b4 \uac04\uccb4",
    "zh-TW": "\uc911\uad6d\uc5b4 \ubc88\uccb4",
    ja: "\uc77c\ubcf8\uc5b4",
    ko: "\ud55c\uad6d\uc5b4",
    es: "\uc2a4\ud398\uc778\uc5b4",
    fr: "\ud504\ub791\uc2a4\uc5b4",
    "pt-BR": "\ube0c\ub77c\uc9c8 \ud3ec\ub974\ud22c\uac08\uc5b4",
    ru: "\ub7ec\uc2dc\uc544\uc5b4",
    ar: "\uc544\ub78d\uc5b4",
  },
  es: {
    en: "ingl\u00e9s",
    zh: "chino simplificado",
    "zh-TW": "chino tradicional",
    ja: "japon\u00e9s",
    ko: "coreano",
    es: "espa\u00f1ol",
    fr: "franc\u00e9s",
    "pt-BR": "portugu\u00e9s brasile\u00f1o",
    ru: "ruso",
    ar: "\u00e1rabe",
  },
  fr: {
    en: "anglais",
    zh: "chinois simplifi\u00e9",
    "zh-TW": "chinois traditionnel",
    ja: "japonais",
    ko: "cor\u00e9en",
    es: "espagnol",
    fr: "Fran\u00e7ais",
    "pt-BR": "portugais br\u00e9silien",
    ru: "russe",
    ar: "arabe",
  },
  "pt-BR": {
    en: "ingl\u00eas",
    zh: "chin\u00eas simplificado",
    "zh-TW": "chin\u00eas tradicional",
    ja: "japon\u00eas",
    ko: "coreano",
    es: "espanhol",
    fr: "franc\u00eas",
    "pt-BR": "Portugu\u00eas brasileiro",
    ru: "russo",
    ar: "\u00e1rabe",
  },
  ru: {
    en: "\u0430\u043d\u0433\u043b\u0438\u0439\u0441\u043a\u0438\u0439",
    zh: "\u0443\u043f\u0440\u043e\u0449\u0435\u043d\u043d\u044b\u0439 \u043a\u0438\u0442\u0430\u0439\u0441\u043a\u0438\u0439",
    "zh-TW": "\u0442\u0440\u0430\u0434\u0438\u0446\u0438\u043e\u043d\u043d\u044b\u0439 \u043a\u0438\u0442\u0430\u0439\u0441\u043a\u0438\u0439",
    ja: "\u044f\u043f\u043e\u043d\u0441\u043a\u0438\u0439",
    ko: "\u043a\u043e\u0440\u0435\u0439\u0441\u043a\u0438\u0439",
    es: "\u0438\u0441\u043f\u0430\u043d\u0441\u043a\u0438\u0439",
    fr: "\u0444\u0440\u0430\u043d\u0446\u0443\u0437\u0441\u043a\u0438\u0439",
    "pt-BR": "\u0431\u0440\u0430\u0437\u0438\u043b\u044c\u0441\u043a\u0438\u0439 \u043f\u043e\u0440\u0442\u0443\u0433\u0430\u043b\u044c\u0441\u043a\u0438\u0439",
    ru: "\u0420\u0443\u0441\u0441\u043a\u0438\u0439",
    ar: "\u0430\u0440\u0430\u0431\u0441\u043a\u0438\u0439",
  },
  ar: {
    en: "\u0627\u0644\u0625\u0646\u062c\u0644\u064a\u0632\u064a\u0629",
    zh: "\u0627\u0644\u0635\u064a\u0646\u064a\u0629 \u0627\u0644\u0645\u0628\u0633\u0637\u0629",
    "zh-TW": "\u0627\u0644\u0635\u064a\u0646\u064a\u0629 \u0627\u0644\u062a\u0642\u0644\u064a\u062f\u064a\u0629",
    ja: "\u0627\u0644\u064a\u0627\u0628\u0627\u0646\u064a\u0629",
    ko: "\u0627\u0644\u0643\u0648\u0631\u064a\u0629",
    es: "\u0627\u0644\u0625\u0633\u0628\u0627\u0646\u064a\u0629",
    fr: "\u0627\u0644\u0641\u0631\u0646\u0633\u064a\u0629",
    "pt-BR": "\u0627\u0644\u0628\u0631\u062a\u063a\u0627\u0644\u064a\u0629 \u0627\u0644\u0628\u0631\u0627\u0632\u064a\u0644\u064a\u0629",
    ru: "\u0627\u0644\u0631\u0648\u0633\u064a\u0629",
    ar: "\u0627\u0644\u0639\u0631\u0628\u064a\u0629",
  },
};

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === "string" && SUPPORTED_SET.has(value);
}

/**
 * Formats a language option label as "Native - Active" (like Paseo's picker),
 * collapsing to the native name when both match.
 */
export function formatLanguageOptionLabel(locale: SupportedLocale, activeLocale: SupportedLocale): string {
  const nativeName = LOCALE_NATIVE_NAMES[locale];
  const localizedName = LOCALE_NAMES_BY_LOCALE[activeLocale]?.[locale] ?? LOCALE_NAMES_BY_LOCALE.en[locale];
  if (nativeName.toLowerCase() === localizedName.toLowerCase()) return nativeName;
  return `${nativeName} - ${localizedName}`;
}

/** Release notes are authored in Chinese and English only; other locales fall back to English. */
export function resolveReleaseContentLanguage(locale: SupportedLocale): "en" | "zh" {
  return locale === "zh" || locale === "zh-TW" ? "zh" : "en";
}

const REGIONAL_HOST_LOCALES: Readonly<Record<string, SupportedLocale>> = {
  ar: "ar",
  en: "en",
  es: "es",
  fr: "fr",
  ja: "ja",
  ko: "ko",
  ru: "ru",
};

/**
 * Normalizes a Paseo locale tag (e.g. "zh-CN", "pt-BR", "ja", "zh-Hans-CN") to
 * Better Paseo's SupportedLocale, matching Paseo's `resolveSupportedLocale`
 * rules. Unsupported regional variants like "zh-TW" or "pt-PT" return null so
 * callers can continue walking a device locale preference list.
 */
export function normalizeHostLocale(raw: unknown): SupportedLocale | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.toLowerCase().replace(/_/g, "-");
  const base = normalized.split("-", 1)[0] ?? "";
  const regional = REGIONAL_HOST_LOCALES[base];
  if (regional) return regional;
  if (normalized === "pt" || normalized === "pt-br") return "pt-BR";
  if (normalized === "zh-tw" || normalized === "zh-hk" || normalized === "zh-mo" || normalized.startsWith("zh-hant")) return "zh-TW";
  if (normalized === "zh" || normalized === "zh-cn" || normalized.startsWith("zh-hans")) return "zh";
  return null;
}

/** Locales Paseo's own `resolveSupportedLocale` currently resolves when following the device language. */
const PASEO_HOST_LOCALE_SET: ReadonlySet<SupportedLocale> = new Set([
  "en",
  "zh",
  "ja",
  "ko",
  "es",
  "fr",
  "pt-BR",
  "ru",
  "ar",
]);

/**
 * Resolves Paseo's own active locale from a host setting and ordered device
 * locales, following Paseo's `packages/app/src/i18n/locales.ts`.
 * When `setting` is `"system"`, only locales Paseo itself supports are matched
 * from device locales so the fallback path stays aligned with the Paseo SDK.
 */
export function resolvePaseoHostLocale(
  setting: unknown,
  locales: readonly string[] | string | null | undefined,
): SupportedLocale {
  if (setting !== undefined && setting !== null && setting !== "system") {
    return normalizeHostLocale(String(setting)) ?? DEFAULT_LOCALE;
  }
  const list = typeof locales === "string" ? [locales] : (locales ?? []);
  for (const locale of list) {
    const matched = normalizeHostLocale(locale);
    if (matched && PASEO_HOST_LOCALE_SET.has(matched)) return matched;
  }
  return DEFAULT_LOCALE;
}

/**
 * Step 2 of locale resolution: maps a Paseo-resolved locale to Better Paseo's
 * active locales, falling back to English if the locale is not yet enabled.
 */
export function selectActiveLocale(
  hostLocale: SupportedLocale,
  activeLocales: readonly SupportedLocale[] = ACTIVE_LOCALES,
): SupportedLocale {
  return activeLocales.includes(hostLocale) ? hostLocale : DEFAULT_LOCALE;
}

/**
 * Replaces `{{key}}` placeholders with supplied parameter values.
 * Uses the same double-brace syntax as Paseo SDK's `defineTranslations`.
 */
export function formatTemplate(
  template: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  if (!params) return template;
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (full, key: string) => {
    const value = params[key];
    return value === undefined ? full : String(value);
  });
}

/**
 * Plural categories required by CI and runtime for each supported locale.
 * Romance languages (es/fr/pt-BR) require `one` and `other`; CLDR v40+ `many`
 * is optional and falls back to `other` at runtime when omitted.
 */
export const REQUIRED_PLURAL_CATEGORIES: Readonly<Record<SupportedLocale, readonly Intl.LDMLPluralRule[]>> = {
  en: ["one", "other"],
  zh: ["other"],
  "zh-TW": ["other"],
  ja: ["other"],
  ko: ["other"],
  es: ["one", "other"],
  fr: ["one", "other"],
  "pt-BR": ["one", "other"],
  ru: ["one", "few", "many", "other"],
  ar: ["zero", "one", "two", "few", "many", "other"],
};

const pluralRuleCache = new Map<SupportedLocale, Intl.PluralRules | null>();

function fallbackPluralCategory(locale: SupportedLocale, count: number): Intl.LDMLPluralRule {
  const n = Math.abs(count);
  if (locale === "zh" || locale === "zh-TW" || locale === "ja" || locale === "ko") return "other";
  if (locale === "ru") {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    return "many";
  }
  if (locale === "ar") {
    if (n === 0) return "zero";
    if (n === 1) return "one";
    if (n === 2) return "two";
    const mod100 = n % 100;
    if (mod100 >= 3 && mod100 <= 10) return "few";
    if (mod100 >= 11 && mod100 <= 99) return "many";
    return "other";
  }
  return n === 1 ? "one" : "other";
}

export function selectPluralCategory(locale: SupportedLocale, count: number): Intl.LDMLPluralRule {
  let rules = pluralRuleCache.get(locale);
  if (rules === undefined) {
    try {
      rules = typeof Intl !== "undefined" && typeof Intl.PluralRules === "function"
        ? new Intl.PluralRules(BCP47_LOCALE[locale])
        : null;
    } catch {
      rules = null;
    }
    pluralRuleCache.set(locale, rules);
  }
  if (rules) return rules.select(count);
  return fallbackPluralCategory(locale, count);
}

export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

export function plural(
  locale: SupportedLocale,
  count: number,
  forms: PluralForms,
  params?: Readonly<Record<string, string | number>>,
): string {
  const category = selectPluralCategory(locale, count);
  const template = forms[category] ?? forms.other;
  return formatTemplate(template, { count, ...params });
}

/** Deterministic canonical JSON serialization (sorted object keys, no whitespace). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return new Uint8Array(bytes);
}

/** Synchronous pure-JS SHA-256 hex digest (works in Node, Web, and Hermes). */
export function sha256Hex(input: string): string {
  const data = utf8Bytes(input);
  const bitLen = data.length * 8;
  const paddedLen = (((data.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15]! >>> 7) | (w[i - 15]! << 25)) ^ ((w[i - 15]! >>> 18) | (w[i - 15]! << 14)) ^ (w[i - 15]! >>> 3);
      const s1 = ((w[i - 2]! >>> 17) | (w[i - 2]! << 15)) ^ ((w[i - 2]! >>> 19) | (w[i - 2]! << 13)) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((word) => word.toString(16).padStart(8, "0")).join("");
}

/** Computes the canonical SHA-256 content hash for a locale message payload. */
export function hashLocaleMessages(messages: unknown): string {
  return sha256Hex(canonicalJson(messages));
}
