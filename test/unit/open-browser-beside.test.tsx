import React, { useContext } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hostState = vi.hoisted(() => ({
  useWorkspaceLayout: undefined as ((workspaceId: string) => unknown) | undefined,
}));

vi.mock("react-native", async () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", async (original) => ({
  ...await original<object>(),
  get useWorkspaceLayout() {
    return hostState.useWorkspaceLayout;
  },
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: (props: object) => React.createElement("Icon", props),
    ScrollView: rn.ScrollView,
    Modal: rn.View,
    TextInput: rn.TextInput,
    useToast: () => ({ show() {}, error() {} }),
  };
});

import { SidebarFileBleed } from "../../client/details/file-preview";
import {
  ChatBrowserProvider,
  hasVisibleTasksDetailChat,
  openWorkspaceBrowserBeside,
  type WorkspaceBrowserLayout,
  type WorkspaceBrowserPane,
  type WorkspaceBrowserPlacement,
  type WorkspaceBrowserTab,
} from "../../client/components/open-browser-beside";
import { openLink, type OpenBrowserBeside } from "../../client/components/open-link";
import { ChatBrowserContext } from "../../client/components/use-link-card";

const os = globalThis as { __rnMockOS?: string };

interface SimulatedWorkspace {
  layout: WorkspaceBrowserLayout;
  openBrowser: ReturnType<typeof vi.fn<(input: { readonly url: string; readonly workspaceId: string; readonly serverId?: string }) => void>>;
  moveCalls: Array<{ tabId: string; placement: WorkspaceBrowserPlacement }>;
  focusCalls: string[];
  openedUrls: Array<{ browserId: string; url: string; workspaceId: string; serverId?: string }>;
  getState(): { panes: WorkspaceBrowserPane[]; tabs: WorkspaceBrowserTab[]; focusedPaneId: string | null; sidePaneId: string | null };
}

/**
 * Mirrors Paseo 0.23's `createPluginHostNavigation.openBrowser` + `useWorkspaceLayout`
 * store transitions (`openTab` into focused main pane, `ensureSidePane`, `moveTabToPane`
 * with departure successor restoration, and `focusTab`).
 */
function createSimulatedWorkspace(initial?: {
  panes?: Array<{ id: string; kind: "main" | "explorer"; tabIds: string[]; activeTabId: string | null }>;
  tabs?: WorkspaceBrowserTab[];
  focusedPaneId?: string | null;
  sidePaneId?: string | null;
}): SimulatedWorkspace {
  const panes = (initial?.panes ?? [
    { id: "pane-left", kind: "main" as const, tabIds: ["tab-agent"], activeTabId: "tab-agent" },
  ]).map((pane) => ({ ...pane, tabIds: [...pane.tabIds] }));
  const tabs: Array<{ id: string; paneId: string | null; panelId: string; params: Record<string, string | number | undefined> }> = (
    initial?.tabs ?? [{ id: "tab-agent", paneId: "pane-left", panelId: "paseo/agent", params: { agentId: "agent-1" } }]
  ).map((tab) => ({ ...tab, params: { ...tab.params } }));
  const previousActiveByPane = new Map<string, string[]>();
  for (const pane of panes) {
    if (pane.activeTabId) previousActiveByPane.set(pane.id, [pane.activeTabId]);
  }
  let focusedPaneId: string | null = initial?.focusedPaneId ?? "pane-left";
  let sidePaneId: string | null = initial?.sidePaneId ?? null;
  let browserSeq = 0;
  let splitSeq = 0;
  const moveCalls: Array<{ tabId: string; placement: WorkspaceBrowserPlacement }> = [];
  const focusCalls: string[] = [];
  const openedUrls: Array<{ browserId: string; url: string; workspaceId: string; serverId?: string }> = [];

  const rememberActive = (paneId: string, tabId: string) => {
    const history = (previousActiveByPane.get(paneId) ?? []).filter((id) => id !== tabId);
    history.push(tabId);
    previousActiveByPane.set(paneId, history);
  };

  const ensureSidePane = () => {
    if (sidePaneId && panes.some((pane) => pane.id === sidePaneId && pane.kind === "main")) {
      return sidePaneId;
    }
    const created = `pane-side-${++splitSeq}`;
    panes.push({ id: created, kind: "main", tabIds: [], activeTabId: null });
    sidePaneId = created;
    return created;
  };

  const moveToPane = (tabId: string, toPaneId: string) => {
    const tab = tabs.find((candidate) => candidate.id === tabId);
    const dest = panes.find((pane) => pane.id === toPaneId);
    if (!tab || !dest) throw new Error(`Cannot move ${tabId} to ${toPaneId}`);
    if (tab.paneId === toPaneId) return { tabId, paneId: toPaneId };
    const source = panes.find((pane) => pane.id === tab.paneId);
    if (source) {
      source.tabIds = source.tabIds.filter((id) => id !== tabId);
      const history = (previousActiveByPane.get(source.id) ?? []).filter((id) => id !== tabId && source.tabIds.includes(id));
      previousActiveByPane.set(source.id, history);
      if (source.activeTabId === tabId) {
        source.activeTabId = history.at(-1) ?? source.tabIds.at(-1) ?? null;
      }
    }
    tab.paneId = dest.id;
    if (!dest.tabIds.includes(tabId)) dest.tabIds.push(tabId);
    dest.activeTabId = tabId;
    rememberActive(dest.id, tabId);
    focusedPaneId = dest.id;
    return { tabId, paneId: dest.id };
  };

  const openBrowser = vi.fn(({ url, workspaceId, serverId }: { readonly url: string; readonly workspaceId: string; readonly serverId?: string }) => {
    const browserId = `browser-${++browserSeq}`;
    const tabId = `tab-${browserId}`;
    openedUrls.push({ browserId, url, workspaceId, serverId });
    const targetPane = panes.find((pane) => pane.id === focusedPaneId && pane.kind === "main")
      ?? panes.find((pane) => pane.kind === "main")!;
    tabs.push({ id: tabId, paneId: targetPane.id, panelId: "paseo/browser", params: { browserId } });
    targetPane.tabIds.push(tabId);
    targetPane.activeTabId = tabId;
    rememberActive(targetPane.id, tabId);
    focusedPaneId = targetPane.id;
  });

  const layout: WorkspaceBrowserLayout = {
    get: () => ({
      panes: panes.map((pane) => ({ ...pane, tabIds: [...pane.tabIds] })),
      tabs: tabs.map((tab) => ({ ...tab, params: { ...tab.params } })),
      focusedPaneId,
    }),
    moveTab: (tabId, placement) => {
      moveCalls.push({ tabId, placement });
      if (placement.type === "beside") {
        return moveToPane(tabId, ensureSidePane());
      }
      if (placement.type === "pane") {
        return moveToPane(tabId, placement.paneId);
      }
      const created = `pane-split-${++splitSeq}`;
      panes.push({ id: created, kind: "main", tabIds: [], activeTabId: null });
      return moveToPane(tabId, created);
    },
    focusTab: (tabId) => {
      focusCalls.push(tabId);
      const tab = tabs.find((candidate) => candidate.id === tabId);
      const pane = tab?.paneId ? panes.find((candidate) => candidate.id === tab.paneId) : undefined;
      if (!tab || !pane) return;
      pane.activeTabId = tab.id;
      rememberActive(pane.id, tab.id);
      focusedPaneId = pane.id;
    },
  };

  return {
    layout,
    openBrowser,
    moveCalls,
    focusCalls,
    openedUrls,
    getState: () => ({ panes, tabs, focusedPaneId, sidePaneId }),
  };
}

afterEach(() => {
  os.__rnMockOS = undefined;
  hostState.useWorkspaceLayout = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Paseo 0.23 desktop workspace browser beside fallback", () => {
  it("opens local preview HTTP links with URL fragments in the side pane while keeping the conversation visible", () => {
    const sim = createSimulatedWorkspace();
    const previewUrl = "http://127.0.0.1:57225/d/c51d6e25c732c63d/#board=update.html%3Fstate%3Dtoast%26theme%3Dlight%401180";

    const handled = openWorkspaceBrowserBeside({
      url: previewUrl,
      workspaceId: "wks_demo",
      agentId: "agent-1",
      serverId: "srv_local",
      openBrowser: sim.openBrowser,
      layout: sim.layout,
    });

    expect(handled).toBe(true);
    expect(sim.openedUrls).toEqual([
      {
        browserId: "browser-1",
        url: previewUrl,
        workspaceId: "wks_demo",
        serverId: "srv_local",
      },
    ]);
    expect(sim.moveCalls).toEqual([{ tabId: "tab-browser-1", placement: { type: "beside" } }]);
    const state = sim.getState();
    expect(state.panes).toEqual([
      { id: "pane-left", kind: "main", tabIds: ["tab-agent"], activeTabId: "tab-agent" },
      { id: "pane-side-1", kind: "main", tabIds: ["tab-browser-1"], activeTabId: "tab-browser-1" },
    ]);
  });

  it("reuses an already-focused side pane without moving the new browser tab again", () => {
    const sim = createSimulatedWorkspace({
      panes: [
        { id: "pane-left", kind: "main", tabIds: ["tab-agent"], activeTabId: "tab-agent" },
        { id: "pane-right", kind: "main", tabIds: ["tab-browser-0"], activeTabId: "tab-browser-0" },
      ],
      tabs: [
        { id: "tab-agent", paneId: "pane-left", panelId: "paseo/agent", params: { agentId: "agent-1" } },
        { id: "tab-browser-0", paneId: "pane-right", panelId: "paseo/browser", params: { browserId: "browser-0" } },
      ],
      focusedPaneId: "pane-right",
      sidePaneId: "pane-right",
    });

    const handled = openWorkspaceBrowserBeside({
      url: "http://127.0.0.1:57225/d/c51d6e25c732c63d/",
      workspaceId: "wks_demo",
      agentId: "agent-1",
      openBrowser: sim.openBrowser,
      layout: sim.layout,
    });

    expect(handled).toBe(true);
    expect(sim.moveCalls).toEqual([]);
    const state = sim.getState();
    expect(state.panes).toEqual([
      { id: "pane-left", kind: "main", tabIds: ["tab-agent"], activeTabId: "tab-agent" },
      { id: "pane-right", kind: "main", tabIds: ["tab-browser-0", "tab-browser-1"], activeTabId: "tab-browser-1" },
    ]);
  });

  it("places the browser in the opposite main pane when the conversation itself lives in the side pane", () => {
    const sim = createSimulatedWorkspace({
      panes: [
        { id: "pane-left", kind: "main", tabIds: ["tab-file"], activeTabId: "tab-file" },
        { id: "pane-right", kind: "main", tabIds: ["tab-agent"], activeTabId: "tab-agent" },
      ],
      tabs: [
        { id: "tab-file", paneId: "pane-left", panelId: "paseo/file", params: { path: "README.md" } },
        { id: "tab-agent", paneId: "pane-right", panelId: "paseo/agent", params: { agentId: "agent-1" } },
      ],
      focusedPaneId: "pane-right",
      sidePaneId: "pane-right",
    });

    const handled = openWorkspaceBrowserBeside({
      url: "https://example.com/pr/42",
      workspaceId: "wks_demo",
      agentId: "agent-1",
      openBrowser: sim.openBrowser,
      layout: sim.layout,
    });

    expect(handled).toBe(true);
    expect(sim.moveCalls).toEqual([
      { tabId: "tab-browser-1", placement: { type: "beside" } },
      { tabId: "tab-browser-1", placement: { type: "pane", paneId: "pane-left" } },
    ]);
    const state = sim.getState();
    expect(state.panes).toEqual([
      { id: "pane-left", kind: "main", tabIds: ["tab-file", "tab-browser-1"], activeTabId: "tab-browser-1" },
      { id: "pane-right", kind: "main", tabIds: ["tab-agent"], activeTabId: "tab-agent" },
    ]);
  });

  it("wires ChatBrowserProvider on web desktop, keeps callback identity stable across streamed updates, and prefers native openBrowserBeside", async () => {
    os.__rnMockOS = "web";
    const sim = createSimulatedWorkspace();
    const openUrl = vi.fn();
    vi.stubGlobal("paseoDesktop", { opener: { openUrl } });
    hostState.useWorkspaceLayout = vi.fn(() => sim.layout);

    const seen: Array<OpenBrowserBeside | undefined> = [];
    function Probe() {
      seen.push(useContext(ChatBrowserContext));
      return null;
    }

    const baseProps = {
      agentId: "agent-1",
      workspaceId: "wks_demo",
      host: { id: "srv_local", label: "local" },
      layout: { compact: false, platform: "web" as const },
    };

    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(
        <ChatBrowserProvider source={{ ...baseProps, navigation: { openBrowser: sim.openBrowser } }}>
          <Probe />
        </ChatBrowserProvider>,
      );
    });
    // Streamed chunk re-render with a fresh navigation object keeps the exact same callback reference.
    await act(async () => {
      renderer.update(
        <ChatBrowserProvider source={{ ...baseProps, navigation: { openBrowser: (req) => sim.openBrowser(req) } }}>
          <Probe />
        </ChatBrowserProvider>,
      );
    });

    expect(seen).toHaveLength(2);
    expect(typeof seen[0]).toBe("function");
    expect(seen[1]).toBe(seen[0]);

    openLink("http://127.0.0.1:57225/d/demo/", seen[1]);
    expect(sim.openedUrls).toHaveLength(1);
    expect(openUrl).not.toHaveBeenCalled();

    // When a host with PR #13446 supplies `openBrowserBeside`, prefer it directly.
    const hostBeside = vi.fn();
    await act(async () => {
      renderer.update(
        <ChatBrowserProvider source={{ ...baseProps, openBrowserBeside: hostBeside, navigation: { openBrowser: sim.openBrowser } }}>
          <Probe />
        </ChatBrowserProvider>,
      );
    });
    expect(seen.at(-1)).toBe(hostBeside);
    await act(async () => renderer.unmount());
  });

  it("keeps Tasks board sidebar conversations opening in the external browser without leaving the board", async () => {
    os.__rnMockOS = "web";
    const sim = createSimulatedWorkspace();
    const openUrl = vi.fn();
    vi.stubGlobal("paseoDesktop", { opener: { openUrl } });
    hostState.useWorkspaceLayout = vi.fn(() => sim.layout);

    let captured: OpenBrowserBeside | undefined;
    function Probe() {
      captured = useContext(ChatBrowserContext);
      return null;
    }

    const source = {
      agentId: "agent-1",
      workspaceId: "wks_demo",
      host: { id: "srv_local", label: "local" },
      layout: { compact: false, platform: "web" as const },
      navigation: { openBrowser: sim.openBrowser },
    };

    // 1. Same-host sidebar tree enclosed by `SidebarFileBleed`.
    let sameHost!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      sameHost = TestRenderer.create(
        <SidebarFileBleed insets={{ left: 0, right: 0 }}>
          <ChatBrowserProvider source={source}>
            <Probe />
          </ChatBrowserProvider>
        </SidebarFileBleed>,
      );
    });
    expect(captured).toBeUndefined();
    openLink("http://127.0.0.1:57225/d/demo/", captured);
    expect(sim.openBrowser).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:57225/d/demo/");
    await act(async () => sameHost.unmount());

    // 2. Cross-host `AgentChat` inside visible `[data-bcdetailchat]`: falls back externally;
    //    when hidden (`getClientRects()` empty), workspace chat opens beside again.
    openUrl.mockClear();
    let detailChatVisible = true;
    vi.stubGlobal("document", {
      querySelectorAll: () => [{
        getClientRects: () => (detailChatVisible ? [{ width: 360, height: 640 }] : []),
      }],
    });
    expect(hasVisibleTasksDetailChat()).toBe(true);

    let crossHost!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      crossHost = TestRenderer.create(
        <ChatBrowserProvider source={source}>
          <Probe />
        </ChatBrowserProvider>,
      );
    });
    openLink("http://127.0.0.1:57225/d/demo/", captured);
    expect(sim.openBrowser).not.toHaveBeenCalled();
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:57225/d/demo/");

    detailChatVisible = false;
    expect(hasVisibleTasksDetailChat()).toBe(false);
    openLink("http://127.0.0.1:57225/d/demo/", captured);
    expect(sim.openBrowser).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledTimes(1);
    await act(async () => crossHost.unmount());
  });

  it("falls back to external browser on compact layouts, unavailable workspaces, or partial layout handles without double-opening", async () => {
    os.__rnMockOS = "web";
    const openUrl = vi.fn();
    vi.stubGlobal("paseoDesktop", { opener: { openUrl } });

    // Unavailable workspace before `openBrowser`: falls back to external browser.
    const unavailableOpen = vi.fn();
    const unavailableLayout: WorkspaceBrowserLayout = {
      get: () => {
        throw new Error("The workspace is not available on this client.");
      },
      moveTab: vi.fn(),
      focusTab: vi.fn(),
    };
    const res = openWorkspaceBrowserBeside({
      url: "https://example.com/docs",
      workspaceId: "wks_missing",
      agentId: "agent-1",
      openBrowser: unavailableOpen,
      layout: unavailableLayout,
    });
    expect(res).toBe(false);
    expect(unavailableOpen).not.toHaveBeenCalled();

    // `moveTab` throwing after `openBrowser` already created the tab does not also open an external window.
    const sim = createSimulatedWorkspace();
    const throwingMoveLayout: WorkspaceBrowserLayout = {
      ...sim.layout,
      moveTab: () => {
        throw new Error("Pane cannot be split any further");
      },
    };
    openLink("https://example.com/already-opened", (url) =>
      openWorkspaceBrowserBeside({
        url,
        workspaceId: "wks_demo",
        agentId: "agent-1",
        openBrowser: sim.openBrowser,
        layout: throwingMoveLayout,
      }));
    expect(sim.openBrowser).toHaveBeenCalledTimes(1);
    expect(openUrl).not.toHaveBeenCalled();

    // Compact layout or partial `useWorkspaceLayout` mock provides `undefined` in ChatBrowserContext.
    hostState.useWorkspaceLayout = vi.fn(() => ({ open: vi.fn() }));
    let captured: OpenBrowserBeside | undefined = () => true;
    function Probe() {
      captured = useContext(ChatBrowserContext);
      return null;
    }
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(
        <ChatBrowserProvider
          source={{
            agentId: "agent-1",
            workspaceId: "wks_demo",
            host: { id: "srv_local", label: "local" },
            layout: { compact: false, platform: "web" },
            navigation: { openBrowser: sim.openBrowser },
          }}
        >
          <Probe />
        </ChatBrowserProvider>,
      );
    });
    expect(captured).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
