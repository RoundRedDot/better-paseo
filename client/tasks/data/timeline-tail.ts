import type { PaseoAgentTimelineHandle } from "@getpaseo/client";

type Timeline = Pick<PaseoAgentTimelineHandle, "refetch">;
type Page = Awaited<ReturnType<Timeline["refetch"]>>;

// Paseo 0.23 can stop a page at 512 KiB before it reaches the requested row count.
// Keep the tail's end cursor for replaying live events, even when older rows supply the text.
export async function readTimelineTail(
  timeline: Timeline,
  limit: number,
  current: () => boolean,
  enough?: (page: Page) => boolean,
): Promise<Page> {
  const tail = await timeline.refetch({ direction: "tail", projection: "projected", limit });
  let page = tail;
  let entries = tail.entries;
  while (current() && !page.error && page.hasOlder && entries.length < limit && !enough?.(page)) {
    const cursor = page.startCursor;
    if (!cursor) throw new Error("Missing timeline cursor");
    page = await timeline.refetch({ direction: "before", projection: "projected", cursor, limit: limit - entries.length });
    if (page.error || page.reset || page.gap || page.staleCursor || page.epoch !== tail.epoch ||
        !page.entries.length || (page.startCursor && page.startCursor.seq >= cursor.seq)) {
      throw new Error(page.error || "Timeline changed during pagination");
    }
    entries = [...page.entries, ...entries];
  }
  return entries === tail.entries ? tail : { ...tail, entries };
}
