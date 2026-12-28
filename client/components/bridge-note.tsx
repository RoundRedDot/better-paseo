import React from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { SupportedLocale } from "../../shared/i18n";
import type { BridgePrompt } from "./bridge-prompt";
import { unselectable } from "./selection";
import { selectionColorProps } from "./text-selection";

export type BridgeNoteLanguage = SupportedLocale;

export function bridgeNoteLabel(prompt: BridgePrompt, language: BridgeNoteLanguage): string {
  if (prompt.kind === "handoff") {
    const turns = prompt.turns ?? 0;
    return language === "zh" ? `飞书话题交接 · 摘录 ${turns} 段` : `Feishu thread handoff · ${turns} ${turns === 1 ? "turn" : "turns"}`;
  }
  const base = language === "zh" ? "飞书 Bridge 附加说明" : "Feishu bridge notes";
  if (!prompt.sender) return base;
  return language === "zh" ? `${base} · 发令者 ${prompt.sender}` : `${base} · from ${prompt.sender}`;
}

/**
 * The bridge's text in a user message, folded to one row under (or, for a
 * handoff, above) what the user wrote. A press shows it as sent.
 */
export function BridgeNote({ prompt, language, expanded, onToggle, color, pressedFill, fontFamily, size, renderText, touch = false, testID = "bridge-note" }: {
  prompt: BridgePrompt;
  language: BridgeNoteLanguage;
  expanded: boolean;
  onToggle(): void;
  /** Muted text on the surface the note sits on. */
  color: string;
  pressedFill: string;
  fontFamily?: string;
  /** The message's text size; the note reads a step smaller. */
  size: number;
  /** Search highlighting for the note's text. */
  renderText?(text: string): React.ReactNode;
  touch?: boolean;
  testID?: string;
}) {
  const label = bridgeNoteLabel(prompt, language);
  const fontSize = Math.max(12, size - 2);
  const lineHeight = Math.round(fontSize * 1.45);
  return (
    <View testID={testID}>
      <Pressable
        testID={`${testID}-toggle`}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        hitSlop={touch ? 8 : 4}
        style={({ pressed }) => ({
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: touch ? 28 : 24,
          marginLeft: -6,
          paddingHorizontal: 6,
          borderRadius: 6,
          backgroundColor: pressed ? pressedFill : "transparent",
          ...(Platform.OS === "web" ? { cursor: "pointer" } : null),
        })}
      >
        <Icon name={prompt.kind === "handoff" ? "History" : "FileText"} size={fontSize} color={color} />
        <Text numberOfLines={1} style={[unselectable, { flexShrink: 1, fontFamily, fontSize, lineHeight, color }]}>{label}</Text>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={fontSize} color={color} />
      </Pressable>
      {expanded ? (
        <Text testID={`${testID}-text`} selectable {...selectionColorProps()} style={{ marginTop: 4, fontFamily, fontSize, lineHeight, color }}>
          {renderText ? renderText(prompt.appendix) : prompt.appendix}
        </Text>
      ) : null}
    </View>
  );
}
