import React, { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { mentionProfileRpc } from "../../../../shared/mention-avatar";
import { useRpc } from "../../../debug/use-rpc";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../../preferences";
import { openLink } from "../../open-link";
import { mix, radius, type ExtendedThemeTokens } from "../../theme-tokens";

export function MentionCard({ openId, uri, name, tokens, close }: {
  openId: string;
  uri: string;
  name: ReactNode;
  tokens: ExtendedThemeTokens;
  close(): void;
}) {
  const lookup = useRpc(mentionProfileRpc);
  const store = useMemo(() => {
    let profile: Awaited<ReturnType<typeof lookup>> = null;
    return {
      read: () => profile,
      subscribe(notify: () => void) {
        let active = true;
        void lookup({ openId }).then((value) => {
          if (!active) return;
          profile = value;
          notify();
        }).catch(() => console.warn("Mention profile lookup failed"));
        return () => { active = false; };
      },
    };
  }, [lookup, openId]);
  const profile = useSyncExternalStore(store.subscribe, store.read, store.read);
  const details = [profile?.department, profile?.jobTitle].filter(Boolean).join(" · ");
  const { language } = useEnhancerPreferences();
  const label = toolbarLabel("Open in Feishu", language);
  const background = tokens.v2.surface0;
  return (
    <View style={{ backgroundColor: background, borderWidth: 1, borderColor: tokens.v2.border,
      borderRadius: 16, padding: 16, gap: 15, shadowColor: "#000", shadowOpacity: 0.12,
      shadowRadius: 15, shadowOffset: { width: 0, height: 6 }, elevation: 5 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Image accessible={false} source={{ uri }} style={{ width: 52, height: 52, borderRadius: 26 }} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text numberOfLines={2} style={{ fontFamily: tokens.fontUi, fontSize: 17, fontWeight: "600", color: tokens.foreground }}>
            {profile?.name || name}
          </Text>
          {details ? <Text numberOfLines={2} style={{ fontFamily: tokens.fontUi, fontSize: 13, color: tokens.foregroundMuted }}>{details}</Text> : null}
        </View>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => {
        openLink("https://applink.feishu.cn/client/chat/open?openId=" + encodeURIComponent(openId));
        close();
      }} style={({ pressed }) => ({ backgroundColor: mix(background, tokens.link, pressed ? 0.18 : 0.09),
        flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", minHeight: 36, borderRadius: radius.block })}>
        <Text style={{ color: tokens.link, fontFamily: tokens.fontUi, fontSize: 14, fontWeight: "500" }}>{label}</Text>
        <Icon name="ExternalLink" size={15} color={tokens.link} />
      </Pressable>
    </View>
  );
}
