import { useEffect } from "react";
import type { ViewProps } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { hostScrollbarColors } from "../../ui/host-scrollbar";
import { DETAIL_SCROLLBAR, type DetailScrollbarKind } from "../cards";

const STYLE_ELEMENT_ID = "better-paseo-lane-scrollbar";

/** Linear's lane thumb: 12 device px at 2x, flush with the panel's right edge. */
export const LANE_SCROLLBAR_WIDTH = 6;

/** How long the thumb stays after the last scroll event before it fades. */
const SCROLL_IDLE_MS = 800;
const THUMB_VAR = "--bc-scroll-thumb";
const SCROLLING_ATTR = "data-bcscrolling";

/** Marks a lane's list on web, where its scrollbar is restyled below. */
export const laneScrollProps = { dataSet: { bclane: "" } } as unknown as ViewProps;

/** The host's scrollbar colours, read from the board's theme. */
function thumbColors(theme: PluginTheme): { thumb: string; pressed: string } {
  return hostScrollbarColors(theme.colors.foregroundMuted, theme.colors.surface0);
}

/**
 * The host styles every web scrollbar thin and faint, and an overlay one sits
 * inside the lane's 8pt padding, so the thumb touches the cards. Linear's lane
 * keeps a gutter of its own: a 6pt rounded thumb at the panel's right edge,
 * about 3.5pt off the cards. It takes the host's colours, so a lane's thumb
 * reads like every other scrollbar on the board.
 *
 * Resetting the standard properties to `auto` on the lane lets Chromium use
 * the `::-webkit-scrollbar` rules again, and a styled scrollbar is a classic
 * one: it takes its width out of the list instead of covering the padding.
 * `scrollbar-gutter: stable` keeps that width while a lane fits, so cards do
 * not shift sideways when one starts to overflow.
 *
 * The thumb shows only while the lane scrolls, as an overlay one does: it
 * fades in on scroll and out a moment after, and reveals itself under the
 * pointer so it can still be grabbed. Scrollbar pseudo-elements take no
 * transitions, so the fade animates a registered colour property on the lane
 * that the thumb reads.
 */
function rules(theme: PluginTheme): string {
  const { thumb, pressed } = thumbColors(theme);
  return `
@property ${THUMB_VAR} {
  syntax: "<color>";
  inherits: true;
  initial-value: transparent;
}
[data-bclane] {
  /* A renamed card can move to the top; keep the reader's scroll offset. */
  overflow-anchor: none;
  scrollbar-width: auto;
  scrollbar-color: auto;
  scrollbar-gutter: stable;
  ${THUMB_VAR}: transparent;
  transition: ${THUMB_VAR} 400ms ease-out;
}
[data-bclane][${SCROLLING_ATTR}] {
  ${THUMB_VAR}: ${thumb};
  transition-duration: 100ms;
}
[data-bclane]::-webkit-scrollbar {
  width: ${LANE_SCROLLBAR_WIDTH}px;
  background: transparent;
}
[data-bclane]::-webkit-scrollbar-track {
  background: transparent;
}
[data-bclane]::-webkit-scrollbar-thumb {
  border-radius: ${LANE_SCROLLBAR_WIDTH / 2}px;
  background: var(${THUMB_VAR});
}
[data-bclane]::-webkit-scrollbar-thumb:hover,
[data-bclane]::-webkit-scrollbar-thumb:active {
  background: ${pressed};
}
${detailRules("inset", theme)}
${detailRules("column", theme)}
${detailRules("visible", theme)}
${chatPreviewRules()}
`;
}

/**
 * The host's conversation scroller pads its column by 16px + 8px on each side
 * for a full workspace tab. Inside the sidebar's details card that leaves a
 * 24px margin inside a 352px card. Align the left edge at 12px and keep
 * 8px clear of the host's 8px overlay scrollbar on the right.
 *
 * When a wide sidebar crosses the host's chat-outline threshold (>= 918px),
 * Paseo shows `ChatOutlineRail` on the left (`left: 8px`, `width: 36px`) and
 * sets `data-chat-rail-active="true"`. Keep the outline rail visible and use
 * symmetric 44px horizontal gutters for both the timeline and the composer
 * lane so the outline rail never overlaps the transcript and the composer
 * stays horizontally centred.
 */
function chatPreviewRules(): string {
  const scroll = '[data-bcdetailchat] [data-testid="agent-chat-scroll"]';
  return `
${scroll} > div {
  padding-left: 4px !important;
  padding-right: 8px !important;
}
[data-bcdetailchat] [data-chat-rail-active="true"] {
  --paseo-chat-rail-left: 44px !important;
  --paseo-chat-rail-right: 44px !important;
}
[data-bcdetailchat] [data-chat-rail-active="true"] [data-testid="agent-chat-scroll"] > div {
  padding-left: 44px !important;
  padding-right: 44px !important;
}`;
}

/**
 * The details' scrollbars (`cards/detail-scrollbar.ts`): a classic one in a
 * stable gutter, so it never lies over the text and the text does not shift
 * when the details start to overflow. Like a lane's, the thumb takes the
 * host's colours and shows only while the details scroll, fading after they stop.
 *
 * The thumb draws narrower than its gutter through transparent borders. A
 * border shrinks the inner radius by its width, so each side's outer radius
 * adds its border back: the visible thumb stays a round-ended pill even when
 * it sits off centre. The track keeps clear of the card's rounded corner.
 */
function detailRules(kind: DetailScrollbarKind, theme: PluginTheme): string {
  const { gutter, left, right } = DETAIL_SCROLLBAR[kind];
  const selector = `[data-bcdetails="${kind}"]`;
  const { thumb, pressed } = thumbColors(theme);
  const round = (gutter - left - right) / 2;
  const alwaysVisible = kind === "visible";
  return `
${selector} {
  scrollbar-width: auto;
  scrollbar-color: auto;
  scrollbar-gutter: ${alwaysVisible ? "auto" : "stable"};
  ${THUMB_VAR}: ${alwaysVisible ? thumb : "transparent"};
  transition: ${THUMB_VAR} 400ms ease-out;
}
${selector}[${SCROLLING_ATTR}] {
  ${THUMB_VAR}: ${thumb};
  transition-duration: 100ms;
}
${selector}::-webkit-scrollbar {
  width: ${gutter}px;
  background: transparent;
}
${selector}::-webkit-scrollbar-track {
  background: transparent;
  margin: 2px 0 ${kind === "inset" ? 8 : kind === "visible" ? 4 : 2}px;
}
${selector}::-webkit-scrollbar-thumb {
  border: solid transparent;
  border-width: 0 ${right}px 0 ${left}px;
  border-radius: ${left + round}px ${right + round}px ${right + round}px ${left + round}px / ${round}px;
  background: var(${THUMB_VAR});
  background-clip: padding-box;
}
${alwaysVisible ? `${selector}::-webkit-scrollbar-thumb:hover,\n${selector}::-webkit-scrollbar-thumb:active` : `${selector}[${SCROLLING_ATTR}]::-webkit-scrollbar-thumb:hover,\n${selector}[${SCROLLING_ATTR}]::-webkit-scrollbar-thumb:active`} {
  background: ${pressed};
  background-clip: padding-box;
}`;
}

let mounted = 0;

const idleTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** Scroll does not bubble, so one capturing listener on the document sees every lane and details scroller. */
function markScrolling(event: Event): void {
  const scroller = event.target;
  if (!(scroller instanceof Element) || !(scroller.hasAttribute("data-bclane") || scroller.hasAttribute("data-bcdetails"))) return;
  scroller.setAttribute(SCROLLING_ATTR, "");
  clearTimeout(idleTimers.get(scroller));
  idleTimers.set(
    scroller,
    setTimeout(() => scroller.removeAttribute(SCROLLING_ATTR), SCROLL_IDLE_MS),
  );
}

/** A real DOM: off web, and in a test's bare `document`, there is nothing to style. */
const hasDom = () => typeof document !== "undefined" && typeof document.getElementById === "function";

/** Installs the lane and details scrollbar rules for the current theme while a desktop board is up. Off web a no-op. */
export function useLaneScrollbar(theme: PluginTheme): void {
  const css = hasDom() ? rules(theme) : "";

  useEffect(() => {
    if (!css) return;
    let style = document.getElementById(STYLE_ELEMENT_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ELEMENT_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }, [css]);

  useEffect(() => {
    if (!hasDom()) return;
    mounted += 1;
    if (mounted === 1) document.addEventListener("scroll", markScrolling, true);
    return () => {
      mounted -= 1;
      if (mounted > 0) return;
      document.removeEventListener("scroll", markScrolling, true);
      document.getElementById(STYLE_ELEMENT_ID)?.remove();
    };
  }, []);
}
