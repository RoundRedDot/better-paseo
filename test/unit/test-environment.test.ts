import { describe, expect, it, vi } from "vitest";

// The unit environment matches Hermes whichever Node runs it
// (`helpers/no-node-web-storage.ts`).
describe("unit test environment", () => {
  it("starts without Node's Web Storage, so no test inherits another's stored route", () => {
    expect(typeof localStorage).toBe("undefined");
    expect(typeof sessionStorage).toBe("undefined");
  });

  it("still lets a test stub storage and restores the absence", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
    sessionStorage.setItem("k", "v");
    expect(sessionStorage.getItem("k")).toBe("v");
    vi.unstubAllGlobals();
    expect(typeof sessionStorage).toBe("undefined");
  });
});
