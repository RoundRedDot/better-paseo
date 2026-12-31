import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * The `description` a tool call carries in its input.
 *
 * Claude Code's Bash tool asks the model for a one-line description of every
 * command it runs ("List the plugin folders"), and the app draws that instead
 * of the raw command when it is known. Paseo's `shell` detail keeps only the
 * command, so the plugin server reads the provider's session file on the
 * daemon host, finds each `tool_use` block by its call ID and returns the
 * description it held. Only the call IDs the client asks about come back.
 */
export const toolDescriptionsRpc = defineRpc({
  name: "tools.descriptions",
  input: z.object({
    agentId: z.string().min(1),
    callIds: z.array(z.string().min(1)).max(2000),
  }),
  output: z.object({
    descriptions: z.record(z.string(), z.string()),
  }),
});
