import React, { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { CODE_HEADER_HEIGHT, SyntaxHighlightBlock, looksLikeUnifiedDiff } from "../../syntax-highlight";
import { space } from "../../theme-tokens";
import { MarkdownView } from "../markdown-view";
import type { RenderContext } from "./context";
import { HoverPreview, HoverPreviewBody, HoverPreviewContext, HoverPreviewHeader, useHoverPreview } from "../../../ui/hover-preview";
import { ToolbarButton, ToolbarCopyButton, ToolbarFoldButton } from "../../../ui/toolbar-button";
import { PreviewLines } from "../../../ui/preview-lines";
import { BlockPlacementContext, type BlockEntry } from "../../../details/contracts";
import { registerBlock, type BlockRegistration } from "../../../details/block-registry";
import { detailsApi } from "../../../details/details-store";
import { useEnhancerPreferences } from "../../../preferences";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import { toolbarLabel } from "../../../i18n/toolbar-strings";
import { SelectionTranslationContext } from "../../../translation/selection";
import { SelectionTranslationScope } from "../../../translation/ui";
import { FoldedText } from "../../../tasks/cards/folded-text";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { inlineTranslationStreaming, inlineTranslationText, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, MarkdownCardTranslation, type InlineTranslationState } from "../../../translation/inline";
import { TimelineCardToolbar, timelineCardSurface } from "../../../ui/timeline-card";

const MARKDOWN_FENCES = new Set(["md", "markdown"]);
/** A rendered block over this many source lines folds, as a message body in the task details does. */
export const MARKDOWN_FOLD_LINES = 10;
const HEADING = /^ {0,3}#{1,6}[ \t]+\S/m;
const OTHER_SIGNS = [
  /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/m, // list item
  /`[^`\n]+`/, // inline code
  /\*\*[^*\n]+\*\*/, // bold
  /^ {0,3}(?:```|~~~)/m, // fence
  /^ {0,3}\|.*\|[ \t]*$/m, // table row
  /\[[^\]\n]+\]\([^)\s]+\)/, // link
];

/**
 * Whether the block starts rendered. A `md` fence always does. A plain-text
 * fence (`text`, `txt`, `plaintext` or none) does only when its source reads
 * as Markdown: a heading plus at least one other mark. Logs and prose with
 * single line breaks stay raw, since rendering would join their lines.
 */
export function rendersMarkdownInline(language: string, code: string): boolean {
  const lang = language.toLowerCase();
  if (MARKDOWN_FENCES.has(lang)) return true;
  if (!HEADING.test(code)) return false;
  return OTHER_SIGNS.some((sign) => sign.test(code));
}

interface CodePreviewProps {
  code: string;
  language: string;
  context: RenderContext;
  closed: boolean;
  showLineNumbers: boolean;
}

/** A code block owns its window; the window never opens another preview. */
export function MarkdownCodePreview(props: CodePreviewProps) {
  const scope = useContext(SelectionTranslationContext);
  const owner = useContext(HoverPreviewContext);
  const diff = looksLikeUnifiedDiff(props.code.split("\n", 8));
  if (scope?.kind !== "assistant_message" || owner || diff) return <MarkdownCodePreviewBody {...props} diff={diff} />;
  return <MarkdownCardTranslation text={props.code} streaming={!props.closed}>
    {(inline) => <MarkdownCodePreviewBody {...props} diff={false} inline={inline} />}
  </MarkdownCardTranslation>;
}

function MarkdownCodePreviewBody({ code, language, context, closed, showLineNumbers, diff, inline }: CodePreviewProps & {
  diff: boolean;
  inline?: InlineTranslationState;
}) {
  const { tokens, metrics, variant, onRevealPath } = context;
  const placement = useContext(BlockPlacementContext);
  const scope = useContext(SelectionTranslationContext);
  const owner = useContext(HoverPreviewContext);
  const preferences = useEnhancerPreferences();
  const flag = preferences.blockDetails;
  const capabilities = useInputCapabilities();
  const key = useId();
  const id = `${placement?.agentId}:${placement?.at}:code:${key}:preview`;
  const enabled = flag && placement !== null && !owner;
  const preview = useHoverPreview(true, enabled ? id : undefined, { windowOnly: true });
  const [raw, setRaw] = useState(false);
  const [wrap, setWrap] = useState(true);
  // The reader's choice for the block itself; until then the source decides.
  const [inlineChoice, setInlineChoice] = useState<boolean | null>(null);
  const rendered = inlineChoice ?? rendersMarkdownInline(language, code);
  const shown = inlineTranslationText(inline) ?? code;
  const translationStreaming = inlineTranslationStreaming(inline);
  const shownLines = useMemo(() => shown.split("\n"), [shown]);
  const monoStyle = useMemo(() => ({
    color: tokens.foreground,
    fontFamily: tokens.fontMono,
    fontSize: tokens.typography.mono.size,
    lineHeight: tokens.typography.mono.lineHeight,
  }), [tokens.foreground, tokens.fontMono, tokens.typography.mono.size, tokens.typography.mono.lineHeight]);
  const [unfolded, setUnfolded] = useState(false);
  const renderContent = () => (
    <>
      <HoverPreviewHeader tokens={tokens} icon="FileText" streaming={!closed}
        translate={closed && inline ? <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="markdown-code-preview-translate" timeline /> : null}>
        {/* One child: the header takes only its first child as the toolbar's right-hand group. */}
        <>
          <ToolbarFoldButton timelineAction icon={raw ? "FileText" : "Code"} label={raw ? "Render Markdown" : "Show raw text"}
            onPress={() => setRaw((value) => !value)} tokens={tokens} />
          <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
        </>
      </HoverPreviewHeader>

      <HoverPreviewBody key={raw ? "raw" : "markdown"}>
        {inline ? <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} /> : null}
        {raw ? (
          <PreviewLines text={shown} lines={shownLines} tokens={tokens} style={monoStyle} />
        ) : (
          <MarkdownView text={shown} tokens={tokens} variant={variant} streaming={!closed || translationStreaming}
            size={metrics.bodySize} onRevealPath={onRevealPath} />
        )}
      </HoverPreviewBody>
    </>
  );
  const entry = useRef<BlockEntry | null>(null);
  const registration = useRef<BlockRegistration | null>(null);
  entry.current = enabled ? {
    id, agentId: placement!.agentId, at: placement!.at, kind: "code", seq: 0,
    mounted: true, navigable: false, hasBody: true, title: language || toolbarLabel("Code", preferences.language), titleMono: false,
    subtitle: [], icon: "Code", readsImage: false, render: scope ? () => <SelectionTranslationScope agentId={scope.agentId} kind={scope.kind} streaming={scope.streaming}>{renderContent()}</SelectionTranslationScope> : renderContent,
    copies: () => [{ id: "code", label: "Copy code", icon: "Code", text: code }],
    measure: () => new Promise((resolve) => {
      const node = preview.anchorRef.current;
      if (!node) return resolve(null);
      node.measureInWindow((_x, top, _width, height) => resolve({ top, height }));
    }),
  } : null;
  useEffect(() => {
    if (!entry.current) return;
    const handle = registerBlock(entry.current);
    registration.current = handle;
    return () => { handle.release(); registration.current = null; };
  }, [enabled, placement?.agentId, id]);
  useEffect(() => { if (entry.current) registration.current?.update(entry.current); });
  const open = preview.pop ? () => {
    setRaw(false);
    if (enabled && !capabilities.hover) {
      detailsApi.open(placement!.agentId, id, { detent: "full", navigable: false });
    } else {
      preview.pop!();
      preview.maximize();
    }
  } : undefined;
  const actions = closed ? (
    <>
      {!rendered ? (
        <ToolbarButton timelineAction icon={wrap ? "WrapText" : "AlignLeft"} label={wrap ? "Do not wrap lines" : "Wrap lines"}
          onPress={() => setWrap(!wrap)} tokens={tokens} />
      ) : null}
      <ToolbarButton timelineAction icon={rendered ? "Code" : "FileText"} label={rendered ? "View source" : "View rendered"}
        onPress={() => setInlineChoice(!rendered)} tokens={tokens} />
      {open ? <ToolbarButton timelineAction icon="Maximize2" label="Open Markdown in a window" onPress={open} tokens={tokens} /> : null}
      {inline ? <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="markdown-code-translate" timeline /> : null}
      <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
    </>
  ) : null;
  const title = rendered ? "Markdown" : diff ? "Diff" : MARKDOWN_FENCES.has(language.toLowerCase()) ? "Markdown" : toolbarLabel("Plain text", preferences.language);
  return (
    <View ref={preview.anchorRef}>
      <View testID="markdown-code-card" style={[timelineCardSurface(tokens), { marginVertical: metrics.codeCompact ? space.xs : space.sm }]}>
        <TimelineCardToolbar testID="markdown-code-toolbar" title={title} tokens={tokens} height={CODE_HEADER_HEIGHT}>{actions}</TimelineCardToolbar>
        {inline ? <View style={{ paddingHorizontal: space.md }}><InlineTranslationNoticeWithTokens state={inline} tokens={tokens} /></View> : null}
        <View style={{
          paddingHorizontal: space.md,
          paddingTop: space.sm,
          paddingBottom: rendered && shownLines.length > MARKDOWN_FOLD_LINES ? space.xs : space.md,
        }}>
          {rendered ? (
            <FoldedText id={`${id}-fold`} language={resolveLanguage(preferences.language)} tokens={tokens}
              line={metrics.bodyLineHeight} limit={MARKDOWN_FOLD_LINES} total={shownLines.length}
              long={shownLines.length > MARKDOWN_FOLD_LINES} expanded={unfolded} fadeColor={tokens.v2.surfaceCode}
              touch={capabilities.touch} animate={false} onToggle={() => setUnfolded((was) => !was)}>
              <MarkdownView text={shown} tokens={tokens} variant={variant} streaming={!closed || translationStreaming}
                size={metrics.bodySize} onRevealPath={onRevealPath} blockSelection={false} />
            </FoldedText>
          ) : <SyntaxHighlightBlock code={shown} language={language} tokens={tokens} compact={metrics.codeCompact}
            showLineNumbers={showLineNumbers} highlight={closed} bare embedded scrollX wrap={wrap} />}
        </View>
      </View>
      {preview.open ? (
        <HoverPreview preview={preview} tokens={tokens} wrapDisabled={!raw}>
          {renderContent()}
        </HoverPreview>
      ) : null}
    </View>
  );
}
