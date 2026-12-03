import React, { Children, type ReactNode } from "react";
import { Animated, View } from "react-native";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { FLOAT } from "./tokens/float";

/** The Shadow DOM bar and React Native rows use the same cell order. */
export function capsuleCells<T>(cells: readonly T[], divider: (index: number) => T): T[] {
  return cells.flatMap((cell, index) => index === 0 ? [cell] : [divider(index), cell]);
}

export function CapsuleCells({ tokens, dividerStyle, children }: { tokens: ExtendedThemeTokens; dividerStyle?: React.ComponentProps<typeof Animated.View>["style"]; children: ReactNode }) {
  const props = { testID: "translation-menu-separator", accessible: false, pointerEvents: "none" as const };
  const style = { alignSelf: "center" as const, width: FLOAT.dividerWidth, height: FLOAT.dividerHeight, backgroundColor: tokens.v2.border };
  return capsuleCells(Children.toArray(children), (index) => dividerStyle
    ? <Animated.View key={`divider-${index}`} {...props} style={[style, dividerStyle]} />
    : <View key={`divider-${index}`} {...props} style={style} />);
}
