import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { FINISHED_KEPT_MS } from "./provider-subagents";
import { pluginDataDir } from "../plugin-data";

/** A file-name safe agent ID, the same rule `tasks.stop` applies. */
const AGENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
/** The marks kept; the oldest go first. */
export const STOPS_KEPT = 500;
/** A mark this old is dropped: the card it labels has long left the board. */
export const STOP_MARK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const fileSchema = z.object({
  stops: z.array(z.object({ agentId: z.string(), stoppedAt: z.string(), failureKeys: z.array(z.string()).optional() })),
});

export type StopMark = z.output<typeof fileSchema>["stops"][number];

export function stopMarksPath(): string {
  return join(pluginDataDir(), "tasks-stops.json");
}

/** The read marks (`tasks.reads`): the same record as the stops, in a file of their own. */
export function readMarksPath(): string {
  return join(pluginDataDir(), "tasks-reads.json");
}

const SUBAGENT_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}\/\[/;

export function createSubagentReads(path = join(pluginDataDir(), "tasks-subagent-reads.json"), now = Date.now) {
  // A count cap could make a still-visible failure unread again.
  return createStopMarks(path, now, {
    keyPattern: SUBAGENT_KEY_PATTERN,
    maxAge: FINISHED_KEPT_MS,
    limit: Infinity,
    strictPersist: true,
  });
}

/** Provider subagent occurrences marked unread (`tasks.unread-subagent`). */
export function createSubagentUnreads(path = join(pluginDataDir(), "tasks-subagent-unreads.json"), now = Date.now) {
  return createStopMarks(path, now, {
    keyPattern: SUBAGENT_KEY_PATTERN,
    maxAge: FINISHED_KEPT_MS,
    limit: Infinity,
    strictPersist: true,
  });
}

/** Provider subagent occurrences archived on the board (`tasks.archive-subagent`). */
export function createSubagentArchives(path = join(pluginDataDir(), "tasks-subagent-archives.json"), now = Date.now) {
  return createStopMarks(path, now, {
    keyPattern: SUBAGENT_KEY_PATTERN,
    maxAge: FINISHED_KEPT_MS,
    limit: Infinity,
    strictPersist: true,
  });
}

/** Unified atomic store path for provider subagent marks (read / unread / archive). */
export function subagentMarksPath(): string {
  return join(pluginDataDir(), "tasks-subagent-marks.json");
}

const subagentMarkStateSchema = z.object({
  readAt: z.string().optional(),
  unreadAt: z.string().optional(),
  archivedAt: z.string().optional(),
});

const subagentMarksFileSchema = z.object({
  entries: z.record(z.string(), subagentMarkStateSchema),
});

export type SubagentMarkEntry = z.output<typeof subagentMarkStateSchema>;

export interface SubagentMarksSnapshot {
  reads: Array<{ agentId: string; readAt: string }>;
  unreads: Array<{ agentId: string; unreadAt: string }>;
  archives: Array<{ agentId: string; archivedAt: string }>;
}

export interface SubagentMarksStore {
  snapshot(): Promise<SubagentMarksSnapshot>;
  /** Monotonic mutation sequence counter; increments on every committed change. */
  revision(): number;
  markRead(key: string): Promise<void>;
  /**
   * Atomically acknowledge multiple failure keys in one write.
   * When `preserveUnreadAfterRevision` is supplied (a parent read captured the
   * revision before awaiting daemon attention clear), any key whose unread mark
   * was written after that revision is preserved instead of overwritten.
   */
  markReadMany(keys: readonly string[], options?: { preserveUnreadAfterRevision?: number }): Promise<void>;
  markUnread(key: string): Promise<void>;
  archive(key: string): Promise<void>;
  unarchive(key: string): Promise<void>;
}

/** Injectable IO hooks for deterministic unit testing of disk failures and concurrency. */
export interface SubagentMarksIo {
  readFile?: (filePath: string) => Promise<string>;
  writeAtomic?: (filePath: string, content: string) => Promise<void>;
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}

/**
 * Single-file atomic store for provider subagent marks. Each occurrence key
 * holds mutually exclusive `unreadAt` / `archivedAt` alongside its optional
 * `readAt` acknowledgement, persisted in one serialized write-and-rename so
 * cross-state transitions never tear or lose prior state on disk errors or crashes.
 * Legacy `tasks-subagent-reads.json` / `unreads` / `archives` files are imported
 * only when the unified file returns `ENOENT`; any other read/parse error aborts
 * loading and blocks writes until a subsequent reload succeeds.
 */
export function createSubagentMarks(
  path = subagentMarksPath(),
  now: () => number = Date.now,
  legacy?: {
    readsPath?: string;
    unreadsPath?: string;
    archivesPath?: string;
    io?: SubagentMarksIo;
  },
): SubagentMarksStore {
  const entries = new Map<string, SubagentMarkEntry>();
  /** Monotonic sequence counter for committed mutations; tracks unread recency without wall-clock granularity issues. */
  let rev = 0;
  const unreadRevisions = new Map<string, number>();
  let loaded: Promise<void> | null = null;
  let writes: Promise<unknown> = Promise.resolve();

  const readText = legacy?.io?.readFile ?? ((filePath: string) => readFile(filePath, "utf8"));
  const writeAtomic = legacy?.io?.writeAtomic ?? (async (filePath: string, content: string) => {
    const temp = `${filePath}.${process.pid}.tmp`;
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(temp, content);
    await rename(temp, filePath);
  });

  const validAt = (value: string | undefined, oldest: number): string | undefined => {
    if (!value) return undefined;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > oldest ? value : undefined;
  };

  const normalize = (entry: SubagentMarkEntry, oldest: number): SubagentMarkEntry | null => {
    const readAt = validAt(entry.readAt, oldest);
    const archivedAt = validAt(entry.archivedAt, oldest);
    // Mutual exclusion invariant: archive supersedes unread if legacy data contained both.
    const unreadAt = archivedAt ? undefined : validAt(entry.unreadAt, oldest);
    if (!readAt && !unreadAt && !archivedAt) return null;
    return {
      ...(readAt ? { readAt } : {}),
      ...(unreadAt ? { unreadAt } : {}),
      ...(archivedAt ? { archivedAt } : {}),
    };
  };

  const pruneMap = (target: Map<string, SubagentMarkEntry>) => {
    const oldest = now() - FINISHED_KEPT_MS;
    for (const [key, entry] of target) {
      const next = normalize(entry, oldest);
      if (next) target.set(key, next);
      else target.delete(key);
    }
  };

  /** Remove revision indices whose unread entry has expired or been dropped from the published map. */
  const syncUnreadRevisions = () => {
    for (const key of unreadRevisions.keys()) {
      if (!entries.get(key)?.unreadAt) unreadRevisions.delete(key);
    }
  };

  const serialize = (target: Map<string, SubagentMarkEntry>): string => {
    const record: Record<string, SubagentMarkEntry> = {};
    for (const [key, value] of target) record[key] = value;
    return JSON.stringify({ entries: record });
  };

  const writeDisk = async (target: Map<string, SubagentMarkEntry>) => {
    await writeAtomic(path, serialize(target));
  };

  /**
   * Read one legacy file into `target`. Missing files (`ENOENT`) are skipped;
   * transient I/O errors propagate so migration never partially drops marks.
   */
  const importLegacyFile = async (
    target: Map<string, SubagentMarkEntry>,
    legacyPath: string | undefined,
    field: "readAt" | "unreadAt" | "archivedAt",
  ): Promise<boolean> => {
    if (!legacyPath) return false;
    let raw: string;
    try {
      raw = await readText(legacyPath);
    } catch (error) {
      if (isEnoent(error)) return false;
      throw error;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch (error) {
      throw new Error(`Invalid legacy subagent marks JSON (${legacyPath}): ${error instanceof Error ? error.message : String(error)}`);
    }
    const parsed = fileSchema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new Error(`Invalid legacy subagent marks schema (${legacyPath}).`);
    }

    let imported = false;
    for (const stop of parsed.data.stops) {
      if (!SUBAGENT_KEY_PATTERN.test(stop.agentId) || !Number.isFinite(Date.parse(stop.stoppedAt))) continue;
      const current = target.get(stop.agentId) ?? {};
      target.set(stop.agentId, { ...current, [field]: stop.stoppedAt });
      imported = true;
    }
    return imported;
  };

  const load = (): Promise<void> => {
    if (loaded) return loaded;
    const pending = (async () => {
      const staging = new Map<string, SubagentMarkEntry>();
      let unifiedMissing = false;
      try {
        const raw = await readText(path);
        const parsed = subagentMarksFileSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) {
          throw new Error("Invalid subagent marks file format.");
        }
        for (const [key, entry] of Object.entries(parsed.data.entries)) {
          if (SUBAGENT_KEY_PATTERN.test(key)) staging.set(key, entry);
        }
      } catch (error) {
        if (!isEnoent(error)) throw error;
        unifiedMissing = true;
      }
      if (unifiedMissing) {
        const readsPath = legacy?.readsPath ?? join(dirname(path), "tasks-subagent-reads.json");
        const unreadsPath = legacy?.unreadsPath ?? join(dirname(path), "tasks-subagent-unreads.json");
        const archivesPath = legacy?.archivesPath ?? join(dirname(path), "tasks-subagent-archives.json");
        const r = await importLegacyFile(staging, readsPath, "readAt");
        const u = await importLegacyFile(staging, unreadsPath, "unreadAt");
        const a = await importLegacyFile(staging, archivesPath, "archivedAt");
        pruneMap(staging);
        if (r || u || a) {
          // Persist migrated unified file atomically before publishing memory state.
          await writeDisk(staging);
        }
      } else {
        pruneMap(staging);
      }
      entries.clear();
      for (const [k, v] of staging) entries.set(k, v);
    })();
    loaded = pending;
    pending.catch(() => {
      // Allow subsequent calls to retry loading after a transient read/migration error.
      if (loaded === pending) loaded = null;
    });
    return pending;
  };

  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = writes.catch(() => {}).then(fn);
    writes = run.catch(() => {});
    return run;
  };

  const commit = (
    mutate: (next: Map<string, SubagentMarkEntry>, at: string) => boolean,
    afterPublish?: (nextRev: number) => void,
  ): Promise<void> => enqueue(async () => {
    await load();
    const next = new Map<string, SubagentMarkEntry>();
    for (const [k, v] of entries) next.set(k, { ...v });
    const at = new Date(now()).toISOString();
    if (!mutate(next, at)) return;
    pruneMap(next);
    await writeDisk(next);
    entries.clear();
    for (const [k, v] of next) entries.set(k, v);
    rev += 1;
    afterPublish?.(rev);
    syncUnreadRevisions();
  });

  return {
    revision: () => rev,
    async snapshot(): Promise<SubagentMarksSnapshot> {
      await load();
      pruneMap(entries);
      syncUnreadRevisions();

      const reads: SubagentMarksSnapshot["reads"] = [];
      const unreads: SubagentMarksSnapshot["unreads"] = [];
      const archives: SubagentMarksSnapshot["archives"] = [];
      for (const [agentId, entry] of entries) {
        if (entry.readAt) reads.push({ agentId, readAt: entry.readAt });
        if (entry.unreadAt) unreads.push({ agentId, unreadAt: entry.unreadAt });
        if (entry.archivedAt) archives.push({ agentId, archivedAt: entry.archivedAt });
      }
      return { reads, unreads, archives };
    },
    markRead(key: string): Promise<void> {
      return commit(
        (next, at) => {
          const current = next.get(key) ?? {};
          const { unreadAt: _drop, ...rest } = current;
          next.set(key, { ...rest, readAt: at });
          return true;
        },
        () => { unreadRevisions.delete(key); },
      );
    },
    markReadMany(keys: readonly string[], options?: { preserveUnreadAfterRevision?: number }): Promise<void> {
      if (keys.length === 0) return Promise.resolve();
      const cutoffRev = options?.preserveUnreadAfterRevision;
      const cleared: string[] = [];
      return commit(
        (next, at) => {
          cleared.length = 0;
          for (const key of keys) {
            const current = next.get(key) ?? {};
            const unreadRev = unreadRevisions.get(key);
            const keepUnread = cutoffRev !== undefined && current.unreadAt !== undefined && unreadRev !== undefined && unreadRev > cutoffRev;
            if (keepUnread) {
              next.set(key, { ...current, readAt: at });
            } else {
              const { unreadAt: _drop, ...rest } = current;
              next.set(key, { ...rest, readAt: at });
              cleared.push(key);
            }
          }
          return true;
        },
        () => { for (const key of cleared) unreadRevisions.delete(key); },
      );
    },
    markUnread(key: string): Promise<void> {
      return commit(
        (next, at) => {
          const current = next.get(key) ?? {};
          const { archivedAt: _drop, ...rest } = current;
          next.set(key, { ...rest, unreadAt: at });
          return true;
        },
        (nextRev) => { unreadRevisions.set(key, nextRev); },
      );
    },
    archive(key: string): Promise<void> {
      return commit(
        (next, at) => {
          const current = next.get(key) ?? {};
          const { unreadAt: _drop, ...rest } = current;
          next.set(key, { ...rest, archivedAt: at });
          return true;
        },
        () => { unreadRevisions.delete(key); },
      );
    },
    unarchive(key: string): Promise<void> {
      return commit((next) => {
        const current = next.get(key);
        if (!current?.archivedAt) return false;
        const { archivedAt: _drop, ...rest } = current;
        if (rest.readAt || rest.unreadAt) next.set(key, rest);
        else next.delete(key);
        return true;
      });
    },
  };
}

/** The unread marks (`tasks.unreads`): the same record again, in a file of their own. */
export function unreadMarksPath(): string {
  return join(pluginDataDir(), "tasks-unreads.json");
}

/**
 * The agents stopped through `tasks.stop`, with when, oldest first. Kept in
 * memory and mirrored to one JSON file, so a daemon restart or a plugin
 * reload keeps them. The file is read once; it is written (atomically, one
 * write at a time) only when a mark is added or cleared. A missing or
 * corrupt file reads as no marks.
 */
export function createStopMarks(path: string, now: () => number = Date.now, policy: {
  keyPattern: RegExp;
  maxAge: number;
  limit: number;
  strictPersist?: boolean;
} = {
  keyPattern: AGENT_ID_PATTERN,
  maxAge: STOP_MARK_MAX_AGE_MS,
  limit: STOPS_KEPT,
}) {
  const marks = new Map<string, StopMark>();
  let loaded: Promise<void> | null = null;
  let writes: Promise<unknown> = Promise.resolve();

  const pruneMap = (target: Map<string, StopMark>) => {
    const oldest = now() - policy.maxAge;
    for (const [agentId, { stoppedAt }] of target) {
      if (!(Date.parse(stoppedAt) > oldest)) target.delete(agentId);
    }
    while (target.size > policy.limit) target.delete(target.keys().next().value as string);
  };

  const load = () => {
    loaded ??= (async () => {
      try {
        const parsed = fileSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
        if (!parsed.success) return;
        for (const stop of parsed.data.stops) {
          // Entries are written oldest first; a repeat keeps the later place.
          if (policy.keyPattern.test(stop.agentId) && Number.isFinite(Date.parse(stop.stoppedAt))) {
            marks.delete(stop.agentId);
            marks.set(stop.agentId, stop);
          }
        }
      } catch {
        // No file yet, or one we cannot read: start empty.
      }
      pruneMap(marks);
    })();
    return loaded;
  };

  const writeDisk = async (target: Map<string, StopMark>) => {
    const temp = `${path}.${process.pid}.tmp`;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, JSON.stringify({ stops: [...target.values()] }));
    await rename(temp, path);
  };

  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = writes.catch(() => {}).then(fn);
    writes = run.catch(() => {});
    return run;
  };

  const commitStrict = (mutate: (next: Map<string, StopMark>) => boolean): Promise<void> => enqueue(async () => {
    await load();
    const next = new Map(marks);
    if (!mutate(next)) return;
    pruneMap(next);
    await writeDisk(next);
    marks.clear();
    for (const [key, value] of next) marks.set(key, value);
  });

  const persistBestEffort = () => enqueue(async () => {
    try {
      await writeDisk(marks);
    } catch {
      // A mark that misses the disk is still held in memory.
    }
  });

  return {
    async list(): Promise<StopMark[]> {
      await load();
      pruneMap(marks);
      return [...marks.values()];
    },
    async mark(ids: string | string[], failureKeys?: string[]): Promise<void> {
      const apply = (target: Map<string, StopMark>) => {
        const at = new Date(now()).toISOString();
        for (const agentId of typeof ids === "string" ? [ids] : ids) {
          // Reads from two devices can finish in reverse order. Keep both sets
          // until the parent's next turn, archive or explicit mark-unread.
          const previous = target.get(agentId)?.failureKeys;
          const confirmed = failureKeys && previous ? [...new Set([...previous, ...failureKeys])] : failureKeys;
          target.delete(agentId);
          target.set(agentId, { agentId, stoppedAt: at, ...(confirmed ? { failureKeys: confirmed } : {}) });
        }
        return true;
      };
      if (policy.strictPersist) return commitStrict(apply);
      await load();
      apply(marks);
      pruneMap(marks);
      await persistBestEffort();
    },
    /** The agent ran again, or is gone: forget its mark, writing only if it had one. */
    async clear(agentId: string): Promise<void> {
      if (policy.strictPersist) return commitStrict((next) => next.delete(agentId));
      await load();
      if (marks.delete(agentId)) await persistBestEffort();
    },
  };

}
