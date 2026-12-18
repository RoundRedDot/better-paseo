import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { attachedUploadImages, uploadImages } from "../shared/upload-images";
import type { PaseoAgentTimelineHandle } from "./paseo-types";
import { matchesImage } from "./image-attachments";

async function findUpload(timeline: PaseoAgentTimelineHandle, path: string, mime: string) {
  let cursor: NonNullable<Parameters<PaseoAgentTimelineHandle["refetch"]>[0]>["cursor"];
  // Task details usually show the first prompt or the latest one. Check both ends first.
  let first = true;
  for (;;) {
    const page = await timeline.refetch({
      direction: first ? "after" : cursor ? "before" : "tail", projection: "projected", limit: first ? 12 : 64, ...(cursor ? { cursor } : {}),
    });
    if (page.error || page.gap || page.staleCursor || (cursor && page.reset)) return;
    for (const { item } of page.entries) {
      if (item.type !== "user_message") continue;
      const rawImages = "images" in item ? item.images : undefined;
      const attached = attachedUploadImages(rawImages).find(
        image => image.path === path && image.mime === mime,
      );
      if (attached) return attached;
      if (!item.text.includes(path)) continue;
      const image = uploadImages(item.text).find(image => image.path === path && image.mime === mime);
      if (image) return image;
    }

    if (first) {
      if (!page.hasNewer) return;
      first = false;
      continue;
    }
    if (!page.hasOlder) return;
    const next = page.startCursor;
    if (!next || cursor && (next.epoch !== cursor.epoch || next.seq >= cursor.seq)) return;
    cursor = next;
  }
}

export async function readUploadImage(timeline: PaseoAgentTimelineHandle, home: string, path: string, mime: string, limit: number) {
  const image = await findUpload(timeline, path, mime);
  if (!image) throw new Error("Image not found in this conversation");
  const expected = join(await realpath(home), "uploads", basename(dirname(path)), image.name);
  if (await realpath(path) !== expected) throw new Error("Invalid upload path");
  const file = await open(expected, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const entry = await file.stat();
    if (!entry.isFile() || entry.size !== image.size) throw new Error("Upload changed");
    if (entry.size > limit) throw new Error("Too large to preview");
    const bytes = Buffer.alloc(entry.size);
    const result = await file.read(bytes, 0, bytes.length, 0);
    if (result.bytesRead !== entry.size || !matchesImage(bytes, mime)) throw new Error("Invalid image file");
    return bytes;
  } finally {
    await file.close();
  }
}
