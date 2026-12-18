/**
 * One geometry for every bottom sheet on a phone: the plugin's own drawers
 * (details, the board sheet) and the bodies it puts in the host's `Modal`.
 *
 * Everything readable starts and ends on one content line, `SHEET_EDGE` in
 * from each side: the first character of text, the stroke of an icon. A row
 * of icon buttons is inset by the edge less the space a button leaves around
 * its icon (`sheetIconRowInset`), so the icon, not the button's box, sits on
 * the line. A surface that holds text (a card, a field, a menu row, a
 * pressed highlight) reaches `SHEET_SURFACE_INSET` from the side and pads its
 * text back onto the line. Controls (chips, switches, footer buttons) put
 * their outer edge on the line. Dividers run from side to side.
 *
 * The host draws its `Modal` header itself (title at 24, close at 32); the
 * plugin cannot move it, so only what is under the header follows this line.
 */
import type { ViewStyle } from "react-native";
import { space } from "../../components/theme-tokens";

/** The content line's distance from each side of the sheet. */
export const SHEET_EDGE = space.lg;
/** Where a surface that holds text starts: 8 in from the side. */
export const SHEET_SURFACE_INSET = space.sm;
/** The phone details sheet's card: 4 further in than other surfaces, its platform scrollbar parked in that margin. */
export const SHEET_DETAIL_CARD_INSET = SHEET_SURFACE_INSET + 4;
/** The padding that brings a surface's text back onto the content line. */
export const SHEET_SURFACE_PADDING = SHEET_EDGE - SHEET_SURFACE_INSET;

/** A row of icon buttons whose first and last icon sit on the content line. */
export function sheetIconRowInset(metrics: { button: number; icon: number }): number {
  return Math.max(0, SHEET_EDGE - (metrics.button - metrics.icon) / 2);
}

/** A surface in a sheet body padded by the content line: out to the surface inset, its text back on the line. */
export const SHEET_SURFACE_BLEED = {
  marginHorizontal: -(SHEET_EDGE - SHEET_SURFACE_INSET),
  paddingHorizontal: SHEET_SURFACE_PADDING,
} as const;

/** The host sheet's look, which the plugin's own drawers take too. */
export const SHEET_CORNER = 16;
/** The handle: a 30 × 4 bar centred in a 16 strip, the host's `zinc600`. */
export const SHEET_HANDLE = { strip: 16, width: 30, height: 4, radius: 2, color: "#52525b" } as const;

/** The floating bottom frame for native tablet panels. */
export const TABLET_SHEET = { sideGap: space.sm, bottomGap: space.xs, topGap: space.sm, fit: 0.58 } as const;
/** The soft elevation around a sheet's outer frame. */
export function panelShadow(isDark: boolean, up = false): string {
  return `0px ${up ? -8 : 8}px 32px rgba(0, 0, 0, ${isDark ? 0.5 : 0.12})`;
}
/** Floating panels dim only their own pane. */
export const FLOATING_SCRIM = "rgba(0, 0, 0, 0.2)";
export const DESKTOP_SHEET_GAP = 12;
export const SHEET_SCRIM = "rgba(0, 0, 0, 0.45)";

/** A sheet's footer: 12 above its buttons, the content line at the sides, a divider on top. */
export const SHEET_FOOTER = { paddingTop: space.md, gap: space.sm, button: 44 } as const;

export function sheetFooterStyle(divider: string): ViewStyle {
  return {
    flexDirection: "row",
    alignItems: "center",
    gap: SHEET_FOOTER.gap,
    paddingTop: SHEET_FOOTER.paddingTop,
    paddingHorizontal: SHEET_EDGE,
    borderTopWidth: 1,
    borderTopColor: divider,
  };
}

/**
 * A footer button: a 44 pill. The primary one is filled with the accent, the
 * others with `surface2`, without a border. `grow` shares the row.
 */
export function sheetButtonStyle({ primary = false, grow = true, minHeight = SHEET_FOOTER.button, accent, surface2 }: {
  primary?: boolean;
  grow?: boolean;
  minHeight?: number;
  accent: string;
  surface2: string;
}): ViewStyle {
  return {
    minHeight,
    paddingHorizontal: 18,
    borderRadius: minHeight / 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    backgroundColor: primary ? accent : surface2,
    ...(grow ? { flexGrow: 1, flexBasis: 0 } : null),
  };
}
