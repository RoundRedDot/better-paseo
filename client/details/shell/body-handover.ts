/**
 * What the drawer needs to know about the preview body inside it.
 *
 * - The pull-down hand-over (design 4a): once the body is scrolled to its
 *   top, a further pull down moves the drawer instead.
 * - The height a block switch animates to (design 5.5): the new block's
 *   content height, measured while the panel holds the old height.
 *
 * On web the drawer reads both from the DOM. A phone's body is a
 * `ScrollView` inside the content, which the drawer cannot read, so
 * `HoverPreviewBody` reports its offset and sizes here under the details
 * chrome. Until a body reports, the drawer does not take the pull from it: a
 * pull on a body scrolled down must scroll it.
 *
 * The other way, the drawer tells the body while it slides in (`sliding`) and
 * when it comes to rest (`onRedraw`), so iOS text that came or changed while
 * it was below the screen is drawn again in place (`ProseRedraw`), and
 * scrolls a phone body that sits at its top: there the
 * body does not scroll itself (`HoverPreviewBody`), so the drawer takes the
 * finger whichever way it goes.
 *
 * An embedded page that scrolls itself (`PageFrame`, a WebView) fills the
 * body, so the body's own offset stays at 0 however far the page has
 * scrolled. The page reports whether it sits at its top, and the drawer takes
 * a pull down only when both do: a pull on a page scrolled down scrolls the
 * page back up.
 */
import { createContext, useCallback, useContext, useEffect, useRef } from "react";
import type { PreviewScroller } from "../../ui/preview-scroller";

export interface DetailsBodyReport {
  scrolled(offset: number): void;
  /** The scroll content's height (`onContentSizeChange`). */
  contentSized(height: number): void;
  /** The scroller's own height (`onLayout`). */
  laidOut(height: number): void;
  /** Whether the panel is sliding in. */
  sliding(): boolean;
  /** Calls `listener` each time the panel comes to rest after sliding in; returns its removal. */
  onRedraw(listener: () => void): () => void;
  /** The drawer's or floating panel's drag, for the body to spread on itself. */
  panHandlers(): Record<string, unknown> | undefined;
}

export interface DetailsPageReport {
  /** Whether the embedded page sits at its top. */
  scrolled(atTop: boolean): void;
  /** The page unmounted. */
  remove(): void;
}

export interface DetailsBodyScroll extends DetailsBodyReport {
  /** A body that reports mounted, with its scroller on a phone; returns its unmount. */
  attach(scroller?: PreviewScroller): () => void;
  /** An embedded page that scrolls itself mounted in the body; at its top until it says otherwise. */
  page(): DetailsPageReport;
}

export const DetailsBodyContext = createContext<DetailsBodyScroll | null>(null);

/** Inside the details panel: the body's reports. Undefined elsewhere. */
export function useDetailsBodyScroll(scroller?: PreviewScroller): DetailsBodyReport | undefined {
  const body = useContext(DetailsBodyContext);
  useEffect(() => body?.attach(scroller), [body, scroller]);
  return body ?? undefined;
}

/**
 * Inside the details panel: reports whether an embedded page that scrolls
 * itself sits at its top. A no-op elsewhere.
 */
export function useDetailsPageTop(): (atTop: boolean) => void {
  const body = useContext(DetailsBodyContext);
  const page = useRef<DetailsPageReport | null>(null);
  useEffect(() => {
    if (!body) return;
    const next = body.page();
    page.current = next;
    return () => {
      next.remove();
      if (page.current === next) page.current = null;
    };
  }, [body]);
  return useCallback((atTop: boolean) => page.current?.scrolled(atTop), []);
}

export interface BodySize {
  content: number;
  viewport: number;
}

/** The drawer's side of the reports. */
export interface BodyWatch extends DetailsBodyScroll {
  /** Whether the body, and a page embedded in it, are at their top; null while no body reports. */
  atTop(): boolean | null;
  /** Calls `listener` on the next size report; returns its removal. */
  onNextSize(listener: (size: BodySize) => void): () => void;
  /** The panel starts sliding in. */
  slideIn(): void;
  /** The panel came to rest after sliding in. */
  redraw(): void;
  /** The phone body's scroller, while one is attached. */
  scroller(): PreviewScroller | null;
  /** The panel's body drag; set as the panel renders, before the body does. */
  setPanHandlers(handlers: Record<string, unknown> | undefined): void;
}

export function createBodyScroll(): BodyWatch {
  let attached = 0;
  let offset = 0;
  // The latest body's: a block switch mounts the next body before the last one lets go.
  let current: PreviewScroller | null = null;
  let pan: Record<string, unknown> | undefined;
  // The latest embedded page's: a block switch mounts the next page before the last one lets go.
  let page: object | null = null;
  let pageTop = true;
  const size: BodySize = { content: 0, viewport: 0 };
  const waiting = new Set<(size: BodySize) => void>();
  const redraws = new Set<() => void>();
  let moving = false;
  const sized = () => {
    if (size.content <= 0 || size.viewport <= 0 || waiting.size === 0) return;
    const listeners = Array.from(waiting);
    waiting.clear();
    listeners.forEach((listener) => listener({ ...size }));
  };
  return {
    attach(scroller) {
      attached += 1;
      offset = 0;
      if (scroller) current = scroller;
      return () => {
        attached -= 1;
        if (scroller && current === scroller) current = null;
      };
    },
    scrolled(next) {
      offset = next;
    },
    page() {
      const token = {};
      page = token;
      pageTop = true;
      return {
        scrolled(atTop) {
          if (page === token) pageTop = atTop;
        },
        remove() {
          if (page !== token) return;
          page = null;
          pageTop = true;
        },
      };
    },
    contentSized(height) {
      size.content = height;
      sized();
    },
    laidOut(height) {
      size.viewport = height;
      sized();
    },
    atTop() {
      return attached > 0 ? offset <= 0 && pageTop : null;
    },
    onNextSize(listener) {
      waiting.add(listener);
      return () => {
        waiting.delete(listener);
      };
    },
    onRedraw(listener) {
      redraws.add(listener);
      return () => {
        redraws.delete(listener);
      };
    },
    sliding() {
      return moving;
    },
    slideIn() {
      moving = true;
    },
    redraw() {
      moving = false;
      Array.from(redraws).forEach((listener) => listener());
    },
    scroller() {
      return current;
    },
    panHandlers() {
      return pan;
    },
    setPanHandlers(handlers) {
      pan = handlers;
    },
  };
}
