import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { deviceRecord, HOST_APPEARANCE_DEVICES_MAX, type DeviceRecord } from "../../shared/host-appearance-rpc";
import { pluginDataDir } from "../plugin-data";

const schema = z.array(deviceRecord);

/** At most `HOST_APPEARANCE_DEVICES_MAX` records, those with the oldest versions going first. */
function keepNewest(records: DeviceRecord[]): DeviceRecord[] {
  return records.length > HOST_APPEARANCE_DEVICES_MAX ? [...records].sort((a, b) => b.version - a.version).slice(0, HOST_APPEARANCE_DEVICES_MAX) : records;
}

/**
 * The records of the host colours and icons the user's devices set
 * (`host-appearance-rpc.ts`), kept in this plugin's data on this host's
 * daemon: the latest version from each device. A record older than the
 * one held (a device that reached another host since, then this one with a
 * late send) is not taken. Writes run one at a time; a list waits for the
 * writes asked for before it.
 */
export function createHostAppearances(path = join(pluginDataDir(), "tasks-host-appearances.json")) {
  let records: DeviceRecord[] = [];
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
        // More devices than a host keeps (a file written by hand, or by a later version): the newest stay, as a send would leave them.
        records = keepNewest(schema.parse(JSON.parse(content)));
      } catch {
        // A damaged file is moved aside, not overwritten, and the devices send their records again.
        await rename(path, `${path}.damaged-${Date.now()}`);
        records = [];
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
    async list(): Promise<DeviceRecord[]> {
      await writes;
      await load();
      return records;
    },
    publish(record: DeviceRecord): Promise<DeviceRecord[]> {
      const run = writes.then(async () => {
        await load();
        const held = records.find((each) => each.device === record.device);
        // The same version again, or an older one: nothing to write.
        if (held && held.version >= record.version) return records;
        const others = records.filter((each) => each.device !== record.device);
        const kept = keepNewest([...others, record]);
        await mkdir(dirname(path), { recursive: true });
        const temp = `${path}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify(kept));
        await rename(temp, path);
        records = kept;
        return records;
      });
      writes = run.catch(() => {});
      return run;
    },
  };
}
