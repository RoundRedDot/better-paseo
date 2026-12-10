import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { HOST_APPEARANCES_MAX, type HostAppearanceEntry } from "../../shared/host-appearance-rpc";
import { pluginDataDir } from "../plugin-data";

const schema = z.array(
  z.object({
    serverId: z.string().min(1),
    // The device that set it.
    by: z.string(),
    color: z.string().nullable(),
    icon: z.string().nullable(),
    // When that device last changed each field: a colour set on one device and an icon on another both show.
    colorAt: z.number(),
    iconAt: z.number(),
  }),
);
type Stored = z.infer<typeof schema>[number];

/** Entries kept at most: one per host and device; the device that changed least recently goes first. */
const MAX_STORED = 400;

const changedAt = (entry: { colorAt?: number; iconAt?: number }) => Math.max(entry.colorAt ?? 0, entry.iconAt ?? 0);

/**
 * Each host's colour and icon: for each field, the device that changed it
 * last and left a value. A device that clears a field lets another
 * device's older value show.
 */
function current(entries: readonly Stored[]): HostAppearanceEntry[] {
  const hosts = new Map<string, { serverId: string; color: string | null; icon: string | null; colorAt: number; iconAt: number }>();
  for (const entry of entries) {
    const held = hosts.get(entry.serverId) ?? { serverId: entry.serverId, color: null, icon: null, colorAt: 0, iconAt: 0 };
    if (entry.color !== null && (held.color === null || entry.colorAt > held.colorAt)) {
      held.color = entry.color;
      held.colorAt = entry.colorAt;
    }
    if (entry.icon !== null && (held.icon === null || entry.iconAt > held.iconAt)) {
      held.icon = entry.icon;
      held.iconAt = entry.iconAt;
    }
    hosts.set(entry.serverId, held);
  }
  const shown = [...hosts.values()].filter((host) => host.color !== null || host.icon !== null);
  // The answer's cap (`host-appearance-rpc.ts`): the hosts changed most recently.
  const kept = shown.length > HOST_APPEARANCES_MAX ? [...shown].sort((a, b) => changedAt(b) - changedAt(a)).slice(0, HOST_APPEARANCES_MAX) : shown;
  return kept.map(({ serverId, color, icon, colorAt, iconAt }) => ({ serverId, color, icon, colorAt, iconAt }));
}

/**
 * The host colours and icons the user's devices set (`host-appearance-rpc.ts`),
 * kept in this plugin's data on this host's daemon: one entry per host and
 * device, each field stamped when that device changed it. A device sending
 * its set again, after a restart or a change to another host, stamps
 * nothing, so it takes nothing back from a device that changed the host
 * since. Writes run one at a time; a list waits for the writes asked for
 * before it.
 */
export function createHostAppearances(path = join(pluginDataDir(), "tasks-host-appearances.json")) {
  let entries: Stored[] = [];
  let loaded: Promise<void> | null = null;
  let writes: Promise<unknown> = Promise.resolve();
  const load = () => {
    loaded ??= (async () => {
      let content: string;
      try {
        content = await readFile(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      try {
        entries = schema.parse(JSON.parse(content));
      } catch {
        // A damaged file is moved aside, not overwritten, and the devices send their sets again.
        await rename(path, `${path}.damaged-${Date.now()}`);
        entries = [];
      }
    })();
    const attempt = loaded;
    // A read that failed (not a missing file) is tried again by the next call.
    attempt.catch(() => {
      if (loaded === attempt) loaded = null;
    });
    return attempt;
  };
  return {
    async list(): Promise<HostAppearanceEntry[]> {
      await writes;
      await load();
      return current(entries);
    },
    publish(device: string, sent: readonly HostAppearanceEntry[], now = Date.now()): Promise<HostAppearanceEntry[]> {
      const run = writes.then(async () => {
        await load();
        // Stamps never repeat or go back: two changes in one millisecond, or a clock set back, still order as they came.
        const stamp = Math.max(now, ...entries.map((entry) => changedAt(entry) + 1));
        const set = new Map<string, HostAppearanceEntry>();
        for (const entry of sent) if (entry.color !== null || entry.icon !== null) set.set(entry.serverId, entry);
        let changed = false;
        const next: Stored[] = [];
        for (const stored of entries) {
          if (stored.by !== device) {
            next.push(stored);
            continue;
          }
          const mine = set.get(stored.serverId);
          set.delete(stored.serverId);
          // Cleared both: the entry goes, and another device's choice shows.
          if (!mine) {
            changed = true;
            continue;
          }
          const color = mine.color !== stored.color;
          const icon = mine.icon !== stored.icon;
          if (!color && !icon) {
            next.push(stored);
            continue;
          }
          changed = true;
          next.push({ ...stored, color: mine.color, icon: mine.icon, colorAt: color ? stamp : stored.colorAt, iconAt: icon ? stamp : stored.iconAt });
        }
        for (const entry of set.values()) {
          next.push({ serverId: entry.serverId, by: device, color: entry.color, icon: entry.icon, colorAt: stamp, iconAt: stamp });
          changed = true;
        }
        if (changed) {
          const kept = next.length > MAX_STORED ? [...next].sort((a, b) => changedAt(b) - changedAt(a)).slice(0, MAX_STORED) : next;
          await mkdir(dirname(path), { recursive: true });
          const temp = `${path}.${process.pid}.tmp`;
          await writeFile(temp, JSON.stringify(kept));
          await rename(temp, path);
          entries = kept;
        }
        return current(entries);
      });
      writes = run.catch(() => {});
      return run;
    },
  };
}
