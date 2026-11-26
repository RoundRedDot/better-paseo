import React from "react";
import { View, type ViewStyle } from "react-native";
import { sidebarShadow } from "./tokens/sidebar-shadow";

/** The tablet sidebar's left edge, with a shadow and rule that fade at both ends. */
export function TabletSidebarEdge({ border, surface, isDark, shadow, testID }: {
  border: string; surface: string; isDark: boolean; shadow: boolean; testID: string;
}) {
  const line = { experimental_backgroundImage: `linear-gradient(to bottom, transparent 0%, ${border} 4%, ${border} 96%, transparent 100%)` } as ViewStyle;
  return <>
    {shadow ? <View testID={`${testID}-shadow`} pointerEvents="none"
      style={{ position: "absolute", left: -31, top: 0, bottom: 0, width: 32, overflow: "hidden" }}>
      <View style={{ position: "absolute", left: 31, top: 12, bottom: 12, width: 32,
        backgroundColor: surface, boxShadow: sidebarShadow(isDark) }} />
    </View> : null}
    <View testID={`${testID}-rule`} pointerEvents="none"
      style={[{ position: "absolute", left: 0, top: 0, bottom: 0, width: 1 }, line]} />
  </>;
}
