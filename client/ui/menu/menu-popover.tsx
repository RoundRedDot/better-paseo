import { pluginRoot } from "../../components/focus-ring";
import React, { useContext, useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { CascadeMenu, MenuBoundsContext, type MenuSection } from "./cascade-menu";
import { layoutMenu, MENU, MENU_EDGE, menuWidth } from "./menu-model";
import { useTasksFontScale } from "../../tasks/typography";

/**
 * A menu at a touch point on iOS and Android, measured in the transparent
 * native overlay's coordinates: a tablet's card menu, a timeline row's.
 */
export function MenuPopover(props: {
  point: { x: number; y: number };
  sections: MenuSection[];
  theme: PluginTheme;
  closeLabel: string;
  /** Prefix of the stage, backdrop, popover and menu test IDs. */
  testID?: string;
  onClose(): void;
}) {
  const id = props.testID ?? "task-card-menu";
  const scale = useTasksFontScale();
  const stageRef = useRef<View>(null);
  const boundsRef = useContext(MenuBoundsContext);
  const [frame, setFrame] = useState<{ left: number; top: number; width: number; height: number; maxHeight: number } | null>(null);
  // Inline submenu choices keep the whole menu usable in narrow tablet windows.
  const sections = props.sections.map((section) => ({ ...section, items: section.items
    .flatMap((item) => item.submenu ? item.submenu.flatMap((group) => group.items) : [item])
    .map((item) => ({ ...item, minHeight: 44 })) }));
  // The overlay's own size is not final on its first layout: iOS starts from the
  // screen's size in the device's orientation, Android from the screen less its
  // system bars, and the real size arrives a layout later. Placing against it
  // drew the menu flipped or clamped higher for a frame, then moved it down.
  // Inside the board the board's frame decides alone, which is the same on
  // every measure; the overlay only gives the offset between the two spaces.
  const measure = () => {
    stageRef.current?.measureInWindow((sx, sy, sw, sh) => {
      const place = (areaLeft: number, areaTop: number, areaRight: number, areaBottom: number) => {
        const leftEdge = Math.max(0, areaLeft) + MENU_EDGE;
        const rightEdge = areaRight - MENU_EDGE;
        const topEdge = Math.max(0, areaTop) + MENU_EDGE;
        const bottomEdge = areaBottom - MENU_EDGE;
        const menu = menuWidth(240, scale, rightEdge - leftEdge);
        const maxHeight = Math.min(MENU.maxHeight, Math.max(0, bottomEdge - topEdge));
        const menuHeight = Math.min(layoutMenu(sections, scale).height + 2 * StyleSheet.hairlineWidth, maxHeight);
        const x = props.point.x - sx;
        const y = props.point.y - sy;
        const left = x + 6 + menu <= rightEdge ? x + 6 : x - menu - 6;
        const top = y + 6 + menuHeight <= bottomEdge ? y + 6 : y - menuHeight - 6;
        const next = {
          left: Math.max(leftEdge, Math.min(left, rightEdge - menu)),
          top: Math.max(topEdge, Math.min(top, bottomEdge - menuHeight)),
          width: menu,
          height: menuHeight,
          maxHeight,
        };
        setFrame((was) => was && was.left === next.left && was.top === next.top && was.width === next.width && was.height === next.height && was.maxHeight === next.maxHeight ? was : next);
      };
      const stage = () => place(0, 0, sw, sh);
      if (!boundsRef?.current) return stage();
      boundsRef.current.measureInWindow((bx, by, bw, bh) => (bw > 0 && bh > 0 ? place(bx - sx, by - sy, bx + bw - sx, by + bh - sy) : stage()));
    });
  };
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onShow={measure} onRequestClose={props.onClose}>
      <View {...pluginRoot} ref={stageRef} collapsable={false} testID={`${id}-stage`} onLayout={measure} style={{ flex: 1 }}>
        <Pressable accessibilityLabel={props.closeLabel} testID={`${id}-backdrop`} onPress={props.onClose} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal onAccessibilityEscape={props.onClose} pointerEvents={frame ? "box-none" : "none"} testID={`${id}-popover`}
          // Android only routes native scroll touches through ancestors whose bounds contain them.
          style={{ position: "absolute", left: frame?.left ?? 0, top: frame?.top ?? 0, width: frame?.width ?? 0, height: frame?.height ?? 0, opacity: frame ? 1 : 0 }}>
          <CascadeMenu sections={sections} theme={props.theme} width={frame?.width ?? 0} maxHeight={frame?.maxHeight} nativeScroll top={0} align="left" onClose={props.onClose} testID={id} />
        </View>
      </View>
    </Modal>
  );
}
