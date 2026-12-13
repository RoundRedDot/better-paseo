import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { BlockEntry } from "../details/contracts";
import { HoverPreviewContext, PreviewChromeContext } from "../ui/hover-preview";
import { FLOAT, floatShadow } from "../ui/tokens/float";
import type { ExtendedThemeTokens } from "./theme-tokens";

interface Panel {
  anchor: View;
  entry: BlockEntry;
  tokens: ExtendedThemeTokens;
}

export const PreviewSteps = createContext<{
  active: string | null;
  select(key: string | null): void;
  show: React.Dispatch<React.SetStateAction<Panel | null>>;
} | null>(null);

export function usePreviewSteps(key: string, entry: BlockEntry, tokens: ExtendedThemeTokens) {
  const preview = useContext(PreviewSteps);
  const anchor = useRef<View>(null);
  const expanded = preview?.active === key;
  // The running card may move between timeline rows before settling.
  useLayoutEffect(() => {
    const node = anchor.current;
    if (!preview || !expanded || !node) return;
    preview.show({ anchor: node, entry, tokens });
    return () => preview.show((current) => current?.anchor === node ? null : current);
  }, [preview, expanded, entry, tokens]);
  return preview && { anchor, expanded, toggle: () => preview.select(expanded ? null : key) };
}

export function stepsFrame(width: number, height: number, x: number, y: number, w: number, h: number) {
  const above = y - 6;
  const below = height - y - h - 6;
  const desired = Math.min(420, height * 0.65);
  const up = below < desired && above > below;
  const left = Math.max(0, x);
  if (y + h <= 0 || y >= height || x + w <= 0 || x >= width || Math.max(above, below) <= 0) return null;
  const size = Math.min(desired, up ? above : below);
  return { left, width: Math.min(width, x + w) - left, top: up ? above - size : y + h + 6, height: size };
}

export function WorkStepsPopover({ children }: { children: React.ReactNode }) {
  const [active, select] = useState<string | null>(null);
  const [panel, show] = useState<Panel | null>(null);
  const value = useMemo(() => ({ active, select, show }), [active]);
  const close = useCallback(() => select(null), []);
  return <PreviewSteps.Provider value={value}>
    {children}
    {active && panel ? <StepsLayer panel={panel} close={close} /> : null}
  </PreviewSteps.Provider>;
}

function StepsLayer({ panel: { anchor, entry, tokens }, close }: { panel: Panel; close(): void }) {
  const stage = useRef<View>(null);
  const [frame, setFrame] = useState<ReturnType<typeof stepsFrame>>(null);
  const measure = useCallback(() => {
    stage.current?.measureInWindow((sx, sy, width, height) => {
      anchor.measureInWindow((x, y, w, h) => {
        const next = stepsFrame(width, height, x - sx, y - sy, w, h);
        if (!next) return close();
        setFrame(next);
      });
    });
  }, [anchor, close]);
  useLayoutEffect(measure, [measure, entry]);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    // The board handles keydown and the compact chat modal handles keyup.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "keyup") close();
    };
    const outside = (event: PointerEvent) => {
      if ((anchor as unknown as HTMLElement).contains(event.target as Node)) return;
      if (!(stage.current as unknown as HTMLElement)?.contains(event.target as Node)) close();
    };
    const scroll = (event: Event) => {
      if (event.target instanceof Element && event.target.contains(anchor as unknown as HTMLElement)) close();
    };
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("keyup", escape, true);
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("keyup", escape, true);
      window.removeEventListener("pointerdown", outside, true);
    };
  }, [anchor, close]);
  return <View pointerEvents="box-none" ref={stage} collapsable={false} style={StyleSheet.absoluteFill} onLayout={measure} onAccessibilityEscape={close}>
    {Platform.OS !== "web" ? <Pressable testID="preview-work-dismiss" style={StyleSheet.absoluteFill} onPress={close} /> : null}
    {frame ? <View testID="preview-work-steps" style={{ position: "absolute", ...frame, overflow: "hidden",
      backgroundColor: tokens.v2.surface1, borderWidth: 1, borderColor: tokens.v2.border,
      borderRadius: FLOAT.radius, boxShadow: floatShadow(tokens) }}>
      <HoverPreviewContext.Provider value>
        <PreviewChromeContext.Provider value="details">{entry.render()}</PreviewChromeContext.Provider>
      </HoverPreviewContext.Provider>
    </View> : null}
  </View>;
}
