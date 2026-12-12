import React, { type ComponentType } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import * as ui from "@getpaseo/plugin/client/ui";
import { SafeInset } from "../../ui/safe-inset";
import { androidContentBottomPad } from "../../details/shell/safe-area";
import { HOST_FONT as F, TaskText as Text } from "../typography";
import { openOnHost, type TaskCard, type TaskHost } from "../model";
import type { TaskTokens } from "./tokens";

// The build SDK predates Paseo 0.20. Only the host owns the conversation.
type Chat = ComponentType<{ hostId: string; agentId: string; composer: false; testID: string }>;
const AgentChat = "AgentChat" in ui ? (ui as typeof ui & { AgentChat: Chat }).AgentChat : undefined;

export function chatTarget(card: TaskCard, boardHost?: string) {
  if (!AgentChat || !boardHost || card.archived || card.subagent || card.host?.online === false) return;
  return card.host?.id ?? boardHost;
}

interface LinkProps {
  label: string;
  testID: string;
  tokens: TaskTokens;
  onPress(): void;
}

export function ChatLink({ label, testID, tokens, onPress }: LinkProps) {
  return (
    <Pressable accessibilityRole="button" testID={testID} onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, justifyContent: "center", alignItems: "center", opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ color: tokens.accentText, fontSize: F.base, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

export function DetailChat(props: {
  card: TaskCard;
  hostId: string;
  tokens: TaskTokens;
  phone: boolean;
  zh: boolean;
  onBack(): void;
  onOpen?(id: string, via?: TaskHost): void;
}) {
  if (!AgentChat) return null;
  const { card, tokens, zh, onBack, phone } = props;
  const content = (
    <View testID="detail-chat-page" style={{ flex: 1, minHeight: 0, backgroundColor: tokens.card.background }}>
      <View style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
        <ChatLink label={zh ? "← 消息" : "← Messages"} testID="detail-chat-back" tokens={tokens} onPress={onBack} />
        <View style={{ flex: 1, minWidth: 0, paddingVertical: 8, paddingRight: 12, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: tokens.foreground, fontSize: F.base, fontWeight: "600" }}>{card.title}</Text>
          <Text style={{ color: tokens.foregroundMuted, fontSize: F.sm }}>{zh ? "对话预览 · 不自动标为已读" : "Preview · Keeps unread status"}</Text>
        </View>
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        <AgentChat hostId={props.hostId} agentId={card.id} composer={false} testID="detail-chat" />
      </View>
      {props.onOpen ? (
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
          <ChatLink label={zh ? "打开标签页 ↗" : "Open in tab ↗"} testID="detail-chat-tab" tokens={tokens} onPress={() => {
            onBack();
            openOnHost(card.id, card, props.onOpen);
          }} />
        </View>
      ) : null}
    </View>
  );
  if (!phone) return content;
  return (
    <Modal visible statusBarTranslucent animationType="slide" onRequestClose={onBack} testID="detail-chat-modal">
      <SafeInset style={{ flex: 1, backgroundColor: tokens.card.background }}>
        <View style={{ flex: 1, paddingBottom: androidContentBottomPad(0) }}>{content}</View>
      </SafeInset>
    </Modal>
  );
}
