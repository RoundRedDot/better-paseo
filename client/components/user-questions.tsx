import { useContext, useState, type ReactNode } from "react";
import { View, Text, StyleSheet } from "react-native";
import { QuestionSelectionMark } from "./question-selection-mark";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { radiusV2, space } from "./theme-tokens";
import type { UserQuestion, UserQuestionData } from "../tools/user-questions";
import { SelectableText } from "../ui/prose-text";
import { TimelineToolbarContext, ToolbarGroup, TooltipAlignContext, ToolbarFoldButton } from "../ui/toolbar-button";
import { ToolPager } from "../ui/tool-pager";
import { AlwaysWrapPreview, HoverPreviewBody } from "../ui/hover-preview";
import { useEnhancerPreferences } from "../preferences";
import { TextZoomContext, zoomBlockMetrics } from "../ui/text-zoom";
import { toolbarLabel } from "../i18n/toolbar-strings";
import { TranslationGroup, translatedField, translationGroupState, type TranslationField, type TranslationFields } from "../translation/group";
import { InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, inlineTranslationText, useInlineTranslation, type InlineTranslationState } from "../translation/inline";

function selectedAnswerOptions(question: UserQuestion): string[] {
  const selected = question.selected ?? (question.answer !== undefined ? question.options.filter((option) =>
    question.answer === option.label || (question.multiSelect && question.answer?.split(", ").includes(option.label))).map((option) => option.label) : []);
  return selected.length > 0 && question.answer === selected.join(", ") ? selected : [];
}

function questionFields(data: UserQuestionData): TranslationField[] {
  const fields: TranslationField[] = [];
  data.questions.forEach((item, questionIndex) => {
    const add = (id: string, text: string) => fields.push({ id: `${questionIndex}:${id}`, text, kind: "tool_output" });
    add("question", item.question);
    if (item.header) add("header", item.header);
    item.options.forEach((option, i) => {
      add(`option-${i}`, option.label);
      if (option.description) add(`description-${i}`, option.description);
    });
    if (item.answer && !selectedAnswerOptions(item).length) add("answer", item.answer);
  });
  return fields;
}

/** What a timeline card's header draws for a question: its view switch and translate button. */
export interface UserQuestionView {
  raw: boolean;
  page: number;
  setPage(page: number): void;
  states: TranslationFields;
  rawTranslation?: InlineTranslationState;
  toggle: ReactNode;
  translate: ReactNode;
}

/**
 * The question's own state and translation group. A timeline card lifts the
 * controls this provides into its header, so the title and buttons share one
 * row instead of stacking a toolbar over the question body.
 */
export function UserQuestionsState({ questions: data, rawText, translationAgentId, tokens, children }: {
  translationAgentId?: string;
  questions: UserQuestionData;
  rawText?: string;
  tokens: ExtendedThemeTokens;
  children(view: UserQuestionView): ReactNode;
}) {
  const [raw, setRaw] = useState(false);
  const [page, setPage] = useState(0);
  const rawSource = rawText?.trim() ? rawText : "";
  const rawTranslationState = useInlineTranslation({
    agentId: rawSource ? translationAgentId : undefined,
    kind: "tool_output",
    text: rawSource,
    streaming: data.running,
  });
  const rawTranslation = translationAgentId && rawSource ? rawTranslationState : undefined;
  const fields = questionFields(data);
  return <TranslationGroup agentId={translationAgentId} fields={fields}>
    {(states) => {
      const activeTranslation = raw ? rawTranslation : translationGroupState(states);
      const toggle = <ToolbarFoldButton icon={raw ? "MessagesSquare" : "FileJson"} label={raw ? "Show questions" : "Show raw data"}
        checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />;
      const translate = activeTranslation ? <InlineTranslateButtonWithTokens state={activeTranslation} tokens={tokens} timeline testID="question-translate" /> : null;
      return <>{children({ raw, page, setPage, states, rawTranslation, toggle, translate })}</>;
    }}
  </TranslationGroup>;
}

/** A read-only question transcript; submitting answers belongs to the host. */
export function UserQuestions({ questions: data, tokens, rawBody, rawText, renderHeader, children, translationAgentId, view }: {
  translationAgentId?: string;
  questions: UserQuestionData;
  tokens: ExtendedThemeTokens;
  /** The call's raw view, or a builder receiving the translated raw text when plain text is translated. */
  rawBody: ReactNode | ((translatedText?: string) => ReactNode);
  /** Plain-text raw payload when the underlying call is prose rather than structured JSON. */
  rawText?: string;
  /** In a preview the pager stays at the left; the raw toggle and translate button join the copies on the right. */
  renderHeader?(controls: ReactNode, toggle: ReactNode, translate: ReactNode): ReactNode;
  /** Controls owned by the timeline card's header instead of the question body. */
  view?: UserQuestionView;
  children?: ReactNode;
}) {
  const content = (questionView: UserQuestionView, hoistControls: boolean) => <UserQuestionsContent
    questions={data} tokens={tokens} rawBody={rawBody} renderHeader={renderHeader} view={questionView} hoistControls={hoistControls}>
    {children}
  </UserQuestionsContent>;
  if (view) return content(view, true);
  return <UserQuestionsState questions={data} rawText={rawText} translationAgentId={translationAgentId} tokens={tokens}>
    {(state) => content(state, false)}
  </UserQuestionsState>;
}

function UserQuestionsContent({ questions: data, tokens, rawBody, renderHeader, children, view, hoistControls }: {
  questions: UserQuestionData;
  tokens: ExtendedThemeTokens;
  rawBody: ReactNode | ((translatedText?: string) => ReactNode);
  renderHeader?(controls: ReactNode, toggle: ReactNode, translate: ReactNode): ReactNode;
  view: UserQuestionView;
  hoistControls: boolean;
  children?: ReactNode;
}) {
  const raw = view.raw;
  const index = Math.min(view.page, data.questions.length - 1);
  const question = data.questions[index]!;
  const { language } = useEnhancerPreferences();
  const label = (value: string) => toolbarLabel(value, language);
  // In the details panel the text follows its text size (pinch, toolbar, badge).
  const block = zoomBlockMetrics(tokens.typography.block, useContext(TextZoomContext));
  const prose = { fontFamily: tokens.fontUi, fontSize: block.label.size, lineHeight: block.label.lineHeight, color: tokens.foreground };
  const meta = { fontFamily: tokens.fontUi, fontSize: block.meta.size, lineHeight: block.meta.lineHeight, color: tokens.foregroundMuted };
  const states = view.states;
  const group = translationGroupState(states);
  const translated = (id: string, text: string) => translatedField(states, `${index}:${id}`, text);
  const answerOptions = selectedAnswerOptions(question);
  const answer = answerOptions.length ? answerOptions.map((option) => {
    const optionIndex = question.options.findIndex((item) => item.label === option);
    return optionIndex < 0 ? option : translated(`option-${optionIndex}`, option);
  }).join(", ") : question.answer !== undefined ? translated("answer", question.answer) : undefined;
  const activeTranslation = raw ? view.rawTranslation : group;
  const translatedRawText = raw ? inlineTranslationText(view.rawTranslation) ?? undefined : undefined;
  const pager = !raw && data.questions.length > 1 ? <ToolPager subject="question" index={index}
    count={data.questions.length} onChange={view.setPage} tokens={tokens} /> : null;
  const pagerRow = pager ? <View style={styles.inlineRow}>
    <TooltipAlignContext.Provider value="start"><TimelineToolbarContext.Provider value>
      <ToolbarGroup style={styles.controls}>{pager}</ToolbarGroup>
    </TimelineToolbarContext.Provider></TooltipAlignContext.Provider>
  </View> : null;
  const inlineControls = <View style={styles.inlineRow}>
    {pager ?? <View />}
    <TooltipAlignContext.Provider value="end"><TimelineToolbarContext.Provider value>
      <ToolbarGroup style={styles.controls}>{view.toggle}{view.translate}</ToolbarGroup>
    </TimelineToolbarContext.Provider></TooltipAlignContext.Provider>
  </View>;
  const renderedRawBody = typeof rawBody === "function" ? rawBody(translatedRawText) : rawBody;
  const body = <>
    {activeTranslation ? <InlineTranslationNoticeWithTokens state={activeTranslation} tokens={tokens} /> : null}
    {raw ? renderedRawBody : <View testID="user-question" style={styles.question}>
      <View style={styles.heading}>
        {question.header ? <Text style={[meta, styles.header]}>{translated("header", question.header)}</Text> : null}
        <Text style={meta}>{label(question.options.length === 0 ? "Free text" : question.multiSelect ? "Select multiple" : "Select one")}</Text>
      </View>
      <SelectableText style={[prose, styles.title]}>{translated("question", question.question)}</SelectableText>
      {question.options.length > 0 ? <View style={styles.options}>
        {question.options.map((option, i) => {
          const selected = question.selected ? question.selected.includes(option.label) :
            question.answer === option.label || (question.multiSelect && question.answer?.split(", ").includes(option.label)) === true;
          return <View key={i} testID="user-question-option" accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            style={[styles.option, { borderColor: selected ? tokens.accent : tokens.v2.borderSubtle,
              backgroundColor: selected ? tokens.v2.surface2 : "transparent" }]}>
            <View style={styles.mark}>
              <QuestionSelectionMark multiSelect={question.multiSelect} selected={selected} size={16}
                accent={tokens.accent} accentForeground={tokens.accentForeground} muted={tokens.foregroundMuted} />
            </View>
            <View style={styles.optionText}>
              <SelectableText style={[prose, selected && styles.header]}>{translated(`option-${i}`, option.label)}</SelectableText>
              {option.description ? <SelectableText style={meta}>{translated(`description-${i}`, option.description)}</SelectableText> : null}
            </View>
          </View>;
        })}
      </View> : null}
      <View style={[styles.answer, { borderTopColor: tokens.v2.borderSubtle }]}>
        <Text style={meta}>{label("Answer")}</Text>
        <SelectableText style={question.answer !== undefined ? prose : meta}>
          {answer !== undefined ? answer : label(data.dismissed ? "Dismissed" : data.running ? "Waiting for answer…" : "No answer recorded")}
        </SelectableText>
      </View>
    </View>}
    {children}
  </>;
  return <AlwaysWrapPreview>
    {renderHeader ? renderHeader(pager, view.toggle, view.translate) : null}
    {renderHeader ? <HoverPreviewBody streaming={data.running}>{body}</HoverPreviewBody> : <>
      {hoistControls ? pagerRow : inlineControls}
      {body}
    </>}
  </AlwaysWrapPreview>;
}

const styles = StyleSheet.create({
  inlineRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, zIndex: 1 },
  // Raised over the question below, so a button's name can hang down across it.
  controls: { zIndex: 1 },

  question: { gap: space.md, minWidth: 0 },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  header: { fontWeight: "600", flexShrink: 1 },
  title: { fontWeight: "600" },
  options: { gap: space.xs },
  option: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, padding: space.sm,
    borderWidth: 1, borderRadius: radiusV2.block },
  mark: { paddingTop: 2 },
  optionText: { flex: 1, minWidth: 0, gap: 2 },
  answer: { gap: space.xs, borderTopWidth: 1, paddingTop: space.sm },
});
