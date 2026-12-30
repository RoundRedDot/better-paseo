/**
 * A reply's relative paths resolve against the agent's directory. Without the
 * agent's `PathContext` around the reply, `claude-code/settings.json` in inline
 * code (or a relative link) stayed relative, so the press could not open the
 * file in the details panel and fell back to reveal or copy.
 */
import React, { useContext } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const rpc = () => Promise.resolve(null);
const agent = { cwd: "/repo", workspaceId: "" };
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: (_id: string, select: (agent: { cwd: string; workspaceId: string }) => unknown) => {
    // Only the directory: the rest of the agent (its status) stays unknown, as in the other renderer tests.
    const value = select(agent);
    return typeof value === "string" && value ? value : undefined;
  },
  usePaseo: () => ({}),
  useRpc: () => rpc,
  useWorkspace: vi.fn(() => null),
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
vi.mock("../../client/components/selection-actions", () => ({ useSelectionActions: () => {} }));
// Set below, once path-text has loaded: importing it inside the factory loops back here.
const paths = vi.hoisted(() => ({ context: null as React.Context<import("../../client/ui/path-text").PathContextValue> | null }));
vi.mock("../../client/components/markdown/markdown-view", async () => {
  const rn = await import("./helpers/rn-mock");
  return { MarkdownView: () => {
    const value = useContext(paths.context!);
    return React.createElement(rn.Text, null, `cwd=${value.cwd} foreign=${value.foreign === true} host=${value.remoteHostId ?? ""} hostId=${value.hostId ?? ""}`);
  } };
});

const { LiveAssistantRenderer } = await import("../../client/live-renderers");
paths.context = (await import("../../client/ui/path-text")).PathContext;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const theme = { colors: { surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc", foreground: "#111",
  foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff", statusSuccess: "#198754",
  statusWarning: "#a36a00", statusDanger: "#d92d20" } };

it("gives a reply the agent's directory for its paths", async () => {
  const { useWorkspace } = await import("@getpaseo/plugin/client");
  vi.mocked(useWorkspace).mockClear();
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "reply-paths", theme, host: { id: "local", label: "Local" }, layout: { platform: "ios", compact: true },
      timestamp: new Date(1000), item: { type: "plugin", kind: "omp-assistant", version: 1,
        data: { text: "`claude-code/settings.json`", phase: "streaming" } },
    } as unknown as PluginTimelineItemProps<never>));
  });
  try {
    const shown = renderer.root.findAllByType("Text" as never).map((node) => String(node.props.children ?? "")).join("|");
    expect(shown).toContain("cwd=/repo");
    expect(useWorkspace).toHaveBeenCalledTimes(1);
  } finally {
    act(() => renderer.unmount());
  }
});

it("keeps another host's paths when a reply is drawn inside a foreign task sidebar", async () => {
  let renderer!: ReturnType<typeof TestRenderer.create>;
  const foreign = { roots: [], cwd: "/remote/repo", mode: "relative" as const, foreign: true, remoteHostId: "secondary" };
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(paths.context!.Provider, { value: foreign },
      React.createElement(LiveAssistantRenderer, {
        agentId: "reply-paths", theme, host: { id: "secondary", label: "Second" }, layout: { platform: "web", compact: false },
        timestamp: new Date(1000), item: { type: "plugin", kind: "omp-assistant", version: 1,
          data: { text: "[Report](report.md)", phase: "complete" } },
      } as unknown as PluginTimelineItemProps<never>)));
  });
  try {
    const shown = renderer.root.findAllByType("Text" as never).map((node) => String(node.props.children ?? "")).join("|");
    expect(shown).toContain("cwd=/remote/repo");
    expect(shown).toContain("foreign=true");
    expect(shown).toContain("host=secondary");
    expect(shown).toContain("hostId=secondary");
  } finally {
    act(() => renderer.unmount());
  }
});
