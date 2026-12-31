import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

// The daemon can serve clients of different versions. Only the rendering app counts.
export function supportsSidebarOverview(version: unknown, iosBuild?: string): boolean {
  if (typeof version !== "string") return false;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-beta\.\d+)?(?:\+[\w.-]+)?$/.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major > 0 || minor > 21) return true;
  if (minor < 21) return false;
  if (Number(match[3]) > 0) return true;
  // Paseo strips the beta suffix on iOS and reserves build slot 999 for stable releases.
  return !match[4] && (iosBuild === undefined || iosBuild.endsWith("999"));
}

export async function readSidebarSupport(): Promise<boolean> {
  const app = globalThis as {
    paseoDesktop?: { invoke?(command: string): Promise<{ appVersion?: unknown }> };
    expo?: { modules?: { ExponentConstants?: { manifest?: string | { version?: unknown; ios?: { buildNumber?: string } } } } };
  };
  if (Platform.OS === "web") {
    const info = await app.paseoDesktop?.invoke?.("desktop_get_runtime_info");
    return supportsSidebarOverview(info?.appVersion);
  }
  // GPUI gained client plugin loading after the custom sidebar layout shipped.
  // Its Expo Constants adapter has no manifest.
  if (["macos", "linux"].includes(Platform.OS)) return true;
  const manifest = app.expo?.modules?.ExponentConstants?.manifest;
  const config = typeof manifest === "string" ? JSON.parse(manifest) : manifest;
  return supportsSidebarOverview(config?.version, Platform.OS === "ios" ? config?.ios?.buildNumber : undefined);
}

let supported = false;
let reading: Promise<void> | undefined;
const snapshot = () => supported;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  reading ??= readSidebarSupport().then((result) => {
    supported = result;
    for (const notify of listeners) notify();
  }, (error: unknown) => {
    console.warn("Could not determine Paseo version for the Tasks sidebar", error);
  });
  return () => { listeners.delete(listener); };
}

export function useSidebarOverviewSupport(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
