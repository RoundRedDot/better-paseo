import type { SupportedLocale } from "../../shared/i18n";
import { findTranslationLanguage, translationLanguageZhTwName } from "../../shared/translation-languages";
import { selectionViewTargetCode, type SelectionTranslationView } from "./selection";

/** The target language shown in a translation popup. */
export function selectionViewTitle(view: SelectionTranslationView, lang: SupportedLocale): string {
  const code = selectionViewTargetCode(view);
  const target = code ? findTranslationLanguage(code) : undefined;
  if (!target) return "";
  if (lang === "zh") return target.zhName;
  if (lang === "zh-TW") return translationLanguageZhTwName(target);
  if (lang === "en") return target.enName;
  return target.nativeName || target.enName;
}
