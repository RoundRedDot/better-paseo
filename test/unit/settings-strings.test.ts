import { describe, expect, it } from "vitest";
import { SETTINGS_SCREEN_TITLES, resolveLanguage, systemLanguage } from "../../client/i18n/settings-strings";
import { SETTINGS_STRINGS } from "../../client/i18n/settings-page-strings";
import { parsePreferences, DEFAULT_PREFERENCES } from "../../client/preferences";

describe("settings language", () => {
  it("follows the system by default and keeps an explicit choice", () => {
    expect(DEFAULT_PREFERENCES.language).toBe("system");
    expect(parsePreferences({ language: "zh" }).language).toBe("zh");
    expect(parsePreferences({ language: "fr" }).language).toBe("fr");
    expect(parsePreferences({ language: "xx-UNKNOWN" }).language).toBe("system");
    expect(resolveLanguage("en", "zh-CN")).toBe("en");
    expect(resolveLanguage("zh", "en-US")).toBe("zh");
  });

  it("reads Simplified Chinese system locales as Chinese and follows Paseo fallback rules", () => {
    expect(resolveLanguage("system", "zh-CN")).toBe("zh");
    expect(resolveLanguage("system", "zh-Hans-CN")).toBe("zh");
    expect(resolveLanguage("zh-TW", "en-US")).toBe("zh-TW");
    expect(resolveLanguage("system", "zh-Hant-TW")).toBe("en");
    expect(resolveLanguage("system", "zh")).toBe("zh");
    expect(resolveLanguage("system", "en-GB")).toBe("en");
    expect(resolveLanguage("system", "ja-JP")).toBe("ja");
    expect(resolveLanguage("system", "ko-KR")).toBe("ko");
    expect(resolveLanguage("system", "fr-FR")).toBe("en");
    expect(resolveLanguage("system", null)).toBe("en");
  });

  it("titles the screen in the bundle as the page does in the chunk", () => {
    expect(SETTINGS_SCREEN_TITLES).toEqual({ en: SETTINGS_STRINGS.en.screenTitle, zh: SETTINGS_STRINGS.zh.screenTitle });
  });

  it("finds a system locale in the test runtime", () => {
    expect(typeof systemLanguage()).toBe("string");
  });

  it("has every English string in Chinese, with the same parameters", () => {
    const en = SETTINGS_STRINGS.en as Record<string, unknown>;
    const zh = SETTINGS_STRINGS.zh as Record<string, unknown>;
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en)) {
      expect(typeof zh[key], key).toBe(typeof en[key]);
      if (typeof en[key] === "function") {
        expect((zh[key] as (...args: never[]) => unknown).length, key).toBe(
          (en[key] as (...args: never[]) => unknown).length,
        );
      } else {
        expect(zh[key], key).not.toBe("");
        // The two language names are written in their own language in both.
        if (key !== "languageEnglish" && key !== "languageChinese") expect(zh[key], key).not.toBe(en[key]);
      }
    }
  });
});
