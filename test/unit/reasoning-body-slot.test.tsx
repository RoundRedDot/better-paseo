import React from "react";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginTheme } from "@getpaseo/plugin";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null),
  usePaseo: () => null,
  useSettings: () => ({ data: undefined, status: "loading" }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  copyText: () => Promise.resolve(true),
  useToast: () => ({ show() {}, error() {}, success() {} }),
}));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  noteHover() {},
  useInputCapabilities: () => ({ hover: true, touch: false, native: false }),
}));
vi.mock("../../client/state/home-directory", () => ({
  useHomeDirectory: () => undefined,
}));
vi.mock("../../client/components/tool-callouts", () => ({
  ToolCallout: (props: Record<string, unknown>) => React.createElement("ToolCallout", props),
  FileEditsPreview: (props: Record<string, unknown>) => React.createElement("FileEditsPreview", props),
}));

import { Dimensions } from "react-native";
import {
  REASONING_BODY_SLOT_SYMBOL,
  createReasoningBodySlotRegistry,
  getReasoningBodySlotRegistry,
  type ReasoningBodySlotProps,
} from "../../client/reasoning/body-slot";
import { segmentReasoning } from "../../client/reasoning/segment";
import { TurnWorkCard } from "../../client/components/turn-work-card";
import { ReasoningCard } from "../../client/components/reasoning-trace";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { createTurnFooterStore } from "../../client/state/turn-footers";
import { collectTurnWork, splitTurns, type TurnWork } from "../../client/state/turn-work";
import { updateEnhancerPreferences } from "../../client/preferences";
import { detailsApi, useDetails } from "../../client/details/details-store";
import { getBlock } from "../../client/details/block-registry";
import { BlockPlacementContext } from "../../client/details/contracts";
import { resetDisclosureStore } from "../../client/state/disclosure-store";
import { resetWorkFilterStore } from "../../client/state/work-filter-store";
import {
  DEFAULT_TIMELINE_TRANSLATION_SETTINGS,
  publishTranslationSettings,
  resetTranslationSettingsStoreForTests,
} from "../../client/translation/settings-store";
import { resetTranslationStoreForTests } from "../../client/translation/store";
import { timelineEntry as entry } from "./helpers/turn-timeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const theme: PluginTheme = {
  colors: {
    surface0: "#ffffff",
    surface1: "#eeeeee",
    surface2: "#dddddd",
    border: "#cccccc",
    foreground: "#111111",
    foregroundMuted: "#666666",
    accent: "#0055ff",
    accentForeground: "#ffffff",
    statusSuccess: "#198754",
    statusWarning: "#a36a00",
    statusDanger: "#d92d20",
  },
};

const tokens = buildThemeTokens(theme.colors);
const host = { id: "host-local", label: "Local Host" };

const tool = (callId: string, detail: ToolCallTimelineItem["detail"], name = "Read") =>
  ({ type: "tool_call", name, callId, status: "completed", error: null, detail }) as ToolCallTimelineItem;

function makeCompletedTurn(): TurnWork {
  const entries = [
    entry({ type: "user_message", text: "fix" }, 1),
    entry({ type: "reasoning", text: "**Check the root first**, then fix the path.\nMore." }, 2),
    entry(tool("r1", { type: "read", filePath: "a.ts" }, "Read"), 3),
    entry({ type: "assistant_message", text: "done" }, 4),
  ];
  const span = splitTurns(entries, { running: false, activeTurnId: null, fromStart: true })[0]!;
  return collectTurnWork(entries, span, "r:4000:done");
}

function collectText(root: ReactTestInstance): string[] {
  return root
    .findAll((node) => (node.type as unknown) === "Text")
    .map((node) => node.children.filter((child) => typeof child === "string").join(""));
}

function pressText(root: ReactTestInstance, label: string) {
  const target = root
    .findAll(
      (node) =>
        typeof node.props?.onPress === "function" &&
        (node.props.accessibilityLabel === label ||
          node.findAll((child: ReactTestInstance) => child.children.some((part) => part === label)).length > 0),
    )
    .at(-1);
  if (!target) throw new Error(`nothing to press for ${label}`);
  act(() => {
    target.props.onPress();
  });
}

function resetGlobalSlotRegistry() {
  delete (globalThis as Record<PropertyKey, unknown>)[REASONING_BODY_SLOT_SYMBOL];
}

beforeEach(() => {
  resetGlobalSlotRegistry();
  vi.spyOn(Dimensions, "get").mockReturnValue({ width: 1000, height: 844, scale: 2, fontScale: 1 });
  updateEnhancerPreferences({ language: "zh", blockDetails: true });
  publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true });
});

afterEach(() => {
  detailsApi.close("agent");
  resetDisclosureStore();
  resetWorkFilterStore();
  resetTranslationSettingsStoreForTests();
  resetTranslationStoreForTests();
  resetGlobalSlotRegistry();
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
  vi.restoreAllMocks();
});

describe("paseo.reasoningBodySlot.v1 registry", () => {
  it("tracks host refcounts per (hostId, scope), cleans up idempotently, and notifies on active flips", () => {
    const registry = createReasoningBodySlotRegistry();
    const listener = vi.fn();
    const unsubscribe = registry.subscribe(listener);

    expect(registry.hasActiveHost()).toBe(false);
    expect(registry.hasActiveHost("host-a")).toBe(false);

    const releaseGlobal1 = registry.registerHost("better-paseo");
    expect(registry.hasActiveHost()).toBe(true);
    expect(registry.hasActiveHost("host-a")).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // Second registration increments refcount without flipping active state.
    const releaseGlobal2 = registry.registerHost("better-paseo");
    expect(listener).toHaveBeenCalledTimes(1);

    // First release keeps the host active; calling it twice is idempotent.
    releaseGlobal1();
    releaseGlobal1();
    expect(registry.hasActiveHost()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // Second release drops refcount to zero and flips active state to false.
    releaseGlobal2();
    releaseGlobal2();
    expect(registry.hasActiveHost()).toBe(false);
    expect(registry.hasActiveHost("host-a")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    // Scoped host activates only its own scope, not other scopes or global.
    const releaseScopedA = registry.registerHost("better-paseo", " host-a ");
    expect(registry.hasActiveHost("host-a")).toBe(true);
    expect(registry.hasActiveHost("host-b")).toBe(false);
    expect(registry.hasActiveHost()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);

    releaseScopedA();
    expect(registry.hasActiveHost("host-a")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
  });

  it("selects providers by priority, id lexicographical order, and later registration order with unique token cleanup", () => {
    const registry = createReasoningBodySlotRegistry();
    const CompA = () => null;
    const CompB = () => null;
    const CompHigh = () => null;
    const CompReload = () => null;

    const removeB = registry.registerProvider({ id: "provider-b", priority: 10, Component: CompB });
    const removeA = registry.registerProvider({ id: "provider-a", priority: 10, Component: CompA });
    // Same priority: lexicographical id order selects provider-a over provider-b.
    expect(registry.getActiveProvider()?.Component).toBe(CompA);

    // Higher priority wins.
    const removeHigh = registry.registerProvider({ id: "provider-z", priority: 20, Component: CompHigh });
    expect(registry.getActiveProvider()?.Component).toBe(CompHigh);
    removeHigh();
    expect(registry.getActiveProvider()?.Component).toBe(CompA);

    // Same id and priority: later registration wins; removing earlier token does not clobber newer one.
    const removeReload = registry.registerProvider({ id: "provider-a", priority: 10, Component: CompReload });
    expect(registry.getActiveProvider()?.Component).toBe(CompReload);
    removeA();
    removeA();
    expect(registry.getActiveProvider()?.Component).toBe(CompReload);

    removeReload();
    expect(registry.getActiveProvider()?.Component).toBe(CompB);
    removeB();
    expect(registry.getActiveProvider()).toBeNull();
  });

  it("protects against multi-host unscoped instance conflicts and supports hostId routing", () => {
    const registry = createReasoningBodySlotRegistry();
    const releaseHost = registry.registerHost("better-paseo");
    const Comp1 = () => null;
    const Comp2 = () => null;
    const CompFallback = () => null;

    const removeInst1 = registry.registerProvider({
      id: "translator",
      priority: 10,
      instanceId: "inst-1",
      Component: Comp1,
    });
    expect(registry.getActiveProvider()?.Component).toBe(Comp1);
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", instanceId: "inst-1" })).toBe(true);

    // A second unscoped instance of the same provider id triggers multi-host protection.
    const removeInst2 = registry.registerProvider({
      id: "translator",
      priority: 10,
      instanceId: "inst-2",
      Component: Comp2,
    });
    expect(registry.getActiveProvider()).toBeNull();
    expect(registry.getActiveProvider("host-a")).toBeNull();
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", instanceId: "inst-1" })).toBe(false);
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", instanceId: "inst-2" })).toBe(false);

    // A non-conflicted lower-priority provider is still selectable while the conflicted one is skipped.
    const removeFallback = registry.registerProvider({
      id: "fallback",
      priority: 1,
      instanceId: "fallback-1",
      Component: CompFallback,
    });
    expect(registry.getActiveProvider()?.Component).toBe(CompFallback);

    // Resolving the conflict restores translator.
    removeInst2();
    expect(registry.getActiveProvider()?.Component).toBe(Comp1);
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", instanceId: "inst-1" })).toBe(true);

    removeInst1();
    removeFallback();

    // Scoped providers route strictly by hostId and never leak across hosts.
    const removeHostA = registry.registerProvider({
      id: "translator",
      hostId: "host-a",
      instanceId: "inst-a",
      Component: Comp1,
    });
    const removeHostB = registry.registerProvider({
      id: "translator",
      hostId: "host-b",
      instanceId: "inst-b",
      Component: Comp2,
    });
    expect(registry.getActiveProvider("host-a")?.Component).toBe(Comp1);
    expect(registry.getActiveProvider("host-b")?.Component).toBe(Comp2);
    expect(registry.getActiveProvider("host-c")).toBeNull();
    expect(registry.getActiveProvider()).toBeNull();
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", hostId: "host-a", instanceId: "inst-a" })).toBe(true);
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", hostId: "host-b", instanceId: "inst-b" })).toBe(true);
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", instanceId: "inst-a" })).toBe(false);

    removeHostA();
    removeHostB();
    releaseHost();
    expect(registry.canUseSlotForInstance?.({ providerId: "translator", hostId: "host-a", instanceId: "inst-a" })).toBe(false);
  });

  it("reuses an existing global registry on globalThis[REASONING_BODY_SLOT_SYMBOL]", () => {
    const custom = createReasoningBodySlotRegistry();
    (globalThis as Record<PropertyKey, unknown>)[REASONING_BODY_SLOT_SYMBOL] = custom;
    expect(getReasoningBodySlotRegistry()).toBe(custom);
  });
});

describe("TurnWorkCard / WorkIntent reasoning body slot", () => {
  it("mounts external provider with surface='intent', renders override via renderDefault, hides built-in translate button, and restores natively on unregister", () => {
    const received: ReasoningBodySlotProps[] = [];
    const registry = getReasoningBodySlotRegistry();
    const unregister = registry.registerProvider({
      id: "test-slot-provider",
      hostId: host.id,
      instanceId: "inst-local",
      Component(props) {
        received.push(props);
        return (
          <React.Fragment>
            {props.renderDefault({ text: "先检查根目录，再修复路径。" })}
          </React.Fragment>
        );
      },
    });

    let openId: string | null = null;
    function Probe() {
      openId = useDetails("agent").openId;
      return null;
    }

    const store = createTurnFooterStore(() => ({ refetch: vi.fn(), subscribe: vi.fn() }));
    let card!: TestRenderer.ReactTestRenderer;
    act(() => {
      card = TestRenderer.create(
        <>
          <Probe />
          <TurnWorkCard
            agentId="agent"
            at={4000}
            work={makeCompletedTurn()}
            store={store}
            tokens={tokens}
            compact={false}
            theme={theme}
            host={host}
          />
        </>,
      );
    });

    pressText(card.root, "工作过程 · 1 步 · 1 次工具调用");
    expect(openId).toBe("agent:work:r:4000:done:steps");
    const block = getBlock("agent", openId!)!;

    let panel!: TestRenderer.ReactTestRenderer;
    act(() => {
      panel = TestRenderer.create(<>{block.render()}</>);
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      agentId: "agent",
      text: "Check the root first, then fix the path.",
      phase: "complete",
      theme,
      host,
      layout: { compact: false, platform: tokens.platform },
      surface: "intent",
    });
    expect(received[0]!.timestamp.getTime()).toBe(4000);
    expect(collectText(panel.root)).toContain("先检查根目录，再修复路径。");
    expect(panel.root.findAllByProps({ testID: "work-intent-translate" })).toHaveLength(0);

    // Unregistering the provider seamlessly restores native WorkIntent with its built-in translate button.
    act(() => {
      unregister();
    });
    expect(collectText(panel.root)).toContain("Check the root first, then fix the path.");
    expect(panel.root.findAllByProps({ testID: "work-intent-translate" }).length).toBeGreaterThan(0);

    act(() => {
      panel.unmount();
      card.unmount();
    });
  });

  it("reports phase='streaming' only while running, thinking, and before any tool call starts", () => {
    const phases: Array<"streaming" | "complete"> = [];
    const registry = getReasoningBodySlotRegistry();
    const unregister = registry.registerProvider({
      id: "streaming-probe",
      Component(props) {
        phases.push(props.phase);
        return <>{props.renderDefault()}</>;
      },
    });

    let openId: string | null = null;
    function Probe() {
      openId = useDetails("agent").openId;
      return null;
    }

    const baseWork = makeCompletedTurn();
    const thinkingWork: TurnWork = {
      ...baseWork,
      key: "live",
      running: true,
      complete: false,
      thinking: true,
      calls: [],
    };
    const callingWork: TurnWork = {
      ...thinkingWork,
      calls: baseWork.calls,
    };

    const store = createTurnFooterStore(() => ({ refetch: vi.fn(), subscribe: vi.fn() }));
    let card!: TestRenderer.ReactTestRenderer;
    act(() => {
      card = TestRenderer.create(
        <>
          <Probe />
          <TurnWorkCard
            agentId="agent"
            at={4000}
            work={thinkingWork}
            store={store}
            tokens={tokens}
            compact={false}
            theme={theme}
            host={host}
          />
        </>,
      );
    });

    pressText(card.root, "工作过程 · 1 步");
    const block1 = getBlock("agent", openId!)!;
    let panel!: TestRenderer.ReactTestRenderer;
    act(() => {
      panel = TestRenderer.create(<>{block1.render()}</>);
    });
    expect(phases.at(-1)).toBe("streaming");

    // Once a tool call starts, intent phase switches immediately to "complete".
    act(() => {
      card.update(
        <>
          <Probe />
          <TurnWorkCard
            agentId="agent"
            at={4000}
            work={callingWork}
            store={store}
            tokens={tokens}
            compact={false}
            theme={theme}
            host={host}
          />
        </>,
      );
    });
    const block2 = getBlock("agent", openId!)!;
    act(() => {
      panel.update(<>{block2.render()}</>);
    });
    expect(phases.at(-1)).toBe("complete");

    act(() => {
      unregister();
      panel.unmount();
      card.unmount();
    });
  });
});

describe("ReasoningCard & ReasoningPreview reasoning body slot", () => {
  it("mounts external provider with surface='reasoning' when expanded, renders segmented override, hides built-in translate button, and keeps native behavior without provider", () => {
    const rawText = "**Inspecting parser**\n\nNeed to verify section splitting.\n\n**Applying fix**\n\nUpdate the slot adapter.";
    const segmentation = segmentReasoning(rawText);
    const timestamp = new Date(123456);
    const received: ReasoningBodySlotProps[] = [];
    const registry = getReasoningBodySlotRegistry();
    const unregister = registry.registerProvider({
      id: "reasoning-slot-provider",
      hostId: host.id,
      instanceId: "inst-local",
      Component(props) {
        received.push(props);
        return (
          <>
            {props.renderDefault({
              text: "**检查解析器**\n\n需要验证分段逻辑。\n\n**应用修复**\n\n更新插槽适配器。",
            })}
          </>
        );
      },
    });

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <ReasoningCard
          timelineCard
          segmentation={segmentation}
          streaming={false}
          durationMs={1200}
          expanded
          onToggle={() => {}}
          tokens={tokens}
          compact={false}
          storeKey="reasoning:slot-test"
          copyText={rawText}
          translation={{ agentId: "agent", theme }}
          host={host}
          timestamp={timestamp}
        />,
      );
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      agentId: "agent",
      text: rawText,
      phase: "complete",
      theme,
      host,
      layout: { compact: false, platform: tokens.platform },
      timestamp,
      surface: "reasoning",
    });

    const renderedTexts = collectText(renderer.root);
    expect(renderedTexts).toContain("检查解析器");
    expect(renderedTexts).toContain("应用修复");
    // Built-in duplicate translate button is hidden while copy button stays available.
    expect(renderer.root.findAllByProps({ testID: "reasoning-translate" })).toHaveLength(0);
    expect(renderer.root.findAll((node) => node.props?.label === "Copy thought").length).toBeGreaterThan(0);

    // Unregistering the provider restores the native sections and built-in translate button.
    act(() => {
      unregister();
    });
    const nativeTexts = collectText(renderer.root);
    expect(nativeTexts).toContain("Inspecting parser");
    expect(nativeTexts).toContain("Applying fix");
    expect(renderer.root.findAllByProps({ testID: "reasoning-translate" }).length).toBeGreaterThan(0);

    act(() => {
      renderer.unmount();
    });
  });

  it("mounts external provider with surface='intent' in ReasoningPreview and hides built-in preview translate button", () => {
    const rawText = "**Inspecting parser**\n\nNeed to verify section splitting.";
    const segmentation = segmentReasoning(rawText);
    const timestamp = new Date(654321);
    const previewCalls: ReasoningBodySlotProps[] = [];
    const registry = getReasoningBodySlotRegistry();
    const unregister = registry.registerProvider({
      id: "preview-slot-provider",
      hostId: host.id,
      instanceId: "inst-local",
      Component(props) {
        previewCalls.push(props);
        return <>{props.renderDefault({ text: "预览译文内容" })}</>;
      },
    });

    let card!: TestRenderer.ReactTestRenderer;
    act(() => {
      card = TestRenderer.create(
        <BlockPlacementContext.Provider value={{ agentId: "agent", at: timestamp.getTime(), kind: "thought" }}>
          <ReasoningCard
            timelineCard
            segmentation={segmentation}
            streaming={false}
            durationMs={800}
            expanded={false}
            onToggle={() => {}}
            tokens={tokens}
            compact={false}
            storeKey="reasoning:preview-slot-test"
            copyText={rawText}
            translation={{ agentId: "agent", theme }}
            host={host}
            timestamp={timestamp}
          />
        </BlockPlacementContext.Provider>,
      );
    });

    // Collapsed card does not mount the reasoning slot yet.
    expect(previewCalls).toHaveLength(0);

    const block = getBlock("agent", "reasoning:preview-slot-test:preview")!;
    expect(block).toBeTruthy();

    let preview!: TestRenderer.ReactTestRenderer;
    act(() => {
      preview = TestRenderer.create(<>{block.render()}</>);
    });

    expect(previewCalls).toHaveLength(1);
    expect(previewCalls[0]).toMatchObject({
      agentId: "agent",
      text: rawText,
      phase: "complete",
      theme,
      host,
      layout: { compact: false, platform: tokens.platform },
      timestamp,
      surface: "intent",
    });
    expect(JSON.stringify(preview.toJSON())).toContain("预览译文内容");
    expect(preview.root.findAllByProps({ testID: "reasoning-preview-translate" })).toHaveLength(0);

    act(() => {
      unregister();
      preview.unmount();
      card.unmount();
    });
  });
});
