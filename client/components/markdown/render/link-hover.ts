/**
 * Web only: a prose link shows a dashed underline under its label while a
 * pointer is over it, and dims while pressed. One page rule keyed on `data-bclink`
 * does it, so no link holds hover state or re-renders on a mouse move
 * (React Native Web's nested `Text` has no hover events anyway).
 */

const STYLE_ELEMENT_ID = "better-paseo-link-hover";

export const LINK_HOVER_RULE =
  "[data-bclink] { cursor: pointer; } " +
  // A dashed line drawn as a background on the label alone (`linkLabelProps`),
  // so it never runs under the favicon and its dash and gap are ours (a
  // dashed text decoration sizes both from its thickness): 2px dashes, 2px
  // apart, 1px high. The 1px bottom padding sets it 2px further below the
  // text than the box's own edge; an inline box's padding moves no line.
  "[data-bclink]:hover [data-bclinklabel] { background-image: linear-gradient(to right, currentColor 50%, transparent 50%); " +
  "background-size: 4px 1px; background-repeat: repeat-x; background-position: 0 100%; padding-bottom: 1px; } " +
  "[data-bclink]:active { opacity: 0.6; }";

export const linkHoverProps = { dataSet: { bclink: "" } } as const;
/** The span around a link's label (web only): the hover dashes are drawn on it. */
export const linkLabelProps = { dataSet: { bclinklabel: "" } } as const;

/**
 * Writes the rule once per page, and rewrites one an older plugin build left:
 * a plugin update swaps the bundle without reloading the page, so the old
 * `<style>` element is still there under the same id.
 */
export function ensureLinkHoverStyle(): void {
  if (typeof document === "undefined" || !document.head) return;
  let style = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (style?.textContent === LINK_HOVER_RULE) return;
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ELEMENT_ID;
    document.head.appendChild(style);
  }
  style.textContent = LINK_HOVER_RULE;
}
