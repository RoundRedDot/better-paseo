import React from "react";
import { View, type ViewStyle } from "react-native";
import { sidebarShadow } from "./tokens/sidebar-shadow";

export const TABLET_SIDEBAR_FADE = 44;
/** The shadow's blur extends beyond its source, so it reaches full strength near the end of the fade. */
export const TABLET_SHADOW_INSET = 20;

/** The tablet sidebar's left edge, with a shadow and rule that fade at both ends. */
export function TabletSidebarEdge({ border, surface, isDark, shadow, testID }: {
  border: string; surface: string; isDark: boolean; shadow: boolean; testID: string;
}) {
  const top = { experimental_backgroundImage: `linear-gradient(to bottom, transparent 0%, ${border} 100%)` } as ViewStyle;
  const bottom = { experimental_backgroundImage: `linear-gradient(to bottom, ${border} 0%, transparent 100%)` } as ViewStyle;
  return <>
    {shadow ? <View testID={`${testID}-shadow`} pointerEvents="none"
      style={{ position: "absolute", left: -31, top: 0, bottom: 0, width: 32, overflow: "hidden" }}>
      <View style={{ position: "absolute", left: 31, top: TABLET_SHADOW_INSET, bottom: TABLET_SHADOW_INSET, width: 32,
        backgroundColor: surface, boxShadow: sidebarShadow(isDark) }} />
    </View> : null}
    <View testID={`${testID}-rule`} pointerEvents="none"
      style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 1 }}>
      <View testID={`${testID}-rule-top`} style={[{ position: "absolute", top: 0, left: 0, right: 0, height: TABLET_SIDEBAR_FADE }, top]} />
      <View style={{ position: "absolute", top: TABLET_SIDEBAR_FADE, bottom: TABLET_SIDEBAR_FADE, left: 0, right: 0, backgroundColor: border }} />
      <View testID={`${testID}-rule-bottom`} style={[{ position: "absolute", bottom: 0, left: 0, right: 0, height: TABLET_SIDEBAR_FADE }, bottom]} />
    </View>
  </>;
}
