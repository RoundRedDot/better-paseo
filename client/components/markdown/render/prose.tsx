import React, { useContext, useEffect, useMemo, type ElementType } from "react";
import { Platform, processColor, StyleSheet, type TextProps, type TextStyle } from "react-native";
import type { Token, Tokens } from "../../../vendor/marked";
import { ProseSpan, ProseText } from "../../../ui/prose-text";
import { PathContext } from "../../../ui/path-text";
import { useCopy } from "../../../ui/use-copy";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import { formatPath } from "../../../paths/format-path";
import { openLink } from "../../open-link";
import { space } from "../../theme-tokens";
import type { RenderContext } from "./context";
import { MARKER_GAP, MOBILE_BULLET_GAP } from "./styles";
import { BlockSelectionContext } from "./block-selection";
import { renderInline } from "./inline";
import { escapeProse, hasCodexInline, nativeBlockSource, nativeProseSource, PROSE_CODE_PATH_PREFIX, type NativeProseSource } from "./native-prose-source";
import { hasMentionInline } from "../mention";
import { resolveLocalLink } from "./local-path";
import { useFilePreview } from "../../../details/file-preview";
import { linkFaviconSize } from "./inline";
import { faviconFailed, faviconLoaded, faviconSource, prefetchFavicon, siteFaviconUrl, useFaviconSites } from "../../favicon-cache";
import { webLinkSites, type FaviconPolicy } from "./native-prose-source";

// Paseo 0.12 registers this Fabric component and its view config before rendering plugins.
// Use the host's native view without bundling a second Markdown runtime or native library.
const NativeProse = "EnrichedMarkdownText" as unknown as ElementType;
const NativeListProse = "EnrichedMarkdown" as unknown as ElementType;
const FLAGS = { latexMath: false, hardSoftBreaks: true, preserveBlankLines: true };
const GROUP_FLAGS = { ...FLAGS, preserveBlankLines: false };

interface Props extends TextProps {
  context: RenderContext;
  tokens?: readonly Token[];
  text?: string;
  prefix?: string;
  bold?: boolean;
  blockTokens?: readonly Token[];
  gap?: number;
}

/** A paragraph, heading or list body; code fences and tables keep their existing renderers. */
export function MarkdownProse({ context, tokens, text, prefix, bold, style, ...rest }: Props) {
  const selection = useContext(BlockSelectionContext);
  if (Platform.OS !== "ios" || context.plainProse || (tokens && (hasCodexInline(tokens) || hasMentionInline(tokens)))) {
    const body = text === undefined ? renderInline(tokens, context, "p", bold) : context.renderText ? context.renderText(text) : text;
    // A selected block (iOS while streaming, Android) gives up native selection
    // as the native prose does, so a double tap leaves one highlight, not two.
    // `selectionColor` is Android's highlight; web paints `::selection` (`text-selection.ts`).
    return <ProseText style={style} selectionColor={context.tokens.textSelection} {...rest}
      {...(selection?.selected ? { selectable: false } : null)}>{prefix
      ? [<ProseSpan key="prefix" style={context.styles.headingHash}>{prefix}</ProseSpan>, body]
      : body}</ProseText>;
  }
  return <IOSProse context={context} tokens={tokens} text={text} prefix={prefix} style={style} {...rest} />;
}

export function NativeProseGroup({ context, tokens, inQuote = false }: {
  context: RenderContext; tokens: readonly Token[]; inQuote?: boolean;
}) {
  return <IOSProse context={context} style={inQuote ? context.styles.quoteText : context.styles.paragraph}
    blockTokens={tokens} gap={inQuote ? space.xs : context.metrics.blockGap} />;
}

function nativeStyle(style: TextProps["style"], context: RenderContext, gap = 0, unordered = false) {
  const base = StyleSheet.flatten(style) ?? {};
  const { styles, tokens, metrics } = context;
  const color = (value: TextStyle["color"]) => processColor(value ?? base.color ?? tokens.foreground);
  return {
    paragraph: {
      fontFamily: base.fontFamily ?? tokens.fontUi ?? "System", fontSize: base.fontSize ?? metrics.bodySize,
      fontWeight: String(base.fontWeight ?? "400"), color: color(base.color),
      lineHeight: base.lineHeight ?? metrics.bodyLineHeight, textAlign: base.textAlign ?? "left",
      marginTop: 0, marginBottom: gap,
    },
    strong: { fontWeight: String(styles.strong.fontWeight ?? "600"), color: color(styles.strong.color) },
    em: { fontStyle: "italic" },
    strikethrough: { color: color(styles.strike.color) },
    link: { color: color(styles.link.color), underline: false, backgroundColor: processColor("transparent") },
    linkVariants: [{ pattern: `^${PROSE_CODE_PATH_PREFIX}`, color: color(tokens.codePath),
      underline: false, backgroundColor: processColor("transparent") }],
    inlineImage: { size: linkFaviconSize(metrics.bodySize) },
    code: { fontFamily: styles.codeSpan.fontFamily, fontSize: styles.codeSpan.fontSize,
      color: color(styles.codeSpan.color), backgroundColor: processColor("transparent"), borderColor: processColor("transparent") },
    list: { fontFamily: base.fontFamily ?? tokens.fontUi ?? "System", fontSize: base.fontSize ?? metrics.bodySize,
      fontWeight: String(base.fontWeight ?? "400"), color: color(base.color), lineHeight: base.lineHeight ?? metrics.bodyLineHeight,
      marginTop: 0, marginBottom: gap, marginLeft: metrics.indentStep,
      markerMinWidth: metrics.markerWidth - MARKER_GAP, gapWidth: MARKER_GAP + (unordered ? MOBILE_BULLET_GAP : 0), itemSpacing: metrics.itemGap,
      bulletColor: processColor(tokens.foregroundMuted), bulletSize: context.variant === "document" ? 3 : 4,
      markerColor: processColor(tokens.foregroundMuted), markerFontWeight: "400" },
  };
}

function IOSProse({ context, tokens, text, prefix, style, blockTokens, gap, ...rest }: Props) {
  const selection = useContext(BlockSelectionContext);
  // A favicon joins its link once it is known to load: the source is rebuilt
  // when one does, so a link gains its icon in place, never an empty box.
  // Only the sites this block links to are watched; a block without web
  // links watches nothing and never rebuilds for a favicon.
  const sites = useMemo(() => webLinkSites(blockTokens ?? tokens), [blockTokens, tokens]);
  const favicons = useFaviconSites(sites);
  const lookup = context.links?.favicon ?? null;
  const source = useMemo<NativeProseSource>(() => {
    const policy: FaviconPolicy = (site) => faviconLoaded(site) ? siteFaviconUrl(site)
      : faviconFailed(site) ? faviconSource(site, lookup) : null;
    return blockTokens ? nativeBlockSource(blockTokens, policy)
      : text === undefined ? nativeProseSource(tokens ?? [], policy) : { markdown: escapeProse(text), links: [], hosts: [] };
  }, [tokens, text, blockTokens, favicons, lookup]); // eslint-disable-line react-hooks/exhaustive-deps
  // Again when a site's state changes: a failure that has expired asks once more.
  useEffect(() => {
    for (const site of sites) prefetchFavicon(site);
  }, [sites, favicons]);
  const markdown = prefix ? escapeProse(prefix) + source.markdown : source.markdown;
  const unordered = blockTokens?.some((token) => token.type === "list" && !(token as Tokens.List).ordered) ?? false;
  const markdownStyle = useMemo(() => nativeStyle(style, context, gap, unordered), [style, context, gap, unordered]);
  // The host uses the GFM container for lists; its native block layout owns wrapping.
  const Component = blockTokens?.some((token) => token.type === "list") ? NativeListProse : NativeProse;
  const props = { ...rest, markdown, markdownStyle, style: [style, { backgroundColor: "transparent" }],
    // Fabric processes this ColorValue before UIKit applies it as tintColor.
    selectionColor: context.tokens.textSelectionTint,
    selectable: !selection?.selected, isGFM: true, allowFontScaling: rest.allowFontScaling ?? true, allowTrailingMargin: false,
    enableLinkPreview: false, enableBlockContextMenu: false, streamingAnimation: false,
    md4cFlags: blockTokens ? GROUP_FLAGS : FLAGS,
    selectionMenuConfig: { copyAsMarkdown: false, copyImageUrl: false, copyLabel: "Copy" } };
  // Ordinary prose carries no clipboard controllers, effects, or path-context subscriptions.
  return source.links.some((link) => link.kind !== "url")
    ? <IOSProseWithPaths component={Component} nativeProps={props} source={source} context={context} />
    : <Component {...props} onLinkPress={({ nativeEvent }: LinkEvent) => {
      selection?.cancel();
      const link = source.links[linkIndex(nativeEvent.url)];
      if (link?.kind === "url") openLink(link.target);
    }} />;
}

interface LinkEvent { nativeEvent: { url: string } }
function linkIndex(url: string): number {
  const match = /^bc-prose:\/\/(?:path\/)?(\d+)$/.exec(url);
  return match ? Number(match[1]) : -1;
}

function IOSProseWithPaths({ component: Component, nativeProps, source, context }: {
  component: ElementType; nativeProps: Record<string, unknown>; source: NativeProseSource; context: RenderContext;
}) {
  const selection = useContext(BlockSelectionContext);
  const paths = useContext(PathContext);
  const capabilities = useInputCapabilities();
  const { copy } = useCopy();
  const preview = useFilePreview(context);
  return <Component {...nativeProps} onLinkPress={({ nativeEvent }: LinkEvent) => {
    selection?.cancel();
    const link = source.links[linkIndex(nativeEvent.url)];
    if (!link) return;
    if (link.kind === "url") { openLink(link.target); return; }
    const absolutePath = link.kind === "file" ? resolveLocalLink(link.target, paths.cwd) : formatPath(link.target, paths).absolutePath;
    // A text file, linked or in code, opens in the details panel.
    const copyLabel = () => void copy(link.copyLabel ?? link.target, { feedback: "toast" });
    if (preview?.(absolutePath, copyLabel)) return;
    // Another machine's path: the path is what a press copies, as where nothing opens it.
    if (paths.foreign) return void copy(absolutePath, { feedback: "toast", label: "Copy path" });
    const reveal = context.onRevealPath ?? paths.reveal;
    if (capabilities.touch && !capabilities.hover) return copyLabel();
    if (!reveal) {
      void copy(absolutePath, { feedback: "toast", label: "Copy path" });
    } else reveal(absolutePath, copyLabel);
  }} />;
}
