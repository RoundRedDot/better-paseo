import React, { useContext, useEffect, useRef, useState } from "react";
import { Image, Platform, Pressable, Text, View, Dimensions, useWindowDimensions, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import type { Token } from "../../../vendor/marked";
import { useEnhancerPreferences } from "../../../preferences";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { CopyButton } from "../../../ui/copy-button";
import { useCopy } from "../../../ui/use-copy";
import { useHover } from "../../../ui/use-hover";
import { TimelineToolbarContext, ToolbarButton, ToolbarItem, ToolbarMetricsContext } from "../../../ui/toolbar-button";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import { useTimelineActionVisibility } from "../../../ui/timeline-actions";
import { useReducedMotion } from "../../../ui/use-reduced-motion";
import { PointMenu } from "../../../ui/menu/point-menu";
import { DETAILS_BREAKPOINTS } from "../../../details/layout-model";
import { CodexFileIcon, type FileGlyph } from "./codex-file-icons";
import { PathContext } from "../../../ui/path-text";
import { ChatComposerContext, composerQuoteText } from "../../../ui/chat-composer";
import { useDisclosure, hashText } from "../../../state/disclosure-store";
import { useHomeDirectory } from "../../../state/home-directory";
import { fileSize, useFileStat } from "../../../file-stat";
import { useImageFile, isImagePath } from "../../../image-file";
import { ImageViewer } from "../../image-viewer";
import { formatPath } from "../../../paths/format-path";
import { previewsAsText } from "../../../../shared/text-file-rpc";
import { useFilePreview } from "../../../details/file-preview";
import { openLink } from "../../open-link";
import { mix, withAlpha as colorWithAlpha } from "../../theme-tokens";
import { fadeGradientStyle } from "../../../ui/fade-gradient";
import { insertIntoComposer } from "../../selection-actions";
import { codexFileName, codexPath, urlFileName, type CodexFollowup, type CodexToken, type WritingSection } from "../codex";
import { blockSelectionText } from "./block-selection";
import type { RenderContext } from "./context";
import { resolveLocalLink } from "./local-path";
import { MarkdownProse } from "./prose";
import { selectionColorProps } from "../../text-selection";
import { FILE_ICON_BOX, FILE_ROW_PADDING, FOLLOWUP_HEIGHT, THREAD_NOTE_HEIGHT, WRITING_HEADER_HEIGHT } from "./codex-metrics";
import { ProseSpan } from "../../../ui/prose-text";
import { lexBlock } from "../lex";
import { inlineTranslationText, InlineTranslateButtonWithTokens, InlineTranslationNoticeWithTokens, MarkdownCardTranslation, type InlineTranslationState } from "../../../translation/inline";

type Zh = boolean;
const pick = (zh: Zh, cn: string, en: string) => (zh ? cn : en);

function useZh(): boolean {
  const { language } = useEnhancerPreferences();
  return resolveLanguage(language) === "zh";
}

// ---------------------------------------------------------------------------
// Writing blocks

const WRITING_KINDS: Record<string, { icon: string; zh: string; en: string }> = {
  document: { icon: "FileText", zh: "文档", en: "Document" },
  email: { icon: "Mail", zh: "邮件", en: "Email" },
  chat_message: { icon: "MessageSquare", zh: "消息", en: "Message" },
  social_post: { icon: "Megaphone", zh: "社媒帖子", en: "Social post" },
};
const DRAFT = { icon: "PenLine", zh: "成稿", en: "Draft" };

/** Lines of body a long settled card shows before "Show all". */
const FOLD_LINES = 14;
const FADE_HEIGHT = 50;

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

/** Characters of CJK text and words of the rest: what "520 字" counts. */
export function writingLength(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0;
  const words = text.replace(CJK, " ").match(/[\p{L}\p{N}]+(?:['\u2019-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  return cjk + words;
}

function lengthLabel(variant: string, count: number, zh: Zh): string | null {
  if (count === 0 || (variant !== "document" && variant !== "social_post")) return null;
  if (!zh) return count === 1 ? "1 word" : `${count} words`;
  if (variant === "social_post") return `${count} 字`;
  return count >= 100 ? `约 ${Math.round(count / 10) * 10} 字` : `${count} 字`;
}

/** The first line of a document that reads as its title: short, alone, not a sentence. */
export function writingTitle(tokens: readonly Token[]): { title: string; rest: Token[] } | null {
  const index = tokens.findIndex((token) => token.type !== "space");
  const first = tokens[index];
  if (!first || first.type !== "paragraph") return null;
  const text = first.raw.trim();
  if (!text || text.includes("\n") || [...text].length > 40 || /[.!?:;,\u3001\u3002\uff01\uff0c\uff0e\uff1a\uff1b\uff1f]$/.test(text)) return null;
  const rest = tokens.slice(index + 1);
  if (!rest.some((token) => token.type !== "space")) return null;
  return { title: text, rest };
}

function mailto(attrs: Record<string, string>, body: string): string | null {
  if (!attrs.recipient) return null;
  const query = [["cc", attrs.cc], ["bcc", attrs.bcc], ["subject", attrs.subject], ["body", body]]
    .filter((entry): entry is [string, string] => !!entry[1])
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
  return `mailto:${attrs.recipient.split(/[,;]\s*/).map(encodeURIComponent).join(",")}${query ? `?${query}` : ""}`;
}

export function CodexWritingCard({ token, context, open, renderTokens }: {
  token: CodexToken;
  context: RenderContext;
  /** The card is the tail of a reply that is still streaming. */
  open: boolean;
  renderTokens(tokens: Token[], key: string): React.ReactNode;
}) {
  const { tokens, metrics } = context;
  const zh = useZh();
  const variant = token.attrs.variant ?? "standard";
  const kind = WRITING_KINDS[variant] ?? DRAFT;
  const sections = token.sections ?? [];
  const [tone, setTone] = useState(0);
  const section: WritingSection | undefined = sections[Math.min(tone, sections.length - 1)];
  const writing = open && token.closed === false;
  const body = section?.text.trim() ?? "";
  const plain = section ? blockSelectionText(section.tokens) : "";
  const length = lengthLabel(variant, writingLength(plain), zh);
  const hasTitle = variant !== "email" && variant !== "chat_message" && variant !== "social_post";
  // Watched while it streamed: stays open, also once the reply ends. Read later: a long one starts folded.
  const [liveAtMount] = useState(open);
  const [expanded, setExpanded] = useDisclosure(`codex-writing:${token.attrs.id ?? ""}:${hashText(token.raw)}`, liveAtMount);
  const [height, setHeight] = useState(0);
  const limit = FOLD_LINES * metrics.bodyLineHeight;
  const foldable = !writing && height > limit * 1.25;
  const folded = foldable && !expanded;
  const textStyle = { color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: metrics.bodySize, lineHeight: metrics.bodyLineHeight };
  const muted = { color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: metrics.bodySize - 2 };
  const link = mailto(token.attrs, body);
  const fields = variant === "email"
    ? ([[pick(zh, "收件人", "To"), token.attrs.recipient], [pick(zh, "抄送", "Cc"), token.attrs.cc], [pick(zh, "密送", "Bcc"), token.attrs.bcc], [pick(zh, "主题", "Subject"), token.attrs.subject]] as const)
      .filter((field): field is readonly [string, string] => !!field[1])
    : [];
  const onLayout = (event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height);
  const renderCard = (inline?: InlineTranslationState) => {
    const translated = inlineTranslationText(inline);
    const visibleTokens = translated !== null
      ? lexBlock(translated, false, false)
      : section?.tokens;
    const titled = hasTitle && visibleTokens ? writingTitle(visibleTokens) : null;
    return <View testID="codex-writing" accessibilityLabel={`${pick(zh, kind.zh, kind.en)}${titled ? `：${titled.title}` : ""}`}
    style={{ borderWidth: 1, borderColor: tokens.v2.border, borderRadius: 8, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: WRITING_HEADER_HEIGHT, paddingLeft: 14, paddingRight: 6,
        backgroundColor: tokens.v2.surface1, borderBottomWidth: 1, borderBottomColor: tokens.v2.border }}>
        <Icon name={kind.icon} size={15} color={tokens.foregroundMuted} />
        <Text selectable={false} numberOfLines={1} style={[muted, { fontWeight: "500", flexShrink: 1 }]}>
          {pick(zh, kind.zh, kind.en)}
          {writing ? <Text style={muted}>{pick(zh, " · 正在写…", " · Writing…")}</Text> : length ? <Text style={muted}>{` · ${length}`}</Text> : null}
        </Text>
        <View style={{ flex: 1 }} />
        <TimelineToolbarContext.Provider value>
          {!writing && link ? <ToolbarButton timelineAction icon="ExternalLink" label={pick(zh, "用邮件打开", "Open in Mail")} onPress={() => openLink(link)} tokens={tokens} /> : null}
          {!writing && inline && body ? <InlineTranslateButtonWithTokens state={inline} tokens={tokens} testID="codex-writing-translate" timeline /> : null}
          {!writing && body ? <CopyButton timelineAction text={body} tokens={tokens} label={pick(zh, "复制", "Copy")} /> : null}
        </TimelineToolbarContext.Provider>
      </View>
      {fields.length ? <View style={{ paddingHorizontal: 16, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: tokens.v2.border }}>
        {fields.map(([label, value], index) => <View key={label} style={{ flexDirection: "row", gap: 12, paddingVertical: 6,
          borderTopWidth: index ? 1 : 0, borderTopColor: tokens.v2.surface2 }}>
          <Text selectable={false} style={[muted, { width: 52, lineHeight: metrics.bodyLineHeight }]}>{label}</Text>
          <Text selectable {...selectionColorProps()} style={[textStyle, { flex: 1, fontSize: metrics.bodySize - 1 }, label === pick(zh, "主题", "Subject") && { fontWeight: "600" }]}>{value}</Text>
        </View>)}
      </View> : null}
      {sections.length > 1 ? <View accessibilityRole="tablist" style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, paddingHorizontal: 14, paddingTop: 10 }}>
        {sections.map((item, index) => {
          const selected = item === section;
          return <Pressable key={index} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => setTone(index)}
            style={{ height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: "center",
              backgroundColor: selected ? tokens.foreground : tokens.v2.surface2 }}>
            <Text selectable={false} style={{ fontFamily: tokens.fontUi, fontSize: metrics.bodySize - 2, fontWeight: selected ? "500" : "400",
              color: selected ? tokens.surface0 : tokens.foregroundMuted }}>{item.label}</Text>
          </Pressable>;
        })}
      </View> : null}
      <View style={{ overflow: "hidden", maxHeight: folded ? limit : undefined }}>
        <View testID="codex-writing-body" onLayout={onLayout} style={{ paddingHorizontal: 18, paddingTop: 14, paddingBottom: 16, gap: 10 }}>
          {inline ? <InlineTranslationNoticeWithTokens state={inline} tokens={tokens} /> : null}
          {titled ? <MarkdownProse context={context} style={[textStyle, { fontSize: metrics.bodySize + 3, lineHeight: metrics.bodyLineHeight + 4, fontWeight: "600" }]}
            text={titled.title} /> : null}
          {visibleTokens ? renderTokens(titled ? titled.rest : visibleTokens, `t${Math.min(tone, sections.length - 1)}`) : null}
        </View>
        {folded ? (
          <View
            testID="codex-writing-fade"
            pointerEvents="none"
            style={[{ position: "absolute", left: 0, right: 0, bottom: 0, height: FADE_HEIGHT }, fadeGradientStyle(tokens.surface0, "to bottom")]}
          />
        ) : null}
      </View>
      {foldable ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
        style={{ height: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderTopWidth: 1, borderTopColor: tokens.v2.border }}>
        <Text selectable={false} style={muted}>{expanded ? pick(zh, "收起", "Show less") : pick(zh, "展开全文", "Show all")}</Text>
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={tokens.foregroundMuted} />
      </Pressable> : null}
    </View>;
  };
  return <MarkdownCardTranslation text={body} streaming={writing}>{renderCard}</MarkdownCardTranslation>;
}

// ---------------------------------------------------------------------------
// Output files

interface FileKind { id: FileGlyph; zh: string; en: string }

const KINDS: Array<[RegExp, FileKind]> = [
  [/^pdf$/, { id: "pdf", zh: "PDF 文档", en: "PDF document" }],
  [/^(docx?|odt|rtf|pages)$/, { id: "document", zh: "Word 文档", en: "Word document" }],
  [/^(xlsx?|xlsm|csv|tsv|numbers|ods)$/, { id: "spreadsheet", zh: "电子表格", en: "Spreadsheet" }],
  [/^(pptx?|key|odp)$/, { id: "presentation", zh: "演示文稿", en: "Presentation" }],
  [/^(png|jpe?g|gif|webp|avif|bmp|ico|svg|heic|tiff?)$/, { id: "image", zh: "图片", en: "Image" }],
  [/^(zip|tar|gz|tgz|bz2|xz|7z|rar)$/, { id: "archive", zh: "压缩包", en: "Archive" }],
  [/^(mp4|mov|m4v|webm|mkv|avi)$/, { id: "video", zh: "视频", en: "Video" }],
  [/^(mp3|wav|m4a|aac|flac|ogg)$/, { id: "audio", zh: "音频", en: "Audio" }],
];
const ARTIFACT_KINDS: Record<string, FileKind> = {
  document: { id: "document", zh: "文档", en: "Document" },
  spreadsheet: { id: "spreadsheet", zh: "电子表格", en: "Spreadsheet" },
  workbook: { id: "spreadsheet", zh: "电子表格", en: "Spreadsheet" },
  presentation: { id: "presentation", zh: "演示文稿", en: "Presentation" },
  image: { id: "image", zh: "图片", en: "Image" },
};

export function fileKind(name: string, artifactKind?: string): FileKind {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  for (const [pattern, kind] of KINDS) if (pattern.test(extension)) return kind;
  if (artifactKind && ARTIFACT_KINDS[artifactKind]) return ARTIFACT_KINDS[artifactKind]!;
  if (extension && previewsAsText(name)) return { id: "text", zh: "文本", en: "Text" };
  return extension
    ? { id: "file", zh: `${extension.toUpperCase()} 文件`, en: `${extension.toUpperCase()} file` }
    : { id: "file", zh: "文件", en: "File" };
}

function parentOf(path: string): string | null {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : null;
}


const FILE_ACTION_METRICS = { button: 32, icon: 16 };
const FILE_CONTENT_START = 56;
type FileLayout = "desktop" | "phone" | "tablet" | "narrow-tablet";
type FileAction = { key: string; icon: string; label: string; onSelect(): void };

function FileActions({ actions, layout, tokens, fill, hovered, visible }: {
  actions: FileAction[];
  layout: FileLayout;
  tokens: RenderContext["tokens"];
  fill: string;
  hovered: boolean;
  visible: boolean;
}) {
  const reduced = useReducedMotion();
  const desktop = layout === "desktop";
  const stacked = layout === "narrow-tablet";
  const overlay = {
    position: "absolute", right: 8, top: 0, bottom: 0, zIndex: 1,
    opacity: visible ? 1 : 0,
    transitionProperty: "opacity", transitionDuration: reduced || (visible && !hovered) ? "0ms" : "120ms",
  } as ViewStyle;
  return <View testID="codex-file-actions"
    pointerEvents={desktop && !visible ? "none" : "box-none"}
    style={[{ flexDirection: "row", alignItems: "center", gap: 4 },
      desktop ? overlay : { marginRight: 8 },
      stacked && { flexWrap: "wrap", marginLeft: FILE_CONTENT_START, paddingBottom: 8 }]}>
    {desktop ? <View pointerEvents="none" style={{
      position: "absolute", top: 0, bottom: 0, left: -24, right: -8,
      backgroundImage: `linear-gradient(to right, ${colorWithAlpha(fill, 0)}, ${fill} 24px, ${fill})`,
    } as ViewStyle} /> : null}
    <ToolbarMetricsContext.Provider value={FILE_ACTION_METRICS}>
      {actions.map(({ key, label, icon, onSelect }) => desktop
        ? <ToolbarButton key={key} label={label} icon={icon} onPress={onSelect} tokens={tokens} timelineAction />
        : <ToolbarItem key={key} label={label} onPress={onSelect}
          tokens={tokens} buttonStyle={{ borderRadius: 6, ...(stacked ? { width: "auto", paddingHorizontal: 6 } : {}) }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name={icon} size={16} color={tokens.foregroundMuted} />
            {stacked ? <Text style={{ color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: 12 }}>{label}</Text> : null}
          </View>
        </ToolbarItem>)}
    </ToolbarMetricsContext.Provider>
  </View>;
}

function FileRow({ token, context, first, layout, pointer }: {
  token: CodexToken; context: RenderContext; first: boolean; layout: FileLayout; pointer: boolean;
}) {
  const { tokens, metrics } = context;
  const zh = useZh();
  const paths = useContext(PathContext);
  const fallbackHome = useHomeDirectory(paths.home === undefined && !paths.foreign);
  const home = paths.home ?? fallbackHome;
  const { copy } = useCopy();
  const rowRef = useRef<View>(null);
  const { hovered, hoverProps } = useHover(rowRef);
  const { visible, focusProps } = useTimelineActionVisibility(hovered);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [viewerPath, setViewerPath] = useState<string | null>(null);
  const raw = token.attrs.path!;
  const target = token.target ?? "local";
  const local = target === "local" ? codexPath(raw) : null;
  const absolute = local === null ? null : resolveLocalLink(local, paths.cwd);
  const name = target === "url" ? urlFileName(raw) : codexFileName(local ?? raw);
  const kind = fileKind(name, token.attrs.artifact_kind);
  const stat = useFileStat(absolute, paths.cwd ?? "");
  const image = useImageFile(absolute !== null && kind.id === "image" && isImagePath(absolute) ? absolute : undefined, paths.cwd ?? null);
  const preview = useFilePreview(context);
  const missing = stat?.exists === false;
  useEffect(() => {
    if (viewerPath !== null && (missing || viewerPath !== absolute)) setViewerPath(null);
  }, [absolute, missing, viewerPath]);
  // Another machine's file: nothing reveals it here; the row copies its path.
  const reveal = paths.foreign ? undefined : context.onRevealPath ?? paths.reveal;
  const phone = layout === "phone";
  const desktop = layout === "desktop";
  const stacked = layout === "narrow-tablet";
  const folder = absolute === null ? null : parentOf(absolute);
  const where = target === "url" ? (() => { try { return new URL(raw).host; } catch { return null; } })()
    : folder !== null && !phone ? formatPath(folder, { roots: paths.roots, cwd: paths.cwd, home, mode: paths.mode }).displayPath : null;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : pick(zh, kind.zh, kind.en);
  const meta = missing ? pick(zh, "文件已不在原位置", "No longer at this path")
    : [extension, stat?.bytes != null ? fileSize(stat.bytes) : null].filter(Boolean).join(" · ");
  const copyLabel = target === "url" ? pick(zh, "复制链接", "Copy link") : pick(zh, "复制路径", "Copy path");
  const copyPath = () => void copy(absolute ?? raw, { feedback: "toast", label: copyLabel });
  const open = () => {
    if (target === "url") return openLink(raw, context.links?.openBrowserBeside);
    if (absolute === null || missing) return;
    if (preview?.(absolute)) return;
    if (!pointer && image?.dataUri) {
      setViewerPath(absolute);
      return;
    }
    if (!pointer || !reveal) copyPath();
    else reveal(absolute);
  };
  const actions: FileAction[] = [];
  if (!missing) {
    const openLabel = pick(zh, "打开", "Open");
    if (target === "url") actions.push({ key: "open", icon: "ExternalLink", label: openLabel, onSelect: open });
    if (absolute !== null && !desktop && preview && previewsAsText(absolute)) {
      actions.push({ key: "preview", icon: "Eye", label: pick(zh, "预览", "Preview"), onSelect: open });
    } else if (absolute !== null && reveal) {
      actions.push({ key: "open", icon: "ExternalLink", label: openLabel, onSelect: () => reveal(absolute) });
    }
    if (folder !== null && reveal) actions.push({
      key: "folder", icon: "FolderOpen", label: pick(zh, "打开所在文件夹", "Open folder"), onSelect: () => reveal(folder),
    });
  }
  if (target !== "name") actions.push({ key: "copy", icon: "Copy", label: copyLabel, onSelect: copyPath });
  const pressable = target === "url" || (absolute !== null && !missing);
  const hoverFill = mix(tokens.surface0, tokens.foreground, 0.04);
  const metaStyle = { color: tokens.foregroundMuted, fontFamily: tokens.fontUi,
    fontSize: metrics.bodySize - 3, lineHeight: metrics.bodyLineHeight - 6 };
  const fileActions = actions.length > 0 && !phone
    ? <FileActions actions={actions} layout={layout} tokens={tokens} fill={hovered ? hoverFill : tokens.surface0} hovered={hovered} visible={visible} />
    : null;

  return <View ref={rowRef} testID="codex-file-row" {...(desktop ? focusProps : {})}
    style={{ backgroundColor: hovered && desktop ? hoverFill : tokens.surface0 }}>
    {!first ? <View testID="codex-file-divider" pointerEvents="none"
      style={{ position: "absolute", top: 0, left: FILE_CONTENT_START, right: 0, height: 1, backgroundColor: tokens.v2.border }} /> : null}
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Pressable testID="codex-file-output" accessibilityRole={pressable ? "link" : undefined} accessibilityLabel={name}
        disabled={!pressable} onPress={open} onLongPress={!pointer && image?.dataUri && !missing ? copyPath : undefined} {...(Platform.OS === "web" ? {} : hoverProps)}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 12,
          paddingVertical: FILE_ROW_PADDING, paddingLeft: 12, paddingRight: 8,
          backgroundColor: pressed ? tokens.v2.surface1 : "transparent" })}>
        {image?.dataUri && !missing
          ? <Image testID="codex-file-thumbnail" source={{ uri: image.dataUri }} resizeMode="cover" accessibilityIgnoresInvertColors
            style={{ width: FILE_ICON_BOX, height: FILE_ICON_BOX, borderRadius: 6, borderWidth: 1, borderColor: tokens.v2.border }} />
          : <CodexFileIcon kind={missing ? "missing" : target === "url" ? "link" : kind.id} tokens={tokens} />}
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text testID="codex-file-name" selectable={false} numberOfLines={2} ellipsizeMode="tail"
            style={{ color: missing ? tokens.foregroundMuted : tokens.foreground, fontFamily: tokens.fontUi,
              fontSize: metrics.bodySize, lineHeight: metrics.bodyLineHeight - 2, fontWeight: "500",
              ...(Platform.OS === "web" ? { overflowWrap: "anywhere" } : {}) }}>{name}</Text>
          <View style={{ flexDirection: "row" }}>
            <Text selectable={false} numberOfLines={1} style={missing ? [metaStyle, { color: tokens.warning, flexShrink: 1 }] : metaStyle}>{meta}</Text>
            {where ? <Text selectable={false} numberOfLines={1} ellipsizeMode="middle" style={[metaStyle, { flexShrink: 1 }]}>{` · ${where}`}</Text> : null}
          </View>
        </View>
      </Pressable>
      {phone && actions.length > 0 ? <Pressable testID="codex-file-menu-button" accessibilityRole="button"
        accessibilityLabel={pick(zh, "文件操作", "File actions")} accessibilityState={{ expanded: menu !== null }}
        onPress={(event) => {
          const { pageX, pageY } = event.nativeEvent;
          setMenu({ x: pageX, y: pageY });
        }}
        style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <Icon name="Ellipsis" size={16} color={tokens.foregroundMuted} />
      </Pressable> : null}
      {!desktop && !stacked ? fileActions : null}
    </View>
    {desktop || stacked ? fileActions : null}
    {menu ? <PointMenu point={menu} sections={[{ key: "file", items: actions }]} theme={tokens.hostTheme} width={240}
      closeLabel={pick(zh, "关闭菜单", "Close menu")} testID="codex-file-menu" onClose={() => setMenu(null)} /> : null}
    {viewerPath !== null && viewerPath === absolute && image?.dataUri && !missing ? (
      <ImageViewer open onClose={() => setViewerPath(null)} uri={image.dataUri}
        width={image.width} height={image.height} label={name} tokens={tokens} path={absolute}
        onReveal={reveal ? () => reveal(absolute) : undefined} />
    ) : null}
  </View>;
}

export function CodexFileGroup({ files, context }: { files: readonly CodexToken[]; context: RenderContext }) {
  const window = useWindowDimensions();
  const input = useInputCapabilities();
  const screen = Platform.OS === "android" ? Dimensions.get("screen") : window;
  const desktop = Platform.OS === "web" && input.hover;
  const tablet = !desktop && (Platform.OS === "ios" && Platform.isPad
    || Math.min(screen.width, screen.height) >= DETAILS_BREAKPOINTS.drawerEnter);
  const [wide, setWide] = useState(false);
  const layout = desktop ? "desktop" : tablet ? wide ? "tablet" : "narrow-tablet" : "phone";
  const onLayout = (event: LayoutChangeEvent) => setWide(event.nativeEvent.layout.width > 420);
  return <View testID="codex-file-group" onLayout={tablet ? onLayout : undefined}
    style={{ alignSelf: "flex-start", width: desktop ? 440 : "100%", maxWidth: tablet ? 560 : "100%", borderWidth: 1,
      borderColor: context.tokens.v2.border, borderRadius: 8, overflow: "hidden" }}>
    {files.map((file, index) => <FileRow key={index} token={file} context={context} first={index === 0} layout={layout} pointer={input.hover} />)}
  </View>;
}

// ---------------------------------------------------------------------------
// Follow-ups and created threads

/** Puts a follow-up's prompt in the message box, or on the clipboard where there is none. */
export function useFollowup(): (item: CodexFollowup, from: Element | null) => void {
  const composer = useContext(ChatComposerContext);
  const toast = useToast();
  const { copy } = useCopy();
  const zh = useZh();
  return (item, from) => {
    const added = Platform.OS === "web"
      ? insertIntoComposer(item.prompt, from, false)
      : composer?.appendText(composerQuoteText(item.prompt)) ?? false;
    if (added) toast.show(pick(zh, "已填入输入框", "Added to the message box"));
    else void copy(item.prompt, { feedback: "toast", label: pick(zh, "复制建议", "Copy suggestion") });
  };
}

export function CodexFollowups({ items, context }: { items: readonly CodexFollowup[]; context: RenderContext }) {
  const { tokens, metrics } = context;
  const send = useFollowup();
  const anchor = useRef<View>(null);
  return <View ref={anchor} testID="codex-followups" style={{ alignItems: "flex-start", gap: 6 }}>
    {items.map((item, index) => <FollowupChip key={index} item={item} context={context} metrics={metrics} tokens={tokens}
      onPress={() => send(item, anchor.current as unknown as Element | null)} />)}
  </View>;
}

function FollowupChip({ item, onPress, context, tokens, metrics }: {
  item: CodexFollowup; onPress(): void; context: RenderContext; tokens: RenderContext["tokens"]; metrics: RenderContext["metrics"];
}) {
  const { hovered, hoverProps } = useHover();
  return <Pressable accessibilityRole="button" accessibilityHint={item.prompt} onPress={onPress} {...hoverProps}
    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: FOLLOWUP_HEIGHT, maxWidth: "100%",
      paddingLeft: 10, paddingRight: 12, paddingVertical: 6, borderRadius: FOLLOWUP_HEIGHT / 2, borderWidth: 1, borderColor: tokens.v2.border,
      backgroundColor: pressed || hovered ? tokens.v2.surface2 : context.tokens.surface0 })}>
    <Icon name="CornerDownRight" size={14} color={tokens.foregroundMuted} />
    <Text selectable={false} style={{ flexShrink: 1, color: tokens.foreground, fontFamily: tokens.fontUi, fontSize: metrics.bodySize - 1 }}>{item.label}</Text>
  </Pressable>;
}

/** A follow-up written inside other text: a link that fills the message box. */
export function InlineFollowup({ item, context }: { item: CodexFollowup; context: RenderContext }) {
  const send = useFollowup();
  return <ProseSpan accessibilityRole="link" accessibilityHint={item.prompt} style={context.styles.link}
    onPress={(event) => {
      // Read now: Fabric recycles the event once the handler returns.
      const from = Platform.OS === "web" ? event.currentTarget as unknown as Element : null;
      send(item, from);
    }}>{item.label}</ProseSpan>;
}

export function CodexThreadNote({ context }: { context: RenderContext }) {
  const { tokens, metrics } = context;
  const zh = useZh();
  return <View testID="codex-thread" style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: THREAD_NOTE_HEIGHT }}>
    <Icon name="MessageSquarePlus" size={15} color={tokens.foregroundMuted} />
    <Text selectable={false} style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: metrics.bodySize - 1 }}>
      {pick(zh, "已在 Codex 中新建一个会话", "Started a new Codex thread")}
    </Text>
  </View>;
}
