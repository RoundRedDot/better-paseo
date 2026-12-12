import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

// The daemon can serve clients of different versions. Only the rendering app counts.
export function supportsSidebarOverview(version: unknown): boolean {
  if (typeof version !== "string") return false;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.\d+)?(?:\+[\w.-]+)?$/.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 0 || minor > 21 || (minor === 21 && Number(match[3]) > 0);
}

export async function readSidebarSupport(): Promise<boolean> {
  const app = globalThis as {
    paseoDesktop?: { invoke?(command: string): Promise<{ appVersion?: unknown }> };
    expo?: { modules?: { ExponentConstants?: { manifest?: string | { version?: unknown } } } };
  };
  if (Platform.OS === "web") {
    const info = await app.paseoDesktop?.invoke?.("desktop_get_runtime_info");
    return supportsSidebarOverview(info?.appVersion);
  }
  const manifest = app.expo?.modules?.ExponentConstants?.manifest;
  const config = typeof manifest === "string" ? JSON.parse(manifest) : manifest;
  return supportsSidebarOverview(config?.version);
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
