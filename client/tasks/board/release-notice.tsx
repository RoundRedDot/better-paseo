import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { resolveReleaseContentLanguage, type SupportedLocale } from "../../../shared/i18n";
import { remoteText } from "../../i18n/overlay";
import { useEnhancerPreferences } from "../../preferences";
import { ReleaseReader } from "../../release-details";
import { desktopUpdateSurface, dismissRelease, usePendingRelease } from "./update-indicator";
import { tasksSettingsOpener } from "./enabled";

export function BoardReleaseNotice({ hostId, language, colors }: { hostId: string; language: SupportedLocale; colors: PluginTheme["colors"] }) {
  const pending = usePendingRelease(hostId);
  const { autoUpdateCheck } = useEnhancerPreferences();
  const [reading, setReading] = useState<number | null>(null);
  if (!desktopUpdateSurface() || !autoUpdateCheck || !pending) return null;
  const { version, details, build } = pending;
  const contentLang = resolveReleaseContentLanguage(language);
  const dismiss = () => { setReading(null); dismissRelease(hostId, build); };
  if (reading === build && details) return <ReleaseReader version={version} details={details} language={language} colors={colors} onClose={dismiss} />;
  const zh = language === "zh";
  const settings = tasksSettingsOpener();
  const later = zh ? "稍后再说" : remoteText(language, "releaseChrome.notNow", "Not now");
  return <View testID="board-release-notice" accessibilityLiveRegion="polite" style={{
    position: "absolute", zIndex: 8, right: 24, bottom: 24, width: 368, maxWidth: "90%", gap: 10, padding: 16,
    borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface0,
    shadowColor: "#000", shadowOpacity: 0.14, shadowOffset: { width: 0, height: 5 }, shadowRadius: 16,
  }}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 15, flexShrink: 1 }}>{zh ? `Better Paseo ${version} 已发布` : remoteText(language, "releaseChrome.availableTitle", `Better Paseo ${version} is available`, { version })}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={zh ? "关闭" : remoteText(language, "releaseChrome.close", "Close")} hitSlop={6} onPress={dismiss}><Text style={{ color: colors.foregroundMuted, fontSize: 20 }}>×</Text></Pressable>
    </View>
    {details && <Text style={{ color: colors.foregroundMuted, lineHeight: 21 }}>{details.summary[contentLang]}</Text>}
    <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
      <Pressable accessibilityRole="button" testID="release-later" onPress={dismiss} style={{ padding: 8 }}><Text style={{ color: colors.foreground }}>{later}</Text></Pressable>
      {(details || settings) && <Pressable accessibilityRole="button" testID="release-action"
        onPress={() => { if (details) return setReading(build); dismiss(); settings?.(); }}
        style={{ backgroundColor: colors.accent, borderRadius: 7, paddingVertical: 8, paddingHorizontal: 12 }}>
        <Text style={{ color: colors.accentForeground, fontWeight: "500" }}>{details ? (zh ? "查看详情" : remoteText(language, "releaseChrome.viewDetails", "View details")) : (zh ? "打开设置" : remoteText(language, "releaseChrome.openSettings", "Open settings"))}</Text>
      </Pressable>}
    </View>
  </View>;
}
