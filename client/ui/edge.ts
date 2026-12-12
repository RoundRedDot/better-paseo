import { Platform, StyleSheet, type ViewStyle } from "react-native";
import { mixBorder } from "../components/theme-tokens";

/**
 * A floating layer's edge: half a point all round.
 *
 * Chrome (Paseo's Electron included) draws any border under 1 CSS px a whole
 * pixel wide, two device pixels at 2x, so a hairline border reads heavy on
 * web and desktop. There the edge is a 0.5 px ring in the box shadow, which
 * paints one device pixel; iOS and Android draw a true hairline border.
 */
export const EDGE_WIDTH = 0.5;

/**
 * The edge's colour: the theme's border a little toward the text. On dark
 * Paseo the border nearly matches the panels it rings, and half a line of it
 * vanishes; the task board's button outlines are mixed the same way.
 */
export function edgeTone(border: string, foreground: string, dark: boolean): string {
  // A theme without one of them (a partial host theme) keeps what it has.
  if (!border || !foreground) return border || foreground;
  return mixBorder(border, foreground, dark ? 0.2 : 0.05);
}

/** A ring and, outside it, the layer's own shadow: one `box-shadow` value. */
export function edgeShadow(color: string, shadow?: string | null): string {
  return shadow && shadow !== "none" ? `0px 0px 0px ${EDGE_WIDTH}px ${color}, ${shadow}` : `0px 0px 0px ${EDGE_WIDTH}px ${color}`;
}

/**
 * The style for a floating layer's edge and shadow. On web it replaces any
 * border (width 0), so a layer sized by its border loses that much on each
 * side; `os` is for tests and previews that draw another platform.
 */
export function floatEdge(color: string, shadow?: string | null, os: string = Platform.OS): ViewStyle {
  if (os === "web") return { borderWidth: 0, boxShadow: edgeShadow(color, shadow) } as ViewStyle;
  return { borderWidth: StyleSheet.hairlineWidth, borderColor: color, ...(shadow ? { boxShadow: shadow } : null) } as ViewStyle;
}

/** The same edge for a layer drawn as DOM with CSS (the selection bar, the link card, chat find). */
export function edgeCss(color: string, shadow?: string | null): string {
  return `border: 0; box-shadow: ${edgeShadow(color, shadow)};`;
}
