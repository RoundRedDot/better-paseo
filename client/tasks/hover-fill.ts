import { mix } from "../components/theme-tokens";

/** A Tasks control's feedback, mixed over its actual resting surface. */
export function hoverFill(base: string, foreground: string, hovered: boolean, pressed: boolean, rest = base, emphasis: "normal" | "strong" = "normal"): string {
  if (pressed) return mix(base, foreground, emphasis === "strong" ? 0.24 : 0.08);
  if (hovered) return mix(base, foreground, emphasis === "strong" ? 0.10 : 0.05);
  return rest;
}
