import { mix } from "../components/theme-tokens";

/**
 * The host's web scrollbar colours (`install-web-scrollbar-styles.web.ts`):
 * its extra-muted foreground at 40% at rest, the muted foreground under the
 * pointer. The plugin theme has no extra-muted colour, so the host's CSS
 * variable is read first; the fallback mixes muted a third of the way to the
 * surface, which lands on the host's value in its light and dark themes.
 */
export function hostScrollbarColors(foregroundMuted: string, surface0: string): { thumb: string; pressed: string } {
  const extraMuted = `var(--colors-foreground-extra-muted, ${mix(foregroundMuted, surface0, 0.35)})`;
  return { thumb: `color-mix(in srgb, ${extraMuted} 40%, transparent)`, pressed: foregroundMuted };
}

/**
 * The host's own rule for every web scroller, thin with its faint thumb, as
 * declarations. A scroller in a shadow root (the selection bar, the link
 * card) is out of reach of the host's `*` rule and states it itself.
 */
export function hostScrollbarDeclarations(thumb: string): string {
  return `scrollbar-width: thin; scrollbar-color: ${thumb} transparent;`;
}
