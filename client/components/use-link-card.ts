import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { linkTitleRpc } from "../../shared/link-title-rpc";
import { useEnhancerPreferences } from "../preferences";
import { resolveLanguage } from "../i18n/settings-strings";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { paneIdFor, retainLinkPane, type LinkCardConfig } from "./link-card";
import type { TitleLookup } from "./link-card-model";
import { useGoogleFaviconLookup } from "./use-favicon-lookup";
import type { FaviconLookup } from "./favicon-cache";

/** The pane of links rendered outside any host pane (no `usePaseo()`). */
const NO_PANE = {};

/** What a reply's web links need from their pane: handed down in the render context, not read per link. */
export interface LinkServices {
  /** Google's favicon service through the daemon, or null when off. */
  favicon: FaviconLookup | null;
  /** The pane a link names on its element, so the link card asks this pane's daemon. */
  pane: string;
}

/**
 * Read once per Markdown view (a reply): its pane's favicon lookup and pane
 * id, and on web its settings held for the page's link card while the view
 * is mounted (`link-card.ts`).
 */
export function useLinkServices(tokens: ExtendedThemeTokens): LinkServices {
  const { linkTitles, googleFavicons, language } = useEnhancerPreferences();
  const favicon = useGoogleFaviconLookup(googleFavicons);
  const ask = useRpc(linkTitleRpc);
  const pane = paneIdFor((usePaseo() as object | null) ?? NO_PANE);
  const zh = resolveLanguage(language) === "zh";
  const config = useMemo<LinkCardConfig>(() => ({
    tokens, zh, googleAllowed: googleFavicons,
    lookup: linkTitles ? (url) => ask({ url }).then((result) => result?.title ?? null) : null,
  }), [tokens, zh, googleFavicons, linkTitles, ask]);
  useEffect(() => (Platform.OS === "web" ? retainLinkPane(pane, config) : undefined), [pane, config]);
  return useMemo(() => ({ favicon, pane }), [favicon, pane]);
}
