/**
 * The floating bottom panel has four rounded corners and the drawer's
 * handle. It is centred in its pane and sits above the bottom safe area.
 * The scrim stays within the pane and consumes the dismissing press.
 * Inside the details sidebar it is a popup over the chat: it sits on the
 * sidebar's bottom edge and dims the whole sidebar surface, edge to edge.
 */
import React from "react";
import { Platform } from "react-native";
import { floatingWidth } from "../layout-model";
import { TABLET_SHEET } from "../../ui/tokens/sheet";
import { OutsideCatcher } from "./scrim";
import { BottomPanel, floatingBottom } from "./bottom-panel";
import type { FormPanelProps } from "./bottom-drawer";

export function FloatingPanel(props: FormPanelProps) {
  const { onOutside, ...panel } = props;
  const { stage, insets, inSidebar } = props;
  const width = floatingWidth(stage.width, stage.gutter, inSidebar ? Number.POSITIVE_INFINITY : undefined);
  const offset = Platform.OS === "web" ? 0 : stage.scrimFrame?.left ?? 0;
  const baseBottom = inSidebar ? 0 : floatingBottom(insets);
  const bottom = inSidebar || stage.viewportBottom === undefined ? baseBottom
    : Math.max(baseBottom, Math.ceil(stage.height - stage.viewportBottom) + baseBottom);
  // The preview scrolls below the model line, native timelines below the workspace tabs.
  const topGap = Platform.OS === "web" ? 12 : TABLET_SHEET.topGap;
  const maxHeight = stage.viewportTop === undefined ? undefined
    : Math.max(0, Math.floor(stage.height - bottom - Math.max(insets.top, stage.viewportTop) - topGap));
  const available = Math.max(0, stage.height - insets.top - bottom);
  return (
    <BottomPanel
      {...panel}
      form="floating"
      testID="details-floating"
      frame={{ left: Math.round((stage.width - width) / 2) - offset, width, bottom }}
      corners="all"
      bottomPad={0}
      available={available}
      maxHeight={maxHeight}
      behind={(opacity) => <OutsideCatcher opacity={opacity} top={stage.scrimTop} frame={inSidebar ? stage.scrimFrame : undefined} onPress={onOutside} />}
    />
  );
}
