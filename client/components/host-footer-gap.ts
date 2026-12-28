import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Platform } from "react-native";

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

interface Rect { top: number; bottom: number; height: number }
type Element = { getAttribute(name: string): string | null; getBoundingClientRect(): Rect; closest?(selector: string): Element | null;
  compareDocumentPosition?(other: unknown): number; contains?(other: unknown): boolean };

const FOLLOWING = 4;

/**
 * What sits right under the newest reply: other plugins' chat footer items
 * (`addChatFooterItem`, drawn before the host's footer) or the host's footer.
 * Measured to the footer alone, an item between counts as extra gap and the
 * row pulls the item up over the reply.
 */
const BELOW = '[data-testid="turn-footer"], [data-testid="plugin-chat-footer-items"]';

/**
 * The gap from `node`'s bottom to the host turn footer right under it, or to
 * other plugins' chat footer items when they come first, or null when there
 * is none: no host footer follows yet, or a row with content sits between,
 * which then carries the footer (a later row of the turn).
 */
export function hostFooterGap(node: Element, doc: { querySelectorAll(selector: string): ArrayLike<Element> }) {
  const own = node.getBoundingClientRect();
  if (own.height <= 0) return null;
  const after = (element: Element) => node !== element && !node.contains?.(element) &&
    ((node.compareDocumentPosition?.(element) ?? 0) & FOLLOWING) !== 0;
  const footer = Array.from(doc.querySelectorAll(BELOW))
    .find((element) => after(element) && element.getBoundingClientRect().height > 0);
  if (!footer) return null;
  const row = node.closest?.("[data-history-row-id]") ?? null;
  const between = Array.from(doc.querySelectorAll("[data-history-row-id]")).some((element) =>
    element !== row && after(element) && ((element.compareDocumentPosition?.(footer) ?? 0) & FOLLOWING) !== 0 &&
    element.getBoundingClientRect().height > 1);
  if (between) return null;
  return {
    distance: footer.getBoundingClientRect().top - own.bottom,
    itemsFirst: footer.getAttribute("data-testid") === "plugin-chat-footer-items",
  };
}

/**
 * True on web when `view` is a visible DOM element with no visible
 * `[data-history-row-id]` between it and the chat footer (`turn-footer` or
 * `plugin-chat-footer-items`). Such a row is physically last in Paseo's
 * stream, so Paseo applies `gapBelow = 0` and `-12px` compensation must not
 * pull the footer up into the card.
 */
export function isImmediatelyBeforeHostFooter(
  view: unknown,
  doc?: { querySelectorAll(selector: string): ArrayLike<Element> },
): boolean {
  const targetDoc = doc ?? (Platform.OS === "web" && typeof document !== "undefined" ? (document as unknown as { querySelectorAll(selector: string): ArrayLike<Element> }) : null);
  if (!targetDoc || !view || typeof view !== "object") return false;
  const node = view as Partial<Element>;
  if (typeof node.getBoundingClientRect !== "function" || typeof node.compareDocumentPosition !== "function") return false;
  return hostFooterGap(node as Element, targetDoc) !== null;
}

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
      const node = ref.current as Element | null;
      const gap = node?.getBoundingClientRect ? hostFooterGap(node, document) : null;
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
