import React, { memo, type ReactNode } from "react";
import { Platform, StyleSheet, View, type TextStyle } from "react-native";
import type { ExtendedThemeTokens } from "../../theme-tokens";
import { convertedColor, type InlineColor } from "../color";
import { ProseSpan } from "../../../ui/prose-text";
import { useCopy } from "../../../ui/use-copy";
import { codeSurface } from "../../host-font-escape";

/** Between the swatch and the code it describes. */
export const COLOR_SWATCH_GAP = 4;

/** The swatch's edge for code of a given size: a little under the cap height of the line. */
export function colorSwatchSize(codeSize: number): number {
  return Math.max(9, Math.round(codeSize * 0.8));
}

/**
 * A small square of the colour a code span names (`#e91e63`, `rgb(…)`), set
 * before the code inside its chip. A translucent colour sits on a
 * checkerboard so its alpha reads as alpha. It is a view with no text, so
 * selecting or copying the line gives the code alone.
 *
 * As with the inline favicon, the gap is part of the view's own width:
 * Android lays an inline view out by its size alone and drops its margins,
 * and sets its bottom on the baseline, so it is moved to the middle of the
 * line there; the web centres it with `vertical-align`.
 */
export const ColorSwatch = memo(function ColorSwatch({ color, size, tokens }: {
  color: InlineColor; size: number; tokens: ExtendedThemeTokens;
}) {
  const frame = { width: size, height: size, borderRadius: Math.max(2, Math.round(size / 4)) };
  const cell = size / 2;
  const light = tokens.isDark ? "#d4d4d8" : "#ffffff";
  const dark = tokens.isDark ? "#71717a" : "#c4c4cc";
  return (
    <View testID="color-swatch" accessible={false} pointerEvents="none"
      style={[{ width: size + COLOR_SWATCH_GAP, height: size }, Platform.OS === "web"
        ? styles.inlineWeb
        : { transform: [{ translateY: Math.round(size * 0.15) }] }]}>
      <View style={[frame, styles.clip, { borderColor: tokens.isDark ? "rgba(255, 255, 255, 0.28)" : "rgba(0, 0, 0, 0.2)" }]}>
        {color.translucent ? (
          <View testID="color-swatch-checker" style={StyleSheet.absoluteFill}>
            <View style={{ position: "absolute", left: 0, top: 0, width: size, height: size, backgroundColor: light }} />
            <View style={{ position: "absolute", left: 0, top: 0, width: cell, height: cell, backgroundColor: dark }} />
            <View style={{ position: "absolute", left: cell, top: cell, width: cell, height: cell, backgroundColor: dark }} />
          </View>
        ) : null}
        <View testID="color-swatch-fill" style={[StyleSheet.absoluteFill, { backgroundColor: color.rgb }]} />
      </View>
    </View>
  );
});

/** The tooltip's text: both spellings, the one the code used first. */
export function colorTooltip(color: InlineColor): string {
  const hex = `HEX  ${color.hex}`;
  const rgb = `RGB  ${color.rgb}`;
  return color.source === "hex" ? `${hex}\n${rgb}` : `${rgb}\n${hex}`;
}

/**
 * Inline code that is a colour: the swatch, then the code as written. On the
 * web a hover tooltip gives the colour in HEX and RGB both ways (a CSS rule:
 * React Native Web's nested `Text` has no hover events). Off the web a long
 * press copies the other spelling, and its toast names it.
 */
export function ColorCode({ color, style, tokens, codeSize, children }: {
  color: InlineColor; style: TextStyle; tokens: ExtendedThemeTokens; codeSize: number; children: ReactNode;
}) {
  const { copy } = useCopy();
  const web = Platform.OS === "web";
  if (web) ensureColorTooltipStyle();
  const converted = convertedColor(color);
  return (
    <ProseSpan selectable {...(codeSurface as object)}
      {...(web
        ? { dataSet: { bccolor: tokens.isDark ? "dark" : "light", bccolortip: colorTooltip(color) } }
        : { onLongPress: () => void copy(converted, { feedback: "toast", label: `Copy colour: ${converted}` }) })}
      style={style}>
      {[<ColorSwatch key="swatch" color={color} size={colorSwatchSize(codeSize)} tokens={tokens} />, children]}
    </ProseSpan>
  );
}

// Versioned, as the link hover rule is: another plugin build in the same document keeps its own.
const STYLE_ELEMENT_ID = "better-paseo-color-tooltip-v1";

/** The hover tooltip over a colour code span, inverted against the theme. */
export const COLOR_TOOLTIP_RULE =
  "[data-bccolor] { position: relative; cursor: help; } " +
  "[data-bccolor]:hover::after { content: attr(data-bccolortip); position: absolute; left: 0; bottom: calc(100% + 6px); " +
  "z-index: 1000; pointer-events: none; white-space: pre; font-size: 12px; line-height: 1.5; font-weight: 400; " +
  "padding: 5px 8px; border-radius: 6px; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22); } " +
  '[data-bccolor="light"]:hover::after { background: #18181b; color: #fafafa; } ' +
  '[data-bccolor="dark"]:hover::after { background: #f4f4f5; color: #18181b; }';

let added = false;

function ensureColorTooltipStyle(): void {
  if (added || typeof document === "undefined" || !document.head) return;
  added = true;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = COLOR_TOOLTIP_RULE;
  document.head.appendChild(style);
}

const styles = StyleSheet.create({
  inlineWeb: { verticalAlign: "middle", position: "relative", top: -1 } as object,
  clip: { overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
});
