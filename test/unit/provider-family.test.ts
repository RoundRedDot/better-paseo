import { describe, expect, it, vi } from "vitest";

import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";
const rpc = vi.hoisted(() => vi.fn(async () => ({ codex: false })));
vi.mock("@getpaseo/plugin/client", () => ({ usePaseo: () => ({}), useRpc: () => rpc }));
import { createProviderFamilyStore, useCodexProvider } from "../../client/state/provider-family";
import { providerIsClaude, providerIsCodex, providerFamilies } from "../../server/provider-family";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("provider family", () => {
  it("returns only the configured family and does not expose environment values", async () => {
    const get = vi.fn(async () => ({ config: { providers: {
      "my-codex": { extends: "codex", env: { KEY: "secret-value" } },
      "my-claude": { extends: "claude" },
    } } }));
    const paseo = { config: { get } } as unknown as Parameters<typeof providerIsCodex>[1];
    expect(await providerIsCodex("my-codex", paseo)).toBe(true);
    expect(await providerIsCodex("my-claude", paseo)).toBe(false);
    expect(await providerIsCodex("unknown", paseo)).toBe(false);
    expect(await providerIsCodex("codex", paseo)).toBe(true);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("reports the claude family too, including custom providers that extend it", async () => {
    const get = vi.fn(async () => ({ config: { providers: {
      "my-codex": { extends: "codex" },
      "my-claude": { extends: "claude" },
    } } }));
    const paseo = { config: { get } } as unknown as Parameters<typeof providerFamilies>[1];
    expect(await providerFamilies("my-claude", paseo)).toEqual({ codex: false, claude: true });
    expect(await providerFamilies("my-codex", paseo)).toEqual({ codex: true, claude: false });
    expect(await providerFamilies("claude", paseo)).toEqual({ codex: false, claude: true });
    expect(await providerIsClaude("my-claude", paseo)).toBe(true);
    expect(await providerIsClaude("my-codex", paseo)).toBe(false);
    expect(await providerIsClaude("unknown", paseo)).toBe(false);
    expect(get).toHaveBeenCalledTimes(5);
  });

  it("converts configuration errors without exposing their contents", async () => {
    const paseo = { config: { get: vi.fn().mockRejectedValue(new Error("secret-value")) } } as unknown as Parameters<typeof providerIsCodex>[1];
    await expect(providerIsCodex("custom", paseo)).rejects.toThrow("Provider family lookup failed");
  });

  it("keeps the claude family flag alongside codex", async () => {
    const store = createProviderFamilyStore();
    const read = vi.fn(async () => ({ codex: false, claude: true }));
    await store.load("my-claude", read);
    expect(store.get("my-claude")).toBe(false);
    expect(store.getClaude("my-claude")).toBe(true);
  });

  it("shares in-flight reads and notifies subscribers once", async () => {
    const store = createProviderFamilyStore();
    const notify = vi.fn();
    const unsubscribe = store.subscribe(notify);
    let resolve!: (result: { codex: boolean }) => void;
    const read = vi.fn(() => new Promise<{ codex: boolean }>((done) => { resolve = done; }));
    const first = store.load("my-codex", read);
    const second = store.load("my-codex", read);
    expect(read).toHaveBeenCalledOnce();
    resolve({ codex: true });
    await Promise.all([first, second]);
    expect(store.get("my-codex")).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    await store.load("my-codex", read);
    expect(read).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it.each([new Error("Transport closed"), Object.assign(new Error("private"), { name: "DaemonConnectionError" }),
    { code: "DAEMON_REQUEST_TIMEOUT" }, { code: "DAEMON_CONNECTION_LOST" }])("separates disconnects from server failures (%o)", async (failure) => {
    const store = createProviderFamilyStore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = vi.fn().mockRejectedValue(failure);
    try {
      await store.load("custom", read);
      await store.load("custom", read);
      expect(warn).toHaveBeenCalledExactlyOnceWith("Provider family lookup interrupted by daemon connection.");
      expect(error).not.toHaveBeenCalled();
      await store.load("custom", async () => { throw new Error("private"); });
      expect(error).toHaveBeenCalledExactlyOnceWith("Could not determine provider family.");
      await store.load("custom", async () => ({ codex: true }));
      await store.load("custom", read, true);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally { warn.mockRestore(); error.mockRestore(); }
  });

  it("reports a failed lookup without caching it and permits a later retry", async () => {
    const store = createProviderFamilyStore();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = vi.fn().mockRejectedValueOnce(new Error("secret-value")).mockResolvedValueOnce({ codex: true });
    try {
      await store.load("my-codex", read);
      expect(store.get("my-codex")).toBeUndefined();
      expect(error).toHaveBeenCalledExactlyOnceWith("Could not determine provider family.");
      await store.load("my-codex", read);
      expect(store.get("my-codex")).toBe(true);
    } finally { error.mockRestore(); }
  });

  it("resolves antigravity without an RPC", async () => {
    function Probe() { return String(useCodexProvider("antigravity")); }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    try {
      expect(renderer.toJSON()).toBe("false");
      expect(rpc).not.toHaveBeenCalled();
    } finally { act(() => renderer.unmount()); }
  });

  it("shares polling, retries failures, and applies provider changes until the last observer leaves", async () => {
    vi.useFakeTimers();
    const store = createProviderFamilyStore();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const read = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ codex: true }).mockResolvedValue({ codex: false });
    const a = store.watch("custom", read);
    const b = store.watch("custom", read);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(299_999);
      expect(read).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(store.get("custom")).toBe(true);
      a();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(store.get("custom")).toBe(false);
      expect(read).toHaveBeenCalledTimes(3);
      b();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(read).toHaveBeenCalledTimes(3);
    } finally { error.mockRestore(); vi.useRealTimers(); }
  });
});
