import React from "react";
import { expect, it, vi } from "vitest";
import type { LinkCardConfig } from "../../client/components/link-card";

const host = vi.hoisted(() => ({
  local: false,
  reveal: vi.fn(async () => ({ error: null })),
  update: vi.fn<(pane: string, config: LinkCardConfig) => void>(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("@getpaseo/plugin/client", () => ({
  usePaseo: () => null,
  useRpc: () => host.reveal,
  useIsLocalDaemon: () => host.local,
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => ({}), copyText: vi.fn() }));
vi.mock("../../client/components/link-card", () => ({
  paneIdFor: () => "test-pane", retainLinkPane: () => undefined, updateLinkPane: host.update,
}));
await import("./helpers/quiet-renderer");
const { act, create } = await import("react-test-renderer");
const { seedMarkBitmaps } = await import("../../client/components/marks");
const { updateEnhancerPreferences } = await import("../../client/preferences");
const { useLinkServices } = await import("../../client/components/use-link-card");

it("only offers the selected file opener on the local daemon and opens the original path", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  seedMarkBitmaps({ "editor:system-file": "system.png", "editor:vscode": "code.png" });
  updateEnhancerPreferences({ language: "zh", fileOpenApp: "system" });
  const tokens = {} as LinkCardConfig["tokens"];
  function View() {
    useLinkServices(tokens);
    return null;
  }
  const opener = () => host.update.mock.calls.at(-1)![1].opener;
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(React.createElement(View)); });
  expect(opener()).toBeUndefined();
  host.local = true;
  act(() => tree.update(React.createElement(View)));
  expect(opener()).toMatchObject({ icon: "system.png", tip: "用系统应用打开" });
  act(() => updateEnhancerPreferences({ fileOpenApp: "vscode" }));
  expect(opener()).toMatchObject({ icon: "code.png", tip: "用 VS Code 打开" });
  opener()!.open("/tmp/report.html", "/tmp");
  expect(host.reveal).toHaveBeenCalledWith({ path: "/tmp/report.html", cwd: "/tmp", expectedApp: "vscode" });
  act(() => tree.unmount());
  vi.unstubAllGlobals();
});
