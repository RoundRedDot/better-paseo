const toast = vi.hoisted(() => ({ error: () => {} }));
import React from "react";
import { describe, expect, it, vi } from "vitest";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { LiveReasoningPayload, LiveTodoPayload, LiveToolCallPayload } from "../../client/live-renderers";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => toast,
  Icon: () => null,
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  usePaseo: () => null,
  useRpc: () => () => Promise.resolve(null),
}));
vi.mock("../../client/preferences", async (original) => ({
  ...await original<object>(),
  useEnhancerPreferences: () => ({ compactRowSpacing: true, uiFont: "system" }),
}));
vi.mock("../../client/components/theme-tokens", async (original) => ({
  ...await original<object>(),
  useThemeTokens: () => ({ typography: { block: { rowHeight: { desktop: 26, compact: 28 } } } }),
}));
vi.mock("../../client/components/selection-actions", () => ({ useSelectionActions() {} }));
vi.mock("../../client/components/tool-callouts", () => ({ ToolCallout: () => null }));
vi.mock("../../client/components/reasoning-trace", () => ({ ReasoningCard: () => null }));
vi.mock("../../client/components/task-list", () => ({
  TaskList: () => null,
  TaskListPanel: () => null,
  useTaskListPanel: () => ({ anchorRef: undefined, open: false, popped: false, placed: false, maximized: false, close() {} }),
}));
vi.mock("../../client/components/task-activity-row", () => ({ TaskActivityRow: () => null }));
vi.mock("../../client/components/hub-live", () => ({ TimelineTailHub: () => null }));
vi.mock("../../client/state/preference-sync-slot", () => ({ PreferenceSyncSlot: () => null }));
vi.mock("../../client/state/disclosure-store", async (original) => ({
  ...await original<object>(),
  useDisclosure: () => [false, () => {}],
}));
vi.mock("../../client/ui/path-text", async (original) => ({
  ...await original<object>(),
  usePathContextValue: () => ({ roots: [], mode: "relative" }),
}));
vi.mock("../../client/image-file", async (original) => ({
  ...await original<object>(),
  useImageFile: () => null,
}));

await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { StyleSheet } = await import("./helpers/rn-mock");
const { LiveReasoningRenderer, LiveTodoRenderer, LiveToolCallRenderer } = await import("../../client/live-renderers");
const { registerTimelineEntry } = await import("../../client/timeline-order");
const { classifyRowGap, hostStacksRows, noteRowGap, resetHostRowGap } = await import("../../client/host-row-gap");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AGENT = "host-gap-agent";

function tool(callId: string, at: number, path = `/tmp/${callId}.ts`) {
  const props: PluginTimelineItemProps<LiveToolCallPayload> = {
    agentId: AGENT,
    host: { id: "local", label: "Local" },
    layout: { compact: false, platform: "web" },
    theme: { colors: {} } as never,
    timestamp: new Date(at),
    item: { type: "plugin", kind: "omp-tool-call", version: 1, data: {
      name: "Edit", callId, status: "completed", phase: "complete",
      detail: { type: "edit", filePath: path },
    } },
  };
  return React.createElement(LiveToolCallRenderer, { ...props, key: callId });
}

function rootViews(renderer: ReturnType<typeof TestRenderer.create>) {
  return renderer.root.children
    .map((child) => (typeof child === "string" ? null : child.findAll((node) => (node.type as unknown) === "View")[0]))
    .filter((view): view is NonNullable<typeof view> => Boolean(view));
}

function margins(renderer: ReturnType<typeof TestRenderer.create>) {
  return rootViews(renderer).map((view) => StyleSheet.flatten(view.props.style).marginBottom);
}

function todo(agentId: string, key: string, at: number, doneCount: number) {
  const items = ["first", "second", "third"].map((text, index) => ({
    id: `${index}`,
    text,
    status: index < doneCount ? "completed" : index === doneCount ? "in_progress" : "pending",
    completed: index < doneCount,
  }));
  const props: PluginTimelineItemProps<LiveTodoPayload> = {
    agentId,
    host: { id: "local", label: "Local" },
    layout: { compact: false, platform: "web" },
    theme: { colors: {} } as never,
    timestamp: new Date(at),
    item: { type: "plugin", kind: "omp-todo", version: 1, data: { items, phase: "complete" } },
  };
  return React.createElement(LiveTodoRenderer, { ...props, key });
}

function thought(agentId: string, key: string, at: number, text = key) {
  const props: PluginTimelineItemProps<LiveReasoningPayload> = {
    agentId,
    host: { id: "local", label: "Local" },
    layout: { compact: false, platform: "web" },
    theme: { colors: {} } as never,
    timestamp: new Date(at),
    item: { type: "plugin", kind: "omp-reasoning", version: 1, data: { text, phase: "complete" } },
  };
  return React.createElement(LiveReasoningRenderer, { ...props, key });
}

function unstackedTool(agentId: string, key: string, at: number, kind: "compaction" | "external") {
  const props: PluginTimelineItemProps<LiveToolCallPayload> = {
    agentId,
    host: { id: "local", label: "Local" },
    layout: { compact: false, platform: "web" },
    theme: { colors: {} } as never,
    timestamp: new Date(at),
    item: { type: "plugin", kind: "omp-tool-call", version: 1, data: kind === "compaction"
      ? { name: "compaction", status: "completed", phase: "complete", detail: { type: "compaction" } }
      : { name: "Bash", callId: `external-history:msg:${at}`, status: "completed", phase: "complete",
          detail: { type: "plain_text", label: "Bash", text: "ok" } } },
  };
  return React.createElement(LiveToolCallRenderer, { ...props, key });
}

/** Row roots drawn 40 tall at these tops, in the order they are created. */
function drawnAt(...tops: number[]) {
  let created = 0;
  return () => {
    const top = tops[created++] ?? 0;
    return { measureInWindow: (callback: (x: number, y: number, w: number, h: number) => void) => callback(0, top, 300, 40) };
  };
}

describe("the host's gap between rows", () => {
  it("reads a stacking host off a row pulled into the one above, and a spacing host off the 4pt left", async () => {
    expect(classifyRowGap(-12)).toBe(true);
    expect(classifyRowGap(0)).toBe(true);
    expect(classifyRowGap(4)).toBe(false);
    expect(classifyRowGap(16)).toBe(false);
    expect(classifyRowGap(60)).toBeNull();
    expect(classifyRowGap(8)).toBeNull();
  });

  it("stops taking a row's gap back above another row once the host is seen stacking them", async () => {
    resetHostRowGap();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      tool("stack-1", 1000), tool("stack-2", 1001)), { createNodeMock: drawnAt(100, 128) }); });
    expect(hostStacksRows()).toBe(true);
    expect(margins(renderer)).toEqual([undefined, undefined]);
    await act(async () => renderer.unmount());
  });

  it("keeps tied calls flush on a stacking host even when a later reply is mounted", async () => {
    resetHostRowGap();
    noteRowGap(0);
    const forget = registerTimelineEntry(AGENT, 1900, "reply");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        tool("tied-1", 1800), tool("tied-2", 1800)), { createNodeMock: drawnAt(100, 140) }); });
      expect(margins(renderer)).toEqual([undefined, -12]);
    } finally {
      await act(async () => { renderer.unmount(); forget(); });
    }
  });

  it("keeps taking it back on a host that spaces plugin items", async () => {
    resetHostRowGap();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      tool("space-1", 2000), tool("space-2", 2001)), { createNodeMock: drawnAt(100, 144) }); });
    expect(hostStacksRows()).toBe(false);
    expect(margins(renderer)).toEqual([-12, undefined]);
    await act(async () => renderer.unmount());
  });

  it("decides nothing from rows a native item or a long gap separates", async () => {
    resetHostRowGap();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      tool("apart-1", 3000), tool("apart-2", 3001)), { createNodeMock: drawnAt(100, 200) }); });
    expect(hostStacksRows()).toBeNull();
    expect(margins(renderer)).toEqual([-12, undefined]);
    await act(async () => renderer.unmount());
  });

  it("still takes the gap back above a reply on a stacking host, where the host keeps 16pt", async () => {
    resetHostRowGap();
    noteRowGap(0);
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      tool("reply-1", 4000), tool("reply-2", 4001))); });
    expect(margins(renderer)).toEqual([undefined, undefined]);
    let forget!: () => void;
    await act(async () => { forget = registerTimelineEntry(AGENT, 4002, "reply"); });
    expect(margins(renderer)).toEqual([undefined, -12]);
    await act(async () => { renderer.unmount(); forget(); });
  });

  it.each([0, 16])("measures a merged edit's empty slot before reclaiming its %ipt host gap", async (gap) => {
    resetHostRowGap();
    const forget = registerTimelineEntry(AGENT, 4802, "reply");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    let created = 0;
    const createNodeMock = () => {
      const first = created++ === 0;
      return { getBoundingClientRect: () => ({
        left: 0, width: 600, top: first ? 100 : 140 - 12 + gap, height: first ? 40 : 0,
      }) };
    };
    try {
      await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        tool("patch-1", 4800, "guide.md"), tool("patch-2", 4801, "guide.md")), { createNodeMock }); });
      expect(margins(renderer)).toEqual([-12 - gap, undefined]);
      expect(hostStacksRows()).toBe(gap === 0);
    } finally {
      await act(async () => { renderer?.unmount(); forget(); });
      resetHostRowGap();
    }
  });

  it("decides nothing from the row under a merged row, which takes back gaps it counts", async () => {
    // The merged row takes back its member's gap whether or not that member
    // is drawn under it in this pane; a pane without it shows the next row
    // touching it, which must not read as a stacking host.
    resetHostRowGap();
    const boxes = [{ top: 100, height: 40 }, { top: 0, height: 0 }, { top: 140, height: 40 }];
    let created = 0;
    const createNodeMock = () => {
      const box = boxes[created++] ?? { top: 0, height: 0 };
      return { measureInWindow: (callback: (x: number, y: number, w: number, h: number) => void) => callback(0, box.top, 300, box.height) };
    };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      tool("counted-1", 5500, "/tmp/counted.ts"), tool("counted-2", 5501, "/tmp/counted.ts"), tool("counted-after", 5502)),
    { createNodeMock }); });
    expect(hostStacksRows()).toBeNull();
    expect(margins(renderer)).toEqual([-12, undefined, undefined]);
    await act(async () => renderer.unmount());
  });

  it("gives a merged row's gap back by what follows its last member on a stacking host", async () => {
    resetHostRowGap();
    noteRowGap(0);
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      tool("merged-1", 5000, "/tmp/same.ts"), tool("merged-2", 5001, "/tmp/same.ts"), tool("after", 5002))); });
    expect(margins(renderer)).toEqual([undefined, undefined, undefined]);
    await act(async () => renderer.update(React.createElement(React.Fragment, null,
      tool("merged-1", 5000, "/tmp/same.ts"), tool("merged-2", 5001, "/tmp/same.ts"))));
    let forget!: () => void;
    await act(async () => { forget = registerTimelineEntry(AGENT, 5003, "reply"); });
    expect(margins(renderer)).toEqual([-12, undefined]);
    await act(async () => { renderer.unmount(); forget(); });
    resetHostRowGap();
  });

  it("detects a stacking host from checklist updates alone so standard-level todo rows do not overlap", async () => {
    resetHostRowGap();
    const agent = "todo-only-stacking";
    let renderer!: ReturnType<typeof TestRenderer.create>;
    // Three 26pt checklist rows on Paseo 0.23+: before measurement the first two
    // pull the next up by 12pt (tops 100, 114, 128). Probing must classify -12
    // as a stacking host and clear those negative margins.
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        todo(agent, "t1", 1000, 0),
        todo(agent, "t2", 2000, 1),
        todo(agent, "t3", 3000, 2)),
      { createNodeMock: drawnAt(100, 128, 156) });
    });
    expect(hostStacksRows()).toBe(true);
    expect(margins(renderer)).toEqual([undefined, undefined, undefined]);
    await act(async () => renderer.unmount());
    resetHostRowGap();
  });

  it("re-probes on layout when rows first mount with zero size on native or a hidden pane", async () => {
    resetHostRowGap();
    const agent = "deferred-layout-probe";
    let laidOut = false;
    const boxes = [100, 128];
    let created = 0;
    const createNodeMock = () => {
      const top = boxes[created++] ?? 100;
      return {
        measureInWindow: (callback: (x: number, y: number, w: number, h: number) => void) =>
          laidOut ? callback(0, top, 300, 40) : callback(0, 0, 0, 0),
      };
    };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        todo(agent, "d1", 1000, 0),
        todo(agent, "d2", 2000, 1)),
      { createNodeMock });
    });
    expect(hostStacksRows()).toBeNull();
    laidOut = true;
    await act(async () => {
      for (const view of rootViews(renderer)) {
        view.props.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 40 } } });
      }
    });
    expect(hostStacksRows()).toBe(true);
    expect(margins(renderer)).toEqual([undefined, undefined]);
    await act(async () => renderer.unmount());
    resetHostRowGap();
  });

  it("does not misclassify a stacking host from compaction or external-history rows, and keeps 4pt around them", async () => {
    for (const kind of ["compaction", "external"] as const) {
      resetHostRowGap();
      const agent = `unstacked-${kind}`;
      let renderer!: ReturnType<typeof TestRenderer.create>;
      // Paseo 0.23 still puts 16pt around compaction and external-history items,
      // leaving 4pt after -12pt compensation; probing must ignore them.
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(React.Fragment, null,
          React.createElement(LiveToolCallRenderer, {
            key: "before",
            agentId: agent,
            host: { id: "local", label: "Local" },
            layout: { compact: false, platform: "web" },
            theme: { colors: {} } as never,
            timestamp: new Date(1000),
            item: { type: "plugin", kind: "omp-tool-call", version: 1, data: {
              name: "Bash", callId: "real-before", status: "completed", phase: "complete",
              detail: { type: "shell", command: "ls", exitCode: 0 },
            } },
          }),
          unstackedTool(agent, "mid", 2000, kind),
          React.createElement(LiveToolCallRenderer, {
            key: "after",
            agentId: agent,
            host: { id: "local", label: "Local" },
            layout: { compact: false, platform: "web" },
            theme: { colors: {} } as never,
            timestamp: new Date(3000),
            item: { type: "plugin", kind: "omp-tool-call", version: 1, data: {
              name: "Bash", callId: "real-after", status: "completed", phase: "complete",
              detail: { type: "shell", command: "pwd", exitCode: 0 },
            } },
          })),
        { createNodeMock: drawnAt(100, 144, 188) });
      });
      expect(hostStacksRows()).toBeNull();
      await act(async () => noteRowGap(0));
      // Even on a stacking host, both the row above compaction/external-history
      // and the unstacked row itself reclaim 12pt of Paseo's 16pt gap.
      expect(margins(renderer)).toEqual([-12, -12, undefined]);
      await act(async () => renderer.unmount());
    }
    resetHostRowGap();
  });

  it("keeps tied checklists and tied thoughts flush on a stacking host when a reply follows", async () => {
    resetHostRowGap();
    noteRowGap(0);
    const todoAgent = "tied-todos-agent";
    const forgetTodoReply = registerTimelineEntry(todoAgent, 2000, "reply");
    let todoRenderer!: ReturnType<typeof TestRenderer.create>;
    try {
      await act(async () => {
        todoRenderer = TestRenderer.create(React.createElement(React.Fragment, null,
          todo(todoAgent, "c1", 1500, 0),
          todo(todoAgent, "c2", 1500, 1)),
        { createNodeMock: drawnAt(100, 140) });
      });
      expect(margins(todoRenderer)).toEqual([undefined, -12]);
    } finally {
      await act(async () => { todoRenderer?.unmount(); forgetTodoReply(); });
    }

    const thoughtAgent = "tied-thoughts-agent";
    const forgetThoughtReply = registerTimelineEntry(thoughtAgent, 1500, "reply");
    let thoughtRenderer!: ReturnType<typeof TestRenderer.create>;
    try {
      await act(async () => {
        thoughtRenderer = TestRenderer.create(React.createElement(React.Fragment, null,
          thought(thoughtAgent, "th1", 1500, "First thought"),
          thought(thoughtAgent, "th2", 1500, "Second thought")),
        { createNodeMock: drawnAt(100, 140) });
      });
      expect(margins(thoughtRenderer)).toEqual([undefined, -12]);
    } finally {
      await act(async () => { thoughtRenderer?.unmount(); forgetThoughtReply(); });
      resetHostRowGap();
    }
  });
});
