import React, { useState } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, TextInput: rn.TextInput };
});
import { FullConversationSwitch, SearchCoverageProvider, SearchInput } from "../../client/tasks/board/search-loading";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { useSearchFirstPrompts } from "../../client/tasks/data/search-first-prompts";
import { setConversationSearchLoader, useSearchConversations } from "../../client/tasks/data/search-conversations";
import { LANE_ORDER, type LaneId, type LaneModel } from "../../client/tasks/model";
import { sampleCards } from "../../client/tasks/sample-cards";
import type { ConversationSearchPage } from "../../shared/conversation-search";

let tree: TestRenderer.ReactTestRenderer | undefined;
beforeEach(() => { vi.useFakeTimers(); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { act(() => tree?.unmount()); tree = undefined; setConversationSearchLoader(null); vi.useRealTimers(); });
const nodes = (id: string) => tree!.root.findAll((node) => typeof node.type === "string" && node.props.testID === id);
/** SVG of the one custom icon on the search-mode switch. */
const switchIcons = () => nodes("search-full-conversation-toggle")[0]!.findAll((node) => typeof node.type === "string" && typeof node.props.icon?.svg === "string").map((node) => String(node.props.icon.svg));

describe("full conversation switch", () => {
  it("uses the latest eligibility when the initial query debounce ends", async () => {
    const warm = { ...sampleCards()[0]!, id: "target-task", autoReadTimeline: true };
    let card = warm;
    const api = {} as never;
    const load = vi.fn(async () => ({ match: "target", nextCursor: null, unavailable: false, error: null }));
    setConversationSearchLoader(load);
    function Probe() {
      const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: id === card.lane ? [card] : [], hasMore: false, loading: false }])) as Record<LaneId, LaneModel>;
      useSearchConversations(api, lanes, "target");
      return null;
    }
    act(() => { tree = TestRenderer.create(<Probe />); });
    card = { ...warm, closed: true };
    act(() => tree!.update(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(load).not.toHaveBeenCalled();
    card = warm;
    await act(async () => { tree!.update(<Probe />); });
    expect(load).toHaveBeenCalledOnce();
  });

  it("shows only an icon while retaining the full accessibility label", () => {
    const counts = { pending: 0, loaded: 0 };
    const status = { read: () => counts, subscribe: () => () => {}, prompt: () => ({ state: "idle" as const }) };
    act(() => { tree = TestRenderer.create(<SearchCoverageProvider status={status} query="" strings={BOARD_STRINGS.zh.searchCoverage} fullConversation={false} onFullConversationChange={() => {}} fullConversationLabel={BOARD_STRINGS.zh.fullConversationSearch} fullConversationShortLabel={BOARD_STRINGS.zh.fullConversationShort}>
      <FullConversationSwitch compact theme={{ colors: { accent: "blue", accentForeground: "white", surface0: "white", surface2: "gray", border: "gray", foregroundMuted: "gray" } } as never} />
    </SearchCoverageProvider>); });
    const toggle = nodes("search-full-conversation-toggle")[0]!;
    expect(toggle.props.accessibilityLabel).toBe("全文搜索");
    expect(toggle.findAll((node) => String(node.type) === "Text")).toHaveLength(0);
    expect(switchIcons()).toEqual([expect.stringContaining("M3 5h.01")]);
  });
  it.each(["en", "zh"] as const)("defaults off, toggles incrementally and releases results on clear (%s)", async (language) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const card = { ...sampleCards()[0]!, id: "target-task", closed: false, autoReadTimeline: true };
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: id === card.lane ? [card] : [], hasMore: false, loading: false }])) as Record<LaneId, LaneModel>;
    const refetch = vi.fn(async () => ({ error: null, entries: [{ item: { type: "user_message", text: "first prompt" } }] }));
    const api = { agents: { ref: () => ({ timeline: { refetch, subscribe: () => Object.assign(() => {}, { ready: Promise.resolve() }) } }) } } as never;
    let resolve!: (page: ConversationSearchPage) => void;
    const load = vi.fn(() => new Promise<ConversationSearchPage>((done) => { resolve = done; }));
    setConversationSearchLoader(load);
    let shown: ReadonlyMap<string, string> = new Map();
    let change!: (query: string) => void;
    function Probe() {
      const [full, setFull] = useState(false);
      const [query, setQuery] = useState("target");
      change = setQuery;
      const first = useSearchFirstPrompts(api, lanes, query, !full);
      const conversation = useSearchConversations(api, lanes, full ? query : "");
      const search = full ? conversation : first;
      shown = search.messages;
      return <SearchCoverageProvider status={search.status} query={query} strings={full ? BOARD_STRINGS[language].conversationSearchCoverage : BOARD_STRINGS[language].searchCoverage} fullConversation={full} onFullConversationChange={setFull} fullConversationLabel={BOARD_STRINGS[language].fullConversationSearch} fullConversationHint={BOARD_STRINGS[language].fullConversationHint(full)}>
        <SearchInput theme={{ colors: { foreground: "#111", foregroundMuted: "#777", surface0: "#fff", surface1: "#eee", surface2: "#ddd", accent: "blue", accentForeground: "white", border: "gray" } } as never} value={query} onChangeText={setQuery} iconSize={13} iconColor="#777777" />
        <FullConversationSwitch theme={{ colors: { accent: "blue", accentForeground: "white", surface0: "white", surface2: "gray", border: "gray", foregroundMuted: "gray" } } as never} />
      </SearchCoverageProvider>;
    }
    act(() => { tree = TestRenderer.create(<Probe />); });
    expect(nodes("search-full-conversation-toggle")[0]!.props.accessibilityState.selected).toBe(false);
    expect(nodes("search-full-conversation-toggle")[0]!.props.dataSet.bctip).toBe(BOARD_STRINGS[language].fullConversationHint(false));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(load).not.toHaveBeenCalled();
    expect(refetch).toHaveBeenCalledTimes(1);
    act(() => nodes("search-full-conversation-toggle")[0]!.props.onPress());
    expect(nodes("search-full-conversation-toggle")[0]!.props.accessibilityState.selected).toBe(true);
    expect(nodes("search-full-conversation-toggle")[0]!.props.dataSet.bctip).toBe(BOARD_STRINGS[language].fullConversationHint(true));
    expect(switchIcons()).toEqual([expect.stringContaining("M10.5 22H6")]);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(load).toHaveBeenCalledWith({ agentId: card.id, query: "target" });
    expect(nodes("search-spinner")).toHaveLength(1);
    await act(async () => { resolve({ match: "later target reply", nextCursor: null, unavailable: false, error: null }); });
    expect(shown.get(card.id)).toBe("later target reply");
    act(() => nodes("search-full-conversation-toggle")[0]!.props.onPress());
    // The full-conversation search released the first-prompt observation. Recheck before displaying it.
    expect(shown.has(card.id)).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(shown.get(card.id)).toBe("first prompt");
    expect(refetch).toHaveBeenCalledTimes(2);
    act(() => nodes("search-full-conversation-toggle")[0]!.props.onPress());
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    act(() => change(""));
    await act(async () => { resolve({ match: "late target", nextCursor: null, unavailable: false, error: null }); });
    expect(shown.size).toBe(0);
    expect(nodes("search-spinner")).toHaveLength(0);
  });
});
