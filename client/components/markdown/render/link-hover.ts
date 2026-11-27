/**
 * Web only: a prose link shows a dotted underline under its label while a
 * pointer is over it, and dims while pressed. One page rule keyed on `data-bclink`
 * does it, so no link holds hover state or re-renders on a mouse move
 * (React Native Web's nested `Text` has no hover events anyway).
 */

const STYLE_ELEMENT_ID = "better-paseo-link-hover";

export const LINK_HOVER_RULE =
  "[data-bclink] { cursor: pointer; } " +
  // Dots drawn as a background on the label alone (`linkLabelProps`), so
  // they never run under the favicon and their size and spacing are ours:
  // a text decoration's dots scale with its thickness, too coarse at 1px and
  // too dense at 0.5px. Here 0.75px dots, 0.75px apart, half a pixel high.
  "[data-bclink]:hover [data-bclinklabel] { background-image: linear-gradient(to right, currentColor 50%, transparent 50%); " +
  "background-size: 1.5px 0.5px; background-repeat: repeat-x; background-position: 0 calc(100% - 1px); } " +
  "[data-bclink]:active { opacity: 0.6; }";

export const linkHoverProps = { dataSet: { bclink: "" } } as const;
/** The span around a link's label (web only): the hover dots are drawn on it. */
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
