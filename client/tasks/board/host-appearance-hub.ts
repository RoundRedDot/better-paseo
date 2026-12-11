import { HOST_APPEARANCE_SEEN_MAX, type DeviceRecord } from "../../../shared/host-appearance-rpc";

/**
 * What the copies of this plugin in one JavaScript runtime share about host
 * colours (`host-appearance-sync.ts`). Paseo evaluates the plugin once per
 * configured host, and each copy has its own modules: a board shown by one
 * copy reads Paseo's host list there, yet every host's sync must send the
 * set it found, and every copy's board must draw what any host handed back.
 * So the set, the syncs and the hosts' answers live on `globalThis`, under a
 * versioned key: a copy with another shape keeps to its own.
 */

/** A host's colour and icon as this device set them; null where it left Paseo's default. */
export interface DeviceChoice {
  serverId: string;
  color: string | null;
  icon: string | null;
}

export interface HubSync {
  /** This device's set changed: send it. */
  changed(): void;
  /** A board showed, or came back to the front: send a set the host has not taken, and ask for the records. */
  poke(): void;
}

interface Hub {
  /** This device's set, from the latest read of Paseo's list (by the order reads began) that worked; null before one. */
  entries: DeviceChoice[] | null;
  key: string | null;
  /** Order numbers of reads, as they begin, and the latest taken. */
  reads: number;
  readTaken: number;
  syncs: Set<HubSync>;
  /** Each host's last answer, by the sync that asked, with the order number of the request it answered. */
  answers: Map<number, { seq: number; records: DeviceRecord[] }>;
  sources: number;
  /** Order numbers for requests, in the order they leave. */
  seq: number;
  /** This device's id once known: its own records are not another device's choices, and nothing is drawn before. */
  self: string | null;
  /** Each device's newest record seen in this runtime, from any host, also one that has gone since. */
  known: Map<string, DeviceRecord>;
  watchers: Set<(entries: DeviceChoice[]) => void>;
  /** Boards showing, in any copy. */
  boards: number;
}

const HUB_KEY = "__betterPaseoHostAppearanceHub_v4";

function hub(): Hub {
  const holder = globalThis as Record<string, unknown>;
  let current = holder[HUB_KEY] as Hub | undefined;
  if (!current) {
    current = { entries: null, key: null, reads: 0, readTaken: 0, syncs: new Set(), answers: new Map(), sources: 0, seq: 0, self: null, known: new Map(), watchers: new Set(), boards: 0 };
    holder[HUB_KEY] = current;
  }
  return current;
}

/** This device's set as last read, or null before a read that worked. */
export function deviceSet(): { entries: DeviceChoice[]; key: string } | null {
  const current = hub();
  return current.entries && current.key !== null ? { entries: current.entries, key: current.key } : null;
}

/** The order number of a read of Paseo's list beginning now. */
export function beginRead(): number {
  return ++hub().reads;
}

/**
 * Takes a read's set, unless a read that began later was taken already: a
 * slow read in one copy must not put back what another copy read since.
 * Tells every sync when the set changed while a board shows: a read that
 * ends after the last board closed sends nothing (the next board showing
 * pokes the syncs, which read the set again).
 */
export function setDeviceSet(entries: DeviceChoice[], read: number): void {
  const current = hub();
  if (read <= current.readTaken) return;
  current.readTaken = read;
  const key = JSON.stringify(entries);
  if (key === current.key) return;
  current.entries = entries;
  current.key = key;
  if (current.boards === 0) return;
  for (const sync of [...current.syncs]) sync.changed();
}

/**
 * Adds a host's sync; returns the cleanup. One that comes up while a board
 * shows (a host's plugin loading late) syncs at once: no read or showing
 * may come to tell it.
 */
export function addSync(sync: HubSync): () => void {
  const current = hub();
  current.syncs.add(sync);
  if (current.boards > 0) sync.poke();
  return () => {
    current.syncs.delete(sync);
  };
}

export function pokeSyncs(): void {
  for (const sync of [...hub().syncs]) sync.poke();
}

/** Whether a board shows, in any copy: a sync sends nothing once the last one closed. */
export function boardsShowing(): boolean {
  return hub().boards > 0;
}

/** A board showing; returns the cleanup. */
export function boardShown(): () => void {
  const current = hub();
  current.boards += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    current.boards -= 1;
  };
}

/** A new id for a sync's answers. */
export function newSource(): number {
  return ++hub().sources;
}

/** The order number of a request leaving now. */
export function nextSeq(): number {
  return ++hub().seq;
}

/** This device's id, once read: its records drop out of the shared set. */
export function setSelf(device: string): void {
  const current = hub();
  if (current.self === device) return;
  current.self = device;
  notify(current);
}

/**
 * The highest stamp any record seen carries (its version: no field is
 * stamped above it), a change made now being stamped above it. A record
 * past `HOST_APPEARANCE_SEEN_MAX` (a damaged one; counters go up by one per
 * change) is drawn but not counted on from: a stamp above it could be past
 * what a host takes.
 */
export function highestStamp(): number {
  let highest = 0;
  for (const record of hub().known.values()) if (record.version <= HOST_APPEARANCE_SEEN_MAX) highest = Math.max(highest, record.version);
  return highest;
}

/** The newest record of `device` any host answered with in this runtime. */
export function knownRecord(device: string): DeviceRecord | null {
  return hub().known.get(device) ?? null;
}

/** Devices whose newest record is remembered at most; the hosts keep fewer. */
const KNOWN_MAX = 200;

/**
 * The other devices' choices, from the hosts answering now. Each device's
 * newest record seen, from whichever host and even one that has gone
 * since, is its set (a host missing from it was cleared there); a device
 * no answering host holds draws nothing. Then for each field, the device
 * that changed it last and left a value wins: stamps are counters that
 * each change sets above every stamp its device had seen, ties going to
 * the higher device id. Nothing is drawn before this device knows its
 * own id: its own records must not pass for another device's.
 */
function merged(current: Hub): DeviceChoice[] {
  if (current.self === null) return [];
  const latest = new Map<string, DeviceRecord>();
  for (const answer of current.answers.values()) {
    for (const record of answer.records) {
      if (record.device === current.self) continue;
      // The newest among the answers and what was seen before; `known` may have let an old device go.
      const held = latest.get(record.device) ?? current.known.get(record.device);
      latest.set(record.device, held && held.version >= record.version ? held : record);
    }
  }
  type Field = { value: string | null; at: number; by: string };
  const hosts = new Map<string, { color: Field; icon: Field }>();
  const newer = (field: Field, value: string | null, at: number, by: string) => value !== null && (field.value === null || at > field.at || (at === field.at && by > field.by));
  for (const record of latest.values()) {
    for (const entry of record.entries) {
      const held = hosts.get(entry.serverId) ?? { color: { value: null, at: 0, by: "" }, icon: { value: null, at: 0, by: "" } };
      if (newer(held.color, entry.color, entry.colorAt, record.device)) held.color = { value: entry.color, at: entry.colorAt, by: record.device };
      if (newer(held.icon, entry.icon, entry.iconAt, record.device)) held.icon = { value: entry.icon, at: entry.iconAt, by: record.device };
      hosts.set(entry.serverId, held);
    }
  }
  return [...hosts]
    .filter(([, host]) => host.color.value !== null || host.icon.value !== null)
    .map(([serverId, host]) => ({ serverId, color: host.color.value, icon: host.icon.value }));
}

function notify(current: Hub): void {
  const entries = merged(current);
  for (const watch of [...current.watchers]) watch(entries);
}

/**
 * Takes a host's answer, unless that host already answered a later request:
 * an answer can arrive after one to a request sent later, and must not
 * bring back what that one replaced.
 */
export function offerRecords(source: number, records: DeviceRecord[], seq: number): void {
  const current = hub();
  const held = current.answers.get(source);
  if (held && seq <= held.seq) return;
  current.answers.set(source, { seq, records });
  for (const record of records) {
    const seen = current.known.get(record.device);
    if (!seen || record.version > seen.version) current.known.set(record.device, record);
  }
  if (current.known.size > KNOWN_MAX) {
    const oldest = [...current.known.values()].sort((a, b) => a.version - b.version).slice(0, current.known.size - KNOWN_MAX);
    for (const record of oldest) current.known.delete(record.device);
  }
  notify(current);
}

/** A host that did not answer: what it said before goes, so a board with no host answering draws the defaults. */
export function forgetAnswer(source: number): void {
  dropSource(source);
}

/** A sync stopped: its host's answer goes. */
export function dropSource(source: number): void {
  const current = hub();
  if (current.answers.delete(source)) notify(current);
}

/** Calls `watch` with the shared set now (empty when no host answered), then with each change; returns the cleanup. */
export function watchShared(watch: (entries: DeviceChoice[]) => void): () => void {
  const current = hub();
  current.watchers.add(watch);
  watch(merged(current));
  return () => {
    current.watchers.delete(watch);
  };
}

/** Test seam: forget everything shared. */
export function resetHostAppearanceHubForTests(): void {
  delete (globalThis as Record<string, unknown>)[HUB_KEY];
}
