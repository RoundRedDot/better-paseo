import React, { useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { usePaseo } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useThemeTokens, type ExtendedThemeTokens } from "../components/theme-tokens";
import { CopyOverflowContext, TimelineToolbarContext, ToolbarItem, ToolbarMetricsContext, TOOLBAR_METRICS, TooltipSideContext, useOverflowSlot } from "../ui/toolbar-button";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { resolveLanguage } from "../i18n/settings-strings";
import { useEnhancerPreferences } from "../preferences";
import { SelectionTranslationContext, selectionViewLoading, selectionViewMessage, selectionViewRetryable, selectionViewText, createSelectionTranslation, type SelectionTranslationView } from "./selection";
import { translationOffered, useTranslationSettingsState } from "./settings-store";
import { useTranslateCaller, type TranslationSourceKind } from "./store";
import { SHOW_ORIGINAL_ICON, TRANSLATE_ICON } from "./ui";
import { useHover } from "../ui/use-hover";
import { hoverFill } from "../tasks/hover-fill";
import { tipProps } from "../tasks/cards/card-hints";
import { SpinnerRing } from "../tasks/cards/status-icon";
import { MENU } from "../ui/menu/menu-model";

export type InlineTranslationState = { view: SelectionTranslationView | null; active: boolean; toggle(): void };

export function inlineTranslationLoading(state: InlineTranslationState | undefined): boolean {
  return Boolean(state?.active && selectionViewLoading(state.view));
}

export function inlineTranslationText(state: InlineTranslationState | undefined): string | null {
  return state?.active && state.view ? selectionViewText(state.view) || null : null;
}

export function inlineTranslationStreaming(state: InlineTranslationState | undefined): boolean {
  return inlineTranslationText(state) !== null && state?.view?.status === "running";
}

export function inlineTranslationPending(state: InlineTranslationState | undefined): boolean {
  return inlineTranslationLoading(state) && inlineTranslationText(state) === null;
}

export function MarkdownCardTranslation({ text, streaming, children }: {
  text: string;
  streaming: boolean;
  children(state?: InlineTranslationState): ReactNode;
}) {
  const scope = useContext(SelectionTranslationContext);
  const settings = useTranslationSettingsState();
  if (!scope) return <>{children()}</>;
  return <InlineTranslation agentId={scope.agentId} kind={scope.kind} text={text} streaming={streaming || scope.streaming}>
    {(state) => children(translationOffered(settings) ? state : undefined)}
  </InlineTranslation>;
}

export function InlineTranslation({ agentId, kind, text, streaming, initialActive = false, children }: {
  agentId: string; kind: TranslationSourceKind; text: string; streaming: boolean; initialActive?: boolean;
  children(state: InlineTranslationState): ReactNode;
}) {
  const translation = useInlineTranslation({ agentId, kind, text, streaming, initialActive });
  return <>{children(translation)}</>;
}

const subscribeIdle = () => () => {};
const readIdle = () => null;

export function useInlineTranslation({ agentId, kind, text, streaming, initialActive = false }: {
  agentId: string | undefined; kind: TranslationSourceKind; text: string; streaming: boolean; initialActive?: boolean;
}): InlineTranslationState {
  const caller = useTranslateCaller();
  const paseo = usePaseo();
  const translation = useMemo(() => agentId && text ? createSelectionTranslation({ agentId, kind, text, streaming, waitForStreaming: true, translator: caller,
    host: paseo ?? undefined }) : null, [agentId, kind, text, paseo]);
  useEffect(() => { translation?.setStreaming(streaming); }, [translation, streaming]);
  useEffect(() => { translation?.setTranslator(caller); }, [translation, caller]);
  useEffect(() => () => translation?.dispose(), [translation]);
  const view = useSyncExternalStore(translation?.subscribe ?? subscribeIdle, translation?.view ?? readIdle, translation?.view ?? readIdle);
  const [choice, setChoice] = useState({ translation, active: initialActive });
  useEffect(() => { if (initialActive) translation?.start(); }, []);
  const active = choice.translation === translation && choice.active;
  const stateRef = React.useRef({ translation, active, view });
  stateRef.current = { translation, active, view };
  const toggle = useMemo(() => () => {
    const current = stateRef.current;
    if (!current.active) {
      setChoice({ translation: current.translation, active: true });
      if (current.view?.status !== "done") current.translation?.start();
      return;
    }
    if (current.view && selectionViewRetryable(current.view) && current.view.status !== "done") {
      current.translation?.start();
      return;
    }
    setChoice({ translation: current.translation, active: false });
  }, []);
  return useMemo(() => ({ view, active, toggle }), [view, active, toggle]);
}

/** `action`: the hint's verb when there is nothing to retry or restore, "Translate" by default. */
export function InlineTranslateButton({ state, theme, testID, base, timeline = false, alignRight = false, size = 32, action }: { state: InlineTranslationState; theme: PluginTheme; testID: string; base?: string; timeline?: boolean; alignRight?: boolean; size?: number; action?: string }) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences);
  return <InlineTranslateButtonWithTokens state={state} tokens={tokens} testID={testID} base={base} timeline={timeline} alignRight={alignRight} size={size} action={action} />;
}

export function InlineTranslateButtonWithTokens({ state, tokens, testID, base, timeline = false, alignRight = false, size = 32, action = "Translate" }: { state: InlineTranslationState; tokens: ExtendedThemeTokens; testID: string; base?: string; timeline?: boolean; alignRight?: boolean; size?: number; action?: string }) {
  const settings = useTranslationSettingsState();
  const preferences = useEnhancerPreferences();
  const { hovered, hoverProps } = useHover();
  const toolbar = useContext(ToolbarMetricsContext);
  const iconSize = timeline ? toolbar.icon : TOOLBAR_METRICS.icon;
  const inToolbar = useContext(TimelineToolbarContext);
  const off = settings.status === "ready" && !settings.values.enabled;
  // While the translation is shown, the button restores the original, and its
  // glyph says so; otherwise it translates (or retries) with the translate mark.
  const showingTranslation = state.active && state.view?.status === "done";
  const loading = inlineTranslationLoading(state);
  const label = showingTranslation ? (resolveLanguage(preferences.language ?? "system") === "zh" ? "显示原文" : "Show original") : state.active && state.view && selectionViewRetryable(state.view) ? toolbarLabel("Retry", preferences.language) : toolbarLabel(action, preferences.language);
  // In the details toolbar it folds into "⋯" with the copies when the row is full.
  const foldable = useContext(CopyOverflowContext) !== null && timeline && !off;
  const shows = useOverflowSlot(!foldable ? null : {
    label, text: undefined, kind: "translate",
    icon: loading ? "translate-loading" : showingTranslation ? "translate-original" : "translate",
    leading: loading ? <SpinnerRing size={MENU.icon} color={tokens.foregroundMuted} />
      : <Icon icon={showingTranslation ? SHOW_ORIGINAL_ICON : TRANSLATE_ICON} size={MENU.icon} color={tokens.foregroundMuted} />,
    copy: () => { if (!loading) state.toggle(); },
  });
  if (off || !shows) return null;
  const glyph = (color: string) => loading
    ? <SpinnerRing size={iconSize} color={color} testID={`${testID}-spinner`} />
    : showingTranslation
      ? <Icon icon={SHOW_ORIGINAL_ICON} size={iconSize} color={color} />
      : <Icon icon={TRANSLATE_ICON} size={iconSize} color={color} />;
  const icon = glyph(tokens.foregroundMuted);
  if (timeline) {
    const button = <ToolbarItem testID={testID} label={label} tokens={tokens} timelineAction busy={loading}
      align={inToolbar ? undefined : "end"}
      onPress={() => { if (!loading) state.toggle(); }}>
      {({ hovered: over }) => <View pointerEvents="none" testID={`${testID}-fill`}>{over ? glyph(tokens.foreground) : icon}</View>}
    </ToolbarItem>;
    if (inToolbar && !alignRight) return button;
    return <View style={{ width: size, height: size, alignItems: alignRight ? "flex-end" : "center", justifyContent: "center" }}>
      <TooltipSideContext.Provider value="auto">{button}</TooltipSideContext.Provider>
    </View>;
  }
  return <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID} hitSlop={6} {...tipProps(label)} {...hoverProps}
    onPress={(event) => { event.stopPropagation(); state.toggle(); }}
    style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
    {({ pressed }) => <View pointerEvents="none" testID={`${testID}-fill`} style={{ width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: hoverFill(base ?? tokens.surface0, tokens.foreground, hovered, pressed, "transparent") }}>{icon}</View>}
  </Pressable>;
}

export function InlineTranslationNotice({ state, theme }: { state: InlineTranslationState; theme: PluginTheme }) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme, preferences);
  return <InlineTranslationNoticeWithTokens state={state} tokens={tokens} />;
}

export function InlineTranslationNoticeWithTokens({ state, tokens }: { state: InlineTranslationState; tokens: ExtendedThemeTokens }) {
  const preferences = useEnhancerPreferences();
  if (!state.active || !state.view || selectionViewLoading(state.view)) return null;
  const message = selectionViewMessage(state.view);
  if (!message) return null;
  return <View style={{ paddingHorizontal: 6, paddingTop: 4, flexDirection: "row", alignItems: "center", gap: 6 }}><Text testID="inline-translation-status" style={{ color: tokens.foregroundMuted, fontSize: 12 }}>{toolbarLabel(message, preferences.language)}{state.view.status === "error" ? `: ${state.view.error}` : ""}</Text></View>;
}

