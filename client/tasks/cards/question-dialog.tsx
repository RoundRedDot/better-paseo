import { canWriteBoard } from "../board/access";
import { pluginRoot } from "../../components/focus-ring";
import { SHEET_EDGE, SHEET_SURFACE_BLEED, sheetFooterStyle, sheetIconRowInset } from "../../ui/tokens/sheet";
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { questionRequestKey, type QuestionDialogState, type QuestionDialogStore } from "../actions/question-dialog";
import { hostKeyOf, openOnHost, remoteCard, sameHost, type TaskCard, type TaskHost } from "../model";
import { cardApi } from "../data/route-owner";
import { questionAnswers, questionDraftSupported, questionFormSupported, questionTextInput } from "../question-form";
import { TaskText as Text, TasksTypography, HOST_FONT as F, HOST_LINE, taskControlHeight, useTasksFontScale } from "../typography";
import { cardStrings } from "./strings";
import type { TasksLanguage } from "../i18n";
import { ProjectIcon } from "./project-icon";
import { StatusIcon } from "./status-icon";
import { agentPillColors, BrandMark, branchPillColors, hostPillColors, neutralPillColors } from "./brand-mark";
import { taskTokens, type TaskTokens } from "./tokens";
import { DEFAULT_HOST_BADGE } from "../board/host-badges";
import { useQuestionContext, type QuestionContext } from "../data/question-context";
import { QuestionContextNote } from "./question-context-note";
import { QuestionSelectionMark } from "../../components/question-selection-mark";
import { HoverControl, inlineTextStyle } from "../hover-control";
import { BoardTips, tipProps } from "./card-hints";
import { branchHint, hintLines, hostHint } from "./pill-hints";
import { liftStyle, scaleStyle, surfaceLift } from "./surface-lift";
import { webTransition } from "./action-style";
import { useHover } from "../../ui/use-hover";
import { hoverFill } from "../hover-fill";
import { useCopy } from "../../ui/use-copy";
import { toolbarLabel } from "../../i18n/toolbar-strings";
import { PreferenceSyncSlot } from "../../state/preference-sync-slot";
import { TranslationSettingsParentCloseContext } from "../../translation/navigation";
import { selectionColorProps } from "../../components/text-selection";
import { TranslationGroup, translatedField, translationGroupState, type TranslationField } from "../../translation/group";
import { InlineTranslateButton, InlineTranslationNotice } from "../../translation/inline";

export function TaskQuestionDialog(props: {
  store: QuestionDialogStore;
  cardById(id: string): TaskCard | undefined;
  /** The question's exact task on its host (`hostKeyOf`), matching `subagentParentId` (`null` for real tasks, parent id for subagents). */
  cardOn?(id: string, host: string | null, subagentParentId?: string | null): TaskCard | undefined;
  submit(state: QuestionDialogState): Promise<void>;
  theme: PluginTheme;
  language: TasksLanguage;
  compact?: boolean;
  onOpen?(id: string, via?: TaskHost): void;
  cards?: TaskCard[];
  /** Reads the latest committed list of asking cards after an async submit completes (so closed questions are skipped). */
  latestCards?(): readonly TaskCard[] | undefined;
  /** Reads the agent's note above the question; none without it. */
  paseo?: Parameters<typeof useQuestionContext>[0];
}) {
  const key = useSyncExternalStore(props.store.subscribe, () => props.store.get()?.key, () => props.store.get()?.key);
  if (!key) return null;
  const state = props.store.get();
  const cards = props.cards ?? [];
  const index = cards.findIndex((card) => card.id === state?.agentId && sameHost(card, state) && (card.subagent ? (card.parent?.id ?? "") : null) === (state?.subagentParentId ?? null));
  const paged = cards.length > 1 && index >= 0;
  return <Modal title={cardStrings(props.language).questions.title} open onOpenChange={(open) => { if (!open) props.store.close(); }}>
    <Modal.Content scrollable={false} contentContainerStyle={{ flex: 1, minHeight: 0, padding: 0, gap: 0 }}>
      {/* Compact secondary bar directly under the host Modal header, aligned to the sheet's content line. */}
      {paged ? <View {...pluginRoot} testID="task-question-card-pager" style={{ minHeight: QUESTION_CARD_STEP.height, flexDirection: "row", alignItems: "center", paddingHorizontal: sheetIconRowInset(QUESTION_CARD_STEP) }}>
        <HoverControl base={props.theme.colors.surface0} foreground={props.theme.colors.foreground} testID="task-question-previous-card" accessibilityRole="button" accessibilityLabel={props.language === "zh" ? "上一个任务" : "Previous task"} disabled={index === 0 || state?.pending} onPress={() => props.store.open(cards[index - 1]!)} hitSlop={4} style={{ width: QUESTION_CARD_STEP.button, height: QUESTION_CARD_STEP.height, borderRadius: 8, alignItems: "center", justifyContent: "center", opacity: index === 0 || state?.pending ? 0.35 : 1 }}><Icon name="ChevronLeft" size={QUESTION_CARD_STEP.icon} color={props.theme.colors.foreground} /></HoverControl>
        <Text style={{ flex: 1, textAlign: "center", fontSize: F.sm, color: props.theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] }}>{props.language === "zh" ? `任务 ${index + 1} / ${cards.length}` : `Task ${index + 1} / ${cards.length}`}</Text>
        <HoverControl base={props.theme.colors.surface0} foreground={props.theme.colors.foreground} testID="task-question-next-card" accessibilityRole="button" accessibilityLabel={props.language === "zh" ? "下一个任务" : "Next task"} disabled={index === cards.length - 1 || state?.pending} onPress={() => props.store.open(cards[index + 1]!)} hitSlop={4} style={{ width: QUESTION_CARD_STEP.button, height: QUESTION_CARD_STEP.height, borderRadius: 8, alignItems: "center", justifyContent: "center", opacity: index === cards.length - 1 || state?.pending ? 0.35 : 1 }}><Icon name="ChevronRight" size={QUESTION_CARD_STEP.icon} color={props.theme.colors.foreground} /></HoverControl>
      </View> : null}
      <TranslationSettingsParentCloseContext.Provider value={props.store.close}>
        <PreferenceSyncSlot />
        <QuestionDialogContent key={key} {...props} requestKey={key} paged={paged} />
      </TranslationSettingsParentCloseContext.Provider>
    </Modal.Content>
  </Modal>;
}

function QuestionDialogContent(props: Parameters<typeof TaskQuestionDialog>[0] & { requestKey: string; paged: boolean }) {
  const state = useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
  if (!state || state.key !== props.requestKey) return null;
  return <QuestionDialogBody {...props} state={state} />;
}

export function TaskInlineQuestions(props: { card: TaskCard; source: QuestionDialogStore; submit(state: QuestionDialogState): Promise<void>; theme: PluginTheme; language: TasksLanguage; compact?: boolean;
  /** The agent's note, read by the details; left out when the details already show it as the latest reply. */
  context?: { context: QuestionContext; retry(): void } | null }) {
  const key = questionRequestKey(props.card);
  const store = useMemo(() => {
    const next = props.source.fork();
    next.open(props.card);
    return next;
  }, [key, props.source]);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!state) return null;
  return <QuestionDialogBody key={key} store={store} state={state} cardById={() => props.card} submit={props.submit} theme={props.theme} language={props.language} compact={props.compact} context={props.context} inline />;
}

const QUESTION_CARD_STEP = { button: 36, height: 32, icon: 18 } as const;

/** How far the Open button's 28 pt circle reaches past its 16 pt arrow: it overlaps the card's padding by this much. */
const OPEN_INSET = 6;

/**
 * A pill on the dialog's card, as the board card's copy pills (`task-card.tsx`
 * `CopyPill`) behave: it lifts under the pointer, presses in, and a press copies
 * what it shows. A filled pill lifts by its shadow; an outlined one also steps
 * its line up.
 */
function DialogPill(props: { tokens: TaskTokens; language: TasksLanguage; copy: { text: string; toast: string }; tip?: string; outline?: string; accessibilityLabel: string; testID: string; style: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const { hovered, hoverProps } = useHover();
  const { copy } = useCopy();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={toolbarLabel(props.copy.toast, props.language)}
      onPress={() => void copy(props.copy.text, { label: props.copy.toast, feedback: "toast" })}
      {...hoverProps}
      {...tipProps(props.tip)}
      testID={props.testID}
      style={({ pressed }) => {
        const lift = surfaceLift(hovered, pressed);
        return [
          { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 99, maxWidth: "100%" },
          props.outline ? { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4 } : null,
          props.style,
          liftStyle(props.tokens, lift, props.outline ? { border: props.outline } : { hued: true }),
          scaleStyle(lift.scale),
          webTransition,
        ];
      }}
    >
      {props.children}
    </Pressable>
  );
}

/** The board card's host pill (`task-card.tsx` `HostPill`) in the dialog's pill style: Paseo's colour, icon and name, outlined while offline. */
function QuestionHostPill(props: { host: TaskHost; tokens: TaskTokens; meta: { fontSize: number; lineHeight: number }; strings: ReturnType<typeof cardStrings>; language: TasksLanguage }) {
  const { host, tokens, meta } = props;
  const scale = useTasksFontScale();
  const badge = host.badge ?? DEFAULT_HOST_BADGE;
  if (badge.display === "hidden") return null;
  const colors = host.online ? hostPillColors(tokens, badge.color) ?? neutralPillColors(tokens) : null;
  const color = colors?.text ?? tokens.foregroundMuted;
  const named = badge.display === "name";
  // An icon alone sits in a circle as tall as the text pills beside it.
  const side = Math.round(meta.lineHeight * scale) + 10;
  return (
    <DialogPill
      tokens={tokens}
      language={props.language}
      copy={{ text: host.label, toast: "Copy host name" }}
      tip={hostHint(host, props.strings)}
      outline={colors ? undefined : tokens.card.pillBorder}
      testID="task-question-host"
      accessibilityLabel={host.online ? host.label : `${host.label} ${props.strings.hostOffline}`}
      style={[
        { backgroundColor: colors ? colors.background : "transparent" },
        named || !host.online ? null : { width: side, height: side, paddingHorizontal: 0, paddingVertical: 0, justifyContent: "center" },
      ]}
    >
      <Icon name={badge.glyph} size={14} color={colors?.icon ?? color} />
      {named ? <Text numberOfLines={1} ellipsizeMode="middle" style={[meta, { color, flexShrink: 1, minWidth: 0 }]}>{host.label}</Text> : null}
      {host.online ? null : <Text numberOfLines={1} style={[meta, { color, flexShrink: 0 }]}>{props.strings.hostOffline}</Text>}
    </DialogPill>
  );
}

function QuestionDialogBody(props: Parameters<typeof TaskQuestionDialog>[0] & { state: QuestionDialogState; inline?: boolean; paged?: boolean; context?: { context: QuestionContext; retry(): void } | null }) {
  const state = props.state;
  // A same-id card of another host or a different real/subagent identity is not this question's: no title, translation or Open from it.
  const targetSubParent = state.subagentParentId ?? null;
  const found = props.cardOn ? props.cardOn(state.agentId, hostKeyOf(state), targetSubParent) : props.cardById(state.agentId);
  const card = found && sameHost(found, state) && (found.subagent ? (found.parent?.id ?? "") : null) === targetSubParent ? found : undefined;
  // Translations run on this plugin's server, which knows its own host's agents only.
  const translationAgentId = card && !remoteCard(card) ? card.subagent ? card.parent?.id : card.id : undefined;
  // The dialog reads the note itself, from the daemon that runs the agent; the details pass theirs in.
  // The host it was opened for, even once its card has left the board or a same-id card of another host took its place.
  const owner = card ?? { id: state.agentId, host: state.host };
  const ownContext = useQuestionContext(props.inline || !props.paseo ? undefined : cardApi(props.paseo, owner), state.agentId, state.permission);
  const note = props.inline ? props.context : ownContext;
  const [index, setIndex] = useState(0);
  const [inputFocused, setInputFocused] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tipRoot = useRef<View>(null);
  const revealInput = useCallback(() => {
    if (Platform.OS !== "web") scroll.current?.scrollToEnd({ animated: true });
  }, []);
  const selectQuestion = (next: number) => { setInputFocused(false); setIndex(next); };
  const words = cardStrings(props.language).questions;
  const colors = props.theme.colors;
  const scale = useTasksFontScale();
  const questions = state.permission.questions;
  const stale = !card || questionRequestKey(card) !== state.key;
  const supported = questionFormSupported(questions, card?.provider ?? "", state.permission.name);
  const draftSupported = !questions || questionDraftSupported(questions, state.draft, card?.provider ?? "", state.permission.name);
  const disabled = state.pending || state.submitted || stale || !supported || !canWriteBoard(card?.host);
  const answered = questions?.map((q, i) => !!questionAnswers([q], { selections: { 0: state.draft.selections[i] ?? [] }, texts: { 0: state.draft.texts[i] ?? "" } })) ?? [];
  const allAnswered = answered.length > 0 && answered.every(Boolean);
  const canSubmit = !disabled && draftSupported && allAnswered;
  const multiple = (questions?.length ?? 0) > 1;
  const canAdvance = !disabled && multiple && !allAnswered;
  const tokens = taskTokens(props.theme);
  const strings = cardStrings(props.language);
  const modelHint = card ? hintLines(
    strings.hint.pair(strings.hint.model, [card.providerLabel, card.modelLabel].filter(Boolean).join(" ")),
    card.thinkingLabel && strings.hint.pair(strings.hint.thinking, card.thinkingLabel),
  ) : undefined;
  const agent = card ? agentPillColors(tokens, card.provider) : neutralPillColors(tokens);
  const branch = branchPillColors(tokens);
  const prose = { fontSize: F.base, lineHeight: HOST_LINE.base, color: colors.foreground };
  const meta = { fontSize: F.sm, lineHeight: HOST_LINE.smRead, color: colors.foregroundMuted };
  // In a phone sheet the text sits on the content line and its surfaces (the card, options, the field) reach past it.
  const sheet = !props.inline && Platform.OS !== "web";
  const bleed = sheet ? SHEET_SURFACE_BLEED : null;
  const content = <>
            {card && !props.inline ? <View testID="task-question-context" style={{ padding: 12, ...bleed, gap: 8, borderRadius: 10, borderWidth: 1, borderColor: tokens.card.border, backgroundColor: tokens.card.background, boxShadow: tokens.card.shadow }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><ProjectIcon hostId={card.host?.id} location={card.location} size={16} /><Text numberOfLines={1} style={[meta, { flex: 1 }]}>{[card.location.projectName, card.location.workspaceTitle ?? card.location.workspaceName].filter(Boolean).join(" › ")}</Text>
                {props.onOpen ? <HoverControl base={colors.surface0} foreground={colors.foreground} testID="task-question-open" accessibilityRole="button" accessibilityLabel={cardStrings(props.language).openTab} onPress={() => openOnHost(card.id, card, props.onOpen)} style={{ width: 28, height: 28, marginVertical: -OPEN_INSET, marginRight: -OPEN_INSET, alignItems: "center", justifyContent: "center", borderWidth: 1, borderRadius: 14, borderColor: "transparent" }}><Icon name="ArrowUpRight" size={16} color={colors.foregroundMuted} /></HoverControl> : null}
              </View>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}><StatusIcon kind={card.status} size={16} height={HOST_LINE.base} theme={props.theme} animated={false} /><Text selectable {...selectionColorProps()} style={[prose, { flex: 1, fontWeight: "600" }]}>{card.title}</Text></View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {card.host ? <QuestionHostPill host={card.host} tokens={tokens} meta={meta} strings={strings} language={props.language} /> : null}
                <DialogPill tokens={tokens} language={props.language} copy={card.modelLabel ? { text: card.modelLabel, toast: "Copy model name" } : { text: card.providerLabel, toast: "Copy agent" }} tip={modelHint} testID="task-question-model" accessibilityLabel={[card.providerLabel, card.modelLabel, card.thinkingLabel].filter(Boolean).join(" ")} style={{ backgroundColor: agent.background }}><BrandMark hostId={card.host?.id} provider={card.provider} size={14} tokens={tokens} /><Text style={[meta, { color: agent.text }]}>{[card.providerLabel, card.modelLabel, card.thinkingLabel].filter(Boolean).join(" · ")}</Text></DialogPill>
                {card.location.branch ? <DialogPill tokens={tokens} language={props.language} copy={{ text: card.location.branch, toast: "Copy branch name" }} tip={branchHint(card.location, strings)} testID="task-question-branch" accessibilityLabel={card.location.branch} style={{ backgroundColor: branch.background }}><Icon name="GitBranch" size={14} color={branch.icon} /><Text style={[meta, { color: branch.text }]}>{card.location.branch}</Text></DialogPill> : null}
              </View>
            </View> : null}
            {note ? <QuestionContextNote read={note} theme={props.theme} language={props.language} compact={props.compact} translationAgentId={translationAgentId} provider={card?.provider} foreign={hostKeyOf(state) !== null} remoteHostId={hostKeyOf(state) ?? undefined} agentId={state.agentId} cwd={state.cwd ?? card?.location.cwd} /> : null}
            {/* Tabs switch questions; on a phone the footer has no room for the count, so it ends the tab row instead. */}
            {multiple ? <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexShrink: 1 }}>
              {/* The details' segmented track (`detail-cards.tsx` `DetailTabBar`): an outlined pill, the picked tab filled. */}
              <View accessibilityRole="tablist" testID="task-question-tabs" style={{ flexDirection: "row", padding: 2, gap: 2, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: tokens.card.pillBorder }}>
                {questions!.map((_, i) => <QuestionTab key={i} index={i} selected={i === index} answered={answered[i] === true} label={words.question(i + 1)} tokens={tokens} touch={Platform.OS !== "web"} onPress={() => selectQuestion(i)} />)}
              </View>
            </ScrollView>
              {props.compact ? <Text testID="task-question-answer-count" numberOfLines={1} style={[meta, { marginLeft: "auto", flexShrink: 0 }]}>{words.answered(answered.filter(Boolean).length, answered.length)}</Text> : null}
            </View> : null}
            {questions ? <TranslationGroup key={state.key} agentId={translationAgentId} fields={questionTranslationFields(questions)}>{(translations) => {
              const group = translationGroupState(translations);
              const translated = (id: string, text: string) => translatedField(translations, `${index}:${id}`, text);
              return questions.map((q, i) => i !== index ? null : <View key={i} testID="task-question-field" style={{ gap: 10 }}>
              <View style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 28 }}>
                  <Text style={[meta, { flex: 1 }]}>{q.header ? translated("header", q.header) : q.header} · {q.options.length ? q.multiSelect ? words.multiple : words.single : words.text}</Text>
                  {group ? <InlineTranslateButton state={group} theme={props.theme} base={colors.surface0} testID="task-question-translate" /> : null}
                </View>
                {group ? <InlineTranslationNotice state={group} theme={props.theme} /> : null}
              </View>
              <Text selectable {...selectionColorProps()} style={[prose, { fontWeight: "600" }]}>{translated("question", q.question)}</Text>
              {q.options.map((option, optionIndex) => {
                const checked = state.draft.selections[index]?.includes(optionIndex) === true;
                return <HoverControl base={checked ? colors.surface2 : colors.surface0} foreground={colors.foreground} rest={checked ? colors.surface2 : colors.surface0} key={optionIndex} testID={`task-question-option-${index}-${optionIndex}`} accessibilityRole={q.multiSelect ? "checkbox" : "radio"}
                  accessibilityLabel={option.label} accessibilityState={{ checked, disabled }} disabled={disabled}
                  onPress={() => {
                    const previous = state.draft.selections[index] ?? [];
                    props.store.change({ selections: { ...state.draft.selections, [index]: q.multiSelect ? checked ? previous.filter((value) => value !== optionIndex) : [...previous, optionIndex] : checked ? [] : [optionIndex] },
                      texts: q.multiSelect ? state.draft.texts : { ...state.draft.texts, [index]: "" } });
                  }}
                  style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12, ...bleed, minHeight: taskControlHeight(44, scale), borderWidth: 1, borderRadius: 8, borderColor: checked ? colors.accent : colors.border, backgroundColor: checked ? colors.surface2 : colors.surface0, opacity: disabled ? 0.6 : 1 }}>
                  <View style={{ paddingTop: 2 }}><QuestionSelectionMark multiSelect={q.multiSelect} selected={checked} size={18} accent={colors.accent} accentForeground={colors.accentForeground} muted={colors.foregroundMuted} /></View>
                  <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                    <Text style={prose}>{translated(`option-${optionIndex}`, option.label)}</Text>
                    {option.description ? <Text style={meta}>{translated(`description-${optionIndex}`, option.description)}</Text> : null}
                    {option.preview ? <QuestionPreview text={option.preview} language={props.language} color={colors.foreground} accent={colors.accent} background={checked ? colors.surface2 : colors.surface0} /> : null}
                  </View>
                </HoverControl>;
              })}
              {questionTextInput(q) ? <QuestionTextInput testID={`task-question-input-${index}`} accessibilityLabel={q.question} placeholder={q.placeholder ?? (q.options.length ? words.other : words.text)}
                value={state.draft.texts[index] ?? ""} editable={!disabled} secureTextEntry={q.isSecret} multiline={!q.isSecret}
                placeholderTextColor={colors.foregroundMuted} borderColor={colors.border} focusColor={colors.foregroundMuted}
                minHeight={taskControlHeight(44, scale)} resizeLabel={words.resize} wrapStyle={bleed ? { marginHorizontal: bleed.marginHorizontal } : undefined}
                onFocusChange={setInputFocused} onReveal={revealInput}
                autoCorrect={!q.isSecret} autoCapitalize="none"
                onChangeText={(value) => props.store.change({ texts: { ...state.draft.texts, [index]: value }, selections: q.multiSelect ? state.draft.selections : { ...state.draft.selections, [index]: [] } })}
                style={{ borderWidth: 1, borderRadius: 8, backgroundColor: colors.surface0, color: colors.foreground,
                  fontSize: Math.round(F.base * scale), lineHeight: Math.round(HOST_LINE.base * scale), padding: 12, ...(!q.isSecret ? { paddingRight: 24 } : null),
                  ...(bleed ? { paddingHorizontal: bleed.paddingHorizontal } : null), textAlignVertical: "top" }} /> : null}
              {q.allowEmpty && q.options.length === 0 ? <Text style={meta}>{words.optional}</Text> : null}
            </View>);
            }}</TranslationGroup> : null}
            {!questions ? <Text selectable {...selectionColorProps()} style={prose}>{state.permission.summary ?? state.permission.title}</Text> : null}
            {stale || !supported ? <Text accessibilityRole="alert" style={[meta, { color: colors.statusWarning }]}>{stale ? words.changed : words.unsupported}</Text> : null}
            {!draftSupported ? <Text accessibilityRole="alert" style={[meta, { color: colors.statusWarning }]}>{words.codexComma}</Text> : null}
            {state.error ? <Text accessibilityRole="alert" style={[meta, { color: colors.statusDanger }]}>{words.failed(state.error)}</Text> : null}
            {state.submitted ? <Text accessibilityLiveRegion="polite" style={prose}>{words.sent}</Text> : null}
          </>;
  return <TasksTypography theme={props.theme}>
        <View {...pluginRoot} ref={tipRoot} testID="task-question-dialog" style={props.inline ? undefined : { flex: 1, minHeight: 0 }}>
          {props.inline ? <View style={{ padding: 16, gap: 20 }}>{content}</View> : <ScrollView ref={scroll} onLayout={() => { if (inputFocused) revealInput(); }} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 16, paddingHorizontal: SHEET_EDGE, paddingTop: props.paged ? 2 : 16, gap: 20 }} keyboardShouldPersistTaps="handled">{content}</ScrollView>}

          <View testID="task-question-actions" style={sheet ? { ...sheetFooterStyle(colors.surface2), flexWrap: "wrap", paddingBottom: 16 } : { flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 16, borderTopWidth: 1, borderTopColor: colors.border }}>
            {multiple && !props.compact ? <Text testID="task-question-answer-count" style={[meta, { alignSelf: "center", marginRight: "auto" }]}>{words.answered(answered.filter(Boolean).length, answered.length)}</Text> : null}
            <HoverControl base={colors.surface2} foreground={colors.foreground} rest={colors.surface2} {...tipProps(state.submitted ? words.close : cardStrings(props.language).cancelTitle)} testID="task-question-close" accessibilityRole="button" disabled={state.pending} onPress={props.inline ? props.store.reset : props.store.close}
              style={{ ...(props.compact ? { flexGrow: 1, flexBasis: 0 } : { marginLeft: "auto" }), minWidth: 100, minHeight: taskControlHeight(44, scale), padding: 12, borderRadius: sheet ? 999 : 8, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface2 }}>
              <Text style={prose}>{state.submitted ? words.close : cardStrings(props.language).cancelTitle}</Text>
            </HoverControl>
            {!state.submitted ? <HoverControl base={colors.accent} foreground={colors.foreground} rest={colors.accent} {...tipProps(canAdvance ? words.next : words.submit)} testID="task-question-submit" accessibilityRole="button" accessibilityState={{ disabled: !(canSubmit || canAdvance), busy: state.pending }} disabled={!(canSubmit || canAdvance)}
              onPress={() => { if (canAdvance) { const next = answered.findIndex((value, i) => i > index && !value); selectQuestion(next < 0 ? answered.findIndex((value) => !value) : next); return; } void props.store.submit(props.submit, props.latestCards ?? props.cards); }}
              style={{ ...(props.compact ? { flexGrow: 1, flexBasis: 0 } : {}), minWidth: 100, minHeight: taskControlHeight(44, scale), padding: 12, borderRadius: sheet ? 999 : 8, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, opacity: canSubmit || canAdvance ? 1 : 0.5 }}>
              {state.pending ? <ActivityIndicator color={colors.accentForeground} /> : <Text style={[prose, { color: colors.accentForeground }]}>{canAdvance ? words.next : words.submit}</Text>}
            </HoverControl> : null}
          </View>
          {/* The sheet sits outside the board, where the board's tips do not reach; an inline form is on the board. */}
          {props.inline ? null : <BoardTips root={tipRoot} theme={props.theme} color={colors.foreground} />}
        </View>
      </TasksTypography>;
}

/** One question's tab, drawn as the details' tabs (`detail-cards.tsx` `DetailTab`); an answered question carries a check. */
function QuestionTab(props: { index: number; selected: boolean; answered: boolean; label: string; tokens: TaskTokens; touch: boolean; onPress(): void }) {
  const scale = useTasksFontScale();
  const { hovered, hoverProps } = useHover();
  const color = props.selected ? props.tokens.foreground : props.tokens.foregroundMuted;
  return (
    <Pressable
      {...hoverProps}
      testID={`task-question-tab-${props.index}`}
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      style={({ pressed }) => {
        const base = props.selected ? props.tokens.card.segmentOn : props.tokens.card.background;
        return { height: taskControlHeight(props.touch ? 30 : 28, scale), minWidth: 64, paddingHorizontal: 12, borderRadius: 999, backgroundColor: hoverFill(base, props.tokens.foreground, hovered, pressed, props.selected ? base : "transparent"), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 };
      }}
    >
      <Text numberOfLines={1} style={{ fontSize: props.touch ? F.sm : F.base, fontWeight: props.selected ? "600" : "500", color }}>{props.label}</Text>
      {props.answered ? <Icon name="Check" size={props.touch ? 12 : 14} color={color} /> : null}
    </Pressable>
  );
}

/** Every question's prose, one request each, so a translation stays tied to its field; answers keep the original labels. */
function questionTranslationFields(questions: NonNullable<QuestionDialogState["permission"]["questions"]>): TranslationField[] {
  const fields: TranslationField[] = [];
  questions.forEach((item, questionIndex) => {
    const add = (id: string, text: string | undefined) => { if (text?.trim()) fields.push({ id: `${questionIndex}:${id}`, text, kind: "tool_output" }); };
    add("header", item.header);
    add("question", item.question);
    item.options.forEach((option, i) => {
      add(`option-${i}`, option.label);
      add(`description-${i}`, option.description);
    });
  });
  return fields;
}

const RESIZE_STEP = 40;

function QuestionTextInput({ borderColor, focusColor, minHeight, resizeLabel, wrapStyle, onFocusChange, onReveal, style, ...props }: React.ComponentProps<typeof TextInput> & {
  borderColor: string; focusColor: string; minHeight: number; resizeLabel: string; wrapStyle?: StyleProp<ViewStyle>; onFocusChange(focused: boolean): void; onReveal(): void;
}) {
  const [focused, setFocused] = useState(false);
  // Undefined until the user drags: the field keeps its natural height until then.
  const [height, setHeight] = useState<number>();
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const measured = useRef(minHeight);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const maxHeight = Math.max(minHeight, Math.round(useWindowDimensions().height * 0.6));
  const clamp = (value: number) => Math.min(maxHeight, Math.max(minHeight, Math.round(value)));
  useEffect(() => {
    if (!focused || Platform.OS === "web") return;
    const subscription = Keyboard.addListener("keyboardDidHide", () => {
      input.current?.blur();
      setFocused(false);
      onFocusChange(false);
    });
    const shown = Keyboard.addListener("keyboardDidShow", onReveal);
    return () => { subscription.remove(); shown.remove(); };
  }, [focused, onFocusChange, onReveal]);
  const testID = props.testID;
  return <View style={wrapStyle}>
    <TextInput {...props} ref={input} onFocus={() => { setFocused(true); onFocusChange(true); onReveal(); }} onBlur={() => { setFocused(false); onFocusChange(false); }}
      onLayout={(event) => { measured.current = event.nativeEvent.layout.height; }}
      style={[style, { minHeight }, height === undefined ? null : { height }, Platform.OS === "web" ? { outlineStyle: "none" } as object : null, { borderColor: focused ? focusColor : borderColor }]} />
    {props.multiline ? <View testID={testID ? `${testID}-resize` : undefined} accessible accessibilityRole="adjustable" accessibilityLabel={resizeLabel} hitSlop={8}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        const delta = event.nativeEvent.actionName === "increment" ? RESIZE_STEP : event.nativeEvent.actionName === "decrement" ? -RESIZE_STEP : 0;
        if (delta) setHeight(clamp((height ?? measured.current) + delta));
      }}
      onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => { drag.current = { y: event.nativeEvent.pageY, height: height ?? measured.current }; }}
      onResponderMove={(event) => {
        const start = drag.current;
        const y = event.nativeEvent.pageY;
        if (start) setHeight(clamp(start.height + y - start.y));
      }}
      onResponderRelease={() => { drag.current = null; }} onResponderTerminate={() => { drag.current = null; }}
      style={[{ position: "absolute", right: 1, bottom: 1, width: 22, height: 22, alignItems: "center", justifyContent: "center" },
        Platform.OS === "web" ? { cursor: "ns-resize", userSelect: "none" } as object : null]}>
      <View pointerEvents="none" style={{ width: 10, height: 10, alignItems: "center", justifyContent: "center", gap: 3, transform: [{ rotate: "-45deg" }] }}>
        <View style={{ width: 10, height: 1.5, borderRadius: 1, backgroundColor: focusColor }} />
        <View style={{ width: 5, height: 1.5, borderRadius: 1, backgroundColor: focusColor }} />
      </View>
    </View> : null}
  </View>;
}

function QuestionPreview({ text, language, color, accent, background }: { text: string; language: TasksLanguage; color: string; accent: string; background: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 240 || text.split("\n").length > 4;
  const words = cardStrings(language).questions;
  return <View style={{ gap: 4 }}>
    <Text testID="task-question-preview" numberOfLines={long && !expanded ? 4 : undefined} style={{ fontSize: F.base, lineHeight: HOST_LINE.base, color }}>{text}</Text>
    {long ? <HoverControl base={background} foreground={color} testID="task-question-preview-toggle" accessibilityRole="button" accessibilityState={{ expanded }}
      onPress={(event) => { event.stopPropagation(); setExpanded(!expanded); }} style={{ ...inlineTextStyle, alignSelf: "flex-start", paddingVertical: 4, marginVertical: 0 }}>
      <Text style={{ fontSize: F.sm, lineHeight: HOST_LINE.smRead, color: accent }}>{expanded ? words.collapsePreview : words.expandPreview}</Text>
    </HoverControl> : null}
  </View>;
}
