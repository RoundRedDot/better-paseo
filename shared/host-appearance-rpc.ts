import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Host colours and icons shared between a user's devices.
 *
 * Paseo keeps each host's appearance (Settings, Hosts, a host, Appearance)
 * on the device that set it: a phone shows no colour for a host coloured on
 * the desktop. Each device's board tells every host it runs on which
 * colours and icons the device has set, and reads back what the others set:
 * a host this device left untouched takes another device's choice. Only
 * the colour and the icon travel; whether the badge shows the name is a
 * choice of the device (Paseo hides the local host's by default).
 *
 * `color` and `icon` are Paseo's names (`HOST_COLORS`, `HOST_ICONS`), never
 * "none" or "auto": a field the device left at its default is null.
 */
export const hostAppearanceEntry = z.object({
  serverId: z.string().min(1).max(200),
  color: z.string().min(1).max(40).nullable(),
  icon: z.string().min(1).max(40).nullable(),
  // In answers: when the host took each field's change (its clock). A device's
  // hosts keep separate stores, and the newer stamp wins when they differ.
  colorAt: z.number().optional(),
  iconAt: z.number().optional(),
});
export type HostAppearanceEntry = z.infer<typeof hostAppearanceEntry>;

export const HOST_APPEARANCES_MAX = 200;
const MAX_HOSTS = HOST_APPEARANCES_MAX;

/** What the devices set, one entry per host: for each field, the device that changed it last and left a value. */
export const hostAppearancesRpc = defineRpc({
  name: "tasks.host-appearances",
  input: z.object({}),
  output: z.object({ entries: z.array(hostAppearanceEntry).max(MAX_HOSTS) }),
});

/**
 * A device's whole set (`device`: a random id it keeps), sent when it
 * changed: the host keeps each device's choice per host, stamped when that
 * device changed it; sending an unchanged choice again stamps nothing. A
 * host the device leaves out drops its choice there, and another device's
 * shows. Answers with the shared set after the change.
 */
export const publishHostAppearancesRpc = defineRpc({
  name: "tasks.host-appearances.publish",
  input: z.object({ device: z.string().min(8).max(80), entries: z.array(hostAppearanceEntry).max(MAX_HOSTS) }),
  output: z.object({ entries: z.array(hostAppearanceEntry).max(MAX_HOSTS) }),
});
