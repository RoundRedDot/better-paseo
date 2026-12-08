import React from "react";
import { View, useWindowDimensions } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { useCopy } from "../ui/use-copy";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { useEnhancerPreferences } from "../preferences";
import { MENU, type MenuSection } from "../ui/menu/cascade-menu";
import { PointMenu } from "../ui/menu/point-menu";
import { TasksTypography } from "../tasks/typography";
import type { CopyItem, DetailsForm } from "./contracts";
import { detailsForm } from "./layout-model";

export interface RowMenuAnchor { x: number; y: number; width: number; height: number }
export interface RowMenuProps {
  anchor: RowMenuAnchor;
  title: string;
  subtitle?: readonly string[];
  hasBody: boolean;
  readsImage?: boolean;
  copyItems: readonly CopyItem[];
  /** The body is open in the timeline: the menu offers to close it. */
  expanded?: boolean;
  /** The row is the one the details panel shows: no "Open details". */
  detailsOpen?: boolean;
  tokens: ExtendedThemeTokens;
  /** Under a pointer the menu asks for the side form, which docks the panel beside the timeline. */
  onOpen(form?: DetailsForm): void;
  onToggle(): void;
  onViewImage?(): void;
  onClose(): void;
}

/**
 * A timeline row's menu: the plugin's one menu (`ui/menu/point-menu.tsx`),
 * hung under the row.
 *
 * Copies come first, in the order the row gives them: a tap already opens
 * the row, so what the menu adds is mostly getting text out. A hairline
 * splits them from the ways to look at the row (image, details, timeline).
 */
export function RowMenu(props: RowMenuProps) {
  const { copy } = useCopy();
  const { language } = useEnhancerPreferences();
  const label = (text: string) => toolbarLabel(text, language);
  const window = useWindowDimensions();
  const capabilities = useInputCapabilities();
  const { tokens } = props;
  const bottomPanel = detailsForm({ width: window.width, height: window.height, sidebar: 0, pointer: capabilities.hover }, null) !== "side";
  const copies = props.hasBody ? props.copyItems : [{ id: "title", label: "Copy title", icon: "Copy", text: props.title }];
  const header = props.readsImage ? props.subtitle?.join(" · ") : undefined;
  const sections: MenuSection[] = [
    { key: "copy", title: header, items: copies.filter((item) => item.text).map((item) => ({ key: item.id, label: label(item.label), icon: item.icon,
      onSelect: () => void copy(item.text, { feedback: "toast", label: item.label }) })) },
    { key: "view", items: [
      ...(props.readsImage && props.onViewImage ? [{ key: "viewer", label: label("View image"), icon: "Image", onSelect: props.onViewImage }] : []),
      ...(props.hasBody && !props.detailsOpen ? [!capabilities.hover && bottomPanel
        ? { key: "details", label: label("Open details"), leading: <BottomSheetIcon color={tokens.foregroundMuted} />, onSelect: () => props.onOpen(undefined) }
        : { key: "details", label: label("Open details"), icon: "PanelRight", onSelect: () => props.onOpen(capabilities.hover ? "side" : undefined) }] : []),
      ...(props.hasBody ? [props.expanded
        ? { key: "collapse", label: label("Collapse in timeline"), icon: "ChevronUp", onSelect: props.onToggle }
        : { key: "expand", label: label("Expand in timeline"), icon: "ChevronDown", onSelect: props.onToggle }] : []),
    ] },
  ].filter((section) => section.items.length > 0);
  return <TasksTypography theme={tokens.hostTheme}>
    <PointMenu point={{ x: props.anchor.x, y: props.anchor.y + props.anchor.height }} sections={sections} theme={tokens.hostTheme}
      width={ROW_MENU_WIDTH} closeLabel={label("Close menu")} testID="details-row-menu" onClose={props.onClose} />
  </TasksTypography>;
}

const ROW_MENU_WIDTH = 280;

/** The bottom panel's mark: a square with a short handle near its top. */
function BottomSheetIcon({ color }: { color: string }) {
  return <View testID="bottom-sheet-icon" style={{ width: MENU.icon, height: MENU.icon, alignItems: "center" }}>
    <Icon name="Square" size={MENU.icon} color={color} />
    <View testID="bottom-sheet-icon-handle" style={{ position: "absolute", top: MENU.icon * 7 / 24, width: MENU.icon * 7 / 24,
      height: MENU.icon * 2 / 24, borderRadius: MENU.icon / 24, backgroundColor: color }} />
  </View>;
}
