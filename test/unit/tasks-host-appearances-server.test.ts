import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHostAppearances } from "../../server/tasks/host-appearances";
import { hostAppearancesRpc, type DeviceRecord } from "../../shared/host-appearance-rpc";

const DESK = "0000000000000000000d35c1";
const PHONE = "000000000000000000f0be01";

const record = (device: string, version: number, ...hosts: Array<[string, string | null, string | null]>): DeviceRecord => ({
  device,
  version,
  entries: hosts.map(([serverId, color, icon]) => ({ serverId, color, icon, colorAt: version, iconAt: version })),
});

let dir = "";
let path = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "host-appearances-"));
  path = join(dir, "appearances.json");
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the device records a host keeps", () => {
  it("keeps each device's latest record, across a restart, and hands all of them back", async () => {
    const store = createHostAppearances(path);
    expect(await store.list()).toEqual([]);
    const desk = record(DESK, 1, ["studio", "emerald", "server"]);
    const phone = record(PHONE, 2, ["mbp", null, "laptop"]);
    await store.publish(desk);
    expect(await store.publish(phone)).toEqual([desk, phone]);
    expect(await createHostAppearances(path).list()).toEqual([desk, phone]);
  });

  it("takes a device's newer record whole, so a host left out of it is cleared", async () => {
    const store = createHostAppearances(path);
    await store.publish(record(DESK, 1, ["studio", "emerald", null], ["mbp", "blue", null]));
    const next = record(DESK, 2, ["studio", "emerald", null]);
    expect(await store.publish(next)).toEqual([next]);
  });

  it("keeps a newer record over an older one sent late, and writes nothing for a record it holds", async () => {
    const store = createHostAppearances(path);
    const newer = record(DESK, 5, ["studio", "red", null]);
    await store.publish(newer);
    // The file as written, laid out differently: a write of any kind would lay it out again.
    const laidOut = JSON.stringify(JSON.parse(await readFile(path, "utf8")), null, 2);
    await writeFile(path, laidOut);
    expect(await store.publish(record(DESK, 3, ["studio", "blue", null]))).toEqual([newer]);
    expect(await store.publish(newer)).toEqual([newer]);
    expect(await readFile(path, "utf8")).toBe(laidOut);
  });

  it("runs writes one at a time: devices sending at once all stay", async () => {
    const store = createHostAppearances(path);
    const sent = [record(DESK, 1, ["studio", "emerald", null]), record(PHONE, 1, ["mbp", "teal", null]), record("00000000000000000000bad0", 1, ["mini", "amber", null])];
    await Promise.all(sent.map((each) => store.publish(each)));
    expect(await createHostAppearances(path).list()).toEqual(sent);
  });

  it("lists a record sent before the list", async () => {
    const store = createHostAppearances(path);
    const desk = record(DESK, 1, ["studio", "emerald", null]);
    const write = store.publish(desk);
    expect(await store.list()).toEqual([desk]);
    await write;
  });

  it("keeps the devices with the newest records when there are too many", async () => {
    const store = createHostAppearances(path);
    for (let index = 1; index <= 51; index += 1) await store.publish(record(index.toString(16).padStart(24, "0"), index, ["studio", "red", null]));
    const kept = await store.list();
    expect(kept).toHaveLength(50);
    expect(kept.some((each) => each.version === 1)).toBe(false);
  });

  it("reads the file again after a read that failed", async () => {
    // A directory where the file goes: the read fails with something other than a missing file.
    await mkdir(path);
    const store = createHostAppearances(path);
    await expect(store.list()).rejects.toThrow();
    await rm(path, { recursive: true });
    const desk = record(DESK, 1, ["studio", "red", null]);
    await writeFile(path, JSON.stringify([desk]));
    expect(await store.list()).toEqual([desk]);
  });

  it("moves a damaged file aside, keeps it, and starts over", async () => {
    await writeFile(path, "{not json");
    const store = createHostAppearances(path);
    expect(await store.list()).toEqual([]);
    const aside = (await readdir(dir)).filter((name) => name.startsWith("appearances.json.damaged-"));
    expect(aside).toHaveLength(1);
    expect(await readFile(join(dir, aside[0]!), "utf8")).toBe("{not json");
    const phone = record(PHONE, 1, ["studio", "red", null]);
    expect(await store.publish(phone)).toEqual([phone]);
  });

  it("lists no more devices than it keeps, from a file with more", async () => {
    const many = Array.from({ length: 51 }, (_, index) => record((index + 1).toString(16).padStart(24, "0"), index + 1, ["studio", "red", null]));
    await writeFile(path, JSON.stringify(many));
    const kept = await createHostAppearances(path).list();
    expect(kept).toHaveLength(50);
    expect(kept.some((each) => each.version === 1)).toBe(false);
    expect(hostAppearancesRpc.output.safeParse({ records: kept }).success).toBe(true);
  });
});
