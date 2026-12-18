import type { TasksLanguage } from "../i18n";

/**
 * The fold row's words, kept apart from `cardStrings` so a reply's Markdown
 * block can fold without carrying the board's whole string table in the
 * bundle.
 */
const FOLD_STRINGS = {
  en: { showAll: (lines?: number) => (lines === undefined ? "Show all" : `Show all · ${lines} lines`), showLess: "Show less" },
  zh: { showAll: (lines?: number) => (lines === undefined ? "展开全部" : `展开全部 · 共 ${lines} 行`), showLess: "收起" },
} satisfies Record<TasksLanguage, { showAll(lines?: number): string; showLess: string }>;

export function foldStrings(language: TasksLanguage) {
  return FOLD_STRINGS[language];
}
