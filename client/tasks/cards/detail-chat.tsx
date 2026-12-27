import { pluginRoot } from "../../components/focus-ring";
import { selectionWithComposer } from "../../components/selection-actions";
import { surfaceProps } from "../../components/view-props";
import React, { type ComponentType, useContext, useRef } from "react";
import { Modal, Platform, Pressable, StyleSheet, View, type ViewProps } from "react-native";
import * as ui from "@getpaseo/plugin/client/ui";
import { NoComposerContext } from "../../ui/chat-composer";
import { useHover } from "../../ui/use-hover";
import { HoverControl } from "../hover-control";
import { hoverFill } from "../hover-fill";
import { SafeInset } from "../../ui/safe-inset";
import { androidContentBottomPad, useSafeInsets } from "../../details/shell/safe-area";
import { HOST_FONT as F, TaskText as Text } from "../typography";
import { openOnHost, type TaskCard, type TaskHost } from "../model";
import type { PluginTheme } from "@getpaseo/plugin";
import { BoardTips, tipProps } from "./card-hints";
import type { TaskTokens } from "./tokens";
import { SidebarFileBleed, SidebarFileBleedContext, SidebarFilePanel } from "../../details/file-preview";

// The build SDK predates Paseo 0.20. Only the host owns the conversation.
type Chat = ComponentType<{
  hostId: string;
  agentId: string;
  composer: { controls: "all"; openInTab?: { label: string; onPress(): void } };
  testID: string;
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
  external?: boolean;
  shortcut?: string;
  testID: string;
  tokens: TaskTokens;
  onPress(): void;
}

function ChatLink({ label, tip, external, shortcut, testID, tokens, onPress }: LinkProps) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={external ? tip : label} testID={testID} onPress={onPress} {...tipProps(shortcut ? `${tip} (${shortcut})` : tip)} {...hoverProps}
      style={{ minHeight: 44, paddingHorizontal: 4, justifyContent: "center", alignItems: "center" }}>
      {({ pressed }) => (
        <View pointerEvents="none" testID={`${testID}-fill`} style={{ minHeight: 32, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 4, justifyContent: "center", borderRadius: 6,
          backgroundColor: hoverFill(tokens.card.background, tokens.foreground, hovered, pressed, "transparent") }}>
          <Text numberOfLines={1} style={{ color: tokens.accentText, fontSize: F.base, fontWeight: "500" }}>{label}</Text>
          {external && <ui.Icon name="ExternalLink" size={16} color={tokens.accentText} />}
        </View>
      )}
    </Pressable>
  );
}

export function DetailChat(props: {
  theme: PluginTheme;
  card: TaskCard;
  hostId: string;
  tokens: TaskTokens;
  phone: boolean;
  zh: boolean;
  onBack(): void;
  onClose?(): void;
  onOpen?(id: string, via?: TaskHost): void;
}) {
  const pageRef = useRef<View>(null);
  const { card, tokens, zh, onBack, phone, hostId } = props;
  if (!AgentChat) return null;
  const open = () => {
    onBack();
    openOnHost(card.id, card, props.onOpen);
  };
  const openInTab = props.onOpen ? { label: zh ? "打开对话" : "Open conversation", onPress: open } : undefined;
  const rootProps = phone
    ? surfaceProps(pluginRoot, selectionWithComposer)
    : surfaceProps(pluginRoot, sidebarPreview, selectionWithComposer);
  const bleed = useContext(SidebarFileBleedContext);
  // The board's own panel sits underneath this preview inside a modal, a board
  // sheet or a floating sidebar: its links open a drawer of their own on top.
  const ownDrawer = phone || !bleed || bleed.inPlace === true;
  const content = (
    <View {...rootProps} ref={pageRef} testID="detail-chat-page" style={{ flex: 1, minHeight: 0, backgroundColor: phone ? tokens.card.background : undefined }}>
      <View style={{ flexDirection: "row", alignItems: "center", zIndex: 1, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
        <ChatLink label={zh ? "← 消息" : "← Messages"} tip={`${zh ? "返回消息" : "Back to messages"} (Backspace)`}
          testID="detail-chat-back" tokens={tokens} onPress={onBack} />
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: tokens.foreground, fontSize: F.base, fontWeight: "600" }}>{card.title}</Text>
        {openInTab && (
          <ChatLink external label={zh ? openInTab.label : "Open"} tip={openInTab.label} shortcut={!phone && Platform.OS === "web" ? "O" : undefined}
            testID="detail-chat-open-tab" tokens={tokens} onPress={open} />
        )}
        {props.onClose && (
          <HoverControl testID="detail-chat-close" accessibilityRole="button" accessibilityLabel={zh ? "关闭" : "Close"}
            base={tokens.card.background} foreground={tokens.foreground} onPress={props.onClose}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 }}>
            <ui.Icon name="X" size={18} color={tokens.foreground} />
          </HoverControl>
        )}
      </View>
      <NoComposerContext.Provider value={false}>
        <AgentChat hostId={hostId} agentId={card.id} testID="detail-chat" composer={{ controls: "all", openInTab }} />
      </NoComposerContext.Provider>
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
      {Platform.OS === "ios" ? (
        <IosChatFrame backgroundColor={tokens.card.background}>{framed}</IosChatFrame>
      ) : (
        <SafeInset style={{ flex: 1, backgroundColor: tokens.card.background }}>
          <View style={{ flex: 1, paddingBottom: androidContentBottomPad(0) }}>{framed}</View>
        </SafeInset>
      )}
    </Modal>
  );
}

function IosChatFrame({ children, backgroundColor }: React.PropsWithChildren<{ backgroundColor: string }>) {
  const [insets, probe] = useSafeInsets("view");
  // AgentChat's dock already clears the home indicator. Keep the other three edges safe.
  return (
    <View style={{ flex: 1, backgroundColor }}>
      {probe}
      <SafeInset style={{ flex: 1 }}>
        <View testID="detail-chat-frame" style={{ flex: 1, marginBottom: -(insets?.bottom ?? 0) }}>{children}</View>
      </SafeInset>
    </View>
  );
}
