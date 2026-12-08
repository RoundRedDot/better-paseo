import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { space } from "../components/theme-tokens";
import { pinTooltipLayer } from "../web";
import { TOOLBAR_TOOLTIP_MS, TooltipBubble } from "./toolbar-button";
import { liftStackingRow, placeTooltipNear, type DomBox, type TooltipPlacement } from "./tooltip-placement";

export interface HoverTipContent {
  content: ReactNode;
  /** The bubble's height, near enough: the room it needs above the row. */
  room: number;
}

/**
 * A tooltip for a whole row rather than a toolbar button: once the pointer
 * has rested on the row for as long as a button takes to name itself, the
 * bubble opens at the row's start, above it unless the list's top edge
 * leaves less than its `room`. The caller decides when it may show
 * (`shown`); touch has no hover, so it never does there. `tip` is called
 * only while the bubble is up, so a row that redraws often pays for its
 * content only then.
 *
 * Drawn inside the row, absolutely placed. On web it then moves to the top
 * layer, so neither the next row nor a clipping parent paints over it.
 */
export function HoverTip({ shown, anchor, tokens, tip }: {
  shown: boolean;
  /** The row: its position picks the side; on web the bubble follows it while the list scrolls. */
  anchor: RefObject<unknown>;
  tokens: ExtendedThemeTokens;
  tip: () => HoverTipContent;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<TooltipPlacement>("below");
  const tipRef = useRef<View>(null);
  const latest = useRef(tip);
  latest.current = tip;
  useEffect(() => {
    if (!shown) {
      setOpen(false);
      return;
    }
    const timer = setTimeout(() => {
      setSide(placeTooltipNear(anchor.current, Platform.OS, latest.current().room + space.xs));
      setOpen(true);
    }, TOOLBAR_TOOLTIP_MS);
    return () => clearTimeout(timer);
  }, [shown, anchor]);
  useLayoutEffect(() => {
    if (!open || Platform.OS !== "web") return;
    return pinTooltipLayer(tipRef.current, anchor.current);
  }, [open, anchor]);
  // Without the top layer (an older browser), only the row's own stacking
  // context can lift a bubble below it over the rows after it.
  useEffect(() => {
    if (!open || side !== "below" || Platform.OS !== "web") return;
    return liftStackingRow(anchor.current as DomBox | null);
  }, [open, side, anchor]);
  if (!open) return null;
  return (
    <View ref={tipRef} collapsable={false} pointerEvents="none" aria-hidden testID="hover-tip"
      style={[styles.slot, side === "above" ? styles.above : styles.below]}>
      <TooltipBubble tokens={tokens}>{tip().content}</TooltipBubble>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { position: "absolute", left: 0, zIndex: 10, alignItems: "flex-start" },
  below: { top: "100%", marginTop: space.xs },
  above: { bottom: "100%", marginBottom: space.xs },
});
