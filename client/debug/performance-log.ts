import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { performanceLogRpc } from "../../shared/performance-log";
import { getEnhancerPreferences, subscribeEnhancerPreferences } from "../preferences";

import { performanceLog } from "./metrics";

export function startPerformanceLog(host: PluginClientContext) {
  const platform = Platform.OS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let sending = false;
  async function flush() {
    if (sending) return;
    const metrics = performanceLog.drain();
    if (!metrics.length) return;
    sending = true;
    try {
      await host.rpc(performanceLogRpc, {
        platform: platform === "ios" || platform === "android" || platform === "web" ? platform : "other",
        metrics,
      });
    } catch {
      console.warn("[better-paseo] performance batch failed");
    } finally {
      sending = false;
    }
  }
  function sync() {
    const enabled = getEnhancerPreferences().performanceLog;
    performanceLog.setEnabled(enabled);
    if (enabled && !timer) timer = setInterval(flush, 5000);
    if (!enabled && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }
  sync();
  const unsubscribe = subscribeEnhancerPreferences(sync);
  const rpc: PluginClientContext["rpc"] = (contract, input) =>
    performanceLog.measure(contract.name, () => host.rpc(contract, input));
  return {
    client: Object.create(host, { rpc: { value: rpc } }) as PluginClientContext,
    stop() {
      unsubscribe();
      if (timer !== undefined) clearInterval(timer);
      performanceLog.setEnabled(false);
    },
  };
}
