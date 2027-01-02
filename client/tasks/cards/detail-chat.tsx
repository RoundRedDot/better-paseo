import { pluginRoot } from "../../components/focus-ring";
import { canWriteBoard } from "../board/access";
import { selectionWithComposer, selectionWithoutComposer } from "../../components/selection-actions";
import { surfaceProps } from "../../components/view-props";
import React, { useContext, useRef } from "react";
import { Modal, Platform, Pressable, StyleSheet, View, type ViewProps } from "react-native";
import * as ui from "@getpaseo/plugin/client/ui";
import { NoComposerContext } from "../../ui/chat-composer";
import { useHover } from "../../ui/use-hover";
import { HoverControl } from "../hover-control";
import { hoverFill } from "../hover-fill";
import { SafeInset } from "../../ui/safe-inset";
import { androidContentBottomPad, useSafeInsets } from "../../details/shell/safe-area";
import { HOST_FONT as F, TaskText as Text } from "../typography";
import { openOnHost, parentOpensInPaseo, type TaskCard, type TaskHost } from "../model";
import type { PluginTheme } from "@getpaseo/plugin";
import { BoardTips, tipProps } from "./card-hints";
import type { TaskTokens } from "./tokens";
import { SidebarFileBleed, SidebarFileBleedContext, SidebarFilePanel } from "../../details/file-preview";

const sidebarPreview = { dataSet: { bcdetailchat: "" } } as unknown as ViewProps;

type ProviderSubagentChatProps = {
  parentAgentId: string;
  subagentId: string;
  hostId?: string;
  testID?: string;
};

type ProviderSubagentChatComponent = React.ComponentType<ProviderSubagentChatProps>;

function providerSubagentChatComponent(): ProviderSubagentChatComponent | undefined {
  try {
    if (!("ProviderSubagentChat" in ui)) return undefined;
    const candidate = (ui as unknown as { ProviderSubagentChat?: unknown }).ProviderSubagentChat;
    return typeof candidate === "function" ? (candidate as ProviderSubagentChatComponent) : undefined;
  } catch {
    return undefined;
  }
}

export function chatTarget(card: TaskCard, boardHost?: string) {
  if (!boardHost || card.archived || card.host?.online === false) return;
  if (card.subagent && (!card.parent?.id || !providerSubagentChatComponent())) return;
  return card.host?.id ?? boardHost;
}

const fields = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** Escape blurs text editors, but an input can also be a checkbox or radio. */
export function isChatEditor(active: HTMLElement): boolean {
  if (active.tagName !== "INPUT") return active.tagName === "TEXTAREA" || active.isContentEditable;
  return ["text", "search", "email", "tel", "url", "password"].includes((active as HTMLInputElement).type || "text");
}

/** AgentChat owns these controls. The board's Messages and Open buttons are its siblings. */
export function isChatControl(element: HTMLElement | null): boolean {
  const chat = element?.closest?.('[data-testid="detail-chat"]');
  if (!element || !chat) return false;
  const control = element.closest(
    `${fields}, button, a[href], summary, ` +
    '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], ' +
    '[role="slider"], [role="option"], [role="listbox"], [role="menuitem"], [role="tab"]',
  );
  if (element.isContentEditable || (control && chat.contains(control))) return true;
  // RN Web Pressables can be tabbable without a role. The timeline itself isn't a control.
  const pressable = element.closest<HTMLElement>("[tabindex]");
  return !!pressable && pressable.tabIndex >= 0 && pressable !== chat && chat.contains(pressable)
    && !pressable.matches('[data-testid="agent-chat-scroll"]');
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
  const subagentChat = card.subagent ? providerSubagentChatComponent() : undefined;
  const SubagentChat = subagentChat && card.parent?.id ? subagentChat : undefined;
  const open = () => {
    onBack();
    openOnHost(card.id, card, props.onOpen);
  };
  const canOpen = !!props.onOpen && (!card.subagent || parentOpensInPaseo(card));
  const openInTab = canOpen
    ? {
        label: card.subagent ? (zh ? "打开父任务" : "Open parent") : (zh ? "打开对话" : "Open conversation"),
        shortLabel: card.subagent ? (zh ? "打开父任务" : "Open parent") : (zh ? "打开对话" : "Open"),
        onPress: open,
      }
    : undefined;
  // Patched hosts also render this action inside the composer. Provider subagents are read-only.
  const composer = !card.subagent && canWriteBoard(card.host) ? { controls: "all", openInTab } as const : false;
  const selection = composer ? selectionWithComposer : selectionWithoutComposer;
  const rootProps = phone
    ? surfaceProps(pluginRoot, selection)
    : surfaceProps(pluginRoot, sidebarPreview, selection);
  const bleed = useContext(SidebarFileBleedContext);
  // The board's own panel sits underneath this preview inside a modal, a board
  // sheet or a floating sidebar: its links open a drawer of their own on top.
  const ownDrawer = phone || !bleed || bleed.inPlace === true;
  const panelTaskId = card.subagent && card.parent?.id
    ? `${hostId}\u0000${card.id}\u0000sub\u0000${card.parent.id}`
    : `${hostId}\u0000${card.id}`;
  const content = (
    <View {...rootProps} ref={pageRef} testID="detail-chat-page" style={{ flex: 1, minHeight: 0, backgroundColor: phone ? tokens.card.background : undefined }}>
      <View style={{ flexDirection: "row", alignItems: "center", zIndex: 1, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.border }}>
        <ChatLink label={zh ? "← 消息" : "← Messages"} tip={`${zh ? "返回消息" : "Back to messages"} (${phone ? "Backspace" : "V / Backspace"})`}
          testID="detail-chat-back" tokens={tokens} onPress={onBack} />
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: tokens.foreground, fontSize: F.base, fontWeight: "600" }}>{card.title}</Text>
        {openInTab && (
          <ChatLink external label={openInTab.shortLabel} tip={openInTab.label} shortcut={!phone && Platform.OS === "web" ? "O" : undefined}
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
      <NoComposerContext.Provider value={!composer}>
        {SubagentChat && card.parent?.id ? (
          <SubagentChat hostId={hostId} parentAgentId={card.parent.id} subagentId={card.id} testID="detail-chat" />
        ) : (
          <ui.AgentChat hostId={hostId} agentId={card.id} testID="detail-chat" composer={composer} />
        )}
      </NoComposerContext.Provider>
      {/* The compact modal lives outside the board’s tip layer. */}
      {phone && Platform.OS === "web" ? <BoardTips root={pageRef} theme={props.theme} color={tokens.foreground} /> : null}
    </View>
  );
  const framed = ownDrawer
    ? <SidebarFileBleed insets={{ left: 0, right: 0 }}><SidebarFilePanel taskId={panelTaskId}>{content}</SidebarFilePanel></SidebarFileBleed>
    : content;
  if (!phone) return framed;
  const backKey = Platform.OS === "web" ? {
    onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
      if (event.key !== "Backspace" || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest?.(fields) || isChatControl(target)) return;
      event.preventDefault();
      event.stopPropagation();
      onBack();
    },
  } : {};
  const requestClose = () => {
    // RN Web requests close on Escape keyup; native hardware Back still closes the chat.
    const active = Platform.OS === "web" && typeof document !== "undefined" ? document.activeElement as HTMLElement | null : null;
    if (active && isChatControl(active)) {
      if (isChatEditor(active)) active.blur();
      return;
    }
    onBack();
  };
  return (
    <Modal {...backKey} visible statusBarTranslucent animationType="slide" onRequestClose={requestClose} testID="detail-chat-modal">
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
