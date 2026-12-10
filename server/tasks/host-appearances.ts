import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { HOST_APPEARANCES_MAX, type HostAppearanceEntry } from "../../shared/host-appearance-rpc";
import { pluginDataDir } from "../plugin-data";

const schema = z.array(
  z.object({
    serverId: z.string().min(1),
    color: z.string().nullable(),
    icon: z.string().nullable(),
    // The device that set it, and when it changed it last.
    by: z.string(),
    setAt: z.number(),
  }),
);
type Stored = z.infer<typeof schema>[number];

/** Entries kept at most: one per host and device; a device that changed least recently goes first. */
const MAX_STORED = 400;
const MAX_HOSTS = HOST_APPEARANCES_MAX;

const shared = ({ serverId, color, icon }: Stored): HostAppearanceEntry => ({ serverId, color, icon });

/** Each host's entry from the device that changed it last. */
function current(entries: readonly Stored[]): HostAppearanceEntry[] {
  const latest = new Map<string, Stored>();
  for (const entry of entries) {
    const held = latest.get(entry.serverId);
    if (!held || entry.setAt > held.setAt) latest.set(entry.serverId, entry);
  }
  const hosts = [...latest.values()];
  // The answer's cap (`host-appearance-rpc.ts`): the hosts changed most recently.
  const kept = hosts.length > MAX_HOSTS ? [...hosts].sort((a, b) => b.setAt - a.setAt).slice(0, MAX_HOSTS) : hosts;
  return kept.map(shared);
}

/**
 * The host colours and icons the user's devices set (`host-appearance-rpc.ts`),
 * kept in this plugin's data on this host's daemon: one entry per host and
 * device, stamped when that device changed it. Each host shows the entry of
 * the device that changed it last; a device sending its set again, after a
 * restart or a change to another host, takes nothing back from a device that
 * changed the host since. Writes run one at a time.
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
        // A damaged file starts over: the devices send their sets again.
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
      // After the writes asked for before: a device that published and then asks reads its own change.
      await writes;
      await load();
      return current(entries);
    },
    publish(device: string, sent: readonly HostAppearanceEntry[], now = Date.now()): Promise<HostAppearanceEntry[]> {
      const run = writes.then(async () => {
        await load();
        // Stamps never repeat or go back: two changes in one millisecond, or a clock set back, still order as they came.
        const stamp = Math.max(now, ...entries.map((entry) => entry.setAt + 1));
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
          if (mine && mine.color === stored.color && mine.icon === stored.icon) {
            next.push(stored);
            continue;
          }
          // Changed, or cleared: a cleared host falls back to another device's choice.
          changed = true;
          if (mine) next.push({ serverId: stored.serverId, color: mine.color, icon: mine.icon, by: device, setAt: stamp });
        }
        for (const entry of set.values()) {
          next.push({ serverId: entry.serverId, color: entry.color, icon: entry.icon, by: device, setAt: stamp });
          changed = true;
        }
        if (changed) {
          const kept = next.length > MAX_STORED ? [...next].sort((a, b) => b.setAt - a.setAt).slice(0, MAX_STORED) : next;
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
