import React, { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { CODE_HEADER_HEIGHT, SyntaxHighlightBlock } from "../../syntax-highlight";
import { radiusV2, space } from "../../theme-tokens";
import { TYPE } from "../../../ui/tokens/typography";
import { unselectable } from "../../selection";
import { MarkdownView } from "../markdown-view";
import type { RenderContext } from "./context";
import { HoverPreview, HoverPreviewBody, HoverPreviewContext, HoverPreviewHeader, useHoverPreview } from "../../../ui/hover-preview";
import { ToolbarButton, ToolbarCopyButton } from "../../../ui/toolbar-button";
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

/** A code block owns its window; the window never opens another preview. */
export function MarkdownCodePreview({ code, language, context, closed, showLineNumbers }: {
  code: string;
  language: string;
  context: RenderContext;
  closed: boolean;
  showLineNumbers: boolean;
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
  // The reader's choice for the block itself; until then the source decides.
  const [inlineChoice, setInlineChoice] = useState<boolean | null>(null);
  const rendered = inlineChoice ?? rendersMarkdownInline(language, code);
  const lines = useMemo(() => code.split("\n"), [code]);
  const [unfolded, setUnfolded] = useState(false);
  const renderContent = () => (
    <>
      <HoverPreviewHeader tokens={tokens} icon="FileText" streaming={!closed} left={
        <ToolbarButton timelineAction icon={raw ? "FileText" : "Code"} label={raw ? "Render Markdown" : "Show raw text"}
          onPress={() => setRaw((value) => !value)} tokens={tokens} />
      }>
        <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
      </HoverPreviewHeader>
      <HoverPreviewBody key={raw ? "raw" : "markdown"}>
        {raw ? (
          <PreviewLines text={code} lines={lines} tokens={tokens}
            style={{ color: tokens.foreground, fontFamily: tokens.fontMono,
              fontSize: tokens.typography.mono.size, lineHeight: tokens.typography.mono.lineHeight }} />
        ) : (
          <MarkdownView text={code} tokens={tokens} variant={variant} streaming={!closed}
            size={metrics.bodySize} onRevealPath={onRevealPath} localFiles={context.localFiles} />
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
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
      <ToolbarButton timelineAction icon={rendered ? "Code" : "FileText"} label={rendered ? "View source" : "View rendered"}
        onPress={() => setInlineChoice(!rendered)} tokens={tokens} />
      {open ? <ToolbarButton timelineAction icon="Maximize2" label="Open Markdown in a window" onPress={open} tokens={tokens} /> : null}
      <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
    </View>
  ) : null;
  return (
    <View ref={preview.anchorRef}>
      {rendered ? (
        <View style={{
          backgroundColor: tokens.v2.surfaceCode,
          borderRadius: radiusV2.block,
          overflow: "hidden",
          marginVertical: metrics.codeCompact ? space.xs : space.sm,
        }}>
          <View style={{ height: CODE_HEADER_HEIGHT, flexDirection: "row", alignItems: "center",
            gap: space.sm, paddingLeft: space.md, paddingRight: space.xs }}>
            <Text style={{ flex: 1, fontSize: TYPE.caption.size, lineHeight: TYPE.caption.lineHeight,
              fontFamily: tokens.fontUi, color: tokens.foregroundMuted, ...unselectable }}>Markdown</Text>
            {actions}
          </View>
          <View style={{ paddingHorizontal: space.md, paddingBottom: lines.length > MARKDOWN_FOLD_LINES ? 0 : space.sm }}>
            <FoldedText id={`${id}-fold`} language={resolveLanguage(preferences.language)} tokens={tokens}
              line={metrics.bodyLineHeight} limit={MARKDOWN_FOLD_LINES} total={lines.length}
              long={lines.length > MARKDOWN_FOLD_LINES} expanded={unfolded} fadeColor={tokens.v2.surfaceCode}
              touch={capabilities.touch} animate={false} onToggle={() => setUnfolded((was) => !was)}>
              <MarkdownView text={code} tokens={tokens} variant={variant} streaming={!closed}
                size={metrics.bodySize} onRevealPath={onRevealPath} localFiles={context.localFiles} blockSelection={false} />
            </FoldedText>
          </View>
        </View>
      ) : (
        <SyntaxHighlightBlock code={code} language={language} tokens={tokens}
          compact={metrics.codeCompact} showLineNumbers={showLineNumbers} highlight={closed} scrollX
          onOpenPreview={open} onRender={() => setInlineChoice(true)} />
      )}
      {preview.open ? (
        <HoverPreview preview={preview} tokens={tokens} wrapDisabled={!raw}>
          {renderContent()}
        </HoverPreview>
      ) : null}
    </View>
  );
}
