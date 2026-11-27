import React from "react";
import { useWindowDimensions } from "react-native";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { useCopy } from "../ui/use-copy";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { useEnhancerPreferences } from "../preferences";
import { TimelineMenu, type TimelineMenuAnchor, type TimelineMenuItem } from "../ui/timeline-menu";
import type { CopyItem, DetailsForm } from "./contracts";
import { detailsForm } from "./layout-model";

export type RowMenuAnchor = TimelineMenuAnchor;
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
 * A timeline row's menu, drawn by `ui/timeline-menu.tsx`.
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
  const bottomPanel = detailsForm({ width: window.width, height: window.height, sidebar: 0, pointer: capabilities.hover }, null) !== "side";
  const copies = props.hasBody ? props.copyItems : [{ id: "title", label: "Copy title", icon: "Copy", text: props.title }];
  const groups: TimelineMenuItem[][] = [
    copies.filter((item) => item.text).map((item) => ({ id: item.id, label: label(item.label), icon: item.icon, run: () => void copy(item.text, { feedback: "toast", label: item.label }) })),
    [
      ...(props.readsImage && props.onViewImage ? [{ id: "viewer", label: label("View image"), icon: "Image", run: props.onViewImage }] : []),
      ...(props.hasBody && !props.detailsOpen ? [{ id: "details", label: label("Open details"), icon: !capabilities.hover && bottomPanel ? "BottomSheet" : "PanelRight", run: () => props.onOpen(capabilities.hover ? "side" : undefined) }] : []),
      ...(props.hasBody ? [props.expanded
        ? { id: "collapse", label: label("Collapse in timeline"), icon: "ChevronUp", run: props.onToggle }
        : { id: "expand", label: label("Expand in timeline"), icon: "ChevronDown", run: props.onToggle }] : []),
    ],
  ];
  return <TimelineMenu anchor={props.anchor} groups={groups} header={props.readsImage ? props.subtitle?.join(" · ") : undefined}
    tokens={props.tokens} onClose={props.onClose} />;
}
