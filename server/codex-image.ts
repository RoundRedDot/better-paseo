import type { BigIntStats } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { sessionHome, type SessionHomes } from "./session-home";
import { findCodexRollout, type SessionAgent } from "./tasks/session-tokens";
import type { PaseoAgentTimelineHandle } from "./paseo-types";

interface RolloutRow {
  timestamp?: string;
  type: string;
  payload?: {
    type: string;
    name?: string;
    call_id?: string;
    thread_id?: string;
    item?: { type: string; path?: string };
    output?: { type: string; image_url?: string }[];
  };
}

interface IndexedCall {
  callId: string;
  views: { path?: string; at: number }[];
  outputOffset: number;
  outputLength: number;
}

interface ParsedOutput {
  callId: string | undefined;
  images: (string | undefined)[];
}

type Index = IndexedCall[] | null;
const indexes = new Map<string, { stamp: BigIntStats; pending: Promise<Index> }>();
const inflightOutputs = new Map<string, Promise<ParsedOutput | null>>();

function sameStamp(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

// Never assume growth means append-only. Rebuild even if only the timestamps changed.
async function rolloutIndex(file: FileHandle, path: string, session: string, stamp: BigIntStats) {
  const key = session + "\0" + path;
  const cached = indexes.get(key);
  if (cached && sameStamp(cached.stamp, stamp)) {
    return cached.pending;
  }
  const pending = scanRollout(file, session);
  indexes.delete(key);
  if (indexes.size >= 16) indexes.delete(indexes.keys().next().value!);
  indexes.set(key, { stamp, pending });
  let keep = false;
  try {
    const calls = await pending;
    // Bound retained metadata, even for rollouts with unusually long paths.
    keep = !!calls && calls.reduce((size, c) =>
      size + c.callId.length + c.views.reduce((n, view) => n + 64 + (view.path?.length ?? 0), 0), 0) <= 256 * 1024;
    return calls;
  } finally {
    if (!keep && indexes.get(key)?.pending === pending) indexes.delete(key);
  }
}

async function scanRollout(file: FileHandle, session: string): Promise<Index> {
  const calls: IndexedCall[] = [];
  let call: IndexedCall | undefined;
  function consume(line: Buffer, offset: number) {
    if (!line.includes('"custom_tool_call"') && !line.includes('"ImageView"') &&
        !(call && line.includes('"custom_tool_call_output"'))) return true;
    let row: RolloutRow;
    try {
      row = JSON.parse(line.toString());
    } catch {
      return false;
    }
    const part = row.payload;
    if (!part) return true;
    if (row.type === "response_item" && part.type === "custom_tool_call") {
      call = !call && part.name === "exec" && part.call_id
        ? { callId: part.call_id, views: [], outputOffset: -1, outputLength: 0 } : undefined;
    } else if (call && row.type === "event_msg" && part.type === "item_completed" && part.item?.type === "ImageView") {
      if (part.thread_id !== session) return false;
      if (!call.views.length) calls.push(call);
      call.views.push({ path: part.item.path, at: Date.parse(row.timestamp ?? "") });
    } else if (call && row.type === "response_item" && part.type === "custom_tool_call_output") {
      call.outputOffset = offset;
      call.outputLength = line.length;
      call = undefined;
    }
    return true;
  }

  // Track byte offsets across chunk boundaries, including an unterminated final row.
  const chunks: Buffer[] = [];
  let offset = 0;
  for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 4 * 1024 * 1024 })) {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(10, start);
      if (end === -1) break;
      const tail = chunk.subarray(start, end);
      const line = chunks.length ? Buffer.concat([...chunks, tail]) : tail;
      if (!consume(line, offset)) return null;
      chunks.length = 0;
      offset += line.length + 1;
      start = end + 1;
    }
    if (start < chunk.length) chunks.push(chunk.subarray(start));
  }
  if (chunks.length && !consume(Buffer.concat(chunks), offset)) return null;
  return calls;
}

async function readSlice(fh: FileHandle, offset: number, length: number): Promise<Buffer | null> {
  const buf = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await fh.read(buf, filled, length - filled, offset + filled);
    if (bytesRead === 0) return null;
    filled += bytesRead;
  }
  return buf;
}

async function parseOutputSlice(fh: FileHandle, offset: number, length: number): Promise<ParsedOutput | null> {
  const slice = await readSlice(fh, offset, length);
  if (!slice) return null;
  let row: RolloutRow;
  try {
    row = JSON.parse(slice.toString("utf8")) as RolloutRow;
  } catch {
    return null;
  }
  const part = row.payload;
  if (row.type !== "response_item" || part?.type !== "custom_tool_call_output" || !Array.isArray(part.output)) {
    return null;
  }
  return {
    callId: part.call_id,
    images: part.output.filter(item => item?.type === "input_image").map(item => item.image_url),
  };
}

function readOutputRow(
  fh: FileHandle,
  path: string,
  stamp: BigIntStats,
  offset: number,
  length: number,
): Promise<ParsedOutput | null> {
  const key = `${path}\0${stamp.dev}:${stamp.ino}:${stamp.size}:${stamp.mtimeNs}:${stamp.ctimeNs}:${offset}:${length}`;
  const existing = inflightOutputs.get(key);
  if (existing) return existing;
  const pending: Promise<ParsedOutput | null> = parseOutputSlice(fh, offset, length).finally(() => {
    if (inflightOutputs.get(key) === pending) inflightOutputs.delete(key);
  });
  inflightOutputs.set(key, pending);
  return pending;
}

/**
 * Codex records ImageView paths between an exec call and its output. The
 * output carries the pixels in display order, even after a temp file moves.
 * Never open the recorded paths. Match the complete ordered gallery first.
 * When that gallery repeats with different bytes, require a unique event
 * near the reply time. Paseo timestamps receipt, slightly after ImageView.
 */
export async function readCodexImage(agent: SessionAgent, target: string, mime: string, limit: number, imageBatch?: readonly string[], imageReplyAt?: number, timeline?: PaseoAgentTimelineHandle, homes: SessionHomes = {}): Promise<Buffer | null> {
  const session = agent.persistence?.sessionId;
  if (!session) return null;
  // An unavailable home rules out the rollout, not an explicit attachment import.
  const location = await sessionHome(agent.provider, homes).catch(() => null);
  if (location?.family !== "codex") return null;
  const rollout = await findCodexRollout(agent.createdAt, session, { includeArchived: true, codexDir: location.dir });
  if (!rollout) return null;
  const url = pathToFileURL(target).href;
  for (let attempt = 0; attempt < 2; attempt++) {
    const file = await open(rollout, "r");
    try {
      const stamp = await file.stat({ bigint: true });
      const calls = await rolloutIndex(file, rollout, session, stamp);
      const result = calls
        ? await resolveFromIndex(file, rollout, stamp, calls, target, url, mime, limit, imageBatch, imageReplyAt, timeline)
        : null;
      if (sameStamp(stamp, await file.stat({ bigint: true }))) return result;
    } finally {
      await file.close();
    }
  }
  return null;
}

async function resolveFromIndex(
  fh: FileHandle,
  rollout: string,
  stamp: BigIntStats,
  calls: IndexedCall[],
  target: string,
  url: string,
  mime: string,
  limit: number,
  imageBatch?: readonly string[],
  imageReplyAt?: number,
  timeline?: PaseoAgentTimelineHandle,
): Promise<Buffer | null> {
  let repeated = false;
  let repeatedImage: string | undefined;
  let exact: Buffer | null = null;
  let exactConflict = false;
  let timed: Buffer | null = null;
  let ambiguous = false;
  let found: Buffer | null = null;
  let conflict = false;

  for (const entry of calls) {
    const views: { index: number; at: number }[] = [];
    entry.views.forEach(({ path, at }, index) => {
      if (path === target || path === url) views.push({ index, at });
    });
    if (!views.length) continue;
    if (entry.outputOffset < 0) return null;
    const output = await readOutputRow(fh, rollout, stamp, entry.outputOffset, entry.outputLength);
    const count = entry.views.length;
    if (!output || output.callId !== entry.callId || output.images.length !== count) {
      return null;
    }

    const nearReply = imageReplyAt !== undefined && Math.abs(imageReplyAt - entry.views[0]!.at) <= 1000;
    const batchMatches = imageBatch?.length === count && entry.views.every((view, i) => {
      const expected = imageBatch[i];
      return expected && (view.path === expected || view.path === pathToFileURL(expected).href);
    });
    if (views.length > 1) {
      repeated = true;
      if (imageReplyAt === undefined || !views.some(view => Math.abs(view.at - imageReplyAt) <= 1000)) continue;
      if (repeatedImage || !timeline || imageBatch?.length !== 1 || imageBatch[0] !== target) return null;
      const position = await repeatedViewPosition(timeline, url, views, imageReplyAt);
      if (position < 0) return null;
      repeatedImage = output.images[views[position]!.index];
      if (!repeatedImage) return null;
      continue;
    }
    const bytes = decodeImage(output.images[views[0]!.index], mime, limit);
    if (!bytes) return null;
    if (batchMatches) {
      if (exact && !exact.equals(bytes)) exactConflict = true;
      if (nearReply) {
        if (timed) ambiguous = true;
        timed = bytes;
      }
      exact = bytes;
    }
    if (found && !found.equals(bytes)) conflict = true;
    found = bytes;
  }

  if (repeatedImage) return timed ? null : decodeImage(repeatedImage, mime, limit);
  if (repeated || exactConflict) return ambiguous ? null : timed;
  return exact ?? (conflict ? null : found);
}

function decodeImage(uri: string | undefined, mime: string, limit: number) {
  const prefix = `data:${mime};base64,`;
  if (!uri?.startsWith(prefix)) return null;
  const encoded = uri.slice(prefix.length);
  if (encoded.length > Math.ceil(limit / 3) * 4) throw new Error("Too large to preview");
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.toString("base64") !== encoded) return null;
  return bytes;
}

// A single exec can overwrite one preview path between views. Paseo emits
// separate replies without view ids. Require a one-to-one ordered match.
async function repeatedViewPosition(
  timeline: PaseoAgentTimelineHandle, url: string, views: readonly { at: number }[], replyAt: number,
): Promise<number> {
  const replies: number[] = [];
  const start = views[0]!.at - 1000;
  const end = views[views.length - 1]!.at + 1000;
  let cursor: NonNullable<Parameters<PaseoAgentTimelineHandle["refetch"]>[0]>["cursor"];
  for (;;) {
    const page = await timeline.refetch({
      direction: cursor ? "before" : "tail", projection: "projected", limit: 64, ...(cursor ? { cursor } : {}),
    });
    if (page.error || page.gap || page.staleCursor || (cursor && page.reset)) return -1;
    for (const entry of [...page.entries].reverse()) {
      const at = Date.parse(entry.timestamp);
      if (at >= start && at <= end && entry.item.type === "assistant_message" &&
          entry.item.text.trim() === "![Image](" + url + ")") replies.push(at);
    }
    if (!page.hasOlder || (page.entries.length && Date.parse(page.entries[0]!.timestamp) < start)) break;
    const next = page.startCursor;
    if (!next || cursor && (next.epoch !== cursor.epoch || next.seq >= cursor.seq)) return -1;
    cursor = next;
  }
  replies.reverse();
  if (replies.length !== views.length || replies.indexOf(replyAt) !== replies.lastIndexOf(replyAt)) return -1;
  if (!views.every((view, i) => Math.abs(view.at - replies[i]!) <= 1000)) return -1;
  return replies.indexOf(replyAt);
}
