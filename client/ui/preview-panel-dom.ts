import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { FLOAT, floatHover, PREVIEW_HEADER, PREVIEW_ICON_STROKE, previewHeaderLook, scrollEdgeShadow } from "./tokens/float";
import { hostScrollbarColors, hostScrollbarDeclarations } from "./host-scrollbar";

/**
 * The hover preview's panel (`hover-preview.tsx`) for a floating panel drawn
 * as DOM in a shadow root: the selection bar's translation panel and the link
 * card. One header, toolbar and scroll body, so every popup over the
 * timeline reads as the same piece of UI:
 *
 * - the header: the tinted strip, `PREVIEW_HEADER`'s padding around a row of
 *   24pt items, so it is as tall as the preview's, over a one-pixel divider
 *   in the subtle border colour;
 * - its buttons: `ToolbarButton`'s round 24pt box with a 14pt glyph at the
 *   host's stroke, the surface fill under the pointer and while pressed, and
 *   no fade;
 * - the body: the content's top inset inside the scroller, so text scrolls
 *   up under the header instead of stopping short of it; the header casts
 *   `scrollEdgeShadow` while the body is scrolled from its top; the
 *   scrollbar is the host's thin one, at the panel's edge.
 *
 * The rules read the variables `previewPanelVars` sets on the shadow host.
 */
export interface PreviewPanelSelectors {
  head: string;
  /** The toolbar's buttons, in the header and wherever else the panel has them. */
  button: string;
  /** The scroll body; a panel that does not scroll leaves it out. */
  body?: string;
  /** The body's bottom inset inside the scroller: the preview's own, or less above a footer. */
  bodyBottom?: number;
}

/** The header's height: a row of items, its padding and the divider. */
export const PREVIEW_HEAD_HEIGHT = FLOAT.item + PREVIEW_HEADER.paddingY * 2 + PREVIEW_HEADER.border;

/** Set on the header while the body under it is scrolled down from its top. */
export const PREVIEW_SCROLLED_ATTRIBUTE = "data-scrolled";

export function previewPanelCss({ head, button, body, bodyBottom = PREVIEW_HEADER.bodyInset }: PreviewPanelSelectors): string {
  const inset = PREVIEW_HEADER.bodyInset;
  return `
${head} {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: ${PREVIEW_HEADER.gap}px;
  min-height: ${PREVIEW_HEAD_HEIGHT}px;
  padding: ${PREVIEW_HEADER.paddingY}px ${PREVIEW_HEADER.paddingX}px;
  border-bottom: ${PREVIEW_HEADER.border}px solid var(--bc-preview-head-border);
  /* The panel does not clip, so a button's tip can leave it; the strip keeps the corners. */
  border-radius: ${FLOAT.radius}px ${FLOAT.radius}px 0 0;
  background-color: var(--bc-preview-head-bg);
  /* Over the body, so its shadow falls on the content scrolled under it. */
  position: relative;
  z-index: 2;
}
${head}[${PREVIEW_SCROLLED_ATTRIBUTE}] { box-shadow: var(--bc-preview-head-shadow); }
${button} {
  /* No \`display\`: the panel's own rules show and hide its buttons. */
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  box-sizing: border-box;
  width: ${FLOAT.item}px;
  height: ${FLOAT.item}px;
  padding: 0;
  border: 0;
  border-radius: ${FLOAT.itemRadius}px;
  background-color: transparent;
  color: var(--bc-preview-icon);
  cursor: pointer;
  transition: none;
}
${button}:hover, ${button}:active { background-color: var(--bc-preview-hover); }
${button} svg { width: ${FLOAT.iconSize}px; height: ${FLOAT.iconSize}px; stroke-width: ${PREVIEW_ICON_STROKE}; }
${body ? `${body} {
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: ${inset}px ${inset}px ${bodyBottom}px;
  ${hostScrollbarDeclarations("var(--bc-preview-thumb)")}
}` : ""}`;
}

/** The colours `previewPanelCss` reads, as CSS variables for the shadow host. */
export function previewPanelVars(tokens: ExtendedThemeTokens): Array<[string, string]> {
  const head = previewHeaderLook(tokens);
  return [
    ["--bc-preview-head-bg", head.backgroundColor],
    ["--bc-preview-head-border", head.borderBottomColor],
    ["--bc-preview-head-shadow", scrollEdgeShadow(tokens.isDark)],
    ["--bc-preview-hover", floatHover(tokens)],
    ["--bc-preview-icon", tokens.foregroundMuted],
    ["--bc-preview-thumb", hostScrollbarColors(tokens.foregroundMuted, tokens.surface0).thumb],
  ];
}

/**
 * Marks `head` while `body` is scrolled down from its top, as the hover
 * preview's header hears from its body. The release unmarks it.
 */
export function watchPreviewScroll(body: HTMLElement, head: HTMLElement): () => void {
  const update = () => head.toggleAttribute(PREVIEW_SCROLLED_ATTRIBUTE, body.scrollTop > 0);
  update();
  body.addEventListener("scroll", update, { passive: true });
  return () => {
    body.removeEventListener("scroll", update);
    head.toggleAttribute(PREVIEW_SCROLLED_ATTRIBUTE, false);
  };
}
