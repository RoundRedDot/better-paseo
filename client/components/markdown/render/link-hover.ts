/**
 * Web only: a prose link shows a dotted underline while a pointer is over it
 * and dims while pressed, as Codex's do. One page rule keyed on `data-bclink`
 * does it, so no link holds hover state or re-renders on a mouse move
 * (React Native Web's nested `Text` has no hover events anyway).
 */

const STYLE_ELEMENT_ID = "better-paseo-link-hover";

export const LINK_HOVER_RULE =
  "[data-bclink] { cursor: pointer; } " +
  // Drawn as a background, not `text-decoration: dotted`: Chrome's dots are
  // as wide as the line is thick and spaced to match, so they cannot be made
  // finer and closer. Here a dot is 1px long, 1px apart and half a pixel high.
  "[data-bclink]:hover { background-image: linear-gradient(to right, currentColor 50%, transparent 50%); " +
  "background-size: 2px 0.5px; background-repeat: repeat-x; background-position: 0 calc(100% - 1px); } " +
  "[data-bclink]:active { opacity: 0.6; }";

export const linkHoverProps = { dataSet: { bclink: "" } } as const;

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
