import React from "react";
import { StyleSheet, View } from "react-native";
import { DARK_FAVICON_PLATE } from "./theme-tokens";

// Paint outside the image without changing the space reserved by its row.
export function FaviconPlate({ size }: { size: number }) {
  return <View testID="favicon-plate" style={[styles.plate, { width: size + 2, height: size + 2 }]} />;
}

const styles = StyleSheet.create({
  plate: { position: "absolute", left: -1, top: -1, borderRadius: 4, backgroundColor: DARK_FAVICON_PLATE },
});
