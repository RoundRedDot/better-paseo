import type { DetailsForm, LayoutInput } from "./contracts";

/** The board's detail sidebar surfaces, as their DOM test ids name them. */
export const SIDEBAR_SURFACE_SELECTOR = '[data-testid="sidebar-inline"], [data-testid="sidebar-floating"]';

/** A rectangle in the stage's coordinates. */
export interface StageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const DETAILS_BREAKPOINTS = {
  drawerEnter: 600,
  drawerLeave: 584,
  sideEnter: 960,
  sideLeave: 944,
  landscapeEnterHeight: 500,
  landscapeLeaveHeight: 516,
  resizeSettleMs: 150,
} as const;

export function sidePanelWidth(width: number, phoneLandscape = false): number {
  if (phoneLandscape) return 400;
  return Math.max(420, Math.min(640, width * 0.36));
}

/**
 * `gutter` is the margin kept on each side. A stage measured from the
 * timeline's content column already sits inside the timeline's own padding,
 * so it passes 0 rather than doubling the margin.
 */
export function floatingWidth(width: number, gutter = 16, maxWidth = 760): number {
  return Math.max(0, Math.min(width - gutter * 2, maxWidth));
}

function fitsSide(input: LayoutInput): boolean {
  if (input.sideSpace !== undefined) return input.sideSpace >= 420;
  return input.width - input.sidebar - sidePanelWidth(input.width) >= 400;
}

/** Select a details form while keeping the current form inside each 16 px band. */
export function detailsForm(input: LayoutInput, current: DetailsForm | null): DetailsForm {
  const { width, height } = input;
  if (
    input.sideSpace === undefined &&
    width >= DETAILS_BREAKPOINTS.drawerEnter &&
    height < DETAILS_BREAKPOINTS.landscapeEnterHeight
  ) {
    return "side";
  }
  if (
    input.sideSpace === undefined &&
    current === "side" &&
    width >= DETAILS_BREAKPOINTS.drawerEnter &&
    height < DETAILS_BREAKPOINTS.landscapeLeaveHeight
  ) {
    return "side";
  }

  if (current === null) {
    if (width < DETAILS_BREAKPOINTS.drawerEnter) return "drawer";
    if (width < DETAILS_BREAKPOINTS.sideEnter) return "floating";
    return fitsSide(input) ? "side" : "floating";
  }

  if (current === "drawer") {
    if (width < DETAILS_BREAKPOINTS.drawerEnter) return "drawer";
    if (width < DETAILS_BREAKPOINTS.sideEnter) return "floating";
    return fitsSide(input) ? "side" : "floating";
  }

  if (current === "floating") {
    if (width < DETAILS_BREAKPOINTS.drawerLeave) return "drawer";
    if (width < DETAILS_BREAKPOINTS.sideEnter) return "floating";
    return fitsSide(input) ? "side" : "floating";
  }

  if (width < DETAILS_BREAKPOINTS.drawerLeave) return "drawer";
  if (width < DETAILS_BREAKPOINTS.sideLeave) return "floating";
  return fitsSide(input) ? "side" : "floating";
}

export interface ResizeSettle {
  schedule(input: LayoutInput, current: DetailsForm | null): void;
  cancel(): void;
}

/** Debounce resize events and apply the newly selected form 150 ms after the last event. */
export function createResizeSettle(
  onSettle: (form: DetailsForm) => void,
): ResizeSettle {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { input: LayoutInput; current: DetailsForm | null } | null = null;

  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
  };

  return {
    schedule(input, current) {
      if (timer !== null) clearTimeout(timer);
      pending = { input, current };
      timer = setTimeout(() => {
        timer = null;
        const latest = pending;
        pending = null;
        if (!latest) return;
        const next = detailsForm(latest.input, latest.current);
        if (next !== latest.current) onSettle(next);
      }, DETAILS_BREAKPOINTS.resizeSettleMs);
    },
    cancel,
  };
}
