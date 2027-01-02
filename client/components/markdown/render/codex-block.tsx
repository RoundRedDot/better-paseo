import { HtmlCodePreview } from "./html-code-preview";
import { CodexChart } from "./codex-chart";
import React, { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEnhancerPreferences } from "../../../preferences";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { ProseSpan, ProseText } from "../../../ui/prose-text";
import { PathText } from "../../../ui/path-text";
import { selectionColorProps } from "../../text-selection";
import type { Token } from "../../../vendor/marked";
import { codexFileName, type CodexToken } from "../codex";
import type { RenderContext } from "./context";
import { MarkdownProse } from "./prose";
import { CodexFileGroup, CodexFollowups, CodexThreadNote, CodexWritingCard } from "./codex-cards";
import { BROWSER_ROW_PADDING } from "./codex-metrics";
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
  if (token.kind === "app") return <HtmlCodePreview key={token.body} code={token.body!} language="html"
    context={context} closed showLineNumbers={false} appTitle={zh ? "交互预览" : "Interactive preview"} />;
  if (token.kind === "chart") return <View style={{ borderWidth: 1, borderColor: tokens.v2.border, borderRadius: 12, overflow: "hidden" }}><CodexChart chart={token.chart!} tokens={tokens} zh={zh} /></View>;
  if (token.kind === "automation" || token.kind === "automation-list") {
    const list = token.kind === "automation-list";
    const title = list ? (zh ? "自动化任务列表" : "Automations") : (zh ? "自动化任务" : "Automation");
    const heading = <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }}>
      <Icon name="Clock" size={16} color={tokens.foregroundMuted} />
      <ProseText style={[textStyle, { flex: 1, minWidth: 0 }]}>{title}</ProseText>
      {!list && <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={tokens.foregroundMuted} />}
    </View>;
    return <View style={card}>
      {list ? heading : <Pressable testID="codex-automation" accessibilityRole="button" accessibilityLabel={title}
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}>{heading}</Pressable>}
      {(list || expanded) && <Text selectable {...selectionColorProps()} style={[muted, { paddingHorizontal: 12, paddingBottom: 12,
        ...(Platform.OS === "web" ? { overflowWrap: "anywhere" } : {}) }]}>
        {list ? (zh ? "请在 ChatGPT 中查看" : "View in ChatGPT") : token.attrs.id}
      </Text>}
    </View>;
  }
  if (token.kind === "git-stage" || token.kind === "git-commit") {
    const stage = token.kind === "git-stage";
    const label = stage ? (zh ? "Git 暂存" : "Git stage") : (zh ? "Git 提交" : "Git commit");
    const directory = codexFileName(token.attrs.cwd!);
    return <View testID={`codex-${token.kind}`} accessibilityLabel={`${label} · ${directory}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: BROWSER_ROW_PADDING }}>
      <Icon name={stage ? "Layers" : "GitBranch"} size={15} color={tokens.foregroundMuted} />
      <ProseText style={[muted, { flexShrink: 1 }]}>{`${label} · ${directory}`}</ProseText>
    </View>;
  }
  if (token.kind === "browser") {
    const title = token.attrs.title ?? "";
    const label = zh ? "浏览器操作已结束" : "Browser operation ended";
    return <View testID="codex-browser" accessibilityLabel={`${label}: ${title}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: BROWSER_ROW_PADDING }}>
      <Icon name="AppWindow" size={15} color={tokens.foregroundMuted} />
      <ProseText style={[muted, { flexShrink: 1 }]}>{title ? `${label} · ${title}` : label}</ProseText>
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
