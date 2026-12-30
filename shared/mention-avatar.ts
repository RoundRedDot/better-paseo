import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const openIdPattern = /^ou_[a-zA-Z0-9_-]{1,96}$/;

export const mentionAvatarRpc = defineRpc({
  name: "mention.avatar",
  input: z.object({ openId: z.string().regex(openIdPattern) }),
  output: z.string().nullable(),
});

export const mentionProfile = z.object({
  name: z.string(),
  department: z.string(),
  jobTitle: z.string(),
  alias: z.string().optional(),
  email: z.string().optional(),
  location: z.string().optional(),
  resigned: z.boolean().optional(),
});

export const mentionProfileRpc = defineRpc({
  name: "mention.profile",
  input: mentionAvatarRpc.input,
  output: mentionProfile.nullable(),
});
