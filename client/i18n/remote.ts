import { hashLocaleMessages, type SupportedLocale } from "../../shared/i18n";
import {
  localePackRpc,
  localePackResponseSchema,
  type LocalePackManifest,
  type LocalePackMessages,
} from "../../shared/locale-rpc";
import type { LocalePackSource } from "./source";

declare const __BC_LOCALE_MANIFEST__: LocalePackManifest | undefined;

type RpcCaller = (contract: unknown, input: unknown) => Promise<unknown>;

const CACHE_KEY_PREFIX = "better-paseo:locale-pack:";
const GLOBAL_CACHE_KEY = "__betterPaseoLocalePackCache";
const MAX_RETRIES = 2;

interface CachedEntry {
  version: string;
  hash: string;
  messages: LocalePackMessages;
}

function manifestFor(locale: SupportedLocale): { version: string; hash: string } | null {
  const manifest = typeof __BC_LOCALE_MANIFEST__ !== "undefined" ? __BC_LOCALE_MANIFEST__ : undefined;
  const entry = manifest?.[locale];
  return entry && typeof entry.version === "string" && typeof entry.hash === "string" ? entry : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTipItem(value: unknown): boolean {
  return isRecord(value) && typeof value.label === "string" && typeof value.text === "string";
}

function isValidMessages(value: unknown): value is LocalePackMessages {
  if (!isRecord(value)) return false;
  for (const entry of Object.values(value)) {
    if (typeof entry === "string") continue;
    if (Array.isArray(entry) && entry.every(isTipItem)) continue;
    if (isValidMessages(entry)) continue;
    return false;
  }
  return true;
}

function globalCache(): Map<string, CachedEntry> {
  const host = globalThis as Record<string, unknown>;
  let map = host[GLOBAL_CACHE_KEY] as Map<string, CachedEntry> | undefined;
  if (!(map instanceof Map)) {
    map = new Map<string, CachedEntry>();
    host[GLOBAL_CACHE_KEY] = map;
  }
  return map;
}

function webStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } | null {
  try {
    const candidate = (globalThis as { localStorage?: { getItem?: unknown; setItem?: unknown; removeItem?: unknown } }).localStorage;
    if (candidate && typeof candidate.getItem === "function" && typeof candidate.setItem === "function" && typeof candidate.removeItem === "function") {
      return candidate as { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
    }
    return null;
  } catch {
    return null;
  }
}

function cacheKey(locale: SupportedLocale, version: string, hash: string): string {
  return `${CACHE_KEY_PREFIX}${locale}:${version}:${hash}`;
}

function verifyEntry(entry: unknown, expectedVersion: string, expectedHash: string): LocalePackMessages | null {
  if (!isRecord(entry)) return null;
  if (entry.version !== expectedVersion || entry.hash !== expectedHash) return null;
  if (!isValidMessages(entry.messages)) return null;
  if (hashLocaleMessages(entry.messages) !== expectedHash) return null;
  return entry.messages;
}

function readPersisted(locale: SupportedLocale, version: string, hash: string): LocalePackMessages | null {
  const key = cacheKey(locale, version, hash);
  const inMemory = globalCache().get(key);
  if (inMemory) {
    const verified = verifyEntry(inMemory, version, hash);
    if (verified) return verified;
    globalCache().delete(key);
  }
  const storage = webStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const decoded = JSON.parse(raw) as unknown;
    const verified = verifyEntry(decoded, version, hash);
    if (!verified) {
      storage.removeItem(key);
      return null;
    }
    globalCache().set(key, { version, hash, messages: verified });
    return verified;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage cleanup errors.
    }
    return null;
  }
}

function writePersisted(locale: SupportedLocale, version: string, hash: string, messages: LocalePackMessages): void {
  const key = cacheKey(locale, version, hash);
  const entry: CachedEntry = { version, hash, messages };
  globalCache().set(key, entry);
  const storage = webStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(entry));
  } catch {
    // Quota or private-mode failures keep the in-memory cache intact.
  }
}

export function createRemoteLocaleSource(options?: {
  manifest?: LocalePackManifest;
}): LocalePackSource {
  let rpcClient: RpcCaller | null = null;
  let clientGeneration = 0;
  const inflight = new Map<string, Promise<LocalePackMessages>>();

  const getManifest = (locale: SupportedLocale) => {
    if (options?.manifest) return options.manifest[locale] ?? null;
    return manifestFor(locale);
  };

  return {
    mode: "remote",
    hasPack(locale) {
      return getManifest(locale) !== null;
    },
    readCached(locale) {
      const entry = getManifest(locale);
      if (!entry) return null;
      return readPersisted(locale, entry.version, entry.hash);
    },
    async fetchPack(locale) {
      const entry = getManifest(locale);
      if (!entry) throw new Error(`Locale pack "${locale}" is not in the install manifest.`);
      const cached = readPersisted(locale, entry.version, entry.hash);
      if (cached) return cached;
      const rpc = rpcClient;
      if (!rpc) throw new Error("Locale RPC client is not connected.");

      const generation = clientGeneration;
      const key = `${generation}:${locale}:${entry.version}:${entry.hash}`;
      const existing = inflight.get(key);
      if (existing) return existing;

      const task = (async () => {
        let lastError: unknown = null;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          if (generation !== clientGeneration) throw new Error("Locale RPC cancelled after reconnect.");
          try {
            const raw = await rpc(localePackRpc, {
              locale,
              expectedVersion: entry.version,
              expectedHash: entry.hash,
            });
            if (generation !== clientGeneration) throw new Error("Stale locale RPC response discarded.");
            const parsed = localePackResponseSchema.safeParse(raw);
            if (!parsed.success) throw new Error("Invalid locale pack RPC response.");
            if (!parsed.data.ok) {
              const reason = parsed.data.message || parsed.data.error;
              // Structural errors (unsupported / version mismatch) should not retry.
              if (parsed.data.error === "unsupported_locale" || parsed.data.error === "version_mismatch") {
                throw new Error(`Locale pack rejected (${parsed.data.error}): ${reason}`);
              }
              throw new Error(reason);
            }
            if (parsed.data.locale !== locale || parsed.data.version !== entry.version || parsed.data.hash !== entry.hash) {
              throw new Error("Locale pack response metadata did not match manifest.");
            }
            const actualHash = hashLocaleMessages(parsed.data.messages);
            if (actualHash !== entry.hash) {
              throw new Error("Locale pack content hash mismatch.");
            }
            writePersisted(locale, entry.version, entry.hash, parsed.data.messages);
            return parsed.data.messages;
          } catch (error) {
            lastError = error;
            const text = error instanceof Error ? error.message : String(error);
            if (
              text.includes("cancelled") ||
              text.includes("Stale") ||
              text.includes("rejected") ||
              text.includes("mismatch") ||
              text.includes("not found") ||
              text.includes("unknown rpc") ||
              attempt === MAX_RETRIES
            ) {
              throw error;
            }
          }
        }
        throw lastError instanceof Error ? lastError : new Error(String(lastError));
      })();

      inflight.set(key, task);
      task
        .finally(() => {
          if (inflight.get(key) === task) inflight.delete(key);
        })
        .catch(() => {});
      return task;
    },
    setClient(rpc) {
      if (rpcClient !== rpc) {
        clientGeneration++;
        inflight.clear();
      }
      rpcClient = rpc;
    },
    clearCacheForTests() {
      globalCache().clear();
      inflight.clear();
    },
  };
}

export const localePackSource: LocalePackSource = createRemoteLocaleSource();
