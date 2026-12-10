import type { HostAppearanceEntry } from "../../../shared/host-appearance-rpc";

/**
 * What the copies of this plugin in one JavaScript runtime share about host
 * colours (`host-appearance-sync.ts`). Paseo evaluates the plugin once per
 * configured host, and each copy has its own modules: a board shown by one
 * copy reads Paseo's host list there, yet every host's sync must send the
 * set it found, and every copy's board must draw what any host handed back.
 * So the set, the syncs and the hosts' answers live on `globalThis`, under a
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
  /** Each host's last answer, by the sync that asked, with the order number of the request it answered. */
  answers: Map<number, { seq: number; entries: HostAppearanceEntry[] }>;
  sources: number;
  /** Order numbers for requests, in the order they leave. */
  seq: number;
  watchers: Set<(entries: HostAppearanceEntry[]) => void>;
  /** Boards showing host badges, in any copy. */
  boards: number;
}

const HUB_KEY = "__betterPaseoHostAppearanceHub_v2";

function hub(): Hub {
  const holder = globalThis as Record<string, unknown>;
  let current = holder[HUB_KEY] as Hub | undefined;
  if (!current) {
    current = { entries: null, key: null, syncs: new Set(), answers: new Map(), sources: 0, seq: 0, watchers: new Set(), boards: 0 };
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

/** A board showing host badges; returns the cleanup. */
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

/**
 * The hosts' answers as one set. The hosts keep separate stores, which can
 * differ while a device could reach one and not another: for each field,
 * the value a host stamped latest wins.
 */
function merged(current: Hub): HostAppearanceEntry[] {
  const hosts = new Map<string, { serverId: string; color: string | null; icon: string | null; colorAt: number; iconAt: number }>();
  for (const answer of current.answers.values()) {
    for (const entry of answer.entries) {
      const held = hosts.get(entry.serverId) ?? { serverId: entry.serverId, color: null, icon: null, colorAt: -Infinity, iconAt: -Infinity };
      const colorAt = entry.colorAt ?? 0;
      const iconAt = entry.iconAt ?? 0;
      if (entry.color !== null && colorAt > held.colorAt) {
        held.color = entry.color;
        held.colorAt = colorAt;
      }
      if (entry.icon !== null && iconAt > held.iconAt) {
        held.icon = entry.icon;
        held.iconAt = iconAt;
      }
      hosts.set(entry.serverId, held);
    }
  }
  return [...hosts.values()].map(({ serverId, color, icon }) => ({ serverId, color, icon }));
}

function notify(current: Hub): void {
  const entries = merged(current);
  for (const watch of [...current.watchers]) watch(entries);
}

/**
 * Takes a host's answer, unless that host already answered a later request:
 * an answer can arrive after one to a request sent later, and must not
 * bring back what that one cleared.
 */
export function offerShared(source: number, entries: HostAppearanceEntry[], seq: number): void {
  const current = hub();
  const held = current.answers.get(source);
  if (held && seq <= held.seq) return;
  current.answers.set(source, { seq, entries });
  notify(current);
}

/** A sync stopped: its host's answer goes. */
export function dropSource(source: number): void {
  const current = hub();
  if (current.answers.delete(source)) notify(current);
}

/** Calls `watch` with the shared set taken so far, then with each change; returns the cleanup. */
export function watchShared(watch: (entries: HostAppearanceEntry[]) => void): () => void {
  const current = hub();
  current.watchers.add(watch);
  if (current.answers.size > 0) watch(merged(current));
  return () => {
    current.watchers.delete(watch);
  };
}

/** Test seam: forget everything shared. */
export function resetHostAppearanceHubForTests(): void {
  delete (globalThis as Record<string, unknown>)[HUB_KEY];
}
