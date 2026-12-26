import { pluginRoot } from "../../components/focus-ring";
import { surfaceProps } from "../../components/view-props";
import React, { type ComponentType, useCallback, useContext, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, View, type ViewProps } from "react-native";
import * as ui from "@getpaseo/plugin/client/ui";
import { NoComposerContext } from "../../ui/chat-composer";
import { useHover } from "../../ui/use-hover";
import { hoverFill } from "../hover-fill";
import { SafeInset } from "../../ui/safe-inset";
import { androidContentBottomPad } from "../../details/shell/safe-area";
import { HOST_FONT as F, HOST_LINE, TaskText as Text } from "../typography";
import { openOnHost, type TaskCard, type TaskHost } from "../model";
import type { PluginTheme } from "@getpaseo/plugin";
import { withAlpha } from "../../components/theme-tokens";
import { BrandMark } from "./brand-mark";
import { BoardTips, tipProps } from "./card-hints";
import { ContextRing, formatTokenCount } from "./context-ring";
import { contextRatio } from "./format";
import { modeIcon, THINKING_ICON } from "./mode-icons";
import { tipChrome } from "./panel";
import type { TaskTokens } from "./tokens";
import { SidebarFileBleed, SidebarFileBleedContext, SidebarFilePanel } from "../../details/file-preview";

// The build SDK predates Paseo 0.20. Only the host owns the conversation.
interface ChatFacts {
  model: string;
  thinking: string | null;
  mode: string | null;
  context: { usedTokens: number; maxTokens: number } | null;
}

type Chat = ComponentType<{
  hostId: string;
  agentId: string;
  composer: false | { controls: "all"; openInTab?: { label: string; onPress(): void } };
  testID: string;
  renderPreviewHeader(facts: ChatFacts): React.ReactNode;
}>;
const AgentChat = "AgentChat" in ui ? (ui as typeof ui & { AgentChat: Chat }).AgentChat : undefined;
const sidebarPreview = { dataSet: { bcdetailchat: "" } } as unknown as ViewProps;

export function chatTarget(card: TaskCard, boardHost?: string) {
  if (!AgentChat || !boardHost || card.archived || card.subagent || card.host?.online === false) return;
  return card.host?.id ?? boardHost;
}

interface LinkProps {
  label: string;
  tip: string;
  testID: string;
  tokens: TaskTokens;
  onPress(): void;
}

function ChatLink({ label, tip, testID, tokens, onPress }: LinkProps) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable accessibilityRole="button" testID={testID} onPress={onPress} {...tipProps(tip)} {...hoverProps}
      style={{ minHeight: 44, paddingHorizontal: 4, justifyContent: "center", alignItems: "center" }}>
      {({ pressed }) => (
        <View pointerEvents="none" testID={`${testID}-fill`} style={{ minHeight: 32, paddingHorizontal: 8, justifyContent: "center", borderRadius: 6,
          backgroundColor: hoverFill(tokens.card.background, tokens.foreground, hovered, pressed, "transparent") }}>
          <Text style={{ color: tokens.accentText, fontSize: F.base, fontWeight: "500" }}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

function PreviewFacts({ facts, provider, hostId, tokens }: {
  facts: ChatFacts;
  provider: string;
  hostId: string;
  tokens: TaskTokens;
}) {
  const { model, thinking, mode, context } = facts;
  const ratio = contextRatio(context);
  const muted = tokens.foregroundMuted;
  const text = { fontSize: F.sm, lineHeight: HOST_LINE.sm, color: muted };
  const group = { flexDirection: "row", alignItems: "center", maxWidth: "100%", gap: 4 } as const;
  return (
    <View testID="detail-chat-facts" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 14, rowGap: 5,
      paddingHorizontal: 12, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
      <View style={group}>
        <BrandMark provider={provider} hostId={hostId} size={14} tokens={tokens} mono={muted} />
        <Text numberOfLines={1} style={{ ...text, flexShrink: 1, fontWeight: "500", color: tokens.foreground }}>{model}</Text>
        {thinking ? <>
          <Text style={text}>·</Text>
          <ui.Icon name={THINKING_ICON} size={14} color={muted} />
          <Text numberOfLines={1} style={text}>{thinking}</Text>
        </> : null}
      </View>
      {mode ? <View style={group}>
        <ui.Icon name={modeIcon(provider, mode)} size={14} color={muted} />
        <Text style={{ ...text, flexShrink: 1 }}>{mode}</Text>
      </View> : null}
      {context && ratio !== null ? <View style={group}>
        <ContextRing ratio={ratio} color={muted} track={withAlpha(muted, 0.25)} />
        <Text style={{ ...text, flexShrink: 1 }}>{formatTokenCount(context.usedTokens)} / {formatTokenCount(context.maxTokens)} tokens ({Math.round(ratio * 100)}%)</Text>
      </View> : null}
    </View>
  );
}

export function DetailChat(props: {
  theme: PluginTheme;
  card: TaskCard;
  hostId: string;
  tokens: TaskTokens;
  phone: boolean;
  interactive: boolean;
  zh: boolean;
  onBack(): void;
  onOpen?(id: string, via?: TaskHost): void;
}) {
  const pageRef = useRef<View>(null);
  const [showInfo, setShowInfo] = useState(false);
  const { card, tokens, zh, onBack, phone, hostId } = props;
  const renderPreviewHeader = useCallback((facts: ChatFacts) => (
    <PreviewFacts facts={facts} provider={card.provider} hostId={hostId} tokens={tokens} />
  ), [card.provider, hostId, tokens]);
  if (!AgentChat) return null;
  const open = () => {
    onBack();
    openOnHost(card.id, card, props.onOpen);
  };
  const openInTab = props.onOpen ? { label: zh ? "打开对话" : "Open conversation", onPress: open } : undefined;
  const backKeys = props.interactive ? "Backspace" : "Backspace / Esc";
  const tabLabel = zh ? "打开标签页" : "Open in tab";
  const hint = zh ? "对话预览 · 不自动标为已读" : "Preview · Keeps unread status";
  const rootProps = phone ? pluginRoot : surfaceProps(pluginRoot, sidebarPreview);
  const bleed = useContext(SidebarFileBleedContext);
  // The board's own panel sits underneath this preview inside a modal, a board
  // sheet or a floating sidebar: its links open a drawer of their own on top.
  const ownDrawer = phone || !bleed || bleed.inPlace === true;
  const content = (
    <View {...rootProps} ref={pageRef} testID="detail-chat-page" style={{ flex: 1, minHeight: 0, backgroundColor: phone ? tokens.card.background : undefined }}>
      <View style={{ flexDirection: "row", alignItems: "center", zIndex: 1, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
        <ChatLink label={zh ? "← 消息" : "← Messages"} tip={`${zh ? "返回消息" : "Back to messages"} (${backKeys})`}
          testID="detail-chat-back" tokens={tokens} onPress={onBack} />
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: tokens.foreground, fontSize: F.base, fontWeight: "600" }}>{card.title}</Text>
        {props.interactive ? openInTab && (
          <Pressable testID="detail-chat-open-tab" accessibilityRole="button" accessibilityLabel={openInTab.label}
            {...tipProps(openInTab.label)} onPress={open} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <ui.Icon name="ExternalLink" size={16} color={tokens.foregroundMuted} />
          </Pressable>
        ) : <>
          <Pressable testID="detail-chat-info" accessibilityRole="button" accessibilityLabel={hint}
            {...tipProps(showInfo ? undefined : hint)}
            onPress={() => setShowInfo((shown) => !shown)}
            onFocus={(event) => {
              if (Platform.OS === "web" && (event.currentTarget as unknown as Element).matches(":focus-visible")) setShowInfo(true);
            }}
            onBlur={() => setShowInfo(false)}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <ui.Icon name="Info" size={16} color={showInfo ? tokens.foreground : tokens.foregroundMuted} />
          </Pressable>
          {showInfo ? <View pointerEvents="none" testID="detail-chat-tip" style={{ position: "absolute", top: "100%", marginTop: 4,
            right: 6, maxWidth: "96%", paddingHorizontal: 8, paddingVertical: 4, ...tipChrome(props.theme) }}>
            <Text style={{ color: tokens.foreground, fontSize: F.sm, lineHeight: HOST_LINE.sm }}>{hint}</Text>
          </View> : null}
        </>}
      </View>
      <View style={{ flex: 1, minHeight: 0 }} onTouchStart={showInfo ? () => setShowInfo(false) : undefined}>
        <NoComposerContext.Provider value={!props.interactive}>
          <AgentChat hostId={hostId} agentId={card.id} testID="detail-chat"
            composer={props.interactive ? { controls: "all", openInTab } : false} renderPreviewHeader={renderPreviewHeader} />
        </NoComposerContext.Provider>
      </View>
      {phone && props.onOpen ? (
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
          <ChatLink label={`${tabLabel} ↗`} tip={tabLabel} testID="detail-chat-tab" tokens={tokens} onPress={open} />
        </View>
      ) : null}
      {/* The compact modal lives outside the board’s tip layer. */}
      {phone && Platform.OS === "web" ? <BoardTips root={pageRef} theme={props.theme} color={tokens.foreground} /> : null}
    </View>
  );
  const framed = ownDrawer
    ? <SidebarFileBleed insets={{ left: 0, right: 0 }}><SidebarFilePanel taskId={`${hostId}\u0000${card.id}`}>{content}</SidebarFilePanel></SidebarFileBleed>
    : content;
  if (!phone) return framed;
  const backKey = Platform.OS === "web" ? {
    onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
      if (event.key !== "Backspace" || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement;
      if (target.isContentEditable || target.closest("input, textarea, select, [role='textbox']")) return;
      event.preventDefault();
      event.stopPropagation();
      onBack();
    },
  } : {};
  return (
    <Modal {...backKey} visible statusBarTranslucent animationType="slide" onRequestClose={onBack} testID="detail-chat-modal">
      <SafeInset style={{ flex: 1, backgroundColor: tokens.card.background }}>
        <View style={{ flex: 1, paddingBottom: androidContentBottomPad(0) }}>{framed}</View>
      </SafeInset>
    </Modal>
  );
}
