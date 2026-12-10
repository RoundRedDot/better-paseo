import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import { z } from "zod";
import { deviceIdSchema, hostAppearanceEntry, hostAppearancesRpc, publishHostAppearancesRpc, type DeviceRecord, type HostAppearanceEntry } from "../../../shared/host-appearance-rpc";
import { addSync, deviceSet, dropSource, newSource, nextSeq, offerRecords, setSelf, type DeviceChoice } from "./host-appearance-hub";

// The set as sent is built where Paseo's list is read.
export { appearanceEntries } from "./host-badges";

/**
 * Shares this device's host colours and icons with the user's other devices
 * through the board's hosts (`host-appearance-rpc.ts`): Paseo keeps them on
 * the device that set them. Each host whose board this plugin runs on gets
 * the device's record when it changes, and hands back every device's; a
 * host this device left at Paseo's default then shows another device's
 * colour and icon (`host-badges.ts`). Nothing but server ids, colour and
 * icon names, stamps from this device's clock, and a random device id ever
 * leaves the device.
 */

const DEVICE_KEY = "@better-paseo:device-id";
const RECORD_KEY = "@better-paseo:host-appearance-record";
const DEVICE_GLOBAL = "__betterPaseoDeviceId";
const RECORD_GLOBAL = "__betterPaseoHostAppearanceRecord_v1";
/** Ask a host for the records at most this often (a board showing, a focus). */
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

/** A failed read or write of this device's storage: nothing is sent that may not last. (No `class`: legacy Hermes cannot compile one.) */
const unavailable = (what: string) => new Error(`device storage ${what}`);

/** Test seam: the device's storage, in place of the page's or the app's. */
interface TestStorage {
  get(key: string): string | null | Promise<string | null>;
  set(key: string, value: string): void | Promise<void>;
}
let storageOverride: TestStorage | null = null;
export function setDeviceStorageForTests(storage: TestStorage | null): void {
  storageOverride = storage;
}

/** A stored value, or null where none is stored; rejects where there is no storage or it failed. */
async function readStored(key: string): Promise<string | null> {
  if (storageOverride) return storageOverride.get(key);
  if (Platform.OS === "web") {
    const storage = globalThis.localStorage;
    // No storage at all (a sandbox): an id would not outlast the run, and what it sent could never be cleared.
    if (!storage) throw unavailable("missing");
    try {
      return storage.getItem(key);
    } catch {
      throw unavailable("read failed");
    }
  }
  const storage = nativeStorage();
  if (!storage) throw unavailable("missing");
  return new Promise((resolve, reject) => {
    try {
      storage.multiGet([key], (errors, values) => {
        const row = values?.find((each) => each?.[0] === key);
        if (errors?.length || !row) reject(unavailable("read failed"));
        else resolve(row[1] ?? null);
      });
    } catch {
      reject(unavailable("read failed"));
    }
  });
}

/** Stores a value; rejects where there is no storage or it failed. */
async function store(key: string, value: string): Promise<void> {
  if (storageOverride) return storageOverride.set(key, value);
  if (Platform.OS === "web") {
    const storage = globalThis.localStorage;
    if (!storage) throw unavailable("missing");
    try {
      storage.setItem(key, value);
    } catch {
      throw unavailable("write failed");
    }
    return;
  }
  const storage = nativeStorage();
  if (!storage) throw unavailable("missing");
  await new Promise<void>((resolve, reject) => {
    try {
      storage.multiSet([[key, value]], (errors) => (errors?.length ? reject(unavailable("write failed")) : resolve()));
    } catch {
      reject(unavailable("write failed"));
    }
  });
}

const usable = (id: string | null): id is string => deviceIdSchema.safeParse(id).success;

/**
 * This device's id, kept in its storage. One promise per JavaScript runtime:
 * Paseo runs this plugin once per host, and every copy must send under the
 * same id. A storage failure rejects, and the next call tries again: a
 * fresh id after a failed read would leave what the stored one sent beyond
 * this device's reach. Only an id of the shape this code makes is used, so
 * nothing else stored under the key is ever sent. The first id is made
 * under the page's lock where there is one, so two windows of a fresh
 * install make one between them.
 */
export function deviceId(): Promise<string> {
  const holder = globalThis as Record<string, unknown>;
  const existing = holder[DEVICE_GLOBAL] as Promise<string> | undefined;
  if (existing) return existing;
  const next = (async () => {
    const stored = await readStored(DEVICE_KEY);
    if (usable(stored)) return stored;
    return withDeviceLock(async () => {
      const again = await readStored(DEVICE_KEY);
      if (usable(again)) return again;
      await store(DEVICE_KEY, randomId());
      const kept = await readStored(DEVICE_KEY);
      if (usable(kept)) return kept;
      throw unavailable("did not keep the id");
    });
  })();
  holder[DEVICE_GLOBAL] = next;
  next.catch(() => {
    if (holder[DEVICE_GLOBAL] === next) delete holder[DEVICE_GLOBAL];
  });
  return next;
}

interface LockManager {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/** Runs `make` under the page's lock for the id, where Web Locks exist (web and desktop); on a phone there is one runtime. */
function withDeviceLock<T>(make: () => Promise<T>): Promise<T> {
  let locks: LockManager | undefined;
  try {
    locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  } catch {
    locks = undefined;
  }
  return locks && typeof locks.request === "function" ? locks.request("better-paseo-device-id", make) : make();
}

// --- This device's record --------------------------------------------------

const storedRecord = z.object({ version: z.number(), entries: z.array(hostAppearanceEntry) });
type Stamped = z.infer<typeof storedRecord>;

/**
 * The record for `set`: fields as before keep their stamps, changed ones
 * take `now` (never before the last version, so a clock set back still
 * moves forward); a set as before keeps its version, so sending it again
 * after a restart changes nothing anywhere.
 */
export function stampRecord(previous: Stamped | null, set: readonly DeviceChoice[], now: number): Stamped {
  const at = Math.max(now, (previous?.version ?? 0) + 1);
  const before = new Map((previous?.entries ?? []).map((entry) => [entry.serverId, entry]));
  let changed = !previous || previous.entries.length !== set.length;
  const entries: HostAppearanceEntry[] = set.map(({ serverId, color, icon }) => {
    const held = before.get(serverId);
    const sameColor = held !== undefined && held.color === color;
    const sameIcon = held !== undefined && held.icon === icon;
    if (!sameColor || !sameIcon) changed = true;
    return { serverId, color, icon, colorAt: sameColor ? held.colorAt : at, iconAt: sameIcon ? held.iconAt : at };
  });
  return changed ? { version: at, entries } : previous!;
}

interface RecordHolder {
  chain: Promise<unknown>;
  record: Stamped | null;
  loaded: boolean;
}

function recordHolder(): RecordHolder {
  const holder = globalThis as Record<string, unknown>;
  let current = holder[RECORD_GLOBAL] as RecordHolder | undefined;
  if (!current) {
    current = { chain: Promise.resolve(), record: null, loaded: false };
    holder[RECORD_GLOBAL] = current;
  }
  return current;
}

/**
 * This device's record for `set`, kept in its storage before it is sent:
 * the version and stamps must outlast a restart, or a device sending its
 * unchanged set again would look like a newer change. One at a time per
 * runtime; a storage failure rejects and sends nothing.
 */
function recordFor(set: readonly DeviceChoice[]): Promise<Stamped> {
  const holder = recordHolder();
  const run = holder.chain.then(async () => {
    if (!holder.loaded) {
      const raw = await readStored(RECORD_KEY);
      let parsed: Stamped | null = null;
      try {
        parsed = raw === null ? null : storedRecord.parse(JSON.parse(raw));
      } catch {
        // A damaged record starts over: every field is stamped now, which is later than anything it held.
        parsed = null;
      }
      holder.record = parsed;
      holder.loaded = true;
    }
    const next = stampRecord(holder.record, set, Date.now());
    if (next !== holder.record) {
      await store(RECORD_KEY, JSON.stringify(next));
      holder.record = next;
    }
    return next;
  });
  holder.chain = run.catch(() => {});
  return run;
}

/** Test seam: forget the id and the record this runtime holds. */
export function resetDeviceIdForTests(): void {
  delete (globalThis as Record<string, unknown>)[DEVICE_GLOBAL];
  delete (globalThis as Record<string, unknown>)[RECORD_GLOBAL];
  storageOverride = null;
}

// --- The sync ------------------------------------------------------------

/**
 * Shares through `client`'s host; returns the cleanup. Does nothing by
 * itself: it rides on the boards' reads of Paseo's list (`host-badges.ts`),
 * which run only while a board shows, in any copy of this plugin
 * (`host-appearance-hub.ts`). Each read that finds this device's set
 * changed sends it; a board showing, or the page or app back in front while
 * one shows, sends a record the host has not taken yet (one that failed)
 * and asks for the records.
 */
export function startHostAppearanceSync(client: Pick<PluginClientContext, "rpc">, options: { device?: () => Promise<string> } = {}): () => void {
  let stopped = false;
  /** The set this host last took from this device, by key; null until one went through. */
  let sentKey: string | null = null;
  let sending = false;
  let sendAgain = false;
  let refreshedAt = -Infinity;
  const device = options.device ?? deviceId;
  /** This host's answers, kept apart from other hosts' (`host-appearance-hub.ts`). */
  const source = newSource();

  const send = () => {
    if (stopped) return;
    // A change while a send is out is looked at when it returns, even one back to what this host took last.
    if (sending) {
      sendAgain = true;
      return;
    }
    // Before a read of Paseo's list worked, an empty set would clear what this device sent before.
    const first = deviceSet();
    if (!first || first.key === sentKey) return;
    sending = true;
    let seq = 0;
    let sent: { key: string } | null = null;
    void Promise.resolve()
      .then(() => device())
      .then(async (id) => {
        setSelf(id);
        // The set as it is now, not as it was when the id was asked for.
        const set = deviceSet();
        if (stopped || !set || set.key === sentKey) return null;
        const record = await recordFor(set.entries);
        // Stopped while the record was kept (a reload): a newer copy sends now, and this one must not write over it.
        if (stopped) return null;
        // Numbered as it leaves: a refresh asked for while the record was made left earlier.
        seq = nextSeq();
        sent = set;
        const message: DeviceRecord = { device: id, version: record.version, entries: record.entries };
        return client.rpc(publishHostAppearancesRpc, message);
      })
      .then(
        (result) => {
          if (stopped || !result || !sent) return;
          sentKey = sent.key;
          refreshedAt = Date.now();
          if (Array.isArray(result.records)) offerRecords(source, result.records, seq);
        },
        // No stored device id or record, a host whose plugin has no sharing yet, or a dropped connection. The
        // host may have taken the record before the connection dropped: what it holds is unknown, so the next
        // change or showing sends the whole record again, even one equal to what it took before.
        () => {
          if (sent) sentKey = null;
        },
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
          if (!stopped && Array.isArray(result?.records)) offerRecords(source, result.records, seq);
        },
        () => {},
      );
    // This device's own records drop out of what it draws once its id is known.
    void device().then(setSelf, () => {});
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
    dropSource(source);
  };
}
