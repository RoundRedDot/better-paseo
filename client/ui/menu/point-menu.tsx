import React, { useLayoutEffect, useRef } from "react";
import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { CascadeMenu, type MenuSection } from "./cascade-menu";
import { layoutMenu, MENU, MENU_EDGE } from "./menu-model";
import { MenuPopover } from "./menu-popover";
import { useTasksFontScale } from "../../tasks/typography";
import { openPointLayer } from "../../web";

/**
 * The plugin's one menu at a window point: a task card's right click or long
 * press, a timeline row's, a reply block's. On web it opens at the pointer in
 * the top layer, towards the side with room; on iOS and Android it is a
 * popover over a transparent native overlay, with submenus inlined and
 * finger-sized rows. The menu itself is `CascadeMenu`.
 */
export function PointMenu(props: {
  point: { x: number; y: number };
  sections: MenuSection[];
  theme: PluginTheme;
  /** The panel's widest, before the text scale; it fits its content on web. */
  width: number;
  submenuWidth?: number;
  /** The native backdrop's accessible name. */
  closeLabel: string;
  testID: string;
  /** A menu key to apply as the menu opens: a row's key opens its submenu (web). */
  initialKey?: string;
  onClose(): void;
}) {
  const { point, sections } = props;
  const scale = useTasksFontScale();
  const window = useWindowDimensions();
  const anchorRef = useRef<View>(null);
  useLayoutEffect(() => Platform.OS === "web" ? openPointLayer(anchorRef.current, point, props.onClose) : undefined, [point.x, point.y, props.onClose]);
  // A press on a row keeps the reader's text selection, which the row may act on.
  useLayoutEffect(() => {
    const node = anchorRef.current as unknown as HTMLElement | null;
    if (Platform.OS !== "web" || typeof node?.addEventListener !== "function") return;
    const hold = (event: MouseEvent) => {
      if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.preventDefault();
    };
    node.addEventListener("mousedown", hold);
    return () => node.removeEventListener("mousedown", hold);
  }, []);
  if (Platform.OS !== "web") {
    return <MenuPopover point={point} sections={sections} theme={props.theme} closeLabel={props.closeLabel} testID={props.testID} onClose={props.onClose} />;
  }
  const naturalHeight = layoutMenu(sections, scale).height + 2 * StyleSheet.hairlineWidth;
  const maxHeight = Math.min(MENU.maxHeight, Math.max(0, window.height - MENU_EDGE * 2));
  const height = Math.min(naturalHeight, maxHeight);
  const width = Math.min(props.width * Math.max(1, scale), window.width - MENU_EDGE * 2);
  const right = point.x + width + MENU_EDGE > window.width && point.x - width >= MENU_EDGE;
  const roomBelow = window.height - MENU_EDGE - point.y;
  const roomAbove = point.y - MENU_EDGE;
  const up = roomBelow < height && roomAbove > roomBelow;
  const top = up
    ? Math.max(MENU_EDGE - point.y, -Math.min(height, Math.max(0, roomAbove)))
    : Math.max(MENU_EDGE - point.y, Math.min(0, window.height - MENU_EDGE - point.y - height));
  return (
    <View ref={anchorRef} collapsable={false} testID={`${props.testID}-anchor`}>
      <CascadeMenu
        sections={sections}
        theme={props.theme}
        width={width}
        maxHeight={maxHeight}
        fitContent
        submenuWidth={props.submenuWidth}
        top={top}
        align={right ? "right" : "left"}
        onClose={props.onClose}
        ownsKeys
        initialKey={props.initialKey}
        testID={props.testID}
      />
    </View>
  );
}
