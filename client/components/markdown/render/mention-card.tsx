import React, { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { mentionProfileRpc } from "../../../../shared/mention-avatar";
import { useHostRpc, useRpc } from "../../../debug/use-rpc";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../../preferences";
import { FLOAT } from "../../../ui/tokens/float";
import { useCopy } from "../../../ui/use-copy";
import { useHover } from "../../../ui/use-hover";
import { openLink } from "../../open-link";
import type { ExtendedThemeTokens } from "../../theme-tokens";

export const mentionAvatarSize = 36;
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
  const displayName = profile?.name || name;
  const aliasText = profile?.alias?.trim() || "";
  const showAlias = Boolean(aliasText && (typeof displayName !== "string" || aliasText.toLowerCase() !== displayName.trim().toLowerCase()));
  const email = profile?.email?.trim() || "";
  const location = profile?.location?.trim() || "";
  const resigned = Boolean(profile?.resigned);
  const hasMeta = Boolean(email || location);
  const { language } = useEnhancerPreferences();
  const openHover = useHover();
  const emailHover = useHover();
  const copyHover = useHover();
  const { copied, copy } = useCopy();
  const openLabel = toolbarLabel("Open in Feishu", language);
  const copyEmailLabel = toolbarLabel("Copy email", language);
  const resignedLabel = toolbarLabel("Resigned", language);
  const web = Platform.OS === "web";
  const size = web ? mentionAvatarSize : 40;
  const actionHeight = web ? FLOAT.item : FLOAT.touchHeight;
  return (
    <View>
      <View style={{
        flexDirection: "row",
        alignItems: hasMeta ? "flex-start" : "center",
        gap: 10,
        paddingHorizontal: web ? mentionInset : 14,
        paddingTop: web ? 12 : 14,
        paddingBottom: web ? 10 : 12,
      }}>
        <Image accessible={false} source={{ uri }} style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          opacity: resigned ? 0.65 : 1,
        }} />
        <View style={{ flexShrink: 1, minWidth: 0, flexGrow: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <Text numberOfLines={2} style={{
              fontFamily: tokens.fontUi,
              fontSize: 14,
              lineHeight: 19,
              fontWeight: "600",
              color: resigned ? tokens.foregroundMuted : tokens.foreground,
            }}>{displayName}</Text>
            {showAlias ? <Text numberOfLines={1} style={{
              fontFamily: tokens.fontUi,
              fontSize: 12,
              lineHeight: 17,
              color: tokens.foregroundMuted,
            }}>{aliasText}</Text> : null}
            {resigned ? <View style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: 999,
              backgroundColor: tokens.v2.surface1,
              borderWidth: 1,
              borderColor: tokens.v2.borderSubtle,
            }}>
              <Text numberOfLines={1} style={{
                fontFamily: tokens.fontUi,
                fontSize: 10.5,
                lineHeight: 14,
                fontWeight: "500",
                color: tokens.foregroundMuted,
              }}>{resignedLabel}</Text>
            </View> : null}
          </View>
          {details ? <Text numberOfLines={2} style={{
            fontFamily: tokens.fontUi,
            fontSize: 12,
            lineHeight: 17,
            marginTop: 2,
            color: tokens.foregroundMuted,
          }}>{details}</Text> : null}
          {hasMeta ? <View style={{ marginTop: 8, gap: 5 }}>
            {email ? <Pressable {...emailHover.hoverProps} accessibilityRole="button" accessibilityLabel={copyEmailLabel}
              onPress={() => { void copy(email); }}
              style={({ pressed }) => ({
                opacity: pressed ? 0.65 : 1,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                alignSelf: "flex-start",
                maxWidth: "100%",
                backgroundColor: emailHover.hovered ? tokens.v2.surface1 : "transparent",
                paddingHorizontal: 5,
                paddingVertical: 2,
                marginHorizontal: -5,
                marginVertical: -2,
                borderRadius: 6,
              })}>
              <Icon name="Mail" size={12} color={tokens.foregroundMuted} />
              <Text numberOfLines={1} style={{
                fontFamily: tokens.fontUi,
                fontSize: 11.5,
                lineHeight: 16,
                color: tokens.foreground,
                opacity: 0.85,
                flexShrink: 1,
              }}>{email}</Text>
            </Pressable> : null}
            {location ? <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
              <Icon name="MapPin" size={12} color={tokens.foregroundMuted} />
              <Text numberOfLines={1} style={{
                fontFamily: tokens.fontUi,
                fontSize: 11.5,
                lineHeight: 16,
                color: tokens.foreground,
                opacity: 0.85,
                flexShrink: 1,
              }}>{location}</Text>
            </View> : null}
          </View> : null}
        </View>
      </View>
      <View style={{ height: 1, backgroundColor: tokens.v2.borderSubtle }} />
      <View style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: web ? 8 : 10,
        paddingVertical: 6,
        gap: 4,
      }}>
        <Pressable {...openHover.hoverProps} accessibilityRole="link" accessibilityLabel={openLabel} onPress={() => {
          openLink("https://applink.feishu.cn/client/chat/open?openId=" + encodeURIComponent(openId));
          close();
        }} style={({ pressed }) => ({
          opacity: pressed ? 0.65 : 1,
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          minHeight: actionHeight,
          backgroundColor: openHover.hovered ? tokens.v2.surface1 : "transparent",
          paddingHorizontal: 8,
          borderRadius: FLOAT.itemRadius,
        })}>
          <Text style={{
            color: resigned ? tokens.foregroundMuted : tokens.link,
            fontFamily: tokens.fontUi,
            fontSize: web ? 12 : 14,
            lineHeight: 18,
            flexShrink: 1,
            textDecorationLine: openHover.hovered ? "underline" : "none",
          }}>{openLabel}</Text>
          <Icon name="ExternalLink" size={12} color={resigned ? tokens.foregroundMuted : tokens.link} />
        </Pressable>
        {email ? <Pressable {...copyHover.hoverProps} accessibilityRole="button" accessibilityLabel={copyEmailLabel}
          onPress={() => { void copy(email); }}
          style={({ pressed }) => ({
            opacity: pressed ? 0.65 : 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            minHeight: actionHeight,
            minWidth: actionHeight,
            paddingHorizontal: 6,
            backgroundColor: copyHover.hovered ? tokens.v2.surface1 : "transparent",
            borderRadius: FLOAT.itemRadius,
          })}>
          <Icon name={copied ? "Check" : "Copy"} size={12} color={copied ? tokens.success : tokens.foregroundMuted} />
        </Pressable> : null}
      </View>
    </View>
  );
}
