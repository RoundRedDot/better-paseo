import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pluginDataDir } from "./plugin-data";

function hash(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

export function matchesImage(bytes: Buffer, mime: string) {
  switch (mime) {
    case "image/png": return bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
    case "image/jpeg": return bytes.toString("hex", 0, 3) === "ffd8ff";
    case "image/gif": return /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6));
    case "image/webp": return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    case "image/bmp": return bytes.toString("ascii", 0, 2) === "BM";
    case "image/avif": return /^ftypavi[fs]$/.test(bytes.toString("ascii", 4, 12));
    case "image/x-icon": return bytes.toString("hex", 0, 4) === "00000100";
    default: return false;
  }
}

// Publish complete files only. The first import owns that reply even if the source changes.
async function publish(dir: string, name: string, data: Buffer | string) {
  const temp = join(dir, randomUUID());
  try {
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    try {
      await link(temp, join(dir, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  } finally {
    await unlink(temp);
  }
}

export function replyAttachment(agentId: string, at: number, target: string) {
  const dir = join(pluginDataDir(), "image-attachments");
  const name = hash(JSON.stringify([agentId, at, target])) + ".ref";
  async function read() {
    let digest: string;
    try {
      digest = await readFile(join(dir, name), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid image reference");
    const bytes = await readFile(join(dir, digest));
    if (hash(bytes) !== digest) throw new Error("Invalid image attachment");
    return bytes;
  }
  async function offer(mime: string, limit: number) {
    if (mime === "image/svg+xml") return undefined;
    try {
      const path = await realpath(target);
      const entry = await stat(path);
      return entry.isFile() && entry.size <= limit ? path : undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  async function save(approved: string, mime: string, limit: number) {
    if (approved !== await offer(mime, limit)) throw new Error("Image path changed");
    const file = await open(approved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const entry = await file.stat();
      if (!entry.isFile() || entry.size > limit) throw new Error("Image file changed");
      const bytes = Buffer.alloc(entry.size);
      const result = await file.read(bytes, 0, bytes.length, 0);
      if (result.bytesRead !== bytes.length || !matchesImage(bytes, mime)) throw new Error("Invalid image file");
      const digest = hash(bytes);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await publish(dir, digest, bytes);
      await publish(dir, name, digest);
      return await read();
    } finally {
      await file.close();
    }
  }
  return { read, offer, save };
}
