import { open } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { findCodexRollout, type SessionAgent } from "./tasks/session-tokens";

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
export async function readCodexImage(agent: SessionAgent, target: string, mime: string, limit: number, imageBatch?: readonly string[], imageReplyAt?: number): Promise<Buffer | null> {
  const session = agent.persistence?.sessionId;
  if (agent.provider !== "codex" || !session) return null;
  const rollout = await findCodexRollout(agent.createdAt, session, { includeArchived: true });
  if (!rollout) return null;
  const url = pathToFileURL(target).href;
  const file = await open(rollout, "r");
  let call: string | undefined;
  let count = 0;
  let index = -1;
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
        if (call && index >= 0) return null;
        call = !call && part.name === "exec" ? part.call_id : undefined;
        batchMatches = !!imageBatch;
        count = 0;
        index = -1;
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
          if (index !== -1) return null;
          index = count;
        }
        count++;
        continue;
      }
      if (row.type !== "response_item" || part.type !== "custom_tool_call_output") continue;
      const matches = part.call_id === call;
      call = undefined;
      if (index < 0) continue;
      if (!matches || !Array.isArray(part.output)) return null;
      const images = part.output.filter(item => item.type === "input_image");
      const uri = images[index]?.image_url;
      const prefix = `data:${mime};base64,`;
      if (images.length !== count || !uri?.startsWith(prefix)) return null;
      const encoded = uri.slice(prefix.length);
      if (encoded.length > Math.ceil(limit / 3) * 4) throw new Error("Too large to preview");
      const bytes = Buffer.from(encoded, "base64");
      if (!bytes.length || bytes.toString("base64") !== encoded) return null;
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
    if (index >= 0 && call) return null;
    if (exactConflict) return ambiguous ? null : timed;
    return exact ?? (conflict ? null : found);
  } finally {
    await file.close();
  }
}
