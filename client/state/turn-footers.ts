import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { PaseoApi, PaseoAgentTimelineHandle } from "@getpaseo/client";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { useRpc } from "../debug/use-rpc";
import { turnUsageRpc, type RecordedTurn, type SessionTurnModel } from "../../shared/turn-usage-rpc";
import { createAgentTimelinePageReader, getAgentTimelinePageReader, timelineRewind, type AgentTimelinePage, type AgentTimelinePageReader } from "./agent-timeline-page-reader";
import { completedTurnFooters, startsTurn, type CompletedTurnFooter, type Entry, type TurnMarks } from "./turn-duration";
import { hostDropsItem } from "../tools/host-dropped";
import { getEnhancerPreferences, useEnhancerPreferences } from "../preferences";
import { collectTurnWork, liveCallSignature, liveWorkKey, mergeToolCall, splitTurns, workSignature, type TurnSpan, type TurnWork } from "./turn-work";

type Timeline = Pick<PaseoAgentTimelineHandle, "refetch" | "subscribe">;
interface Target { at: number; text: string }
type Footers = Map<number, Map<string, CompletedTurnFooter>>;
type Usage = NonNullable<CompletedTurnFooter["usage"]>;

/**
 * The row that draws a turn's work card. A finished turn uses its final
 * assistant reply. While that reply is still streaming, every live update
 * shares one anchor, because the reply text changes on each chunk.
 */
export type WorkAnchor =
  | { kind: "reply"; at: number; text: string }
  | { kind: "live" };

export function workAnchorKey(anchor: WorkAnchor): string {
  return anchor.kind === "reply" ? `r:${anchor.at}:${anchor.text}` : "live";
}

type TurnSplitState = { running: boolean; activeTurnId: string | null; marks?: TurnMarks; fromStart: boolean };

/** Added and removed lines of one edit or write; `viewable`: it has a diff or content to show. */
export interface LineCount { added: number; removed: number; viewable: boolean }

interface TurnIndex {
  spans: TurnSpan[];
  byReply: Map<string, TurnSpan>;
}

/**
 * A recorded turn ends at most this far before its last timeline item and this
 * far after it. Turn IDs restart with each daemon, and history the daemon
 * reloads from the provider has none, so the end time does the matching.
 */
const RECORD_EARLY_MS = 5_000;
/** A failed read tries again after this, doubling each time up to `READ_RETRY_MAX_MS`, while anything needs it. */
const READ_RETRY_MS = 1_000;
const READ_RETRY_MAX_MS = 30_000;

/** A live call's key: its turn, when the daemon names one, and its call ID. */
function liveKeyOf(callId: string, turnId: string | undefined): string {
  return turnId ? `${turnId}\u0000${callId}` : callId;
}

/** The newest row among entries `from`..`to`: the projection folds a call's later rows into its first. */
function lastRowOf(entries: readonly Entry[], from: number, to: number): number {
  let last = -1;
  for (let at = from; at <= to; at++) last = Math.max(last, entries[at]!.seqEnd);
  return last;
}
const RECORD_LATE_MS = 10 * 60_000;

export interface RecordedTurnData {
  turns: readonly RecordedTurn[];
  sessionModels?: readonly SessionTurnModel[];
}

interface AssignedRecord {
  usage?: Usage;
  model?: string;
  thinkingOptionId?: string | null;
  gap: number;
}

/**
 * Gives each record to the loaded turn that ended nearest to it, among all of
 * them, so a turn without a record never takes its neighbour's. A turn ID, when
 * the footer has one, must also match.
 */
function assignRecorded(turns: readonly RecordedTurn[], footers: readonly CompletedTurnFooter[]) {
  const assigned = new Map<CompletedTurnFooter, AssignedRecord>();
  for (const turn of turns) {
    let best: CompletedTurnFooter | undefined;
    let bestGap = Infinity;
    for (const footer of footers) {
      if (footer.continuesRuntime) continue;
      const gap = turn.endedAt - footer.completedAt;
      if ((footer.turnId && footer.turnId !== turn.turnId) || gap < -RECORD_EARLY_MS || gap > RECORD_LATE_MS) continue;
      if (Math.abs(gap) < bestGap) { best = footer; bestGap = Math.abs(gap); }
    }
    const previous = best && assigned.get(best);
    if (best && (!previous || bestGap < previous.gap)) {
      assigned.set(best, {
        usage: turn.usage,
        model: turn.model,
        thinkingOptionId: turn.thinkingOptionId,
        gap: bestGap,
      });
    }
  }
  return assigned;
}

/** Maximum distance between a provider session-file entry timestamp and the timeline entry timestamp. */
const SESSION_MODEL_TOLERANCE_MS = 10_000;

/**
 * Matches provider session-file model/thinking records to completed footers:
 * first by provider `messageId` (exact), then by nearest timestamp — assigning
 * each record at most once to its closest eligible footer so a neighbour's
 * record never leaks onto an unrecorded turn.
 */
function assignSessionModels(
  records: readonly SessionTurnModel[],
  footers: readonly CompletedTurnFooter[],
): Map<CompletedTurnFooter, { model: string; thinkingOptionId?: string | null }> {
  const assigned = new Map<CompletedTurnFooter, { model: string; thinkingOptionId?: string | null }>();
  if (!records.length || !footers.length) return assigned;
  const usedRecords = new Set<SessionTurnModel>();
  const byMessageId = new Map<string, SessionTurnModel>();
  for (const record of records) {
    if (record.messageId) byMessageId.set(record.messageId, record);
  }
  for (const footer of footers) {
    if (!footer.messageId) continue;
    const exact = byMessageId.get(footer.messageId);
    if (exact) {
      assigned.set(footer, { model: exact.model, thinkingOptionId: exact.thinkingOptionId });
      usedRecords.add(exact);
    }
  }
  const matched = new Map<CompletedTurnFooter, { record: SessionTurnModel; gap: number }>();
  for (const record of records) {
    if (usedRecords.has(record)) continue;
    let best: CompletedTurnFooter | undefined;
    let bestGap = Infinity;
    for (const footer of footers) {
      if (assigned.has(footer)) continue;
      if (footer.messageId && record.messageId && footer.messageId !== record.messageId) continue;
      const windowStart = footer.startedAt !== null ? footer.startedAt - RECORD_EARLY_MS : footer.at - SESSION_MODEL_TOLERANCE_MS;
      const windowEnd = footer.completedAt + SESSION_MODEL_TOLERANCE_MS;
      if (record.at < windowStart || record.at > windowEnd) continue;
      const gap = Math.min(Math.abs(record.at - footer.at), Math.abs(record.at - footer.completedAt));
      if (gap <= SESSION_MODEL_TOLERANCE_MS && gap < bestGap) {
        best = footer;
        bestGap = gap;
      }
    }
    const previous = best && matched.get(best);
    if (best && (!previous || bestGap < previous.gap)) matched.set(best, { record, gap: bestGap });
  }
  for (const [footer, { record }] of matched) {
    assigned.set(footer, { model: record.model, thinkingOptionId: record.thinkingOptionId });
  }
  return assigned;
}
/**
 * The loaded window is one running turn cut off at the top. A turn boundary
 * inside the window means the running turn starts here.
 */
function activeWindowIsCut(items: Entry[], atStart: boolean): boolean {
  if (atStart || items.length === 0) return false;
  let start = 0;
  for (let index = 1; index < items.length; index++) {
    if (startsTurn(items[index - 1]!, items[index]!)) start = index;
  }
  if (start !== 0) return false;
  // A prompt at the page boundary starts a complete visual turn, including a steer.
  return items[0]!.item.type !== "user_message";
}

/** The recorded turns' starts and ends that fall in the loaded span. */
function turnMarks(turns: readonly RecordedTurn[], from: number): TurnMarks | undefined {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const turn of turns) {
    if (turn.startedAt !== undefined && turn.startedAt >= from) starts.push(turn.startedAt);
    if (turn.endedAt >= from) ends.push(turn.endedAt);
  }
  if (!starts.length && !ends.length) return undefined;
  return { starts: starts.sort((a, b) => a - b), ends: ends.sort((a, b) => a - b) };
}

/**
 * One paginated read and one event subscription per agent, shared by all rows.
 * Usage seen live wins; a turn this client did not see falls back to the
 * server's record, which survives reloads. The record also times turns no
 * prompt started and splits history reloaded without turn IDs.
 */
export function createTurnFooterStore(
  source: () => Timeline,
  loadRecorded?: (since: number) => Promise<RecordedTurn[] | RecordedTurnData>,
  pageReader: AgentTimelinePageReader = createAgentTimelinePageReader(),
) {
  const targets = new Set<Target>();
  const listeners = new Set<() => void>();
  const usageByTurn = new Map<string, Usage>();
  let recorded: readonly RecordedTurn[] = [];
  let sessionModels: readonly SessionTurnModel[] = [];
  let recordedStale = true;
  let recordedSince = Infinity;
  let observers = 0;
  let footers: Footers = new Map();
  let entries: Entry[] = [];
  // A newly visible older reply extends the last published read. The reader
  // shares its tail only until invalidation; a refresh also advances generation.
  let windowPages: { ticket: number; tail: AgentTimelinePage; oldest: AgentTimelinePage } | null = null;
  /** The loaded entries begin at the agent's first item. */
  let fromStart = false;
  let running: boolean | null = null;
  let unsubscribe: (() => void) | null = null;
  let generation = 0;
  let dirty = false;
  let pending: Promise<void> | null = null;
  // A failed read tries again on its own: an agent that has stopped sends nothing else that would.
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retries = 0;
  const coverage = new WeakMap<Entry[], Map<number, Map<string, boolean>>>();
  // Turn work (`turn-work.ts`): how the last read split its entries, the
  // calls the subscription delivered since, and each card's last result.
  let split: TurnSplitState = { running: false, activeTurnId: null, fromStart: false };
  // The entries as of the last published read, which the cards follow. A read assigns them with `entries`
  // once its footers settle; it splits the store's entries from them nowhere else.
  let workEntries: Entry[] = [];
  /** The timeline epoch `workEntries` came from: their sequence numbers count within it. */
  let workScope = "";
  let index: TurnIndex | null = null;
  // Live calls that found no running turn in the last read, each asking for one more read
  // (`readForLive`) that a read already in flight does not satisfy.
  // By live key, with the row the call was at: a read that holds that row has answered the call.
  const orphanCalls = new Map<string, number | undefined>();
  let readForLive = false;
  const live = new Map<string, ToolCallTimelineItem>();
  // Where each live call sits in the timeline: the daemon numbers every row it records, and sends a turn's
  // events in the order it records them. `highestSeq` is the newest row heard of, live or read. `bounds`
  // are rows after which the turns may have changed without the read showing it: the newest row when a
  // turn ended, and the newest row of the first read after the subscription began, which may have missed
  // a turn change. A turn holds no row before its first, nor after the first bound at or past its last,
  // so a live call shows on a turn's card only between the two, and a call past them asks for a read.
  // Live calls are kept by turn and call ID (`liveKeyOf`): as in the daemon's projection, a call ID a
  // provider uses again in another turn is another call.
  const liveSeqs = new Map<string, number>();
  // The turn a live call came with, when the daemon named one.
  const liveTurns = new Map<string, string>();
  let highestSeq = -1;
  let bounds: number[] = [];
  // The newest row of a call skipped while nobody drew the running card, and the newest row the last
  // published read holds: a running card that mounts after a skip reads again if the read lacks it.
  let missedSeq = -1;
  let readSeq = -1;
  // A turn began or ended while nothing retained the store, so no read followed: the last published read's
  // running turn may be over. The running card shows nothing until a read is published.
  let liveStale = false;
  // A turn began or ended since the last published read: a read set aside by resuming may have held it.
  let turnUnread = false;
  let boundAtNextRead = true;
  let liveRevision = 0;
  let liveThinking = false;
  let liveRetains = 0;
  const workListeners = new Map<string, Set<() => void>>();
  const works = new Map<string, { entries: Entry[]; liveRevision: number; owns: (text: string) => boolean;
    passThroughTools: string; work: TurnWork | null }>();
  const lineCounts = new Map<string, LineCount | null>();
  const publish = () => {
    for (const listener of listeners) listener();
    for (const set of workListeners.values()) for (const listener of set) listener();
  };
  const get = (at: number, text: string) => footers.get(at)?.get(text) ?? null;

  /** `atStart`: no older page exists, so a turn at the top is whole. */
  function needsOlder(items: Entry[], atStart = false): boolean {
    let indexed = coverage.get(items);
    if (!indexed) {
      indexed = new Map();
      let start = 0;
      for (let index = 0; index < items.length; index++) {
        if (index > 0 && startsTurn(items[index - 1]!, items[index]!)) start = index;
        const entry = items[index]!;
        if (entry.item.type !== "assistant_message") continue;
        const at = Date.parse(entry.timestamp);
        let texts = indexed.get(at);
        if (!texts) indexed.set(at, texts = new Map());
        // Match the first source occurrence, as the original findIndex did.
        if (!texts.has(entry.item.text)) texts.set(entry.item.text,
          start > 0 || items[0]!.item.type === "user_message");
      }
      coverage.set(items, indexed);
    }
    const lastAt = items.length ? Date.parse(items[items.length - 1]!.timestamp) : NaN;
    // The streaming reply's card needs the running turn back to its start.
    // A newer reply still waits for the turn event that refreshes the read.
    if (liveRetains > 0 && activeWindowIsCut(items, atStart)) return true;
    for (const target of targets) {
      const complete = indexed.get(target.at)?.get(target.text);
      if (complete === undefined) {
        // New replies in the active turn wait for its terminal event. They
        // must not fetch history again for each intermediate model message.
        if (running && target.at >= lastAt) continue;
        return true;
      }
      if (!complete && !atStart) return true;
    }
    return false;
  }

  async function read(ticket: number): Promise<void> {
    // Whether the read is still wanted. One given up because nothing retains the store any more is read
    // afresh when something retains it next (`resume`).
    const wanted = () => ticket === generation && retained();
    const timeline = source();
    const tail = await pageReader.tail(timeline);
    // Every row the daemon recorded before it answered: the last row drawn can end before it, when the
    // projection folds a later row (a call's completion) into an earlier one.
    const readTo = tail.endCursor?.seq ?? tail.entries.at(-1)?.seqEnd ?? -1;
    const { agent: snapshot, hasNewer, epoch } = tail;
    const previous = windowPages?.ticket === ticket && windowPages.tail === tail ? windowPages : null;
    let page = previous?.oldest ?? tail;
    let items = previous ? entries : tail.entries;
    while (ticket === generation && retained()) {
      if (page.error || page.staleCursor || page.gap || page.epoch !== epoch) throw new Error("Incomplete turn footer timeline");
      if (!page.hasOlder || !needsOlder(items)) break;
      const cursor = page.startCursor;
      if (!cursor) throw new Error("Missing turn footer timeline cursor");
      page = await pageReader.before(timeline, cursor);
      if (page.reset || !page.entries.length || (page.startCursor && page.startCursor.seq >= cursor.seq)) {
        throw new Error("Turn footer timeline changed while paging");
      }
      items = [...page.entries, ...items];
    }
    if (!wanted()) return;
    // Kept local until the read is published: a read given up after awaiting the record must leave the
    // store as it was, or the next retainer would take the unpublished entries for a read it has.
    const atStart = !page.hasOlder;
    const isRunning = snapshot ? snapshot.status === "running" : running === true;
    const activeTurnId = snapshot?.activeTurn?.turnId ?? null;
    const build = (marks?: TurnMarks) => {
      const completed = completedTurnFooters(items, isRunning, activeTurnId, { marks, fromStart: atStart, dropped: droppedByHost });
      const latest = completed[completed.length - 1];
      // The daemon retains the latest usage even when a window missed completion.
      // Attach it only to the settled tail turn whose prompt matches its snapshot.
      if (latest && !hasNewer && snapshot?.status === "idle" && !snapshot.activeTurn && snapshot.lastUsage &&
        snapshot.lastUserMessageAt && latest.startedAt === Date.parse(snapshot.lastUserMessageAt) &&
        latest.completedAt === Date.parse(items[items.length - 1]!.timestamp)) {
        const previousUsage = latest.turnId ? usageByTurn.get(latest.turnId) : get(latest.at, latest.text)?.usage;
        latest.usage = JSON.stringify(previousUsage) === JSON.stringify(snapshot.lastUsage)
          ? previousUsage : { ...snapshot.lastUsage };
        if (latest.turnId && latest.usage) usageByTurn.set(latest.turnId, latest.usage);
      }
      return completed;
    };
    let completed = build();
    // Ask only for the loaded turns' span, and again when older pages or new turns lack usage or model metadata.
    const unseenUsage = (footer: CompletedTurnFooter) => footer.turnId ? !usageByTurn.has(footer.turnId) : !footer.usage;
    let since = Infinity;
    for (const footer of completed) {
      if (unseenUsage(footer) || footer.model === undefined || footer.thinkingOptionId === undefined) {
        since = Math.min(since, Math.min(footer.at, footer.completedAt) - RECORD_EARLY_MS);
      }
    }
    // History without turn IDs, or a turn without a prompt, needs the record's turn boundaries.
    const firstAt = items.length ? Date.parse(items[0]!.timestamp) : NaN;
    const prompts = new Set<number>();
    for (const entry of items) if (entry.item.type === "user_message") prompts.add(Date.parse(entry.timestamp));
    if (Number.isFinite(firstAt) && completed.length && (items.some((entry) => entry.turnId === undefined) ||
      completed.some((footer) => footer.startedAt === null || !prompts.has(footer.startedAt)))) {
      since = Math.min(since, firstAt - RECORD_EARLY_MS);
    }
    if (loadRecorded && since !== Infinity && (recordedStale || since < recordedSince)) {
      recordedStale = false;
      recordedSince = since;
      try {
        const loaded = await loadRecorded(since);
        if (!wanted()) { recordedStale = true; return; }
        if (Array.isArray(loaded)) {
          recorded = loaded;
          sessionModels = [];
        } else {
          recorded = loaded.turns;
          sessionModels = loaded.sessionModels ?? [];
        }
      } catch {
        recordedStale = true;
      }
      if (!wanted()) return;
    }
    const marks = Number.isFinite(firstAt) ? turnMarks(recorded, firstAt - RECORD_EARLY_MS) : undefined;
    if (marks) completed = build(marks);
    const fallback = since === Infinity ? null : assignRecorded(recorded, completed);
    const recoveredModels = sessionModels.length ? assignSessionModels(sessionModels, completed) : null;
    const next: Footers = new Map();
    for (const footer of completed) {
      const assigned = fallback?.get(footer);
      const recordUsage = unseenUsage(footer) ? assigned?.usage : undefined;
      if (footer.turnId && !footer.continuesRuntime) footer.usage = usageByTurn.get(footer.turnId) ?? recordUsage;
      else footer.usage ??= recordUsage;
      const recovered = recoveredModels?.get(footer);
      if (assigned?.model !== undefined) footer.model = assigned.model;
      else if (recovered?.model !== undefined) footer.model = recovered.model;
      if (assigned?.thinkingOptionId !== undefined) footer.thinkingOptionId = assigned.thinkingOptionId;
      else if (recovered?.thinkingOptionId !== undefined) footer.thinkingOptionId = recovered.thinkingOptionId;
      const previous = get(footer.at, footer.text);
      const value = previous?.completedAt === footer.completedAt && previous.startedAt === footer.startedAt &&
        previous.continuesRuntime === footer.continuesRuntime && previous.durationMs === footer.durationMs && previous.turnId === footer.turnId && previous.endsTurn === footer.endsTurn &&
        previous.trailingQuestion?.callId === footer.trailingQuestion?.callId &&
        previous.provider === footer.provider && previous.usage === footer.usage && previous.model === footer.model &&
        previous.thinkingOptionId === footer.thinkingOptionId ? previous : footer;
      let at = next.get(footer.at);
      if (!at) next.set(footer.at, at = new Map());
      at.set(footer.text, value);
    }
    windowPages = { ticket, tail, oldest: page };
    entries = items;
    fromStart = atStart;
    footers = next;
    split = { running: isRunning, activeTurnId, marks, fromStart };
    workEntries = items;
    workScope = `${epoch}:`;
    index = null;
    retries = 0;
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
    // The read now holds every call the subscription delivered before it.
    highestSeq = Math.max(highestSeq, readTo);
    readSeq = readTo;
    turnUnread = false;
    if (liveStale) {
      liveStale = false;
      liveRevision++;
    }
    if (boundAtNextRead) {
      boundAtNextRead = false;
      addBound(readTo);
    }
    // Only the newest turn takes live calls: a bound before its last row says nothing about it.
    const lastRow = lastRowOf(items, 0, items.length - 1);
    bounds = bounds.filter((bound) => bound >= lastRow);
    if (!isRunning) clearLive();
    else {
      for (const [key, seq] of liveSeqs) {
        if (seq > readTo) continue;
        live.delete(key);
        liveSeqs.delete(key);
        liveTurns.delete(key);
      }
    }
    // A call this read answered may ask again, should a later row of it fall outside the turn the read shows.
    for (const [key, seq] of orphanCalls) if (seq !== undefined && seq <= readTo) orphanCalls.delete(key);
    publish();
    if (ticket === generation && !needsOlder(entries, fromStart)) dirty = false;
  }

  function request(): Promise<void> {
    dirty = true;
    if (!pending) {
      pending = Promise.resolve().then(async () => {
        while ((dirty || readForLive) && retained()) {
          dirty = false;
          readForLive = false;
          const ticket = generation;
          try { await read(ticket); }
          catch {
            // A read nothing retains any more fails unpublished, as it would have landed: the next retainer
            // reads afresh (`resume`).
            if (ticket === generation && retained()) {
              windowPages = null;
              entries = [];
              workEntries = [];
              footers = new Map();
              index = null;
              publish();
              if (retryTimer === null) {
                retryTimer = setTimeout(() => {
                  retryTimer = null;
                  retries++;
                  if (!retained()) return;
                  pageReader.invalidate();
                  void request();
                }, Math.min(READ_RETRY_MS * 2 ** retries, READ_RETRY_MAX_MS));
              }
            }
          }
        }
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  /**
   * Something retains the store again after nothing did. Meanwhile the store kept only its subscription:
   * reads in flight went on unpublished, turn events read nothing, and the tail page other stores of the
   * agent cached may predate both. Nothing it holds is known to be current, so it reads afresh, setting
   * aside any read in flight. Rows mounting in the same commit share that one read.
   */
  function resume() {
    // The read a turn event asked for may have been given up when nothing retained the store any more.
    if (turnUnread) markLiveStale();
    void refresh();
  }

  function markLiveStale() {
    if (liveStale) return;
    liveStale = true;
    liveRevision++;
    workListeners.get(workAnchorKey({ kind: "live" }))?.forEach((listener) => listener());
  }

  function refresh(): Promise<void> {
    pageReader.invalidate();
    generation++;
    return request();
  }

  function connect() {
    if (unsubscribe) return;
    boundAtNextRead = true;
    unsubscribe = pageReader.observe(source(), (payload) => {
      const { event } = payload;
      if (event.type === "timeline") {
        const seq = "seq" in payload && typeof payload.seq === "number" ? payload.seq : undefined;
        if (seq !== undefined) highestSeq = Math.max(highestSeq, seq);
        if (event.item.type === "tool_call") {
          noteLiveCall(event.item, seq, event.turnId);
          // A read that landed before the turn's first item holds no running turn for the call to join,
          // or still shows the turn before it: read again, once per call, after any read in flight.
          const key = liveKeyOf(event.item.callId, event.turnId);
          if (running === true && retained() && !joinsRunningTurn(seq, event.turnId) && !orphanCalls.has(key)) {
            orphanCalls.set(key, seq);
            readForLive = true;
            pageReader.invalidate();
            void request();
          }
        }
        noteLiveThinking(event.item.type === "reasoning");
        return;
      }
      const rewind = timelineRewind(event);
      if (rewind || event.type === "replacement" || event.type === "subscription_restored") {
        if (rewind) {
          // Keep live usage for earlier turns that survived the rewind.
          for (const row of entries) {
            if (row.turnId && row.seqStart >= rewind.retireFromSeq && row.seqStart < rewind.seq) usageByTurn.delete(row.turnId);
          }
          recorded = [];
          sessionModels = [];
          works.clear();
          lineCounts.clear();
        }
        windowPages = null;
        entries = [];
        workEntries = [];
        footers = new Map();
        index = null;
        clearLive();
        orphanCalls.clear();
        // A new epoch numbers its rows again, and the subscription may have missed a turn change.
        highestSeq = -1;
        bounds = [];
        missedSeq = -1;
        readSeq = -1;
        boundAtNextRead = true;
        liveThinking = false;
        liveRevision++;
        if (event.type === "replacement") usageByTurn.clear();
        recordedStale = true;
        publish();
        if (retained()) void refresh();
      } else if (event.type === "turn_started" || event.type === "turn_completed" ||
        event.type === "turn_failed" || event.type === "turn_canceled") {
        // Only a provider-reported turn ID can attribute usage to history.
        if (event.type === "turn_completed" && event.turnId && event.usage) {
          usageByTurn.set(event.turnId, { ...event.usage });
        }
        orphanCalls.clear();
        if (event.type !== "turn_started") {
          // The server records every ended turn's timing, and usage on completion.
          recordedStale = true;
          addBound(highestSeq);
        } else {
          // Calls placed in the timeline stay with their turn until a read holds them; the others go.
          let dropped = false;
          for (const key of live.keys()) {
            if (liveSeqs.has(key)) continue;
            live.delete(key);
            liveTurns.delete(key);
            dropped = true;
          }
          if (dropped) liveRevision++;
        }
        noteLiveThinking(false);
        turnUnread = true;
        if (retained()) void refresh();
        else markLiveStale();
      }
    });
  }

  function disconnect() {
    if (retained() || observers) return;
    generation++;
    dirty = false;
    unsubscribe?.();
    unsubscribe = null;
    windowPages = null;
    entries = [];
    workEntries = [];
    fromStart = false;
    footers = new Map();
    index = null;
    clearLive();
    orphanCalls.clear();
    readForLive = false;
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
    retries = 0;
    highestSeq = -1;
    bounds = [];
    missedSeq = -1;
    readSeq = -1;
    liveThinking = false;
    liveStale = false;
    turnUnread = false;
    works.clear();
    lineCounts.clear();
    // Turns may end unheard until the store subscribes again: their records are asked for afresh.
    recordedStale = true;
  }

  function clearLive() {
    live.clear();
    liveSeqs.clear();
    liveTurns.clear();
  }

  function addBound(seq: number) {
    bounds.push(seq);
    bounds.sort((a, b) => a - b);
  }

  /** The turn ID the span's entries carry, newest first: a turn's first entries can lack one. */
  function spanTurnId(span: TurnSpan): string | undefined {
    for (let at = span.end; at >= span.start; at--) {
      const turnId = workEntries[at]!.turnId;
      if (turnId) return turnId;
    }
    return undefined;
  }

  /**
   * Whether a live call at row `seq` belongs to `span`: from its first row
   * on, and up to the first bound at or past its last row. A call the daemon
   * sent without its row goes by the turn it named, if any.
   */
  function inSpan(span: TurnSpan, seq: number | undefined, turnId: string | undefined): boolean {
    // A call the daemon names another turn for is not this one's, wherever its row: a canceled turn's
    // last update can come after the next turn has begun.
    const own = turnId ? spanTurnId(span) : undefined;
    if (own && own !== turnId) return false;
    if (seq === undefined) return true;
    if (seq < workEntries[span.start]!.seqStart) return false;
    const last = lastRowOf(workEntries, span.start, span.end);
    const bound = bounds.find((candidate) => candidate >= last);
    return bound === undefined || seq <= bound;
  }

  /**
   * The running turn of the last read. Not always the last span: a canceled turn's late update to a call ID
   * the running turn used again lands at the end of the timeline, under the canceled turn's ID.
   */
  function runningSpan(): TurnSpan | undefined {
    const { spans } = turnIndex();
    for (let at = spans.length - 1; at >= 0; at--) if (spans[at]!.active) return spans[at];
    return undefined;
  }

  /** Whether a live call belongs to the running turn of the last read; one that does not asks for a read. */
  function joinsRunningTurn(seq: number | undefined, turnId: string | undefined): boolean {
    const span = runningSpan();
    return span !== undefined && inSpan(span, seq, turnId);
  }

  /** The live calls of the span's turn. */
  function liveFor(span: TurnSpan): ReadonlyMap<string, ToolCallTimelineItem> {
    let mine: Map<string, ToolCallTimelineItem> | null = null;
    for (const key of live.keys()) {
      if (inSpan(span, liveSeqs.get(key), liveTurns.get(key))) continue;
      mine ??= new Map(live);
      mine.delete(key);
    }
    return mine ?? live;
  }

  function retained(): boolean {
    return targets.size > 0 || liveRetains > 0;
  }

  function turnIndex(): TurnIndex {
    if (index) return index;
    const spans = splitTurns(workEntries, split);
    const byReply = new Map<string, TurnSpan>();
    const replies = new Map<string, number>();
    for (const span of spans) {
      if (span.reply) {
        const key = workAnchorKey({ kind: "reply", ...span.reply });
        replies.set(key, (replies.get(key) ?? 0) + 1);
        byReply.set(key, span);
      }
    }
    // Two turns whose final replies cannot be told apart draw neither card.
    for (const [key, count] of replies) if (count > 1) byReply.delete(key);
    index = { spans, byReply };
    return index;
  }

  /**
   * A call the subscription delivered. Copied only while something retains
   * the live anchor. Only a change of status, kind, path or command notifies
   * that listener. Streamed output, or another chunk of the same edit, does not.
   */
  /**
   * Whether the newest item the subscription delivered is a thought: the
   * running card says the agent is thinking, which the standard level draws
   * no row for. Only a change is published, not every streamed chunk.
   */
  function noteLiveThinking(next: boolean) {
    if (liveThinking === next) return;
    liveThinking = next;
    liveRevision++;
    workListeners.get(workAnchorKey({ kind: "live" }))?.forEach((listener) => listener());
  }

  function noteLiveCall(item: ToolCallTimelineItem, seq: number | undefined, turnId: string | undefined) {
    const listeners = workListeners.get(workAnchorKey({ kind: "live" }));
    if (!item.callId) return;
    // Nobody is drawing the running card, so the call's payload is not copied; a card that mounts later
    // reads again for it (`retainLive`). A retained card is about to subscribe, so it keeps the call.
    if (!listeners?.size && liveRetains === 0) {
      if (seq !== undefined) missedSeq = Math.max(missedSeq, seq);
      return;
    }
    const key = liveKeyOf(item.callId, turnId);
    const previous = live.get(key);
    const turn = previous ? runningSpan() : undefined;
    const placedBefore = turn ? inSpan(turn, liveSeqs.get(key), liveTurns.get(key)) : null;
    const merged = mergeToolCall(previous, item);
    live.set(key, merged);
    if (seq !== undefined) liveSeqs.set(key, seq);
    if (turnId) liveTurns.set(key, turnId);
    // An update is a new row, which can place the call past a turn's end; streamed output alone changes nothing.
    if (previous && liveCallSignature(previous) === liveCallSignature(merged) &&
      (!turn || inSpan(turn, liveSeqs.get(key), liveTurns.get(key)) === placedBefore)) return;
    liveRevision++;
    listeners?.forEach((listener) => listener());
  }

  /**
   * The card for `anchor`, or null when this row does not draw it or the turn
   * folded nothing. `owns` says whether the plugin draws a reply's row.
   */
  function work(anchor: WorkAnchor, owns: (text: string) => boolean, passThroughTools = ""): TurnWork | null {
    const key = workAnchorKey(anchor);
    const cached = works.get(key);
    const { byReply } = turnIndex();
    const span = anchor.kind === "reply" ? byReply.get(key) : liveStale ? undefined : runningSpan();
    const dependsOnLive = anchor.kind === "live" || (span?.active ?? false);
    if (cached && cached.entries === workEntries && cached.owns === owns && cached.passThroughTools === passThroughTools &&
      (!dependsOnLive || cached.liveRevision === liveRevision)) return cached.work;
    let next: TurnWork | null = null;
    if (span && (anchor.kind === "live" || (span.reply !== null && owns(span.reply.text)))) {
      // The running card's key names its turn: details opened from one turn's card stay that turn's,
      // and the next turn's card, under another key, never takes them over.
      const workKey = anchor.kind === "live" ? liveWorkKey(workEntries[span.start]!, workScope) : key;
      const collected = collectTurnWork(workEntries, span, workKey, liveFor(span), liveThinking, passThroughTools, workScope);
      if (anchor.kind === "reply") {
        const footer = get(anchor.at, anchor.text);
        if (footer && footer.durationMs !== null) collected.durationMs = footer.durationMs;
      }
      next = collected.steps.length || collected.failedCalls > 0 || collected.current ? collected : null;
    }
    if (cached && cached.passThroughTools === passThroughTools && workSignature(cached.work) === workSignature(next)) next = cached.work;
    works.set(key, { entries: workEntries, liveRevision, owns, passThroughTools, work: next });
    return next;
  }

  /** A folded edit's added and removed lines, measured once per call. */
  /** `turn`: the card's turn (`TurnWork.liveKey`); a provider can use a call ID again in another turn. */
  function lineCount(callId: string, item: ToolCallTimelineItem, measure: (item: ToolCallTimelineItem) => LineCount | null, turn = "") {
    const key = `${turn}\u0000${callId}`;
    if (lineCounts.has(key)) return lineCounts.get(key)!;
    const count = item.status === "completed" ? measure(item) : null;
    if (item.status === "completed") lineCounts.set(key, count);
    return count;
  }

  return {
    get,
    work,
    lineCount,
    subscribeWork(anchor: WorkAnchor, listener: () => void) {
      const key = workAnchorKey(anchor);
      let set = workListeners.get(key);
      if (!set) workListeners.set(key, set = new Set());
      set.add(listener);
      return () => {
        set!.delete(listener);
        if (!set!.size) {
          workListeners.delete(key);
          works.delete(key);
        }
      };
    },
    /**
     * A live-anchor caller keeps the read back to the running turn's start.
     * The product card does not call this.
     */
    retainLive() {
      const resumed = !retained();
      liveRetains++;
      connect();
      // Calls went uncopied since the last read: read past them. The tail page is shared by every store of
      // the agent and kept until a turn event, so it may predate them too, whether or not this store has read.
      // A read in flight may have read its tail before them, and clears `dirty` once it lands: ask past it.
      // The mark stays until a published read holds the row (`readSeq`): a read that lands while nothing
      // retains is not published.
      const missed = missedSeq > readSeq;
      if (missed) {
        readForLive = true;
        pageReader.invalidate();
      }
      // A read in flight, or one given up, has not published its entries: ask, and the read that lands
      // keeps asking only if its own entries need more (`dirty`).
      if (resumed) resume();
      else if (missed || pending || readForLive || !entries.length || needsOlder(entries, fromStart)) void request();
      // The running card passes from row to row as rows arrive: the row
      // giving it up releases in the same commit the next row retains. The
      // release waits for that commit to finish, so the store neither drops
      // the turn's live calls in between nor counts itself unretained while
      // the commit's other rows report the agent's status.
      let released = false;
      return () => {
        if (released) return;
        released = true;
        queueMicrotask(() => {
          liveRetains = Math.max(0, liveRetains - 1);
          disconnect();
        });
      };
    },
    refresh,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setRunning(next: boolean) {
      if (running === next) return;
      running = next;
      if (retained()) void refresh();
    },
    observe() {
      observers++;
      connect();
      return () => { observers--; disconnect(); };
    },
    retain(at: number, text: string) {
      const resumed = !retained();
      const target = { at, text };
      targets.add(target);
      connect();
      // As for `retainLive`: the published entries say nothing of a read in flight or given up.
      if (resumed) resume();
      else if (pending || readForLive || !entries.length || needsOlder(entries, fromStart)) void request();
      // As for `retainLive`: a virtualised list swaps a reply row for the next in one commit, and the store
      // must not count itself unretained in between, or it would read afresh at each swap.
      let released = false;
      return () => {
        if (released) return;
        released = true;
        queueMicrotask(() => {
          targets.delete(target);
          disconnect();
        });
      };
    },
  };
}

const stores = new WeakMap<PaseoApi, Map<string, ReturnType<typeof createTurnFooterStore>>>();

/** The agent's one footer store, shared by its reply footers and work cards. */
function useFooterStore(paseo: PaseoApi, agentId: string) {
  const turnUsage = useRpc(turnUsageRpc);
  const turnUsageRef = useRef(turnUsage);
  turnUsageRef.current = turnUsage;
  return useMemo(() => {
    let agents = stores.get(paseo);
    if (!agents) stores.set(paseo, agents = new Map());
    let store = agents.get(agentId);
    if (!store) agents.set(agentId, store = createTurnFooterStore(() => paseo.agents.ref(agentId).timeline,
      async (since) => {
        const result = await turnUsageRef.current({ agentId, since });
        return result ? { turns: result.turns ?? [], sessionModels: result.sessionModels } : { turns: [] };
      },
      getAgentTimelinePageReader(paseo, agentId)));
    return store;
  }, [paseo, agentId]);
}

export type TurnFooterStore = ReturnType<typeof createTurnFooterStore>;

/**
 * A row's work card (`turn-work.ts`), or null. A finished reply rides on the
 * read its footer already retains. The live anchor keeps that read back to
 * the running turn, and the product card does not use it. A null anchor
 * subscribes to nothing.
 */
/**
 * `retain`: a live anchor keeps the store reading the running turn. A reader
 * that only takes over a card another row still retains passes false.
 */
export function useTurnWork(paseo: PaseoApi, agentId: string, anchor: WorkAnchor | null, owns: (text: string) => boolean,
  running: boolean | null = null, retain = true) {
  const store = useFooterStore(paseo, agentId);
  const { passThroughTools } = useEnhancerPreferences();
  useLayoutEffect(() => { if (typeof running === "boolean") store.setRunning(running); }, [store, running]);
  const key = anchor ? workAnchorKey(anchor) : null;
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const live = anchor?.kind === "live" && retain;
  useLayoutEffect(() => {
    if (live) return store.retainLive();
  }, [store, live]);
  const subscribe = useCallback((listener: () => void) => {
    const current = anchorRef.current;
    return current ? store.subscribeWork(current, listener) : () => {};
  }, [store, key]);
  const getSnapshot = useCallback(() => anchorRef.current ? store.work(anchorRef.current, owns, passThroughTools) : null,
    [store, key, owns, passThroughTools]);
  return { store, work: useSyncExternalStore(subscribe, getSnapshot, getSnapshot) };
}

export function useTurnFooter(paseo: PaseoApi, agentId: string, at: number, text: string, running: boolean | null,
  observeOnly = false) {
  const store = useFooterStore(paseo, agentId);
  const enabled = typeof running === "boolean";
  const targetAt = observeOnly ? 0 : at;
  const targetText = observeOnly ? "" : text;
  useLayoutEffect(() => { if (enabled) store.setRunning(running); }, [store, enabled, running]);
  useLayoutEffect(() => {
    if (enabled) return observeOnly ? store.observe() : store.retain(targetAt, targetText);
  }, [store, enabled, targetAt, targetText, observeOnly]);
  const getSnapshot = useCallback(() => enabled && !observeOnly ? store.get(targetAt, targetText) : null,
    [store, enabled, observeOnly, targetAt, targetText]);
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/** Read at each build: the level and chat switch decide what the host lays out. */
function droppedByHost(entry: Entry): boolean {
  return hostDropsItem(entry.item, getEnhancerPreferences());
}
