import { HostProviderIcon } from "../../components/host-icons";
import React from "react";
import { View } from "react-native";
import { normalizeProvider, ProviderLogo, providerBrand } from "../../components/provider-logo";
import { mix } from "../../components/theme-tokens";
import { contrastRatio, type TaskTokens } from "./tokens";
import { hostForeground } from "../board/host-badges";

export { contrastRatio };

/**
 * Pi's mark in its own colours: the pixel "Pi" of provider:pi on a 4 x 4 grid
 * (row 1 col 1 left open), coral across the top and down the right of the P,
 * blue down its stem, yellow for the i. Data colours, the same on every
 * theme. Drawn from five Views rather than a new bitmap; the grid keeps the
 * shipped glyph's 10% margin.
 */
const PI_CELLS: ReadonlyArray<{ x: number; y: number; w: number; h: number; color: string }> = [
  { x: 0, y: 0, w: 3, h: 1, color: "#e39586" },
  { x: 2, y: 1, w: 1, h: 1, color: "#e39586" },
  { x: 0, y: 1, w: 1, h: 3, color: "#6198bb" },
  { x: 1, y: 2, w: 1, h: 1, color: "#6198bb" },
  { x: 3, y: 2, w: 1, h: 2, color: "#e9c069" },
];

export function PiMark(props: { size: number }) {
  const { size } = props;
  const margin = size * 0.1;
  const cell = (size - margin * 2) / 4;
  return (
    <View style={{ width: size, height: size }} accessibilityLabel="Pi" testID="pi-mark">
      {PI_CELLS.map((part, index) => (
        <View
          key={index}
          style={{
            position: "absolute",
            left: margin + part.x * cell,
            top: margin + part.y * cell,
            width: part.w * cell,
            height: part.h * cell,
            backgroundColor: part.color,
          }}
        />
      ))}
    </View>
  );
}

/** A coloured brand tints its pill with its hue; a monochrome mark's pill is neutral. */
export function brandTint(provider: string): string | null {
  const brand = providerBrand(provider);
  return brand.monochrome ? null : brand.color;
}

/**
 * A provider's mark on a theme-following surface: Pi in its own three
 * colours; coloured brands keep their hue; monochrome marks (Codex, Copilot,
 * OpenCode, Cursor, Grok, Ollama, Paseo) take the theme's foreground, where
 * their configured near-white or indigo would vanish or mislead. With `mono`,
 * every mark is a silhouette in that one colour.
 */
export function BrandMark(props: { provider: string; size: number; tokens: TaskTokens; mono?: string; hostId?: string }) {
  if (!props.mono && (props.provider === "pi" || (!HostProviderIcon && normalizeProvider(props.provider) === "pi"))) {
    return <PiMark size={props.size} />;
  }
  const brand = providerBrand(props.provider);
  const color = props.mono ?? (brand.monochrome ? props.tokens.foreground : undefined);
  return <ProviderLogo byId provider={props.provider} hostId={props.hostId} size={props.size} color={color} />;
}

export interface AgentPillColors {
  background: string;
  text: string;
  /** The mark and the Brain icon. */
  icon: string;
}

/** Claude's terracotta (#D97757, OKLCH chroma ~0.131): vivid brand hues scale down their fill to match its perceptual chroma. */
const PILL_REFERENCE_CHROMA = 0.131;

function oklchChroma(hex: string): number {
  const clean = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1];
  if (!clean) return 0;
  const linear = (i: number) => {
    const c = Number.parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = linear(0);
  const g = linear(2);
  const b = linear(4);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return Math.hypot(
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  );
}

/**
 * A borderless pill in one hue, after Linear's status pill: up to 12% of the
 * hue over the card (20% on a dark theme), scaled inversely when the hue's
 * OKLCH chroma exceeds Claude's terracotta so electric violets, blues and
 * magentas do not overpower quieter brands or the branch pill. The icon wears
 * the hue itself and the label is pulled at least 30% towards the foreground
 * until it reads at 4.5:1 on the fill.
 */
export function tintedPillColors(tokens: TaskTokens, hue: string): AgentPillColors {
  const fg = tokens.foreground;
  const chroma = oklchChroma(hue);
  const scale = chroma > PILL_REFERENCE_CHROMA ? PILL_REFERENCE_CHROMA / chroma : 1;
  const background = mix(tokens.card.background, hue, (tokens.isDark ? 0.2 : 0.12) * scale);
  let toward = 0.3;
  let text = mix(hue, fg, toward);
  while (contrastRatio(text, background) < 4.5 && toward < 1) {
    toward = Math.min(1, toward + 0.05);
    text = mix(hue, fg, toward);
  }
  return { background, text, icon: hue };
}

/**
 * The branch pill: a quieter tint than an agent's, the hue at 8% (14% on a
 * dark theme) with only the icon in the hue, so the name reads in the text
 * colour and the pill sets itself apart without pulling the eye.
 */
export function branchPillColors(tokens: TaskTokens): AgentPillColors {
  return { background: mix(tokens.card.background, tokens.branch, tokens.isDark ? 0.14 : 0.08), text: tokens.foreground, icon: tokens.branch };
}

/** The neutral borderless pill: the foreground at 6%, a foreground label and a muted icon. */
export function neutralPillColors(tokens: TaskTokens, icon: string = tokens.foreground): AgentPillColors {
  return { background: mix(tokens.card.background, tokens.foreground, 0.06), text: tokens.foreground, icon };
}

/**
 * The model pill: a coloured brand's tinted pill; monochrome marks get the
 * neutral one.
 */
export function agentPillColors(tokens: TaskTokens, provider: string): AgentPillColors {
  const brand = brandTint(provider);
  return brand ? tintedPillColors(tokens, brand) : neutralPillColors(tokens);
}

/**
 * A host pill's colours in the host's Paseo colour: its ink (Paseo's
 * `identityForeground`) on a tint of it, as Paseo tints a badge ground.
 * Null for a host with no colour ("none"): the pill is neutral grey.
 */
export function hostPillColors(tokens: TaskTokens, color: string): AgentPillColors | null {
  const ink = hostForeground(color, tokens.isDark);
  if (!ink) return null;
  const background = mix(tokens.card.background, ink, tokens.isDark ? 0.16 : 0.12);
  let toward = 0;
  let text = ink;
  while (contrastRatio(text, background) < 4.5 && toward < 1) {
    toward = Math.min(1, toward + 0.05);
    text = mix(ink, tokens.foreground, toward);
  }
  return { background, text, icon: ink };
}
