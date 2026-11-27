import React from "react";
import { Pressable, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { updateEnhancerPreferences, useEnhancerPreferences, type TimelineLevel } from "./preferences";
import { SwitchTrack } from "./ui/switch-track";
import { useSwitchSpace } from "./ui/use-switch-space";
import { useHover } from "./ui/use-hover";
import { MenuItemRow, MenuSeparator } from "./ui/menu/cascade-menu";
import { MENU, menuChrome, type MenuItem } from "./ui/menu/menu-model";
import { TaskText as Text, TasksTypography, HOST_FONT as F, taskControlHeight, useTasksFontScale } from "./tasks/typography";
import { hoverFill } from "./tasks/hover-fill";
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
  const chat: MenuItem = { key: "chat", label: text.chat, accessibilityRole: "switch", minHeight, onSelect: toggleChat,
    accessory: <View style={{ width: 30, height: 18, alignItems: "center", justifyContent: "center" }}>
      <View style={{ transform: [{ scale: 0.75 }] }}><SwitchTrack value={preferences.chatEnabled} colors={theme.colors} /></View>
    </View> };
  const chatRow = <MenuItemRow item={chat} theme={theme}
    pressable={{ ...spaceKeys, "aria-checked": preferences.chatEnabled, accessibilityState: { checked: preferences.chatEnabled } }} />;
  const levelRows = preferences.chatEnabled ? <>{levels}<View testID="chat-switch-divider"><MenuSeparator color={border} /></View></> : null;
  // The compact sheet header already shows the title: settings is a row there.
  if (compact) {
    return (
      <View testID="timeline-level-menu">
        {levelRows}
        {chatRow}
        <MenuItemRow item={{ key: "settings", label: text.settings, icon: "Settings", accessibilityRole: "button", minHeight, onSelect: openSettings }} theme={theme} />
      </View>
    );
  }
  // The host's popover pads its content; the rows keep the plugin menu's own inset instead.
  return (
    <View testID="timeline-level-menu" style={{ margin: -HOST_POPOVER_INSET, paddingVertical: MENU.padV }}>
      <MenuTitle title={text.title} settings={text.settings} theme={theme} onSettings={openSettings} />
      <MenuSeparator color={border} />
      {levelRows}
      {chatRow}
    </View>
  );
}

/** The menu's title, as a menu group's title row, with the chat settings button at its end. */
function MenuTitle(props: { title: string; settings: string; theme: PluginTheme; onSettings(): void }) {
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  const colors = props.theme.colors;
  const size = taskControlHeight(MENU.titleHeight, scale);
  const chrome = menuChrome(props.theme);
  return (
    <View style={{ height: size, flexDirection: "row", alignItems: "center", paddingLeft: MENU.inset + 8, paddingRight: MENU.inset }}>
      <Text numberOfLines={1} style={{ flex: 1, fontSize: F.sm, fontWeight: "500", color: colors.foregroundMuted }}>{props.title}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={props.settings} onPress={props.onSettings} {...hoverProps}
        style={({ pressed }) => ({ width: size, height: size, borderRadius: MENU.rowRadius, alignItems: "center", justifyContent: "center",
          backgroundColor: hovered || pressed ? hoverFill(chrome.background, colors.foreground, hovered, pressed) : "transparent" })}>
        <Icon name="Settings" size={MENU.icon} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}
