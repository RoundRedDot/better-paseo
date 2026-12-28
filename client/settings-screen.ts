import { registerTranslationSettingsOpener } from "./translation/navigation";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { settingsScreenTitle } from "./i18n/settings-strings";
import { subscribeHostLanguage } from "./i18n/host-language";
import { getI18nSnapshot, subscribeI18n } from "./i18n/loader";
import { BetterPaseoSettingsPage } from "./tasks/chunk/load";
import { SETTINGS_SCREEN_ID } from "./settings-tab";
import { onTasksLanguageChange } from "./tasks/i18n";

/**
 * Registers Better Paseo's one settings screen: the chat options and the
 * Tasks board's, as two halves of one page. Paseo lists it in the plugin's
 * menu under Settings > Plugins and heads the page with its title, which is a
 * plain string: it follows the active i18n snapshot revision by registering
 * again with the same component, so an open page keeps its state.
 */
export function contributeSettingsScreen(client: PluginClientContext): () => void {
  const removeTranslationOpener = registerTranslationSettingsOpener(client.paseo, (id) => client.openSettings(id));
  let live = true;
  let snapshot = getI18nSnapshot();
  let title = settingsScreenTitle(snapshot.resolvedLocale);
  const register = () => {
    const remove = client.addSettingsScreen({
      id: SETTINGS_SCREEN_ID,
      title,
      icon: "Blocks",
      Component: BetterPaseoSettingsPage,
    });
    return () => void remove();
  };
  let remove = register();
  const relabel = () => {
    const next = getI18nSnapshot();
    const nextTitle = settingsScreenTitle(next.resolvedLocale);
    if (!live || (next.revision === snapshot.revision && nextTitle === title)) return;
    snapshot = next;
    if (nextTitle === title) return;
    title = nextTitle;
    remove();
    remove = register();
  };
  const unsubscribeI18n = subscribeI18n(relabel);
  const unsubscribeLanguage = onTasksLanguageChange(relabel);
  const unsubscribeHostLanguage = subscribeHostLanguage(relabel);
  return () => {
    live = false;
    removeTranslationOpener();
    unsubscribeI18n();
    unsubscribeLanguage();
    unsubscribeHostLanguage();
    remove();
  };
}
