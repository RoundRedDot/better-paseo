import React from "react";
import { View } from "react-native";
import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { updateEnhancerPreferences, useEnhancerPreferences, type TimelineLevel } from "./preferences";
import { SwitchTrack } from "./ui/switch-track";
import { useSwitchSpace } from "./ui/use-switch-space";
import { MenuItemRow, MenuSeparator } from "./ui/menu/cascade-menu";
import { MENU, menuChrome, type MenuItem } from "./ui/menu/menu-model";
import { TaskText as Text, TasksTypography, HOST_FONT as F, taskControlHeight, useTasksFontScale } from "./tasks/typography";
import { TIMELINE_LEVEL_ICONS, TIMELINE_LEVELS, timelineLevelStrings } from "./timeline-level-control";

/** The space the host's popover puts around its content. */
const HOST_POPOVER_INSET = 12;
/** A finger's row on phones. */
const TOUCH_ROW = 44;

/**
 * The timeline level pill's menu. The host draws the popover; its rows are
 * the plugin's one menu row (`ui/menu/cascade-menu.tsx`), as a task card's
 * or a timeline row's menu draws them.
 */
export function TimelineLevelMenu(props: PluginButtonContentProps & { select(level: TimelineLevel): void; openSettings(): void }) {
  return <TasksTypography theme={props.theme}><LevelMenu {...props} /></TasksTypography>;
}

function LevelMenu(props: PluginButtonContentProps & { select(level: TimelineLevel): void; openSettings(): void }) {
  const preferences = useEnhancerPreferences();
  const text = timelineLevelStrings(preferences);
  const theme = props.theme as PluginTheme;
  const compact = props.layout.compact;
  const minHeight = compact ? TOUCH_ROW : undefined;
  const border = menuChrome(theme).border;
  const toggleChat = () => updateEnhancerPreferences({ chatEnabled: !preferences.chatEnabled });
  const spaceKeys = useSwitchSpace(toggleChat);
  const openSettings = () => { props.close(); props.openSettings(); };
  const levels = TIMELINE_LEVELS.map((level) => {
    const item: MenuItem = { key: level, label: text.levels[level], detail: text.descriptions[level], icon: TIMELINE_LEVEL_ICONS[level],
      checked: preferences.timelineLevel === level, accessibilityRole: "radio", accessibilityLabel: `${text.levels[level]}, ${text.descriptions[level]}`, minHeight,
      onSelect: () => { props.close(); props.select(level); } };
    return <MenuItemRow key={level} item={item} theme={theme} />;
  });
  // No mark of its own: an empty one keeps its label on the levels' line.
  const chat: MenuItem = { key: "chat", label: text.chat, accessibilityRole: "switch", minHeight, onSelect: toggleChat,
    leading: <View style={{ width: MENU.icon }} />,
    accessory: <View style={{ width: 30, height: 18, alignItems: "center", justifyContent: "center" }}>
      <View style={{ transform: [{ scale: 0.75 }] }}><SwitchTrack value={preferences.chatEnabled} colors={theme.colors} /></View>
    </View> };
  const chatRow = <MenuItemRow item={chat} theme={theme}
    pressable={{ ...spaceKeys, "aria-checked": preferences.chatEnabled, accessibilityState: { checked: preferences.chatEnabled } }} />;
  const settings = <MenuItemRow item={{ key: "settings", label: text.settings, icon: "Settings", accessibilityRole: "button", minHeight, onSelect: openSettings }} theme={theme} />;
  // Wide, the title heads the levels as a menu group's title; the compact sheet's header already shows it.
  const title = compact ? null : <MenuGroupTitle title={text.title} theme={theme} />;
  const levelRows = preferences.chatEnabled ? <>{title}{levels}<View testID="chat-switch-divider"><MenuSeparator color={border} /></View></> : null;
  return (
    // Wide, the host's popover pads its content; the rows keep the plugin menu's own inset instead.
    <View testID="timeline-level-menu" style={compact ? undefined : { margin: -HOST_POPOVER_INSET, paddingVertical: MENU.padV }}>
      {levelRows}
      {chatRow}
      {settings}
    </View>
  );
}

/** A menu group's title row, as CascadeMenu draws a section's title. */
function MenuGroupTitle(props: { title: string; theme: PluginTheme }) {
  const scale = useTasksFontScale();
  return (
    <View style={{ height: taskControlHeight(MENU.titleHeight, scale), flexDirection: "row", alignItems: "center", paddingHorizontal: MENU.inset + 8 }}>
      <Text numberOfLines={1} style={{ fontSize: F.sm, fontWeight: "500", color: props.theme.colors.foregroundMuted }}>{props.title}</Text>
    </View>
  );
}
