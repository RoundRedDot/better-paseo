import React, { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
  copyText: vi.fn(async () => {}),
  useToast: () => ({ show: vi.fn(), error: vi.fn() }),
  Modal: Object.assign(
    (props: Record<string, unknown>) => React.createElement("HostSheet", props),
    { Content: (props: Record<string, unknown>) => React.createElement("HostSheetContent", props) },
  ),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  usePaseo: () => null,
  useRpc: () => vi.fn(async () => ({})),
}));

import type { PluginTheme } from "@getpaseo/plugin";
import { DEFAULT_PREFERENCES } from "../../client/preferences";
import { buildThemeTokens, useThemeTokens, type ExtendedThemeTokens } from "../../client/components/theme-tokens";
import { buildStyles, variantMetrics } from "../../client/components/markdown/render/styles";
import { AssistantFooter } from "../../client/components/turn-footer";
import { PathText } from "../../client/ui/path-text";
import { registerTimelineEntry, useNextEntryIsRow, useTimelineToolGroup, type ViewBox } from "../../client/timeline-order";
import type { ToolCallView } from "../../client/tools/classify";
import { DisclosureHeader } from "../../client/ui/disclosure-header";
import { BlockPlacementContext } from "../../client/details/contracts";
import { detailsApi } from "../../client/details/details-store";
import { useBlockList } from "../../client/details/block-registry";
import { resetHostRowGap, noteRowGap } from "../../client/host-row-gap";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE_COLORS: PluginTheme["colors"] = {
  surface0: "#ffffff",
  surface1: "#f5f5f5",
  surface2: "#e8e8e8",
  border: "#dddddd",
  foreground: "#111111",
  foregroundMuted: "#666666",
  accent: "#2563eb",
  accentForeground: "#ffffff",
  statusSuccess: "#198754",
  statusWarning: "#a36a00",
  statusDanger: "#d92d20",
};

function makeTheme(): PluginTheme {
  return { colors: { ...BASE_COLORS } } as PluginTheme;
}

describe("mobile vertical scroll performance", () => {
  beforeEach(() => {
    resetHostRowGap();
    noteRowGap(0);
  });

  afterEach(() => {
    resetHostRowGap();
  });

  it("shares ExtendedThemeTokens across mounted rows and hits buildStyles without JSON.stringify", async () => {
    const seen: ExtendedThemeTokens[] = [];
    function Row({ theme }: { theme: PluginTheme }) {
      seen.push(useThemeTokens(theme, DEFAULT_PREFERENCES, "ios"));
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Row, { key: "a", theme: makeTheme() }),
          React.createElement(Row, { key: "b", theme: makeTheme() }),
        ),
      );
    });
    try {
      expect(seen).toHaveLength(2);
      expect(seen[0]).toBe(seen[1]);
      const metrics = variantMetrics("document", seen[0]!.typography.content.size, true);
      const first = buildStyles(seen[0]!, "document", metrics, false, "default");
      const spy = vi.spyOn(JSON, "stringify");
      try {
        const second = buildStyles(seen[1]!, "document", metrics, false, "default");
        expect(second).toBe(first);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("skips native geometry scans in toolSlots while scrolling settled history", async () => {
    const agent = "mobile-scroll-history-zero-measure";
    // Keep the newest settled reply mounted until older rows are in the window,
    // then unmount it as happens when scrolling up in a virtualized mobile list.
    const forgetTail = registerTimelineEntry(agent, 1000, "reply", "reply:tail");

    let measures = 0;
    const makeTool = (id: string): ToolCallView => ({
      id,
      callId: id,
      title: id,
      tool: "shell",
      status: "completed",
    });
    function ToolRow({ id, at, top }: { id: string; at: number; top: number }) {
      const view = React.useMemo(
        () => ({
          current: {
            getBoundingClientRect: (): ViewBox => {
              measures += 1;
              return { left: 0, top, width: 390, height: 28 };
            },
          },
        }),
        [top],
      );
      const tool = React.useMemo(() => makeTool(id), [id]);
      useTimelineToolGroup(agent, at, tool, true, view, true, at, true);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(ToolRow, { key: "t3", id: "t3", at: 300, top: 200 }),
          React.createElement(ToolRow, { key: "t2", id: "t2", at: 200, top: 100 }),
        ),
      );
    });
    try {
      // Unmount tail (scrolled off-screen below viewport), reset counter, then scroll up to mount older row.
      await act(async () => {
        forgetTail();
      });
      measures = 0;
      await act(async () => {
        renderer.update(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(ToolRow, { key: "t1", id: "t1", at: 100, top: 0 }),
            React.createElement(ToolRow, { key: "t2", id: "t2", at: 200, top: 100 }),
            React.createElement(ToolRow, { key: "t3", id: "t3", at: 300, top: 200 }),
          ),
        );
      });
      expect(measures).toBe(0);
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("orders each window once for tool groups and reply neighbours", async () => {
    const agent = "scroll-order";
    const tool: ToolCallView = { id: "t", callId: "t", title: "t", tool: "shell", status: "completed" };
    function Window() {
      useTimelineToolGroup(agent, 200, tool, true);
      useNextEntryIsRow(agent, 100, "reply", true);
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(React.createElement(Window)); });
    const sort = vi.spyOn(Array.prototype, "sort");
    let remove!: () => void;
    try {
      await act(async () => { remove = registerTimelineEntry(agent, 100, "reply", "reply:100"); });
      const sorts = sort.mock.contexts.filter((rows) => Array.isArray(rows) && rows.length === 2 && rows[0]?.at === 100 && rows[1]?.at === 200);
      expect(sorts).toHaveLength(1);
    } finally {
      sort.mockRestore();
      await act(async () => { remove(); renderer.unmount(); });
    }
  });

  it("avoids re-measuring verified reply-to-row pairs when distant rows mount during scrolling", async () => {
    const agent = "mobile-scroll-next-entry-cache";
    let replyMeasures = 0;
    let toolMeasures = 0;
    const replyNode = {
      getBoundingClientRect: (): ViewBox => {
        replyMeasures += 1;
        return { left: 0, top: 100, width: 390, height: 60 };
      },
    };
    const toolNode = {
      getBoundingClientRect: (): ViewBox => {
        toolMeasures += 1;
        return { left: 0, top: 170, width: 390, height: 28 };
      },
    };
    const forgetReply = registerTimelineEntry(agent, 100, "reply", "reply:100", () => replyNode.getBoundingClientRect());
    const forgetTool = registerTimelineEntry(agent, 200, "tool", "tool:200", () => toolNode.getBoundingClientRect(), "tool:200");

    let latestBelow = false;
    function ReplyObserver() {
      const ref = React.useMemo(() => ({ current: replyNode }), []);
      latestBelow = useNextEntryIsRow(agent, 100, "reply", true, ref);
      return null;
    }

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(ReplyObserver));
    });
    const extras: Array<() => void> = [];
    try {
      expect(latestBelow).toBe(true);
      const afterInitialReply = replyMeasures;
      const afterInitialTool = toolMeasures;
      // Mount and unmount distant rows as happens during vertical scrolling.
      for (let i = 0; i < 10; i += 1) {
        await act(async () => {
          extras.push(registerTimelineEntry(agent, 300 + i * 10, "tool", `scroll:${i}`));
        });
      }
      expect(replyMeasures).toBe(afterInitialReply);
      expect(toolMeasures).toBe(afterInitialTool);
      expect(latestBelow).toBe(true);
    } finally {
      await act(async () => {
        renderer.unmount();
        for (const done of extras) done();
        forgetTool();
        forgetReply();
      });
    }
  });

  it("does not re-render compact AssistantFooter on onLayout when all items fit", async () => {
    const tokens = buildThemeTokens(BASE_COLORS, DEFAULT_PREFERENCES, { platform: "ios" });
    let commits = 0;
    function CommitCounter() {
      useEffect(() => {
        commits += 1;
      });
      return null;
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(CommitCounter),
          React.createElement(AssistantFooter, {
            text: "Hello world",
            at: new Date("2026-10-14T14:44:00Z"),
            agentName: "codex",
            modelName: "GPT-5",
            durationMs: 4200,
            tokens,
            compact: true,
          }),
        ),
      );
    });
    try {
      const toolbar = renderer.root.find((node) => typeof node.type === "string" && node.props.testID === "footer-toolbar");
      const items = renderer.root.findAll((node) => typeof node.type === "string" && typeof node.props?.onLayout === "function" && node !== toolbar);
      let footerRenders = 0;
      const origCreate = React.createElement;
      const renderSpy = vi.spyOn(React, "createElement").mockImplementation(((type: unknown, props: unknown, ...children: unknown[]) => {
        if (props && typeof props === "object" && (props as { testID?: string }).testID === "footer-toolbar") {
          footerRenders += 1;
        }
        return (origCreate as (...args: unknown[]) => React.ReactElement)(type, props, ...children);
      }) as typeof React.createElement);
      try {
        await act(async () => {
          toolbar.props.onLayout({ nativeEvent: { layout: { width: 360, height: 24 } } });
          for (const item of items) item.props.onLayout({ nativeEvent: { layout: { width: 50, height: 24 } } });
        });
        expect(footerRenders).toBe(0);
        // Narrowing below what fits triggers one re-render to drop the clock.
        await act(async () => {
          for (const item of items) item.props.onLayout({ nativeEvent: { layout: { width: 90, height: 24 } } });
          toolbar.props.onLayout({ nativeEvent: { layout: { width: 180, height: 24 } } });
        });
        expect(footerRenders).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({ testID: "footer-clock" })).toHaveLength(0);
      } finally {
        renderSpy.mockRestore();
      }
      expect(commits).toBe(1);
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("does not re-render PathText on onLayout when a short path needs no truncation", async () => {
    const tokens = buildThemeTokens(BASE_COLORS, DEFAULT_PREFERENCES, { platform: "ios" });
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(PathText, {
          path: "src/app.ts",
          tokens,
          compact: true,
          fit: true,
        }),
      );
    });
    try {
      const slot = renderer.root.find((node) => typeof node.props?.onLayout === "function");
      let pathRenders = 0;
      const origCreate = React.createElement;
      const renderSpy = vi.spyOn(React, "createElement").mockImplementation(((type: unknown, props: unknown, ...children: unknown[]) => {
        if (typeof type === "string" && type === "Text") pathRenders += 1;
        return (origCreate as (...args: unknown[]) => React.ReactElement)(type, props, ...children);
      }) as typeof React.createElement);
      try {
        await act(async () => {
          slot.props.onLayout({ nativeEvent: { layout: { width: 260, height: 20 } } });
        });
        expect(pathRenders).toBe(0);
        // Narrowing enough to require middle truncation triggers a re-render and updates the text.
        await act(async () => {
          slot.props.onLayout({ nativeEvent: { layout: { width: 55, height: 20 } } });
        });
        expect(pathRenders).toBeGreaterThan(0);
      } finally {
        renderSpy.mockRestore();
      }
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("avoids redundant block-registry publishes on DisclosureHeader mount and isolates marker updates", async () => {
    const tokens = buildThemeTokens(BASE_COLORS, DEFAULT_PREFERENCES, { platform: "ios" });
    const agentId = "mobile-scroll-disclosure";
    let listRenders = 0;
    function ListWatcher() {
      useBlockList(agentId);
      listRenders += 1;
      return null;
    }
    let rowARenders = 0;
    function RowA() {
      rowARenders += 1;
      return React.createElement(DisclosureHeader, {
        expanded: false,
        onToggle: () => {},
        tokens,
        compact: true,
        verb: "Read",
        target: "row-a.ts",
        previewKey: "row-a",
        previewContent: () => React.createElement("View"),
      });
    }
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(
          BlockPlacementContext.Provider,
          { value: { agentId, at: 1000, kind: "tool" } },
          React.createElement(ListWatcher),
          React.createElement(RowA),
          React.createElement(DisclosureHeader, {
            expanded: false,
            onToggle: () => {},
            tokens,
            compact: true,
            verb: "Read",
            target: "row-b.ts",
            previewKey: "row-b",
            previewContent: () => React.createElement("View"),
          }),
        ),
      );
    });
    try {
      const rendersAfterMount = listRenders;
      // Re-rendering with unchanged metadata must not re-publish to block-registry.
      await act(async () => {
        renderer.update(
          React.createElement(
            BlockPlacementContext.Provider,
            { value: { agentId, at: 1000, kind: "tool" } },
            React.createElement(ListWatcher),
            React.createElement(RowA),
            React.createElement(DisclosureHeader, {
              expanded: false,
              onToggle: () => {},
              tokens,
              compact: true,
              verb: "Read",
              target: "row-b.ts",
              previewKey: "row-b",
              previewContent: () => React.createElement("View"),
            }),
          ),
        );
      });
      // ListWatcher itself re-rendered once because parent updated, not from a registry publish.
      expect(listRenders).toBe(rendersAfterMount + 1);

      const beforeOpen = rowARenders;
      await act(async () => {
        detailsApi.open(agentId, "row-b");
      });
      // Opening row-b must not re-render unrelated row-a.
      expect(rowARenders).toBe(beforeOpen);
      await act(async () => {
        detailsApi.close(agentId, { clearMarker: true });
      });
      expect(rowARenders).toBe(beforeOpen);
    } finally {
      await act(async () => renderer.unmount());
    }
  });
});
