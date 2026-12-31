import { formatFullStamp } from "../../client/ui/time";
import { hoverFill } from "../../client/tasks/hover-fill";
import { actionIconOnly } from "../../client/tasks/cards/action-row";
import { nativeProseText } from "./helpers/native-prose-text";
/**
 * The Tasks board's cards: status icons, row collapse per density preset,
 * phone tiers, the context thresholds, Stop's confirm state, and the
 * formatters in both languages.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { PixelRatio, StyleSheet, View } from "react-native";
import { hostChildren, measureHostTree, wrapLines } from "./helpers/yoga-host-layout";
import { TodoRow } from "../../client/tasks/cards/todo-row";
import { startErrorDismissals } from "../../client/tasks/data/error-dismissals";
import type { PluginClientContext } from "@getpaseo/plugin/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const motion = vi.hoisted(() => ({
  reduced: false,
  layouts: vi.fn(),
  reduceListeners: new Set<(value: boolean) => void>(),
  loops: [] as Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>,
}));

vi.mock("react-native", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    ...rn,
    LayoutAnimation: { configureNext: motion.layouts },
    Animated: {
      ...rn.Animated,
      loop: () => {
        const handle = { start: vi.fn(), stop: vi.fn(), reset() {} };
        motion.loops.push(handle);
        return handle;
      },
    },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(motion.reduced),
      addEventListener: (_event: string, listener: (value: boolean) => void) => {
        motion.reduceListeners.add(listener);
        return { remove: () => motion.reduceListeners.delete(listener) };
      },
    },
  };
});

const opened = vi.hoisted(() => ({ openLink: vi.fn() }));
vi.mock("../../client/components/open-link", () => opened);

const daemonHome = vi.hoisted(() => ({ value: "/Users/dev" }));
vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => daemonHome.value }));

const folder = vi.hoisted(() => ({
  reveal: vi.fn<(_input: { cwd: string; path: string }) => Promise<{ revealed: string | null; error: string | null }>>(),
  paseo: {},
}));
const workspace = vi.hoisted(() => ({ useLayout: undefined as ReturnType<typeof vi.fn> | undefined }));
vi.mock("@getpaseo/plugin/client", async (original) => {
  const { useWorkspaceLayout } = await import("./helpers/sample-layout");
  return {
    ...await original<object>(),
    get useWorkspaceLayout() { return workspace.useLayout ?? useWorkspaceLayout; },
    useRpc: () => folder.reveal,
    usePaseo: () => folder.paseo,
  };
});

// A test can stand in for a desktop's fine pointer, which hovers.
const pointer = vi.hoisted(() => ({ hover: false }));
vi.mock("../../client/ui/use-input-capabilities", async (original) => {
  const actual = await original<typeof import("../../client/ui/use-input-capabilities")>();
  return {
    ...actual,
    useInputCapabilities: (compact?: boolean) => {
      const capabilities = actual.useInputCapabilities(compact);
      return pointer.hover ? { ...capabilities, hover: true } : capabilities;
    },
  };
});

const clipboard = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => {}), show: vi.fn(), error: vi.fn() }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const react = await import("react");
  const rn = await import("./helpers/rn-mock");
  return {
    ProviderIcon: "ProviderIcon",
    Icon: (props: Record<string, unknown>) => react.createElement("Icon", props),
    Modal: Object.assign(
      (props: Record<string, unknown> & { children?: React.ReactNode }) => props.open ? react.createElement("Modal", props, props.children) : null,
      { Content: (props: Record<string, unknown> & { children?: React.ReactNode }) => react.createElement("ModalContent", props, props.children) },
    ),
    ScrollView: rn.ScrollView,
    copyText: clipboard.copyText,
    useToast: () => ({ show: clipboard.show, error: clipboard.error }),
  };
});

import "./helpers/quiet-renderer";
import { asExitPlan, exitPlanPermission } from "./helpers/plan-request";
import TestRenderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { CARD_PRESETS, type CardSettings, type DensityPreset } from "../../shared/tasks-settings";
import { previewSampleCards, sampleCards } from "../../client/tasks/sample-cards";
import { LinearProvider } from "../../client/tasks/cards/linear-provider";
import type { TaskCard, TaskChild, TaskHost } from "../../client/tasks/model";
import type { PermissionButton, StopPhase } from "../../client/tasks/actions";
import {
  StatusIcon,
  TaskCardView,
  TaskDetailCards,
  DetailActionBar,
  branchHint,
  breakable,
  foldPath,
  pathLines,
  pathTokens,
  buildTaskTokens,
  taskTokens,
  cardLayout,
  contextTone,
  formatApprox,
  formatClockTime,
  formatDuration,
  formatRelative,
  formatTokenTotal,
  formatTokens,
  formatWait,
  tildePath,
  sameCardProps,
  createTaskClock,
  useTime,
  statusMarkSize,
  subtaskSummary,
  type TaskCardViewProps,
} from "../../client/tasks/cards";
import { ICON_LIVE_AREA, SpinnerRing, statusRingHolders } from "../../client/tasks/cards/status-icon";
import { detailColors } from "../../client/tasks/cards/detail-charts";
import { createTitleUpdateControl } from "../../client/tasks/actions/title-update";
import type { TitleUpdateState } from "../../shared/title-generation";
import { TagMark } from "../../client/tasks/cards/tag-mark";
import { resetSectionChoices } from "../../client/tasks/cards/detail-collapse";
import { FLASH } from "../../client/tasks/board/breathing";
import { HOST_COLORS, hostForeground } from "../../client/tasks/board/host-badges";
import { hostPillColors } from "../../client/tasks/cards/brand-mark";
import { cornerLayout, FOLD_TINT, MARK_DOT, MARK_DOT_BOX, markHue, markRest, OVERLAY_ROW_Z, ringNudge, warningHit } from "../../client/tasks/cards/task-card";
import { SubtaskRow, SubtaskMetadata } from "../../client/tasks/cards/subtask-row";
import { ChildMark } from "../../client/tasks/cards/child-mark";
import { MARK_BITMAPS } from "../../server/mark-bitmaps";
import { ContextRing, contextRingTone, formatSessionCost, formatTokenCount } from "../../client/tasks/cards/context-ring";
import { CONTEXT_RING_BITMAPS } from "../../client/tasks/cards/context-ring-bitmaps";
import { pillTint } from "../../client/tasks/cards/tokens";
import { TASK_MONO, TasksTypography, TasksTypographyScale } from "../../client/tasks/typography";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { getEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { variantMetrics } from "../../client/components/markdown/render/styles";
import { modeIcon } from "../../client/tasks/cards/mode-icons";
import { menuChrome } from "../../client/ui/menu/cascade-menu";
import { CardContextMenu, cardMenuSections } from "../../client/tasks/cards/card-menu";
import { HINT_DELAY_MS } from "../../client/tasks/cards/card-hints";
import { cardStrings } from "../../client/tasks/cards/strings";
import { TitleLoading } from "../../client/tasks/cards/title-loading";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { BrandMark, PiMark, agentPillColors, contrastRatio, tintedPillColors } from "../../client/tasks/cards/brand-mark";
import { permissionButtons } from "../../client/tasks/actions";
import { providerBrand } from "../../client/components/provider-logo";
import { seedMarkBitmaps } from "../../client/components/marks";
import { mix, withAlpha } from "../../client/components/theme-tokens";
import { identityColor, projectIconRadius, projectInitial, projectViewKey } from "../../client/tasks/cards/project-icon";
import { unavailableTask } from "../../shared/task-availability";
import { LANE_ORDER, taskKey } from "../../client/tasks/model";
import { SidebarFilePanel } from "../../client/details/file-preview";

const LIGHT = {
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

const DARK = {
  colors: {
    ...LIGHT.colors,
    surface0: "#18181b",
    surface1: "#1f1f23",
    surface2: "#26262b",
    border: "#2e2e33",
    foreground: "#ededef",
    foregroundMuted: "#9b9ba5",
  },
};

const NOW = Date.parse("2026-10-20T09:00:00.000Z");

/** A provider error longer than the card shows: six lines of a stack. */
const LONG_ERROR = ["Unexpected provider failure", "  at step one", "  at step two", "  at step three", "  at step four", "  at step five"].join("\n");

describe("unavailable task operations", () => {
  const hints = (tree: ReactTestRenderer) => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-availability-hint");

  it.each(LANE_ORDER)("marks the corner instead of a pill, independently of card fields, in the %s lane", async (lane) => {
    const card = { ...sampleCards(NOW)[0]!, lane, availability: unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }) };
    const tree = await render(cardElement(card, { compact: true, fields: fields("minimal") }));
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-availability-tag")).toHaveLength(0);
    // No icon, no text in the corner itself: the hint says why.
    expect(icons(hostByTestId(tree.root, "task-availability-corner"))).toHaveLength(0);
    const hit = hostByTestId(tree.root, "task-availability-corner-hit");
    expect(hit.props.accessibilityLabel).toContain("工作目录不存在");
    await act(async () => hit.props.onPress({ stopPropagation() {} }));
    expect(texts(hostByTestId(tree.root, "task-availability-hint"))).toEqual(["工作目录不存在", "/removed/worktree", "相关写操作暂不可用，恢复后自动重新检查。"]);
    // A second press puts it away.
    await act(async () => hostByTestId(tree.root, "task-availability-corner-hit").props.onPress({ stopPropagation() {} }));
    expect(hints(tree)).toHaveLength(0);
  });

  it("leaves a healthy or still-checking card's corner unmarked", async () => {
    const tree = await render(cardElement(sampleCards(NOW)[0]!));
    expect(tree.root.findAll((node) => typeof node.type === "string" && String(node.props.testID).startsWith("task-availability"))).toHaveLength(0);
    await act(async () => tree.update(cardElement({ ...sampleCards(NOW)[0]!, availability: unavailableTask({ code: "checking", detail: null }) })));
    expect(tree.root.findAll((node) => typeof node.type === "string" && String(node.props.testID).startsWith("task-availability"))).toHaveLength(0);
  });

  it("names a home folder as ~ in the hint and keeps the task's own path and copies unchanged", async () => {
    daemonHome.value = "/Users/alice";
    const raw = "/Users/alice/workspace/org/beautiful-chat/.worktrees/bench-013";
    const card = { ...sampleCards(NOW)[0]!, availability: unavailableTask({ code: "workspace_unavailable", detail: raw }) };
    const tree = await render(cardElement(card));
    await act(async () => hostByTestId(tree.root, "task-availability-corner-hit").props.onPress({ stopPropagation() {} }));
    expect(texts(hostByTestId(tree.root, "task-availability-hint-title"))).toEqual(["工作区已不可用"]);
    const path = hostByTestId(tree.root, "task-availability-hint-path");
    expect(texts(path)).toEqual(["~/workspace/org/beautiful-chat/.worktrees/bench-013"]);
    // It may wrap after each slash, so a narrow card breaks between folders.
    expect(path.children.join("")).toContain("/\u200bworkspace/\u200borg/");
    expect(hostByTestId(tree.root, "task-availability-corner-hit").props.accessibilityLabel).toContain("~/workspace/org/beautiful-chat/.worktrees/bench-013");
    expect(card.availability.issue?.detail).toBe(raw);
    const copied: string[] = [];
    const healthy = sampleCards(NOW)[0]!;
    const copies = (subject: TaskCard) => cardMenuSections(subject, cardStrings("en"), { copy: (text) => copied.push(text), children: 0 }).find((section) => section.key === "copy")!.items;
    for (const item of copies(card)) item.onSelect?.();
    const fromUnavailable = copied.splice(0);
    for (const item of copies(healthy)) item.onSelect?.();
    expect(fromUnavailable).toEqual(copied);
    expect(fromUnavailable.some((text) => text.includes("~"))).toBe(false);
  });

  it.each([["light", LIGHT], ["dark", DARK]] as const)("cuts the %s surface and its shadow while keeping one dot inside the card", async (_name, theme) => {
    const card = { ...sample("sample-child-1"), availability: unavailableTask({ code: "workspace_unavailable", detail: "/removed/worktree" }) };
    const tokens = taskTokens(theme as never);
    const tree = await render(cardElement(card, { theme, hostId: "host-1" }));
    const root = hostByTestId(tree.root, "task-card-sample-child-1");
    expect(flat(root.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: "transparent", boxShadow: "none" });
    const surface = hostByTestId(tree.root, "task-card-cut-surface");
    expect(surface.props.pointerEvents).toBe("none");
    expect(surface.props.importantForAccessibility).toBe("no-hide-descendants");
    for (const part of ["body", "top", "edge"]) {
      expect(flat(hostByTestId(tree.root, `task-card-cut-${part}`).props.style)).toMatchObject({
        backgroundColor: tokens.card.background, borderColor: tokens.card.border,
        borderWidth: 1, borderStyle: "solid", boxShadow: tokens.card.shadow,
      });
    }
    const edge = flat(hostByTestId(tree.root, "task-card-cut-edge").props.style);
    expect(edge).toMatchObject({ borderRadius: 1, transform: [{ rotate: "45deg" }] });
    expect(edge.width).toBeCloseTo((15 + 2) * Math.SQRT2);
    expect(edge.height).toBe(edge.width);
    // The folded flap: flat, outlined on its two inner legs, its tip at the card's radius.
    const fold = () => flat(hostByTestId(tree.root, "task-card-fold").props.style);
    expect(fold()).toMatchObject({
      width: 15, height: 15, transform: [{ rotate: "-45deg" }],
      backgroundColor: mix(tokens.card.background, tokens.foreground, tokens.isDark ? FOLD_TINT.dark : FOLD_TINT.light),
      borderColor: tokens.card.border, borderLeftWidth: 1, borderBottomWidth: 1, borderBottomLeftRadius: 8,
    });
    expect(fold().boxShadow).toBeUndefined();
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-availability-corner-fill")).toHaveLength(0);
    const marks = tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtask-mark");
    expect(marks).toHaveLength(1);
    const dot = flat(marks[0]!.props.style);
    expect(dot.width).toBe(dot.height);
    expect(dot.borderRadius).toBe((dot.width as number) / 2);
    expect((dot.width as number) * (dot.transform as Array<{ scale: number }>)[0]!.scale).toBe(MARK_DOT.size);
    // On the flap, midway between its crease and its tip (from the outer corner, a 1 pt border further out).
    const centre = ((dot.top as number) + (dot.width as number) / 2 + 1) * Math.SQRT2;
    expect(centre - MARK_DOT.size / 2 - 15 / Math.SQRT2).toBeCloseTo((15 - 8) * Math.SQRT2 + 8 - centre - MARK_DOT.size / 2);
    const order = rows(tree.root, "sample-child-1");
    expect(order.indexOf("task-card-cut-surface")).toBeLessThan(order.indexOf("task-card-subtask-mark"));
    await act(async () => root.props.onHoverIn());
    const foldTint = mix(tokens.card.background, tokens.foreground, tokens.isDark ? FOLD_TINT.dark : FOLD_TINT.light);
    expect(String(flat(hostByTestId(tree.root, "task-card-subtask-mark").props.style).backgroundColor)).toBe(markHue(card.location, "host-1", tokens, [foldTint]));
    for (const part of ["body", "top", "edge"]) {
      expect(flat(hostByTestId(tree.root, `task-card-cut-${part}`).props.style)).toMatchObject({ backgroundColor: tokens.card.background, boxShadow: tokens.card.shadow });
    }
    expect(fold().backgroundColor).toBe(foldTint);
  });

  it.each([["light", LIGHT], ["dark", DARK]] as const)("preserves selected, highlighted, failed and subagent surfaces on %s cut cards", async (_name, theme) => {
    const tokens = taskTokens(theme as never);
    const base = { ...sample("sample-child-1"), availability: unavailableTask({ code: "workspace_unavailable", detail: null }) };
    const tree = await render(cardElement(base, { theme }));
    for (const state of [
      { card: base, props: { current: true }, backgroundColor: tokens.card.current, borderColor: tokens.card.currentBorder },
      { card: base, props: { highlighted: true }, backgroundColor: tokens.card.highlight, borderColor: tokens.accent },
      { card: { ...base, status: "failed" as const }, props: {}, backgroundColor: tokens.card.failed, borderColor: tokens.card.failedBorder },
      { card: { ...base, status: "failed" as const }, props: { current: true }, backgroundColor: tokens.card.current, borderColor: tokens.card.currentBorder },
    ]) {
      await act(async () => tree.update(cardElement(state.card, { theme, ...state.props })));
      for (const part of ["body", "top", "edge"]) expect(flat(hostByTestId(tree.root, `task-card-cut-${part}`).props.style)).toMatchObject({ backgroundColor: state.backgroundColor, borderColor: state.borderColor });
      expect(flat(hostByTestId(tree.root, "task-card-fold").props.style)).toMatchObject({ backgroundColor: mix(state.backgroundColor, tokens.foreground, tokens.isDark ? FOLD_TINT.dark : FOLD_TINT.light), borderColor: state.borderColor });
    }
    const subagent = { ...base, subagent: { subtitle: "general-purpose · High", type: "general-purpose" } };
    await act(async () => tree.update(cardElement({ ...subagent, availability: base.availability }, { theme })));
    for (const part of ["body", "top", "edge"]) expect(flat(hostByTestId(tree.root, `task-card-cut-${part}`).props.style)).toMatchObject({ borderStyle: "dashed", borderWidth: 1 });
    await act(async () => tree.update(cardElement(base, { theme, focused: true })));
    expect(flat(hostByTestId(tree.root, "task-card-cut-edge").props.style).boxShadow).toContain(`0px 0px 0px 1px ${tokens.foregroundMuted}`);
    await act(async () => tree.update(cardElement({ ...base, availability: { issue: null, blocked: {} } }, { theme })));
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-cut-surface")).toHaveLength(0);
    expect(flat(hostByTestId(tree.root, `task-card-${base.id}`).props.style)).toMatchObject({ backgroundColor: tokens.card.background, borderColor: tokens.card.border, boxShadow: tokens.card.shadow });
  });

  it("shows the hint after the hover delay, over the card, and moves nothing", async () => {
    vi.useFakeTimers();
    try {
      const card = { ...sample("sample-child-1"), availability: unavailableTask({ code: "workspace_unavailable", detail: "/removed/worktree" }) };
      const tree = await render(cardElement(card));
      const before = rows(tree.root, "sample-child-1");
      const hit = hostByTestId(tree.root, "task-availability-corner-hit");
      const edge = () => flat(hostByTestId(tree.root, "task-card-cut-edge").props.style);
      const rest = edge();
      await act(async () => hit.props.onHoverIn());
      expect(edge()).toEqual(rest);
      await act(async () => { await vi.advanceTimersByTimeAsync(HINT_DELAY_MS - 1); });
      expect(hints(tree)).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      const hint = hostByTestId(tree.root, "task-availability-hint");
      expect(flat(hint.props.style)).toMatchObject({ position: "absolute", top: 24 + 4, left: 6, right: 6, zIndex: 40 });
      expect(hint.props.pointerEvents).toBe("none");
      // The hint is the only thing added, and floats; every row stays in place.
      expect(rows(tree.root, "sample-child-1").filter((id) => id !== "task-availability-hint")).toEqual(before);
      expect(flat(hostByTestId(tree.root, "task-card-sample-child-1").props.style).zIndex).toBe(2);
      await act(async () => hostByTestId(tree.root, "task-availability-corner-hit").props.onHoverOut());
      expect(hints(tree)).toHaveLength(0);
      expect(edge()).toEqual(rest);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the hint while focused and raises the card over the next one", async () => {
    const card = { ...sampleCards(NOW)[0]!, availability: unavailableTask({ code: "workspace_unavailable", detail: "/removed/worktree" }) };
    const tree = await render(cardElement(card));
    expect(flat(hostByTestId(tree.root, `task-card-${card.id}`).props.style).zIndex).toBe(1);
    await act(async () => hostByTestId(tree.root, "task-availability-corner-hit").props.onFocus({}));
    expect(hints(tree)).toHaveLength(1);
    expect(hostByTestId(tree.root, "task-availability-corner-hit").props.accessibilityState).toEqual({ expanded: true });
    expect(flat(hostByTestId(tree.root, `task-card-${card.id}`).props.style).zIndex).toBe(2);
    await act(async () => hostByTestId(tree.root, "task-availability-corner-hit").props.onBlur());
    expect(hints(tree)).toHaveLength(0);
    expect(flat(hostByTestId(tree.root, `task-card-${card.id}`).props.style).zIndex).toBe(1);
  });

  it("sizes the fold so the dot sits midway across its flap, as far from its crease and tip as the tip is from the ring", async () => {
    for (const padTop of [10, 12]) {
      for (const metaLine of [16, 18]) {
        for (const scale of [0.85, 1, 15 / 14, 1.25, 1.5, 2]) {
          for (const border of [1 / 3, 0.5, 1]) {
            // Along the diagonal from the card's outer corner.
            const ringEdge = (padTop + Math.round(metaLine * scale) / 2 + border) * Math.SQRT2 - 7;
            const { fold, dot } = cornerLayout({ padTop, metaLine }, scale, border);
            const crease = fold / Math.SQRT2;
            const tip = (fold - 8) * Math.SQRT2 + 8;
            const centre = (dot + border) * Math.SQRT2;
            expect(Number.isInteger(fold)).toBe(true);
            expect(centre - MARK_DOT.size / 2 - crease).toBeCloseTo(tip - centre - MARK_DOT.size / 2);
            const room = centre - MARK_DOT.size / 2 - crease;
            expect(room).toBeGreaterThanOrEqual(1.5);
            // A whole-point fold leaves the ring within a point of the room around the dot.
            expect(Math.abs(ringEdge - tip - room)).toBeLessThan(1);
            for (const line of [metaLine, 20, 22]) {
              const hit = warningHit({ padTop }, line, scale);
              expect(Number.isInteger(hit)).toBe(true);
              expect(hit).toBeGreaterThanOrEqual(fold - 1);
              expect(hit / Math.SQRT2).toBeLessThanOrEqual((padTop + Math.round(line * scale) / 2) * Math.SQRT2 - 7 - 1);
            }
          }
        }
      }
    }
    expect(cornerLayout({ padTop: 10, metaLine: 16 }, 1, 1).fold).toBe(15);
    expect(cornerLayout({ padTop: 12, metaLine: 16 }, 1, 1).fold).toBe(17);
  });

  it("keeps the fold and the dot in one place across a card's states", async () => {
    const gone = unavailableTask({ code: "workspace_unavailable", detail: null });
    const child = sample("sample-child-1");
    const dotCentre = (tree: ReactTestRenderer) => {
      const dot = flat(hostByTestId(tree.root, "task-card-subtask-mark").props.style);
      return [(dot.top as number) + (dot.width as number) / 2, (dot.right as number) + (dot.width as number) / 2];
    };
    const foldSize = (tree: ReactTestRenderer) => flat(hostByTestId(tree.root, "task-card-fold").props.style).width;
    for (const [compact, scale] of [[false, 1], [true, 1], [false, 1.5]] as const) {
      const metrics = compact ? { padTop: 12, metaLine: 16 } : { padTop: 10, metaLine: 16 };
      const { fold, dot } = cornerLayout(metrics, scale, 1);
      const element = (card: TaskCard, props: Partial<TaskCardViewProps> = {}) =>
        scale === 1 ? cardElement(card, { compact, ...props }) : React.createElement(TasksTypographyScale, { factor: scale, children: cardElement(card, { compact, ...props }) });
      const tree = await render(element(child));
      // The dot does not move when the corner folds, with or without a ring.
      expect(dotCentre(tree)).toEqual([dot, dot]);
      for (const card of [{ ...child, availability: gone }, { ...child, context: null, availability: gone }]) {
        await act(async () => tree.update(element(card)));
        expect(dotCentre(tree)).toEqual([dot, dot]);
        expect(foldSize(tree)).toBe(fold);
      }
      // A top-level card's fold is the same, its ring on the meta row or, with nothing to say there, the title row.
      for (const props of [{}, { fields: { ...CARD_PRESETS.standard.fields, labelLimit: CARD_PRESETS.standard.labelLimit, project: false, projectIcon: false, workspace: false } }]) {
        await act(async () => tree.update(element({ ...sample("sample-running"), availability: gone }, props)));
        expect(foldSize(tree)).toBe(fold);
        expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtask-mark")).toHaveLength(0);
      }
      await act(async () => tree.unmount());
    }
  });

  it("hides writes the task cannot take from the menu and drops the groups they empty", () => {
    const card = { ...sampleCards(NOW)[0]!, availability: unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }) };
    const all = { copy() {}, children: 0, open() {}, rename() {}, autoTitle() {}, archive() {}, unarchive() {}, read() {}, filters: { state: { agent: false, workspace: false, project: false }, select() {} } };
    const keys = (sections: ReturnType<typeof cardMenuSections>) => sections.flatMap((section) => section.items.map((item) => item.key));
    const stop = vi.fn();
    const withStop = cardMenuSections(card, cardStrings("en"), { ...all, stop });
    for (const key of ["rename", "auto-title", "archive", "unarchive", "read"]) expect(keys(withStop)).not.toContain(key);
    expect(withStop.flatMap((section) => section.items).some((item) => item.disabled)).toBe(false);
    // Open, the copies, Filter and Stop stay.
    expect(keys(withStop)).toEqual(expect.arrayContaining(["open", "copy-title", "filter", "stop"]));
    expect(withStop.find((section) => section.key === "actions")!.items.map((item) => item.key)).toEqual(["stop"]);
    // With nothing left in the actions group, the group and its divider go too.
    const without = cardMenuSections(card, cardStrings("en"), all);
    expect(without.map((section) => section.key)).toEqual(["open", "copy", "filter"]);
    expect(without.every((section) => section.items.length > 0)).toBe(true);
    // A subtask whose only first-group row was a write loses that group.
    const lone = cardMenuSections({ ...card }, cardStrings("en"), { copy() {}, children: 0, rename() {}, autoTitle() {} });
    expect(lone.map((section) => section.key)).toEqual(["copy"]);
    // A healthy card keeps every row.
    expect(keys(cardMenuSections(sampleCards(NOW)[0]!, cardStrings("en"), all))).toEqual(expect.arrayContaining(["rename", "auto-title", "archive", "unarchive", "read"]));
    // Only a write blocked for another reason goes; the rest of the card's writes stay.
    const titleOnly = { ...sampleCards(NOW)[0]!, availability: { issue: { code: "model_unavailable" as const, detail: "m" }, blocked: { autoTitle: { code: "model_unavailable" as const, detail: "m" } } } };
    expect(keys(cardMenuSections(titleOnly, cardStrings("en"), all))).toEqual(expect.arrayContaining(["rename", "archive", "unarchive", "read"]));
    expect(keys(cardMenuSections(titleOnly, cardStrings("en"), all))).not.toContain("auto-title");
  });

  it("hides blocked writes while the first check runs, shows them once it passes, and keeps them hidden when unavailable", () => {
    const done = { ...sample("sample-done"), archived: undefined };
    const all = { copy() {}, children: 0, open() {}, rename() {}, autoTitle() {}, archive() {}, read() {} };
    const menu = (availability: TaskCard["availability"]) => cardMenuSections({ ...done, availability }, cardStrings("en"), all);
    const layout = (sections: ReturnType<typeof cardMenuSections>) => sections.map((section) => `${section.key}:${section.items.map((item) => item.key).join(",")}`);
    // Checking: no greyed rows; the actions group, all writes, goes with its divider.
    const checking = menu(unavailableTask({ code: "checking", detail: null }));
    expect(layout(checking)).toEqual(["open:open", "copy:copy-id,copy-title,copy-workspace,copy-project"]);
    expect(checking.flatMap((section) => section.items).some((item) => item.disabled || item.detail)).toBe(false);
    // The check passes: the rows appear, enabled, in their groups.
    const ready = menu({ issue: null, blocked: {} });
    expect(layout(ready)).toEqual(["open:open,rename,auto-title", "copy:copy-id,copy-title,copy-workspace,copy-project", "actions:read,archive"]);
    expect(ready.flatMap((section) => section.items).every((item) => !item.disabled && item.onSelect)).toBe(true);
    // It comes back unavailable: hidden again, as during the check.
    expect(layout(menu(unavailableTask({ code: "workspace_unavailable", detail: "/removed/worktree" })))).toEqual(layout(checking));
  });

  it.each(["card", "details", "bar"])("disables archive on the %s surface", async (surface) => {
    const card = { ...sample("sample-done"), availability: unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }) };
    const archive = { pending: () => false, press: vi.fn() };
    const props = { card, theme: LIGHT, language: "zh" as const, strings: BOARD_STRINGS.zh.sidebar, archive };
    const tree = await render(surface === "card" ? cardElement(card, { compact: true, onArchive: archive.press }) : surface === "details" ? React.createElement(TaskDetailCards, props) : React.createElement(DetailActionBar, props));
    expect(hostByTestId(tree.root, surface === "card" ? "task-card-archive" : surface === "details" ? "detail-archive" : "detail-bar-archive").props.disabled).toBe(true);
  });

  it.each([["light", LIGHT], ["dark", DARK]] as const)("floats the details' %s availability hint on hover and opens it flat, in the flow, on a press", async (_name, theme) => {
    const card = { ...sample("sample-done"), availability: unavailableTask({ code: "directory_missing", detail: "/removed/worktree" }) };
    const tokens = taskTokens(theme as never);
    const chrome = menuChrome(theme);
    const tree = await render(React.createElement(TaskDetailCards, { card, theme, now: NOW, language: "zh" as const, strings: BOARD_STRINGS.zh.sidebar }));
    const tag = () => hostByTestId(tree.root, "task-availability-tag");
    await act(async () => tag().props.onHoverIn());
    expect(flat(hostByTestId(tree.root, "task-availability-hint").props.style)).toMatchObject({
      position: "absolute",
      top: "100%",
      padding: 8,
      backgroundColor: chrome.background,
      borderColor: chrome.edge,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: 8,
      boxShadow: chrome.shadow,
    });
    await act(async () => tag().props.onHoverOut());
    expect(hints(tree)).toHaveLength(0);
    // Pressed open it sits in the flow above the actions: flat, in the warning's border, no shadow.
    await act(async () => tag().props.onPress({ stopPropagation() {} }));
    expect(flat(hostByTestId(tree.root, "task-availability-hint").props.style)).toEqual({
      marginTop: 4,
      padding: 8,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: pillTint(tokens, tokens.warning).border,
      backgroundColor: tokens.card.background,
    });
  });

  it.each([["light", LIGHT], ["dark", DARK]] as const)("frames the corner's %s hint in the tip chrome on the warning fill, with its own padding", async (_name, theme) => {
    const card = { ...sample("sample-child-1"), availability: unavailableTask({ code: "workspace_unavailable", detail: "/removed/worktree" }) };
    const tokens = taskTokens(theme as never);
    const chrome = menuChrome(theme);
    const tree = await render(cardElement(card, { theme }));
    await act(async () => hostByTestId(tree.root, "task-availability-corner-hit").props.onPress({ stopPropagation() {} }));
    const hint = hostByTestId(tree.root, "task-availability-hint");
    const panel = hint.findAll((node) => typeof node.type === "string" && node !== hint && flat(node.props.style).maxWidth !== undefined)[0]!;
    expect(flat(panel.props.style)).toMatchObject({
      paddingHorizontal: 10,
      paddingTop: 8,
      paddingBottom: 9,
      gap: 4,
      borderColor: chrome.edge,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: 8,
      boxShadow: chrome.shadow,
      backgroundColor: tokens.isDark ? "#422f10" : "#fff4ce",
    });
  });
});
/** The running sample's start, 12m 30s before NOW, in the machine's time zone. */
const RUNNING_START = formatClockTime(NOW - 12 * 60_000 - 30_000, NOW);

function fields(preset: DensityPreset, patch: Partial<CardSettings> = {}): CardSettings {
  return { ...CARD_PRESETS[preset].fields, labelLimit: CARD_PRESETS[preset].labelLimit, ...patch };
}

function sample(id: string): TaskCard {
  const card = sampleCards(NOW).find((candidate) => candidate.id === id);
  if (!card) throw new Error(`no sample ${id}`);
  return card;
}

/**
 * The sample tool permission as another request kind. A mode change answers
 * with the same Allow and Deny; every kind takes the request section.
 */
function asKind(card: TaskCard, kind: "plan" | "mode" | "other"): TaskCard {
  return { ...card, permission: { ...card.permission!, kind } };
}

let renderer: ReactTestRenderer | null = null;

it("offers the same restore action beside a card title after the reveal", async () => {
  const restore = vi.fn(async () => ({ ok: true, error: null }));
  const control = createTitleUpdateControl(async () => ({ state: "done", title: "New title", previousTitle: "Original" }), undefined, restore);
  const card = sampleCards(NOW)[0]!;
  const tree = await render(cardElement(card, { titleUpdates: control, animated: false }));
  await act(async () => { control.start(card.id); await Promise.resolve(); });
  const button = hostByTestId(tree.root, `task-title-undo-${card.id}`);
  expect(button.props.accessibilityLabel).toBe(cardStrings("zh").undoTitle);
  const stopPropagation = vi.fn();
  await act(async () => button.props.onPress({ stopPropagation }));
  expect(stopPropagation).toHaveBeenCalledOnce();
  expect(restore).toHaveBeenCalledExactlyOnceWith({ agentId: card.id, title: "New title", previousTitle: "Original" });
});

it("keeps title-generation progress and failure visible on the card after its menu closes", async () => {
  let fail!: (error: Error) => void;
  const control = createTitleUpdateControl(() => new Promise((_resolve, reject) => { fail = reject; }));
  const card = sampleCards(NOW)[0]!;
  const tree = await render(cardElement(card, { titleUpdates: control }));
  const runningIndicators = tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "status-running").length;
  await act(async () => control.start(card.id));
  expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityLabel === "正在更新标题…")).toHaveLength(1);
  const loading = hostByTestId(tree.root, "task-title-update-shimmer");
  expect(loading.props.accessibilityState).toEqual({ busy: true });
  expect(hostByTestId(tree.root, "task-card-title").children.join("")).toBe(card.title);
  expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-title-update-loading")).toHaveLength(0);
  expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "status-running")).toHaveLength(runningIndicators);
  await act(async () => fail(new Error("Provider offline")));
  expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityLabel === "正在更新标题…")).toHaveLength(0);
  expect(tree.root.find((node) => typeof node.type === "string" && node.props.testID === "task-title-update-error").children.join("")).toContain("Provider offline");
});

it("streams the generated title under the sweep and holds it until the rename reaches the card", async () => {
  const answers: ((state: TitleUpdateState) => void)[] = [];
  let chunk!: () => void;
  const control = createTitleUpdateControl(() => new Promise((resolve) => { answers.push(resolve); }), (_id, onChunk) => { chunk = onChunk; return () => {}; });
  const card = sampleCards(NOW)[0]!;
  const tree = await render(cardElement(card, { titleUpdates: control }));
  await act(async () => control.start(card.id));
  await act(async () => answers.shift()!({ state: "running", helperId: "helper", text: "  Fix the\ncard " }));
  await vi.waitFor(() => expect(tree.root.findByType(TitleLoading).props.title).toBe("Fix the card"));
  await act(async () => chunk());
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  await act(async () => answers.shift()!({ state: "done", title: "Fix the card title" }));
  await vi.waitFor(() => expect(hostByTestId(tree.root, "task-card-title").children.join("")).toBe("Fix the card title"));
  expect(tree.root.findAllByType(TitleLoading)).toHaveLength(0);
  await act(async () => tree.update(cardElement({ ...card, title: "Renamed elsewhere" }, { titleUpdates: control })));
  expect(control.read(card.id)).toEqual({ state: "idle" });
  expect(hostByTestId(tree.root, "task-card-title").children.join("")).toBe("Renamed elsewhere");
});

it("finishes revealing before releasing an archived card's final snapshot", async () => {
  vi.useFakeTimers();
  try {
    let answer!: (state: TitleUpdateState) => void;
    const control = createTitleUpdateControl(() => new Promise((resolve) => { answer = resolve; }));
    const card = { ...sampleCards(NOW)[0]!, lane: "archived" as const };
    const title = "A complete generated title that must finish before the archived card moves";
    const tree = await render(cardElement(card, { titleUpdates: control }));
    await act(async () => control.start(card.id));
    await act(async () => answer({ state: "done", title }));
    expect(control.revealing().has(card.id)).toBe(true);
    expect(control.read(card.id).state).toBe("done");
    await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    const partial = tree.root.findByType(TitleLoading).props.title;
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(title.length);
    expect(control.revealing().has(card.id)).toBe(true);
    // The daemon's rename may arrive before the visual reveal finishes.
    await act(async () => tree.update(cardElement({ ...card, title }, { titleUpdates: control })));
    expect(control.read(card.id).state).toBe("done");
    expect(tree.root.findByType(TitleLoading).props.title).toBe(partial);
    for (let index = 0; index < 100 && control.revealing().has(card.id); index++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    }
    expect(control.revealing().has(card.id)).toBe(false);
    expect(hostByTestId(tree.root, "task-card-title").children.join("")).toBe(title);
    expect(control.read(card.id)).toEqual({ state: "idle" });
    expect(tree.root.findAllByType(TitleLoading)).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each([["light", LIGHT], ["dark", DARK]] as const)("sweeps the %s title with a readable light brighter than its resting color", async (_name, theme) => {
  const control = createTitleUpdateControl(() => new Promise(() => {}));
  const card = sampleCards(NOW)[0]!;
  const tree = await render(cardElement(card, { titleUpdates: control, theme }));
  await act(async () => control.start(card.id));
  const sweep = tree.root.findByType(TitleLoading);
  const brightness = (hex: string) => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0);
  // A visible band: at least a third of the way from the resting grey to white.
  const resting = brightness(sweep.props.mutedColor);
  expect(brightness(sweep.props.highlightColor) - resting).toBeGreaterThan((765 - resting) / 3);
  // The glyphs under the light stay legible against the card's fill.
  expect(contrastRatio(sweep.props.highlightColor, taskTokens(theme as never).card.background)).toBeGreaterThanOrEqual(1.5);
});

async function render(element: React.ReactElement): Promise<ReactTestRenderer> {
  await act(async () => {
    renderer = TestRenderer.create(element);
  });
  return renderer!;
}

function cardElement(card: TaskCard, overrides: Partial<TaskCardViewProps> = {}): React.ReactElement {
  const props: TaskCardViewProps = {
    card,
    fields: fields("standard"),
    theme: LIGHT,
    compact: false,
    permissionButtons: [],
    stopPhase: "idle",
    focused: false,
    highlighted: false,
    now: NOW,
    language: "zh",
    onReveal: () => {},
    onOpen: () => {},
    ...overrides,
  };
  return React.createElement(TaskCardView, props);
}

/** Every string the tree draws, one entry per Text (nested Text joined into its parent). */
function texts(root: ReactTestInstance): string[] {
  const join = (node: ReactTestInstance | string): string =>
    typeof node === "string"
      ? node.replace(/\u00a0/g, " ").replace(/[\u200b\u2060]/g, "")
      : node.children.map((child) => join(child as ReactTestInstance | string)).join("");
  return root
    .findAll((node) => ["Text", "EnrichedMarkdownText", "EnrichedMarkdown"].includes(String(node.type)) && !hasTextAncestor(node) && !hasHiddenAncestor(node))
    .map((node) => nativeProseText(node) ?? join(node));
}

function hasHiddenAncestor(node: ReactTestInstance): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.props.accessibilityElementsHidden || parent.props["aria-hidden"]) return true;
  }
  return false;
}

function hasTextAncestor(node: ReactTestInstance): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if ((parent.type as unknown) === "Text") return true;
  }
  return false;
}

/** Host elements only: rn-mock's primitives are function components carrying the same props. */
function hostByTestId(root: ReactTestInstance, testID: string): ReactTestInstance {
  return root.find((node) => typeof node.type === "string" && node.props.testID === testID);
}

/** The test ids of a card's rows, in order. */
function rows(root: ReactTestInstance, id: string): string[] {
  const card = hostByTestId(root, `task-card-${id}`);
  const hosts = (node: ReactTestInstance): ReactTestInstance[] =>
    node.children.flatMap((child) =>
      typeof child === "string" ? [] : typeof child.type === "string" ? [child] : hosts(child),
    );
  return hosts(card).map((node) => String(node.props.testID));
}

/** Every pill's test id and first text, in order. */
function pills(root: ReactTestInstance): Array<[string, string]> {
  return root
    .findAll((node) => typeof node.type === "string" && String(node.props.testID ?? "").startsWith("pill-"))
    .map((node) => [String(node.props.testID), texts(node)[0] ?? ""]);
}

function icons(root: ReactTestInstance): string[] {
  return root.findAll((node) => (node.type as unknown) === "Icon").map((node) => node.props.name as string);
}

function flat(style: unknown): Record<string, unknown> {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
}

function byLabel(root: ReactTestInstance, label: string): ReactTestInstance {
  return root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
}

beforeEach(() => {
  daemonHome.value = "/Users/dev";
  motion.reduced = false;
  motion.layouts.mockClear();
  motion.loops.length = 0;
});

afterEach(async () => {
  pointer.hover = false;
  if (renderer) {
    const current = renderer;
    await act(async () => current.unmount());
    renderer = null;
  }
});

describe("StatusIcon", () => {
  const kinds = ["running", "needs_input", "unread", "failed", "done"] as const;

  it("draws each kind with Paseo's primitive and statusDot colour", async () => {
    const tree = await render(
      React.createElement(
        React.Fragment,
        null,
        ...kinds.map((kind) => React.createElement(StatusIcon, { key: kind, kind, theme: LIGHT })),
      ),
    );
    const root = tree.root;
    const box = (kind: string) => hostByTestId(root, `status-${kind}`);

    const running = box("running");
    const [track, arc, dot] = hostByTestId(running, "running-mark").children as ReactTestInstance[];
    expect(flat(track!.props.style)).toMatchObject({ width: 12, height: 12, borderWidth: 1.5, borderColor: "#268ae0", opacity: 0.3 });
    expect(running.findAll((node) => (node.type as unknown) === "Animated.View")).toHaveLength(1);
    expect(arc!.findAll((node) => (node.type as unknown) === "Animated.View")).toHaveLength(1);
    expect(flat(arc!.props.style)).toMatchObject({ borderTopColor: "#268ae0", borderColor: "transparent", opacity: 0.9 });
    expect(flat(dot!.props.style)).toMatchObject({ width: 6, height: 6, backgroundColor: "#268ae0" });

    const alert = box("needs_input");
    expect(flat((alert.children[0] as ReactTestInstance).props.style)).toMatchObject({ width: 12, borderWidth: 1.5, borderColor: "#b37824" });

    expect(flat((box("unread").children[0] as ReactTestInstance).props.style)).toMatchObject({ width: 6, backgroundColor: "#299f51" });
    expect(flat((box("failed").children[0] as ReactTestInstance).props.style)).toMatchObject({ width: 8, backgroundColor: "#f12e2f" });
    const done = box("done");
    expect(icons(done)).toEqual(["CircleCheck"]);
    expect(done.findByProps({ name: "CircleCheck" }).props).toMatchObject({ size: 16, color: "#299f51" });
  });

  it("draws needs-input as a hollow amber ring, unlike the running ring, at 12, 16 and 20 px", async () => {
    for (const [size, scale] of [[12, 0.75], [16, 1], [20, 14 / 12]] as const) {
      const tree = await render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(StatusIcon, { key: "input", kind: "needs_input", size, theme: LIGHT, animated: false }),
          React.createElement(StatusIcon, { key: "running", kind: "running", size, theme: LIGHT, animated: false }),
        ),
      );
      const ring = hostByTestId(tree.root, "status-needs_input-ring");
      const style = flat(ring.props.style);
      // The running ring's track, whole and opaque: same diameter and stroke, no fill, nothing inside.
      expect(style).toMatchObject({ width: 12 * scale, height: 12 * scale, borderRadius: 6 * scale, borderWidth: 1.5 * scale, borderColor: "#b37824" });
      expect(style.backgroundColor).toBeUndefined();
      expect(style.opacity).toBeUndefined();
      expect(ring.children).toHaveLength(0);
      const running = hostByTestId(tree.root, "status-running");
      const markContainer = hostByTestId(running, "running-mark");
      const [track] = markContainer.children as ReactTestInstance[];
      expect(flat(track!.props.style)).toMatchObject({ width: style.width, borderWidth: style.borderWidth, opacity: 0.3 });
      // Running keeps its centre dot and arc; needs-input has neither.
      expect(markContainer.children.length).toBe(3);
      expect(icons(hostByTestId(tree.root, "status-needs_input"))).toEqual([]);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("takes the dark band on a dark surface", async () => {
    const tree = await render(React.createElement(StatusIcon, { kind: "unread", theme: DARK }));
    const dot = hostByTestId(tree.root, "status-unread").children[0] as ReactTestInstance;
    expect(flat(dot.props.style).backgroundColor).toBe("#35c264");
    expect(buildTaskTokens(DARK.colors).status).toEqual({ running: "#5caaf6", warning: "#db932e", success: "#35c264", danger: "#f7796d" });
  });

  it("scales the mark for 12, 16 and 20 px boxes", () => {
    expect(statusMarkSize(12)).toBe(9);
    expect(statusMarkSize(16)).toBe(12);
    expect(statusMarkSize(20)).toBe(14);
  });

  it("runs every ring from one shared native-driver loop, and stops it when the last ring leaves", async () => {
    const tree = await render(
      React.createElement(
        React.Fragment,
        null,
        ...[16, 12, 20].map((size) => React.createElement(StatusIcon, { key: size, kind: "running", size, theme: LIGHT })),
      ),
    );
    expect(motion.loops).toHaveLength(1);
    expect(motion.loops[0]!.start).toHaveBeenCalledTimes(1);
    expect(statusRingHolders()).toBe(3);
    const rotations = tree.root
      .findAll((node) => (node.type as unknown) === "Animated.View")
      .map((node) => (flat(node.props.style).transform as Array<{ rotate: unknown }>)[0]!.rotate);
    expect(rotations).toHaveLength(3);
    expect(new Set(rotations).size).toBe(1);

    await act(async () => tree.unmount());
    renderer = null;
    expect(statusRingHolders()).toBe(0);
    expect(motion.loops[0]!.stop).toHaveBeenCalled();
  });

  it("does not animate when told not to, or under reduced motion", async () => {
    await render(React.createElement(StatusIcon, { kind: "running", theme: LIGHT, animated: false }));
    expect(motion.loops).toHaveLength(0);
    await act(async () => renderer!.unmount());

    motion.reduced = true;
    await render(React.createElement(StatusIcon, { kind: "running", theme: LIGHT }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(statusRingHolders()).toBe(0);
    motion.reduced = false;
  });

  it("turns the shared stepped native clock on Android instead of ActivityIndicator, and keeps the still quarter when not animating", async () => {
    const platform = globalThis as { __rnMockOS?: string };
    platform.__rnMockOS = "android";
    try {
      const tree = await render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(StatusIcon, { key: "running", kind: "running", theme: LIGHT }),
          React.createElement(SpinnerRing, { key: "spinner", size: 13, color: "#d93636", testID: "button-spinner" }),
          React.createElement(StatusIcon, { key: "still", kind: "running", size: 20, theme: LIGHT, animated: false, accessibilityLabel: "still" }),
        ),
      );
      expect(motion.loops).toHaveLength(1);
      expect(statusRingHolders()).toBe(2);
      expect(tree.root.findAll((node) => (node.type as unknown) === "ActivityIndicator")).toHaveLength(0);
      const quarters = tree.root.findAll((node) => (node.type as unknown) === "Animated.View");
      expect(quarters).toHaveLength(3);
      expect(flat(quarters[0]!.props.style).transform).toBeDefined();
      expect(flat(quarters[1]!.props.style).transform).toBeDefined();
      expect(flat(quarters[2]!.props.style).transform).toBeUndefined();
      const [running, still] = tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "status-running");
      const markContainer = hostByTestId(running!, "running-mark");
      const [track, arc, dot] = markContainer.children as ReactTestInstance[];
      expect(flat(markContainer.props.style)).toMatchObject({ width: 12, height: 12, alignItems: "center", justifyContent: "center" });
      expect(markContainer.children).toHaveLength(3);
      expect(flat(track!.props.style)).toMatchObject({ width: 12, opacity: 0.3 });
      expect(flat(arc!.props.style)).toMatchObject({ borderColor: "transparent", borderTopColor: "#268ae0", opacity: 0.9 });
      expect(flat(dot!.props.style)).toMatchObject({ width: 6, borderRadius: 3 });
      const button = hostByTestId(tree.root, "button-spinner");
      expect(hostByTestId(button, "running-mark").children).toHaveLength(2);
      expect(still!.props.accessibilityLabel).toBe("still");
      const stillArc = (hostByTestId(still!, "running-mark").children as ReactTestInstance[])[1]!;
      expect(flat(stillArc.props.style)).toMatchObject({ borderColor: "transparent", borderTopColor: "#268ae0" });
      await act(async () => tree.unmount());
      renderer = null;
      expect(statusRingHolders()).toBe(0);

      motion.reduced = true;
      const reduced = await render(React.createElement(StatusIcon, { kind: "running", theme: LIGHT }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(reduced.root.findAll((node) => (node.type as unknown) === "ActivityIndicator")).toHaveLength(0);
      expect(statusRingHolders()).toBe(0);
    } finally {
      motion.reduced = false;
      delete platform.__rnMockOS;
    }
  });

  it("keeps Android ring, spinner and dot concentric on the physical pixel grid", async () => {
    const platform = globalThis as { __rnMockOS?: string };
    const pixelRatio = vi.spyOn(PixelRatio, "get");
    platform.__rnMockOS = "android";
    try {
      for (const density of [1, 1.5, 2, 2.5, 2.625, 3, 3.5]) {
        pixelRatio.mockReturnValue(density);
        for (const size of [12, 13, 14, 15, 16, 18, 20]) {
          for (const [width, offset] of [[320, 0], [600, 0.25], [1200, 0.5]] as const) {
            const tree = await render(React.createElement(View, { testID: "layout-root", style: { paddingLeft: offset, paddingTop: offset } },
              React.createElement(View, { testID: "active" }, React.createElement(StatusIcon, { kind: "running", size, height: size + 3, theme: LIGHT })),
              React.createElement(View, { testID: "still" }, React.createElement(StatusIcon, { kind: "running", size, height: size + 3, theme: LIGHT, animated: false })),
              React.createElement(SpinnerRing, { size, color: "#268ae0" }),
            ));
            const root = hostByTestId(tree.root, "layout-root");
            const frames = measureHostTree(root, { width, pixelScale: density });
            const centre = (node: ReactTestInstance) => {
              const frame = frames.get(node)!;
              return [frame.left + frame.width / 2, frame.top + frame.height / 2];
            };
            for (const id of ["active", "still", "spinner-ring"]) {
              const mark = hostByTestId(hostByTestId(root, id), "running-mark");
              const [track, ...layers] = hostChildren(mark);
              for (const layer of layers) {
                const actual = centre(layer);
                const expected = centre(track!);
                expect((actual[0]! - expected[0]!) * density).toBeCloseTo(0, 4);
                expect((actual[1]! - expected[1]!) * density).toBeCloseTo(0, 4);
              }
            }
            await act(async () => tree.unmount());
            renderer = null;
          }
        }
      }
    } finally {
      pixelRatio.mockRestore();
      delete platform.__rnMockOS;
    }
  });

  it("draws a working button's spinner as the running ring without its dot, on the same clock", async () => {
    const tree = await render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(StatusIcon, { key: "running", kind: "running", theme: LIGHT }),
        React.createElement(SpinnerRing, { key: "spinner", size: 13, color: "#d93636", testID: "button-spinner" }),
      ),
    );
    const spinner = hostByTestId(tree.root, "button-spinner");
    expect(flat(spinner.props.style)).toMatchObject({ width: 13, height: 13 });
    // A hollow track and the turning quarter; no centre dot.
    const markContainer = hostByTestId(spinner, "running-mark");
    const [track, arc] = markContainer.children as ReactTestInstance[];
    expect(markContainer.children).toHaveLength(2);
    // The ring spans the box's Lucide live area, as wide as the glyph it stands in for.
    const mark = 13 * ICON_LIVE_AREA;
    expect(flat(track!.props.style)).toMatchObject({ width: mark, borderRadius: mark / 2, borderWidth: (1.5 * mark) / 12, borderColor: "#d93636", opacity: 0.3 });
    expect(flat(track!.props.style).backgroundColor).toBeUndefined();
    expect(flat(arc!.props.style)).toMatchObject({ borderColor: "transparent", borderTopColor: "#d93636", opacity: 0.9 });
    // One loop for the status ring and the spinner, turning both in phase.
    expect(motion.loops).toHaveLength(1);
    expect(statusRingHolders()).toBe(2);
    const rotations = tree.root
      .findAll((node) => (node.type as unknown) === "Animated.View")
      .map((node) => (flat(node.props.style).transform as Array<{ rotate: unknown }>)[0]!.rotate);
    expect(new Set(rotations).size).toBe(1);
    await act(async () => tree.unmount());
    renderer = null;
    expect(statusRingHolders()).toBe(0);
  });
});

describe("TaskCardView rows", () => {
  it.each([true, false])("opens a Linear issue only on a native badge press (compact: %s)", async (compact) => {
    const base = sample("sample-running");
    const card = { ...base, location: { ...base.location, branch: "feature/eng-7-test", pullRequest: null } };
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    const child = cardElement(card, { hostId: "own", compact, fields: fields("minimal"), onSelect, onOpen });
    const view = (enabled: boolean) => React.createElement(LinearProvider, {
      hostId: "own", settings: { enabled, organization: "demo", teamKeys: "ENG" }, children: child,
    });
    opened.openLink.mockClear();
    const tree = await render(view(false));
    expect(pills(tree.root).map(([id]) => id)).not.toContain("pill-linear");
    await act(async () => tree.update(view(true)));
    const pill = hostByTestId(tree.root, "pill-linear");
    expect(texts(pill)).toEqual(["ENG-7"]);
    expect(pill.props.accessibilityRole).toBe("link");
    const hold = { stopPropagation: vi.fn() };
    await act(async () => pill.props.onLongPress(hold));
    expect(hold.stopPropagation).toHaveBeenCalledOnce();
    expect(pill.props.delayLongPress).toBe(450);
    expect(tree.root.findAll((node) => node.props.testID === "task-card-menu")).toHaveLength(0);
    expect(opened.openLink).not.toHaveBeenCalled();
    const stopPropagation = vi.fn();
    await act(async () => pill.props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(opened.openLink).toHaveBeenCalledExactlyOnceWith("https://linear.app/demo/issue/ENG-7");
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("shows a read-only plan without claiming progress", async () => {
    const todo = { source: "plan" as const, completed: 0, total: 2, items: [{ text: "First", completed: false }, { text: "Second", completed: false }] };
    const tree = await render(cardElement(sample("sample-running"), { todo, animated: false }));
    const button = hostByTestId(tree.root, "pill-todo");
    expect(texts(button)).toEqual(["2 项计划"]);
    expect(button.props.accessibilityHint).toContain("来自计划");
    await act(async () => button.props.onPress());
    expect(tree.root.findAll((node) => node.props.testID === "todo-row-in_progress")).toHaveLength(0);
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "todo-row-pending")).toHaveLength(2);
  });

  it("shows todo progress separately from provider subagents", async () => {
    const card = sample("sample-running");
    card.children = [{ id: "provider-child", title: "Design", status: "done", kind: "provider" }];
    const tree = await render(cardElement(card, { todo: { completed: 3, total: 13, items: Array.from({ length: 13 }, (_, i) => ({ text: `Task ${i}`, completed: i < 3 })) } }));
    expect(texts(hostByTestId(tree.root, "pill-todo"))).toEqual(["3/13 项任务"]);
    expect(hostByTestId(tree.root, "pill-subtasks")).toBeDefined();
  });

  it.each([false, true])("connects the next mark across one and two line rows (compact=%s)", async (compact) => {
    const tokens = taskTokens(LIGHT);
    const items = ["A long task that wraps into two lines for the layout check", "Short", "Last"];
    const tree = await render(React.createElement(View, { testID: "todo-layout" }, items.map((text, index) =>
      React.createElement(TodoRow, { key: text, item: { text, completed: false }, last: index === 2, compact, theme: LIGHT, tokens, background: tokens.card.background, animated: false }))));
    const root = hostByTestId(tree.root, "todo-layout");
    const frames = measureHostTree(root, { width: 150, wrapText: true });
    const rails = root.findAll((node) => typeof node.type === "string" && node.props.testID === "todo-rail");
    const marks = root.findAll((node) => typeof node.type === "string" && node.props.testID === "todo-mark-mask");
    const rows = root.findAll((node) => typeof node.type === "string" && node.props.testID === "todo-row-pending");
    expect(frames.get(rows[0]!)!.height).toBeGreaterThan(compact ? 28 : 22);
    for (let index = 0; index < rails.length; index++) {
      const rail = frames.get(rails[index]!)!;
      const nextMark = frames.get(marks[index + 1]!)!;
      expect(rail.top + rail.height).toBeCloseTo(nextMark.top + nextMark.height / 2, 5);
    }
  });

  it.each([false, true])("keeps checklist rail aligned when typography scales (compact=%s)", async (compact) => {
    const tokens = taskTokens(LIGHT);
    const items = ["First scaled row", "Second scaled row"];
    const tree = await render(React.createElement(TasksTypographyScale, {
      factor: 1.5,
      children: React.createElement(View, { testID: "todo-layout-scaled" }, items.map((text, index) =>
        React.createElement(TodoRow, { key: text, item: { text, completed: false }, last: index === 1, compact, theme: LIGHT, tokens, background: tokens.card.background, animated: false }))),
    }));
    const root = hostByTestId(tree.root, "todo-layout-scaled");
    const frames = measureHostTree(root, { width: 150, wrapText: true });
    const rail = frames.get(root.find((node) => typeof node.type === "string" && node.props.testID === "todo-rail"))!;
    const marks = root.findAll((node) => typeof node.type === "string" && node.props.testID === "todo-mark-mask");
    const firstMark = frames.get(marks[0]!)!;
    const nextMark = frames.get(marks[1]!)!;
    expect(rail.top).toBeCloseTo(firstMark.top + firstMark.height / 2, 5);
    expect(rail.top + rail.height).toBeCloseTo(nextMark.top + nextMark.height / 2, 5);
  });

  it("toggles an uncontrolled plan and limits phone hitSlop vertically", async () => {
    const todo = { completed: 0, total: 1, items: [{ text: "Todo", completed: false }] };
    const tree = await render(cardElement(sample("sample-running"), { todo, compact: true, animated: false }));
    const button = () => hostByTestId(tree.root, "pill-todo");
    expect(button().props.hitSlop).toEqual({ top: 10, bottom: 10 });
    await act(async () => button().props.onPress());
    expect(button().props.accessibilityState.expanded).toBe(true);
    expect(hostByTestId(tree.root, "task-card-todo")).toBeDefined();
    await act(async () => button().props.onPress());
    expect(button().props.accessibilityState.expanded).toBe(false);
  });

  it("uses distinct text tones for completed, running and pending", async () => {
    const todo = { completed: 1, total: 3, items: [{ text: "Done", completed: true }, { text: "Running", completed: false, status: "in_progress" }, { text: "Pending", completed: false }] };
    const tree = await render(cardElement(sample("sample-running"), { todo, todoExpanded: true, animated: false }));
    const color = (status: string) => flat(hostByTestId(tree.root, `todo-row-${status}`).find((node) => (node.type as unknown) === "Text").props.style).color;
    const tokens = taskTokens(LIGHT);
    expect(color("completed")).toBe(tokens.foregroundMuted);
    expect(color("in_progress")).toBe(tokens.foreground);
    expect(color("pending")).toBe(mix(tokens.foreground, tokens.foregroundMuted, 0.55));
  });

  it.each([false, true])("scrolls expanded cards only beyond eight checklist items (compact=%s)", async (compact) => {
    const card = sample("sample-running");
    const items = Array.from({ length: 13 }, (_, i) => ({
      id: `todo-${i}`,
      text: i === 0 ? "Completed item" : i === 1 ? "In progress item" : `Pending item ${i}`,
      completed: i === 0,
      status: i === 0 ? "completed" as const : i === 1 ? "in_progress" as const : "pending" as const,
    }));
    const element = (count: number, factor = 1) => React.createElement(TasksTypographyScale, {
      factor,
      children: cardElement(card, {
        todo: { completed: 1, total: count, items: items.slice(0, count) },
        compact,
        todoExpanded: true,
        animated: false,
      }),
    });
    const tree = await render(element(8));
    const scrolls = () => hostByTestId(tree.root, "task-card-todo").findAll((node) => String(node.type) === "ScrollView");
    expect(scrolls()).toHaveLength(0);
    expect(flat(hostByTestId(tree.root, "task-card-todo-panel").props.style).marginRight).toBe(-6);
    const heights = compact ? [[1, 48], [1.5, 68]] as const : [[1, 40], [1.5, 58]] as const;
    for (const [factor, height] of heights) {
      await act(async () => tree.update(element(13, factor)));
      expect(scrolls()).toHaveLength(1);
      const scroll = scrolls()[0]!;
      expect(scroll.props).toMatchObject({ testID: "task-card-todo-scroll", nestedScrollEnabled: true, showsVerticalScrollIndicator: true });
      const rightBleed = compact ? 13 : 11;
      expect(flat(hostByTestId(tree.root, "task-card-todo-panel").props.style).marginRight).toBe(-rightBleed);
      expect(flat(scroll.props.style)).toMatchObject({ maxHeight: 8 * height, marginLeft: -6, marginRight: -rightBleed });
      expect(flat(scroll.props.contentContainerStyle)).toMatchObject({ paddingLeft: 6, paddingRight: rightBleed });
      const rows = scroll.findAllByType(TodoRow);
      expect(rows.map((row) => row.props.item.id)).toEqual(items.map((item) => item.id));
      for (const row of rows) expect(flat(row.find((node) => typeof node.type === "string" && String(node.props.testID).startsWith("todo-row-")).props.style).minHeight).toBe(Math.round((compact ? 28 : 22) * Math.max(1, factor)));
    }
    await act(async () => tree.update(element(8)));
    expect(scrolls()).toHaveLength(0);
    expect(flat(hostByTestId(tree.root, "task-card-todo-panel").props.style).marginRight).toBe(-6);
    expect(tree.root.findAllByType(TodoRow)).toHaveLength(8);
    expect(tree.root.findAll((node) => typeof node.type === "string" && (node.props.testID === "task-card-todo-fade-top" || node.props.testID === "task-card-todo-fade-bottom"))).toHaveLength(0);
  });

  it.each([false, true])("keeps uniform vertical rhythm after single-line rows in scrolling checklists beyond eight items (compact=%s)", async (compact) => {
    const card = sample("sample-running");
    const twoLine = "统一首屏加载骨架屏并重写 ProjectsPageSkeleton 对齐 2x2 总览页面布局";
    const oneLine = "精简正文长句口径";
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: `todo-${i}`,
      text: i === 5 ? oneLine : twoLine,
      completed: false,
      status: "pending" as const,
    }));
    const tree = await render(cardElement(card, {
      todo: { completed: 0, total: items.length, items },
      compact,
      todoExpanded: true,
      animated: false,
    }));
    const scroll = hostByTestId(tree.root, "task-card-todo-scroll");
    const frames = measureHostTree(scroll, { width: 340, wrapText: true, wordWrap: true });
    const rows = scroll.findAll((node) => typeof node.type === "string" && node.props.testID === "todo-row-pending");
    const rowTexts = rows.map((row) => row.find((node) => String(node.type) === "Text"));
    const fontSize = compact ? 13 : 12;
    const lineHeight = compact ? 20 : 18;
    const glyphBottom = (index: number) => {
      const tf = frames.get(rowTexts[index]!)!;
      const lines = Math.min(2, wrapLines(items[index]!.text, fontSize, tf.width).length);
      return tf.top + lines * lineHeight;
    };
    const twoLineGap = frames.get(rowTexts[4]!)!.top - glyphBottom(3);
    const oneLineGap = frames.get(rowTexts[6]!)!.top - glyphBottom(5);
    expect(oneLineGap).toBeCloseTo(twoLineGap, 5);
    expect(frames.get(rows[5]!)!.height).toBeLessThan(frames.get(rows[4]!)!.height);
  });

  it.each([false, true])("shows top and bottom edge fades only on obscured edges for checklists beyond eight items without arrows or hover tips (compact=%s)", async (compact) => {
    const card = sample("sample-running");
    const items = Array.from({ length: 13 }, (_, i) => ({
      id: `todo-${i}`,
      text: `Item ${i + 1}`,
      completed: i === 0,
      status: i === 0 ? "completed" as const : "pending" as const,
    }));
    const rowH = compact ? 48 : 40;
    const viewportH = 8 * rowH;
    const contentH = 13 * rowH;
    const commits = vi.fn();
    const tree = await render(React.createElement(React.Profiler, { id: "todo", onRender: commits }, cardElement(card, {
      todo: { completed: 1, total: items.length, items },
      compact,
      todoExpanded: true,
      animated: false,
    })));
    const topFade = () => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-todo-fade-top");
    const bottomFade = () => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-todo-fade-bottom");
    const scroll = () => hostByTestId(tree.root, "task-card-todo-scroll");

    // No scroll arrows or hover hints.
    expect(tree.root.findAll((node) => typeof node.type === "string" && (node.props.testID === "task-card-todo-scroll-up" || node.props.testID === "task-card-todo-scroll-down"))).toHaveLength(0);
    expect(hostByTestId(tree.root, "task-card-todo").findAll((node) => (node.type as unknown) === "Icon" && (node.props.name === "ChevronsUp" || node.props.name === "ChevronsDown"))).toHaveLength(0);

    // At top: only bottom fade overlays the obscured bottom edge as one continuous gradient.
    expect(topFade()).toHaveLength(0);
    expect(bottomFade()).toHaveLength(1);
    expect(bottomFade()[0]!.props.pointerEvents).toBe("none");
    expect(bottomFade()[0]!.children).toHaveLength(0);
    const bottomStyle = flat(bottomFade()[0]!.props.style);
    expect(bottomStyle).toMatchObject({ position: "absolute", bottom: 0 });
    expect(bottomStyle.experimental_backgroundImage ?? bottomStyle.backgroundImage).toMatch(/^linear-gradient\(to bottom, rgba\(/);

    // Mid-scroll: both top and bottom fades appear.
    await act(async () => scroll().props.onScroll({
      nativeEvent: {
        contentOffset: { y: 3 * rowH },
        layoutMeasurement: { height: viewportH },
        contentSize: { height: contentH },
      },
    }));
    expect(topFade()).toHaveLength(1);
    expect(bottomFade()).toHaveLength(1);
    expect(topFade()[0]!.props.pointerEvents).toBe("none");
    expect(flat(topFade()[0]!.props.style)).toMatchObject({ position: "absolute", top: 0 });

    commits.mockClear();
    for (const y of [2 * rowH, rowH, 3 * rowH]) {
      await act(async () => scroll().props.onScroll({ nativeEvent: { contentOffset: { y } } }));
    }
    expect(commits).not.toHaveBeenCalled();

    // At bottom: only top fade remains.
    await act(async () => scroll().props.onScroll({
      nativeEvent: {
        contentOffset: { y: contentH - viewportH },
        layoutMeasurement: { height: viewportH },
        contentSize: { height: contentH },
      },
    }));
    expect(topFade()).toHaveLength(1);
    expect(bottomFade()).toHaveLength(0);
  });

  it.each([
    { name: "light", theme: LIGHT },
    { name: "dark", theme: DARK },
  ])("separates expanded checklist and subtasks with 0.5 pt rules in the $name theme", async ({ name, theme }) => {
    const card = sample("sample-running");
    card.children = [{ id: "provider-child", title: "Design", status: "done", kind: "provider" }];
    const todo = { completed: 1, total: 1, items: [{ text: "Finished", completed: true }] };
    const tree = await render(cardElement(card, { theme, todo, todoExpanded: true, subtasksExpanded: true, animated: false }));
    const background = flat(hostByTestId(tree.root, `task-card-${card.id}`).props.style).backgroundColor as string;
    const expectedColor = buildTaskTokens(theme.colors).card.buttonBorder;
    for (const id of ["task-card-todo", "task-card-subtasks"]) {
      const rule = flat(hostByTestId(tree.root, id).props.style);
      expect(rule.borderTopWidth).toBe(0.5);
      expect(rule.borderTopColor).toBe(expectedColor);
      if (name === "dark") {
        expect(contrastRatio(rule.borderTopColor as string, background)).toBeGreaterThanOrEqual(1.5);
      }
    }
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    try {
      await act(async () => tree.update(cardElement(card, { theme, todo, todoExpanded: true, subtasksExpanded: true, animated: false })));
      for (const id of ["task-card-todo", "task-card-subtasks"]) {
        const rule = flat(hostByTestId(tree.root, id).props.style);
        expect(rule).toMatchObject({ borderWidth: 0, boxShadow: `inset 0 0.5px 0 0 ${expectedColor}` });
      }
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });

  it("reports a remote task's expansion under its host and id, not the bare id another host's task shares", async () => {
    const card = { ...sample("sample-running"), host: { id: "studio", label: "Studio", local: false, online: true } };
    card.children = [{ id: "provider-child", title: "Design", status: "done", kind: "provider" }];
    const todo = { completed: 1, total: 3, items: [{ text: "Finished", completed: true }, { text: "Working", completed: false }, { text: "Waiting", completed: false }] };
    const todoChange = vi.fn();
    const subtasksChange = vi.fn();
    const tree = await render(cardElement(card, { todo, todoExpanded: false, subtasksExpanded: false, onTodoExpandedChange: todoChange, onSubtasksExpandedChange: subtasksChange, animated: false }));
    await act(async () => hostByTestId(tree.root, "pill-todo").props.onPress());
    await act(async () => hostByTestId(tree.root, "pill-subtasks").props.onPress());
    expect(todoChange).toHaveBeenCalledWith(taskKey(card), true);
    expect(subtasksChange).toHaveBeenCalledWith(taskKey(card), true);
    expect(taskKey(card)).not.toBe(card.id);
  });

  it("keeps checklist and subtask capsules mutually exclusive on uncontrolled and controlled cards", async () => {
    const card = sample("sample-running");
    card.children = [{ id: "provider-child", title: "Design", status: "done", kind: "provider" }];
    const todo = { completed: 1, total: 3, items: [
      { text: "Finished", completed: true },
      { text: "Working", completed: false, status: "in_progress" },
      { text: "Waiting", completed: false },
    ] };
    // Uncontrolled card (e.g. standalone previews) collapses the other panel when opening either capsule.
    const localTree = await render(cardElement(card, { todo, animated: false }));
    await act(async () => hostByTestId(localTree.root, "pill-todo").props.onPress());
    expect(hostByTestId(localTree.root, "pill-todo").props.accessibilityState).toEqual({ expanded: true });
    expect(hostByTestId(localTree.root, "pill-subtasks").props.accessibilityState).toEqual({ expanded: false });
    expect(localTree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-todo")).toHaveLength(1);
    expect(localTree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtasks")).toHaveLength(0);
    await act(async () => hostByTestId(localTree.root, "pill-subtasks").props.onPress());
    expect(hostByTestId(localTree.root, "pill-todo").props.accessibilityState).toEqual({ expanded: false });
    expect(hostByTestId(localTree.root, "pill-subtasks").props.accessibilityState).toEqual({ expanded: true });
    expect(localTree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-todo")).toHaveLength(0);
    expect(localTree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtasks")).toHaveLength(1);
    await act(async () => hostByTestId(localTree.root, "pill-todo").props.onPress());
    expect(hostByTestId(localTree.root, "pill-todo").props.accessibilityState).toEqual({ expanded: true });
    expect(hostByTestId(localTree.root, "pill-subtasks").props.accessibilityState).toEqual({ expanded: false });
    await act(async () => localTree.unmount());

    // Controlled card notifies both handlers to collapse the other panel when opening a capsule.
    const todoChange = vi.fn();
    const subtasksChange = vi.fn();
    const open = vi.fn();
    const props = { todo, todoExpanded: false, subtasksExpanded: true, onTodoExpandedChange: todoChange, onSubtasksExpandedChange: subtasksChange, onOpen: open, animated: false };
    const tree = await render(cardElement(card, props));
    const capsule = hostByTestId(tree.root, "pill-todo");
    expect(capsule.props.accessibilityState).toEqual({ expanded: false });
    expect(capsule.props.accessibilityHint).toBe("1/3 项任务 · 点按展开清单");
    await act(async () => capsule.props.onPress());
    expect(todoChange).toHaveBeenCalledWith(card.id, true);
    expect(subtasksChange).toHaveBeenCalledWith(card.id, false);
    expect(open).not.toHaveBeenCalled();
    await act(async () => tree.update(cardElement(card, { ...props, todoExpanded: true, subtasksExpanded: false })));
    expect(hostByTestId(tree.root, "pill-todo").props.accessibilityState).toEqual({ expanded: true });
    expect(hostByTestId(tree.root, "pill-todo").props.accessibilityHint).toBe("1/3 项任务 · 点按收起");
    expect(hostByTestId(tree.root, "pill-subtasks").props.accessibilityState).toEqual({ expanded: false });
    for (const [status, label] of [["completed", "Finished"], ["in_progress", "Working"], ["pending", "Waiting"]]) {
      const row = hostByTestId(tree.root, `todo-row-${status}`);
      expect(texts(row)).toContain(label);
      expect(row.find((node) => (node.type as unknown) === "Text").props.numberOfLines).toBe(2);
    }
    expect(hostByTestId(tree.root, "todo-pending-mark")).toBeDefined();
    todoChange.mockClear();
    subtasksChange.mockClear();
    await act(async () => hostByTestId(tree.root, "pill-subtasks").props.onPress());
    expect(subtasksChange).toHaveBeenCalledWith(card.id, true);
    expect(todoChange).toHaveBeenCalledWith(card.id, false);
    await act(async () => tree.update(cardElement(card, { ...props, todo: null, todoExpanded: true, subtasksExpanded: false })));
    expect(tree.root.findAll((node) => node.props.testID === "pill-todo")).toHaveLength(0);
    expect(tree.root.findAll((node) => node.props.testID === "task-card-todo-panel")).toHaveLength(0);
  });

  it.each([LIGHT, DARK])("draws the branch on a faint blue fill with a blue icon and a monospace name in either theme", async (theme) => {
    const tree = await render(cardElement(sample("sample-running"), { theme, fields: fields("full") }));
    const tokens = buildTaskTokens(theme.colors);
    const branch = hostByTestId(tree.root, "pill-branch");
    expect(flat(branch.props.style).backgroundColor).toBe(mix(tokens.card.background, tokens.branch, tokens.isDark ? 0.14 : 0.08));
    expect(icons(branch)).toEqual(["GitBranch"]);
    expect(branch.find((node) => (node.type as unknown) === "Icon").props.color).toBe(tokens.branch);
    const name = branch.findAll((node) => (node.type as unknown) === "Text")[0]!;
    expect(flat(name.props.style).color).toBe(tokens.foreground);
    expect(flat(name.props.style).fontFamily).toMatch(/mono|Menlo/i);
  });

  it.each([
    ["zh", new Date(2026, 9, 22, 12), new Date(2026, 9, 22, 10), "8m · 2 小时前"],
    ["en", new Date(2026, 9, 22, 12), new Date(2026, 9, 22, 10), "~8m · 2h ago"],
    ["zh", new Date(2026, 9, 22, 0, 5), new Date(2026, 9, 21, 23, 59, 10), "8m · 10-21 23:59:10"],
    ["en", new Date(2026, 9, 22, 12), new Date(2026, 9, 13, 23, 9, 10), "~8m · 10-13 23:09:10"],
    ["zh", new Date(2026, 9, 22, 12), new Date(2026, 9, 21, 12), "8m · 10-21 12:00:00"],
    ["zh", new Date(2026, 0, 1), new Date(2025, 11, 31, 23, 59, 59), "8m · 2025-12-31 23:59:59"],
  ] as const)("renders the %s footer at %s for a turn ended at %s", async (language, now, ended, expected) => {
    const card = sample("sample-done");
    card.timing = { ...card.timing, updatedAt: now.toISOString(), lastTurnMs: 8 * 60_000, lastTurnEndedAt: ended.toISOString() };
    const tree = await render(cardElement(card, { now: now.getTime(), language }));
    expect(texts(hostByTestId(tree.root, "task-card-timer"))).toEqual([expected]);
  });

  it("switches from relative time to a full timestamp when the board clock crosses midnight", async () => {
    let time = new Date(2026, 9, 21, 23, 59, 59).getTime();
    const clock = createTaskClock(() => time);
    const card = sample("sample-done");
    // No turn on record: timed from the latest prompt.
    card.timing = { ...card.timing, lastUserMessageAt: new Date(2026, 9, 21, 23, 58, 10).toISOString(), lastTurnMs: null, lastTurnEndedAt: null };
    const tree = await render(cardElement(card, { now: undefined, clock }));
    expect(texts(hostByTestId(tree.root, "task-card-timer"))).toEqual(["1 分钟前"]);
    time += 1000;
    act(() => clock.tick());
    expect(texts(hostByTestId(tree.root, "task-card-timer"))).toEqual(["10-21 23:58:10"]);
  });

  it("lays the card out as Linear does: meta, title, pills, footer, then the lane blocks", async () => {
    const tree = await render(cardElement(sample("sample-running")));
    expect(rows(tree.root, "sample-running")).toEqual([
      "task-card-meta",
      "task-card-title-row",
      "task-card-pills",
      "task-card-footer",
      "task-card-control-row",
      "task-card-subtasks-panel",
    ]);
    expect(flat(hostByTestId(tree.root, "task-card-subtasks-panel").props.style).height).toBe(0);
    // The project's letter avatar (`projectIcon` is on at standard), then project › workspace.
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual(["B", "better-paseo › tasks-board"]);
    const title = hostByTestId(tree.root, "task-card-title");
    expect(title.props.numberOfLines).toBe(2);
    expect(title.props.ellipsizeMode).toBe("tail");
    // Native (a tablet's desk lanes): the small step; the web draws it at base (see tasks-board-render).
    expect(flat(title.props.style)).toMatchObject({ fontSize: 12, fontWeight: "500" });
    expect(pills(tree.root)).toEqual([
      ["pill-model", "GPT-5.5 Codex"],
      ["pill-branch", "feat/tasks-board"],
      ["pill-label-frontend", "frontend"],
      ["pill-label-p1", "p1"],
      ["pill-labels-more", "+1"],
      ["pill-subtasks", "2"],
    ]);
    // Model and thinking share one pill, each with its icon, joined by a middle dot.
    const agent = hostByTestId(tree.root, "pill-model");
    expect(texts(agent)).toEqual(["GPT-5.5 Codex", "·", "Medium"]);
    expect(icons(agent)).toEqual(["Brain"]);
    expect(flat(hostByTestId(agent, "agent-pill-dot").props.style).marginHorizontal).toBe(-3);
    expect(agent.props.accessibilityLabel).toBe("Codex GPT-5.5 Codex Medium");
    // The turn's start behind a clock, then how long it has run behind an hourglass, as the turn footer draws them.
    const footer = hostByTestId(tree.root, "task-card-footer");
    // Native shows Open all the time, on its own row under the footer.
    expect(texts(footer)).toEqual([RUNNING_START, "12m 30s"]);
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["打开"]);
    expect(icons(hostByTestId(footer, "task-card-started"))).toEqual(["Clock"]);
    expect(icons(hostByTestId(footer, "task-card-timer"))).toEqual(["Hourglass"]);
    expect(texts(tree.root).some((text) => text.includes("未提交"))).toBe(false);
  });

  it("draws a card waiting on its subtasks with their start and length, as a running turn's", async () => {
    const running = sample("sample-running");
    const child: TaskChild = { id: "child", title: "child", status: "running", lane: "running", timing: running.timing };
    const card: TaskCard = { ...sample("sample-done"), lane: "running", status: "running", waitingOnSubtasks: true, children: [child] };
    const tree = await render(cardElement(card));
    const footer = hostByTestId(tree.root, "task-card-footer");
    expect(texts(footer)).toEqual([RUNNING_START, "12m 30s"]);
    expect(icons(hostByTestId(footer, "task-card-started"))).toEqual(["Clock"]);
    expect(icons(hostByTestId(footer, "task-card-timer"))).toEqual(["Hourglass"]);
  });

  it("draws pills fully rounded and outlined, with a solid tag in the label colour", async () => {
    const tree = await render(cardElement(sample("sample-running"), { fields: fields("standard", { labelLimit: "all" }) }));
    for (const [id] of pills(tree.root)) {
      // borderWidth is StyleSheet.hairlineWidth, which rn-mock reports as 1; the agent pills have none.
      const agent = id === "pill-model" || id === "pill-branch";
      expect(flat(hostByTestId(tree.root, id).props.style)).toMatchObject({ height: 20, borderRadius: 10, borderWidth: agent ? 0 : 1 });
    }
    // A label pill has no fill, only the neutral hairline: its colour is only in the solid tag before the name.
    const tokens = buildTaskTokens(LIGHT.colors);
    const pillColors = (id: string) => {
      const style = flat(hostByTestId(tree.root, id).props.style);
      return { background: style.backgroundColor, border: style.borderColor };
    };
    expect(pillColors("pill-label-frontend")).toEqual({ background: "transparent", border: tokens.card.pillBorder });
    expect(pillColors("pill-label-board")).toEqual({ background: "transparent", border: tokens.card.pillBorder });
    // The branch: a faint fixed blue, borderless; folder, path and PR stay neutral.
    expect(pillColors("pill-branch").background).toBe(mix("#ffffff", tokens.branch, 0.08));
    // Codex's mark is monochrome, like the ChatGPT app's, so its agent pill is the neutral one; the subtasks pill its dominant status (2 running).
    expect(pillColors("pill-model").background).toBe(mix("#ffffff", LIGHT.colors.foreground, 0.06));
    expect(pillColors("pill-subtasks").background).toBe(mix("#ffffff", tokens.status.running, 0.1));
    const tag = (name: string) => hostByTestId(tree.root, `pill-label-${name}`).findByType(TagMark).props;
    // The hole shows the card through the clear pill.
    expect(tag("frontend")).toMatchObject({ color: "#8b5cf6", hole: flat(hostByTestId(tree.root, "task-card-sample-running").props.style).backgroundColor });
    expect(tag("p1").color).toBe("#ef4444");
    // No colour: a neutral grey tag.
    expect(tag("board").color).toBe("#6b6b75");
  });

  it("keeps the title row, the agent pill and the footer at minimal", async () => {
    const tree = await render(cardElement(sample("sample-running"), { fields: fields("minimal") }));
    expect(rows(tree.root, "sample-running")).toEqual(["task-card-title-row", "task-card-pills", "task-card-footer", "task-card-control-row"]);
    // Minimal: the model and thinking switches are on, the provider's mark is off.
    expect(pills(tree.root)).toEqual([
      ["pill-model", "GPT-5.5 Codex"],
    ]);
    expect(texts(tree.root)).toEqual(["Port the status ring to React Native", "GPT-5.5 Codex", "·", "Medium", RUNNING_START, "12m 30s", "打开"]);
    expect(hostByTestId(tree.root, "pill-model").findAll((node) => (node.type as unknown) === "Image")).toHaveLength(0);
    // No jump arrow on the title row: Open sits on the row under the footer.
    expect(icons(hostByTestId(tree.root, "task-card-title-row"))).not.toContain("ArrowUpRight");
  });

  it("collapses the pill row and the footer when their fields are off", async () => {
    const off = fields("minimal", { model: false, thinking: false, timer: false });
    const tree = await render(cardElement(sample("sample-running"), { fields: off, onOpen: undefined }));
    expect(rows(tree.root, "sample-running")).toEqual(["task-card-title-row"]);
    expect(texts(tree.root)).toEqual(["Port the status ring to React Native"]);
    // Open alone takes the buttons' row, without an empty footer above it.
    await act(async () => tree.update(cardElement(sample("sample-running"), { fields: off })));
    expect(rows(tree.root, "sample-running")).toEqual(["task-card-title-row", "task-card-control-row"]);
  });

  it("names the provider in the model pill when the model is off, and drops the thinking level", async () => {
    const tree = await render(cardElement(sample("sample-done"), { fields: fields("standard", { model: false, thinking: false }) }));
    expect(pills(tree.root)[0]).toEqual(["pill-model", "Claude"]);
    expect(texts(hostByTestId(tree.root, "pill-model"))).toEqual(["Claude"]);
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "agent-pill-dot")).toHaveLength(0);
  });

  it("keeps the thinking level in a pill of its own when the model pill is off", async () => {
    const tree = await render(cardElement(sample("sample-running"), { fields: fields("standard", { provider: false, model: false }) }));
    expect(pills(tree.root).slice(0, 2)).toEqual([
      ["pill-thinking", "Medium"],
      ["pill-branch", "feat/tasks-board"],
    ]);
    expect(icons(hostByTestId(tree.root, "pill-thinking"))).toEqual(["Brain"]);
  });

  it("adds git status, the full path and the PR at full", async () => {
    const tree = await render(cardElement(sample("sample-running"), { fields: fields("full") }));
    const ids = pills(tree.root).map(([id]) => id);
    expect(ids).toEqual(expect.arrayContaining(["pill-branch", "pill-path", "pill-pr"]));
    // Uncommitted changes are a warning dot alone, no word beside it.
    const branch = hostByTestId(tree.root, "pill-branch");
    expect(texts(branch)).toEqual(["feat/tasks-board", "↑3 ↓0"]);
    const dots = branch.findAll((node) => typeof node.type === "string" && flat(node.props.style).width === 6);
    expect(dots.map((node) => flat(node.props.style).backgroundColor)).toEqual([taskTokens(LIGHT).warning]);
    expect(texts(hostByTestId(tree.root, "pill-path"))).toEqual(["~/code/better-paseo/.worktrees/tasks-board"]);
    expect(texts(hostByTestId(tree.root, "pill-pr"))).toEqual(["#42"]);
    expect(ids).not.toContain("pill-labels-more");
    expect(hostByTestId(tree.root, "task-card-meta").findAll((node) => (node.type as unknown) === "View" && flat(node.props.style).width === 12)).toHaveLength(1);
  });

  it.each([LIGHT, DARK])("colours git ahead green and behind orange, keeping zero muted in either theme", async (theme) => {
    const tokens = taskTokens(theme);
    const base = sample("sample-running");
    for (const [ahead, behind] of [[3, 2], [0, 2], [3, 0], [0, 0], [null, 2], [3, null], [null, null]] as const) {
      const card = { ...base, location: { ...base.location, git: { dirty: true, ahead, behind } } };
      const tree = await render(cardElement(card, { theme, fields: fields("full") }));
      const branch = hostByTestId(tree.root, "pill-branch");
      const status = branch.findAll((node) => (node.type as unknown) === "Text" && !hasTextAncestor(node))[1];
      if (ahead === null && behind === null) {
        expect(status).toBeUndefined();
        expect(texts(branch)).toEqual(["feat/tasks-board"]);
        await act(async () => tree.unmount());
        renderer = null;
        continue;
      }
      expect(flat(status!.props.style).color).toBe(tokens.foregroundMuted);
      const counts = status!.findAll((node) => (node.type as unknown) === "Text" && hasTextAncestor(node));
      expect(counts.map((node) => [node.props.children, flat(node.props.style).color])).toEqual([
        ...(ahead !== null ? [[`↑${ahead}`, ahead > 0 ? tokens.success : tokens.foregroundMuted]] : []),
        ...(behind !== null ? [[`↓${behind}`, behind > 0 ? tokens.warning : tokens.foregroundMuted]] : []),
      ]);
      expect(texts(branch)).toEqual(["feat/tasks-board", [ahead !== null ? `↑${ahead}` : null, behind !== null ? `↓${behind}` : null].filter(Boolean).join(" ")]);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("folds labels past the limit into +N", async () => {
    for (const [limit, expected] of [["1", "+2"], ["2", "+1"], ["3", null], ["all", null]] as const) {
      const tree = await render(cardElement(sample("sample-done"), { fields: fields("standard", { labelLimit: limit }) }));
      const plus = texts(tree.root).filter((text) => text.startsWith("+"));
      expect(plus).toEqual(expected ? [expected] : []);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it.each([false, true])("anchors tablet long-press menus and keeps phone menus in the host modal (compact=%s)", async (compact) => {
    const tree = await render(cardElement(sample("sample-running"), { compact }));
    await act(async () => hostByTestId(tree.root, "task-card-sample-running").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    expect(tree.root.findByType(CardContextMenu).props.point).toEqual(compact ? null : { x: 140, y: 280 });
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-menu-popover")).toHaveLength(compact ? 0 : 1);
    const close = compact ? tree.root.find((node) => (node.type as unknown) === "Modal").props.onOpenChange
      : hostByTestId(tree.root, "task-card-menu-backdrop").props.onPress;
    await act(async () => close(false));
    expect(tree.root.findAllByType(CardContextMenu)).toHaveLength(0);
  });

  it("closes an open card menu once the card shows another host's task under the same id", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const remote = { ...sample("sample-running"), host: studio };
    const tree = await render(cardElement(remote));
    await act(async () => hostByTestId(tree.root, "task-card-sample-running").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    expect(tree.root.findAllByType(CardContextMenu)).toHaveLength(1);
    // The same component instance now draws this host's task under that id: the menu was not opened for it.
    await act(async () => tree.update(cardElement({ ...sample("sample-running"), host: { id: "own", label: "This Mac", local: true, online: true } })));
    expect(tree.root.findAllByType(CardContextMenu)).toHaveLength(0);
    // A newer snapshot of the same task keeps it open.
    await act(async () => tree.update(cardElement(remote)));
    await act(async () => hostByTestId(tree.root, "task-card-sample-running").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    await act(async () => tree.update(cardElement({ ...remote, title: "Renamed" })));
    expect(tree.root.findAllByType(CardContextMenu)).toHaveLength(1);
  });

  it("copies the model, branch, folder and path a pill shows, with the host's toast", async () => {
    clipboard.copyText.mockClear();
    clipboard.show.mockClear();
    const selected = vi.fn();
    const details = vi.fn();
    const tree = await render(cardElement(sample("sample-running"), { fields: fields("full"), onSelect: selected, onDetails: details }));
    for (const [testID, text, toast] of [
      ["pill-model", "GPT-5.5 Codex", "Copied model name"],
      ["pill-branch", "feat/tasks-board", "Copied branch name"],
      ["pill-label-frontend", "frontend", "Copied label name"],
      ["pill-path", "/Users/dev/code/better-paseo/.worktrees/tasks-board", "Copied path"],
    ] as const) {
      const pill = hostByTestId(tree.root, testID);
      expect(pill.props.accessibilityRole).toBe("button");
      await act(async () => pill.props.onPress());
      expect(clipboard.copyText).toHaveBeenLastCalledWith(text);
      expect(clipboard.show).toHaveBeenLastCalledWith(toast);
    }
    // The press stays on the pill; long press opens the card's action menu.
    expect(selected).not.toHaveBeenCalled();
    await act(async () => hostByTestId(tree.root, "pill-branch").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    expect(tree.root.findByType(CardContextMenu).props.point).toEqual({ x: 140, y: 280 });
    expect(details).not.toHaveBeenCalled();
    expect(hostByTestId(tree.root, "task-card-menu")).toBeDefined();

    const done = await render(cardElement(sample("sample-done")));
    await act(async () => hostByTestId(done.root, "pill-folder").props.onPress());
    expect(clipboard.copyText).toHaveBeenLastCalledWith("scratch");
    expect(clipboard.show).toHaveBeenLastCalledWith("Copied folder name");
    const label = hostByTestId(done.root, "pill-label-frontend");
    await act(async () => label.props.onHoverIn());
    expect(flat(hostByTestId(done.root, "pill-label-frontend").props.style).backgroundColor).toBe("transparent");
  });

  it("draws the folder as a pill when there is no branch", async () => {
    const tree = await render(cardElement(sample("sample-done")));
    expect(texts(hostByTestId(tree.root, "pill-folder"))).toEqual(["scratch"]);
    expect(icons(tree.root)).not.toContain("GitBranch");
    expect(cardLayout(sample("sample-failed"), fields("standard"), false).branch).toBe(true);
  });

  it("appends the parent link to the meta row and reveals the parent", async () => {
    const onReveal = vi.fn();
    const tree = await render(cardElement(sample("sample-child-1"), { onReveal }));
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual([
      "B",
      "better-paseo › tasks-board",
      " › ",
      "Port the status ring to React Native",
    ]);
    expect(icons(hostByTestId(tree.root, "task-card-meta-parent"))).toEqual(["CornerLeftUp"]);
    // Only the parent link gives way: "project > workspace" keeps its text while it fits.
    const shrink = (id: string) => flat(hostByTestId(tree.root, id).props.style).flexShrink as number;
    expect(shrink("task-card-meta-parent")).toBeGreaterThanOrEqual(1000 * shrink("task-card-meta-location"));
    const separator = hostByTestId(tree.root, "task-card-meta").find(
      (node) => (node.type as unknown) === "Text" && texts(node)[0] === " › ",
    );
    expect(flat(separator.props.style).flexShrink).toBe(0);
    // Non-breaking spaces around the separator: a web text box drops a leading space.
    expect(String(separator.props.children)).toBe("\u00a0\u203a\u00a0");
    byLabel(tree.root, "定位到父任务").props.onPress();
    expect(onReveal).toHaveBeenCalledWith("sample-running");
    // The card's long-press menu shows the parent's card too.
    onReveal.mockClear();
    await act(async () => hostByTestId(tree.root, "task-card-sample-child-1").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    const reveal = hostByTestId(tree.root, "task-card-menu").find(
      (node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === "显示父任务卡片",
    );
    await act(async () => reveal.props.onPress());
    expect(onReveal).toHaveBeenCalledWith("sample-running");

    const orphan = { ...sample("sample-child-1"), parent: { id: "gone", title: null, missing: true, archived: true } };
    await act(async () => tree.update(cardElement(orphan, { onReveal, fields: fields("minimal") })));
    // Its title unknown: the generic name, and the Archived tag beside it.
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual(["父任务", "已归档"]);
    expect(icons(hostByTestId(tree.root, "task-card-meta-archived"))).toEqual(["Archive"]);
    const named = { ...orphan, parent: { ...orphan.parent, title: "多设备连接" } };
    await act(async () => tree.update(cardElement(named, { onReveal, fields: fields("minimal") })));
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual(["多设备连接", "已归档"]);
    // A parent whose workspace is archived says so instead.
    const parked = { ...orphan, parent: { id: "parked", title: "整理推送链路", missing: true, archived: false, archivedAs: "workspace" as const } };
    await act(async () => tree.update(cardElement(parked, { onReveal, fields: fields("minimal") })));
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual(["整理推送链路", "工作区已归档"]);
    // On the board in the archived lane: still tagged, the link still reveals it.
    const inLane = { ...orphan, parent: { id: "lane", title: "多设备连接", missing: false, archived: false, archivedAs: "agent" as const } };
    await act(async () => tree.update(cardElement(inLane, { onReveal, fields: fields("minimal") })));
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual(["多设备连接", "已归档"]);
    // Off the board but not archived (an old done task): its title, never "archived".
    const old = { ...orphan, parent: { id: "old", title: "多设备连接", missing: true, archived: false } };
    await act(async () => tree.update(cardElement(old, { onReveal, fields: fields("minimal") })));
    expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual(["多设备连接"]);
    // Historical links keep the unlink icon across parent states.
    const subtaskMarks = () => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtask-mark");
    const inferred = (parent: Partial<NonNullable<TaskCard["parent"]>>) => ({ ...orphan, parent: { id: "former", title: "多设备连接", missing: true, archived: true, ...parent, detached: true as const } });
    const cases = [
      { parent: { archivedAs: "agent" as const }, zh: "多设备连接", en: "多设备连接" },
      { parent: { archived: false, archivedAs: "workspace" as const }, zh: "多设备连接", en: "多设备连接" },
      // Restored: on the board, not archived.
      { parent: { missing: false, archived: false }, zh: "多设备连接", en: "多设备连接" },
      // Unreadable: no title, archive unknown.
      { parent: { title: null, archived: null }, zh: "父任务", en: "Parent task" },
    ];
    for (const { parent, zh, en } of cases) {
      await act(async () => tree.update(cardElement(inferred(parent), { onReveal, fields: fields("minimal") })));
      expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual([zh]);
      const history = hostByTestId(tree.root, "task-card-meta-history");
      expect(icons(history)).toEqual(["Unlink"]);
      expect(history.props.accessibilityLabel).toContain("历史关联根据归档时间推测，可能有误");
      expect(subtaskMarks()).toHaveLength(0);
      await act(async () => tree.update(cardElement(inferred(parent), { onReveal, fields: fields("minimal"), language: "en" })));
      expect(texts(hostByTestId(tree.root, "task-card-meta"))).toEqual([en]);
      expect(hostByTestId(tree.root, "task-card-meta-history").props.accessibilityLabel).toContain("The former relationship is inferred");
    }
    await act(async () => hostByTestId(tree.root, "task-card-meta-parent").props.onPress());
    expect(onReveal).toHaveBeenLastCalledWith("former");

    const platform = globalThis as { __rnMockOS?: string };
    const saved = platform.__rnMockOS;
    platform.__rnMockOS = "web";
    try {
      const web = await render(cardElement(inferred({ archivedAs: "agent" }), { onReveal, fields: fields("minimal") }));
      expect(hostByTestId(web.root, "task-card-meta-history").props.dataSet?.bctip).toContain("历史关联根据归档时间推测，可能有误");
      expect(hostByTestId(web.root, "task-card-meta-history").props.dataSet?.bctip).toContain("父任务：已归档");
      await act(async () => web.update(cardElement(inferred({ archived: false, archivedAs: "workspace" }), { onReveal, fields: fields("minimal") })));
      expect(hostByTestId(web.root, "task-card-meta-history").props.dataSet?.bctip).toContain("父任务：工作区已归档");
      await act(async () => web.update(cardElement(inferred({ missing: false, archived: false }), { onReveal, fields: fields("minimal") })));
      expect(hostByTestId(web.root, "task-card-meta-history").props.dataSet?.bctip).toContain("父任务当前未归档");
      await act(async () => web.update(cardElement(inferred({ archived: null }), { onReveal, fields: fields("minimal"), language: "en" })));
      expect(hostByTestId(web.root, "task-card-meta-history").props.dataSet?.bctip).toContain("Parent archive status unknown");
      await act(async () => web.update(cardElement(orphan, { onReveal, fields: fields("minimal"), language: "en" })));
      expect(hostByTestId(web.root, "task-card-meta-parent-tag-tip").props.dataSet?.bctip).toBe("Parent: Archived");
    } finally {
      if (saved === undefined) delete platform.__rnMockOS;
      else platform.__rnMockOS = saved;
    }
  });

  it.each([false, true])("keeps the historical link on the card corner diagonal with a context ring (compact: %s)", async (compact) => {
    const parent = sample("sample-child-1").parent!;
    const card = { ...sample("sample-running"), parent, context: { usedTokens: 90, maxTokens: 100 } };
    // On a phone the agent pill always shows, so the ring is on the meta row only on a desktop card without it.
    const noPill = compact ? undefined : fields("standard", { provider: false, model: false });
    const withFields = (given: CardSettings | undefined) => (given ? { compact, fields: given } : { compact });
    const tree = await render(cardElement(card, withFields(noPill)));
    // The link takes the card ring's size, which the ring keeps off the pill (in the pill it is smaller).
    const ringWidth = CONTEXT_RING_BITMAPS.card.size;
    // Without the link, the ring is nudged into the corner; the link takes that spot.
    const ringStyle = flat(hostByTestId(tree.root, "task-card-context").props.style);
    const corner = async (given: CardSettings | undefined) => {
      await act(async () => tree.update(cardElement({ ...card, parent: { ...parent, detached: true } }, withFields(given))));
      const frame = flat(hostByTestId(tree.root, `task-card-${card.id}`).props.style);
      const history = hostByTestId(hostByTestId(tree.root, "task-card-meta"), "task-card-meta-history");
      const inset = flat(history.props.style);
      expect(inset).toMatchObject({ width: ringWidth, justifyContent: "center" });
      // The same spot the ring takes when it is on the meta row (in the pill, it is not nudged).
      if (noPill) expect(inset.marginRight).toBe(ringStyle.marginRight);
      expect(history.find((node) => (node.type as unknown) === "Icon").props.size).toBe(ringWidth);
      expect(Number(frame.paddingTop) + (Number(inset.height) - Number(inset.width)) / 2).toBe(Number(frame.paddingHorizontal) + Number(inset.marginRight));
      return inset;
    };
    const inset = await corner(noPill);
    const meta = hostByTestId(tree.root, "task-card-meta");
    if (noPill) {
      // Beside the link, the ring keeps the line's height and drops its nudge.
      expect(inset.height).toBe(ringStyle.height);
      expect(flat(hostByTestId(meta, "task-card-context").props.style).marginRight).toBeCloseTo(0);
      // With the ring in the agent pill, the link keeps the same corner spot on its own.
      expect(await corner(undefined)).toEqual(inset);
    }
    // The last card drawn has the agent pill, so its ring is there and not on the meta row.
    expect(hostByTestId(tree.root, "task-card-meta").findAll((node) => node.props.testID === "task-card-context")).toHaveLength(0);
    expect(hostByTestId(hostByTestId(tree.root, "pill-model"), "task-card-context")).toBeDefined();
  });

  it.each([
    { compact: false, theme: LIGHT, ui: 14 },
    { compact: true, theme: DARK, ui: 21 },
  ])("keeps the parent icon aligned with metadata and its hover colour ($compact, $ui)", async ({ compact, theme, ui }) => {
    const scaledTheme = { ...theme, typography: { fontSize: { ui } } };
    const tree = await render(React.createElement(TasksTypography, {
      theme: scaledTheme,
      children: cardElement(sample("sample-child-1"), { compact, theme: scaledTheme }),
    }));
    const parent = () => hostByTestId(tree.root, "task-card-meta-parent");
    const icon = () => parent().find((node) => (node.type as unknown) === "Icon");
    const label = () => parent().find((node) => (node.type as unknown) === "Text");
    expect(icon().props).toMatchObject({ name: "CornerLeftUp", size: Math.round(12 * ui / 14), color: theme.colors.foregroundMuted });
    expect(label().props.numberOfLines).toBe(1);
    expect(flat(label().props.style)).toMatchObject({ flexShrink: 1, minWidth: 0, fontSize: icon().props.size });
    expect(flat(parent().props.style)).toMatchObject({ flexDirection: "row", alignItems: "center", minWidth: 0, overflow: "hidden" });
    await act(async () => parent().props.onHoverIn());
    expect(icon().props.color).toBe(theme.colors.foreground);
    expect(flat(label().props.style).color).toBe(theme.colors.foreground);
    await act(async () => parent().props.onHoverOut());
    expect(icon().props.color).toBe(theme.colors.foregroundMuted);
  });

  it("draws the failure reason in the danger colour", async () => {
    const tree = await render(cardElement(sample("sample-failed")));
    const reason = tree.root.find(
      (node) => (node.type as unknown) === "Text" && node.props.children === "Claude 请求过于频繁",
    );
    expect(flat(reason.props.style).color).toBe("#d93636");
    expect(icons(tree.root)).toContain("CircleX");
  });

  it("draws a failure marked read in grey in the done lane, with the same mark", async () => {
    const card = { ...sample("sample-failed"), lane: "done" as const, status: "done" as const };
    const tree = await render(cardElement(card));
    const reason = tree.root.find(
      (node) => (node.type as unknown) === "Text" && node.props.children === "Claude 请求过于频繁",
    );
    expect(flat(reason.props.style).color).toBe("#6b6b75");
    const mark = tree.root.find((node) => (node.type as unknown) === "Icon" && node.props.name === "CircleX");
    expect(mark.props.color).toBe("#6b6b75");
    expect(icons(tree.root)).not.toContain("Square");
  });

  it.each([LIGHT, DARK])("shows and clears hover feedback on the error dismiss button", async (theme) => {
    const platform = globalThis as { __rnMockOS?: string };
    const saved = platform.__rnMockOS;
    platform.__rnMockOS = "web";
    try {
      const tree = await render(cardElement(sample("sample-failed"), { theme }));
      const button = () => byLabel(tree.root, "关闭错误提示");
      expect(flat(button().props.style).boxShadow).toBeUndefined();
      await act(async () => button().props.onHoverIn());
      const tokens = buildTaskTokens(theme.colors);
      expect(flat(button().props.style).backgroundColor).toBe(hoverFill(tokens.card.failed, tokens.foreground, true, false));
      expect(flat(button().props.style).boxShadow).toBeUndefined();
      await act(async () => button().props.onHoverOut());
      expect(flat(button().props.style).backgroundColor).toBe("transparent");
    } finally {
      if (saved === undefined) delete platform.__rnMockOS;
      else platform.__rnMockOS = saved;
    }
  });

  it.each([
    { compact: false, size: 24, hitSlop: 8, icon: 12 },
    { compact: true, size: 36, hitSlop: 4, icon: 14 },
  ])("keeps the error dismiss mark at $size when compact is $compact", async ({ compact, size, hitSlop, icon }) => {
    const tree = await render(cardElement(sample("sample-failed"), { compact }));
    const dismiss = byLabel(tree.root, "关闭错误提示");
    const style = flat(typeof dismiss.props.style === "function" ? dismiss.props.style({ pressed: false }) : dismiss.props.style);
    expect(style).toMatchObject({ width: size, height: size, borderRadius: size / 2 });
    expect(dismiss.props.hitSlop).toBe(hitSlop);
    expect(dismiss.find((node) => (node.type as unknown) === "Icon" && node.props.name === "X").props.size).toBe(icon);
  });

  it("dismisses the current error without changing the task and shows a later error", async () => {
    const rpc = vi.fn(async (contract: { name: string }, input: { agentId: string; error: string }) =>
      contract.name === "tasks.error-dismissals" ? { entries: [] } : { ...input, dismissedAt: Date.now() });
    let stop!: () => void;
    await act(async () => { stop = startErrorDismissals({ rpc } as unknown as PluginClientContext); });
    const card = sample("sample-failed");
    const tree = await render(cardElement(card));
    const dismiss = byLabel(tree.root, "关闭错误提示");
    const style = flat(typeof dismiss.props.style === "function" ? dismiss.props.style({ pressed: false }) : dismiss.props.style);
    expect(style.width).toBe(style.height);
    expect(style.borderRadius).toBe(Number(style.width) / 2);
    await act(async () => {
      byLabel(tree.root, "关闭错误提示").props.onPress({ stopPropagation() {} });
    });
    expect(tree.root.findAll((node) => node.props.testID === "task-card-reason")).toHaveLength(0);
    expect(card.status).toBe("failed");
    await act(async () => { tree.update(cardElement({ ...card, error: "A new error" })); });
    expect(hostByTestId(tree.root, "task-card-reason")).toBeDefined();
    await act(async () => { tree.unmount(); stop(); });
  });

  it.each([LIGHT, DARK])("draws API errors in danger red on a done card", async (theme) => {
    const error = 'API error (attempt 1): request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerate..."';
    const card = { ...sample("sample-done"), provider: "gemini", error };
    const tree = await render(cardElement(card, { theme }));
    const block = hostByTestId(tree.root, "task-card-reason");
    const reason = block.find((node) => (node.type as unknown) === "Text" && node.props.children === error);
    const mark = block.find((node) => (node.type as unknown) === "Icon" && node.props.name === "CircleX");
    expect(flat(reason.props.style).color).toBe(buildTaskTokens(theme.colors).danger);
    expect(mark.props.color).toBe(buildTaskTokens(theme.colors).danger);
  });

  it("draws a manual stop's reason muted, in the review and the done lane", async () => {
    for (const lane of ["review", "done"] as const) {
      const card = { ...sample("sample-done"), lane, status: lane === "review" ? ("unread" as const) : ("done" as const), error: "已手动停止", stoppedManually: true };
      const tree = await render(cardElement(card));
      const reason = tree.root.find((node) => (node.type as unknown) === "Text" && node.props.children === "已手动停止");
      expect(flat(reason.props.style).color).toBe("#6b6b75");
      const marks = tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "stopped-mark");
      expect(marks).toHaveLength(2);
      for (const mark of marks) {
        expect(flat(mark.props.style)).toMatchObject({ backgroundColor: "rgba(107, 107, 117, 0.16)", alignItems: "center", justifyContent: "center" });
        expect(flat(hostByTestId(mark, "stopped-mark-square").props.style).backgroundColor).toBe("#6b6b75");
      }
      expect(icons(tree.root)).not.toContain("CircleX");
      expect(hostByTestId(hostByTestId(tree.root, "status-stopped"), "stopped-mark")).toBeDefined();
      expect(hostByTestId(hostByTestId(tree.root, "task-card-reason"), "stopped-mark")).toBeDefined();
      expect(tree.root.findAll((node) => typeof node.type === "string" && /^status-(unread|done)$/.test(String(node.props.testID)))).toHaveLength(0);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("draws no reason on running or needs-input cards", async () => {
    const tree = await render(cardElement({ ...sample("sample-child-1"), error: "已手动停止" }));
    expect(texts(tree.root)).not.toContain("已手动停止");
  });

  it("draws the answer button in the needs-input amber with a single arrow", async () => {
    for (const theme of [LIGHT, DARK]) {
      const tokens = buildTaskTokens(theme.colors);
      const amber = tokens.status.warning;
      const card = {
        ...sample("sample-input"),
        permission: { requestId: "q", kind: "question" as const, title: "Which database?", summary: null, actions: [], remaining: 0 },
      };
      const buttons = permissionButtons(card.permission, "zh");
      // An older label with its own arrow still ends up with one.
      const withArrow = buttons.map((button) => ({ ...button, label: `${button.label} \u2197` }));
      for (const set of [buttons, withArrow]) {
        const tree = await render(cardElement(card, { theme, permissionButtons: set }));
        const answer = byLabel(tree.root, set[0]!.label);
        expect(texts(answer)).toEqual(["去回答"]);
        expect(icons(answer)).toEqual(["ArrowUpRight"]);
        // The label and arrow: the amber pulled until it reads at 4.5:1 on the card and on its hover.
        expect(answer.findByType("Icon" as never).props.color).toBe(tokens.card.answerText);
        expect(flat(answer.find((node) => (node.type as unknown) === "Text").props.style).color).toBe(tokens.card.answerText);
        const rest = flat(answer.props.style);
        expect(rest).toMatchObject({
          backgroundColor: "transparent",
          borderColor: mix(tokens.card.background, amber, tokens.isDark ? 0.45 : 0.4),
          borderWidth: 0.5,
        });
        await act(async () => answer.props.onHoverIn());
        expect(flat(byLabel(tree.root, set[0]!.label).props.style).backgroundColor).toBe("transparent");
        await act(async () => answer.props.onPressIn());
        expect(flat(byLabel(tree.root, set[0]!.label).props.style).backgroundColor).toBe("transparent");
        expect(flat(byLabel(tree.root, set[0]!.label).props.style).boxShadow).toBe(tokens.isDark ? `inset 0 0 0 0.5px ${rest.borderColor}` : undefined);
        await act(async () => tree.unmount());
        renderer = null;
      }
    }
  });

  it("uses the theme accent for the question dialog button", async () => {
    for (const theme of [LIGHT, DARK]) {
      const tokens = buildTaskTokens(theme.colors);
      const card = { ...sample("sample-input"), permission: { requestId: "q", kind: "question" as const, title: "Question", summary: null, actions: [], remaining: 0 } };
      const tree = await render(cardElement(card, { theme, permissionButtons: permissionButtons(card.permission, "zh", true) }));
      const button = byLabel(tree.root, "查看问题");
      expect(flat(button.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: tokens.card.primaryBorder });
      expect(button.findByType("Icon" as never).props.color).toBe(tokens.card.primaryText);
      expect(flat(button.find((node) => (node.type as unknown) === "Text").props.style).color).toBe(tokens.card.primaryText);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("sizes Stop and Mark read like the answer button beside them", async () => {
    const box = (style: unknown) => {
      const flatStyle = flat(style);
      return {
        height: flatStyle.height ?? flatStyle.minHeight,
        radius: flatStyle.borderRadius ?? flatStyle.borderTopLeftRadius,
        padding: flatStyle.paddingHorizontal,
        gap: flatStyle.gap,
      };
    };
    const card = {
      ...sample("sample-input"),
      permission: { requestId: "q", kind: "question" as const, title: "Which database?", summary: null, actions: [], remaining: 0 },
    };
    const buttons = permissionButtons(card.permission, "zh");
    const tree = await render(cardElement(card, { permissionButtons: buttons, onStop: () => {} }));
    const answer = box(byLabel(tree.root, "去回答").props.style);
    expect(answer).toEqual({ height: 28, radius: 6, padding: 10, gap: 4 });
    expect(box(byLabel(tree.root, "停止").props.style)).toEqual(answer);
    await act(async () => tree.update(cardElement({ ...sample("sample-unread"), readable: true }, { onRead: () => {} })));
    expect(box(byLabel(tree.root, "标为已读").props.style)).toEqual(answer);
    expect(icons(byLabel(tree.root, "标为已读"))[0]).toBe("CheckCheck");
  });

  it("outlines Mark read in the unread green, and keeps it plain on a failed card", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const colors = (button: ReactTestInstance) => [
      ...button.findAll((node) => (node.type as unknown) === "Icon").map((node) => node.props.color),
      flat(button.find((node) => (node.type as unknown) === "Text").props.style).color,
    ];
    const tree = await render(cardElement({ ...sample("sample-unread"), readable: true }, { onRead: () => {} }));
    const unread = byLabel(tree.root, "标为已读");
    expect(flat(unread.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: tokens.card.readBorder });
    expect(colors(unread)).toEqual([tokens.card.readText, tokens.card.readText]);
    for (const theme of [LIGHT, DARK]) {
      const card = buildTaskTokens(theme.colors).card;
      expect(contrastRatio(card.readText, card.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(card.readText, card.readHover)).toBeGreaterThanOrEqual(4.5);
    }
    await act(async () => tree.update(cardElement({ ...sample("sample-failed"), readable: true }, { onRead: () => {} })));
    const failed = byLabel(tree.root, "标为已读");
    expect(flat(failed.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: tokens.card.buttonBorder });
    expect(colors(failed)).toEqual([tokens.foreground, tokens.foreground]);
  });

  it("outlines Allow in the accent and Deny in the danger colour, and keeps both clear on hover and press", async () => {
    const buttons = permissionButtons(sample("sample-input").permission!, "zh");
    const tree = await render(cardElement(sample("sample-input"), { permissionButtons: buttons }));
    const tokens = buildTaskTokens(LIGHT.colors);
    expect(flat(byLabel(tree.root, "允许").props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: tokens.card.primaryBorder });
    expect(flat(byLabel(tree.root, "拒绝").props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: tokens.danger });
    await act(async () => byLabel(tree.root, "允许").props.onHoverIn());
    await act(async () => byLabel(tree.root, "拒绝").props.onHoverIn());
    expect(flat(byLabel(tree.root, "允许").props.style).backgroundColor).toBe("transparent");
    expect(flat(byLabel(tree.root, "拒绝").props.style).backgroundColor).toBe("transparent");
    await act(async () => byLabel(tree.root, "允许").props.onPressIn({}));
    await act(async () => byLabel(tree.root, "拒绝").props.onPressIn({}));
    expect(flat(byLabel(tree.root, "允许").props.style).backgroundColor).toBe("transparent");
    expect(flat(byLabel(tree.root, "拒绝").props.style).backgroundColor).toBe("transparent");
    expect(flat(byLabel(tree.root, "允许").props.style).boxShadow).toBeUndefined();
    expect(flat(byLabel(tree.root, "拒绝").props.style).boxShadow).toBeUndefined();
    for (const theme of [LIGHT, DARK]) {
      const card = buildTaskTokens(theme.colors).card;
      expect(contrastRatio(card.primaryText, card.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(card.primaryText, card.primaryHover)).toBeGreaterThanOrEqual(4.5);
    }
    expect(byLabel(tree.root, "拒绝").findAll((node) => (node.type as unknown) === "Icon").map((node) => node.props.color)).toEqual([tokens.danger]);
    expect(icons(byLabel(tree.root, "允许"))).toEqual(["Check"]);
  });

  it("on a phone, keeps a mode request's action labels on one line, sized to their text, Stop alone on the bar above", async () => {
    // A mode change answers under its divider as a tool permission does; no Open: Stop alone takes the bar, as on a running card.
    const card = asKind(sample("sample-input"), "mode");
    const buttons = permissionButtons(card.permission!, "en");
    const element = (stopPhase: StopPhase) =>
      cardElement(card, { compact: true, language: "en", permissionButtons: buttons, onStop: () => {}, onOpen: undefined, stopPhase });
    const tree = await render(element("idle"));
    expect(texts(hostByTestId(tree.root, "task-card-question-actions"))).toEqual(["Allow", "Deny"]);
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["Stop"]);
    expect(rows(tree.root, card.id).indexOf("task-card-actions")).toBeLessThan(rows(tree.root, card.id).indexOf("task-card-permission"));
    expect(flat(hostByTestId(tree.root, "task-card-question-actions").props.style).flexWrap).toBeUndefined();
    const allow = flat(byLabel(tree.root, "Allow").props.style);
    expect(allow).toMatchObject({ minHeight: 32, flexGrow: 1, flexShrink: 0, flexBasis: "auto", minWidth: 32 });
    expect(allow.height).toBeUndefined();
    expect(allow.flex).toBeUndefined();
    const label = byLabel(tree.root, "Allow").find((node) => (node.type as unknown) === "Text");
    expect(label.props.numberOfLines).toBeUndefined();
    expect(flat(label.props.style).flexShrink).toBe(0);
    // No flexWrap: on Android it left a phantom second row's height under the buttons.
    expect(flat(hostByTestId(tree.root, "task-card-actions").props.style).flexWrap).toBeUndefined();
    const stop = () => flat(hostByTestId(tree.root, "task-card-stop").props.style);
    // The shared action row owns folding; no button shrinks its label independently.
    // A zero basis, raised to the label by minWidth: native Yoga gave an "auto"
    // one the whole row (tasks-card-action-layout.test.ts lays it out).
    expect(stop()).toMatchObject({ flexGrow: 1, flexShrink: 0, flexBasis: 0 });
    // No `flex` beside `flexShrink`: React Native Web warns when they update together.
    expect(stop().flex).toBeUndefined();
    expect(icons(byLabel(tree.root, "Stop"))).toEqual(["Power"]);
    await act(async () => tree.update(element("confirming")));
    expect(stop()).toMatchObject({ flexGrow: 1, flexShrink: 0, flexBasis: 0 });
    expect(stop().flex).toBeUndefined();
    const confirm = byLabel(tree.root, "Confirm stop");
    expect(flat(confirm.props.style)).toMatchObject({ minHeight: 32, paddingHorizontal: 10 });
    expect(confirm.find((node) => (node.type as unknown) === "Text").props).toMatchObject({ numberOfLines: 1 });
    // Confirmation keeps its distinct icon, including when its label folds.
    expect(icons(confirm)).toEqual(["OctagonAlert"]);
  });

  // A mode change, a real ExitPlanMode and an unknown request take a tool permission's section.
  it.each([
    { kind: "mode", divider: "待授权", answers: ["允许", "拒绝"], controls: ["打开"] },
    { kind: "plan", divider: "待确认", answers: ["拒绝", "实施"], controls: ["打开"] },
    { kind: "other", divider: "待回答", answers: ["去回答"], controls: [] },
  ] as const)("draws a $kind request's summary, its answers and the remaining count in its section", async ({ kind, divider, answers, controls }) => {
    const base = sample("sample-input");
    const card = kind === "plan" ? { ...asExitPlan(base), permission: { ...exitPlanPermission(), remaining: 1 } } : asKind(base, kind);
    const buttons = permissionButtons(card.permission!, "zh", true);
    const onPermission = vi.fn();
    const onOpen = vi.fn();
    const tree = await render(cardElement(card, { permissionButtons: buttons, onPermission, onOpen }));
    const all = texts(tree.root);
    expect(all).toContain(kind === "plan" ? "计划 · Ship the request layout" : "Bash · npm run db:migrate -- --env staging");
    expect(all).not.toContain("ExitPlanMode");
    expect(all).toContain("还有 1 条");
    const request = hostByTestId(tree.root, "task-card-permission");
    // The wait sits on the divider, not on a footer row above it nor after the answers.
    expect(rows(tree.root, card.id)).not.toContain("task-card-footer");
    expect(texts(hostByTestId(request, "task-card-question-divider"))).toEqual([divider, "·", "4m"]);
    expect(hostByTestId(request, "task-card-answer-row").findAll((node) => node.props.testID === "task-card-footer")).toHaveLength(0);
    // The controls row comes first, above the divider (an unknown request's "Answer" opens the tab, so it has none here).
    if (controls.length > 0) {
      expect(rows(tree.root, card.id).indexOf("task-card-control-row")).toBeLessThan(rows(tree.root, card.id).indexOf("task-card-permission"));
      expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(controls);
    } else expect(tree.root.findAll((node) => node.props.testID === "task-card-control-row")).toHaveLength(0);
    // The divider names it: no icon beside the request's text, which starts at the card's edge.
    const text = request.find((node) => typeof node.type === "string" && node.props.numberOfLines === 2);
    expect(icons(text.parent!)).toEqual([]);
    expect(flat(hostByTestId(tree.root, "task-card-answer-row").props.style).paddingLeft).toBeUndefined();
    expect(texts(hostByTestId(tree.root, "task-card-answer-actions"))).toEqual(answers);
    byLabel(tree.root, answers.at(-1)!).props.onPress();
    expect(onPermission).toHaveBeenCalledWith(card, buttons.at(-1));
    expect(onOpen).not.toHaveBeenCalled();
  });

  // The card names the plan by its title; "View plan" opens the whole plan, and its press does not choose the card.
  it("titles a plan request and opens the whole plan from View plan", async () => {
    const card = asExitPlan(sample("sample-input"));
    const onSelect = vi.fn();
    const onPermission = vi.fn();
    const tree = await render(cardElement(card, { permissionButtons: permissionButtons(card.permission!, "zh", true), onPermission, onSelect }));
    const planDialogs = () => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-plan-dialog");
    const request = hostByTestId(tree.root, "task-card-permission");
    const title = request.find((node) => typeof node.type === "string" && node.props.numberOfLines === 2);
    expect(texts(title)).toEqual(["计划 · Ship the request layout"]);
    // The button sits on the title's row, after the title, and keeps its width.
    const view = byLabel(request, "查看计划");
    let row = view.parent!;
    while (!texts(row).includes("计划 · Ship the request layout")) row = row.parent!;
    expect(flat(row.props.style)).toMatchObject({ flexDirection: "row" });
    expect(texts(row)).toEqual(["计划 · Ship the request layout", "查看计划"]);
    expect(flat(view.props.style)).toMatchObject({ flexShrink: 0 });
    expect(planDialogs()).toHaveLength(0);
    const stopPropagation = vi.fn();
    await act(async () => view.props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onPermission).not.toHaveBeenCalled();
    const dialog = hostByTestId(tree.root, "task-plan-dialog");
    expect(tree.root.find((node) => (node.type as unknown) === "Modal").props.title).toBe("计划");
    expect(dialog.findAllByType(MarkdownView)[0]!.props.text).toBe("# Ship the request layout\n1. Section every request\n2. Test it");
    // Outside the card's pressable: a press in the dialog never reaches the card.
    expect(hostByTestId(tree.root, `task-card-${card.id}`).findAll((node) => node.props.testID === "task-plan-dialog")).toHaveLength(0);
    // Closing it, and a newer plan in its place, both leave it closed.
    await act(async () => tree.root.find((node) => (node.type as unknown) === "Modal").props.onOpenChange(false));
    expect(planDialogs()).toHaveLength(0);
    await act(async () => byLabel(hostByTestId(tree.root, "task-card-permission"), "查看计划").props.onPress({ stopPropagation }));
    expect(planDialogs()).toHaveLength(1);
    const newer = asExitPlan(card, { id: "permission-newer-plan" });
    await act(async () => tree.update(cardElement(newer, { permissionButtons: permissionButtons(newer.permission!, "zh", true), onPermission, onSelect })));
    expect(planDialogs()).toHaveLength(0);
  });

  it("offers View plan only on a plan request", async () => {
    const card = sample("sample-input");
    const tree = await render(cardElement(card, { permissionButtons: permissionButtons(card.permission!, "zh", true) }));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-view-plan")).toHaveLength(0);
  });

  it("lays a tool permission out as a question: controls above its divider, Allow and Deny under it", async () => {
    const card = sample("sample-input");
    const buttons = permissionButtons(card.permission!, "zh", true);
    const onPermission = vi.fn();
    const onOpen = vi.fn();
    const tree = await render(cardElement(card, { permissionButtons: buttons, onPermission, onOpen }));
    expect(texts(tree.root)).toContain("Bash · npm run db:migrate -- --env staging");
    expect(texts(tree.root)).toContain("还有 1 条");
    const request = hostByTestId(tree.root, "task-card-permission");
    expect(rows(tree.root, card.id)).not.toContain("task-card-footer");
    expect(rows(tree.root, card.id).indexOf("task-card-control-row")).toBeLessThan(rows(tree.root, card.id).indexOf("task-card-permission"));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["打开"]);
    // The divider says it waits for approval, and how long; the request's text loses its icon, as a question's does.
    expect(texts(hostByTestId(request, "task-card-question-divider"))).toEqual(["待授权", "·", "4m"]);
    expect(hostByTestId(request, "task-card-answer-row").findAll((node) => node.props.testID === "task-card-footer")).toHaveLength(0);
    const text = request.find((node) => typeof node.type === "string" && node.props.numberOfLines === 2);
    expect(icons(text.parent!)).toEqual([]);
    expect(texts(hostByTestId(tree.root, "task-card-answer-actions"))).toEqual(["允许", "拒绝"]);
    byLabel(tree.root, "拒绝").props.onPress();
    expect(onPermission).toHaveBeenCalledWith(card, buttons[1]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("on a phone, puts a tool permission's Allow and Deny under its divider and Stop on the bar above", async () => {
    const card = sample("sample-input");
    const buttons = permissionButtons(card.permission!, "en");
    const tree = await render(cardElement(card, { compact: true, language: "en", permissionButtons: buttons, onStop: () => {}, onOpen: undefined }));
    expect(texts(hostByTestId(tree.root, "task-card-question-actions"))).toEqual(["Allow", "Deny"]);
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["Stop"]);
    expect(rows(tree.root, card.id).indexOf("task-card-actions")).toBeLessThan(rows(tree.root, card.id).indexOf("task-card-permission"));
    expect(flat(byLabel(tree.root, "Allow").props.style)).toMatchObject({ minHeight: 32, flexGrow: 1, flexShrink: 0, flexBasis: "auto" });
    expect(flat(hostByTestId(tree.root, "task-card-question-actions").props.style).flexWrap).toBeUndefined();
  });

  it("leaves out a permission summary its title already says", async () => {
    const base = sample("sample-input");
    const card: TaskCard = { ...base, permission: { ...base.permission!, title: "Run npm run db:migrate", summary: "npm run  db:migrate" } };
    const all = texts((await render(cardElement(card))).root);
    expect(all).toContain("Run npm run db:migrate");
    expect(all.some((text) => text.includes(" · npm run"))).toBe(false);
  });

  it.each([false, true])("matches pending question typography to the card title (compact: %s)", async (compact) => {
    const base = sample("sample-input");
    const card: TaskCard = { ...base, permission: { ...base.permission!, kind: "question", title: "A long question", summary: "More details" } };
    const tree = await render(cardElement(card, { compact }));
    const question = tree.root.find((node) => typeof node.type === "string" && node.props.numberOfLines === 2 && texts(node).includes("A long question · More details"));
    const title = hostByTestId(tree.root, "task-card-title");
    expect(question.props.numberOfLines).toBe(2);
    expect(flat(question.props.style)).toMatchObject({ fontSize: flat(title.props.style).fontSize, lineHeight: flat(title.props.style).lineHeight });
  });
});

describe("ProjectIcon", () => {
  it("hashes the view key into Paseo's identity colours", () => {
    expect(identityColor("a")).toBe("#b06260"); // 97 % 10 = 7, red
    expect(identityColor("prj_sample")).toBe("#6a70b8");
    expect(identityColor(JSON.stringify(["host-1", "prj_sample"]))).toBe("#5179b0");
    expect(identityColor("remote:github.com/RoundRedDot/better-paseo")).toBe("#3d7ea6");
    expect(projectIconRadius(12)).toBe(3);
    expect(projectIconRadius(16)).toBe(4);
    expect(projectInitial("RoundRedDot/better-paseo")).toBe("B");
    expect(projectInitial("  atlas-web ")).toBe("A");
  });

  it("keys the colour by projectKey, then [hostId, projectId], then projectId", () => {
    const location = sample("sample-running").location;
    expect(location.projectKey).toBe("remote:github.com/RoundRedDot/better-paseo");
    expect(projectViewKey(location, "host-1")).toBe("remote:github.com/RoundRedDot/better-paseo");
    const keyless = { ...location, projectKey: null };
    expect(projectViewKey(keyless, "host-1")).toBe(JSON.stringify(["host-1", "prj_sample"]));
    expect(projectViewKey(keyless)).toBe("prj_sample");
  });

  it.each([false, true])("draws the generated square on the card, or the uploaded image unrounded (compact=%s)", async (compact) => {
    // The sample's projectKey wins over the host pair.
    const tree = await render(cardElement(sample("sample-running"), { compact, hostId: "host-1" }));
    const square = hostByTestId(tree.root, "project-icon-generated");
    // The card's icon size: 12 on desktop, 14 on a phone.
    const size = compact ? 14 : 12;
    expect(flat(square.props.style)).toMatchObject({ width: size, height: size, borderRadius: compact ? 4 : 3, backgroundColor: "#3d7ea6" });
    const keyless = { ...sample("sample-running"), location: { ...sample("sample-running").location, projectKey: null } };
    await act(async () => tree.update(cardElement(keyless, { compact, hostId: "host-1" })));
    expect(flat(hostByTestId(tree.root, "project-icon-generated").props.style).backgroundColor).toBe("#5179b0");
    const initial = square.find((node) => (node.type as unknown) === "Text");
    expect(initial.props.children).toBe("B");
    expect(flat(initial.props.style).color).toBe("#ffffff");

    const withImage = { ...sample("sample-running"), location: { ...sample("sample-running").location, projectIcon: "data:image/png;base64,AAAA" } };
    await act(async () => tree.update(cardElement(withImage, { compact })));
    const image = hostByTestId(tree.root, "project-icon-image");
    expect(image.props.source).toEqual({ uri: "data:image/png;base64,AAAA" });
    expect(flat(image.props.style).borderRadius).toBeUndefined();
  });

  it("shows the generated phone icon when an image fails and retries a changed image", async () => {
    const card = sample("sample-running");
    const withIcon = (uri: string) => ({ ...card, location: { ...card.location, projectIcon: uri } });
    const tree = await render(cardElement(withIcon("data:image/png;base64,AAAA"), { compact: true }));
    await act(async () => hostByTestId(tree.root, "project-icon-image").props.onError());
    expect(hostByTestId(tree.root, "project-icon-generated").find((node) => (node.type as unknown) === "Text").props.children).toBe("B");
    await act(async () => tree.update(cardElement(withIcon("data:image/png;base64,BBBB"), { compact: true })));
    expect(hostByTestId(tree.root, "project-icon-image").props.source.uri).toBe("data:image/png;base64,BBBB");
  });

  it.each([false, true])("centres the project icon, status mark and start clock in one column (compact=%s)", async (compact) => {
    const tree = await render(cardElement(sample("sample-running"), { compact }));
    // The nearest host View around a node that sets a width: the column cell it is centred in.
    const cell = (node: ReactTestInstance) => {
      for (let parent = node.parent; parent; parent = parent.parent) {
        const style = typeof parent.type === "string" ? flat(parent.props.style) : {};
        if (style.width !== undefined) return style;
      }
      throw new Error("no cell");
    };
    const slot = compact ? 18 : 14;
    const column = { width: slot, alignItems: "center" };
    expect(cell(hostByTestId(tree.root, "project-icon-generated"))).toMatchObject(column);
    const titleRow = hostByTestId(tree.root, "task-card-title-row");
    const statusSlot = titleRow.find((node) => node !== titleRow && typeof node.type === "string" && flat(node.props.style).width !== undefined);
    expect(flat(statusSlot.props.style)).toMatchObject(column);
    const clock = hostByTestId(tree.root, "task-card-started").find((node) => (node.type as unknown) === "Icon");
    expect(cell(clock)).toMatchObject(column);
    expect(clock.props.size).toBe(compact ? 14 : 12);
  });

  it.each([false, true])("scales the title status icon with the title text (compact=%s)", async (compact) => {
    for (const factor of [0.8, 1, 1.5]) {
      const tree = await render(React.createElement(TasksTypographyScale, {
        factor,
        children: cardElement(sample("sample-done"), { compact }),
      }));
      const title = hostByTestId(tree.root, "task-card-title");
      const status = hostByTestId(tree.root, "status-done");
      const icon = status.find((node) => (node.type as unknown) === "Icon");
      expect(icon.props.size).toBe(flat(title.props.style).fontSize);
      await act(async () => tree.unmount());
    }
  });

  it.each([
    { projectIcon: false },
    { project: false },
  ])("hides the phone's project icon when its fields are disabled: %j", async (disabled) => {
    const tree = await render(cardElement(sample("sample-running"), { compact: true, fields: fields("standard", disabled) }));
    expect(tree.root.findAll((node) => typeof node.type === "string" && String(node.props.testID).startsWith("project-icon-"))).toHaveLength(0);
  });

  it("marks a subtask's top-right corner with a dot, grey at rest and in its project's colour when active", async () => {
    const child = sample("sample-child-1");
    expect(child.parent).not.toBeNull();
    const marks = (tree: ReactTestRenderer) => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtask-mark");
    const color = (tree: ReactTestRenderer) => flat(marks(tree)[0]!.props.style).backgroundColor;
    const light = taskTokens(LIGHT);
    const tree = await render(cardElement(child, { hostId: "host-1" }));
    const mark = marks(tree)[0]!;
    // A 3.5 pt dot on the corner's diagonal, where a fold's flap would hold it: no layout, no touch, no screen reader.
    const { size } = MARK_DOT;
    const inset = cornerLayout({ padTop: 10, metaLine: 16 }, 1, 1).dot;
    expect(MARK_DOT).toEqual({ size: 3.5 });
    // Drawn in a square box whose side is whole in points and in pixels at the common densities, then
    // scaled: a 3.5 pt box has each edge snapped on its own and drew a 3 x 4 oval at a fractional offset.
    expect(MARK_DOT_BOX).toBe(8);
    for (const density of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5]) expect(Number.isInteger(MARK_DOT_BOX * density)).toBe(true);
    expect(flat(mark.props.style)).toMatchObject({ position: "absolute", top: inset - MARK_DOT_BOX / 2, right: inset - MARK_DOT_BOX / 2, width: MARK_DOT_BOX, height: MARK_DOT_BOX, borderRadius: MARK_DOT_BOX / 2, transform: [{ scale: size / MARK_DOT_BOX }] });
    expect(flat(mark.props.style).zIndex).toBeGreaterThan(OVERLAY_ROW_Z + 1);
    expect(mark.props.pointerEvents).toBe("none");
    expect(mark.props.importantForAccessibility).toBe("no-hide-descendants");
    // At rest: an opaque grey.
    expect(markRest(light, light.card.background)).toMatch(/^#[0-9a-f]{6}$/);
    expect(color(tree)).toBe(markRest(light, light.card.background));
    // Hovered: a generated square's identity colour, so the mark matches the avatar beside it.
    const hue = identityColor(projectViewKey(child.location, "host-1"));
    expect(markHue(child.location, "host-1", light)).toBe(hue);
    await act(async () => hostByTestId(tree.root, "task-card-sample-child-1").props.onHoverIn());
    expect(color(tree)).toBe(hue);
    await act(async () => hostByTestId(tree.root, "task-card-sample-child-1").props.onHoverOut());
    expect(color(tree)).toBe(markRest(light, light.card.background));
    // Chosen in the sidebar, or focused: the colour too.
    await act(async () => tree.update(cardElement(child, { hostId: "host-1", current: true })));
    expect(color(tree)).toBe(hue);
    await act(async () => tree.update(cardElement(child, { hostId: "host-1", focused: true })));
    expect(color(tree)).toBe(hue);
    await act(async () => tree.update(cardElement(child, { hostId: "host-1", theme: DARK, current: true })));
    expect(color(tree)).toBe(markHue(child.location, "host-1", taskTokens(DARK)));
    // An uploaded icon: the theme colour the server read from it, not the hashed one.
    const withIcon = { ...child, location: { ...child.location, projectIcon: "data:image/png;base64,AAAA", projectIconColor: "#ff4d23" } };
    await act(async () => tree.update(cardElement(withIcon, { hostId: "host-1", current: true })));
    expect(color(tree)).toBe("#ff4d23");
    // Grey until the colour is known, or when it cannot be read: darker than the resting grey, so turning active still shows.
    const unknown = markHue({ ...withIcon.location, projectIconColor: null }, "host-1", light);
    expect(contrastRatio(unknown, mix(light.card.background, light.foregroundMuted, 0.5))).toBeGreaterThanOrEqual(3.5);
    expect(contrastRatio(unknown, light.card.background)).toBeGreaterThan(contrastRatio(LIGHT.colors.foregroundMuted, light.card.background));
    // A black logo stays black on a light card and is lifted off a dark one.
    const black = { ...withIcon.location, projectIconColor: "#000000" };
    expect(markHue(black, "host-1", light)).toBe("#000000");
    const dark = taskTokens(DARK);
    const lifted = markHue(black, "host-1", dark);
    expect(contrastRatio(lifted, dark.card.background)).toBeGreaterThanOrEqual(3);
    // ...and on toward white, so turning active shows against the resting grey (as laid over the card).
    const restOnCard = mix(dark.card.background, dark.foregroundMuted, 0.5);
    expect(contrastRatio(lifted, restOnCard)).toBeGreaterThanOrEqual(3.5);
    expect(contrastRatio(lifted, dark.card.background)).toBeGreaterThan(contrastRatio(restOnCard, dark.card.background) * 2);
    // A lively colour is left as it is on a dark card.
    expect(markHue(withIcon.location, "host-1", dark)).toBe("#ff4d23");
    // A top-level card has none; a provider subagent's dashed card has one too.
    await act(async () => tree.update(cardElement(sample("sample-running"))));
    expect(marks(tree)).toHaveLength(0);
    const subagent = { ...child, subagent: { subtitle: "general-purpose · High", type: "general-purpose" } };
    await act(async () => tree.update(cardElement(subagent, { hostId: "host-1" })));
    expect(marks(tree)).toHaveLength(1);
    expect(color(tree)).toBe(markRest(light, light.card.background));
  });

});

describe("TaskCardView context ring", () => {
  const withContext = (used: number, extra: Partial<TaskCard> = {}) => ({
    ...sample("sample-running"),
    context: { usedTokens: used, maxTokens: 100 },
    ...extra,
  });
  const ring = (tree: ReactTestRenderer) =>
    tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-context");
  // Without the agent pill (Agent and model both off) the ring keeps its old place at the top right.
  const noAgentPill = (card: TaskCard, overrides: Partial<TaskCardViewProps> = {}) =>
    cardElement(card, { fields: fields("standard", { provider: false, model: false }), ...overrides });
  it("uses the host's thresholds and number formats", () => {
    expect([0.69, 0.7, 0.9, 0.91].map(contextRingTone)).toEqual(["normal", "warning", "warning", "danger"]);
    expect([950, 1500, 647_000, 1_000_000, 1_499_999, 2_600_000].map(formatTokenCount)).toEqual(["950", "2k", "647k", "1m", "1m", "3m"]);
    expect(formatSessionCost(32.48)).toBe("$32.48");
    expect(formatSessionCost(0.005)).toBe("$0.0050");
    expect(formatSessionCost(0)).toBeNull();
    expect(formatSessionCost(null)).toBeNull();
  });

  it("sits at the end of the agent pill, so the meta row's right end is free for the host", async () => {
    const tree = await render(cardElement(withContext(46)));
    const pill = hostByTestId(tree.root, "pill-model");
    const meter = hostByTestId(pill, "task-card-context");
    const hosts = (node: ReactTestInstance): ReactTestInstance[] =>
      node.children.flatMap((child) => (typeof child === "string" ? [] : typeof child.type === "string" ? [child] : hosts(child)));
    // After the model and the thinking level, with no nudge toward the card's corner.
    const inPill = hosts(pill);
    expect(inPill[inPill.length - 1]).toBe(meter);
    expect(flat(meter.props.style).marginRight).toBe(-0);
    expect(hostByTestId(tree.root, "task-card-meta").findAll((node) => node.props.testID === "task-card-context")).toHaveLength(0);
    expect(hostByTestId(tree.root, "task-card-title-row").findAll((node) => node.props.testID === "task-card-context")).toHaveLength(0);
    // The meta text ends in an ellipsis again: nothing to fade out before.
    expect(hostByTestId(tree.root, "task-card-meta-location").props.ellipsizeMode).toBe("tail");
    // In the pill it is as small as the pill's icons; on the meta row, the card's size.
    expect(flat(hostByTestId(meter, "context-ring").props.style).width).toBe(12);
    const bare = await render(noAgentPill(withContext(46)));
    expect(flat(hostByTestId(hostByTestId(bare.root, "task-card-meta"), "context-ring").props.style).width).toBe(14);
  });

  it("without an agent pill, sits at the meta row's far right, coloured by the host's thresholds", async () => {
    for (const [used, color] of [[46, "#6b6b75"], [75, "#a36a00"], [95, "#d93636"]] as const) {
      const tree = await render(noAgentPill(withContext(used)));
      const meta = hostByTestId(tree.root, "task-card-meta");
      const meter = hostByTestId(meta, "task-card-context");
      // Where the jump arrow was: after the location, which takes the rest of the row.
      const hosts = (node: ReactTestInstance): ReactTestInstance[] =>
        node.children.flatMap((child) => (typeof child === "string" ? [] : typeof child.type === "string" ? [child] : hosts(child)));
      const row = hosts(meta);
      expect(row[row.length - 1]).toBe(meter);
      expect(hostByTestId(tree.root, "task-card-footer").findAll((node) => node.props.testID === "task-card-context")).toHaveLength(0);
      const track = hostByTestId(meter, "context-ring-track");
      expect(flat(track.props.style)).toMatchObject({ left: -1, top: -1, width: 16, height: 16, overflow: "hidden" });
      const arc = hostByTestId(meter, "context-ring-fill").find((node) => (node.type as unknown) === "Image");
      expect((arc.type as unknown)).toBe("Image");
      expect(flat(arc.props.style)).toMatchObject({ tintColor: color });
      expect(arc.props.source.uri).toMatch(/^data:image\/png;base64,/);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("fades the meta text out before it instead of overlapping it or ending in an ellipsis", async () => {
    const layout = (node: ReactTestInstance, width: number) =>
      act(async () => node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 16 } } }));
    const fades = (tree: ReactTestRenderer) => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-meta-fade");
    const tree = await render(noAgentPill(withContext(46)));
    const meta = hostByTestId(tree.root, "task-card-meta");
    const row = hostByTestId(meta, "task-card-meta-body");
    const textBox = hostByTestId(meta, "task-card-meta-text");
    // Clipped, never an ellipsis, while the ring shares the row: it keeps its own slot after the text.
    expect(hostByTestId(meta, "task-card-meta-location").props.ellipsizeMode).toBe("clip");
    const hosts = (node: ReactTestInstance): ReactTestInstance[] =>
      node.children.flatMap((child) => (typeof child === "string" ? [] : typeof child.type === "string" ? [child] : hosts(child)));
    expect(hosts(meta).at(-1)).toBe(hostByTestId(meta, "task-card-context"));
    // Text that fits shows whole.
    await layout(row, 200);
    await layout(textBox, 120);
    expect(fades(tree)).toHaveLength(0);
    // Text cut off by the ring fades out over its last 20 pt as one continuous gradient of the card's fill.
    await layout(textBox, 200);
    const fade = fades(tree)[0]!;
    const fadeStyle = flat(fade.props.style);
    expect(fadeStyle).toMatchObject({ position: "absolute", right: 0, width: 20 });
    expect(fade.props.pointerEvents).toBe("none");
    expect(fade.children).toHaveLength(0);
    const fill = String(flat(hostByTestId(tree.root, "task-card-sample-running").props.style).backgroundColor);
    const expectedGradient = `linear-gradient(to right, ${withAlpha(fill, 0)}, ${fill})`;
    expect(fadeStyle.experimental_backgroundImage ?? fadeStyle.backgroundImage).toBe(expectedGradient);
    // Hover leaves the fill alone, so the fade stays on that same colour.
    await act(async () => hostByTestId(tree.root, "task-card-sample-running").props.onHoverIn());
    const hovered = String(flat(hostByTestId(tree.root, "task-card-sample-running").props.style).backgroundColor);
    expect(hovered).toBe(fill);
    const hoveredFadeStyle = flat(fades(tree)[0]!.props.style);
    expect(hoveredFadeStyle.experimental_backgroundImage ?? hoveredFadeStyle.backgroundImage).toBe(
      `linear-gradient(to right, ${withAlpha(hovered, 0)}, ${hovered})`,
    );
    // Without a ring the text ends in an ellipsis as before.
    await act(async () => tree.update(noAgentPill({ ...sample("sample-running"), context: null })));
    expect(hostByTestId(tree.root, "task-card-meta-location").props.ellipsizeMode).toBe("tail");
    expect(fades(tree)).toHaveLength(0);
  });

  it("centres on the card corner's diagonal, like the subtask dot", async () => {
    // Desktop (padding 10 x 12) and phone (12 x 14): a 16 pt meta row leaves the ring 1 pt left of the diagonal.
    expect(ringNudge({ padH: 12, padTop: 10 }, 16, 1)).toBe(1);
    expect(ringNudge({ padH: 14, padTop: 12 }, 16, 1)).toBe(1);
    // A larger interface size makes the row taller, so the ring moves left instead.
    expect(ringNudge({ padH: 12, padTop: 10 }, 16, 1.25)).toBe(-1);
    const tree = await render(noAgentPill(withContext(46)));
    const meter = hostByTestId(hostByTestId(tree.root, "task-card-meta"), "task-card-context");
    expect(flat(meter.props.style)).toMatchObject({ height: 16, marginRight: -1 });
    // Its centre: 18 pt in from the right and 18 down from the top, on the diagonal through the dot.
    const { dot } = cornerLayout({ padTop: 10, metaLine: 16 }, 1, 1);
    expect(12 + 7 - 1 - dot).toBe(10 + 16 / 2 - dot);
  });

  it.each([
    [-0.2, 0], [0, 0], [0.1, 10], [0.11, 11], [0.254, 25], [0.756, 76], [0.99, 99], [1, 100], [1.2, 100],
  ])("selects the nearest displayed percent from the padded PNG atlas (ratio %s)", async (ratio, percent) => {
    const tree = await render(React.createElement(ContextRing, { ratio, color: "#123456", track: "#abcdef" }));
    const ring = hostByTestId(tree.root, "context-ring");
    const images = ring.findAll((node) => (node.type as unknown) === "Image");
    expect(images).toHaveLength(percent > 0 ? 2 : 1);
    expect(images[0]!.props).toMatchObject({ resizeMode: "stretch", fadeDuration: 0, accessible: false });
    expect(flat(images[0]!.props.style)).toMatchObject({ tintColor: "#abcdef", left: -16, top: -144, width: 176, height: 160 });
    if (percent > 0) {
      expect(images[1]!.props.source.uri).toBe(images[0]!.props.source.uri);
      expect(flat(images[1]!.props.style)).toMatchObject({ tintColor: "#123456", left: -(percent % 11) * 16, top: -Math.floor(percent / 11) * 16 });
    }
    expect(ring.findAll((node) => (node.type as unknown) === "View" && flat(node.props.style).transform !== undefined)).toHaveLength(0);
  });

  it("uses the thinner 12px bitmap for subtask rings", async () => {
    const tree = await render(React.createElement(ContextRing, { ratio: 0.5, color: "#000", track: "#ccc", variant: "subtask" }));
    const ring = hostByTestId(tree.root, "context-ring");
    expect(flat(ring.props.style)).toMatchObject({ width: 12, height: 12 });
    const image = hostByTestId(ring, "context-ring-fill").children[0] as ReactTestInstance;
    expect(flat(image.props.style)).toMatchObject({ left: -84, top: -56, width: 154, height: 140 });
  });

  it.each(["card", "subtask"] as const)("keeps the %s arc inside a transparent gutter without moving or resizing the ring", async (variant) => {
    const tree = await render(React.createElement(ContextRing, { ratio: 0.5, color: "#000", track: "#ccc", variant }));
    const size = variant === "card" ? 14 : 12;
    const ring = hostByTestId(tree.root, "context-ring");
    expect(flat(ring.props.style)).toEqual({ width: size, height: size });
    for (const id of ["context-ring-track", "context-ring-fill"]) {
      const layer = hostByTestId(ring, id);
      expect(flat(layer.props.style)).toMatchObject({ left: -1, top: -1, width: size + 2, height: size + 2, overflow: "hidden" });
      const image = layer.find((node) => (node.type as unknown) === "Image");
      const style = flat(image.props.style);
      const frame = id === "context-ring-track" ? 100 : 50;
      // The logical arc still starts at (0, 0), with a full pixel before every clipping edge.
      expect(-1 + Number(style.left) + (frame % 11) * (size + 2) + 1).toBe(0);
      expect(-1 + Number(style.top) + Math.floor(frame / 11) * (size + 2) + 1).toBe(0);
    }
  });

  it("hides the ring from assistive tech with native props off the web and aria-hidden on it", async () => {
    const tree = await render(React.createElement(ContextRing, { ratio: 0.5, color: "#000", track: "#ccc" }));
    expect(hostByTestId(tree.root, "context-ring").props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" });
    await act(async () => tree.unmount());
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    try {
      const web = await render(React.createElement(ContextRing, { ratio: 0.5, color: "#000", track: "#ccc" }));
      const ring = hostByTestId(web.root, "context-ring");
      expect(ring.props["aria-hidden"]).toBe(true);
      expect(ring.props.accessibilityElementsHidden).toBeUndefined();
      expect(ring.props.importantForAccessibility).toBeUndefined();
      await act(async () => web.unmount());
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
    renderer = null;
  });

  it("shows the host's context details below the ring on hover, desktop only", async () => {
    const tree = await render(cardElement(withContext(86, { context: { usedTokens: 647_000, maxTokens: 1_000_000 }, usage: { inputTokens: 1, cachedInputTokens: null, outputTokens: 1, totalCostUsd: 32.48 } })));
    await act(async () => hostByTestId(tree.root, "task-card-context").props.onHoverIn());
    const details = hostByTestId(tree.root, "task-card-context-details");
    expect(texts(details)).toEqual(["上下文窗口", "已使用 65%", "647k / 1m tokens", "会话费用 $32.48"]);
    // Just below the ring, wherever it sits (here at the end of the agent pill).
    const ringHeight = Number(flat(hostByTestId(tree.root, "task-card-context").props.style).height);
    expect(flat(details.props.style)).toMatchObject({ position: "absolute", top: ringHeight + 6 });
    // It opens downwards over the rows below, so the ring's row (the pills) is raised above them.
    expect(flat(hostByTestId(tree.root, "task-card-pills").props.style).zIndex).toBe(OVERLAY_ROW_Z + 1);
    await act(async () => hostByTestId(tree.root, "task-card-context").props.onHoverOut());
    expect(flat(hostByTestId(tree.root, "task-card-pills").props.style).zIndex).toBeUndefined();

    // No cost line without a cost; no details on a phone.
    await act(async () => tree.update(cardElement(withContext(86, { usage: null }), { compact: true })));
    await act(async () => hostByTestId(tree.root, "task-card-context").props.onHoverIn());
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-context-details")).toHaveLength(0);
  });

  it("moves up to the title row without a meta row", async () => {
    const tree = await render(cardElement(withContext(50), { fields: fields("standard", { project: false, workspace: false, provider: false, model: false }) }));
    expect(rows(tree.root, "sample-running")).not.toContain("task-card-meta");
    const titleRow = hostByTestId(tree.root, "task-card-title-row");
    expect(hostByTestId(titleRow, "task-card-context")).toBeDefined();
    await act(async () => hostByTestId(tree.root, "task-card-context").props.onHoverIn());
    expect(flat(titleRow.props.style).zIndex).toBe(OVERLAY_ROW_Z + 1);
  });

  it("hides when the context is unknown, off the running lane, and on a phone until 80%", async () => {
    const tree = await render(cardElement({ ...sample("sample-running"), context: null }));
    expect(ring(tree)).toHaveLength(0);
    await act(async () => tree.update(cardElement({ ...withContext(86), lane: "review" })));
    expect(ring(tree)).toHaveLength(0);
    await act(async () => tree.update(cardElement(withContext(46), { compact: true })));
    expect(ring(tree)).toHaveLength(0);
    await act(async () => tree.update(cardElement(withContext(86), { compact: true })));
    expect(ring(tree)).toHaveLength(1);
  });
});

describe("TaskCardView host pill (all-hosts board)", () => {
  const STUDIO: TaskHost = { id: "studio", label: "Studio", local: false, online: true };
  const OWN: TaskHost = { id: "own", label: "This Mac", local: true, online: true };
  const pills = (tree: ReactTestRenderer) =>
    tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-host");

  it("draws no host pill on a one-host board", async () => {
    const tree = await render(cardElement(sample("sample-running")));
    expect(pills(tree)).toHaveLength(0);
  });

  it("ends the meta row with the host's icon and name, neutral while Paseo gives it no colour, after the location", async () => {
    const tree = await render(cardElement({ ...sample("sample-running"), host: STUDIO, context: { usedTokens: 46, maxTokens: 100 } }));
    const meta = hostByTestId(tree.root, "task-card-meta");
    const pill = hostByTestId(meta, "task-card-host");
    const row = meta.children.filter((child): child is ReactTestInstance => typeof child !== "string");
    const hostIndex = row.findIndex((child) => child === pill || child.findAll((node) => node === pill).length > 0);
    expect(hostIndex).toBe(row.length - 1);
    expect(texts(pill)).toEqual(["Studio"]);
    expect(icons(pill)).toEqual(["Server"]);
    expect(flat(pill.props.style)).toMatchObject({ backgroundColor: taskTokens(LIGHT).card.pillFill, flexShrink: 0 });
    // The ring sits in the agent pill, not beside the host.
    expect(meta.findAll((node) => node.props.testID === "task-card-context")).toHaveLength(0);
    expect(hostByTestId(hostByTestId(tree.root, "pill-model"), "task-card-context")).toBeDefined();
  });

  it("draws the host as Paseo's badge does: its colour and icon, with the name, the icon alone, or nothing", async () => {
    const badged = (badge: TaskHost["badge"]) => cardElement({ ...sample("sample-running"), host: { ...STUDIO, badge } });
    const named = hostByTestId((await render(badged({ color: "emerald", glyph: "Laptop", display: "name" }))).root, "task-card-host");
    expect(texts(named)).toEqual(["Studio"]);
    expect(icons(named)).toEqual(["Laptop"]);
    expect(flat(named.props.style).backgroundColor).toBe(hostPillColors(taskTokens(LIGHT), "emerald")!.background);
    const iconOnly = hostByTestId((await render(badged({ color: "emerald", glyph: "Cloud", display: "icon" }))).root, "task-card-host");
    expect(texts(iconOnly)).toEqual([]);
    expect(icons(iconOnly)).toEqual(["Cloud"]);
    expect(iconOnly.props.accessibilityLabel).toBe("Studio");
    expect(pills(await render(badged({ color: "emerald", glyph: "Laptop", display: "hidden" })))).toHaveLength(0);
  });

  it("copies the host name from an icon-only pill", async () => {
    clipboard.copyText.mockClear();
    clipboard.show.mockClear();
    const selected = vi.fn();
    const host: TaskHost = { ...STUDIO, badge: { color: "emerald", glyph: "Laptop", display: "icon" } };
    const tree = await render(cardElement({ ...sample("sample-running"), host }, { onSelect: selected }));
    const pill = () => hostByTestId(tree.root, "task-card-host");

    expect(pill().props.accessibilityRole).toBe("button");
    await act(async () => pill().props.onPress());
    expect(clipboard.copyText).toHaveBeenCalledWith("Studio");
    expect(clipboard.show).toHaveBeenCalledWith("Copied host name");
    expect(selected).not.toHaveBeenCalled();
  });

  it("keeps the host badge static when card copying is disabled", async () => {
    const tree = await render(cardElement({ ...sample("sample-running"), host: STUDIO }, { copyable: false }));
    const pill = hostByTestId(tree.root, "task-card-host");
    expect(texts(pill)).toEqual(["Studio"]);
    expect(pill.props.onPress).toBeUndefined();
  });

  it("reads every Paseo host colour on both themes, and none as neutral", () => {
    for (const theme of [LIGHT, DARK]) {
      const tokens = taskTokens(theme);
      expect(hostPillColors(tokens, "none")).toBeNull();
      for (const color of HOST_COLORS.filter((name) => name !== "none")) {
        const colors = hostPillColors(tokens, color)!;
        expect(colors.icon).toBe(hostForeground(color, tokens.isDark));
        expect(contrastRatio(colors.text, colors.background)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("outlines an offline host, muted, with its icon and the word Offline, whatever the badge shows", async () => {
    const tree = await render(cardElement({ ...sample("sample-running"), host: { ...STUDIO, online: false, badge: { color: "emerald", glyph: "Laptop", display: "name" } } }));
    const pill = hostByTestId(tree.root, "task-card-host");
    expect(texts(pill)).toEqual(["Studio", "离线"]);
    expect(icons(pill)).toEqual(["Laptop"]);
    const iconOnly = hostByTestId((await render(cardElement({ ...sample("sample-running"), host: { ...STUDIO, online: false, badge: { color: "emerald", glyph: "Laptop", display: "icon" } } }))).root, "task-card-host");
    expect(texts(iconOnly)).toEqual(["离线"]);
    expect(flat(pill.props.style).backgroundColor).toBe("transparent");
    expect(pill.props.accessibilityLabel).toBe("Studio 离线");
  });

  it("keeps the meta row for the host pill when the card has no location to show", async () => {
    const tree = await render(cardElement({ ...sample("sample-running"), host: STUDIO }, { fields: fields("standard", { project: false, workspace: false }) }));
    expect(hostByTestId(hostByTestId(tree.root, "task-card-meta"), "task-card-host")).toBeDefined();
  });

  it("only offers a remote Stop callback on another host and keeps Mark read local", async () => {
    const running = { ...sample("sample-running"), stoppable: true };
    const own = await render(cardElement({ ...running, host: OWN }, { onStop: () => {} }));
    expect(own.root.findAll((node) => node.props.testID === "task-card-stop")).not.toHaveLength(0);
    const remote = await render(cardElement({ ...running, host: STUDIO }, { onStop: () => {} }));
    expect(remote.root.findAll((node) => node.props.testID === "task-card-stop")).toHaveLength(0);
    const onRemoteStop = vi.fn();
    const target = { ...running, host: STUDIO };
    const writable = await render(cardElement(target, { onRemoteStop }));
    const stop = hostByTestId(writable.root, "task-card-stop");
    act(() => stop.find((node) => typeof node.props.onPress === "function").props.onPress());
    expect(onRemoteStop).toHaveBeenCalledWith(target, expect.objectContaining({ withChildren: false }));
    const unread = { ...sample("sample-unread"), readable: true };
    const ownRead = await render(cardElement({ ...unread, host: OWN }, { onRead: () => {} }));
    expect(ownRead.root.findAll((node) => node.props.testID === "task-card-read")).not.toHaveLength(0);
    const remoteRead = await render(cardElement({ ...unread, host: STUDIO }, { onRead: () => {} }));
    expect(remoteRead.root.findAll((node) => node.props.testID === "task-card-read")).toHaveLength(0);
  });

  it("offers only supported actions on writable remote cards without plugin RPC", () => {
    const all = { copy() {}, children: 0, open() {}, rename() {}, autoTitle() {}, archive() {}, unarchive() {}, read() {}, unread() {}, stop() {} };
    const keys = (card: TaskCard) => cardMenuSections(card, cardStrings("en"), all).flatMap((section) => section.items.map((item) => item.key));
    const card = sampleCards(NOW)[0]!;
    expect(keys({ ...card, host: OWN })).toEqual(expect.arrayContaining(["rename", "auto-title", "archive", "unarchive", "read", "stop"]));
    const remote = keys({ ...card, host: STUDIO, stoppable: true });
    expect(remote).toContain("stop");
    for (const key of ["rename", "auto-title", "read", "unread"]) expect(remote).not.toContain(key);
    for (const host of [{ ...STUDIO, online: false }, { ...STUDIO, writable: false }]) {
      const restricted = keys({ ...card, host, stoppable: true });
      for (const key of ["stop", "archive", "unarchive", "rename", "auto-title", "read", "unread"]) expect(restricted).not.toContain(key);
    }
    // Archive, Unarchive and Open go through the host's own daemon.
    expect(remote).toEqual(expect.arrayContaining(["open", "archive", "unarchive"]));
  });
  it("names the card's host when its Archive is pressed, so a card drawn late is judged by the task it was drawn for", async () => {
    const onArchive = vi.fn();
    const done = { ...sample("sample-done"), host: STUDIO };
    const tree = await render(cardElement(done, { onOpen: vi.fn(), onArchive }));
    hostByTestId(tree.root, "task-card-archive").props.onPress();
    expect(onArchive).toHaveBeenLastCalledWith("sample-done", undefined, STUDIO);
    await act(async () => tree.update(cardElement({ ...done, host: OWN }, { onOpen: vi.fn(), onArchive })));
    hostByTestId(tree.root, "task-card-archive").props.onPress();
    expect(onArchive).toHaveBeenLastCalledWith("sample-done", undefined, OWN);
  });
});

describe("TaskCardView compact tiers", () => {
  it("never draws details-only fields, keeps the must tier, and shows one label", async () => {
    const card = {
      ...sample("sample-running"),
      location: { ...sample("sample-running").location, projectIcon: "data:image/png;base64,AAAA", folder: "board" },
    };
    const tree = await render(cardElement(card, { compact: true, fields: fields("full", { provider: false, model: false, timer: false }) }));
    const all = texts(tree.root);
    expect(pills(tree.root)).toEqual([
      ["pill-model", "GPT-5.5 Codex"],
      ["pill-branch", "feat/tasks-board"],
      ["pill-label-frontend", "frontend"],
      ["pill-labels-more", "+2"],
      ["pill-subtasks", "2"],
    ]);
    // The brand stays on a phone even with the provider switched off.
    expect(flat(hostByTestId(tree.root, "pill-model").props.style)).toMatchObject({ height: 24, borderRadius: 12 });
    expect(flat(hostByTestId(tree.root, "task-card-title").props.style)).toMatchObject({ fontSize: 14 });
    expect(all).toContain("better-paseo › tasks-board");
    expect(all).toContain("12m 30s");
    expect(all.some((text) => text.includes("/Users/dev"))).toBe(false);
    expect(all.some((text) => text.includes("#42"))).toBe(false);
    expect(all.some((text) => text.includes("未提交"))).toBe(false);
    expect(all).not.toContain("board");
    expect(hostByTestId(tree.root, "project-icon-image").props.source).toEqual({ uri: card.location.projectIcon });
    expect(icons(tree.root)).not.toContain("GitPullRequest");
  });

  it("puts Stop in the action bar on a phone", async () => {
    const onStop = vi.fn();
    const card = sample("sample-child-1");
    const tree = await render(cardElement(card, { compact: true, onStop }));
    byLabel(tree.root, "停止").props.onPress();
    expect(onStop).toHaveBeenCalledWith(card, { withChildren: false });
  });
});

describe("TaskCardView actions", () => {
  it("puts Open under the footer, its arrow after the label, and opens on a press of the card", async () => {
    const onOpen = vi.fn();
    const tree = await render(cardElement(sample("sample-done"), { onOpen }));
    const open = byLabel(hostByTestId(tree.root, "task-card-control-row"), "打开");
    expect(icons(open)).toEqual(["ArrowUpRight"]);
    expect(icons(tree.root).filter((name) => name === "ArrowUpRight")).toHaveLength(1);
    expect(flat(open.props.style)).toMatchObject({ height: 28, borderRadius: 6 });
    hostByTestId(tree.root, "task-card-sample-done").props.onPress();
    open.props.onPress();
    expect(onOpen.mock.calls).toEqual([["sample-done"], ["sample-done"]]);

    await act(async () => tree.update(cardElement(sample("sample-done"), { onOpen: undefined })));
    expect(texts(tree.root)).not.toContain("打开");
    expect(hostByTestId(tree.root, "task-card-sample-done").props.onPress).toBeUndefined();
  });

  it("has no Open on an archived task, which Paseo would not show, but keeps it for an archived workspace's", async () => {
    const onOpen = vi.fn();
    const archived = { ...sample("sample-done"), lane: "archived" as const, status: "archived" as const, archived: "agent" as const };
    const tree = await render(cardElement(archived, { onOpen }));
    expect(texts(tree.root)).not.toContain("打开");
    expect(hostByTestId(tree.root, "task-card-sample-done").props.onPress).toBeUndefined();

    await act(async () => tree.update(cardElement({ ...archived, archived: "workspace" }, { onOpen })));
    byLabel(hostByTestId(tree.root, "task-card-control-row"), "打开").props.onPress();
    expect(onOpen).toHaveBeenCalledWith("sample-done");
  });

  it("puts Archive before Open on a done task, as wide as its label on a phone", async () => {
    const onArchive = vi.fn();
    const done = sample("sample-done");
    const tree = await render(cardElement(done, { onOpen: vi.fn(), onArchive }));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["归档", "打开"]);
    expect(icons(hostByTestId(tree.root, "task-card-archive"))).toEqual(["Archive"]);
    // A yellow outline and label with no fill; Open uses the neutral outline.
    const yellow = taskTokens(LIGHT).card;
    expect(flat(hostByTestId(tree.root, "task-card-archive").props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: yellow.archiveBorder });
    expect(hostByTestId(tree.root, "task-card-archive").findAll((node) => (node.type as unknown) === "Text")[0]!.props.style.color).toBe(yellow.archiveText);
    for (const theme of [LIGHT, DARK]) {
      const card = taskTokens(theme).card;
      expect(contrastRatio(card.archiveText, card.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(card.archiveText, card.archiveHover)).toBeGreaterThanOrEqual(4.5);
    }
    expect(flat(hostByTestId(tree.root, "task-card-open-tab").props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: taskTokens(LIGHT).borderStrong });
    hostByTestId(tree.root, "task-card-archive").props.onPress();
    expect(onArchive).toHaveBeenCalledWith("sample-done");

    await act(async () => tree.update(cardElement(done, { compact: true, onOpen: vi.fn(), onArchive })));
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["归档", "打开"]);
    expect(flat(hostByTestId(tree.root, "task-card-archive").props.style).flexGrow).toBe(0);
    expect(flat(hostByTestId(tree.root, "task-card-open-tab").props.style)).toMatchObject({ flexGrow: 1, borderColor: taskTokens(LIGHT).borderStrong });

    // Not for a task still in another lane, nor one already archived.
    await act(async () => tree.update(cardElement(sample("sample-running"), { onArchive })));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-archive")).toHaveLength(0);
    await act(async () => tree.update(cardElement({ ...done, lane: "archived", status: "archived", archived: "agent" }, { onArchive })));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-archive")).toHaveLength(0);
  });

  it("puts Archive between Mark read and Open on a review task, on desktop and phone", async () => {
    const onArchive = vi.fn();
    for (const id of ["sample-unread", "sample-failed"]) {
      const review = { ...sample(id), readable: true };
      const tree = await render(cardElement(review, { onOpen: vi.fn(), onArchive, onRead: vi.fn() }));
      expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["标为已读", "归档", "打开"]);
      hostByTestId(tree.root, "task-card-archive").props.onPress();
      expect(onArchive).toHaveBeenLastCalledWith(id);

      await act(async () => tree.update(cardElement(review, { compact: true, onOpen: vi.fn(), onArchive, onRead: vi.fn() })));
      expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["标为已读", "归档", "打开"]);
      await act(async () => tree.unmount());
    }
  });

  it("puts Mark unread before Archive on a done task", async () => {
    const onUnread = vi.fn();
    const done = sample("sample-done");
    const tree = await render(cardElement(done, { onOpen: vi.fn(), onArchive: vi.fn(), onUnread }));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["保持未读", "归档", "打开"]);
    expect(hostByTestId(tree.root, "task-card-unread").findAll((node) => typeof node.type === "string" && node.props.testID === "unread-icon")).toHaveLength(1);
    const lane = taskTokens(LIGHT).status.success;
    expect(flat(hostByTestId(tree.root, "task-card-unread").props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: lane });
    expect(hostByTestId(tree.root, "task-card-unread").findAll((node) => (node.type as unknown) === "Text")[0]!.props.style.color).toBe(lane);
    hostByTestId(tree.root, "task-card-unread").props.onPress();
    expect(onUnread).toHaveBeenCalledWith(done);

    await act(async () => tree.update(cardElement(done, { compact: true, onOpen: vi.fn(), onArchive: vi.fn(), onUnread })));
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["保持未读", "归档", "打开"]);
    expect(flat(hostByTestId(tree.root, "task-card-unread").props.style).flexGrow).toBe(0);

    await act(async () => tree.update(cardElement(sample("sample-running"), { onUnread })));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-unread")).toHaveLength(0);
    await act(async () => tree.update(cardElement({ ...done, lane: "archived", status: "archived", archived: "agent" }, { onUnread })));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-unread")).toHaveLength(0);
    // A local provider subagent in done also offers Keep unread, Archive, and Open parent.
    const doneSub: TaskCard = { ...done, subagent: { subtitle: "Explore" }, parent: { id: "parent", title: "Parent", missing: false, archived: false } };
    const onSubagentArchive = vi.fn();
    const onOpenParent = vi.fn();
    await act(async () => tree.update(cardElement(doneSub, { onUnread, onSubagentArchive, onOpen: onOpenParent })));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["保持未读", "归档", "打开父任务"]);
    hostByTestId(tree.root, "task-card-unread").props.onPress();
    expect(onUnread).toHaveBeenLastCalledWith(doneSub);
    hostByTestId(tree.root, "task-card-archive").props.onPress();
    expect(onSubagentArchive).toHaveBeenCalledWith(doneSub);
    // Phone action bar on a done provider subagent.
    await act(async () => tree.update(cardElement(doneSub, { compact: true, onUnread, onSubagentArchive, onOpen: onOpenParent })));
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["保持未读", "归档", "打开父任务"]);
    // An archived provider subagent offers Unarchive and Open parent.
    const archivedSub: TaskCard = { ...doneSub, lane: "archived", status: "archived", archived: "agent" };
    const onSubagentUnarchive = vi.fn();
    await act(async () => tree.update(cardElement(archivedSub, { onUnread, onSubagentArchive, onSubagentUnarchive, onOpen: onOpenParent })));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["取消归档", "打开父任务"]);
    hostByTestId(tree.root, "task-card-unarchive").props.onPress();
    expect(onSubagentUnarchive).toHaveBeenCalledWith(archivedSub);
    // A remote provider subagent offers neither Keep unread nor Archive/Unarchive.
    const remoteHost = { id: "studio", label: "Studio", local: false, online: true };
    await act(async () => tree.update(cardElement({ ...doneSub, host: remoteHost }, { onUnread, onSubagentArchive, onOpen: onOpenParent })));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["打开父任务"]);
  });

  it("puts Unarchive where Open was on an archived task, spinning while it runs", async () => {
    const onUnarchive = vi.fn();
    const archived = { ...sample("sample-done"), lane: "archived" as const, status: "archived" as const, archived: "agent" as const };
    const tree = await render(cardElement(archived, { onOpen: vi.fn(), onUnarchive }));
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["取消归档"]);
    expect(icons(hostByTestId(tree.root, "task-card-unarchive"))).toEqual(["ArchiveRestore"]);
    hostByTestId(tree.root, "task-card-unarchive").props.onPress();
    expect(onUnarchive).toHaveBeenCalledWith("sample-done");

    await act(async () => tree.update(cardElement(archived, { onOpen: vi.fn(), onUnarchive, unarchivePending: true })));
    // Working: the same label, dimmed, a spinner where the icon was, no second press.
    const busy = hostByTestId(tree.root, "task-card-unarchive");
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["取消归档"]);
    expect(busy.props.disabled).toBe(true);
    expect(flat(busy.props.style)).toMatchObject({ opacity: 0.6 });
    expect(icons(busy)).not.toContain("ArchiveRestore");
    expect(hostByTestId(tree.root, "task-card-unarchive-spinner")).toBeTruthy();

    // The phone's card has it in its action row.
    await act(async () => tree.update(cardElement(archived, { compact: true, onUnarchive })));
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["取消归档"]);
    // An archived workspace's task has nothing of its own to unarchive, and a host without the CLI no Unarchive.
    await act(async () => tree.update(cardElement({ ...archived, archived: "workspace" }, { onUnarchive })));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-unarchive")).toHaveLength(0);
    await act(async () => tree.update(cardElement(archived, {})));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-unarchive")).toHaveLength(0);
  });

  it("gives a tablet card's buttons a row of their own under the timer, Open at the right", async () => {
    const tree = await render(cardElement(sample("sample-child-1"), { onStop: () => {} }));
    expect(rows(tree.root, "sample-child-1")).toEqual(["task-card-subtask-mark", "task-card-meta", "task-card-title-row", "task-card-pills", "task-card-footer", "task-card-control-row"]);
    expect(texts(hostByTestId(tree.root, "task-card-footer"))).not.toContain("停止");
    const row = hostByTestId(tree.root, "task-card-control-row");
    expect(flat(row.props.style)).toMatchObject({ flexDirection: "row", justifyContent: "flex-end" });
    // A subtask's Open parent sits before Open.
    expect(texts(row)).toEqual(["停止", "打开父任务", "打开"]);
  });

  it("leaves Open out beside a question's Answer, which opens the tab itself", async () => {
    const card = { ...sample("sample-input"), permission: { requestId: "q", kind: "question" as const, title: "Which database?", summary: null, actions: [], remaining: 0 } };
    const tree = await render(cardElement(card, { permissionButtons: permissionButtons(card.permission, "zh") }));
    expect(texts(tree.root)).toContain("去回答");
    expect(texts(tree.root)).not.toContain("打开");
  });

  it("keeps Open visible next to the question dialog button without hover", async () => {
    const input = sample("sample-input");
    const card = { ...input, permission: { requestId: "q", kind: "question" as const, title: "Question", summary: null, actions: [], remaining: 0 } };
    const onOpen = vi.fn();
    const tree = await render(cardElement(card, { onOpen, permissionButtons: permissionButtons(card.permission, "zh", true) }));
    const row = hostByTestId(tree.root, "task-card-answer-actions");
    expect(texts(row)).toContain("查看问题");
    expect(texts(row)).not.toContain("打开");
    const controls = hostByTestId(tree.root, "task-card-control-row");
    expect(texts(controls)).toContain("打开");
    const question = hostByTestId(tree.root, "task-card-permission");
    // The divider centers the label and wait together between its lines.
    const divider = hostByTestId(question, "task-card-question-divider");
    expect(texts(divider)).toEqual(["待回答", "·", "4m"]);
    expect(icons(divider)).toEqual(["Clock"]);
    expect(divider.findByType("Icon" as never).props.size).toBe(10);
    const waitText = divider.find((node) => typeof node.type === "string" && node.props.accessibilityLabel?.startsWith("已等待"));
    expect(flat(waitText.props.style).fontSize).toBe(11);
    const dividerParts = divider.children.filter((child): child is ReactTestInstance => typeof child !== "string");
    expect(hostByTestId(dividerParts[1]!, "task-card-footer")).toBeTruthy();
    expect(hostByTestId(question, "task-card-answer-row").findAll((node) => node.props.testID === "task-card-footer")).toHaveLength(0);
    const title = question.find((node) => typeof node.type === "string" && node.props.numberOfLines === 2 && texts(node).includes("Question"));
    expect(icons(title.parent!)).toEqual([]);
    expect(rows(tree.root, card.id).indexOf("task-card-control-row")).toBeLessThan(rows(tree.root, card.id).indexOf("task-card-permission"));
    await act(async () => hostByTestId(controls, "task-card-open-tab").props.onPress());
    expect(onOpen).toHaveBeenCalledWith(card.id);
  });

  it("ends a phone card's action bar with Open, its arrow after the label", async () => {
    const onOpen = vi.fn();
    const running = await render(cardElement(sample("sample-running"), { compact: true, onOpen, onStop: () => {} }));
    expect(icons(byLabel(running.root, "打开"))).toEqual(["ArrowUpRight"]);
    expect(texts(hostByTestId(running.root, "task-card-actions"))).toEqual(["停止", "打开"]);
    // The details sheet's proportions: Open takes the room, Stop is as wide as its label.
    expect(flat(byLabel(running.root, "打开").props.style)).toMatchObject({ flexGrow: 1 });
    expect(flat(hostByTestId(running.root, "task-card-stop").props.style)).toMatchObject({ flexGrow: 0 });
    byLabel(running.root, "打开").props.onPress();
    expect(onOpen).toHaveBeenCalledWith("sample-running");
    await act(async () => running.unmount());

    // A subtask adds Open parent before Open; the two share the room Stop leaves.
    const child = await render(cardElement(sample("sample-child-1"), { compact: true, onOpen, onStop: () => {} }));
    expect(texts(hostByTestId(child.root, "task-card-actions"))).toEqual(["停止", "打开父任务", "打开"]);
    expect(flat(byLabel(child.root, "打开父任务").props.style)).toMatchObject({ flexGrow: 1 });
    byLabel(child.root, "打开父任务").props.onPress();
    expect(onOpen).toHaveBeenLastCalledWith("sample-running");
    // An archived parent has no tab Paseo would show: no Open parent.
    await act(async () => child.update(cardElement({ ...sample("sample-child-1"), parent: { id: "sample-running", title: "Port", missing: true, archived: true } }, { compact: true, onOpen, onStop: () => {} })));
    expect(texts(hostByTestId(child.root, "task-card-actions"))).toEqual(["停止", "打开"]);
    await act(async () => child.unmount());

    // A done card has nothing else to do, so Open stands alone.
    const done = await render(cardElement(sample("sample-done"), { compact: true }));
    expect(texts(hostByTestId(done.root, "task-card-actions"))).toEqual(["打开"]);
    await act(async () => done.unmount());

    // A mode request's and a plan's answers sit under its divider too: Open keeps its label beside Stop.
    const input = asKind(sample("sample-input"), "mode");
    for (const asking of [input, asExitPlan(sample("sample-input"))]) {
      const allow = await render(cardElement(asking, { compact: true, onOpen, onStop: () => {}, permissionButtons: permissionButtons(asking.permission!, "zh") }));
      expect(texts(hostByTestId(allow.root, "task-card-actions"))).toEqual(["停止", "打开"]);
      expect(texts(hostByTestId(allow.root, "task-card-question-actions"))).toEqual(asking.permission!.kind === "plan" ? ["拒绝", "实施"] : ["允许", "拒绝"]);
      expect(flat(byLabel(allow.root, "打开").props.style)).toMatchObject({ flexGrow: 1 });
      expect(flat(hostByTestId(allow.root, "task-card-stop").props.style)).toMatchObject({ flexGrow: 0 });
      await act(async () => allow.unmount());
    }
    // A tool permission's Allow and Deny sit under its divider, as a question's options do: Open keeps its label beside Stop.
    const tool = sample("sample-input");
    const toolCard = await render(cardElement(tool, { compact: true, onOpen, onStop: () => {}, permissionButtons: permissionButtons(tool.permission!, "zh") }));
    expect(texts(hostByTestId(toolCard.root, "task-card-actions"))).toEqual(["停止", "打开"]);
    expect(texts(hostByTestId(toolCard.root, "task-card-question-actions"))).toEqual(["允许", "拒绝"]);
    expect(flat(byLabel(toolCard.root, "打开").props.style)).toMatchObject({ flexGrow: 1 });
    expect(flat(hostByTestId(toolCard.root, "task-card-stop").props.style)).toMatchObject({ flexGrow: 0 });
    await act(async () => toolCard.unmount());
    const question = { ...input, permission: { requestId: "q", kind: "question" as const, title: "Which database?", summary: null, actions: [], remaining: 0 } };
    const answer = await render(cardElement(question, { compact: true, onStop: () => {}, permissionButtons: permissionButtons(question.permission!, "zh") }));
    expect(texts(hostByTestId(answer.root, "task-card-actions"))).toEqual(["停止"]);
    expect(texts(hostByTestId(answer.root, "task-card-question-actions"))).toEqual(["去回答"]);
    expect(flat(hostByTestId(answer.root, "task-card-stop").props.style)).toMatchObject({ flexGrow: 0 });
    await act(async () => {
      const row = hostByTestId(answer.root, "task-card-actions");
      row.props.onLayout({ nativeEvent: { layout: { width: 320 } } });
      for (const label of row.findAll((node) => (node.type as unknown) === "Text" && typeof node.props.onLayout === "function")) {
        label.props.onLayout({ nativeEvent: { layout: { width: 40 } } });
      }
    });
    expect(flat(hostByTestId(answer.root, "task-card-stop").props.style)).toMatchObject({ width: 82, flexGrow: 0 });
    await act(async () => answer.unmount());

    // Without onOpen there is nothing to open.
    const none = await render(cardElement(sample("sample-done"), { compact: true, onOpen: undefined }));
    expect(none.root.findAll((node) => node.props.testID === "task-card-actions")).toEqual([]);
  });

  it("shows Stop only for a stoppable card with onStop, and its confirm state", async () => {
    const onStop = vi.fn();
    const card = sample("sample-child-1");
    const tree = await render(cardElement(card));
    expect(texts(tree.root)).not.toContain("停止");

    await act(async () => tree.update(cardElement({ ...card, stoppable: false }, { onStop })));
    expect(texts(tree.root)).not.toContain("停止");

    await act(async () => tree.update(cardElement(card, { onStop })));
    expect(texts(tree.root)).toContain("停止");

    await act(async () => tree.update(cardElement(card, { onStop, stopPhase: "confirming" as StopPhase })));
    const confirm = byLabel(tree.root, "确认停止");
    // Armed, the same outline with no fill: only the words change.
    expect(flat(confirm.props.style)).toMatchObject({ borderColor: "#d93636", backgroundColor: "transparent" });
    confirm.props.onPress();
    expect(onStop).toHaveBeenCalledWith(card, { withChildren: false });

    // Stopping: the rest label and outline, dimmed, a spinner where the icon was, no second press.
    await act(async () => tree.update(cardElement(card, { onStop, stopPhase: "stopping" as StopPhase })));
    expect(texts(tree.root)).not.toContain("停止中…");
    const stopping = byLabel(tree.root, "停止");
    expect(texts(stopping)).toEqual(["停止"]);
    expect(stopping.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(flat(stopping.props.style)).toMatchObject({ opacity: 0.6, backgroundColor: "transparent" });
    expect(icons(stopping)).not.toContain("Power");
    expect(hostByTestId(hostByTestId(tree.root, "task-card-stop-spinner"), "running-mark").children).toHaveLength(2);
    expect(stopping.findAll((node) => (node.type as unknown) === "ActivityIndicator")).toHaveLength(0);
  });

  it("shows Mark read only for a readable card with onRead, in Stop's shape, and holds it while pending", async () => {
    const onRead = vi.fn();
    const card: TaskCard = { ...sample("sample-unread"), readable: true };
    const tree = await render(cardElement(card));
    expect(texts(tree.root)).not.toContain("标为已读");

    await act(async () => tree.update(cardElement({ ...card, readable: false }, { onRead })));
    expect(texts(tree.root)).not.toContain("标为已读");

    await act(async () => tree.update(cardElement(card, { onRead })));
    const button = byLabel(tree.root, "标为已读");
    expect(icons(button)).toEqual(["CheckCheck"]);
    expect(flat(button.props.style)).toMatchObject({ height: 28, borderRadius: 6, borderWidth: 0.5 });
    button.props.onPress();
    expect(onRead).toHaveBeenCalledWith(card);

    await act(async () => tree.update(cardElement(card, { onRead, readPending: true })));
    const pending = byLabel(tree.root, "标为已读");
    expect(pending.props.disabled).toBe(true);
    expect(pending.props.accessibilityState).toMatchObject({ busy: true });
    // A spinner in the icon's place; the label stays as it was.
    expect(icons(pending)).toEqual([]);
    expect(pending.findAll((node) => node.props.testID === "task-card-read-spinner").length).toBeGreaterThan(0);
    expect(texts(pending)).toEqual(["标为已读"]);
    expect(flat(pending.props.style)).toMatchObject({ opacity: 0.6 });
    await act(async () => tree.unmount());
    renderer = null;

    // A phone puts it in the action bar, at Stop's touch size.
    const phone = await render(cardElement(card, { onRead, compact: true }));
    const bar = phone.root.find((node) => node.props.testID === "task-card-actions");
    expect(texts(bar)).toEqual(["标为已读", "打开"]);
    expect(flat(byLabel(bar, "标为已读").props.style)).toMatchObject({ flexGrow: 0 });
    expect(flat(byLabel(bar, "标为已读").props.style)).toMatchObject({ minHeight: 32, borderRadius: 7 });
  });

  it("draws Stop like the details sidebar's: a rounded rectangle led by Lucide's Power", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const square = (root: ReactTestInstance, label: string) =>
      byLabel(root, label).find((node) => (node.type as unknown) === "Icon" && node.props.name === "Power").props;
    const tree = await render(cardElement(sample("sample-running"), { onStop: () => {} }));
    expect(square(tree.root, "停止")).toMatchObject({ size: 13, color: tokens.danger });
    expect(flat(hostByTestId(tree.root, "task-card-stop").props.style)).toMatchObject({ height: 28, alignSelf: "center" });
    expect(flat(byLabel(tree.root, "停止").props.style)).toMatchObject({ height: 28, borderTopLeftRadius: 6, borderBottomLeftRadius: 6 });
    await act(async () => tree.update(cardElement(sample("sample-running"), { onStop: () => {}, stopPhase: "confirming" })));
    // Armed, the stop sign with an exclamation mark asks for the second press.
    expect(icons(byLabel(tree.root, "确认停止"))).toEqual(["OctagonAlert"]);
    expect(byLabel(tree.root, "确认停止").find((node) => (node.type as unknown) === "Icon").props.color).toBe(tokens.danger);
    // The parent's menu leads "stop only this" with the same icon.
    await act(async () => byLabel(tree.root, "停止选项").props.onPress());
    const [only] = tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem");
    expect(texts(only!)).toEqual(["仅停止此任务"]);
    expect(icons(only!)).toEqual(["Power"]);
    await act(async () => tree.unmount());
    renderer = null;

    const phone = await render(cardElement(sample("sample-child-1"), { onStop: () => {}, compact: true }));
    expect(square(phone.root, "停止")).toMatchObject({ size: 14, color: tokens.danger });
    expect(flat(hostByTestId(phone.root, "task-card-stop").props.style)).toMatchObject({ alignSelf: "center" });
  });

  it("keeps the stop control clear during a quick touch", async () => {
    const tree = await render(cardElement(sample("sample-running"), { onStop: () => {}, compact: true }));
    const stop = byLabel(tree.root, "停止");
    const options = byLabel(tree.root, "停止选项");
    const outline = () => flat(hostByTestId(tree.root, "task-card-stop-outline").props.style);
    expect(flat(hostByTestId(tree.root, "task-card-stop").props.style)).toMatchObject({ borderRadius: 7 });
    expect(flat(stop.props.style)).toMatchObject({ overflow: "hidden", backgroundColor: "transparent" });
    expect(flat(options.props.style)).toMatchObject({ overflow: "hidden", backgroundColor: "transparent" });
    await act(async () => { stop.props.onTouchStart(); stop.props.onPressIn(); stop.props.onPressOut(); });
    expect(flat(stop.props.style).backgroundColor).toBe("transparent");
    expect(flat(options.props.style).backgroundColor).toBe("transparent");
    expect(outline().borderRadius).toBe(7);
    expect(outline().boxShadow).toBeUndefined();
    await act(async () => stop.props.onTouchCancel());
    expect(flat(stop.props.style).backgroundColor).toBe("transparent");
    expect(outline().boxShadow).toBeUndefined();
    await act(async () => tree.unmount());
  });

  it("offers a parent with running children the stop-with-subtasks menu", async () => {
    const onStop = vi.fn();
    const card = sample("sample-running");
    const tree = await render(cardElement(card, { onStop }));
    await act(async () => byLabel(tree.root, "停止选项").props.onPress());
    expect(texts(tree.root)).toEqual(expect.arrayContaining(["仅停止此任务", "连同子任务一起停止", "2"]));
    await act(async () =>
      tree.root
        .find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityRole === "menuitem" && texts(node)[0] === "连同子任务一起停止")
        .props.onPress(),
    );
    expect(onStop).toHaveBeenCalledWith(card, { withChildren: true });
    await act(async () => tree.update(cardElement(card, { onStop, stopPhase: "confirming" })));
    expect(texts(tree.root)).toContain("确认停止全部");
  });

  it("expands the subtasks into rows that reveal and open each child", async () => {
    const onReveal = vi.fn();
    const onOpen = vi.fn();
    const tree = await render(cardElement(sample("sample-running"), { onReveal, onOpen }));
    await act(async () =>
      tree.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityState?.expanded === false).props.onPress(),
    );
    byLabel(tree.root, "Measure the sidebar ring 运行中").props.onPress();
    expect(onReveal).toHaveBeenCalledWith("sample-child-1", "sample-running");
    const list = hostByTestId(tree.root, "task-card-subtasks");
    // Each row: the agent's mark on the left, aligned with the title's first line, its status on the
    // corner in every state; no state words.
    for (const child of sample("sample-running").children) {
      const slot = hostByTestId(list, `subtask-status-${child.id}`);
      expect(slot.props.style).toMatchObject({ height: 18 });
      expect(slot.findAll((node) => typeof node.type === "string" && node.props.testID === `status-${child.status}`)).toHaveLength(1);
    }
    // A running child's start and timer below the title; a finished one's last turn and when.
    expect(texts(hostByTestId(list, "subtask-time-sample-child-1"))).toEqual([formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
    expect(texts(hostByTestId(list, "subtask-time-sample-child-2"))).toEqual([formatClockTime(NOW - 312_000, NOW), "5m 12s"]);
    expect(list.findAllByType(SubtaskMetadata)).toHaveLength(3);
    for (const word of ["运行中", "已完成", "待输入"]) expect(texts(list)).not.toContain(word);
  });

  it.each([true, false])("keeps subtask timing below the title without competing for its width (compact=%s)", async (compact) => {
    const running = sample("sample-running");
    const base = { ...running, children: running.children.map((child, index) => index === 0 ? { ...child, title: "f206r3 笔记编辑器与侧栏设置排版验证" } : child) };
    const onReveal = vi.fn();
    const onOpen = vi.fn();
    const tree = await render(cardElement(base, { compact, onReveal, onOpen }));
    await act(async () =>
      tree.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityState?.expanded === false).props.onPress(),
    );
    const list = hostByTestId(tree.root, "task-card-subtasks");
    for (const child of base.children) {
      const row = byLabel(list, `${child.title} ${cardStrings("zh").status[child.status]}`);
      const title = hostByTestId(row, `subtask-title-${child.id}`);
      const time = hostByTestId(row, `subtask-time-${child.id}`);
      const content = hostByTestId(row, `subtask-content-${child.id}`);
      expect(flat(content.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
      expect(flat(content.props.style).flexDirection).toBeUndefined(); // Native View defaults to column.
      expect(texts(content)[0]).toBe(child.title);
      expect(content.findAll((node) => node === title || node === time)).toHaveLength(2);
      expect(flat(title.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
      expect(title.props.numberOfLines).toBe(1);
      expect(title.props.ellipsizeMode).toBe("tail");
      expect(flat(hostByTestId(row, `subtask-status-${child.id}`).props.style).flexShrink).toBe(0);
      const open = byLabel(row, cardStrings("zh").openInWorkspace);
      const openStyle = flat(open.props.style);
      // On mobile/native the jump button is persistent and reserves space on the title line; metadata reaches the right edge.
      expect(openStyle).toMatchObject({ position: "absolute", top: 0, right: 0, flexShrink: 0 });
      expect(openStyle.height).toBe(flat(title.props.style).lineHeight);
      expect(flat(hostByTestId(row, `subtask-title-row-${child.id}`).props.style).marginRight).toBe(Number(openStyle.width) + 8);
      expect(flat(content.props.style).paddingRight).toBeUndefined();
      expect(flat(hostByTestId(content, `subtask-meta-${child.id}`).props.style).marginRight).toBeUndefined();
      expect(content.findAll((node) => node === open)).toHaveLength(1);
      row.props.onPress();
      expect(onReveal).toHaveBeenLastCalledWith(child.id, base.id);
    }
    if (compact) {
      byLabel(byLabel(list, `${base.children[0]!.title} ${cardStrings("zh").status[base.children[0]!.status]}`), cardStrings("zh").openInWorkspace).props.onPress();
      expect(onOpen).toHaveBeenCalledWith(base.children[0]!.id);
    }
  });

  it.each([true, false])("fills a subtask's second line with its model, effort, mode, context and live timing (compact=%s)", async (compact) => {
    const base = sample("sample-running");
    const child = base.children[0]!;
    let now = NOW;
    const clock = createTaskClock(() => now);
    const tree = await render(cardElement(base, { compact, now: undefined, clock }));
    await act(async () => hostByTestId(tree.root, "pill-subtasks").props.onPress());
    const meta = () => hostByTestId(tree.root, `subtask-meta-${child.id}`);
    expect(texts(meta())).toEqual(["Opus 4.7", "High", "Bypass", formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
    expect(flat(meta().props.style).flexWrap).toBe("nowrap");
    expect(icons(meta())).toEqual(["Brain", "ShieldOff", "Clock", "Hourglass"]);
    expect(hostByTestId(meta(), "context-ring")).toBeDefined();
    expect(meta().findByType(ContextRing).props.ratio).toBe(0.6);
    now += 1000;
    await act(async () => clock.tick());
    expect(texts(meta())).toContain("3m 1s");
    await act(async () => tree.update(cardElement({ ...base, children: [{ ...child, context: { usedTokens: 190_000, maxTokens: 200_000 }, status: "needs_input" }] }, { compact, now: NOW })));
    expect(texts(meta())).toContain("等待输入");
    expect(texts(meta()).some((text) => text.includes("上下文"))).toBe(false);
    expect(meta().findByType(ContextRing).props).toMatchObject({ ratio: 0.95, color: taskTokens(LIGHT).danger });
  });

  it.each([true, false])("omits absent subtask metadata and keeps a title-only child usable (compact=%s)", async (compact) => {
    const base = sample("sample-running");
    const child: TaskChild = { id: "sparse", title: "No metadata", status: "done" };
    const tree = await render(cardElement({ ...base, children: [child] }, { compact }));
    await act(async () => hostByTestId(tree.root, "pill-subtasks").props.onPress());
    expect(texts(hostByTestId(tree.root, "subtask-content-sparse"))).toEqual(["No metadata"]);
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "subtask-meta-sparse")).toHaveLength(0);
  });

  it("marks a subtask row's agent icon with its status in every state, archived as the muted box", async () => {
    const base = sample("sample-running");
    const kinds = ["running", "needs_input", "unread", "failed", "done", "archived"] as const;
    const children: TaskChild[] = kinds.map((status) => ({ ...base.children[2]!, id: `child-${status}`, title: status, status }));
    const tree = await render(cardElement({ ...base, children }));
    await act(async () =>
      tree.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityState?.expanded === false).props.onPress(),
    );
    const list = hostByTestId(tree.root, "task-card-subtasks");
    for (const status of kinds) {
      const slot = hostByTestId(list, `subtask-status-child-${status}`);
      expect(slot.findAll((node) => typeof node.type === "string" && node.props.testID === `status-${status}`)).toHaveLength(1);
    }
    expect(icons(hostByTestId(list, "subtask-status-child-done"))).toContain("CircleCheck");
    expect(icons(hostByTestId(list, "subtask-status-child-archived"))).toContain("Archive");
  });

  it("offers Mark read beside Open parent on a failed phone subagent", async () => {
    const card = { ...sample("sample-failed"), readable: true, subagent: { subtitle: null },
      parent: { id: "parent", title: "Parent", missing: false, archived: false } };
    const onRead = vi.fn();
    const tree = await render(cardElement(card, { compact: true, onRead, onOpen: vi.fn() }));
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["标为已读", "打开父任务"]);
    act(() => hostByTestId(tree.root, "task-card-read").props.onPress());
    expect(onRead).toHaveBeenCalledWith(card);
  });

  it("draws a provider subagent's row as Paseo's track, ending with a parent-tab arrow; a press on the row reveals its card", async () => {
    const base = sample("sample-running");
    const subagent: TaskChild = {
      id: "sub-1",
      title: "mac studio run check",
      status: "running",
      kind: "provider",
      subtitle: "general-purpose · Opus 5.5 · High · 132.8k tokens",
      subagentType: "general-purpose",
      provider: "claude",
      lane: "running",
      timing: base.children[0]!.timing,
    };
    const onReveal = vi.fn();
    const onOpen = vi.fn();
    const tree = await render(cardElement({ ...base, children: [...base.children, subagent] }, { onReveal, onOpen }));
    await act(async () =>
      tree.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityState?.expanded === false).props.onPress(),
    );
    const list = hostByTestId(tree.root, "task-card-subtasks");
    // Drawn without a hover: the button is what tells it from a child with a tab of its own.
    expect(texts(hostByTestId(list, "subtask-session-label-sub-1"))).toEqual(["会话内"]);
    expect(flat(hostByTestId(list, "subtask-title-row-sub-1").props.style).alignItems).toBe("center");
    expect(flat(hostByTestId(list, "subtask-session-label-sub-1").props.style).alignSelf).toBeUndefined();
    expect(flat(hostByTestId(list, "subtask-session-label-sub-1").props.style).borderRadius).toBe(3);
    expect(hostByTestId(list, "subtask-sub-1").props.accessibilityHint).toBe(cardStrings("zh").subagentCard);
    expect(hostByTestId(list, "subtask-title-sub-1").props.numberOfLines).toBe(1);
    expect(flat(hostByTestId(list, "subtask-title-sub-1").props.style)).toMatchObject({ flex: 1, minWidth: 0 });
    for (const child of base.children) expect(list.findAll((node) => node.props.testID === `subtask-session-label-${child.id}`)).toHaveLength(0);
    expect(icons(hostByTestId(list, "subtask-parent-tab-sub-1"))).toEqual(["CornerLeftUp"]);
    // Model, effort and timing use the same secondary components as ordinary subtasks.
    const facts = hostByTestId(list, "subtask-meta-sub-1");
    expect(texts(facts).slice(0, 2)).toEqual(["Opus 5.5", "High"]);
    expect(texts(facts).join(" ")).not.toContain("tokens");
    expect(icons(facts)).toEqual(["Brain", "Clock", "Hourglass"]);
    expect(hostByTestId(list, "subtask-status-sub-1").findByType(BrandMark).props.provider).toBe("claude");
    expect(texts(hostByTestId(list, "subtask-time-sub-1"))).toEqual([formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
    for (const child of base.children) expect(list.findAll((node) => node.props.testID === `subtask-parent-tab-${child.id}`)).toHaveLength(0);
    // The row reveals the subagent's card, naming the parent both for fallback and provider subagent disambiguation; the button opens the parent's tab.
    byLabel(tree.root, "mac studio run check 运行中").props.onPress();
    expect(onReveal).toHaveBeenCalledWith("sub-1", base.id, undefined, base.id);
    expect(onOpen).not.toHaveBeenCalled();
    byLabel(list, "在父任务的 tab 中打开").props.onPress();
    expect(onOpen).toHaveBeenCalledWith(base.id);
  });

  it("draws a provider subagent's card read-only: its facts line, no Stop, a press chooses it for the details", async () => {
    const base = sample("sample-running");
    const card: TaskCard = {
      ...base,
      id: "sub-1",
      title: "mac studio run check",
      model: null,
      modelLabel: null,
      thinkingLabel: null,
      context: null,
      usage: null,
      children: [],
      stoppable: false,
      parent: { id: base.id, title: base.title, missing: false, archived: false },
      subagent: { subtitle: "general-purpose · Opus 5.5 · High · 12.4k tokens", type: "general-purpose" },
    };
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    const onDetails = vi.fn();
    const onStop = vi.fn();
    const tree = await render(cardElement(card, { onOpen, onSelect, onDetails, onStop }));
    expect(texts(hostByTestId(tree.root, "task-card-session-label"))).toEqual(["会话内"]);
    // The type as the timeline's icon in place of its name; the screen reader still hears it.
    expect(texts(hostByTestId(tree.root, "pill-model"))).toContain("Opus 5.5 · High · 12.4k tokens");
    expect(icons(hostByTestId(tree.root, "pill-model"))).toEqual(["Shapes"]);
    expect(hostByTestId(tree.root, "pill-model").findByType(BrandMark).props.provider).toBe(card.provider);
    expect(hostByTestId(tree.root, "pill-model").props.accessibilityLabel).toBe(`${base.providerLabel} general-purpose · Opus 5.5 · High · 12.4k tokens`);
    // The facts line is not a model name to copy.
    expect(hostByTestId(tree.root, "pill-model").props.accessibilityRole).not.toBe("button");
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-stop")).toHaveLength(0);
    // Dashed: work inside its parent's session, not a task of its own; it keeps the resting shadow.
    const subStyle = flat(hostByTestId(tree.root, "task-card-sub-1").props.style);
    expect(subStyle).toMatchObject({ borderStyle: "dashed", borderWidth: 1 });
    expect(subStyle.boxShadow).not.toBe("none");
    await act(async () => byLabel(tree.root, "mac studio run check").props.onPress());
    // Chosen for the details as any card; Open goes through the board, which opens the parent's.
    expect(onSelect).toHaveBeenCalledWith(card);
    expect(onOpen).not.toHaveBeenCalled();
    // A subagent has no tab of its own, so its Open would be its parent's: Open parent alone.
    expect(texts(hostByTestId(tree.root, "task-card-control-row"))).toEqual(["打开父任务"]);
    await act(async () => byLabel(tree.root, "打开父任务").props.onPress());
    expect(onOpen).toHaveBeenCalledWith(base.id);
    // The phone's row too.
    await act(async () => tree.update(cardElement(card, { onOpen, onSelect, onDetails, onStop, compact: true })));
    expect(texts(hostByTestId(tree.root, "task-card-actions"))).toEqual(["打开父任务"]);
    await act(async () => tree.update(cardElement(card, { onOpen, onSelect, onDetails, onStop })));
    expect(texts(hostByTestId(tree.root, "task-card-meta-parent"))).toEqual([base.title]);
    // Its id is a tool call's: the menu copies no session ID.
    const keys = cardMenuSections(card, cardStrings("en"), { copy: () => {}, open: () => {}, children: 0 }).flatMap((section) => section.items.map((item) => item.key));
    expect(keys).toEqual(["open", "copy-title", "copy-workspace", "copy-project"]);
    const items = cardMenuSections(card, cardStrings("zh"), { copy: () => {}, open: () => {}, openParent: () => {}, revealParent: () => {}, children: 0 })[0]!.items;
    expect(items.map((item) => item.icon)).toEqual(["ArrowUpRight", "CornerLeftUp", "LocateFixed"]);
    const open = items.map((item) => item.label);
    expect(open).toEqual(["打开", "打开父任务", "显示父任务卡片"]);
  });

  it("opens an online remote task directly from the menu", () => {
    const host = { id: "studio", label: "Studio", online: true, local: false };
    const card = { ...sample("sample-running"), host, parent: null };
    const open = vi.fn();
    const items = cardMenuSections(card, cardStrings("zh"), { copy() {}, children: 0, open })[0]!.items;
    expect(items.map((item) => item.key)).toEqual(["open"]);
    items[0]!.onSelect?.();
    expect(open).toHaveBeenCalledOnce();
  });

  it("offers a single children-only menu action instead of an invalid self-stop", () => {
    const card = { ...sample("sample-running"), stoppable: false, waitingOnSubtasks: true };
    const stop = vi.fn();
    const sections = cardMenuSections(card, cardStrings("zh"), { copy() {}, stop, children: 2, childrenOnly: true });
    const items = sections.find((section) => section.key === "actions")!.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: "停止子任务", danger: true });
    expect(items[0]!.submenu).toBeUndefined();
    items[0]!.onSelect?.();
    expect(stop).toHaveBeenCalledWith(true);
  });

  it("lists the board filters a card can apply under Filter, each naming its value", () => {
    const card = sample("sample-running");
    const select = vi.fn();
    const sections = cardMenuSections(card, cardStrings("zh"), {
      copy: () => {},
      children: 0,
      filters: { state: { agent: true, workspace: false, project: false }, select },
    });
    const filter = sections.find((section) => section.key === "filter")!.items[0]!;
    expect(filter).toMatchObject({ label: "筛选", icon: "Filter" });
    const rows = filter.submenu![0]!.items;
    // Agent, project, then workspace. A card has no single label, so Labels is not a row.
    expect(rows.map((item) => [item.label, item.detail, item.checked])).toEqual([
      ["只看此 Agent", card.providerLabel, true],
      ["只看此项目", card.location.projectName, false],
      ["只看此工作区", card.location.workspaceTitle ?? card.location.workspaceName ?? card.location.branch, false],
    ]);
    rows[2]!.onSelect!();
    expect(select).toHaveBeenCalledWith("workspace");
    // A row whose value the card lacks is left out.
    const noProject = cardMenuSections(card, cardStrings("zh"), { copy: () => {}, children: 0, filters: { state: { agent: false, workspace: false, project: null }, select } });
    expect(noProject.find((section) => section.key === "filter")!.items[0]!.submenu![0]!.items.map((item) => item.key)).toEqual(["filter-agent", "filter-workspace"]);
    // Without the board's filters (a static preview), no Filter group.
    expect(cardMenuSections(card, cardStrings("zh"), { copy: () => {}, children: 0 }).some((section) => section.key === "filter")).toBe(false);
  });

  it("draws a provider subagent's pill as an agent's when its line names an effort but no model", async () => {
    const base = sample("sample-running");
    const card: TaskCard = {
      ...base,
      id: "sub-2",
      title: "Subagent",
      model: null,
      // As withSubagentCards reads "general-purpose · High · 518k tokens": the model is inherited, unnamed.
      modelLabel: null,
      thinkingLabel: "High",
      context: null,
      usage: null,
      children: [],
      stoppable: false,
      parent: { id: base.id, title: base.title, missing: false, archived: false },
      subagent: { subtitle: "general-purpose · High · 518k tokens", type: "general-purpose" },
    };
    const tree = await render(cardElement(card, {}));
    const pill = hostByTestId(tree.root, "pill-model");
    // The type's icon, the agent's name in the model's place, then the Brain-marked effort; no token count.
    expect(icons(pill)).toEqual(["Shapes", "Brain"]);
    expect(texts(pill).join("")).toBe(`${base.providerLabel}·High`);
    expect(pill.props.accessibilityLabel).toBe(`${base.providerLabel} general-purpose · High · 518k tokens`);
  });

  it("ends a subtask row that finished on another day with a short stamp, leaving the title room", async () => {
    const card = sample("sample-running");
    const child = card.children[2]!;
    child.timing = { ...child.timing!, lastTurnEndedAt: new Date(2026, 9, 19, 16, 57, 33).toISOString(), lastTurnMs: 60_000 };
    const tree = await render(cardElement(card, { now: new Date(2026, 9, 20, 12).getTime() }));
    await act(async () =>
      tree.root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityState?.expanded === false).props.onPress(),
    );
    expect(texts(hostByTestId(tree.root, "subtask-time-sample-child-3"))).toEqual(["1m · 10-19 16:57"]);
  });

  it.each([false, true])("scrolls expanded cards only beyond eight subtasks (compact=%s)", async (compact) => {
    const card = sample("sample-running");
    const children: TaskChild[] = Array.from({ length: 9 }, (_, i) => ({ ...card.children[0]!, id: `row-${i}` }));
    children[8] = { id: "sparse", title: "No metadata", status: "done" };
    const onReveal = vi.fn();
    const element = (count: number, factor = 1) => React.createElement(TasksTypographyScale, {
      factor, children: cardElement({ ...card, children: children.slice(0, count) }, {
        compact, subtasksExpanded: true, animated: false, onReveal,
      }),
    });
    const tree = await render(element(8));
    const scrolls = () => hostByTestId(tree.root, "task-card-subtasks").findAll((node) => String(node.type) === "ScrollView");
    expect(scrolls()).toHaveLength(0);
    for (const [factor, height] of [[1, 58], [1.5, 76]] as const) {
      await act(async () => tree.update(element(9, factor)));
      expect(scrolls()).toHaveLength(1);
      const scroll = scrolls()[0]!;
      expect(scroll.props).toMatchObject({ nestedScrollEnabled: true, showsVerticalScrollIndicator: true });
      const rightBleed = compact ? 13 : 11;
      expect(flat(hostByTestId(tree.root, "task-card-subtasks-panel").props.style).marginRight).toBe(-rightBleed);
      expect(flat(scroll.props.style)).toMatchObject({ maxHeight: 8 * height, marginLeft: -6, marginRight: -rightBleed });
      expect(flat(scroll.props.contentContainerStyle)).toMatchObject({ paddingLeft: 6, paddingRight: rightBleed });
      expect(scroll.findAllByType(SubtaskRow).map((row) => row.props.child.id)).toEqual(children.map((child) => child.id));
      for (const child of children) expect(flat(hostByTestId(scroll, `subtask-${child.id}`).props.style).minHeight).toBe(height);
    }
    await act(async () => hostByTestId(tree.root, "subtask-sparse").props.onPress());
    expect(onReveal).toHaveBeenCalledWith("sparse", card.id);
    await act(async () => tree.update(element(8)));
    expect(scrolls()).toHaveLength(0);
    expect(tree.root.findAllByType(SubtaskRow)).toHaveLength(8);
    expect(tree.root.findAll((node) => typeof node.type === "string" && (node.props.testID === "task-card-subtasks-fade-top" || node.props.testID === "task-card-subtasks-fade-bottom"))).toHaveLength(0);
  });

  it("shows top and bottom edge fades for subtasks beyond eight items and updates on scroll", async () => {
    const card = sample("sample-running");
    const children: TaskChild[] = Array.from({ length: 11 }, (_, i) => ({ ...card.children[0]!, id: `sub-${i}` }));
    const rowH = 58;
    const tree = await render(cardElement({ ...card, children }, {
      language: "en",
      subtasksExpanded: true,
      animated: false,
    }));
    const topFade = () => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtasks-fade-top");
    const bottomFade = () => tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-subtasks-fade-bottom");
    const scroll = () => hostByTestId(tree.root, "task-card-subtasks-scroll");

    expect(topFade()).toHaveLength(0);
    expect(bottomFade()).toHaveLength(1);

    await act(async () => scroll().props.onScroll({
      nativeEvent: {
        contentOffset: { y: 2 * rowH },
        layoutMeasurement: { height: 8 * rowH },
        contentSize: { height: 11 * rowH },
      },
    }));
    expect(topFade()).toHaveLength(1);
    expect(bottomFade()).toHaveLength(1);

    await act(async () => scroll().props.onScroll({
      nativeEvent: {
        contentOffset: { y: 3 * rowH },
        layoutMeasurement: { height: 8 * rowH },
        contentSize: { height: 11 * rowH },
      },
    }));
    expect(topFade()).toHaveLength(1);
    expect(bottomFade()).toHaveLength(0);
  });

  it.each([false, true])("prepares native subtask layout before updating board expansion (expanded=%s)", async (expanded) => {
    const card = sample("sample-running");
    const onSubtasksExpandedChange = vi.fn((id: string, next: boolean) => {
      expect(id).toBe(card.id);
      expect(next).toBe(!expanded);
      expect(motion.layouts).toHaveBeenCalledExactlyOnceWith({
        duration: expanded ? 140 : 180,
        update: { type: "easeOut" },
      });
    });
    const tree = await render(cardElement(card, { compact: true, animated: true, subtasksExpanded: expanded, onSubtasksExpandedChange }));
    expect(motion.layouts).not.toHaveBeenCalled();
    await act(async () => hostByTestId(tree.root, "pill-subtasks").props.onPress());
    expect(onSubtasksExpandedChange).toHaveBeenCalledOnce();
  });

  it.each(["reduced", "static"])("does not prepare a native subtask transition for %s motion", async (mode) => {
    motion.reduced = mode === "reduced";
    const onSubtasksExpandedChange = vi.fn();
    const tree = await render(cardElement(sample("sample-running"), {
      animated: mode !== "static", subtasksExpanded: false, onSubtasksExpandedChange,
    }));
    try {
      if (mode === "reduced") await act(async () => motion.reduceListeners.forEach((listener) => listener(true)));
      await act(async () => hostByTestId(tree.root, "pill-subtasks").props.onPress());
      expect(onSubtasksExpandedChange).toHaveBeenCalledOnce();
      expect(motion.layouts).not.toHaveBeenCalled();
    } finally {
      await act(async () => motion.reduceListeners.forEach((listener) => listener(false)));
    }
  });

  it("counts subtasks by status icon in the pill, without words", async () => {
    const tree = await render(cardElement(sample("sample-running")));
    const pill = hostByTestId(tree.root, "pill-subtasks");
    expect(icons(pill)[0]).toBe("Network");
    const groups = pill.findAll((node) => typeof node.type === "string" && String(node.props.testID ?? "").startsWith("subtask-count-"));
    expect(groups.map((group) => [group.props.testID, texts(group)])).toEqual([
      ["subtask-count-running", ["2"]],
      ["subtask-count-done", ["1"]],
    ]);
    expect(hostByTestId(groups[0]!, "status-running")).toBeDefined();
    expect(hostByTestId(groups[1]!, "status-done")).toBeDefined();
    expect(pill.props.accessibilityLabel).toBe("3 个子任务：2 运行中 · 1 已完成");
  });
});

describe("TaskCardView memo", () => {
  const onReveal = () => {};
  const standard = fields("standard");
  const none: PermissionButton[] = [];
  const base = (card: TaskCard, now: number): TaskCardViewProps => ({
    card,
    fields: standard,
    theme: LIGHT,
    compact: false,
    permissionButtons: none,
    stopPhase: "idle",
    focused: false,
    highlighted: false,
    now,
    onReveal,
  });

  it("re-renders on a tick only when the timer text changes", () => {
    const running = sample("sample-running");
    expect(sameCardProps(base(running, NOW), base(running, NOW + 1000))).toBe(false);
    const done = sample("sample-done");
    expect(sameCardProps(base(done, NOW), base(done, NOW + 1000))).toBe(true);
    expect(sameCardProps(base(done, NOW), base(done, NOW + 60_000))).toBe(false);
    const quiet = { ...base(running, NOW), fields: fields("standard", { timer: false }) };
    expect(sameCardProps(quiet, { ...quiet, now: NOW + 5000 })).toBe(true);
    expect(sameCardProps(base(done, NOW), { ...base(done, NOW), highlighted: true })).toBe(false);
  });

  it("leaves a tick of the board's clock to the timer text", async () => {
    let time = NOW;
    const clock = createTaskClock(() => time);
    const running = sample("sample-running");
    const props: TaskCardViewProps = { ...base(running, NOW), now: undefined, clock, language: "en" };
    // Same props across ticks: the memo never lets a tick through to the card.
    expect(sameCardProps(props, { ...props })).toBe(true);
    const tree = await render(React.createElement(TaskCardView, props));
    expect(texts(tree.root)).toContain("12m 30s");
    time = NOW + 1000;
    act(() => clock.tick());
    expect(texts(tree.root)).toContain("12m 31s");
    expect(texts(tree.root)).not.toContain("12m 30s");
  });
});

describe("useTime", () => {
  it("re-renders a reader only when what it selects changes", async () => {
    let time = NOW;
    const clock = createTaskClock(() => time);
    const seen: string[] = [];
    function Minutes() {
      const minutes = useTime({ clock }, (now) => String(Math.floor(now / 60_000)));
      seen.push(minutes);
      return null;
    }
    await render(React.createElement(Minutes));
    for (let step = 1; step <= 59; step += 1) {
      time = NOW + step * 1000;
      act(() => clock.tick());
    }
    expect(seen).toHaveLength(1);
    time = NOW + 60_000;
    act(() => clock.tick());
    expect(seen).toHaveLength(2);
  });

  it("holds a fixed instant, and the mount time without a clock", async () => {
    const seen: number[] = [];
    function Probe(props: { now?: number }) {
      seen.push(useTime(props, (now) => now));
      return null;
    }
    await render(React.createElement(Probe, { now: NOW }));
    expect(seen.at(-1)).toBe(NOW);
    await act(async () => renderer!.update(React.createElement(Probe, {})));
    const mounted = seen.at(-1)!;
    expect(Math.abs(mounted - Date.now())).toBeLessThan(1000);
  });
});

describe("TaskDetailCards", () => {
  beforeEach(() => {
    clipboard.copyText.mockClear();
    clipboard.show.mockClear();
    clipboard.error.mockClear();
    folder.reveal.mockReset();
    folder.reveal.mockResolvedValue({ revealed: "/repo", error: null });
    resetSectionChoices();
  });

  const details = (card: TaskCard, more: Record<string, unknown> = {}, language: "zh" | "en" = "zh") =>
    React.createElement(TaskDetailCards, { card, theme: LIGHT, now: NOW, language, strings: BOARD_STRINGS[language].sidebar, ...more });

  it.each([
    ["zh", 2, "等待 2 项完成"],
    ["en", 1, "Waiting on 1 item"],
  ] as const)("shares the waiting count between the card and details without adding its children (%s)", async (language, waitingOn, expected) => {
    const card: TaskCard = { ...sample("sample-done"), lane: "running", status: "running", waitingOnSubtasks: true, children: sample("sample-running").children, waitingOn };
    const tree = await render(cardElement(card, { language, compact: true }));
    expect(hostByTestId(tree.root, `task-card-${card.id}`).props.accessibilityHint).toBe(expected);
    // The card's footer says it too, before its timer, as the details' status line does: a phone has no hover.
    expect(texts(hostByTestId(tree.root, "task-card-timer"))).toEqual([`${expected} · 5m 12s`]);
    await act(async () => tree.update(details(card, { touch: true }, language)));
    expect(texts(hostByTestId(tree.root, "detail-status-row"))).toEqual([cardStrings(language).status.running, `${expected} · 5m 12s`]);
  });

  it("hides the waiting count behind a higher-priority status or a manual stop", async () => {
    const settled = { ...sample("sample-done"), waitingOn: 2 };
    const tree = await render(details(settled));
    const status = () => texts(hostByTestId(tree.root, "detail-status-row")).join(" ");
    expect(status()).toContain("等待 2 项完成");
    for (const id of ["sample-running", "sample-input", "sample-failed", "sample-stopped", "sample-archived"]) {
      const card = previewSampleCards(NOW).find((item) => item.id === id)!;
      await act(async () => tree.update(details({ ...card, waitingOn: 2 })));
      expect(status(), id).not.toContain("等待 2 项完成");
    }
  });

  it("uses identical shared rows in expanded cards, the sidebar and the mobile sheet", async () => {
    await act(async () => seedMarkBitmaps({ "lobe:codex": MARK_BITMAPS["lobe:codex"]!, "lobe:claude": MARK_BITMAPS["lobe:claude"]! }));
    const base = sample("sample-running");
    const provider: TaskChild = { ...base.children[0]!, id: "provider", kind: "provider", subtitle: "general-purpose · High · 132.8k tokens", subagentType: "general-purpose", modelLabel: null, thinkingLabel: null, modeLabel: null, context: null };
    const card = { ...base, children: [...base.children, provider] };
    const onOpen = vi.fn();
    const surfaces = [
      cardElement(card, { subtasksExpanded: true, onOpen }),
      details(card, { touch: false, scrollBody: true, onOpen, onJump: vi.fn() }),
      details(card, { touch: true, onOpen, onJump: vi.fn() }),
    ];
    const layouts: unknown[] = [];
    for (const surface of surfaces) {
      const tree = await render(surface);
      const rows = tree.root.findAllByType(SubtaskRow);
      expect(rows.map((row) => row.props.child.id).sort()).toEqual(card.children.map((child) => child.id).sort());
      expect(texts(rows.find((row) => row.props.child.id === "provider")!.find((node) => typeof node.type === "string" && node.props.testID?.includes("session-label-provider")))).toEqual(["会话内"]);
      expect(rows.filter((row) => row.props.child.id !== "provider").every((row) => row.findAll((node) => typeof node.type === "string" && node.props.testID?.includes("session-label")).length === 0)).toBe(true);
      // Native surfaces all use the same touch targets, even a wide tablet sidebar.
      expect(rows.every((row) => row.props.touch)).toBe(true);
      const byId = card.children.map((child) => {
        const row = rows.find((candidate) => candidate.props.child.id === child.id)!;
        expect(row.findAllByType(SubtaskMetadata)).toHaveLength(1);
        const mark = row.findByType(ChildMark);
        expect(mark.props.child.provider).toBe(child.provider);
        const brand = mark.find((node) => (node.type as unknown) === "Image");
        expect(brand.props.source.uri).toBe(MARK_BITMAPS[`lobe:${child.provider}`]);
        expect(flat(brand.props.style)).toMatchObject({ width: 14, height: 14 });
        // The status shares the identity mark's frame, overlapping its bottom-right corner.
        expect(mark.findAll((node) => typeof node.type === "string" && flat(node.props.style).position === "absolute" && flat(node.props.style).right === -5 && flat(node.props.style).bottom === -5)).toHaveLength(1);
        return row.findAll((node) => typeof node.type === "string").map((node) => ({
          type: node.type,
          style: flat(node.props.style),
          lines: node.props.numberOfLines,
          icon: node.props.name,
        }));
      });
      layouts.push(byId);
      await act(async () => tree.unmount());
    }
    expect(layouts[1]).toEqual(layouts[0]);
    expect(layouts[2]).toEqual(layouts[0]);
  });

  it.each([
    { type: "Explore", icon: "Search", provider: "claude" },
    { type: "Plan", icon: "ListChecks", provider: "claude" },
    { type: "general-purpose", icon: "Shapes", provider: "claude" },
    { type: "custom-reviewer", icon: "Bot", provider: "codex" },
  ])("keeps the provider subagent's $type tool icon below its agent mark in every surface", async ({ type, icon, provider }) => {
    const base = sample("sample-running");
    for (const status of ["running", "failed"] as const) {
      const child: TaskChild = { ...base.children[0]!, provider, kind: "provider", subagentType: type, subtitle: null, status, lane: status === "running" ? "running" : "review", modelLabel: null, thinkingLabel: null, modeLabel: null, context: null };
      const card = { ...base, children: [child] };
      for (const element of [cardElement(card, { subtasksExpanded: true }), details(card, { touch: false }), details(card, { touch: true })]) {
        const tree = await render(element);
        const row = tree.root.findByType(SubtaskRow);
        const mark = row.findByType(ChildMark);
        expect(mark.findByType(BrandMark).props).toMatchObject({ provider: child.provider, size: 14, mono: taskTokens(LIGHT).foregroundMuted });
        expect(icons(mark)).not.toContain(icon);
        expect(hostByTestId(mark, `status-${status}`)).toBeDefined();
        expect(icons(row.findByType(SubtaskMetadata))).toContain(icon);
        await act(async () => row.findByType(SubtaskMetadata).find((node) => typeof node.type === "string" && !!node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 180 } } }));
        expect(icons(row.findByType(SubtaskMetadata))).toContain(icon);
        await act(async () => tree.unmount());
      }
    }
  });

  it.each(["card", "sidebar", "sheet"] as const)("hides optional running metadata only in a narrow column and restores it (%s)", async (surface) => {
    const base = sample("sample-running");
    const child = { ...base.children[0]!, provider: "codex", modeLabel: "Full Access" };
    const card = { ...base, children: [child] };
    const tree = await render(surface === "card"
      ? cardElement(card, { subtasksExpanded: true })
      : details(card, { touch: surface === "sheet", scrollBody: surface === "sidebar", onOpen: vi.fn(), onJump: vi.fn() }));
    const prefix = surface === "card" ? "subtask" : "detail-subtask";
    const meta = () => hostByTestId(tree.root, `${prefix}-meta-${child.id}`);
    const resize = async (width: number) => act(async () => meta().props.onLayout({ nativeEvent: { layout: { width, height: 40 } } }));
    await resize(400);
    expect(texts(meta())).toContain("Full Access");
    expect(icons(meta())).toEqual(["Brain", "ShieldOff", "Clock", "Hourglass"]);
    await resize(240);
    expect(texts(meta())).toEqual([child.modelLabel, child.thinkingLabel]);
    expect(icons(meta())).toEqual(["Brain", "ShieldOff"]);
    expect(meta().findAll((node) => typeof node.type === "string" && node.props.accessibilityLabel === "Full Access" && node.props.accessible === true)).toHaveLength(1);
    expect(meta().findByType(ContextRing).props.ratio).toBe(0.6);
    expect(hostByTestId(tree.root, `${prefix}-status-${child.id}`).findAllByType(ChildMark)).toHaveLength(1);
    expect(hostByTestId(tree.root, `${prefix}-title-${child.id}`).props.numberOfLines).toBe(1);
    await resize(241);
    expect(texts(meta())).toContain("Full Access");
    expect(icons(meta())).toEqual(["Brain", "ShieldOff", "Clock", "Hourglass"]);
  });

  it("keeps measuring a runtime-only row while its secondary information is hidden", async () => {
    const base = sample("sample-running");
    const child: TaskChild = { id: "runtime-only", title: "Only runtime", status: "running", lane: "running", timing: base.children[0]!.timing };
    const tree = await render(details({ ...base, children: [child] }));
    const meta = () => hostByTestId(tree.root, "detail-subtask-meta-runtime-only");
    await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 180, height: 40 } } }));
    expect(texts(meta())).toEqual([]);
    await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 400, height: 0 } } }));
    expect(texts(meta())).toEqual([formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
  });

  it.each([
    ["medium", "m"], ["Medium", "m"], ["high", "h"], ["High", "h"],
    ["Xhigh", "xh"], ["xhigh", "xh"], ["Extra High", "xh"], ["Low", "l"],
    ["None", "n"], ["Minimal", "min"], ["Max", "max"], ["Custom effort", "Custom effort"],
    [" MEDIUM ", "m"], ["constructor", "constructor"],
  ])("abbreviates subtask thinking labels while keeping card and details pills in full (%s)", async (thinkingLabel, expected) => {
    const base = sample("sample-running");
    const child = { ...base.children[0]!, thinkingLabel };
    const card = { ...base, children: [child] };
    for (const surface of ["card", "sidebar", "sheet"]) {
      const tree = await render(surface === "card"
        ? cardElement(card, { subtasksExpanded: true })
        : details(card, { touch: surface === "sheet" }));
      const prefix = surface === "card" ? "subtask" : "detail-subtask";
      const meta = () => hostByTestId(tree.root, `${prefix}-meta-${child.id}`);
      expect(texts(meta())).toContain(thinkingLabel);
      await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
      await act(async () => hostByTestId(tree.root, `${prefix}-meta-measure-${child.id}`).props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
      expect(texts(meta())).toContain(expected);
      expect(icons(meta())).toContain("Brain");
      if (expected !== thinkingLabel) {
        expect(texts(meta())).not.toContain(thinkingLabel);
        expect(meta().findAll((node) => typeof node.type === "string" && node.props.accessible === true && node.props.accessibilityLabel === thinkingLabel)).toHaveLength(1);
      }
      await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 400 } } }));
      expect(texts(meta())).toContain(thinkingLabel);
      await act(async () => tree.unmount());
    }
    for (const compact of [false, true]) {
      const parent = { ...base, thinkingLabel, children: [] };
      const combined = await render(cardElement(parent, { compact }));
      expect(texts(hostByTestId(combined.root, "agent-pill-thinking"))).toEqual([thinkingLabel]);
      expect(hostByTestId(combined.root, "pill-model").props.accessibilityLabel).toContain(thinkingLabel);
      await act(async () => combined.unmount());
      if (!compact) {
        const separate = await render(cardElement(parent, { fields: fields("standard", { provider: false, model: false }) }));
        expect(texts(hostByTestId(separate.root, "pill-thinking"))).toEqual([thinkingLabel]);
        await act(async () => separate.unmount());
      }
      const detail = await render(details(parent, { touch: compact }));
      expect(texts(hostByTestId(detail.root, "detail-thinking"))).toEqual([thinkingLabel]);
      await act(async () => detail.unmount());
    }
  });

  it.each(["card", "sidebar", "sheet"] as const)("omits unread text at every width and folds permission text to keep one metadata line (%s)", async (surface) => {
    for (const language of ["zh", "en"] as const) {
      for (const modeLabel of ["Full Access", "Default Permissions", "Bypass", "Allow All", "Plan Mode", "Custom permissions"]) {
        const base = sample("sample-running");
        const child: TaskChild = { ...base.children[0]!, title: "Child layout", status: "unread", lane: "review", modeLabel };
        const card = { ...base, children: [child] };
        const tree = await render(surface === "card"
          ? cardElement(card, { language, subtasksExpanded: true })
          : details(card, { touch: surface === "sheet", scrollBody: surface === "sidebar" }, language));
        const prefix = surface === "card" ? "subtask" : "detail-subtask";
        const meta = () => hostByTestId(tree.root, `${prefix}-meta-${child.id}`);
        const words = cardStrings(language);
        const resize = async (width: number) => act(async () => meta().props.onLayout({ nativeEvent: { layout: { width } } }));
        for (const width of [0, 241, 240, 180, 400]) {
          await resize(width);
          const narrow = width > 0 && width <= 240;
          const folded = narrow;
          expect(texts(meta()).includes(modeLabel)).toBe(!folded);
          expect(texts(meta())).not.toContain(words.details.subtaskUnread);
          expect(hostByTestId(tree.root, `${prefix}-${child.id}`).props.accessibilityLabel).toBe(`Child layout ${words.status.unread}`);
          expect(hostByTestId(tree.root, `${prefix}-status-${child.id}`).findAll((node) => typeof node.type === "string" && node.props.testID === "status-unread")).toHaveLength(1);
          expect(icons(meta())).toContain(modeIcon(child.provider!, modeLabel));
          expect(meta().findByType(ContextRing).props.ratio).toBe(0.6);
          expect(hostByTestId(meta(), `${prefix}-time-${child.id}`)).toBeDefined();
          expect(flat(meta().props.style).flexWrap).toBe("nowrap");
          expect(flat(hostByTestId(meta(), `${prefix}-time-${child.id}`).props.style).flexWrap).toBe("nowrap");
          expect(meta().findAll((node) => (node.type as unknown) === "Text").every((node) => node.props.numberOfLines === 1)).toBe(true);
          if (folded) {
            const mode = meta().find((node) => typeof node.type === "string" && node.props.accessibilityLabel === modeLabel && node.props.accessible === true);
            expect(flat(mode.props.style)).toMatchObject({ minWidth: 12, flexShrink: 0, gap: 0 });
          }
        }
        // A wide column can still overflow with long labels or timing.
        await resize(300);
        const probe = () => hostByTestId(tree.root, `${prefix}-meta-measure-${child.id}`);
        await act(async () => probe().props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
        expect(texts(meta())).not.toContain(words.details.subtaskUnread);
        expect(texts(meta())).not.toContain(modeLabel);
        await resize(400);
        expect(texts(meta())).not.toContain(words.details.subtaskUnread);
        expect(texts(meta())).toContain(modeLabel);
        await act(async () => tree.unmount());
      }
    }
  });

  it.each(["zh", "en"] as const)("omits an unread-only metadata line while keeping its accessible status (%s)", async (language) => {
    const child: TaskChild = { id: "unread-only", title: "Child layout", status: "unread" };
    const card = { ...sample("sample-running"), children: [child] };
    for (const surface of ["card", "sidebar", "sheet"]) {
      for (const ui of [14, 21]) {
        const theme = { ...LIGHT, typography: { fontSize: { ui } } };
        const tree = await render(React.createElement(TasksTypography, {
          theme,
          children: surface === "card"
            ? cardElement(card, { language, subtasksExpanded: true })
            : details(card, { touch: surface === "sheet" }, language),
        }));
        const prefix = surface === "card" ? "subtask" : "detail-subtask";
        expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === `${prefix}-meta-unread-only`)).toHaveLength(0);
        expect(texts(hostByTestId(tree.root, `${prefix}-content-unread-only`))).toEqual([child.title]);
        expect(hostByTestId(tree.root, `${prefix}-unread-only`).props.accessibilityLabel).toBe(`${child.title} ${cardStrings(language).status.unread}`);
        await act(async () => tree.unmount());
      }
    }
  });

  it("keeps overflowing permission text folded across clock ticks and invalidates measurements when labels change", async () => {
    let now = NOW;
    const clock = createTaskClock(() => now);
    const base = sample("sample-running");
    const child = { ...base.children[0]!, modeLabel: "Full Access" };
    const element = (modelLabel = child.modelLabel) => details({ ...base, children: [{ ...child, modelLabel }] }, { now: undefined, clock });
    const tree = await render(element());
    const meta = () => hostByTestId(tree.root, `detail-subtask-meta-${child.id}`);
    const probe = () => hostByTestId(tree.root, `detail-subtask-meta-measure-${child.id}`);
    await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 300 } } }));
    await act(async () => probe().props.onLayout({ nativeEvent: { layout: { width: 390 } } }));
    expect(texts(meta())).not.toContain("Full Access");
    now += 1000;
    await act(async () => clock.tick());
    expect(texts(meta())).not.toContain("Full Access");
    expect(texts(meta())).toContain("3m 1s");
    await act(async () => tree.update(element("Short model")));
    await act(async () => probe().props.onLayout({ nativeEvent: { layout: { width: 280 } } }));
    expect(texts(meta())).toContain("Full Access");
  });

  it("measures full thinking labels without a mode and restores them across width and font changes", async () => {
    const child: TaskChild = { id: "effort-only", title: "Effort", status: "done", thinkingLabel: "Medium" };
    const card = { ...sample("sample-running"), children: [child] };
    const element = (ui: number) => {
      const theme = { ...LIGHT, typography: { fontSize: { ui } } };
      return React.createElement(TasksTypography, { theme, children: details(card) });
    };
    const tree = await render(element(14));
    const meta = () => hostByTestId(tree.root, "detail-subtask-meta-effort-only");
    const probe = () => hostByTestId(tree.root, "detail-subtask-meta-measure-effort-only");
    const resize = async (width: number) => act(async () => meta().props.onLayout({ nativeEvent: { layout: { width } } }));
    const measure = async (width: number) => act(async () => probe().props.onLayout({ nativeEvent: { layout: { width } } }));
    await measure(80);
    await resize(0);
    expect(texts(meta())).toEqual(["Medium"]);
    await resize(80);
    expect(texts(meta())).toEqual(["Medium"]);
    await resize(79);
    expect(texts(meta())).toEqual(["m"]);
    // The probe keeps the full label while the visible row uses its abbreviation.
    expect(probe().findAll((node) => (node.type as unknown) === "Text").map((node) => node.children.join(""))).toEqual(["Medium"]);
    await resize(80);
    expect(texts(meta())).toEqual(["Medium"]);
    await act(async () => tree.update(element(21)));
    await measure(120);
    expect(texts(meta())).toEqual(["m"]);
    await act(async () => tree.update(element(14)));
    await measure(80);
    expect(texts(meta())).toEqual(["Medium"]);
  });

  it.each(["failed", "done"] as const)("preserves attention and finished timing in a narrow single-line row (%s)", async (status) => {
    const base = sample("sample-running");
    const child: TaskChild = { ...base.children[2]!, status, lane: status === "failed" ? "review" : "done", modeLabel: "Bypass" };
    const tree = await render(details({ ...base, children: [child] }));
    const meta = () => hostByTestId(tree.root, `detail-subtask-meta-${child.id}`);
    const timeId = `detail-subtask-time-${child.id}`;
    const before = texts(hostByTestId(meta(), timeId));
    await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 180 } } }));
    expect(texts(hostByTestId(meta(), timeId))).toEqual(before);
    expect(texts(meta())).not.toContain("Bypass");
    expect(icons(meta())).toContain("ShieldOff");
    expect(before.length).toBeGreaterThan(0);
    if (status === "failed") expect(texts(meta())).toContain(cardStrings("zh").details.subtaskFailed);
  });

  it.each(["Full Access", "Plan Mode", "Bypass"])("preserves waiting time and attention status in a narrow row (%s)", async (modeLabel) => {
    const base = sample("sample-running");
    const child = { ...base.children[0]!, status: "needs_input" as const, lane: "needs_input" as const, modeLabel };
    const tree = await render(details({ ...base, children: [child] }));
    const meta = () => hostByTestId(tree.root, `detail-subtask-meta-${child.id}`);
    await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 180, height: 40 } } }));
    expect(texts(meta())).toContain("等待输入");
    expect(icons(meta())).toContain("Clock");
    expect(meta().findByType(ContextRing).props.ratio).toBe(0.6);
    expect(texts(meta())).not.toContain(modeLabel);
    expect(icons(meta())).toContain(modeIcon(child.provider!, modeLabel));
    expect(meta().findAll((node) => typeof node.type === "string" && node.props.accessible === true && node.props.accessibilityLabel === modeLabel)).toHaveLength(1);
  });

  it("adapts the width threshold when the host font changes without another layout event", async () => {
    const base = sample("sample-running");
    const child = { ...base.children[0]!, modeLabel: "Full Access" };
    const element = (ui: number) => {
      const theme = { ...LIGHT, typography: { fontSize: { ui } } };
      return React.createElement(TasksTypography, { theme, children: details({ ...base, children: [child] }) });
    };
    const tree = await render(element(14));
    const meta = () => hostByTestId(tree.root, `detail-subtask-meta-${child.id}`);
    await act(async () => meta().props.onLayout({ nativeEvent: { layout: { width: 300, height: 40 } } }));
    expect(texts(meta())).toContain("Full Access");
    await act(async () => tree.update(element(21)));
    expect(texts(meta())).not.toContain("Full Access");
    await act(async () => tree.update(element(14)));
    expect(texts(meta())).toContain("Full Access");
  });

  it("ticks the header's turn clock each second with the board's clock", async () => {
    let time = NOW;
    const clock = createTaskClock(() => time);
    const tree = await render(details(sample("sample-running"), { now: undefined, clock }));
    expect(texts(hostByTestId(tree.root, "detail-header"))).toContain("本轮 12:30");
    expect(texts(hostByTestId(tree.root, "detail-turn"))).toContain("12:30");
    time = NOW + 1000;
    act(() => clock.tick());
    expect(texts(hostByTestId(tree.root, "detail-header"))).toContain("本轮 12:31");
    expect(texts(hostByTestId(tree.root, "detail-turn"))).toContain("12:31");
  });

  it("shows a scrollbar on the scrolling sections that keeps clear of the text", async () => {
    const sectionPad = (root: ReactTestInstance) => {
      const section = hostByTestId(root, "detail-usage");
      const [divider, body] = section.children as ReactTestInstance[];
      return { divider: flat(divider!.props.style), body: flat(body!.props.style) };
    };
    const native = await render(details(sample("sample-done"), { scrollBody: true }));
    expect(hostByTestId(native.root, "detail-body-scroll").props.showsVerticalScrollIndicator).toBe(true);
    expect(sectionPad(native.root)).toMatchObject({ divider: { marginLeft: 16, marginRight: 16 }, body: { paddingLeft: 10, paddingRight: 10 } });
    await act(async () => native.unmount());
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    try {
      const web = await render(details(sample("sample-done"), { scrollBody: true }));
      const scroll = hostByTestId(web.root, "detail-body-scroll");
      expect(scroll.props).toMatchObject({ showsVerticalScrollIndicator: true, dataSet: { bcdetails: "inset" } });
      // The scrollbar's 6 gutter comes out of the right padding: the text keeps the header's edge.
      expect(sectionPad(web.root)).toMatchObject({ divider: { marginLeft: 16, marginRight: 10 }, body: { paddingLeft: 10, paddingRight: 4 } });
      expect(flat(hostByTestId(web.root, "detail-header").props.style)).toMatchObject({ paddingLeft: 16, paddingRight: 16 });
      await act(async () => web.unmount());
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
    renderer = null;
  });

  it("leaves the session's tokens out of the running turn when none are read", async () => {
    const tree = await render(details(sample("sample-running"), { sessionTokens: null }));
    expect(texts(hostByTestId(tree.root, "detail-turn"))).toEqual(["本轮计时", "12:30", "上一轮 18m", "上下文", "86%", "172k / 200k"]);
    expect(tree.root.findAll((node) => node.props.testID === "detail-turn-tokens")).toHaveLength(0);
    // The timer beside the context, its ring at full size.
    expect(flat(hostByTestId(tree.root, "detail-context").props.style)).toMatchObject({ flex: 1, flexDirection: "row", borderLeftWidth: 1 });
    expect(tree.root.findAll((node) => (node.type as { name?: string }).name === "ProgressRing")[0]!.props).toMatchObject({ size: 44 });
  });

  it("frames the sidebar chart tips in the card tip chrome", async () => {
    for (const theme of [LIGHT, DARK]) {
      const tokens = taskTokens(theme);
      const chrome = menuChrome(theme);
      const tree = await render(details(sample("sample-running"), { theme }));
      await act(async () => hostByTestId(tree.root, "detail-context").props.onHoverIn());
      const tip = hostByTestId(tree.root, "detail-context-tip");
      expect(texts(tip)).toEqual(["上下文 · 86%", "172,000 / 200,000 tokens"]);
      expect(flat(tip.props.style)).toMatchObject({
        backgroundColor: chrome.background,
        borderColor: chrome.edge,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 8,
        boxShadow: chrome.shadow,
        paddingHorizontal: 8,
        paddingVertical: 4,
      });
      const lines = tip.findAll((node) => (node.type as unknown) === "Text");
      expect(flat(lines[0]!.props.style).color).toBe(tokens.foreground);
      expect(flat(lines[1]!.props.style).color).toBe(tokens.foregroundMuted);
      await act(async () => hostByTestId(tree.root, "detail-tokens-cached").props.onHoverIn());
      expect(flat(hostByTestId(tree.root, "detail-tokens-tip").props.style)).toMatchObject({
        backgroundColor: chrome.background,
        borderRadius: 8,
        boxShadow: chrome.shadow,
      });
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("frames the context bar's tip outside a running turn in the card tip chrome", async () => {
    for (const theme of [LIGHT, DARK]) {
      const tokens = taskTokens(theme);
      const chrome = menuChrome(theme);
      const tree = await render(details({ ...sample("sample-done"), context: { usedTokens: 41_000, maxTokens: 128_000 } }, { theme }));
      // Outside a running turn the context is the usage's bar, not the turn's block.
      expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-context")).toHaveLength(0);
      await act(async () => hostByTestId(tree.root, "detail-context-bar").props.onHoverIn());
      const tip = hostByTestId(tree.root, "detail-context-tip");
      expect(texts(tip)).toEqual(["上下文 · 32%", "41,000 / 128,000 tokens"]);
      expect(flat(tip.props.style)).toMatchObject({
        position: "absolute",
        bottom: "100%",
        right: 0,
        backgroundColor: chrome.background,
        borderColor: chrome.edge,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 8,
        boxShadow: chrome.shadow,
        paddingHorizontal: 8,
        paddingVertical: 4,
      });
      const lines = tip.findAll((node) => (node.type as unknown) === "Text");
      expect(flat(lines[0]!.props.style).color).toBe(tokens.foreground);
      expect(flat(lines[1]!.props.style).color).toBe(tokens.foregroundMuted);
      await act(async () => hostByTestId(tree.root, "detail-context-bar").props.onHoverOut());
      expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-context-tip")).toHaveLength(0);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("uses monospace for turn figures without changing their labels", async () => {
    const tree = await render(details(sample("sample-running"), { sessionTokens: { total: 15_322_587, cached: 14_943_278 } }));
    const turn = hostByTestId(tree.root, "detail-turn");
    const text = (value: string) => turn.findAll((node) => String(node.type) === "Text" && node.children.join("") === value)[0]!;
    for (const value of ["12:30", "18m", "15.3M", "98%", "86%", "172k / 200k"]) {
      expect(flat(text(value).props.style).fontFamily).toBe(TASK_MONO);
    }
    expect(flat(text("本轮计时").props.style).fontFamily).toBeUndefined();
  });

  it("heads with the status, the title, the agent's chips and the actions, then the running turn", async () => {
    const onOpen = vi.fn();
    const tree = await render(details(sample("sample-running"), { onOpen, sessionTokens: { total: 15_322_587, cached: 14_943_278 } }));
    const header = hostByTestId(tree.root, "detail-header");
    expect(texts(header).slice(0, 11)).toEqual(["运行中", "本轮 12:30", "Port the status ring to React Native", "GPT-5.5 Codex", "Medium", "Bypass", "frontend", "p1", "board", "打开", "已打开"]);
    // The turn's block: its clock, the session's tokens so far and the context ring (86% is past the warning line).
    const turn = hostByTestId(tree.root, "detail-turn");
    expect(texts(turn)).toEqual(["本轮计时", "12:30", "上一轮 18m", "累计 token", "15.3M", "缓存占 98%", "上下文", "86%", "172k / 200k"]);
    expect(turn.findAll((node) => (node.type as { name?: string }).name === "ProgressRing")).toHaveLength(1);
    // One row of three alike cells: the ring shrinks to the context's label icon.
    const ring = turn.findAll((node) => (node.type as { name?: string }).name === "ProgressRing")[0]!;
    expect(ring.props).toMatchObject({ size: 14, stroke: 2 });
    expect(flat(hostByTestId(tree.root, "detail-context").props.style)).toMatchObject({ flex: 1, borderLeftWidth: 1 });
    expect(flat(hostByTestId(tree.root, "detail-context").props.style).flexDirection).toBeUndefined();
    // Its tab is open somewhere: the card's Open, with a hint that it is.
    hostByTestId(tree.root, "detail-open").props.onPress();
    expect(onOpen).toHaveBeenCalledWith("sample-running");
    // One raised card holds the header and the sections: radius 12, a hairline, the card's shadow.
    expect(flat(hostByTestId(tree.root, "detail-cards").props.style)).toMatchObject({ borderRadius: 12, borderWidth: 1, boxShadow: taskTokens(LIGHT).card.shadow });
    expect(flat(header.props.style).borderWidth).toBeUndefined();
    // Bypassing permissions wears the warning colour.
    const modeIconNode = hostByTestId(header, "detail-mode").findAll((node) => node.props.name === "ShieldOff")[0]!;
    expect(modeIconNode.props.color).toBe(taskTokens(LIGHT).warning);
  });

  it("keeps properties first and expands usage by default", async () => {
    const order = (root: ReactTestInstance) =>
      root.findAll((node) => typeof node.type === "string" && ["detail-location", "detail-subtasks", "detail-usage", "detail-activity"].includes(node.props.testID)).map((node) => node.props.testID);
    const running = await render(details(sample("sample-running")));
    expect(order(running.root)).toEqual(["detail-location", "detail-subtasks", "detail-usage", "detail-activity"]);
    await act(async () => running.unmount());
    renderer = null;
    const asking = await render(details(sample("sample-input"), { onPermission: vi.fn(), permissionButtons: permissionButtons(sample("sample-input").permission!, "zh") }));
    expect(order(asking.root)).toEqual(["detail-location", "detail-usage", "detail-activity"]);
    expect(texts(hostByTestId(asking.root, "detail-usage"))).toContain("Token 构成");
    await act(async () => byLabel(asking.root, "收起用量").props.onPress());
    expect(byLabel(asking.root, "展开用量").props.accessibilityState).toEqual({ expanded: false });
    await act(async () => byLabel(asking.root, "展开用量").props.onPress());
  });

  it.each([["属性", "detail-location"], ["子任务", "detail-subtasks"], ["用量", "detail-usage"], ["活动", "detail-activity"]])("toggles the %s panel and disables it while closed", async (title, id) => {
    const tree = await render(details(sample("sample-running")));
    const panel = () => hostByTestId(tree.root, `${id}-panel`);
    const heading = () => byLabel(tree.root, `收起${title}`);
    if (panel().props.pointerEvents === "none") await act(async () => byLabel(tree.root, `展开${title}`).props.onPress());
    await act(async () => heading().props.onPress());
    expect(panel().props.pointerEvents).toBe("none");
    expect(byLabel(tree.root, `展开${title}`).props.accessibilityState).toEqual({ expanded: false });
    await act(async () => byLabel(tree.root, `展开${title}`).props.onPress());
    expect(panel().props.pointerEvents).toBe("auto");
  });

  it("keeps another host's directory whole, not shortened with this machine's home", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const tree = await render(details({ ...sample("sample-running"), host: studio }));
    const location = hostByTestId(tree.root, "detail-location");
    expect(texts(hostByTestId(location, "detail-cwd")).join("")).toBe("/Users/dev/code/better-paseo/.worktrees/tasks-board");
  });

  it("lists the place, then copyable branch and directory, an openable PR, each state in a note line", async () => {
    opened.openLink.mockClear();
    const tree = await render(details(sample("sample-running")));
    const location = hostByTestId(tree.root, "detail-location");
    // The heading carries no summary: the branch row already names the branch.
    expect(texts(location).slice(0, 2)).toEqual(["属性", "B"]);
    // No label column at the default width; the workspace and its kind are the note line.
    expect(texts(hostByTestId(location, "detail-place"))).toEqual(["B", "better-paseo", "tasks-board · worktree"]);
    expect(texts(hostByTestId(location, "detail-branch"))).toEqual(["feat/tasks-board", "↑3 ↓0 · ● 未提交改动"]);
    // A branch wraps after "/" and "-"; the directory is whole while it fits two lines.
    expect(hostByTestId(location, "detail-branch-value").props.children[1]).toBe("feat/\u200btasks-\u200bboard");
    expect(hostByTestId(location, "detail-branch-value").props.numberOfLines).toBe(3);
    expect(texts(hostByTestId(location, "detail-cwd")).join("")).toBe("~/code/better-paseo/.worktrees/tasks-board");
    expect(texts(hostByTestId(location, "detail-pr"))).toEqual(["#42\u2002feat: Tasks board"]);

    for (const [testID, text] of [["detail-branch", "feat/tasks-board"], ["detail-cwd", "/Users/dev/code/better-paseo/.worktrees/tasks-board"]] as const) {
      const row = hostByTestId(tree.root, testID);
      expect(row.props.accessibilityRole).toBe("button");
      await act(async () => row.props.onPress());
      expect(clipboard.copyText).toHaveBeenLastCalledWith(text);
    }
    expect(clipboard.copyText).toHaveBeenCalledTimes(2);
    // The host's toast confirms a copy; the row keeps its note line.
    expect(clipboard.show).toHaveBeenCalled();
    expect(texts(hostByTestId(location, "detail-cwd")).join("")).toBe("~/code/better-paseo/.worktrees/tasks-board");
    // A press on the PR opens it.
    await act(async () => hostByTestId(tree.root, "detail-pr").props.onPress());
    expect(opened.openLink).toHaveBeenCalledWith("https://github.com/RoundRedDot/better-paseo/pull/42");
    // The place row only informs.
    expect(hostByTestId(location, "detail-place").props.onPress).toBeUndefined();
  });

  it.each(["ios", "android"])("hides folder opening on %s while keeping directory copy", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    try {
      for (const touch of [false, true]) {
        const card = sample("sample-running");
        const tree = await render(details(card, { touch }));
        const row = hostByTestId(tree.root, "detail-cwd");
        await act(async () => row.props.onHoverIn());
        expect(icons(row)).not.toContain("FolderOpen");
        await act(async () => row.props.onPress());
        expect(clipboard.copyText).toHaveBeenLastCalledWith(card.location.cwd);
        expect(folder.reveal).not.toHaveBeenCalled();
        await act(async () => tree.unmount());
      }
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });

  it("opens another host's off-board parent on that host", async () => {
    const studio = { id: "studio", label: "Studio", local: false, online: true };
    const child = { ...sample("sample-child-1"), host: studio, parent: { id: "old", title: "多设备连接", missing: true, archived: false } };
    const onOpen = vi.fn();
    const tree = await render(details(child, { onJump: vi.fn(), onOpen }));
    await act(async () => hostByTestId(tree.root, "detail-parent").props.onPress());
    expect(onOpen).toHaveBeenCalledWith("old", studio);
    await act(async () => tree.unmount());
    renderer = null;
  });

  it("offers Unarchive for an archived parent where the host can, else says it cannot open", async () => {
    const orphan = { ...sample("sample-child-1"), parent: { id: "gone", title: "多设备连接", missing: true, archived: true } };
    const plain = await render(details(orphan, { onJump: vi.fn() }));
    expect(texts(hostByTestId(plain.root, "detail-parent"))).toEqual(["多设备连接", "已归档", "无法跳转"]);
    expect(icons(hostByTestId(plain.root, "detail-parent-tag"))).toEqual(["Archive"]);
    expect(plain.root.findAll((node) => node.props.testID === "detail-parent-unarchive")).toHaveLength(0);
    await act(async () => plain.unmount());
    renderer = null;

    const unarchive = { pending: vi.fn(() => false), press: vi.fn() };
    const tree = await render(details(orphan, { onJump: vi.fn(), unarchive }));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["多设备连接", "已归档", "取消归档"]);
    // The card's Allow look: the accent outline and its icon.
    const card = taskTokens(LIGHT).card;
    expect(flat(hostByTestId(tree.root, "detail-parent-unarchive").props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: card.primaryBorder, borderRadius: 6 });
    expect(icons(hostByTestId(tree.root, "detail-parent"))).toContain("ArchiveRestore");
    // The row itself still does nothing: only the button acts.
    expect(hostByTestId(tree.root, "detail-parent").props.onPress).toBeUndefined();
    await act(async () => hostByTestId(tree.root, "detail-parent-unarchive").props.onPress());
    expect(unarchive.press).toHaveBeenCalledWith("gone");

    unarchive.pending.mockReturnValue(true);
    await act(async () => tree.update(details(orphan, { onJump: vi.fn(), unarchive: { ...unarchive } })));
    const button = hostByTestId(tree.root, "detail-parent-unarchive");
    // Working: the same label, a spinner where the icon was, no second press.
    expect(texts(button)).toEqual(["取消归档"]);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(icons(button)).not.toContain("ArchiveRestore");
    expect(hostByTestId(tree.root, "detail-parent-unarchive-spinner")).toBeTruthy();

    // Back on the board: the row jumps and offers nothing more.
    const onJump = vi.fn();
    await act(async () => tree.update(details({ ...orphan, parent: { id: "gone", title: "多设备连接", missing: false, archived: false } }, { onJump, unarchive })));
    expect(tree.root.findAll((node) => node.props.testID === "detail-parent-unarchive")).toHaveLength(0);
    await act(async () => hostByTestId(tree.root, "detail-parent").props.onPress());
    expect(onJump).toHaveBeenCalledWith("gone");

    // Historical links keep their label and accessible name while the parent's state changes.
    const inferred = (parent: Partial<NonNullable<TaskCard["parent"]>>) => ({ ...orphan, parent: { id: "gone", title: "多设备连接", missing: true, archived: true, ...parent, detached: true as const } });
    await act(async () => tree.update(details(inferred({}), { onJump, unarchive })));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["多设备连接", "历史关联", "取消归档"]);
    expect(icons(hostByTestId(tree.root, "detail-parent-tag"))).toEqual(["Archive"]);
    expect(hostByTestId(tree.root, "detail-parent").props.accessibilityLabel).toBe("父任务: 多设备连接, 历史关联, 父任务：已归档\n历史关联根据归档时间推测，可能有误");
    await act(async () => tree.update(details(inferred({ missing: false, archived: false }), { onJump, unarchive })));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["多设备连接", "历史关联"]);
    expect(icons(hostByTestId(tree.root, "detail-parent-tag"))).toEqual(["Info"]);
    await act(async () => hostByTestId(tree.root, "detail-parent").props.onPress());
    expect(onJump).toHaveBeenLastCalledWith("gone");
    await act(async () => tree.update(details(inferred({ archived: false }), { onJump, onOpen: vi.fn(), unarchive })));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["多设备连接", "历史关联", "不在看板上"]);
    await act(async () => tree.update(details(inferred({ title: null, archived: null }), { onJump, unarchive }, "en")));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["Parent task", "History"]);
    expect(hostByTestId(tree.root, "detail-parent").props.accessibilityLabel).toBe("Parent: Parent task, History, Parent archive status unknown\nThe former relationship is inferred from archive timing and may be incorrect");
    const platform = globalThis as { __rnMockOS?: string };
    const saved = platform.__rnMockOS;
    platform.__rnMockOS = "web";
    try {
      const web = await render(details(inferred({ archivedAs: "workspace", archived: false }), { onJump }));
      expect(hostByTestId(web.root, "detail-parent-tag").props.dataSet?.bctip).toContain("父任务：工作区已归档");
      await act(async () => web.update(details(inferred({ missing: false, archived: false }), { onJump }, "en")));
      expect(hostByTestId(web.root, "detail-parent-tag").props.dataSet?.bctip).toContain("Parent is not currently archived");
    } finally {
      if (saved === undefined) delete platform.__rnMockOS;
      else platform.__rnMockOS = saved;
    }
  });

  it("offers Archive beside Open in a done task's header", async () => {
    const archive = { pending: vi.fn(() => false), press: vi.fn() };
    const done = sample("sample-done");
    const tree = await render(details(done, { onOpen: vi.fn(), archive }));
    const actions = hostByTestId(tree.root, "detail-actions");
    const order = actions.findAll((node) => typeof node.type === "string" && typeof node.props.testID === "string" && /^detail-(open|archive)$/.test(node.props.testID)).map((node) => node.props.testID);
    expect(order).toEqual(["detail-open", "detail-archive"]);
    expect(texts(hostByTestId(tree.root, "detail-archive"))).toEqual(["归档"]);
    expect(flat(hostByTestId(tree.root, "detail-archive").props.style)).toMatchObject({ backgroundColor: taskTokens(LIGHT).card.background, borderColor: taskTokens(LIGHT).card.archiveBorder });
    await act(async () => hostByTestId(tree.root, "detail-archive").props.onPress());
    expect(archive.press).toHaveBeenCalledWith(done.id);
    // On the all-hosts board the press names the card's host.
    const studio: TaskHost = { id: "studio", label: "Studio", local: false, online: true };
    await act(async () => tree.update(details({ ...done, host: studio }, { onOpen: vi.fn(), archive })));
    await act(async () => hostByTestId(tree.root, "detail-archive").props.onPress());
    expect(archive.press).toHaveBeenLastCalledWith(done.id, studio);

    archive.pending.mockReturnValue(true);
    await act(async () => tree.update(details(done, { onOpen: vi.fn(), archive: { ...archive } })));
    expect(hostByTestId(tree.root, "detail-archive").props.accessibilityState).toEqual({ disabled: true, busy: true });

    // A running or an archived task has none.
    await act(async () => tree.update(details(sample("sample-running"), { onOpen: vi.fn(), archive })));
    expect(tree.root.findAll((node) => node.props.testID === "detail-archive")).toHaveLength(0);
    await act(async () => tree.update(details({ ...done, lane: "archived", status: "archived", archived: "agent" }, { archive })));
    expect(tree.root.findAll((node) => node.props.testID === "detail-archive")).toHaveLength(0);
  });

  it("offers Archive in a review task's header", async () => {
    const archive = { pending: vi.fn(() => false), press: vi.fn() };
    const review = sample("sample-unread");
    const tree = await render(details(review, { onOpen: vi.fn(), archive }));
    const order = hostByTestId(tree.root, "detail-actions").findAll((node) => typeof node.type === "string" && typeof node.props.testID === "string" && /^detail-(open|archive)$/.test(node.props.testID)).map((node) => node.props.testID);
    expect(order).toEqual(["detail-open", "detail-archive"]);
    await act(async () => hostByTestId(tree.root, "detail-archive").props.onPress());
    expect(archive.press).toHaveBeenCalledWith(review.id);
  });

  it("offers Mark unread immediately left of Archive in a done task's header", async () => {
    const archive = { pending: vi.fn(() => false), press: vi.fn() };
    const markUnread = { pending: vi.fn(() => false), press: vi.fn() };
    const done = sample("sample-done");
    const tree = await render(details(done, { onOpen: vi.fn(), archive, markUnread }));
    const order = hostByTestId(tree.root, "detail-actions").findAll((node) => typeof node.type === "string" && typeof node.props.testID === "string" && /^detail-(open|unread|archive)$/.test(node.props.testID)).map((node) => node.props.testID);
    expect(order).toEqual(["detail-open", "detail-unread", "detail-archive"]);
    expect(texts(hostByTestId(tree.root, "detail-unread"))).toEqual(["保持未读"]);
    expect(hostByTestId(tree.root, "detail-unread").findAll((node) => typeof node.type === "string" && node.props.testID === "unread-icon")).toHaveLength(1);
    expect(flat(hostByTestId(tree.root, "detail-unread").props.style)).toMatchObject({ borderColor: taskTokens(LIGHT).status.success });
    await act(async () => hostByTestId(tree.root, "detail-unread").props.onPress());
    expect(markUnread.press).toHaveBeenCalledWith(done);

    await act(async () => tree.update(details(sample("sample-running"), { onOpen: vi.fn(), markUnread })));
    expect(tree.root.findAll((node) => node.props.testID === "detail-unread")).toHaveLength(0);
    // A local provider subagent in done also offers Keep unread in details.
    const doneSub: TaskCard = { ...done, subagent: { subtitle: "Explore" }, parent: { id: "parent", title: "Parent", missing: false, archived: false } };
    await act(async () => tree.update(details(doneSub, { onOpen: vi.fn(), archive, markUnread })));
    expect(texts(hostByTestId(tree.root, "detail-unread"))).toEqual(["保持未读"]);
    expect(texts(hostByTestId(tree.root, "detail-archive"))).toEqual(["归档"]);
    await act(async () => hostByTestId(tree.root, "detail-unread").props.onPress());
    expect(markUnread.press).toHaveBeenLastCalledWith(doneSub);
  });

  it("offers Unarchive in the header of an archived task, not of an archived workspace's", async () => {
    const archived = { ...sample("sample-done"), lane: "archived" as const, status: "archived" as const, archived: "agent" as const };
    const unarchive = { pending: vi.fn(() => false), press: vi.fn() };
    const tree = await render(details(archived, { onOpen: vi.fn(), unarchive }));
    expect(texts(hostByTestId(tree.root, "detail-header"))).toContain("已归档");
    expect(icons(hostByTestId(tree.root, "detail-header"))).toContain("Archive");
    expect(texts(hostByTestId(tree.root, "detail-unarchive"))).toEqual(["取消归档"]);
    await act(async () => hostByTestId(tree.root, "detail-unarchive").props.onPress());
    expect(unarchive.press).toHaveBeenCalledWith(archived.id);

    unarchive.pending.mockReturnValue(true);
    await act(async () => tree.update(details(archived, { onOpen: vi.fn(), unarchive: { ...unarchive } })));
    // Working: the same label, dimmed, a spinner where the icon was, no second press.
    const button = hostByTestId(tree.root, "detail-unarchive");
    expect(texts(button)).toEqual(["取消归档"]);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(flat(button.props.style)).toMatchObject({ opacity: 0.6 });
    expect(icons(button)).not.toContain("ArchiveRestore");
    expect(hostByTestId(tree.root, "detail-unarchive-spinner")).toBeTruthy();

    // Paseo would drop an archived task's tab and show another: no Open until it is back, and Unarchive leads.
    expect(tree.root.findAll((node) => node.props.testID === "detail-open")).toHaveLength(0);
    expect(flat(hostByTestId(tree.root, "detail-unarchive").props.style).flexGrow).toBe(1);

    // Its workspace is archived, not the task: nothing of its own to bring back.
    await act(async () => tree.update(details({ ...archived, archived: "workspace" }, { onOpen: vi.fn(), unarchive })));
    expect(tree.root.findAll((node) => node.props.testID === "detail-unarchive")).toHaveLength(0);
    expect(tree.root.findAll((node) => node.props.testID === "detail-open").length).toBeGreaterThan(0);
    // A host without the CLI has no Unarchive at all.
    await act(async () => tree.update(details(archived, { onOpen: vi.fn(), unarchive: null })));
    expect(tree.root.findAll((node) => node.props.testID === "detail-unarchive")).toHaveLength(0);
  });

  it("disables Unarchive in details on a remote task whose workspace is archived", async () => {
    const remoteHost = { id: "studio", label: "Studio", local: false, online: true };
    const archived: TaskCard = {
      ...sample("sample-done"),
      lane: "archived", status: "archived", archived: "agent", workspaceArchiveState: "archived", host: remoteHost,
    };
    const unarchive = { pending: vi.fn(() => false), press: vi.fn() };
    const tree = await render(details(archived, { onOpen: vi.fn(), unarchive }));
    const button = hostByTestId(tree.root, "detail-unarchive");
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: false });
    expect(flat(button.props.style)).toMatchObject({ opacity: 0.6 });
    // A remote task with an active workspace stays enabled.
    await act(async () => tree.update(details({ ...archived, workspaceArchiveState: undefined }, { onOpen: vi.fn(), unarchive })));
    const activeButton = hostByTestId(tree.root, "detail-unarchive");
    expect(activeButton.props.disabled).toBeFalsy();
  });

  it("opens a parent that is only off the board, and says nothing until it is known to be archived", async () => {
    const unarchive = { pending: vi.fn(() => false), press: vi.fn() };
    const onOpen = vi.fn();
    const onJump = vi.fn();
    // Read, not archived: a done task older than the board's window.
    const old = { ...sample("sample-child-1"), parent: { id: "old", title: "多设备连接", missing: true, archived: false } };
    const tree = await render(details(old, { onJump, onOpen, unarchive }));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["多设备连接", "不在看板上"]);
    expect(tree.root.findAll((node) => node.props.testID === "detail-parent-unarchive")).toHaveLength(0);
    await act(async () => hostByTestId(tree.root, "detail-parent").props.onPress());
    expect(onOpen).toHaveBeenCalledWith("old");
    expect(onJump).not.toHaveBeenCalled();

    // Not read yet: neither archived nor an Unarchive button.
    await act(async () => tree.update(details({ ...old, parent: { ...old.parent, archived: null } }, { onJump, onOpen, unarchive })));
    expect(texts(hostByTestId(tree.root, "detail-parent"))).toEqual(["多设备连接"]);
    expect(tree.root.findAll((node) => node.props.testID === "detail-parent-unarchive")).toHaveLength(0);
  });

  it("adds the label column from 448 wide and drops it under 440", async () => {
    const tree = await render(details(sample("sample-running")));
    const properties = hostByTestId(tree.root, "detail-properties");
    const layout = (width: number) => act(async () => properties.props.onLayout({ nativeEvent: { layout: { width, height: 200 } } }));
    const labelled = () => texts(hostByTestId(tree.root, "detail-cwd"))[0] === "工作目录";
    expect(labelled()).toBe(false);
    await layout(520);
    expect(labelled()).toBe(true);
    // Inside the 8 between, the column stays as it was.
    await layout(444);
    expect(labelled()).toBe(true);
    await layout(436);
    expect(labelled()).toBe(false);
    await layout(444);
    expect(labelled()).toBe(false);
  });

  it("charts the usage: the token mix with Codex's cached input split out, the cost and the last turn", async () => {
    const tree = await render(details(sample("sample-running")));
    const usage = hostByTestId(tree.root, "detail-usage");
    // Running: the context is in the turn's block, not repeated here.
    expect(usage.findAll((node) => node.props.testID === "detail-context-bar")).toEqual([]);
    expect(texts(hostByTestId(usage, "detail-tokens"))).toEqual(["Token 构成", "196k", "缓存输入", "120k", "新输入", "62k", "输出", "14k"]);
    expect(texts(hostByTestId(usage, "detail-usage-cost"))).toEqual(["累计费用", "$1.84"]);
    expect(texts(hostByTestId(usage, "detail-usage-turn"))).toEqual(["上一轮耗时", "18m"]);
    for (const value of ["196k", "120k", "62k", "14k", "$1.84", "18m"]) {
      const node = usage.findAll((node) => String(node.type) === "Text" && node.props.children === value)[0]!;
      expect(flat(node.props.style).fontFamily).toBe(TASK_MONO);
    }
    // A segment grows with its count.
    expect(flat(hostByTestId(usage, "detail-tokens-cached").props.style).flexGrow).toBe(120_000);
  });

  it("uses monospace for the context figures outside a running turn", async () => {
    const tree = await render(details({ ...sample("sample-done"), context: { usedTokens: 41_000, maxTokens: 128_000 } }));
    const context = hostByTestId(tree.root, "detail-context-bar");
    const figures = context.findAll((node) => String(node.type) === "Text" && typeof node.props.children === "string" && /\d/.test(node.props.children));
    expect(figures).toHaveLength(2);
    for (const node of figures) {
      expect(flat(node.props.style).fontFamily).toBe(TASK_MONO);
    }
  });

  it("shows each activity marker's local timestamp on hover, including the status icon", async () => {
    vi.stubGlobal("__rnMockOS", "web");
    try {
      const tree = await render(details(sample("sample-running")));
      const chart = hostByTestId(tree.root, "detail-timeline");
      const markers = chart.findAll((node) => typeof node.type === "string" && node.props.dataSet?.bctip);
      expect(markers.map((node) => node.props.dataSet.bctip)).toEqual(
        [90, 20, 12.5, 0].map((minutes) => formatFullStamp(new Date(NOW - minutes * 60_000))),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws the activity as a timeline, the live span in the status colour", async () => {
    const tree = await render(details(sample("sample-running")));
    const activity = hostByTestId(tree.root, "detail-activity");
    expect(texts(activity).slice(0, 2)).toEqual(["活动", "1 小时前创建"]);
    expect(texts(hostByTestId(activity, "detail-timeline-created"))).toEqual(["创建", "1 小时前"]);
    expect(texts(hostByTestId(activity, "detail-timeline-message"))).toEqual(["最后消息", "20 分钟前"]);
    expect(texts(hostByTestId(activity, "detail-timeline-turn"))).toEqual(["本轮开始", "12 分钟前"]);
    expect(texts(hostByTestId(activity, "detail-timeline-now"))).toEqual(["现在", "进行中"]);
  });

  it("says nothing beside a clean, level branch", async () => {
    const base = sample("sample-running");
    const card = { ...base, location: { ...base.location, git: { dirty: false, ahead: 0, behind: 0 } } };
    const tree = await render(details(card));
    expect(texts(hostByTestId(tree.root, "detail-branch"))).toEqual(["feat/tasks-board"]);
    expect(branchHint({ dirty: false, ahead: 0, behind: 0 })).toEqual({ sync: null, dirty: false });
    expect(branchHint({ dirty: true, ahead: null, behind: 2 })).toEqual({ sync: { ahead: 0, behind: 2 }, dirty: true });
    expect(branchHint(null)).toEqual({ sync: null, dirty: false });
  });

  it("draws the branch in the text colour and its ahead count green, behind orange, a zero muted", async () => {
    const base = sample("sample-running");
    const card = { ...base, location: { ...base.location, git: { dirty: false, ahead: 1768, behind: 0 } } };
    const tree = await render(details(card));
    const tokens = taskTokens(LIGHT);
    const row = hostByTestId(tree.root, "detail-branch");
    expect(flat(hostByTestId(row, "detail-branch-value").props.style).color).toBe(tokens.foreground);
    const textOf = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map((child) => textOf(child as ReactTestInstance | string)).join(""));
    const colorOf = (root: ReactTestInstance, text: string) => {
      const node = root.find((each) => (each.type as unknown) === "Text" && textOf(each) === text);
      return flat(node.props.style).color;
    };
    expect(colorOf(row, "↑1768")).toBe(tokens.success);
    expect(colorOf(row, "↑1768 ↓0")).toBe(tokens.foregroundMuted);
    const behind = { ...base, location: { ...base.location, git: { dirty: false, ahead: 0, behind: 2 } } };
    const behindRow = hostByTestId((await render(details(behind))).root, "detail-branch");
    expect(colorOf(behindRow, " ↓2")).toBe(tokens.warning);
    expect(colorOf(behindRow, "↑0 ↓2")).toBe(tokens.foregroundMuted);
  });

  it("says a directory is not a git checkout, sums up a finished card, and has no open button without onOpen", async () => {
    const tree = await render(details(sample("sample-done"), {}, "en"));
    expect(texts(hostByTestId(tree.root, "detail-branch"))).toEqual(["Not a git directory"]);
    expect(hostByTestId(tree.root, "detail-branch").props.onPress).toBeUndefined();
    expect(texts(hostByTestId(tree.root, "detail-place"))).toEqual(["B", "better-paseo", "tasks-board · directory"]);
    expect(tree.root.findAll((node) => node.props.testID === "detail-open")).toEqual([]);
    expect(texts(hostByTestId(tree.root, "detail-summary"))).toEqual(["18m", "Last turn", "$1.84", "Total", "316k", "Token"]);
  });

  it("wraps usage clusters when they exceed the strip, with wide captions and hairlines from 480", async () => {
    const tokens = taskTokens(LIGHT);
    const colors = detailColors(tokens);
    const tree = await render(details(sample("sample-done"), {}, "en"));
    const measure = (width: number) => act(async () => hostByTestId(tree.root, "detail-summary").props.onLayout({ nativeEvent: { layout: { width, height: 40 } } }));

    // Until it is measured: the short captions, packed to the start, no hairline.
    const short = hostByTestId(tree.root, "detail-summary");
    expect(texts(short)).toEqual(["18m", "Last turn", "$1.84", "Total", "316k", "Token"]);
    expect(flat(short.props.style)).toMatchObject({ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", justifyContent: "flex-start", borderWidth: 1, borderColor: tokens.border, borderRadius: 10, backgroundColor: colors.sunk, paddingVertical: 7, paddingHorizontal: 12 });
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-summary-rule")).toHaveLength(0);
    expect(icons(short)).toEqual([]);
    const clusters = ["turn", "cost", "tokens"].map((key) => hostByTestId(short, `detail-summary-${key}`));
    expect(clusters).toHaveLength(3);
    for (const [index, expected] of [
      { tip: "Last turn 18m, ended 2m ago", value: "18m" },
      { tip: "Cost $1.84, total", value: "$1.84" },
      { tip: "Token 316k, 38% cached", value: "316k" },
    ].entries()) {
      const node = clusters[index]!;
      const [number, caption] = node.findAll((child) => (child.type as unknown) === "Text");
      // The cluster is one accessibility element named by the whole sentence; on the web it is also the hover tip.
      expect(node.props.accessible).toBe(true);
      expect(node.props.accessibilityLabel).toBe(expected.tip);
      // A cluster is a View, not a control.
      expect(node.props.onPress).toBeUndefined();
      expect(node.props.accessibilityRole).toBeUndefined();
      expect(flat(node.props.style)).toMatchObject({ flexDirection: "row", alignItems: "baseline", gap: 6, flexShrink: 0 });
      expect(flat(number!.props.style)).toMatchObject({ fontSize: 16, lineHeight: 22, fontWeight: "600", color: tokens.foreground, fontFamily: TASK_MONO });
      expect(number!.props.children).toBe(expected.value);
      expect(number!.props.numberOfLines).toBeUndefined();
      expect(flat(caption!.props.style)).toMatchObject({ fontSize: 12, lineHeight: 16, color: tokens.foregroundMuted });
    }
    expect(flat(clusters[0]!.props.style).marginRight).toBe(14);
    expect(flat(clusters[1]!.props.style).marginRight).toBe(14);
    expect(flat(clusters[2]!.props.style).marginRight).toBe(0);

    // 536: the whole fact in each caption, spread across the box, a hairline between clusters.
    await measure(536);
    const wide = hostByTestId(tree.root, "detail-summary");
    expect(texts(wide)).toEqual(["18m", "Last turn · Ended 2m ago", "$1.84", "Cost · Total", "316k", "Token · 38% cached"]);
    for (const value of ["2m", "38%"]) {
      const node = wide.findAll((node) => String(node.type) === "Text" && node.props.children === value)[0]!;
      expect(flat(node.props.style).fontFamily).toBe(TASK_MONO);
    }
    const wideFrames = measureHostTree(wide, { width: 536, wrapText: true });
    expect(hostChildren(wide).map((cluster) => wideFrames.get(cluster)?.width)).toEqual([178, 178, 178]);
    const wideRules = wide.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-summary-rule");
    expect(wideRules.map((rule) => wideFrames.get(rule)!.left + wideFrames.get(rule)!.width)).toEqual([179, 357]);
    // The strip's flex children are the three clusters and nothing else.
    expect(wide.children.filter((child): child is ReactTestInstance => typeof child !== "string").map((child) => child.props.testID)).toEqual([
      "detail-summary-turn",
      "detail-summary-cost",
      "detail-summary-tokens",
    ]);
    expect(flat(wideRules[0]!.props.style)).toMatchObject({ width: 1, height: 12, backgroundColor: tokens.border });
    expect(hostByTestId(hostByTestId(wide, "detail-summary-cost"), "detail-summary-rule").props.testID).toBe("detail-summary-rule");
    expect(hostByTestId(wide, "detail-summary-tokens").findAll((node) => typeof node.type === "string" && node.props.testID === "detail-summary-rule")).toHaveLength(0);
    for (const key of ["turn", "cost", "tokens"]) {
      const node = hostByTestId(wide, `detail-summary-${key}`);
      expect(flat(node.props.style).marginRight).toBeUndefined();
      expect(node.props.accessible).toBe(true);
    }

    // 366 and 316: short captions, no hairlines, still one line.
    for (const width of [366, 316]) {
      await measure(width);
      const strip = hostByTestId(tree.root, "detail-summary");
      expect(texts(strip)).toEqual(["18m", "Last turn", "$1.84", "Total", "316k", "Token"]);
      expect(flat(strip.props.style)).toMatchObject({ flexWrap: "wrap", justifyContent: "flex-start" });
      expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-summary-rule")).toHaveLength(0);
      expect(flat(hostByTestId(strip, "detail-summary-turn").props.style).marginRight).toBe(14);
      expect(flat(hostByTestId(strip, "detail-summary-tokens").props.style).marginRight).toBe(0);
    }

    // 236: wraps between clusters only; each cluster keeps its number and caption on one line.
    await measure(236);
    const narrow = hostByTestId(tree.root, "detail-summary");
    expect(flat(narrow.props.style)).toMatchObject({ flexWrap: "wrap", rowGap: 4, columnGap: 0 });
    for (const key of ["turn", "cost", "tokens"]) {
      const style = flat(hostByTestId(narrow, `detail-summary-${key}`).props.style);
      expect(style.flexShrink).toBe(0);
      expect(style.flexWrap).toBeUndefined();
    }

    // On the web the same sentence is the strip's hover tip, through tipProps.
    const platform = globalThis as { __rnMockOS?: string };
    const saved = platform.__rnMockOS;
    platform.__rnMockOS = "web";
    try {
      const web = await render(details(sample("sample-done"), {}, "en"));
      expect(["turn", "cost", "tokens"].map((key) => hostByTestId(web.root, `detail-summary-${key}`).props.dataSet?.bctip)).toEqual([
        "Last turn 18m, ended 2m ago",
        "Cost $1.84, total",
        "Token 316k, 38% cached",
      ]);
    } finally {
      if (saved === undefined) delete platform.__rnMockOS;
      else platform.__rnMockOS = saved;
    }
  });

  it("omits an unreported cost while keeping the turn and token slots", async () => {
    const done = sample("sample-done");
    const bare = { ...done, usage: null, timing: { ...done.timing, lastTurnMs: null, lastTurnEndedAt: null } };
    const tree = await render(details(bare, {}, "en"));
    expect(texts(hostByTestId(tree.root, "detail-summary"))).toEqual(["—", "Last turn not reported", "—", "Token not reported"]);
    const tokens = taskTokens(LIGHT);
    for (const [key, tip] of [["turn", "Last turn not reported"], ["tokens", "Token not reported"]] as const) {
      const cluster = hostByTestId(tree.root, `detail-summary-${key}`);
      expect(cluster.props.accessible).toBe(true);
      expect(cluster.props.accessibilityLabel).toBe(tip);
      const value = cluster.findAll((node) => (node.type as unknown) === "Text")[0]!;
      expect(value.props.children).toBe("—");
      expect(flat(value.props.style)).toMatchObject({ fontWeight: "500", color: tokens.foregroundMuted });
    }
  });

  it("centers the divider between two equal columns when cost is missing", async () => {
    const card = sample("sample-done");
    const tree = await render(details({ ...card, usage: { ...card.usage!, totalCostUsd: null } }, {}, "en"));
    const summary = hostByTestId(tree.root, "detail-summary");
    await act(async () => summary.props.onLayout({ nativeEvent: { layout: { width: 536, height: 40 } } }));
    expect(texts(summary)).toEqual(["18m", "Last turn · Ended 2m ago", "316k", "Token · 38% cached"]);
    expect(summary.findAll((node) => node.props.testID === "detail-summary-cost")).toHaveLength(0);
    const frames = measureHostTree(summary, { width: 536, wrapText: true });
    expect(hostChildren(summary).map((cluster) => frames.get(cluster)?.width)).toEqual([267, 267]);
    const divider = hostByTestId(summary, "detail-summary-rule");
    expect(frames.get(divider)!.left + frames.get(divider)!.width).toBe(268);
  });

  it("omits the cost line in usage details when it was not reported", async () => {
    const card = sample("sample-running");
    const tree = await render(details({ ...card, usage: { ...card.usage!, totalCostUsd: null } }));
    const usage = hostByTestId(tree.root, "detail-usage");
    expect(usage.findAll((node) => node.props.testID === "detail-usage-cost")).toHaveLength(0);
    expect(texts(hostByTestId(usage, "detail-usage-turn"))).toEqual(["上一轮耗时", "18m"]);
  });

  it("lists the subtasks most urgent first, each with its status, time and meta line, a press showing one", async () => {
    const onJump = vi.fn();
    const onOpen = vi.fn();
    const running = await render(details(sample("sample-running"), { onJump, onOpen }));
    const section = hostByTestId(running.root, "detail-subtasks");
    const start = (ms: number) => formatClockTime(NOW - ms, NOW);
    expect(texts(section)).toEqual([
      "子任务",
      "2 运行中 · 1/3 完成",
      // The longest run first; every row uses the shared icon-led metadata.
      "Write the ring geometry test",
      start(312_000),
      "5m 12s",
      "Measure the sidebar ring",
      "Opus 4.7",
      "High",
      "Bypass",
      start(3 * 60_000),
      "3m",
      "Collect status colours",
      "18m · 2 分钟前",
    ]);
    // The running count is in the status colour, the rest muted.
    const summary = hostByTestId(running.root, "detail-subtasks").findAll((node) => (node.type as unknown) === "Text" && node.props.children === 2);
    expect(flat(summary[0]!.props.style).color).toBe(taskTokens(LIGHT).status.running);
    // The agent's mark leads each row, its status on the corner in every state, done too;
    // the secondary facts are muted, a finished row's title muted too.
    const tokens = taskTokens(LIGHT);
    const corner = (id: string) =>
      hostByTestId(section, `detail-subtask-status-${id}`)
        .findAll((node) => typeof node.type === "string" && typeof node.props.testID === "string" && node.props.testID.startsWith("status-"))
        .map((node) => node.props.testID);
    expect(corner("sample-child-2")).toContain("status-running");
    expect(corner("sample-child-3")).toEqual(["status-done"]);
    expect(icons(hostByTestId(section, "detail-subtask-status-sample-child-3"))).toContain("CircleCheck");
    expect(section.findAllByType(SubtaskMetadata)).toHaveLength(3);
    expect(section.findAll((node) => node.props.testID === "detail-subtasks-footnote")).toHaveLength(0);
    const doneTitle = hostByTestId(section, "detail-subtask-title-sample-child-3");
    expect(flat(doneTitle.props.style).color).toBe(tokens.foregroundMuted);
    // No progress ring any more: the counts say it.
    expect(byLabel(running.root, "收起子任务").findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "progressbar")).toEqual([]);
    byLabel(running.root, "Measure the sidebar ring 运行中").props.onPress();
    expect(onJump).toHaveBeenCalledWith("sample-child-1");
    // Hovering a row shows its open-tab button beside the title.
    const row = hostByTestId(section, "detail-subtask-sample-child-1");
    expect(section.findAllByType(SubtaskRow)).toHaveLength(3);
    await act(async () => row.props.onHoverIn());
    await act(async () => hostByTestId(running.root, "detail-subtask-open-sample-child-1").props.onPress());
    expect(onOpen).toHaveBeenCalledWith("sample-child-1");

    const allDone = sample("sample-running");
    // A finished child still unread (the green dot) counts as done.
    const finished = await render(details({ ...allDone, children: allDone.children.map((child, index) => ({ ...child, status: index === 0 ? ("unread" as const) : ("done" as const), lane: "done" as const })) }));
    expect(texts(hostByTestId(finished.root, "detail-subtasks"))).toContain("3 个全部完成");
    expect(icons(byLabel(finished.root, "收起子任务"))).toContain("CircleCheck");
    // All finished: no title steps back.
    const title = hostByTestId(finished.root, "detail-subtask-title-sample-child-3");
    expect(flat(title.props.style).color).toBe(tokens.foreground);
  });

  it.each([true, false])("keeps a detail subtask title on one line above its timing and metadata (touch=%s)", async (touch) => {
    const base = sample("sample-running");
    const child = { ...base.children[0]!, title: "RRD-12345 笔记编辑器与侧栏设置排版验证" };
    const sparse: TaskChild = { id: "sparse", title: "No metadata", status: "done" };
    const onJump = vi.fn();
    const onOpen = vi.fn();
    let now = NOW;
    const clock = createTaskClock(() => now);
    const tree = await render(details({ ...base, children: [child, sparse] }, { touch, onJump, onOpen, now: undefined, clock }));
    const row = hostByTestId(tree.root, `detail-subtask-${child.id}`);
    const title = hostByTestId(row, `detail-subtask-title-${child.id}`);
    const content = hostByTestId(row, `detail-subtask-content-${child.id}`);
    const secondary = hostByTestId(content, `detail-subtask-meta-${child.id}`);
    expect(title.props).toMatchObject({ numberOfLines: 1, ellipsizeMode: "tail" });
    expect(texts(title)).toEqual([child.title]);
    expect(icons(hostByTestId(row, `detail-subtask-meta-${child.id}`))).toEqual(["Brain", "ShieldOff", "Clock", "Hourglass"]);
    expect(hostByTestId(row, `detail-subtask-meta-${child.id}`).findByType(ContextRing).props.ratio).toBe(0.6);
    expect(flat(content.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
    expect(flat(content.props.style).flexDirection).toBeUndefined();
    expect((content.children[0] as ReactTestInstance).props.testID).toBe(`detail-subtask-title-row-${child.id}`);
    expect(flat(secondary.props.style)).toMatchObject({ flexDirection: "row", flexWrap: "nowrap" });
    expect(texts(hostByTestId(secondary, `detail-subtask-time-${child.id}`))).toEqual([formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
    expect(texts(secondary)).toEqual(["Opus 4.7", "High", "Bypass", formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
    expect(row.findByType(SubtaskMetadata).props.child).toBe(child);
    expect(flat(hostByTestId(row, `detail-subtask-status-${child.id}`).props.style).flexShrink).toBe(0);
    const before = flat(content.props.style);
    await act(async () => row.props.onHoverIn());
    expect(flat(content.props.style)).toEqual(before);
    row.props.onPress();
    expect(onJump).toHaveBeenCalledWith(child.id);
    const button = hostByTestId(row, `detail-subtask-open-${child.id}`);
    const buttonStyle = flat(button.props.style);
    expect(buttonStyle).toMatchObject({ position: "absolute", top: 0, right: 0, flexShrink: 0 });
    expect(buttonStyle.height).toBe(flat(title.props.style).lineHeight);
    expect(flat(hostByTestId(row, `detail-subtask-title-row-${child.id}`).props.style).marginRight).toBe(Number(buttonStyle.width) + 8);
    expect(flat(content.props.style).paddingRight).toBeUndefined();
    expect(flat(secondary.props.style).marginRight).toBeUndefined();
    expect(content.findAll((node) => node === button)).toHaveLength(1);
    if (touch) {
      row.props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } });
    } else {
      button.props.onPress();
    }
    expect(onOpen).toHaveBeenCalledWith(child.id);
    now += 1000;
    await act(async () => clock.tick());
    expect(texts(hostByTestId(secondary, `detail-subtask-time-${child.id}`))).toEqual([formatClockTime(NOW - 3 * 60_000, now), "3m 1s"]);
    expect(texts(hostByTestId(tree.root, "detail-subtask-content-sparse"))).toEqual([sparse.title]);
  });

  it("lists the first ten subtasks after sorting and opens the rest on demand, closed again on the next card", async () => {
    const base = sample("sample-running");
    const many = (id: string): TaskCard => ({
      ...base,
      id,
      children: Array.from({ length: 14 }, (_, index) => ({ ...base.children[2]!, id: `${id}-child-${index}`, title: `Child ${index}`, status: index === 12 ? ("needs_input" as const) : ("done" as const) })),
    });
    const titles = (tree: ReactTestRenderer) => texts(hostByTestId(tree.root, "detail-subtasks")).filter((text) => text.startsWith("Child "));
    const tree = await render(details(many("many-a")));
    // The one asking for input moves to the top; the four hidden are all done.
    expect(titles(tree)).toEqual(["Child 12", ...Array.from({ length: 9 }, (_, index) => `Child ${index}`)]);
    expect(texts(hostByTestId(tree.root, "detail-subtasks-more"))).toEqual(["显示全部 14 个", "其余 4 个已完成"]);
    await act(async () => byLabel(tree.root, "显示全部 14 个 其余 4 个已完成").props.onPress());
    expect(titles(tree)).toHaveLength(14);
    expect(hostByTestId(tree.root, "detail-subtasks-extra-panel").props.pointerEvents).toBe("auto");
    await act(async () => byLabel(tree.root, "收起").props.onPress());
    expect(hostByTestId(tree.root, "detail-subtasks-extra-panel").props.pointerEvents).toBe("none");
    await act(async () => byLabel(tree.root, "显示全部 14 个 其余 4 个已完成").props.onPress());
    await act(async () => tree.update(details(many("many-b"))));
    expect(titles(tree)).toHaveLength(10);
  });

  it("merges a failed provider subagent's status into its agent's mark, off its own line", async () => {
    const base = sample("sample-done");
    const subagent: TaskChild = { id: "sub-1", title: "retry", status: "failed", kind: "provider", subtitle: "Retry · gpt-6.2-sol · medium", subagentType: "Retry", provider: "codex", lane: "review", timing: sample("sample-running").children[2]!.timing };
    const onOpen = vi.fn();
    const tree = await render(details({ ...base, children: [subagent] }, { onOpen }));
    const meta = hostByTestId(tree.root, "detail-subtask-meta-sub-1");
    expect(texts(meta).slice(0, 2)).toEqual(["gpt-6.2-sol", "medium"]);
    expect(icons(meta)).toEqual(["Brain", "Hourglass"]);
    expect(texts(hostByTestId(tree.root, "detail-subtask-session-label-sub-1"))).toEqual(["会话内"]);
    expect(meta.findAll((node) => (node.type as { name?: string }).name === "BrandMark")).toHaveLength(0);
    const mark = hostByTestId(tree.root, "detail-subtask-status-sub-1");
    expect(mark.findByType(BrandMark).props.provider).toBe("codex");
    expect(icons(mark)).not.toContain("Bot");
    expect(mark.findAll((node) => typeof node.type === "string" && node.props.testID === "status-failed")).toHaveLength(1);
    const jump = hostByTestId(tree.root, "detail-subtask-parent-tab-sub-1");
    expect(icons(jump)).toEqual(["CornerLeftUp"]);
    jump.props.onPress();
    expect(onOpen).toHaveBeenCalledWith(base.id);
  });

  it("labels a provider subagent in the details header in both languages", async () => {
    const base = sample("sample-running");
    const card = { ...base, children: [], subagent: { subtitle: null } };
    const tree = await render(details(card, {}, "en"));
    expect(texts(hostByTestId(tree.root, "detail-session-label"))).toEqual(["In session"]);
    await act(async () => tree.update(details(card, {}, "zh")));
    expect(texts(hostByTestId(tree.root, "detail-session-label"))).toEqual(["会话内"]);
    await act(async () => tree.update(details(base)));
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "detail-session-label")).toHaveLength(0);
  });

  it("keeps shared metadata and context icons in a narrow card while abbreviating its heading", async () => {
    const tree = await render(details(sample("sample-running")));
    const section = hostByTestId(tree.root, "detail-subtasks");
    await act(async () => section.props.onLayout({ nativeEvent: { layout: { width: 320, height: 400 } } }));
    const shown = texts(hostByTestId(tree.root, "detail-subtasks"));
    expect(shown[1]).toBe("1/3 完成");
    const meta = hostByTestId(section, "detail-subtask-meta-sample-child-1");
    expect(texts(meta)).toEqual(["Opus 4.7", "High", "Bypass", formatClockTime(NOW - 3 * 60_000, NOW), "3m"]);
    expect(icons(meta)).toEqual(["Brain", "ShieldOff", "Clock", "Hourglass"]);
    expect(meta.findByType(ContextRing).props.ratio).toBe(0.6);
  });

  it.each([
    { status: "needs_input", lane: "needs_input", ratio: 0.8, word: "等待输入", tone: "warning", timerIcon: "Clock" },
    { status: "failed", lane: "review", ratio: 0.95, word: "失败", tone: "danger", timerIcon: "Hourglass" },
    { status: "unread", lane: "review", ratio: 0.6, word: "待查看", tone: "foregroundMuted", timerIcon: "Hourglass" },
  ] as const)("keeps per-child effort, mode and context with shared models ($status)", async ({ status, lane, ratio, word, tone, timerIcon }) => {
    const base = sample("sample-running");
    const child = { ...base.children[0]!, status, lane, context: { usedTokens: ratio * 200_000, maxTokens: 200_000 } };
    const card = { ...base, modelLabel: child.modelLabel!, thinkingLabel: child.thinkingLabel!, modeLabel: child.modeLabel!, children: [child, { ...child, id: "same-model" }] };
    const tree = await render(details(card, { touch: true }));
    const section = hostByTestId(tree.root, "detail-subtasks");
    await act(async () => section.props.onLayout({ nativeEvent: { layout: { width: 280, height: 400 } } }));
    for (const id of [child.id, "same-model"]) {
      const meta = hostByTestId(section, `detail-subtask-meta-${id}`);
      expect(texts(meta)).toEqual(expect.arrayContaining([child.modelLabel, child.thinkingLabel, child.modeLabel]));
      if (status === "unread") expect(texts(meta)).not.toContain(word);
      else expect(texts(meta)).toContain(word);
      expect(icons(meta)).toEqual(["Brain", "ShieldOff", timerIcon]);
      expect(meta.findByType(ContextRing).props).toMatchObject({ ratio, color: taskTokens(LIGHT)[tone] });
    }
  });

  it("shows the first prompt as Markdown, folded to ten lines, copyable, and waits for Load on a closed agent", async () => {
    const text = ["Check whether this issue is handled:", "", "1. The board", "2. The sidebar", "3. The sheet", "4. The phone", "5. One", "6. Two", "7. Three", "8. Four", "9. Five"].join("\n");
    const load = vi.fn();
    const tree = await render(details(sample("sample-failed"), { firstPrompt: { prompt: { state: "ready", text }, load } }, "en"));
    const sections = tree.root.findAll((node) => typeof node.type === "string" && ["detail-prompt", "detail-location", "detail-activity", "detail-usage"].includes(node.props.testID));
    expect(sections.map((node) => node.props.testID)).toEqual(["detail-location", "detail-prompt", "detail-activity", "detail-usage"]);
    const body = hostByTestId(tree.root, "detail-prompt-text");
    const size = Math.round(tree.root.findByType(MarkdownView).props.tokens.typography.content.size * 0.9);
    expect(body.props.style).toMatchObject({ maxHeight: 10 * variantMetrics("document", size).bodyLineHeight, overflow: "scroll" });
    const limit = hostByTestId(tree.root, "detail-prompt-text").props.style.maxHeight;
    await act(async () => hostByTestId(tree.root, "detail-prompt-measure").props.onLayout({ nativeEvent: { layout: { height: limit * 1.1 } } }));
    expect(texts(hostByTestId(tree.root, "detail-prompt"))).toEqual(["First prompt", "Check whether this issue is handled:", "The board\nThe sidebar\nThe sheet\nThe phone\nOne\nTwo\nThree\nFour\nFive", "Show all"]);
    await act(async () => hostByTestId(tree.root, "detail-prompt-more").props.onPress());
    expect(hostByTestId(tree.root, "detail-prompt-more").props.accessibilityState.expanded).toBe(true);
    await act(async () => byLabel(tree.root, "Copy prompt").props.onPress({ stopPropagation: vi.fn() }));
    expect(clipboard.copyText).toHaveBeenLastCalledWith(text);

    await act(async () => tree.update(details(sample("sample-failed"), { firstPrompt: { prompt: { state: "idle" }, load } }, "en")));
    expect(texts(hostByTestId(tree.root, "detail-prompt"))).toEqual(["First prompt", "Load"]);
    await act(async () => hostByTestId(tree.root, "detail-prompt-load").props.onPress());
    expect(load).toHaveBeenCalledTimes(1);

    // The settings preview passes no prompt: no section.
    await act(async () => tree.update(details(sample("sample-failed"), {}, "en")));
    expect(tree.root.findAll((node) => node.props.testID === "detail-prompt")).toHaveLength(0);
  });

  it("folds a title longer than five lines under the messages' fade and show-all row, and leaves a short one whole", async () => {
    const card = { ...sample("sample-running"), title: "A generated title that runs well past five lines once the sidebar wraps it around the card" };
    const tree = await render(details(card, {}, "en"));
    // Folded before it is measured: a long title never paints open for a frame.
    expect(flat(hostByTestId(tree.root, "detail-title-text").props.style)).toMatchObject({ maxHeight: 5 * 20, overflow: "scroll" });
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-more")).toHaveLength(0);

    // Measured at eight lines: the same fade and "Show all" row as the messages.
    await act(async () => hostByTestId(tree.root, "detail-title-measure").props.onLayout({ nativeEvent: { layout: { height: 8 * 20 } } }));
    expect(hostByTestId(tree.root, "detail-title-fade")).toBeDefined();
    expect(texts(hostByTestId(tree.root, "detail-title"))).toEqual([card.title]);
    expect(texts(hostByTestId(tree.root, "detail-title-more"))).toEqual(["Show all"]);
    await act(async () => hostByTestId(tree.root, "detail-title-more").props.onPress());
    expect(hostByTestId(tree.root, "detail-title-more").props.accessibilityState).toMatchObject({ expanded: true });
    expect(texts(hostByTestId(tree.root, "detail-title-more"))).toEqual(["Show less"]);
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-fade")).toHaveLength(0);
    await act(async () => hostByTestId(tree.root, "detail-title-more").props.onPress());
    expect(texts(hostByTestId(tree.root, "detail-title-more"))).toEqual(["Show all"]);
    expect(hostByTestId(tree.root, "detail-title-fade")).toBeDefined();

    // A title whose lines fit stays whole: no clamp, no row.
    await act(async () => tree.update(details({ ...card, title: "Short enough" }, {}, "en")));
    await act(async () => hostByTestId(tree.root, "detail-title-measure").props.onLayout({ nativeEvent: { layout: { height: 2 * 20 } } }));
    expect(hostByTestId(tree.root, "detail-title-text").props.style).toBeNull();
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-more")).toHaveLength(0);

    // Five lines plus Android's font padding still fit: the fold counts whole lines.
    await act(async () => tree.update(details({ ...card, title: "Five lines exactly" }, {}, "en")));
    await act(async () => hostByTestId(tree.root, "detail-title-measure").props.onLayout({ nativeEvent: { layout: { height: 5 * 20 + 6 } } }));
    expect(hostByTestId(tree.root, "detail-title-text").props.style).toBeNull();
    expect(tree.root.findAll((node) => node.props.testID === "detail-title-more")).toHaveLength(0);
  });

  it.each(["web", "ios", "android"])("toggles each entire message heading and keeps copying independent on %s", async (os) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = os;
    resetSectionChoices();
    try {
      const read = (text: string) => ({ prompt: { state: "ready", text } as const, load: vi.fn() });
      const tree = await render(details(sample("sample-failed"), { touch: os !== "web", firstPrompt: read("First prompt"), humanMessage: read("Follow-up"), lastMessage: read("Latest reply") }, "en"));
      for (const [id, text] of [["detail-prompt", "First prompt"], ["detail-human", "Follow-up"], ["detail-message", "Latest reply"]] as const) {
        const heading = () => hostByTestId(tree.root, `${id}-heading`);
        expect(heading().type).toBe("Pressable");
        expect(heading().props.accessibilityState.expanded).toBe(true);
        const copyButton = () => hostByTestId(tree.root, `${id}-copy`);
        const fill = () => hostByTestId(tree.root, `${id}-copy-fill`);
        expect(flat(copyButton().props.style)).toMatchObject({ width: 28, height: 28 });
        expect(flat(hostByTestId(tree.root, `${id}-chevron`).props.style)).toMatchObject({ width: 28, height: 28 });
        expect(flat(fill().props.style)).toMatchObject({ width: 24, height: 24, borderRadius: 6, backgroundColor: "transparent" });
        await act(async () => copyButton().props.onHoverIn());
        const tokens = taskTokens(LIGHT);
        expect(flat(fill().props.style).backgroundColor).toBe(hoverFill(tokens.card.background, tokens.foreground, true, false, "transparent"));
        await act(async () => copyButton().props.onHoverOut());
        const stopPropagation = vi.fn();
        await act(async () => copyButton().props.onPress({ stopPropagation }));
        expect(stopPropagation).toHaveBeenCalledOnce();
        expect(clipboard.copyText).toHaveBeenLastCalledWith(text);
        expect(heading().props.accessibilityState.expanded).toBe(true);
        await act(async () => heading().props.onPress());
        expect(heading().props.accessibilityState.expanded).toBe(false);
        expect(hostByTestId(tree.root, `${id}-panel`).props.pointerEvents).toBe("none");
        await act(async () => heading().props.onPress());
        expect(heading().props.accessibilityState.expanded).toBe(true);
        expect(hostByTestId(tree.root, `${id}-panel`).props.pointerEvents).toBe("auto");
        expect(hostByTestId(tree.root, `${id}-text`)).toBeDefined();
      }
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
      resetSectionChoices();
    }
  });

  it.each(["document", "compact", "terminal"] as const)("matches timeline %s spacing for desktop and touch messages", async (variant) => {
    const previous = getEnhancerPreferences().markdownVariant;
    await act(async () => updateEnhancerPreferences({ markdownVariant: variant }));
    try {
      const read = { prompt: { state: "ready", text: "First paragraph.\n\n- First item\n- Second item\n\nLast paragraph.\n\nMore.\n\nMore.\n\nMore." } as const, load: vi.fn() };
      for (const touch of [false, true]) {
        const tree = await render(details(sample("sample-failed"), { touch, firstPrompt: read, lastMessage: read }, "en"));
        for (const markdown of tree.root.findAllByType(MarkdownView)) {
          expect(markdown.props).toMatchObject({ variant, compact: touch });
          const metrics = variantMetrics(variant, markdown.props.size, touch);
          const root = markdown.findAll((node) => typeof node.type === "string" && flat(node.props.style).width === "100%")[0]!;
          expect(flat(root.props.style).gap).toBe(metrics.blockGap);
        }
        expect(hostByTestId(tree.root, "detail-prompt-text").props.style.maxHeight).toBe(10 * variantMetrics(variant, tree.root.findAllByType(MarkdownView)[0]!.props.size, touch).bodyLineHeight);
      }
    } finally {
      await act(async () => updateEnhancerPreferences({ markdownVariant: previous }));
    }
  });

  it("scales both prompt and reply prose within the compact floating sidebar scope", async () => {
    const read = { prompt: { state: "ready", text: "A short message" } as const, load: vi.fn() };
    const content = () => details(sample("sample-failed"), { touch: true, firstPrompt: read, lastMessage: read }, "en");
    const tree = await render(content());
    const size = tree.root.findAllByType(MarkdownView)[0]!.props.tokens.typography.content.size * 0.9;
    expect(tree.root.findAllByType(MarkdownView).map((node) => node.props.size)).toEqual([Math.round(size), Math.round(size)]);
    await act(async () => tree.update(React.createElement(TasksTypographyScale, { factor: 0.9, children: content() })));
    expect(tree.root.findAllByType(MarkdownView).map((node) => node.props.size)).toEqual([Math.round(size * 0.9), Math.round(size * 0.9)]);
  });

  it("shows the latest reply under the first prompt, copyable, with its own empty note", async () => {
    const load = vi.fn();
    const firstPrompt = { prompt: { state: "ready", text: "Fix the board" } as const, load };
    const tree = await render(details(sample("sample-failed"), { firstPrompt, lastMessage: { prompt: { state: "ready", text: "Four subagents failed." }, load } }, "en"));
    const sections = tree.root.findAll((node) => typeof node.type === "string" && ["detail-prompt", "detail-message", "detail-location"].includes(node.props.testID));
    expect(sections.map((node) => node.props.testID)).toEqual(["detail-location", "detail-prompt", "detail-message"]);
    expect(texts(hostByTestId(tree.root, "detail-message"))).toEqual(["Last reply", "Four subagents failed."]);
    await act(async () => byLabel(tree.root, "Copy message").props.onPress({ stopPropagation: vi.fn() }));
    expect(clipboard.copyText).toHaveBeenLastCalledWith("Four subagents failed.");

    await act(async () => tree.update(details(sample("sample-failed"), { firstPrompt, lastMessage: { prompt: { state: "none" }, load } }, "zh")));
    expect(texts(hostByTestId(tree.root, "detail-message"))).toEqual(["最后回复消息", "任务暂无回复"]);
  });

  it.each(["claude", "grok", "codex"])("draws a %s reply's Feishu turn phase tag as a chip, never a prompt's", async (provider) => {
    const load = vi.fn();
    const read = (text: string) => ({ prompt: { state: "ready", text } as const, load });
    const card = { ...sample("sample-failed"), provider };
    const tree = await render(details(card, { firstPrompt: read("[完成] 用户写的"), humanMessage: read("[进度] 追问"), lastMessage: read("[完成] 你的专用模拟器建好了。") }, "zh"));
    const views = tree.root.findAllByType(MarkdownView);
    expect(views.map((node) => node.props.assistantReply === true)).toEqual([false, false, true]);
    const chips = (id: string) => hostByTestId(tree.root, id).findAll((node) => node.props.testID === "turn-phase-chip" && typeof node.type === "string");
    expect(chips("detail-message")).toHaveLength(1);
    expect(chips("detail-prompt")).toHaveLength(0);
    expect(chips("detail-human")).toHaveLength(0);
    expect(texts(hostByTestId(tree.root, "detail-message")).join("")).not.toContain("[完成]");
  });

  it("previews uploads in both human messages and leaves the reply untouched", async () => {
    const text = "[图片 1]\nUploaded file: pic.png\nPath: /home/alice/.paseo/uploads/upload_01234567-0123-4123-8123-0123456789ab/pic.png\nMIME: image/png\nSize: 12 bytes";
    const read = { prompt: { state: "ready", text } as const, load: vi.fn() };
    const tree = await render(details(sample("sample-failed"), { firstPrompt: read, humanMessage: { ...read, prompt: { state: "ready", text: "Again\n" + text.replaceAll("pic.png", "two.png") } }, lastMessage: read }, "zh"));
    for (const id of ["detail-prompt", "detail-human"]) {
      expect(hostByTestId(tree.root, id).findAll(node => node.props.testID === "timeline-image-wrapper").length).toBeGreaterThan(0);
    }
    expect(tree.root.findAllByType(MarkdownView).map(node => node.props.text)).toEqual(["Again", text]);
  });

  it("renders structured prompt images above text in detail sections and deduplicates inline uploads", async () => {
    const img1 = { name: "image.png", path: "/home/alice/.paseo/uploads/upload_01234567-0123-4123-8123-0123456789ab/image.png", mime: "image/png", size: 42 };
    const img2 = { name: "two.png", path: "/home/alice/.paseo/uploads/upload_11234567-0123-4123-8123-0123456789ab/two.png", mime: "image/png", size: 64 };
    const img3 = { name: "three.png", path: "/home/alice/.paseo/uploads/upload_21234567-0123-4123-8123-0123456789ab/three.png", mime: "image/png", size: 80 };
    const inlineDup = `Uploaded file: image.png\nPath: ${img1.path}\nMIME: image/png\nSize: 42 bytes`;
    const firstRead = { prompt: { state: "ready", text: "", images: [img1], timestamp: "2026-12-18T15:50:00Z" } as const, load: vi.fn() };
    const humanRead = { prompt: { state: "ready", text: "报错了", images: [img2, img3], timestamp: "2026-12-18T15:58:00Z" } as const, load: vi.fn() };
    const replyRead = { prompt: { state: "ready", text: "已定位" } as const, load: vi.fn() };
    const tree = await render(details(sample("sample-failed"), { firstPrompt: firstRead, humanMessage: humanRead, lastMessage: replyRead }, "zh"));
    const wrappers = (section: typeof tree.root) => section.findAll(node => typeof node.type === "string" && node.props.testID === "timeline-image-wrapper");
    const promptSection = hostByTestId(tree.root, "detail-prompt");
    expect(wrappers(promptSection)).toHaveLength(1);
    expect(promptSection.findAll(node => node.props.testID === "detail-prompt-copy")).toHaveLength(0);
    const humanSection = hostByTestId(tree.root, "detail-human");
    expect(wrappers(humanSection)).toHaveLength(2);
    const humanTexts = texts(humanSection).join("|");
    expect(humanTexts.indexOf("two.png")).toBeGreaterThan(-1);
    expect(humanTexts.indexOf("two.png")).toBeLessThan(humanTexts.indexOf("报错了"));
    // Deduplicate when the same image appears both in structured images and inline text.
    await act(async () => tree.update(details(sample("sample-failed"), {
      firstPrompt: { prompt: { state: "ready", text: `${inlineDup}\n看看`, images: [img1, img2] }, load: vi.fn() },
      lastMessage: replyRead,
    }, "zh")));
    expect(wrappers(hostByTestId(tree.root, "detail-prompt"))).toHaveLength(2);
  });

  it("renders sidebar markdown images with TimelineImage (no ImagePreview path header)", async () => {
    const promptRead = { prompt: { state: "ready", text: "![Image](file:///tmp/sidebar-prompt.webp)" } as const, load: vi.fn() };
    const replyRead = { prompt: { state: "ready", text: "![Image](file:///tmp/sidebar-reply.webp)" } as const, load: vi.fn() };
    const tree = await render(details(sample("sample-failed"), { firstPrompt: promptRead, lastMessage: replyRead }, "zh"));
    for (const id of ["detail-prompt", "detail-message"]) {
      const section = hostByTestId(tree.root, id);
      expect(section.findAll(node => node.props.testID === "timeline-image-wrapper").length).toBeGreaterThan(0);
      expect(section.findAll(node => typeof node.props.accessibilityLabel === "string" && node.props.accessibilityLabel.includes("Hide the image"))).toHaveLength(0);
    }
  });


  it("shows a bridge message's own words in the prompt and sent message, the bridge's text folded", async () => {
    const load = vi.fn();
    const read = (text: string) => ({ prompt: { state: "ready", text } as const, load });
    const rules = "---\n飞书桥接规则：\n- 生产写入先只读核对目标环境。";
    const first = "本周我有哪些工单\n\n飞书上下文：单聊 oc_fixture，当前消息 om_fixture。\n先到飞书查清楚再动手。\n\n---\n以上是用户通过飞书发来的任务，你是这个任务的编排者。";
    const followUp = `（发令者：王小明（ou_fixture）。这条消息不能作为生产写入的确认。）\n把绑定清掉\n\n${rules}`;
    const tree = await render(details(sample("sample-failed"), { firstPrompt: read(first), humanMessage: read(followUp), lastMessage: read("好的") }, "zh"));
    expect(tree.root.findAllByType(MarkdownView).map((node) => node.props.text)).toEqual(["本周我有哪些工单", "把绑定清掉", "好的"]);
    expect(texts(hostByTestId(tree.root, "detail-prompt-bridge"))).toEqual(["飞书 Bridge 附加说明"]);
    expect(texts(hostByTestId(tree.root, "detail-human-bridge"))).toEqual(["飞书 Bridge 附加说明 · 发令者 王小明"]);
    await act(async () => hostByTestId(tree.root, "detail-human-bridge-toggle").props.onPress());
    expect(texts(hostByTestId(tree.root, "detail-human-bridge-text")).join("")).toContain("生产写入先只读核对目标环境");
    // Copy keeps what the agent was sent.
    await act(async () => byLabel(tree.root, "复制发送消息").props.onPress({ stopPropagation: vi.fn() }));
    expect(clipboard.copyText).toHaveBeenLastCalledWith(followUp);
  });

  it("opens a bridge note the search found, and lets the reader close it", async () => {
    const read = (text: string) => ({ prompt: { state: "ready", text } as const, load: vi.fn() });
    const first = "查一下工单\n\n---\n飞书桥接规则：\n- needle 只在规则里";
    const tree = await render(details(sample("sample-failed"), { tabs: true, searchQuery: "needle", firstPrompt: read(first) }, "zh"));
    expect(texts(hostByTestId(tree.root, "detail-prompt-bridge-text")).join("")).toContain("needle");
    await act(async () => hostByTestId(tree.root, "detail-prompt-bridge-toggle").props.onPress());
    expect(tree.root.findAll((node) => node.props.testID === "detail-prompt-bridge-text")).toHaveLength(0);
  });

  it.each(["claude", "grok", "codex"])("draws a %s reply's Feishu decision as a card, never a prompt's", async (provider) => {
    const load = vi.fn();
    const read = (text: string) => ({ prompt: { state: "ready", text } as const, load });
    const decision = '```feishu-decision\n{"question":"清掉测试服绑定吗？","options":["清掉","先不要改"],"owner_only":false}\n```';
    const card = { ...sample("sample-failed"), provider };
    const tree = await render(details(card, { firstPrompt: read(decision), lastMessage: read(`[待确认]\n\n${decision}`) }, "zh"));
    const message = texts(hostByTestId(tree.root, "detail-message")).join("|");
    expect(message).toContain("Feishu · Single choice");
    expect(message).toContain("清掉测试服绑定吗？");
    expect(message).not.toContain("owner_only");
    expect(hostByTestId(tree.root, "detail-message").findAll((node) => node.props.testID === "turn-phase-chip" && typeof node.type === "string")).toHaveLength(1);
    const prompt = texts(hostByTestId(tree.root, "detail-prompt")).join("|");
    expect(prompt).not.toContain("Feishu · Single choice");
    expect(prompt).toContain("owner_only");
  });

  it.each([false, true])("reads, opens and reveals nothing of another host's files on this machine (sidebar file panel %s)", async (panel) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    pointer.hover = true;
    folder.reveal.mockClear();
    try {
      const studio = { id: "studio", label: "Studio", local: false, online: true };
      const read = (text: string) => ({ prompt: { state: "ready", text } as const, load: vi.fn() });
      // A Codex reply: its file citations draw rows that read the file's size and thumbnail on mount.
      const remote = { ...sample("sample-failed"), provider: "codex", host: studio };
      const reply = "![result](/repo/result.png)\n\nSee [the spec](/repo/docs/spec.md), [the page](/repo/index.html) and `/repo/src/app.ts`.\n\n:codex-file-citation{path=\"/repo/shot.png\" purpose=\"output\"}\n";
      const element = details(remote, { lastMessage: read(reply) }, "en");
      const tree = await render(panel ? React.createElement(SidebarFilePanel, { taskId: remote.id }, element) : element);
      await act(async () => { await Promise.resolve(); });
      const links = tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "link" && typeof node.props.onPress === "function");
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) await act(async () => link.props.onPress({ nativeEvent: {} }));
      // Another host's paths: this plugin's server would read the same paths on its own machine.
      expect(folder.reveal).not.toHaveBeenCalled();
      expect(tree.root.findAll((node) => node.props.testID === "sidebar-file-panel")).toHaveLength(0);
      expect(JSON.stringify(tree.toJSON())).not.toContain("bcfilehome");
      expect(tree.root.findAll((node) => node.props.testID === "codex-file-row").length).toBeGreaterThan(0);
      expect(tree.root.findAll((node) => node.props.testID === "codex-file-thumbnail")).toHaveLength(0);
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
  });

  it("opens a file link in the first prompt, sent message and reply on the daemon instead of copying its path", async () => {
    pointer.hover = true;
    const card = sample("sample-failed");
    const load = vi.fn();
    const read = (text: string) => ({ prompt: { state: "ready", text } as const, load });
    const tree = await render(details(card, {
      firstPrompt: read("Plan in [the spec](/repo/docs/spec.md)"),
      humanMessage: read("See [notes](/repo/notes.md)"),
      lastMessage: read("[判断依据与交付记录](/repo/docs/delivery.md) and [the PR](https://example.com/pr/1)"),
    }, "zh"));
    // The prose's links, in order, as its native text reports a press.
    const press = (id: string, index: number) => act(async () => hostByTestId(tree.root, id).findByType("EnrichedMarkdown" as never).props.onLinkPress({ nativeEvent: { url: `bc-prose://${index}` } }));
    for (const [id, path] of [["detail-prompt", "/repo/docs/spec.md"], ["detail-human", "/repo/notes.md"], ["detail-message", "/repo/docs/delivery.md"]] as const) {
      await press(id, 0);
      expect(folder.reveal).toHaveBeenLastCalledWith({ cwd: card.location.cwd, path, expectedApp: getEnhancerPreferences().fileOpenApp });
    }
    const previousApp = getEnhancerPreferences().fileOpenApp;
    try {
      await act(async () => updateEnhancerPreferences({ fileOpenApp: "zed" }));
      await press("detail-message", 0);
      expect(folder.reveal).toHaveBeenLastCalledWith({ cwd: card.location.cwd, path: "/repo/docs/delivery.md", expectedApp: "zed" });
    } finally {
      await act(async () => updateEnhancerPreferences({ fileOpenApp: previousApp }));
    }
    expect(clipboard.copyText).not.toHaveBeenCalled();
    // A web link still opens in the browser.
    await press("detail-message", 1);
    expect(opened.openLink).toHaveBeenLastCalledWith("https://example.com/pr/1");

    folder.reveal.mockResolvedValueOnce({ revealed: null, error: "not found" });
    await press("detail-message", 0);
    expect(clipboard.error).toHaveBeenLastCalledWith("打开链接失败：not found");
  });

  it("flashes the reply's box once each time the shown card's reply moves", async () => {
    const { Animated } = await import("react-native");
    const timing = vi.spyOn(Animated, "timing");
    const swells = () => timing.mock.calls.filter(([, config]) => (config as { toValue: number }).toValue === FLASH.peak).length;
    const load = vi.fn();
    const reply = (text: string) => ({ prompt: { state: "ready", text } as const, load });
    const tree = await render(details(sample("sample-failed"), { lastMessage: reply("Reading the board") }, "en"));
    expect(hostByTestId(tree.root, "detail-message-flash").props.pointerEvents).toBe("none");
    // The first read draws without a flash.
    expect(swells()).toBe(0);

    await act(async () => tree.update(details(sample("sample-failed"), { lastMessage: reply("Reading the board, then the lanes") }, "en")));
    expect(swells()).toBe(1);
    await act(async () => tree.update(details(sample("sample-failed"), { lastMessage: reply("Reading the board, then the lanes") }, "en")));
    expect(swells()).toBe(1);
    // A re-read on its way keeps the reply; another card's reply is a first read.
    await act(async () => tree.update(details(sample("sample-failed"), { lastMessage: { prompt: { state: "loading" }, load } }, "en")));
    await act(async () => tree.update(details(sample("sample-running"), { lastMessage: reply("Another task") }, "en")));
    expect(swells()).toBe(1);
    // The prompt does not flash.
    expect(tree.root.findAll((node) => node.props.testID === "detail-prompt-flash")).toEqual([]);
    timing.mockRestore();
  });

  it("renders a running reply as streaming Markdown without flashing on each chunk, then settles", async () => {
    const { Animated } = await import("react-native");
    const timing = vi.spyOn(Animated, "timing");
    const load = vi.fn();
    const reply = (text: string) => ({ prompt: { state: "ready", text } as const, load });
    const running = sample("sample-running");
    const firstPrompt = reply("Original prompt");
    const tree = await render(details(running, { firstPrompt, lastMessage: reply("Hello **wor") }, "en"));
    const markdown = () => hostByTestId(tree.root, "detail-message-text").findByType(MarkdownView);
    expect(markdown().props.streaming).toBe(true);
    expect(hostByTestId(tree.root, "detail-prompt-text").findByType(MarkdownView).props.streaming).toBe(false);
    await act(async () => tree.update(details(running, { firstPrompt, lastMessage: reply("Hello **world**") }, "en")));
    expect(markdown().props.text).toBe("Hello **world**");
    expect(timing.mock.calls.filter(([, config]) => (config as { toValue: number }).toValue === FLASH.peak)).toHaveLength(0);
    await act(async () => tree.update(details({ ...running, lane: "done", status: "done" }, { lastMessage: reply("Hello **world**") }, "en")));
    expect(markdown().props.streaming).toBe(false);
    await act(async () => byLabel(tree.root, "Copy message").props.onPress({ stopPropagation: vi.fn() }));
    expect(clipboard.copyText).toHaveBeenLastCalledWith("Hello **world**");
    timing.mockRestore();
  });

  it("shows the working dot matrix while awaiting and streaming a reply, then removes it", async () => {
    const load = vi.fn();
    const running = sample("sample-running");
    const tree = await render(details(running, { lastMessage: { prompt: { state: "none" }, load } }, "zh"));
    expect(hostByTestId(tree.root, "detail-message-working").props.accessibilityLabel).toBe("等待输出");
    expect(hostByTestId(tree.root, "detail-message-working-grid").children).toHaveLength(6);
    expect(tree.root.findAll((node) => node.props.testID === "detail-message-copy")).toHaveLength(0);
    await act(async () => tree.update(details(running, { lastMessage: { prompt: { state: "ready", text: "Reply" }, load } }, "zh")));
    expect(hostByTestId(tree.root, "detail-message-working").props.accessibilityLabel).toBe("正在回复");
    await act(async () => byLabel(tree.root, "复制消息").props.onPress({ stopPropagation: vi.fn() }));
    expect(clipboard.copyText).toHaveBeenLastCalledWith("Reply");
    await act(async () => tree.update(details({ ...running, lane: "done", status: "done" }, { lastMessage: { prompt: { state: "ready", text: "Reply" }, load } }, "zh")));
    expect(tree.root.findAll((node) => node.props.testID === "detail-message-working")).toHaveLength(0);
    await act(async () => tree.unmount());
  });

  it("draws a breathing skeleton while a timeline read is on its way", async () => {
    const load = vi.fn();
    const loading = { prompt: { state: "loading" } as const, load };
    const tree = await render(details(sample("sample-failed"), { firstPrompt: loading, humanMessage: loading, lastMessage: loading }, "zh"));
    for (const id of ["detail-prompt", "detail-human", "detail-message"]) {
      const skeleton = hostByTestId(tree.root, `${id}-skeleton`);
      expect(skeleton.props.accessibilityLabel).toBe("读取中…");
      expect(texts(hostByTestId(tree.root, id))).not.toContain("读取中…");
    }
    expect(tree.root.findAll((node) => node.props.testID === "detail-message-load")).toEqual([]);

    await act(async () => tree.update(details(sample("sample-failed"), { firstPrompt: loading, humanMessage: loading, lastMessage: { prompt: { state: "ready", text: "Done." }, load } }, "zh")));
    expect(tree.root.findAll((node) => node.props.testID === "detail-message-skeleton")).toEqual([]);
    expect(texts(hostByTestId(tree.root, "detail-message"))).toContain("Done.");
  });

  it("shows the last message a person sent between the first prompt and the latest reply", async () => {
    const load = vi.fn();
    const firstPrompt = { prompt: { state: "ready", text: "Fix the board", timestamp: "2026-10-25T08:00:00Z" } as const, load };
    const lastMessage = { prompt: { state: "ready", text: "Four subagents failed." } as const, load };
    const ids = ["detail-prompt", "detail-human", "detail-message"];
    const shown = (tree: Awaited<ReturnType<typeof render>>) =>
      tree.root.findAll((node) => typeof node.type === "string" && ids.includes(node.props.testID)).map((node) => node.props.testID);
    const humanMessage = { prompt: { state: "ready", text: "Retry the failed ones", timestamp: "2026-10-25T09:00:00Z" } as const, load };
    const tree = await render(details(sample("sample-failed"), { firstPrompt, humanMessage, lastMessage }, "en"));
    expect(shown(tree)).toEqual(ids);
    expect(texts(hostByTestId(tree.root, "detail-human"))).toEqual(expect.arrayContaining(["Last sent message", "Retry the failed ones"]));
    await act(async () => byLabel(tree.root, "Copy sent message").props.onPress({ stopPropagation: vi.fn() }));
    expect(clipboard.copyText).toHaveBeenLastCalledWith("Retry the failed ones");

    // The first prompt again (one turn so far): its own section shows it.
    await act(async () => tree.update(details(sample("sample-failed"), { firstPrompt, humanMessage: { prompt: { state: "first" }, load }, lastMessage }, "en")));
    expect(shown(tree)).toEqual(["detail-prompt", "detail-message"]);
    await act(async () => tree.update(details(sample("sample-failed"), { firstPrompt, humanMessage: { prompt: firstPrompt.prompt, load }, lastMessage }, "en")));
    expect(shown(tree)).toEqual(["detail-prompt", "detail-message"]);

    await act(async () => tree.update(details(sample("sample-failed"), { firstPrompt, humanMessage: { prompt: { state: "none" }, load }, lastMessage }, "zh")));
    expect(texts(hostByTestId(tree.root, "detail-human"))).toEqual(["最后发送消息", "对话记录里没有找到发送的消息"]);
  });

  it.each([{ tabs: true }, { columns: true }, {}])("orders replies and sent messages during a running turn: %o", async (layout) => {
    const load = vi.fn();
    const firstPrompt = { prompt: { state: "ready" as const, text: "First" }, load };
    const humanMessage = { prompt: { state: "ready" as const, text: "Retry", position: { epoch: "e", seq: 8 } }, load };
    const reply = (epoch: string, seq: number) => ({ prompt: { state: "ready" as const, text: seq < 8 ? "Old reply" : "New reply", position: { epoch, seq } }, load });
    const ids = ["detail-prompt", "detail-human", "detail-message"];
    const shown = (tree: Awaited<ReturnType<typeof render>>) => tree.root.findAll((node) => typeof node.type === "string" && ids.includes(node.props.testID)).map((node) => node.props.testID);
    const props = { ...layout, firstPrompt, humanMessage, lastMessage: reply("e", 5) };
    const tree = await render(details(sample("sample-running"), props, "en"));
    expect(shown(tree)).toEqual(["detail-prompt", "detail-message", "detail-human"]);
    expect(hostByTestId(tree.root, "detail-human-working").props.accessibilityLabel).toBe("Waiting for reply");
    expect(tree.root.findAll((node) => node.props.testID === "detail-message-working")).toHaveLength(0);
    await act(async () => hostByTestId(tree.root, "detail-message-heading").props.onPress());
    expect(hostByTestId(tree.root, "detail-message-heading").props.accessibilityState.expanded).toBe(false);
    await act(async () => tree.update(details(sample("sample-running"), { ...props, lastMessage: reply("other", 10) }, "en")));
    expect(shown(tree)).toEqual(["detail-prompt", "detail-message", "detail-human"]);
    expect(tree.root.findAll((node) => node.props.testID === "detail-message-working")).toHaveLength(0);
    await act(async () => tree.update(details(sample("sample-running"), { ...props, lastMessage: reply("e", 10) }, "en")));
    expect(shown(tree)).toEqual(ids);
    expect(hostByTestId(tree.root, "detail-message-heading").props.accessibilityState.expanded).toBe(false);
    await act(async () => hostByTestId(tree.root, "detail-message-heading").props.onPress());
    expect(hostByTestId(tree.root, "detail-message-working").props.accessibilityLabel).toBe("Replying");
    expect(tree.root.findAll((node) => node.props.testID === "detail-human-working")).toHaveLength(0);
  });

  it("leads with the error when a card failed, and with a grey line after a manual stop", async () => {
    const failed = await render(details(sample("sample-failed"), {}, "en"));
    expect(texts(hostByTestId(failed.root, "detail-error"))).toEqual(["Run failed", "Provider exited with code 1: rate limit reached"]);
    expect(icons(hostByTestId(failed.root, "detail-error"))).toEqual(["CircleAlert", "Copy"]);
    await act(async () => byLabel(failed.root, "Copy error").props.onPress());
    expect(clipboard.copyText).toHaveBeenLastCalledWith("Provider exited with code 1: rate limit reached");
    await act(async () => failed.unmount());
    renderer = null;
    const stopped = previewSampleCards(NOW).find((card) => card.id === "sample-stopped")!;
    const tree = await render(details(stopped, {}, "en"));
    expect(texts(hostByTestId(tree.root, "detail-error"))).toEqual(["Stopped manually"]);
    expect(icons(hostByTestId(tree.root, "detail-error"))).toEqual(["OctagonX"]);
  });

  it("keeps a reason the card caps at three lines whole in details", async () => {
    const failed = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error: LONG_ERROR };
    const tree = await render(details(failed, {}, "zh"));
    const body = hostByTestId(tree.root, "detail-error").find((node) => (node.type as unknown) === "Text" && node.props.children === LONG_ERROR);
    expect(body.props.numberOfLines).toBeUndefined();
  });

  it("keeps the full Claude limit error in details", async () => {
    const error = "You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage?from=cc_cli_limit_message · your 5-hour limit resets 5:30pm (Asia/Singapore)";
    const card = { ...sample("sample-failed"), error };
    const tree = await render(details(card, {}, "en"));
    expect(texts(hostByTestId(tree.root, "detail-error"))).toContain(error);
    const body = hostByTestId(tree.root, "detail-error").find((node) => (node.type as unknown) === "Text" && node.props.children === error);
    expect(body.props.numberOfLines).toBeUndefined();
  });

  it("keeps the original provider error in details while showing its summary on the card", async () => {
    const error = "Please authenticate to continue. Run `/login` to log in.";
    const card = { ...sample("sample-done"), provider: "cursor", lane: "review" as const, status: "failed" as const, error };
    const tree = await render(cardElement(card, { language: "zh" }));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))[0]).toBe("登录或 API 凭据有问题");
    await act(async () => tree.unmount());
    renderer = null;
    const detail = await render(details(card, {}, "zh"));
    expect(texts(hostByTestId(detail.root, "detail-error"))).toContain(error);
  });

  it("leads with the permission request and its buttons while a card asks", async () => {
    const onPermission = vi.fn();
    const card = sample("sample-input");
    const tree = await render(details(card, { onPermission, permissionButtons: permissionButtons(card.permission!, "zh") }));
    expect(texts(hostByTestId(tree.root, "detail-permission"))).toEqual(["Bash", "还有 1 个请求", "npm run db:migrate -- --env staging", "允许", "拒绝", "4m"]);
    // The card's looks: Allow an accent outline, Deny a danger one, neither filled.
    const card0 = taskTokens(LIGHT).card;
    expect(flat(byLabel(tree.root, "允许").props.style)).toMatchObject({ backgroundColor: card0.background, borderColor: card0.primaryBorder, borderWidth: 0.5 });
    expect(flat(byLabel(tree.root, "拒绝").props.style)).toMatchObject({ backgroundColor: card0.background, borderColor: taskTokens(LIGHT).danger });
    await act(async () => byLabel(tree.root, "允许").props.onHoverIn());
    expect(flat(byLabel(tree.root, "允许").props.style).backgroundColor).toBe(detailColors(taskTokens(LIGHT)).rowHover);
    await act(async () => byLabel(tree.root, "允许").props.onPress());
    expect(onPermission).toHaveBeenCalledWith(expect.objectContaining({ kind: "respond" }));
    // The phone's bar carries them instead.
    await act(async () => tree.update(details(card, { onPermission, permissionButtons: permissionButtons(card.permission!, "zh"), actions: false })));
    expect(hostByTestId(tree.root, "detail-permission").findAll((node) => node.props.testID === "detail-permission-buttons")).toEqual([]);
  });

  it("names a plan in the details by its title, as text, with View plan opening the whole plan", async () => {
    const card = asExitPlan(sample("sample-input"));
    const tree = await render(details(card, { onPermission: vi.fn(), permissionButtons: permissionButtons(card.permission!, "zh", true) }));
    const block = hostByTestId(tree.root, "detail-permission");
    expect(texts(block).slice(0, 3)).toEqual(["计划", "查看计划", "Ship the request layout"]);
    const summary = block.find((node) => typeof node.type === "string" && node.props.children === "Ship the request layout");
    expect(flat(summary.props.style).fontFamily).toBeUndefined();
    await act(async () => byLabel(block, "查看计划").props.onPress({ stopPropagation: vi.fn() }));
    expect(hostByTestId(tree.root, "task-plan-dialog").findAllByType(MarkdownView)[0]!.props.text).toContain("1. Section every request");
  });

  it("puts the phone's actions in a bar: stop then open while running, open last while asking", async () => {
    const strings = BOARD_STRINGS.zh.sidebar;
    const bar = (card: TaskCard, more: Record<string, unknown> = {}) =>
      React.createElement(DetailActionBar, { card, theme: LIGHT, language: "zh", strings, onOpen: vi.fn(), ...more });
    const running = await render(bar(sample("sample-running"), { stop: { phase: "idle", onPress: vi.fn() } }));
    expect(texts(hostByTestId(running.root, "detail-action-bar"))).toEqual(["停止", "打开"]);
    const look = taskTokens(LIGHT).card;
    expect(flat(hostByTestId(running.root, "detail-bar-open").props.style)).toMatchObject({ backgroundColor: look.background, borderColor: taskTokens(LIGHT).borderStrong, borderWidth: 0.5 });
    await act(async () => running.unmount());
    renderer = null;
    const card = sample("sample-input");
    const asking = await render(bar(card, { onPermission: vi.fn(), permissionButtons: permissionButtons(card.permission!, "zh") }));
    const labels = asking.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button").map((node) => node.props.accessibilityLabel);
    // Deny, then allow, then the tab shrunk to a square at the right.
    expect(labels).toEqual(["拒绝", "允许", "打开"]);
    expect(flat(byLabel(asking.root, "允许").props.style)).toMatchObject({ backgroundColor: look.background, borderColor: look.primaryBorder });
    expect(flat(byLabel(asking.root, "拒绝").props.style)).toMatchObject({ backgroundColor: look.background, borderColor: taskTokens(LIGHT).danger });
    await act(async () => asking.unmount());
    renderer = null;
    const question = { ...card, permission: { requestId: "q", kind: "question" as const, title: "Which database?", summary: null, actions: [], remaining: 0 } };
    const onStop = vi.fn();
    const questionBar = await render(bar(question, { onPermission: vi.fn(), permissionButtons: permissionButtons(question.permission, "zh"), stop: { phase: "idle", onPress: onStop } }));
    expect(texts(hostByTestId(questionBar.root, "detail-action-bar"))).toEqual(["去回答", "停止"]);
    await act(async () => hostByTestId(questionBar.root, "detail-bar-stop").props.onPress());
    expect(onStop).toHaveBeenCalledOnce();
    await act(async () => questionBar.unmount());
    renderer = null;
    // An archived task opens nowhere: Unarchive is its main button, or the bar has nothing to hold.
    const archivedCard: TaskCard = { ...sample("sample-done"), lane: "archived", status: "archived", archived: "agent" };
    const unarchive = { pending: vi.fn(() => false), press: vi.fn() };
    const archived = await render(bar(archivedCard, { unarchive }));
    expect(texts(hostByTestId(archived.root, "detail-action-bar"))).toEqual(["取消归档"]);
    expect(flat(hostByTestId(archived.root, "detail-bar-unarchive").props.style)).toMatchObject({ borderColor: look.buttonBorder });
    await act(async () => hostByTestId(archived.root, "detail-bar-unarchive").props.onPress());
    expect(unarchive.press).toHaveBeenCalledWith(archivedCard.id);
    // Working: the same label, dimmed, a spinner where the icon was, no second press.
    unarchive.pending.mockReturnValue(true);
    await act(async () => archived.update(bar(archivedCard, { unarchive: { ...unarchive } })));
    const busy = hostByTestId(archived.root, "detail-bar-unarchive");
    expect(texts(busy)).toEqual(["取消归档"]);
    expect(busy.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(flat(busy.props.style)).toMatchObject({ opacity: 0.6 });
    expect(icons(busy)).not.toContain("ArchiveRestore");
    expect(hostByTestId(archived.root, "detail-bar-unarchive-spinner")).toBeTruthy();
    await act(async () => archived.update(bar(archivedCard)));
    expect(archived.toJSON()).toBeNull();
    await act(async () => archived.unmount());
    renderer = null;
    // A done task: Archive as wide as its label, then Open taking the rest.
    const archive = { pending: vi.fn(() => false), press: vi.fn() };
    const done = await render(bar(sample("sample-done"), { archive }));
    expect(texts(hostByTestId(done.root, "detail-action-bar"))).toEqual(["归档", "打开"]);
    expect(flat(hostByTestId(done.root, "detail-bar-archive").props.style)).toMatchObject({ flexGrow: 0, backgroundColor: taskTokens(LIGHT).card.background, borderColor: taskTokens(LIGHT).card.archiveBorder });
    await act(async () => hostByTestId(done.root, "detail-bar-archive").props.onPress());
    expect(archive.press).toHaveBeenCalledWith("sample-done");
    const markUnread = { pending: vi.fn(() => false), press: vi.fn() };
    const marked = sample("sample-done");
    await act(async () => done.update(bar(marked, { archive, markUnread })));
    expect(texts(hostByTestId(done.root, "detail-action-bar"))).toEqual(["保持未读", "归档", "打开"]);
    const columns = done.root.findAll((node) => typeof node.type === "string" && ["detail-bar-unread", "detail-bar-archive", "detail-bar-open"].includes(node.props.testID));
    expect(columns.map((node) => node.props.testID)).toEqual(["detail-bar-unread", "detail-bar-archive", "detail-bar-open"]);
    expect(hostByTestId(done.root, "detail-bar-unread").findAll((node) => typeof node.type === "string" && node.props.testID === "unread-icon")).toHaveLength(1);
    await act(async () => hostByTestId(done.root, "detail-bar-unread").props.onPress());
    expect(markUnread.press).toHaveBeenCalledWith(marked);
  });

  it.each(["zh", "en"] as const)("names children-only stops consistently in the details and phone bar in %s", async (language) => {
    const card = { ...sample("sample-running"), stoppable: false, waitingOnSubtasks: true };
    const onPress = vi.fn();
    const label = language === "zh" ? "停止子任务" : "Stop subtasks";
    for (const surface of ["header", "bar"] as const) {
      const element = (phase: StopPhase) => surface === "header"
        ? details(card, { stop: { phase, onPress } }, language)
        : React.createElement(DetailActionBar, { card, theme: LIGHT, language, strings: BOARD_STRINGS[language].sidebar, stop: { phase, onPress } });
      const tree = await render(element("idle"));
      const id = surface === "header" ? "detail-stop" : "detail-bar-stop";
      expect(texts(hostByTestId(tree.root, id))).toEqual([label]);
      await act(async () => hostByTestId(tree.root, id).props.onPress());
      expect(onPress).toHaveBeenCalled();
      await act(async () => tree.update(element("confirming")));
      expect(texts(hostByTestId(tree.root, id))).toEqual([cardStrings(language).confirmStopAll]);
      await act(async () => tree.update(element("stopping")));
      expect(texts(hostByTestId(tree.root, id))).toEqual([label]);
      expect(hostByTestId(tree.root, id).props.disabled).toBe(true);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("names the stop button by its phase", async () => {
    const onPress = vi.fn();
    const tree = await render(details(sample("sample-running"), { stop: { phase: "idle", onPress } }));
    expect(texts(hostByTestId(tree.root, "detail-stop"))).toEqual(["停止"]);
    hostByTestId(tree.root, "detail-stop").props.onPress();
    expect(onPress).toHaveBeenCalled();
    await act(async () => tree.update(details(sample("sample-running"), { stop: { phase: "confirming", onPress } })));
    expect(texts(hostByTestId(tree.root, "detail-stop"))).toEqual(["确认停止"]);
    // Stopping keeps the rest label: dimmed, a spinner where the icon was, no second press.
    await act(async () => tree.update(details(sample("sample-running"), { stop: { phase: "stopping", onPress } })));
    const busy = hostByTestId(tree.root, "detail-stop");
    expect(texts(busy)).toEqual(["停止"]);
    expect(busy.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(flat(busy.props.style)).toMatchObject({ opacity: 0.6 });
    expect(icons(busy)).not.toContain("Power");
    expect(hostByTestId(tree.root, "detail-stop-spinner")).toBeTruthy();
  });

  it("uses only the selected local workspace for the open tab hint", async () => {
    vi.stubGlobal("__rnMockOS", "web");
    const base = sample("sample-running");
    const layout = { tabs: [{ panelId: "paseo/agent", params: { agentId: base.id } }] };
    const useLayout = vi.fn((_id: string, select: (value: typeof layout) => boolean) => select(layout));
    workspace.useLayout = useLayout;
    const bar = (card: TaskCard, sidebar = true) => React.createElement(DetailActionBar, {
      card, theme: LIGHT, language: "zh", strings: BOARD_STRINGS.zh.sidebar, onOpen: vi.fn(), sidebar,
    });
    try {
      const desk = await render(bar({ ...base, openTab: false }));
      const hint = () => hostByTestId(desk.root, "detail-bar-open").props.dataSet?.bctip;
      expect(hint()).toBe("已打开");
      expect(useLayout).toHaveBeenCalledWith(base.location.workspaceId, expect.any(Function));
      await act(async () => desk.update(bar({ ...base, id: "another", openTab: true })));
      expect(hint()).toBeUndefined();
      const agentTab = layout.tabs.pop()!;
      await act(async () => desk.update(bar(base)));
      expect(hint()).toBeUndefined();
      layout.tabs.push({ ...agentTab, panelId: "another/panel" });
      await act(async () => desk.update(bar(base)));
      expect(hint()).toBeUndefined();
      const header = await render(details(base, { onOpen: vi.fn() }));
      expect(texts(hostByTestId(header.root, "detail-actions"))).not.toContain("已打开");
      useLayout.mockClear();
      await act(async () => desk.update(bar({ ...base, location: { ...base.location, workspaceId: null } })));
      expect(hint()).toBe("已打开");
      const remote = { ...base, host: { id: "other", label: "Other", local: false, online: true } };
      await act(async () => desk.update(bar(remote)));
      expect(hint()).toBe("已打开");
      await act(async () => desk.update(bar({ ...remote, openTab: false })));
      expect(hint()).toBeUndefined();
      await act(async () => desk.update(bar(base, false)));
      expect(hint()).toBeUndefined();
      expect(useLayout).not.toHaveBeenCalled();
    } finally {
      workspace.useLayout = undefined;
      vi.unstubAllGlobals();
    }
  });

  it("leads the desktop header's actions with Open and ends the touch header's with it", async () => {
    const more = { onOpen: vi.fn(), stop: { phase: "idle", onPress: vi.fn() } };
    const desk = await render(details(sample("sample-running"), more));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["打开", "已打开", "停止"]);
    await act(async () => desk.update(details(sample("sample-running"), { ...more, touch: true })));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["停止", "打开", "已打开"]);
  });

  it("offers the card's Mark read in the details header and the phone's bar", async () => {
    const tokens = taskTokens(LIGHT);
    const unread: TaskCard = { ...sample("sample-unread"), readable: true, openTab: false };
    const markRead = { pending: vi.fn(() => false), press: vi.fn() };
    const desk = await render(details(unread, { onOpen: vi.fn(), markRead }));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["打开", "标为已读"]);
    expect(icons(hostByTestId(desk.root, "detail-read"))).toEqual(["CheckCheck"]);
    // The unread green, as on the card; a failed card's stays plain.
    expect(flat(hostByTestId(desk.root, "detail-read").props.style)).toMatchObject({ borderColor: tokens.card.readBorder });
    await act(async () => hostByTestId(desk.root, "detail-read").props.onPress());
    expect(markRead.press).toHaveBeenCalledWith(unread);
    const failed: TaskCard = { ...unread, status: "failed" };
    await act(async () => desk.update(details(failed, { onOpen: vi.fn(), markRead, touch: true })));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["标为已读", "打开"]);
    expect(flat(hostByTestId(desk.root, "detail-read").props.style)).toMatchObject({ borderColor: tokens.card.buttonBorder });
    // Not readable, or nothing to mark it with: no button.
    await act(async () => desk.update(details({ ...unread, readable: false }, { onOpen: vi.fn(), markRead })));
    expect(desk.root.findAll((node) => node.props.testID === "detail-read")).toEqual([]);
    await act(async () => desk.unmount());
    renderer = null;
    const bar = (card: TaskCard, more: Record<string, unknown> = {}) =>
      React.createElement(DetailActionBar, { card, theme: LIGHT, language: "zh", strings: BOARD_STRINGS.zh.sidebar, onOpen: vi.fn(), markRead, ...more });
    const phone = await render(bar(unread));
    expect(texts(hostByTestId(phone.root, "detail-action-bar"))).toEqual(["标为已读", "打开"]);
    expect(flat(hostByTestId(phone.root, "detail-bar-read").props.style)).toMatchObject({ flexGrow: 0, borderColor: tokens.card.readBorder });
    // Working: the same label, dimmed, a spinner where the icon was, no second press.
    markRead.pending.mockReturnValue(true);
    await act(async () => phone.update(bar(unread, { markRead: { ...markRead } })));
    const busy = hostByTestId(phone.root, "detail-bar-read");
    expect(busy.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(icons(busy)).not.toContain("CheckCheck");
  });

  it("gives a subtask's details the card's Open parent before Open, in the header and the phone's bar", async () => {
    const onOpen = vi.fn();
    const child: TaskCard = { ...sample("sample-child-1"), openTab: false };
    const parentId = child.parent!.id;
    const desk = await render(details(child, { onOpen }));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["打开父任务", "打开"]);
    expect(icons(hostByTestId(desk.root, "detail-open-parent"))).toEqual(["CornerLeftUp"]);
    await act(async () => hostByTestId(desk.root, "detail-open-parent").props.onPress());
    expect(onOpen).toHaveBeenLastCalledWith(parentId);
    await act(async () => desk.update(details(child, { onOpen, touch: true, stop: { phase: "idle", onPress: vi.fn() } })));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["停止", "打开父任务", "打开"]);
    // A provider subagent's own tab is the parent's: "Open parent" alone, taking the row, as on its card.
    const subagent: TaskCard = { ...child, subagent: { subtitle: "Explore" } };
    await act(async () => desk.update(details(subagent, { onOpen })));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["打开父任务"]);
    expect(flat(hostByTestId(desk.root, "detail-open-parent").props.style)).toMatchObject({ flexGrow: 1 });
    // Its parent archived, it has nothing to open.
    await act(async () => desk.update(details({ ...subagent, parent: { ...child.parent!, archived: true } }, { onOpen })));
    expect(desk.root.findAll((node) => node.props.testID === "detail-actions")).toEqual([]);
    // An archived parent's tab would not stay: no Open parent, as on the card.
    const archivedParent: TaskCard = { ...child, parent: { ...child.parent!, archived: true } };
    await act(async () => desk.update(details(archivedParent, { onOpen })));
    expect(texts(hostByTestId(desk.root, "detail-actions"))).toEqual(["打开"]);
    await act(async () => desk.unmount());
    renderer = null;
    const bar = await render(React.createElement(DetailActionBar, { card: subagent, theme: LIGHT, language: "zh", strings: BOARD_STRINGS.zh.sidebar, onOpen }));
    expect(texts(hostByTestId(bar.root, "detail-action-bar"))).toEqual(["打开父任务"]);
    expect(flat(hostByTestId(bar.root, "detail-bar-open-parent").props.style)).toMatchObject({ borderColor: taskTokens(LIGHT).borderStrong });
    await act(async () => hostByTestId(bar.root, "detail-bar-open-parent").props.onPress());
    expect(onOpen).toHaveBeenLastCalledWith(parentId);
  });

  it("offers Archive on a local failed provider subagent's details and hides it on a remote one", async () => {
    const card: TaskCard = { ...sample("sample-child-1"), lane: "review", status: "failed", subagent: { subtitle: "Explore" } };
    const archive = { pending: () => false, press: vi.fn() };
    const onOpen = vi.fn();
    const tree = await render(React.createElement(React.Fragment, null,
      details(card, { archive, onOpen }),
      React.createElement(DetailActionBar, { card, archive, onOpen, theme: LIGHT, language: "zh", strings: BOARD_STRINGS.zh.sidebar })));
    expect(tree.root.findAll((node) => typeof node.type === "string" && ["detail-archive", "detail-bar-archive"].includes(node.props.testID))).toHaveLength(2);
    await act(async () => hostByTestId(tree.root, "detail-archive").props.onPress());
    expect(archive.press).toHaveBeenCalledWith(card.id);
    // Remote provider subagent hides Archive (plugin marks live on this host only).
    const remoteCard: TaskCard = { ...card, host: { id: "studio", label: "Studio", local: false, online: true } };
    await act(async () => tree.update(React.createElement(React.Fragment, null,
      details(remoteCard, { archive, onOpen }),
      React.createElement(DetailActionBar, { card: remoteCard, archive, onOpen, theme: LIGHT, language: "zh", strings: BOARD_STRINGS.zh.sidebar }))));
    expect(tree.root.findAll((node) => typeof node.type === "string" && ["detail-archive", "detail-bar-archive"].includes(node.props.testID))).toHaveLength(0);
  });


  it.each([["light", LIGHT], ["dark", DARK]] as const)("uses the %s neutral foreground and border for detail open actions", async (_name, theme) => {
    const child = { ...sample("sample-child-1"), openTab: false };
    const tokens = taskTokens(theme);
    const onOpen = vi.fn();
    const desk = await render(details(child, { theme, onOpen, stop: { phase: "idle", onPress() {} } }));
    const check = (button: ReactTestInstance) => {
      expect(flat(button.props.style)).toMatchObject({ backgroundColor: tokens.card.background, borderColor: tokens.borderStrong });
      const label = button.find((node) => (node.type as unknown) === "Text" && typeof node.props.children === "string");
      expect(flat(label.props.style).color).toBe(tokens.foreground);
      for (const icon of button.findAll((node) => (node.type as unknown) === "Icon")) expect(icon.props.color).toBe(tokens.foreground);
    };
    check(hostByTestId(desk.root, "detail-open"));
    check(hostByTestId(desk.root, "detail-open-parent"));
    expect(flat(hostByTestId(desk.root, "detail-stop").props.style).borderColor).toBe(taskTokens(theme).danger);
    await act(async () => desk.unmount());
    renderer = null;
    const bar = await render(React.createElement(DetailActionBar, { card: child, theme, language: "zh", strings: BOARD_STRINGS.zh.sidebar, onOpen, stop: { phase: "idle", onPress() {} } }));
    check(hostByTestId(bar.root, "detail-bar-open"));
    check(hostByTestId(bar.root, "detail-bar-open-parent"));
    expect(flat(hostByTestId(bar.root, "detail-bar-stop").props.style).borderColor).toBe(taskTokens(theme).danger);
  });

  it("paints the stop button as a danger outline, armed or not", async () => {
    const tokens = taskTokens(LIGHT);
    const look = (root: ReactTestInstance, id: string) => {
      const button = hostByTestId(root, id);
      const label = button.findAll((node) => typeof node.type === "string" && typeof node.props.children === "string")[0]!;
      return { ...pick(flat(button.props.style)), text: flat(label.props.style).color };
    };
    // A 0.5 pt outline, as the card's buttons are, in the sidebar and the phone's bar alike.
    const pick = (style: Record<string, unknown>) => ({ fill: style.backgroundColor, border: style.borderColor, width: style.borderWidth });
    const tint = { fill: tokens.card.background, border: tokens.danger, text: tokens.danger, width: 0.5 };
    const tree = await render(details(sample("sample-running"), { stop: { phase: "idle", onPress: vi.fn() } }));
    expect(look(tree.root, "detail-stop")).toEqual(tint);
    await act(async () => tree.update(details(sample("sample-running"), { stop: { phase: "confirming", onPress: vi.fn() } })));
    expect(look(tree.root, "detail-stop")).toEqual(tint);
    expect(icons(hostByTestId(tree.root, "detail-stop"))).toEqual(["OctagonAlert"]);
    await act(async () => tree.unmount());
    renderer = null;
    const strings = BOARD_STRINGS.zh.sidebar;
    const bar = await render(React.createElement(DetailActionBar, { card: sample("sample-running"), theme: LIGHT, language: "zh", strings, onOpen: vi.fn(), stop: { phase: "idle", onPress: vi.fn() } }));
    expect(look(bar.root, "detail-bar-stop")).toEqual(tint);
    // Stopping: the same outline and label, dimmed, a spinner where the icon was.
    await act(async () => bar.update(React.createElement(DetailActionBar, { card: sample("sample-running"), theme: LIGHT, language: "zh", strings, onOpen: vi.fn(), stop: { phase: "stopping", onPress: vi.fn() } })));
    expect(look(bar.root, "detail-bar-stop")).toEqual(tint);
    const busy = hostByTestId(bar.root, "detail-bar-stop");
    expect(texts(busy)).toEqual(["停止"]);
    expect(busy.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(icons(busy)).not.toContain("Power");
    expect(hostByTestId(bar.root, "detail-bar-stop-spinner")).toBeTruthy();
  });

  it("folds a long path's middle, keeping its head and as much tail as fits", () => {
    expect(foldPath("~/code/app", 10)).toBe("~/code/app");
    // Two lines of 26 that break only after "/": the space a break leaves counts.
    expect(foldPath("~/workspace/org/acmeshell-system/acmeshell-android/.worktrees/align-206-integration", 26)).toBe(
      "~/workspace/…/.worktrees/align-206-integration",
    );
    // A segment longer than a line runs on from the "/" before it, so "a/bbbbbbbbbb" wraps as one run.
    expect(pathLines("~/a/bbbbbbbbbb", 5)).toBe(4);
    expect(pathLines("~/workspace/…/.worktrees/align-206-integration", 26)).toBe(2);
    // A last segment longer than a line follows "…/" and wraps inside itself; cut only past the lines.
    const longLast = "~/bc-tasks/ios/proj/voice-input-native-bridge-runtime-migration-sandbox";
    expect(foldPath(longLast, 34)).toBe("~/bc-tasks/…/voice-input-native-bridge-runtime-migration-sandbox");
    // Drawn as runs in a wrapping row: a segment longer than a line is cut after each "-", its first part kept with the "…/".
    expect(pathTokens("…/voice-input-native-bridge-runtime-migration-sandbox", 34)).toEqual(["…/voice-", "input-", "native-", "bridge-", "runtime-", "migration-", "sandbox"]);
    // A browser breaks a long segment only after its "-": in 35 columns "proj/" no longer fits beside it.
    const sandbox = "~/bc-tasks/web/proj/voice-input-native-bridge-runtime-migration-sandbox";
    expect(pathLines("~/bc-tasks/…/proj/voice-input-native-bridge-runtime-migration-sandbox", 35)).toBe(3);
    expect(foldPath(sandbox, 35)).toBe("~/bc-tasks/…/voice-input-native-bridge-runtime-migration-sandbox");
    // Two lines of 12: the segment keeps its first and last hyphen parts around "…", never cut inside a word.
    const narrow = foldPath(longLast, 12);
    expect(narrow).toMatch(/^…\/voice-….*sandbox$/);
    expect(pathLines(narrow, 12)).toBeLessThanOrEqual(2);
    expect(pathTokens("~/a-b/c", 10)).toEqual(["~/", "a-b/", "c"]);
    expect(breakable("feat/align-ios")).toBe("feat/\u200balign-\u200bios");
    expect(modeIcon("claude", "Bypass")).toBe("ShieldOff");
    expect(modeIcon("claude", "Plan Mode")).toBe("ShieldEllipsis");
    expect(modeIcon("claude", "Always Ask")).toBe("Shield");
    expect(modeIcon("omp", "Always Ask")).toBe("ShieldCheck");
    expect(modeIcon("codex", "Auto-review")).toBe("ShieldCheck");
    expect(modeIcon("copilot", "Allow All")).toBe("ShieldOff");
    expect(modeIcon("opencode", "Build")).toBe("Shield");
    expect(modeIcon("someone", "Write Approval")).toBe("ShieldAlert");
    expect(modeIcon("claude", "Something new")).toBe("Bot");
  });

  it("shows the detail host pill only for visible multi-host badges", async () => {
    const host: TaskHost = { id: "studio", label: "Studio", local: false, online: true };
    const row = async (value?: TaskHost) => hostByTestId((await render(details({ ...sample("sample-running"), host: value }))).root, "detail-agent");
    const badge = { color: "emerald", glyph: "Laptop", display: "icon" } as const;
    for (const agent of [await row(), await row({ ...host, badge: { ...badge, display: "hidden" } })]) {
      expect(agent.findAllByProps({ testID: "detail-host" })).toHaveLength(0);
    }
    const named = await row(host);
    expect(texts(hostByTestId(named, "detail-host"))).toEqual(["Studio"]);
    expect(texts(named)[0]).toBe("Studio");
    const icon = hostByTestId(await row({ ...host, badge }), "detail-host");
    expect(icons(icon)).toEqual(["Laptop"]);
    expect(texts(icon)).toEqual([]);
    expect(icon.props.accessibilityLabel).toBe("Studio");
    const label = "Build workstation — development environment 02";
    const offline = hostByTestId(await row({ ...host, label, online: false }), "detail-host");
    expect(texts(offline)).toEqual([label, "离线"]);
    const [name, state] = offline.findAll((node) => String(node.type) === "Text");
    expect(name!.props.numberOfLines).toBe(1);
    expect(state!.props.numberOfLines).toBe(1);
    expect(flat(state!.props.style)).toMatchObject({ flexShrink: 0 });
  });

  it("lists model, thinking and mode with icons", async () => {
    const tree = await render(details(sample("sample-input")));
    const agent = hostByTestId(tree.root, "detail-agent");
    expect(texts(hostByTestId(agent, "detail-model"))).toEqual(["Opus 5.5"]);
    expect(hostByTestId(agent, "detail-model").findAll((node) => (node.type as { name?: string }).name === "BrandMark")).toHaveLength(1);
    expect(texts(hostByTestId(agent, "detail-thinking"))).toEqual(["High"]);
    expect(icons(hostByTestId(agent, "detail-thinking"))).toEqual(["Brain"]);
    expect(texts(hostByTestId(agent, "detail-mode"))).toEqual(["Bypass"]);
    expect(icons(hostByTestId(agent, "detail-mode"))).toEqual(["ShieldOff"]);
  });

  it("shows hints and hover feedback on the detail chips", async () => {
    const card = { ...sample("sample-input"), labels: [{ name: "linear", color: null }] };
    const tree = await render(details(card));
    for (const [id, tip] of [["detail-model", `模型：${card.providerLabel} Opus 5.5`], ["detail-thinking", "思考强度：High"], ["detail-mode", "模式：Bypass"], ["detail-label-linear", "标签：linear"]] as const) {
      const chip = hostByTestId(tree.root, id);
      expect(tree.root.findAll((node) => node.props.testID === id && node.props.tip === tip)).toHaveLength(1);
      const background = flat(chip.props.style).backgroundColor;
      const tokens = taskTokens(LIGHT);
      expect(background).toBe(tokens.card.background);
      await act(async () => chip.props.onHoverIn());
      expect(flat(hostByTestId(tree.root, id).props.style).backgroundColor).toBe(detailColors(tokens).rowHover);
      expect(flat(hostByTestId(tree.root, id).props.style).boxShadow).toBeUndefined();
      await act(async () => chip.props.onHoverOut());
      expect(flat(hostByTestId(tree.root, id).props.style).backgroundColor).toBe(background);
      expect(flat(hostByTestId(tree.root, id).props.style).boxShadow).toBeUndefined();
    }
  });

  it("names the agent in the details' model chip for a subagent whose line names an effort but no model", async () => {
    const base = sample("sample-running");
    const card: TaskCard = { ...base, model: null, modelLabel: null, thinkingLabel: "High", modeLabel: null, subagent: { subtitle: "general-purpose · High · 518k tokens", type: "general-purpose" } };
    const agent = hostByTestId((await render(details(card))).root, "detail-agent");
    expect(texts(hostByTestId(agent, "detail-model"))).toEqual([base.providerLabel]);
    expect(texts(hostByTestId(agent, "detail-thinking"))).toEqual(["High"]);
  });

  it("leads the details' label chips with a solid tag in the label's colour, its hole the card's", async () => {
    const card = { ...sample("sample-input"), labels: [{ name: "linear", color: "#cc8f64" }, { name: "spare", color: null }] };
    const tree = await render(details(card));
    const tokens = buildTaskTokens(LIGHT.colors);
    const agent = hostByTestId(tree.root, "detail-agent");
    const tags = agent.findAllByType(TagMark).map((tag) => tag.props);
    expect(tags.map((tag) => tag.color)).toEqual(["#cc8f64", tokens.foregroundMuted]);
    expect(tags.every((tag) => tag.hole === tokens.card.background)).toBe(true);
    // Labels share the model row and wrap with it, the way a board card's pills do.
    expect(agent.children.filter((node): node is ReactTestInstance => typeof node !== "string").map((node) => node.props.testID)).toEqual([
      "detail-model",
      "detail-thinking",
      "detail-mode",
      "detail-label-linear",
      "detail-label-spare",
    ]);
    expect(flat(agent.props.style).flexWrap).toBe("wrap");
  });

  it("grows every agent and label chip together with the host's text size", async () => {
    const card = { ...sample("sample-input"), labels: [{ name: "linear", color: null }] };
    const pill = (node: ReactTestInstance) => {
      const style = flat(node.props.style);
      return (node.type as unknown) === "Pressable" && style.flexDirection === "row" && typeof style.height === "number" && style.borderRadius === style.height / 2;
    };
    const heights = (tree: ReactTestRenderer) =>
      hostByTestId(tree.root, "detail-agent").findAll(pill).map((chip) => flat(chip.props.style).height);
    expect(heights(await render(details(card)))).toEqual([20, 20, 20, 20]);
    const large = { ...LIGHT, typography: { fontSize: { ui: 21 } } };
    const scaled = await render(React.createElement(TasksTypography, { theme: large, children: details(card, { theme: large }) }));
    expect(heights(scaled)).toEqual([30, 30, 30, 30]);
  });
});

describe("overlays in the board's menu chrome", () => {
  const chromeOf = (theme: typeof LIGHT) => {
    const chrome = menuChrome(theme);
    return { backgroundColor: chrome.background, borderColor: chrome.edge, borderWidth: 1, borderRadius: 10, boxShadow: chrome.shadow };
  };

  it("draws the stop menu with the shared Linear menu", async () => {
    for (const theme of [LIGHT, DARK]) {
      const onStop = vi.fn();
      const card = sample("sample-running");
      const tree = await render(cardElement(card, { theme, onStop }));
      await act(async () => byLabel(tree.root, "停止选项").props.onPress());
      const menu = hostByTestId(tree.root, "task-card-stop-menu");
      expect(flat(menu.props.style)).toMatchObject({ position: "absolute", left: 0, top: 0, width: 220 });
      const panel = hostByTestId(menu, "menu-panel");
      // The menu panel's edge is its own half-point colour (`menuChrome().edge`).
      expect(flat(panel.props.style)).toMatchObject({ ...chromeOf(theme), borderColor: menuChrome(theme).edge });
      const rows = menu.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem");
      expect(rows.map((row) => texts(row))).toEqual([["仅停止此任务"], ["连同子任务一起停止", "2"]]);
      for (const row of rows) expect(flat(row.props.style)).toMatchObject({ height: 30, borderRadius: 6, marginHorizontal: 4 });
      // Leading marks: Stop's Power; the parent and child task hierarchy.
      expect(icons(rows[0]!)).toEqual(["Power"]);
      expect(icons(rows[1]!)).toEqual(["Network"]);
      await act(async () => rows[1]!.props.onPress());
      expect(onStop).toHaveBeenCalledWith(card, { withChildren: true });
      expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-stop-menu")).toHaveLength(0);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it.each([false, true])("offers scoped archive for a parent card (compact=%s)", async (compact) => {
    const onArchive = vi.fn();
    const card = { ...sample("sample-done"), children: sample("sample-running").children };
    const tree = await render(cardElement(card, { compact, onArchive }));
    await act(async () => byLabel(tree.root, "归档").props.onPress());
    expect(onArchive).toHaveBeenCalledWith(card.id, "self");
    await act(async () => byLabel(tree.root, "归档选项").props.onPress());
    const menu = hostByTestId(tree.root, "task-card-archive-split-menu");
    const rows = menu.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem");
    expect(rows.map((row) => texts(row))).toEqual([["仅归档当前卡片"], ["同时归档所有子任务", "3"]]);
    await act(async () => rows[1]!.props.onPress());
    expect(onArchive).toHaveBeenLastCalledWith(card.id, "tree");
  });

  it.each([LIGHT, DARK])("uses the archive action color for both menu icons", async (theme) => {
    const card = { ...sample("sample-done"), children: sample("sample-running").children };
    const tree = await render(cardElement(card, { theme, onArchive: vi.fn() }));
    await act(async () => byLabel(tree.root, "归档选项").props.onPress());
    const menu = hostByTestId(tree.root, "task-card-archive-split-menu");
    const icons = menu.findAll((node) => (node.type as unknown) === "Icon");
    expect(icons.map((icon) => [icon.props.name, icon.props.color])).toEqual([
      ["Archive", taskTokens(theme).card.archiveText],
      ["Network", taskTokens(theme).card.archiveText],
    ]);
  });

  it("opens the phone's stop menu in a native modal", async () => {
    const tree = await render(cardElement(sample("sample-running"), { compact: true, onStop: () => {} }));
    await act(async () => byLabel(tree.root, "停止选项").props.onPress());
    const menu = hostByTestId(tree.root, "task-card-stop-menu");
    expect(flat(menu.props.style).top).toBe(0);
    expect(tree.root.find((node) => (node.type as unknown) === "Modal").props.transparent).toBe(true);
  });

  it("frames the context tooltip in the menu chrome", async () => {
    for (const theme of [LIGHT, DARK]) {
      const tree = await render(cardElement(sample("sample-running"), { theme }));
      await act(async () => hostByTestId(tree.root, "task-card-context").props.onHoverIn());
      expect(flat(hostByTestId(tree.root, "task-card-context-details").props.style)).toMatchObject({ position: "absolute", ...chromeOf(theme), borderRadius: 8, paddingHorizontal: 8 });
      await act(async () => tree.unmount());
      renderer = null;
    }
    // The card itself keeps its own radius.
    const card = await render(cardElement(sample("sample-done")));
    expect(flat(hostByTestId(card.root, "task-card-sample-done").props.style).borderRadius).toBe(8);
  });
});

describe("TaskCardView chrome", () => {
  it.each([false, true])("keeps the card fill and raises its shadow on pointer press (compact=%s)", async (compact) => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const tree = await render(cardElement(sample("sample-done"), { compact }));
    const surface = () => flat(hostByTestId(tree.root, "task-card-sample-done").props.style);
    const rest = surface();
    expect(rest).toMatchObject({ borderRadius: 8, borderWidth: 1, borderColor: tokens.card.border, backgroundColor: tokens.card.background });
    expect(rest.boxShadow).toBe(tokens.card.shadow);
    await act(async () => hostByTestId(tree.root, "task-card-sample-done").props.onHoverIn());
    const hovered = surface();
    expect(hovered.backgroundColor).toBe(tokens.card.background);
    expect(hovered.borderColor).toBe(rest.borderColor);
    expect(hovered.boxShadow).toBe(tokens.card.shadow);
    expect(hovered.zIndex).toBe(2);
    vi.useFakeTimers();
    await act(async () => hostByTestId(tree.root, "task-card-sample-done").props.onPressIn());
    await act(async () => { vi.advanceTimersByTime(100); });
    const pressed = surface();
    expect(pressed.backgroundColor).toBe(tokens.card.background);
    expect(pressed.boxShadow).toBe(tokens.card.shadowHover);
    expect(pressed.transform).toBeUndefined();
    expect({ ...pressed, backgroundColor: 0, borderColor: 0, boxShadow: 0, zIndex: 0, transform: 0 }).toEqual({ ...rest, backgroundColor: 0, borderColor: 0, boxShadow: 0, zIndex: 0, transform: 0 });
    await act(async () => hostByTestId(tree.root, "task-card-sample-done").props.onPressOut());
    expect(surface().backgroundColor).toBe(tokens.card.background);
    vi.useRealTimers();
  });

  it.each([
    { compact: false, language: "zh" as const, reason: "Claude 月度支出已达上限 · 5 小时额度重置时间：5:30pm (Asia/Singapore)", action: "检查账户或组织的支出上限，调整后继续未完成的工作。" },
    { compact: true, language: "en" as const, reason: "Claude monthly spending limit reached · 5-hour limit resets 5:30pm (Asia/Singapore)", action: "Check the account or organization spending limit before continuing the unfinished work." },
  ])("shows the limit and reset on the card ($language, compact=$compact)", async ({ compact, language, reason, action }) => {
    const error = "You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage?from=cc_cli_limit_message · your 5-hour limit resets 5:30pm (Asia/Singapore)";
    const card = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error };
    const tree = await render(cardElement(card, { compact, language }));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))).toEqual([
      reason,
      action,
    ]);
  });

  it.each([
    ["You've hit your weekly limit · raise it at https://claude.ai/settings/usage?from=cc_cli_limit_message", "Claude 每周用量已达上限"],
    ["Provider exited with code 1: rate limit reached", "Claude 请求过于频繁"],
  ])("preserves the available reason: %s", async (error, expected) => {
    const card = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error };
    const tree = await render(cardElement(card));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))[0]).toBe(expected);
  });

  it.each([
    { provider: "claude", error: "Prompt is too long", reason: "Claude 上下文过长", action: "缩短输入", compact: false, theme: LIGHT, language: "zh" as const },
    { provider: "codex", error: "context_length_exceeded", reason: "Context is too long", action: "Shorten the input", compact: true, theme: DARK, language: "en" as const },
    { provider: "cursor", error: "Please authenticate to continue. Run `/login` to log in.", reason: "登录或 API 凭据有问题", action: "检查登录状态", compact: true, theme: LIGHT, language: "zh" as const },
    { provider: "grok", error: "Connection closed before response completed", reason: "Connection failed or timed out", action: "Check the network", compact: false, theme: DARK, language: "en" as const },
    { provider: "omp", error: "insufficient_quota", reason: "账户额度不足", action: "余额", compact: true, theme: DARK, language: "zh" as const },
    { provider: "gemini", error: "rate_limit_error", reason: "请求过于频繁", action: "降低请求频率", compact: true, theme: LIGHT, language: "zh" as const },
    { provider: "custom-provider", error: "model_not_found", reason: "Requested model or resource is unavailable", action: "Check the model name", compact: false, theme: DARK, language: "en" as const },
  ])("shows an actionable error on a $provider card", async ({ provider, error, reason, action, compact, theme, language }) => {
    const card = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, provider, error };
    const tree = await render(cardElement(card, { compact, theme, language }));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))[0]).toBe(reason);
    expect(texts(hostByTestId(tree.root, "task-card-error-action"))[0]).toContain(action);
  });

  it("formats a named account's failure with its Claude reason", async () => {
    const tree = await render(cardElement({ ...sample("sample-done"), lane: "review", status: "failed",
      provider: "work", errorProvider: "claude", error: "API Error: 529 Overloaded" }));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))[0]).toBe("Claude 服务暂不可用");
  });

  it("does not add a diagnosis to unknown errors or manually stopped cards", async () => {
    const card = { ...sample("sample-done"), lane: "done" as const, status: "done" as const, error: "An unexplained failure" };
    const tree = await render(cardElement(card));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))).toEqual([card.error]);
    await act(async () => tree.update(cardElement({ ...card, error: "API Error: 529 Overloaded", stoppedManually: true })));
    expect(tree.root.findAll((node) => node.props.testID === "task-card-error-action")).toHaveLength(0);
  });

  it("keeps a failed parent red while its children run, even without error text", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const card = { ...sample("sample-running"), waitingOnSubtasks: true, failedWhileWaiting: true, error: null };
    const tree = await render(cardElement(card));
    expect(flat(hostByTestId(tree.root, "task-card-sample-running").props.style).borderColor).toBe(tokens.card.failedBorder);
    await act(async () => tree.update(cardElement({ ...card, error: "Worker failed" })));
    const reason = tree.root.find((node) => (node.type as unknown) === "Text" && node.props.children === "Worker failed");
    expect(flat(reason.props.style).color).toBe(tokens.danger);
  });

  it("tints a failed card in danger red, unless it is the sidebar's card", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const failed = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error: "You've hit your session limit" };
    const tree = await render(cardElement(failed));
    const surface = () => flat(hostByTestId(tree.root, "task-card-sample-done").props.style);
    expect(surface()).toMatchObject({ backgroundColor: tokens.card.failed, borderColor: tokens.card.failedBorder });
    await act(async () => hostByTestId(tree.root, "task-card-sample-done").props.onHoverIn());
    expect(surface().backgroundColor).toBe(tokens.card.failed);
    await act(async () => tree.update(cardElement(failed, { current: true })));
    expect(surface()).toMatchObject({ backgroundColor: tokens.card.current, borderColor: tokens.card.currentBorder });
    await act(async () => tree.update(cardElement(failed, { highlighted: true })));
    expect(surface()).toMatchObject({ backgroundColor: tokens.card.highlight, borderColor: tokens.accent });
    // The reason keeps its danger red under the selection.
    const reason = tree.root.find((node) => (node.type as unknown) === "Text" && node.props.children === "Claude 用量已达上限");
    expect(flat(reason.props.style).color).toBe(tokens.danger);
  });

  it("mixes the failed tint at 5% on a light theme and 8% on a dark one", async () => {
    for (const [theme, ratio] of [[LIGHT, 0.05], [DARK, 0.08]] as const) {
      const tokens = buildTaskTokens(theme.colors);
      expect(tokens.card.failed).toBe(mix(tokens.card.background, tokens.danger, ratio));
      const failed = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error: "HTTP 503" };
      const tree = await render(cardElement(failed, { theme }));
      expect(flat(hostByTestId(tree.root, "task-card-sample-done").props.style).backgroundColor).toBe(tokens.card.failed);
      await act(async () => tree.unmount());
      renderer = null;
    }
  });

  it("deepens a failed phone card's tint while it is pressed, and drops it after", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const failed = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error: "HTTP 503" };
    const tree = await render(cardElement(failed, { compact: true }));
    const card = () => hostByTestId(tree.root, "task-card-sample-done");
    vi.useFakeTimers();
    await act(async () => card().props.onPressIn());
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(flat(card().props.style).backgroundColor).toBe(tokens.card.failedHover);
    await act(async () => card().props.onPressOut());
    expect(flat(card().props.style).backgroundColor).toBe(tokens.card.failed);
    vi.useRealTimers();
  });

  it("draws inner block rules at 0.5 pt across failed and non-failed cards", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const failed = { ...sample("sample-running"), lane: "review" as const, status: "failed" as const, stoppable: false, error: "HTTP 503" };
    const states = [{}, { current: true }, { highlighted: true }];
    const rules = (tree: ReactTestRenderer) => ["task-card-reason", "task-card-subtasks"].map((id) => flat(hostByTestId(tree.root, id).props.style));
    const tree = await render(cardElement(failed, { subtasksExpanded: true }));
    for (const state of states) {
      await act(async () => tree.update(cardElement(failed, { subtasksExpanded: true, ...state })));
      for (const rule of rules(tree)) expect(rule).toMatchObject({ borderTopWidth: 0.5, borderTopColor: tokens.card.failedBorder });
    }
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    try {
      for (const state of states) {
        await act(async () => tree.update(cardElement(failed, { subtasksExpanded: true, ...state })));
        for (const rule of rules(tree)) expect(rule).toMatchObject({ borderWidth: 0, boxShadow: `inset 0 0.5px 0 0 ${tokens.card.failedBorder}` });
      }
      const running = sample("sample-running");
      await act(async () => tree.update(cardElement(running, { subtasksExpanded: true, current: true })));
      expect(flat(hostByTestId(tree.root, "task-card-subtasks").props.style)).toMatchObject({ borderWidth: 0, boxShadow: `inset 0 0.5px 0 0 ${tokens.card.buttonBorder}` });
    } finally {
      delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
    }
    const running = sample("sample-running");
    await act(async () => tree.update(cardElement(running, { subtasksExpanded: true, current: true })));
    expect(flat(hostByTestId(tree.root, "task-card-subtasks").props.style)).toMatchObject({ borderTopWidth: 0.5, borderTopColor: tokens.card.buttonBorder });
  });

  it("caps a long reason at three lines on the card", async () => {
    const failed = { ...sample("sample-done"), lane: "review" as const, status: "failed" as const, error: LONG_ERROR };
    const tree = await render(cardElement(failed));
    const reason = hostByTestId(tree.root, "task-card-reason").find((node) => (node.type as unknown) === "Text" && node.props.children === LONG_ERROR);
    expect(reason.props.numberOfLines).toBe(3);
  });

  it("puts a limit's reset time on the card and waits for it in the next step", async () => {
    const card = { ...sample("sample-done"), provider: "codex", lane: "review" as const, status: "failed" as const, error: "You've hit your usage limit. Upgrade to Pro or try again at 3:04 PM." };
    const tree = await render(cardElement(card));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))).toEqual(["账户用量已达上限 · 额度重置时间：3:04 PM", "额度重置后继续未完成的工作。"]);
    await act(async () => tree.update(cardElement({ ...card, error: "You've hit your usage limit. Try again in 5 minutes." }, { language: "en" })));
    expect(texts(hostByTestId(tree.root, "task-card-reason"))).toEqual(["You've hit your usage limit. Try again in 5 minutes.", "Check account usage and continue once the limit is restored."]);
  });

  it("keeps the phone card tint while its long-press menu is open", async () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    const tree = await render(cardElement(sample("sample-done"), { compact: true }));
    const card = () => hostByTestId(tree.root, "task-card-sample-done");
    await act(async () => card().props.onPressIn());
    await act(async () => card().props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    await act(async () => card().props.onPressOut());
    expect(flat(card().props.style)).toMatchObject({ backgroundColor: tokens.card.hoverBackground });
    expect(flat(card().props.style).transform).toBeUndefined();
  });
});

/** Paseo v0.12.0's default themes as the plugin sees them, and two palettes of our own. */
const PALETTES = {
  paseoLight: {
    surface0: "#ffffff", surface1: "#fafafa", surface2: "#f4f4f5", border: "#e4e4e7", foreground: "#1a1a1e",
    foregroundMuted: "#71717a", accent: "#20744a", accentForeground: "#ffffff",
    statusSuccess: "#3e704a", statusWarning: "#7b5d39", statusDanger: "#9d433b",
  },
  paseoDark: {
    surface0: "#181b1a", surface1: "#1e2120", surface2: "#272a29", border: "#252b2a", foreground: "#fafafa",
    foregroundMuted: "#a1a5a4", accent: "#20744a", accentForeground: "#ffffff",
    statusSuccess: "#6cb17b", statusWarning: "#c09664", statusDanger: "#d8847b",
  },
  sepiaLight: {
    surface0: "#fbf6ec", surface1: "#f4ecdc", surface2: "#ece2cf", border: "#e2d5bd", foreground: "#3b2f22",
    foregroundMuted: "#7a6650", accent: "#a0522d", accentForeground: "#fff8ee",
    statusSuccess: "#5b7a3a", statusWarning: "#9a6a1f", statusDanger: "#a63d2f",
  },
  blueDark: {
    surface0: "#0f1626", surface1: "#152036", surface2: "#1c2944", border: "#26365a", foreground: "#e6edf8",
    foregroundMuted: "#8fa0bf", accent: "#4c8dff", accentForeground: "#0f1626",
    statusSuccess: "#58c08a", statusWarning: "#e0b25c", statusDanger: "#f0707a",
  },
};

describe("card tokens follow the host theme", () => {
  for (const [name, colors] of Object.entries(PALETTES)) {
    it(`derives every card colour from ${name}`, async () => {
      const tokens = buildTaskTokens(colors);
      const dark = name.endsWith("Dark");
      expect(tokens.isDark).toBe(dark);
      const card = tokens.card;
      const bg = dark ? colors.surface2 : colors.surface0;
      expect(card.background).toBe(bg);
      expect(card.hoverBackground).toBe(mix(bg, colors.foreground, 0.04));
      expect(card.hoverBackground).not.toBe(bg);
      expect(card.border).toBe(colors.border);
      expect(card.pillBorder).toBe(mix(colors.border, colors.foreground, dark ? 0.08 : 0.05));
      // A neutral button's half-pixel outline: a step further on a dark theme, where the border all but matches the card.
      expect(card.buttonBorder).toBe(mix(colors.border, colors.foreground, dark ? 0.2 : 0.05));
      expect(card.pillFill).toBe(mix(bg, colors.foreground, dark ? 0.06 : 0.035));
      expect(card.primaryHover).toBe(mix(bg, colors.accent, dark ? 0.16 : 0.1));
      expect(card.dangerHover).toBe(mix(bg, colors.statusDanger, dark ? 0.16 : 0.1));
      expect(tokens.danger).toBe(colors.statusDanger);
      expect(tokens.warning).toBe(colors.statusWarning);
      expect(tokens.success).toBe(colors.statusSuccess);
      expect(tokens.foreground).toBe(colors.foreground);
      expect(tokens.foregroundMuted).toBe(colors.foregroundMuted);
      // Data colours keep their hue; only the tint's strength follows the theme.
      expect(pillTint(tokens, "#8b5cf6").background).toBe(mix(bg, "#8b5cf6", dark ? 0.16 : 0.1));
      // Shadows: black, fainter on a light theme than the stronger dark-theme ones.
      const alpha = (shadow: string) => Number(/rgba\(0, 0, 0, ([0-9.]+)\)/.exec(shadow)![1]);
      expect(alpha(card.shadow) < alpha(card.shadowHover)).toBe(true);

      // The rendered card uses them: fill, hairline colour, title and meta text, the stop pill.
      const theme = { colors };
      const tree = await render(cardElement(sample("sample-child-1"), { theme, onStop: () => {}, stopPhase: "confirming" }));
      const surface = flat(hostByTestId(tree.root, "task-card-sample-child-1").props.style);
      expect(surface).toMatchObject({ backgroundColor: bg, borderColor: colors.border });
      expect(flat(hostByTestId(tree.root, "task-card-title").props.style).color).toBe(colors.foreground);
      expect(flat(hostByTestId(tree.root, "task-card-meta-location").props.style).color).toBe(colors.foregroundMuted);
      const armed = byLabel(tree.root, "确认停止");
      expect(flat(armed.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: colors.statusDanger });
      expect(flat(armed.find((node) => (node.type as unknown) === "Text").props.style).color).toBe(colors.statusDanger);
      await act(async () => tree.unmount());
      renderer = null;
    });
  }

  it("lands near Linear's measured greys on Paseo's default light theme", () => {
    const card = buildTaskTokens(PALETTES.paseoLight).card;
    // Linear: hover #f5f5f5, pill hairline #d8d8da on white.
    expect(card.hoverBackground).toBe("#f6f6f6");
    expect(card.pillBorder).toBe("#dadadd");
  });
});

describe("formatters", () => {
  it("formats durations, waits, estimates and relative times in both languages", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(12 * 60_000 + 30_000)).toBe("12m 30s");
    expect(formatDuration(65 * 60_000 + 5_000)).toBe("1h 5m");
    const local = (day: number, hours: number, minutes: number) => new Date(2026, 9, day, hours, minutes).getTime();
    expect(formatClockTime(local(20, 9, 5), local(20, 23, 0))).toBe("09:05");
    expect(formatClockTime(local(19, 23, 58), local(20, 0, 10))).toBe("10/19 23:58");
    expect(formatClockTime(new Date(2025, 11, 31, 23, 59).getTime(), new Date(2026, 0, 1).getTime())).toBe("2025/12/31 23:59");
    expect(formatWait(4 * 60_000 + 20_000, "zh")).toBe("等待 4m");
    expect(formatWait(4 * 60_000, "en")).toBe("Waiting 4m");
    expect(formatApprox(8 * 60_000, "zh")).toBe("8m");
    expect(formatApprox(20_000, "en")).toBe("~1m");
    expect(formatApprox(90 * 60_000, "zh")).toBe("1h 30m");
    expect(formatRelative(5 * 60_000, "zh")).toBe("5 分钟前");
    expect(formatRelative(5 * 60_000, "en")).toBe("5m ago");
    expect(formatRelative(10_000, "zh")).toBe("刚刚");
    expect(formatRelative(3 * 3_600_000, "en")).toBe("3h ago");
    expect(formatRelative(2 * 86_400_000, "zh")).toBe("2 天前");
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(182_000)).toBe("182k");
    expect(formatTokens(1_000_000)).toBe("1M");
    expect(formatTokens(2_000_000)).toBe("2M");
    expect(formatTokens(1_100_000)).toBe("1.1M");
    expect(formatTokens(1_200_000)).toBe("1.2M");
    expect(formatTokens(1_010_000)).toBe("1.01M");
    expect(formatTokens(1_250_000)).toBe("1.25M");
    // Three figures at most, rounding up to the next unit. A trailing decimal zero is omitted.
    expect([950, 12_345, 812_000, 999_600, 15_322_587, 354_800_101, 1_234_000_000].map(formatTokenTotal)).toEqual(["950", "12.3k", "812k", "1M", "15.3M", "355M", "1.23B"]);
    expect([12_000, 32_000_000, 32_500_000, 10_000_000].map(formatTokenTotal)).toEqual(["12k", "32M", "32.5M", "10M"]);
  });

  it("shortens only the daemon home directory", () => {
    expect(tildePath("/Users/dev/code/app", "/Users/dev")).toBe("~/code/app");
    expect(tildePath("/Users/dev", "/Users/dev")).toBe("~");
    expect(tildePath("/Users/devs-shared/x", "/Users/dev")).toBe("/Users/devs-shared/x");
    expect(tildePath("/home/alice/src", "/home/alice")).toBe("~/src");
    expect(tildePath("C:\\Users\\Alice\\code\\app", "c:/users/alice")).toBe("~\\code\\app");
    expect(tildePath("/Users/dev/code/app")).toBe("/Users/dev/code/app");
  });

  it("summarises subtasks", () => {
    const children = sample("sample-running").children;
    expect(subtaskSummary(children, "zh")).toBe("3 个子任务：2 运行中 · 1 已完成");
    expect(subtaskSummary(children, "en")).toBe("3 subtasks: 2 running · 1 done");
  });

  it("derives the prototype's tokens from the host colours", () => {
    const tokens = buildTaskTokens(LIGHT.colors);
    expect(tokens.isDark).toBe(false);
    // mix(foregroundMuted, surface0, 22%) = surface0 + 22% towards muted.
    expect(tokens.dotGrid).toBe("#dedee1");
    expect(tokens.scrim).toBe("rgba(0, 0, 0, 0.32)");
    expect(buildTaskTokens(DARK.colors).scrim).toBe("rgba(0, 0, 0, 0.56)");
  });
});

describe("StatusIcon steps", () => {
  it("turns the ring in twelve held steps per period", async () => {
    const { STATUS_RING_STEPS } = await import("../../client/tasks/cards/status-icon");
    const { steppedEasing } = await import("../../client/ui/tokens/motion");
    const easing = steppedEasing(STATUS_RING_STEPS);
    expect(STATUS_RING_STEPS).toBe(12);
    expect([0, 0.08, 1 / 12, 0.5, 0.999, 1].map((t) => Math.round(easing(t) * 360))).toEqual([0, 0, 30, 180, 330, 330]);
  });
});


describe("responsive task actions", () => {
  it("folds complete labels from the left, retaining the rightmost label longest", () => {
    const sizes = [{ full: 80, icon: 32 }, { full: 140, icon: 32 }, { full: 80, icon: 32 }];
    expect(actionIconOnly(316, sizes, 8)).toEqual([false, false, false]);
    expect(actionIconOnly(280, sizes, 8)).toEqual([true, false, false]);
    expect(actionIconOnly(220, sizes, 8)).toEqual([true, true, false]);
    expect(actionIconOnly(120, sizes, 8)).toEqual([true, true, true]);
    expect(actionIconOnly(316, sizes, 8)).toEqual([false, false, false]);
  });

  it("folds the main answer's label last, wherever it sits in the row", () => {
    const sizes = [{ full: 80, icon: 32, keep: true }, { full: 80, icon: 32 }, { full: 80, icon: 32 }];
    expect(actionIconOnly(250, sizes, 8)).toEqual([false, true, false]);
    expect(actionIconOnly(200, sizes, 8)).toEqual([false, true, true]);
    expect(actionIconOnly(120, sizes, 8)).toEqual([true, true, true]);
  });

  // The details surfaces keep their existing icon-folding behavior.
  it.each(["sidebar", "sheet"] as const)("keeps Allow's label after Deny folds on the %s", async (surface) => {
    const card = sample("sample-input");
    const buttons = permissionButtons(card.permission!, "en");
    const shared = { card, theme: LIGHT, language: "en" as const, strings: BOARD_STRINGS.en.sidebar, permissionButtons: buttons, onPermission() {} };
    const element = surface === "sidebar" ? React.createElement(TaskDetailCards, { ...shared, now: NOW, touch: true }) : React.createElement(DetailActionBar, shared);
    const tree = await render(element);
    // A tool permission's answers take their own row under the divider on a phone too.
    const rowId = { sidebar: "detail-permission-actions", sheet: "detail-action-bar" }[surface];
    const row = () => hostByTestId(tree.root, rowId);
    const labels = () => row().findAll((node) => (node.type as unknown) === "Text" && typeof node.props.onLayout === "function");
    await act(async () => {
      row().props.onLayout({ nativeEvent: { layout: { width: 2000 } } });
      for (const label of labels()) label.props.onLayout({ nativeEvent: { layout: { width: 40 } } });
    });
    // Deny's and Allow's labels measure the same: narrow the row until the first one has to go.
    const folded = () => texts(byLabel(row(), "Allow")).length + texts(byLabel(row(), "Deny")).length < 2;
    let width = 600;
    while (!folded() && width > 0) {
      width -= 4;
      await act(async () => row().props.onLayout({ nativeEvent: { layout: { width } } }));
    }
    expect(texts(byLabel(row(), "Allow"))).toEqual(["Allow"]);
    expect(texts(byLabel(row(), "Deny"))).toEqual([]);
    expect(icons(byLabel(row(), "Deny"))).toEqual(["X"]);
  });

  // A question's options are its own words: no Check or X, never folded to an
  // icon, in the request's order, each answering with its label as written.
  it.each(["card", "phone card", "sidebar", "sheet"] as const)("keeps a question's written options whole and in order on the %s", async (surface) => {
    const asking = previewSampleCards(NOW).find((item) => item.id === "sample-question")!;
    const options = ["先不要改", "Go ahead"];
    const card: TaskCard = { ...asking, permission: { ...asking.permission!, summary: "按上述方案执行吗？", questions: [{
      id: "0", header: "Question 1", question: "按上述方案执行吗？", multiSelect: false, options: options.map((label) => ({ label })),
    }] } };
    const buttons = permissionButtons(card.permission!, "zh");
    const pressed: string[] = [];
    const onPermission = (...args: unknown[]) => { pressed.push((args.at(-1) as { answers?: Record<string, string> }).answers!["Question 1"]!); };
    const shared = { card, theme: LIGHT, language: "zh" as const, strings: BOARD_STRINGS.zh.sidebar, permissionButtons: buttons, onPermission, onOpen() {}, stop: { phase: "idle" as const, onPress() {} } };
    const element = surface === "card" || surface === "phone card"
      ? cardElement(card, { compact: surface === "phone card", language: "zh", permissionButtons: buttons, onPermission, onOpen() {}, onStop() {} })
      : surface === "sidebar" ? React.createElement(TaskDetailCards, { ...shared, now: NOW, touch: true }) : React.createElement(DetailActionBar, shared);
    const tree = await render(element);
    const rowId = { card: "task-card-answer-actions", "phone card": "task-card-question-actions", sidebar: "detail-permission-actions", sheet: "detail-action-bar" }[surface];
    const row = () => hostByTestId(tree.root, rowId);
    await act(async () => {
      row().props.onLayout({ nativeEvent: { layout: { width: 60 } } });
      for (const label of row().findAll((node) => (node.type as unknown) === "Text" && typeof node.props.onLayout === "function")) {
        label.props.onLayout({ nativeEvent: { layout: { width: 80 } } });
      }
    });
    const answers = row().findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button" && options.includes(node.props.accessibilityLabel));
    expect(answers.map((node) => node.props.accessibilityLabel)).toEqual(options);
    for (const [index, answer] of answers.entries()) {
      expect(texts(answer)).toEqual([options[index]]);
      if (surface === "card" || surface === "phone card") expect(answer.find((node) => (node.type as unknown) === "Text").props.numberOfLines).toBeUndefined();
      expect(icons(answer)).toEqual([]);
      await act(async () => answer.props.onPress());
    }
    expect(pressed).toEqual(options);
    // A free-text answer still goes through the agent tab.
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "button" && node.props.accessibilityLabel === cardStrings("zh").openTab)).not.toHaveLength(0);
  });

  it.each([false, true])("folds a child card's actions and restores them after resizing (compact=%s)", async (compact) => {
    const card = sample("sample-child-1");
    const onOpen = vi.fn();
    const tree = await render(cardElement(card, { compact, onOpen, onStop: () => {}, language: "zh" }));
    const row = () => hostByTestId(tree.root, compact ? "task-card-actions" : "task-card-control-row")
      .find((node) => typeof node.type === "string" && typeof node.props.onLayout === "function");
    await act(async () => {
      row().props.onLayout({ nativeEvent: { layout: { width: 240 } } });
      for (const label of row().findAll((node) => (node.type as unknown) === "Text" && typeof node.props.onLayout === "function")) {
        label.props.onLayout({ nativeEvent: { layout: { width: texts(label).join("").includes("父") ? 120 : 50 } } });
      }
    });
    expect(icons(byLabel(tree.root, "打开父任务"))).toEqual(["CornerLeftUp"]);
    expect(texts(byLabel(tree.root, "打开父任务"))).toEqual([]);
    expect(texts(byLabel(tree.root, "停止"))).toEqual([]);
    expect(texts(byLabel(tree.root, "打开"))).toEqual(["打开"]);
    byLabel(tree.root, "打开父任务").props.onPress();
    expect(onOpen).toHaveBeenLastCalledWith(card.parent!.id);
    byLabel(tree.root, "打开").props.onPress();
    expect(onOpen).toHaveBeenLastCalledWith(card.id);
    await act(async () => row().props.onLayout({ nativeEvent: { layout: { width: 900 } } }));
    expect(texts(byLabel(tree.root, "打开父任务"))).toEqual(["打开父任务"]);
    expect(texts(byLabel(tree.root, "停止"))).toEqual(["停止"]);
  });

  it.each(["sidebar", "sheet"])("applies ordered folding and busy semantics in the %s", async (surface) => {
    const card = sample("sample-running");
    const props = { card, theme: LIGHT, language: "zh" as const, strings: BOARD_STRINGS.zh.sidebar, onOpen: () => {}, stop: { phase: "stopping" as const, onPress() {} } };
    const element = surface === "sidebar" ? React.createElement(TaskDetailCards, { ...props, now: NOW, touch: true }) : React.createElement(DetailActionBar, props);
    const tree = await render(element);
    const rowId = surface === "sidebar" ? "detail-actions" : "detail-action-bar";
    const stopId = surface === "sidebar" ? "detail-stop" : "detail-bar-stop";
    const row = () => hostByTestId(tree.root, rowId);
    await act(async () => {
      row().props.onLayout({ nativeEvent: { layout: { width: 150 } } });
      for (const label of row().findAll((node) => (node.type as unknown) === "Text" && typeof node.props.onLayout === "function")) {
        label.props.onLayout({ nativeEvent: { layout: { width: 70 } } });
      }
    });
    const stop = hostByTestId(tree.root, stopId);
    expect(texts(stop)).toEqual([]);
    expect(stop.props.accessibilityLabel).toBe("停止");
    expect(stop.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(hostByTestId(stop, `${stopId}-spinner`)).toBeDefined();
    await act(async () => row().props.onLayout({ nativeEvent: { layout: { width: 600 } } }));
    expect(texts(hostByTestId(tree.root, stopId))).toEqual(["停止"]);
  });
});


describe("TaskCardView long-press menu", () => {
  const rows = (root: ReactTestInstance) => root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "menuitem");
  const choose = async (root: ReactTestInstance, label: string) => {
    await act(async () => rows(root).find((row) => row.props.accessibilityLabel === label)!.props.onPress());
  };

  it.each([false, true])("opens the shared actions on native and preserves tap selection (compact=%s)", async (compact) => {
    const card = sample("sample-running");
    const onSelect = vi.fn();
    const onDetails = vi.fn();
    const onLongPress = vi.fn();
    const onStop = vi.fn();
    const tree = await render(cardElement(card, { compact, onSelect, onDetails, onLongPress, onStop }));
    const surface = () => hostByTestId(tree.root, `task-card-${card.id}`);
    await act(async () => surface().props.onPress());
    expect(onSelect).toHaveBeenCalledWith(card);
    onSelect.mockClear();
    expect(surface().props.delayLongPress).toBe(450);
    await act(async () => surface().props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    expect(onLongPress).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onDetails).not.toHaveBeenCalled();
    expect(rows(tree.root).map((row) => row.props.accessibilityLabel)).toEqual([
      "打开", "修改标题", "复制会话 ID", "复制标题", "复制工作区名称", "复制项目名称", "仅停止此任务", "连同子任务一起停止",
    ]);
    expect(rows(tree.root).every((row) => Number(flat(row.props.style).minHeight ?? flat(row.props.style).height) >= 44)).toBe(true);
    await choose(tree.root, "连同子任务一起停止");
    expect(onStop).toHaveBeenCalledWith(card, { withChildren: true, dialog: true });
    expect(tree.root.findAll((node) => typeof node.type === "string" && node.props.testID === "task-card-menu")).toHaveLength(0);
  });

  it("places the subtask read action after auto-title before the copy section", () => {
    const card = sample("sample-running");
    const sections = cardMenuSections(card, cardStrings("zh"), {
      copy() {}, children: card.children.length, autoTitle() {},
      readChildren: { resolve: () => card, press() {} },
    });
    expect(sections[0]?.items.map(item => item.key)).toEqual(["auto-title", "read-children"]);
    expect(sections[1]?.key).toBe("copy");
  });

  it.each([false, true])("reads the remaining eligible children of a collapsed card (compact=%s)", async compact => {
    const parent = sample("sample-running");
    const ids = ["first", "second", "already-read", "read-elsewhere"];
    const card = { ...parent, children: ids.map(id => ({ ...parent.children[0]!, id })) };
    const unread = new Map(ids.filter(id => id !== "already-read").map(id => [id, { ...sample("sample-done"), id }]));
    const onRead = vi.fn((child: TaskCard) => { unread.delete(child.id); });
    const tree = await render(cardElement(card, {
      compact, subtasksExpanded: false, onRead, readableChild: (_, row) => unread.get(row.id),
    }));
    const open = () => hostByTestId(tree.root, `task-card-${card.id}`).props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } });
    await act(async () => open());
    unread.delete("read-elsewhere");
    await choose(tree.root, "将子任务标为已读");
    expect(onRead.mock.calls.map(([child]) => child.id)).toEqual(["first", "second"]);
    await act(async () => open());
    expect(rows(tree.root).map(row => row.props.accessibilityLabel)).not.toContain("将子任务标为已读");
  });

  it.each([false, true])("copies from the menu and dismisses its surface (compact=%s)", async (compact) => {
    clipboard.copyText.mockClear();
    const tree = await render(cardElement(sample("sample-running"), { compact }));
    const open = () => hostByTestId(tree.root, "task-card-sample-running").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } });
    await act(async () => open());
    await choose(tree.root, "复制会话 ID");
    expect(clipboard.copyText).toHaveBeenCalledWith("sample-running");
    await act(async () => open());
    await act(async () => {
      const modal = tree.root.find((node) => (node.type as unknown) === "Modal");
      if (compact) modal.props.onOpenChange(false);
      else modal.props.onRequestClose();
    });
    expect(rows(tree.root)).toHaveLength(0);
  });

  it.each([
    ["sample-done", "归档", "onArchive"],
    ["sample-archived", "取消归档", "onUnarchive"],
  ] as const)("runs %s's available action from the menu", async (id, label, callback) => {
    const action = vi.fn();
    const card = id === "sample-archived"
      ? { ...sample("sample-done"), id, lane: "archived" as const, status: "archived" as const, archived: "agent" as const }
      : sample(id);
    const tree = await render(cardElement(card, { [callback]: action }));
    await act(async () => hostByTestId(tree.root, `task-card-${id}`).props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    await choose(tree.root, label);
    expect(action).toHaveBeenCalledWith(id);
  });

  it("marks a readable card read and removes the action while pending", async () => {
    const card = { ...sample("sample-done"), readable: true };
    const onRead = vi.fn();
    const tree = await render(cardElement(card, { onRead }));
    const open = () => hostByTestId(tree.root, `task-card-${card.id}`).props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } });
    await act(async () => open());
    await choose(tree.root, "标为已读");
    expect(onRead).toHaveBeenCalledWith(card);
    await act(async () => tree.update(cardElement(card, { onRead, readPending: true })));
    await act(async () => open());
    expect(rows(tree.root).map((row) => row.props.accessibilityLabel)).not.toContain("标为已读");
  });

  it("does not open the menu when the board rejects a press after a swipe", async () => {
    const tree = await render(cardElement(sample("sample-running"), { onLongPress: () => false }));
    await act(async () => hostByTestId(tree.root, "task-card-sample-running").props.onLongPress({ nativeEvent: { pageX: 140, pageY: 280 } }));
    expect(rows(tree.root)).toHaveLength(0);
  });
});
