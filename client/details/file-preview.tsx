import React, { createContext, useContext, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { isMarkdownPath, previewsAsText, textFileRpc, type TextFileErrorKind } from "../../shared/text-file-rpc";
import { BlockPlacementContext, type BlockEntry } from "./contracts";
import { registerBlock } from "./block-registry";
import { detailsApi } from "./details-store";
import { getTextFile, loadTextFile, useTextFile } from "./text-file-store";
import type { RenderContext } from "../components/markdown/render/context";
import { resolveLocalLink } from "../components/markdown/render/local-path";
import { MarkdownView } from "../components/markdown/markdown-view";
import { HoverPreviewBody, HoverPreviewHeader, PreviewActionsContext } from "../ui/hover-preview";
import { ToolbarButton, ToolbarCopyButton } from "../ui/toolbar-button";
import { PreviewLines } from "../ui/preview-lines";
import { selectionColorProps } from "../components/text-selection";
import { PathContext } from "../ui/path-text";
import { shortenHome } from "../paths/format-path";
import { useHomeDirectory } from "../state/home-directory";
import { space } from "../components/theme-tokens";
import { TYPE } from "../ui/tokens/typography";
import { getEnhancerPreferences, useEnhancerPreferences } from "../preferences";
import { resolveLanguage } from "../i18n/settings-strings";

export { isMarkdownPath, previewsAsText };

const FILE_ERRORS: Record<TextFileErrorKind, { en: string; zh: string }> = {
  no_path: { en: "No path", zh: "没有路径" },
  not_local: { en: "Not a local path", zh: "不是本地路径" },
  unsupported: { en: "This file type does not open in the panel", zh: "这种文件不能在面板中打开" },
  missing: { en: "The file does not exist on the daemon host", zh: "daemon 主机上没有这个文件" },
  not_file: { en: "Not a file", zh: "不是文件" },
  too_large: { en: "The file is larger than 1 MB; open it in the editor", zh: "文件超过 1 MB，请用编辑器打开" },
  binary: { en: "Not a text file", zh: "不是文本文件" },
  read_failed: { en: "Could not read the file", zh: "无法读取文件" },
};

const STRINGS = {
  loading: { en: "Loading…", zh: "正在读取…" },
};

function say(text: { en: string; zh: string }, language = getEnhancerPreferences().language): string {
  return resolveLanguage(language) === "zh" ? text.zh : text.en;
}

/** The panel's message for a failed read. */
export function fileErrorText(errorKind: TextFileErrorKind | null, error: string, language = getEnhancerPreferences().language): string {
  if (!errorKind) return error;
  const message = say(FILE_ERRORS[errorKind], language);
  return errorKind === "read_failed" ? `${message}: ${error}` : message;
}

type FilePreviewContext = Pick<RenderContext, "tokens" | "variant" | "onRevealPath"> & {
  metrics: Pick<RenderContext["metrics"], "bodySize">;
};

interface PreviewTarget {
  agentId: string;
  at: number;
  path: string;
  context: FilePreviewContext;
  reveal: ((path: string) => void) | undefined;
}

type SidebarFile = Pick<PreviewTarget, "path" | "context" | "reveal"> & { bundle: boolean };
const SidebarFileContext = createContext<((file: SidebarFile) => void) | null>(null);

/** The board owns this panel for the lifetime of the selected task. */
export function SidebarFilePanel({ children }: { children?: React.ReactNode }) {
  const [file, open] = useState<SidebarFile | null>(null);
  const close = () => open(null);
  return <SidebarFileContext.Provider value={open}>
    {children}
    {file ? <View testID="sidebar-file-panel" style={[StyleSheet.absoluteFill, { backgroundColor: file.context.tokens.v2.surface0 }]}>
      <PreviewActionsContext.Provider value={{ maximizable: false, maximized: true, maximize: close, close, fill: true }}>
        <FilePreview key={file.path} {...file} />
      </PreviewActionsContext.Provider>
    </View> : null}
  </SidebarFileContext.Provider>;
}

// Links in separate rows share the details panel for their agent.
const pendingOpens = new Map<string, object>();

/** Registers the file as a details block (kept as a tombstone, which the panel can still show) and opens it. */
function openFilePreview({ agentId, at, path, title, context, reveal }: PreviewTarget & { title: string }): void {
  const id = `${agentId}:file:${path}`;
  const copies = () => {
    const file = getTextFile(path);
    return [
      { id: "path", label: "Copy path", icon: "Link", text: path },
      ...(file?.status === "ready" ? [{ id: "content", label: "Copy file content", icon: "Copy", text: file.text }] : []),
    ];
  };
  const entry: BlockEntry = {
    id, agentId, at, kind: "tool", seq: 0, mounted: true, navigable: false, hasBody: true,
    title, titleMono: true, compactTitle: true, subtitle: [],
    // As the work card's file changes: a desktop side panel beside the timeline, the drawer on a phone.
    icon: "FileText", readsImage: false, dismissOnOutside: true, reserveTimeline: true,
    render: () => <FilePreview agentId={agentId} at={at} path={path} context={context} reveal={reveal} />,
    copies,
  };
  registerBlock(entry).release();
  detailsApi.open(agentId, id, { navigable: false, detent: "full" });
}

/**
 * Opens a file in the panel; false when it cannot preview as text. A failed
 * read calls `onMissing` for a missing file and `onUnreadable` for any other
 * failure; without them the read fails with a toast.
 */
export type FilePreviewOpen = (absolutePath: string, onMissing?: () => void, onUnreadable?: () => void) => boolean;

/**
 * Routes a file press to the enclosing task sidebar or timeline details panel.
 */
export function useFilePreview(context: FilePreviewContext, knownPath?: string): FilePreviewOpen | null {
  const placement = useContext(BlockPlacementContext);
  const sidebar = useContext(SidebarFileContext);
  const paths = useContext(PathContext);
  const { blockDetails } = useEnhancerPreferences();
  const fallbackHome = useHomeDirectory(placement !== null && blockDetails && paths.home === undefined);
  const home = paths.home ?? fallbackHome;
  const read = useRpc(textFileRpc);
  const toast = useToast();
  if ((!placement && !sidebar) || !blockDetails) return null;
  const reveal = context.onRevealPath ?? paths.reveal;
  const cwd = paths.cwd ?? "";
  if (knownPath !== undefined && !textPreviewPath(knownPath, cwd)) return null;
  return (target, onMissing, onUnreadable) => {
    if (sidebar && /\.xcresult[\\/]?$/i.test(target)) {
      const path = resolveLocalLink(target.replace(/[\\/]$/, ""), cwd);
      sidebar({ path: home && path.startsWith("~/") ? home + path.slice(1) : path, context, reveal, bundle: true });
      return true;
    }
    const absolutePath = textPreviewPath(target, cwd);
    if (!absolutePath) return false;
    if (sidebar) {
      const path = resolveLocalLink(absolutePath, cwd);
      sidebar({ path, context, reveal, bundle: false });
      void loadTextFile(path, (target) => read({ cwd, path: target }));
      return true;
    }
    if (!placement) return false;
    const { agentId, at } = placement;
    const request = {};
    pendingOpens.set(agentId, request);
    void loadTextFile(absolutePath, (path) => read({ cwd, path })).then((file) => {
      if (pendingOpens.get(agentId) !== request) return;
      pendingOpens.delete(agentId);
      if (!file) return;
      if (file.status === "error") {
        if (file.errorKind === "missing" && onMissing) return onMissing();
        if (onUnreadable) return onUnreadable();
        const language = getEnhancerPreferences().language;
        const message = fileErrorText(file.errorKind, file.error, language);
        const separator = resolveLanguage(language) === "zh" ? "：" : ": ";
        toast.error(file.errorKind === "missing" ? message + separator + shortenHome(file.path ?? absolutePath, home) : message);
        return;
      }
      const shownPath = file.path || absolutePath;
      openFilePreview({ agentId, at, path: shownPath, title: shortenHome(shownPath, home), context, reveal });
    });
    return true;
  };
}

function textPreviewPath(target: string, cwd: string): string | null {
  // `index.ts:12`, `index.ts:12-20`, `index.ts#L12-L20` name the file; the panel shows it whole.
  const path = target
    .replace(/#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i, "")
    .replace(/(?::\d+){1,2}(?:-\d+)?$/, "");
  if (!previewsAsText(path)) return null;
  // Without the agent's directory the daemon would resolve a relative path from its own.
  if (!cwd && !/^(?:~(?:[\\/]|$)|[\\/]|[A-Za-z]:[\\/])/.test(path)) return null;
  return path;
}

function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : cut === 0 ? "/" : "";
}

function FilePreview({ agentId, at = 0, path, context, reveal, bundle }: { agentId?: string; at?: number; bundle?: boolean; path: string; context: FilePreviewContext; reveal: ((path: string) => void) | undefined }) {
  const { tokens, metrics, variant } = context;
  const { language } = useEnhancerPreferences();
  // A relative link inside the file names a file beside it.
  const outer = useContext(PathContext);
  const file = useTextFile(path);
  const shownPath = file?.status === "ready" && file.path ? file.path : path;
  const paths = useMemo(() => ({ ...outer, cwd: folderOf(shownPath), reveal: reveal ?? outer.reveal }), [outer, shownPath, reveal]);
  const placement = useMemo(() => agentId ? { agentId, at, kind: "tool" as const } : null, [agentId, at]);
  const markdown = isMarkdownPath(path);
  const [raw, setRaw] = useState(false);
  const text = file?.text ?? null;
  const lines = useMemo(() => text?.split("\n") ?? [], [text]);
  const mono = { color: tokens.foreground, fontFamily: tokens.fontMono,
    fontSize: tokens.typography.mono.size, lineHeight: tokens.typography.mono.lineHeight };
  let body: React.ReactNode;
  if (bundle) {
    body = <Text selectable {...selectionColorProps()} style={mono}>{path}</Text>;
  } else if (text !== null && markdown && !raw) {
    body = <MarkdownView text={text} tokens={tokens} variant={variant} size={metrics.bodySize} onRevealPath={reveal} />;
  } else if (text !== null) {
    body = <PreviewLines text={text} lines={lines} tokens={tokens} style={mono} />;
  } else {
    const message = file?.status === "error" ? fileErrorText(file.errorKind, file.error, language) : say(STRINGS.loading, language);
    body = <View style={{ paddingVertical: space.md }}>
      <Text style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi,
        fontSize: TYPE.label.size, lineHeight: TYPE.label.lineHeight }}>{message}</Text>
    </View>;
  }
  return <>
    <HoverPreviewHeader tokens={tokens} icon="FileText" iconLabel={agentId ? undefined : shownPath.split(/[\\/]/).pop()} left={markdown && text !== null ? (
      <ToolbarButton icon={raw ? "FileText" : "Code"} label={raw ? "Render Markdown" : "Show raw text"}
        onPress={() => setRaw((value) => !value)} tokens={tokens} />
    ) : undefined}>
      {/* One child: the header takes only its first child as the toolbar's right-hand group. */}
      <>
        {reveal ? <ToolbarButton icon="ExternalLink" label={bundle ? "Open containing folder" : "Open file"} onPress={() => reveal(bundle ? folderOf(path) : shownPath)} tokens={tokens} /> : null}
        {file?.status === "ready" ? <ToolbarCopyButton text={file.text} label="Copy file content" tokens={tokens} /> : null}
      </>
    </HoverPreviewHeader>
    <HoverPreviewBody key={raw ? "raw" : "rendered"}><BlockPlacementContext.Provider value={placement}><PathContext.Provider value={paths}>{body}</PathContext.Provider></BlockPlacementContext.Provider></HoverPreviewBody>
  </>;
}
