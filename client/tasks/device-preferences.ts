import { useEffect, useMemo, useSyncExternalStore } from "react";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import type { TasksSettings } from "../../shared/tasks-settings";
import { readDevicePreference, writeDevicePreference } from "../web";
import { createDeviceTasksStore, DEFAULT_CARD_TITLE_LINES, deviceBoardPreferences, type DeviceBoardPreferences, type DevicePreferenceStorage, type DeviceTasksStore } from "./device-store";
import { DEVICE_RUNTIME_VERSION } from "./device-runtime-version";
import { createDeviceSettingsAdapter, installDeviceSettings, LEGACY_BOARD_KEY, LEGACY_SIDEBAR_KEY, useDeviceSettingsBridge, type DeviceRecord } from "./device-settings";

interface NativeStorage {
  multiGet(keys: string[], done: (errors?: unknown[] | null, values?: [string, string | null][]) => void): void;
}

/** Use the same host-linked AsyncStorage module as the appearance reader, without a package import. */
function nativeStorage(): NativeStorage | null {
  let failure = false;
  let turbo: NativeStorage | null = null;
  try {
    turbo = (TurboModuleRegistry?.get?.("RNCAsyncStorage") ?? null) as NativeStorage | null;
  } catch {
    failure = true;
  }
  if (typeof turbo?.multiGet === "function") return turbo;
  if (turbo !== null) failure = true;

  let legacy: NativeStorage | null = null;
  try {
    legacy = (NativeModules?.RNCAsyncStorage ?? null) as NativeStorage | null;
  } catch {
    failure = true;
  }
  if (typeof legacy?.multiGet === "function") return legacy;
  if (legacy !== null) failure = true;

  if (failure) throw new Error("Could not read device Tasks preferences");
  return null;
}

async function readNative(key: string): Promise<string | null> {
  const storage = nativeStorage();
  // Hosts without RNCAsyncStorage (for example the experimental macOS GPUI client) have no legacy record to import.
  if (!storage) return null;
  return new Promise((resolve, reject) => {
    try {
      storage.multiGet([key], (errors, values) =>
        errors?.length ? reject(new Error("Could not read device Tasks preferences")) : resolve(values?.[0]?.[1] ?? null),
      );
    } catch {
      reject(new Error("Could not read device Tasks preferences"));
    }
  });
}

/**
 * Paseo's device settings. The old records are only read, once, to import them: another host
 * may still run an older plugin that keeps writing them, and the two must not overwrite each
 * other. Web keeps its own copy of the board for the shortcut at startup.
 */
function deviceSettingsStorage(receive: (board: string | null) => void): DevicePreferenceStorage {
  const web = Platform.OS === "web";
  const adapter = createDeviceSettingsAdapter({
    onBoard: receive,
    legacyBoard: async () => web ? readDevicePreference(LEGACY_BOARD_KEY) : readNative(LEGACY_BOARD_KEY),
    // Only web kept the sidebar across restarts.
    legacySidebar: async () => web ? readDevicePreference(LEGACY_SIDEBAR_KEY) : null,
    mirror(record: DeviceRecord) {
      if (!web || record.board === undefined) return;
      try {
        writeDevicePreference(STARTUP_COPY_KEY, JSON.stringify(record.board));
      } catch {
        // Storage full or blocked: the device settings still hold them.
      }
    },
  });
  installDeviceSettings(adapter);
  return adapter.storage;
}

/** The board's last saved device preferences on web, read before the settings hook reports; never read by an older plugin. */
const STARTUP_COPY_KEY = "paseo/better-chat/tasks/device-settings-copy/v1";

/** The web copy, else (before the first save) the old record it was imported from. */
function startupCopy(): string | null {
  return readDevicePreference(STARTUP_COPY_KEY) ?? readDevicePreference(LEGACY_BOARD_KEY);
}

/**
 * Every host's bundle on this device shares one store, when it carries the same store and
 * adapter code: the runtime is keyed by that code's version. A bundle of another version (a
 * host still on an older plugin, or the one a plugin update replaces) keeps its own and never
 * takes over another's objects, whose closures run other code. Two versions then write the
 * device settings like two windows: against the revision, by field, rereading on a conflict.
 * Bump `DEVICE_RUNTIME_VERSION` (device-runtime-version.ts) whenever the store or adapter changes.
 */
const RUNTIME_KEY = `__betterPaseoDeviceTasks_r${DEVICE_RUNTIME_VERSION}`;

interface DeviceRuntime {
  store: DeviceTasksStore;
  /** Whether the store reads Paseo's device settings: fixed for the runtime. */
  deviceSettings: boolean;
}

function runtime(): DeviceRuntime {
  const holder = globalThis as Record<string, unknown>;
  if (!holder[RUNTIME_KEY]) {
    const forTests = holder.__betterPaseoDeviceTasksStorageForTests as DevicePreferenceStorage | undefined;
    const deviceSettings = !forTests;
    if (forTests) installDeviceSettings(null);
    // On web the shortcut works from the copy before a hook reports the device settings.
    const provisional = deviceSettings && Platform.OS === "web" ? startupCopy : undefined;
    const storage = forTests ?? deviceSettingsStorage((board) => store.receive(board));
    const store = createDeviceTasksStore(storage, provisional);
    holder[RUNTIME_KEY] = { store, deviceSettings } satisfies DeviceRuntime;
  }
  return holder[RUNTIME_KEY] as DeviceRuntime;
}

export function deviceTasksStore(): DeviceTasksStore {
  return runtime().store;
}

/**
 * Keeps the device settings reported while nothing else reads the preferences.
 */
export function useDeviceSettingsReport(): void {
  // Fixed for the runtime, so the hook order never changes.
  if (runtime().deviceSettings) useDeviceSettingsBridge();
}

/**
 * Default entry count when the overview is off or unavailable.
 * Native compact layouts (phones) default to `"none"` so the hidden sidebar does
 * not hold background agent/workspace subscriptions on slow mobile links (#94);
 * users who still want counts on their phone can turn them on per device.
 */
export function defaultDeviceSidebarCount(shared: TasksSettings["sidebar"]["count"], compact = false, platform: string = Platform.OS): TasksSettings["sidebar"]["count"] {
  return compact && platform !== "web" ? "none" : shared;
}

export const DEFAULT_SIDEBAR_OVERVIEW = true;

/** One device-wide record, shared by this client's boards and settings pages, never by its daemon. */
export function useDeviceTasksPreferences(settings: TasksSettings | null, options?: { compact?: boolean; platform?: string }) {
  const { store, deviceSettings } = runtime();
  // Fixed for the runtime, so the hook order never changes.
  if (deviceSettings) useDeviceSettingsBridge();
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const compact = options?.compact ?? false;
  const platform = options?.platform ?? Platform.OS;
  useEffect(() => {
    if (settings) store.load(deviceBoardPreferences(settings.board));
  }, [store, settings]);
  const values = useMemo(() => {
    if (!settings) return null;
    const local = state.values;
    const sidebarCount = local?.sidebarCount ?? defaultDeviceSidebarCount(settings.sidebar.count, compact, platform);
    return {
      ...settings,
      board: {
        ...settings.board,
        ...(local ? { hideSubtasks: local.hideSubtasks, showArchived: local.showArchived, autoCollapseEmptyLanes: local.autoCollapseEmptyLanes, showEmptyGroups: local.showEmptyGroups, laneWidth: local.laneWidth } : {}),
      },
      sidebar: { count: sidebarCount },
    };
  }, [settings, state.values, compact, platform]);
  const sidebarOverview = state.ready && (state.values?.sidebarOverview ?? DEFAULT_SIDEBAR_OVERVIEW);
  return { ...state, settings: values, sidebarOverview, titleLines: state.values?.titleLines ?? DEFAULT_CARD_TITLE_LINES, update: store.update, restore: store.restore };
}
