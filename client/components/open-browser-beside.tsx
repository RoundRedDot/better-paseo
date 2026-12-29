import React, { useCallback, useContext, useRef } from "react";
import { Platform } from "react-native";
import * as pluginClient from "@getpaseo/plugin/client";
import { SidebarFileBleedContext } from "../details/file-preview";
import type { ComposerTimelineItemProps, TimelineHostNavigation } from "../ui/chat-composer";
import type { OpenBrowserBeside } from "./open-link";
import { ChatBrowserContext } from "./use-link-card";

export interface WorkspaceBrowserPane {
  readonly id: string;
  readonly kind: "main" | "explorer";
  readonly tabIds: readonly string[];
  readonly activeTabId: string | null;
}

export interface WorkspaceBrowserTab {
  readonly id: string;
  readonly paneId: string | null;
  readonly panelId: string;
  readonly params: Readonly<Record<string, string | number | undefined>>;
}

export interface WorkspaceBrowserLayoutState {
  readonly panes: readonly WorkspaceBrowserPane[];
  readonly tabs: readonly WorkspaceBrowserTab[];
  readonly focusedPaneId: string | null;
}

export type WorkspaceBrowserPlacement =
  | { type: "beside" }
  | { type: "pane"; paneId: string }
  | { type: "split"; paneId: string; side: "left" | "right" };

export interface WorkspaceBrowserLayout {
  get(): WorkspaceBrowserLayoutState;
  moveTab(tabId: string, placement: WorkspaceBrowserPlacement): { readonly tabId: string; readonly paneId: string | null };
  focusTab(tabId: string): void;
}

type UseWorkspaceLayoutHook = (workspaceId: string) => unknown;

function resolveUseWorkspaceLayout(): UseWorkspaceLayoutHook | null {
  if (!("useWorkspaceLayout" in pluginClient)) return null;
  const candidate = (pluginClient as Record<string, unknown>).useWorkspaceLayout;
  return typeof candidate === "function" ? (candidate as UseWorkspaceLayoutHook) : null;
}

function isWorkspaceBrowserLayout(value: unknown): value is WorkspaceBrowserLayout {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<WorkspaceBrowserLayout>;
  return (
    typeof candidate.get === "function" &&
    typeof candidate.moveTab === "function" &&
    typeof candidate.focusTab === "function"
  );
}

/**
 * Embedded `AgentChat` inside the Tasks board right-hand conversation sidebar
 * (`DetailChat`) keeps web links opening externally so clicking a link does not
 * navigate away from the board screen. Hidden kept-alive screens report zero
 * client rects and do not block workspace chat panes.
 */
export function hasVisibleTasksDetailChat(
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): boolean {
  if (!doc || typeof doc.querySelectorAll !== "function") return false;
  const nodes = doc.querySelectorAll<HTMLElement>('[data-bcdetailchat], [data-testid="detail-chat"]');
  for (const node of Array.from(nodes)) {
    if (typeof node.getClientRects === "function") {
      if (node.getClientRects().length > 0) return true;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * Opens an HTTP(S) URL in Paseo's workspace browser beside the originating
 * conversation pane using stock Paseo 0.23+ `navigation.openBrowser` and
 * `useWorkspaceLayout`. Returns `false` when the host layout cannot place the
 * browser tab so `openLink` falls back to the external OS browser.
 */
export function openWorkspaceBrowserBeside(input: {
  url: string;
  workspaceId: string;
  agentId: string;
  serverId?: string;
  openBrowser: NonNullable<TimelineHostNavigation["openBrowser"]>;
  layout: WorkspaceBrowserLayout;
}): boolean {
  let protocol: string;
  try {
    protocol = new URL(input.url).protocol;
  } catch {
    return false;
  }
  if (protocol !== "http:" && protocol !== "https:") return false;

  let before: WorkspaceBrowserLayoutState;
  try {
    before = input.layout.get();
  } catch {
    return false;
  }
  const mainPanes = before.panes.filter((pane) => pane.kind === "main");
  if (mainPanes.length === 0) return false;

  const agentTab = before.tabs.find(
    (tab) => tab.panelId === "paseo/agent" && tab.params.agentId === input.agentId && tab.paneId !== null,
  );
  const focusedMain = mainPanes.find((pane) => pane.id === before.focusedPaneId) ?? mainPanes[0]!;
  const originPaneId = agentTab?.paneId ?? focusedMain.id;
  const originPaneBefore = mainPanes.find((pane) => pane.id === originPaneId);
  const originTabId = originPaneBefore?.activeTabId ?? agentTab?.id ?? null;
  const beforeTabIds = new Set(before.tabs.map((tab) => tab.id));

  try {
    input.openBrowser({
      url: input.url,
      workspaceId: input.workspaceId,
      ...(input.serverId ? { serverId: input.serverId } : {}),
    });
  } catch {
    return false;
  }

  try {
    const afterOpen = input.layout.get();
    const browserTab = afterOpen.tabs.find(
      (tab) => tab.panelId === "paseo/browser" && !beforeTabIds.has(tab.id),
    );
    if (!browserTab) return true;

    let destinationPaneId = browserTab.paneId;
    if (destinationPaneId === null || destinationPaneId === originPaneId) {
      const moved = input.layout.moveTab(browserTab.id, { type: "beside" });
      destinationPaneId = moved.paneId;
    }
    if (destinationPaneId === originPaneId) {
      const current = input.layout.get();
      const otherMain = current.panes.find((pane) => pane.kind === "main" && pane.id !== originPaneId);
      const relocated = otherMain
        ? input.layout.moveTab(browserTab.id, { type: "pane", paneId: otherMain.id })
        : input.layout.moveTab(browserTab.id, { type: "split", paneId: originPaneId, side: "right" });
      destinationPaneId = relocated.paneId;
    }

    const settled = input.layout.get();
    if (originTabId && destinationPaneId !== originPaneId) {
      const originAfter = settled.panes.find((pane) => pane.id === originPaneId);
      if (originAfter && originAfter.activeTabId !== originTabId && originAfter.tabIds.includes(originTabId)) {
        input.layout.focusTab(originTabId);
      }
    }
    const targetPane = settled.panes.find((pane) => pane.id === destinationPaneId);
    if (targetPane && targetPane.activeTabId !== browserTab.id) {
      input.layout.focusTab(browserTab.id);
    }
  } catch {
    // The workspace browser tab was already created; avoid opening a duplicate external window.
    return true;
  }
  return true;
}

function WorkspaceBrowserBesideProvider({
  workspaceId,
  agentId,
  serverId,
  openBrowser,
  useLayout,
  children,
}: {
  workspaceId: string;
  agentId: string;
  serverId?: string;
  openBrowser: NonNullable<TimelineHostNavigation["openBrowser"]>;
  useLayout: UseWorkspaceLayoutHook;
  children: React.ReactNode;
}) {
  // Without a selector `useWorkspaceLayout` subscribes to no layout store updates.
  const rawLayout = useLayout(workspaceId);
  const layout = isWorkspaceBrowserLayout(rawLayout) ? rawLayout : null;
  const latestRef = useRef({ openBrowser, layout });
  latestRef.current = { openBrowser, layout };

  const openBeside = useCallback<OpenBrowserBeside>((url: string) => {
    if (hasVisibleTasksDetailChat()) return false;
    const current = latestRef.current;
    if (!current.layout) return false;
    return openWorkspaceBrowserBeside({
      url,
      workspaceId,
      agentId,
      serverId,
      openBrowser: current.openBrowser,
      layout: current.layout,
    });
  }, [workspaceId, agentId, serverId]);

  return (
    <ChatBrowserContext.Provider value={layout ? openBeside : undefined}>
      {children}
    </ChatBrowserContext.Provider>
  );
}

export function ChatBrowserProvider({
  source,
  children,
}: {
  source: Pick<ComposerTimelineItemProps, "agentId" | "host" | "layout" | "navigation" | "openBrowserBeside" | "workspaceId">;
  children: React.ReactNode;
}) {
  const inSidebar = useContext(SidebarFileBleedContext) !== null;
  if (source.openBrowserBeside) {
    return <ChatBrowserContext.Provider value={source.openBrowserBeside}>{children}</ChatBrowserContext.Provider>;
  }
  const workspaceId = source.workspaceId?.trim();
  const openBrowser = source.navigation?.openBrowser;
  const useLayout = Platform.OS === "web" && !source.layout.compact && !inSidebar && workspaceId && typeof openBrowser === "function"
    ? resolveUseWorkspaceLayout()
    : null;
  if (workspaceId && typeof openBrowser === "function" && useLayout) {
    return (
      <WorkspaceBrowserBesideProvider
        workspaceId={workspaceId}
        agentId={source.agentId}
        serverId={source.host?.id}
        openBrowser={openBrowser}
        useLayout={useLayout}
      >
        {children}
      </WorkspaceBrowserBesideProvider>
    );
  }
  return <ChatBrowserContext.Provider value={undefined}>{children}</ChatBrowserContext.Provider>;
}
