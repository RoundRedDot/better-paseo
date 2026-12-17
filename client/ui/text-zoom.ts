/** Preview text scales from the timeline’s separate body and monospace sizes. */
import { createContext, useContext } from "react";
import { StyleSheet, type StyleProp, type TextStyle } from "react-native";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import type { BlockMetrics, Typography } from "./tokens/typography";
import { clampDetailsZoom } from "../../shared/preferences-settings";

/** Snap a pinch to the same steps as the toolbar. */
export function pinchZoom(startSize: number, scale: number): number {
  if (!(scale > 0)) return startSize;
  return clampDetailsZoom(startSize * scale);
}

export type TextZoom = number | { scale: number; source?: ExtendedThemeTokens };

export function zoomTypography(typography: Typography, zoom: TextZoom): Typography {
  if (zoom === 0) return typography;
  if (typeof zoom !== "number") {
    const scale = (size: number) => Math.round(size * zoom.scale);
    return { ...typography,
      content: { size: scale(typography.content.size), lineHeight: scale(typography.content.lineHeight) },
      mono: { ...typography.mono, size: scale(typography.mono.size), lineHeight: scale(typography.mono.lineHeight) },
    };
  }
  const size = Math.round(zoom);
  return {
    ...typography,
    content: { size, lineHeight: Math.round(size * 1.5) },
    mono: { ...typography.mono, size, lineHeight: Math.round(size * 1.5) },
    block: { ...typography.block, delta: 0 },
  };
}

/** 0 leaves timeline typography unchanged. */
export const TextZoomContext = createContext<TextZoom>(0);

// One object per tokens and zoom, so memoised children see the same tokens
// again; and what each zoomed object was made from, so zooming twice is once.
const zoomed = new WeakMap<ExtendedThemeTokens, Map<string | number, ExtendedThemeTokens>>();
const origin = new WeakMap<ExtendedThemeTokens, ExtendedThemeTokens>();

export function zoomTokens(tokens: ExtendedThemeTokens, zoom: TextZoom): ExtendedThemeTokens {
  // A file opened from an older row may hold tokens from before a host font change.
  const given = typeof zoom === "number" ? tokens : zoom.source ?? tokens;
  const base = origin.get(given) ?? given;
  if (zoom === 0 || (typeof zoom !== "number" && zoom.scale === 1)) return base;
  let byZoom = zoomed.get(base);
  if (!byZoom) {
    byZoom = new Map();
    zoomed.set(base, byZoom);
  }
  const key = typeof zoom === "number" ? zoom : `scale:${zoom.scale}`;
  let next = byZoom.get(key);
  if (!next) {
    next = { ...base, typography: zoomTypography(base.typography, zoom) };
    byZoom.set(key, next);
    origin.set(next, base);
  }
  return next;
}

/** Whether `tokens` already carry a zoom (styles built from them are zoomed too). */
export function isZoomed(tokens: ExtendedThemeTokens): boolean {
  return origin.has(tokens);
}

/** `tokens` with the drawer's zoom applied, or `tokens` itself outside the drawer. */
export function useZoomedTokens(tokens: ExtendedThemeTokens): ExtendedThemeTokens {
  return zoomTokens(tokens, useContext(TextZoomContext));
}

/**
 * Apply the zoom once to a style built from timeline tokens.
 */
export function zoomTextStyle(style: StyleProp<TextStyle>, zoom: TextZoom): StyleProp<TextStyle> {
  if (zoom === 0) return style;
  const flat = StyleSheet.flatten(style);
  const size = flat?.fontSize;
  if (typeof size !== "number" || size <= 0) return style;
  const next = Math.round(typeof zoom === "number" ? zoom : size * zoom.scale);
  const lineHeight = typeof flat?.lineHeight === "number" ? Math.round(typeof zoom === "number" ? next * 1.5 : flat.lineHeight * zoom.scale) : undefined;
  return [style, lineHeight === undefined ? { fontSize: next } : { fontSize: next, lineHeight }];
}

/**
 * Scale each block step independently. For an absolute size, derive the
 * ratio from the label so the other steps keep their proportions.
 */
export function zoomBlockMetrics(block: BlockMetrics, zoom: TextZoom): BlockMetrics {
  if (zoom === 0) return block;
  const ratio = typeof zoom === "number" ? Math.round(zoom) / block.label.size : zoom.scale;
  const step = (from: { size: number; lineHeight: number }) => ({ size: Math.round(from.size * ratio), lineHeight: Math.round(from.lineHeight * ratio) });
  const label = step(block.label);
  const grow = label.lineHeight - block.label.lineHeight;
  return {
    size: label.size,
    delta: typeof zoom === "number" ? 0 : block.delta,
    label,
    target: step(block.target),
    meta: step(block.meta),
    caption: step(block.caption),
    button: step(block.button),
    rowHeight: { desktop: block.rowHeight.desktop + grow, compact: block.rowHeight.compact + grow },
  };
}
