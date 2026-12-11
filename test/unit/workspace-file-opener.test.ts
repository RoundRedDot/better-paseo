import { describe, expect, it, vi } from "vitest";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { workspaceFileOpener } from "../../client/workspace-file-opener";

const client = {} as PluginClientContext;

function setup() {
  const open = vi.fn();
  const tabs = [
    { id: "another-chat", panelId: "paseo/agent", params: { agentId: "other" } },
    { id: "source-chat", panelId: "paseo/agent", params: { agentId: "remote-agent" } },
  ];
  const panes = [
    { id: "focused-pane", activeTabId: "another-chat" },
    { id: "source-pane", activeTabId: "source-chat" },
  ];
  const workspaceLayout = vi.fn(() => ({ open, get: () => ({ tabs, panes }) }));
  return { open, workspaceLayout, openFile: workspaceFileOpener({ ...client, workspaceLayout })! };
}

describe("workspace file opener", () => {
  it("uses the source workspace, agent directory, visible chat pane and line range", () => {
    const { workspaceLayout, open, openFile } = setup();
    expect(openFile("remote-workspace", "remote-agent", "../src/my file.ts#L11-L19", "/home/demo/repo/packages")).toBe(true);
    expect(workspaceLayout).toHaveBeenCalledWith("remote-workspace");
    expect(open).toHaveBeenCalledWith({
      panelId: "paseo/file", params: { path: "/home/demo/repo/src/my file.ts", lineStart: 11, lineEnd: 19 },
    }, { placement: { type: "pane", paneId: "source-pane" } });
  });

  it("sends a Windows path and the line without its column; lets Paseo choose the pane for an unlisted chat", () => {
    const { open, openFile } = setup();
    expect(openFile("workspace", "unlisted", "C:\\repo\\src\\main.ts:10:2")).toBe(true);
    expect(open).toHaveBeenCalledWith({ panelId: "paseo/file", params: { path: "C:/repo/src/main.ts", lineStart: 10 } }, undefined);
  });

  it("expands the host's home, requires a known base for relative paths and rejects network paths", () => {
    const { open, openFile } = setup();
    expect(openFile("workspace", "remote-agent", "~/README.md", undefined, "/home/demo")).toBe(true);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ params: { path: "/home/demo/README.md" } }), expect.anything());
    expect(openFile("workspace", "remote-agent", "README.md")).toBe(false);
    expect(openFile("workspace", "remote-agent", "//example.test/share/main.ts")).toBe(false);
    expect(openFile("", "remote-agent", "/repo/README.md")).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("allows the existing fallback with an old client or if the workspace is unavailable", () => {
    expect(workspaceFileOpener(client)).toBeUndefined();
    const { open, openFile } = setup();
    open.mockImplementation(() => { throw new Error("Workspace unavailable"); });
    expect(openFile("workspace", "remote-agent", "/repo/README.md")).toBe(false);
  });
});
