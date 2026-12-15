import React from "react";
import { StyleSheet, View } from "react-native";
import { DARK_FAVICON_PLATE } from "./theme-tokens";

// Paint outside the image without changing the space reserved by its row.
export function FaviconPlate({ size, round = false }: { size: number; round?: boolean }) {
  const diameter = size + 2;
  return <View testID="favicon-plate" style={[styles.plate, { width: diameter, height: diameter, borderRadius: round ? diameter / 2 : 4 }]} />;
}

const styles = StyleSheet.create({
  plate: { position: "absolute", left: -1, top: -1, backgroundColor: DARK_FAVICON_PLATE },
});
