import React from "react";
import { Pressable, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { CatalogModel, ModelCatalog } from "../shared/model-catalog";
import { ProviderLogo, providerBrand } from "./components/provider-logo";
import { space } from "./components/theme-tokens";
import { ChoiceMenuSelect, type MenuChoice, type MenuFold } from "./settings-choice-menu";
import { SettingRow, type PageLook } from "./settings-controls";
import type { SupportedLocale } from "../shared/i18n";
import { createLocaleRecord } from "./i18n/overlay";

const EN_WORDS = { provider: "Provider", model: "Model", thinking: "Thinking level", choose: "Choose…", modelDefault: "Model default", unsupported: "Not supported", refresh: "Refresh models", notRecommended: "Not recommended", more: "More models", older: "Older models" };
const ZH_WORDS = { provider: "Provider", model: "模型", thinking: "思考等级", choose: "请选择…", modelDefault: "模型默认", unsupported: "不支持", refresh: "刷新模型", notRecommended: "不推荐使用", more: "更多模型", older: "旧版模型" };
const WORDS = createLocaleRecord("modelSettings", EN_WORDS, ZH_WORDS);

function modelChoice(item: CatalogModel): MenuChoice {
  return { value: item.id, name: item.label || item.id, logo: null };
}

/** Only reorder the menu. Title generation still defaults to the first selectable catalog model. */
function modelMenu(models: CatalogModel[], shownModels: string[] | undefined, words: typeof WORDS.en) {
  if (shownModels?.length) {
    const byId = new Map(models.map((item) => [item.id, item]));
    const picked: MenuChoice[] = [];
    for (const id of shownModels) {
      const item = byId.get(id);
      if (!item) continue;
      picked.push(modelChoice(item));
      byId.delete(id);
    }
    if (picked.length) return {
      choices: picked,
      fold: byId.size ? { label: words.more, choices: [...byId.values()].map(modelChoice) } : undefined,
    };
  }
  const current = models.filter((item) => !item.legacy);
  if (current.length && current.length < models.length) return {
    choices: current.map(modelChoice),
    fold: { label: words.older, choices: models.filter((item) => item.legacy).map(modelChoice) },
  };
  return { choices: models.map(modelChoice) };
}

/**
 * `offerSavedChoices` (default true) also offers a saved provider or model the
 * catalog does not list. Off, a saved value still names its control but is
 * not a choice: the lists hold only what the catalog offers.
 */
export function ModelSettingsControls({ look, language, provider, model, thinkingOptionId, disableThinking, disabledThinkingLabel, disabled, loading, providers, providerLabels, models, shownModels, offerSavedChoices = true, onProvider, onModel, onThinking, onRefresh }: {
  look: PageLook; language: SupportedLocale; provider: string; model: string; thinkingOptionId: string;
  disableThinking: boolean; disabledThinkingLabel: string; disabled: boolean; loading: boolean;
  providers: string[]; providerLabels: Record<string, string>; models: ModelCatalog["models"];
  shownModels?: string[];
  offerSavedChoices?: boolean;
  onProvider(value: string): void; onModel(value: string): void; onThinking(value: string): void; onRefresh(): void;
}) {
  const words = WORDS[language];
  const providerChoice = (id: string): MenuChoice => ({ value: id, name: `${providerLabels[id] || providerBrand(id).displayName}${id === "cursor" ? ` · ${words.notRecommended}` : ""}`,
    logo: <ProviderLogo byId provider={id} size={20} color={providerBrand(id).monochrome ? look.tokens.foreground : undefined} /> });
  const providerChoices: MenuChoice[] = [...new Set([...providers, ...(provider && offerSavedChoices ? [provider] : [])])]
    .sort((a, b) => Number(a === "cursor") - Number(b === "cursor"))
    .map(providerChoice);
  const selectedModel = models.find((item) => item.id === model);
  const { choices: modelChoices, fold } = modelMenu(models, shownModels, words);
  if (model && !selectedModel && offerSavedChoices) modelChoices.push({ value: model, name: model, logo: null });
  const shownProvider = providerChoices.find((item) => item.value === provider) ?? (provider ? providerChoice(provider) : { value: "", name: words.choose, logo: null });
  const shownModel = selectedModel ? modelChoice(selectedModel) : { value: model, name: model || words.choose, logo: null };
  const options = selectedModel?.thinkingOptions ?? [];
  const modelDefault = `${words.modelDefault}${selectedModel?.defaultThinkingOptionId ? ` · ${selectedModel.defaultThinkingOptionId}` : ""}`;
  const thinkingChoices: MenuChoice[] = [{ value: "", name: modelDefault, logo: null }, ...options.map((item) => ({ value: item.id, name: item.label, logo: null }))];
  const chosenThinking = thinkingChoices.find((item) => item.value === thinkingOptionId);
  const thinkingLabel = disableThinking ? disabledThinkingLabel
    : selectedModel && !options.length ? words.unsupported
      : chosenThinking?.name ?? (thinkingOptionId || words.choose);
  const blocked = disabled || loading;
  const refreshSize = look.compact ? 44 : 32;
  const menu = (label: string, value: string, selected: MenuChoice | null, choices: MenuChoice[], onChange: (value: string) => void, unavailable = false, fold?: MenuFold) =>
    <ChoiceMenuSelect label={label} value={value} selected={selected} choices={choices} fold={fold} onChange={onChange} look={look}
      disabled={blocked || unavailable || choices.length === 0}
    />;
  return <>
    <SettingRow title={words.provider} look={look} wrapControl disabled={disabled} control={menu(words.provider, provider, shownProvider, providerChoices, onProvider)} />
    <SettingRow title={words.model} look={look} wrapControl disabled={disabled} control={<View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: space.sm, maxWidth: "100%" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={words.refresh} accessibilityState={{ disabled: blocked }} disabled={blocked} onPress={onRefresh} style={{ width: refreshSize, height: refreshSize, alignItems: "center", justifyContent: "center", opacity: blocked ? 0.5 : 1 }}><Icon name="RefreshCw" size={18} color={look.tokens.foregroundMuted} /></Pressable>
      {menu(words.model, model, shownModel, modelChoices, (next) => { if (next !== model) onModel(next); }, !provider, fold)}
    </View>} />
    <SettingRow title={words.thinking} look={look} wrapControl disabled={disabled} control={menu(words.thinking, thinkingOptionId, { value: thinkingOptionId, name: thinkingLabel, logo: null }, thinkingChoices, onThinking, disableThinking || !options.length)} />
  </>;
}
