import { open } from "node:fs/promises";
import { pathToFileURL } from "node:url";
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

/**
 * Codex records ImageView paths between an exec call and its output. The
 * output carries the pixels in display order, even after a temp file moves.
 * Never open the recorded paths. Match the complete ordered gallery first.
 * When that gallery repeats with different bytes, require a unique event
 * near the reply time. Paseo timestamps receipt, slightly after ImageView.
 */
export async function readCodexImage(agent: SessionAgent, target: string, mime: string, limit: number, imageBatch?: readonly string[], imageReplyAt?: number, timeline?: PaseoAgentTimelineHandle): Promise<Buffer | null> {
  const session = agent.persistence?.sessionId;
  if (agent.provider !== "codex" || !session) return null;
  const rollout = await findCodexRollout(agent.createdAt, session, { includeArchived: true });
  if (!rollout) return null;
  const url = pathToFileURL(target).href;
  const file = await open(rollout, "r");
  let call: string | undefined;
  let count = 0;
  const views: { index: number; at: number }[] = [];
  let repeated = false;
  let repeatedImage: string | undefined;
  let batchMatches = false;
  let exact: Buffer | null = null;
  let exactConflict = false;
  let nearReply = false;
  let timed: Buffer | null = null;
  let ambiguous = false;
  let found: Buffer | null = null;
  let conflict = false;
  try {
    for await (const line of file.readLines()) {
      // Avoid parsing unrelated tool outputs (which can contain large images).
      if (!line.includes('"custom_tool_call"') && !line.includes('"ImageView"') &&
          !(call && line.includes('"custom_tool_call_output"'))) continue;
      let row: RolloutRow;
      try {
        row = JSON.parse(line);
      } catch {
        // The last line may still be in flight.
        return null;
      }
      const part = row.payload;
      if (!part) continue;
      if (row.type === "response_item" && part.type === "custom_tool_call") {
        if (call && views.length) return null;
        call = !call && part.name === "exec" ? part.call_id : undefined;
        batchMatches = !!imageBatch;
        count = 0;
        views.length = 0;
        continue;
      }
      if (!call) continue;
      if (row.type === "event_msg" && part.type === "item_completed" && part.item?.type === "ImageView") {
        if (part.thread_id !== session) return null;
        if (count === 0) {
          nearReply = imageReplyAt !== undefined && row.timestamp !== undefined &&
            Math.abs(imageReplyAt - Date.parse(row.timestamp)) <= 1000;
        }
        const expected = imageBatch?.[count];
        if (!expected || (part.item.path !== expected && part.item.path !== pathToFileURL(expected).href)) {
          batchMatches = false;
        }
        if (part.item.path === url || part.item.path === target) {
          views.push({ index: count, at: Date.parse(row.timestamp ?? "") });
        }
        count++;
        continue;
      }
      if (row.type !== "response_item" || part.type !== "custom_tool_call_output") continue;
      const matches = part.call_id === call;
      call = undefined;
      if (!views.length) continue;
      if (!matches || !Array.isArray(part.output)) return null;
      const images = part.output.filter(item => item.type === "input_image");
      if (images.length !== count) return null;
      if (views.length > 1) {
        repeated = true;
        if (imageReplyAt === undefined || !views.some(view => Math.abs(view.at - imageReplyAt) <= 1000)) continue;
        if (repeatedImage || !timeline || imageBatch?.length !== 1 || imageBatch[0] !== target) return null;
        const position = await repeatedViewPosition(timeline, url, views, imageReplyAt);
        if (position < 0) return null;
        repeatedImage = images[views[position]!.index]?.image_url;
        if (!repeatedImage) return null;
        continue;
      }
      const bytes = decodeImage(images[views[0]!.index]?.image_url, mime, limit);
      if (!bytes) return null;
      if (batchMatches && imageBatch?.length === count) {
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
    if (views.length && call) return null;
    if (repeatedImage) return timed ? null : decodeImage(repeatedImage, mime, limit);
    if (repeated || exactConflict) return ambiguous ? null : timed;
    return exact ?? (conflict ? null : found);
  } finally {
    await file.close();
  }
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
