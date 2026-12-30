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

export const mentionAvatarSize = 38;
export const mentionInset = 14;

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
  const { copied, copy } = useCopy();
  const openLabel = toolbarLabel("Open in Feishu", language);
  const copyEmailLabel = toolbarLabel("Copy email", language);
  const resignedLabel = toolbarLabel("Resigned", language);
  const web = Platform.OS === "web";
  const size = web ? mentionAvatarSize : 40;
  const padX = web ? mentionInset : 16;
  const actionHeight = web ? 26 : FLOAT.touchHeight;
  return (
    <View>
      <View style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: padX,
        paddingTop: web ? 13 : 16,
        paddingBottom: hasMeta ? (web ? 10 : 12) : (web ? 11 : 14),
      }}>
        <View style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: tokens.v2.borderSubtle,
          flexShrink: 0,
        }}>
          <Image accessible={false} source={{ uri }} style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            opacity: resigned ? 0.65 : 1,
          }} />
        </View>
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
            lineHeight: 16,
            marginTop: 2,
            color: tokens.foregroundMuted,
          }}>{details}</Text> : null}
        </View>
      </View>
      {hasMeta ? <View style={{ paddingHorizontal: padX, paddingBottom: web ? 10 : 12, gap: 4 }}>
        {email ? <Pressable {...emailHover.hoverProps} accessibilityRole="button" accessibilityLabel={copyEmailLabel}
          onPress={() => { void copy(email); }}
          style={({ pressed }) => ({
            opacity: pressed ? 0.65 : 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            backgroundColor: emailHover.hovered ? tokens.v2.surface1 : "transparent",
            paddingHorizontal: 7,
            paddingVertical: 4,
            marginHorizontal: -7,
            borderRadius: 7,
          })}>
          <Icon name="Mail" size={13} color={tokens.foregroundMuted} />
          <Text numberOfLines={1} style={{
            fontFamily: tokens.fontUi,
            fontSize: 12,
            lineHeight: 17,
            color: tokens.foreground,
            opacity: 0.85,
            flexShrink: 1,
            flexGrow: 1,
          }}>{email}</Text>
          <View style={{ opacity: copied || emailHover.hovered ? 1 : 0.55 }}>
            <Icon name={copied ? "Check" : "Copy"} size={12} color={copied ? tokens.success : tokens.foregroundMuted} />
          </View>
        </Pressable> : null}
        {location ? <View style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          paddingVertical: 2,
          minWidth: 0,
        }}>
          <Icon name="MapPin" size={13} color={tokens.foregroundMuted} />
          <Text numberOfLines={1} style={{
            fontFamily: tokens.fontUi,
            fontSize: 12,
            lineHeight: 17,
            color: tokens.foregroundMuted,
            flexShrink: 1,
          }}>{location}</Text>
        </View> : null}
      </View> : null}
      <View style={{ height: 1, backgroundColor: tokens.v2.borderSubtle }} />
      <View style={{
        backgroundColor: tokens.v2.surface1,
        paddingHorizontal: web ? 7 : 9,
        paddingVertical: web ? 5 : 6,
      }}>
        <Pressable {...openHover.hoverProps} accessibilityRole="link" accessibilityLabel={openLabel} onPress={() => {
          openLink("https://applink.feishu.cn/client/chat/open?openId=" + encodeURIComponent(openId));
          close();
        }} style={({ pressed }) => ({
          opacity: pressed ? 0.65 : 1,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          minHeight: actionHeight,
          backgroundColor: openHover.hovered ? tokens.v2.surface2 : "transparent",
          paddingHorizontal: 7,
          borderRadius: 8,
        })}>
          <Text style={{
            color: resigned ? tokens.foregroundMuted : tokens.link,
            fontFamily: tokens.fontUi,
            fontSize: web ? 12 : 14,
            lineHeight: 18,
            fontWeight: "500",
            flexShrink: 1,
          }}>{openLabel}</Text>
          <Icon name="ExternalLink" size={12} color={resigned ? tokens.foregroundMuted : tokens.link} />
        </Pressable>
      </View>
    </View>
  );
}
