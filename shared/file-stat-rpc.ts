import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * What a reply's output-file card shows under the name: whether the file is
 * still there and how large it is. Only `stat`: nothing is read or opened.
 * The path resolves against the agent's directory, as `file.reveal` does.
 */
export const fileStatRpc = defineRpc({
  // The host accepts lower-case, dotted RPC names only.
  name: "file.stat",
  input: z.object({
    cwd: z.string(),
    path: z.string(),
  }),
  output: z.object({
    /** False only when the daemon saw that nothing is at the path. */
    exists: z.boolean(),
    isFile: z.boolean(),
    bytes: z.number().nullable(),
    error: z.string().nullable(),
  }),
});
