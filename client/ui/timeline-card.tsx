import React, { type ReactNode } from "react";
import { Text, View, type ViewStyle } from "react-native";
import { radiusV2, space, type ExtendedThemeTokens } from "../components/theme-tokens";
import { unselectable } from "../components/selection";
import { TYPE } from "./tokens/typography";
import { TimelineToolbarContext, TooltipAlignContext, TooltipSideContext } from "./toolbar-button";

export function timelineCardSurface(tokens: ExtendedThemeTokens): ViewStyle {
  return { borderRadius: radiusV2.block, backgroundColor: tokens.v2.surfaceCode };
}

export function TimelineCardToolbar({ title, tokens, height, testID, children }: {
  title: string;
  tokens: ExtendedThemeTokens;
  height: number;
  testID?: string;
  children?: ReactNode;
}) {
  return <View testID={testID} style={{ height, flexDirection: "row", alignItems: "center",
    gap: space.sm, paddingLeft: space.md, paddingRight: space.xs }}>
    <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: TYPE.caption.size, lineHeight: TYPE.caption.lineHeight,
      fontFamily: tokens.fontUi, color: tokens.foregroundMuted, ...unselectable }}>{title}</Text>
    <TooltipSideContext.Provider value="auto">
      <TooltipAlignContext.Provider value="end">
        <TimelineToolbarContext.Provider value>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>{children}</View>
        </TimelineToolbarContext.Provider>
      </TooltipAlignContext.Provider>
    </TooltipSideContext.Provider>
  </View>;
}
