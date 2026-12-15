/**
 * Web only: links and file paths share the same dashed hover underline.
 * Prose links use CSS hover because React Native Web's nested `Text` has no
 * hover events. File paths already track pointer hover for their toolbar.
 */

const STYLE_ELEMENT_ID = "better-paseo-link-hover";

/** The hover rule's dashes, sized as the task card's divider draws them (`TICKET_RULE`). */
export const LINK_RULE = { dash: 3, gap: 2, height: 0.5 } as const;

/** A colour as a data-attribute value: `#2F5FB3` -> `2f5fb3`; anything else keeps letters and digits only. */
export function dashKey(color: string): string {
  return color.toLowerCase().replace(/[^a-z0-9]/g, "") || "x";
}

// A word joiner keeps the HTML arrow with the last character without adding it to copied text.
export const LINK_BASE_RULE = "[data-bclink] { cursor: pointer; } [data-bclink]:active { opacity: 0.6; } " +
  '[data-bchtmllink]::after { content: "\\2060"; padding-right: 0.67em; background: currentColor; ' +
  `mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8'%3E%3Cpath d='M1 7 7 1M1.8 1H7v5.2' stroke='black' stroke-width='1.35' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E") right calc(50% - 0.07em) / 0.53em 0.53em no-repeat; } ` +
  `[data-bcpathhover] { ${dashBackground("currentColor")} }`;

function dashBackground(color: string): string {
  const { dash, gap, height } = LINK_RULE;
  return `background-image: linear-gradient(to right, ${color} 0px, ${color} ${dash}px, transparent ${dash}px, transparent ${dash + gap}px); ` +
    `background-size: ${dash + gap}px ${height}px; background-repeat: repeat-x; background-position: 0 100%;`;
}

/**
 * The hover dashes for one link colour. The dashed line is a background on
 * the label alone (`linkLabelProps`), so it never runs under the favicon and
 * its dash and gap are fixed (a dashed text decoration sizes both from its
 * thickness). Bottom padding moves the dashes without changing the line box.
 * An inline code chip needs more clearance so pixel rounding doesn't paint
 * the dashes against its rounded bottom edge.
 * Each colour has its own rule, selected by the link's `data-bcdash`, so two
 * themes on one page each keep theirs.
 */
export function linkHoverRule(color: string): string {
  const dashes = dashBackground(color);
  const link = `[data-bclink][data-bcdash="${dashKey(color)}"]:hover [data-bclinklabel]`;
  return `${link} { ${dashes} padding-bottom: 1px; } ` +
    `${link}:has([data-pmono]) { padding-bottom: 3px; }`;
}

export const linkHoverProps = { dataSet: { bclink: "" } } as const;
/** The span around a link's label (web only): the hover dashes are drawn on it. */
export const linkLabelProps = { dataSet: { bclinklabel: "" } } as const;

/** Marks this build's rules on the page's style element; an older build's are replaced. */
const RULES_VERSION = "7";
const added = new Set<string>();

/**
 * Adds the hover rules for a link colour to the page once (`tokens.link`, not
 * `currentColor`: a code span inside a link has its own grey). A plugin update
 * swaps the bundle without reloading the page, so the `<style>` an older
 * build left is taken over and rewritten.
 */
export function ensureLinkHoverStyle(color: string): void {
  // Checked once per colour and copy of this module: links call it as they render.
  if (added.has(color) || typeof document === "undefined" || !document.head) return;
  added.add(color);
  let style = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ELEMENT_ID;
    document.head.appendChild(style);
  }
  if (style.getAttribute("data-version") !== RULES_VERSION) {
    style.setAttribute("data-version", RULES_VERSION);
    style.textContent = LINK_BASE_RULE;
  }
  const rule = linkHoverRule(color);
  if (!(style.textContent ?? "").includes(rule)) style.textContent = `${style.textContent ?? ""} ${rule}`;
}
