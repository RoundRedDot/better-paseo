import { useState } from "react";
import { radiusV2, withAlpha, type ExtendedThemeTokens } from "../components/theme-tokens";
import { keyboardFocusVisible } from "../web";

export const timelineActionSize = 24;
export const timelineActionRadius = radiusV2.block;

export function timelineActionFill(tokens: ExtendedThemeTokens, pressed: boolean): string {
  return withAlpha(tokens.foreground, pressed ? 0.14 : 0.09);
}

export function useTimelineActionVisibility(visible: boolean) {
  const [focused, setFocused] = useState(false);
  return {
    visible: visible || focused,
    focusProps: {
      onFocus: (event: { target: unknown }) => {
        // Pointer clicks can leave a button focused after the row loses hover.
        setFocused(keyboardFocusVisible(event.target));
      },
      onBlur: () => setFocused(false),
    },
  };
}
