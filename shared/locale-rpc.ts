import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { SUPPORTED_LOCALES } from "./i18n";

export const LOCALE_PACK_VERSION = "1";

export type LocaleTipItem = { readonly label: string; readonly text: string };
export type LocalePackValue = string | readonly LocaleTipItem[] | LocalePackMessages;
export type LocalePackMessages = {
  readonly [key: string]: LocalePackValue;
};

const localeTipItemSchema = z.object({ label: z.string(), text: z.string() });
const localePackMessagesSchema: z.ZodType<LocalePackMessages> = z.lazy(() =>
  z.record(z.string(), z.union([z.string(), z.array(localeTipItemSchema), localePackMessagesSchema])),
);

export const localePackManifestEntrySchema = z.object({
  version: z.string().min(1),
  hash: z.string().min(1),
});

export type LocalePackManifestEntry = z.infer<typeof localePackManifestEntrySchema>;
export type LocalePackManifest = Partial<Record<(typeof SUPPORTED_LOCALES)[number], LocalePackManifestEntry>>;

export const localePackResponseSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    locale: z.enum(SUPPORTED_LOCALES),
    version: z.string().min(1),
    hash: z.string().min(1),
    messages: localePackMessagesSchema,
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["unsupported_locale", "version_mismatch", "unavailable"]),
    message: z.string().optional(),
  }),
]);

export type LocalePackResponse = z.infer<typeof localePackResponseSchema>;

/**
 * Fetches a compiled JSON locale pack from the plugin server on demand.
 * Built-in `en` and `zh` stay in the client bundles; additional locales are
 * fetched once per (locale, version, hash) and verified against canonical SHA-256.
 */
export const localePackRpc = defineRpc({
  name: "i18n.locale-pack",
  input: z.object({
    locale: z.enum(SUPPORTED_LOCALES),
    expectedVersion: z.string().min(1),
    expectedHash: z.string().min(1),
  }),
  output: localePackResponseSchema,
});
