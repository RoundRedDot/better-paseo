import { useCallback, useSyncExternalStore } from "react";
import type { TextFileErrorKind } from "../../shared/text-file-rpc";

/** One file as the preview knows it. A reload keeps the text it had until the new one arrives. */
type SettledTextFileState =
  | { status: "ready"; text: string; bytes: number; path?: string | null; inWorkspace?: boolean }
  | { status: "error"; text: null; error: string; errorKind: TextFileErrorKind | null; bytes: number | null; path?: string | null };

export type TextFileState = { status: "loading"; text: string | null } | SettledTextFileState;

export interface TextFileReply {
  path?: string | null;
  inWorkspace?: boolean;
  text: string | null;
  bytes: number | null;
  error: string | null;
  errorKind?: TextFileErrorKind;
}

/** Files kept after their panel moved on; a file can run to 1 MB. */
const KEEP = 8;

// Connection-local: Paseo evaluates the client bundle once per server and plugin.
const files = new Map<string, TextFileState>();
const requests = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
let sequence = 0;

function set(path: string, state: TextFileState): void {
  files.delete(path);
  files.set(path, state);
  // A file an open panel shows stays, however many others were opened since.
  const idle = Array.from(files.keys()).filter((key) => key !== path && !listeners.get(key)?.size);
  while (files.size > KEEP && idle.length > 0) {
    const oldest = idle.shift()!;
    files.delete(oldest);
    requests.delete(oldest);
  }
  notify(path);
}

function notify(path: string): void {
  listeners.get(path)?.forEach((listener) => listener());
}

/**
 * Reads `path` again, so a press always shows the file as it is now. A reply
 * that a later read has overtaken is dropped.
 */
export function loadTextFile(path: string, read: (path: string) => Promise<TextFileReply>): Promise<SettledTextFileState | null> {
  const id = ++sequence;
  requests.set(path, id);
  const previous = files.get(path);
  set(path, { status: "loading", text: previous?.text ?? null });
  return read(path).then(
    (reply): SettledTextFileState => reply && reply.text !== null
      ? { status: "ready", text: reply.text, bytes: reply.bytes ?? reply.text.length, path: reply.path, inWorkspace: reply.inWorkspace }
      : { status: "error", text: null, path: reply?.path, error: reply?.error ?? "Could not read the file", errorKind: reply?.errorKind ?? null, bytes: reply?.bytes ?? null },
    (error: unknown): SettledTextFileState => ({ status: "error", text: null, error: error instanceof Error ? error.message : String(error), errorKind: null, bytes: null }),
  ).then((state) => {
    if (requests.get(path) !== id) return null;
    requests.delete(path);
    set(path, state);
    if (state.status === "ready" && state.path && state.path !== path) set(state.path, state);
    return state;
  });
}

export function getTextFile(path: string): TextFileState | null {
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

export function useTextFile(path: string): TextFileState | null {
  const listen = useCallback((listener: () => void) => subscribe(path, listener), [path]);
  const read = useCallback(() => getTextFile(path), [path]);
  return useSyncExternalStore(listen, read, read);
}

/** Test hook: forget every file. */
export function resetTextFiles(): void {
  files.clear();
  requests.clear();
  sequence = 0;
}
