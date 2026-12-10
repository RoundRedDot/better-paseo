import type { PluginClientContext } from "@getpaseo/plugin/client";
import { NativeModules, Platform, TurboModuleRegistry } from "react-native";
import { z } from "zod";
import { appearanceCounter, deviceIdSchema, deviceRecord, HOST_APPEARANCE_SEEN_MAX, hostAppearanceEntry, hostAppearancesRpc, publishHostAppearancesRpc, type DeviceRecord, type HostAppearanceEntry } from "../../../shared/host-appearance-rpc";
import { addSync, boardsShowing, deviceSet, dropSource, forgetAnswer, highestStamp, knownRecord, newSource, nextSeq, offerRecords, setSelf, type DeviceChoice } from "./host-appearance-hub";

// The set as sent is built where Paseo's list is read.
export { appearanceEntries } from "./host-badges";
import { readDeviceChoices } from "./host-badges";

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
/** The highest stamp any window of this device has seen: a change stamped in one goes above what another saw. */
const SEEN_KEY = "@better-paseo:host-appearance-seen";
const DEVICE_GLOBAL = "__betterPaseoDeviceId";
const RECORD_GLOBAL = "__betterPaseoHostAppearanceRecord_v2";
/** Read a host's records at most this often (a board showing, a focus, a change). */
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
    return withLock("better-paseo-device-id", async () => {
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

/**
 * Runs `make` under the page's lock `name`, where Web Locks exist (web and
 * desktop, where several windows share one storage); a phone has one runtime.
 */
function withLock<T>(name: string, make: () => Promise<T>): Promise<T> {
  let locks: LockManager | undefined;
  try {
    locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  } catch {
    locks = undefined;
  }
  return locks && typeof locks.request === "function" ? locks.request(name, make) : make();
}

// --- This device's record --------------------------------------------------

const storedRecord = z.object({ version: appearanceCounter, entries: z.array(hostAppearanceEntry) });
type Stamped = z.infer<typeof storedRecord>;

/** The same record: version and every field as stamped. */
const sameRecord = (a: Stamped, b: Stamped) => a.version === b.version && JSON.stringify(a.entries) === JSON.stringify(b.entries);

/**
 * The record for `set`. Stamps are counters, not times: a changed field,
 * and the record, take one above both the record's last version and every
 * stamp seen from other devices (`seen`), so a change made after seeing
 * another device's wins over it whatever the devices' clocks say, and no
 * time of day leaves the device. Fields as before keep their stamps; a set
 * as before keeps its version, so sending it again after a restart, or
 * from another window, changes nothing anywhere, unless `renew` asks for a
 * new version all the same.
 */
export function stampRecord(previous: Stamped | null, set: readonly DeviceChoice[], seen: number, renew = false): Stamped {
  const at = Math.max(previous?.version ?? 0, seen) + 1;
  const before = new Map((previous?.entries ?? []).map((entry) => [entry.serverId, entry]));
  let changed = renew || !previous || previous.entries.length !== set.length;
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
}

function recordHolder(): RecordHolder {
  const holder = globalThis as Record<string, unknown>;
  let current = holder[RECORD_GLOBAL] as RecordHolder | undefined;
  if (!current) {
    current = { chain: Promise.resolve() };
    holder[RECORD_GLOBAL] = current;
  }
  return current;
}

/**
 * This device's record for `set`, kept in its storage before it is sent:
 * the version and stamps must outlast a restart, or a set sent again would
 * look like a newer change. Read from storage each time, under the page's
 * lock: another window of this device may have changed it since. One at a
 * time per runtime; a storage failure rejects and sends nothing. The set is
 * read under the lock too (`readSet`): one read before it may be stale by
 * the time the lock is taken, after another window cleared a colour, and
 * stamped above that window's record it would bring the colour back; so is
 * the highest stamp seen (`seen`), which a host may raise meanwhile. The
 * record goes on from the newer of the stored one and this device's newest
 * record a host answered with (`fallback`): the stored one may be gone, or
 * behind one this device sent before it was lost, and a change stamped
 * below what a host holds would never reach it. A host holding another
 * record of this device under the same version (`held`, sent before the
 * storage was lost) gets a new version: it would take neither. The highest
 * stamp seen is kept in storage, for every window. `seen` and `own` are
 * asked once every read is done: a host may answer meanwhile. Null for a
 * device with no record anywhere and nothing set, or a read of the set that
 * failed: nothing to send.
 */
function recordFor(readSet: () => Promise<readonly DeviceChoice[] | null>, seen: () => number, own: () => Stamped | null, held: Stamped | null): Promise<Stamped | null> {
  const holder = recordHolder();
  const run = holder.chain.then(() =>
    withLock("better-paseo-host-appearance-record", async () => {
      const raw = await readStored(RECORD_KEY);
      let stored: Stamped | null = null;
      try {
        stored = raw === null ? null : storedRecord.parse(JSON.parse(raw));
      } catch {
        // A damaged record starts over, above every stamp seen.
        stored = null;
      }
      const set = await readSet();
      if (!set) return null;
      const seenStored = storedSeen(await readStored(SEEN_KEY));
      // Every read done: from here to the stamps nothing waits.
      const floor = Math.max(seen(), seenStored);
      // Lost or behind here (cleared storage, a damaged value): what a host holds from this device
      // goes on, so a clear still goes above the colours it sent before.
      const fallback = own();
      const previous = fallback && (!stored || fallback.version > stored.version) ? fallback : stored;
      let next: Stamped | null = null;
      if (previous || set.length > 0) {
        next = stampRecord(previous, set, floor);
        if (held && held.version >= next.version && !sameRecord(held, next)) next = stampRecord(next, set, Math.max(floor, held.version), true);
      }
      // Kept also where nothing is sent: another window may stamp a change next.
      if (floor > seenStored) await store(SEEN_KEY, String(floor));
      if (next && next !== stored) await store(RECORD_KEY, JSON.stringify(next));
      return next;
    }),
  );
  holder.chain = run.catch(() => {});
  return run;
}

/** The highest stamp a window of this device kept; 0 for none, or one past what is counted on from. */
function storedSeen(raw: string | null): number {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 && value <= HOST_APPEARANCE_SEEN_MAX ? value : 0;
}

/** Keeps the highest stamp seen for every window, as `recordFor` does; for a host's answer after the record was made. */
function keepSeen(seen: number): Promise<void> {
  const holder = recordHolder();
  const run = holder.chain.then(() =>
    withLock("better-paseo-host-appearance-record", async () => {
      if (seen > storedSeen(await readStored(SEEN_KEY))) await store(SEEN_KEY, String(seen));
    }),
  );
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
 * A host's records, less any that do not keep to the contract (a damaged
 * file, an older plugin's), or another device's that counts past what this
 * device counts on from: a change stamped above one would be past what a
 * host takes. This device's own (`self`) count on from its own changes.
 */
const usableRecords = (records: readonly unknown[], self: string): DeviceRecord[] =>
  records.filter((record): record is DeviceRecord => {
    if (!deviceRecord.safeParse(record).success) return false;
    const { device, version, entries } = record as DeviceRecord;
    return device === self || (version <= HOST_APPEARANCE_SEEN_MAX && entries.every((entry) => entry.colorAt <= HOST_APPEARANCE_SEEN_MAX && entry.iconAt <= HOST_APPEARANCE_SEEN_MAX));
  });

/**
 * Shares through `client`'s host; returns the cleanup. Does nothing by
 * itself: it rides on the boards' reads of Paseo's list (`host-badges.ts`),
 * which run only while a board is mounted, in any copy of this plugin
 * (`host-appearance-hub.ts`). Each read that finds this device's set
 * changed, a board showing, or the page or app back in front while one
 * shows, runs one pass: this host's records are read (at most every few
 * seconds), this device's record is stamped above what they show, and the
 * record goes to the host unless the host confirmed that version already.
 */
export function startHostAppearanceSync(client: Pick<PluginClientContext, "rpc">, options: { device?: () => Promise<string> } = {}): () => void {
  let stopped = false;
  /** This device's record as the host holds it, as it last said; null before it said, where it holds none, or after a send with no answer. */
  let held: Stamped | null = null;
  let running = false;
  let again = false;
  let listedAt = -Infinity;
  const device = options.device ?? deviceId;
  /** This host's answers, kept apart from other hosts' (`host-appearance-hub.ts`). */
  const source = newSource();

  /** Reads this host's records, unless it did so a moment ago. False where the host did not answer. */
  const list = async (id: string): Promise<boolean> => {
    const now = Date.now();
    if (now - listedAt < REFRESH_GAP_MS) return true;
    listedAt = now;
    const seq = nextSeq();
    try {
      const result = await client.rpc(hostAppearancesRpc, {});
      if (!stopped && Array.isArray(result?.records)) {
        const records = usableRecords(result.records, id);
        offerRecords(source, records, seq);
        // What the host holds of this device: a record it dropped (its device limit, a restored backup) goes again,
        // and one it holds already (after a restart here) does not.
        held = records.find((record) => record.device === id) ?? null;
      }
      return true;
    } catch {
      // A host that does not answer draws nothing it said before.
      if (!stopped) forgetAnswer(source);
      listedAt = -Infinity;
      return false;
    }
  };

  const pass = async () => {
    // Before a read of Paseo's list worked, an empty set would clear what this device sent before.
    if (!deviceSet()) return;
    const id = await device();
    // The last board closed meanwhile: the next one showing asks.
    if (stopped || !boardsShowing()) return;
    setSelf(id);
    if (!(await list(id)) || stopped || !boardsShowing()) return;
    // The set as it is now, stamped above every record seen.
    const own = () => {
      const known = knownRecord(id);
      return known && { version: known.version, entries: known.entries };
    };
    const record = await recordFor(readDeviceChoices, highestStamp, own, held);
    // Stopped while the record was kept (a reload): a newer copy sends now, and this one must not write over it.
    // The last board closed meanwhile: the next one showing sends it.
    if (!record || stopped || !boardsShowing() || (held && sameRecord(held, record))) return;
    const seq = nextSeq();
    let result: { records?: DeviceRecord[] } | undefined;
    try {
      result = await client.rpc(publishHostAppearancesRpc, { device: id, version: record.version, entries: record.entries });
    } catch (error) {
      // The host may have taken it before the connection dropped: what it holds is unknown, so the next pass sends it again.
      held = null;
      throw error;
    }
    if (stopped) return;
    held = record;
    if (result && Array.isArray(result.records)) {
      const records = usableRecords(result.records, id);
      offerRecords(source, records, seq);
      // Not kept as sent (the host's device limit, or another it holds): the next pass goes on from what it holds.
      held = records.find((each) => each.device === id) ?? null;
      // A stamp first seen here: another window stamps above it too.
      await keepSeen(highestStamp());
    }
  };

  const run = () => {
    if (stopped) return;
    // A change during a pass is looked at when it ends, even one back to what this host took last.
    if (running) {
      again = true;
      return;
    }
    running = true;
    // No stored device id or record, a host whose plugin has no sharing yet, or a dropped connection: the next pass tries again.
    void pass()
      .catch(() => {})
      .finally(() => {
        running = false;
        // A change that came while the last board closed waits for the next one, which pokes every sync.
        const rerun = again && !stopped && boardsShowing();
        again = false;
        if (rerun) run();
      });
  };

  const stopSync = addSync({ changed: run, poke: run });
  return () => {
    stopped = true;
    stopSync();
    dropSource(source);
  };
}
