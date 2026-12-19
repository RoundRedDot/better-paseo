vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => undefined }));
/**
 * A card's title at a sidebar's width, laid out by Yoga as Fabric lays it out
 * (`helpers/yoga-host-layout`): a long title shows five lines at most, the
 * same fade and "Show all" row as the message bodies, and all of it once the
 * reader opens the fold. Feeding `onLayout` by hand cannot show whether the
 * clamp really cuts after the fifth line.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";

vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    ...rn,
    // The fold's clamped height is the steady state; reduced motion keeps the
    // frame at the fold instead of an interpolation the mock cannot report.
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(true),
      addEventListener: () => ({ remove() {} }),
    },
  };
});

vi.mock("@getpaseo/plugin/client", async (original) => ({
  ...(await original<object>()),
  useRpc: () => vi.fn(async () => ({ revealed: null, error: null })),
}));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const react = await import("react");
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: (props: Record<string, unknown>) => react.createElement("Icon", props),
    ScrollView: rn.ScrollView,
    copyText: async () => {},
    useToast: () => ({ show() {}, error() {} }),
  };
});

import "./helpers/quiet-renderer";
import TestRenderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { sampleCards } from "../../client/tasks/sample-cards";
import type { TaskCard } from "../../client/tasks/model";
import { TaskDetailCards } from "../../client/tasks/cards";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { settleHostLayout } from "./helpers/yoga-host-layout";

const NOW = Date.parse("2026-10-20T09:00:00.000Z");
const THEME = {
  colors: {
    surface0: "#ffffff",
    surface1: "#f7f7f8",
    surface2: "#efeff1",
    border: "#e2e2e6",
    foreground: "#1b1b1f",
    foregroundMuted: "#6b6b75",
    accent: "#3b6fe0",
    accentForeground: "#ffffff",
    statusSuccess: "#1f8a5b",
    statusWarning: "#a36a00",
    statusDanger: "#d93636",
  },
};

/** The title's authored line height; the board's base step is 20. */
const TITLE_LINE = 20;
const SIDEBAR_WIDTH = 320;

let renderer: ReactTestRenderer | null = null;
afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = null;
});

function card(title: string): TaskCard {
  const sample = sampleCards(NOW).find((candidate) => candidate.id === "sample-running");
  if (!sample) throw new Error("no sample card");
  return { ...sample, title };
}

function host(root: ReactTestInstance, testID: string): ReactTestInstance {
  return root.find((node) => typeof node.type === "string" && node.props.testID === testID);
}

function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

async function mount(title: string, extra: Partial<React.ComponentProps<typeof TaskDetailCards>> = {}): Promise<ReactTestRenderer> {
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(TaskDetailCards, { card: card(title), theme: THEME, now: NOW, language: "en", strings: BOARD_STRINGS.en.sidebar, ...extra }),
    );
  });
  // Reduced motion arrives from AccessibilityInfo after the subscription.
  await act(async () => {
    await Promise.resolve();
  });
  return renderer!;
}

const settle = (tree: ReactTestRenderer) => settleHostLayout(() => host(tree.root, "detail-cards"), { width: SIDEBAR_WIDTH, wrapText: true });

describe("detail title fold", () => {
  it("keeps the latest measured height after native layout events are released", async () => {
    const tree = await mount("A title whose layout changes before React renders");
    const onLayout = host(tree.root, "detail-title-measure").props.onLayout;

    await act(async () => {
      for (const height of [6 * TITLE_LINE, 8 * TITLE_LINE]) {
        const event: { nativeEvent: { layout: { height: number } } | null } = { nativeEvent: { layout: { height } } };
        onLayout(event);
        // Native synthetic events are released when their handler returns,
        // before React processes all the queued state updates.
        event.nativeEvent = null;
      }
    });

    expect(textOf(host(tree.root, "detail-title-more"))).toBe("Show all");
    expect(host(tree.root, "detail-title-text").props.style.maxHeight).toBe(5 * TITLE_LINE);
    await act(async () => {
      const event: { nativeEvent: { layout: { height: number } } | null } = { nativeEvent: { layout: { height: TITLE_LINE } } };
      onLayout(event);
      event.nativeEvent = null;
    });
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-more")).toHaveLength(0);
  });

  it("shows five lines of a long title under the fade, then all of it", async () => {
    const sentence = "A generated title that keeps going well past the five lines a sidebar card shows before it folds, so the reader sees the start of the work and opens the rest from the row under it.";
    const tree = await mount(`${sentence} ${sentence}`);
    const frames = await settle(tree);
    const measure = () => host(tree.root, "detail-title-measure");
    const body = () => host(tree.root, "detail-title-text");
    const measured = frames.get(measure())!;
    expect(measured.height).toBeGreaterThan(5 * TITLE_LINE);
    expect(frames.get(body())!.height).toBe(5 * TITLE_LINE);
    expect(host(tree.root, "detail-title-fade")).toBeDefined();
    expect(textOf(host(tree.root, "detail-title-more"))).toBe("Show all");

    await act(async () => host(tree.root, "detail-title-more").props.onPress());
    const expanded = await settle(tree);
    expect(expanded.get(body())!.height).toBe(expanded.get(measure())!.height);
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-fade")).toHaveLength(0);
    expect(textOf(host(tree.root, "detail-title-more"))).toBe("Show less");
  });

  it("keeps a title that fits whole, with no fold row", async () => {
    const tree = await mount("Short title");
    const frames = await settle(tree);
    const measured = frames.get(host(tree.root, "detail-title-measure"))!;
    expect(measured.height).toBeLessThanOrEqual(5 * TITLE_LINE);
    expect(frames.get(host(tree.root, "detail-title-text"))!.height).toBe(measured.height);
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-more")).toHaveLength(0);
  });

  it("caps and scrolls an expanded very long title inside a fixed tabbed detail header", async () => {
    const sentence = "A very long prompt title that keeps going well past twenty lines when expanded inside a fixed desktop detail header so it must scroll instead of pushing tabs off screen.";
    const tree = await mount(`${sentence} `.repeat(10), { tabs: true, scrollHeader: false });
    const frames = await settle(tree);
    const measured = frames.get(host(tree.root, "detail-title-measure"))!;
    expect(measured.height).toBeGreaterThan(240);
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-scroll")).toHaveLength(0);

    await act(async () => host(tree.root, "detail-title-more").props.onPress());
    const expanded = await settle(tree);
    const scroller = host(tree.root, "detail-title-scroll");
    expect(scroller.props.showsVerticalScrollIndicator).toBe(true);
    expect(scroller.props.nestedScrollEnabled).toBe(true);
    expect(expanded.get(host(tree.root, "detail-title-text"))!.height).toBeLessThanOrEqual(240);
    expect(expanded.get(host(tree.root, "detail-title-text"))!.height).toBeGreaterThanOrEqual(5 * TITLE_LINE);
    expect(textOf(host(tree.root, "detail-title-more"))).toBe("Show less");

    await act(async () => host(tree.root, "detail-title-more").props.onPress());
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-scroll")).toHaveLength(0);
    expect(textOf(host(tree.root, "detail-title-more"))).toBe("Show all");
  });

  it("leaves a scrollHeader detail title unrolled without an inner scroller", async () => {
    const sentence = "A very long prompt title inside a single-scroller mobile or short header card where the entire card already scrolls vertically.";
    const tree = await mount(`${sentence} `.repeat(10), { tabs: true, scrollHeader: true });
    await act(async () => host(tree.root, "detail-title-measure").props.onLayout({ nativeEvent: { layout: { height: 20 * TITLE_LINE } } }));
    await act(async () => host(tree.root, "detail-title-more").props.onPress());
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-scroll")).toHaveLength(0);
    expect(textOf(host(tree.root, "detail-title-more"))).toBe("Show less");
  });
});
