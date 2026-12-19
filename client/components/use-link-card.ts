import { createContext, useContext, useEffect, useMemo } from "react";
import { Platform } from "react-native";
import * as pluginClient from "@getpaseo/plugin/client";
import { usePaseo } from "@getpaseo/plugin/client";
import { useRpc } from "../debug/use-rpc";
import { useToast } from "@getpaseo/plugin/client/ui";
import { fileStatRpc } from "../../shared/file-stat-rpc";
import { revealPathRpc } from "../../shared/file-rpc";
import { copyOpenerFallback, fileOpenError, revealWithSetting } from "../i18n/file-open-error";
import { linkTitleRpc } from "../../shared/link-title-rpc";
import { useEnhancerPreferences } from "../preferences";
import { resolveLanguage } from "../i18n/settings-strings";
import { translationOffered, useTranslationSettingsState } from "../translation/settings-store";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { paneIdFor, retainLinkPane, updateLinkPane, type LinkCardConfig } from "./link-card";
import { FILE_OPEN_ICONS } from "./file-open-icons";
import { fileOpenTip, type TitleLookup } from "./link-card-model";
import { useGoogleFaviconLookup } from "./use-favicon-lookup";
import type { FaviconLookup } from "./favicon-cache";

// Older clients cannot confirm that the installation belongs to this desktop.
const useIsLocalDaemon = "useIsLocalDaemon" in pluginClient
  ? (pluginClient.useIsLocalDaemon as () => boolean)
  : () => false;

/** The pane of links rendered outside any host pane (no `usePaseo()`). */
const NO_PANE = {};

export const ChatBrowserContext = createContext<((url: string) => void) | undefined>(undefined);

/** What a reply's web links need from their pane: handed down in the render context, not read per link. */
export interface LinkServices {
  /** Google's favicon service through the daemon, or null when off. */
  favicon: FaviconLookup | null;
  /** The pane a link names on its element, so the link card asks this pane's daemon. */
  pane: string;
  openBrowserBeside?: (url: string) => void;
}

/**
 * Read once per Markdown view (a reply): its pane's favicon lookup and pane
 * id, and on web its settings held for the page's link card while the view
 * is mounted (`link-card.ts`).
 */
export function useLinkServices(tokens: ExtendedThemeTokens): LinkServices {
  const { linkTitles, googleFavicons, language, fileOpenApp } = useEnhancerPreferences();
  const translationAllowed = translationOffered(useTranslationSettingsState());
  const local = useIsLocalDaemon();
  const favicon = useGoogleFaviconLookup(googleFavicons);
  const ask = useRpc(linkTitleRpc);
  const reveal = useRpc(revealPathRpc);
  const stat = useRpc(fileStatRpc);
  const toast = useToast();
  const client = usePaseo();
  const openBrowserBeside = useContext(ChatBrowserContext);
  // A daemon client can serve multiple tabs. Keep each card bound to its source.
  const pane = paneIdFor(openBrowserBeside ?? client ?? NO_PANE);
  const zh = resolveLanguage(language) === "zh";
  const config = useMemo<LinkCardConfig>(() => ({
    tokens, zh, openBrowserBeside, googleAllowed: googleFavicons, translationAllowed,
    opener: local ? {
      icon: FILE_OPEN_ICONS[fileOpenApp],
      tip: fileOpenTip(fileOpenApp, zh),
      open: (path, cwd) => revealWithSetting(reveal, toast, cwd, path),
    } : undefined,
    async openFolder(path, directory) {
      try {
        const result = await reveal({ cwd: directory, path, reveal: true });
        if (result.error && !copyOpenerFallback(result, directory, path, toast)) toast.error(fileOpenError(result));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    async fileBytes(path, cwd) {
      const result = await stat({ cwd, path });
      if (result.error) throw new Error(result.error);
      return result.bytes;
    },
    lookup: linkTitles
      ? (url) => ask({ url }).then((result) => ({ title: result?.title ?? null, retry: result?.retry ?? false, maxAgeMs: result?.maxAgeMs }))
      : null,
  }), [tokens, zh, local, fileOpenApp, openBrowserBeside, googleFavicons, translationAllowed, linkTitles, ask, reveal, stat, toast]);
  // Held while the view is mounted (keyed by pane alone), and updated on its
  // own: a settings change never releases the pane, so an open card stays.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- registered once per pane; the effect below keeps it current
  useEffect(() => (Platform.OS === "web" ? retainLinkPane(pane, config) : undefined), [pane]);
  useEffect(() => {
    if (Platform.OS === "web") updateLinkPane(pane, config);
  }, [pane, config]);
  return useMemo(() => ({ favicon, pane, openBrowserBeside }), [favicon, pane, openBrowserBeside]);
}
