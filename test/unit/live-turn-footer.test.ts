import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { PaseoAgentTimelineHandle, PaseoProviderModelsResult } from "@getpaseo/client";
import "./helpers/quiet-renderer";
import { timelineEntry as entry, timelinePage as page, type TimelineEntry, type TimelinePage } from "./helpers/turn-timeline";

const runtime = vi.hoisted(() => ({
  agent: { status: "idle", cwd: "/workspace", provider: "codex", model: "sol", thinkingOptionId: "medium", workspaceId: "ws-1" },
  listeners: new Set<() => void>(),
  api: {} as unknown,
  copyText: vi.fn(async (_text: string) => {}),
  translate: vi.fn(() => new Promise<never>(() => {})),
  family: vi.fn(async ({ provider }: { provider: string }) => ({ codex: ["my-codex", "gemini", "grok"].includes(provider) })),
  turnUsage: vi.fn(async (_input: { agentId: string; since?: number }) => ({ turns: [] as unknown[], sessionModels: undefined as unknown })),
}));

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => "/home/test" }));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: (_id: string, selector: (agent: typeof runtime.agent) => unknown) => React.useSyncExternalStore(
    (listener) => { runtime.listeners.add(listener); return () => { runtime.listeners.delete(listener); }; },
    () => selector(runtime.agent),
  ),
  useWorkspace: () => null,
  usePaseo: () => runtime.api,
  useRpc: (rpc: unknown) => rpc === translateTimelineItemRpc ? runtime.translate
    : rpc === providerFamilyRpc ? runtime.family
    : rpc === turnUsageRpc ? runtime.turnUsage
    : () => Promise.resolve(null),
  useSettings: () => ({ data: undefined, status: "loading" }),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
    TextInput: rn.TextInput, ScrollView: rn.ScrollView, FlatList: rn.ScrollView,
    Modal: Object.assign((props: Record<string, unknown>) => React.createElement("HostSheet", props),
      { Content: (props: Record<string, unknown>) => React.createElement("HostSheetContent", props) }),
    copyText: runtime.copyText,
    useToast: () => ({ show() {}, error() {} }) };
});
vi.mock("../../client/components/hub-live", () => ({ TimelineTailHub: () => null }));
vi.mock("../../client/state/preference-sync-slot", () => ({ PreferenceSyncSlot: () => null }));
vi.mock("../../client/components/selection-actions", () => ({ useSelectionActions: () => {} }));
vi.mock("../../client/components/tool-callouts", () => ({ ToolCallout: () => null }));
vi.mock("../../client/components/markdown/markdown-view", async () => {
  const rn = await import("./helpers/rn-mock");
  return { MarkdownView: ({ text, codexDirectives, assistantReply, tone, streaming }: { text: string; codexDirectives?: boolean; assistantReply?: boolean; tone?: string; streaming?: boolean }) =>
    React.createElement(rn.Text, { testID: "reply-markdown", codexDirectives, assistantReply, tone, streaming }, text) };
});

import { LiveAssistantRenderer, LiveToolCallRenderer, type LiveAssistantPayload, type LiveToolCallPayload } from "../../client/live-renderers";
import { TurnWorkCard } from "../../client/components/turn-work-card";
import { AssistantFooter } from "../../client/components/turn-footer";
import { assistantRows } from "../../client/assistant-transform";
import { translateTimelineItemRpc } from "../../shared/timeline-translation";
import { providerFamilyRpc } from "../../shared/provider-family-rpc";
import { turnUsageRpc } from "../../shared/turn-usage-rpc";
import { DEFAULT_TIMELINE_TRANSLATION_SETTINGS, publishTranslationSettings, resetTranslationSettingsStoreForTests } from "../../client/translation/settings-store";
import { formatFooterStamp, formatFullStamp } from "../../client/ui/time";
import { resetTimelineTailsForTests } from "../../client/timeline-tail";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { StyleSheet } from "./helpers/rn-mock";
import { registerTimelineEntry } from "../../client/timeline-order";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const theme = { colors: { surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" } };
const catalog: PaseoProviderModelsResult = { provider: "codex", fetchedAt: "now", requestId: "r",
  models: [
    { provider: "codex", id: "sol", label: "GPT-6.1-Sol", thinkingOptions: [{ id: "medium", label: "Medium" }, { id: "high", label: "High" }] },
    { provider: "codex", id: "astra", label: "GPT-6.2-Astra", thinkingOptions: [{ id: "medium", label: "Medium" }, { id: "high", label: "High" }] },
  ] };

beforeEach(() => {
  vi.clearAllMocks(); runtime.agent.status = "idle"; runtime.agent.provider = "codex";
  runtime.agent.model = "sol"; runtime.agent.thinkingOptionId = "medium";
  runtime.turnUsage.mockResolvedValue({ turns: [], sessionModels: undefined });
  resetTimelineTailsForTests();
});
afterEach(() => {
  resetTranslationSettingsStoreForTests();
  expect(runtime.listeners.size).toBe(0);
});

describe.each(["web", "ios"] as const)("completed-turn toolbar on %s", (platform) => {
  it.each(["codex", "claude", "my-codex", "my-claude", "gemini", "grok"].flatMap((provider) => [false, true].map((split) => ({ provider, split }))))("enables Codex directives only for $provider replies, split=$split", async ({ provider, split }) => {
    runtime.agent.provider = provider;
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) }, providers: { listModels: async () => catalog } };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "provider-check", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(2000), item: { type: "plugin", kind: "omp-assistant", version: 1,
        data: { text: '::browser-complete{title="Done"}', phase: "complete", ...(split ? { blockIndex: 0 } : {}) } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      expect(renderer.root.findByProps({ testID: "reply-markdown" }).props).toMatchObject({
        codexDirectives: ["codex", "my-codex", "gemini", "grok"].includes(provider),
        assistantReply: true,
      });
    } finally { await act(async () => renderer.unmount()); }
  });
  // b3128cb2 dropped `streaming` from the reply's MarkdownView. The view then
  // took every streaming reply as settled: an open fence counted as closed, so
  // each chunk asked the daemon to highlight it again and swapped the block
  // between local and daemon colours (Web CLS 0.03 -> 0.70 on the
  // codeblock-streaming replay), and iOS drew streaming prose as native views
  // again, the cost 50143ce1 had removed.
  it.each([["streaming", true], ["complete", false]] as const)("tells the reply's Markdown whether it is still streaming (%s)", async (phase, streaming) => {
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) }, providers: { listModels: async () => catalog } };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "streaming-prop", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(2000), item: { type: "plugin", kind: "omp-assistant", version: 1,
        data: { text: "Here:\n\n```ts\nconst a = 1;", phase } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      expect(renderer.root.findByProps({ testID: "reply-markdown" }).props.streaming).toBe(streaming);
    } finally { await act(async () => renderer.unmount()); }
  });
  it.each(["codex", "antigravity"])("keeps the original Codex details and end time when the current provider is %s", async (provider) => {
    runtime.agent.provider = provider;
    const startedAt = new Date(2026, 9, 16, 9, 1, 0).getTime();
    const replyAt = startedAt + 10000;
    const endedAt = startedAt + 82000;
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([
      entry({ type: "user_message", text: "prompt" }, 1, startedAt, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, replyAt, "one"),
      entry({ type: "reasoning", text: "later activity" }, 3, endedAt, "one"),
    ]));
    runtime.turnUsage.mockResolvedValue({
      turns: [{ turnId: "one", startedAt, endedAt, model: "sol", thinkingOptionId: "medium" }],
      sessionModels: undefined,
    });
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: async (name: string) => name === "codex" ? catalog : { ...catalog, provider: name, models: [] } } };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "end-time", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(replyAt), item: { type: "plugin", kind: "omp-assistant", version: 1,
        data: { text: "answer", phase: "complete" } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      const footer = renderer.root.findByType(AssistantFooter);
      expect(footer.props.at.getTime()).toBe(endedAt);
      expect(footer.props.startedAt).toBe(startedAt);
      expect(footer.props.durationMs).toBe(82000);
      // Paseo displays the end time, so the plugin shows the start time.
      const clock = footer.findByProps({ accessibilityLabel: `Start time ${formatFullStamp(new Date(startedAt))}` });
      expect(clock.findAllByType("Text" as never).map((node) => node.props.children))
        .toEqual([formatFooterStamp(new Date(startedAt))]);
      expect(footer.props.modelName).toBe("GPT-6.1-Sol");
      // A tap on the model opens the turn's details; their model row copies the configured name.
      act(() => { footer.findAll((node) => node.type === ("Pressable" as never) && node.props.accessibilityLabel === "Turn details")[0]!.props.onPress({}); });
      await act(async () => footer.findAll((node) => node.type === ("Pressable" as never) && node.props.accessibilityLabel === "Copy model name")[0]!.props.onPress());
      expect(runtime.copyText).toHaveBeenCalledExactlyOnceWith("sol");
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(refetch).toHaveBeenCalledWith({ direction: "tail", projection: "projected", limit: 50 });
    } finally { act(() => renderer.unmount()); }
  });

  it("draws no footer while the reply footer setting is off and draws it again when turned back on", async () => {
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, 2000, "one"),
    ]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) }, providers: { listModels: async () => catalog } };
    updateEnhancerPreferences({ showReplyFooter: false });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "footer-toggle", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(2000), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text: "answer", phase: "complete" } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      expect(renderer.root.findByProps({ testID: "reply-markdown" }).props.children).toBe("answer");
      expect(renderer.root.findAllByType(AssistantFooter)).toHaveLength(0);
      const listeners = runtime.listeners.size;
      await act(async () => updateEnhancerPreferences({ showReplyFooter: true }));
      expect(renderer.root.findAllByType(AssistantFooter)).toHaveLength(1);
      expect(runtime.listeners.size).toBe(listeners);
      await act(async () => updateEnhancerPreferences({ showReplyFooter: false }));
      expect(renderer.root.findAllByType(AssistantFooter)).toHaveLength(0);
    } finally { act(() => renderer.unmount()); resetEnhancerPreferences(); }
  });

  it("hands Copy and the time to the host and sits last above its footer", async () => {
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, 61000, "one"),
    ]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: async () => catalog } };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "host-footer", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(61000), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text: "answer", phase: "complete" } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      const footer = renderer.root.findByType(AssistantFooter);
      // The newest reply: the host's footer hangs under the list, 20pt below.
      expect(footer.props.hostFooter).toEqual({ spaceAbove: 20 });
      expect(footer.findAllByProps({ accessibilityLabel: "Copy reply" })).toHaveLength(0);
      // Leading the row, Translate's glyph moves 5pt left to sit over the host's Copy glyph.
      const translate = footer.findAll((node) => node.props.testID === "footer-translate")[0]!;
      let offset = 0;
      for (let node: TestRenderer.ReactTestInstance | null = translate; node && node !== footer; node = node.parent) {
        if (node.type === ("View" as never)) offset += Number(StyleSheet.flatten(node.props.style)?.marginLeft ?? 0);
      }
      expect(offset).toBe(-5);
      // Drawn last in the item, so taking back the host's room pulls up only the host row.
      const root = renderer.root.findAll((node) => node.type === ("View" as never) && node.findAllByType(AssistantFooter).length > 0)[0]!;
      const last = root.children.filter((child) => typeof child !== "string").at(-1) as TestRenderer.ReactTestInstance;
      expect(last.findAllByType(AssistantFooter).length > 0 || last.type === AssistantFooter).toBe(true);
    } finally { act(() => renderer.unmount()); }
  });

  it.each([
    { case: "a later prompt drawn by anyone", after: [entry({ type: "user_message", text: "next" }, 3, 90000, "two")], below: true },
    { case: "a sub-agent call of its turn, which keeps its row", after: [entry({ type: "tool_call", callId: "c-kept", name: "Agent", status: "completed",
      error: null, detail: { type: "sub_agent", description: "work", log: "" } } as TimelineEntry["item"], 3, 62000, "one")], below: false },
    { case: "a failed call the work card folds, which the host never lays out", after: [entry({ type: "tool_call", callId: "c-failed", name: "shell", status: "failed",
      error: "boom", detail: { type: "shell", command: "false", exitCode: 1 } } as TimelineEntry["item"], 3, 62000, "one")], below: true },
    { case: "a call the work card folds, which the host never lays out", after: [entry({ type: "tool_call", callId: "c-folded", name: "shell", status: "completed",
      error: null, detail: { type: "shell", command: "true", exitCode: 0 } } as TimelineEntry["item"], 3, 62000, "one")], below: true },
    { case: "reasoning the standard level hides", after: [entry({ type: "reasoning", text: "after the reply" }, 3, 62000, "one")], below: true },
  ])("pulls the host footer up only when the reply ends its turn: $case", async ({ after, below }) => {
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, 61000, "one"),
      ...after,
    ]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: async () => catalog } };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: `turn-end-${below}`, theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(61000), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text: "answer", phase: "complete" } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      const footer = renderer.root.findByType(AssistantFooter);
      expect(footer.props.hostFooter).toEqual({ spaceAbove: below ? 20 : 0 });
      // Either way the host row carries Copy.
      expect(footer.findAllByProps({ accessibilityLabel: "Copy reply" })).toHaveLength(0);
      const toolbar = footer.findAll((node) => node.props.testID === "footer-toolbar")[0]!;
      expect(StyleSheet.flatten(toolbar.props.style).marginBottom).toBe(below ? -16 : 16);
    } finally { act(() => renderer.unmount()); }
  });

  it.each(["running", "idle"] as const)("spaces the work card below reply prose while %s", async (status) => {
    runtime.agent.status = status;
    const text = "The checks passed.\nThe next command will verify the layout.";
    const entries = [
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "one"),
      entry({ type: "tool_call", callId: "cmd", name: "shell", status: "completed", error: null,
        detail: { type: "shell", command: "true", exitCode: 0 } } as TimelineEntry["item"], 2, 2000, "one"),
      entry({ type: "assistant_message", text }, 3, 3000, "one"),
    ];
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch: async () => page(entries), subscribe: () => release } }) },
      providers: { listModels: async () => catalog } };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "work-gap-" + status, theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(3000), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text, phase: "complete" } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      const card = renderer.root.findByType((TurnWorkCard as unknown as { type: React.ComponentType }).type);
      const root = card.findAll((node) => String(node.type) === "View")[0]!;
      expect(StyleSheet.flatten(root.props.style)).toMatchObject({
        marginTop: platform === "ios" ? 16 : 6, marginBottom: status === "running" ? 14 : 0,
      });
    } finally { act(() => renderer.unmount()); }
  });

  it("pulls the host footer up only by what the reply has not taken back for a row below", async () => {
    // The next turn opens with a call (a background job's run): the host's footer sits between it and the reply.
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, 61000, "one"),
      entry({ type: "tool_call", callId: "c-next", name: "shell", status: "failed", error: "boom",
        detail: { type: "shell", command: "false", exitCode: 1 } } as TimelineEntry["item"], 3, 90000, "two"),
    ]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: async () => catalog } };
    const forget = registerTimelineEntry("taken-back", 90000, "tool");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(React.createElement(LiveAssistantRenderer, {
      agentId: "taken-back", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(61000), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text: "answer", phase: "complete" } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>)); });
    try {
      const footer = renderer.root.findByType(AssistantFooter);
      // The reply takes 12 back for the row next; the footer takes the other 8, less the 4 between the rows.
      expect(footer.props.hostFooter).toEqual({ spaceAbove: 8 });
      const toolbar = footer.findAll((node) => node.props.testID === "footer-toolbar")[0]!;
      expect(StyleSheet.flatten(toolbar.props.style).marginBottom).toBe(-4);
    } finally { act(() => renderer.unmount()); forget(); }
  });

  it("shows the footer and senderless agent_message stores reading sequential tails", async () => {
    const callId = "paseo-agent-message:visible";
    const entries = [
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, 2000, "one"),
      entry({ type: "tool_call", callId, name: "agent_message", status: "completed", error: null,
        detail: { type: "plain_text", text: "from another agent" },
        agentMessage: { event: "message", sender: { id: "source", title: "Source agent" }, text: "from another agent" },
      } as TimelineEntry["item"], 3, 3000, "one"),
    ];
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page(entries));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    let onEvent!: Parameters<PaseoAgentTimelineHandle["subscribe"]>[0];
    const subscribe = vi.fn<PaseoAgentTimelineHandle["subscribe"]>((handler) => { onEvent = handler; return release; });
    const timeline = { refetch, subscribe };
    runtime.api = { agents: { ref: () => ({ timeline }) }, providers: { listModels: async () => catalog } };
    const reply = React.createElement(LiveAssistantRenderer, {
        agentId: "a", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
        timestamp: new Date(2000), item: { type: "plugin", kind: "omp-assistant", version: 1,
          data: { text: "answer", phase: "complete" } },
      } satisfies PluginTimelineItemProps<LiveAssistantPayload>);
    const senderless = React.createElement(LiveToolCallRenderer, {
      agentId: "a", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(3000), item: { type: "plugin", kind: "omp-tool-call", version: 1,
        data: { name: "agent_message", callId, status: "completed", phase: "complete",
          detail: { type: "plain_text", text: "from another agent" } } },
    } satisfies PluginTimelineItemProps<LiveToolCallPayload>);
    let renderer!: ReturnType<typeof TestRenderer.create>;
    let mounted = false;
    await act(async () => { renderer = TestRenderer.create(reply); await new Promise((resolve) => setTimeout(resolve, 0)); });
    mounted = true;
    try {
      // The live reply mounts its footer, whose store completes the first tail before the row mounts.
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(refetch).toHaveBeenCalledWith({ direction: "tail", projection: "projected", limit: 50 });
      expect(renderer.root.findByType(AssistantFooter).props).toMatchObject({
        // The incoming message starts its own visual turn, despite sharing the runtime ID.
        text: "answer", startedAt: 1000, durationMs: 1000,
      });
      expect(subscribe).toHaveBeenCalledTimes(1);
      await act(async () => { renderer.update(React.createElement(React.Fragment, null, reply, senderless));
        await new Promise((resolve) => setTimeout(resolve, 0)); });
      // The senderless agent_message row mounts after the first response and reuses its cached tail.
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(refetch.mock.calls.map(([options]) => options)).toEqual([
        { direction: "tail", projection: "projected", limit: 50 },
      ]);
      expect(onEvent).toBeTypeOf("function");
      await act(async () => {
        onEvent({ agentId: "a", timestamp: new Date(4000).toISOString(),
          event: { type: "turn_completed", provider: "codex", turnId: "one" } });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(refetch).toHaveBeenCalledTimes(2);
      expect(refetch.mock.calls.map(([options]) => options?.direction)).toEqual(["tail", "tail"]);
      await act(async () => renderer.unmount());
      mounted = false;
      expect(release).toHaveBeenCalledTimes(1);
      await act(async () => {
        renderer = TestRenderer.create(reply);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      mounted = true;
      expect(refetch).toHaveBeenCalledTimes(3);
    } finally {
      if (mounted) act(() => renderer.unmount());
    }
  });

  it("translates the full reply from one footer after a long reply splits into rows", async () => {
    publishTranslationSettings({ ...DEFAULT_TIMELINE_TRANSLATION_SETTINGS, enabled: true, mode: "openai", endpoint: "https://api.example.test/v1", endpointModel: "sol" }, "footer");
    const text = Array.from({ length: 60 }, (_, index) => `## Part ${index}\n\n${"Paragraph. ".repeat(40)}\n\n`).join("");
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([
      entry({ type: "user_message", text: "prompt" }, 1, 1000, "long"),
      entry({ type: "assistant_message", text }, 2, 2000, "long"),
    ]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: async () => catalog } };
    const render = (phase: string) => React.createElement(React.Fragment, null,
      ...assistantRows(text, phase).map((item, index) => React.createElement(LiveAssistantRenderer, {
        key: index, agentId: "long", theme, host: { id: "local", label: "Local" },
        layout: { platform, compact: platform !== "web" }, timestamp: new Date(2000), item,
      })));
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(render("streaming")); });
    try {
      await act(async () => renderer.update(render("complete")));
      const footers = renderer.root.findAllByType(AssistantFooter);
      expect(footers).toHaveLength(1);
      expect(footers[0]!.props).toMatchObject({ text, durationMs: 1000 });
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(footers[0]!.findAllByProps({ accessibilityLabel: "Copy reply" })).toHaveLength(0);
      const translate = renderer.root.findAll((node) => String(node.type) === "Pressable" && node.props.testID === "footer-translate");
      expect(translate).toHaveLength(1);
      // Like every other footer item, Translate names itself on hover.
      const texts = () => renderer.root.findAll((node) => String(node.type) === "Text").map((node) => [node.props.children].flat().join(""));
      // It names what it translates: the whole reply.
      expect(texts()).not.toContain("Translate reply");
      vi.useFakeTimers();
      try {
        act(() => translate[0]!.props.onHoverIn());
        act(() => { vi.advanceTimersByTime(400); });
        expect(texts()).toContain("Translate reply");
        act(() => translate[0]!.props.onHoverOut());
      } finally { vi.useRealTimers(); }
      expect(texts()).not.toContain("Translate reply");
      expect(runtime.translate).not.toHaveBeenCalled();
      await act(async () => translate[0]!.props.onPress({ stopPropagation() {} }));
      expect(runtime.translate).toHaveBeenCalledOnce();
      expect(runtime.translate.mock.calls[0]).toMatchObject([{ agentId: "long", sourceKind: "assistant_message", text }]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it.each([true, false])("forwards final usage without fetching per chunk (completion carries usage=%s)", async (completionUsage) => {
    runtime.agent.status = "running";
    const entries = [entry({ type: "user_message", text: "first" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "answer" }, 2, 2000, "one")];
    const usage = { inputTokens: 12000, cachedInputTokens: 0, outputTokens: 345 };
    const snapshot = { status: "idle", activeTurn: null, lastUserMessageAt: new Date(1000).toISOString(),
      lastUsage: usage } as NonNullable<TimelinePage["agent"]>;
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page(entries, { agent: snapshot }));
    let onEvent!: Parameters<PaseoAgentTimelineHandle["subscribe"]>[0];
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    const subscribe = vi.fn<PaseoAgentTimelineHandle["subscribe"]>((handler) => { onEvent = handler; return release; });
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) }, providers: { listModels: async () => catalog } };
    const row = (text: string, phase: string, at = 2000) => React.createElement(LiveAssistantRenderer, {
      agentId: "a", theme, host: { id: "local", label: "Local" }, layout: { platform, compact: platform !== "web" },
      timestamp: new Date(at), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text, phase } },
    } satisfies PluginTimelineItemProps<LiveAssistantPayload>);
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(row("a", "streaming")); });
    try {
      await act(async () => { renderer.update(row("ans", "streaming", 2500)); });
      await act(async () => { renderer.update(row("answ", "streaming", 2500)); });
      expect(renderer.root.findAllByType(AssistantFooter)).toHaveLength(0);
      // One read for the standard level's running work card (the turn's steps so
      // far); the chunks after it read nothing.
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(subscribe).toHaveBeenCalledTimes(1);
      await act(async () => {
        onEvent({ agentId: "a", timestamp: new Date(2000).toISOString(),
          event: { type: "turn_completed", provider: "codex", turnId: "one", ...(completionUsage ? { usage } : {}) } });
        runtime.agent.status = "idle";
        for (const listener of runtime.listeners) listener();
        renderer.update(row("answer", "complete"));
      });
      expect(renderer.root.findByType(AssistantFooter).props.usage).toEqual(usage);
      // The turn's end and the agent going idle each read the ended turn once.
      expect(refetch).toHaveBeenCalledTimes(3);
    } finally { act(() => renderer.unmount()); }
  });

  it("keeps historical toolbars during the next turn and adds only its final reply on completion", async () => {
    let entries = [entry({ type: "user_message", text: "one" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "intermediate" }, 2, 2000, "one"),
      entry({ type: "assistant_message", text: "first final" }, 3, 3000, "one"),
      entry({ type: "user_message", text: "two" }, 4, 4000, "two"),
      entry({ type: "assistant_message", text: "second final" }, 5, 5000, "two")];
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page(entries));
    runtime.turnUsage.mockResolvedValue({
      turns: [
        { turnId: "one", startedAt: 1000, endedAt: 3000, model: "sol", thinkingOptionId: "medium" },
        { turnId: "two", startedAt: 4000, endedAt: 5000, model: "sol", thinkingOptionId: "medium" },
      ],
      sessionModels: undefined,
    });
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    const subscribe = vi.fn<PaseoAgentTimelineHandle["subscribe"]>(() => release);
    const listModels = vi.fn(async () => catalog);
    runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) }, providers: { listModels } };
    const row = (text: string, at: number, phase = "complete") => React.createElement(LiveAssistantRenderer, {
      agentId: "a", theme, host: { id: "local", label: "Local" },
      layout: { platform, compact: platform !== "web" }, timestamp: new Date(at),
      item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text, phase } }, key: at,
    } satisfies PluginTimelineItemProps<LiveAssistantPayload> & { key: number });
    const render = (current?: React.ReactElement) => React.createElement(React.Fragment, null,
      row("intermediate", 2000), row("first final", 3000), row("second final", 5000), current);
    const status = (next: string) => { runtime.agent.status = next; for (const listener of runtime.listeners) listener(); };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(render()); });
    const footers = () => renderer.root.findAllByType(AssistantFooter);
    try {
      expect(footers().map((footer) => footer.props.text)).toEqual(["first final", "second final"]);
      expect(footers().map((footer) => footer.props.durationMs)).toEqual([2000, 1000]);
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(subscribe).toHaveBeenCalledTimes(1);
      expect(listModels).toHaveBeenCalledTimes(1);

      entries = [...entries, entry({ type: "user_message", text: "three" }, 6, 6000, "three"),
        entry({ type: "assistant_message", text: "working" }, 7, 7000, "three")];
      await act(async () => { status("running"); renderer.update(render(row("working", 7000, "streaming"))); });
      expect(footers().map((footer) => footer.props.text)).toEqual(["first final", "second final"]);
      await act(async () => { renderer.update(render(row("working", 7000))); });
      expect(footers()).toHaveLength(2);
      expect(refetch).toHaveBeenCalledTimes(2);

      entries = [...entries.slice(0, -1), entry({ type: "assistant_message", text: "third final" }, 7, 7000, "three")];
      await act(async () => { status("idle"); renderer.update(render(row("third final", 7000))); });
      expect(footers().map((footer) => footer.props.text)).toEqual(["first final", "second final", "third final"]);
      expect(refetch).toHaveBeenCalledTimes(3);
      expect(footers()[0]!.findAllByProps({ accessibilityLabel: "Copy reply" })).toHaveLength(0);
    } finally {
      await act(async () => renderer.unmount());
    }
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("keeps each completed turn's own model and thinking level when the composer model changes", async () => {
    const entries = [
      entry({ type: "user_message", text: "first prompt" }, 1, 1000, "one"),
      entry({ type: "assistant_message", text: "first answer" }, 2, 2000, "one"),
      entry({ type: "user_message", text: "second prompt" }, 3, 3000, "two"),
      entry({ type: "assistant_message", text: "second answer" }, 4, 4000, "two"),
    ];
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page(entries));
    runtime.turnUsage.mockResolvedValue({
      turns: [
        { turnId: "one", startedAt: 1000, endedAt: 2000, model: "sol", thinkingOptionId: "medium" },
        { turnId: "two", startedAt: 3000, endedAt: 4000, model: "astra", thinkingOptionId: "high" },
      ],
      sessionModels: undefined,
    });
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = {
      agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: async () => catalog },
    };
    const row = (text: string, at: number) => React.createElement(LiveAssistantRenderer, {
      agentId: "composer-switch", theme, host: { id: "local", label: "Local" },
      layout: { platform, compact: platform !== "web" }, timestamp: new Date(at),
      item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text, phase: "complete" } }, key: at,
    } satisfies PluginTimelineItemProps<LiveAssistantPayload> & { key: number });
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null, row("first answer", 2000), row("second answer", 4000)));
    });
    const readFooters = () => renderer.root.findAllByType(AssistantFooter).map((node) => ({
      text: node.props.text,
      modelId: node.props.modelId,
      modelName: node.props.modelName,
      thinkingLabel: node.props.thinkingLabel,
    }));
    try {
      expect(readFooters()).toEqual([
        { text: "first answer", modelId: "sol", modelName: "GPT-6.1-Sol", thinkingLabel: "Medium" },
        { text: "second answer", modelId: "astra", modelName: "GPT-6.2-Astra", thinkingLabel: "High" },
      ]);
      // Switching the composer model and thinking level must not change any completed turn's footer.
      await act(async () => {
        runtime.agent.model = "astra";
        runtime.agent.thinkingOptionId = "high";
        for (const listener of runtime.listeners) listener();
      });
      expect(readFooters()).toEqual([
        { text: "first answer", modelId: "sol", modelName: "GPT-6.1-Sol", thinkingLabel: "Medium" },
        { text: "second answer", modelId: "astra", modelName: "GPT-6.2-Astra", thinkingLabel: "High" },
      ]);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it("renders system and provider error replies in the warning tone", async () => {
    const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async () => page([]));
    const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: async () => {} });
    runtime.api = {
      agents: { ref: () => ({ timeline: { refetch, subscribe: () => release } }) },
      providers: { listModels: vi.fn(async () => catalog) },
    };
    const row = (text: string, at: number) => React.createElement(LiveAssistantRenderer, {
      agentId: "a", theme, host: { id: "local", label: "Local" },
      layout: { platform, compact: platform !== "web" }, timestamp: new Date(at),
      item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text, phase: "complete" } }, key: at,
    } satisfies PluginTimelineItemProps<LiveAssistantPayload> & { key: number });
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        row("[System Error] API Error: Request blocked before it reached Anthropic's API (HTTP 403) · supported regions: https://anthropic.com/supported-countries", 1000),
        row("API Error: 529 Overloaded", 2000),
        row("Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h.", 2500),
        row("\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h40m29s.\n", 2600),
        row("\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h40m17s.\n", 2700),
        row("\n⚠ 5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 4h24m2s.\n", 2750),
        row("\n⚠ 5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 4h21m32s.\n", 2770),
        row("⚠ Review the changes before merging.", 2800),
        row("Normal reply mentioning [System Error] in the middle.", 3000),
      ));
    });
    try {
      const nodes = renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === "reply-markdown");
      expect(nodes.map((node) => node.props.tone)).toEqual([
        "warning", "warning", "warning", "warning", "warning", "warning", "warning", "default", "default",
      ]);
    } finally {
      act(() => renderer.unmount());
    }
  });
});
