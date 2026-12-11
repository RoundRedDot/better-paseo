import { useCallback, useContext, useEffect, useSyncExternalStore } from "react";
import { PathContext } from "./ui/path-context";
import { useRpc } from "@getpaseo/plugin/client";
import { fileStatRpc } from "../shared/file-stat-rpc";

/** What the daemon could tell about a reply's output file. */
export interface FileStat {
  /** False only when the daemon saw that nothing is at the path. */
  exists: boolean;
  bytes: number | null;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

interface Entry {
  stat: FileStat | null;
  at: number;
  pending: boolean;
}

/**
 * One `file.stat` per cwd/path pair, shared by every card that shows the
 * file. A card mounted again within `FRESH_MS` (the virtualized timeline
 * remounts rows on scroll) reads the kept answer without asking; after that
 * it asks again while still showing the old answer, so a file deleted since
 * turns into the missing state on its next mount.
 */
// Connection-local: Paseo evaluates this client bundle once per serverId/pluginId.
const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
export const FILE_STAT_FRESH_MS = 30_000;
const LIMIT = 500;

function notify(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

function subscribeKey(key: string, listener: () => void): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, set = new Set());
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(key);
  };
}

function put(key: string, entry: Entry): void {
  entries.delete(key);
  entries.set(key, entry);
  for (const oldest of entries.keys()) {
    if (entries.size <= LIMIT) break;
    entries.delete(oldest);
  }
  notify(key);
}

/** Test seam: forget every answer. */
export function resetFileStats(): void {
  entries.clear();
}

/** The file's state, or null while unknown (asking, an older daemon, a failed request). */
export function useFileStat(given: string | null, cwd: string): FileStat | null {
  const rpc = useRpc(fileStatRpc);
  // Another machine's path (another host's task): this plugin's server would stat the same path on its own.
  const path = useContext(PathContext).foreign ? null : given;
  const key = path === null ? null : JSON.stringify([cwd, path]);
  const subscribe = useCallback((listener: () => void) => (key === null ? () => {} : subscribeKey(key, listener)), [key]);
  const read = useCallback(() => (key === null ? null : entries.get(key)?.stat ?? null), [key]);
  const stat = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (key === null || path === null) return;
    const entry = entries.get(key);
    if (entry && (entry.pending || Date.now() - entry.at < FILE_STAT_FRESH_MS)) return;
    const kept = entry?.stat ?? null;
    put(key, { stat: kept, at: Date.now(), pending: true });
    rpc({ cwd, path }).then(
      (result) => result ? { exists: result.exists, bytes: result.bytes } : kept,
      // A request that never reached the file says nothing about it.
      () => kept,
    ).then((next) => put(key, { stat: next, at: Date.now(), pending: false }));
  }, [key, path, cwd, rpc]);
  return stat;
}
