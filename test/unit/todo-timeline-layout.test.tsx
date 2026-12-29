const preferences = vi.hoisted(() => ({ compactRowSpacing: false, uiFont: "system" }));
const toast = vi.hoisted(() => ({ error: () => {} }));
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactTestInstance } from "react-test-renderer";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { LiveTodoPayload, LiveToolCallPayload } from "../../client/live-renderers";
import { measureHostTree, type Frame } from "./helpers/yoga-host-layout";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => toast, Icon: () => null }));
vi.mock("@getpaseo/plugin/client", () => ({ useAgent: () => undefined, useWorkspace: () => undefined, usePaseo: () => null, useRpc: () => () => Promise.resolve(null) }));
vi.mock("../../client/preferences", async (original) => ({ ...await original<object>(),
  useEnhancerPreferences: () => preferences }));
vi.mock("../../client/components/theme-tokens", async (original) => ({ ...await original<object>(),
  useThemeTokens: () => ({ typography: { block: { rowHeight: { desktop: 26, compact: 28 } } } }) }));
vi.mock("../../client/components/selection-actions", () => ({ useSelectionActions() {} }));
vi.mock("../../client/state/preference-sync-slot", () => ({ PreferenceSyncSlot: () => null }));
vi.mock("../../client/components/hub-live", () => ({ TimelineTailHub: () => null }));
vi.mock("../../client/ui/path-text", async (original) => ({ ...await original<object>(), usePathContextValue: () => ({ roots: [], mode: "relative" }) }));
vi.mock("../../client/components/tool-callouts", () => ({ ToolCallout: () => React.createElement("View", { testID: "tool", style: { height: 26 } }) }));
// Fixed leaves isolate host spacing from checklist typography and disclosure state.
vi.mock("../../client/components/task-list", () => ({
  TaskList: () => React.createElement("View", { testID: "checklist", style: { height: 120 } }),
  TaskListPanel: () => null,
  useTaskListPanel: () => ({ open: false, close() {} }),
}));
vi.mock("../../client/components/task-activity-row", () => ({
  TaskActivityRow: () => React.createElement("View", { testID: "old-summary", style: { height: preferences.compactRowSpacing ? 28 : 100 } }),
}));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { LiveTodoRenderer, LiveToolCallRenderer } = await import("../../client/live-renderers");
const { useTimelineEntry } = await import("../../client/timeline-order");
const { resetHostRowGap, noteRowGap } = await import("../../client/host-row-gap");
const { View } = await import("./helpers/rn-mock");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const completed = ["server", "build", "login", "sync"].map((text) => ({ text, completed: true }));
const at = Date.parse("2026-11-06T03:04:51.298Z");
const frame = { host: { id: "local", label: "Local" }, theme: { colors: {} } as never,
  layout: { compact: false, platform: "web" as const } };

function todo(agentId: string, key: string, timestamp: number, items = completed, layout: PluginTimelineItemProps["layout"] = frame.layout) {
  const props: PluginTimelineItemProps<LiveTodoPayload> = { ...frame, layout, agentId, timestamp: new Date(timestamp),
    item: { type: "plugin", kind: "omp-todo", version: 1, data: { items, phase: "complete" } } };
  return <LiveTodoRenderer {...props} key={key} />;
}

function tool(agentId: string, timestamp = at) {
  const props: PluginTimelineItemProps<LiveToolCallPayload> = { ...frame, agentId, timestamp: new Date(timestamp),
    item: { type: "plugin", kind: "omp-tool-call", version: 1, data: {
      name: "think", callId: "plan-result", status: "completed", phase: "complete",
      detail: { type: "plain_text", label: "Updating plan", text: JSON.stringify({ TodosUpdated: {
        todos: completed.map((task) => ({ content: task.text, status: "completed" })),
      } }) },
    } } };
  return <LiveToolCallRenderer {...props} key="grok" />;
}

afterEach(() => { preferences.compactRowSpacing = false; resetHostRowGap(); delete (globalThis as { __rnMockOS?: string }).__rnMockOS; });

describe("Grok plan host-slot layout", () => {
  it.each([
    ["web", 16, true, 0], ["ios", 16, true, 0],
    ["web", 0, true, 0], ["ios", 0, true, 0],
    ["web", 16, false, 0], ["ios", 16, false, 0],
    ["web", 16, true, 1000], ["ios", 16, true, 1000],
    ["web", 16, true, 5000], ["ios", 16, true, 5000],
  ] as const)("keeps host spacing on %s (gap=%i, Grok=%s, offset=%i)", async (platform, gap, withTool, offset) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    resetHostRowGap();
    if (gap === 0) noteRowGap(0);
    const agent = `layout-${platform}-${gap}-${withTool}-${offset}`;
    // Actual seq order: scp 1807, Grok tool 1809, todo 1812 (two completions), reads 1814/1816.
    // The old expanded summary is a separate state, modeled here independently.
    const items = [todo(agent, "old", at - 60_000, completed.slice(2)), ...(withTool ? [tool(agent, at + offset)] : []),
      todo(agent, "completed-login", at), todo(agent, "completed-sync", at),
      <View key="next" testID="next" style={{ height: 26 }} />];
    const mounted = platform === "web" ? items : [...items].reverse();
    let frames = new Map<ReactTestInstance, Frame>();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<View style={{ flexDirection: platform === "web" ? "column" : "column-reverse" }}>
        {mounted.map((item) => <View key={item.key} testID={`host:${item.key}`} style={{ marginBottom: gap }}>{item}</View>)}
      </View>, { createNodeMock(element) {
        const ref = (element.props as { ref?: unknown }).ref;
        const box = () => [...frames].find(([node]) => node.props.ref === ref)?.[1] ?? { left: 0, top: 0, width: 0, height: 0 };
        return platform === "web" ? { getBoundingClientRect: box } : {
          measureInWindow(callback: (x: number, y: number, width: number, height: number) => void) {
            const b = box(); callback(b.left, b.top, b.width, b.height);
          },
        };
      } });
    });
    try {
      let signature = "";
      for (let pass = 0; pass < 8; pass++) {
        frames = measureHostTree(renderer.root, { width: 600 });
        const next = JSON.stringify([...frames.values()]);
        if (next === signature) break;
        signature = next;
        await act(async () => { for (const [node, box] of frames) node.props.onLayout?.({ nativeEvent: { layout: box } }); });
        expect(pass).toBeLessThan(7);
      }
      const old = renderer.root.findByProps({ testID: "old-summary" });
      const list = renderer.root.findByProps({ testID: "checklist" });
      const oldBox = frames.get(old)!;
      const listBox = frames.get(list)!;
      const unmatchedTool = withTool && offset > 3000;
      expect(listBox.top - oldBox.top - oldBox.height).toBe(unmatchedTool ? 26 + 2 * gap : gap);
      const nextRow = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "next")!;
      expect(frames.get(nextRow)!.top - listBox.top - listBox.height).toBe(gap);
      expect(renderer.root.findAllByProps({ testID: "checklist" })).toHaveLength(1);
      expect(renderer.root.findAllByProps({ testID: "tool" })).toHaveLength(unmatchedTool ? 1 : 0);
      // The highest slot owns the checklist; none of its top lies under a hidden cell.
      const wrapper = renderer.root.findAllByType("View" as never).find((node) => node.props.testID?.startsWith("host:") &&
        node.findAllByProps({ testID: "checklist" }).length > 0);
      expect(wrapper).toBeDefined();
      expect(listBox.top).toBe(frames.get(wrapper!)!.top);
    } finally { await act(async () => renderer.unmount()); }
  });
});

describe("checklist empty siblings on a host whose spacing is not known yet", () => {
  // Paseo 0.18 puts no gap between work items (`getGapBetweenStreamItems`). At
  // the standard level every tool row is folded, so no pair of rows ever tells
  // the plugin the host stacks them; the checklist must read it off its own
  // empty siblings rather than take back gaps that are not there.
  it.each([
    ["web", 0, 2], ["ios", 0, 2], ["web", 0, 5], ["ios", 0, 5],
    ["web", 16, 2], ["ios", 16, 2], ["web", 16, 5], ["ios", 16, 5],
  ] as const)("on %s with gap=%i and %i items per update", async (platform, gap, copies) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    resetHostRowGap();
    const agent = `unknown-${platform}-${gap}-${copies}`;
    const items = [todo(agent, "old", at - 60_000, completed.slice(2)),
      ...Array.from({ length: copies }, (_, index) => todo(agent, `change-${index}`, at)),
      <View key="next" testID="next" style={{ height: 26 }} />];
    const mounted = platform === "web" ? items : [...items].reverse();
    let frames = new Map<ReactTestInstance, Frame>();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(<View style={{ flexDirection: platform === "web" ? "column" : "column-reverse" }}>
        {mounted.map((item) => <View key={item.key} testID={`host:${item.key}`} style={{ marginBottom: gap }}>{item}</View>)}
      </View>, { createNodeMock(element) {
        const ref = (element.props as { ref?: unknown }).ref;
        const box = () => [...frames].find(([node]) => node.props.ref === ref)?.[1] ?? { left: 0, top: 0, width: 0, height: 0 };
        return platform === "web" ? { getBoundingClientRect: box } : {
          measureInWindow(callback: (x: number, y: number, width: number, height: number) => void) {
            const b = box(); callback(b.left, b.top, b.width, b.height);
          },
        };
      } });
    });
    try {
      let signature = "";
      for (let pass = 0; pass < 8; pass++) {
        frames = measureHostTree(renderer.root, { width: 600 });
        const next = JSON.stringify([...frames.values()]);
        if (next === signature) break;
        signature = next;
        await act(async () => { for (const [node, box] of frames) node.props.onLayout?.({ nativeEvent: { layout: box } }); });
        expect(pass).toBeLessThan(7);
      }
      const list = renderer.root.findByProps({ testID: "checklist" });
      const listBox = frames.get(list)!;
      const nextRow = renderer.root.findAllByType("View" as never).find((node) => node.props.testID === "next")!;
      expect(frames.get(nextRow)!.top - listBox.top - listBox.height).toBe(gap);
    } finally { await act(async () => renderer.unmount()); }
  });
});

function Reply({ agent }: { agent: string }) {
  useTimelineEntry(agent, at + 5000, "reply");
  return <View testID="reply" style={{ height: 22 }} />;
}

it.each(["ios", "android"] as const)("keeps compact progress rows, checklist and reply apart across duplicate mounts on %s", async (platform) => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
  preferences.compactRowSpacing = true;
  noteRowGap(4);
  const agent = `compact-${platform}`;
  const rows = completed.map((_, i) => todo(agent, String(i), at + i * 1000, completed.slice(0, i + 1), { compact: true, platform }));
  const tree = (duplicate: boolean) => <View>
    {/* A second copy of the conversation, same column but scrolled elsewhere. */}
    {duplicate && <View style={{ position: "absolute", top: 400, left: 0, width: 353 }}>
      {rows.map((row) => <View key={row.key} style={{ marginBottom: 16 }}>{row}</View>)}
    </View>}
    <View>
      {rows.map((row) => <View key={row.key} style={{ marginBottom: 16 }}>{row}</View>)}
      <Reply agent={agent} />
    </View>
  </View>;
  let boxes = new Map<unknown, Frame>();
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    renderer = TestRenderer.create(tree(true), { createNodeMock(element) {
      const ref = (element.props as { ref?: unknown }).ref;
      return { measureInWindow(callback: (x: number, y: number, width: number, height: number) => void) {
        const box = boxes.get(ref);
        if (box) callback(box.left, box.top, box.width, box.height);
      } };
    } });
  });
  try {
    for (const duplicate of [true, false]) {
      if (!duplicate) await act(async () => renderer.update(tree(false)));
      let frames = measureHostTree(renderer.root, { width: 353 });
      for (let pass = 0; pass < 8; pass++) {
        boxes = new Map([...frames].filter(([node]) => node.props.ref).map(([node, box]) => [node.props.ref, box]));
        await act(async () => { for (const [node, box] of frames) node.props.onLayout?.({ nativeEvent: { layout: box } }); });
        const next = measureHostTree(renderer.root, { width: 353 });
        if (JSON.stringify([...frames.values()]) === JSON.stringify([...next.values()])) break;
        frames = next;
        expect(pass).toBeLessThan(7);
      }
      const drawn = [...frames].filter(([node]) => ["old-summary", "checklist", "reply"].includes(node.props.testID))
        .map(([, box]) => box).sort((a, b) => a.top - b.top);
      expect(drawn).toHaveLength(5);
      expect.soft(drawn.slice(1).map((box, i) => box.top - drawn[i]!.top - drawn[i]!.height)).toEqual([4, 4, 4, 4]);
    }
  } finally { await act(async () => renderer.unmount()); }
});

it.each([
  ["web", 0],
  ["ios", 0],
  ["android", 0],
  ["web", 16],
  ["ios", 16],
] as const)("discovers unknown host spacing from compact todo rows without overlapping on %s (gap=%i)", async (platform, gap) => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
  preferences.compactRowSpacing = true;
  resetHostRowGap();
  const agent = `auto-compact-${platform}-${gap}`;
  const items = [0, 1, 2].map((i) =>
    todo(agent, `step-${i}`, at + i * 1000, completed.slice(0, i + 1), { compact: platform !== "web", platform }));
  const list = [
    ...items.map((row, index) => <View key={row.key} style={{ marginBottom: index === items.length - 1 ? 16 : gap }}>{row}</View>),
    <View key="reply" style={{ marginBottom: 16 }}><Reply agent={agent} /></View>,
  ];
  const mounted = platform === "web" ? list : [...list].reverse();
  let frames = new Map<ReactTestInstance, Frame>();
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    renderer = TestRenderer.create(
      <View style={{ flexDirection: platform === "web" ? "column" : "column-reverse" }}>{mounted}</View>,
      {
        createNodeMock(element) {
          const ref = (element.props as { ref?: unknown }).ref;
          const box = () => [...frames].find(([node]) => node.props.ref === ref)?.[1] ?? { left: 0, top: 0, width: 0, height: 0 };
          return platform === "web"
            ? { getBoundingClientRect: box }
            : {
                measureInWindow(callback: (x: number, y: number, width: number, height: number) => void) {
                  const b = box();
                  callback(b.left, b.top, b.width, b.height);
                },
              };
        },
      },
    );
  });
  try {
    let signature = "";
    for (let pass = 0; pass < 8; pass++) {
      frames = measureHostTree(renderer.root, { width: 600 });
      const next = JSON.stringify([...frames.values()]);
      if (next === signature) break;
      signature = next;
      await act(async () => {
        for (const [node, box] of frames) node.props.onLayout?.({ nativeEvent: { layout: box } });
      });
      expect(pass).toBeLessThan(7);
    }
    const drawn = [...frames]
      .filter(([node]) => ["old-summary", "checklist", "reply"].includes(node.props.testID))
      .map(([, box]) => box)
      .sort((a, b) => a.top - b.top);
    expect(drawn).toHaveLength(4);
    const workGap = gap === 0 ? 0 : 4;
    expect(drawn.slice(1).map((box, i) => box.top - drawn[i]!.top - drawn[i]!.height)).toEqual([workGap, workGap, 4]);
  } finally {
    await act(async () => renderer.unmount());
  }
});
