import { useCallback, useSyncExternalStore } from "react";
import type { TextFileErrorKind } from "../../shared/text-file-rpc";

type SettledPdfFileState =
  | { status: "ready"; base64: string; bytes: number; path?: string | null; inWorkspace?: boolean }
  | { status: "error"; base64: null; error: string; errorKind: TextFileErrorKind | null; bytes: number | null; path?: string | null };

export type PdfFileState = { status: "loading"; base64: string | null } | SettledPdfFileState;

export interface PdfFileReply {
  path?: string | null;
  inWorkspace?: boolean;
  base64: string | null;
  bytes: number | null;
  error: string | null;
  errorKind?: TextFileErrorKind;
}

/** PDFs can be several MB; drop idle entries immediately once no panel subscribes. */
const KEEP = 0;

const files = new Map<string, PdfFileState>();
const requests = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
let sequence = 0;

function set(path: string, state: PdfFileState): void {
  files.delete(path);
  files.set(path, state);
  const idle = Array.from(files.keys()).filter((key) => key !== path && !listeners.get(key)?.size);
  while (files.size > KEEP && idle.length > 0) {
    const oldest = idle.shift()!;
    files.delete(oldest);
    requests.delete(oldest);
  }
  listeners.get(path)?.forEach((listener) => listener());
}

export function loadPdfFile(path: string, read: (path: string) => Promise<PdfFileReply>): Promise<SettledPdfFileState | null> {
  const id = ++sequence;
  requests.set(path, id);
  const previous = files.get(path);
  set(path, { status: "loading", base64: previous?.base64 ?? null });
  return read(path).then(
    (reply): SettledPdfFileState => reply && reply.base64 !== null
      ? { status: "ready", base64: reply.base64, bytes: reply.bytes ?? 0, path: reply.path, inWorkspace: reply.inWorkspace }
      : { status: "error", base64: null, path: reply?.path, error: reply?.error ?? "Could not read the PDF file", errorKind: reply?.errorKind ?? null, bytes: reply?.bytes ?? null },
    (error: unknown): SettledPdfFileState => ({ status: "error", base64: null, error: error instanceof Error ? error.message : String(error), errorKind: null, bytes: null }),
  ).then((state) => {
    if (requests.get(path) !== id) return null;
    requests.delete(path);
    set(path, state);
    if (state.status === "ready" && state.path && state.path !== path) set(state.path, state);
    return state;
  });
}

export function getPdfFile(path: string): PdfFileState | null {
  return files.get(path) ?? null;
}

function subscribe(path: string, listener: () => void): () => void {
  let group = listeners.get(path);
  if (!group) listeners.set(path, group = new Set());
  group.add(listener);
  return () => {
    group.delete(listener);
    if (!group.size) listeners.delete(path);
  };
}

export function usePdfFile(path: string): PdfFileState | null {
  const listen = useCallback((listener: () => void) => subscribe(path, listener), [path]);
  const read = useCallback(() => getPdfFile(path), [path]);
  return useSyncExternalStore(listen, read, read);
}

/** Test hook: forget every cached PDF. */
export function resetPdfFiles(): void {
  files.clear();
  requests.clear();
  sequence = 0;
}
