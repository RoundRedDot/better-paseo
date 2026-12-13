/**
 * The floating bottom panel has four rounded corners and the drawer's
 * handle. It is centred in its pane and sits above the bottom safe area.
 * On iOS and Android a tap
 * outside closes it (nothing under the Modal reaches the timeline); on web
 * the timeline behind stays live.
 */
import React from "react";
import { Platform } from "react-native";
import { floatingWidth } from "../layout-model";
import { TABLET_SHEET } from "../../ui/tokens/sheet";
import { OutsideCatcher } from "./scrim";
import { BottomPanel, availableHeight, floatingBottom } from "./bottom-panel";
import type { FormPanelProps } from "./bottom-drawer";

export function FloatingPanel(props: FormPanelProps) {
  const { onOutside, ...panel } = props;
  const { stage, insets } = props;
  const width = floatingWidth(stage.width, stage.gutter);
  const bottom = floatingBottom(insets);
  // The preview scrolls below the model line, native timelines below the workspace tabs.
  const topGap = Platform.OS === "web" ? 12 : TABLET_SHEET.topGap;
  const maxHeight = stage.viewportTop === undefined ? undefined
    : Math.max(0, Math.floor(stage.height - bottom - Math.max(insets.top, stage.viewportTop) - topGap));
  return (
    <BottomPanel
      {...panel}
      form="floating"
      testID="details-floating"
      frame={{ left: Math.round((stage.width - width) / 2), width, bottom }}
      corners="all"
      bottomPad={0}
      available={availableHeight("floating", stage.height, insets)}
      maxHeight={maxHeight}
      behind={Platform.OS === "web" ? undefined : () => <OutsideCatcher onPress={onOutside} />}
    />
  );
}
