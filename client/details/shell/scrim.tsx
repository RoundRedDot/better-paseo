/**
 * The phone drawer and floating panel dim their pane. Native side panels
 * keep their transparent outside target.
 */
import React from "react";
import { Animated, Pressable, StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "../../components/theme-tokens";
import { toolbarLabel } from "../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../preferences";
import { FLOATING_SCRIM, SHEET_SCRIM } from "../../ui/tokens/sheet";

/** Colours the design adds (table 5.6), from the theme. */
export function detailsPalette(tokens: ExtendedThemeTokens) {
  return {
    /** The host sheet's scrim, #000 at 45% on both themes. */
    scrim: SHEET_SCRIM,
    border: tokens.v2.border,
  };
}

export function Scrim({ tokens, opacity, onPress }: {
  tokens: ExtendedThemeTokens;
  opacity: Animated.Value;
  onPress(): void;
}) {
  const { language } = useEnhancerPreferences();
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
      <Pressable
        testID="details-scrim"
        accessibilityRole="button"
        accessibilityLabel={toolbarLabel("Close details", language)}
        onPress={onPress}
        style={[StyleSheet.absoluteFill, { backgroundColor: detailsPalette(tokens).scrim }]}
      />
    </Animated.View>
  );
}

/** Only floating panels supply an animated scrim. */
export function OutsideCatcher({ onPress, opacity, top = 0 }: { onPress(): void; opacity?: Animated.Value; top?: number }) {
  return (
    <Pressable
      testID="details-outside"
      accessible={false}
      onPress={onPress}
      style={[StyleSheet.absoluteFill, { top }]}
    >
      {opacity && <Animated.View testID="details-floating-scrim" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: FLOATING_SCRIM, opacity }]} />}
    </Pressable>
  );
}
