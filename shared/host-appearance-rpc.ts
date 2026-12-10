import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Host colours and icons shared between a user's devices.
 *
 * Paseo keeps each host's appearance (Settings, Hosts, a host, Appearance)
 * on the device that set it: a phone shows no colour for a host coloured on
 * the desktop. Each device's board sends every host it runs on the device's
 * record: the colours and icons it set, versioned by the device. A host
 * keeps the latest record of each device and hands all of them back; a
 * device merges what its hosts hand back, and a host it left untouched
 * takes another device's choice. Only the colour and the icon travel;
 * whether the badge shows the name is a choice of the device (Paseo hides
 * the local host's by default).
 *
 * The hosts keep separate copies, and a device may reach one and not
 * another, so nothing here relies on a host's clock, nor on any clock:
 * `version` orders one device's records (the newest, from whichever host,
 * is the device's current set, and a host left out of it was cleared), and
 * `colorAt` and `iconAt` say when the device changed the field, as a
 * counter it set above every stamp it had seen, which orders choices
 * between devices (ties go to the higher device id).
 *
 * `color` and `icon` are Paseo's names (`HOST_COLORS`, `HOST_ICONS`), never
 * "none" or "auto": a field the device left at its default is null.
 */

/** The longest host id shared; Paseo sets no limit, and a longer one is left out (`appearanceEntries`). */
export const HOST_SERVER_ID_MAX = 200;

/**
 * The highest version or stamp a host takes: a counter only ever goes up by
 * one per change, so a legitimate one never comes near; one beyond it (a
 * damaged record) could not be counted past (`1e20 + 1 === 1e20`).
 */
export const HOST_APPEARANCE_COUNTER_MAX = 2 ** 48;
/**
 * The highest a device counts on from (`host-appearance-sync.ts`): records
 * above it are ignored, so a change stamped above what was seen always stays
 * within what a host takes.
 */
export const HOST_APPEARANCE_SEEN_MAX = 2 ** 47;
export const appearanceCounter = z.number().int().min(0).max(HOST_APPEARANCE_COUNTER_MAX);

export const hostAppearanceEntry = z.object({
  serverId: z.string().min(1).max(HOST_SERVER_ID_MAX),
  color: z.string().min(1).max(40).nullable(),
  icon: z.string().min(1).max(40).nullable(),
  colorAt: appearanceCounter,
  iconAt: appearanceCounter,
});
export type HostAppearanceEntry = z.infer<typeof hostAppearanceEntry>;

export const HOST_APPEARANCES_MAX = 200;
/** Devices a host keeps records of; the one with the oldest version goes first. */
export const HOST_APPEARANCE_DEVICES_MAX = 50;

/** A device id: random, 24 hex digits (`host-appearance-sync.ts`). */
export const deviceIdSchema = z.string().regex(/^[0-9a-f]{24}$/);

/** A field is stamped at or below its record's version, the version being the device's latest stamp. */
export const stampsWithin = (record: { version: number; entries: readonly { colorAt: number; iconAt: number }[] }) => record.entries.every((entry) => entry.colorAt <= record.version && entry.iconAt <= record.version);

export const deviceRecord = z
  .object({
    device: deviceIdSchema,
    version: appearanceCounter,
    entries: z.array(hostAppearanceEntry).max(HOST_APPEARANCES_MAX),
  })
  .refine(stampsWithin, { message: "a stamp above the record's version" });
export type DeviceRecord = z.infer<typeof deviceRecord>;

const records = z.object({ records: z.array(deviceRecord).max(HOST_APPEARANCE_DEVICES_MAX) });

/** Every device's latest record this host keeps. */
export const hostAppearancesRpc = defineRpc({
  name: "tasks.host-appearances",
  input: z.object({}),
  output: records,
});

/**
 * A device's record, sent when it changed: the host keeps it unless it
 * holds a newer version from that device. Answers with every record after.
 */
export const publishHostAppearancesRpc = defineRpc({
  name: "tasks.host-appearances.publish",
  input: deviceRecord,
  output: records,
});
