import React from "react";
import { StyleSheet, View } from "react-native";
import { DARK_FAVICON_PLATE } from "./theme-tokens";

// Paint outside the image without changing the space reserved by its row.
export function FaviconPlate({ size, inset = 0 }: { size: number; inset?: number }) {
  const diameter = size + 2;
  return <View testID="favicon-plate" style={[styles.plate, { left: inset - 1, width: diameter, height: diameter, borderRadius: diameter / 2 }]} />;
}

const styles = StyleSheet.create({
  plate: { position: "absolute", top: -1, backgroundColor: DARK_FAVICON_PLATE },
});
