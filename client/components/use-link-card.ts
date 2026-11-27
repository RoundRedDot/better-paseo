import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { linkTitleRpc } from "../../shared/link-title-rpc";
import { useEnhancerPreferences } from "../preferences";
import { resolveLanguage } from "../i18n/settings-strings";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { configureLinkCard } from "./link-card";
import type { TitleLookup } from "./link-card-model";

/** Keeps the page's link card (`link-card.ts`) on this theme, language and title setting. Web only. */
export function useLinkCard(tokens: ExtendedThemeTokens): void {
  const { linkTitles, language } = useEnhancerPreferences();
  const ask = useRpc(linkTitleRpc);
  const zh = resolveLanguage(language) === "zh";
  const lookup = useMemo<TitleLookup | null>(() => linkTitles
    ? (url) => ask({ url }).then((result) => result?.title ?? null)
    : null, [linkTitles, ask]);
  useEffect(() => {
    if (Platform.OS === "web") configureLinkCard({ tokens, lookup, zh });
  }, [tokens, lookup, zh]);
}
