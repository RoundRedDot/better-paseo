import React from "react";
import { View } from "react-native";
import { TaskText as Text } from "../typography";

export function AutoCollapseMark({ enabled, color, size }: { enabled: boolean; color: string; size: number }) {
  const unit = size / 16;
  const lane = { height: 13 * unit, width: 6 * unit, borderWidth: 1.2 * unit, borderRadius: 2 * unit, borderColor: color };
  return (
    <View testID="auto-collapse-mark" pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: unit }}>
      <View style={[lane, enabled && { width: 8 * unit }]} />
      {enabled ? (
        <View style={{ width: 5 * unit, height: 13 * unit, alignItems: "center", justifyContent: "space-between" }}>
          <Text allowFontScaling={false} style={{ color, fontSize: 7 * unit, lineHeight: 7 * unit, width: 7 * unit, textAlign: "center" }}>✦</Text>
          <View style={{ backgroundColor: color, height: 5 * unit, width: 1.2 * unit, borderRadius: unit }} />
        </View>
      ) : <View style={lane} />}
    </View>
  );
}
