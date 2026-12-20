import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEnhancerPreferences } from "../../../preferences";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { ProseSpan, ProseText } from "../../../ui/prose-text";
import { PathText } from "../../../ui/path-text";
import type { Token } from "../../../vendor/marked";
import type { CodexToken } from "../codex";
import type { RenderContext } from "./context";
import { MarkdownProse } from "./prose";
import { CodexFileGroup, CodexFollowups, CodexThreadNote, CodexWritingCard } from "./codex-cards";
import {
  BROWSER_CARD_PADDING,
  BROWSER_ICON_BOX,
  BROWSER_LABEL_LINE_DROP,
  BROWSER_LABEL_SIZE_DROP,
  BROWSER_TITLE_LINE_DROP,
} from "./codex-metrics";
import { timelineCardSurface } from "../../../ui/timeline-card";
import { TimelineToolbarContext } from "../../../ui/toolbar-button";
import { inlineTranslationText, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, MarkdownCardTranslation, type InlineTranslationState } from "../../../translation/inline";

const ARTIFACT_KINDS_ZH: Record<string, string> = {
  document: "文档", spreadsheet: "电子表格", presentation: "演示文稿", image: "图片", file: "文件",
};

export function CodexBlock({ token, context, renderBody, renderTokens, open = false }: {
  token: CodexToken;
  context: RenderContext;
  renderBody(body: string): React.ReactNode;
  /** A writing block's own tokens, drawn as Markdown. */
  renderTokens?(tokens: Token[], key: string): React.ReactNode;
  open?: boolean;
}) {
  const { tokens, metrics } = context;
  const { language } = useEnhancerPreferences();
  const zh = resolveLanguage(language) === "zh";
  const [expanded, setExpanded] = useState(false);
  const textStyle = { color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: metrics.bodySize, lineHeight: metrics.bodyLineHeight };
  const muted = { ...textStyle, color: tokens.foregroundMuted, fontSize: metrics.bodySize - 1 };
  const artifact = token.attrs.artifact_kind;
  const artifactLabel = artifact && zh ? ARTIFACT_KINDS_ZH[artifact] ?? artifact : artifact;
  const timeline = context.replyGutter !== undefined;
  const card = timeline ? timelineCardSurface(tokens) : { borderWidth: 1, borderColor: tokens.v2.border, borderRadius: 6, overflow: "hidden" as const };
  if (token.kind === "browser") {
    const title = token.attrs.title ?? "";
    const label = zh ? "浏览器操作已结束" : "Browser operation ended";
    return <View testID="codex-browser" accessibilityLabel={`${label}: ${title}`}
      style={[card, { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 12, paddingVertical: BROWSER_CARD_PADDING },
        !timeline && { alignSelf: "flex-start", maxWidth: "100%" }]}>
      <View testID="codex-browser-icon" style={{ width: BROWSER_ICON_BOX, height: BROWSER_ICON_BOX, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: tokens.v2.surface2 }}>
        <Icon name="AppWindow" size={15} color={tokens.foregroundMuted} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text selectable={false} style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi,
          fontSize: metrics.bodySize - BROWSER_LABEL_SIZE_DROP, lineHeight: metrics.bodyLineHeight - BROWSER_LABEL_LINE_DROP, fontWeight: "500" }}>
          {label}
        </Text>
        <ProseText style={[textStyle, { lineHeight: metrics.bodyLineHeight - BROWSER_TITLE_LINE_DROP, fontWeight: "500" }]}>{title}</ProseText>
      </View>
    </View>;
  }
  if (token.kind === "memory") return <View testID="codex-memory" style={{ gap: 8 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 }}>
      <Icon name="History" size={15} color={tokens.foregroundMuted} />
      <Text style={muted}>{zh ? `参考了 ${token.entries!.length} 条记忆` : `${token.entries!.length} memory references`}</Text>
      <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={tokens.foregroundMuted} />
    </Pressable>
    {expanded ? <View style={{ backgroundColor: tokens.v2.surface1, borderRadius: 6, padding: 12, gap: 10 }}>
      {token.entries!.map((entry, index) => <View key={index} style={{ gap: 2 }}><MarkdownProse context={context} style={textStyle} text={entry.note} /><MarkdownProse context={context} style={muted} text={entry.source} /></View>)}
    </View> : null}
  </View>;
  if (token.kind === "template") return <View testID="codex-template" style={[card, { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 }, !timeline && { alignSelf: "flex-start", maxWidth: "100%" }]}>
    <Icon name="LayoutTemplate" size={16} color={tokens.foregroundMuted} />
    <ProseText style={[textStyle, { flexShrink: 1 }]}>{token.attrs.display_name} <ProseSpan style={muted}>· {artifactLabel}</ProseSpan></ProseText>
  </View>;
  if (token.kind === "citation") return <CodexFileGroup files={[token]} context={context} />;
  if (token.kind === "writing") return <CodexWritingCard token={token} context={context} open={open} renderTokens={renderTokens ?? (() => null)} />;
  if (token.kind === "followups" || token.kind === "followup") return <CodexFollowups items={token.items ?? []} context={context} />;
  if (token.kind === "thread") return <CodexThreadNote context={context} />;
  const priority = token.attrs.priority ?? token.attrs.severity ?? /^\[(P[0-3])\]/i.exec(token.attrs.title ?? "")?.[1];
  const number = priority?.replace(/^P/i, "");
  const level = number && /^[0-3]$/.test(number) ? `P${number}` : priority;
  const title = token.attrs.title?.replace(/^\[P[0-3]\]\s*/i, "") ?? (zh ? "代码评审" : "Code review");
  const start = token.attrs.start ?? token.attrs.line;
  const location = start && token.attrs.end && start !== token.attrs.end ? `${start}–${token.attrs.end}` : start ?? token.attrs.end;
  const body = token.attrs.body ?? token.body;
  const renderReview = (inline?: InlineTranslationState) => {
    const shown = inlineTranslationText(inline) ?? body;
    return <View testID="codex-review" style={card}>
      <View style={{ padding: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {level ? <Text style={{ color: level === "P0" || level === "P1" ? tokens.danger : level === "P2" ? tokens.warning : tokens.foregroundMuted, fontWeight: "600", fontSize: metrics.bodySize - 2 }}>{level}</Text> : null}
          <MarkdownProse context={context} style={[textStyle, { fontWeight: "600", flex: 1, minWidth: 0 }]} text={title} />
          {inline && !open ? <TimelineToolbarContext.Provider value>
            <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="codex-review-translate" timeline />
          </TimelineToolbarContext.Provider> : null}
        </View>
        {inline ? <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} /> : null}
        {shown ? renderBody(shown) : null}
      </View>
      <View style={{ backgroundColor: timeline ? undefined : tokens.v2.surface1, paddingHorizontal: 12, paddingVertical: 8 }}>
        <ProseText style={muted}><PathText path={token.attrs.file!} tokens={tokens} onReveal={context.onRevealPath} />{location ? `:${location}` : ""}</ProseText>
      </View>
    </View>;
  };
  return timeline && body ? <MarkdownCardTranslation text={body} streaming={open}>{renderReview}</MarkdownCardTranslation> : renderReview();
}
