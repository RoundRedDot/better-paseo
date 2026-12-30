import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { PathContext } from "./ui/path-context";
import { useHostRpc, useRpc } from "./debug/use-rpc";
import type { output as ZodOutput } from "zod";
import { imageRpc } from "../shared/image-rpc";
import { isNetworkOrDevicePath } from "../shared/network-path";
import { perfCount, probeImageRpc } from "./debug/perf";

type ImageRpcResult = ZodOutput<typeof imageRpc.output>;
/**
 * Cards share one read per agent, cwd, path, ordered gallery and reply time.
 * Kept while a card holds it or the RPC is out, then dropped. The
 * drawn file itself outlives it in `keptImages`.
 */
interface ImageRead {
  cancelQueued?: () => void;
  /** Resolves once `file` is set. */
  settled: Promise<void>;
  file: ImageFile | null;
  /** The last joiner's commit; the next joiner waits for it. */
  committed: Promise<void>;
  holders: number;
  done: boolean;
}

// This module-level map is connection-local only because Paseo evaluates this
// client bundle once per serverId/pluginId; verified for v0.8.0–v0.11.2.
const imageReads = new Map<string, ImageRead>();
const imageListeners = new Map<string, Set<() => void>>();
const imageQueue: Array<() => void> = [];
let activeImages = 0;

/** Timeline cards, quotes and explicit previews share the same transport budget. */
export function queueImageRpc(run: () => Promise<ImageRpcResult>, entry?: ImageRead): Promise<ImageRpcResult> {
  async function start() {
    activeImages++;
    try {
      return await run();
    } finally {
      activeImages--;
      imageQueue.shift()?.();
    }
  }
  const limit = typeof document !== "undefined" && typeof document.createElement === "function" ? 6 : 3;
  if (activeImages < limit) return start();
  return new Promise((resolve, reject) => {
    const next = () => {
      if (entry) entry.cancelQueued = undefined;
      resolve(start());
    };
    imageQueue.push(next);
    if (entry) entry.cancelQueued = () => {
      imageQueue.splice(imageQueue.indexOf(next), 1);
      reject(new Error("Image read cancelled"));
    };
  });
}

const imageKey = (cwd: string, path: string, agentId?: string, imageBatch?: readonly string[], imageReplyAt?: number, remoteHostId?: string) =>
  remoteHostId === undefined
    ? JSON.stringify([agentId, cwd, path, imageBatch, imageReplyAt])
    : JSON.stringify([remoteHostId, agentId, cwd, path, imageBatch, imageReplyAt]);

/**
 * Drawn images kept after their cards unmount, most recently read last.
 *
 * The native timeline is virtualized: a card scrolled about two screens away
 * unmounts and mounts again on the way back. Reading the file afresh each time
 * sent the whole picture as base64 again, parsed it on the JS thread, and
 * showed a one-line "Reading the file" card that then grew by the picture's
 * height while the list was scrolling, so the rows around it jumped. A kept
 * image draws at its final size on the first render instead; the mount still
 * asks the daemon whether the file changed (`known`), which costs a `stat`.
 *
 * Bounded by the data URIs' length, which is what the JS heap holds.
 */
const keptImages = new Map<string, { file: ImageFile; version: string }>();
let keptChars = 0;
export const KEPT_IMAGE_CHARS = 16 * 1024 * 1024;

function forgetImage(key: string): void {
  const kept = keptImages.get(key);
  if (!kept) return;
  keptImages.delete(key);
  keptChars -= kept.file.dataUri?.length ?? 0;
}

function keepImage(key: string, file: ImageFile, version: string): void {
  forgetImage(key);
  const chars = file.dataUri?.length ?? 0;
  if (chars === 0 || chars > KEPT_IMAGE_CHARS) return;
  keptImages.set(key, { file, version });
  keptChars += chars;
  for (const [oldest] of keptImages) {
    if (keptChars <= KEPT_IMAGE_CHARS) break;
    forgetImage(oldest);
  }
}

/** Test hook: drops every kept image. */
export function resetKeptImages(): void {
  keptImages.clear();
  keptChars = 0;
}

function subscribeImage(key: string, listener: () => void): () => void {
  let set = imageListeners.get(key);
  if (!set) imageListeners.set(key, set = new Set());
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) imageListeners.delete(key);
  };
}

function notifyImage(key: string): void {
  for (const listener of imageListeners.get(key) ?? []) listener();
}

function dropImageRead(key: string, entry: ImageRead): void {
  if (entry.holders > 0 || imageReads.get(key) !== entry) return;
  if (!entry.done && !entry.cancelQueued) return;
  entry.cancelQueued?.();
  imageReads.delete(key);
  notifyImage(key);
}

/**
 * The file a card shows for this cwd/path, for an action outside the card
 * (Quote): the card's own read or the kept copy, else a fresh read.
 */
export async function readShownImage(
  load: (input: ZodOutput<typeof imageRpc.input>) => Promise<ImageRpcResult>,
  cwd: string | null,
  path: string,
  agentId?: string,
  imageBatch?: readonly string[],
  imageReplyAt?: number,
): Promise<ImageFile> {
  const key = imageKey(cwd ?? "", path, agentId, imageBatch, imageReplyAt);
  const shown = imageReads.get(key)?.file ?? keptImages.get(key)?.file;
  if (shown?.dataUri) return shown;
  const result = await queueImageRpc(() => load({ cwd: cwd ?? "", path, agentId, imageBatch, imageReplyAt }));
  return { dataUri: result.dataUri, width: result.width, height: result.height, bytes: result.bytes, error: result.error };
}

/** What the daemon side could tell the client about one image file. */
export interface ImageFile {
  dataUri: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  error: string | null;
  importPath?: string;
  importImage?: () => Promise<void>;
}

/**
 * File extensions worth previewing.
 *
 * The client decides whether to ask at all, so a read of a `.ts` file never
 * costs an RPC. The daemon holds the same list and refuses anything outside
 * it, because that side is the one handing bytes to an `<img>`.
 */
export const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "svg",
]);

/** Strips the selector a tool appends to a path, such as `shot.png:1-20`. */
function stripSelector(path: string): string {
  const trimmed = path.trim();
  const drive = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const head = drive ? trimmed.slice(0, 3) : "";
  const tail = drive ? trimmed.slice(3) : trimmed;
  const cut = tail.search(/[\s:?#]/);
  return cut === -1 ? trimmed : head + tail.slice(0, cut);
}

/** True when this path names a file the chat can draw rather than tokenise. */
export function isImagePath(path: string | undefined): boolean {
  if (!path || isNetworkOrDevicePath(path)) return false;
  // The whole name first: a space or `#` in it (`My Shots/a.png`) is part of
  // the name, and only a name that is not an image is cut at a selector.
  return endsInImageExtension(path.trim()) || endsInImageExtension(stripSelector(path));
}

function endsInImageExtension(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot <= 0 || dot < path.lastIndexOf("/")) return false;
  return IMAGE_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
}

/**
 * Reads an image through the plugin's own daemon-side RPC.
 *
 * Null while the read is in flight, unless a kept copy of the file can stand
 * in until the daemon confirms it. A failure resolves to a record carrying
 * the reason rather than throwing, so a missing file shows its message in the
 * card instead of taking the timeline down.
 */
export function useImageFile(given: string | undefined, cwd: string | null): ImageFile | null {
  const rpcLoad = useRpc(imageRpc);
  const hostRpcLoad = useHostRpc(imageRpc);
  // Another machine's path: read through a host-targeted RPC when available, never on this machine's server.
  const { agentId, imageBatch, imageReplyAt, foreign, remoteHostId } = useContext(PathContext);
  const targetHostId = foreign ? remoteHostId : undefined;
  const canRead = !foreign || Boolean(targetHostId && hostRpcLoad);
  const path = canRead ? given : undefined;
  const invoke = useCallback(
    (input: Parameters<typeof rpcLoad>[0]) =>
      targetHostId && hostRpcLoad ? hostRpcLoad(targetHostId, input) : rpcLoad(input),
    [targetHostId, hostRpcLoad, rpcLoad],
  );
  const load = useCallback(
    (input: Parameters<typeof rpcLoad>[0]) => {
      const key = imageKey(input.cwd, input.path, input.agentId, input.imageBatch, input.imageReplyAt, targetHostId);
      const shared = imageReads.get(key);
      let commit!: () => void;
      const committed = new Promise<void>((resolve) => { commit = resolve; });
      if (shared) {
        const afterCommit = shared.committed;
        shared.committed = committed;
        shared.holders += 1;
        return { key, entry: shared, afterCommit, commit };
      }

      const kept = keptImages.get(key);
      if (kept) {
        // Most recently used last.
        keptImages.delete(key);
        keptImages.set(key, kept);
        perfCount("image.keptHit");
      }
      const entry: ImageRead = { settled: Promise.resolve(), file: null, committed, holders: 1, done: false };
      entry.settled = queueImageRpc(() => {
        const request = invoke(kept ? { ...input, known: kept.version } : input);
        probeImageRpc(input.cwd, input.path, request);
        return request;
      }, entry).then(
        (result): ImageFile => {
          // The same object the card already draws, so nothing re-renders below it.
          if (result.unchanged && kept) return kept.file;
          const file: ImageFile = {
            dataUri: result.dataUri,
            width: result.width,
            height: result.height,
            bytes: result.bytes,
            error: result.error,
          };
          const importPath = result.importPath;
          if (importPath) {
            file.importPath = importPath;
            file.importImage = async () => {
              const saved = await queueImageRpc(() => invoke({ ...input, importPath }));
              if (!saved.dataUri || !saved.version) throw new Error(saved.error ?? "Image import failed");
              const imported = { dataUri: saved.dataUri, width: saved.width, height: saved.height, bytes: saved.bytes, error: null };
              keepImage(key, imported, saved.version);
              const current = imageReads.get(key);
              if (current) current.file = imported;
              notifyImage(key);
            };
          }
          if (file.dataUri && result.version) keepImage(key, file, result.version);
          else forgetImage(key);
          return file;
        },
        // A request that never reached the file says nothing about it, so a
        // kept copy stays; a missing file is a result with `error`, above.
        (error: unknown): ImageFile => kept ? kept.file : {
          dataUri: null,
          width: null,
          height: null,
          bytes: null,
          error: error instanceof Error ? error.message : String(error),
        },
      ).then((file) => {
        entry.file = file;
        entry.done = true;
        dropImageRead(key, entry);
      });
      imageReads.set(key, entry);
      return { key, entry, afterCommit: null, commit };
    },
    [invoke, targetHostId],
  );
  const wanted = path !== undefined && isImagePath(path);
  const key = wanted ? imageKey(cwd ?? "", path, agentId, imageBatch, imageReplyAt, targetHostId) : null;
  // Which read this card has been handed. The file itself stays in the
  // shared read, and a card shows it only from its own delivery commit on.
  // A fresh token per delivery, so a repeat delivery still commits and releases the next joiner.
  const [delivered, setDelivered] = useState<{ read: ImageRead } | null>(null);
  const deliveryCommit = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const commit = deliveryCommit.current;
    deliveryCommit.current = null;
    commit?.();
  }, [delivered]);
  const subscribe = useCallback((listener: () => void) => (key === null ? () => {} : subscribeImage(key, listener)), [key]);
  const read = useCallback(() => {
    if (key === null) return null;
    // A changed path shows nothing from its first render, not the previous
    // image: both lookups are by the new key.
    const current = imageReads.get(key);
    if (current && current === delivered?.read) return current.file;
    // Until this card's own read is delivered, the kept copy of this file.
    return keptImages.get(key)?.file ?? null;
  }, [key, delivered]);
  const file = useSyncExternalStore(subscribe, read, read);

  useEffect(() => {
    if (!wanted || path === undefined) {
      setDelivered(null);
      return;
    }
    let cancelled = false;
    let frame: number | null = null;
    setDelivered(null);
    const requestCwd = cwd ?? "";
    const { key: readKey, entry, afterCommit, commit } = load({ cwd: requestCwd, path, agentId, imageBatch, imageReplyAt });
    // One growing card per commit: batching shared consumers raised history
    // CLS from 0.257 to 0.583 and made that commit heavier. The starter stays
    // immediate; each joiner waits for the previous commit, then one frame.
    // rAF alone can race React's pending commit and batch two cards again.
    const apply = () => {
      frame = null;
      if (cancelled) return;
      deliveryCommit.current = commit;
      setDelivered({ read: entry });
    };
    void entry.settled.then(() => {
      if (cancelled) return;
      if (afterCommit === null) apply();
      else void afterCommit.then(() => {
        if (!cancelled) frame = requestAnimationFrame(apply);
      });
    });
    return () => {
      cancelled = true;
      if (frame !== null) cancelAnimationFrame(frame);
      if (deliveryCommit.current === commit) deliveryCommit.current = null;
      // A cancelled slot still releases later joiners, after its predecessor.
      if (afterCommit === null) commit();
      else void afterCommit.then(commit);
      entry.holders -= 1;
      dropImageRead(readKey, entry);
    };
  }, [load, path, cwd, agentId, imageBatch, imageReplyAt, targetHostId, wanted]);

  return file;
}
