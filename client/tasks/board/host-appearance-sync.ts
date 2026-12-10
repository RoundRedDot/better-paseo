import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import { hostAppearancesRpc, publishHostAppearancesRpc, type HostAppearanceEntry } from "../../../shared/host-appearance-rpc";
import { addSharedHostAppearanceSync, hostChoices, onHostChoices, setSharedHostAppearances, type HostAppearanceChoice } from "./host-badges";

/**
 * Shares this device's host colours and icons with the user's other devices
 * through the board's host (`host-appearance-rpc.ts`): Paseo keeps them on
 * the device that set them. Each host whose board this plugin runs on gets
 * the device's set when it changes, and hands back what every device set;
 * a host this device left at Paseo's default then shows another device's
 * colour and icon (`host-badges.ts`). Nothing but server ids, colour and
 * icon names, and a random device id ever leaves the device.
 */

const DEVICE_KEY = "@better-paseo:device-id";
const DEVICE_GLOBAL = "__betterPaseoDeviceId";
/** Ask a host for the shared set at most this often (a board showing, a focus). */
const REFRESH_GAP_MS = 5_000;

interface NativeStorage {
  multiGet(keys: string[], done: (errors?: unknown[] | null, values?: [string, string | null][]) => void): void;
  multiSet(values: [string, string][], done: (errors?: unknown[] | null) => void): void;
}

function nativeStorage(): NativeStorage | null {
  try {
    const storage = (TurboModuleRegistry.get("RNCAsyncStorage") ?? NativeModules.RNCAsyncStorage) as NativeStorage | null;
    return storage && typeof storage.multiGet === "function" && typeof storage.multiSet === "function" ? storage : null;
  } catch {
    return null;
  }
}

function randomId(): string {
  let id = "";
  for (let index = 0; index < 24; index += 1) id += Math.floor(Math.random() * 16).toString(16);
  return id;
}

async function readStoredId(): Promise<string | null> {
  if (Platform.OS === "web") {
    try {
      return globalThis.localStorage?.getItem(DEVICE_KEY) ?? null;
    } catch {
      return null;
    }
  }
  const storage = nativeStorage();
  if (!storage) return null;
  return new Promise((resolve) => storage.multiGet([DEVICE_KEY], (errors, values) => resolve(errors?.length ? null : values?.[0]?.[1] ?? null)));
}

async function storeId(id: string): Promise<void> {
  if (Platform.OS === "web") {
    try {
      globalThis.localStorage?.setItem(DEVICE_KEY, id);
    } catch {
      // Storage blocked: the id lasts this run only.
    }
    return;
  }
  const storage = nativeStorage();
  if (!storage) return;
  await new Promise<void>((resolve) => storage.multiSet([[DEVICE_KEY, id]], () => resolve()));
}

/**
 * This device's id, kept in its storage. One promise per JavaScript runtime:
 * Paseo runs this plugin once per host, and every copy must send under the
 * same id, or one could not clear what another sent.
 */
export function deviceId(): Promise<string> {
  const holder = globalThis as Record<string, unknown>;
  const existing = holder[DEVICE_GLOBAL] as Promise<string> | undefined;
  if (existing) return existing;
  const next = (async () => {
    const stored = await readStoredId().catch(() => null);
    if (stored && stored.length >= 8) return stored;
    const id = randomId();
    await storeId(id).catch(() => {});
    return id;
  })();
  holder[DEVICE_GLOBAL] = next;
  return next;
}

/** The device's set as sent: hosts with a colour or an icon chosen, in server id order. */
export function appearanceEntries(choices: ReadonlyMap<string, HostAppearanceChoice>): HostAppearanceEntry[] {
  return [...choices]
    .filter(([, choice]) => choice.color !== null || choice.icon !== null)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([serverId, choice]) => ({ serverId, color: choice.color, icon: choice.icon }));
}

/**
 * Shares through `client`'s host; returns the cleanup. Does nothing by
 * itself: it rides on the board's reads of Paseo's list (`host-badges.ts`),
 * which run only while a board shows host badges. Each read that finds this
 * device's set changed sends it; a board showing, or a focus while one
 * shows, sends a set the host has not taken yet (one that failed) and asks
 * for the shared set.
 */
export function startHostAppearanceSync(client: Pick<PluginClientContext, "rpc">, options: { device?: () => Promise<string> } = {}): () => void {
  let stopped = false;
  /** The set this host last took from this device, as sent; null until one went through. */
  let sentKey: string | null = null;
  let sending = false;
  let sendAgain = false;
  let refreshedAt = -Infinity;
  const device = options.device ?? deviceId;

  const send = () => {
    const choices = hostChoices();
    // Before Paseo's list is read, an empty set would clear what this device sent before.
    if (stopped || !choices) return;
    const entries = appearanceEntries(choices);
    const key = JSON.stringify(entries);
    if (key === sentKey) return;
    if (sending) {
      sendAgain = true;
      return;
    }
    sending = true;
    void device()
      .then((id) => client.rpc(publishHostAppearancesRpc, { device: id, entries }))
      .then(
        (result) => {
          if (stopped) return;
          sentKey = key;
          refreshedAt = Date.now();
          if (Array.isArray(result?.entries)) setSharedHostAppearances(result.entries);
        },
        // A host whose plugin has no sharing yet, or a dropped connection: the next change or showing sends again.
        () => {},
      )
      .finally(() => {
        sending = false;
        if (sendAgain && !stopped) {
          sendAgain = false;
          send();
        }
      });
  };

  const refresh = () => {
    if (stopped) return;
    const now = Date.now();
    if (now - refreshedAt < REFRESH_GAP_MS) return;
    refreshedAt = now;
    // Through a promise: a call that throws at once is a failed refresh, never the caller's error.
    void Promise.resolve().then(() => client.rpc(hostAppearancesRpc, {})).then(
      (result) => {
        if (!stopped && Array.isArray(result?.entries)) setSharedHostAppearances(result.entries);
      },
      () => {},
    );
  };

  const stopWatching = onHostChoices(send);
  const stopPokes = addSharedHostAppearanceSync(() => {
    send();
    refresh();
  });
  return () => {
    stopped = true;
    stopWatching();
    stopPokes();
  };
}
