import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { PaseoAgentTimelineEvent, PaseoAgentTimelineHandle, PaseoProviderModelsResult } from "@getpaseo/client";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import "./helpers/quiet-renderer";
import { Dimensions } from "./helpers/rn-mock";
import { timelineEntry as entry, timelinePage as page, type TimelineEntry, type TimelinePage } from "./helpers/turn-timeline";

const runtime = vi.hoisted(() => ({
  agent: { status: "running", cwd: "/workspace", provider: "codex", model: "sol", thinkingOptionId: "medium" },
  listeners: new Set<() => void>(),
  api: {} as unknown,
  // The turn usage RPC the store awaits for each read's turn records.
  rpc: (() => Promise.resolve(null)) as (...args: unknown[]) => Promise<unknown>,
}));

vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => "/home/test" }));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: (_id: string, selector: (agent: typeof runtime.agent) => unknown) => React.useSyncExternalStore(
    (listener) => { runtime.listeners.add(listener); return () => { runtime.listeners.delete(listener); }; },
    () => selector(runtime.agent),
  ),
  usePaseo: () => runtime.api,
  useRpc: () => (...args: unknown[]) => runtime.rpc(...args),
  useWorkspace: () => null,
  useSettings: () => ({ data: undefined, status: "loading" }),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
    TextInput: rn.TextInput, ScrollView: rn.ScrollView, FlatList: rn.ScrollView, Modal: rn.View,
    copyText: async () => {}, useToast: () => ({ show() {}, error() {} }) };
});
vi.mock("../../client/components/hub-live", () => ({ TimelineTailHub: () => null }));
vi.mock("../../client/state/preference-sync-slot", () => ({ PreferenceSyncSlot: () => null }));
vi.mock("../../client/components/selection-actions", () => ({ useSelectionActions: () => {}, selectionSurface: {} }));
vi.mock("../../client/components/tool-callouts", () => ({ ToolCallout: () => null, FileEditsPreview: () => null }));
vi.mock("../../client/components/markdown/markdown-view", async () => {
  const rn = await import("./helpers/rn-mock");
  return { TimelineProseContext: React.createContext(false), MarkdownView: ({ text }: { text: string }) => React.createElement(rn.Text, { testID: "reply-markdown" }, text) };
});

import { LiveAssistantRenderer, LiveUserMessageRenderer, type LiveAssistantPayload, type LiveUserMessagePayload } from "../../client/live-renderers";
import { TurnWorkCard } from "../../client/components/turn-work-card";
import { ChatFooterWork, FOOTER_SHOW_DELAY_MS } from "../../client/chat-footer-work";
import { useHoldRunningCard, useRunningCardHeld } from "../../client/state/running-card-holders";
import { resetTimelineTailsForTests } from "../../client/timeline-tail";
import { getAgentTimelinePageReader } from "../../client/state/agent-timeline-page-reader";
import { updateEnhancerPreferences } from "../../client/preferences";
import { detailsApi, MARKER_LINGER_MS, readDetails } from "../../client/details/details-store";
import { DisclosureHeader } from "../../client/ui/disclosure-header";
import { getBlock } from "../../client/details/block-registry";
import { DetailsHostSlot } from "../../client/details/shell/details-host-slot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const theme = { colors: { surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" } };
const catalog: PaseoProviderModelsResult = { provider: "codex", fetchedAt: "now", requestId: "r",
  models: [{ provider: "codex", id: "sol", label: "GPT-6.1-Sol", thinkingOptions: [{ id: "medium", label: "Medium" }] }] };

const edit = (callId: string, path: string, status: ToolCallTimelineItem["status"] = "completed") =>
  ({ type: "tool_call", name: "Edit", callId, status, error: null,
    detail: { type: "edit", filePath: path, unifiedDiff: "@@\n-a\n+b\n+c" } }) as ToolCallTimelineItem;
const shell = (callId: string, status: ToolCallTimelineItem["status"], exitCode?: number) =>
  ({ type: "tool_call", name: "Bash", callId, status, error: null,
    detail: { type: "shell", command: "npm test", output: "", ...(exitCode === undefined ? {} : { exitCode }) } }) as ToolCallTimelineItem;
const prompt = (seq: number, turnId: string) => entry({ type: "user_message", text: `prompt ${seq}`, messageId: `m${seq}` }, seq, seq * 1000, turnId);
const reply = (seq: number, text: string, turnId: string) => entry({ type: "assistant_message", text }, seq, seq * 1000, turnId);
const call = (item: TimelineEntry["item"], seq: number, turnId: string) => entry(item, seq, seq * 1000, turnId);
const flush = async () => { for (let index = 0; index < 5; index++) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); };

let agentSeq = 0;
function setup(initial: TimelineEntry[]) {
  const agentId = `footer-work-${++agentSeq}`;
  let entries = initial;
  let handler: Parameters<PaseoAgentTimelineHandle["subscribe"]>[0] | null = null;
  const release = Object.assign(vi.fn(), { ready: Promise.resolve(), subscriptionId: "s", release: vi.fn(async () => {}) });
  let gate: Promise<void> | null = null;
  let stale = false;
  // The newest row the daemon recorded, when the read's rows end before it.
  let endSeq: number | null = null;
  // The agent snapshot a read carries, when the test names the running turn.
  let agent: TimelinePage["agent"] = null;
  // Rows before the tail page, read with a `before` request that can be held.
  let older: TimelineEntry[] = [];
  let olderGate: Promise<void> | null = null;
  // Reads held one by one, in the order they go out.
  const queued: Array<{ gate: Promise<void>; answerAsSent: boolean }> = [];
  const refetch = vi.fn<PaseoAgentTimelineHandle["refetch"]>(async (options) => {
    if (options?.direction === "before") {
      if (olderGate) await olderGate;
      return page(older, { agent });
    }
    // A stale read answers with the timeline as it was when the read went out.
    const sent = entries;
    const own = queued.shift();
    const answerAsSent = own ? own.answerAsSent : stale;
    if (own) await own.gate;
    else if (gate) await gate;
    return page(answerAsSent ? sent : entries, { agent, hasOlder: older.length > 0,
      ...(endSeq === null ? {} : { endCursor: { epoch: "e", seq: endSeq } }) });
  });
  const subscribe = vi.fn<PaseoAgentTimelineHandle["subscribe"]>((next) => { handler = next; return release; });
  runtime.api = { agents: { ref: () => ({ timeline: { refetch, subscribe } }) }, providers: { listModels: async () => catalog } };
  // `seq`: the timeline row the daemon recorded the event as.
  const emit = (event: PaseoAgentTimelineEvent["event"], seq?: number) =>
    handler?.({ agentId, event, ...(seq === undefined ? {} : { seq, epoch: "e" }) } as PaseoAgentTimelineEvent);
  return {
    agentId,
    /** Whether the timeline subscription has been let go. */
    released: () => release.mock.calls.length + release.release.mock.calls.length > 0,
    /** Reads of the timeline so far. */
    reads: () => refetch.mock.calls.length,
    setEntries(next: TimelineEntry[]) { entries = next; },
    /** The daemon's newest row, past the last row a read draws. */
    setEndSeq(seq: number | null) { endSeq = seq; },
    /** Rows before the tail page; `before` reads wait until the returned function runs. */
    holdOlder(rows: TimelineEntry[]) {
      let open!: () => void;
      older = rows;
      olderGate = new Promise((resolve) => { open = resolve; });
      return () => { olderGate = null; open(); };
    },
    /** Reads say the agent runs this turn. */
    setActiveTurn(turnId: string) { agent = { status: "running", activeTurn: { turnId } } as unknown as TimelinePage["agent"]; },
    /** The next read fails. */
    failNextRead() { refetch.mockRejectedValueOnce(new Error("read failed")); },
    /** The next read not yet held waits until the returned function runs. */
    holdRead(answerAsSent = false) {
      let open!: () => void;
      queued.push({ gate: new Promise((resolve) => { open = resolve; }), answerAsSent });
      return () => open();
    },
    /** Reads wait until the returned function runs. */
    holdReads(answerAsSent = false) {
      let open!: () => void;
      stale = answerAsSent;
      gate = new Promise((resolve) => { open = resolve; });
      return () => { gate = null; stale = false; open(); };
    },
    live: (item: ToolCallTimelineItem, turnId: string, seq?: number) =>
      emit({ type: "timeline", provider: "codex", item, turnId } as PaseoAgentTimelineEvent["event"], seq),
    emit,
  };
}

function replyRow(agentId: string, seq: number, text: string, phase: "streaming" | "complete") {
  return React.createElement(LiveAssistantRenderer, {
    agentId, theme, host: { id: "local", label: "Local" }, layout: { platform: "web", compact: false },
    timestamp: new Date(seq * 1000), item: { type: "plugin", kind: "omp-assistant", version: 1, data: { text, phase } },
  } satisfies PluginTimelineItemProps<LiveAssistantPayload>);
}

function promptRow(agentId: string, seq: number) {
  return React.createElement(LiveUserMessageRenderer, {
    agentId, theme, host: { id: "local", label: "Local" }, layout: { platform: "web", compact: false },
    timestamp: new Date(seq * 1000), item: { type: "plugin", kind: "omp-user-message", version: 1,
      data: { text: `prompt ${seq}`, messageId: `m${seq}` } },
  } satisfies PluginTimelineItemProps<LiveUserMessagePayload>);
}

function footer(agentId: string) {
  // Keyed: the host keeps the footer mounted as rows arrive above it.
  return React.createElement(ChatFooterWork, { key: "footer", agentId, theme, host: { id: "local", label: "Local" }, layout: { platform: "web", compact: false } });
}

/** The timeline rows, then the host's chat footer slot under them. */
const chat = (agentId: string, ...rows: React.ReactElement[]) => React.createElement(React.Fragment, null, ...rows, footer(agentId));

const cardType = (TurnWorkCard as unknown as { type: React.ComponentType }).type;
/** Work cards drawn by the footer, and by the timeline rows. */
function placed(renderer: TestRenderer.ReactTestRenderer) {
  const inFooter = renderer.root.findAllByType(ChatFooterWork).flatMap((node) => node.findAllByType(cardType));
  const all = renderer.root.findAllByType(cardType);
  return { footer: inFooter, rows: all.filter((card) => !inFooter.includes(card)) };
}

/** The details block a card's steps open in. */
const stepsId = (agentId: string, card: TestRenderer.ReactTestInstance) => `${agentId}:work:${card.props.work.key as string}:steps`;

/** Past the footer's wait for a row to take the card. */
const pastDelay = () => new Promise<void>((resolve) => { setTimeout(resolve, FOOTER_SHOW_DELAY_MS + 30); });

function setStatus(status: "running" | "idle") {
  runtime.agent = { ...runtime.agent, status };
  for (const listener of runtime.listeners) listener();
}

beforeEach(() => {
  runtime.agent = { ...runtime.agent, status: "running" };
  runtime.rpc = () => Promise.resolve(null);
  resetTimelineTailsForTests();
});
afterEach(() => { expect(runtime.listeners.size).toBe(0); });

describe("running work card in the chat footer", () => {
  it("draws the card when the turn has no plugin row to hang it under, once the wait is over", async () => {
    // A host-drawn prompt and a successful command: nothing the plugin draws at the standard level.
    const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    try {
      expect(placed(renderer).footer).toHaveLength(0);
      await act(pastDelay);
      const [card] = placed(renderer).footer;
      expect(card?.props.work.running).toBe(true);
      expect(card?.props.at).toBe(card?.props.work.since);
      // The card follows the turn like the row's card does.
      await act(async () => { harness.live(shell("c1", "running"), "t"); });
      expect(placed(renderer).footer[0]?.props.work.current).toEqual({ callId: "c1", verb: "command", target: "npm test" });
    } finally { await act(async () => renderer.unmount()); }
  });

  it("draws the card under an earlier turn's reply, which keeps its own settled card", async () => {
    const harness = setup([prompt(1, "old"), call(edit("o1", "old.ts"), 2, "old"), reply(3, "Old answer", "old"),
      prompt(4, "t"), call(shell("c0", "completed", 0), 5, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Old answer", "complete"))); });
    await act(flush);
    await act(pastDelay);
    try {
      const { footer: inFooter, rows } = placed(renderer);
      expect(rows.map((card) => card.props.work.running)).toEqual([false]);
      expect(inFooter.map((card) => card.props.work.running)).toEqual([true]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("leaves the card to a reply of the turn", async () => {
    const harness = setup([prompt(1, "t"), call(edit("e1", "a.ts"), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Looking", "streaming"))); });
    await act(flush);
    await act(pastDelay);
    try {
      const { footer: inFooter, rows } = placed(renderer);
      expect(inFooter).toHaveLength(0);
      expect(rows.map((card) => card.props.work.running)).toEqual([true]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("leaves the card to the prompt the plugin draws", async () => {
    const harness = setup([prompt(1, "t"), call(edit("e1", "a.ts"), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, promptRow(harness.agentId, 1))); });
    await act(flush);
    await act(pastDelay);
    try {
      const { footer: inFooter, rows } = placed(renderer);
      expect(inFooter).toHaveLength(0);
      expect(rows).toHaveLength(1);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("gives the card up at once when a reply of the turn arrives", async () => {
    const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      expect(placed(renderer).footer).toHaveLength(1);
      await act(async () => renderer.update(chat(harness.agentId, replyRow(harness.agentId, 3, "Looking", "streaming"))));
      await act(flush);
      // One card, on the reply: never two at once.
      expect(placed(renderer).footer).toHaveLength(0);
      expect(placed(renderer).rows.map((card) => card.props.work.running)).toEqual([true]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("leaves the card to the final reply as the agent stops, before the ended turn's read lands", async () => {
    const turn = [prompt(1, "t"), call(edit("e1", "a.ts"), 2, "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Fixed it.", "complete"))); });
    await act(flush);
    await act(pastDelay);
    try {
      expect(placed(renderer).footer).toHaveLength(0);
      harness.setEntries([...turn, reply(3, "Fixed it.", "t")]);
      const land = harness.holdReads();
      // The tail stops drawing; the reply draws the running card it still holds.
      await act(async () => { setStatus("idle"); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer).toHaveLength(0);
      expect(placed(renderer).rows.map((card) => card.props.work.running)).toEqual([true]);
      await act(async () => {
        harness.emit({ type: "turn_completed", provider: "codex", turnId: "t" } as PaseoAgentTimelineEvent["event"]);
        land();
      });
      await act(flush);
      expect(placed(renderer).footer).toHaveLength(0);
      expect(placed(renderer).rows.map((card) => card.props.work.running)).toEqual([false]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("never draws the card in the same commit as the reply that takes it over", async () => {
    const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
    let renderer: TestRenderer.ReactTestRenderer | null = null;
    const commits: number[] = [];
    const count = () => { if (renderer) commits.push(renderer.root.findAllByType(cardType).length); };
    const tree = (...rows: React.ReactElement[]) => React.createElement(React.Profiler, { id: "chat", onRender: count }, chat(harness.agentId, ...rows));
    await act(async () => { renderer = TestRenderer.create(tree()); });
    await act(flush);
    await act(pastDelay);
    try {
      expect(placed(renderer!).footer).toHaveLength(1);
      commits.length = 0;
      await act(async () => renderer!.update(tree(replyRow(harness.agentId, 3, "Looking", "streaming"))));
      await act(flush);
      expect(placed(renderer!).rows).toHaveLength(1);
      // Every commit on the way: one card, never two (Fabric can show any one of them for a frame).
      expect(commits.length).toBeGreaterThan(0);
      expect(commits.every((cards) => cards === 1)).toBe(true);
    } finally { await act(async () => renderer!.unmount()); }
  });

  it("does not start drawing the card once the agent has stopped, while the ended turn is still being read", async () => {
    const turn = [prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    try {
      // Still within the footer's wait: the agent stops, and the read of the ended turn is slow.
      harness.setEntries([...turn, reply(3, "Done.", "t")]);
      const land = harness.holdReads();
      await act(async () => { setStatus("idle"); });
      await act(pastDelay);
      expect(placed(renderer).footer).toHaveLength(0);
      await act(async () => {
        harness.emit({ type: "turn_completed", provider: "codex", turnId: "t" } as PaseoAgentTimelineEvent["event"]);
        land();
      });
      await act(flush);
      expect(placed(renderer).footer).toHaveLength(0);
      // An idle chat's footer reads nothing.
      expect(harness.released()).toBe(true);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps the details open when a reply takes the card over", async () => {
    const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const card = placed(renderer).footer[0]!;
      const id = stepsId(harness.agentId, card);
      // Opened as a reader opens it: the card's title.
      await act(async () => card.findAllByType(DisclosureHeader)[0]!.props.onToggle());
      expect(readDetails(harness.agentId).openId).toBe(id);
      await act(async () => renderer.update(chat(harness.agentId, replyRow(harness.agentId, 3, "Looking", "streaming"))));
      await act(flush);
      expect(placed(renderer).rows).toHaveLength(1);
      // The reply's card has the panel now, and the turn's next step shows in it.
      await act(async () => { harness.live(shell("c1", "completed", 0), "t"); });
      expect(readDetails(harness.agentId).openId).toBe(id);
      expect(getBlock(harness.agentId, id)?.title).toMatch(/2 步|2 steps/);
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("takes the card back when the row holding it goes away", async () => {
    // The prompt card is replaced by the host's (the bubble turned off), or the reply is hidden:
    // the tail and prompt stores still name them, but no row draws the card.
    for (const row of [(id: string) => promptRow(id, 1), (id: string) => replyRow(id, 3, "Looking", "streaming")]) {
      const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, row(harness.agentId))); });
      await act(flush);
      await act(pastDelay);
      try {
        expect(placed(renderer)).toMatchObject({ footer: [] });
        expect(placed(renderer).rows).toHaveLength(1);
        await act(async () => renderer.update(chat(harness.agentId)));
        await act(flush);
        await act(pastDelay);
        expect(placed(renderer).footer.map((card) => card.props.work.running)).toEqual([true]);
        // The row comes back (scrolled into view again): it takes the card back.
        await act(async () => renderer.update(chat(harness.agentId, row(harness.agentId))));
        await act(flush);
        expect(placed(renderer).footer).toHaveLength(0);
        expect(placed(renderer).rows).toHaveLength(1);
      } finally { await act(async () => renderer.unmount()); }
    }
  });

  it("waits again for the next turn, whose card never takes over the last turn's details", async () => {
    const first = [prompt(1, "a"), call(shell("c0", "completed", 0), 2, "a")];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const id = stepsId(harness.agentId, placed(renderer).footer[0]!);
      await act(async () => detailsApi.open(harness.agentId, id, { independent: true, navigable: false }));
      // The first turn ends, its read is slow, and the next turn starts before it lands.
      const land = harness.holdReads();
      await act(async () => { setStatus("idle"); });
      harness.setEntries([...first, prompt(3, "b"), call(shell("c1", "completed", 0), 4, "b")]);
      await act(async () => { setStatus("running"); land(); });
      await act(flush);
      expect(placed(renderer).footer).toHaveLength(0);
      await act(pastDelay);
      const next = placed(renderer).footer[0]!;
      expect(next.props.work.since).toBe(3000);
      expect(stepsId(harness.agentId, next)).not.toBe(id);
      expect(readDetails(harness.agentId).openId).toBe(id);
    } finally {
      await act(async () => renderer.unmount());
      await act(async () => detailsApi.close(harness.agentId));
    }
  });

  it("keeps its details with the turn across the chat going away", async () => {
    for (const nextTurn of [false, true]) {
      runtime.agent = { ...runtime.agent, status: "running" };
      const first = [prompt(1, "a"), call(shell("c0", "completed", 0), 2, "a")];
      const harness = setup(first);
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      const id = stepsId(harness.agentId, placed(renderer).footer[0]!);
      await act(async () => detailsApi.open(harness.agentId, id, { independent: true, navigable: false }));
      // The chat goes away (another chat opened); the details store keeps the panel's ID.
      await act(async () => renderer.unmount());
      // The next turn may begin before the chat comes back, with nothing but its prompt yet.
      if (nextTurn) harness.setEntries([...first, prompt(4, "b")]);
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      try {
        if (nextTurn) {
          expect(placed(renderer).footer).toHaveLength(0);
          // Its first step arrives: its card is its own, not the last turn's.
          await act(async () => { harness.live(shell("c1", "running"), "b"); });
          await act(pastDelay);
        }
        const cards = placed(renderer).footer.map((card) => stepsId(harness.agentId, card));
        expect(cards).toHaveLength(1);
        expect(cards[0] === id).toBe(!nextTurn);
        expect(readDetails(harness.agentId).openId).toBe(id);
      } finally {
        await act(async () => renderer.unmount());
        await act(async () => detailsApi.close(harness.agentId));
      }
    }
  });

  it("keeps the card's key when the host moves the turn's first call to when it finished", async () => {
    // A turn with no prompt (a background run) starts with a call.
    const harness = setup([call(shell("c0", "running"), 1, "bg")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const key = placed(renderer).footer[0]!.props.work.key;
      await act(async () => renderer.unmount());
      harness.setEntries([entry(shell("c0", "completed", 0), 1, 3000, "bg")]);
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.map((card) => card.props.work.key)).toEqual([key]);
      // Without a turn ID, the call's place in the timeline names the turn, not its time.
      const untagged = setup([entry(shell("u0", "running"), 1, 1000)]);
      await act(async () => renderer.update(chat(untagged.agentId)));
      await act(flush);
      await act(pastDelay);
      const first = placed(renderer).footer[0]!.props.work.key;
      await act(async () => renderer.unmount());
      untagged.setEntries([entry(shell("u0", "completed", 0), 1, 3000)]);
      await act(async () => { renderer = TestRenderer.create(chat(untagged.agentId)); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.map((card) => card.props.work.key)).toEqual([first]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("draws the card when the turn's first call arrives after a read that found nothing of it", async () => {
    const harness = setup([]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    try {
      harness.setEntries([call(shell("c0", "completed", 0), 1, "bg")]);
      await act(async () => { harness.live(shell("c0", "completed", 0), "bg"); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.map((card) => card.props.work.running)).toEqual([true]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads again for a call that arrived while a read that missed it was in flight", async () => {
    const harness = setup([]);
    // The read's page was answered before the turn's first call; the call arrives while the read is in flight.
    const landFirst = harness.holdRead(true);
    const landSecond = harness.holdRead();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    try {
      harness.setEntries([call(shell("c0", "completed", 0), 1, "bg")]);
      await act(async () => { harness.live(shell("c0", "completed", 0), "bg"); });
      await act(async () => landFirst());
      await act(flush);
      await act(pastDelay);
      expect(harness.reads()).toBe(2);
      expect(placed(renderer).footer).toHaveLength(0);
      await act(async () => landSecond());
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer).toHaveLength(1);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads again once per call, not for each update of a call, while no read shows the running turn", async () => {
    const harness = setup([]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    try {
      const before = harness.reads();
      for (let update = 0; update < 8; update++) {
        await act(async () => { harness.live({ ...shell("c0", "running"), detail: { type: "shell", command: "npm test", output: `line ${update}` } }, "bg"); });
        await act(flush);
      }
      expect(harness.reads() - before).toBe(1);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads again for a call whose read failed once the retry is due, not for each of its updates", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const harness = setup([]);
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      harness.setEntries([call(shell("c0", "running"), 1, "bg")]);
      harness.failNextRead();
      await act(async () => { harness.live(shell("c0", "running"), "bg"); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(placed(renderer).footer).toHaveLength(0);
      const failed = harness.reads();
      for (let update = 0; update < 12; update++) {
        await act(async () => { harness.live({ ...shell("c0", "running"), detail: { type: "shell", command: "npm test", output: `line ${update}` } }, "bg"); });
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      }
      expect(harness.reads()).toBe(failed);
      harness.setEntries([call(shell("c0", "completed", 0), 1, "bg")]);
      await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
      expect(harness.reads()).toBe(failed + 1);
      await act(async () => { await vi.advanceTimersByTimeAsync(FOOTER_SHOW_DELAY_MS + 30); });
      expect(placed(renderer).footer).toHaveLength(1);
    } finally {
      await act(async () => renderer.unmount());
      vi.useRealTimers();
    }
  });

  const turnEvent = (type: "turn_completed" | "turn_started" | "turn_failed", turnId?: string) =>
    ({ type, provider: "codex", ...(turnId ? { turnId } : {}) }) as PaseoAgentTimelineEvent["event"];
  const callIds = (card: TestRenderer.ReactTestInstance) => card.props.work.calls.map((item: ToolCallTimelineItem) => item.callId);

  it("keeps the next turn's calls off the ended turn's card while the turn change is read", async () => {
    for (const named of [true, false]) {
      runtime.agent = { ...runtime.agent, status: "running" };
      // Entries that name their turn, and entries that do not.
      const first = named ? [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a")]
        : [entry({ type: "user_message", text: "prompt 1", messageId: "m1" }, 1, 1000), entry(shell("old", "completed", 0), 2, 2000)];
      const harness = setup(first);
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      try {
        expect(placed(renderer).footer).toHaveLength(1);
        const land = harness.holdReads();
        await act(async () => {
          harness.emit(turnEvent("turn_completed", named ? "a" : undefined));
          harness.emit(turnEvent("turn_started", named ? "b" : undefined));
        });
        harness.setEntries([...first, prompt(3, "b"), call(shell("new", "completed", 0), 4, "b")]);
        await act(async () => { harness.live(shell("new", "completed", 0), "b", 4); });
        expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old"]);
        await act(async () => land());
        await act(flush);
        await act(pastDelay);
        expect(placed(renderer).footer.map(callIds)).toEqual([["new"]]);
      } finally { await act(async () => renderer.unmount()); }
    }
  });

  it("keeps the ended turn's last step, heard only live, on its own card", async () => {
    const first = [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a")];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      // A call past the first read asks for one more, which holds it; the next is placed by its row alone.
      harness.setEntries([...first, call(shell("mid", "completed", 0), 3, "a")]);
      await act(async () => { harness.live(shell("mid", "completed", 0), "a", 3); });
      await act(flush);
      await act(async () => { harness.live(shell("late", "completed", 0), "a", 4); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old", "mid", "late"]);
      const land = harness.holdReads();
      await act(async () => {
        harness.emit(turnEvent("turn_completed", "a"));
        harness.emit(turnEvent("turn_started", "b"));
      });
      await act(async () => { harness.live(shell("new", "completed", 0), "b", 6); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old", "mid", "late"]);
      land();
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps the ended turn's last step when the next turn's first call uses its call ID again", async () => {
    const first = [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a")];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      // A call past the first read asks for one more, which holds it; the next is placed by its row alone.
      harness.setEntries([...first, call(shell("mid", "completed", 0), 3, "a")]);
      await act(async () => { harness.live(shell("mid", "completed", 0), "a", 3); });
      await act(flush);
      await act(async () => { harness.live(shell("late", "completed", 0), "a", 4); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old", "mid", "late"]);
      const land = harness.holdReads();
      await act(async () => {
        harness.emit(turnEvent("turn_completed", "a"));
        harness.emit(turnEvent("turn_started", "b"));
      });
      await act(async () => { harness.live(shell("late", "running"), "b", 6); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old", "mid", "late"]);
      land();
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads once more for the next turn's first call when the read after the turn change found nothing of it", async () => {
    // Entries that do not name their turn: the read alone cannot tell the ended turn from a running one.
    const first = [entry({ type: "user_message", text: "prompt 1", messageId: "m1" }, 1, 1000), entry(shell("old", "completed", 0), 2, 2000)];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      // The read the turn change asks for lands before the next turn has a row.
      await act(async () => {
        harness.emit(turnEvent("turn_completed"));
        harness.emit(turnEvent("turn_started"));
      });
      await act(flush);
      const before = harness.reads();
      harness.setEntries([...first, entry({ type: "user_message", text: "prompt 3", messageId: "m3" }, 3, 3000),
        entry(shell("new", "completed", 0), 4, 4000)]);
      const land = harness.holdRead();
      await act(async () => { harness.emit({ type: "timeline", provider: "codex", item: shell("new", "completed", 0) } as PaseoAgentTimelineEvent["event"], 4); });
      await act(flush);
      expect(harness.reads() - before).toBe(1);
      expect(placed(renderer).footer.flatMap(callIds)).not.toContain("new");
      await act(async () => land());
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.map(callIds)).toEqual([["new"]]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("takes a call's completion from the read when the read folds it into the call's first row", async () => {
    const turn = [prompt(1, "t"), call(shell("x", "running"), 2, "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      // x streams at row 4 and completes at row 5, after a reply at row 3. The read the stream asks for draws
      // the completion on x's row, which ends at 2: the stream's row is older than the read, and goes.
      harness.setEntries([prompt(1, "t"), call(shell("x", "completed", 0), 2, "t"), reply(3, "Looking", "t")]);
      harness.setEndSeq(5);
      await act(async () => { harness.live(shell("x", "running"), "t", 4); });
      await act(flush);
      await act(pastDelay);
      const [work] = placed(renderer).footer.map((card) => card.props.work);
      expect(work.current).toBeNull();
      expect(work.steps.map((step: { callId: string }) => step.callId)).toEqual(["x"]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps a turn that ended during a slow read to its own rows when the next turn also ends", async () => {
    const first = [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a"), call(shell("mid", "completed", 0), 3, "a")];
    const harness = setup(first.slice(0, 2));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      harness.setEntries(first);
      await act(async () => { harness.live(shell("mid", "completed", 0), "a", 3); });
      await act(flush);
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old", "mid"]);
      const land = harness.holdReads();
      await act(async () => {
        harness.emit(turnEvent("turn_completed", "a"));
        harness.emit(turnEvent("turn_started", "b"));
      });
      await act(async () => { harness.live(shell("b1", "completed", 0), "b", 4); });
      await act(async () => {
        harness.emit(turnEvent("turn_failed", "b"));
        harness.emit(turnEvent("turn_started", "c"));
      });
      await act(async () => { harness.live(shell("c1", "completed", 0), "c", 6); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old", "mid"]);
      land();
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads once more for a call after the subscription comes back, before placing it on the turn the read shows", async () => {
    // Entries that do not name their turn: across the gap, the read cannot tell whether that turn ended.
    const first = [entry({ type: "user_message", text: "prompt 1", messageId: "m1" }, 1, 1000), entry(shell("old", "completed", 0), 2, 2000)];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      await act(async () => { harness.emit({ type: "subscription_restored" } as unknown as PaseoAgentTimelineEvent["event"]); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old"]);
      const before = harness.reads();
      harness.setEntries([...first, entry({ type: "user_message", text: "prompt 3", messageId: "m3" }, 3, 3000),
        entry(shell("new", "completed", 0), 4, 4000)]);
      const land = harness.holdRead();
      await act(async () => { harness.emit({ type: "timeline", provider: "codex", item: shell("new", "completed", 0) } as PaseoAgentTimelineEvent["event"], 4); });
      await act(flush);
      expect(harness.reads() - before).toBe(1);
      expect(placed(renderer).footer.flatMap(callIds)).not.toContain("new");
      await act(async () => land());
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.map(callIds)).toEqual([["new"]]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps another turn's call that came without its row off the running card", async () => {
    const first = [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a")];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const land = harness.holdReads();
      await act(async () => {
        harness.emit(turnEvent("turn_completed", "a"));
        harness.emit(turnEvent("turn_started", "b"));
      });
      await act(async () => { harness.live(shell("new", "completed", 0), "b"); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["old"]);
      land();
    } finally { await act(async () => renderer.unmount()); }
  });

  it("drops a retry that a successful read has made unneeded", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      harness.failNextRead();
      await act(async () => { harness.emit(turnEvent("turn_started", "t")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { harness.emit(turnEvent("turn_started", "t")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      const settled = harness.reads();
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(harness.reads()).toBe(settled);
    } finally {
      await act(async () => renderer.unmount());
      vi.useRealTimers();
    }
  });

  it("places a call's later rows on its turn once a read folds them into the call's row", async () => {
    const harness = setup([prompt(1, "t"), call(shell("x", "running"), 2, "t"), reply(3, "Looking", "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      // x's output at row 4 asks for a read, which draws it on x's row: that row now ends past the reply.
      harness.setEntries([prompt(1, "t"), { ...call(shell("x", "running"), 2, "t"), seqEnd: 4 }, reply(3, "Looking", "t")]);
      await act(async () => { harness.live(shell("x", "running"), "t", 4); });
      await act(flush);
      await act(async () => { harness.live(shell("x", "completed", 0), "t", 5); });
      await act(flush);
      await act(pastDelay);
      const [work] = placed(renderer).footer.map((card) => card.props.work);
      expect(work.current).toBeNull();
      expect(work.steps.map((step: { callId: string }) => step.callId)).toEqual(["x"]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps trying a failed read until the timeline answers again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const harness = setup([]);
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      harness.setEntries([call(shell("c0", "running"), 1, "bg")]);
      for (let attempt = 0; attempt < 5; attempt++) harness.failNextRead();
      await act(async () => { harness.live(shell("c0", "running"), "bg"); });
      // The call's read and four retries fail, a second, two, four and eight apart.
      await act(async () => { await vi.advanceTimersByTimeAsync(15_100); });
      expect(placed(renderer).footer).toHaveLength(0);
      harness.setEntries([call(shell("c0", "completed", 0), 1, "bg")]);
      await act(async () => { await vi.advanceTimersByTimeAsync(16_100); });
      await act(async () => { await vi.advanceTimersByTimeAsync(FOOTER_SHOW_DELAY_MS + 30); });
      expect(placed(renderer).footer).toHaveLength(1);
    } finally {
      await act(async () => renderer.unmount());
      vi.useRealTimers();
    }
  });

  it("keeps a slot for the details it opened after the card goes with no reply to take it", async () => {
    const turn = [prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const card = placed(renderer).footer[0]!;
      const id = stepsId(harness.agentId, card);
      await act(async () => card.findAllByType(DisclosureHeader)[0]!.props.onToggle());
      const slots = () => renderer.root.findAllByType(ChatFooterWork).flatMap((node) => node.findAllByType(DetailsHostSlot));
      expect(slots()).toHaveLength(1);
      // The turn is canceled: no reply takes the card, and the chat has no plugin row. (A read answers with a
      // new list each time, as the daemon's does.)
      harness.setEntries([...turn]);
      await act(async () => { setStatus("idle"); harness.emit(turnEvent("turn_completed", "t")); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer).toHaveLength(0);
      expect(readDetails(harness.agentId).openId).toBe(id);
      expect(slots()).toHaveLength(1);
      await act(async () => detailsApi.close(harness.agentId));
      // The slot stays while the panel plays out.
      expect(slots()).toHaveLength(1);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, MARKER_LINGER_MS + 50)); });
      expect(slots()).toHaveLength(0);
    } finally {
      await act(async () => renderer.unmount());
      await act(async () => detailsApi.close(harness.agentId));
    }
  });

  it("keeps a call's known detail when its completion comes without one", async () => {
    for (const known of ["read", "live"] as const) {
      runtime.agent = { ...runtime.agent, status: "running" };
      // The detail is known from the read's row, or only from the call's earlier live update.
      const harness = setup([prompt(1, "t"), known === "read" ? call(shell("x", "running"), 2, "t") : call(shell("c0", "completed", 0), 2, "t")]);
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      try {
        if (known === "live") await act(async () => { harness.live(shell("x", "running"), "t"); });
        const reads = harness.reads();
        const raw = { ...shell("x", "completed", 0), detail: { type: "unknown", input: null, output: null } } as ToolCallTimelineItem;
        await act(async () => { harness.live(raw, "t"); });
        await act(flush);
        expect(harness.reads()).toBe(reads);
        const [work] = placed(renderer).footer.map((card) => card.props.work);
        expect(work.current).toBeNull();
        expect(work.steps.map((step: { callId: string }) => step.callId)).toEqual(known === "read" ? ["x"] : ["c0", "x"]);
      } finally { await act(async () => renderer.unmount()); }
    }
  });

  it("names the running command again when the call's command changes", async () => {
    const harness = setup([prompt(1, "t"), call(shell("x", "running"), 2, "t")]);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const watch = { ...shell("x", "running"), detail: { type: "shell", command: "npm test --watch", output: "" } } as ToolCallTimelineItem;
      await act(async () => { harness.live(watch, "t"); });
      await act(flush);
      expect(JSON.stringify(placed(renderer).footer[0]!.children.map((child) => typeof child === "string" ? child : child.findAll(() => true).flatMap((node) => node.children.filter((text) => typeof text === "string"))))).toContain("npm test --watch");
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads again for a call's later row once a read has answered its first", async () => {
    const harness = setup([prompt(1, "t")]);
    // The first read goes out before x's first row, and answers after it.
    const land = harness.holdRead();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    try {
      harness.setEntries([prompt(1, "t"), call(shell("x", "running"), 2, "t")]);
      await act(async () => { harness.live(shell("x", "running"), "t", 2); });
      await act(async () => land());
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.map((card) => card.props.work.current?.callId)).toEqual(["x"]);
      // x completes at row 3, past the first read's last row: one more read.
      harness.setEntries([prompt(1, "t"), { ...call(shell("x", "completed", 0), 2, "t"), seqEnd: 3 }]);
      await act(async () => { harness.live(shell("x", "completed", 0), "t", 3); });
      await act(flush);
      const [work] = placed(renderer).footer.map((card) => card.props.work);
      expect(work.current).toBeNull();
      expect(work.steps.map((step: { callId: string }) => step.callId)).toEqual(["x"]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps a canceled turn's late update off the next turn's card", async () => {
    const turns = [prompt(1, "a"), call(shell("old", "running"), 2, "a"), prompt(3, "b"), call(shell("current", "completed", 0), 4, "b")];
    const harness = setup(turns);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      // The next turn's own call, past the first read, has a read of its own.
      harness.setEntries([...turns, call(shell("mid", "completed", 0), 5, "b")]);
      await act(async () => { harness.live(shell("mid", "completed", 0), "b", 5); });
      await act(flush);
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["current", "mid"]);
      // The canceled turn's call fails only now, named for its own turn.
      await act(async () => { harness.live(shell("old", "failed"), "a", 6); });
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["current", "mid"]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("keeps the running turn's card when a canceled turn's late update lands after it", async () => {
    // The provider used call ID x in both turns. The daemon folds an update into the newest row of its call ID,
    // which is the running turn's, so the canceled turn's late failure lands at the end, under its own turn.
    const turns = [prompt(1, "a"), call(shell("x", "running"), 2, "a"), prompt(3, "b"),
      call(shell("y", "completed", 0), 4, "b"), call(shell("x", "running"), 5, "b")];
    const harness = setup(turns);
    harness.setActiveTurn("b");
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      expect(placed(renderer).footer.map((card) => card.props.work.current?.callId)).toEqual(["x"]);
      harness.setEntries([...turns, call(shell("x", "failed"), 6, "a")]);
      await act(async () => { harness.live(shell("x", "failed"), "a", 6); });
      await act(flush);
      const [card] = placed(renderer).footer;
      expect(card?.props.work.current?.callId).toBe("x");
      expect(card?.props.work.steps.map((step: { callId: string }) => step.callId)).toEqual(["y"]);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("reads again for steps finished while the level drew no running card", async () => {
    const turn = [prompt(1, "old"), reply(2, "Old answer", "old"), prompt(3, "t"), call(shell("c0", "completed", 0), 4, "t")];
    const harness = setup(turn);
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      // The earlier reply's row keeps the store reading while the detailed level draws no running card.
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 2, "Old answer", "complete"))); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer).toHaveLength(0);
      // c1 is past the first read's last row, so it asks for a read; c2, past that one, joins the turn unread.
      harness.setEntries([...turn, call(shell("c1", "completed", 0), 5, "t")]);
      await act(async () => { harness.live(shell("c1", "completed", 0), "t", 5); });
      await act(flush);
      harness.setEntries([...turn, call(shell("c1", "completed", 0), 5, "t"), call(shell("c2", "completed", 0), 6, "t")]);
      await act(async () => { harness.live(shell("c2", "completed", 0), "t", 6); });
      await act(async () => { updateEnhancerPreferences({ timelineLevel: "standard" }); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer.flatMap(callIds)).toEqual(["c0", "c1", "c2"]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("reads past a cached tail for a call finished while the level drew no card before the first read", async () => {
    const turn = [prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t"), reply(3, "Working", "t")];
    const harness = setup(turn);
    const land = harness.holdRead();
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Working", "streaming"))); });
      // The reply row keeps observing the timeline; the first read lands in the shared tail cache unused.
      await act(async () => { updateEnhancerPreferences({ timelineLevel: "detailed" }); });
      await act(async () => land());
      await act(flush);
      harness.setEntries([...turn, call(shell("x", "completed", 0), 4, "t")]);
      await act(async () => { harness.live(shell("x", "completed", 0), "t", 4); });
      await act(async () => { updateEnhancerPreferences({ timelineLevel: "standard" }); });
      await act(flush);
      await act(pastDelay);
      const { footer: inFooter, rows } = placed(renderer);
      expect([...rows, ...inFooter].flatMap(callIds)).toEqual(["c0", "x"]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("reads again for a call skipped while a read was paging back", async () => {
    const turn = [prompt(3, "t"), call(shell("c0", "completed", 0), 4, "t")];
    const harness = setup(turn);
    // The earlier reply lies before the tail page, so every read pages back for it.
    const earlier = [prompt(1, "old"), reply(2, "Old answer", "old")];
    harness.holdOlder(earlier)();
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 2, "Old answer", "complete"))); });
      await act(flush);
      // x starts past the read, which reads again; its tail page answers, and its page back is held.
      const landOlder = harness.holdOlder(earlier);
      harness.setEntries([...turn, call(shell("x", "running"), 5, "t")]);
      await act(async () => { harness.live(shell("x", "running"), "t", 5); });
      await act(flush);
      // x finishes after that tail page answered, while no running card listens.
      harness.setEntries([...turn, { ...call(shell("x", "completed", 0), 5, "t"), seqEnd: 6 }]);
      await act(async () => { harness.live(shell("x", "completed", 0), "t", 6); });
      await act(async () => { updateEnhancerPreferences({ timelineLevel: "standard" }); });
      await act(async () => landOlder());
      await act(flush);
      await act(pastDelay);
      const { footer: inFooter, rows } = placed(renderer);
      const cards = [...rows, ...inFooter];
      expect(cards.map((card) => card.props.work.current)).toEqual([null]);
      expect(cards.flatMap(callIds)).toEqual(["c0", "x"]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("keeps asking for a skipped call until a read that holds it is published", async () => {
    const turn = [prompt(1, "t"), call(shell("a", "completed", 0), 2, "t"), call(shell("x", "running"), 3, "t"), reply(4, "Working", "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    const level = async (timelineLevel: "standard" | "detailed") => {
      await act(async () => { updateEnhancerPreferences({ timelineLevel }); });
      await act(flush);
    };
    try {
      // The streaming reply keeps the timeline subscription while the detailed level draws no running card.
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 4, "Working", "streaming"))); });
      await act(flush);
      await level("detailed");
      harness.setEntries([...turn.slice(0, 2), { ...call(shell("x", "completed", 0), 3, "t"), seqEnd: 5 }, turn[3]!]);
      harness.setEndSeq(5);
      await act(async () => { harness.live(shell("x", "completed", 0), "t", 5); });
      // The catch-up read is slow, and the level goes back before it lands: nobody retains, so it is not published.
      const land = harness.holdRead();
      await level("standard");
      await level("detailed");
      await act(async () => land());
      await act(flush);
      await level("standard");
      await act(pastDelay);
      const { footer: inFooter, rows } = placed(renderer);
      const cards = [...rows, ...inFooter];
      expect(cards.map((card) => card.props.work.current)).toEqual([null]);
      expect(cards.flatMap(callIds)).toEqual(["a", "x"]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("keeps nothing of a read given up while it awaited the turn records", async () => {
    const harness = setup([prompt(1, "old"), reply(2, "Old answer", "old"), prompt(3, "t"),
      call(shell("x", "completed", 0), 4, "t"), reply(5, "Working", "t")]);
    harness.setActiveTurn("t");
    // The earlier turn's usage is asked for, and the answer is slow.
    let answer!: () => void;
    runtime.rpc = () => new Promise((resolve) => { answer = () => resolve(null); });
    let renderer!: TestRenderer.ReactTestRenderer;
    const level = async (timelineLevel: "standard" | "detailed") => {
      await act(async () => { updateEnhancerPreferences({ timelineLevel }); });
      await act(flush);
    };
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 5, "Working", "streaming"))); });
      await act(flush);
      // Nothing retains the store at the detailed level when the records arrive, so the read is given up.
      await level("detailed");
      runtime.rpc = () => Promise.resolve(null);
      await act(async () => answer());
      await act(flush);
      await level("standard");
      await act(pastDelay);
      const { footer: inFooter, rows } = placed(renderer);
      expect([...rows, ...inFooter].flatMap(callIds)).toEqual(["x"]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("reads again for a placed-late call whose read was given up at the detailed level", async () => {
    const turn = [prompt(1, "t"), call(shell("a", "completed", 0), 2, "t"), reply(3, "Working", "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    const level = async (timelineLevel: "standard" | "detailed") => {
      await act(async () => { updateEnhancerPreferences({ timelineLevel }); });
      await act(flush);
    };
    try {
      // The streaming reply keeps the timeline subscription while the detailed level draws no running card.
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Working", "streaming"))); });
      await act(flush);
      await act(pastDelay);
      // x starts past the first read while the card listens, and asks for a read; that read is slow.
      const land = harness.holdRead();
      harness.setEntries([...turn, call(shell("x", "running"), 4, "t")]);
      await act(async () => { harness.live(shell("x", "running"), "t", 4); });
      await act(flush);
      // The level changes before it lands, so nothing retains the store and the read is given up.
      await level("detailed");
      await act(async () => land());
      await act(flush);
      await level("standard");
      await act(pastDelay);
      const { footer: inFooter, rows } = placed(renderer);
      expect([...rows, ...inFooter].map((card) => card.props.work.current?.callId)).toEqual(["x"]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("sets aside a read from before a turn change that came while nothing retained the store", async () => {
    const before = [prompt(1, "old"), reply(2, "Old answer", "old"), prompt(3, "t"), call(shell("x", "running"), 4, "t"),
      reply(5, "Working", "t")];
    const harness = setup(before);
    harness.setActiveTurn("t");
    // The first read awaits the earlier turn's records.
    let answer!: () => void;
    runtime.rpc = () => new Promise((resolve) => { answer = () => resolve(null); });
    let renderer!: TestRenderer.ReactTestRenderer;
    const level = async (timelineLevel: "standard" | "detailed") => {
      await act(async () => { updateEnhancerPreferences({ timelineLevel }); });
      await act(flush);
    };
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 5, "Working", "streaming"))); });
      await act(flush);
      // Only the streaming reply observes at the detailed level when the turn is canceled and the next begins.
      await level("detailed");
      harness.setEntries([...before, prompt(6, "u")]);
      harness.setActiveTurn("u");
      await act(async () => {
        harness.emit({ type: "turn_canceled", provider: "codex", turnId: "t" } as PaseoAgentTimelineEvent["event"]);
        harness.emit({ type: "turn_started", provider: "codex", turnId: "u" } as PaseoAgentTimelineEvent["event"]);
      });
      await level("standard");
      runtime.rpc = () => Promise.resolve(null);
      await act(async () => answer());
      await act(flush);
      await act(pastDelay);
      const { footer: inFooter, rows } = placed(renderer);
      expect([...rows, ...inFooter].flatMap(callIds)).toEqual([]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("does not take a tail page another store cached before it subscribed", async () => {
    const turn = [prompt(1, "t"), call(shell("x", "running"), 2, "t")];
    const harness = setup(turn);
    // Another store of the agent (message senders) reads and keeps the tail while x runs.
    const reader = getAgentTimelinePageReader(runtime.api as object, harness.agentId);
    const timeline = (runtime.api as { agents: { ref: (id: string) => { timeline: never } } }).agents.ref(harness.agentId).timeline;
    const stop = reader.observe(timeline);
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await reader.tail(timeline);
      // x finishes while the footer store has no subscription to hear it.
      harness.setEntries([prompt(1, "t"), { ...call(shell("x", "completed", 0), 2, "t"), seqEnd: 3 }]);
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      const [work] = placed(renderer).footer.map((card) => card.props.work);
      expect(work?.current).toBeNull();
      expect(work?.steps.map((step: { callId: string }) => step.callId)).toEqual(["x"]);
    } finally {
      await act(async () => renderer?.unmount());
      stop();
    }
  });

  it("shows no step of a turn that ended while nothing retained the store, before the next read lands", async () => {
    const turn = [prompt(1, "a"), call(shell("x", "completed", 0), 2, "a"), reply(3, "Working", "a")];
    const harness = setup(turn);
    harness.setActiveTurn("a");
    let renderer!: TestRenderer.ReactTestRenderer;
    const level = async (timelineLevel: "standard" | "detailed") => {
      await act(async () => { updateEnhancerPreferences({ timelineLevel }); });
      await act(flush);
    };
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Working", "streaming"))); });
      await act(flush);
      await act(pastDelay);
      const all = () => { const { footer: inFooter, rows } = placed(renderer); return [...rows, ...inFooter].flatMap(callIds); };
      expect(all()).toEqual(["x"]);
      // Only the streaming reply observes at the detailed level when turn a is canceled and b begins.
      await level("detailed");
      harness.setEntries([...turn, prompt(4, "b")]);
      harness.setActiveTurn("b");
      await act(async () => {
        harness.emit({ type: "turn_canceled", provider: "codex", turnId: "a" } as PaseoAgentTimelineEvent["event"]);
        harness.emit({ type: "turn_started", provider: "codex", turnId: "b" } as PaseoAgentTimelineEvent["event"]);
      });
      // Back at the standard level, before the read it asks for lands.
      const land = harness.holdRead();
      await level("standard");
      await act(pastDelay);
      expect(all()).toEqual([]);
      await act(async () => land());
      await act(flush);
      expect(all()).toEqual([]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("shows no step of a turn that changed while retained, once the read it asked for was given up", async () => {
    const turn = [prompt(1, "a"), call(shell("x", "completed", 0), 2, "a"), reply(3, "Working", "a")];
    const harness = setup(turn);
    harness.setActiveTurn("a");
    let renderer!: TestRenderer.ReactTestRenderer;
    const level = async (timelineLevel: "standard" | "detailed") => {
      await act(async () => { updateEnhancerPreferences({ timelineLevel }); });
      await act(flush);
    };
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Working", "streaming"))); });
      await act(flush);
      await act(pastDelay);
      const all = () => { const { footer: inFooter, rows } = placed(renderer); return [...rows, ...inFooter].flatMap(callIds); };
      expect(all()).toEqual(["x"]);
      // Turn a is canceled and b begins while the card retains the store; the read that asks for is slow.
      const landTurn = harness.holdRead();
      harness.setEntries([...turn, prompt(4, "b")]);
      harness.setActiveTurn("b");
      await act(async () => {
        harness.emit({ type: "turn_canceled", provider: "codex", turnId: "a" } as PaseoAgentTimelineEvent["event"]);
        harness.emit({ type: "turn_started", provider: "codex", turnId: "b" } as PaseoAgentTimelineEvent["event"]);
      });
      // The detailed level lets go of the store before it lands, so it is given up.
      await level("detailed");
      await act(async () => landTurn());
      await act(flush);
      // Back at the standard level, before the fresh read lands.
      const land = harness.holdRead();
      await level("standard");
      await act(pastDelay);
      expect(all()).toEqual([]);
      await act(async () => land());
      await act(flush);
      expect(all()).toEqual([]);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });

  it("pages back for the running turn when the tail page opens on a message sent mid-turn", async () => {
    const steer = entry({ type: "user_message", text: "also check the docs", messageId: "m3" }, 3, 3000, "t");
    const harness = setup([steer, call(shell("c1", "running"), 4, "t")]);
    harness.setActiveTurn("t");
    // The turn's prompt and first step are on the page before the tail.
    harness.holdOlder([prompt(1, "t"), call(shell("early", "completed", 0), 2, "t")])();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const [work] = placed(renderer).footer.map((card) => card.props.work);
      expect(work?.steps.map((step: { callId: string }) => step.callId)).toEqual(["early"]);
      expect(work?.current?.callId).toBe("c1");
    } finally { await act(async () => renderer.unmount()); }
  });

  it("waits no more than thirty seconds between retries", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const harness = setup([]);
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      const before = harness.reads();
      for (let attempt = 0; attempt < 6; attempt++) harness.failNextRead();
      await act(async () => { harness.live(shell("c0", "running"), "bg"); });
      // Reads at 0, 1, 3, 7, 15 and 31 seconds fail; the next waits 30 seconds, not 32.
      await act(async () => { await vi.advanceTimersByTimeAsync(60_900); });
      expect(harness.reads() - before).toBe(6);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(harness.reads() - before).toBe(7);
    } finally {
      await act(async () => renderer.unmount());
      vi.useRealTimers();
    }
  });

  it("reads again on its own after a read fails, with nothing else to ask for one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const turn = [prompt(1, "t"), call(edit("e1", "a.ts"), 2, "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId, replyRow(harness.agentId, 3, "Fixed it.", "complete"))); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      harness.setEntries([...turn, reply(3, "Fixed it.", "t")]);
      // Every read the turn's end asks for fails once.
      harness.failNextRead();
      harness.failNextRead();
      await act(async () => { setStatus("idle"); harness.emit(turnEvent("turn_completed", "t")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(placed(renderer).rows).toHaveLength(0);
      const failed = harness.reads();
      await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
      expect(harness.reads()).toBe(failed + 1);
      expect(placed(renderer).rows.map((card) => card.props.work.running)).toEqual([false]);
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(harness.reads()).toBe(failed + 1);
    } finally {
      await act(async () => renderer.unmount());
      vi.useRealTimers();
    }
  });

  it("leaves the details with their turn when the row holding its card goes on to the next turn's", async () => {
    const first = [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a")];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const card = placed(renderer).footer[0]!;
      const id = stepsId(harness.agentId, card);
      await act(async () => card.findAllByType(DisclosureHeader)[0]!.props.onToggle());
      expect(readDetails(harness.agentId).openId).toBe(id);
      // The next turn starts; its read is slow, and its streaming reply mounts first, taking the card it finds.
      const land = harness.holdReads();
      await act(async () => {
        harness.emit({ type: "turn_completed", provider: "codex", turnId: "a" } as PaseoAgentTimelineEvent["event"]);
        harness.emit({ type: "turn_started", provider: "codex", turnId: "b" } as PaseoAgentTimelineEvent["event"]);
      });
      await act(async () => renderer.update(chat(harness.agentId, replyRow(harness.agentId, 4, "Looking", "streaming"))));
      await act(flush);
      expect(placed(renderer).rows.map((row) => stepsId(harness.agentId, row))).toEqual([id]);
      harness.setEntries([...first, prompt(3, "b"), call(shell("new", "completed", 0), 4, "b")]);
      await act(async () => land());
      await act(flush);
      const next = placed(renderer).rows.map((row) => stepsId(harness.agentId, row));
      expect(next).toHaveLength(1);
      expect(next[0]).not.toBe(id);
      expect(readDetails(harness.agentId).openId).toBe(id);
    } finally {
      await act(async () => renderer.unmount());
      await act(async () => detailsApi.close(harness.agentId));
    }
  });

  it("leaves the details with their turn when the row holding its card goes on to another turn's settled card", async () => {
    const first = [prompt(1, "a"), call(shell("old", "completed", 0), 2, "a")];
    const harness = setup(first);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      const card = placed(renderer).footer[0]!;
      const id = stepsId(harness.agentId, card);
      await act(async () => card.findAllByType(DisclosureHeader)[0]!.props.onToggle());
      expect(readDetails(harness.agentId).openId).toBe(id);
      // The next turn starts and ends while the reads are slow; its final reply takes the card it finds.
      const land = harness.holdReads();
      await act(async () => {
        harness.emit(turnEvent("turn_completed", "a"));
        harness.emit(turnEvent("turn_started", "b"));
      });
      await act(async () => renderer.update(chat(harness.agentId, replyRow(harness.agentId, 5, "B done", "complete"))));
      await act(flush);
      expect(placed(renderer).rows.map((row) => stepsId(harness.agentId, row))).toEqual([id]);
      harness.setEntries([...first, prompt(3, "b"), call(shell("new", "completed", 0), 4, "b"), reply(5, "B done", "b")]);
      await act(async () => { harness.emit(turnEvent("turn_completed", "b")); setStatus("idle"); });
      await act(async () => land());
      await act(flush);
      const next = placed(renderer).rows;
      expect(next.map((row) => row.props.work.running)).toEqual([false]);
      expect(stepsId(harness.agentId, next[0]!)).not.toBe(id);
      expect(readDetails(harness.agentId).openId).toBe(id);
    } finally {
      await act(async () => renderer.unmount());
      await act(async () => detailsApi.close(harness.agentId));
    }
  });

  it("lets the card go when the turn ends", async () => {
    const turn = [prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")];
    const harness = setup(turn);
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
    await act(flush);
    await act(pastDelay);
    try {
      expect(placed(renderer).footer).toHaveLength(1);
      harness.setEntries([...turn, reply(3, "Done.", "t")]);
      await act(async () => {
        setStatus("idle");
        harness.emit({ type: "turn_completed", provider: "codex", turnId: "t" } as PaseoAgentTimelineEvent["event"]);
      });
      await act(flush);
      expect(placed(renderer).footer).toHaveLength(0);
    } finally { await act(async () => renderer.unmount()); }
  });

  it("draws nothing at the detailed level, where every step has its own row", async () => {
    const harness = setup([prompt(1, "t"), call(shell("c0", "completed", 0), 2, "t")]);
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    let renderer!: TestRenderer.ReactTestRenderer;
    try {
      await act(async () => { renderer = TestRenderer.create(chat(harness.agentId)); });
      await act(flush);
      await act(pastDelay);
      expect(placed(renderer).footer).toHaveLength(0);
    } finally {
      await act(async () => renderer?.unmount());
      updateEnhancerPreferences({ timelineLevel: "standard" });
    }
  });
});

describe("running card holders", () => {
  function Holder({ agentId }: { agentId: string }) {
    useHoldRunningCard(agentId, true);
    return null;
  }

  it("does not tell the footer when the card passes from one row to the next in one commit", async () => {
    const renders: boolean[] = [];
    // Memoized: it renders again only when the registry tells it to.
    const Probe = React.memo(function Probe({ agentId }: { agentId: string }) {
      renders.push(useRunningCardHeld(agentId));
      return null;
    });
    const tree = (key: string) => React.createElement(React.Fragment, null,
      React.createElement(Holder, { key, agentId: "holders-1" }), React.createElement(Probe, { agentId: "holders-1" }));
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(tree("a")); });
    await act(flush);
    expect(renders.at(-1)).toBe(true);
    const before = renders.length;
    // A remount under a new key: the old holder lets go before the new one holds.
    await act(async () => renderer.update(tree("b")));
    await act(flush);
    // The footer is not even asked again: the count is back up before anyone hears of it.
    expect(renders.slice(before)).toEqual([]);
    await act(async () => renderer.update(React.createElement(Probe, { agentId: "holders-1" })));
    await act(flush);
    expect(renders.at(-1)).toBe(false);
    await act(async () => renderer.unmount());
  });
});
