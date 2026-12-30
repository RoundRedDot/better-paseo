import { useMemo } from "react";
import { useRpc } from "../debug/use-rpc";
import { resolveFaviconRpc } from "../../shared/favicon-rpc";
import type { FaviconLookup } from "./favicon-cache";

/** A homepage icon is independent of permission to ask Google. */
export function useSiteIconLookup(googleAllowed: boolean): FaviconLookup {
  const ask = useRpc(resolveFaviconRpc);
  return useMemo(() => Object.assign(
    async (host: string) => (await ask({ host, googleAllowed })) ?? { dataUri: null, retry: true },
    { googleAllowed },
  ), [googleAllowed, ask]);
}
