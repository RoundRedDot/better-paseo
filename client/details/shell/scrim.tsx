/**
 * What lies behind the details panel. The phone drawer dims the timeline and
 * closes on a tap there; the floating and side panels on iOS and Android sit
 * on a clear catcher that closes them the same way, since nothing under a
 * Modal reaches the timeline anyway (host facts §1). On web those two have
 * neither: the timeline behind stays live.
 */
import React from "react";
import { Animated, Pressable, StyleSheet } from "react-native";
import type { ExtendedThemeTokens } from "../../components/theme-tokens";
import { toolbarLabel } from "../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../preferences";
import { SHEET_SCRIM } from "../../ui/tokens/sheet";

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

/** A clear full-screen press target under a panel with no scrim. Native only. */
export function OutsideCatcher({ onPress }: { onPress(): void }) {
  return (
    <Pressable
      testID="details-outside"
      accessible={false}
      onPress={onPress}
      style={StyleSheet.absoluteFill}
    />
  );
}
