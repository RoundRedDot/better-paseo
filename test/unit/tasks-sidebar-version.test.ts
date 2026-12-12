import { afterEach, expect, it, vi } from "vitest";
import { readSidebarSupport, supportsSidebarOverview } from "../../client/tasks/board/sidebar-version";

vi.mock("react-native", async () => import("./helpers/rn-mock"));
afterEach(() => { vi.unstubAllGlobals(); });

it.each([undefined, null, "", "unknown", "0.17.0", "0.20.99", "0.21.0-beta.1", "0.21.0", "0.21.0+local"])("keeps the old sidebar on %s", (version) => {
  expect(supportsSidebarOverview(version)).toBe(false);
});
it.each(["0.21.1", "0.21.10", "0.22.0-beta.1", "1.0.0"])("offers the overview after 0.21.0 on %s", (version) => {
  expect(supportsSidebarOverview(version)).toBe(true);
});

it("reads the desktop app version and keeps an unidentified web client on the old row", async () => {
  vi.stubGlobal("__rnMockOS", "web");
  vi.stubGlobal("paseoDesktop", undefined);
  expect(await readSidebarSupport()).toBe(false);
  const invoke = vi.fn(async () => ({ appVersion: "0.21.1" }));
  vi.stubGlobal("paseoDesktop", { invoke });
  expect(await readSidebarSupport()).toBe(true);
  expect(invoke).toHaveBeenCalledWith("desktop_get_runtime_info");
});

it.each(["android", "ios"])("checks the installed %s app manifest", async (os) => {
  vi.stubGlobal("__rnMockOS", os);
  for (const version of ["0.21.0", "0.21.1"]) {
    vi.stubGlobal("expo", { modules: { ExponentConstants: { manifest: os === "ios" ? { version } : JSON.stringify({ version }) } } });
    expect(await readSidebarSupport()).toBe(version === "0.21.1");
  }
});
