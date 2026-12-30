import React, { useContext, useEffect, useLayoutEffect, useMemo, useSyncExternalStore, type ElementType } from "react";
import { Platform, processColor, StyleSheet, View, type TextProps, type TextStyle } from "react-native";
import * as pluginUi from "@getpaseo/plugin/client/ui";
import type { Token, Tokens } from "../../../vendor/marked";
import { createErrorBoundary } from "../../../ui/error-boundary";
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
import { escapeProse, escapeStandaloneProse, hasCodexInline, nativeBlockSource, nativeProseSource, PROSE_CODE_PATH_PREFIX, type NativeProseSource } from "./native-prose-source";
import { hasMentionInline } from "../mention";
import { resolveLocalLink } from "./local-path";
import { useFilePreview } from "../../../details/file-preview";
import { linkFaviconSize } from "./inline";
import { faviconFailed, faviconLoaded, faviconSource, prefetchFavicon, siteFaviconUrl, useFaviconSites } from "../../favicon-cache";
import { webLinkSites, type FaviconPolicy } from "./native-prose-source";

// Paseo 0.20 enables Metro inlineRequires and always renders Markdown with `flavor="github"`,
// so `EnrichedMarkdown` registers its Fabric view config only after the host renders
// `MarkdownRenderer` at least once in this JS session, while `EnrichedMarkdownText` is never
// evaluated. Warm the host's `EnrichedMarkdown` view config once via a hidden host `Markdown`
// before mounting `NativeProse`, and guard with a boundary so an unregistered view config
// degrades to `ProseText` instead of throwing an Invariant Violation.
let NativeProse: ElementType = "EnrichedMarkdown" as unknown as ElementType;
const FLAGS = { latexMath: false, hardSoftBreaks: true, preserveBlankLines: true };
const GROUP_FLAGS = { ...FLAGS, preserveBlankLines: false };
const WARMUP_CONTAINER = { position: "absolute", width: 0, height: 0, opacity: 0, overflow: "hidden" } as const;

type NativeProsePhase = "idle" | "warming" | "ready" | "failed";
let nativeProsePhase: NativeProsePhase = "idle";
let activeWarmupOwner: symbol | null = null;
const nativeProseListeners = new Set<() => void>();

function subscribeNativeProse(listener: () => void): () => void {
  nativeProseListeners.add(listener);
  return () => { nativeProseListeners.delete(listener); };
}

function setNativeProsePhase(next: NativeProsePhase) {
  if (nativeProsePhase === next) return;
  nativeProsePhase = next;
  if (next === "ready" || next === "failed") activeWarmupOwner = null;
  for (const listener of [...nativeProseListeners]) listener();
}

function isViewConfigMissingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("View config getter callback") || message.includes("View config not found");
}

function resolveHostMarkdown(): ElementType<{ children: string }> | null {
  try {
    if (!("Markdown" in pluginUi)) return null;
    const candidate: unknown = pluginUi.Markdown;
    if (typeof candidate === "function") return candidate as ElementType<{ children: string }>;
    if (typeof candidate === "object" && candidate !== null && "$$typeof" in candidate) {
      return candidate as ElementType<{ children: string }>;
    }
    return null;
  } catch {
    return null;
  }
}

/** Test-only reset for the iOS native prose warm-up state machine and host element type. */
export function resetNativeProseWarmupForTests(nativeProseElement?: ElementType) {
  nativeProsePhase = "idle";
  activeWarmupOwner = null;
  NativeProse = nativeProseElement ?? ("EnrichedMarkdown" as unknown as ElementType);
  for (const listener of [...nativeProseListeners]) listener();
}

function useNativeProseWarmup(): { ready: boolean; warm: boolean; HostMarkdown: ElementType<{ children: string }> | null } {
  const owner = useMemo(() => Symbol("native-prose-warmup"), []);
  const phase = useSyncExternalStore(subscribeNativeProse, () => nativeProsePhase, () => nativeProsePhase);
  const HostMarkdown = resolveHostMarkdown();
  const canWarm = HostMarkdown !== null;
  useEffect(() => {
    if (!canWarm) return;
    if (nativeProsePhase === "idle" && activeWarmupOwner === null) {
      activeWarmupOwner = owner;
      setNativeProsePhase("warming");
    }
  }, [canWarm, owner, phase]);
  useEffect(() => () => {
    if (activeWarmupOwner === owner) {
      activeWarmupOwner = null;
      if (nativeProsePhase === "warming") setNativeProsePhase("idle");
    }
  }, [owner]);
  return {
    ready: phase === "ready" || (!canWarm && phase !== "failed"),
    warm: canWarm && phase === "warming" && activeWarmupOwner === owner,
    HostMarkdown,
  };
}

function WarmupCommit({ onCommit }: { onCommit: () => void }) {
  useLayoutEffect(onCommit, [onCommit]);
  return null;
}

function HostMarkdownWarmup({ HostMarkdown }: { HostMarkdown: ElementType<{ children: string }> }) {
  const onCommit = useMemo(() => () => {
    if (nativeProsePhase === "warming") setNativeProsePhase("ready");
  }, []);
  return (
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={WARMUP_CONTAINER}>
      <WarmupBoundary>
        <HostMarkdown>{"."}</HostMarkdown>
        <WarmupCommit onCommit={onCommit} />
      </WarmupBoundary>
    </View>
  );
}

const WarmupBoundary = createErrorBoundary({
  onCatch: () => { setNativeProsePhase("failed"); },
});

const NativeProseBoundary = createErrorBoundary({
  shouldCatch: isViewConfigMissingError,
  onCatch: () => { setNativeProsePhase("failed"); },
});

interface Props extends TextProps {
  context: RenderContext;
  tokens?: readonly Token[];
  text?: string;
  prefix?: string;
  bold?: boolean;
  blockTokens?: readonly Token[];
  gap?: number;
}

function renderFallbackProse({ context, tokens, text, prefix, bold, style, blockTokens, gap: _gap, ...rest }: Props, selected: boolean) {
  const selectionProps = selected ? { selectable: false } : null;
  if (blockTokens) {
    return blockTokens.map((token, index) => {
      if (token.type === "space") return null;
      if (token.type === "list") {
        const list = token as Tokens.List;
        return list.items.map((item, itemIndex) => {
          const marker = list.ordered ? `${(typeof list.start === "number" ? list.start : 1) + itemIndex}. ` : "• ";
          const content = item.tokens.flatMap((child) => child.type === "space" ? [] : [renderInline((child as Tokens.Paragraph).tokens ?? [child], context, "p", bold)]);
          return <ProseText key={`${index}.${itemIndex}`} style={style} selectionColor={context.tokens.textSelection} {...rest} {...selectionProps}>{marker}{content}</ProseText>;
        });
      }
      const body = renderInline((token as Tokens.Paragraph).tokens ?? [token], context, "p", bold);
      return <ProseText key={index} style={style} selectionColor={context.tokens.textSelection} {...rest} {...selectionProps}>{body}</ProseText>;
    });
  }
  const body = text === undefined ? renderInline(tokens, context, "p", bold) : context.renderText ? context.renderText(text) : text;
  // A selected block (iOS while streaming, Android) gives up native selection
  // as the native prose does, so a double tap leaves one highlight, not two.
  // `selectionColor` is Android's highlight; web paints `::selection` (`text-selection.ts`).
  return <ProseText style={style} selectionColor={context.tokens.textSelection} {...rest} {...selectionProps}>{prefix
    ? [<ProseSpan key="prefix" style={context.styles.headingHash}>{prefix}</ProseSpan>, body]
    : body}</ProseText>;
}

/** A paragraph, heading or list body; code fences and tables keep their existing renderers. */
export function MarkdownProse(props: Props) {
  const { context, tokens, numberOfLines } = props;
  const selection = useContext(BlockSelectionContext);
  // EnrichedMarkdown ignores numberOfLines; keep line-clamped prose on ProseText.
  if (Platform.OS !== "ios" || context.plainProse || numberOfLines !== undefined || (tokens && (hasCodexInline(tokens) || hasMentionInline(tokens)))) {
    return renderFallbackProse(props, Boolean(selection?.selected));
  }
  return <IOSProse {...props} />;
}

export function NativeProseGroup({ context, tokens, inQuote = false }: {
  context: RenderContext; tokens: readonly Token[]; inQuote?: boolean;
}) {
  return <IOSProse context={context} style={inQuote ? context.styles.quoteText : context.styles.paragraph}
    blockTokens={tokens} gap={inQuote ? space.xs : context.metrics.blockGap} />;
}

// Cache native markdownStyle per (MarkdownStyles, style object, gap, unordered)
// so scrolling iOS replies reuses flattened styles and processed colors in O(1).
const nativeStyleCache = new WeakMap<object, WeakMap<object, Map<string, ReturnType<typeof buildNativeStyle>>>>();

function nativeStyle(style: TextProps["style"], context: RenderContext, gap = 0, unordered = false) {
  if (style && typeof style === "object" && !Array.isArray(style)) {
    let byStyle = nativeStyleCache.get(context.styles);
    let byKey = byStyle?.get(style);
    const cacheKey = `${gap}|${unordered ? 1 : 0}|${context.variant}|${context.tokens.codePath}`;
    const cached = byKey?.get(cacheKey);
    if (cached) return cached;
    const built = buildNativeStyle(style, context, gap, unordered);
    if (!byStyle) nativeStyleCache.set(context.styles, byStyle = new WeakMap());
    if (!byKey) byStyle.set(style, byKey = new Map());
    byKey.set(cacheKey, built);
    return built;
  }
  return buildNativeStyle(style, context, gap, unordered);
}

function buildNativeStyle(style: TextProps["style"], context: RenderContext, gap = 0, unordered = false) {
  const base = StyleSheet.flatten(style) ?? {};
  const { styles, tokens, metrics } = context;
  const faviconSize = linkFaviconSize(metrics.bodySize);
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
    // Only favicons become images in native prose. iOS clips them with the shared image radius.
    inlineImage: { size: faviconSize },
    image: { borderRadius: faviconSize / 2 },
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

function IOSProse(props: Props) {
  const { context, tokens, text, prefix, style, blockTokens, gap, ...rest } = props;
  const selection = useContext(BlockSelectionContext);
  const { ready, warm, HostMarkdown } = useNativeProseWarmup();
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
      : text === undefined ? nativeProseSource(tokens ?? [], policy) : { markdown: escapeStandaloneProse(text), links: [], hosts: [] };
  }, [tokens, text, blockTokens, favicons, lookup]); // eslint-disable-line react-hooks/exhaustive-deps
  // Again when a site's state changes: a failure that has expired asks once more.
  useEffect(() => {
    for (const site of sites) prefetchFavicon(site);
  }, [sites, favicons]);
  const markdown = prefix ? escapeProse(prefix) + source.markdown : source.markdown;
  const unordered = blockTokens?.some((token) => token.type === "list" && !(token as Tokens.List).ordered) ?? false;
  const markdownStyle = useMemo(() => nativeStyle(style, context, gap, unordered), [style, context, gap, unordered]);
  if (!ready) {
    const fallback = renderFallbackProse(props, Boolean(selection?.selected));
    return warm && HostMarkdown ? <>{fallback}<HostMarkdownWarmup HostMarkdown={HostMarkdown} /></> : <>{fallback}</>;
  }
  const nativeProps = { ...rest, markdown, markdownStyle, style: [style, { backgroundColor: "transparent" }],
    // Fabric processes this ColorValue before UIKit applies it as tintColor.
    selectionColor: context.tokens.textSelectionTint,
    selectable: !selection?.selected, isGFM: true, allowFontScaling: rest.allowFontScaling ?? true, allowTrailingMargin: false,
    enableLinkPreview: false, enableBlockContextMenu: false, streamingAnimation: false,
    md4cFlags: blockTokens ? GROUP_FLAGS : FLAGS,
    selectionMenuConfig: { copyAsMarkdown: false, copyImageUrl: false, copyLabel: "Copy" } };
  // Ordinary prose carries no clipboard controllers, effects, or path-context subscriptions.
  const nativeNode = source.links.some((link) => link.kind !== "url")
    ? <IOSProseWithPaths component={NativeProse} nativeProps={nativeProps} source={source} context={context} />
    : source.links.length > 0
      ? <IOSProseWithWebLinks component={NativeProse} nativeProps={nativeProps} source={source} />
      : <NativeProse {...nativeProps} onLinkPress={() => selection?.cancel()} />;
  return <NativeProseBoundary fallback={() => renderFallbackProse(props, Boolean(selection?.selected))}>{nativeNode}</NativeProseBoundary>;
}

interface LinkEvent { nativeEvent: { url: string } }
function linkIndex(url: string): number {
  const match = /^bc-prose:\/\/(?:path\/)?(\d+)$/.exec(url);
  return match ? Number(match[1]) : -1;
}

/**
 * A hold on a web link copies its address, as `WebLink` does off the native
 * view. With `enableLinkPreview` off the native view withholds the system
 * link menu and reports the hold here instead, so a view without this
 * handler does nothing on a hold.
 */
function copyHeldLink(source: NativeProseSource, copy: ReturnType<typeof useCopy>["copy"]) {
  return ({ nativeEvent }: LinkEvent) => {
    const link = source.links[linkIndex(nativeEvent.url)];
    if (link?.kind === "url") void copy(link.target, { feedback: "toast", label: "Copy link" });
  };
}

/** Web links only: the clipboard, and none of the path subscriptions. */
function IOSProseWithWebLinks({ component: Component, nativeProps, source }: {
  component: ElementType; nativeProps: Record<string, unknown>; source: NativeProseSource;
}) {
  const selection = useContext(BlockSelectionContext);
  const { copy } = useCopy();
  return <Component {...nativeProps} onLinkPress={({ nativeEvent }: LinkEvent) => {
    selection?.cancel();
    const link = source.links[linkIndex(nativeEvent.url)];
    if (link?.kind === "url") openLink(link.target);
  }} onLinkLongPress={copyHeldLink(source, copy)} />;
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
    if (preview?.(absolutePath, copyLabel, undefined, { anchor: link.anchor })) return;
    // Another machine's path: the path is what a press copies, as where nothing opens it.
    if (paths.foreign) return void copy(absolutePath, { feedback: "toast", label: "Copy path" });
    if (link.anchor && paths.openSection) return paths.openSection(absolutePath, link.anchor);
    const reveal = context.onRevealPath ?? paths.reveal;
    if (capabilities.touch && !capabilities.hover) return copyLabel();
    if (!reveal) {
      void copy(absolutePath, { feedback: "toast", label: "Copy path" });
    } else reveal(absolutePath, copyLabel);
  }} onLinkLongPress={copyHeldLink(source, copy)} />;
}
