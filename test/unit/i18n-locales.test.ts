import { describe, expect, it } from "vitest";
import {
  ACTIVE_LOCALES,
  BCP47_LOCALE,
  LOCALE_NATIVE_NAMES,
  LOCALE_PROMPT_NAMES,
  LOCALE_TO_TRANSLATION_TARGET,
  REQUIRED_PLURAL_CATEGORIES,
  SUPPORTED_LOCALES,
  canonicalJson,
  formatLanguageOptionLabel,
  formatTemplate,
  hashLocaleMessages,
  normalizeHostLocale,
  plural,
  resolvePaseoHostLocale,
  resolveReleaseContentLanguage,
  selectActiveLocale,
  sha256Hex,
} from "../../shared/i18n";
import { FOLLOW_INTERFACE_LANGUAGE_CODE, resolveTranslationTarget } from "../../shared/translation-languages";
import { translationConfigSignature, timelineTranslationSettingsSchema } from "../../shared/timeline-translation";
import jaMessages from "../../client/i18n/locales/ja.json";

describe("shared/i18n locale resolution", () => {
  it("normalizes all 9 Paseo locales and skips unsupported regional variants", () => {
    expect(normalizeHostLocale("en")).toBe("en");
    expect(normalizeHostLocale("en-GB")).toBe("en");
    expect(normalizeHostLocale("zh")).toBe("zh");
    expect(normalizeHostLocale("zh-CN")).toBe("zh");
    expect(normalizeHostLocale("zh_Hans_SG")).toBe("zh");
    expect(normalizeHostLocale("ja-JP")).toBe("ja");
    expect(normalizeHostLocale("ko-KR")).toBe("ko");
    expect(normalizeHostLocale("es-MX")).toBe("es");
    expect(normalizeHostLocale("fr-CA")).toBe("fr");
    expect(normalizeHostLocale("pt")).toBe("pt-BR");
    expect(normalizeHostLocale("pt-BR")).toBe("pt-BR");
    expect(normalizeHostLocale("ru-RU")).toBe("ru");
    expect(normalizeHostLocale("ar-SA")).toBe("ar");

    // Unsupported regional variants return null so device locale lists continue walking.
    expect(normalizeHostLocale("zh-TW")).toBeNull();
    expect(normalizeHostLocale("zh-Hant-HK")).toBeNull();
    expect(normalizeHostLocale("pt-PT")).toBeNull();
    expect(normalizeHostLocale("de-DE")).toBeNull();
  });

  it("matches Paseo resolveSupportedLocale across ordered device locale lists", () => {
    expect(resolvePaseoHostLocale("system", ["zh-TW"])).toBe("en");
    expect(resolvePaseoHostLocale("system", ["zh-HK", "ja-JP"])).toBe("ja");
    expect(resolvePaseoHostLocale("system", ["zh-Hant-TW", "zh-CN"])).toBe("zh");
    expect(resolvePaseoHostLocale("system", ["pt-PT", "fr-FR"])).toBe("fr");
    expect(resolvePaseoHostLocale("system", ["pt-BR", "zh-CN"])).toBe("pt-BR");
    expect(resolvePaseoHostLocale("system", ["ja-JP", "zh-CN"])).toBe("ja");
  });

  it("applies two-step resolution so [ja-JP, zh-CN] falls back to en when ja is not active", () => {
    const hostLocale = resolvePaseoHostLocale("system", ["ja-JP", "zh-CN"]);
    expect(hostLocale).toBe("ja");
    expect(selectActiveLocale(hostLocale, ACTIVE_LOCALES)).toBe("en");
    expect(selectActiveLocale(hostLocale, ["en", "zh", "ja"])).toBe("ja");
  });
});

describe("shared/i18n formatting, pluralization, and hashing", () => {
  it("formats language labels as Native - Active and collapses identical names", () => {
    expect(formatLanguageOptionLabel("en", "en")).toBe("English");
    expect(formatLanguageOptionLabel("zh", "zh")).toBe(LOCALE_NATIVE_NAMES.zh);
    expect(formatLanguageOptionLabel("ja", "en")).toBe(`${LOCALE_NATIVE_NAMES.ja} - Japanese`);
    expect(formatLanguageOptionLabel("ja", "ja")).toBe(LOCALE_NATIVE_NAMES.ja);
  });

  it("interpolates double-brace placeholders and preserves unknown placeholders", () => {
    expect(formatTemplate("{{count}} matches for {{query}}", { count: 3, query: "i18n" })).toBe("3 matches for i18n");
    expect(formatTemplate("Keep {{missing}}", {})).toBe("Keep {{missing}}");
  });

  it("handles pluralization across locales including CLDR many fallback to other", () => {
    expect(plural("en", 1, { one: "{{count}} item", other: "{{count}} items" })).toBe("1 item");
    expect(plural("en", 2, { one: "{{count}} item", other: "{{count}} items" })).toBe("2 items");
    expect(plural("ja", 5, { other: "{{count}} \u4ef6" })).toBe("5 \u4ef6");
    // Romance languages return `many` for 1_000_000 in CLDR v40+; omitting `many` falls back to `other`.
    expect(plural("fr", 1_000_000, { one: "{{count}} element", other: "{{count}} elements" })).toBe("1000000 elements");
    expect(plural("ru", 2, { one: "1", few: "few:{{count}}", many: "many:{{count}}", other: "other" })).toBe("few:2");
    expect(plural("ru", 5, { one: "1", few: "few:{{count}}", many: "many:{{count}}", other: "other" })).toBe("many:5");
  });

  it("produces deterministic canonical JSON and SHA-256 digests", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    // Standard SHA-256 test vector for "abc".
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(hashLocaleMessages({ b: "2", a: "1" })).toBe(hashLocaleMessages({ a: "1", b: "2" }));
  });

  it("covers all 9 supported locales in metadata tables and cross-module mappings", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(BCP47_LOCALE[locale]).toBeTruthy();
      expect(LOCALE_PROMPT_NAMES[locale]).toBeTruthy();
      expect(LOCALE_NATIVE_NAMES[locale]).toBeTruthy();
      expect(REQUIRED_PLURAL_CATEGORIES[locale]).toContain("other");
      const target = resolveTranslationTarget(FOLLOW_INTERFACE_LANGUAGE_CODE, locale);
      expect(target.code).toBe(LOCALE_TO_TRANSLATION_TARGET[locale]);
      expect(resolveReleaseContentLanguage(locale)).toBe(locale === "zh" ? "zh" : "en");
    }
    // pt-BR maps to `pt` in the translation catalog.
    expect(resolveTranslationTarget(FOLLOW_INTERFACE_LANGUAGE_CODE, "pt-BR").code).toBe("pt");
    const defaults = timelineTranslationSettingsSchema.parse({});
    expect(translationConfigSignature(defaults, "ja")).not.toBe(translationConfigSignature(defaults, "en"));
  });

  it("validates the Japanese pilot JSON pack structure and placeholders", () => {
    expect(jaMessages.core.settingsScreenTitle).toBeTruthy();
    expect(jaMessages.core.languageLoading).toContain("{{language}}");
    expect(jaMessages.core.languageLoadFailed).toContain("{{language}}");
    expect(jaMessages.tasks.waitingOn.other).toContain("{{count}}");
    expect(jaMessages.tasks.more.other).toContain("{{count}}");
    expect(jaMessages.tasks.matches.other).toContain("{{count}}");
    expect(hashLocaleMessages(jaMessages)).toMatch(/^[0-9a-f]{64}$/);
  });
});
