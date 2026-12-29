/**
 * Codex output files inside a real timeline reply (the reply passes
 * `replyGutter` to its Markdown). a58898e5 drew them there as a full-width grey
 * timeline card under a "文件" / "Files" header and dropped the dividers
 * between rows. Exercise the redesigned card through the reply renderer.
 */
import React from "react";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("../../client/ui/use-input-capabilities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/ui/use-input-capabilities")>();
  const { Platform } = await import("./helpers/rn-mock");
  return { ...actual, useInputCapabilities: () => {
    const desktop = Platform.OS === "web";
    return { hover: desktop, touch: !desktop, compact: !desktop, native: !desktop };
  } };
});
vi.mock("../../client/image-file", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../client/image-file")>();
  return { ...actual, useImageFile: (path: string | undefined) => path?.endsWith("/out/preview.png") || path?.endsWith("/out/other.png")
    ? { dataUri: "data:image/png;base64,YQ==", width: 800, height: 600, bytes: 1024, error: null }
    : null };
});
// The finished reply reads its turn footer from the agent's timeline: an empty one.
const host = vi.hoisted(() => ({
  agents: { ref: () => ({ timeline: {
    refetch: async () => (await import("./helpers/turn-timeline")).timelinePage([]),
    subscribe: () => Object.assign(() => {}, { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} }),
  } }) },
  providers: { listModels: async () => ({ provider: "codex", fetchedAt: "now", requestId: "r", models: [] }) },
}));
const agent = { cwd: "/repo", workspaceId: "", provider: "codex", status: "idle" };
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: (_id: string, select: (value: typeof agent) => unknown) => select(agent),
  usePaseo: () => host,
  useRpc: (rpc: { name?: string }) => async (input: unknown) => {
    if (rpc.name === "file.home") return { home: "/home/test" };
    if (rpc.name === "file.stat") return { exists: true, isFile: true, bytes: (input as { path: string }).path.endsWith(".pdf") ? 2_516_582 : 1_024, error: null };
    return null;
  },
  useWorkspace: () => null,
  useSettings: () => ({ data: undefined, status: "loading" }),
}));
const copyText = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
    TextInput: rn.TextInput, ScrollView: rn.ScrollView, FlatList: rn.ScrollView, Modal: rn.View,
    copyText,
    useToast: () => ({ show() {}, error() {} }),
  };
});
vi.mock("../../client/components/hub-live", () => ({ TimelineTailHub: () => null }));
vi.mock("../../client/state/preference-sync-slot", () => ({ PreferenceSyncSlot: () => null }));
vi.mock("../../client/components/selection-actions", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../client/components/selection-actions")>(), useSelectionActions: () => {},
}));

const { LiveAssistantRenderer } = await import("../../client/live-renderers");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { resetEnhancerPreferences, updateEnhancerPreferences } = await import("../../client/preferences");
const { resetFileStats } = await import("../../client/file-stat");
const { StyleSheet } = await import("./helpers/rn-mock");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const theme = { colors: { surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc", foreground: "#111",
  foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff", statusSuccess: "#198754",
  statusWarning: "#a36a00", statusDanger: "#d92d20" } };

const pdf = ':codex-file-citation{path="/repo/out/report.pdf" purpose="output"}';
const xlsx = ':codex-file-citation{path="/repo/out/table.xlsx" purpose="output"}';

beforeEach(() => { resetEnhancerPreferences(); resetFileStats(); });
afterEach(() => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = undefined;
  (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = undefined;
  resetEnhancerPreferences();
  resetFileStats();
});

function texts(root: ReactTestInstance): string[] {
  return root.findAll((node) => String(node.type) === "Text").flatMap((node) => {
    const children = ([] as unknown[]).concat(node.props.children);
    return children.filter((child): child is string => typeof child === "string");
  });
}
const flat = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const hostById = (root: ReactTestInstance, id: string) => root.findAll((node) => typeof node.type === "string" && node.props.testID === id);

describe.each([
  { platform: "web" as const, compact: false, label: "desktop", pad: false, width: 440, maxWidth: "100%" },
  { platform: "ios" as const, compact: true, label: "phone", pad: false, width: "100%", maxWidth: "100%" },
  { platform: "ios" as const, compact: true, label: "Pad in split view", pad: true, width: "100%", maxWidth: 560 },
])("Codex output files in a $label reply", ({ platform, compact, pad, width, maxWidth }) => {
  it.each([
    { language: "zh" as const, header: "文件" },
    { language: "en" as const, header: "Files" },
  ])("draws a headerless bordered frame with row dividers ($language)", async ({ language, header }) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = pad;
    updateEnhancerPreferences({ language, assistantMarkdown: true });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
        agentId: `reply-files-${platform}-${language}`, theme, host: { id: "local", label: "Local" }, layout: { platform, compact },
        timestamp: new Date(1000), item: { type: "plugin", kind: "omp-assistant", version: 1,
          data: { text: `Done.\n\n${pdf}\n\n${xlsx}\n\n:codex-file-citation{path="/repo/out/no-thumb.webp" purpose="output"}\n\n:codex-file-citation{path="/repo/out/preview.png" purpose="output"}`, phase: "complete" } },
      } as unknown as PluginTimelineItemProps<never>));
    });
    try {
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      // The real reply path: the Markdown gets a reply gutter, as in the timeline.
      const views = renderer.root.findAllByType(MarkdownView);
      expect(views.length).toBeGreaterThan(0);
      expect(views.every((view) => typeof view.props.replyGutter === "number")).toBe(true);

      const groups = hostById(renderer.root, "codex-file-group");
      expect(groups).toHaveLength(1);
      const group = groups[0]!;
      expect(flat(group)).toMatchObject({ alignSelf: "flex-start", width, maxWidth, borderWidth: 1, borderRadius: 8, overflow: "hidden" });
      expect(flat(group).backgroundColor).toBeUndefined();

      const shown = texts(group);
      expect(shown).not.toContain(header);
      expect(shown).not.toContain("文件");
      expect(shown).not.toContain("Files");
      for (const text of ["report.pdf", "table.xlsx", "PDF", "XLSX"]) expect(shown.join("|")).toContain(text);

      // Every label in the frame belongs to a file row: nothing sits above them.
      const rows = hostById(group, "codex-file-output");
      expect(rows).toHaveLength(4);
      expect(hostById(group, "codex-file-icon-pdf")).toHaveLength(1);
      expect(hostById(group, "codex-file-icon-spreadsheet")).toHaveLength(1);
      expect(hostById(group, "codex-file-icon-image")).toHaveLength(1);
      expect(hostById(group, "codex-file-thumbnail")).toHaveLength(1);
      expect(hostById(group, "codex-file-divider")).toHaveLength(3);
      expect(flat(hostById(group, "codex-file-divider")[0]!).left).toBe(56);
      const names = hostById(group, "codex-file-name");
      expect(names).toHaveLength(4);
      expect(names.every((node) => node.props.numberOfLines === 2)).toBe(true);
      if (pad) {
        expect(hostById(group, "codex-file-menu-button")).toHaveLength(0);
        const rowActions = () => hostById(group, "codex-file-actions")[0]!;
        act(() => group.props.onLayout({ nativeEvent: { layout: { width: 420 } } }));
        expect(flat(rowActions()).flexWrap).toBe("wrap");
        expect(rowActions().props.pointerEvents).toBe("box-none");
        act(() => group.props.onLayout({ nativeEvent: { layout: { width: 421 } } }));
        expect(flat(rowActions()).flexWrap).toBeUndefined();
        expect(rowActions().props.pointerEvents).toBe("box-none");
      } else if (platform === "ios") {
        const menuButton = hostById(group, "codex-file-menu-button")[0]!;
        expect(menuButton.props.accessibilityState.expanded).toBe(false);
        expect(hostById(group, "codex-file-actions")).toHaveLength(0);
        act(() => menuButton.props.onPress({ nativeEvent: { pageX: 320, pageY: 160 } }));
        expect(menuButton.props.accessibilityState.expanded).toBe(true);
        const backdrop = hostById(group, "codex-file-menu-backdrop")[0]!;
        act(() => backdrop.props.onPress());
        expect(menuButton.props.accessibilityState.expanded).toBe(false);
      } else {
        const actions = hostById(group, "codex-file-actions")[0]!;
        expect(flat(actions)).toMatchObject({ position: "absolute", top: 0, bottom: 0, right: 8, opacity: 0 });
        expect(actions.props.pointerEvents).toBe("none");
      }
    } finally {
      await act(async () => renderer.unmount());
    }
  });
});

it("opens the full-screen image viewer on tap for a loaded Codex thumbnail on phone without copying (#158)", async () => {
  copyText.mockClear();
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
  (globalThis as { __rnMockIsPad?: boolean }).__rnMockIsPad = false;
  updateEnhancerPreferences({ language: "en", assistantMarkdown: true });
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "reply-files-phone-image-tap", theme, host: { id: "local", label: "Local" }, layout: { platform: "ios", compact: true },
      timestamp: new Date(1000), item: { type: "plugin", kind: "omp-assistant", version: 1,
        data: { text: `:codex-file-citation{path="/repo/out/preview.png" purpose="output"}`, phase: "complete" } },
    } as unknown as PluginTimelineItemProps<never>));
  });
  try {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const row = hostById(renderer.root, "codex-file-output")[0]!;
    expect(hostById(row, "codex-file-thumbnail")).toHaveLength(1);
    act(() => row.props.onPress());
    expect(hostById(renderer.root, "image-viewer-layer")).toHaveLength(1);
    expect(copyText).not.toHaveBeenCalled();
    await act(async () => row.props.onLongPress());
    expect(copyText).toHaveBeenCalledExactlyOnceWith("/repo/out/preview.png");
    // Replacing the file at the same slot (A -> B -> A) clears viewer state even when both images are loaded (M4).
    const renderCitation = (filePath: string) => React.createElement(LiveAssistantRenderer, {
      agentId: "reply-files-phone-image-tap", theme, host: { id: "local", label: "Local" }, layout: { platform: "ios", compact: true },
      timestamp: new Date(1000), item: { type: "plugin", kind: "omp-assistant", version: 1,
        data: { text: `:codex-file-citation{path="${filePath}" purpose="output"}`, phase: "complete" } },
    } as unknown as PluginTimelineItemProps<never>);
    await act(async () => { renderer.update(renderCitation("/repo/out/other.png")); });
    expect(hostById(renderer.root, "image-viewer-layer")).toHaveLength(0);
    await act(async () => { renderer.update(renderCitation("/repo/out/preview.png")); });
    expect(hostById(renderer.root, "image-viewer-layer")).toHaveLength(0);
  } finally {
    await act(async () => renderer.unmount());
  }
});
