import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => ({ show: () => {} }) }));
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
import { SETTINGS_STRINGS } from "../../client/i18n/settings-page-strings";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { cardStrings } from "../../client/tasks/cards/strings";
import { TASKS_SETTINGS_STRINGS } from "../../client/tasks/settings/strings";
import { toolbarLabel, copiedToast } from "../../client/i18n/toolbar-strings";
import { foldStrings } from "../../client/tasks/cards/fold-strings";
import { formatDuration } from "../../client/ui/time";
import { permissionButtons } from "../../client/tasks/actions";
import jaMessages from "../../client/i18n/locales/ja.json";
import koMessages from "../../client/i18n/locales/ko.json";
import zhTwMessages from "../../client/i18n/locales/zh-TW.json";

const PRODUCTION_DOMAINS = [
  "core",
  "settings",
  "board",
  "cards",
  "tasksSettings",
  "toolbar",
  "jobStatus",
  "copiedToasts",
  "fileOpenError",
  "fold",
  "timelineLevel",
  "turnWork",
  "availability",
  "availabilityExtra",
  "modelSettings",
  "translationSettings",
  "titleGeneration",
  "boardNav",
  "turnDetails",
  "sidebarCount",
  "hiddenCount",
  "actions",
  "releaseChrome",
  "taskCard",
  "detailCards",
  "format",
] as const;

function flattenLeaves(value: unknown, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof value === "string") {
    out.set(prefix, value);
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (item && typeof item === "object") {
        const tip = item as { label?: unknown; text?: unknown };
        if (typeof tip.label === "string") out.set(`${prefix}[${index}].label`, tip.label);
        if (typeof tip.text === "string") out.set(`${prefix}[${index}].text`, tip.text);
      }
    });
    return out;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      for (const [leafKey, leafValue] of flattenLeaves(child, nextPrefix)) {
        out.set(leafKey, leafValue);
      }
    }
  }
  return out;
}

function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)].map((m) => m[1]!))].sort();
}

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

    expect(normalizeHostLocale("zh-TW")).toBe("zh-TW");
    expect(normalizeHostLocale("zh-Hant-HK")).toBe("zh-TW");
    expect(normalizeHostLocale("pt-PT")).toBeNull();
    expect(normalizeHostLocale("de-DE")).toBeNull();
  });

  it("matches Paseo resolveSupportedLocale across ordered device locale lists", () => {
    expect(resolvePaseoHostLocale("system", ["zh-TW"])).toBe("en");
    expect(resolvePaseoHostLocale("system", ["zh-HK", "ja-JP"])).toBe("ja");
    expect(resolvePaseoHostLocale("system", ["zh-Hant-TW", "zh-CN"])).toBe("zh");
    expect(resolvePaseoHostLocale("zh-TW", ["en-US"])).toBe("zh-TW");
    expect(resolvePaseoHostLocale("pt-PT", ["fr-FR"])).toBe("en");
    expect(resolvePaseoHostLocale("system", ["pt-PT", "fr-FR"])).toBe("fr");
    expect(resolvePaseoHostLocale("system", ["pt-BR", "zh-CN"])).toBe("pt-BR");
    expect(resolvePaseoHostLocale("system", ["ja-JP", "zh-CN"])).toBe("ja");
  });

  it("applies two-step resolution against ACTIVE_LOCALES", () => {
    expect(ACTIVE_LOCALES).toEqual(["en", "zh", "zh-TW", "ja", "ko"]);
    expect(selectActiveLocale("zh-TW", ACTIVE_LOCALES)).toBe("zh-TW");
    expect(selectActiveLocale("ja", ACTIVE_LOCALES)).toBe("ja");
    expect(selectActiveLocale("ko", ACTIVE_LOCALES)).toBe("ko");
    expect(selectActiveLocale("fr", ACTIVE_LOCALES)).toBe("en");
    // [fr-FR, zh-CN] resolves host to `fr`, which falls back to `en` (never skipping to `zh`).
    const hostLocale = resolvePaseoHostLocale("system", ["fr-FR", "zh-CN"]);
    expect(hostLocale).toBe("fr");
    expect(selectActiveLocale(hostLocale, ACTIVE_LOCALES)).toBe("en");
  });
});

describe("shared/i18n formatting, pluralization, and hashing", () => {
  it("formats language labels as Native - Active and collapses identical names", () => {
    expect(formatLanguageOptionLabel("en", "en")).toBe("English");
    expect(formatLanguageOptionLabel("zh", "zh")).toBe(LOCALE_NATIVE_NAMES.zh);
    expect(formatLanguageOptionLabel("ja", "en")).toBe(`${LOCALE_NATIVE_NAMES.ja} - Japanese`);
    expect(formatLanguageOptionLabel("ko", "en")).toBe(`${LOCALE_NATIVE_NAMES.ko} - Korean`);
    expect(formatLanguageOptionLabel("ja", "ja")).toBe(LOCALE_NATIVE_NAMES.ja);
    expect(formatLanguageOptionLabel("ko", "ko")).toBe(LOCALE_NATIVE_NAMES.ko);
  });

  it("interpolates double-brace placeholders and preserves unknown placeholders", () => {
    expect(formatTemplate("{{count}} matches for {{query}}", { count: 3, query: "i18n" })).toBe("3 matches for i18n");
    expect(formatTemplate("Keep {{missing}}", {})).toBe("Keep {{missing}}");
  });

  it("handles pluralization across locales including CLDR many fallback to other", () => {
    expect(plural("en", 1, { one: "{{count}} item", other: "{{count}} items" })).toBe("1 item");
    expect(plural("en", 2, { one: "{{count}} item", other: "{{count}} items" })).toBe("2 items");
    expect(plural("ja", 5, { other: "{{count}} \u4ef6" })).toBe("5 \u4ef6");
    expect(plural("ko", 5, { other: "{{count}}\uac1c" })).toBe("5\uac1c");
    expect(plural("fr", 1_000_000, { one: "{{count}} element", other: "{{count}} elements" })).toBe("1000000 elements");
    expect(plural("ru", 2, { one: "1", few: "few:{{count}}", many: "many:{{count}}", other: "other" })).toBe("few:2");
    expect(plural("ru", 5, { one: "1", few: "few:{{count}}", many: "many:{{count}}", other: "other" })).toBe("many:5");
  });

  it("produces deterministic canonical JSON and SHA-256 digests", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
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
      expect(resolveReleaseContentLanguage(locale)).toBe(locale === "zh" || locale === "zh-TW" ? "zh" : "en");
    }
    expect(resolveTranslationTarget(FOLLOW_INTERFACE_LANGUAGE_CODE, "zh-TW").code).toBe("zh-TW");
    expect(resolveTranslationTarget(FOLLOW_INTERFACE_LANGUAGE_CODE, "pt-BR").code).toBe("pt");
    const defaults = timelineTranslationSettingsSchema.parse({});
    expect(translationConfigSignature(defaults, "ja")).not.toBe(translationConfigSignature(defaults, "en"));
    expect(translationConfigSignature(defaults, "ko")).not.toBe(translationConfigSignature(defaults, "en"));
  });
});

describe("Phase 2A zh-TW, ja, and ko JSON packs parity and runtime overlay", () => {
  it("has 100% key and placeholder parity across all 26 production domains in zh-TW.json, ja.json, and ko.json", () => {
    const ja = jaMessages as Record<string, unknown>;
    const ko = koMessages as Record<string, unknown>;
    const zhTw = zhTwMessages as Record<string, unknown>;
    for (const domain of PRODUCTION_DOMAINS) {
      expect(ja[domain], `ja missing domain ${domain}`).toBeTruthy();
      expect(ko[domain], `ko missing domain ${domain}`).toBeTruthy();
      expect(zhTw[domain], `zh-TW missing domain ${domain}`).toBeTruthy();
      const jaLeaves = flattenLeaves(ja[domain], domain);
      const koLeaves = flattenLeaves(ko[domain], domain);
      const zhTwLeaves = flattenLeaves(zhTw[domain], domain);
      expect([...jaLeaves.keys()].sort(), `ja/ko key parity in ${domain}`).toEqual([...koLeaves.keys()].sort());
      expect([...jaLeaves.keys()].sort(), `ja/zh-TW key parity in ${domain}`).toEqual([...zhTwLeaves.keys()].sort());
      for (const [key, jaVal] of jaLeaves) {
        const koVal = koLeaves.get(key)!;
        const zhTwVal = zhTwLeaves.get(key)!;
        expect(jaVal.trim(), `empty ja value at ${key}`).not.toBe("");
        expect(koVal.trim(), `empty ko value at ${key}`).not.toBe("");
        expect(zhTwVal.trim(), `empty zh-TW value at ${key}`).not.toBe("");
        expect(placeholdersOf(jaVal), `placeholder parity at ${key}`).toEqual(placeholdersOf(koVal));
        expect(placeholdersOf(jaVal), `zh-TW placeholder parity at ${key}`).toEqual(placeholdersOf(zhTwVal));
        if (key !== "settings.languageChinese") {
          // Korean translations should not leak Chinese Han characters.
          expect(/[\u4E00-\u9FFF]/.test(koVal), `unexpected Han character in ko at ${key}: ${koVal}`).toBe(false);
        }
      }
    }
    expect(hashLocaleMessages(jaMessages)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLocaleMessages(koMessages)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLocaleMessages(zhTwMessages)).toMatch(/^[0-9a-f]{64}$/);
    expect(zhTwMessages.settings.previewReply).toContain("README-zh.md#设置");
  });

  it("renders translated strings through runtime overlays for zh-TW, ja, and ko", () => {
    for (const locale of ["zh-TW", "ja", "ko"] as const) {
      const settings = SETTINGS_STRINGS[locale];
      expect(settings.tabDisplay).not.toBe(SETTINGS_STRINGS.en.tabDisplay);
      expect(settings.versionChecked("12:00")).not.toContain("{{");
      expect(settings.versionChecked("12:00")).toContain("12:00");

      const board = BOARD_STRINGS[locale];
      expect(board.name).not.toBe(BOARD_STRINGS.en.name);
      expect(board.total(3)).toContain("3");
      expect(board.total(3)).not.toContain("{{");

      const cards = cardStrings(locale);
      expect(cards.openTab).not.toBe(cardStrings("en").openTab);
      expect(cards.waitingOn(2)).toContain("2");
      expect(cards.waitingOn(2)).not.toContain("{{");

      const tasksSettings = TASKS_SETTINGS_STRINGS[locale];
      expect(tasksSettings.enabled).not.toBe(TASKS_SETTINGS_STRINGS.en.enabled);
      expect(tasksSettings.saveError("boom")).toContain("boom");

      expect(toolbarLabel("Copy path", locale)).not.toBe("Copy path");
      expect(copiedToast("Copy path", locale)).not.toBe("Copied path");
      expect(foldStrings(locale).showAll(12)).toContain("12");
      expect(formatDuration(78_000, locale)).not.toBe("1m 18s");

      const buttons = permissionButtons({ requestId: "p1", kind: "tool", title: "Run", summary: "", actions: [], remaining: 0 }, locale);
      expect(buttons[0]!.label).not.toBe("Allow");
      expect(buttons[1]!.label).not.toBe("Deny");
    }
  });

  it("stacks zh-TW collapsed lane labels upright without 90deg rotation", async () => {
    const React = await import("react");
    const { default: TestRenderer, act } = await import("react-test-renderer");
    const { VerticalLabel } = await import("../../client/tasks/board/board-parts");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: import("react-test-renderer").ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(React.createElement(VerticalLabel, { text: "執行中", color: "#fff", language: "zh-TW" }));
    });
    const json = JSON.stringify(renderer.toJSON());
    expect(json).not.toContain("90deg");
    expect(json).toContain('"執"');
    expect(json).toContain('"行"');
    expect(json).toContain('"中"');
    act(() => renderer.unmount());
  });
});
