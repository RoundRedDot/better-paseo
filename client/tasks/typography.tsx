import React, { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Dimensions, Platform, StyleSheet, Text, type TextProps, type TextStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { useHostAppearance } from "../ui/tokens/host-appearance-shim";
import { hostFontSizes, readHostTypography } from "../ui/tokens/typography";

/** The face for branches, paths and commands. */
export const TASK_MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, SFMono-Regular, Menlo, monospace" });

export { HOST_FONT, HOST_LINE } from "./type-ramp";
import { HOST_FONT, HOST_LINE } from "./type-ramp";

/**
 * Lane names and desktop card titles: the host's list-row step on desktop and
 * the web, a step down on a tablet, whose host ramp already starts at 15 and
 * whose narrower lanes read denser.
 */
export function laneTitle(): { size: number; line: number } {
  return Platform.OS === "web" ? { size: HOST_FONT.base, line: HOST_LINE.base } : { size: HOST_FONT.sm, line: HOST_LINE.smRead };
}

/**
 * The host's interface size when the user never set one
 * (`defaultUiBaseFontSize` in its `use-settings/storage.ts`): 15 on iOS and
 * Android, 14 on the web, so the native ramp starts a step up.
 */
const HOST_DEFAULT_UI = Platform.OS === "web" ? 14 : 15;

const TasksFontScale = createContext({ scale: 1, adjustment: 1 });

/** One appearance subscription for the whole board, including memoized cards. */
export function TasksTypography({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  const ui = hostFontSizes(theme)?.base ?? readHostTypography(theme)?.fontSize?.ui;
  const appearance = useHostAppearance(ui === undefined, theme);
  const scale = (ui ?? appearance?.uiBaseFontSize ?? HOST_DEFAULT_UI) / HOST_FONT.base;
  const value = useMemo(() => ({ scale, adjustment: 1 }), [scale]);
  return <TasksFontScale.Provider value={value}>{children}</TasksFontScale.Provider>;
}

export function useTasksFontScale(): number {
  return useContext(TasksFontScale).scale;
}

/** A local text adjustment, retaining the host's UI size and minimum touch targets. */
export function TasksTypographyScale({ factor, children }: { factor: number; children: ReactNode }) {
  const parent = useContext(TasksFontScale);
  const value = useMemo(() => ({ scale: parent.scale * factor, adjustment: parent.adjustment * factor }), [parent, factor]);
  return <TasksFontScale.Provider value={value}>{children}</TasksFontScale.Provider>;
}

/** For prose rendered outside TaskText, whose authored size already follows its own ramp. */
export function useTasksFontAdjustment(): number {
  return useContext(TasksFontScale).adjustment;
}

/** Match Paseo's rounded UI ramp; nested spans keep inheriting their parent. */
export function TaskText({ style, ...props }: TextProps & { ref?: Ref<Text> }) {
  const scale = useTasksFontScale();
  const authored = StyleSheet.flatten(style);
  const scaled: TextStyle = {};
  if (typeof authored?.fontSize === "number") scaled.fontSize = Math.round(authored.fontSize * scale);
  if (typeof authored?.lineHeight === "number") scaled.lineHeight = Math.round(authored.lineHeight * scale);
  return <Text {...props} style={scale === 1 ? style : [style, scaled]} />;
}

/** Keep the authored target size, growing only when larger text needs room. */
export function taskControlHeight(height: number, scale: number): number {
  return Math.round(height * Math.max(1, scale));
}

// One shared Dimensions subscription for every card and button on the board,
// avoiding per-card `useWindowDimensions` listener churn during scrolling.
const fontScaleListeners = new Set<() => void>();
let fontScaleSubscription: { remove(): void } | null = null;

function subscribeFontScale(listener: () => void): () => void {
  fontScaleListeners.add(listener);
  if (fontScaleListeners.size === 1 && typeof Dimensions?.addEventListener === "function") {
    fontScaleSubscription = Dimensions.addEventListener("change", () => {
      for (const notify of fontScaleListeners) notify();
    });
  }
  return () => {
    fontScaleListeners.delete(listener);
    if (fontScaleListeners.size === 0 && fontScaleSubscription) {
      fontScaleSubscription.remove();
      fontScaleSubscription = null;
    }
  };
}

function readSystemFontScale(): number {
  return Dimensions.get("window")?.fontScale ?? 1;
}

export function useSystemFontScale(): number {
  return useSyncExternalStore(subscribeFontScale, readSystemFontScale, readSystemFontScale);
}
