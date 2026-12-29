import { pluginRoot } from "../../components/focus-ring";
import { SHEET_SURFACE_INSET, SHEET_SURFACE_PADDING, sheetButtonStyle, sheetFooterStyle } from "../../ui/tokens/sheet";
import { canRename, remoteRename, remotePlugin } from "../actions/card-actions";
import { remoteCard, type TaskCard } from "../model";
import React, { useMemo, useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { useRpc } from "../../debug/use-rpc";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { tasksRenameRpc } from "../../../shared/tasks-rpc";
import { TaskText as Text, TasksTypography, HOST_FONT as F, HOST_LINE, taskControlHeight, useTasksFontScale } from "../typography";
import type { cardStrings } from "./strings";
import { useTitleUpdateControl, useTitleUpdateState } from "../actions/title-update";
import { useRevealedTitle } from "./title-reveal";
import { SpinnerRing } from "./status-icon";

export function TaskRenameDialog(props: {
  card?: TaskCard;
  agentId: string;
  title: string;
  strings: ReturnType<typeof cardStrings>;
  theme: PluginTheme;
  canAutoTitle?: boolean;
  autoTitlePending?: boolean;
  blockedReason?: string;
  autoTitleBlockedReason?: string;
  onClose(): void;
}) {
  const rename = useRpc(tasksRenameRpc);
  const localPreview = useTitleUpdateControl(usePaseo(), "preview");
  const remote = props.card && remoteCard(props.card);
  const renameOnHost = useMemo(() => props.card && remoteRename(props.card), [props.card]);
  const plugin = remotePlugin(props.card?.host);
  const preview = useMemo(() => remote ? plugin?.preview() : localPreview, [remote, plugin, localPreview]);
  const generated = useTitleUpdateState(preview, props.agentId);
  const [title, setTitle] = useState(props.title);
  const [contentHeight, setContentHeight] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const generatedTitle = generated.state === "running" ? generated.text?.replace(/\s+/g, " ").trim() || undefined : generated.state === "done" ? generated.title : undefined;
  const revealedTitle = useRevealedTitle(generatedTitle ?? props.title, generatedTitle !== undefined);
  const generating = generated.state === "running" || generated.state === "done" && revealedTitle !== generated.title;
  useEffect(() => {
    if (generatedTitle !== undefined && revealedTitle) setTitle(revealedTitle);
  }, [generatedTitle, revealedTitle]);
  useEffect(() => {
    if (generated.state === "error") setError(props.strings.autoTitleFailed(generated.error));
  }, [generated, props.strings]);
  const scale = useTasksFontScale();
  const mobile = Platform.OS !== "web";
  const InputContainer = mobile ? ScrollView : View;
  const colors = props.theme.colors;
  const inputLineHeight = Math.round(HOST_LINE.base * scale);
  const disabled = (remote ? !renameOnHost : props.card && !canRename(props.card)) || !!props.blockedReason || pending || generating || !title.trim() || title.trim() === props.title;
  const autoDisabled = !!props.blockedReason || !!props.autoTitleBlockedReason || pending || generating || props.autoTitlePending === true;
  const save = async () => {
    if (saving.current || disabled || (remote && !renameOnHost)) return;
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      const result = renameOnHost
        ? await renameOnHost(title.trim())
        : await rename({ agentId: props.agentId, title: title.trim() });
      if (!result.ok) {
        setError(props.strings.renameFailed(result.error ?? "Unknown error."));
        return;
      }
      props.onClose();
    } catch (failure) {
      setError(props.strings.renameFailed(failure instanceof Error ? failure.message : String(failure)));
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  const automatic = props.canAutoTitle && preview ? (
    <Pressable testID="task-rename-auto-title" accessibilityRole="button" accessibilityLabel={props.strings.generateTitle}
      accessibilityState={{ disabled: autoDisabled, busy: generating || props.autoTitlePending === true }} disabled={autoDisabled}
      onPress={() => {
        if (saving.current || autoDisabled) return;
        setError(null);
        preview.start(props.agentId);
      }}
      style={mobile ? { ...sheetButtonStyle({ grow: false, minHeight: taskControlHeight(44, scale), accent: colors.accent, surface2: colors.surface2 }), opacity: autoDisabled ? 0.5 : 1 } : { minHeight: taskControlHeight(32, scale), paddingHorizontal: 12, flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 12, backgroundColor: colors.surface2, opacity: autoDisabled ? 0.5 : 1 }}>
      {generating ? <SpinnerRing size={18} color={colors.foreground} testID="task-rename-title-loading" /> : <Icon name="Sparkles" size={18} color={colors.foreground} />}
      <Text style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color: colors.foreground }}>{props.strings.generateTitle}</Text>
    </Pressable>
  ) : null;
  return (
    <Modal title={props.strings.renameTitle} open onOpenChange={(open) => { if (!open && !saving.current) props.onClose(); }}>
      <Modal.Content scrollable={!mobile} contentContainerStyle={mobile ? { flex: 1, minHeight: 0, paddingHorizontal: 0, paddingTop: 0, paddingBottom: 16, gap: 0 } : undefined}>
        <TasksTypography theme={props.theme}>
          <View {...pluginRoot} style={mobile ? { flex: 1, minHeight: 0 } : { gap: 16 }} testID="task-rename-dialog">
            <InputContainer {...(mobile ? { style: { flex: 1 }, contentContainerStyle: { flexGrow: 1, paddingVertical: 16, paddingHorizontal: SHEET_SURFACE_INSET, gap: 16 }, keyboardShouldPersistTaps: "handled" as const } : { style: { gap: 16 } })}>
              <TextInput
              testID="task-rename-input"
              accessibilityLabel={props.strings.titleLabel}
              value={title}
              multiline
              scrollEnabled={mobile}
              onContentSizeChange={Platform.OS === "web" ? (event) => setContentHeight(event.nativeEvent.contentSize.height) : undefined}
              onChangeText={(value) => { setTitle(value); setError(null); }}
              editable={!props.blockedReason && !pending && !generating}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              submitBehavior="submit"
              onSubmitEditing={() => void save()}
              style={{ width: "100%", minHeight: taskControlHeight(44, scale), height: Platform.OS === "web" ? Math.max(taskControlHeight(44, scale), contentHeight) : undefined, ...(mobile ? { flex: 1, textAlignVertical: "top" as const } : { textAlignVertical: "center" as const }), lineHeight: inputLineHeight, includeFontPadding: false, paddingHorizontal: mobile ? SHEET_SURFACE_PADDING : 12, paddingVertical: Math.max(10, (taskControlHeight(44, scale) - inputLineHeight - 2) / 2), borderWidth: 1, borderRadius: 8, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0, fontSize: Math.round(F.base * scale) }}
            />
              {error ? <Text accessibilityRole="alert" style={{ fontSize: F.sm, color: colors.statusDanger, paddingHorizontal: mobile ? SHEET_SURFACE_PADDING : 0 }}>{error}</Text> : null}
              {props.blockedReason || props.autoTitleBlockedReason ? <Text accessibilityRole="alert" testID="task-rename-unavailable" style={{ fontSize: F.sm, color: colors.statusWarning, paddingHorizontal: mobile ? SHEET_SURFACE_PADDING : 0 }}>{props.blockedReason ?? props.autoTitleBlockedReason}</Text> : null}
            </InputContainer>
            <View testID="task-rename-actions" style={mobile ? sheetFooterStyle(colors.surface2) : { flexDirection: "row", gap: 8 }}>
              {!mobile ? automatic : null}
              <Pressable accessibilityRole="button" accessibilityLabel={props.strings.cancelTitle} disabled={pending} onPress={props.onClose}
                style={mobile ? { ...sheetButtonStyle({ grow: false, minHeight: taskControlHeight(44, scale), accent: colors.accent, surface2: colors.surface2 }), opacity: pending ? 0.5 : 1 } : { minHeight: taskControlHeight(32, scale), paddingHorizontal: 12, flex: 1, justifyContent: "center", alignItems: "center", borderRadius: 12, backgroundColor: colors.surface2, opacity: pending ? 0.5 : 1 }}>
                <Text style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color: colors.foreground }}>{props.strings.cancelTitle}</Text>
              </Pressable>
              <Pressable testID="task-rename-save" accessibilityRole="button" accessibilityLabel={props.strings.saveTitle} accessibilityState={{ disabled, busy: pending }} disabled={disabled} onPress={() => void save()}
                style={mobile ? { ...sheetButtonStyle({ primary: true, minHeight: taskControlHeight(44, scale), accent: colors.accent, surface2: colors.surface2 }), opacity: disabled ? 0.5 : 1 } : { minHeight: taskControlHeight(32, scale), paddingHorizontal: 12, flex: 1, justifyContent: "center", alignItems: "center", borderRadius: 12, backgroundColor: colors.accent, opacity: disabled ? 0.5 : 1 }}>
                <Text style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color: colors.accentForeground }}>{pending ? props.strings.savingTitle : props.strings.saveTitle}</Text>
              </Pressable>
              {mobile ? automatic : null}
            </View>
          </View>
        </TasksTypography>
      </Modal.Content>
    </Modal>
  );
}
