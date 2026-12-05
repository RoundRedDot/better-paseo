/**
 * Codex output files inside a real timeline reply (the reply passes
 * `replyGutter` to its Markdown). a58898e5 drew them there as a full-width grey
 * timeline card under a "文件" / "Files" header and dropped the dividers
 * between rows. They are back to the compact bordered frame the plain Markdown
 * view draws: no header, left aligned, at most 560 wide, one divider per row.
 */
import React from "react";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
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
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
    TextInput: rn.TextInput, ScrollView: rn.ScrollView, FlatList: rn.ScrollView, Modal: rn.View,
    copyText: () => Promise.resolve(true),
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
function pressableStyle(node: ReactTestInstance): Record<string, unknown> {
  const style = node.props.style;
  return StyleSheet.flatten((typeof style === "function" ? style({ pressed: false, hovered: false }) : style) as never) as Record<string, unknown>;
}

describe.each([
  { platform: "web" as const, compact: false, label: "desktop" },
  { platform: "ios" as const, compact: true, label: "phone" },
])("Codex output files in a $label reply", ({ platform, compact }) => {
  it.each([
    { language: "zh" as const, header: "文件", kind: "PDF 文档" },
    { language: "en" as const, header: "Files", kind: "PDF document" },
  ])("draws a headerless bordered frame with row dividers ($language)", async ({ language, header, kind }) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    updateEnhancerPreferences({ language, assistantMarkdown: true });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
        agentId: `reply-files-${platform}-${language}`, theme, host: { id: "local", label: "Local" }, layout: { platform, compact },
        timestamp: new Date(1000), item: { type: "plugin", kind: "omp-assistant", version: 1,
          data: { text: `Done.\n\n${pdf}\n\n${xlsx}`, phase: "complete" } },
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
      expect(flat(group)).toMatchObject({ alignSelf: "flex-start", width: "100%", maxWidth: 560, borderWidth: 1, borderRadius: 8, overflow: "hidden" });
      expect(flat(group).backgroundColor).toBeUndefined();

      const shown = texts(group);
      expect(shown).not.toContain(header);
      expect(shown).not.toContain("文件");
      expect(shown).not.toContain("Files");
      for (const text of ["report.pdf", "table.xlsx", kind]) expect(shown.join("|")).toContain(text);

      // Every label in the frame belongs to a file row: nothing sits above them.
      const rows = hostById(group, "codex-file-output");
      expect(rows).toHaveLength(2);
      const inRow = (node: ReactTestInstance) => { for (let at: ReactTestInstance | null = node; at; at = at.parent) if (rows.includes(at)) return true; return false; };
      expect(group.findAll((node) => String(node.type) === "Text").every(inRow)).toBe(true);
      expect(pressableStyle(rows[0]!).borderTopWidth).toBe(0);
      expect(pressableStyle(rows[1]!).borderTopWidth).toBe(1);
    } finally {
      await act(async () => renderer.unmount());
    }
  });
});
