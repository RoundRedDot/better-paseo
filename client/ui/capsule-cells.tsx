import React, { Children, type ReactNode } from "react";
import { View } from "react-native";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { FLOAT } from "./tokens/float";

/** The Shadow DOM bar and React Native rows use the same cell order. */
export function capsuleCells<T>(cells: readonly T[], divider: (index: number) => T): T[] {
  return cells.flatMap((cell, index) => index === 0 ? [cell] : [divider(index), cell]);
}

export function CapsuleCells({ tokens, children }: { tokens: ExtendedThemeTokens; children: ReactNode }) {
  return capsuleCells(Children.toArray(children), (index) => (
    <View key={`divider-${index}`} testID="translation-menu-separator" accessible={false} pointerEvents="none"
      style={{ alignSelf: "center", width: FLOAT.dividerWidth, height: FLOAT.dividerHeight, backgroundColor: tokens.v2.border }} />
  ));
}
