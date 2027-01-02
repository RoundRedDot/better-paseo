import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore, type RefObject } from "react";
import type { ToolCallView } from "./tools/classify";
import { pairCodexQuestions } from "./tools/codex-questions";
import { groupAdjacentTools, toolGroupKey } from "./tools/group";
import { classifyRowGap, hostStacksRows, noteRowGap, useHostRowGapKnown } from "./host-row-gap";
import { isImmediatelyBeforeHostFooter } from "./components/host-footer-dom";

/**
 * What kind of plugin item sits where in the timeline.
 *
 * Paseo hangs the same 16pt gap under every plugin item. A tool or thought row
 * takes most of it back; a reply that wants to sit tighter above a tool row
 * than Paseo's own (`compactReplySpacing`) cannot do that blindly: the 16pt is
 * right above a prompt or another reply, and the host hands a renderer no
 * neighbours. So each
 * mounted item records its arrival time and kind here, and a row or reply asks
 * what arrived after it. Arrival order is timeline order, as for the tail
 * (`timeline-tail.ts`).
 *
 * Entries are kept per agent. The plugin's module is shared by every chat on
 * screen — a split pane, a tab kept mounted — and another agent's row is not
 * below this agent's reply however late it arrived. Pooled, a running agent
 * next door took the gap from the newest reply here, and its last line slid
 * under the composer.
 *
 * The daemon stamps each event as it dispatches it, to the millisecond, and
 * one model message — a thought, its reply, its tool calls — goes out in one
 * burst, so the items of a message often share a moment. Within a moment the
 * kind decides the order (`KIND_ORDER`): a message reads thought, then reply,
 * then tool calls. Counted as ambiguous, a thought kept its gap above the tool
 * call it led to until that call finished and took a later stamp.
 *
 * Replayed history breaks that rule. A provider that keeps no times of its own
 * (Grok, over ACP) has its whole history stamped as the daemon reloads it, in
 * one loop, so a call and the thought after it share a millisecond as often
 * as not, and the kind order put the thought above. Every call then kept its
 * gap and every thought gave its up: the rows read unevenly spaced. Complete
 * items (`settledKey`) that share a millisecond have no order in their stamps.
 * Below a moment that is not the newest there is always a later one, so only
 * the newest moment needs one: there the item drawn lowest keeps its gap and
 * the rest count as above it (`lowestTiedKey`). Calls sent together in one
 * message tie the same way, running or not: they share a stamp and a kind,
 * and counted as unordered, every one of them kept its gap. The host passes no
 * position, and mounting order runs newest-first in the native inverted list,
 * oldest-first on web, and restarts as cells scroll back into the window, so
 * the order comes from where each item is drawn.
 */
export type TimelineEntryKind = "prompt" | "thought" | "reply" | "notice" | "tool" | "replyBoundary";

/**
 * Order within one millisecond. A prompt opens its turn; a notice has no fixed
 * place in a message and ties with the reply, which leaves the pair ambiguous.
 */
const KIND_ORDER: Record<TimelineEntryKind, number> = {
  prompt: 0,
  thought: 1,
  reply: 2,
  replyBoundary: 2,
  notice: 2,
  tool: 3,
};

/** Thoughts, tool calls and checklists are rows; the rest are text. */
function isRow(kind: TimelineEntryKind): boolean {
  return kind === "thought" || kind === "tool";
}

export type CardPosition = "single" | "first" | "middle" | "last";

interface Entry {
  cardRef?: RefObject<unknown>;
  gapAbove?: boolean;
  at: number;
  order: number;
  row: boolean;
  /** True when Paseo 0.23+ stacks this item in its native tool sequence (0pt gap). */
  stacked: boolean;
  sequence: number;
  replyBoundary?: boolean;
  /**
   * The item's identity, given once it is complete; a call gives it only if
   * it was complete as its row mounted, since its stamp is its arrival.
   * Two settled items in one millisecond are unordered, as are two calls
   * (`callId`); the same key is the same item (itself, or its copy in
   * another pane).
   */
  settledKey?: string;
  /** A call's id. Two calls in one millisecond are unordered, finished or not. */
  callId?: string;
  /**
   * A call's time as the host holds it now, not its arrival (`at`): the host
   * moves it as the call updates. Every row drawing one host item has the same.
   */
  stamp?: number;
  questionGroup?: readonly ToolCallView[];
  /** Where the item is drawn, in the window; null when unknown. */
  measure?: () => ViewBox | null;
  /** The mounted host view when available (used for web DOM footer-order checks). */
  view?: () => unknown;
  tool?: ToolCallView;
  /**
   * Found below another row of its call in the same column (`hostDuplicates`).
   * Kept until it unmounts: hidden, it has no box left to measure.
   */
  duplicate?: boolean;
  /**
   * Hidden copies of this row's call right under it in its column, and the
   * row's height then: the row takes back the host's gap under each copy.
   */
  copiesBelow?: { count: number; height: number };
  /** Subscribers to this tool row's group (`useTimelineToolGroup`). */
  groupListeners?: Set<() => void>;
  /** A checklist (`useChecklistBelow`): a row that is not a call. */
  checklist?: boolean;
  /** True while a checklist takes back counted empty-sibling gaps. */
  takesEmptyGaps?: () => boolean;
  /** What sits under a checklist, kept by `toolSlots` like a run's. */
  checklistBelow?: { rowBelow: boolean; boundaryBelow: boolean };
}

/**
 * Consecutive file operations behind one header. `members` are the calls in
 * timeline order; `viewers` are the rows that draw the header: the first
 * member and its copies in other panes.
 */
interface ToolRun {
  calls: readonly ToolCallView[];
  members: Entry[];
  viewers: Entry[];
  anythingBelow: boolean;
  /** Whether the first item below the run's last member is a row (`nextEntryIsRow`). */
  rowBelow: boolean;
  boundaryBelow: boolean;
}

interface ToolSlot {
  run: ToolRun;
  index: number;
}

interface AgentTimeline {
  cardPositions?: Map<RefObject<unknown>, CardPosition>;
  agentId: string;
  entries: Set<Entry>;
  /** Groups as last computed; rebuilt on first read once `stale`. */
  slots: Map<Entry, ToolSlot>;
  stale: boolean;
  /** Rows left behind by a newer row of their call (`leftBehind`), as of the last rebuild. */
  superseded: Set<Entry>;
  /** Call ids mounted more than once, as of the last rebuild. */
  repeated: Set<string>;
  /** Neighbour queries over the mounted entries, excluding the last known superseded rows. */
  lookup?: TimelineLookup;
  /** `lowestTiedKey` for the moment it was last asked about, until an item mounts or unmounts. */
  lowest?: { at: number; key: string | null };
  /** Copies of one tied item that could not be placed on the last scan. */
  unplacedTie?: { at: number; entries: Entry[] };
  /** Mounted views already verified to sit above a specific mounted next entry. */
  verifiedBelow?: WeakMap<object, WeakSet<Entry>>;
}

// A streamed result replaces its ToolCallView, so earlier views can keep their score.
const toolProgress = new WeakMap<ToolCallView, [number, number]>();

let progressListener: (() => void) | null = null;

/** Test-only observer for uncached `callProgress` evaluations. */
export function setCallProgressListenerForTests(listener: (() => void) | null): void {
  progressListener = listener;
}

/**
 * Iterative `O(#unique_nodes + #edges)` payload richness scorer:
 * - Never copies or escapes large strings (unlike `JSON.stringify`, which allocates 140 KB+ strings per split call).
 * - Iterative explicit stack prevents JS call-stack overflow on arbitrarily deep single chains.
 * - Permanent `visited` set per evaluation prevents exponential blowup on shared-reference DAGs and cycles without truncating large arrays/objects.
 * - Numeric formatted digit length ensures numeric growth (e.g. `durationMs` 9 -> 1000) increases the score.
 */
export function valueRichness(value: unknown): number {
  // Purely monotonic structural richness:
  // - `null` / `undefined` score `0` (unfilled placeholders), strictly below any concrete scalar (`>= 2` for strings,
  //   `>= 4` for numbers `3 + String(n).length` and booleans `4`/`5`).
  // - Every string scores `2 + s.length`, strictly increasing by `+1` for EVERY streamed character on ALL objects
  //   (regardless of field names or record shape!), while `status: "running" -> "failed"` (-1 char) paired with
  //   `exitCode: null -> 1` (`0 -> +4`) still strictly increases by `+3`!
  if (value === null) return 0;
  if (value === undefined) return 0;
  if (typeof value === "string") return 2 + value.length;
  if (typeof value === "number") return 3 + String(value).length;
  if (typeof value === "boolean") return value ? 4 : 5;
  if (typeof value !== "object") return 2;

  const visited = new Set<object>();
  const stack: unknown[] = [value];
  let total = 0;

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === null || current === undefined) {
      continue;
    }
    if (current === undefined) continue;
    if (typeof current === "string") {
      total += 2 + current.length;
      continue;
    }
    if (typeof current === "number") {
      total += 3 + String(current).length;
      continue;
    }
    if (typeof current === "boolean") {
      total += current ? 4 : 5;
      continue;
    }
    if (typeof current !== "object") {
      total += 2;
      continue;
    }
    if (visited.has(current)) {
      total += 1;
      continue;
    }
    visited.add(current);
    total += 2;
    if (Array.isArray(current)) {
      total += current.length;
      for (let i = current.length - 1; i >= 0; i -= 1) {
        stack.push(current[i]);
      }
    } else {
      const record = current as Record<string, unknown>;
      const keys = Object.keys(record);
      for (let i = keys.length - 1; i >= 0; i -= 1) {
        const key = keys[i]!;
        const v = record[key];
        if (v !== undefined) {
          total += 3 + key.length;
          stack.push(v);
        }
      }
    }
  }
  return total;
}


/**
 * Settled before running, then the more the call has to say. A call only
 * gains: a status settles, a detail fills in, output grows.
 */
function callProgress(tool: ToolCallView): [number, number] {
  let progress = toolProgress.get(tool);
  if (!progress) {
    progressListener?.();
    progress = [tool.status === "running" ? 0 : 1, valueRichness(tool)];
    toolProgress.set(tool, progress);
  }
  return progress;
}

function pairedQuestion(list: Entry[]): ToolCallView | undefined {
  if (!list.every(({ tool }) => tool?.name === "request_user_input_async")) return undefined;
  const ordered = [...list].sort((a, b) => a.stamp! - b.stamp!);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;
  if (first.stamp === last.stamp) return undefined;
  const prompt = first.tool!;
  const answer = last.tool!;
  if (!answer.questionData) return undefined;
  if (!answer.questionData.codexPlainText) return answer;
  if (!prompt.questionData?.codexPlainText || !prompt.text || !answer.text) return undefined;
  if (answer.questionData.status === "dismissed") return answer;
  const questionData = pairCodexQuestions(prompt.text, answer.text);
  return questionData ? { ...answer, questionData } : undefined;
}

/**
 * Rows of a call that another row of the same call has moved past.
 *
 * The host can split one call over two rows: an early update lands in one,
 * the rest in another, and the first stays as it was, a bare "Agent" or a
 * command still waiting for output, running for good. Both carry the call's
 * id, so they also opened and closed together. A copy in another pane is the
 * same row drawn twice and carries the same call, so it is never behind; a
 * row behind another of its id is the one left over, and is not drawn.
 */
function leftBehind(
  entries: Iterable<Entry>,
  measured?: Map<Entry, ViewBox | null>,
): { superseded: Set<Entry>; repeated: Set<string> } {
  const byId = new Map<string, Entry[]>();
  for (const entry of entries) {
    entry.copiesBelow = undefined;
    entry.questionGroup = undefined;
    const id = entry.tool?.callId;
    if (!id) continue;
    const list = byId.get(id);
    if (list) list.push(entry);
    else byId.set(id, [entry]);
  }
  const superseded = new Set<Entry>();
  const repeated = new Set<string>();
  const splitCalls = new Set<string>();
  for (const [id, list] of byId) {
    if (list.length < 2) continue;
    repeated.add(id);
    const question = pairedQuestion(list);
    if (question) {
      // Keep the question in its original slot, even for a longer custom answer.
      const earliest = Math.min(...list.map((entry) => entry.stamp!));
      for (const entry of list) {
        if (entry.stamp !== earliest) superseded.add(entry);
        else entry.questionGroup = [question];
      }
      continue;
    }
    const progress = list.map((entry) => callProgress(entry.tool!));
    const best = progress.reduce((top, value) => (value[0] - top[0] || value[1] - top[1]) > 0 ? value : top);
    list.forEach((entry, index) => {
      const own = progress[index]!;
      if (own[0] < best[0] || (own[0] === best[0] && own[1] < best[1])) superseded.add(entry);
    });
    const copies = hostDuplicates(list.filter((entry) => !superseded.has(entry)), measured);
    for (const entry of copies) superseded.add(entry);
    if (copies.length > 0) splitCalls.add(id);
  }
  if (splitCalls.size > 0) countCopiesBelow(splitCalls, entries, measured);
  return { superseded, repeated };
}

/**
 * Rows of one call that say the same and sit in one column: every one but
 * the topmost.
 *
 * The host stamps each event's turn on its newest item, even when the event
 * updated an older one. A background call from an earlier turn that reports
 * during this one relabels the newest call; that call's next update no longer
 * finds its item and appends a second one with the same id. The copies say the
 * same, so only where they sit tells them from a copy in another pane: one
 * column is one list. The topmost keeps the call's place in the turn. A row
 * that cannot be measured (a hidden pane, not laid out yet) is left alone.
 *
 * On a phone one column is not always one list: every chat there is as wide as
 * the screen, so a second list of the same chat (a screen kept mounted under
 * the one shown) sits in the same column. The appended copy is a new host item
 * with the time of the event that made it, while one item drawn in two lists
 * carries one time (`sameItem`), so the two lists keep their rows. Read as
 * copies, the row in the list on screen was hidden whenever the other list had
 * placed its row first, as rows arriving after a reconnect do, and each hidden
 * row left the host's 16pt gap behind.
 */
function hostDuplicates(tied: Entry[], measured?: Map<Entry, ViewBox | null>): Entry[] {
  if (tied.length < 2) return [];
  // A row hidden for one that turns out to be its own item draws again.
  for (const entry of tied) {
    if (entry.duplicate && tied.every((other) => other === entry || other.duplicate || sameItem(other, entry))) {
      entry.duplicate = false;
    }
  }
  const kept: { entry: Entry; box: ViewBox }[] = [];
  const placed = tied
    .filter((entry) => !entry.duplicate)
    .map((entry) => ({ entry, box: measureEntry(entry, measured) }))
    .filter((row): row is { entry: Entry; box: ViewBox } => row.box !== null && row.box.height > 0)
    .sort((a, b) => a.box.top - b.box.top);
  for (const row of placed) {
    const { entry, box } = row;
    const below = kept.some((other) => !sameItem(other.entry, entry) &&
      Math.abs(other.box.left - box.left) <= 1 && Math.abs(other.box.width - box.width) <= 1);
    if (below) entry.duplicate = true;
    else kept.push(row);
  }
  // With every copy hidden, none is left to draw the call.
  if (tied.every((entry) => entry.duplicate)) for (const entry of tied) entry.duplicate = false;
  return tied.filter((entry) => entry.duplicate);
}

/** One host item drawn in two lists: rows of one call with the same host time. */
function sameItem(a: Entry, b: Entry): boolean {
  return a.stamp !== undefined && a.stamp === b.stamp;
}

function columnCell(coordinate: number): number {
  // A difference can round down to 1 across zero. Use wider cells, then
  // apply the original one-point comparison to the candidates.
  return Math.floor(coordinate / 2);
}

/**
 * The host hangs its gap under every item, a hidden copy too, so a copy left
 * a blank gap in the list. A row drawing the call takes back the gaps of the
 * hidden copies right under it, before any other item of its column; a copy
 * with something between them is not beside it.
 */
function countCopiesBelow(splitCalls: Set<string>, entries: Iterable<Entry>, measured?: Map<Entry, ViewBox | null>): void {
  const placed: { entry: Entry; box: ViewBox }[] = [];
  for (const entry of entries) {
    const box = measureEntry(entry, measured);
    if (box) placed.push({ entry, box });
  }
  placed.sort((a, b) => a.box.top - b.box.top || a.box.height - b.box.height);
  // Keep the exact column tolerance when coordinates lie across a cell edge.
  // Each cell holds indexes in the same order as `placed`.
  const cells = new Map<string, number[]>();
  placed.forEach(({ box }, index) => {
    const key = `${columnCell(box.left)},${columnCell(box.width)}`;
    const indexes = cells.get(key);
    if (indexes) indexes.push(index);
    else cells.set(key, [index]);
  });
  for (const own of placed) {
    const id = own.entry.tool?.callId;
    if (!id || !splitCalls.has(id) || own.entry.duplicate || own.box.height === 0) continue;
    const left = columnCell(own.box.left);
    const width = columnCell(own.box.width);
    const nearby: { indexes: number[]; cursor: number }[] = [];
    for (const x of [-1, 0, 1]) {
      for (const w of [-1, 0, 1]) {
        const indexes = cells.get(`${left + x},${width + w}`);
        if (!indexes || nearby.some((cell) => cell.indexes === indexes)) continue;
        // A row at the same top counts even if it sorts before `own`.
        const cursor = lowerBound(indexes.length, (i) => placed[indexes[i]!]!.box.top >= own.box.top);
        nearby.push({ indexes, cursor });
      }
    }
    let count = 0;
    for (;;) {
      let next: typeof nearby[number] | undefined;
      let index = placed.length;
      for (const cell of nearby) {
        const candidate = cell.indexes[cell.cursor];
        if (candidate !== undefined && candidate < index) {
          index = candidate;
          next = cell;
        }
      }
      if (!next) break;
      next.cursor++;
      const other = placed[index]!;
      if (other === own) continue;
      if (Math.abs(other.box.left - own.box.left) > 1 || Math.abs(other.box.width - own.box.width) > 1) continue;
      if (!other.entry.duplicate || other.entry.tool?.callId !== id) break;
      count++;
    }
    if (count > 0) own.entry.copiesBelow = { count, height: own.box.height };
  }
}

/** The items on screen: every mounted one but the rows left behind. */
function* drawn(timeline: AgentTimeline): Iterable<Entry> {
  for (const entry of timeline.entries) if (!timeline.superseded.has(entry)) yield entry;
}

const timelines = new Map<string, AgentTimeline>();

/**
 * The newest arrival among complete items each agent has drawn, kept after
 * they unmount. The native list is virtualized: the item below a row
 * unmounts once it scrolls about two screens away, and judged by the mounted
 * items alone the row then had nothing below it. Every row at the edge of
 * the mounted window flipped its bottom gap each time the list mounted or
 * unmounted its neighbour, so it redrew and changed height while the reader
 * scrolled, and the list re-laid out every row after it. A complete item
 * stays in the timeline, so a row older than one has something below it
 * whether or not it is mounted. Items still streaming do not count: they can
 * be replaced, and the newest row must keep its gap above the composer.
 */
const newestSettled = new Map<string, Array<{ key: string; at: number }>>();
/** Distinct items kept per agent: enough to look past a run's own members. */
const SETTLED_KEPT = 4;

/**
 * Where each complete item of each agent sits and whether it is a row, in
 * place order, kept after it unmounts and dropped once the chat leaves the
 * screen (as `newestSettled`). A reply or thought asks what comes right after
 * it (`nextEntryIsRow`), and that item is often the one the list unmounted.
 */
const settledPlaces = new Map<string, { keys: Set<string>; places: Position[] }>();

function notePlace(agentId: string, key: string, entry: Entry): void {
  let history = settledPlaces.get(agentId);
  if (!history) settledPlaces.set(agentId, history = { keys: new Set(), places: [] });
  const { keys, places } = history;
  if (keys.has(key)) return;
  keys.add(key);
  const place = { at: entry.at, order: entry.order, row: entry.row, stacked: entry.stacked, replyBoundary: entry.replyBoundary };
  places.splice(lowerBound(places.length, (i) => compare(places[i]!, place) > 0), 0, place);
}

/** The first complete item's place strictly after `self`, mounted or not; null when none is known. */
function nextSettledPlace(agentId: string, self: { at: number; order: number }): Position | null {
  const places = settledPlaces.get(agentId)?.places;
  if (!places) return null;
  const index = lowerBound(places.length, (i) => compare(places[i]!, self) > 0);
  const first = places[index];
  if (!first) return null;
  let row = true;
  let stacked = true;
  let replyBoundary = true;
  for (let i = index; i < places.length && compare(places[i]!, first) === 0; i++) {
    row &&= places[i]!.row;
    stacked &&= places[i]!.stacked;
    replyBoundary &&= places[i]!.replyBoundary === true;
  }
  return { at: first.at, order: first.order, row, stacked, replyBoundary };
}

function noteSettled(agentId: string, entry: Entry): void {
  const key = entry.callId ?? entry.settledKey;
  if (entry.settledKey === undefined || key === undefined) return;
  notePlace(agentId, key, entry);
  const kept = newestSettled.get(agentId) ?? [];
  const known = kept.find((item) => item.key === key);
  if (known) known.at = Math.max(known.at, entry.at);
  else kept.push({ key, at: entry.at });
  kept.sort((a, b) => b.at - a.at);
  newestSettled.set(agentId, kept.slice(0, SETTLED_KEPT));
}

/**
 * True when a complete item of this agent other than `own` (the row's own
 * call, its copies and the rest of its run) arrived after `at`, mounted or
 * not. False when that is unknown: the mounted items then decide.
 */
function settledAfter(agentId: string, at: number, own: ReadonlySet<string>): boolean {
  for (const item of newestSettled.get(agentId) ?? []) {
    if (own.has(item.key)) continue;
    return at < item.at;
  }
  return false;
}

/**
 * Like `settledAfter`, but ignores items that are still mounted right now:
 * mounted items have live geometry in `ordered`, whereas only unmounted items
 * (scrolled out of a virtualized window) must rely on `newestSettled`.
 */
function unmountedSettledAfter(
  agentId: string,
  at: number,
  own: ReadonlySet<string>,
  mountedKeys: ReadonlySet<string>,
): boolean {
  for (const item of newestSettled.get(agentId) ?? []) {
    if (own.has(item.key) || mountedKeys.has(item.key)) continue;
    return at < item.at;
  }
  return false;
}
const listeners = new Map<string, Set<() => void>>();
const pendingTimelines = new Set<AgentTimeline>();
const pendingAgents = new Set<string>();
const pendingGapProbes = new Set<string>();
let batchTieMeasurements: Map<AgentTimeline, { at: number; key: string | null }> | undefined;
let batchViewBoxes: Map<object, ViewBox | null> | undefined;
let batchEntryBoxes: Map<Entry, ViewBox | null> | undefined;
let notificationPending = false;

function measureEntry(entry: Entry, local?: Map<Entry, ViewBox | null>): ViewBox | null {
  if (local?.has(entry)) return local.get(entry)!;
  if (batchEntryBoxes?.has(entry)) {
    const cached = batchEntryBoxes.get(entry)!;
    local?.set(entry, cached);
    return cached;
  }
  const box = entry.measure?.() ?? null;
  local?.set(entry, box);
  batchEntryBoxes?.set(entry, box);
  return box;
}

function hasDomFooterCheck(view: unknown): boolean {
  return typeof (view as { closest?: unknown } | null)?.closest === "function";
}
let sequence = 0;

/** The snapshot of a `rowBelow` the row does not follow. */
const notFollowed = () => false;

/** Negative when `a` sits above `b`, zero when their order is unknown. */
function compare(a: { at: number; order: number }, b: { at: number; order: number }): number {
  return a.at - b.at || a.order - b.order;
}

function lowerBound(length: number, matches: (index: number) => boolean): number {
  let first = 0;
  let end = length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (matches(middle)) end = middle;
    else first = middle + 1;
  }
  return first;
}

type Tie = Pick<Entry, "at" | "settledKey" | "callId">;

/** What names an item among those it ties with; the same key is the same item. */
function tieKey(entry: Tie): string | undefined {
  return entry.settledKey ?? entry.callId;
}

/**
 * Two different items in one millisecond that their stamps do not order:
 * both settled, or two calls.
 */
function unordered(a: Tie, b: Tie): boolean {
  if (a.at !== b.at) return false;
  const both = (a.settledKey !== undefined && b.settledKey !== undefined) || (a.callId !== undefined && b.callId !== undefined);
  return both && tieKey(a) !== tieKey(b);
}

/**
 * The key of the tied item drawn lowest at `at`, the newest moment; null
 * when one of them cannot be placed in any pane, and every tied item then
 * counts as having one below it. With the chat in two panes the lowest copy
 * overall is the lowest item of its own pane, so its key names the same item
 * in both.
 * Items keep their order on screen, so the answer holds until one mounts or
 * unmounts, however the list scrolls; an unplaced one is asked again.
 */
function lowestTiedKey(timeline: AgentTimeline, at: number, measured?: Map<Entry, ViewBox | null>): string | null {
  if (timeline.lowest?.at === at) return timeline.lowest.key;
  const boxOf = (entry: Entry) => measureEntry(entry, measured);
  // One missing key is enough to keep the tie unresolved. Recheck its copies
  // on every read so a view becoming measurable needs no timeline update.
  const missing = timeline.unplacedTie;
  if (missing?.at === at && missing.entries.every((entry) => boxOf(entry) === null)) return null;
  timeline.unplacedTie = undefined;
  let key: string | null = null;
  let lowest = -Infinity;
  const placed = new Set<string>();
  const unplaced = new Map<string, Entry[]>();
  for (const entry of drawn(timeline)) {
    const own = tieKey(entry);
    if (entry.at !== at || own === undefined) continue;
    const box = boxOf(entry);
    const y = box === null ? null : box.top + box.height / 2;
    if (y === null) {
      const copies = unplaced.get(own);
      if (copies) copies.push(entry);
      else unplaced.set(own, [entry]);
      continue;
    }
    placed.add(own);
    if (y > lowest) {
      lowest = y;
      key = own;
    }
  }
  // A copy in a hidden pane has no size; the copy on screen places it.
  let fewestCopies: Entry[] | undefined;
  for (const [own, copies] of unplaced) {
    if (!placed.has(own) && (!fewestCopies || copies.length < fewestCopies.length)) fewestCopies = copies;
  }
  if (fewestCopies) {
    timeline.unplacedTie = { at, entries: fewestCopies };
    return null;
  }
  if (key !== null) timeline.lowest = { at, key };
  return key;
}

/** Retry unplaced entries on the next notification or an independent read. */
function lowestTiedKeyForRead(timeline: AgentTimeline, at: number): string | null {
  const measured = batchTieMeasurements?.get(timeline);
  if (measured?.at === at) return measured.key;
  const key = lowestTiedKey(timeline, at);
  batchTieMeasurements?.set(timeline, { at, key });
  return key;
}

export interface ViewBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The box of a mounted view, read at once. Fabric measures from the committed
 * tree in the call, transforms included, so the inverted list reads as drawn;
 * the web view is a DOM element. Anything that answers later (the old
 * architecture), or a view in a hidden pane (no size), leaves the item
 * unplaced.
 */
export function viewBox(view: unknown): ViewBox | null {
  const node = view as {
    getBoundingClientRect?: () => { left?: number; top: number; width: number; height: number };
    measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
  } | null;
  if (!node) return null;
  if (batchViewBoxes?.has(node)) return batchViewBoxes.get(node)!;
  let measured: ViewBox | null = null;
  if (typeof node.getBoundingClientRect === "function") {
    const box = node.getBoundingClientRect();
    if (box.width !== 0 || box.height !== 0) {
      measured = { left: box.left ?? 0, top: box.top, width: box.width, height: box.height };
    }
  } else {
    node.measureInWindow?.((left, top, width, height) => {
      if (width !== 0 || height !== 0) measured = { left, top, width, height };
    });
  }
  batchViewBoxes?.set(node, measured);
  return measured;
}

/** The centre's y of `viewBox`. */
export function viewCentre(view: unknown): number | null {
  const box = viewBox(view);
  return box === null ? null : box.top + box.height / 2;
}

/**
 * Measures the space between this agent's rows until the host's row gap is
 * known (`host-row-gap.ts`). Rows are paired as drawn, one under the other in
 * the same column, so a chat in two panes pairs each pane's rows. A merged
 * header can measure its first empty member before reclaiming member gaps.
 *
 * Two rows of one call say nothing about the host: a copy the host appended
 * is drawn until the next regroup hides it, and its row may already take
 * back the gap of an earlier copy, so the pair can touch on a spacing host.
 * Read as a stacking host, every row in the app lost its take-back.
 */
interface DomProbeNode {
  closest?(selector: string): DomProbeNode | null;
  compareDocumentPosition?(other: unknown): number;
  contains?(other: unknown): boolean;
  querySelectorAll?(selector: string): ArrayLike<DomProbeNode>;
  getBoundingClientRect(): { height: number };
}

const DOM_FOLLOWING = 4;

/**
 * On web, skips row pairs separated by a visible host row or turn footer that
 * the plugin did not register (an ordinary prompt, a collapsed turn summary,
 * a completed turn footer, or an unclaimed item).
 */
function hasVisibleDomContentBetween(aboveView: unknown, belowView: unknown): boolean {
  const above = aboveView as Partial<DomProbeNode> | null;
  const below = belowView as Partial<DomProbeNode> | null;
  if (typeof above?.closest !== "function" || typeof below?.closest !== "function" ||
    typeof above.compareDocumentPosition !== "function") return false;
  const aboveRow = above.closest("[data-history-row-id]");
  const belowRow = below.closest("[data-history-row-id]");
  const scope = above.closest('[data-testid="agent-chat-scroll"]');
  if (!aboveRow || !belowRow || !scope || typeof scope.querySelectorAll !== "function") return false;
  const between = (first: DomProbeNode, target: DomProbeNode, second: DomProbeNode) =>
    target !== first && target !== second &&
    !first.contains?.(target) && !second.contains?.(target) &&
    ((first.compareDocumentPosition?.(target) ?? 0) & DOM_FOLLOWING) !== 0 &&
    ((target.compareDocumentPosition?.(second) ?? 0) & DOM_FOLLOWING) !== 0;
  for (const row of Array.from(scope.querySelectorAll("[data-history-row-id]"))) {
    if (between(aboveRow, row, belowRow) && row.getBoundingClientRect().height > 1) return true;
  }
  for (const footer of Array.from(scope.querySelectorAll('[data-testid="turn-footer"]'))) {
    if (between(above as DomProbeNode, footer, below as DomProbeNode) && footer.getBoundingClientRect().height > 1) {
      return true;
    }
  }
  return false;
}

export function probeRowGap(agentId: string): void {
  if (hostStacksRows() !== null) return;
  const timeline = timelines.get(agentId);
  if (!timeline) return;
  const placed: { entry: Entry; box: ViewBox }[] = [];
  const nonStacked: Entry[] = [];
  for (const entry of timeline.entries) {
    if (!entry.stacked) {
      nonStacked.push(entry);
      continue;
    }
    const box = measureEntry(entry);
    if (!box) continue;
    if (box.height > 0) {
      placed.push({ entry, box });
      continue;
    }
    if (!entry.tool) continue;
    const slot = toolSlots(timeline).get(entry);
    if (slot?.index !== 1 || slot.run.members[1] !== entry) continue;
    const head = slot.run.members[0]!;
    if (!head.stacked || head.copiesBelow) continue;
    const header = measureEntry(head);
    if (!header || header.height <= 0 || Math.abs(header.left - box.left) > 1 || Math.abs(header.width - box.width) > 1) continue;
    noteRowGap(box.top - (header.top + header.height));
    if (hostStacksRows() !== null) return;
  }
  if (placed.length < 2) return;
  placed.sort((a, b) => a.box.left - b.box.left || a.box.width - b.box.width || a.box.top - b.box.top);
  for (let index = 1; index < placed.length; index++) {
    const above = placed[index - 1]!;
    const below = placed[index]!;
    if (Math.abs(above.box.left - below.box.left) > 1 || Math.abs(above.box.width - below.box.width) > 1) continue;
    const call = above.entry.tool?.callId;
    if (above.entry.copiesBelow || (call !== undefined && call === below.entry.tool?.callId)) continue;
    if (mergesMembers(timeline, above.entry)) continue;
    if (above.entry.takesEmptyGaps?.() || below.entry.takesEmptyGaps?.()) continue;
    const first = compare(above.entry, below.entry) <= 0 ? above.entry : below.entry;
    const second = first === above.entry ? below.entry : above.entry;
    if (nonStacked.some((other) => compare(first, other) <= 0 && compare(other, second) <= 0)) continue;
    if (hasVisibleDomContentBetween(above.entry.view?.(), below.entry.view?.())) continue;
    noteRowGap(below.box.top - (above.box.top + above.box.height));
    if (hostStacksRows() !== null) return;
  }
}

/** Whether `entry` draws a merged row, whose other members draw nothing. */
function mergesMembers(timeline: AgentTimeline, entry: Entry): boolean {
  const slot = toolSlots(timeline).get(entry);
  return slot !== undefined && slot.index === 0 && slot.run.members.length > 1;
}

function queueRowGapProbe(agentId: string): void {
  if (hostStacksRows() !== null) return;
  pendingGapProbes.add(agentId);
  publish();
}

/** Re-probes once layout gives previously zero-sized views real boxes, then detaches. */
function useGapProbeLayout(agentId: string, enabled: boolean): (() => void) | undefined {
  const known = useHostRowGapKnown();
  const onLayout = useCallback(() => queueRowGapProbe(agentId), [agentId]);
  return enabled && !known ? onLayout : undefined;
}

/** For each sorted entry, whether the next strictly later position contains only host-stacked rows. */
function rowsBelow(ordered: readonly Entry[]): boolean[] {
  const rows = new Array<boolean>(ordered.length);
  let nextIsRow = false;
  let allRows = false;
  for (let index = ordered.length - 1; index >= 0; index--) {
    const entry = ordered[index]!;
    const after = ordered[index + 1];
    if (!after || compare(entry, after) !== 0) {
      nextIsRow = allRows;
      allRows = true;
    }
    allRows = allRows && entry.stacked;
    rows[index] = nextIsRow;
  }
  return rows;
}

/** Whether two boxes share more than a point of their horizontal extent. */
function sharesColumn(a: ViewBox, b: ViewBox): boolean {
  return Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left) > 1;
}

/**
 * Tools and checklists immediately above a Codex rule keep the host gap. A completed
 * call may carry a later timestamp than the reply already drawn below it,
 * so where both are drawn decides: the item under a row is the first one
 * further down that shares part of its width. It need not share the row's
 * edges: with turns collapsed, an expanded turn indents its rows, and the
 * reply that closes the turn sits in the wider column outside them. Items
 * in another pane share none of it.
 */
function toolNeighbours(agentId: string, ordered: readonly Entry[], measured: Map<Entry, ViewBox | null>) {
  const rowBelow = rowsBelow(ordered);
  const touching = new Map<Entry, Entry>();
  const beforeBoundary = new Set<Entry>();
  const beforeReply = new Set<Entry>();
  // The virtual window may end just before a settled row or a Codex rule.
  // Keep its gap when that neighbour unmounts, as nextEntryIsRow does for prose.
  const last = ordered[ordered.length - 1];
  if (last && (last.tool || last.checklist)) {
    const next = nextSettledPlace(agentId, last);
    if (next?.stacked) rowBelow[ordered.length - 1] = true;
    if (next?.replyBoundary) beforeBoundary.add(last);
  }
  const boundaries = ordered.some((entry) => entry.replyBoundary);
  const placed = [];
  for (let index = 0; index < ordered.length; index++) {
    const entry = ordered[index]!;
    if ((entry.tool || entry.checklist) && ordered[index + 1]?.replyBoundary) beforeBoundary.add(entry);
    // Reuse the boxes collected for out-of-order completions. Only ties and
    // reply boundaries need measurements of their own.
    if (!boundaries && !measured.has(entry) && ordered[index - 1]?.at !== entry.at && ordered[index + 1]?.at !== entry.at) continue;
    const box = measureEntry(entry, measured);
    if (box && box.height > 0) placed.push({ entry, box, index });
  }
  placed.sort((a, b) => a.box.top - b.box.top);
  // Rows still waiting for the item under them: one per pane at most, so a short list.
  // `size` tracks the live part instead of the array's length: shrinking the
  // length frees the backing store, and this runs on every regroup.
  const waiting: typeof placed = [];
  let size = 0;
  for (const row of placed) {
    const { entry, box } = row;
    if (size > 0) {
      let kept = 0;
      for (let index = 0; index < size; index++) {
        const above = waiting[index]!;
        if (above.box.top >= box.top || !sharesColumn(above.box, box)) waiting[kept++] = above;
        else if (entry.replyBoundary) beforeBoundary.add(above.entry);
        else {
          beforeBoundary.delete(above.entry);
          // Completion stamps can put a reply between two flush commands.
          // Only trust distances the host actually uses for adjacent items.
          const stacked = classifyRowGap(box.top - above.box.top - above.box.height);
          if (entry.stacked && stacked === true) {
            rowBelow[above.index] = true;
            touching.set(above.entry, entry);
          }
          if (entry.order === KIND_ORDER.reply && stacked === false) beforeReply.add(above.entry);
        }
      }
      size = kept;
    }
    if (entry.tool || entry.checklist || entry.cardRef) waiting[size++] = row;
  }
  return { rowBelow, beforeBoundary, beforeReply, touching };
}

interface TieCounts {
  total: number;
  byKey: Map<string, { count: number; last: number }>;
  lastWithoutKey: number;
}

function countTie(counts: TieCounts, key: string | undefined, index: number): void {
  if (key === undefined) {
    counts.lastWithoutKey = Math.max(counts.lastWithoutKey, index);
    return;
  }
  counts.total++;
  const existing = counts.byKey.get(key);
  if (existing) {
    existing.count++;
    existing.last = Math.max(existing.last, index);
  } else {
    counts.byKey.set(key, { count: 1, last: index });
  }
}

/**
 * Regroups one agent. Only a mount, an unmount or a call changing its id,
 * operation or path gets here; a result streaming into a call patches its
 * run in place (`updateTool`).
 */
function toolSlots(timeline: AgentTimeline): Map<Entry, ToolSlot> {
  // A commit may add/remove a whole page. Snapshots keep the previous groups
  // until all its layout effects have finished, then rebuild once.
  if (pendingTimelines.has(timeline)) return timeline.slots;
  if (!timeline.stale) return timeline.slots;
  const measuredBoxes = new Map<Entry, ViewBox | null>();
  const { superseded, repeated } = leftBehind(timeline.entries, measuredBoxes);
  if (superseded.size > 0 || timeline.superseded.size > 0) {
    timeline.lookup = undefined;
    timeline.unplacedTie = undefined;
    batchTieMeasurements?.delete(timeline);
  }
  timeline.superseded = superseded;
  timeline.repeated = repeated;
  const { ordered } = timelineLookup(timeline);
  const position = new Map<Entry, number>();
  // A chat mounted in two panes must not count the same call twice.
  const firstById = new Map<string, Entry>();
  const copies = new Map<Entry, Entry[]>();
  const unique: Entry[] = [];
  ordered.forEach((entry, index) => {
    position.set(entry, index);
    const id = entry.tool?.callId;
    const first = id ? firstById.get(id) : undefined;
    if (!first) {
      if (id) firstById.set(id, entry);
      unique.push(entry);
    } else {
      const list = copies.get(first);
      if (list) list.push(entry);
      else copies.set(first, [entry]);
    }
  });
  const groups = groupAdjacentTools(unique);
  const slots = new Map<Entry, ToolSlot>();
  // Every earlier timestamp has something below it. Count possible ties only at the newest one.
  const newestAt = ordered[ordered.length - 1]?.at;
  const callTies: TieCounts = { total: 0, byKey: new Map(), lastWithoutKey: -1 };
  const settledTies: TieCounts = { total: 0, byKey: new Map(), lastWithoutKey: -1 };
  for (let index = ordered.length - 1; index >= 0; index--) {
    const entry = ordered[index]!;
    if (entry.at !== newestAt) break;
    const key = tieKey(entry);
    // A running call ties with other calls. A settled call also ties with settled text or thoughts.
    countTie(callTies, entry.callId === undefined ? undefined : key, index);
    countTie(settledTies, key, index);
  }
  // Lazily collect per-entry boxes and column lowest entries at most once per
  // rebuild when either:
  // 1. mount order (`sequence`) is non-monotonic relative to timestamp order
  //    (parallel updates, prepended history rows, multi-pane copies), OR
  // 2. settled history rows span multiple timestamps (covers reverse-mounted
  //    history where inverted timestamps and reverse mount order cancel out in
  //    `sequence`, e.g. lower(at:200, seq:1) then upper(at:300, seq:2)).
  // Normal chronological live-streaming timelines incur zero extra `measure()`
  // calls or DOM queries.
  let nonMonotonicSequence = false;
  let hasAnySettled = false;
  let prevSequence = -1;
  const firstAt = ordered[0]?.at;
  const hasMultipleTimestamps = firstAt !== undefined && newestAt !== undefined && firstAt < newestAt;
  const mountedKeys = new Set<string>();
  for (const entry of ordered) {
    if (entry.sequence < prevSequence) nonMonotonicSequence = true;
    prevSequence = entry.sequence;
    if (entry.settledKey !== undefined) {
      hasAnySettled = true;
      mountedKeys.add(entry.settledKey);
    }
    if (entry.callId !== undefined) mountedKeys.add(entry.callId);
  }
  const needsGeometry = nonMonotonicSequence || (hasMultipleTimestamps && hasAnySettled);
  let geometry: {
    boxes: Map<Entry, ViewBox>;
    unmeasuredMaxAt: number;
    columnLowest: Array<{ box: ViewBox; entry: Entry; bottom: number }>;
  } | null = null;
  const ensureGeometry = () => {
    if (geometry) return geometry;
    const boxes = new Map<Entry, ViewBox>();
    let unmeasuredMaxAt = -Infinity;
    const columnLowest: Array<{ box: ViewBox; entry: Entry; bottom: number }> = [];
    for (const entry of ordered) {
      const box = measureEntry(entry, measuredBoxes);
      if (box && box.height > 0) {
        boxes.set(entry, box);
        const bottom = box.top + box.height;
        const column = columnLowest.find((col) => sharesColumn(col.box, box));
        if (!column) {
          columnLowest.push({ box, entry, bottom });
        } else if (bottom > column.bottom) {
          column.box = box;
          column.entry = entry;
          column.bottom = bottom;
        }
      } else if (entry.at > unmeasuredMaxAt) {
        unmeasuredMaxAt = entry.at;
      }
    }
    geometry = { boxes, unmeasuredMaxAt, columnLowest };
    return geometry;
  };
  const runEnds = new Map<ToolRun, number>();
  let lowestKey: string | null | undefined;
  let run: ToolRun | null = null;
  const close = () => {
    if (!run) return;
    // A merged row keeps the bottom gap of its last member, not its first:
    // anything sorted after that member, or after a copy of it, is below.
    let last = -1;
    for (const member of run.members) {
      last = Math.max(last, position.get(member)!);
      for (const copy of copies.get(member) ?? []) last = Math.max(last, position.get(copy)!);
    }
    runEnds.set(run, last);
    const lowest = ordered[last]!;
    const own = new Set<string>();
    for (const member of run.members) {
      const key = member.callId ?? member.settledKey;
      if (key !== undefined) own.add(key);
    }
    const hasSettledAfter = settledAfter(timeline.agentId, lowest.at, own);
    run.anythingBelow = lowest.at < newestAt! || hasSettledAfter;
    if (!run.anythingBelow && lowest.callId !== undefined) {
      const ties = lowest.settledKey === undefined ? callTies : settledTies;
      const same = ties.byKey.get(tieKey(lowest)!);
      // At the newest timestamp, tools sort after every other kind. For a merged run,
      // a later tool at the same timestamp counts if it shares the key or cannot tie.
      run.anythingBelow = run.members.length > 1 && (ties.lastWithoutKey > last || (same?.last ?? -1) > last);
      const differentKey = ties.total - (same?.count ?? 0);
      if (!run.anythingBelow && differentKey > 0) {
        const own = run.members.flatMap((member) => [member, ...(copies.get(member) ?? [])]);
        const ownTies = own.filter((entry) => unordered(entry, lowest)).length;
        if (differentKey > ownTies) {
          // Unlike the timeline cache, keep a failed measurement for this rebuild only.
          if (lowestKey === undefined) lowestKey = lowestTiedKey(timeline, lowest.at, measuredBoxes);
          run.anythingBelow = lowestKey === null || !own.some((entry) => tieKey(entry) === lowestKey);
        }
      }
    }
    // Issue #159: parallel/overlapping tool updates can give an earlier row a
    // newer timestamp than the physically last tool row, or a stale settled
    // high-water mark can outlive an unmounted row.
    if (run.anythingBelow && (lowest.at < newestAt! || hasSettledAfter)) {
      const head = run.members[0]!;
      if (needsGeometry) {
        const viewers = [head, ...(copies.get(head) ?? [])];
        const maybeDomFooter = viewers.some((viewer) => hasDomFooterCheck(viewer.view?.()));
        // Scrolling through settled history leaves newer settled items unmounted;
        // on native (no DOM footer), anythingBelow stays true without measuring views.
        if (maybeDomFooter || !unmountedSettledAfter(timeline.agentId, lowest.at, own, mountedKeys)) {
          const { boxes, unmeasuredMaxAt, columnLowest } = ensureGeometry();
          const placed = viewers.find((viewer) => boxes.has(viewer));
          const headBox = placed ? boxes.get(placed) : undefined;
          if (placed && headBox) {
            const isLowestInColumn = columnLowest.every((col) =>
              !sharesColumn(col.box, headBox) || col.entry === placed || col.bottom <= headBox.top + 1);
            if (isLowestInColumn) {
              if (maybeDomFooter && isImmediatelyBeforeHostFooter(placed.view?.())) {
                run.anythingBelow = false;
              } else if (unmeasuredMaxAt <= lowest.at && !unmountedSettledAfter(timeline.agentId, lowest.at, own, mountedKeys)) {
                run.anythingBelow = false;
              }
            }
          }
        }
      } else if (last === ordered.length - 1 && hasSettledAfter && isImmediatelyBeforeHostFooter(head.view?.())) {
        run.anythingBelow = false;
      }
    }
    const head = run.members[0]!;
    const previous = timeline.slots.get(head)?.run.calls;
    if (previous && previous.length === run.calls.length && run.calls.every((call, index) => call === previous[index])) {
      run.calls = previous;
    }
    run.viewers = [head, ...(copies.get(head) ?? [])];
  };
  for (const entry of unique) {
    const calls = groups.get(entry);
    if (calls === undefined) continue;
    if (calls !== null) {
      close();
      run = { calls, members: [], viewers: [], anythingBelow: false, rowBelow: false, boundaryBelow: false };
    }
    slots.set(entry, { run: run!, index: run!.members.length });
    run!.members.push(entry);
  }
  close();
  for (const [first, list] of copies) {
    const slot = slots.get(first);
    if (slot) for (const copy of list) slots.set(copy, slot);
  }
  const { rowBelow, beforeBoundary, beforeReply, touching } = toolNeighbours(timeline.agentId, ordered, measuredBoxes);
  ordered.forEach((entry, index) => {
    if (entry.checklist) entry.checklistBelow = { rowBelow: rowBelow[index]!, boundaryBelow: beforeBoundary.has(entry) };
  });
  for (const [group, last] of runEnds) {
    const replyBelow = group.viewers.some((entry) => beforeReply.has(entry));
    group.anythingBelow ||= replyBelow;
    group.rowBelow = !replyBelow && rowBelow[last]!;
    group.boundaryBelow = group.members.some((entry) => beforeBoundary.has(entry));
  }
  // A completion can move past another tool or reply in timestamp order.
  // Prefer the same physical neighbours as spacing when both boxes are known.
  const positions = new Map<RefObject<unknown>, CardPosition>();
  const isCard = (entry: Entry) => entry.stacked && entry.cardRef && !entry.tool?.activity?.indicator;
  const join = (above: Entry, below: Entry) => {
    if (!isCard(above) || !isCard(below) || below.gapAbove) return;
    const top = above.cardRef!;
    const bottom = below.cardRef!;
    positions.set(top, positions.get(top) === "last" ? "middle" : "first");
    positions.set(bottom, positions.get(bottom) === "first" ? "middle" : "last");
  };
  for (const [above, below] of touching) join(above, below);
  let previous: Entry | undefined;
  for (const entry of unique) {
    const slot = slots.get(entry);
    if (slot && slot.index > 0) continue;
    if (previous && !(measuredBoxes.get(previous) && measuredBoxes.get(entry)) &&
        !beforeBoundary.has(previous) && !beforeReply.has(previous)) join(previous, entry);
    previous = entry;
  }
  timeline.cardPositions = positions;
  timeline.slots = slots;
  timeline.stale = false;
  return slots;
}

function notifyGroup(entry: Entry): void {
  for (const listener of entry.groupListeners ?? []) listener();
}

/**
 * Marks an agent's groups for rebuilding. Notifications are delivered after
 * the current commit's registrations finish, so subscribers read one complete
 * membership snapshot instead of rebuilding after every mounted/unmounted row.
 */
function invalidate(agentId: string, timeline: AgentTimeline): void {
  timeline.stale = true;
  pendingTimelines.add(timeline);
  pendingAgents.add(agentId);
  publish();
}

/** Records a mounted item; the returned function forgets it. */
export function registerTimelineEntry(
  agentId: string,
  at: number,
  kind: TimelineEntryKind,
  settledKey?: string,
  measure?: () => ViewBox | null,
  callId?: string,
  view?: () => unknown,
  cardRef?: RefObject<unknown>,
  gapAbove = false,
): () => void {
  const row = isRow(kind);
  const entry: Entry = { cardRef, gapAbove, at, order: KIND_ORDER[kind], row, stacked: row, sequence: sequence++, replyBoundary: kind === "replyBoundary", settledKey, callId, measure, view };
  return addEntry(agentId, entry);
}

function addEntry(agentId: string, entry: Entry): () => void {
  let timeline = timelines.get(agentId);
  if (!timeline) {
    timeline = { agentId, entries: new Set(), slots: new Map(), stale: true, superseded: new Set(), repeated: new Set() };
    timelines.set(agentId, timeline);
  }
  timeline.entries.add(entry);
  noteSettled(agentId, entry);
  timeline.lowest = undefined;
  timeline.lookup = undefined;
  timeline.unplacedTie = undefined;
  batchTieMeasurements?.delete(timeline);
  invalidate(agentId, timeline);
  return () => {
    const current = timelines.get(agentId);
    if (current?.entries.delete(entry)) {
      // The chat is gone from screen: the next mount learns afresh.
      if (current.entries.size === 0) { timelines.delete(agentId); newestSettled.delete(agentId); settledPlaces.delete(agentId); }
      current.lowest = undefined;
      current.lookup = undefined;
      current.unplacedTie = undefined;
      batchTieMeasurements?.delete(current);
      invalidate(agentId, current);
    }
  };
}

/** Rows' order changed: every `nextEntryIsRow` and `hasEntryAfter` may differ. */
function publish(): void {
  if (notificationPending) return;
  notificationPending = true;
  void Promise.resolve().then(() => {
    notificationPending = false;
    const changed = [...pendingTimelines];
    const agents = [...pendingAgents];
    const probes = [...pendingGapProbes];
    pendingTimelines.clear();
    pendingAgents.clear();
    pendingGapProbes.clear();
    // Layout effects have registered every row in the commit. Settle the host
    // gap before notifying readers that depend on it.
    batchViewBoxes = new Map();
    batchEntryBoxes = new Map();
    try {
      try {
        for (const agentId of probes) probeRowGap(agentId);
      } finally {
        for (const timeline of changed) {
          for (const entry of timeline.entries) notifyGroup(entry);
        }
        batchTieMeasurements = new Map();
        try {
          for (const agentId of agents) {
            for (const listener of listeners.get(agentId) ?? []) listener();
          }
        } finally {
          batchTieMeasurements = undefined;
        }
      }
    } finally {
      batchViewBoxes = undefined;
      batchEntryBoxes = undefined;
    }
  });
}

/**
 * A call's new result. Its run keeps its members, so only the rows drawing
 * that run's header hear about it; a changed id, operation or path regroups.
 */
function updateTool(agentId: string, entry: Entry, previous: ToolCallView | undefined): void {
  const timeline = timelines.get(agentId);
  if (!timeline?.entries.has(entry)) return;
  const tool = entry.tool!;
  // A call drawn more than once may now lead, or trail, another row of it.
  if (
    timeline.stale || previous?.activity?.indicator !== tool.activity?.indicator ||
    previous?.callId !== tool.callId || toolGroupKey(previous) !== toolGroupKey(tool) ||
    (tool.callId !== undefined && timeline.repeated.has(tool.callId))
  ) {
    invalidate(agentId, timeline);
    return;
  }
  const slot = timeline.slots.get(entry);
  // A copy in another pane: the run shows the first pane's call.
  if (!slot || slot.run.members[slot.index] !== entry) return;
  const calls = [...slot.run.calls];
  calls[slot.index] = tool;
  slot.run.calls = calls;
  for (const viewer of slot.run.viewers) notifyGroup(viewer);
}

/** A call's host time moved without a new result: only copies care (`sameItem`). */
function restampTool(agentId: string, entry: Entry): void {
  const timeline = timelines.get(agentId);
  const id = entry.tool?.callId;
  if (timeline?.entries.has(entry) && id !== undefined && timeline.repeated.has(id)) invalidate(agentId, timeline);
}

/**
 * Keep the original slot while results update; hidden members stay registered.
 * Grouping follows the mounted timeline window and recomputes as history mounts.
 *
 * `group` is null for a member drawn by the row above it, `anythingBelow`
 * is whether something of this agent's sits below the run's last member, and
 * `rowBelow` whether the first thing there is a row.
 * `settled` is whether the call was complete as its row mounted: replayed
 * history, not a call the reader watched start. `view` is the row's root,
 * which places it among calls that share its millisecond.
 *
 * `followRowBelow` false pins `rowBelow` to false: a row whose layout does not
 * depend on it is not drawn again each time the list mounts or unmounts the
 * item below it while scrolling. The hooks stay the same either way.
 *
 * `stamp` is the host's current time for the call (`Entry.stamp`).
 */
export function useTimelineToolGroup(
  agentId: string,
  at: number,
  tool: ToolCallView,
  settled = false,
  view?: RefObject<unknown>,
  followRowBelow = true,
  stamp: number = at,
  stacked = true,
): {
  group: readonly ToolCallView[] | null;
  boundaryBelow: boolean;
  anythingBelow: boolean;
  rowBelow: boolean;
  /** Hidden copies of the call right under this row, and the row's height then (`countCopiesBelow`). */
  copiesBelow: number;
  copiesBelowHeight: number;
  probeLayout?: () => void;
} {
  const probeLayout = useGapProbeLayout(agentId, stacked);
  const entry = useMemo<Entry>(() => ({
    at,
    order: KIND_ORDER.tool,
    row: true,
    stacked,
    cardRef: view,
    sequence: sequence++,
    tool,
    settledKey: settled ? tool.callId : undefined,
    callId: tool.callId,
    stamp,
    measure: view ? () => viewBox(view.current) : undefined,
    view: view ? () => view.current : undefined,
  }), [agentId, at, stacked]);
  const single = useMemo(() => [tool], [tool]);
  useLayoutEffect(() => addEntry(agentId, entry), [agentId, entry]);
  useLayoutEffect(() => {
    if (stacked) queueRowGapProbe(agentId);
  }, [agentId, entry, stacked]);
  useLayoutEffect(() => {
    const restamped = entry.stamp !== stamp;
    entry.stamp = stamp;
    if (entry.tool !== tool) {
      const previous = entry.tool;
      entry.tool = tool;
      updateTool(agentId, entry, previous);
    } else if (restamped) {
      restampTool(agentId, entry);
    }
  }, [agentId, entry, tool, stamp]);
  const subscribe = useCallback((listener: () => void) => {
    (entry.groupListeners ??= new Set()).add(listener);
    return () => {
      entry.groupListeners?.delete(listener);
    };
  }, [entry]);
  const slotOf = useCallback(() => {
    const timeline = timelines.get(agentId);
    return timeline?.entries.has(entry) ? toolSlots(timeline).get(entry) : undefined;
  }, [agentId, entry]);
  // A row another row of its call has moved past draws nothing (`leftBehind`).
  const superseded = useCallback(() => {
    const timeline = timelines.get(agentId);
    if (!timeline?.entries.has(entry)) return false;
    toolSlots(timeline);
    return timeline.superseded.has(entry);
  }, [agentId, entry]);
  const getGroup = useCallback(() => {
    const slot = slotOf();
    if (!slot) return superseded() ? null : single;
    if (entry.questionGroup) return entry.questionGroup;
    // A singleton already received its current tool through props. Returning
    // the store's previous array adds an echo render when the layout effect
    // publishes that same result. Merged headers still follow their members.
    if (slot.index === 0 && slot.run.calls.length === 1) return single;
    return slot.index === 0 ? slot.run.calls : null;
  }, [slotOf, superseded, single]);
  // Not mounted yet (the first render): below is whatever sorts after this slot.
  const getBelow = useCallback(() => {
    const slot = slotOf();
    if (slot) {
      if (slot.index !== 0 || !slot.run.anythingBelow) return false;
      return slot.run.boundaryBelow ? "boundary" : true;
    }
    return !superseded() && hasEntryAfter(agentId, at, "tool", entry.settledKey, entry.callId);
  }, [slotOf, superseded, agentId, at, entry]);
  const getRowBelow = useCallback(() => {
    const slot = slotOf();
    if (slot) return slot.index === 0 && slot.run.rowBelow;
    return !superseded() && nextEntryIsRow(agentId, at, "tool");
  }, [slotOf, superseded, agentId, at]);
  const group = useSyncExternalStore(subscribe, getGroup, getGroup);
  const below = useSyncExternalStore(subscribe, getBelow, getBelow);
  const rowSnapshot = followRowBelow ? getRowBelow : notFollowed;
  const rowBelow = useSyncExternalStore(subscribe, rowSnapshot, rowSnapshot);
  const getCopies = useCallback(() => {
    const timeline = timelines.get(agentId);
    if (!timeline?.entries.has(entry)) return 0;
    toolSlots(timeline);
    return entry.copiesBelow?.count ?? 0;
  }, [agentId, entry]);
  const getCopiesHeight = useCallback(() => entry.copiesBelow?.height ?? 0, [entry]);
  const copiesBelow = useSyncExternalStore(subscribe, getCopies, getCopies);
  const copiesBelowHeight = useSyncExternalStore(subscribe, getCopiesHeight, getCopiesHeight);
  return { group, anythingBelow: Boolean(below), boundaryBelow: below === "boundary", rowBelow, copiesBelow, copiesBelowHeight, probeLayout };
}

/**
 * A checklist's place among the agent's rows, for as long as it is mounted:
 * whether anything of the agent's sits below it, whether the first thing
 * there is a row, and whether it is a Codex rule, which wants the host's gap
 * kept above it as it does under a call. `view` is the checklist's root,
 * which finds the reply under it when the reply's stamp sorts first.
 */
export function useChecklistBelow(
  agentId: string,
  at: number,
  view: RefObject<unknown>,
  followRowBelow = true,
  takesEmptyGaps?: () => boolean,
): { anythingBelow: boolean; rowBelow: boolean; boundaryBelow: boolean; probeLayout?: () => void } {
  const probeLayout = useGapProbeLayout(agentId, true);
  const entry = useMemo<Entry>(() => ({
    at,
    order: KIND_ORDER.tool,
    row: true,
    stacked: true,
    sequence: sequence++,
    checklist: true,
    takesEmptyGaps,
    measure: () => viewBox(view.current),
    view: () => view.current,
  }), [agentId, at, view]);
  entry.takesEmptyGaps = takesEmptyGaps;
  useLayoutEffect(() => addEntry(agentId, entry), [agentId, entry]);
  useLayoutEffect(() => queueRowGapProbe(agentId), [agentId, entry]);
  const subscribeEntry = useCallback((listener: () => void) => {
    (entry.groupListeners ??= new Set()).add(listener);
    return () => {
      entry.groupListeners?.delete(listener);
    };
  }, [entry]);
  const place = useCallback(() => {
    const timeline = timelines.get(agentId);
    if (!timeline?.entries.has(entry)) return undefined;
    toolSlots(timeline);
    return entry.checklistBelow;
  }, [agentId, entry]);
  const getRowBelow = useCallback(() => place()?.rowBelow ?? nextEntryIsRow(agentId, at, "tool"), [place, agentId, at]);
  const getBoundaryBelow = useCallback(() => place()?.boundaryBelow ?? false, [place]);
  const rowSnapshot = followRowBelow ? getRowBelow : notFollowed;
  const rowBelow = useSyncExternalStore(subscribeEntry, rowSnapshot, rowSnapshot);
  const boundaryBelow = useSyncExternalStore(subscribeEntry, getBoundaryBelow, getBoundaryBelow);
  const anythingBelow = useHasEntryAfter(agentId, at, "tool");
  return { anythingBelow, rowBelow, boundaryBelow, probeLayout };
}

interface Position {
  replyBoundary?: boolean;
  at: number;
  order: number;
  row: boolean;
  stacked: boolean;
}

interface TiesByKind {
  total: number;
  byType: Map<number, { total: number; byKey: Map<string, number> }>;
}

interface TimelineLookup {
  ordered: Entry[];
  positions: Position[];
  newest: Map<number, TiesByKind>;
}

const CALL_TIE = 1;
const SETTLED_TIE = 2;

/** A shared bit means two different keys at one timestamp are unordered. */
function tieType(entry: Tie): number {
  return (entry.callId === undefined ? 0 : CALL_TIE) | (entry.settledKey === undefined ? 0 : SETTLED_TIE);
}

function timelineLookup(timeline: AgentTimeline): TimelineLookup {
  if (timeline.lookup) return timeline.lookup;
  const ordered = [...drawn(timeline)].sort((a, b) => compare(a, b) || a.sequence - b.sequence);
  const positions: Position[] = [];
  for (const entry of ordered) {
    const position = positions[positions.length - 1];
    if (position && compare(entry, position) === 0) {
      position.row = position.row && entry.row;
      position.stacked = position.stacked && entry.stacked;
    } else {
      positions.push({ at: entry.at, order: entry.order, row: entry.row, stacked: entry.stacked });
    }
  }
  const newest = new Map<number, TiesByKind>();
  const last = ordered[ordered.length - 1]?.at;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const entry = ordered[i]!;
    if (entry.at !== last) break;
    let kind = newest.get(entry.order);
    if (!kind) {
      kind = { total: 0, byType: new Map() };
      newest.set(entry.order, kind);
    }
    kind.total++;
    const key = tieKey(entry);
    if (key === undefined) continue;
    const type = tieType(entry);
    let ties = kind.byType.get(type);
    if (!ties) {
      ties = { total: 0, byKey: new Map() };
      kind.byType.set(type, ties);
    }
    ties.total++;
    ties.byKey.set(key, (ties.byKey.get(key) ?? 0) + 1);
  }
  timeline.lookup = { ordered, positions, newest };
  return timeline.lookup;
}

/** A tool's completion can stamp it after a reply even when the host lays it above. */
function renderedRowBelow(
  ordered: readonly Entry[],
  expected: Position,
  anchor: ViewBox,
  useStacked = false,
  onVerified?: (entry: Entry) => void,
): boolean {
  const matches = (entry: Entry) => (useStacked ? entry.stacked : entry.row);
  // Expanded turns indent their tools but leave the closing reply full-width.
  const inColumn = (box: ViewBox | null | undefined): box is ViewBox =>
    box != null && box.height > 0 && sharesColumn(box, anchor);
  const first = lowerBound(ordered.length, (i) => compare(ordered[i]!, expected) >= 0);
  let foundAbove = false;
  for (let i = first; i < ordered.length && compare(ordered[i]!, expected) === 0; i++) {
    const entry = ordered[i]!;
    const box = measureEntry(entry);
    if (!inColumn(box)) continue;
    if (box.top >= anchor.top) {
      onVerified?.(entry);
      return true;
    }
    foundAbove = true;
  }
  if (!foundAbove) return true;

  // The timestamp order disagrees with the layout. Read the first visible
  // neighbour in this column, skipping the anchor itself and empty tool copies.
  let nextTop = Infinity;
  let row = false;
  for (const entry of ordered) {
    const box = measureEntry(entry);
    if (!inColumn(box) || box.top <= anchor.top || box.top > nextTop) continue;
    row = box.top === nextTop ? row && matches(entry) : matches(entry);
    nextTop = box.top;
  }
  return row;
}

/**
 * True when the first item after this one is a tool, thought or todo row.
 * Items in the same place count only if every one of them is a row, and an
 * item whose place ties with this one is ambiguous and skipped unless its
 * measured box sits directly below a host-stacked row. Nothing after it (the
 * reply is the newest, or the next row is not mounted) is false: the gap stays.
 */
export function nextEntryIsRow(
  agentId: string,
  at: number,
  kind: TimelineEntryKind,
  measure?: () => ViewBox | null,
  anchorNode?: object | null,
): boolean {
  const self = { at, order: KIND_ORDER[kind] };
  const useStacked = isRow(kind);
  const timeline = timelines.get(agentId);
  const lookup = timeline ? timelineLookup(timeline) : undefined;
  let ownBox: ViewBox | null | undefined;
  const getOwnBox = () => (ownBox === undefined ? (ownBox = measure?.() ?? null) : ownBox);
  if (useStacked && lookup) {
    const first = lowerBound(lookup.ordered.length, (i) => compare(lookup.ordered[i]!, self) >= 0);
    // Only measure when at least two entries tie at this position.
    if (first + 1 < lookup.ordered.length && compare(lookup.ordered[first + 1]!, self) === 0) {
      const anchor = getOwnBox();
      if (anchor && anchor.height > 0) {
        for (let i = first; i < lookup.ordered.length && compare(lookup.ordered[i]!, self) === 0; i++) {
          const entry = lookup.ordered[i]!;
          if (!entry.stacked) continue;
          const box = measureEntry(entry);
          if (!box || box.height <= 0 || box.top <= anchor.top || !sharesColumn(anchor, box)) continue;
          if (classifyRowGap(box.top - anchor.top - anchor.height) === true) return true;
        }
      }
    }
  }
  // A complete item the list unmounted still comes next: judged by the
  // mounted items alone, a reply at the edge of the mounted window flipped
  // its gap, redrew and changed height every time its neighbour mounted or
  // unmounted while the reader scrolled.
  const remembered = nextSettledPlace(agentId, self);
  const positions = lookup?.positions ?? [];
  const mounted = positions[lowerBound(positions.length, (i) => compare(positions[i]!, self) > 0)];
  const next = mounted && (!remembered || compare(mounted, remembered) <= 0) ? mounted : remembered;
  if (!(useStacked ? next?.stacked : next?.row)) return false;
  if (!lookup || !measure || next !== mounted) return true;
  const first = lowerBound(lookup.ordered.length, (i) => compare(lookup.ordered[i]!, next!) >= 0);
  const verified = anchorNode && timeline ? timeline.verifiedBelow?.get(anchorNode) : undefined;
  let anyMeasurable = false;
  for (let i = first; i < lookup.ordered.length && compare(lookup.ordered[i]!, next!) === 0; i++) {
    const entry = lookup.ordered[i]!;
    if (verified?.has(entry)) return true;
    if (entry.measure) anyMeasurable = true;
  }
  if (!anyMeasurable) return true;
  const anchor = getOwnBox();
  if (!anchor || anchor.height === 0) return true;
  return renderedRowBelow(lookup.ordered, next!, anchor, useStacked, anchorNode && timeline ? (entry) => {
    const map = (timeline.verifiedBelow ??= new WeakMap());
    let set = map.get(anchorNode);
    if (!set) {
      set = new WeakSet();
      map.set(anchorNode, set);
    }
    set.add(entry);
  } : undefined);
}

/**
 * True when anything of this agent's sits below this item. A row's bottom gap
 * is only spare with something below it; the newest row sits on the list's own
 * padding, and taking 12 from there puts its last line under the composer.
 * An item tied with others in the newest moment has one below it unless it
 * is drawn lowest.
 */
export function hasEntryAfter(
  agentId: string,
  at: number,
  kind: TimelineEntryKind,
  settledKey?: string,
  callId?: string,
): boolean {
  const ownKey = callId ?? settledKey;
  if (settledAfter(agentId, at, new Set(ownKey === undefined ? [] : [ownKey]))) return true;
  const timeline = timelines.get(agentId);
  if (!timeline) return false;
  const { newest, positions } = timelineLookup(timeline);
  const last = positions[positions.length - 1];
  if (!last || at > last.at) return false;
  if (at < last.at) return true;

  const self = { at, order: KIND_ORDER[kind], settledKey, callId };
  const key = tieKey(self);
  const type = tieType(self);
  let tied = false;
  for (const [order, position] of newest) {
    let unorderedCount = 0;
    if (key !== undefined) {
      for (const [otherType, others] of position.byType) {
        if (type & otherType) unorderedCount += others.total - (others.byKey.get(key) ?? 0);
      }
    }
    if (order > self.order && unorderedCount < position.total) return true;
    if (unorderedCount > 0) tied = true;
  }
  if (!tied) return false;
  const lowest = lowestTiedKeyForRead(timeline, at);
  return lowest === null || lowest !== key;
}

export function useCardPosition(agentId: string, view: RefObject<unknown>, stacked: boolean): CardPosition {
  const watch = useCallback((notify: () => void) => stacked ? subscribe(agentId, notify) : () => {}, [agentId, stacked]);
  const snapshot = useCallback((): CardPosition => {
    const timeline = stacked && timelines.get(agentId);
    if (!timeline) return "single";
    toolSlots(timeline);
    return timeline.cardPositions?.get(view) ?? "single";
  }, [agentId, view, stacked]);
  return useSyncExternalStore(watch, snapshot, snapshot);
}

function subscribe(agentId: string, listener: () => void): () => void {
  let subscriptions = listeners.get(agentId);
  if (!subscriptions) listeners.set(agentId, subscriptions = new Set());
  subscriptions.add(listener);
  return () => {
    if (subscriptions.delete(listener) && subscriptions.size === 0) listeners.delete(agentId);
  };
}

/**
 * Registers this item for as long as it is mounted. `settledKey` identifies an
 * item that is complete (see `Entry`); leave it out while the item streams.
 */
export function useTimelineEntry(
  agentId: string,
  at: number,
  kind: TimelineEntryKind,
  settledKey?: string,
  view?: RefObject<unknown>,
  gapAbove = false,
): (() => void) | undefined {
  const probeLayout = useGapProbeLayout(agentId, isRow(kind));
  // Before paint, so a reply that loses its gap to a row arriving below it
  // does not show the gap for a frame first.
  useLayoutEffect(
    () => registerTimelineEntry(
      agentId,
      at,
      kind,
      settledKey,
      view ? () => viewBox(view.current) : undefined,
      undefined,
      view ? () => view.current : undefined,
      kind === "thought" ? view : undefined,
      gapAbove,
    ),
    [agentId, at, kind, settledKey, view, gapAbove],
  );
  useLayoutEffect(() => {
    if (isRow(kind)) queueRowGapProbe(agentId);
  }, [agentId, at, kind, settledKey, view]);
  return probeLayout;
}

/** Share the tool renderer's decision: a longer answer can itself be the visible copy. */
export function useHiddenQuestion(agentId: string, question?: { callId: string; at: number }): boolean {
  const watch = useCallback((notify: () => void) => question ? subscribe(agentId, notify) : () => {}, [agentId, question]);
  const hidden = useCallback(() => {
    const timeline = timelines.get(agentId);
    if (!question || !timeline) return false;
    toolSlots(timeline);
    for (const entry of timeline.superseded) {
      if (entry.tool?.callId === question.callId && entry.stamp === question.at) return true;
    }
    return false;
  }, [agentId, question]);
  return useSyncExternalStore(watch, hidden, notFollowed);
}

/** `nextEntryIsRow`, kept current as rows mount and unmount; pinned to false unless `follow`. */
export function useNextEntryIsRow(agentId: string, at: number, kind: TimelineEntryKind, follow = true, view?: RefObject<unknown>): boolean {
  const getSnapshot = useCallback(
    () => nextEntryIsRow(
      agentId,
      at,
      kind,
      view ? () => viewBox(view.current) : undefined,
      view && view.current && typeof view.current === "object" ? (view.current as object) : null,
    ),
    [agentId, at, kind, view],
  );
  const subscribeAgent = useCallback((listener: () => void) => subscribe(agentId, listener), [agentId]);
  const snapshot = follow ? getSnapshot : notFollowed;
  return useSyncExternalStore(subscribeAgent, snapshot, snapshot);
}

/** `hasEntryAfter`, kept current as items mount and unmount. */
export function useHasEntryAfter(agentId: string, at: number, kind: TimelineEntryKind, settledKey?: string): boolean {
  const getSnapshot = useCallback(() => hasEntryAfter(agentId, at, kind, settledKey), [agentId, at, kind, settledKey]);
  const subscribeAgent = useCallback((listener: () => void) => subscribe(agentId, listener), [agentId]);
  return useSyncExternalStore(subscribeAgent, getSnapshot, getSnapshot);
}
