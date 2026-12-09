import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, View, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { SHEET_EDGE } from "../../ui/tokens/sheet";
import { confirmDialog } from "../../components/confirm-dialog";
import { TaskText as Text, TasksTypography, HOST_FONT as F, HOST_LINE, taskControlHeight, useTasksFontScale } from "../typography";
import type { TasksLanguage } from "../i18n";
import type { TaskCard } from "../model";
import {
  canReplyToCard,
  planTaskSend,
  sendBlockingIssue,
  type ReplyDialogStore,
  type TaskSendConfirmReason,
  type TaskSendOptions,
  type TaskSendPlan,
} from "../actions/send-message";
import { taskIssueText } from "./availability-tag";
import { cardStrings } from "./strings";
import { StatusIcon } from "./status-icon";
import { readableOn, taskTokens } from "./tokens";

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().slice(0, 180) || "Unknown error.";
}

function confirmCopy(reason: TaskSendConfirmReason, strings: ReturnType<typeof cardStrings>["reply"]) {
  switch (reason) {
    case "pendingPermissionSteer":
      return { title: strings.confirmPermissionTitle, message: strings.confirmPermissionSteerBody, confirm: strings.sendAnyway };
    case "pendingPermissionInterrupt":
      return { title: strings.confirmPermissionTitle, message: strings.confirmPermissionInterruptBody, confirm: strings.sendAnyway };
    case "interrupt":
      return { title: strings.confirmInterruptTitle, message: strings.confirmInterruptBody, confirm: strings.interruptSend };
  }
}

function hintForPlan(plan: TaskSendPlan, strings: ReturnType<typeof cardStrings>["reply"]): { text: string; tone: "muted" | "info" | "warning" } | null {
  if (plan.kind === "steer") return { text: strings.steerHint, tone: "info" };
  if (plan.kind === "confirm") {
    const copy = confirmCopy(plan.reason, strings);
    return { text: copy.message, tone: "warning" };
  }
  if (plan.kind === "send") {
    if (plan.note === "closed") return { text: strings.closedHint, tone: "muted" };
    if (plan.note === "failed") return { text: strings.failedHint, tone: "muted" };
  }
  return null;
}

function sendButtonLabel(plan: TaskSendPlan, pending: boolean, strings: ReturnType<typeof cardStrings>["reply"]): string {
  if (pending) return strings.sending;
  if (plan.kind === "steer") return strings.steerSend;
  if (plan.kind === "confirm") return plan.reason === "interrupt" ? strings.interruptSend : strings.sendAnyway;
  return strings.send;
}

async function askSendConfirmation(reason: TaskSendConfirmReason, strings: ReturnType<typeof cardStrings>["reply"]): Promise<boolean> {
  const copy = confirmCopy(reason, strings);
  if (Platform.OS === "web") {
    return confirmDialog({
      title: copy.title,
      message: copy.message,
      confirmLabel: copy.confirm,
      cancelLabel: strings.cancel,
      destructive: true,
    }).catch(() => false);
  }
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      copy.title,
      copy.message,
      [
        { text: strings.cancel, style: "cancel", onPress: () => resolve(false) },
        { text: copy.confirm, style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export interface TaskReplyComposerProps {
  card: TaskCard;
  store: ReplyDialogStore;
  send(card: TaskCard, text: string, options?: TaskSendOptions): Promise<void>;
  /** Board-aware notification callback (routes to bottom notice on compact phones). */
  onNotify?(message: string): void;
  theme: PluginTheme;
  language: TasksLanguage;
  /** Compact inline mode for the details panel; modal mode uses taller padding and action row. */
  variant: "inline" | "modal";
  touch?: boolean;
  /** Horizontal inset for the inline composer, matching the surrounding detail card. */
  padH?: number;
  autoFocus?: boolean;
  onSent?(): void;
  onCancel?(): void;
  testID?: string;
}

/** Follow-up message composer shared by the card reply modal and the task details panel. */
export function TaskReplyComposer(props: TaskReplyComposerProps) {
  const { card, store, send, onNotify, theme, language, variant } = props;
  const strings = cardStrings(language).reply;
  const hostToast = useToast();
  const tokens = taskTokens(theme);
  const colors = theme.colors;
  const scale = useTasksFontScale();
  const draft = useSyncExternalStore(store.subscribe, () => store.draft(card.id), () => store.draft(card.id));
  const pending = useSyncExternalStore(store.subscribe, () => store.isPending(card.id), () => store.isPending(card.id));
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const confirmingIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const latestCardRef = useRef(card);
  latestCardRef.current = card;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setError(null);
    setContentHeight(0);
  }, [card.id]);

  useEffect(() => {
    if (!draft) setContentHeight(0);
  }, [draft]);

  const blockingIssue = sendBlockingIssue(card);
  const plan = planTaskSend(card);
  const unavailable = plan.kind === "unavailable" || blockingIssue !== null;
  const trimmed = draft.trim();
  const disabled = unavailable || pending || !trimmed;
  const hint = blockingIssue
    ? { text: taskIssueText(blockingIssue, language), tone: "warning" as const }
    : hintForPlan(plan, strings);
  const buttonLabel = sendButtonLabel(plan, pending, strings);

  const submit = useCallback(async () => {
    const initialCard = latestCardRef.current;
    const agentId = initialCard.id;
    if (confirmingIdRef.current === agentId || store.isPending(agentId)) return;
    const text = store.draft(agentId).trim();
    if (!text) return;
    if (sendBlockingIssue(initialCard)) return;
    const initialPlan = planTaskSend(initialCard);
    if (initialPlan.kind === "unavailable") return;

    setError(null);
    let targetCard = initialCard;
    let targetPlan = initialPlan;
    if (initialPlan.kind === "confirm") {
      confirmingIdRef.current = agentId;
      let confirmed = false;
      try {
        confirmed = await askSendConfirmation(initialPlan.reason, strings);
      } finally {
        if (confirmingIdRef.current === agentId) confirmingIdRef.current = null;
      }
      if (!confirmed || !mountedRef.current) return;
      const currentCard = latestCardRef.current;
      if (currentCard.id !== agentId) return;
      const currentPlan = planTaskSend(currentCard);
      if (currentPlan.kind === "unavailable" || sendBlockingIssue(currentCard)) return;
      targetCard = currentCard;
      targetPlan = currentPlan;
    }

    if (store.isPending(agentId)) return;
    store.setPending(agentId, true);
    try {
      await send(targetCard, text, targetPlan.options);
      store.clearDraft(agentId);
      store.setPending(agentId, false);
      if (onNotify) onNotify(strings.sent);
      else hostToast.show(strings.sent);
      if (mountedRef.current && latestCardRef.current.id === agentId) props.onSent?.();
    } catch (failure) {
      if (!mountedRef.current || latestCardRef.current.id !== agentId) return;
      setError(strings.failed(shortError(failure)));
    } finally {
      store.setPending(agentId, false);
    }
  }, [store, send, onNotify, hostToast, strings, props.onSent]);

  const handleKeyPress = useCallback(
    (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
      if (Platform.OS !== "web") return;
      const native = event.nativeEvent as TextInputKeyPressEventData & {
        shiftKey?: boolean;
        altKey?: boolean;
        isComposing?: boolean;
      };
      if (native.key !== "Enter" || native.shiftKey || native.altKey || native.isComposing) return;
      event.preventDefault?.();
      void submit();
    },
    [submit],
  );

  const isModal = variant === "modal";
  const mobile = Platform.OS !== "web";
  const inlineHeight = taskControlHeight(props.touch ? 40 : 34, scale);
  const inputFontSize = Math.round((isModal ? F.base : F.sm) * scale);
  const inputLineHeight = Math.round((isModal ? HOST_LINE.base : HOST_LINE.sm) * scale);
  const inlinePaddingV = Math.max(4, Math.floor((inlineHeight - inputLineHeight - 2) / 2));
  const warning = plan.kind === "confirm";
  const hintColor = hint?.tone === "warning" ? tokens.warning : hint?.tone === "info" ? tokens.status.running : tokens.foregroundMuted;
  const sendBg = warning ? tokens.warning : colors.accent;
  const sendFg = warning ? readableOn(colors.accentForeground, [sendBg], "#111111") : colors.accentForeground;

  return (
    <View
      testID={props.testID ?? (isModal ? "task-reply-composer-modal" : "task-reply-composer-inline")}
      style={
        isModal
          ? { gap: 12 }
          : {
              paddingHorizontal: props.padH ?? 12,
              paddingTop: 8,
              paddingBottom: 10,
              gap: 6,
              borderTopWidth: 1,
              borderTopColor: tokens.border,
              backgroundColor: tokens.card.background,
            }
      }
    >
      {hint ? (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }} testID="task-reply-hint">
          <View style={{ paddingTop: 2 }}>
            <Icon name={hint.tone === "warning" ? "AlertTriangle" : "Info"} size={13} color={hintColor} />
          </View>
          <Text style={{ flex: 1, fontSize: F.sm, lineHeight: HOST_LINE.sm, color: hintColor }}>{hint.text}</Text>
        </View>
      ) : null}

      <View
        style={{
          flexDirection: isModal ? "column" : "row",
          alignItems: isModal ? "stretch" : "flex-end",
          gap: 8,
        }}
      >
        <TextInput
          testID="task-reply-input"
          accessibilityLabel={strings.placeholder}
          value={draft}
          onChangeText={(value) => {
            store.setDraft(card.id, value);
            if (error) setError(null);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyPress={handleKeyPress}
          onContentSizeChange={
            !isModal && Platform.OS === "web"
              ? (event) => setContentHeight(event.nativeEvent.contentSize.height)
              : undefined
          }
          placeholder={strings.placeholder}
          placeholderTextColor={tokens.foregroundMuted}
          multiline
          numberOfLines={isModal ? 4 : 1}
          editable={!unavailable && !pending}
          autoFocus={props.autoFocus}
          style={{
            flex: isModal ? undefined : 1,
            minWidth: 0,
            minHeight: isModal ? taskControlHeight(mobile ? 96 : 84, scale) : inlineHeight,
            height: !isModal && Platform.OS === "web" ? Math.min(120, Math.max(inlineHeight, contentHeight)) : undefined,
            maxHeight: isModal ? 220 : 120,
            paddingHorizontal: 10,
            paddingVertical: isModal ? 10 : inlinePaddingV,
            borderWidth: 1,
            borderRadius: 8,
            borderColor: focused ? colors.accent : colors.border,
            backgroundColor: colors.surface0,
            color: colors.foreground,
            fontSize: inputFontSize,
            lineHeight: inputLineHeight,
            textAlignVertical: isModal ? "top" : "center",
            ...(Platform.OS === "web" ? ({ outlineStyle: "none", overflowY: contentHeight > 120 ? "auto" : "hidden" } as object) : null),
          }}
        />
        {!isModal ? (
          <Pressable
            testID="task-reply-send"
            accessibilityRole="button"
            accessibilityLabel={buttonLabel}
            accessibilityState={{ disabled, busy: pending }}
            disabled={disabled}
            onPress={() => void submit()}
            style={{
              height: inlineHeight,
              paddingHorizontal: 12,
              borderRadius: 8,
              backgroundColor: sendBg,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              opacity: disabled ? 0.45 : 1,
            }}
          >
            {pending ? (
              <ActivityIndicator size="small" color={sendFg} />
            ) : (
              <Icon name="Send" size={14} color={sendFg} />
            )}
            <Text style={{ fontSize: F.sm, fontWeight: "500", color: sendFg }}>{buttonLabel}</Text>
          </Pressable>
        ) : null}
      </View>

      {error ? (
        <Text accessibilityRole="alert" testID="task-reply-error" style={{ fontSize: F.sm, color: colors.statusDanger }}>
          {error}
        </Text>
      ) : null}

      {isModal ? (
        <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }} testID="task-reply-actions">
          {props.onCancel ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.cancel}
              disabled={pending}
              onPress={props.onCancel}
              style={{
                minHeight: taskControlHeight(mobile ? 44 : 32, scale),
                paddingHorizontal: mobile ? 18 : 14,
                justifyContent: "center",
                alignItems: "center",
                borderRadius: mobile ? 22 : 10,
                borderWidth: mobile ? 1 : 0,
                borderColor: colors.border,
                backgroundColor: mobile ? undefined : colors.surface2,
                opacity: pending ? 0.5 : 1,
              }}
            >
              <Text style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color: colors.foreground }}>{strings.cancel}</Text>
            </Pressable>
          ) : null}
          <Pressable
            testID="task-reply-send"
            accessibilityRole="button"
            accessibilityLabel={buttonLabel}
            accessibilityState={{ disabled, busy: pending }}
            disabled={disabled}
            onPress={() => void submit()}
            style={{
              minHeight: taskControlHeight(mobile ? 44 : 32, scale),
              paddingHorizontal: mobile ? 18 : 16,
              flexDirection: "row",
              gap: 6,
              justifyContent: "center",
              alignItems: "center",
              borderRadius: mobile ? 22 : 10,
              backgroundColor: sendBg,
              opacity: disabled ? 0.45 : 1,
            }}
          >
            {pending ? <ActivityIndicator size="small" color={sendFg} /> : <Icon name="Send" size={15} color={sendFg} />}
            <Text style={{ fontSize: F.base, lineHeight: HOST_LINE.base, fontWeight: "500", color: sendFg }}>{buttonLabel}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function TaskReplyDialog(props: {
  store: ReplyDialogStore;
  cardById(id: string): TaskCard | undefined;
  send(card: TaskCard, text: string, options?: TaskSendOptions): Promise<void>;
  onNotify?(message: string): void;
  theme: PluginTheme;
  language: TasksLanguage;
  compact?: boolean;
}) {
  const openState = useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
  const pending = useSyncExternalStore(
    props.store.subscribe,
    () => (openState ? props.store.isPending(openState.agentId) : false),
    () => (openState ? props.store.isPending(openState.agentId) : false),
  );
  if (!openState) return null;
  const card = props.cardById(openState.agentId);
  if (!card || !canReplyToCard(card)) return null;
  const strings = cardStrings(props.language);
  const tokens = taskTokens(props.theme);
  const mobile = Platform.OS !== "web";

  return (
    <Modal title={strings.reply.title} open onOpenChange={(open) => { if (!open && !pending) props.store.close(); }}>
      <Modal.Content contentContainerStyle={mobile ? { paddingHorizontal: SHEET_EDGE, paddingVertical: 12 } : undefined}>
        <TasksTypography theme={props.theme}>
          <View style={{ gap: 12 }} testID="task-reply-dialog">
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <StatusIcon kind={card.stoppedManually ? "stopped" : card.status} size={14} theme={props.theme} />
              <Text numberOfLines={2} style={{ flex: 1, fontSize: F.sm, fontWeight: "500", color: tokens.foregroundMuted }}>
                {card.title}
              </Text>
            </View>
            <TaskReplyComposer
              card={card}
              store={props.store}
              send={props.send}
              onNotify={props.onNotify}
              theme={props.theme}
              language={props.language}
              variant="modal"
              touch={props.compact}
              autoFocus
              onSent={() => props.store.close()}
              onCancel={() => props.store.close()}
            />
          </View>
        </TasksTypography>
      </Modal.Content>
    </Modal>
  );
}
