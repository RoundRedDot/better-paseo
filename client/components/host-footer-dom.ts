/**
 * Pure DOM helpers for measuring the host chat footer relative to a timeline
 * row. Kept free of `react-native` imports so `timeline-order.ts` and pure
 * Node unit tests can import it directly.
 */

interface Rect { top: number; bottom: number; height: number }

export type DomFooterElement = {
  getAttribute(name: string): string | null;
  getBoundingClientRect(): Rect;
  closest?(selector: string): DomFooterElement | null;
  compareDocumentPosition?(other: unknown): number;
  contains?(other: unknown): boolean;
  querySelectorAll?(selector: string): ArrayLike<DomFooterElement>;
};

export type DomQueryRoot = { querySelectorAll(selector: string): ArrayLike<DomFooterElement> };

const FOLLOWING = 4;

/**
 * What sits right under the newest reply or tool row: other plugins' chat
 * footer items (`addChatFooterItem`, drawn before the host's footer) or the
 * host's footer.
 */
const BELOW = '[data-testid="turn-footer"], [data-testid="plugin-chat-footer-items"]';

export type HostFooterPresence =
  | { kind: "immediate"; distance: number; itemsFirst: boolean }
  | { kind: "row-below" }
  | { kind: "pending" };

/**
 * Classifies what follows `node` inside its chat scroll container (or `doc`
 * when no `[data-testid="agent-chat-scroll"]` ancestor exists).
 */
export function hostFooterPresence(node: DomFooterElement, doc: DomQueryRoot): HostFooterPresence {
  const own = node.getBoundingClientRect();
  if (own.height <= 0) return { kind: "pending" };
  const container = node.closest?.('[data-testid="agent-chat-scroll"]');
  const scope: DomQueryRoot = container && typeof container.querySelectorAll === "function"
    ? (container as DomQueryRoot)
    : doc;
  const after = (element: DomFooterElement) => node !== element && !node.contains?.(element) &&
    ((node.compareDocumentPosition?.(element) ?? 0) & FOLLOWING) !== 0;
  const footer = Array.from(scope.querySelectorAll(BELOW))
    .find((element) => after(element) && element.getBoundingClientRect().height > 0);
  if (!footer) return { kind: "pending" };
  const row = node.closest?.("[data-history-row-id]") ?? null;
  const between = Array.from(scope.querySelectorAll("[data-history-row-id]")).some((element) =>
    element !== row && after(element) && ((element.compareDocumentPosition?.(footer) ?? 0) & FOLLOWING) !== 0 &&
    element.getBoundingClientRect().height > 1);
  if (between) return { kind: "row-below" };
  return {
    kind: "immediate",
    distance: footer.getBoundingClientRect().top - own.bottom,
    itemsFirst: footer.getAttribute("data-testid") === "plugin-chat-footer-items",
  };
}

/**
 * The gap from `node`'s bottom to the host turn footer right under it, or to
 * other plugins' chat footer items when they come first, or null when there
 * is none: no host footer follows yet, or a row with content sits between.
 */
export function hostFooterGap(node: DomFooterElement, doc: DomQueryRoot) {
  const result = hostFooterPresence(node, doc);
  return result.kind === "immediate"
    ? { distance: result.distance, itemsFirst: result.itemsFirst }
    : null;
}

/**
 * True on web when `view` is a visible DOM element with no visible
 * `[data-history-row-id]` between it and the chat footer (`turn-footer` or
 * `plugin-chat-footer-items`).
 */
export function isImmediatelyBeforeHostFooter(view: unknown, doc?: DomQueryRoot): boolean {
  const targetDoc = doc ?? (typeof document !== "undefined" ? (document as unknown as DomQueryRoot) : null);
  if (!targetDoc || !view || typeof view !== "object") return false;
  const node = view as Partial<DomFooterElement>;
  if (typeof node.getBoundingClientRect !== "function" || typeof node.compareDocumentPosition !== "function") return false;
  return hostFooterPresence(node as DomFooterElement, targetDoc).kind === "immediate";
}
