import React, { type ReactNode } from "react";
import { Text, View, type ViewStyle } from "react-native";
import type { CardPosition } from "../timeline-order";
import { radiusV2, space, type ExtendedThemeTokens } from "../components/theme-tokens";
import { unselectable } from "../components/selection";
import { TYPE } from "./tokens/typography";
import { TimelineToolbarContext, TooltipAlignContext, TooltipSideContext } from "./toolbar-button";

export function timelineCardSurface(tokens: ExtendedThemeTokens, position: CardPosition = "single"): ViewStyle {
  const backgroundColor = tokens.v2.surfaceCode;
  if (position === "single") return { borderRadius: radiusV2.block, backgroundColor };
  const top = position === "first" ? radiusV2.block : 0;
  const bottom = position === "last" ? radiusV2.block : 0;
  return { backgroundColor, borderTopLeftRadius: top, borderTopRightRadius: top,
    borderBottomLeftRadius: bottom, borderBottomRightRadius: bottom };
}

export function TimelineCardToolbar({ title, leading, badge, tokens, height, testID, children }: {
  title: string;
  leading?: ReactNode;
  badge?: ReactNode;
  tokens: ExtendedThemeTokens;
  height: number;
  testID?: string;
  children?: ReactNode;
}) {
  return <View testID={testID} style={{ height, flexDirection: "row", alignItems: "center",
    gap: space.sm, paddingLeft: space.md, paddingRight: space.xs }}>
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
      {leading}
      <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, fontSize: TYPE.caption.size, lineHeight: TYPE.caption.lineHeight,
        fontFamily: tokens.fontUi, color: tokens.foregroundMuted, ...unselectable }}>{title}</Text>
      {badge}
    </View>
    <TooltipSideContext.Provider value="auto">
      <TooltipAlignContext.Provider value="end">
        <TimelineToolbarContext.Provider value>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>{children}</View>
        </TimelineToolbarContext.Provider>
      </TooltipAlignContext.Provider>
    </TooltipSideContext.Provider>
  </View>;
}
