import { afterEach, expect, it, vi } from "vitest";
import { readSidebarSupport, supportsSidebarOverview } from "../../client/tasks/board/sidebar-version";

vi.mock("react-native", async () => import("./helpers/rn-mock"));
afterEach(() => { vi.unstubAllGlobals(); });

it.each([undefined, null, "", "unknown", "0.17.0", "0.20.99", "0.21.0-beta.1", "0.21.0-beta.2+local"])("keeps the old sidebar on %s", (version) => {
  expect(supportsSidebarOverview(version)).toBe(false);
});
it.each(["0.21.0", "v0.21.0", "0.21.0+local", "0.21.1", "0.21.10", "0.22.0-beta.1", "1.0.0"])("offers the overview from 0.21.0 on %s", (version) => {
  expect(supportsSidebarOverview(version)).toBe(true);
});

it("reads the desktop app version and keeps an unidentified web client on the old row", async () => {
  vi.stubGlobal("__rnMockOS", "web");
  vi.stubGlobal("paseoDesktop", undefined);
  expect(await readSidebarSupport()).toBe(false);
  const invoke = vi.fn(async () => ({ appVersion: "0.21.0" }));
  vi.stubGlobal("paseoDesktop", { invoke });
  expect(await readSidebarSupport()).toBe(true);
  expect(invoke).toHaveBeenCalledWith("desktop_get_runtime_info");
});

it.each(["macos", "linux"])("offers the overview on the %s desktop without an Expo manifest", async (os) => {
  vi.stubGlobal("__rnMockOS", os);
  vi.stubGlobal("expo", undefined);
  expect(await readSidebarSupport()).toBe(true);
});

it.each(["android", "ios"])("checks the installed %s app manifest", async (os) => {
  vi.stubGlobal("__rnMockOS", os);
  for (const version of ["0.20.99", "0.21.0", "0.21.1"]) {
    vi.stubGlobal("expo", { modules: { ExponentConstants: { manifest: os === "ios" ? { version } : JSON.stringify({ version }) } } });
    expect(await readSidebarSupport()).toBe(version !== "0.20.99");
  }
});

it.each([["21000001", false], ["21000999", true]] as const)("checks the 0.21.0 iOS build %s when the version omits the beta suffix", async (buildNumber, enabled) => {
  vi.stubGlobal("__rnMockOS", "ios");
  vi.stubGlobal("expo", { modules: { ExponentConstants: { manifest: { version: "0.21.0", ios: { buildNumber } } } } });
  expect(await readSidebarSupport()).toBe(enabled);
});
