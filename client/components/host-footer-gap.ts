import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Platform } from "react-native";
import {
  hostFooterGap,
  hostFooterPresence,
  isImmediatelyBeforeHostFooter,
  scanImmediateBeforeFooter,
  type DomFooterElement,
  type DomQueryRoot,
} from "./host-footer-dom";

export { hostFooterGap, hostFooterPresence, isImmediatelyBeforeHostFooter, scanImmediateBeforeFooter };

/**
 * The reply footer's distance to Paseo 0.17.5's turn footer, read off the
 * page on web instead of worked out from the host's rules.
 *
 * The plugin places its footer from a model of the host: the footer row's top
 * margin, Paseo's turn rule, the items the host never lays out, the gap the
 * reply already took back. Each of those has been wrong once, and each time
 * the rows stood 36pt apart or pressed together. On web the host's footer is
 * on the page (`data-testid="turn-footer"`), so the row measures the real gap
 * and corrects its own bottom margin to the intended one. Native builds have
 * no page to read and keep the model; the web integration test
 * (`test/integration/footer-layout.test.ts`) checks that the correction stays
 * 0, so a model that drifts fails there instead of only being covered here.
 */

/**
 * The room Paseo 0.17.5+ leaves between a plugin reply and the turn footer it
 * draws below: the footer row's top margin (`turnFooterRow` in
 * `agent-stream/turn-footer.tsx`). Measured on the desktop app, the same for
 * the newest turn (the list's footer) and a turn in history (the row's own).
 */
export const HOST_FOOTER_SPACE = 20;

/** No correction beyond this: anything larger means the reading is not of this footer. */
export const MAX_CORRECTION = 40;
/** Frames to wait for the host's footer to mount before giving up. */
const MAX_TRIES = 30;

/**
 * The extra bottom margin that brings the host's footer to `target` under the
 * row at `ref`, kept current as the row lays out (`check` from its
 * `onLayout`). Always 0 off web or while `active` is false.
 */
export function useHostFooterGapCorrection(ref: RefObject<unknown>, active: boolean, target: number) {
  const [itemsFirst, setItemsFirst] = useState(false);
  const [correction, setCorrection] = useState(0);
  const frame = useRef<number | null>(null);
  const web = Platform.OS === "web" && typeof document !== "undefined" && typeof requestAnimationFrame === "function";
  const check = useCallback(() => {
    if (!web || !active) return;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    let tries = 0;
    const read = () => {
      frame.current = null;
      const node = ref.current as DomFooterElement | null;
      const gap = node?.getBoundingClientRect ? hostFooterGap(node, document as unknown as DomQueryRoot) : null;
      if (gap === null) {
        if (++tries < MAX_TRIES) frame.current = requestAnimationFrame(read);
        return;
      }
      if (gap.itemsFirst !== itemsFirst) {
        // Lay out against the new neighbour before measuring any residual error.
        setItemsFirst(gap.itemsFirst);
        setCorrection(0);
        return;
      }
      const off = gap.distance - target;
      if (Math.abs(off) <= 0.5) return;
      setCorrection((previous) => {
        const next = Math.max(-MAX_CORRECTION, Math.min(MAX_CORRECTION, previous + off));
        return Math.abs(next - previous) < 0.5 ? previous : next;
      });
    };
    frame.current = requestAnimationFrame(read);
  }, [web, active, ref, target, itemsFirst]);
  // A correction moves the host's footer: read again once it lays out.
  useEffect(() => { check(); }, [check, correction]);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);
  return { itemsFirst: web && active && itemsFirst, correction: web && active ? correction : 0, check };
}

interface FooterSubscription {
  ref: RefObject<unknown>;
  setImmediate(value: boolean): void;
  current: boolean;
}

interface ContainerWatcher {
  container: DomQueryRoot | null;
  entries: Set<FooterSubscription>;
  frame: number | null;
  tries: number;
  observer: MutationObserver | null;
}

const containerWatchers = new WeakMap<object, ContainerWatcher>();
let documentWatcher: ContainerWatcher | null = null;

function watcherScope(watcher: ContainerWatcher): DomQueryRoot | null {
  return watcher.container ?? (typeof document !== "undefined" ? (document as unknown as DomQueryRoot) : null);
}

function scheduleWatcher(watcher: ContainerWatcher, resetTries = false) {
  if (resetTries) watcher.tries = 0;
  if (watcher.frame !== null) return;
  watcher.frame = requestAnimationFrame(() => {
    watcher.frame = null;
    if (watcher.entries.size === 0) return;
    const scope = watcherScope(watcher);
    if (!scope) return;
    const { immediateRows, hasFooter, lastVisibleRow } = scanImmediateBeforeFooter(scope);
    let anyNeedsRetry = false;
    for (const entry of watcher.entries) {
      const node = entry.ref.current as Partial<DomFooterElement> | null;
      if (!node || typeof node.getBoundingClientRect !== "function") {
        anyNeedsRetry = true;
        continue;
      }
      const height = node.getBoundingClientRect().height;
      if (height <= 0) {
        anyNeedsRetry = true;
        continue;
      }
      const row = node.closest?.("[data-history-row-id]") ?? null;
      let next = false;
      if (row) {
        next = immediateRows.has(row);
        if (!hasFooter && row === lastVisibleRow) anyNeedsRetry = true;
      } else if (typeof node.compareDocumentPosition === "function") {
        const status = hostFooterPresence(node as DomFooterElement, scope);
        next = status.kind === "immediate";
        if (status.kind === "pending") anyNeedsRetry = true;
      }
      if (next !== entry.current) {
        entry.current = next;
        entry.setImmediate(next);
      }
    }
    if (anyNeedsRetry && ++watcher.tries < MAX_TRIES) {
      scheduleWatcher(watcher);
    }
  });
}

function getWatcher(container: DomQueryRoot | null): ContainerWatcher {
  let watcher: ContainerWatcher | undefined;
  if (container) {
    watcher = containerWatchers.get(container);
    if (!watcher) {
      watcher = { container, entries: new Set(), frame: null, tries: 0, observer: null };
      containerWatchers.set(container, watcher);
    }
  } else {
    if (!documentWatcher) {
      documentWatcher = { container: null, entries: new Set(), frame: null, tries: 0, observer: null };
    }
    watcher = documentWatcher;
  }
  const observeTarget = container ?? (typeof document !== "undefined" ? (document as unknown as DomQueryRoot) : null);
  if (!watcher.observer && observeTarget && typeof MutationObserver === "function" && typeof (observeTarget as { nodeType?: unknown }).nodeType === "number") {
    const observer = new MutationObserver(() => scheduleWatcher(watcher!, true));
    try {
      observer.observe(observeTarget as unknown as Node, { childList: true, subtree: true });
      watcher.observer = observer;
    } catch {
      // Non-Node test mock; fall back to frame retries + revision updates.
    }
  }
  return watcher;
}

/**
 * Post-layout web check for Issue #159 (I2 + I3): shares ONE O(N) DOM scan per
 * scroll container per frame across all subscribed tool rows (never O(C x N)),
 * and observes container DOM mutations so delayed footers and newly inserted
 * rows both update `immediate` automatically.
 */
export function useIsImmediatelyBeforeHostFooter(ref: RefObject<unknown>, active: boolean, revision?: unknown): boolean {
  const [immediate, setImmediate] = useState(false);
  const web = Platform.OS === "web" && typeof document !== "undefined" && typeof requestAnimationFrame === "function";
  useEffect(() => {
    if (!web || !active) {
      setImmediate(false);
      return;
    }
    const node = ref.current as Partial<DomFooterElement> | null;
    const rawContainer = node?.closest?.('[data-testid="agent-chat-scroll"]');
    const container: DomQueryRoot | null = rawContainer && typeof rawContainer.querySelectorAll === "function"
      ? (rawContainer as DomQueryRoot)
      : null;
    const watcher = getWatcher(container);
    const entry: FooterSubscription = { ref, setImmediate, current: immediate };
    watcher.entries.add(entry);
    scheduleWatcher(watcher, true);
    return () => {
      watcher.entries.delete(entry);
      if (watcher.entries.size === 0) {
        if (watcher.frame !== null) {
          cancelAnimationFrame(watcher.frame);
          watcher.frame = null;
        }
        watcher.observer?.disconnect();
        watcher.observer = null;
      }
    };
  }, [web, active, ref, revision]);
  return web && active && immediate;
}
