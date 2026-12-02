import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * A web page's title, for the card a pointer opens over a link in a reply.
 *
 * The daemon reads the page: a browser cannot read another site's HTML, and
 * the phone may not reach it. It refuses intranet names and addresses, and
 * every redirect is checked again. `title` is null when there is none to show.
 */
export const linkTitleRpc = defineRpc({
  name: "link.title",
  input: z.object({ url: z.string() }),
  /** `retry`: no answer this time (the daemon was busy or the network slow); ask again later. */
  /** `maxAgeMs`: how much longer the daemon keeps this answer; the client keeps it no longer. */
  output: z.object({ title: z.string().nullable(), retry: z.boolean().optional(), maxAgeMs: z.number().optional() }),
});
