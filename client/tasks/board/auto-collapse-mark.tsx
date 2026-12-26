import React from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { TaskText as Text } from "../typography";

export function AutoCollapseMark({ enabled, theme, size }: { enabled: boolean; theme: PluginTheme; size: number }) {
  const unit = size / 16;
  const color = enabled ? theme.colors.accent : theme.colors.foreground;
  const lane = { height: 13 * unit, width: 6 * unit, borderWidth: 1.3 * unit, borderRadius: 1.8 * unit, borderColor: color };
  return (
    <View testID="auto-collapse-mark" pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: unit }}>
      <View style={[lane, enabled && { width: 9 * unit }]} />
      {enabled ? (
        <View style={{ width: 4 * unit, alignItems: "center" }}>
          <Text allowFontScaling={false} style={{ color, fontSize: 9 * unit, lineHeight: 9 * unit, width: 10 * unit, textAlign: "center" }}>✦</Text>
          <View style={{ backgroundColor: color, height: 6 * unit, width: 1.5 * unit, borderRadius: unit }} />
        </View>
      ) : <View style={lane} />}
    </View>
  );
}
