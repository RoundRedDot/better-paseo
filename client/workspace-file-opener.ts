import type { PluginClientContext } from "@getpaseo/plugin/client";
import { isNetworkOrDevicePath } from "../shared/network-path";
import { resolveLocalLink } from "./components/markdown/render/local-path";
import { splitFileLocation } from "./paths/file-location";

type FileTarget = { panelId: "paseo/file"; params: ReturnType<typeof splitFileLocation> };
type PanePlacement = { placement: { type: "pane"; paneId: string } };
type WorkspaceLayoutClient = PluginClientContext & {
  workspaceLayout?(workspaceId: string): {
    get(): {
      panes: readonly { id: string; activeTabId: string | null }[];
      tabs: readonly { id: string; panelId: string; params: { agentId?: unknown } }[];
    };
    open(target: FileTarget, options?: PanePlacement): unknown;
  };
};

export type OpenWorkspaceFile = (workspaceId: string, agentId: string, target: string, cwd?: string, home?: string) => boolean;

export function workspaceFileOpener(client: WorkspaceLayoutClient): OpenWorkspaceFile | undefined {
  if (typeof client.workspaceLayout !== "function") return undefined;
  const layoutFor = client.workspaceLayout.bind(client);
  return (workspaceId, agentId, target, cwd, home) => {
    const { path, lineStart, lineEnd } = splitFileLocation(target);
    if (!workspaceId || !path || /[\\/]$/.test(path) || isNetworkOrDevicePath(path)) return false;
    const expanded = home && path.startsWith("~/") ? home + path.slice(1) : path;
    const absolute = resolveLocalLink(expanded, cwd);
    // The panel resolves relative paths against the workspace, which can differ from the agent's cwd.
    if (!/^(?:\/|[A-Za-z]:\/)/.test(absolute) || isNetworkOrDevicePath(absolute)) return false;
    try {
      const layout = layoutFor(workspaceId);
      const { panes, tabs } = layout.get();
      const agentTabs = tabs.filter((tab) => tab.panelId === "paseo/agent" && tab.params.agentId === agentId);
      const visiblePanes = panes.filter((pane) => agentTabs.some((tab) => tab.id === pane.activeTabId));
      const pane = visiblePanes.length === 1 ? visiblePanes[0] : undefined;
      layout.open({
        panelId: "paseo/file",
        params: {
          path: absolute,
          ...(lineStart !== undefined ? { lineStart } : {}),
          ...(lineEnd !== undefined ? { lineEnd } : {}),
        },
      }, pane ? { placement: { type: "pane", paneId: pane.id } } : undefined);
      return true;
    } catch {
      return false;
    }
  };
}
