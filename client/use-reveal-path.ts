import * as pluginClient from "@getpaseo/plugin/client";
import { useCallback } from "react";
import { revealPathRpc } from "../shared/file-rpc";
import { useRpc } from "./debug/use-rpc";
import { getEnhancerPreferences } from "./preferences";
import { resolveLanguage } from "./i18n/settings-strings";

// A TCP connection can be an SSH tunnel. Only trust an explicit local signal.
const useIsLocalDaemon = "useIsLocalDaemon" in pluginClient
  ? (pluginClient.useIsLocalDaemon as () => boolean)
  : () => false;

export function useRevealPath(toast: { show(message: string): void }, host?: { label: string; activeConnection?: { type: string } }) {
  const call = useRpc(revealPathRpc);
  const local = useIsLocalDaemon();
  const connection = host?.activeConnection?.type;
  const remote = connection === "remoteSsh" || connection === "relay" || connection === "routed" ? host?.label : undefined;
  const reveal = useCallback(async (input: Parameters<typeof call>[0]) => {
    const result = await call(input);
    if (!local && result.error === null) {
      const zh = resolveLanguage(getEnhancerPreferences().language) === "zh";
      toast.show(zh ? `已向${remote || "当前主机"}发送打开请求` : `Open request sent to ${remote || "the current host"}`);
    }
    return result;
  }, [call, local, remote, toast]);
  return { reveal, local };
}
