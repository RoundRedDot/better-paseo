import type { TasksLanguage } from "../i18n";
import { remoteText } from "../../i18n/overlay";

/**
 * The fold row's words, kept apart from `cardStrings` so a reply's Markdown
 * block can fold without carrying the board's whole string table in the
 * bundle.
 */
const FOLD_STRINGS = {
  en: { showAll: (lines?: number) => (lines === undefined ? "Show all" : `Show all · ${lines} lines`), showLess: "Show less" },
  zh: { showAll: (lines?: number) => (lines === undefined ? "展开全部" : `展开全部 · 共 ${lines} 行`), showLess: "收起" },
};

export function foldStrings(language: TasksLanguage): { showAll(lines?: number): string; showLess: string } {
  if (language === "en") return FOLD_STRINGS.en;
  if (language === "zh") return FOLD_STRINGS.zh;
  return {
    showAll: (lines?: number) =>
      lines === undefined
        ? remoteText(language, "fold.showAll", FOLD_STRINGS.en.showAll())
        : remoteText(language, "fold.showAllLines", FOLD_STRINGS.en.showAll(lines), { lines }),
    showLess: remoteText(language, "fold.showLess", FOLD_STRINGS.en.showLess),
  };
}
