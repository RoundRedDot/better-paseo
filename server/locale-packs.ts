import type { SupportedLocale } from "../shared/i18n";
import type { LocalePackMessages } from "../shared/locale-rpc";

export interface CompiledLocalePack {
  readonly locale: SupportedLocale;
  readonly version: string;
  readonly hash: string;
  readonly messages: LocalePackMessages;
}

/**
 * Compiled JSON locale packs served over `localePackRpc` in a managed install.
 * Empty in a source checkout (source mode reads `client/i18n/locales/*.json`
 * directly); `scripts/build-client.mjs --install` overwrites this file with
 * the verified JSON payloads and canonical SHA-256 hashes.
 */
export const LOCALE_PACKS: Readonly<Partial<Record<SupportedLocale, CompiledLocalePack>>> = {};
