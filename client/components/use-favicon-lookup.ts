import { useMemo } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { faviconRpc } from "../../shared/favicon-rpc";
import { useEnhancerPreferences } from "../preferences";
import type { FaviconLookup } from "./favicon-cache";

/** Google's favicon service through the daemon, or null when `enabled` is off. */
export function useGoogleFaviconLookup(enabled: boolean): FaviconLookup | null {
  const ask = useRpc(faviconRpc);
  return useMemo(() => enabled
    ? (host: string) => ask({ host }).then((result) => ({ dataUri: result?.dataUri ?? null, retry: result?.retry ?? false }))
    : null, [enabled, ask]);
}

/** The same, following the user's `googleFavicons` setting. */
export function useFaviconLookup(): FaviconLookup | null {
  return useGoogleFaviconLookup(useEnhancerPreferences().googleFavicons);
}
