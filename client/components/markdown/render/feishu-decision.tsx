import React, { useContext, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon as HostIcon, useToast } from "@getpaseo/plugin/client/ui";
import type { SettingsLanguagePreference } from "../../../i18n/settings-strings";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../../preferences";
import { readableOn } from "../../../tasks/cards/tokens";
import { TranslationGroup, translatedField, translationGroupState } from "../../../translation/group";
import { InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens } from "../../../translation/inline";
import { SelectionTranslationContext } from "../../../translation/selection";
import { translationOffered, useTranslationSettingsState } from "../../../translation/settings-store";
import { ChatComposerContext, NoComposerContext, composerQuoteText } from "../../../ui/chat-composer";
import { contentTextProps, contentTextStyle } from "../../../ui/content-text";
import { SelectableText } from "../../../ui/prose-text";
import { TimelineCardToolbar } from "../../../ui/timeline-card";
import { TYPE } from "../../../ui/tokens/typography";
import { ToolbarCopyButton, ToolbarFoldButton } from "../../../ui/toolbar-button";
import { useCopy } from "../../../ui/use-copy";
import { useHover } from "../../../ui/use-hover";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import type { Tokens } from "../../../vendor/marked";
import { BrandMark } from "../../glyph";
import { QuestionSelectionMark } from "../../question-selection-mark";
import { unselectable } from "../../selection";
import { insertIntoComposer } from "../../selection-actions";
import { CODE_HEADER_HEIGHT, SyntaxHighlightBlock } from "../../syntax-highlight";
import { mix, mixBorder, radiusV2, space, type ExtendedThemeTokens } from "../../theme-tokens";
import type { RenderContext } from "./context";
import { fenceClosed } from "./text";

interface Decision {
  question: string;
  options: string[];
  ownerOnly: boolean;
}

const FEISHU_MARK_LIGHT = "#5179b0";
const FEISHU_MARK_DARK = "#7ba1d5";
// Sentence delimiters preceding the final question: "。", "！", "？", ".", "!", "?", or "\n".
const PROMPT_SPLIT = /[\u3002\uff01\uff1f.!?\n]/;

/**
 * Splits a multi-sentence Feishu decision text into leading context and the
 * final question sentence when it ends with `?` or `？`. Single-sentence
 * questions stay whole as the bold prompt.
 */
export function splitFeishuQuestion(question: string): { context: string | null; prompt: string } {
  const trimmed = question.trim();
  if (!/[?\uff1f][)"'\u201d\u2019\uff09\u300d\u300f\u3011]*$/.test(trimmed)) {
    return { context: null, prompt: trimmed };
  }
  const core = trimmed.replace(/[?\uff1f][)"'\u201d\u2019\uff09\u300d\u300f\u3011]*$/, "");
  let cut = -1;
  for (let i = core.length - 1; i >= 0; i--) {
    if (PROMPT_SPLIT.test(core[i]!)) {
      cut = i;
      break;
    }
  }
  if (cut < 0) return { context: null, prompt: trimmed };
  const lead = trimmed.slice(0, cut + 1).trim();
  const tail = trimmed.slice(cut + 1).trim();
  if (!lead || !tail) return { context: null, prompt: trimmed };
  return { context: lead, prompt: tail };
}

// Match the bridge's single-choice limits. Invalid blocks stay visible as code.
export function parseFeishuDecision(token: Tokens.Code): Decision | null {
  if (token.lang !== "feishu-decision" || !fenceClosed(token.raw)) return null;
  let value: unknown;
  try {
    value = JSON.parse(token.text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || !("question" in value) || !("options" in value)) return null;
  const question = typeof value.question === "string" ? value.question.trim() : "";
  if (!question || [...question].length > 1000) return null;
  const ownerOnly = "owner_only" in value ? value.owner_only : true;
  if (typeof ownerOnly !== "boolean") return null;
  if (!Array.isArray(value.options) || value.options.length < 2 || value.options.length > 4) return null;
  const options: string[] = [];
  for (const item of value.options) {
    const label = typeof item === "string" ? item.trim() : "";
    if (!label || /[\r\n]/.test(label) || [...label].length > 40 || options.includes(label)) return null;
    options.push(label);
  }
  return { question, options, ownerOnly };
}

function FeishuDecisionOption({ label, selected, touch, tokens, fontFamily, fontSize, lineHeight, language, onPress }: {
  label: string;
  selected: boolean;
  touch: boolean;
  tokens: ExtendedThemeTokens;
  fontFamily: string | undefined;
  fontSize: number;
  lineHeight: number;
  language: SettingsLanguagePreference;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  const restBg = tokens.isDark ? mix(tokens.v2.surface1, tokens.foreground, 0.03) : tokens.v2.surface0;
  const hoverBg = mix(restBg, tokens.foreground, tokens.isDark ? 0.07 : 0.045);
  const pressBg = mix(restBg, tokens.foreground, tokens.isDark ? 0.11 : 0.08);
  const selectedBg = mix(tokens.isDark ? tokens.v2.surface1 : tokens.v2.surface0, tokens.accent, tokens.isDark ? 0.16 : 0.1);
  const selectedBorder = mixBorder(tokens.v2.border, tokens.accent, tokens.isDark ? 0.58 : 0.52);
  const hoverBorder = mixBorder(tokens.v2.border, tokens.foregroundMuted, 0.35);
  const accentText = readableOn(tokens.accent, [selectedBg, restBg, tokens.v2.surface1], tokens.foreground);
  const showCue = selected || (!touch && hovered);

  return (
    <Pressable
      testID="feishu-decision-option"
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected, checked: selected }}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: touch ? 44 : 40,
        paddingHorizontal: touch ? 12 : 11,
        paddingVertical: touch ? 10 : 9,
        borderRadius: radiusV2.block,
        borderWidth: 1,
        borderColor: selected ? selectedBorder : hovered || pressed ? hoverBorder : tokens.v2.border,
        backgroundColor: selected ? selectedBg : pressed ? pressBg : hovered ? hoverBg : restBg,
      })}
    >
      <QuestionSelectionMark multiSelect={false} selected={selected} size={16}
        accent={tokens.accent} accentForeground={tokens.accentForeground} muted={tokens.foregroundMuted} />
      <Text selectable={false} {...contentTextProps()} style={[{
        flex: 1,
        minWidth: 0,
        fontFamily,
        fontSize,
        lineHeight,
        fontWeight: selected ? "600" : "400",
        color: tokens.foreground,
      }, contentTextStyle()]}>{label}</Text>
      {showCue ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <HostIcon name={selected ? "Check" : "CornerDownRight"} size={13} color={selected ? accentText : tokens.foregroundMuted} />
          <Text selectable={false} style={[unselectable, {
            fontFamily: tokens.fontUi,
            fontSize: TYPE.caption.size,
            lineHeight: TYPE.caption.lineHeight,
            fontWeight: selected ? "500" : "400",
            color: selected ? accentText : tokens.foregroundMuted,
          }]}>{toolbarLabel(selected ? "Filled" : "Fill reply", language)}</Text>
        </View>
      ) : (
        <HostIcon name="CornerDownRight" size={13} color={tokens.foregroundMuted} />
      )}
    </Pressable>
  );
}

export function FeishuDecisionCard({ decision, source, context }: {
  decision: Decision;
  source: string;
  context: RenderContext;
}) {
  const { tokens, metrics } = context;
  const { language } = useEnhancerPreferences();
  const bodyFont = metrics.mono ? tokens.fontMono : tokens.fontUi;
  const promptSize = metrics.bodySize;
  const promptLineHeight = metrics.bodyLineHeight;
  const secondarySize = metrics.cellSize;
  const secondaryLineHeight = metrics.cellLineHeight;
  const [raw, setRaw] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const cardRef = useRef<View>(null);
  const composer = useContext(ChatComposerContext);
  const noComposer = useContext(NoComposerContext);
  const toast = useToast();
  const { copy } = useCopy();
  const capabilities = useInputCapabilities(context.metrics.codeCompact);
  const touch = capabilities.touch || Platform.OS !== "web";
  const scope = useContext(SelectionTranslationContext);
  const settings = useTranslationSettingsState();
  const enabled = translationOffered(settings);
  const fields = scope ? [
    { id: "question", text: decision.question, kind: scope.kind, streaming: scope.streaming },
    ...decision.options.map((text, index) => ({ id: `option-${index}`, text, kind: scope.kind, streaming: scope.streaming })),
  ] : [];
  const feishuInk = mix(tokens.isDark ? FEISHU_MARK_DARK : FEISHU_MARK_LIGHT, tokens.foreground, tokens.isDark ? 0.18 : 0.25);

  const chooseOption = (index: number, optionText: string) => {
    setSelectedIndex(index);
    const from = cardRef.current as unknown as Element | null;
    const added = !noComposer && (Platform.OS === "web"
      ? insertIntoComposer(optionText, from, false)
      : composer?.appendText(composerQuoteText(optionText)) ?? false);
    if (added) toast.show(toolbarLabel("Added to the message box", language));
    else void copy(optionText, { feedback: "toast", label: toolbarLabel("Copy choice", language) });
  };

  const ownerBadge = decision.ownerOnly ? (
    <View testID="feishu-decision-owner-badge" style={{
      height: 20,
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      borderRadius: radiusV2.pill,
      borderWidth: 1,
      borderColor: tokens.warningBorder,
      backgroundColor: tokens.warningBg,
    }}>
      <HostIcon name="Lock" size={11} color={tokens.warning} />
      <Text selectable={false} numberOfLines={1} style={[unselectable, {
        fontFamily: tokens.fontUi,
        fontSize: TYPE.caption.size,
        lineHeight: TYPE.caption.lineHeight,
        fontWeight: "500",
        color: tokens.warning,
      }]}>{toolbarLabel("Owner only", language)}</Text>
    </View>
  ) : null;

  return (
    <TranslationGroup agentId={enabled ? scope?.agentId : undefined} fields={fields}>
      {(states) => {
        const group = raw ? undefined : translationGroupState(states);
        const questionText = translatedField(states, "question", decision.question);
        const split = splitFeishuQuestion(questionText);
        return (
          <View ref={cardRef} testID="feishu-decision-card" style={{
            borderRadius: radiusV2.card,
            borderWidth: 1,
            borderColor: tokens.v2.border,
            backgroundColor: tokens.v2.surface1,
            ...(Platform.OS === "web" ? { maxWidth: 560 } : null),
          }}>
            <TimelineCardToolbar
              title={toolbarLabel("Feishu · Single choice", language)}
              leading={<BrandMark id="brand:feishu" size={14} color={feishuInk} />}
              badge={ownerBadge}
              tokens={tokens}
              height={CODE_HEADER_HEIGHT + 2}
            >
              <ToolbarFoldButton timelineAction icon={raw ? "MessagesSquare" : "FileJson"} label={raw ? "Show questions" : "Show raw data"}
                checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />
              <ToolbarCopyButton timelineAction label="Copy code" tokens={tokens} text={source} />
              {group ? <InlineTranslateButtonWithTokens timeline state={group} tokens={tokens} testID="feishu-decision-translate" /> : null}
            </TimelineCardToolbar>
            <View style={{ paddingHorizontal: space.md, paddingTop: 2, paddingBottom: space.md, gap: 10 }}>
              {raw ? (
                <SyntaxHighlightBlock code={source} language="json" tokens={tokens} compact={context.metrics.codeCompact} bare embedded />
              ) : (
                <>
                  {group ? <InlineTranslationNoticeWithTokens state={group} tokens={tokens} /> : null}
                  <View style={{ gap: 4 }}>
                    {split.context ? (
                      <SelectableText {...contentTextProps()} style={[{
                        fontFamily: bodyFont,
                        fontSize: secondarySize,
                        lineHeight: secondaryLineHeight,
                        color: tokens.foregroundMuted,
                      }, contentTextStyle()]}>{split.context}</SelectableText>
                    ) : null}
                    <SelectableText {...contentTextProps()} style={[{
                      fontFamily: bodyFont,
                      fontSize: promptSize,
                      lineHeight: promptLineHeight,
                      fontWeight: "600",
                      color: tokens.foreground,
                    }, contentTextStyle()]}>{split.prompt}</SelectableText>
                  </View>
                  <View accessibilityRole="radiogroup" accessibilityLabel={split.prompt} style={{ gap: 6 }}>
                    {decision.options.map((option, index) => {
                      const shownOption = translatedField(states, `option-${index}`, option);
                      return (
                        <FeishuDecisionOption
                          key={option}
                          label={shownOption}
                          selected={selectedIndex === index}
                          touch={touch}
                          tokens={tokens}
                          fontFamily={bodyFont}
                          fontSize={secondarySize}
                          lineHeight={secondaryLineHeight}
                          language={language}
                          onPress={() => chooseOption(index, option)}
                        />
                      );
                    })}
                  </View>
                </>
              )}
            </View>
          </View>
        );
      }}
    </TranslationGroup>
  );
}
