import React from "react";
import { describe, expect, it, vi } from "vitest";
import { readUserQuestions } from "../../client/tools/user-questions";
import { readCodexAsyncQuestions } from "../../client/tools/codex-questions";
import { classifyTool, type ToolCallView } from "../../client/tools/classify";
import { hostStacksRows, noteRowGap, resetHostRowGap } from "../../client/host-row-gap";
import {
  useCardPosition, hasEntryAfter, nextEntryIsRow, registerTimelineEntry, setCallProgressListenerForTests, useHasEntryAfter, useNextEntryIsRow, useTimelineEntry, useTimelineToolGroup, valueRichness, type ViewBox,
} from "../../client/timeline-order";

const regroupProbe = vi.hoisted(() => ({ read: undefined as ((entries: readonly object[]) => void) | undefined }));
vi.mock("../../client/tools/group", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../client/tools/group")>();
  return {
    ...original,
    groupAdjacentTools: <T extends { tool?: ToolCallView }>(entries: readonly T[]) => {
      regroupProbe.read?.(entries);
      return original.groupAdjacentTools(entries);
    },
  };
});

function observeTimestamps(entries: readonly object[], onRead: () => void): void {
  for (const entry of entries) {
    const at = Reflect.get(entry, "at");
    Object.defineProperty(entry, "at", { configurable: true, get: () => { onRead(); return at; } });
  }
}

await import("./helpers/quiet-renderer");
const { act, create } = await import("react-test-renderer");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Snapshot = ReturnType<typeof useTimelineToolGroup>;

interface ToolRow {
  key: string;
  callId: string;
  at: number;
  path?: string;
  settled?: boolean;
  stamp?: number;
  box?: ViewBox;
  measure?: () => ViewBox;
  output?: string;
  question?: string;
  questionData?: Record<string, unknown>;
}

async function mountTools(agentId: string, rows: ToolRow[]) {
  const snapshots = new Map<string, Snapshot>();
  const positions = new Map<string, string>();
  function Tool({ row }: { row: ToolRow }) {
    const box = row.box;
    const measure = row.measure;
    const view = React.useMemo(() => ({
      current: measure ? { getBoundingClientRect: measure } : box && { getBoundingClientRect: () => box },
    }), [box, measure]);
    const tool = React.useMemo<ToolCallView>(() => row.question ? classifyTool({
      name: "request_user_input_async", callId: row.callId, status: "completed",
      detail: { type: "plain_text", text: row.question }, questionData: row.questionData ?? readCodexAsyncQuestions(row.question),
    }) : ({
      id: row.callId, callId: row.callId, title: row.callId, tool: row.path ? "read" : "shell",
      filePath: row.path, status: row.settled ? "completed" : "running", output: row.output,
    }), [row]);
    positions.set(row.key, useCardPosition(agentId, view, true));
    snapshots.set(row.key, useTimelineToolGroup(agentId, row.at, tool, row.settled, view, true, row.stamp));
    return null;
  }
  let renderer!: ReturnType<typeof create>;
  const elements = (items: ToolRow[]) => React.createElement(React.Fragment, null,
    ...items.map((row) => React.createElement(Tool, { key: row.key, row })));
  await act(async () => { renderer = create(elements(rows)); });
  return { snapshots, positions, update: (items: ToolRow[]) => renderer.update(elements(items)), unmount: () => renderer.unmount() };
}

it("keeps a merged tool row's gap only while a reply boundary is next", async () => {
  const agent = "tool-before-boundary";
  const { snapshots, unmount } = await mountTools(agent, [
    { key: "head", callId: "head", path: "a.ts", at: 10 },
    { key: "tail", callId: "tail", path: "a.ts", at: 20 },
  ]);
  let forgetBoundary!: () => void;
  let forgetReply!: () => void;
  try {
    await act(async () => { forgetBoundary = registerTimelineEntry(agent, 40, "replyBoundary"); });
    expect(snapshots.get("head")?.boundaryBelow).toBe(true);
    await act(async () => { forgetReply = registerTimelineEntry(agent, 30, "reply"); });
    expect(snapshots.get("head")?.boundaryBelow).toBe(false);
  } finally {
    await act(async () => { unmount(); forgetReply?.(); forgetBoundary?.(); });
  }
});

it("finds the reply boundary below a tool with fractional column measurements", async () => {
  const agent = "fractional-boundary";
  const { snapshots, unmount } = await mountTools(agent, [
    { key: "tool", callId: "tool", at: 20, box: { left: 0.5, width: 500, top: 100, height: 40 } },
    { key: "other-pane", callId: "other", at: 30, box: { left: 600, width: 500, top: 120, height: 40 } },
  ]);
  let forget!: () => void;
  try {
    await act(async () => {
      forget = registerTimelineEntry(agent, 10, "replyBoundary", undefined, () => ({ left: 0, width: 499.75, top: 160, height: 40 }));
    });
    expect(snapshots.get("tool")?.boundaryBelow).toBe(true);
    expect(snapshots.get("other-pane")?.boundaryBelow).toBe(false);
  } finally {
    await act(async () => { unmount(); forget?.(); });
  }
});

it("finds the reply boundary closing an expanded turn below its indented rows", async () => {
  // Measured in the web client with turns collapsed: an expanded turn indents
  // its rows, while the reply closing it sits in the wider column outside.
  const agent = "expanded-turn-boundary";
  const { snapshots, unmount } = await mountTools(agent, [
    { key: "first", callId: "first", at: 20, settled: true, box: { left: 479, width: 783, top: 295, height: 26 } },
    { key: "second", callId: "second", at: 50, settled: true, box: { left: 479, width: 783, top: 635, height: 44 } },
  ]);
  const forget: Array<() => void> = [];
  try {
    await act(async () => {
      forget.push(registerTimelineEntry(agent, 10, "reply", "reply:a", () => ({ left: 479, width: 783, top: 269, height: 22 })));
      forget.push(registerTimelineEntry(agent, 30, "replyBoundary", "reply:b", () => ({ left: 458, width: 804, top: 337, height: 47 })));
      forget.push(registerTimelineEntry(agent, 40, "reply", "reply:c", () => ({ left: 479, width: 783, top: 609, height: 22 })));
      forget.push(registerTimelineEntry(agent, 60, "replyBoundary", "reply:d", () => ({ left: 458, width: 804, top: 683, height: 79 })));
    });
    expect(snapshots.get("first")?.boundaryBelow).toBe(true);
    expect(snapshots.get("second")?.boundaryBelow).toBe(true);
  } finally {
    await act(async () => { unmount(); for (const done of forget) done(); });
  }
});

it("uses the last copy of a merged run and the first strictly later kind in both panes", async () => {
  const agent = "neighbours-panes";
  const box = (left: number, top: number) => ({ left, top, width: 500, height: 40 });
  const { snapshots, unmount } = await mountTools(agent, [
    { key: "tail-right", callId: "tail", path: "a.ts", at: 30, stamp: 20, box: box(600, 200) },
    { key: "head-left", callId: "head", path: "a.ts", at: 10, box: box(0, 100) },
    { key: "head-right", callId: "head", path: "a.ts", at: 10, box: box(600, 100) },
    { key: "tail-left", callId: "tail", path: "a.ts", at: 20, box: box(0, 200) },
  ]);
  let forgetPrompt!: () => void;
  let forgetThought!: () => void;
  let forgetNotice!: () => void;
  let forgetEarlier!: () => void;
  const expectBoth = (anythingBelow: boolean, rowBelow: boolean) => {
    for (const key of ["head-left", "head-right"]) {
      expect(snapshots.get(key)).toMatchObject({ anythingBelow, rowBelow });
      expect(snapshots.get(key)?.group?.map((tool) => tool.callId)).toEqual(["head", "tail"]);
    }
    expect(snapshots.get("tail-right")?.group).toBeNull();
  };
  try {
    await act(async () => { forgetEarlier = registerTimelineEntry(agent, 25, "reply"); });
    expectBoth(false, false);
    await act(async () => {
      forgetNotice = registerTimelineEntry(agent, 40, "notice");
      forgetThought = registerTimelineEntry(agent, 40, "thought");
      forgetPrompt = registerTimelineEntry(agent, 40, "prompt");
    });
    expectBoth(true, false);
    await act(async () => forgetPrompt());
    expectBoth(true, true);
  } finally {
    await act(async () => { unmount(); forgetEarlier?.(); forgetNotice?.(); forgetThought?.(); forgetPrompt?.(); });
  }
});

it("counts an unkeyed tool after a merged run in the same millisecond", async () => {
  const agent = "neighbours-merged-tie";
  const { snapshots, unmount } = await mountTools(agent, [
    { key: "head", callId: "head", path: "a.ts", at: 10 },
    { key: "tail", callId: "tail", path: "a.ts", at: 10 },
  ]);
  let forget!: () => void;
  try {
    expect(snapshots.get("head")).toMatchObject({ anythingBelow: false, rowBelow: false });
    await act(async () => { forget = registerTimelineEntry(agent, 10, "tool"); });
    expect(snapshots.get("head")).toMatchObject({ anythingBelow: true, rowBelow: false });
  } finally {
    await act(async () => { unmount(); forget?.(); });
  }
});

it.each([false, true])("considers a same-time settled thought below a settled call (settled=%s)", async (settled) => {
  const agent = `neighbours-settled-${settled}`;
  const forget = registerTimelineEntry(agent, 10, "thought", "thought", () => ({ left: 0, top: 100, width: 500, height: 40 }));
  const { snapshots, unmount } = await mountTools(agent, [
    { key: "tool", callId: "tool", settled, at: 10, box: { left: 0, top: 20, width: 500, height: 40 } },
  ]);
  try {
    expect(snapshots.get("tool")).toMatchObject({ anythingBelow: settled, rowBelow: false });
  } finally {
    await act(async () => { unmount(); forget(); });
  }
});

it("orders a settled and a still-running call in the same millisecond by their views", async () => {
  const box = (top: number): ViewBox => ({ left: 0, top, width: 500, height: 40 });
  const { snapshots, unmount } = await mountTools("neighbours-mixed-status", [
    { key: "settled", callId: "settled", settled: true, at: 10, box: box(20) },
    { key: "running", callId: "running", at: 10, box: box(80) },
  ]);
  try {
    expect(snapshots.get("settled")).toMatchObject({ anythingBelow: true, rowBelow: false });
    expect(snapshots.get("running")).toMatchObject({ anythingBelow: false, rowBelow: false });
  } finally {
    await act(async () => unmount());
  }
});

it.each([
  { upper: 20, lower: 10, gap: 0 },
  { upper: 10, lower: 40, gap: -12 },
])("uses the drawn neighbour when a command completes out of order ($upper, $lower)", async ({ upper, lower, gap }) => {
  const agent = `command-order-${upper}`;
  const box = (top: number): ViewBox => ({ left: 0, top, width: 500, height: 26 });
  const forget = registerTimelineEntry(agent, 30, "reply", "reply:after", () => box(100 + 52 + gap + 16));
  const { snapshots, positions, unmount } = await mountTools(agent, [
    { key: "upper", callId: "upper", settled: true, at: upper, box: box(100) },
    { key: "lower", callId: "lower", settled: true, at: lower, box: box(126 + gap) },
  ]);
  try {
    expect(positions.get("upper")).toBe("first");
    expect(positions.get("lower")).toBe("last");
    expect(snapshots.get("upper")).toMatchObject({ anythingBelow: true, rowBelow: true });
    expect(snapshots.get("lower")).toMatchObject({ anythingBelow: true, rowBelow: false });
  } finally {
    await act(async () => { unmount(); forget(); });
  }
});

it("reads timestamps linearly after sorting many standalone runs", async () => {
  const count = 128;
  let reads = 0;
  let regroups = 0;
  regroupProbe.read = (entries) => {
    regroups++;
    // Start at grouping, after the sort. Counting reads rejects either full
    // scan without depending on hardware speed or a production counter.
    observeTimestamps(entries, () => { reads++; });
  };
  let unmount: (() => void) | undefined;
  try {
    const mounted = await mountTools("neighbours-scan-budget", Array.from({ length: count }, (_, index) => ({
      key: `call-${index}`, callId: `call-${index}`, at: index,
    })));
    unmount = mounted.unmount;
    expect(mounted.snapshots.size).toBe(count);
    expect(regroups).toBe(1);
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(12 * count);
  } finally {
    regroupProbe.read = undefined;
    await act(async () => unmount?.());
  }
});

it("reuses indexed positions across separate neighbour lookups", async () => {
  const agent = "lookup-scan-budget";
  const count = 128;
  let reads = 0;
  regroupProbe.read = (entries) => observeTimestamps(entries, () => { reads++; });
  const forget = Array.from({ length: count }, (_, index) => registerTimelineEntry(agent, index, "thought"));
  let mounted: Awaited<ReturnType<typeof mountTools>> | undefined;
  try {
    mounted = await mountTools(agent, [{ key: "tool", callId: "tool", at: count }]);
    nextEntryIsRow(agent, 0, "thought");
    reads = 0;
    for (let index = 0; index < count; index++) {
      expect(hasEntryAfter(agent, index, "thought")).toBe(true);
      expect(nextEntryIsRow(agent, index, "thought")).toBe(true);
    }
    expect(reads).toBeLessThan(12 * count);
  } finally {
    regroupProbe.read = undefined;
    await act(async () => { mounted?.unmount(); for (const remove of forget) remove(); });
  }
});

it("rechecks placement on rerender without remeasuring every tied item for every reader", async () => {
  const agent = "lookup-render-tie";
  const count = 24;
  const snapshots = new Map<number, boolean>();
  let placed = false;
  let measures = 0;
  const forget = Array.from({ length: count }, (_, index) => registerTimelineEntry(agent, 10, "thought", `thought-${index}`, () => {
    measures++;
    if (index === count - 1 && !placed) return null;
    return { left: 0, top: index * 100, width: 500, height: 40 };
  }));
  function Reader({ index }: { index: number }) {
    snapshots.set(index, useHasEntryAfter(agent, 10, "thought", `thought-${index}`));
    return null;
  }
  const readers = () => React.createElement(React.Fragment, null,
    ...Array.from({ length: count }, (_, index) => React.createElement(Reader, { key: index, index })));
  let renderer!: ReturnType<typeof create>;
  try {
    await act(async () => { renderer = create(readers()); });
    expect(snapshots.get(count - 1)).toBe(true);
    measures = 0;
    await act(async () => { renderer.update(readers()); });
    expect(measures).toBeLessThan(4 * count);

    // A hidden view can become measurable without any entry mounting or leaving.
    placed = true;
    await act(async () => { renderer.update(readers()); });
    expect(snapshots.get(count - 1)).toBe(false);
    expect(snapshots.get(0)).toBe(true);
  } finally {
    await act(async () => { renderer?.unmount(); for (const remove of forget) remove(); });
  }
});

it("measures an unplaced newest tie once per regroup and retries on the next regroup", async () => {
  const agent = "neighbours-unplaced";
  const { snapshots, unmount } = await mountTools(agent, Array.from({ length: 12 }, (_, index) => ({
    key: `call-${index}`, callId: `call-${index}`, settled: true, at: 10,
    box: { left: 0, top: index * 100, width: 500, height: 40 },
  })));
  let measurements = 0;
  let placed = false;
  let forget!: () => void;
  let forgetPrompt!: () => void;
  try {
    await act(async () => {
      forget = registerTimelineEntry(agent, 10, "thought", "thought", () => {
        measurements++;
        return placed ? { left: 0, top: 20, width: 500, height: 40 } : null;
      });
    });
    expect(measurements).toBe(1);
    expect(snapshots.get("call-11")).toMatchObject({ anythingBelow: true, rowBelow: false });
    placed = true;
    await act(async () => { forgetPrompt = registerTimelineEntry(agent, 5, "prompt"); });
    expect(measurements).toBe(2);
    expect(snapshots.get("call-11")).toMatchObject({ anythingBelow: false, rowBelow: false });
  } finally {
    await act(async () => { unmount(); forget?.(); forgetPrompt?.(); });
  }
});

it("shares an unplaced tie only across snapshots notified for the same agent", async () => {
  const agent = "lookup-unplaced";
  const count = 12;
  let measures = 0;
  function Reader({ index }: { index: number }) {
    useHasEntryAfter(agent, 10, "thought", `thought-${index}`);
    return null;
  }
  const forget = Array.from({ length: count }, (_, index) => registerTimelineEntry(agent, 10, "thought", `thought-${index}`, () => {
    measures++;
    return index === count - 1 ? null : { left: 0, top: index * 100, width: 500, height: 40 };
  }));
  let renderer!: ReturnType<typeof create>;
  let forgetOther!: () => void;
  let forgetPrompt!: () => void;
  try {
    await act(async () => {
      renderer = create(React.createElement(React.Fragment, null,
        ...Array.from({ length: count }, (_, index) => React.createElement(Reader, { key: index, index }))));
    });
    measures = 0;
    await act(async () => { forgetOther = registerTimelineEntry("lookup-unrelated", 20, "reply"); });
    expect(measures).toBe(0);
    await act(async () => { forgetPrompt = registerTimelineEntry(agent, 5, "prompt"); });
    expect(measures).toBe(count);
    expect(hasEntryAfter(agent, 10, "thought", "thought-0")).toBe(true);
    expect(hasEntryAfter(agent, 10, "thought", "thought-1")).toBe(true);
    expect(measures).toBe(count + 2);
    await act(async () => forgetPrompt());
    expect(measures).toBe(2 * count + 2);
  } finally {
    await act(async () => { renderer?.unmount(); for (const remove of forget) remove(); forgetOther?.(); forgetPrompt?.(); });
  }
});

it("notifies an existing reader when its agent's last item is replaced in the same batch", async () => {
  const agent = "lookup-replacement";
  let snapshot: readonly boolean[] = [];
  function Reader() {
    snapshot = [useHasEntryAfter(agent, 10, "reply"), useNextEntryIsRow(agent, 10, "reply")];
    return null;
  }
  const forgetFirst = registerTimelineEntry(agent, 5, "prompt");
  let forgetNext!: () => void;
  let renderer!: ReturnType<typeof create>;
  try {
    await act(async () => { renderer = create(React.createElement(Reader)); });
    expect(snapshot).toEqual([false, false]);
    await act(async () => { forgetFirst(); forgetNext = registerTimelineEntry(agent, 20, "thought"); });
    expect(snapshot).toEqual([true, true]);
    await act(async () => forgetNext());
    expect(snapshot).toEqual([false, false]);
  } finally {
    await act(async () => { renderer?.unmount(); forgetFirst(); forgetNext?.(); });
  }
});

it("probes unknown host spacing once after layout effects and before the ordinary snapshots", async () => {
  const agent = "probe-one-batch";
  let measured = 0;
  let gapInLayout: boolean | null | undefined;
  let gapWhenRowAppears: boolean | null | undefined;
  function Row({ index, step }: { index: number; step: number }) {
    const view = React.useMemo(() => ({ current: { getBoundingClientRect: () => {
      measured++;
      return { left: 0, top: index * step, width: 500, height: 40 };
    } } }), [index, step]);
    useTimelineEntry(agent, index, "thought", undefined, view);
    React.useLayoutEffect(() => { gapInLayout = hostStacksRows(); }, []);
    return null;
  }
  function Reader() {
    if (useNextEntryIsRow(agent, -1, "reply")) gapWhenRowAppears = hostStacksRows();
    return null;
  }
  const reader = React.createElement(Reader, { key: "reader" });
  const rows = (n: number, step: number) => React.createElement(React.Fragment, null, reader,
    ...Array.from({ length: n }, (_, index) => React.createElement(Row, { key: index, index, step })));
  let renderer!: ReturnType<typeof create>;
  resetHostRowGap();
  try {
    await act(async () => { renderer = create(rows(128, 100)); });
    expect(measured).toBe(128);
    expect(hostStacksRows()).toBeNull();
    // New registrations use the same batch as the ordinary spacing snapshots.
    await act(async () => { renderer.unmount(); });
    measured = 0;
    await act(async () => { renderer = create(rows(0, 40)); });
    await act(async () => { renderer.update(rows(2, 40)); });
    expect(gapInLayout).toBeNull();
    expect(gapWhenRowAppears).toBe(true);
    expect(measured).toBe(2);
  } finally {
    await act(async () => renderer?.unmount());
    resetHostRowGap();
  }
});

it("samples split calls together and reuses progress for unchanged result objects", async () => {
  const agent = "split-one-sample";
  const count = 8;
  const largeOutput = "sample-output-".repeat(10_000);
  let measures = 0;
  let serializations = 0;
  let evaluations = 0;
  setCallProgressListenerForTests(() => { evaluations++; });
  const stringify = JSON.stringify;
  const spy = vi.spyOn(JSON, "stringify").mockImplementation(((value: unknown, ...args: unknown[]) => {
    if (value && typeof value === "object" && "output" in value && typeof value.output === "string" &&
      value.output.startsWith("sample-output-")) serializations++;
    return Reflect.apply(stringify, JSON, [value, ...args]);
  }) as typeof JSON.stringify);
  const rows = Array.from({ length: count }, (_, index) => [false, true].map((duplicate) => ({
    key: `${index}-${duplicate}`,
    callId: `split-${index}`,
    at: index * 2 + Number(duplicate),
    settled: true,
    output: largeOutput,
    measure: () => {
      measures++;
      // The first pair's difference rounds to exactly 1 across zero.
      const left = index === 0 ? (duplicate ? 1 : -Number.EPSILON / 4) : (duplicate ? 0.9 : -0.05);
      return { left, top: index * 100, width: duplicate ? 500.3 : 499.5, height: duplicate ? 20 : 40 };
    },
  }))).flat();
  let mounted: Awaited<ReturnType<typeof mountTools>> | undefined;
  let forget!: () => void;
  resetHostRowGap();
  noteRowGap(16);
  try {
    mounted = await mountTools(agent, rows);
    expect(measures).toBe(2 * count);
    expect(serializations).toBe(0);
    expect(evaluations).toBe(2 * count);
    expect(mounted.snapshots.get("0-false")?.copiesBelow).toBe(1);
    expect(mounted.snapshots.get("0-true")?.group).toBeNull();

    await act(async () => { forget = registerTimelineEntry(agent, -1, "prompt"); });
    expect(evaluations).toBe(2 * count);
    const updated = [{ ...rows[0]!, output: `${largeOutput}more` }, ...rows.slice(1)];
    await act(async () => mounted!.update(updated));
    expect(serializations).toBe(0);
    expect(evaluations).toBe(2 * count + 1);
  } finally {
    setCallProgressListenerForTests(null);
    await act(async () => { mounted?.unmount(); forget?.(); });
    spy.mockRestore();
    resetHostRowGap();
  }
});

describe("valueRichness monotonicity and graph safety", () => {
  it("strictly increases when null fields are filled (e.g. exitCode null -> 0 or 1), numeric metrics grow in digits, or deeply nested tool inputs expand", async () => {
    const earlyRunning = { status: "running", durationMs: 9, input: { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: { m: "x" } } } } } } } } } } } } } };
    const laterDuration = { ...earlyRunning, durationMs: 1000 };
    const laterDeep = { status: "running", durationMs: 9, input: { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: { m: "expanded-payload" } } } } } } } } } } } } } };

    expect(valueRichness(laterDuration)).toBeGreaterThan(valueRichness(earlyRunning));
    expect(valueRichness(laterDeep)).toBeGreaterThan(valueRichness(earlyRunning));

    // Filling `exitCode: null -> 0` or `null -> 1` in a `worktree_setup` call strictly increases richness
    // AND wins real `useTimelineToolGroup` duplicate deduplication!
    const worktreeNull: ToolCallView = {
      id: "wt-1",
      callId: "wt-1",
      title: "Worktree setup",
      tool: "worktree_setup",
      status: "completed",
      worktree: {
        worktreePath: "/tmp/wt",
        branchName: "feat/x",
        log: "",
        commands: [{ index: 1, command: "npm ci", cwd: "/tmp/wt", log: "", status: "completed", exitCode: null }],
      },
    };
    const worktreeZero: ToolCallView = {
      ...worktreeNull,
      worktree: {
        ...worktreeNull.worktree!,
        commands: [{ ...worktreeNull.worktree!.commands[0]!, exitCode: 0 }],
      },
    };
    const worktreeFail: ToolCallView = {
      ...worktreeNull,
      worktree: {
        ...worktreeNull.worktree!,
        commands: [{ ...worktreeNull.worktree!.commands[0]!, exitCode: 1 }],
      },
    };
    expect(valueRichness(worktreeZero)).toBeGreaterThan(valueRichness(worktreeNull));
    expect(valueRichness(worktreeFail)).toBeGreaterThan(valueRichness(worktreeNull));

    // Combined command `status: "running" -> "failed"` (7 chars -> 6 chars!) + `exitCode: null -> 1` MUST ALSO strictly increase richness!
    const worktreeCmdRunning: ToolCallView = {
      ...worktreeNull,
      worktree: {
        ...worktreeNull.worktree!,
        commands: [{ ...worktreeNull.worktree!.commands[0]!, status: "running", exitCode: null }],
      },
    };
    const worktreeCmdFailed: ToolCallView = {
      ...worktreeNull,
      worktree: {
        ...worktreeNull.worktree!,
        commands: [{ ...worktreeNull.worktree!.commands[0]!, status: "failed", exitCode: 1 }],
      },
    };
    expect(valueRichness(worktreeCmdFailed)).toBeGreaterThan(valueRichness(worktreeCmdRunning));

    // Streaming arbitrary nested `input.status` character-by-character — BOTH `"running"` AND words passing through
    // terminal prefixes (`"error" -> "errored"`, `"done" -> "done_all"`, `"failed" -> "failed_retry"`) — MUST remain
    // strictly monotonic at every character!
    for (const word of ["running", "errored", "done_all", "failed_retry", "completed_ok"]) {
      // Test BOTH a plain `{ status }` object AND a shape-colliding `{ index: 1, command: "build", exitCode: null, status }` tool input!
      let prevPlain = valueRichness({ status: "" });
      let prevCommandShape = valueRichness({ index: 1, command: "build", exitCode: null, status: "" });
      for (let len = 1; len <= word.length; len++) {
        const prefix = word.slice(0, len);
        const nextPlain = valueRichness({ status: prefix });
        const nextCommandShape = valueRichness({ index: 1, command: "build", exitCode: null, status: prefix });
        expect(nextPlain).toBeGreaterThan(prevPlain);
        expect(nextCommandShape).toBeGreaterThan(prevCommandShape);
        prevPlain = nextPlain;
        prevCommandShape = nextCommandShape;
      }
    }

    // Mount duplicate rows for the same `callId` in `useTimelineToolGroup` (`old` has `exitCode: null`, `new` has `exitCode: 1`):
    // `old` MUST be marked `leftBehind` (group === null) while `new` wins and keeps the group!
    const groupSnaps = new Map<string, Snapshot>();
    function DupProbe({ rowKey, tool, top }: { rowKey: string; tool: ToolCallView; top: number }) {
      const view = React.useMemo(() => ({ current: { getBoundingClientRect: () => ({ left: 0, top, width: 500, height: 40 }) } }), [top]);
      groupSnaps.set(rowKey, useTimelineToolGroup("agent-wt-dup", 100, tool, true, view, true));
      return null;
    }
    let dupRenderer!: ReturnType<typeof create>;
    await act(async () => {
      dupRenderer = create(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(DupProbe, { key: "old", rowKey: "old", tool: worktreeNull, top: 20 }),
          React.createElement(DupProbe, { key: "new", rowKey: "new", tool: worktreeFail, top: 80 }),
        ),
      );
    });
    try {
      expect(groupSnaps.get("old")?.group).toBeNull();
      expect(groupSnaps.get("new")?.group).toHaveLength(1);
      expect(groupSnaps.get("new")?.group?.[0]?.worktree?.commands[0]?.exitCode).toBe(1);
    } finally {
      await act(async () => dupRenderer.unmount());
    }
  });

  it("evaluates shared-reference diamond DAGs, reference cycles, and 3,000-deep chains in linear time without stack overflow", () => {
    // 30-level binary diamond DAG (2^30 = 1B paths if shared nodes were re-traversed!)
    let dag: Record<string, unknown> = { leaf: "payload" };
    for (let i = 0; i < 30; i++) {
      dag = { left: dag, right: dag };
    }
    const t0 = performance.now();
    const dagScore = valueRichness(dag);
    expect(performance.now() - t0).toBeLessThan(50);
    expect(dagScore).toBeGreaterThan(0);

    // Direct cycle
    const cyclic: Record<string, unknown> = { name: "cycle" };
    cyclic.self = cyclic;
    expect(valueRichness(cyclic)).toBeGreaterThan(0);

    // 3,000-level single chain (exceeds typical recursive stack frame budget if recursive)
    let deep: Record<string, unknown> = { end: "ok" };
    for (let i = 0; i < 3_000; i++) deep = { next: deep };
    expect(valueRichness(deep)).toBeGreaterThan(0);

    // 5,000-element array where ONLY the final element grew (no step truncation!)
    const base5000 = { status: "running", items: Array.from({ length: 5_000 }, (_, i) => (i === 4_999 ? "short" : "x")) };
    const grown5000 = { status: "running", items: Array.from({ length: 5_000 }, (_, i) => (i === 4_999 ? "much-longer-final-result" : "x")) };
    expect(valueRichness(grown5000)).toBeGreaterThan(valueRichness(base5000));
  });
});

it("reunites a Codex question with its later answer even when history mounts in reverse", async () => {
  const ask = { key: "ask", callId: "q", at: 10, question: "Scope?\nBoth, Local, None" };
  const answer = { key: "answer", callId: "q", at: 20, question: "Scope?\nLocal" };
  const { snapshots, update, unmount } = await mountTools("question-history", [answer, ask]);
  try {
    const visible = () => [...snapshots.values()].flatMap((snapshot) => snapshot.group ?? []);
    expect(visible()).toHaveLength(1);
    expect(readUserQuestions(visible()[0]!)?.questions).toMatchObject([{
      options: [{ label: "Both" }, { label: "Local" }, { label: "None" }], selected: ["Local"], answer: "Local",
    }]);
    await act(async () => update([ask, { ...answer, question: "Scope?\nA much longer custom answer" }]));
    expect(visible()).toHaveLength(1);
    expect(readUserQuestions(visible()[0]!)?.questions[0]).toMatchObject({
      answer: "A much longer custom answer", selected: [], options: [{ label: "Both" }, { label: "Local" }, { label: "None" }],
    });
  } finally {
    await act(async () => unmount());
  }
});

it("uses structured Codex answers instead of inferring labels from comma-separated text", async () => {
  const questions = [{ id: "0", question: "Pick?", options: ["Red, Blue", "Green"] }];
  const { snapshots, unmount } = await mountTools("structured-history", [
    { key: "ask", callId: "q", at: 10, question: "Pick?\nRed, Blue, Green", questionData: { questions, status: "pending" } },
    { key: "answer", callId: "q", at: 20, question: "Pick?\nRed, Blue",
      questionData: { questions, status: "answered", answers: { "0": ["Red, Blue"] } } },
  ]);
  try {
    expect(snapshots.get("answer")?.group).toBeNull();
    expect(readUserQuestions(snapshots.get("ask")!.group![0]!)?.questions[0]).toMatchObject({
      options: [{ label: "Red, Blue" }, { label: "Green" }], selected: ["Red, Blue"],
    });
  } finally {
    await act(async () => unmount());
  }
});

it("clears anythingBelow when a newer-timestamped parallel tool row sits physically above the last tool row (#159)", async () => {
  const { snapshots, unmount } = await mountTools("parallel-timestamp-inversion", [
    // Earlier row physically (top: 100), but got a later timestamp (at: 300) from a tool update.
    { key: "upper", callId: "call-upper", at: 300, box: { left: 0, top: 100, width: 500, height: 40 } },
    // Physically last row (top: 200), but pinned an earlier arrival timestamp (at: 200).
    { key: "lower", callId: "call-lower", at: 200, box: { left: 0, top: 200, width: 500, height: 40 } },
  ]);
  try {
    expect(snapshots.get("lower")?.anythingBelow).toBe(false);
  } finally {
    await act(async () => unmount());
  }
});

it("still clears anythingBelow when both inverted rows are settled and a historical row prepends later, while keeping true for an unmounted newer settled row (I1)", async () => {
  const { snapshots, update, unmount } = await mountTools("settled-timestamp-inversion", [
    { key: "upper", callId: "call-upper", settled: true, at: 300, box: { left: 0, top: 100, width: 500, height: 40 } },
    { key: "lower", callId: "call-lower", settled: true, at: 200, box: { left: 0, top: 200, width: 500, height: 40 } },
  ]);
  try {
    expect(snapshots.get("lower")?.anythingBelow).toBe(false);
    // Mounting an older historical row later moves maxSequence away from `lower`,
    // yet `lower` is still physically last and must keep anythingBelow = false.
    await act(async () => update([
      { key: "history", callId: "call-history", settled: true, at: 100, box: { left: 0, top: 0, width: 500, height: 40 } },
      { key: "upper", callId: "call-upper", settled: true, at: 300, box: { left: 0, top: 100, width: 500, height: 40 } },
      { key: "lower", callId: "call-lower", settled: true, at: 200, box: { left: 0, top: 200, width: 500, height: 40 } },
    ]));
    expect(snapshots.get("lower")?.anythingBelow).toBe(false);
    expect(snapshots.get("history")?.anythingBelow).toBe(true);
    // When the newer settled row unmounts (virtualized scroll), newestSettled still preserves anythingBelow.
    await act(async () => update([
      { key: "lower", callId: "call-lower", settled: true, at: 200, box: { left: 0, top: 200, width: 500, height: 40 } },
    ]));
    expect(snapshots.get("lower")?.anythingBelow).toBe(true);
  } finally {
    await act(async () => unmount());
  }
});

it("clears anythingBelow even when settled inverted rows mount in reverse order (lower before upper, no DOM) (I1)", async () => {
  const { snapshots, unmount } = await mountTools("settled-reverse-mount-inversion", [
    // Mounts first (seq 1) with older timestamp (200) at physical bottom (top 200).
    { key: "lower", callId: "call-lower", settled: true, at: 200, box: { left: 0, top: 200, width: 500, height: 40 } },
    // Mounts second (seq 2) with newer timestamp (300) physically above (top 100).
    { key: "upper", callId: "call-upper", settled: true, at: 300, box: { left: 0, top: 100, width: 500, height: 40 } },
  ]);
  try {
    expect(snapshots.get("lower")?.anythingBelow).toBe(false);
  } finally {
    await act(async () => unmount());
  }
});

it("stays linear when rebuilding 128 measured tool rows (I3)", async () => {
  const items = Array.from({ length: 128 }, (_, index) => ({
    key: `perf-${index}`, callId: `perf-${index}`, at: 100 + index,
    box: { left: 0, top: index * 48, width: 500, height: 40 },
  }));
  const t0 = performance.now();
  const { snapshots, unmount } = await mountTools("measured-128-linear", items);
  try {
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(snapshots.get("perf-0")?.anythingBelow).toBe(true);
    expect(snapshots.get("perf-127")?.anythingBelow).toBe(false);
  } finally {
    await act(async () => unmount());
  }
});
