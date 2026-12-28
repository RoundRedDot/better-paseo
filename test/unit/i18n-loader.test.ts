import { afterEach, describe, expect, it, vi } from "vitest";
import { hashLocaleMessages } from "../../shared/i18n";
import { LOCALE_PACK_VERSION, type LocalePackMessages } from "../../shared/locale-rpc";
import {
  hostLanguage,
  hostResolvedLocale,
  reportSdkLocale,
  resetHostLanguageForTests,
  setHostI18n,
  subscribeHostLanguage,
} from "../../client/i18n/host-language";
import { createRemoteLocaleSource } from "../../client/i18n/remote";
import {
  getI18nSnapshot,
  getRemoteLocaleMessage,
  requestLanguageSwitch,
  resetI18nLoaderForTests,
  subscribeI18n,
} from "../../client/i18n/loader";
import { getEnhancerPreferences, resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";

const SAMPLE_JA: LocalePackMessages = {
  core: {
    settingsScreenTitle: "\u8a2d\u5b9a",
    languageLoading: "{{language}} \u3092\u8aad\u307f\u8fbc\u307f\u4e2d\u2026",
  },
};
const SAMPLE_JA_HASH = hashLocaleMessages(SAMPLE_JA);

afterEach(() => {
  resetI18nLoaderForTests();
  resetHostLanguageForTests();
  resetEnhancerPreferences();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("Paseo SDK host language bridge", () => {
  it("reads Paseo v0.20.0 SDK locale first and notifies on same-window SDK updates", () => {
    let sdkLocale = "zh-CN";
    resetHostLanguageForTests({
      deviceLocales: () => ["en-US"],
      pilot: true,
    });
    setHostI18n({ get locale() { return sdkLocale; } });
    expect(hostResolvedLocale()).toBe("zh");
    expect(hostLanguage()).toBe("zh");

    let calls = 0;
    subscribeHostLanguage(() => calls++);
    sdkLocale = "ja";
    reportSdkLocale("ja");
    expect(calls).toBe(1);
    expect(hostResolvedLocale()).toBe("ja");
    expect(hostLanguage()).toBe("ja");
  });
});

describe("createRemoteLocaleSource", () => {
  it("fetches, verifies canonical SHA-256, and serves subsequent reads from cache", async () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    };

    const source = createRemoteLocaleSource({
      manifest: { ja: { version: LOCALE_PACK_VERSION, hash: SAMPLE_JA_HASH } },
    });
    source.clearCacheForTests?.();

    const rpc = vi.fn().mockResolvedValue({
      ok: true,
      locale: "ja",
      version: LOCALE_PACK_VERSION,
      hash: SAMPLE_JA_HASH,
      messages: SAMPLE_JA,
    });
    source.setClient(rpc);

    const loaded = await source.fetchPack("ja");
    expect(loaded).toEqual(SAMPLE_JA);
    expect(rpc).toHaveBeenCalledTimes(1);

    // Second fetch hits cache with zero RPC calls.
    expect(source.readCached("ja")).toEqual(SAMPLE_JA);
    expect(await source.fetchPack("ja")).toEqual(SAMPLE_JA);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects tampered payloads whose body hash disagrees with manifest hash", async () => {
    const source = createRemoteLocaleSource({
      manifest: { ja: { version: LOCALE_PACK_VERSION, hash: SAMPLE_JA_HASH } },
    });
    source.clearCacheForTests?.();
    source.setClient(vi.fn().mockResolvedValue({
      ok: true,
      locale: "ja",
      version: LOCALE_PACK_VERSION,
      hash: SAMPLE_JA_HASH,
      messages: { core: { settingsScreenTitle: "Tampered" } },
    }));

    await expect(source.fetchPack("ja")).rejects.toThrow(/hash mismatch/i);
    expect(source.readCached("ja")).toBeNull();
  });

  it("does not retry structural version_mismatch rejections", async () => {
    const source = createRemoteLocaleSource({
      manifest: { ja: { version: LOCALE_PACK_VERSION, hash: SAMPLE_JA_HASH } },
    });
    source.clearCacheForTests?.();
    const rpc = vi.fn().mockResolvedValue({
      ok: false,
      error: "version_mismatch",
      message: "Server has a different pack version",
    });
    source.setClient(rpc);

    await expect(source.fetchPack("ja")).rejects.toThrow(/version_mismatch/);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("requestLanguageSwitch and i18n loader state", () => {
  it("holds pendingLocale and commits host preference only after the pack loads", async () => {
    resetHostLanguageForTests({ deviceLocales: () => ["en-US"], pilot: true });
    let resolvePack: ((messages: LocalePackMessages) => void) | null = null;
    const source = {
      mode: "remote" as const,
      hasPack: (locale: string) => locale === "ja",
      readCached: () => null,
      fetchPack: () => new Promise<LocalePackMessages>((resolve) => { resolvePack = resolve; }),
      setClient: () => {},
    };
    resetI18nLoaderForTests(source);

    const revisions: number[] = [];
    subscribeI18n(() => revisions.push(getI18nSnapshot().revision));

    const switchPromise = requestLanguageSwitch("ja");
    expect(getI18nSnapshot().pendingLocale).toBe("ja");
    // Host preference must NOT be mutated while loading.
    expect(getEnhancerPreferences().language).toBe("system");

    resolvePack!(SAMPLE_JA);
    const ok = await switchPromise;
    expect(ok).toBe(true);
    expect(getEnhancerPreferences().language).toBe("ja");
    expect(getI18nSnapshot().resolvedLocale).toBe("ja");
    expect(getI18nSnapshot().pendingLocale).toBeNull();
    expect(getRemoteLocaleMessage("ja", "core.settingsScreenTitle")).toBe("\u8a2d\u5b9a");
    expect(revisions.length).toBeGreaterThanOrEqual(2);
  });

  it("preserves previous language and preference when loading fails", async () => {
    resetHostLanguageForTests({ deviceLocales: () => ["en-US"], pilot: true });
    updateEnhancerPreferences({ language: "zh" });
    const source = {
      mode: "remote" as const,
      hasPack: (locale: string) => locale === "ja",
      readCached: () => null,
      fetchPack: () => Promise.reject(new Error("network offline")),
      setClient: () => {},
    };
    resetI18nLoaderForTests(source);

    const ok = await requestLanguageSwitch("ja");
    expect(ok).toBe(false);
    expect(getEnhancerPreferences().language).toBe("zh");
    expect(getI18nSnapshot().resolvedLocale).toBe("zh");
    expect(getI18nSnapshot().pendingError).toContain("network offline");
  });

  it("invalidates stale local pending switch when another device updates host preference", async () => {
    resetHostLanguageForTests({ deviceLocales: () => ["en-US"], pilot: true });
    let resolvePack: ((messages: LocalePackMessages) => void) | null = null;
    const source = {
      mode: "remote" as const,
      hasPack: (locale: string) => locale === "ja",
      readCached: () => null,
      fetchPack: () => new Promise<LocalePackMessages>((resolve) => { resolvePack = resolve; }),
      setClient: () => {},
    };
    resetI18nLoaderForTests(source);
    subscribeI18n(() => {});

    const pending = requestLanguageSwitch("ja");
    expect(getI18nSnapshot().pendingLocale).toBe("ja");

    // Simulate remote preference change arriving from another device.
    updateEnhancerPreferences({ language: "zh" });
    expect(getI18nSnapshot().pendingLocale).toBeNull();

    resolvePack!(SAMPLE_JA);
    expect(await pending).toBe(false);
    expect(getEnhancerPreferences().language).toBe("zh");
  });
});
