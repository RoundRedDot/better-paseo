import React, { useState } from "react";
import { Text, View } from "react-native";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { useEnhancerPreferences } from "../../../preferences";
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
export function parseFeishuDecision(source: string): Decision | null {
  let value: unknown;
  try {
    value = JSON.parse(source);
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
  return <View style={timelineCardSurface(tokens)}>
    <TimelineCardToolbar title={toolbarLabel(title, language)} tokens={tokens} height={CODE_HEADER_HEIGHT}>
      <ToolbarFoldButton timelineAction icon={raw ? "MessagesSquare" : "FileJson"} label={raw ? "Show questions" : "Show raw data"}
        checked={raw} onPress={() => setRaw((value) => !value)} tokens={tokens} />
      <ToolbarCopyButton timelineAction label="Copy code" tokens={tokens} text={source} />
    </TimelineCardToolbar>
    <View style={{ paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm }}>
      {raw ? <SyntaxHighlightBlock code={source} language="json" tokens={tokens} compact={context.metrics.codeCompact} bare embedded /> : <>
        <SelectableText style={styles.paragraph}>{decision.question}</SelectableText>
        <View style={[styles.listBlock, { borderTopWidth: 1, borderTopColor: tokens.v2.borderSubtle, paddingTop: space.sm }]}>
          {decision.options.map((option, index) => <View key={option} style={styles.listRow}>
            <Text style={styles.markerOrdered}>{`${index + 1}.`}</Text>
            <SelectableText style={[styles.paragraph, { flex: 1 }]}>{option}</SelectableText>
          </View>)}
        </View>
      </>}
    </View>
  </View>;
}
