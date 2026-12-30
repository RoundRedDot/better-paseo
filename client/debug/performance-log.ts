import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { performanceLogRpc } from "../../shared/performance-log";
import { getEnhancerPreferences, subscribeEnhancerPreferences } from "../preferences";

import { performanceLog } from "./metrics";

const FLUSH_MS = 5_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export function startPerformanceLog(host: PluginClientContext) {
  const platform = Platform.OS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let sending = false;
  let delay = FLUSH_MS;
  let retryAt = 0;
  async function flush() {
    if (sending || Date.now() < retryAt) return;
    const metrics = performanceLog.drain();
    if (!metrics.length) return;
    sending = true;
    try {
      await host.rpc(performanceLogRpc, {
        platform: platform === "ios" || platform === "android" || platform === "web" ? platform : "other",
        metrics,
      });
      delay = FLUSH_MS;
      retryAt = 0;
    } catch {
      if (delay === FLUSH_MS) console.warn("[better-paseo] performance batch failed");
      delay = Math.min(delay * 2, MAX_BACKOFF_MS);
      retryAt = Date.now() + delay;
    } finally {
      sending = false;
    }
  }
  function sync() {
    const enabled = getEnhancerPreferences().performanceLog;
    performanceLog.setEnabled(enabled);
    if (enabled && !timer) timer = setInterval(flush, FLUSH_MS);
    if (!enabled && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
      delay = FLUSH_MS;
      retryAt = 0;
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
