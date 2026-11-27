/**
 * Web only: a prose link shows a dashed underline under its label while a
 * pointer is over it, and dims while pressed. One page rule keyed on `data-bclink`
 * does it, so no link holds hover state or re-renders on a mouse move
 * (React Native Web's nested `Text` has no hover events anyway).
 */

const STYLE_ELEMENT_ID = "better-paseo-link-hover";

/** The hover rule's dashes, sized as the task card's divider draws them (`TICKET_RULE`). */
export const LINK_RULE = { dash: 3, gap: 2, height: 0.5 } as const;

/**
 * The page rule. The dashed line, in the link's own colour, is a background
 * on the label alone (`linkLabelProps`), so it never runs under the favicon
 * and its dash and gap are fixed (a dashed text decoration sizes both from
 * its thickness). The 1px bottom padding sets it 2px further below the text
 * than the box's own edge; an inline box's padding moves no line.
 */
export const LINK_HOVER_RULE = (() => {
  const { dash, gap, height } = LINK_RULE;
  return "[data-bclink] { cursor: pointer; } " +
    "[data-bclink]:hover [data-bclinklabel] { background-image: linear-gradient(to right, currentColor 0px, currentColor " +
    `${dash}px, transparent ${dash}px, transparent ${dash + gap}px); ` +
    `background-size: ${dash + gap}px ${height}px; background-repeat: repeat-x; background-position: 0 100%; padding-bottom: 1px; } ` +
    "[data-bclink]:active { opacity: 0.6; }";
})();

export const linkHoverProps = { dataSet: { bclink: "" } } as const;
/** The span around a link's label (web only): the hover dashes are drawn on it. */
export const linkLabelProps = { dataSet: { bclinklabel: "" } } as const;

/**
 * Writes the rule once per page, and rewrites one an older plugin build left:
 * a plugin update swaps the bundle without reloading the page, so the old
 * `<style>` element is still there under the same id.
 */
let written = false;

export function ensureLinkHoverStyle(): void {
  // Checked once per copy of this module: links call it as they render.
  if (written || typeof document === "undefined" || !document.head) return;
  written = true;
  const rule = LINK_HOVER_RULE;
  let style = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (style?.textContent === rule) return;
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ELEMENT_ID;
    document.head.appendChild(style);
  }
  style.textContent = rule;
}
