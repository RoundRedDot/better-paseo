import React, { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CapsuleCells } from "./capsule-cells";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ExtendedThemeTokens } from "../components/theme-tokens";
import { FLOAT, floatPressed } from "./tokens/float";
import { unselectable } from "../components/selection";
import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { useCopy } from "./use-copy";
import { SelectionTranslationContext, selectionViewLoading, useSelectionTranslation, type SelectionTranslationScopeValue } from "../translation/selection";
import { SelectionTranslationPanel, TranslationSheet, TRANSLATE_ICON } from "../translation/ui";
import { useTranslationSettingsState } from "../translation/settings-store";
import { SpinnerRing } from "../tasks/cards/status-icon";

type Subject = "block" | "lines";

export function SelectionCapsule({ subject, text, tokens, dismiss }: {
  subject: Subject;
  text: string;
  tokens: ExtendedThemeTokens;
  dismiss(): void;
}) {
  const scope = useContext(SelectionTranslationContext);
  const settings = useTranslationSettingsState();
  // Off in settings hides Translate; any other state explains itself in the sheet.
  const translatable = scope !== null && !(settings.status === "ready" && !settings.values.enabled);
  const { copy } = useCopy();
  const { language } = useEnhancerPreferences();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const copyButton = (
    <Pressable accessibilityRole="button" accessibilityLabel={`Copy selected ${subject}`}
      onPress={() => { void copy(text, { feedback: "toast" }).then((ok) => { if (ok && mounted.current) dismiss(); }); }}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: floatPressed(tokens) }]}>
      <Icon name="Copy" size={FLOAT.iconSize} color={tokens.foregroundMuted} />
      <Text selectable={false} style={[unselectable, styles.label, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
        {toolbarLabel(subject === "block" ? "Copy selected" : "Copy", language)}
      </Text>
    </Pressable>
  );
  const frame = (...children: ReactNode[]) => (
    <View testID={subject === "block" ? "markdown-block-menu" : "preview-line-selection-menu"} style={[styles.menu, tokens.v2.elevation.overlay, {
      backgroundColor: tokens.surface0,
      borderColor: tokens.v2.border,
    }]}>
      <CapsuleCells tokens={tokens}>{children}</CapsuleCells>
    </View>
  );
  return translatable
    ? <TranslateAction subject={subject} scope={scope} text={text} tokens={tokens} dismiss={dismiss} copyButton={copyButton} frame={frame} />
    : frame(copyButton);
}

function TranslateAction({ subject, scope, text, tokens, dismiss, copyButton, frame }: {
  subject: Subject;
  scope: SelectionTranslationScopeValue;
  text: string;
  tokens: ExtendedThemeTokens;
  dismiss(): void;
  copyButton: ReactNode;
  frame(...children: ReactNode[]): ReactNode;
}) {
  const { language } = useEnhancerPreferences();
  const { view, start } = useSelectionTranslation(scope, text);
  const loading = selectionViewLoading(view);
  // Once shown, the sheet stays through Retry and closes with the selection.
  const [opened, setOpened] = useState(false);
  const sheet = view !== null && (opened || !loading);
  if (sheet && !opened) setOpened(true);
  if (sheet) {
    return <TranslationSheet close={dismiss}>
      <SelectionTranslationPanel original={text} view={view} tokens={tokens} onRetry={start} onClose={dismiss} sheet />
    </TranslationSheet>;
  }
  return frame(copyButton,
    <Pressable accessibilityRole="button" accessibilityLabel={`Translate selected ${subject}`} accessibilityState={{ busy: loading }}
      onPress={loading ? undefined : start}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: floatPressed(tokens) }]}>
      {loading ? <SpinnerRing size={FLOAT.iconSize} color={tokens.foregroundMuted} testID={`selected-${subject}-translate-spinner`} />
        : <Icon icon={TRANSLATE_ICON} size={FLOAT.iconSize} color={tokens.foregroundMuted} />}
      <Text selectable={false} style={[unselectable, styles.label, { color: tokens.foreground, fontFamily: tokens.fontUi }]}>
        {toolbarLabel("Translate", language)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The floating controls' frame (float.ts) at a touch target's height.
  menu: { height: FLOAT.touchHeight, borderWidth: 1, borderRadius: FLOAT.capsuleRadius, padding: FLOAT.inset, flexDirection: "row", gap: FLOAT.inset },
  // Sized by its icon and label: a `flex: 1` item in a frame sized by its
  // content shrinks to its minimum on iOS and Android, and the label spills out.
  button: { minWidth: 64, paddingHorizontal: 14, borderRadius: FLOAT.cellRadius, flexDirection: "row", gap: FLOAT.iconText, justifyContent: "center", alignItems: "center" },
  label: { fontSize: 13, fontWeight: "500" },
});
