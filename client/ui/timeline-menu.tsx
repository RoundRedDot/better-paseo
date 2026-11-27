import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginIcon } from "@getpaseo/plugin/client";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { useReducedMotion } from "./use-reduced-motion";
import { useHover } from "./use-hover";
import { useInputCapabilities } from "./use-input-capabilities";
import { useEnhancerPreferences } from "../preferences";
import { DROPDOWN_REVEAL } from "./tokens/motion";

/** A group divider: a hairline with 4 above and below, as Paseo's menus. */
const SEPARATOR = 9;

export interface TimelineMenuAnchor { x: number; y: number; width: number; height: number }
export interface TimelineMenuItem {
  id: string;
  /** Drawn as given: the caller translates it. */
  label: string;
  /** A Lucide name, "BottomSheet" for the bottom panel's mark, or a plugin icon. */
  icon: string | PluginIcon;
  disabled?: boolean;
  run(): void;
}

/**
 * The timeline's menu: a timeline row's (`details/row-menu.tsx`) and a reply
 * block's right-click menu. A top-layer menu on web; a separate native
 * window above the scrolling list. It opens under `anchor`; groups are
 * split by a hairline.
 */
export function TimelineMenu(props: {
  anchor: TimelineMenuAnchor;
  groups: readonly (readonly TimelineMenuItem[])[];
  /** A muted line above the rows. */
  header?: string;
  tokens: ExtendedThemeTokens;
  onClose(): void;
}) {
  const { anchor, tokens, onClose } = props;
  const { language } = useEnhancerPreferences();
  const label = (text: string) => toolbarLabel(text, language);
  const groups = props.groups.filter((group) => group.length > 0);
  const header = props.header;
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(Platform.OS === "web" ? reduced ? 1 : DROPDOWN_REVEAL.opacity : 0)).current;
  const layer = useRef<View>(null);
  const window = useWindowDimensions();
  // As wide as its longest label, between Paseo's menu minimum and a cap.
  // Placed with the cap until the panel has measured itself, so a menu by
  // the window's right edge never opens past it.
  const maxWidth = Math.min(280, Math.max(0, window.width - 16));
  const minWidth = Math.min(180, maxWidth);
  const [measured, setMeasured] = useState<number | null>(null);
  const width = measured ?? maxWidth;
  // Text in the reader's block size, like the row it opened from; rows are
  // Paseo's menu pitch (line + 10) under a pointer and 44 under a finger.
  const block = tokens.typography.block;
  const capabilities = useInputCapabilities();
  const touch = capabilities.touch;
  const rowHeight = touch ? 44 : block.label.lineHeight + 10;
  const rows = groups.reduce((count, group) => count + group.length, 0);
  const height = Math.min(window.height - 16,
    rows * rowHeight + (groups.length - 1) * SEPARATOR + 12 + (header ? rowHeight : 0));
  const left = Math.max(8, Math.min(anchor.x, window.width - width - 8));
  const top = Math.max(8, Math.min(anchor.y + anchor.height, window.height - height - 8));
  useEffect(() => {
    if (Platform.OS === "web" && reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: Platform.OS === "web" ? DROPDOWN_REVEAL.ms : reduced ? 120 : 160,
      easing: Platform.OS === "web" ? DROPDOWN_REVEAL.ease : undefined,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reduced]);
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const node = layer.current as unknown as HTMLElement | null;
    if (!node) return;
    node.setAttribute("popover", "manual");
    node.showPopover();
    // A press in the menu keeps the reader's text selection, which a row may act on.
    const hold = (event: MouseEvent) => event.preventDefault();
    node.addEventListener("mousedown", hold);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation(); onClose();
    };
    node.ownerDocument.addEventListener("keydown", key, true);
    return () => {
      node.ownerDocument.removeEventListener("keydown", key, true);
      node.removeEventListener("mousedown", hold);
      node.hidePopover();
    };
  }, [onClose]);
  const content = (
    <View ref={layer} testID="details-row-menu-layer" style={[
      StyleSheet.absoluteFill,
      Platform.OS === "web" && { position: "fixed", margin: 0, padding: 0, borderWidth: 0, width: "100%", height: "100%", backgroundColor: "transparent" } as never,
    ]}>
      <Pressable accessibilityLabel={label("Close menu")} onPress={onClose} style={StyleSheet.absoluteFill} />
      <Animated.View testID="details-row-menu" role="menu" onLayout={(event) => setMeasured(event.nativeEvent.layout.width)} style={{
        position: "absolute", left, top, minWidth, maxWidth, maxHeight: height, borderRadius: 12,
        backgroundColor: tokens.v2.surface0, borderColor: tokens.v2.border, borderWidth: StyleSheet.hairlineWidth,
        boxShadow: tokens.isDark ? "0px 8px 32px rgba(0,0,0,0.5)" : "0px 8px 32px rgba(0,0,0,0.12)",
        opacity: progress,
        transformOrigin: [Math.max(0, anchor.x - left), anchor.y + anchor.height / 2 - top, 0],
        transform: reduced ? undefined : Platform.OS === "web"
          ? [{ translateY: progress.interpolate({ inputRange: [DROPDOWN_REVEAL.opacity, 1], outputRange: [-DROPDOWN_REVEAL.shift, 0] }) },
            { scale: progress.interpolate({ inputRange: [DROPDOWN_REVEAL.opacity, 1], outputRange: [DROPDOWN_REVEAL.scale, 1] }) }]
          : [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
      }}>
        {/* Scrolls only when the menu is taller than the room; no track drawn beside it (Android drew one always). */}
        <ScrollView contentContainerStyle={{ paddingVertical: 6 }} showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false}>
          {header ? (
            <Text numberOfLines={1} style={{ paddingHorizontal: 14, height: rowHeight, lineHeight: rowHeight, color: tokens.foregroundMuted,
              fontFamily: tokens.fontUi, fontSize: block.caption.size }}>{header}</Text>
          ) : null}
          {groups.map((group, index) => (
            <React.Fragment key={group[0]!.id}>
              {index > 0 ? <View style={{ height: StyleSheet.hairlineWidth, marginVertical: (SEPARATOR - 1) / 2, backgroundColor: tokens.v2.border }} /> : null}
              {group.map((item) => (
                <TimelineMenuRow key={item.id} label={item.label} icon={item.icon} disabled={item.disabled} height={rowHeight} iconSize={touch ? 16 : 14}
                  tokens={tokens} onPress={() => { onClose(); item.run(); }} />
              ))}
            </React.Fragment>
          ))}
        </ScrollView>
      </Animated.View>
    </View>
  );
  return Platform.OS === "web" ? content : (
    <Modal visible transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>{content}</Modal>
  );
}


function TimelineMenuRow(props: { label: string; icon: string | PluginIcon; disabled?: boolean; height: number; iconSize: number; tokens: ExtendedThemeTokens; onPress(): void }) {
  const { tokens } = props;
  const ref = useRef<View>(null);
  const { hovered, hoverProps } = useHover(ref);
  const block = tokens.typography.block;
  return (
    <Pressable ref={ref} accessibilityRole="menuitem" accessibilityLabel={props.label} accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled} onPress={props.onPress} {...hoverProps}
      style={({ pressed }) => ({ height: props.height, marginHorizontal: 6, paddingHorizontal: 8, borderRadius: props.height / 2,
        flexDirection: "row", alignItems: "center", gap: 8,
        backgroundColor: !props.disabled && (pressed || hovered) ? tokens.v2.surface2 : "transparent" })}>
      <View style={{ flexShrink: 0 }}>{props.icon === "BottomSheet" ? (
        <View testID="bottom-sheet-icon" style={{ width: props.iconSize, height: props.iconSize, alignItems: "center" }}>
          <Icon name="Square" size={props.iconSize} color={tokens.foregroundMuted} />
          <View testID="bottom-sheet-icon-handle" style={{ position: "absolute", top: props.iconSize * 7 / 24, width: props.iconSize * 7 / 24,
            height: props.iconSize * 2 / 24, borderRadius: props.iconSize / 24, backgroundColor: tokens.foregroundMuted }} />
        </View>
      ) : typeof props.icon === "string" ? <Icon name={props.icon} size={props.iconSize} color={tokens.foregroundMuted} />
        : <Icon icon={props.icon} size={props.iconSize} color={tokens.foregroundMuted} />}</View>
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: tokens.fontUi, fontSize: block.label.size,
        lineHeight: block.label.lineHeight, color: props.disabled ? tokens.foregroundSubtle : tokens.foreground }}>{props.label}</Text>
    </Pressable>
  );
}
