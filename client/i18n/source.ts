import { hashLocaleMessages, type SupportedLocale } from "../../shared/i18n";
import { LOCALE_PACK_VERSION, type LocalePackMessages } from "../../shared/locale-rpc";
import jaMessages from "./locales/ja.json";
import koMessages from "./locales/ko.json";
import zhTwMessages from "./locales/zh-TW.json";

export interface LocalePackSource {
  readonly mode: "source" | "remote";
  hasPack(locale: SupportedLocale): boolean;
  readCached(locale: SupportedLocale): LocalePackMessages | null;
  fetchPack(locale: SupportedLocale): Promise<LocalePackMessages>;
  setClient(rpc: ((name: unknown, input: unknown) => Promise<unknown>) | null): void;
  clearCacheForTests?(): void;
}

const SOURCE_PACKS: Readonly<Partial<Record<SupportedLocale, LocalePackMessages>>> = {
  "zh-TW": zhTwMessages as unknown as LocalePackMessages,
  ja: jaMessages as unknown as LocalePackMessages,
  ko: koMessages as unknown as LocalePackMessages,
};

/**
 * Directory-install / source-checkout locale provider: reads compiled JSON
 * locale files directly with the same interface as `remote.ts`.
 * `scripts/build-client.mjs` swaps this import for `./remote.ts` in installs.
 */
export const localePackSource: LocalePackSource = {
  mode: "source",
  hasPack(locale) {
    return Object.prototype.hasOwnProperty.call(SOURCE_PACKS, locale);
  },
  readCached(locale) {
    return SOURCE_PACKS[locale] ?? null;
  },
  async fetchPack(locale) {
    const pack = SOURCE_PACKS[locale];
    if (!pack) throw new Error(`Locale pack "${locale}" is not available.`);
    void LOCALE_PACK_VERSION;
    void hashLocaleMessages;
    return pack;
  },
  setClient() {
    // Source mode needs no RPC client.
  },
};
