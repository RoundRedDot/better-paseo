import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import { hostAppearancesRpc, publishHostAppearancesRpc } from "../../../shared/host-appearance-rpc";
import { addSync, deviceSet, nextSeq, offerShared } from "./host-appearance-hub";

// The set as sent is built where Paseo's list is read.
export { appearanceEntries } from "./host-badges";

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

/** A failed read or write of the stored id: nothing is sent under an id that may not last. (No `class`: legacy Hermes cannot compile one.) */
const unavailable = (what: string) => new Error(`device id ${what}`);

/** The stored id, or null where none is stored yet; rejects where storage failed. */
async function readStoredId(): Promise<string | null> {
  if (Platform.OS === "web") {
    const storage = globalThis.localStorage;
    // No storage at all (a sandbox): an id for this run only.
    if (!storage) return null;
    try {
      return storage.getItem(DEVICE_KEY);
    } catch {
      throw unavailable("read failed");
    }
  }
  const storage = nativeStorage();
  if (!storage) return null;
  return new Promise((resolve, reject) => {
    try {
      storage.multiGet([DEVICE_KEY], (errors, values) => {
        if (errors?.length) reject(unavailable("read failed"));
        else resolve(values?.[0]?.[1] ?? null);
      });
    } catch {
      reject(unavailable("read failed"));
    }
  });
}

/** Stores `id`; rejects where storage failed. */
async function storeId(id: string): Promise<void> {
  if (Platform.OS === "web") {
    const storage = globalThis.localStorage;
    if (!storage) return;
    try {
      storage.setItem(DEVICE_KEY, id);
    } catch {
      throw unavailable("write failed");
    }
    return;
  }
  const storage = nativeStorage();
  if (!storage) return;
  await new Promise<void>((resolve, reject) => {
    try {
      storage.multiSet([[DEVICE_KEY, id]], (errors) => (errors?.length ? reject(unavailable("write failed")) : resolve()));
    } catch {
      reject(unavailable("write failed"));
    }
  });
}

const usable = (id: string | null): id is string => typeof id === "string" && id.length >= 8 && id.length <= 80;

/**
 * This device's id, kept in its storage. One promise per JavaScript runtime:
 * Paseo runs this plugin once per host, and every copy must send under the
 * same id, or one could not clear what another sent. A storage failure
 * rejects, and the next call tries again: a fresh id after a failed read
 * would leave what the stored one sent beyond this device's reach. Where
 * there is no storage at all, the id lasts this run. After storing a new id
 * it reads the stored one back, so two pages starting at once settle on the
 * id that stayed.
 */
export function deviceId(): Promise<string> {
  const holder = globalThis as Record<string, unknown>;
  const existing = holder[DEVICE_GLOBAL] as Promise<string> | undefined;
  if (existing) return existing;
  const next = (async () => {
    const stored = await readStoredId();
    if (usable(stored)) return stored;
    const fresh = randomId();
    await storeId(fresh);
    const kept = await readStoredId();
    // No storage: nothing to read back.
    if (kept === null) return fresh;
    if (usable(kept)) return kept;
    throw unavailable("did not stay");
  })();
  holder[DEVICE_GLOBAL] = next;
  next.catch(() => {
    if (holder[DEVICE_GLOBAL] === next) delete holder[DEVICE_GLOBAL];
  });
  return next;
}

/** Test seam: forget the id this runtime holds. */
export function resetDeviceIdForTests(): void {
  delete (globalThis as Record<string, unknown>)[DEVICE_GLOBAL];
}

/**
 * Shares through `client`'s host; returns the cleanup. Does nothing by
 * itself: it rides on the boards' reads of Paseo's list (`host-badges.ts`),
 * which run only while a board shows host badges, in any copy of this
 * plugin (`host-appearance-hub.ts`). Each read that finds this device's set
 * changed sends it; a board showing, or the page or app back in front while
 * one shows, sends a set the host has not taken yet (one that failed) and
 * asks for the shared set.
 */
export function startHostAppearanceSync(client: Pick<PluginClientContext, "rpc">, options: { device?: () => Promise<string> } = {}): () => void {
  let stopped = false;
  /** The set this host last took from this device, by key; null until one went through. */
  let sentKey: string | null = null;
  let sending = false;
  let sendAgain = false;
  let refreshedAt = -Infinity;
  const device = options.device ?? deviceId;

  const send = () => {
    if (stopped) return;
    // A change while a send is out is looked at when it returns, even one back to what this host took last.
    if (sending) {
      sendAgain = true;
      return;
    }
    // Before a good read of Paseo's list, an empty set would clear what this device sent before.
    const set = deviceSet();
    if (!set || set.key === sentKey) return;
    sending = true;
    let seq = 0;
    void Promise.resolve()
      .then(() => device())
      .then((id) => {
        // Numbered as it leaves: a refresh asked for while the id was read left earlier.
        seq = nextSeq();
        return client.rpc(publishHostAppearancesRpc, { device: id, entries: set.entries });
      })
      .then(
        (result) => {
          if (stopped) return;
          sentKey = set.key;
          refreshedAt = Date.now();
          if (Array.isArray(result?.entries)) offerShared(result.entries, seq);
        },
        // No stored device id, a host whose plugin has no sharing yet, or a dropped connection: the next change or showing sends again.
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
    let seq = 0;
    // Through a promise: a call that throws at once is a failed refresh, never the caller's error.
    void Promise.resolve()
      .then(() => {
        seq = nextSeq();
        return client.rpc(hostAppearancesRpc, {});
      })
      .then(
        (result) => {
          if (!stopped && Array.isArray(result?.entries)) offerShared(result.entries, seq);
        },
        () => {},
      );
  };

  const stopSync = addSync({
    changed: send,
    poke() {
      send();
      refresh();
    },
  });
  return () => {
    stopped = true;
    stopSync();
  };
}
