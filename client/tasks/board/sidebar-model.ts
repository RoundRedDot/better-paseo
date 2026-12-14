import { Platform } from "react-native";
import { TABLET_SHEET } from "../../ui/tokens/sheet";
import { deviceSidebarSource, LEGACY_SIDEBAR_KEY } from "../device-settings";

/**
 * The desktop board's details sidebar (`docs/prototypes/task-details-sidebar.md`):
 * a column of Linear-style cards at the board's right, inline on a wide board
 * and floating over its right side on a narrow one. A board narrower still
 * (a tablet or foldable with the host's sidebar open) has no room beside its
 * lanes at all: there the details rise from the bottom as a sheet
 * (`https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/task-board-pad.md`).
 */
export const SIDEBAR = {
  /** The width it opens at, and where a double click on its edge puts it back. */
  width: 380,
  min: 260,
  max: 800,
  /** Between the lanes and the sidebar, and its margin at the board's right. */
  gap: 12,
  /** Inline from this board width; floating below `floatBelow`; between the two it keeps its mode. */
  inlineFrom: 1020,
  floatBelow: 996,
  /** Floating from this width; a bottom sheet below `sheetBelow`; between the two it keeps its mode. */
  floatFrom: 784,
  sheetBelow: 760,
  /** What an inline sidebar leaves the lanes at least: two lanes at their scroll width and the edges. */
  lanesMin: 612,
  /** At most this many cards to go back through. */
  history: 20,
} as const;

export type SidebarMode = "inline" | "floating" | "sheet";

/** The iPad floating panel has its own width, independent of the desktop column. */
export const TABLET_SIDEBAR = { width: 340, min: 240, max: 480, fontScale: 0.9 } as const;

export function tabletSidebarWidth(boardWidth: number, preferred: number = TABLET_SIDEBAR.width): number {
  return Math.round(Math.max(TABLET_SIDEBAR.min, Math.min(TABLET_SIDEBAR.max, boardWidth - 2 * SIDEBAR.gap, preferred)));
}

/** Inline, floating or a bottom sheet for a board this wide, keeping the current mode inside each 24 px band. */
export function sidebarMode(boardWidth: number, current: SidebarMode | null): SidebarMode {
  if (boardWidth >= SIDEBAR.inlineFrom) return "inline";
  if (boardWidth >= SIDEBAR.floatBelow) return current === null || current === "inline" ? "inline" : "floating";
  if (boardWidth >= SIDEBAR.floatFrom) return "floating";
  if (boardWidth >= SIDEBAR.sheetBelow) return current === "sheet" ? "sheet" : "floating";
  return "sheet";
}

/** The bottom sheet's two heights in the lanes' area: half leaves the lanes' top in view, full leaves a strip to drag it back down by. */
export const SHEET = {
  half: TABLET_SHEET.fit,
  /** The lanes the full sheet leaves showing. */
  fullGap: TABLET_SHEET.topGap,
  /** Leave enough room for the first message on a short tablet board. */
  shortArea: 520,
  shortDetailFit: 0.72,
  /** A drag past this far, or a flick past `flick` px/ms, moves to the next height. */
  distance: 64,
  flick: 0.5,
} as const;

export type SheetDetent = "half" | "full";

export function sheetHeight(area: number, detent: SheetDetent, fit: number = SHEET.half): number {
  const full = Math.max(0, area - SHEET.fullGap);
  return detent === "full" ? full : Math.min(full, Math.round(area * fit));
}

/** Where a drag on the sheet's handle leaves it: `dy` down is positive, `vy` in px/ms. Down from half closes it. */
export function sheetRelease(detent: SheetDetent, dy: number, vy: number): SheetDetent | "closed" {
  const down = dy > SHEET.distance || vy > SHEET.flick;
  const up = dy < -SHEET.distance || vy < -SHEET.flick;
  if (detent === "half") return down ? "closed" : up ? "full" : "half";
  return down ? "half" : "full";
}

/** The sidebar's width: the user's, made narrower (down to the minimum) when an inline one would squeeze the lanes. */
export function sidebarWidth(boardWidth: number, preferred: number, mode: SidebarMode, min: number = SIDEBAR.min): number {
  const wanted = clampWidth(preferred, min);
  if (mode === "floating") return Math.min(wanted, Math.max(min, boardWidth - 2 * SIDEBAR.gap));
  return Math.max(min, Math.min(wanted, boardWidth - SIDEBAR.gap - SIDEBAR.lanesMin));
}

export function clampWidth(width: number, min: number = SIDEBAR.min): number {
  return Math.round(Math.max(min, Math.min(SIDEBAR.max, width)));
}

/** Which card the sidebar shows, and the cards to go back to. */
export type DetailTab = "info" | "messages";

export interface SidebarSelection {
  id: string | null;
  tab: DetailTab;
  /** Earlier cards, newest last, for the back row after a parent or subtask jump. */
  back: { id: string; host?: string; subagentParentId?: string | null; tab: DetailTab }[];
  /**
   * The host of the card shown, on the all-hosts board (`hostKeyOf`): another
   * host's id, absent for the board's own. A task is its id on its host: a
   * same-id card of another host is not the one shown.
   */
  host?: string;
  /**
   * Explicit subagent scope for strict identity matching:
   * - `string`: provider subagent card under `parent.id`;
   * - `null`: explicitly a real Paseo agent task (never falls back to a same-id subagent if archived/deleted);
   * - `undefined`: legacy unscoped caller.
   */
  subagentParentId?: string | null;
}

export const NO_SELECTION: SidebarSelection = { id: null, tab: "messages", back: [] };

export type SelectionAction =
  /**
   * A click or tap on a card: the only way a board card reaches the sidebar.
   * `parent`: the card whose subtask row was pressed, kept to go back to, so
   * a subtask shown from its parent's card has the parent one press away.
   * `subagentParentId`: `string` for a provider subagent, `null` for a real agent.
   */
  | { type: "click"; id: string; host?: string | null; parent?: string; subagentParentId?: string | null }
  /** A parent or subtask link in the sidebar: shown, the current one kept to go back to. It runs on the host of the card it was pressed on (always a real Paseo agent). */
  | { type: "jump"; id: string }
  | { type: "tab"; tab: DetailTab }
  | { type: "back" }
  | { type: "clear" };

export function selectionReducer(state: SidebarSelection, action: SelectionAction): SidebarSelection {
  switch (action.type) {
    case "click": {
      const parent = action.parent && (action.subagentParentId != null || action.parent !== action.id) ? action.parent : undefined;
      const host = action.host ?? undefined;
      const subParent = action.subagentParentId;
      if (
        state.id === action.id &&
        state.host === host &&
        (state.subagentParentId ?? undefined) === (subParent ?? undefined) &&
        (state.subagentParentId === null) === (subParent === null) &&
        (parent ? state.back.length === 1 && state.back[0]!.id === parent : state.back.length === 0)
      ) {
        return state;
      }
      return withSelectionIdentity(
        { id: action.id, tab: "messages", back: parent ? [withHost({ id: parent, tab: "messages" }, host)] : [] },
        host,
        subParent,
      );
    }
    case "jump":
      if (state.id === action.id && !state.subagentParentId) return state;
      return withHost(
        {
          id: action.id,
          tab: "messages",
          back: state.id
            ? [...state.back, withSelectionIdentity({ id: state.id, tab: state.tab }, state.host, state.subagentParentId)].slice(-SIDEBAR.history)
            : state.back,
        },
        state.host,
      );
    case "tab":
      return state.tab === action.tab ? state : { ...state, tab: action.tab };
    case "back": {
      if (state.back.length === 0) return state;
      const prev = state.back[state.back.length - 1]!;
      return withSelectionIdentity({ id: prev.id, tab: prev.tab, back: state.back.slice(0, -1) }, prev.host, prev.subagentParentId);
    }
    case "clear":
      return state.id === null ? state : NO_SELECTION;
  }
}

/** `value` naming `host`, if it is another host's (`hostKeyOf`): the board's own is left out. */
function withHost<T extends object>(value: T, host: string | undefined): T & { host?: string } {
  return host === undefined ? value : { ...value, host };
}

function withSelectionIdentity<T extends object>(
  value: T,
  host: string | undefined,
  subagentParentId: string | null | undefined,
): T & { host?: string; subagentParentId?: string | null } {
  const hosted = withHost(value, host);
  return subagentParentId === undefined ? hosted : { ...hosted, subagentParentId };
}


/** What Esc does to the sidebar, in order: go back, close the floating panel, let go of the card; null when it has nothing to undo. */
export function escapeStep(selection: SidebarSelection, floatingOpen: boolean): "back" | "close" | "clear" | null {
  if (selection.back.length > 0) return "back";
  if (floatingOpen) return "close";
  if (selection.id !== null) return "clear";
  return null;
}

/**
 * Whether the board shows its sidebar, and how wide, as the user left it. Session memory
 * everywhere; across restarts the device settings (`device-settings.ts`) when the host has
 * them, else web storage.
 */
export interface SidebarPreference {
  open: boolean;
  width: number;
  floatingWidth?: number;
}

const DEFAULT_PREFERENCE: SidebarPreference = { open: true, width: SIDEBAR.width };
let remembered: SidebarPreference | null = null;

function storage(): Storage | null {
  if (Platform.OS !== "web") return null;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A stored preference, clamped; null when it is not one. */
export function parseSidebarPreference(raw: unknown): SidebarPreference | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const parsed = raw as Partial<SidebarPreference>;
  return {
    open: typeof parsed.open === "boolean" ? parsed.open : DEFAULT_PREFERENCE.open,
    width: typeof parsed.width === "number" && Number.isFinite(parsed.width)
      ? clampWidth(parsed.width, Platform.OS === "web" ? SIDEBAR.min : TABLET_SIDEBAR.min) : DEFAULT_PREFERENCE.width,
    ...(typeof parsed.floatingWidth === "number" && Number.isFinite(parsed.floatingWidth)
      ? { floatingWidth: tabletSidebarWidth(Number.POSITIVE_INFINITY, parsed.floatingWidth) }
      : {}),
  };
}

export function readSidebarPreference(): SidebarPreference {
  // The device settings own it when the host has them: one value for every host's bundle,
  // read each time a board mounts (they have loaded by then).
  const device = deviceSidebarSource();
  if (device) return parseSidebarPreference(device.stored()) ?? DEFAULT_PREFERENCE;
  if (remembered) return remembered;
  let read: SidebarPreference = DEFAULT_PREFERENCE;
  try {
    const raw = storage()?.getItem(LEGACY_SIDEBAR_KEY);
    if (raw) read = parseSidebarPreference(JSON.parse(raw)) ?? DEFAULT_PREFERENCE;
  } catch {
    // A broken entry reads as the default.
  }
  remembered = read;
  return read;
}

/** `previous` is what this board showed: only the fields it changed are saved, not another board's. */
export function writeSidebarPreference(next: SidebarPreference, previous?: SidebarPreference): void {
  const device = deviceSidebarSource();
  if (device) {
    const keys = [...new Set([...Object.keys(next), ...Object.keys(previous ?? {})])] as (keyof SidebarPreference)[];
    const changed = previous ? Object.fromEntries(keys.filter((key) => next[key] !== previous[key]).map((key) => [key, next[key] ?? null])) : { ...next };
    if (Object.keys(changed).length > 0) device.persist(changed);
    return;
  }
  remembered = next;
  try {
    storage()?.setItem(LEGACY_SIDEBAR_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the session still remembers.
  }
}

/** Tests only. */
export function resetSidebarPreference(): void {
  remembered = null;
}
