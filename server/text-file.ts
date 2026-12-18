import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import { isHtmlPath } from "../shared/file-rpc";
import { TEXT_PREVIEW_MIB, isPdfPath, previewsAsText, type TextFileErrorKind } from "../shared/text-file-rpc";

/**
 * Past this the panel would hold more text than anyone reads in it, and the
 * whole file travels through the relay on every open. The editor is one press
 * away for anything larger.
 */
export const MAX_TEXT_BYTES = TEXT_PREVIEW_MIB * 1024 * 1024;
// Self-contained HTML previews often embed images as data URLs.
export const MAX_HTML_BYTES = 20 * 1024 * 1024;
/** Cap for base64-encoded PDF payloads sent over RPC for outside-workspace preview. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export type TextFileResult =
  | { text: string; bytes: number }
  | { error: string; errorKind: TextFileErrorKind; bytes?: number };

export type PdfFileResult =
  | { base64: string; bytes: number }
  | { error: string; errorKind: TextFileErrorKind; bytes?: number };

const decoder = new TextDecoder("utf-8", { fatal: true });

/** Reads `target` (absolute) as UTF-8 text, refusing folders, large files and binary data. */
export async function readTextFile(target: string, limit = MAX_TEXT_BYTES): Promise<TextFileResult> {
  let handle: FileHandle | null = null;
  try {
    let entry;
    try {
      entry = await stat(target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { error: message(error), errorKind: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "read_failed" };
    }
    if (!entry.isFile()) return { error: "Not a file", errorKind: "not_file" };
    if (entry.size > limit) return { error: "Too large to preview", errorKind: "too_large", bytes: entry.size };
    handle = await open(target, "r");
    // At most one byte past the limit: the file may have grown since `stat`.
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > limit) return { error: "Too large to preview", errorKind: "too_large", bytes: length };
    const bytes = buffer.subarray(0, length);
    if (bytes.includes(0)) return { error: "Not a text file", errorKind: "binary", bytes: bytes.length };
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      return { error: "Not a text file", errorKind: "binary", bytes: bytes.length };
    }
    // A byte order mark is not part of the text.
    return { text: text.startsWith("﻿") ? text.slice(1) : text, bytes: bytes.length };
  } catch (error) {
    return { error: message(error), errorKind: "read_failed" };
  } finally {
    await handle?.close();
  }
}

/**
 * `readTextFile` for a link the client asked about: only a known text type,
 * judged by the link and by the file it resolves to, so a `notes.md` that
 * links to a key file is refused.
 */
export async function previewTextFile(target: string, limit = isHtmlPath(target) ? MAX_HTML_BYTES : MAX_TEXT_BYTES): Promise<TextFileResult> {
  if (!previewsAsText(target)) return { error: "Not a text file type", errorKind: "unsupported" };
  let real: string;
  try {
    real = await realpath(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { error: message(error), errorKind: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "read_failed" };
  }
  if (real !== target && !previewsAsText(real)) return { error: "Not a text file type", errorKind: "unsupported" };
  return readTextFile(real, limit);
}

/**
 * Reads a PDF file as base64 for `DocumentFrame` previews outside the workspace.
 * Refuses non-PDF extensions (including symlink targets), folders, and files over `limit`.
 */
export async function previewPdfFile(target: string, limit = MAX_PDF_BYTES): Promise<PdfFileResult> {
  if (!isPdfPath(target)) return { error: "Not a PDF file", errorKind: "unsupported" };
  let real: string;
  try {
    real = await realpath(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { error: message(error), errorKind: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "read_failed" };
  }
  if (real !== target && !isPdfPath(real)) return { error: "Not a PDF file", errorKind: "unsupported" };
  let handle: FileHandle | null = null;
  try {
    const entry = await stat(real);
    if (!entry.isFile()) return { error: "Not a file", errorKind: "not_file" };
    if (entry.size > limit) return { error: "Too large to preview", errorKind: "too_large", bytes: entry.size };
    handle = await open(real, "r");
    const allocSize = Math.min(entry.size, limit) + 1;
    const buffer = Buffer.alloc(allocSize);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > limit) return { error: "Too large to preview", errorKind: "too_large", bytes: length };
    // File may have grown past `entry.size` while staying within `limit`: check for trailing bytes.
    if (length === allocSize && entry.size < limit) {
      const extra = Buffer.alloc(limit - length + 1);
      let extraLen = 0;
      while (extraLen < extra.length) {
        const { bytesRead } = await handle.read(extra, extraLen, extra.length - extraLen, length + extraLen);
        if (bytesRead === 0) break;
        extraLen += bytesRead;
      }
      if (length + extraLen > limit) return { error: "Too large to preview", errorKind: "too_large", bytes: length + extraLen };
      return { base64: Buffer.concat([buffer.subarray(0, length), extra.subarray(0, extraLen)]).toString("base64"), bytes: length + extraLen };
    }
    return { base64: buffer.subarray(0, length).toString("base64"), bytes: length };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { error: message(error), errorKind: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "read_failed" };
  } finally {
    await handle?.close();
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
