import React, { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { mentionProfileRpc } from "../../../../shared/mention-avatar";
import { useHostRpc, useRpc } from "../../../debug/use-rpc";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../../preferences";
import { FLOAT } from "../../../ui/tokens/float";
import { useHover } from "../../../ui/use-hover";
import { openLink } from "../../open-link";
import type { ExtendedThemeTokens } from "../../theme-tokens";

export const mentionAvatarSize = 32;
export const mentionInset = 12;

export function MentionCard({ hostId, openId, uri, name, tokens, close }: {
  hostId?: string;
  openId: string;
  uri: string;
  name: ReactNode;
  tokens: ExtendedThemeTokens;
  close(): void;
}) {
  const lookup = useRpc(mentionProfileRpc);
  const remote = useHostRpc(mentionProfileRpc);
  const store = useMemo(() => {
    let profile: Awaited<ReturnType<typeof lookup>> = null;
    return {
      read: () => profile,
      subscribe(notify: () => void) {
        let active = true;
        const request = hostId ? remote?.(hostId, { openId }) : lookup({ openId });
        void request?.then((value) => {
          if (!active) return;
          profile = value;
          notify();
        }).catch(() => console.warn("Mention profile lookup failed"));
        return () => { active = false; };
      },
    };
  }, [hostId, lookup, remote, openId]);
  const profile = useSyncExternalStore(store.subscribe, store.read, store.read);
  const details = [profile?.department, profile?.jobTitle].filter(Boolean).join(" · ");
  const { language } = useEnhancerPreferences();
  const { hovered, hoverProps } = useHover();
  const label = toolbarLabel("Open in Feishu", language);
  const web = Platform.OS === "web";
  const size = web ? mentionAvatarSize : 40;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10,
      paddingHorizontal: web ? mentionInset : 16, paddingVertical: web ? 9 : 12 }}>
      <Image accessible={false} source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={{ fontFamily: tokens.fontUi, fontSize: 14, lineHeight: 20,
          fontWeight: "600", color: tokens.foreground }}>{profile?.name || name}</Text>
        {details ? <Text numberOfLines={2} style={{ fontFamily: tokens.fontUi, fontSize: 12,
          lineHeight: 16, marginVertical: 2, color: tokens.foregroundMuted }}>{details}</Text> : null}
        <Pressable {...hoverProps} accessibilityRole="link" accessibilityLabel={label} onPress={() => {
          openLink("https://applink.feishu.cn/client/chat/open?openId=" + encodeURIComponent(openId));
          close();
        }} style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1, alignSelf: "flex-start",
          flexDirection: "row", alignItems: "center", gap: 4, minHeight: web ? FLOAT.item : FLOAT.touchHeight,
          backgroundColor: hovered ? tokens.v2.surface1 : "transparent",
          paddingHorizontal: 6, marginLeft: -6, borderRadius: FLOAT.itemRadius })}>
          <Text style={{ color: tokens.link, fontFamily: tokens.fontUi, fontSize: web ? 12 : 14,
            lineHeight: 18, flexShrink: 1, textDecorationLine: hovered ? "underline" : "none" }}>{label}</Text>
          <Icon name="ExternalLink" size={12} color={tokens.link} />
        </Pressable>
      </View>
    </View>
  );
}
