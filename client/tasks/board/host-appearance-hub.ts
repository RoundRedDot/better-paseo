import type { HostAppearanceEntry } from "../../../shared/host-appearance-rpc";

/**
 * What the copies of this plugin in one JavaScript runtime share about host
 * colours (`host-appearance-sync.ts`). Paseo evaluates the plugin once per
 * configured host, and each copy has its own modules: a board shown by one
 * copy reads Paseo's host list there, yet every host's sync must send the
 * set it found, and every copy's board must draw what any host handed back.
 * So the set, the syncs and the shared answer live on `globalThis`, under a
 * versioned key: a copy with another shape keeps to its own.
 */
export interface HubSync {
  /** This device's set changed: send it. */
  changed(): void;
  /** A board showed, or came back to the front: send a set the host has not taken, and ask for the shared one. */
  poke(): void;
}

interface Hub {
  /** This device's set, from the last good read of Paseo's list by any copy; null before one. */
  entries: HostAppearanceEntry[] | null;
  key: string | null;
  syncs: Set<HubSync>;
  /** The shared set last taken, and the order number of the request it answered. */
  shared: HostAppearanceEntry[] | null;
  sharedSeq: number;
  /** Order numbers for requests, in the order they leave. */
  seq: number;
  watchers: Set<(entries: HostAppearanceEntry[]) => void>;
}

const HUB_KEY = "__betterPaseoHostAppearanceHub_v1";

function hub(): Hub {
  const holder = globalThis as Record<string, unknown>;
  let current = holder[HUB_KEY] as Hub | undefined;
  if (!current) {
    current = { entries: null, key: null, syncs: new Set(), shared: null, sharedSeq: 0, seq: 0, watchers: new Set() };
    holder[HUB_KEY] = current;
  }
  return current;
}

/** This device's set as last read, or null before a good read. */
export function deviceSet(): { entries: HostAppearanceEntry[]; key: string } | null {
  const current = hub();
  return current.entries && current.key !== null ? { entries: current.entries, key: current.key } : null;
}

/** Takes a good read's set; tells every sync when it changed. */
export function setDeviceSet(entries: HostAppearanceEntry[]): void {
  const current = hub();
  const key = JSON.stringify(entries);
  if (key === current.key) return;
  current.entries = entries;
  current.key = key;
  for (const sync of [...current.syncs]) sync.changed();
}

export function addSync(sync: HubSync): () => void {
  const current = hub();
  current.syncs.add(sync);
  return () => {
    current.syncs.delete(sync);
  };
}

export function pokeSyncs(): void {
  for (const sync of [...hub().syncs]) sync.poke();
}

/** The order number of a request leaving now. */
export function nextSeq(): number {
  return ++hub().seq;
}

/**
 * Takes a host's answer, unless an answer to a later request was taken: an
 * answer can arrive after one to a request sent later (another host, or a
 * slower call), and must not bring back what that one cleared.
 */
export function offerShared(entries: HostAppearanceEntry[], seq: number): void {
  const current = hub();
  if (seq <= current.sharedSeq) return;
  current.sharedSeq = seq;
  current.shared = entries;
  for (const watch of [...current.watchers]) watch(entries);
}

/** Calls `watch` with the shared set taken so far, then with each one taken; returns the cleanup. */
export function watchShared(watch: (entries: HostAppearanceEntry[]) => void): () => void {
  const current = hub();
  current.watchers.add(watch);
  if (current.shared) watch(current.shared);
  return () => {
    current.watchers.delete(watch);
  };
}

/** Test seam: forget everything shared. */
export function resetHostAppearanceHubForTests(): void {
  delete (globalThis as Record<string, unknown>)[HUB_KEY];
}
