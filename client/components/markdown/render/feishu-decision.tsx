import React, { useContext, useState } from "react";
import { Text, View } from "react-native";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../../preferences";
import { TranslationGroup, translatedField, translationGroupState } from "../../../translation/group";
import { InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens } from "../../../translation/inline";
import { SelectionTranslationContext } from "../../../translation/selection";
import { useTranslationSettingsState } from "../../../translation/settings-store";
import type { Tokens } from "../../../vendor/marked";
import { fenceClosed } from "./text";
import { SelectableText } from "../../../ui/prose-text";
import { TimelineCardToolbar, timelineCardSurface } from "../../../ui/timeline-card";
import { ToolbarCopyButton, ToolbarFoldButton } from "../../../ui/toolbar-button";
import { CODE_HEADER_HEIGHT, SyntaxHighlightBlock } from "../../syntax-highlight";
import { space } from "../../theme-tokens";
import type { RenderContext } from "./context";

interface Decision {
  question: string;
  options: string[];
  ownerOnly: boolean;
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

export function FeishuDecisionCard({ decision, source, context }: {
  decision: Decision;
  source: string;
  context: RenderContext;
}) {
  const { tokens, styles } = context;
  const { language } = useEnhancerPreferences();
  const [raw, setRaw] = useState(false);
  const title = decision.ownerOnly ? "Feishu · Owner only" : "Feishu · Single choice";
  const scope = useContext(SelectionTranslationContext);
  const settings = useTranslationSettingsState();
  const enabled = settings.status === "ready" && settings.values.enabled;
  const fields = scope ? [
    { id: "question", text: decision.question, kind: scope.kind, streaming: scope.streaming },
    ...decision.options.map((text, index) => ({ id: `option-${index}`, text, kind: scope.kind, streaming: scope.streaming })),
  ] : [];
  return <TranslationGroup agentId={enabled ? scope?.agentId : undefined} fields={fields}>
    {(states) => {
      const group = raw ? undefined : translationGroupState(states);
      return <View style={timelineCardSurface(tokens)}>
        <TimelineCardToolbar title={toolbarLabel(title, language)} tokens={tokens} height={CODE_HEADER_HEIGHT}>
          <ToolbarFoldButton timelineAction icon={raw ? "MessagesSquare" : "FileJson"} label={raw ? "Show questions" : "Show raw data"}
            checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />
          <ToolbarCopyButton timelineAction label="Copy code" tokens={tokens} text={source} />
          {group ? <InlineTranslateButtonWithTokens timeline state={group} tokens={tokens} testID="feishu-decision-translate" /> : null}
        </TimelineCardToolbar>
        <View style={{ paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm }}>
          {raw ? <SyntaxHighlightBlock code={source} language="json" tokens={tokens} compact={context.metrics.codeCompact} bare embedded /> : <>
            {group ? <InlineTranslationNoticeWithTokens state={group} tokens={tokens} /> : null}
            <SelectableText style={styles.paragraph}>{translatedField(states, "question", decision.question)}</SelectableText>
            <View style={[styles.listBlock, { borderTopWidth: 1, borderTopColor: tokens.v2.borderSubtle, paddingTop: space.sm }]}>
              {decision.options.map((option, index) => <View key={option} style={styles.listRow}>
                <Text style={styles.markerOrdered}>{`${index + 1}.`}</Text>
                <SelectableText style={[styles.paragraph, { flex: 1 }]}>{translatedField(states, `option-${index}`, option)}</SelectableText>
              </View>)}
            </View>
          </>}
        </View>
      </View>;
    }}
  </TranslationGroup>;
}
