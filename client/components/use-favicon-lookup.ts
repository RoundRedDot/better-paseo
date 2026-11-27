import { useMemo } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { faviconRpc } from "../../shared/favicon-rpc";
import { useEnhancerPreferences } from "../preferences";
import type { FaviconLookup } from "./favicon-cache";

/**
 * Google's favicon service through the daemon, or null unless the user turned
 * it on. A caller that already reads the preferences passes the setting.
 */
export function useFaviconLookup(enabled?: boolean): FaviconLookup | null {
  const preferences = useEnhancerPreferences();
  const googleFavicons = enabled ?? preferences.googleFavicons;
  const ask = useRpc(faviconRpc);
  return useMemo(() => googleFavicons
    ? (host: string) => ask({ host }).then((result) => result?.dataUri ?? null)
    : null, [googleFavicons, ask]);
}
