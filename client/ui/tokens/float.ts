/**
 * The floating controls' one family (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/table-copy-menu.md): the
 * table's copy menu and the selection bar share the frame, the items, the
 * shadow and the motion, so they read as the same piece of UI; the edge,
 * shadow and corner radius are also the hover preview panel's.
 *
 * The frame is a rounded rectangle 30 tall, its items 24 tall like a preview
 * toolbar's buttons, inset 2 from its inner edge; items use pill-shaped feedback.
 * The edge is a light border that never darkens, and the
 * shadow lifts the frame off the content under it.
 */
import { mix, radiusV2, space, type ExtendedThemeTokens } from "../../components/theme-tokens";
import { cssShadow } from "./css-shadow";

const ITEM_HEIGHT = 24;

export const FLOAT = {
  /** The frame's height, its border included; also the closed table control's side. */
  control: 30,
  capsuleRadius: radiusV2.menu,
  cellRadius: radiusV2.menu - 1,
  touchHeight: 40,
  dividerWidth: 0.5,
  dividerHeight: 16,
  item: ITEM_HEIGHT,
  /** Between an item and the frame's inner edge, and between two items. */
  inset: 2,
  /** The hover preview panel's radius, so every overlay has one corner. */
  radius: radiusV2.overlay,
  /** Half the item height for pill-shaped hover and press feedback. */
  itemRadius: ITEM_HEIGHT / 2,
  iconSize: 14,
  iconText: 6,
} as const;

/** Decelerating, for what arrives; accelerating, for what leaves. */
export const FLOAT_EASE = {
  out: "cubic-bezier(0.33, 1, 0.68, 1)",
  in: "cubic-bezier(0.32, 0, 0.67, 0)",
} as const;

/**
 * The hover preview's shadow, shared by the floating controls so every
 * overlay has one edge: the solid border draws it, and this one shadow,
 * dropped below, lifts the frame. Hidden, it turns transparent, so the change
 * can transition.
 */
export function floatShadow(tokens: ExtendedThemeTokens, visible = true): string {
  return cssShadow({
    ...tokens.v2.elevation.overlay,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 24,
    shadowOpacity: visible ? (tokens.isDark ? 0.36 : 0.22) : 0,
  });
}

/**
 * The hover preview's header: a tinted strip over the body, its toolbar
 * buttons the floating items (`FLOAT.item`, `FLOAT.iconSize`). The selection
 * bar's translation panel draws the same strip, so both panels read as one.
 */
export const PREVIEW_HEADER = {
  paddingX: space.md,
  paddingY: space.sm,
  gap: space.xs,
  border: 1,
  /** The body's inset under the header. */
  bodyInset: space.md,
  /** Under a footer of icon buttons, whose boxes already pad the icons. */
  footerInset: 6,
} as const;

export function previewHeaderLook(tokens: ExtendedThemeTokens): { backgroundColor: string; borderBottomColor: string } {
  return { backgroundColor: tokens.v2.surface1, borderBottomColor: tokens.v2.borderSubtle };
}

/**
 * The soft edge a bar casts over content scrolled under it: down from a
 * header while its body has left the top, up from a footer while more lies
 * below. With nothing under it a bar has none, and its divider alone
 * separates the two. The hover preview's header, the floating panels', the
 * work card's and the task details' bars all use this one.
 */
export function scrollEdgeShadow(isDark: boolean, direction: "down" | "up" = "down"): string {
  return `0px ${direction === "down" ? 5 : -5}px 8px -4px rgba(0, 0, 0, ${isDark ? 0.36 : 0.14})`;
}

/** A toolbar glyph's stroke: the host draws every Lucide icon at 1.5, which the preview's buttons use. */
export const PREVIEW_ICON_STROKE = 1.5;

/** A hovered item: the preview toolbar's hover fill. */
export function floatHover(tokens: ExtendedThemeTokens): string {
  return tokens.v2.surface2;
}

/** A pressed item: the hover fill taken a step towards the muted text. */
export function floatPressed(tokens: ExtendedThemeTokens): string {
  return mix(tokens.v2.surface2, tokens.foregroundMuted, 0.14);
}
