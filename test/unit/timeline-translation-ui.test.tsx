import { performanceLog } from "../../client/debug/metrics";
import React from "react";
import { Dimensions, StyleSheet } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import type { PaseoAgent, PaseoAgentListResult, PaseoApi } from "@getpaseo/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import type { TranslationJobState } from "../../shared/timeline-translation";
import "./helpers/quiet-renderer";
import { hostChildren, measureHostTree } from "./helpers/yoga-host-layout";
import { DEFAULT_PREFERENCES, resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import {
  DEFAULT_TIMELINE_TRANSLATION_SETTINGS,
  getTranslationSettingsState,
  publishTranslationSettings,
  reportTranslationSettings,
  resetTranslationSettingsStoreForTests,
} from "../../client/translation/settings-store";
import {
  resetTranslationStoreForTests,
  translationStore,
} from "../../client/translation/store";
import { clearTranslationSettingsTarget, registerTranslationSettingsOpener, translationSettingsTarget, TranslationSettingsParentCloseContext } from "../../client/translation/navigation";
import {
  createSelectionTranslation,
  SelectionTranslationContext,
  selectionScopeForElement,
  selectionScopeFromDataset,
  selectionSourceKey,
} from "../../client/translation/selection";

type RawAgentConfig = Pick<PaseoAgent, "provider" | "model" | "thinkingOptionId" | "effectiveThinkingOptionId" | "updatedAt">;
type AgentListObserver = Parameters<NonNullable<PaseoAgentListResult["subscription"]>["subscribe"]>[0];

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  toastError: vi.fn(),
  hover: true,
  api: null as PaseoApi | null,
}));

const initialAgent: RawAgentConfig = {
  provider: "claude",
  model: "claude-sonnet-4-5",
  thinkingOptionId: "high",
  effectiveThinkingOptionId: "high",
  updatedAt: "2026-11-19T10:00:00.000Z",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}

function createMockAgentApi() {
  let agent = initialAgent;
  const subscriptions: Array<ReturnType<typeof makeSubscription>> = [];
  function makeSubscription() {
    const snapshot = { subscriptionId: "agent-directory", entries: [] } as unknown as Parameters<AgentListObserver["snapshot"]>[0];
    const observers = new Set<AgentListObserver>();
    const unobserve = vi.fn();
    return {
      subscribe(observer: AgentListObserver) {
        observers.add(observer);
        observer.snapshot(snapshot);
        return () => { observers.delete(observer); unobserve(); };
      },
      release: vi.fn(async () => { observers.clear(); }),
      unobserve,
      reconnect() { for (const observer of observers) observer.snapshot(snapshot); },
      fail(error: Error) { for (const observer of observers) observer.error?.(error); },
      update(agentId: string, config: RawAgentConfig) {
        for (const observer of observers) {
          observer.update({ type: "agent_update", payload: { kind: "upsert", agent: { ...config, id: agentId } } } as Parameters<AgentListObserver["update"]>[0]);
        }
      },
    };
  }
  const refresh = vi.fn(async (_agentId: string): Promise<{ agent: RawAgentConfig } | null> => ({ agent }));
  const list = vi.fn(async (_options: { signal?: AbortSignal }) => {
    const subscription = makeSubscription();
    subscriptions.push(subscription);
    return { subscription };
  });
  const api = { agents: { list, ref: (agentId: string) => ({ refresh: () => refresh(agentId) }) } } as unknown as PaseoApi;
  return {
    api, list, refresh, subscriptions,
    current: () => agent,
    setAgent(next: Partial<RawAgentConfig>, agentId = "agent-model-switch") {
      agent = { ...agent, ...next };
      for (const subscription of subscriptions) subscription.update(agentId, agent);
    },
  };
}

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client", async () => {
  const ReactModule = await import("react");
  // A pane's host: its own API object and RPC caller, as the plugin host provides per daemon.
  const HostContext = ReactModule.createContext<{ api: PaseoApi; rpc: typeof mocks.rpc } | null>(null);
  return {
    useWorkspaceLayout: () => ({ open: vi.fn() }),
    HostContext,
    useAgent: () => undefined,
    useWorkspace: () => undefined,
    usePaseo: () => ReactModule.useContext(HostContext)?.api ?? mocks.api,
    useRpc: (definition?: { name: string }) => {
      const rpc = ReactModule.useContext(HostContext)?.rpc ?? mocks.rpc;
      return definition?.name === "file.home" ? readHome : rpc;
    },
  };
});
const readHome = vi.hoisted(() => vi.fn(async () => ({ home: "/Users/me" })));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const ReactModule = await import("react");
  return {
    Modal: Object.assign((props: { children?: React.ReactNode; onOpenChange(open: boolean): void }) => ReactModule.createElement("Modal", { onRequestClose: () => props.onOpenChange(false) }, props.children), {
      Content: (props: { children?: React.ReactNode; scrollable?: boolean }) => ReactModule.createElement("SheetContent", props, props.children),
    }),
    Icon: (props: Record<string, unknown>) => ReactModule.createElement("Icon", props),
    copyText: vi.fn(async () => true),
    useToast: () => ({ show() {}, error: mocks.toastError }),
  };
});
vi.mock("../../client/ui/use-input-capabilities", () => ({
  noteHover: vi.fn(),
  useInputCapabilities: (compact = false) => ({
    hover: mocks.hover,
    touch: !mocks.hover,
    compact,
    native: false,
  }),
}));
vi.mock("../../client/ui/chat-composer", async () => {
  const ReactModule = await import("react");
  return { ChatComposerContext: ReactModule.createContext(null) };
});
vi.mock("../../client/state/preference-sync-slot", () => ({ PreferenceSyncSlot: () => null }));
vi.mock("../../client/details/shell/details-host-slot", () => ({ DetailsHostSlot: () => null }));
vi.mock("../../client/components/hub-live", () => ({ TimelineTailHub: () => null }));
vi.mock("../../client/components/turn-footer", () => ({ AssistantFooter: () => null }));
vi.mock("../../client/timeline-tail", () => ({ textItemTailKey: (kind: string, at: number) => `${kind}:${at}`, useTextItemTailKey: () => ({ key: "reply-tail", previous: null }),
  useNoteTimelineItem: () => {}, useIsTimelineTail: () => false, useTimelineTailAt: () => null }));
vi.mock("../../client/timeline-order", () => ({
  useCardPosition: () => "single",
  useHiddenQuestion: () => false,
  useHasEntryAfter: () => false,
  useNextEntryIsRow: () => false,
  useChecklistBelow: () => ({ anythingBelow: false, rowBelow: false, boundaryBelow: false }),
  useTimelineEntry() {},
  useTimelineToolGroup: () => ({ position: "solo", inGroup: false }),
  viewBox: () => null,
}));
vi.mock("../../client/host-row-gap", () => ({ useHostStacksRows: () => false }));

import { LiveAssistantRenderer, LiveNoticeRenderer, LiveReasoningRenderer, LiveTodoRenderer } from "../../client/live-renderers";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { SelectionTranslationScope } from "../../client/translation/ui";
import { MessageTranslateButton } from "../../client/translation/message-button";
import { WholeReplyTranslateButton } from "../../client/translation/reply-whole";
import { replyTranslationKey } from "../../client/translation/reply-pending";
import { InlineTranslateButtonWithTokens } from "../../client/translation/inline";
import { ToolbarCopyButton, ToolbarMetricsContext } from "../../client/ui/toolbar-button";
import { ReasoningCard } from "../../client/components/reasoning-trace";
import { segmentReasoning } from "../../client/reasoning/segment";
import { ToolCallout } from "../../client/components/tool-callouts";
import { classifyTool } from "../../client/tools/classify";
import { DisclosureHeader } from "../../client/ui/disclosure-header";
import { BlockPlacementContext } from "../../client/details/contracts";
import { getBlock } from "../../client/details/block-registry";
import { SelectionTranslationPanel, SHOW_ORIGINAL_ICON, TRANSLATE_ICON } from "../../client/translation/ui";
import { TaskList, TaskListPreview } from "../../client/components/task-list";
import { TaskActivityRow } from "../../client/components/task-activity-row";
import * as pluginClient from "@getpaseo/plugin/client";

const HostContext = (pluginClient as unknown as { HostContext: React.Context<{ api: PaseoApi; rpc: typeof mocks.rpc } | null> }).HostContext;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const theme = {
  colors: {
    surface0: "#ffffff",
    surface1: "#f6f6f7",
    surface2: "#ededef",
    border: "#e2e2e6",
    foreground: "#18181b",
    foregroundMuted: "#62626b",
    accent: "#2563eb",
    accentForeground: "#ffffff",
    statusSuccess: "#1f8a5b",
    statusWarning: "#a36a00",
    statusDanger: "#d92d20",
  },
};

function makeTokens(platform: "web" | "ios" = "web") {
  return buildThemeTokens(theme.colors, { ...DEFAULT_PREFERENCES, language: "en" }, { platform });
}

function collectTexts(root: ReactTestInstance): string[] {
  return root
    .findAll((node) => (node.type as unknown) === "Text")
    .map((node) => {
      const ch = node.props.children;
      if (typeof ch === "string") return ch;
      if (Array.isArray(ch)) return ch.filter((c) => typeof c === "string").join("");
      return "";
    })
    .filter(Boolean);
}

let renderer: ReturnType<typeof TestRenderer.create> | undefined;
let agentApi: ReturnType<typeof createMockAgentApi>;

const CONFIGURED = { ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "test-model" };

beforeEach(() => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
  mocks.hover = true;
  agentApi = createMockAgentApi();
  mocks.api = agentApi.api;
  mocks.rpc.mockReset();
  mocks.toastError.mockReset();
  resetEnhancerPreferences();
  updateEnhancerPreferences({ language: "en", assistantMarkdown: true });
  resetTranslationSettingsStoreForTests();
  publishTranslationSettings(CONFIGURED, "init-1");
  resetTranslationStoreForTests();
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = undefined;
  delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

function doneState(translation: string, extra: Record<string, unknown> = {}) {
  return {
    state: "done" as const,
    translation,
    targetLanguageCode: "zh-CN",
    origin: "https://api.example.test",
    model: "test-model",
    ...extra,
  };
}

const translator = () => ({ call: mocks.rpc as never });

it.each(["web", "ios", "android"] as const)("%s inline translation spinner matches the drawn size of the toolbar icons", async (platform) => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
  for (const iconSize of [13, 21]) {
    const draw = (loading: boolean) => React.createElement(ToolbarMetricsContext.Provider, {
      value: { button: iconSize * 2, icon: iconSize },
      children: React.createElement(InlineTranslateButtonWithTokens, {
        state: { active: loading, view: loading ? { status: "running", targetCode: "zh-CN" } : null, toggle() {} },
        tokens: makeTokens(), testID: "sized-translate", timeline: true,
      }),
    });
    await act(async () => { renderer = TestRenderer.create(draw(false)); });
    const translate = renderer!.root.find((node) => String(node.type) === "Icon" && node.props.icon === TRANSLATE_ICON);
    expect(translate.props.size).toBe(iconSize);
    await act(async () => { renderer!.update(draw(true)); });
    const mark = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "running-mark");
    // The ring spans a Lucide glyph's 20/24 live area; Android snaps it to whole device pixels.
    const slack = platform === "android" ? 0.5 / Dimensions.get("window").scale + 1e-9 : 1e-9;
    expect(Math.abs(mark.props.style.width - iconSize * 20 / 24)).toBeLessThanOrEqual(slack);
    expect(mark.props.style.height).toBe(mark.props.style.width);
    await act(async () => { renderer!.unmount(); });
    renderer = undefined;
  }
});

describe.each(["web", "ios", "android"] as const)("%s whole-message translation", (platform) => {
  it("hides the action when translation is disabled", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "off");
    await act(async () => { renderer = TestRenderer.create(React.createElement(MessageTranslateButton, {
      agentId: "agent-1", kind: "assistant_message", text: "Hello", streaming: false, theme, testID: "whole-translate",
    })); });
    expect(renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "whole-translate")).toHaveLength(0);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("sends the entire message only when pressed", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    const text = "First line.\n\nSecond **paragraph** with `file.ts`.";
    await act(async () => { renderer = TestRenderer.create(React.createElement(MessageTranslateButton, {
      agentId: "agent-1", kind: "user_message", text, streaming: false, theme, testID: "whole-translate",
    })); });
    expect(mocks.rpc).not.toHaveBeenCalled();
    const stopPropagation = vi.fn();
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "whole-translate").props.onPress({ stopPropagation }));
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ agentId: "agent-1", sourceKind: "user_message", text });
    const spinner = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "whole-translate-spinner");
    expect(spinner()).toHaveLength(1);
    expect(renderer!.root.findAll((node) => node.props.testID === "selection-translation-panel")).toHaveLength(0);
    await act(async () => pending.resolve(doneState("完整译文")));
    expect(spinner()).toHaveLength(0);
    if (platform !== "web") expect(JSON.stringify(renderer!.toJSON())).toContain("完整译文");
  });

  it("keeps the pressed text while a reply streams and waits for completion", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.rpc.mockResolvedValue(doneState("译文"));
    const props = { agentId: "agent-1", kind: "assistant_message" as const, text: "First chunk", streaming: true, theme, testID: "whole-translate" };
    await act(async () => { renderer = TestRenderer.create(React.createElement(MessageTranslateButton, props)); });
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "whole-translate").props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).not.toHaveBeenCalled();
    await act(async () => renderer!.update(React.createElement(MessageTranslateButton, { ...props, text: "First chunk and more", streaming: false })));
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ text: "First chunk", sourceKind: "assistant_message" });
  });

  it.runIf(platform !== "web")("keeps the sheet open while Retry runs", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const retried = deferred<TranslationJobState>();
    mocks.rpc.mockRejectedValueOnce(new Error("provider down")).mockReturnValueOnce(retried.promise);
    await act(async () => { renderer = TestRenderer.create(React.createElement(MessageTranslateButton, {
      agentId: "agent-1", kind: "user_message", text: "Hello", streaming: false, theme, testID: "whole-translate",
    })); });
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "whole-translate").props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("provider down"));
    const modals = () => renderer!.root.findAll((node) => String(node.type) === "Modal");
    expect(modals()).toHaveLength(1);
    const retry = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Retry");
    await act(async () => retry.props.onPress());
    expect(modals()).toHaveLength(1);
    await act(async () => retried.resolve(doneState("你好")));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("你好"));
    expect(modals()).toHaveLength(1);
    await act(async () => modals()[0]!.props.onRequestClose());
    expect(modals()).toHaveLength(0);
  });
});

// A pointer (here an iPad's) reaches a closed thought's actions by hovering its row; touch shows them once opened.
it.each([
  { label: "a closed thought", text: "First thought.\n\nSecond **paragraph**.", expanded: false },
  { label: "a one-line thought with nothing to open", text: "Short thought.", expanded: true },
])("shows a thought's translation failure under the header of $label", async ({ text, expanded }) => {
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
  mocks.rpc.mockRejectedValueOnce(new Error("provider down"));
  await act(async () => { renderer = TestRenderer.create(React.createElement(ReasoningCard, {
    segmentation: segmentReasoning(text), streaming: false, durationMs: null, expanded,
    onToggle: vi.fn(), tokens: makeTokens(), storeKey: "translation-thought-closed", copyText: text,
    translation: { agentId: "agent-1", theme },
  })); });
  await act(async () => renderer!.root.findByType(DisclosureHeader).findAll((node) => typeof node.props.onHoverIn === "function")[0]!.props.onHoverIn());
  await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reasoning-translate").props.onPress({ stopPropagation() {} }));
  const status = () => renderer!.root.findAll((node) => String(node.type) === "Text" && node.props.testID === "inline-translation-status");
  await vi.waitFor(() => expect(status()).toHaveLength(1));
  expect(collectTexts(status()[0]!).join("")).toContain("provider down");
});

it("translates the thought inside its preview and restores the source", async () => {
  const text = "First thought.\n\nSecond paragraph.";
  mocks.rpc.mockResolvedValueOnce(doneState("完整思考译文"));
  await act(async () => { renderer = TestRenderer.create(React.createElement(ReasoningCard, {
    segmentation: segmentReasoning(text), streaming: false, durationMs: null, expanded: false,
    onToggle: vi.fn(), tokens: makeTokens(), storeKey: "thought-preview", copyText: text,
    translation: { agentId: "agent-1", theme },
  })); });
  const previewContent = renderer!.root.findByType(DisclosureHeader).props.previewContent();
  await act(async () => { renderer!.update(previewContent); });
  const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reasoning-preview-translate");
  await act(async () => button().props.onPress({ stopPropagation() {} }));
  expect(mocks.rpc).toHaveBeenCalledWith(expect.objectContaining({ text, sourceKind: "reasoning" }));
  expect(JSON.stringify(renderer!.toJSON())).toContain("完整思考译文");
  await act(async () => button().props.onPress({ stopPropagation() {} }));
  expect(JSON.stringify(renderer!.toJSON())).toContain("First thought");
});

describe.each(["web", "ios", "android"] as const)("%s thought translation", (platform) => {

  it("honors the setting and translates the same complete thought as copy", async () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.hover = false;
    const text = "First thought.\n\nSecond **paragraph**.";
    const card = React.createElement(ReasoningCard, {
      segmentation: segmentReasoning(text), streaming: false, durationMs: null, expanded: true,
      onToggle: vi.fn(), tokens: makeTokens(), storeKey: "translation-thought", copyText: text,
      translation: { agentId: "agent-1", theme },
    });
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "thought-off");
    await act(async () => { renderer = TestRenderer.create(card); });
    expect(renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "reasoning-translate")).toHaveLength(0);
    await act(async () => { publishTranslationSettings(CONFIGURED, "thought-on"); });
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reasoning-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ agentId: "agent-1", sourceKind: "reasoning", text });
    expect(renderer!.root.findAll((node) => node.props.testID === "inline-translation-status")).toHaveLength(0);
    expect(button().findAll((node) => String(node.type) === "View" && node.props.testID === "reasoning-translate-spinner")).toHaveLength(1);
    await act(async () => pending.resolve(doneState("译文")));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("译文"));
    expect(button().findAll((node) => node.props.testID === "reasoning-translate-spinner")).toHaveLength(0);
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    expect(slot.props.pointerEvents).toBe("auto");
    expect(button().props.accessibilityLabel).toBe("Show original");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("First thought");
  });
});

it("uses each message's own host for whole-message translation", async () => {
  publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "model" }, "custom");
  const other = createMockAgentApi();
  const firstRpc = vi.fn().mockResolvedValue(doneState("first"));
  const secondRpc = vi.fn().mockResolvedValue(doneState("second"));
  const message = { agentId: "same-agent", kind: "assistant_message" as const, text: "Same message", streaming: false, theme };
  await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
    React.createElement(HostContext.Provider, { value: { api: agentApi.api, rpc: firstRpc } }, React.createElement(MessageTranslateButton, { ...message, testID: "first-translation" })),
    React.createElement(HostContext.Provider, { value: { api: other.api, rpc: secondRpc } }, React.createElement(MessageTranslateButton, { ...message, testID: "second-translation" })))); });
  const press = (id: string) => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === id).props.onPress({ stopPropagation() {} });
  await act(async () => press("first-translation"));
  await vi.waitFor(() => expect(firstRpc).toHaveBeenCalledOnce());
  expect(secondRpc).not.toHaveBeenCalled();
  await act(async () => renderer!.root.find((node) => typeof node.type === "function" && node.type.name === "WebMessageTranslation").props.close());
  await act(async () => press("second-translation"));
  await vi.waitFor(() => expect(secondRpc).toHaveBeenCalledOnce());
  expect(renderer!.root.find((node) => typeof node.type === "function" && node.type.name === "WebMessageTranslation").props.view.result.translation).toBe("second");
});

function selection(text: string, overrides: Partial<Parameters<typeof createSelectionTranslation>[0]> = {}) {
  return createSelectionTranslation({
    agentId: "agent-1",
    kind: "assistant_message",
    text,
    streaming: false,
    translator: translator(),
    interfaceLanguage: () => "en",
    ...overrides,
  });
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

describe("selection translation", () => {
  it("records the client round trip for a translation made through the SDK hook", async () => {
    const message = { agentId: "agent-1", kind: "assistant_message" as const, text: "Hello there", streaming: false, theme };
    await act(async () => {
      renderer = TestRenderer.create(<MessageTranslateButton {...message} testID="measure-translation" />);
    });
    mocks.rpc.mockResolvedValue(doneState("你好"));
    performanceLog.setEnabled(true);
    try {
      const button = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "measure-translation");
      await act(async () => button.props.onPress({ stopPropagation() {} }));
      expect(performanceLog.drain()).toContainEqual(expect.objectContaining({ name: "translation.translate", count: 1 }));
    } finally {
      performanceLog.setEnabled(false);
    }
  });

  it("sends nothing until Translate, then exactly the selected text under the configured endpoint", async () => {
    mocks.rpc.mockResolvedValue(doneState("你好"));
    const job = selection("Hello there");
    await settle();
    expect(job.view()).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();

    job.start();
    expect(job.view()).toMatchObject({ status: "running", modelInfo: { provider: "https://api.example.test/v1", model: "test-model" } });
    await vi.waitFor(() => expect(job.view()?.status).toBe("done"));
    expect(mocks.rpc).toHaveBeenCalledOnce();
    const input = mocks.rpc.mock.calls[0]![0];
    expect(input).toMatchObject({
      action: "start", agentId: "agent-1", text: "Hello there", sourceKind: "assistant_message", interfaceLanguage: "en",
    });
    expect(JSON.parse(input.configSignature)).toEqual({
      enabled: true, targetCode: "en", endpoint: "https://api.example.test/v1", endpointModel: "test-model", prompt: CONFIGURED.prompt,
    });
    expect(job.view()).toMatchObject({ status: "done", result: { translation: "你好" }, modelInfo: { provider: "https://api.example.test", model: "test-model" } });
    // The conversation's own provider and model are never read.
    expect(agentApi.refresh).not.toHaveBeenCalled();
    expect(agentApi.list).not.toHaveBeenCalled();
    job.dispose();
  });

  it.each([
    ["no endpoint", { endpoint: "" }],
    ["no model", { endpointModel: "" }],
  ])("sends nothing with %s and says what to set", async (_label, patch) => {
    // Settings migrated from the helper translator: enabled, a provider and model, no endpoint.
    publishTranslationSettings({ ...CONFIGURED, customModel: true, provider: "codex", model: "gpt-5", ...patch }, "unconfigured");
    mocks.rpc.mockResolvedValue(doneState("好"));
    const job = selection("Fine");
    job.start();
    await settle();
    expect(job.view()).toEqual({ status: "unconfigured" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    publishTranslationSettings(CONFIGURED, "configured");
    await vi.waitFor(() => expect(job.view()?.status).toBe("done"));
    expect(mocks.rpc).toHaveBeenCalledOnce();
    job.dispose();
  });

  it("explains settings, disabled, streaming and missing-translator states without sending or falling back", async () => {
    mocks.rpc.mockResolvedValue(doneState("好"));
    resetTranslationSettingsStoreForTests();
    const job = selection("Wait");
    job.start();
    expect(job.view()).toEqual({ status: "settings-loading" });
    reportTranslationSettings({ status: "invalid", error: "bad", revision: "r1" });
    expect(job.view()).toEqual({ status: "settings-invalid", error: "bad" });
    reportTranslationSettings({ status: "error", error: "offline" });
    expect(job.view()).toMatchObject({ status: "settings-error", error: "offline" });
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "off");
    expect(job.view()).toEqual({ status: "disabled" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    job.dispose();

    publishTranslationSettings(CONFIGURED, "on");
    const streaming = selection("Partial", { streaming: true, kind: "reasoning", waitForStreaming: true });
    streaming.start();
    expect(streaming.view()).toEqual({ status: "streaming", kind: "reasoning" });
    await settle();
    expect(mocks.rpc).not.toHaveBeenCalled();
    // The press stands: once the source settles, the same selection is sent.
    streaming.setStreaming(false);
    await vi.waitFor(() => expect(streaming.view()?.status).toBe("done"));
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ text: "Partial", sourceKind: "reasoning" });
    streaming.dispose();

    const orphan = selection("No host", { translator: undefined });
    orphan.start();
    expect(orphan.view()).toEqual({ status: "unavailable" });
    orphan.dispose();
  });

  it("keeps one selection's result away from another and reuses the same selection's cache", async () => {
    const first = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockImplementationOnce(() => first.promise).mockResolvedValue(doneState("第二段"));
    const one = selection("First paragraph");
    one.start();
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    // The reader moves to another selection while the first job runs.
    one.dispose();
    const two = selection("Second paragraph");
    two.start();
    await vi.waitFor(() => expect(two.view()?.status).toBe("done"));
    first.resolve(doneState("第一段"));
    await settle();
    expect(two.view()).toMatchObject({ result: { translation: "第二段" } });
    const host = {};
    expect(selectionSourceKey(host, "agent-1", "assistant_message", "First paragraph"))
      .not.toBe(selectionSourceKey(host, "agent-1", "assistant_message", "Second paragraph"));
    expect(selectionSourceKey(host, "agent-1", "assistant_message", "Same"))
      .not.toBe(selectionSourceKey(host, "agent-2", "assistant_message", "Same"));
    expect(selectionSourceKey(host, "agent-1", "assistant_message", "Same"))
      .not.toBe(selectionSourceKey({}, "agent-1", "assistant_message", "Same"));
    two.dispose();

    // Selecting the first paragraph again shows its finished job without another request.
    const again = selection("First paragraph");
    again.start();
    await vi.waitFor(() => expect(again.view()?.status).toBe("done"));
    expect(again.view()).toMatchObject({ result: { translation: "第一段" } });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    // Retry asks for a new job.
    again.start();
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(3));
    again.dispose();
  });

  it("turns stale instead of re-sending when settings change, and errors offer retry", async () => {
    mocks.rpc.mockResolvedValueOnce(doneState("一")).mockRejectedValueOnce(new Error("quota")).mockResolvedValue(doneState("二"));
    const job = selection("One", { agentId: "agent-model-switch" });
    job.start();
    await vi.waitFor(() => expect(job.view()?.status).toBe("done"));
    // The conversation switching models does not touch an endpoint translation.
    agentApi.setAgent({ model: "claude-opus-4-5", updatedAt: "2026-11-19T10:05:00.000Z" });
    expect(job.view()?.status).toBe("done");
    publishTranslationSettings({ ...CONFIGURED, endpointModel: "other-model" }, "model");
    expect(job.view()).toEqual({ status: "stale" });
    publishTranslationSettings({ ...CONFIGURED, endpointModel: "other-model", targetLanguage: "ja" }, "ja");
    expect(job.view()).toEqual({ status: "stale" });
    await settle();
    expect(mocks.rpc).toHaveBeenCalledOnce();

    job.start();
    await vi.waitFor(() => expect(job.view()?.status).toBe("error"));
    expect(job.view()).toMatchObject({ status: "error", error: "quota" });
    expect(JSON.parse(mocks.rpc.mock.calls[1]![0].configSignature)).toMatchObject({ endpointModel: "other-model", targetCode: "ja" });
    job.start();
    await vi.waitFor(() => expect(job.view()?.status).toBe("done"));
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    job.dispose();
  });

});

const assistantProps = (data: Record<string, unknown>, platform: "web" | "ios" | "android" = "web", agentId = "agent-1") => ({
  agentId,
  item: { id: "row-1", type: "plugin" as const, kind: "omp-assistant", version: 1, data },
  theme,
  layout: { compact: platform !== "web", platform },
  timestamp: new Date("2026-11-19T10:00:00Z"),
});

const textContent = (node: ReactTestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(textContent).join("");

/** The first laid-out text box with visible text: an inline run is part of its block's box. */
function firstTextBlock(node: ReactTestInstance): ReactTestInstance | null {
  for (const child of hostChildren(node)) {
    if (String(child.type) === "Text") {
      if (/\S/.test(textContent(child))) return child;
      continue;
    }
    const found = firstTextBlock(child);
    if (found) return found;
  }
  return null;
}

const markdownRoots = () => renderer!.root.findAll((node) =>
  String(node.type) === "View" && Boolean(node.props.dataSet?.bcselection));

describe("timeline translation", () => {
  it.each([
    { label: "plain paragraph", text: "Reply body" },
    { label: "task sidebar paragraph", text: "Reply body", sidebar: true },
    { label: "sidebar detail chat paragraph", text: "Reply body", sidebar: true, detailChat: true },
    { label: "one opening rule", text: "---\n\nReply body" },
    { label: "two opening rules", text: "---\n\n***\n\nReply body" },
    { label: "continued block", text: "---\n\nReply body", blockIndex: 1 },
  ])("shows the available right-click actions and centers the highlight on a $label", async ({ text, blockIndex, sidebar, detailChat }) => {
    const listeners = new Map<string, (event: MouseEvent) => void>();
    const composerBoundary = {};
    const sidebarBoundary = { contains: (node: unknown) => node === composerBoundary };
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(LiveAssistantRenderer, assistantProps({ text, phase: "complete", blockIndex }) as never),
        {
          createNodeMock: (node) => (node.props as { testID?: string }).testID ? {} : {
            closest: (selector: string) => {
              if (sidebar && selector === "[data-bcnocomposer]") return sidebarBoundary;
              if (detailChat && selector === "[data-bccomposer]") return composerBoundary;
              return null;
            },
            addEventListener: (name: string, listener: (event: MouseEvent) => void) => listeners.set(name, listener),
            removeEventListener: (name: string) => listeners.delete(name),
          },
        },
      );
    });
    const paragraph = firstTextBlock(markdownRoots()[0]!)!;
    const before = measureHostTree(renderer!.root, { width: 640 }).get(paragraph)!;
    vi.stubGlobal("window", { getSelection: () => null });
    try {
      await act(async () => {
        listeners.get("contextmenu")!({ clientX: 20, clientY: before.top, preventDefault() {}, stopPropagation() {} } as MouseEvent);
      });
    } finally {
      vi.unstubAllGlobals();
    }
    const menu = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-block-menu");
    expect(collectTexts(menu)).toEqual(sidebar && !detailChat ? ["Copy", "C", "Translate", "T"] : ["Copy", "C", "Quote", "Q", "Translate", "T"]);
    const highlight = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-block-menu-highlight");
    const frames = measureHostTree(renderer!.root, { width: 640 });
    const after = frames.get(paragraph)!;
    const tint = frames.get(highlight)!;
    expect(after).toEqual(before);
    expect(tint.top + tint.height / 2).toBeCloseTo(after.top + after.height / 2);
  });

  it("leaves an image block untinted on a right click and quotes it as images", async () => {
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    const listeners = new Map<string, (event: MouseEvent) => void>();
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(LiveAssistantRenderer, assistantProps({ text: "![shot](/tmp/shot.png)", phase: "complete", blockIndex: 0 }) as never),
        {
          createNodeMock: (node) => (node.props as { testID?: string }).testID === "timeline-image-wrapper"
            ? { ownerDocument: { defaultView: { addEventListener() {}, removeEventListener() {} }, addEventListener() {}, removeEventListener() {} }, addEventListener() {}, removeEventListener() {} }
            : (node.props as { testID?: string }).testID ? {} : {
            addEventListener: (name: string, listener: (event: MouseEvent) => void) => listeners.set(name, listener),
            removeEventListener: (name: string) => listeners.delete(name),
          },
        },
      );
    });
    vi.stubGlobal("window", { getSelection: () => null });
    try {
      await act(async () => {
        listeners.get("contextmenu")!({ clientX: 20, clientY: 10, preventDefault() {}, stopPropagation() {} } as MouseEvent);
      });
    } finally {
      vi.unstubAllGlobals();
    }
    const menu = renderer!.root.find((node) => node.props.testID === "reply-block-menu");
    expect(menu.props.sections.flatMap((section: { items: { key: string }[] }) => section.items.map((item) => item.key))).toEqual(["block-menu-copy", "block-menu-quote"]);
    expect(renderer!.root.findAll((node) => node.props.testID === "reply-block-menu-highlight")).toHaveLength(0);
  });

  // Laid out with Yoga from the rendered styles, so the button is checked
  // against where the text actually lands, not against the offset formula.
  const alignment = () => {
    const frames = measureHostTree(renderer!.root, { width: 640 });
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-translation-slot");
    const button = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    const root = markdownRoots()[0]!;
    const text = firstTextBlock(root)!;
    const slotFrame = frames.get(slot)!;
    const buttonFrame = frames.get(button)!;
    const textFrame = frames.get(text)!;
    const rootFrame = frames.get(root)!;
    const style = StyleSheet.flatten(text.props.style);
    const line = Number(style.lineHeight);
    // A table cell pads its own line box, and the mock ScrollView leaves its
    // content container (a table's corner room) out of the Yoga tree: add the
    // padding a native or web content container lays out above the text.
    let padding = Number(style.paddingTop ?? style.paddingVertical ?? style.padding ?? 0);
    for (let node = text.parent; node && node !== root; node = node.parent) {
      if (String(node.type) !== "ScrollView") continue;
      const content = StyleSheet.flatten(node.props.contentContainerStyle) ?? {};
      padding += Number(content.paddingTop ?? content.paddingVertical ?? content.padding ?? 0);
    }
    return {
      first: textContent(text),
      offset: buttonFrame.top + buttonFrame.height / 2 - (textFrame.top + padding + line / 2),
      slotHeight: slotFrame.height,
      rightInset: slotFrame.left + slotFrame.width - buttonFrame.left - buttonFrame.width,
      gutter: slotFrame.left - (rootFrame.left + rootFrame.width),
    };
  };

  it.each([
    { label: "first row", text: "First line for alignment", data: {}, size: 15, variant: "document" as const },
    { label: "reply that opens with a rule (reported 2026-11-20)", text: "---\n\nFirst line for alignment\n\nSecond paragraph", data: {}, size: 15, variant: "document" as const },
    { label: "reply prefixed with a Codex boundary on Android", text: "\n\n---\n\nFirst line for alignment", data: {}, size: 15, variant: "compact" as const, platform: "android" as const },
    { label: "document reply prefixed with a Codex boundary on Android", text: "\n\n---\n\nFirst line for alignment", data: {}, size: 15, variant: "document" as const, platform: "android" as const },
    { label: "reply that opens with two rules", text: "---\n\n***\n\nFirst line for alignment", data: {}, size: 15, variant: "document" as const },
    { label: "rule-led reply on Android", text: "---\n\nFirst line for alignment", data: {}, size: 17, variant: "document" as const, platform: "android" as const },
    { label: "h1 first", text: "# First line for alignment\n\nBody", data: {}, size: 15, variant: "document" as const },
    { label: "h2 first", text: "## First line for alignment\n\nBody", data: {}, size: 15, variant: "document" as const },
    { label: "h3 first in compact", text: "### First line for alignment", data: {}, size: 15, variant: "compact" as const },
    { label: "h1 first in terminal", text: "# First line for alignment", data: {}, size: 20, variant: "terminal" as const },
    { label: "list first", text: "- First line for alignment\n- second", data: {}, size: 15, variant: "document" as const },
    { label: "continued block", text: "First line for alignment", data: { blockIndex: 1 }, size: 15, variant: "document" as const },
    { label: "continued block that opens with a rule", text: "---\n\nFirst line for alignment", data: { blockIndex: 1 }, size: 15, variant: "document" as const },
    { label: "continued block that opens with a heading", text: "## First line for alignment\n\nBody", data: { blockIndex: 1 }, size: 15, variant: "document" as const },
    { label: "heading after a rule", text: "---\n\n### First line for alignment", data: {}, size: 15, variant: "document" as const },
    { label: "continued list at a larger font size", text: "- First line for alignment", data: { blockIndex: 1, listContinuation: true }, size: 24, variant: "compact" as const },
    { label: "terminal continuation", text: "First line for alignment", data: { blockIndex: 1 }, size: 20, variant: "terminal" as const },
    // Framed blocks: the first line is the header row (measured -12 and -20 px in Chrome before).
    { label: "code block with a language bar", text: "```ts\nconst first = 1;\n```\n\nafter", data: {}, size: 15, variant: "document" as const, first: "TypeScript" },
    { label: "code block in compact", text: "```python\nprint(1)\n```", data: {}, size: 15, variant: "compact" as const, first: "Python" },
    { label: "code block on Android", text: "```ts\nconst first = 1;\n```", data: {}, size: 17, variant: "document" as const, platform: "android" as const, first: "TypeScript" },
    { label: "unlabelled diff fence", text: "```\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n```", data: {}, size: 15, variant: "document" as const, first: "Diff" },
    { label: "code block after a rule", text: "---\n\n```ts\nconst first = 1;\n```", data: {}, size: 15, variant: "document" as const, first: "TypeScript" },
    { label: "continued code block", text: "```ts\nconst first = 1;\n```", data: { blockIndex: 1 }, size: 15, variant: "document" as const, first: "TypeScript" },
    { label: "table", text: "| First | b |\n|---|---|\n| 1 | 2 |\n\nafter", data: {}, size: 15, variant: "document" as const, first: "First" },
    { label: "table at a larger size in terminal", text: "| First | b |\n|---|---|\n| 1 | 2 |", data: {}, size: 22, variant: "terminal" as const, first: "First" },
    { label: "table on Android", text: "| First | b |\n|---|---|\n| 1 | 2 |", data: {}, size: 17, variant: "document" as const, platform: "android" as const, first: "First" },
  ])("centers the translation button on the first line of a $label", async ({ text, data, size, variant, ...rest }) => {
    const platform = "platform" in rest ? rest.platform : "web";
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    // Code blocks ask the daemon for colours; leave that request pending.
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    updateEnhancerPreferences({ markdownVariant: variant });
    const props = { ...assistantProps({ text, phase: "complete", ...data }, platform),
      theme: { ...theme, typography: { fontSize: { content: size } } } };
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, props as never)); });
    const result = alignment();
    if ("first" in rest) expect(result.first).toBe(rest.first);
    // A terminal heading carries its hashes, and a list item's marker shares its first line.
    else expect(result.first).toMatch(/^(#+ )?First line for alignment$|^[•◦‣]$/);
    expect(result.slotHeight).toBe(32);
    expect(Math.abs(result.offset)).toBeLessThanOrEqual(0.5);
    // The button keeps its own gutter beside the text instead of covering it.
    expect(result.gutter).toBeGreaterThanOrEqual(0);
    expect(result.rightInset).toBe(0);
  });

  it.each(["web", "ios", "android"] as const)("places the fence action in a full-width toolbar on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const source = "Continue from the next step.";
    const text = ["Before the card.", "", "```text", source, "```"].join("\n");
    mocks.rpc.mockResolvedValue(doneState("从下一步继续。"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text, phase: "complete" }, platform) as never)); });
    const card = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "markdown-code-card");
    const toolbar = card.find((node) => String(node.type) === "View" && node.props.testID === "markdown-code-toolbar");
    const button = () => toolbar.find((node) => String(node.type) === "Pressable" && node.props.testID === "markdown-code-translate");
    expect(measureHostTree(renderer!.root, { width: 320 }).get(card)?.width).toBe(320);
    expect(button().props.accessibilityLabel).toBe("Translate");
    expect(mocks.rpc.mock.calls.some(([input]) => (input as { text?: string }).text === source)).toBe(false);
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).toHaveBeenCalledWith(expect.objectContaining({ text: source }));
    expect(textContent(card)).toContain("从下一步继续。");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(textContent(card)).toContain(source);
    await act(async () => { publishTranslationSettings({ ...CONFIGURED, enabled: false }, "card-off"); });
    expect(toolbar.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "markdown-code-translate")).toHaveLength(0);
  });

  it.each(["web", "ios", "android"] as const)("draws a code fence below prose at full reply width on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    const text = ["Run directly:", "", "```sh", "ssh host-01", "```", "", "Done."].join("\n");
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text, phase: "complete" }, platform) as never));
    });
    const shellLabel = renderer!.root.find((node) => String(node.type) === "Text" && textContent(node) === "Shell");
    const codeCard = shellLabel.parent!.parent!;
    const root = markdownRoots()[0]!;
    const frames = measureHostTree(renderer!.root, { width: 320 });
    expect(frames.get(root)?.width).toBe(320 - 32);
    expect(frames.get(codeCard)?.width).toBe(320);
    expect(frames.get(codeCard)?.left).toBe(0);
  });

  it.each(["web", "ios", "android"] as const)("draws tables, quotes, rules, and Codex boxes below prose at full reply width on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    const text = [
      "Intro prose.",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "> Quoted note.",
      "",
      "---",
      "",
      '::artifact-template{skill_name="s" skill_directory="/d" display_name="Report" artifact_kind="document"}',
      "",
      ':codex-file-citation{path="/repo/report.pdf" purpose="output"}',
    ].join("\n");
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(MarkdownView, {
        text, codexDirectives: true, tokens: makeTokens(platform === "web" ? "web" : "ios"), variant: "document", replyGutter: 32,
      }));
    });
    const frames = measureHostTree(renderer!.root, { width: 320 - 32 });
    const tableScroll = renderer!.root.find((node) => String(node.type) === "ScrollView");
    const quoteBox = renderer!.root.find((node) => String(node.type) === "View" && StyleSheet.flatten(node.props.style)?.borderLeftWidth === 2);
    const template = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "codex-template");
    const fileGroup = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "codex-file-group");
    expect(frames.get(tableScroll)?.width).toBe(320);
    expect(frames.get(quoteBox)?.width).toBe(320);
    expect(frames.get(template)?.width).toBe(320);
    if (platform !== "web") expect(frames.get(fileGroup)?.width).toBe(320);
  });

  it.each([
    { label: "first row", text: "```sh\nssh host-01\n```\n\nAfter.", data: {} },
    { label: "continued row", text: "```sh\nssh host-01\n```\n\nAfter.", data: { blockIndex: 1 } },
    { label: "rule-led row", text: "---\n\n```sh\nssh host-01\n```\n\nAfter.", data: {} },
    { label: "card-led row", text: "```md\n# Title\n```\n\n```sh\nssh host-01\n```", data: {} },
  ])("keeps a reply-translate-anchored code fence clear of the button in a $label", async ({ text, data }) => {
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text, phase: "complete", ...data }, "ios") as never));
    });
    const shellLabel = renderer!.root.find((node) => String(node.type) === "Text" && textContent(node) === "Shell");
    const codeCard = shellLabel.parent!.parent!;
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-translation-slot");
    const frames = measureHostTree(renderer!.root, { width: 320 });
    expect(frames.get(codeCard)!.left + frames.get(codeCard)!.width).toBeLessThanOrEqual(frames.get(slot)!.left);
  });

  it("keeps an opening table and opening quote clear of the reply translate button", async () => {
    mocks.rpc.mockImplementation(() => new Promise(() => {}));
    for (const [text, target] of [
      ["| A | B |\n| --- | --- |\n| 1 | 2 |\n\nAfter.", () => renderer!.root.find((node) => String(node.type) === "ScrollView")],
      ["> Quoted opening.\n\nAfter.", () => renderer!.root.find((node) => String(node.type) === "View" && StyleSheet.flatten(node.props.style)?.borderLeftWidth === 2)],
    ] as const) {
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
          assistantProps({ text, phase: "complete" }, "ios") as never));
      });
      const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-translation-slot");
      const frames = measureHostTree(renderer!.root, { width: 320 });
      const box = frames.get(target())!;
      expect(box.left + box.width).toBeLessThanOrEqual(frames.get(slot)!.left);
      await act(async () => renderer!.unmount());
      renderer = undefined;
    }
  });

  it.each(["web", "ios", "android"] as const)("draws a system error reply card full width with the translate button inside its top-right corner on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.rpc.mockResolvedValue(doneState("[系统错误] OMP 提供方空闲超时"));
    const errorText = "[System Error] OMP provider idle deadline exceeded";
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: errorText, phase: "complete" }, platform) as never));
    });
    const root = markdownRoots()[0]!;
    const proseBox = firstTextBlock(root) ?? root.find((node) => String(node.type) === "EnrichedMarkdown");
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-translation-slot");
    const button = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    const frames = measureHostTree(renderer!.root, { width: 320 });
    const cardFrame = frames.get(root)!;
    const proseFrame = frames.get(proseBox)!;
    const slotFrame = frames.get(slot)!;
    const buttonFrame = frames.get(button)!;
    // Warning card spans the full row width instead of shrinking for an outer gutter.
    expect(cardFrame.left).toBe(0);
    expect(cardFrame.width).toBe(320);
    // Translate button sits inside the card's top-right corner with clearance from the text.
    expect(slotFrame.left).toBeGreaterThanOrEqual(cardFrame.left);
    expect(slotFrame.left + slotFrame.width).toBeLessThan(cardFrame.left + cardFrame.width);
    expect(slotFrame.top).toBeGreaterThanOrEqual(cardFrame.top);
    // On iOS `EnrichedMarkdown` is an unmeasured host view (height 0 in Yoga); web/android measure text height.
    if (platform !== "ios") expect(slotFrame.top + slotFrame.height).toBeLessThanOrEqual(cardFrame.top + cardFrame.height);
    expect(proseFrame.left + proseFrame.width).toBeLessThanOrEqual(slotFrame.left);
    expect(buttonFrame.left).toBeGreaterThanOrEqual(slotFrame.left);
    expect(buttonFrame.left + buttonFrame.width).toBeLessThanOrEqual(slotFrame.left + slotFrame.width);
    // Pressing the button translates and restores the warning card.
    const readShown = () => platform === "ios"
      ? String(root.find((node) => String(node.type) === "EnrichedMarkdown").props.markdown ?? "")
      : textContent(root);
    await act(async () => button.props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).toHaveBeenCalledWith(expect.objectContaining({ text: errorText }));
    expect(readShown()).toContain("OMP 提供方空闲超时");
    await act(async () => button.props.onPress({ stopPropagation() {} }));
    expect(readShown()).toContain("OMP provider idle deadline exceeded");
  });

  it("keeps a long multi-paragraph system error reply clear of the top-right translate button and full width when translation is off", async () => {
    const errorText = "[System Error] API Error: Request blocked before it reached Anthropic's API (HTTP 403)\n\nSecond paragraph explaining the fallback steps and region policy.";
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: errorText, phase: "complete" }, "web") as never));
    });
    const root = markdownRoots()[0]!;
    const text = firstTextBlock(root)!;
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-translation-slot");
    const frames = measureHostTree(renderer!.root, { width: 320 });
    const cardFrame = frames.get(root)!;
    const textFrame = frames.get(text)!;
    const slotFrame = frames.get(slot)!;
    expect(cardFrame.width).toBe(320);
    expect(slotFrame.top).toBeLessThanOrEqual(cardFrame.top + 16);
    expect(textFrame.left + textFrame.width).toBeLessThanOrEqual(slotFrame.left);

    await act(async () => {
      publishTranslationSettings({ ...CONFIGURED, enabled: false }, "warning-off");
    });
    expect(renderer!.root.findAll((node) => node.props.testID === "reply-translation-slot")).toHaveLength(0);
    const disabledFrames = measureHostTree(renderer!.root, { width: 320 });
    const disabledCard = disabledFrames.get(markdownRoots()[0]!)!;
    const disabledText = disabledFrames.get(firstTextBlock(markdownRoots()[0]!)!)!;
    expect(disabledCard.width).toBe(320);
    // Without the translate button, trailing padding returns to the symmetric card padding (12).
    expect(disabledCard.left + disabledCard.width - (disabledText.left + disabledText.width)).toBe(12);
  });

  it("keeps a tool header mounted as a translatable result arrives", async () => {
    const tool = (status: "running" | "completed", result?: string) => <SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={status === "running"}>
      <ToolCallout timelineCard tokens={makeTokens()} data={classifyTool({
        name: "WebFetch", status, detail: { type: "fetch", url: "https://example.com", result },
      })} />
    </SelectionTranslationScope>;
    await act(async () => { renderer = TestRenderer.create(tool("running")); });
    const header = renderer!.root.findByType(DisclosureHeader);
    expect(header.findAllByProps({ testID: "tool-card-translate" })).toHaveLength(0);
    await act(async () => renderer!.update(tool("completed", "Fetched result")));
    expect(renderer!.root.findByType(DisclosureHeader)).toBe(header);
    expect(header.findAllByProps({ testID: "tool-card-translate" }).length).toBeGreaterThan(0);
  });

  it("keeps a failed tool full width with a fade behind the copy buttons", async () => {
    const tokens = makeTokens();
    const data = classifyTool({ name: "Bash", status: "failed", error: "Tool call failed",
      detail: { type: "shell", command: "npm run build", output: "Build output", exitCode: 1 } });
    await act(async () => {
      renderer = TestRenderer.create(<ToolCallout timelineCard tokens={tokens} data={data} />);
    });
    const root = renderer!.root;
    const surface = root.find((node) => String(node.type) === "View" &&
      StyleSheet.flatten(node.props.style)?.backgroundColor === tokens.v2.surfaceCode);
    const slot = root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const frames = measureHostTree(root, { width: 375 });
    const background = frames.get(surface)!;
    const actions = frames.get(slot)!;
    expect(background.left + background.width).toBe(375);
    expect(actions.left).toBeLessThan(background.left + background.width);
    const error = surface.find((node) => String(node.type) === "Text" && node.props.children === "Tool call failed");
    const errorFrame = frames.get(error)!;
    expect(actions.left + actions.width).toBe(375);
    expect(slot.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel)).toEqual([
      "Copy command",
    ]);
    expect(StyleSheet.flatten(slot.props.style).opacity).toBe(0);
    expect(slot.findAllByProps({ testID: "row-action-fade" })).toHaveLength(0);
    await act(async () => slot.props.onFocus({ target: { matches: () => true } }));
    expect(StyleSheet.flatten(slot.props.style).opacity).toBe(1);
    const fade = slot.findByProps({ testID: "row-action-fade", pointerEvents: "none" });
    expect(StyleSheet.flatten(fade.props.style)).toMatchObject({
      backgroundColor: tokens.v2.surfaceCode,
      maskImage: "linear-gradient(to right, transparent, black 20px)",
    });
    const focused = measureHostTree(root, { width: 375 });
    expect(focused.get(surface)).toEqual(background);
    expect(focused.get(error)).toEqual(errorFrame);
  });

  it("keeps only the primary copy and translate buttons on timeline tool cards", async () => {
    vi.mocked(copyText).mockClear();
    const cases = [
      {
        data: classifyTool({ name: "paseo.create_agent", status: "completed", detail: {
          type: "unknown",
          input: { title: "Review Tasks paging", provider: "codex/gpt-5", initialPrompt: "Check the paging invariants" },
          output: { content: [], structuredContent: { agentId: "12345678-1234-1234-1234-1234567890ab", status: "running" } },
        } }),
        labels: ["Copy prompt", "Translate"],
        copied: "Check the paging invariants",
        menuCopies: ["Copy prompt"],
      },
      {
        data: classifyTool({ name: "paseo.send_agent_prompt", status: "completed", detail: {
          type: "unknown",
          input: { agentId: "12345678-1234-1234-1234-1234567890ab", prompt: "Follow up on the findings" },
          output: { content: [], structuredContent: { success: true, disposition: "turn_started", status: "running" } },
        } }),
        labels: ["Copy prompt", "Translate"],
        copied: "Follow up on the findings",
        menuCopies: ["Copy prompt", "Copy result", "Copy arguments"],
      },
      {
        data: classifyTool({ name: "Task", status: "completed", detail: {
          type: "sub_agent", description: "Review files", prompt: "Read the open files", log: "Notes from the review",
        } }),
        labels: ["Copy description", "Translate"],
        copied: "Review files",
        menuCopies: ["Copy description", "Copy prompt", "Copy log"],
      },
    ];
    for (const { data, labels, copied, menuCopies } of cases) {
      await act(async () => {
        renderer = TestRenderer.create(<SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={false}>
          <ToolCallout timelineCard tokens={makeTokens()} data={data} />
        </SelectionTranslationScope>);
      });
      const root = renderer!.root;
      const header = root.findByType(DisclosureHeader);
      expect(header.props.copyItems().map((item: { label: string }) => item.label)).toEqual(menuCopies);
      const slot = root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
      const buttons = slot.findAll((node) => String(node.type) === "Pressable");
      expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual(labels);
      expect(buttons[0]!.findAll((node) => String(node.type) === "Icon").map((icon) => icon.props.name)).toEqual(["Copy"]);
      expect(root.findAllByProps({ testID: "timeline-copy-overflow" })).toHaveLength(0);
      const frames = measureHostTree(root, { width: 375 });
      expect(frames.get(slot)?.width).toBe(52);
      const translate = frames.get(buttons[1]!)!;
      expect(translate.left + translate.width).toBe(375);
      await act(async () => buttons[0]!.props.onPress({ stopPropagation() {} }));
      expect(copyText).toHaveBeenLastCalledWith(copied);
      await act(async () => renderer!.unmount());
      renderer = undefined;
    }
  });

  it.each([
    { name: "Monitor", label: "Wait for logs",
      source: "Wait for logs", original: "Wait for logs", translated: "等待日志", inert: false },
  ])("translates and restores the tool title $label without opening the card", async ({ name, label, source, original, translated, inert }) => {
    mocks.hover = false;
    const command = "tail -f /tmp/build.log";
    const data = classifyTool({
      name, status: "completed", detail: { type: "unknown", input: { description: label, command }, output: "Monitor started" },
    });
    const originalCopy = name === "Monitor" ? command : original;
    mocks.rpc.mockResolvedValue(doneState(translated));
    await act(async () => {
      renderer = TestRenderer.create(<SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={false}>
        <ToolCallout timelineCard compact tokens={makeTokens()} data={data} />
      </SelectionTranslationScope>);
    });
    const header = renderer!.root.findByType(DisclosureHeader);
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const button = () => slot.find((node) => String(node.type) === "Pressable" && node.props.testID === "tool-card-translate");
    const row = header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === header.props.accessibilityLabel);
    const frames = measureHostTree(renderer!.root, { width: 320, textScale: 1.3 });
    const rowFrame = frames.get(row)!;
    const slotFrame = frames.get(slot)!;
    const buttonFrame = frames.get(button())!;
    expect(rowFrame.left + rowFrame.width).toBe(320);
    expect(slotFrame.width).toBeGreaterThan(0);
    expect(slotFrame.width).toBeLessThanOrEqual(80);
    expect(slotFrame.left + slotFrame.width).toBe(320);
    expect(buttonFrame.left + buttonFrame.width).toBe(320);
    expect(buttonFrame.top + buttonFrame.height / 2).toBeCloseTo(rowFrame.top + rowFrame.height / 2);
    expect(slot.props.pointerEvents).toBe("auto");
    expect(header.props).toMatchObject({ target: original, inert, expanded: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: source, sourceKind: "tool_output" }));
    expect(header.props).toMatchObject({ target: translated, inert, expanded: false });
    expect(header.props.copyItems()[0].text).toBe(originalCopy);
    expect(button().props.accessibilityLabel).toBe("Show original");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(header.props.target).toBe(original);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("draws a task notification as a bare indicator row with no hover actions or card surface", async () => {
    const tokens = makeTokens();
    const label = 'Background command "Wait for build" completed (exit code 0)';
    const data = classifyTool({ name: "task_notification", status: "completed", detail: { type: "plain_text", label } });
    await act(async () => {
      renderer = TestRenderer.create(<SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={false}>
        <ToolCallout timelineCard compact tokens={tokens} data={data} />
      </SelectionTranslationScope>);
    });
    const header = renderer!.root.findByType(DisclosureHeader);
    expect(header.props).toMatchObject({ card: false, indicator: true, actions: undefined });
    expect(renderer!.root.findAllByProps({ testID: "timeline-row-actions" })).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "View" &&
      StyleSheet.flatten(node.props.style)?.backgroundColor === tokens.v2.surfaceCode)).toHaveLength(0);
  });

  it("overlays the title translation slot without reflowing the row", async () => {
    const command = "tail -f /tmp/build.log";
    const data = classifyTool({ name: "Monitor", status: "completed",
      detail: { type: "unknown", input: { description: "Wait for logs", command }, output: "Monitor started" } });
    mocks.rpc.mockResolvedValue(doneState("等待日志"));
    await act(async () => {
      renderer = TestRenderer.create(<SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={false}>
        <ToolCallout timelineCard tokens={makeTokens()} data={data} />
      </SelectionTranslationScope>);
    });
    const header = renderer!.root.findByType(DisclosureHeader);
    const wrapper = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-action-frame");
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const button = slot.find((node) => String(node.type) === "Pressable" && node.props.testID === "tool-card-translate");
    const row = header.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === header.props.accessibilityLabel);
    expect(row.findAllByProps({ testID: "tool-card-translate" })).toHaveLength(0);
    expect(slot.props.pointerEvents).toBe("none");
    const width = 640;
    const before = measureHostTree(renderer!.root, { width });
    await act(async () => wrapper.props.onPointerEnter());
    expect(slot.props.pointerEvents).toBe("auto");
    const hovered = measureHostTree(renderer!.root, { width });
    expect(hovered.get(slot)).toEqual(before.get(slot));
    expect(hovered.get(row)).toEqual(before.get(row));
    const pointerFocus = { target: { matches: () => false } };
    act(() => slot.props.onFocus(pointerFocus));
    await act(async () => button.props.onPress({ stopPropagation() {} }));
    await act(async () => wrapper.props.onPointerLeave());
    expect(slot.props.pointerEvents).toBe("none");
    expect(StyleSheet.flatten(slot.props.style).opacity).toBe(0);
    expect(header.props.target).toBe("等待日志");
    await act(async () => wrapper.props.onPointerEnter());
    expect(slot.props.pointerEvents).toBe("auto");
    expect(button.props.accessibilityLabel).toBe("Show original");
    await act(async () => button.props.onPress({ stopPropagation() {} }));
    await act(async () => wrapper.props.onPointerLeave());
    expect(slot.props.pointerEvents).toBe("none");
  });

  it("keeps the thinking card surface full width with actions over the row", async () => {
    const tokens = makeTokens();
    const text = "Review build requirements.";
    await act(async () => {
      renderer = TestRenderer.create(<ReasoningCard timelineCard segmentation={segmentReasoning(text)} streaming={false}
        durationMs={null} expanded={false} onToggle={() => {}} tokens={tokens} storeKey="thought-gutter"
        copyText={text} translation={{ agentId: "agent-1", theme }} />);
    });
    const root = renderer!.root;
    const surface = root.find((node) => String(node.type) === "View" &&
      StyleSheet.flatten(node.props.style)?.backgroundColor === tokens.v2.surfaceCode);
    const slot = root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const frames = measureHostTree(root, { width: 375, textScale: 1.3 });
    const background = frames.get(surface)!;
    const actions = frames.get(slot)!;
    expect(background.left + background.width).toBe(375);
    expect(actions.width).toBe(52);
    expect(actions.left + actions.width).toBe(375);
  });

  it("does not offer title translation when a Monitor row shows its command", async () => {
    const data = classifyTool({ name: "Monitor", status: "completed",
      detail: { type: "unknown", input: { command: "tail -f /tmp/build.log" } } });
    await act(async () => {
      renderer = TestRenderer.create(<SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={false}>
        <ToolCallout timelineCard tokens={makeTokens()} data={data} />
      </SelectionTranslationScope>);
    });
    const header = renderer!.root.findByType(DisclosureHeader);
    expect(header.props.target).toBe("tail -f /tmp/build.log");
    expect(header.findAllByProps({ testID: "tool-card-translate" })).toHaveLength(0);
  });

  it("keeps a card translation button while settings reload", async () => {
    const source = "**Bold** and [link](https://example.com).";
    mocks.rpc.mockResolvedValue(doneState("**粗体** and [链接](https://example.com)."));
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: ["```md", source, "```"].join("\n"), phase: "complete" }) as never)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "markdown-code-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).toHaveBeenCalledWith(expect.objectContaining({ text: source }));
    await act(async () => { reportTranslationSettings({ status: "loading" }); });
    expect(button()).toBeDefined();
  });

  it.each(["web", "ios", "android"] as const)("anchors reply translation beside prose without narrowing the opening card on %s", async (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const text = ["```md", "# Card text", "```", "", "Ordinary prose."].join("\n");
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text, phase: "complete" }, platform) as never)); });
    const card = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "markdown-code-card");
    const anchor = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-prose-action-anchor");
    expect(anchor.findAllByProps({ testID: "reply-translation-slot" }).length).toBeGreaterThan(0);
    const frames = measureHostTree(renderer!.root, { width: 320 });
    expect(frames.get(card)?.width).toBe(320);
    expect(frames.get(anchor)?.top).toBeGreaterThan(frames.get(card)!.top + frames.get(card)!.height);
  });

  it("can restore the original when a mixed reply translates into one card", async () => {
    const text = ["```md", "# Card text", "```", "", "Ordinary prose."].join("\n");
    mocks.rpc.mockResolvedValue(doneState(["```md", "# 译文", "```"].join("\n")));
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text, phase: "complete" }) as never)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(button().props.accessibilityLabel).toBe("Show original");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(textContent(renderer!.root)).toContain("Ordinary prose.");
  });

  it("keeps the fence toolbar and the table corner menu in a mixed reply", async () => {
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: "```md\n# Example\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |", phase: "complete" }) as never)); });
    expect(renderer!.root.findAll((node) => node.props.testID === "reply-translation-slot")).toHaveLength(0);
    const actions = renderer!.root.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel);
    expect(actions).toContain("Translate");
    const corner = renderer!.root.findByProps({ testID: "table-sticky-corner" });
    expect(corner.findAll((node) => String(node.type) === "View" && node.props.testID === "table-native-copy-slot")).toHaveLength(1);
  });

  it("keeps the writing frame and translates only the document body", async () => {
    const body = "A short title\n\nThis document reports test results.";
    const source = ':::writing{variant="document" id="demo"}\n' + body + "\n:::";
    mocks.rpc.mockResolvedValue(doneState("测试结果\n\n本文件记录测试结果。"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(SelectionTranslationScope,
      { agentId: "agent-1", kind: "assistant_message", streaming: false } as never,
      React.createElement(MarkdownView, { text: source, codexDirectives: true, tokens: makeTokens("web"), variant: "document" }))); });
    const card = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "codex-writing");
    const button = () => card.find((node) => String(node.type) === "Pressable" && node.props.testID === "codex-writing-translate");
    expect(StyleSheet.flatten(card.props.style)).toMatchObject({ borderWidth: 1, borderRadius: 8 });
    expect(card.findAll((node) => String(node.type) === "Text" && textContent(node) === "Copy")).toHaveLength(0);
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).toHaveBeenCalledWith(expect.objectContaining({ text: body }));
    expect(textContent(card)).toContain("本文件记录测试结果。");
    expect(button().props.accessibilityLabel).toBe("Show original");
  });

  it("follows the translation's first line while loading and after it lands", async () => {
    updateEnhancerPreferences({ markdownVariant: "document" });
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: "First line for alignment", phase: "complete" }) as never)); });
    const press = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate").props.onPress({ stopPropagation() {} });
    await act(async () => press());
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(renderer!.root.findAll((node) => node.props.testID === "inline-translation-status")).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "reply-translate-spinner")).toHaveLength(1);
    expect(Math.abs(alignment().offset)).toBeLessThanOrEqual(0.5);
    await act(async () => pending.resolve(doneState("---\n\n# First line for alignment\n\n正文")));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("正文"));
    expect(alignment().first).toBe("First line for alignment");
    expect(Math.abs(alignment().offset)).toBeLessThanOrEqual(0.5);
    expect(alignment().rightInset).toBe(0);
  });

  it("offers explicit translation without sending text until pressed", async () => {
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(LiveAssistantRenderer, assistantProps({ text: "Hello Paseo", phase: "complete" }) as never),
        React.createElement(LiveReasoningRenderer, {
          ...assistantProps({ text: "Thinking about it", phase: "complete" }),
          item: { id: "t", type: "plugin", kind: "omp-reasoning", version: 1, data: { text: "Thinking about it", phase: "complete" } },
        } as never)));
    });
    const labels = renderer!.root.findAll((node) => String(node.type) === "Pressable" && typeof node.props.accessibilityLabel === "string")
      .map((node) => node.props.accessibilityLabel as string);
    expect(labels.filter((label) => /translat/i.test(label))).toEqual(["Translate", "Translate"]);
    expect(renderer!.root.findAll((node) => node.props?.testID === "translation-row")).toHaveLength(0);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(agentApi.list).not.toHaveBeenCalled();
  });

  it.each([
    ["standalone reply", {}, "![Image](file:///Users/me/shots/tool-output.png)"],
    ["split reply", { blockIndex: 1 }, "![Image](file:///Users/me/shots/tool-output.png) ![Image](file:///tmp/second.png)"],
  ] as const)("hides the translation slot for an image-only %s", async (_label, data, image) => {
    const dataUri = "data:image/png;base64,AAAA";
    mocks.rpc.mockResolvedValue({ dataUri, width: 40, height: 30, bytes: 3, error: null });
    const slot = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "reply-translation-slot");
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ ...data, text: image, phase: "complete" }, "ios") as never));
    });
    const text = collectTexts(renderer!.root).join(" ");
    expect(text).not.toContain("~/shots/tool-output.png");
    if ("blockIndex" in data) expect(text).not.toContain("/tmp/second.png");
    expect(mocks.rpc).toHaveBeenCalledWith({ agentId: "agent-1", cwd: "", path: "/Users/me/shots/tool-output.png",
      imageReplyAt: Date.parse("2026-11-19T10:00:00Z"),
      imageBatch: "blockIndex" in data ? ["/Users/me/shots/tool-output.png", "/tmp/second.png"] : ["/Users/me/shots/tool-output.png"],
    });
    expect(renderer!.root.findAll((node) => String(node.type) === "Image" && node.props.source?.uri === dataUri)).not.toHaveLength(0);
    expect(slot()).toHaveLength(0);
    await act(async () => {
      renderer!.update(React.createElement(LiveAssistantRenderer,
        assistantProps({ ...data, text: `Here is the result. ${image}`, phase: "complete" }, "ios") as never));
    });
    expect(slot()).toHaveLength(1);
  });

  it("translates one reply block in place and toggles back without changing its neighbor", async () => {
    mocks.rpc.mockResolvedValue(doneState("译文一"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "First block", phase: "complete" }) as never),
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "Second block", phase: "complete" }) as never))); });
    const buttons = () => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    expect(buttons()).toHaveLength(2);
    await act(async () => buttons()[0]!.props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("译文一"));
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ text: "First block" });
    expect(JSON.stringify(renderer!.toJSON())).toContain("Second block");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("First block");
    expect(buttons()[0]!.props.accessibilityLabel).toBe("Show original");
    await act(async () => buttons()[0]!.props.onPress({ stopPropagation() {} }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("First block");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("译文一");
    await act(async () => buttons()[0]!.props.onPress({ stopPropagation() {} }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("译文一");
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it.each([
    ["standalone", {}],
    ["interior", { blockIndex: 0 }],
    ["last", { blockIndex: 1, messageText: "Neighbor block\n\nOriginal block" }],
  ] as const)("streams the %s block in place and restores the original after a failed stream", async (_label, shape) => {
    vi.useFakeTimers();
    const first = deferred<TranslationJobState>();
    mocks.rpc.mockResolvedValueOnce({ state: "running" })
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ state: "running", text: "第一段\n\n第二段" })
      .mockResolvedValueOnce({ state: "error", error: "disconnected" })
      .mockResolvedValueOnce(doneState("完整译文"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "Neighbor block", phase: "complete", blockIndex: 1 }) as never),
      React.createElement(LiveAssistantRenderer, assistantProps({ ...shape, text: "Original block", phase: "complete" }) as never))); });
    const button = () => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate")[1]!;
    const displayed = () => collectTexts(renderer!.root);
    const poll = async (ms = 80) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(displayed()).toContain("Original block");
    expect(mocks.rpc.mock.calls[1]?.[0]).toMatchObject({ action: "status", afterLength: 0 });
    await act(async () => first.resolve({ state: "running", text: "第一段" }));
    expect(displayed()).toContain("第一段");
    expect(displayed()).not.toContain("Original block");
    expect(displayed()).toContain("Neighbor block");
    await poll();
    expect(displayed()).toContain("第二段");
    await poll();
    expect(displayed()).toContain("Original block");
    expect(displayed()).not.toContain("第一段");
    expect(button().props.accessibilityLabel).toBe("Retry");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(displayed()).toContain("完整译文");
    expect(button().props.accessibilityLabel).toBe("Show original");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(displayed()).toContain("Original block");
    expect(mocks.rpc.mock.calls.filter(([request]) => request.action === "start").map(([request]) => request.text))
      .toEqual(["Original block", "Original block"]);
  });
  it("streams whole-reply footer translation in place, restores on failure, and keeps unrelated replies from re-rendering", async () => {
    vi.useFakeTimers();
    const first = deferred<TranslationJobState>();
    mocks.rpc.mockResolvedValueOnce({ state: "running" })
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ state: "running", text: "第一段\n\n第二段" })
      .mockResolvedValueOnce({ state: "error", error: "network" })
      .mockResolvedValueOnce(doneState("整条完整译文"));
    const at = new Date("2026-11-19T10:00:00Z");
    const other = { ...assistantProps({ text: "Earlier untouched reply", phase: "complete" }), timestamp: new Date("2026-11-19T09:00:00Z") };
    let otherRenders = 0;
    let interiorRenders = 0;
    const key = replyTranslationKey("agent-1", at.getTime());
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(React.Profiler, { id: "other", onRender: () => { otherRenders += 1; } },
          React.createElement(LiveAssistantRenderer, other as never)),
        React.createElement(React.Profiler, { id: "interior", onRender: () => { interiorRenders += 1; } },
          React.createElement(LiveAssistantRenderer, assistantProps({ text: "Split one", phase: "complete", blockIndex: 0 }, "web") as never)),
        React.createElement(LiveAssistantRenderer, assistantProps({ text: "Split two", phase: "complete", blockIndex: 1, messageText: "Split one\n\nSplit two" }, "web") as never),
        React.createElement(WholeReplyTranslateButton, { agentId: "agent-1", text: "Split one\n\nSplit two", theme, replyKey: key })));
    });
    otherRenders = 0;
    interiorRenders = 0;
    const displayed = () => collectTexts(renderer!.root);
    const footer = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate");
    const poll = async (ms = 80) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

    await act(async () => footer().props.onPress({ stopPropagation() {} }));
    expect(displayed()).toContain("Split one");
    expect(displayed()).toContain("Split two");

    expect(mocks.rpc.mock.calls[1]?.[0]).toMatchObject({ action: "status", afterLength: 0 });
    await act(async () => first.resolve({ state: "running", text: "第一段" }));
    expect(displayed()).toContain("第一段");
    expect(displayed()).not.toContain("Split one");
    expect(displayed()).not.toContain("Split two");
    expect(displayed()).toContain("Earlier untouched reply");

    await poll();
    expect(displayed()).toContain("第二段");
    // Unrelated replies never re-render when another reply streams; the hidden interior block renders only for dim + hide.
    expect(otherRenders).toBe(0);
    expect(interiorRenders).toBeLessThanOrEqual(2);

    // Failure restores every split row and offers Retry.
    await poll();
    expect(displayed()).toContain("Split one");
    expect(displayed()).toContain("Split two");
    expect(displayed()).not.toContain("第一段");
    expect(footer().props.accessibilityLabel).toBe("Retry");

    await act(async () => footer().props.onPress({ stopPropagation() {} }));
    expect(displayed()).toContain("整条完整译文");
    expect(footer().props.accessibilityLabel).toBe("Show original");
    expect(otherRenders).toBe(0);
  });

  it("keeps neighbor blocks isolated and avoids re-rendering finished Markdown blocks during long block streaming", async () => {
    vi.useFakeTimers();
    const sections = Array.from({ length: 6 }, (_, i) => `### 第 ${i + 1} 节\n这是第 ${i + 1} 段合成译文。`);
    mocks.rpc.mockResolvedValueOnce({ state: "running" })
      .mockResolvedValueOnce({ state: "running", text: sections.slice(0, 2).join("\n\n") })
      .mockResolvedValueOnce({ state: "running", text: sections.slice(0, 4).join("\n\n") })
      .mockResolvedValueOnce({ state: "running", text: sections.join("\n\n") })
      .mockResolvedValueOnce(doneState(sections.join("\n\n")));
    let neighborRenders = 0;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(React.Profiler, { id: "neighbor", onRender: () => { neighborRenders += 1; } },
          React.createElement(LiveAssistantRenderer, assistantProps({ text: "Neighbor untouched", phase: "complete", blockIndex: 0 }) as never)),
        React.createElement(LiveAssistantRenderer, assistantProps({ text: "Target long block", phase: "complete", blockIndex: 1, messageText: "Neighbor untouched\n\nTarget long block" }) as never)));
    });
    neighborRenders = 0;
    const buttons = () => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    await act(async () => buttons()[1]!.props.onPress({ stopPropagation() {} }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(collectTexts(renderer!.root)).toContain("第 2 节");
    await act(async () => { await vi.advanceTimersByTimeAsync(80); });
    expect(collectTexts(renderer!.root)).toContain("第 4 节");
    await act(async () => { await vi.advanceTimersByTimeAsync(80); });
    expect(collectTexts(renderer!.root)).toContain("第 6 节");
    await act(async () => { await vi.advanceTimersByTimeAsync(80); });
    expect(buttons()[1]!.props.accessibilityLabel).toBe("Show original");
    expect(neighborRenders).toBe(0);
  });

  it("shows a restore glyph, label and tip only while the translation is shown", async () => {
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: "Glyph block", phase: "complete" }) as never)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    const state = () => {
      const pressable = button();
      const fill = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-translate-fill");
      const icon = fill.find((node) => String(node.type) === "Icon");
      return { label: pressable.props.accessibilityLabel, glyph: icon.props.icon };
    };
    expect(state()).toEqual({ label: "Translate", glyph: TRANSLATE_ICON });
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(button().props.accessibilityLabel).toBe("Translate");
    expect(button().findAll((node) => String(node.type) === "View" && node.props.testID === "reply-translate-spinner")).toHaveLength(1);
    await act(async () => pending.resolve(doneState("译文")));
    await vi.waitFor(() => expect(state()).toEqual({ label: "Show original", glyph: SHOW_ORIGINAL_ICON }));
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("Glyph block");
    expect(state()).toEqual({ label: "Translate", glyph: TRANSLATE_ICON });
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    expect(state()).toEqual({ label: "Show original", glyph: SHOW_ORIGINAL_ICON });
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it.each([
    { language: "en" as const, initial: "Translate", restored: "Show original" },
    { language: "zh" as const, initial: "翻译", restored: "显示原文" },
  ])("shows the $language hover tooltip and rounded rectangle in both states", async ({ language, initial, restored }) => {
    updateEnhancerPreferences({ language });
    mocks.rpc.mockResolvedValue(doneState("译文"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: "Tooltip source", phase: "complete" }) as never)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    const checkHover = (label: string) => {
      vi.useFakeTimers();
      act(() => button().props.onHoverIn());
      act(() => { vi.advanceTimersByTime(400); });
      expect(collectTexts(renderer!.root)).toContain(label);
      expect(StyleSheet.flatten(button().props.style)).toMatchObject({ width: 24, height: 24, borderRadius: 6 });
      expect(StyleSheet.flatten(button().props.style).backgroundColor).toBeDefined();
      act(() => button().props.onHoverOut());
      vi.useRealTimers();
    };
    checkHover(initial);
    const stopPropagation = vi.fn();
    await act(async () => button().props.onPress({ stopPropagation }));
    await vi.waitFor(() => expect(button().props.accessibilityLabel).toBe(restored));
    expect(stopPropagation).toHaveBeenCalledOnce();
    checkHover(restored);
    await act(async () => button().props.onPress({ stopPropagation }));
    checkHover(initial);
  });

  it("names the restore action in Chinese too", async () => {
    updateEnhancerPreferences({ language: "zh" });
    mocks.rpc.mockResolvedValue(doneState("译文"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: "Glyph block", phase: "complete" }) as never)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(button().props.accessibilityLabel).toBe("显示原文"));
    expect(renderer!.root.findAll((node) => String(node.type) === "Icon" && node.props.icon === SHOW_ORIGINAL_ICON)).toHaveLength(1);
  });

  it("dims every row of a reply while its footer translates the whole message", async () => {
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    const at = new Date("2026-11-19T10:00:00Z");
    const other = { ...assistantProps({ text: "Earlier reply", phase: "complete" }), timestamp: new Date("2026-11-19T09:00:00Z") };
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      React.createElement(LiveAssistantRenderer, other as never),
      // A long reply split into rows: they share the source item's timestamp.
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "Split one", phase: "complete", blockIndex: 0 }) as never),
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "Split two", phase: "complete", blockIndex: 1, messageText: "Split one\n\nSplit two" }) as never),
      React.createElement(WholeReplyTranslateButton, { agentId: "agent-1", text: "Split one\n\nSplit two",
        theme, replyKey: replyTranslationKey("agent-1", at.getTime()) }))); });
    // The wrapper that holds each row's Markdown, keyed by the text it shows.
    const dimmed = () => renderer!.root.findAll((node) => String(node.type) === "View"
      && StyleSheet.flatten(node.props.style)?.opacity === 0.55).map((node) => textContent(node));
    expect(dimmed()).toEqual([]);
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate").props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(dimmed()).toHaveLength(2);
    expect(dimmed().join("|")).toMatch(/Split one.*\|.*Split two/);
    expect(dimmed().join("|")).not.toContain("Earlier reply");
    await act(async () => pending.resolve(doneState("整条译文")));
    expect(dimmed()).toEqual([]);
    expect(JSON.stringify(renderer!.toJSON())).toContain("整条译文");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("Split one");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("Split two");
    expect(JSON.stringify(renderer!.toJSON())).toContain("Earlier reply");
    const footer = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate");
    expect(footer().props.accessibilityLabel).toBe("Show original");
    await act(async () => footer().props.onPress({ stopPropagation() {} }));
    expect(JSON.stringify(renderer!.toJSON())).toContain("Split one");
    expect(JSON.stringify(renderer!.toJSON())).toContain("Split two");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("整条译文");
    await act(async () => footer().props.onPress({ stopPropagation() {} }));
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(JSON.stringify(renderer!.toJSON())).toContain("整条译文");
  });

  it("keeps the whole translation when its footer remounts", async () => {
    mocks.rpc.mockResolvedValue(doneState("持久译文"));
    const key = replyTranslationKey("agent-1", new Date("2026-11-19T10:00:00Z").getTime());
    const row = React.createElement(LiveAssistantRenderer, assistantProps({ text: "Remount original", phase: "complete" }) as never);
    const footer = () => React.createElement(WholeReplyTranslateButton, { agentId: "agent-1", text: "Remount original", theme, replyKey: key });
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null, row, footer())); });
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate").props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("持久译文"));
    await act(async () => renderer!.update(React.createElement(React.Fragment, null, row)));
    expect(JSON.stringify(renderer!.toJSON())).toContain("持久译文");
    await act(async () => renderer!.update(React.createElement(React.Fragment, null, row, footer())));
    await vi.waitFor(() => expect(renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate").props.accessibilityLabel).toBe("Show original"));
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it("does not retain a whole translation across settings changes while the footer is unmounted", async () => {
    mocks.rpc.mockResolvedValue(doneState("旧译文"));
    const key = replyTranslationKey("agent-1", new Date("2026-11-19T10:00:00Z").getTime());
    const row = React.createElement(LiveAssistantRenderer, assistantProps({ text: "Settings original", phase: "complete" }) as never);
    const footer = React.createElement(WholeReplyTranslateButton, { agentId: "agent-1", text: "Settings original", theme, replyKey: key });
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null, row, footer)); });
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate").props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("旧译文"));
    await act(async () => renderer!.update(React.createElement(React.Fragment, null, row)));
    await act(async () => { publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, targetLanguage: "ja" }); });
    expect(JSON.stringify(renderer!.toJSON())).toContain("Settings original");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("旧译文");
  });

  it("retries a failed whole reply translation without hiding the original", async () => {
    mocks.rpc.mockResolvedValueOnce({ state: "error", error: "offline" }).mockResolvedValueOnce(doneState("完整译文"));
    const at = new Date("2026-11-19T10:00:00Z");
    await act(async () => { renderer = TestRenderer.create(React.createElement(React.Fragment, null,
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "Whole original", phase: "complete" }) as never),
      React.createElement(WholeReplyTranslateButton, { agentId: "agent-1", text: "Whole original", theme,
        replyKey: replyTranslationKey("agent-1", at.getTime()) }))); });
    const footer = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate");
    await act(async () => footer().props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(footer().props.accessibilityLabel).toBe("Retry"));
    expect(JSON.stringify(renderer!.toJSON())).toContain("Whole original");
    await act(async () => footer().props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("完整译文"));
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("keeps the original visible during translation and offers retry on failure", async () => {
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(doneState("译文"));
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
      assistantProps({ text: "Waiting block", phase: "complete" }) as never)); });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(JSON.stringify(renderer!.toJSON())).toContain("Waiting block");
    expect(renderer!.root.findAll((node) => node.props.testID === "inline-translation-status")).toHaveLength(0);
    expect(button().findAll((node) => String(node.type) === "View" && node.props.testID === "reply-translate-spinner")).toHaveLength(1);
    await act(async () => pending.resolve({ state: "error", error: "offline" } as never));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("Translation failed"));
    expect(button().findAll((node) => node.props.testID === "reply-translate-spinner")).toHaveLength(0);
    expect(JSON.stringify(renderer!.toJSON())).toContain("Waiting block");
    await act(async () => button().props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("译文"));
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("does not apply an old translation after the source block changes", async () => {
    const pending = deferred<ReturnType<typeof doneState>>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    const row = (text: string) => React.createElement(LiveAssistantRenderer, assistantProps({ text, phase: "complete" }) as never);
    await act(async () => { renderer = TestRenderer.create(row("Old source")); });
    await act(async () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "reply-translate").props.onPress({ stopPropagation() {} }));
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    await act(async () => renderer!.update(row("New source")));
    await act(async () => pending.resolve(doneState("Old translation")));
    expect(JSON.stringify(renderer!.toJSON())).toContain("New source");
    expect(JSON.stringify(renderer!.toJSON())).not.toContain("Old translation");
  });

  it("binds a web reply's prose element to its conversation and its own pane's host", async () => {
    const elements: object[] = [];
    const nodeMock = { createNodeMock: () => { const element = {}; elements.push(element); return element; } };
    const otherHost = createMockAgentApi();
    const otherRpc = vi.fn();
    // Two panes on two hosts show the same agent id.
    const panes = (phase: string) => React.createElement(React.Fragment, null,
      React.createElement(LiveAssistantRenderer, assistantProps({ text: "Hello Paseo", phase }) as never),
      React.createElement(HostContext.Provider, { value: { api: otherHost.api, rpc: otherRpc } },
        React.createElement(LiveAssistantRenderer, assistantProps({ text: "Hello Paseo", phase }) as never)));
    await act(async () => {
      renderer = TestRenderer.create(panes("streaming"), nodeMock);
    });
    const roots = markdownRoots();
    expect(roots.map((node) => selectionScopeFromDataset(node.props.dataSet))).toEqual([
      { agentId: "agent-1", kind: "assistant_message", streaming: true },
      { agentId: "agent-1", kind: "assistant_message", streaming: true },
    ]);
    const bound = () => elements.map((element) => selectionScopeForElement(element)).filter(Boolean);
    expect(bound().map((scope) => scope!.lent!.paseo)).toEqual([agentApi.api, otherHost.api]);
    await bound()[1]!.lent!.translator.call({ action: "status", jobId: "x" });
    expect(otherRpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(bound().every((scope) => scope!.streaming)).toBe(true);

    await act(async () => {
      renderer!.update(panes("complete"));
    });
    expect(bound().map((scope) => scope!.streaming)).toEqual([false, false]);
    act(() => renderer!.unmount());
    renderer = undefined;
    expect(bound()).toEqual([]);
  });

  it("leaves system cards and unscoped prose untranslatable", async () => {
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(MarkdownView, { text: "Tool output", tokens: makeTokens("web"), variant: "document" }),
        React.createElement(SelectionTranslationScope, { agentId: "agent-1", kind: "assistant_message", streaming: false, enabled: false } as never,
          React.createElement(MarkdownView, { text: "System", tokens: makeTokens("web"), variant: "document" }))));
    });
    expect(markdownRoots()).toHaveLength(2);
    expect(markdownRoots().map((node) => selectionScopeFromDataset(node.props.dataSet))).toEqual([null, null]);
    expect(markdownRoots().map((node) => node.props.ref)).toEqual([undefined, undefined]);
  });

  it("does not redraw rows when translation jobs change", async () => {
    let commits = 0;
    mocks.rpc.mockResolvedValue(doneState("好"));
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Profiler, { id: "rows", onRender: () => { commits += 1; } },
        React.createElement(LiveAssistantRenderer, assistantProps({ text: "Hello Paseo", phase: "complete" }) as never)));
    });
    const before = commits;
    const job = selection("Hello Paseo");
    job.start();
    await vi.waitFor(() => expect(job.view()?.status).toBe("done"));
    await settle();
    expect(commits).toBe(before);
    job.dispose();
  });
});

it("binds detached details to their own web host while preserving the source scope", async () => {
  updateEnhancerPreferences({ blockDetails: true });
  const secondHost = createMockAgentApi();
  const observed = vi.fn();
  await act(async () => {
    renderer = TestRenderer.create(<HostContext.Provider value={{ api: agentApi.api, rpc: mocks.rpc }}>
      <SelectionTranslationScope agentId="source-agent" kind="reasoning" streaming>
        <BlockPlacementContext.Provider value={{ agentId: "source-agent", at: 100, kind: "tool" }}>
          <DisclosureHeader expanded={false} onToggle={() => {}} tokens={makeTokens()} verb="Details"
            previewKey="web:detached" previewContent={() => <SelectionTranslationContext.Consumer>{(scope) => { observed(scope); return null; }}</SelectionTranslationContext.Consumer>} />
        </BlockPlacementContext.Provider>
      </SelectionTranslationScope>
    </HostContext.Provider>);
  });
  const entry = getBlock("source-agent", "web:detached")!;
  await act(async () => {
    renderer!.unmount();
    renderer = TestRenderer.create(<HostContext.Provider value={{ api: secondHost.api, rpc: mocks.rpc }}>{entry.render()}</HostContext.Provider>);
  });
  expect(observed).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: "source-agent", kind: "reasoning", streaming: true,
    lent: expect.objectContaining({ paseo: secondHost.api }) }));
});

describe.each(["ios", "android"] as const)("%s double-tapped block menu", (platform) => {
  const frames = () => renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "markdown-block-selection");
  const button = (label: string) => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === label);
  const touch = (timestamp: number) => ({ stopPropagation: vi.fn(), nativeEvent: { timestamp, pageX: 10, pageY: 10, touches: [{}] } });
  function select(index: number) {
    for (const time of [100, 230]) {
      act(() => frames()[index]!.props.onTouchStart(touch(time)));
      act(() => frames()[index]!.props.onTouchEnd(touch(time + 30)));
    }
  }
  const panelText = () => collectTexts(renderer!.root.find((node) => node.props.testID === "selection-translation-panel")).join("\n");

  beforeEach(() => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.hover = false;
  });

  it.each(["tool_output", "reasoning"] as const)("translates a quoted selection in detached %s details", async (kind) => {
    updateEnhancerPreferences({ blockDetails: true });
    mocks.rpc.mockResolvedValue(doneState("译文"));
    await act(async () => {
      renderer = TestRenderer.create(<SelectionTranslationScope agentId="agent-1" kind={kind} streaming={false}>
        <BlockPlacementContext.Provider value={{ agentId: "agent-1", at: 100, kind: "tool" }}>
          <DisclosureHeader expanded={false} onToggle={() => {}} tokens={makeTokens("ios")} verb="Details"
            previewKey={`detached:${kind}`} previewContent={() => <MarkdownView text={"> Selected **quote**."} tokens={makeTokens("ios")} variant="document" />} />
        </BlockPlacementContext.Provider>
      </SelectionTranslationScope>);
    });
    const entry = getBlock("agent-1", `detached:${kind}`)!;
    expect(entry).not.toBeNull();
    await act(async () => { renderer!.unmount(); renderer = TestRenderer.create(<>{entry.render()}</>); });
    select(0);
    expect(button("Copy selected block")).toHaveLength(1);
    expect(button("Translate selected block")).toHaveLength(1);
    await act(async () => button("Translate selected block")[0]!.props.onPress());
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ text: "Selected quote.", agentId: "agent-1", sourceKind: kind });
  });

  it.each(["unscoped", "disabled"] as const)("does not offer translation in detached %s details", async (mode) => {
    updateEnhancerPreferences({ blockDetails: true });
    if (mode === "disabled") publishTranslationSettings({ ...CONFIGURED, enabled: false }, "off");
    const header = <DisclosureHeader expanded={false} onToggle={() => {}} tokens={makeTokens("ios")} verb="Details"
      previewKey={`detached:${mode}`} previewContent={() => <MarkdownView text={"> Quote."} tokens={makeTokens("ios")} variant="document" />} />;
    await act(async () => {
      renderer = TestRenderer.create(<BlockPlacementContext.Provider value={{ agentId: "agent-1", at: 100, kind: "tool" }}>
        {mode === "unscoped" ? header : <SelectionTranslationScope agentId="agent-1" kind="tool_output" streaming={false}>{header}</SelectionTranslationScope>}
      </BlockPlacementContext.Provider>);
    });
    const entry = getBlock("agent-1", `detached:${mode}`)!;
    await act(async () => { renderer!.unmount(); renderer = TestRenderer.create(<>{entry.render()}</>); });
    select(0);
    expect(button("Copy selected block")).toHaveLength(1);
    expect(button("Translate selected block")).toHaveLength(0);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("translates exactly the selected block in a popup and closes with the selection", async () => {
    const firstToken = deferred<TranslationJobState>();
    const reply = deferred<TranslationJobState>();
    mocks.rpc.mockReturnValueOnce(firstToken.promise).mockReturnValueOnce(reply.promise);
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: "First paragraph.\n\nSecond **paragraph**.", phase: "complete" }, platform) as never));
    });
    expect(button("Translate selected block")).toHaveLength(0);
    select(1);
    expect(button("Copy selected block")).toHaveLength(1);
    const menu = renderer!.root.findByProps({ testID: "markdown-block-menu" });
    expect(StyleSheet.flatten(menu.props.style)).toMatchObject({ height: 40, borderWidth: 1 });
    for (const label of ["Copy selected block", "Translate selected block"]) {
      expect(StyleSheet.flatten(button(label)[0]!.props.style)).toMatchObject({ paddingHorizontal: 14 });
    }
    const separator = renderer!.root.findByProps({ testID: "translation-menu-separator" });
    expect(StyleSheet.flatten(separator.props.style)).toMatchObject({ width: 0.5, height: 16 });
    expect(mocks.rpc).not.toHaveBeenCalled();
    await act(async () => button("Translate selected block")[0]!.props.onPress());
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledOnce());
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ text: "Second paragraph.", agentId: "agent-1", sourceKind: "assistant_message" });
    const spinner = () => button("Translate selected block").flatMap((node) => node.findAll((child) => String(child.type) === "View" && child.props.testID === "selected-block-translate-spinner"));
    expect(spinner()).toHaveLength(1);
    expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(0);

    await act(async () => firstToken.resolve({ state: "running", text: "第" }));
    expect(spinner()).toHaveLength(1);
    expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(0);

    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2), { timeout: 2500 });
    const translation = "---\n\n第二段。\n\n---\n\n末尾";
    await act(async () => reply.resolve(doneState(translation)));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("第二段。"));
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "markdown-block-menu")).toHaveLength(0);
    expect(button("Copy translation")).toHaveLength(1);
    await act(async () => button("Show original")[0]!.props.onPress());
    expect(renderer!.root.findByProps({ testID: "selection-translation-panel" }).findByType(MarkdownView).props.text).toBe("Second paragraph.");
    await act(async () => button("Show translation")[0]!.props.onPress());
    expect(renderer!.root.findByProps({ testID: "selection-translation-panel" }).findByType(MarkdownView).props.text).toBe("第二段。\n\n---\n\n末尾");
    expect(renderer!.root.findByType(ToolbarCopyButton).props.text).toBe(translation);
    await act(async () => button("Show raw text")[0]!.props.onPress());
    expect(renderer!.root.findAll((node) => String(node.type) === "Text"
      && node.props.testID === "selection-translation-source")[0]!.props.children).toBe(translation);
    await act(async () => button("Show original")[0]!.props.onPress());
    expect(renderer!.root.findAll((node) => String(node.type) === "Text"
      && node.props.testID === "selection-translation-source")[0]!.props.children).toBe("Second paragraph.");
    expect(renderer!.root.findByType(ToolbarCopyButton).props.text).toBe("Second paragraph.");
    await act(async () => button("Render Markdown")[0]!.props.onPress());
    await act(async () => button("Show translation")[0]!.props.onPress());
    const copyButton = button("Copy translation")[0]!;
    const retryButton = button("Retry")[0]!;
    const copyIcon = copyButton.find((node) => String(node.type) === "Icon");
    const retryIcon = retryButton.find((node) => String(node.type) === "Icon");
    const settingsIcon = button("Translation settings")[0]!.find((node) => String(node.type) === "Icon");
    expect([copyIcon.props.size, retryIcon.props.size]).toEqual([settingsIcon.props.size, settingsIcon.props.size]);
    expect(retryIcon.props.name).toBe("RefreshCw");
    expect(collectTexts(retryButton)).not.toContain("Retry");
    vi.useFakeTimers();
    try {
      act(() => copyButton.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(400); });
      expect(collectTexts(renderer!.root)).toContain("Copy translation");
      act(() => copyButton.props.onHoverOut());
      act(() => retryButton.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(400); });
      expect(collectTexts(renderer!.root)).toContain("Retry");
      const retryTip = renderer!.root.find((node) => String(node.type) === "Text" && node.props.children === "Retry");
      let tipSlot = retryTip.parent;
      while (tipSlot && !JSON.stringify(tipSlot.props.style ?? null).includes('"bottom":"100%"')) tipSlot = tipSlot.parent;
      expect(tipSlot?.props.style.flat(Infinity)).toEqual(expect.arrayContaining([
        expect.objectContaining({ bottom: "100%" }), expect.objectContaining({ right: 0 }),
      ]));
      act(() => retryButton.props.onHoverOut());
      const settingsButton = button("Translation settings")[0]!;
      act(() => settingsButton.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(400); });
      expect(collectTexts(renderer!.root)).toContain("Translation settings");
      act(() => settingsButton.props.onHoverOut());
    } finally {
      vi.useRealTimers();
    }
    expect(collectTexts(renderer!.root.findByProps({ testID: "translation-model" })).join(" ")).toBe("test-model");
    const modelRow = renderer!.root.findByProps({ testID: "translation-model" }).parent!;
    expect(modelRow.findAll((node) => String(node.type) === "Icon" && node.props.name === "Plug")).toHaveLength(1);
    const header = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "translation-header");
    expect(StyleSheet.flatten(header.props.style)).toMatchObject({ minHeight: 32, alignItems: "center", marginHorizontal: -6 });
    const footer = renderer!.root.findByProps({ testID: "translation-footer" });
    expect(footer.findAll((node) => node.props.testID === "translation-language").length).toBeGreaterThan(0);
    expect(footer.findAll((node) => node.props.testID === "translation-model").length).toBeGreaterThan(0);
    expect(header.findAll((node) => node.props.testID === "translation-language")).toHaveLength(0);
    const divider = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "translation-header-divider");
    expect(divider.props.style.flat()).toEqual(expect.arrayContaining([expect.objectContaining({ height: 0.5 })]));
    expect(renderer!.root.findAll((node) => node.props.testID === "translation-sheet-header-cover")).toHaveLength(0);
    expect(collectTexts(header).join(" ")).not.toContain("Translation ·");
    expect(collectTexts(header).join(" ")).not.toContain("Claude ·");
    expect(panelText()).not.toContain("Thinking was NOT disabled");
    // Touching translated prose must not cancel the source block and unmount the modal.
    const body = renderer!.root.find((node) => String(node.type) === "SheetContent");
    expect(body.props.scrollable).toBe(false);
    const scroll = body.find((node) => String(node.type) === "ScrollView" && node.props.testID === "selection-translation-body");
    const panel = body.find((node) => String(node.type) === "View" && node.props.testID === "selection-translation-panel");
    const frames = measureHostTree(panel, { width: 390 });
    // Text on the sheet's 16 content line; the header's 28 buttons start 10 in, their 16 icons on the line.
    expect(frames.get(header)).toMatchObject({ left: 10, width: 370 });
    expect(frames.get(scroll)).toMatchObject({ left: 16, width: 358 });
    expect(frames.get(scroll)!.top).toBeCloseTo(frames.get(divider)!.top + frames.get(divider)!.height);
    expect(scroll.props.style.flat()).toEqual(expect.arrayContaining([expect.objectContaining({ overflow: "hidden" })]));
    expect(scroll.props.contentContainerStyle).toMatchObject({ paddingTop: 6 });
    expect(scroll.findByType(MarkdownView)).toBeTruthy();
    expect(scroll.findAll((node) => node.props.testID === "translation-header")).toHaveLength(0);
    expect(scroll.findAll((node) => node.props.testID === "translation-header-divider")).toHaveLength(0);
    expect(body.findAll((node) => node.props.testID === "markdown-block-selection")).toHaveLength(0);
    const translatedMarkdown = body.findByType(MarkdownView);
    const markdownRoot = translatedMarkdown.find((node) => String(node.type) === "View");
    // A touch in the translation keeps the block it translates selected.
    act(() => markdownRoot.props.onTouchStart({ nativeEvent: { timestamp: 0, pageX: 0, pageY: 0, touches: [{}] } }));
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "markdown-block-highlight")).toHaveLength(1);

    // Closing the popup ends the selection with it.
    const modal = renderer!.root.find((node) => String(node.type) === "Modal");
    await act(async () => modal.props.onRequestClose());
    expect(renderer!.root.findAll((node) => node.props.testID === "markdown-block-highlight")).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(0);

    // Another block never shows this result; the same block reuses it.
    select(0);
    expect(renderer!.root.findAll((node) => node.props.testID === "selection-translation-panel")).toHaveLength(0);
    select(1);
    await act(async () => button("Translate selected block")[0]!.props.onPress());
    expect(JSON.stringify(renderer!.toJSON())).toContain("第二段。");
    expect(mocks.rpc.mock.calls.map(([request]) => request.action)).toEqual(["start", "status"]);
  });

  it("opens translation settings and dismisses the selection", async () => {
    const open = vi.fn();
    const release = registerTranslationSettingsOpener(agentApi.api, open);
    mocks.rpc.mockResolvedValue(doneState("好"));
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: "Hello", phase: "complete" }, platform) as never));
    });
    select(0);
    await act(async () => button("Translate selected block")[0]!.props.onPress());
    await act(async () => button("Translation settings")[0]!.props.onPress());
    expect(open).toHaveBeenCalledWith("chat-presentation");
    expect(translationSettingsTarget()).toBe(true);
    clearTranslationSettingsTarget();
    expect(renderer!.root.findAllByProps({ testID: "markdown-block-highlight" })).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(0);
    release();
  });

  it("closes the containing sheet before opening translation settings", async () => {
    const order: string[] = [];
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.push(callback); return 1; });
    const release = registerTranslationSettingsOpener(agentApi.api, () => order.push("settings"));
    try {
      mocks.rpc.mockResolvedValue(doneState("好"));
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(TranslationSettingsParentCloseContext.Provider,
          { value: () => order.push("sheet") },
          React.createElement(LiveAssistantRenderer, assistantProps({ text: "Hello", phase: "complete" }, platform) as never)));
      });
      select(0);
      await act(async () => button("Translate selected block")[0]!.props.onPress());
      await act(async () => button("Translation settings")[0]!.props.onPress());
      expect(order).toEqual(["sheet"]);
      expect(renderer!.root.findAllByProps({ testID: "markdown-block-highlight" })).toHaveLength(0);
      expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(0);
      expect(frames).toHaveLength(1);
      act(() => frames[0]!(0));
      expect(order).toEqual(["sheet", "settings"]);
    } finally {
      vi.unstubAllGlobals();
      clearTranslationSettingsTarget();
      release();
    }
  });

  it("translates a selection from a streaming reply and shows errors with retry", async () => {
    mocks.rpc.mockRejectedValueOnce(new Error("provider down")).mockResolvedValue(doneState("好的"));
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: "Done part.\n\nStill writing", phase: "streaming" }, platform) as never));
    });
    select(0);
    await act(async () => button("Translate selected block")[0]!.props.onPress());
    await vi.waitFor(() => expect(panelText()).toContain("provider down"));
    expect(mocks.rpc).toHaveBeenCalledOnce();

    // Settling the reply does not resend the selected block.
    await act(async () => {
      renderer!.update(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: "Done part.\n\nStill writing", phase: "complete" }, platform) as never));
    });
    await vi.waitFor(() => expect(panelText()).toContain("provider down"));
    expect(mocks.rpc.mock.calls[0]![0].text).toBe("Done part.");
    const retried = deferred<TranslationJobState>();
    mocks.rpc.mockReturnValueOnce(retried.promise);
    await act(async () => button("Retry")[0]!.props.onPress());
    // The sheet stays up while Retry runs instead of closing and opening again.
    expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(1);
    expect(panelText()).toContain("Translating...");
    expect(renderer!.root.findAll((node) => node.props.testID === "markdown-block-menu")).toHaveLength(0);
    await act(async () => retried.resolve(doneState("好的")));
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("好的"));
    expect(renderer!.root.findAll((node) => String(node.type) === "Modal")).toHaveLength(1);
  });

  it("offers no Translate outside a conversation or when translation is off", async () => {
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(MarkdownView, { text: "Settings preview.", tokens: makeTokens("ios"), variant: "document" }));
    });
    select(0);
    expect(button("Copy selected block")).toHaveLength(1);
    expect(button("Translate selected block")).toHaveLength(0);
    act(() => renderer!.unmount());

    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "off");
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer,
        assistantProps({ text: "Reply.", phase: "complete" }, platform) as never));
    });
    select(0);
    expect(button("Translate selected block")).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ testID: "translation-menu-separator" })).toHaveLength(0);
  });
});

describe("notice translation", () => {
  const noticeProps = (message: string, level: "info" | "warning" | "error" = "warning", platform: "web" | "ios" | "android" = "web") => ({
    agentId: "agent-notice",
    item: { type: "plugin", kind: "omp-notice", version: 1, data: { level, message } },
    theme,
    layout: { compact: platform !== "web", platform },
    timestamp: new Date("2026-11-29T14:47:00.000Z"),
    composer: undefined,
  });

  it.each([
    ["ios", "translated job"],
    ["android", "translated job"],
    ["ios", "warning"],
    ["android", "warning"],
  ] as const)("keeps multiline notice controls on the first line on %s (%s)", async (platform, kind) => {
    const job = kind === "translated job";
    const warning = "Falling back from WebSockets to HTTPS transport. stream disconnected before completion: Connection reset by peer (os error 54)";
    const source = job ? "Background job bg_1 (printf example) has completed." : warning;
    const message = job ? "后台任务 bg_1 (printf example) 已完成。正在等待其他操作处理完毕，请稍候。" : warning;
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    mocks.hover = false;
    if (job) mocks.rpc.mockResolvedValue(doneState(message));
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(
        LiveNoticeRenderer, noticeProps(source, job ? "info" : "warning", platform) as never,
      ));
    });

    const root = renderer!.root;
    const translate = root.find((node) => String(node.type) === "Pressable" && node.props.testID === "notice-translate");
    if (job) {
      await act(async () => translate.props.onPress({ stopPropagation() {} }));
      await vi.waitFor(() => expect(translate.props.accessibilityLabel).toBe("Show original"));
    }
    const row = root.find((node) => String(node.type) === "Pressable" && node.props["aria-expanded"] !== undefined);
    const status = row.find((node) => String(node.type) === "Icon" && node.props.name === (job ? "Info" : "TriangleAlert"));
    const texts = row.findAll((node) => String(node.type) === "Text");
    const [summary, time] = texts;
    expect(summary!.props.children).toBe(message);
    const arrow = () => row.find((node) => String(node.type) === "Icon" && node.props.name === (row.props["aria-expanded"] ? "ChevronDown" : "ChevronRight"));
    const measure = () => measureHostTree(root, { width: 320, textScale: 1.3, wrapText: true });
    const closed = measure();
    const closedArrow = job ? closed.get(arrow()) : undefined;

    await act(async () => row.props.onPress());
    const open = measure();
    expect(row.props["aria-expanded"]).toBe(true);
    expect(open.get(summary!)!.height).toBeGreaterThan(2 * closed.get(summary!)!.height);
    for (const control of [status, time!, translate]) {
      expect(open.get(control)!.top).toBe(closed.get(control)!.top);
    }
    if (job) expect(open.get(arrow())!.top).toBe(closedArrow!.top);
    await act(async () => row.props.onPress());
    expect(row.props["aria-expanded"]).toBe(false);
    expect(measure().get(row)).toEqual(closed.get(row));
  });

  it("translates a warning notice inline, toggles back to original, and hides when disabled", async () => {
    const source = "snapcompact disabled: no installed font covers the whole transcript; trying the next preferred compaction method.";
    mocks.rpc.mockResolvedValue(doneState("snapcompact 已禁用：没有已安装字体覆盖完整记录；正在尝试下一个首选压缩方法。"));
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
    const tokens = makeTokens("ios");
    mocks.hover = false;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveNoticeRenderer, noticeProps(source, "warning", "ios") as never));
    });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "notice-translate");
    expect(button().props.accessibilityLabel).toBe("Translate");
    const stopPropagation = vi.fn();
    await act(async () => button().props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("snapcompact 已禁用"));
    expect(mocks.rpc.mock.calls[0]![0]).toMatchObject({ agentId: "agent-notice", sourceKind: "tool_output", text: source });
    expect(button().props.accessibilityLabel).toBe("Show original");
    // Clicking the translate button must not toggle the notice row's expanded state.
    const row = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props["aria-expanded"] !== undefined);
    expect(row.props["aria-expanded"]).toBe(false);
    const slot = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "notice-translation-slot");
    const frames = measureHostTree(renderer!.root, { width: 375, textScale: 1.3 });
    const rowFrame = frames.get(row)!;
    const slotFrame = frames.get(slot)!;
    // The row bleeds 8 pt into the gutter on each side and paints no card surface.
    expect(rowFrame.left).toBe(-8);
    expect(rowFrame.left + rowFrame.width).toBe(383);
    expect(slotFrame.left + slotFrame.width).toBe(375);
    expect(renderer!.root.findAll((node) => StyleSheet.flatten(node.props.style)?.backgroundColor === tokens.v2.surfaceCode)).toHaveLength(0);
    // On touch the button stays up, so the row keeps room for it instead of
    // fading its end: the message and the time end before the button starts.
    expect(slot.findAll((node) => node.props.testID === "row-action-fade")).toHaveLength(0);
    const buttonFrame = frames.get(button())!;
    const rowTexts = row.findAll((node) => String(node.type) === "Text" && typeof node.props.children === "string");
    expect(rowTexts.length).toBeGreaterThanOrEqual(2);
    for (const text of rowTexts) {
      const frame = frames.get(text)!;
      expect(frame.left + frame.width).toBeLessThanOrEqual(buttonFrame.left);
    }

    await act(async () => button().props.onPress({ stopPropagation }));
    expect(JSON.stringify(renderer!.toJSON())).toContain(source);
    expect(button().props.accessibilityLabel).toBe("Translate");
    await act(async () => {
      publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "off");
    });
    expect(renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "notice-translate")).toHaveLength(0);
  });

  it("opens the block context menu on desktop web and translates a notice without hover reveal", async () => {
    const source = "snapcompact disabled: no installed font covers the whole transcript; trying the next preferred compaction method.";
    mocks.rpc.mockResolvedValue(doneState("已翻译警告"));
    vi.stubGlobal("window", { getSelection: () => null, innerWidth: 1280, innerHeight: 800 });
    try {
      const listeners = new Map<string, Set<(event?: unknown) => void>>();
      const hostNode = {
        setAttribute() {},
        removeAttribute() {},
        addEventListener(type: string, fn: (event?: unknown) => void) {
          let set = listeners.get(type);
          if (!set) listeners.set(type, set = new Set());
          set.add(fn);
        },
        removeEventListener(type: string, fn: (event?: unknown) => void) {
          listeners.get(type)?.delete(fn);
        },
      };
      await act(async () => {
        renderer = TestRenderer.create(React.createElement(LiveNoticeRenderer, noticeProps(source, "warning", "web") as never), {
          createNodeMock: (el) => (el.type === "View" ? hostNode : null),
        });
      });
      const slot = () => renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "notice-translation-slot");
      expect(renderer!.root.findAll((node) => String(node.type) === "View" && typeof node.props.onPointerEnter === "function")).toHaveLength(0);
      expect(slot().props.pointerEvents).toBe("none");
      expect(StyleSheet.flatten(slot().props.style).opacity).toBe(0);
      expect(slot().findAll((node) => node.props.testID === "row-action-fade")).toHaveLength(0);

      // Right-click opens the block context menu with Copy, Quote, and Translate.
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      act(() => {
        for (const fn of listeners.get("contextmenu") ?? []) {
          fn({ clientX: 120, clientY: 80, shiftKey: false, defaultPrevented: false, preventDefault, stopPropagation });
        }
      });
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(stopPropagation).toHaveBeenCalledOnce();
      expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "notice-block-menu-highlight")).toHaveLength(1);
      const menu = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "reply-block-menu");
      const menuTexts = collectTexts(menu);
      expect(menuTexts).toEqual(["Copy", "C", "Quote", "Q", "Translate", "T"]);

      // Trigger Translate from the context menu and verify state is shared with the inline button.
      const translateItem = menu.find((node) => String(node.type) === "Pressable" && collectTexts(node).includes("Translate"));
      await act(async () => translateItem.props.onPress());
      await vi.waitFor(() => expect(JSON.stringify(renderer!.toJSON())).toContain("已翻译警告"));
      expect(slot().props.pointerEvents).toBe("auto");
      expect(StyleSheet.flatten(slot().props.style).opacity).toBe(1);
      const restore = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "notice-translate");
      await act(async () => restore.props.onPress({ stopPropagation() {} }));
      expect(JSON.stringify(renderer!.toJSON())).toContain(source);
      expect(slot().props.pointerEvents).toBe("none");
      expect(StyleSheet.flatten(slot().props.style).opacity).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("task list translation", () => {
  const todoProps = (items: Array<{ text: string; completed?: boolean; status?: string }>, platform: "web" | "ios" | "android" = "web") => ({
    agentId: "agent-todo",
    item: { type: "plugin", kind: "omp-todo", version: 1, data: { items, phase: "complete" } },
    theme,
    layout: { compact: platform !== "web", platform },
    timestamp: new Date("2026-11-30T10:00:00.000Z"),
    composer: undefined,
  });

  it("keeps the live checklist's translation button aligned and its hover corners rounded", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    await act(async () => {
      renderer = TestRenderer.create(
        <BlockPlacementContext.Provider value={{ agentId: "agent-todo", at: 100, kind: "todo" }}>
          {React.createElement(LiveTodoRenderer, todoProps([{ text: "Check settings", status: "in_progress" }]) as never)}
        </BlockPlacementContext.Provider>,
      );
    });
    const header = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Tasks 0/1");
    const slot = () => renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const button = slot().find((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-translate");
    const frames = measureHostTree(renderer!.root, { width: 640 });
    const headerFrame = frames.get(header)!;
    const buttonFrame = frames.get(button)!;
    expect(headerFrame.left + headerFrame.width).toBe(640);
    expect(frames.get(slot())!.width).toBe(24);
    expect(buttonFrame.left + buttonFrame.width).toBe(640);
    expect(slot().props.pointerEvents).toBe("none");
    expect(StyleSheet.flatten(slot().props.style).opacity).toBe(0);
    const frame = renderer!.root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-action-frame");
    act(() => frame.props.onPointerEnter({ pointerType: "mouse" }));
    const radius = StyleSheet.flatten(header.props.style).borderRadius;
    expect(radius).toBeGreaterThan(0);
    const fade = slot().findByProps({ testID: "row-action-fade", pointerEvents: "none" });
    expect(StyleSheet.flatten(fade.props.style)).toMatchObject({
      borderTopRightRadius: radius,
      borderBottomRightRadius: radius,
    });
    expect(slot().props.pointerEvents).toBe("auto");
    const hoveredFrame = measureHostTree(renderer!.root, { width: 640 }).get(button)!;
    expect(hoveredFrame).toEqual(buttonFrame);
    act(() => frame.props.onPointerLeave());
    expect(slot().props.pointerEvents).toBe("none");
  });

  it("keeps the touch checklist's translation button beside the progress instead of over it", async () => {
    mocks.hover = false;
    updateEnhancerPreferences({ blockDetails: true });
    await act(async () => {
      renderer = TestRenderer.create(
        <BlockPlacementContext.Provider value={{ agentId: "agent-todo", at: 100, kind: "todo" }}>
          {React.createElement(LiveTodoRenderer, todoProps([
            { text: "Check settings", completed: true }, { text: "Ship the fix", completed: true },
          ], "ios") as never)}
        </BlockPlacementContext.Provider>,
      );
    });
    const root = renderer!.root;
    const slot = root.find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const button = slot.find((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-translate");
    const check = root.find((node) => String(node.type) === "Icon" && node.props.name === "CircleCheck");
    expect(root.findAll((node) => String(node.type) === "Text" && node.props.children === "All done")).toHaveLength(0);
    expect(slot.props.pointerEvents).toBe("auto");
    expect(slot.findAllByProps({ testID: "row-action-fade" })).toHaveLength(0);
    const frames = measureHostTree(root, { width: 390, textScale: 1.3 });
    const checkFrame = frames.get(check)!;
    const buttonFrame = frames.get(button)!;
    expect(checkFrame.width).toBeGreaterThan(0);
    expect(checkFrame.left + checkFrame.width).toBeLessThanOrEqual(buttonFrame.left);
    expect(buttonFrame.left + buttonFrame.width).toBeLessThanOrEqual(390);
  });

  it("translates every task in a live checklist, toggles back to original, and hides when translation is off", async () => {
    mocks.rpc.mockImplementation(async (input: { action: string; text?: string }) => {
      if (input.action === "start") {
        if (input.text === "Read gateway manuals") return doneState("阅读网关手册");
        if (input.text === "Verify LAN devices") return doneState("核对局域网设备");
      }
      return doneState("已翻译");
    });
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(LiveTodoRenderer, todoProps([
        { text: "Read gateway manuals", status: "in_progress" },
        { text: "Verify LAN devices", completed: false },
      ], "web") as never));
    });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-translate");
    expect(button().props.accessibilityLabel).toBe("Translate");

    const stopPropagation = vi.fn();
    await act(async () => button().props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      const texts = collectTexts(renderer!.root);
      expect(texts).toContain("1. 阅读网关手册");
      expect(texts).toContain("2. 核对局域网设备");
    });
    expect(button().props.accessibilityLabel).toBe("Show original");
    expect(mocks.rpc.mock.calls.map(([req]) => ({ agentId: req.agentId, sourceKind: req.sourceKind, text: req.text }))).toEqual([
      { agentId: "agent-todo", sourceKind: "tool_output", text: "Read gateway manuals" },
      { agentId: "agent-todo", sourceKind: "tool_output", text: "Verify LAN devices" },
    ]);

    await act(async () => button().props.onPress({ stopPropagation }));
    expect(collectTexts(renderer!.root)).toContain("1. Read gateway manuals");
    expect(collectTexts(renderer!.root)).toContain("2. Verify LAN devices");
    expect(button().props.accessibilityLabel).toBe("Translate");

    await act(async () => {
      publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: false }, "off");
    });
    expect(renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-translate")).toHaveLength(0);
  });

  it("supports inline translation in TaskListPreview and retries only failed items", async () => {
    const data = {
      id: "todo-preview",
      phaseName: "Checklist Progress",
      tasks: [
        { id: "1", title: "Step one", phase: "Checklist Progress", status: "completed" as const },
        { id: "2", title: "Step two", phase: "Checklist Progress", status: "pending" as const },
      ],
    };
    let failedOnce = false;
    mocks.rpc.mockImplementation(async (input: { action: string; text?: string }) => {
      if (input.text === "Step one") return doneState("步骤一");
      if (input.text === "Step two") {
        if (!failedOnce) { failedOnce = true; throw new Error("timeout"); }
        return doneState("步骤二");
      }
      return doneState("已翻译");
    });
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(TaskListPreview, {
        data,
        tokens: makeTokens("web"),
        translationAgentId: "agent-todo-preview",
      }));
    });
    const button = () => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-preview-translate");
    const stopPropagation = vi.fn();
    await act(async () => button().props.onPress({ stopPropagation }));
    await vi.waitFor(() => {
      const texts = collectTexts(renderer!.root);
      expect(texts).toContain("1. 步骤一");
      expect(texts).toContain("2. Step two");
      expect(texts.some((line) => line.includes("timeout"))).toBe(true);
    });
    expect(button().props.accessibilityLabel).toBe("Retry");

    await act(async () => button().props.onPress({ stopPropagation }));
    await vi.waitFor(() => {
      const texts = collectTexts(renderer!.root);
      expect(texts).toContain("1. 步骤一");
      expect(texts).toContain("2. 步骤二");
    });
    expect(button().props.accessibilityLabel).toBe("Show original");
    // Step one was already translated; Retry only resent Step two.
    expect(mocks.rpc.mock.calls.filter(([req]) => req.text === "Step one")).toHaveLength(1);
    expect(mocks.rpc.mock.calls.filter(([req]) => req.text === "Step two")).toHaveLength(2);
  });

  it("passes translationAgentId through expanded TaskActivityRow and binds web selection scope", async () => {
    const data = {
      id: "todo-activity",
      phaseName: "Checklist Progress",
      tasks: [{ id: "1", title: "Deploy service", phase: "Checklist Progress", status: "completed" as const }],
    };
    mocks.rpc.mockResolvedValue(doneState("部署服务"));
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(TaskActivityRow, {
        activities: [{ type: "completed", task: "Deploy service" }],
        data,
        tokens: makeTokens("web"),
        translationAgentId: "agent-todo-activity",
      }));
    });
    const header = renderer!.root.findByType(DisclosureHeader);
    await act(async () => header.props.onToggle());
    const button = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-translate");
    await act(async () => button.props.onPress({ stopPropagation: vi.fn() }));
    await vi.waitFor(() => expect(collectTexts(renderer!.root)).toContain("1. 部署服务"));

    // Without a conversation (settings preview), no translate button is rendered.
    act(() => renderer!.unmount());
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(TaskList, { data, tokens: makeTokens("web") }));
    });
    expect(renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "task-list-translate")).toHaveLength(0);
  });
});
