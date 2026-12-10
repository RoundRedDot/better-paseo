import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHostAppearances } from "../../server/tasks/host-appearances";

const DESK = "desk-device-0001";
const PHONE = "phone-device-0001";

let dir = "";
let path = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "host-appearances-"));
  path = join(dir, "appearances.json");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the shared host colours a host keeps", () => {
  it("keeps what a device sets, across a restart, and hands it to every device", async () => {
    const store = createHostAppearances(path);
    expect(await store.list()).toEqual([]);
    const after = await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: "server" }, { serverId: "mbp", color: null, icon: "laptop" }], 1);
    expect(after).toEqual([{ serverId: "studio", color: "emerald", icon: "server" }, { serverId: "mbp", color: null, icon: "laptop" }]);
    expect(await createHostAppearances(path).list()).toEqual(after);
    // Nothing but the shared fields leaves the host.
    expect(Object.keys(after[0]!).sort()).toEqual(["color", "icon", "serverId"]);
  });

  it("shows each host as the device that changed it last set it; sending a set again takes nothing back", async () => {
    const store = createHostAppearances(path);
    await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }, { serverId: "mbp", color: "blue", icon: null }], 1);
    // The phone sets the studio afterwards: its choice wins, and the desk's other host stays.
    await store.publish(PHONE, [{ serverId: "studio", color: "red", icon: "cloud" }], 2);
    expect(await store.list()).toEqual([{ serverId: "studio", color: "red", icon: "cloud" }, { serverId: "mbp", color: "blue", icon: null }]);
    // The desk sends its set again (a restart, or a change to the laptop): its studio choice did not change, so the phone's stays.
    await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }], 3);
    expect(await store.list()).toEqual([{ serverId: "studio", color: "red", icon: "cloud" }]);
    // The desk changes the studio now: the latest change wins.
    await store.publish(DESK, [{ serverId: "studio", color: "teal", icon: null }], 4);
    expect(await store.list()).toEqual([{ serverId: "studio", color: "teal", icon: null }]);
  });

  it("falls back to another device's choice when a device clears its own, and drops a host nobody set", async () => {
    const store = createHostAppearances(path);
    await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }, { serverId: "mbp", color: "blue", icon: null }], 1);
    await store.publish(PHONE, [{ serverId: "studio", color: "red", icon: null }], 2);
    await store.publish(PHONE, [], 3);
    expect(await store.list()).toEqual([{ serverId: "studio", color: "emerald", icon: null }, { serverId: "mbp", color: "blue", icon: null }]);
    await store.publish(DESK, [], 4);
    expect(await store.list()).toEqual([]);
  });

  it("writes nothing for a set it already holds, and ignores empty entries", async () => {
    const store = createHostAppearances(path);
    await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }], 1);
    const before = await readFile(path, "utf8");
    await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }, { serverId: "blank", color: null, icon: null }], 2);
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("runs writes one at a time: two devices adding at once both stay", async () => {
    const store = createHostAppearances(path);
    await Promise.all([
      store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }], 1),
      store.publish(PHONE, [{ serverId: "mbp", color: "teal", icon: null }], 1),
      store.publish("pad-device-0001", [{ serverId: "mini", color: "amber", icon: null }], 1),
    ]);
    expect(await createHostAppearances(path).list()).toEqual([
      { serverId: "studio", color: "emerald", icon: null },
      { serverId: "mbp", color: "teal", icon: null },
      { serverId: "mini", color: "amber", icon: null },
    ]);
  });

  it("lists a change asked for before the list", async () => {
    const store = createHostAppearances(path);
    const write = store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }], 1);
    expect(await store.list()).toEqual([{ serverId: "studio", color: "emerald", icon: null }]);
    await write;
  });

  it("orders two changes in one millisecond as they came, across a restart", async () => {
    const store = createHostAppearances(path);
    await store.publish(DESK, [{ serverId: "studio", color: "emerald", icon: null }], 5);
    await store.publish(PHONE, [{ serverId: "studio", color: "red", icon: null }], 5);
    expect(await store.list()).toEqual([{ serverId: "studio", color: "red", icon: null }]);
    expect(await createHostAppearances(path).list()).toEqual([{ serverId: "studio", color: "red", icon: null }]);
  });

  it("reads the file again after a read that failed", async () => {
    // A directory where the file goes: the read fails with something other than a missing file.
    await mkdir(path);
    const store = createHostAppearances(path);
    await expect(store.list()).rejects.toThrow();
    await rm(path, { recursive: true });
    await writeFile(path, JSON.stringify([{ serverId: "studio", color: "red", icon: null, by: DESK, setAt: 1 }]));
    expect(await store.list()).toEqual([{ serverId: "studio", color: "red", icon: null }]);
  });

  it("starts over from a damaged file", async () => {
    await writeFile(path, "{not json");
    const store = createHostAppearances(path);
    expect(await store.list()).toEqual([]);
    expect(await store.publish(PHONE, [{ serverId: "studio", color: "red", icon: null }], 1)).toEqual([{ serverId: "studio", color: "red", icon: null }]);
  });
});
