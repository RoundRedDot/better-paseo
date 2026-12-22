import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const openIdPattern = /^ou_[a-zA-Z0-9_-]{1,96}$/;

export const mentionAvatarRpc = defineRpc({
  name: "mention.avatar",
  input: z.object({ openId: z.string().regex(openIdPattern) }),
  output: z.string().nullable(),
});
