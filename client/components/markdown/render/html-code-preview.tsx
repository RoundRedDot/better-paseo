import React, { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { Pressable, Text, View } from "react-native";
import { HtmlFrame, Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { CODE_HEADER_HEIGHT, SyntaxHighlightBlock } from "../../syntax-highlight";
import { space } from "../../theme-tokens";
import type { RenderContext } from "./context";
import { HoverPreview, HoverPreviewBody, HoverPreviewContext, HoverPreviewHeader, useHoverPreview } from "../../../ui/hover-preview";
import { ToolbarActionButton, ToolbarButton, ToolbarCopyButton, ToolbarFoldButton } from "../../../ui/toolbar-button";
import { PreviewLines } from "../../../ui/preview-lines";
import { BlockPlacementContext, type BlockEntry } from "../../../details/contracts";
import { registerBlock, type BlockRegistration } from "../../../details/block-registry";
import { detailsApi } from "../../../details/details-store";
import { PageFrame } from "../../../details/page-frame";
import { wrapSvgHtml } from "../../../details/host-frames";
import { useEnhancerPreferences } from "../../../preferences";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import { TimelineCardToolbar, timelineCardSurface } from "../../../ui/timeline-card";

const HTML_FENCES: Record<string, true> = { html: true, htm: true };
const SVG_FENCES: Record<string, true> = { svg: true };

export function isHtmlOrSvgFence(language: string): boolean {
  const lower = language.toLowerCase();
  return HTML_FENCES[lower] === true || SVG_FENCES[lower] === true;
}

// Keep generated apps separate from PageFrame's zoom and messaging bridge.
function AppFrame({ html, panel = false, color }: { html: string; panel?: boolean; color: string }) {
  const [failed, setFailed] = useState(false);
  const { language } = useEnhancerPreferences();
  const zh = resolveLanguage(language) === "zh";
  if (failed) return <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
    <Text style={{ color, flex: 1 }}>{zh ? "预览失败" : "Preview failed"}</Text>
    <Pressable accessibilityRole="button" testID="codex-app-retry" onPress={() => setFailed(false)}
      style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}>
      <Text style={{ color, fontWeight: "600" }}>{zh ? "重新加载" : "Retry"}</Text>
    </Pressable>
  </View>;
  const policy = `<meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'; script-src-attr 'none'; worker-src 'none'">`;
  return <HtmlFrame html={policy + html} fill={panel} autoHeight={panel ? undefined : { min: 140, max: 560 }}
    onError={() => setFailed(true)} testID="codex-app-frame" />;
}

interface HtmlCodePreviewProps {
  code: string;
  language: string;
  context: RenderContext;
  closed: boolean;
  showLineNumbers: boolean;
  appTitle?: string;
}

/**
 * Renders ```html and ```svg code fences with a live sandboxed `HtmlFrame` preview,
 * a Source / Preview toggle, and a full-panel details view.
 */
export function HtmlCodePreview({ code, language, context, closed, showLineNumbers, appTitle }: HtmlCodePreviewProps) {
  const { tokens, metrics } = context;
  const placement = useContext(BlockPlacementContext);
  const owner = useContext(HoverPreviewContext);
  const preferences = useEnhancerPreferences();
  const capabilities = useInputCapabilities();
  const key = useId();
  const id = `${placement?.agentId}:${placement?.at}:html:${key}:preview`;
  const enabled = preferences.blockDetails && placement !== null && !owner;
  const preview = useHoverPreview(true, enabled ? id : undefined, { windowOnly: true });
  const isSvg = SVG_FENCES[language.toLowerCase()] === true;
  const [rendered, setRendered] = useState(!!appTitle);
  const [panelRaw, setPanelRaw] = useState(false);
  const [wrap, setWrap] = useState(true);
  const lines = useMemo(() => code.split("\n"), [code]);
  const htmlDoc = useMemo(() => (isSvg ? wrapSvgHtml(code, tokens.isDark) : code), [code, isSvg, tokens.isDark]);
  const monoStyle = useMemo(() => ({
    color: tokens.foreground,
    fontFamily: tokens.fontMono,
    fontSize: tokens.typography.mono.size,
    lineHeight: tokens.typography.mono.lineHeight,
  }), [tokens.foreground, tokens.fontMono, tokens.typography.mono.size, tokens.typography.mono.lineHeight]);

  const title = appTitle ?? (isSvg ? "SVG" : "HTML");
  const renderPanelContent = () => (
    <>
      <HoverPreviewHeader
        tokens={tokens}
        icon="Code"
        streaming={!closed}
        textSize={panelRaw}
      >
        {/* One child: the header takes only its first child as the toolbar's right-hand group. */}
        <>
          {/* A page's render / source toggle sits with its copy on the right. */}
          <ToolbarActionButton
            timelineAction
            icon={panelRaw ? "Eye" : "Code"}
            label={panelRaw ? "View rendered" : "View source"}
            onPress={() => setPanelRaw((value) => !value)}
            tokens={tokens}
          />
          <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
        </>
      </HoverPreviewHeader>
      <HoverPreviewBody fullBleed={!panelRaw && !isSvg} fillContent={!panelRaw} key={panelRaw ? "raw" : "rendered"}>
        {panelRaw ? (
          <PreviewLines text={code} lines={lines} tokens={tokens} style={monoStyle} />
        ) : (
          <View testID="html-code-panel-frame" style={{ flex: 1, minHeight: 360 }}>
            {appTitle ? <AppFrame html={code} color={tokens.foreground} panel /> :
              <PageFrame Frame={HtmlFrame} tokens={tokens} html={htmlDoc} frameId="html-code-panel-iframe" />}
          </View>
        )}
      </HoverPreviewBody>
    </>
  );

  const entry = useRef<BlockEntry | null>(null);
  const registration = useRef<BlockRegistration | null>(null);
  entry.current = enabled ? {
    id,
    agentId: placement!.agentId,
    at: placement!.at,
    kind: "code",
    seq: 0,
    mounted: true,
    navigable: false,
    hasBody: true,
    title,
    titleMono: false,
    subtitle: [],
    icon: "Code",
    readsImage: false,
    render: renderPanelContent,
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

  const open = enabled && preview.pop ? () => {
    setPanelRaw(false);
    if (!capabilities.hover) {
      detailsApi.open(placement!.agentId, id, { detent: "full", navigable: false });
    } else {
      preview.pop!();
      preview.maximize();
    }
  } : undefined;

  const zh = resolveLanguage(preferences.language) === "zh";
  const tabs = appTitle && [true, false].map(previewing => {
    const active = previewing === rendered;
    const color = active ? tokens.foreground : tokens.foregroundMuted;
    return <Pressable key={String(previewing)} accessibilityRole="tab" accessibilityState={{ selected: active }}
      testID={previewing ? "codex-app-preview" : "codex-app-source"} onPress={() => setRendered(previewing)}
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 36,
        flexShrink: 1, paddingHorizontal: 6, borderRadius: 6, backgroundColor: active ? tokens.v2.surface2 : undefined }}>
      <Icon name={previewing ? "Eye" : "Code"} size={15} color={color} />
      <Text numberOfLines={1} style={{ color, fontSize: 13, fontFamily: tokens.fontUi, fontWeight: "500", flexShrink: 1 }}>
        {previewing ? zh ? "预览" : "Preview" : zh ? "源码" : "Source"}
      </Text>
    </Pressable>;
  });
  const actions = closed ? (
    <>
      {!rendered ? (
        <ToolbarButton timelineAction icon={wrap ? "WrapText" : "AlignLeft"} label={wrap ? "Do not wrap lines" : "Wrap lines"}
          onPress={() => setWrap(!wrap)} tokens={tokens} />
      ) : null}
      {!appTitle && <ToolbarButton timelineAction icon={rendered ? "Code" : "Eye"} label={rendered ? "View source" : "View rendered"}
        onPress={() => setRendered(!rendered)} tokens={tokens} />}
      {open ? <ToolbarButton timelineAction icon="Maximize2" label="Open preview in a window" onPress={open} tokens={tokens} /> : null}
      <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
    </>
  ) : null;

  return (
    <View ref={preview.anchorRef}>
      <View testID="html-code-card" style={[appTitle
        ? { borderRadius: 12, borderColor: tokens.v2.border, borderWidth: 1, overflow: "hidden" }
        : timelineCardSurface(tokens), { marginVertical: metrics.codeCompact ? space.xs : space.sm }]}>
        {appTitle ? <View style={{ backgroundColor: tokens.v2.surface1, borderBottomWidth: 1, borderBottomColor: tokens.v2.border }}>
          <TimelineCardToolbar testID="html-code-toolbar" title="" leading={tabs} tokens={tokens} height={44}>{actions}</TimelineCardToolbar>
        </View> : <TimelineCardToolbar testID="html-code-toolbar" title={title} tokens={tokens} height={CODE_HEADER_HEIGHT}>{actions}</TimelineCardToolbar>}
        {rendered && closed ? (
          <View testID="html-code-inline-preview" style={{ padding: space.xs }}>
            {appTitle ? <AppFrame html={code} color={tokens.foreground} /> :
              <HtmlFrame html={htmlDoc} autoHeight={{ min: 140, max: 560 }} testID="html-code-inline-frame" />}
          </View>
        ) : (
          <View style={{ paddingHorizontal: space.md, paddingVertical: space.sm }}>
            <SyntaxHighlightBlock
              code={code}
              language={language}
              tokens={tokens}
              compact={metrics.codeCompact}
              showLineNumbers={showLineNumbers}
              highlight={closed}
              bare
              embedded
              scrollX
              wrap={wrap}
            />
          </View>
        )}
      </View>
      {preview.open ? (
        <HoverPreview preview={preview} tokens={tokens} wrapDisabled={!panelRaw}>
          {renderPanelContent()}
        </HoverPreview>
      ) : null}
    </View>
  );
}

/**
 * Renders a Mermaid diagram via Paseo's host `<Markdown>` while registering a
 * details-panel view so readers can expand large diagrams or inspect their source.
 */
export function MermaidDiagramBlock({ raw, code, context }: { raw: string; code: string; context: RenderContext }) {
  const { tokens } = context;
  const placement = useContext(BlockPlacementContext);
  const owner = useContext(HoverPreviewContext);
  const preferences = useEnhancerPreferences();
  const capabilities = useInputCapabilities();
  const key = useId();
  const id = `${placement?.agentId}:${placement?.at}:mermaid:${key}:preview`;
  const enabled = preferences.blockDetails && placement !== null && !owner;
  const preview = useHoverPreview(true, enabled ? id : undefined, { windowOnly: true });
  const [panelRaw, setPanelRaw] = useState(false);
  const lines = useMemo(() => code.split("\n"), [code]);
  const monoStyle = useMemo(() => ({
    color: tokens.foreground,
    fontFamily: tokens.fontMono,
    fontSize: tokens.typography.mono.size,
    lineHeight: tokens.typography.mono.lineHeight,
  }), [tokens.foreground, tokens.fontMono, tokens.typography.mono.size, tokens.typography.mono.lineHeight]);

  const renderPanelContent = () => (
    <>
      <HoverPreviewHeader
        tokens={tokens}
        icon="GitBranch"
      >
        {/* One child: the header takes only its first child as the toolbar's right-hand group. */}
        <>
          <ToolbarFoldButton
            timelineAction
            icon={panelRaw ? "Eye" : "Code"}
            label={panelRaw ? "View rendered" : "View source"}
            onPress={() => setPanelRaw((value) => !value)}
            tokens={tokens}
          />
          <ToolbarCopyButton timelineAction text={code} label="Copy code" tokens={tokens} />
        </>
      </HoverPreviewHeader>

      <HoverPreviewBody key={panelRaw ? "raw" : "rendered"}>
        {panelRaw ? (
          <PreviewLines text={code} lines={lines} tokens={tokens} style={monoStyle} />
        ) : (
          <Markdown>{raw}</Markdown>
        )}
      </HoverPreviewBody>
    </>
  );

  const entry = useRef<BlockEntry | null>(null);
  const registration = useRef<BlockRegistration | null>(null);
  entry.current = enabled ? {
    id,
    agentId: placement!.agentId,
    at: placement!.at,
    kind: "code",
    seq: 0,
    mounted: true,
    navigable: false,
    hasBody: true,
    title: "Mermaid",
    titleMono: false,
    subtitle: [],
    icon: "GitBranch",
    readsImage: false,
    render: renderPanelContent,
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

  const open = enabled && preview.pop ? () => {
    setPanelRaw(false);
    if (!capabilities.hover) {
      detailsApi.open(placement!.agentId, id, { detent: "full", navigable: false });
    } else {
      preview.pop!();
      preview.maximize();
    }
  } : undefined;

  return (
    <View ref={preview.anchorRef}>
      <Markdown>{raw}</Markdown>
      {open ? (
        <View style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: space.xs }}>
          <ToolbarButton timelineAction icon="Maximize2" label="Open preview in a window" onPress={open} tokens={tokens} />
        </View>
      ) : null}
      {preview.open ? (
        <HoverPreview preview={preview} tokens={tokens} wrapDisabled={!panelRaw}>
          {renderPanelContent()}
        </HoverPreview>
      ) : null}
    </View>
  );
}
