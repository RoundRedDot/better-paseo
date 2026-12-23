import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * A site's favicon from Google's favicon service, asked only when the user
 * turned that on and the site's own `/favicon.ico` failed.
 *
 * The daemon asks, not the client: Google answers an unknown site with 404
 * and a default globe image, and a browser cannot read that status across
 * origins, so it would draw Google's globe as if it were the site's icon.
 * The daemon sees the status and returns the icon as a data URI, or null.
 */
export const faviconRpc = defineRpc({
  name: "favicon.google",
  input: z.object({ host: z.string() }),
  /** `retry`: no answer this time (the daemon was busy or the network slow); ask again later. */
  output: z.object({ dataUri: z.string().nullable(), retry: z.boolean().optional() }),
});

/** Resolve a homepage icon first. Only an explicit opt-in permits a Google request. */
export const resolveFaviconRpc = defineRpc({
  name: "favicon.resolve",
  input: z.object({ host: z.string(), googleAllowed: z.boolean() }),
  output: z.object({ dataUri: z.string().nullable(), retry: z.boolean(), fromSite: z.boolean() }),
});
