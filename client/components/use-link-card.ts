import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { linkTitleRpc } from "../../shared/link-title-rpc";
import { useEnhancerPreferences } from "../preferences";
import { resolveLanguage } from "../i18n/settings-strings";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { configureLinkCard, scopeForLink } from "./link-card";
import type { TitleLookup } from "./link-card-model";
import { useFaviconLookup } from "./use-favicon-lookup";
import type { FaviconLookup } from "./favicon-cache";

/** The pane of links rendered outside any host pane (no `usePaseo()`). */
const NO_PANE = {};

/**
 * What a web link needs from its pane, read once per link: Google's favicon
 * service (or null), and on web the page's link card kept on this pane's
 * theme, language, title setting and daemon (`link-card.ts`).
 */
export function useLinkServices(tokens: ExtendedThemeTokens): FaviconLookup | null {
  const { linkTitles, googleFavicons, language } = useEnhancerPreferences();
  const favicon = useFaviconLookup(googleFavicons);
  const ask = useRpc(linkTitleRpc);
  const paseo = usePaseo() as object | null;
  const zh = resolveLanguage(language) === "zh";
  const lookup = useMemo<TitleLookup | null>(() => linkTitles
    ? (url) => ask({ url }).then((result) => result?.title ?? null)
    : null, [linkTitles, ask]);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    configureLinkCard({ tokens, lookup, zh, pane: paseo ?? NO_PANE, googleAllowed: googleFavicons, scopeFor: scopeForLink });
  }, [tokens, lookup, zh, paseo, googleFavicons]);
  return favicon;
}
