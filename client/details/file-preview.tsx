import React, { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useHostRpc, useRpc } from "../debug/use-rpc";
import * as pluginClient from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { isHtmlPath } from "../../shared/file-rpc";
import { useRevealPath } from "../use-reveal-path";
import { isImagePath, type ImageFile } from "../image-file";
import { imageRpc } from "../../shared/image-rpc";
import { ImagePreview } from "../components/image-preview";
import { TEXT_PREVIEW_MIB, isMarkdownPath, isPdfPath, isSvgPath, isVideoPath, pdfFileRpc, previewsAsText, textFileRpc, workspacePanelOnly, type TextFileErrorKind } from "../../shared/text-file-rpc";
import { copyOpenerFallback, fileOpenError } from "../i18n/file-open-error";
import { BlockPlacementContext, DetailsShellContext, type BlockEntry, type Detent, type DetailsShellValue, type DetailsZoom } from "./contracts";
import { SIDEBAR_SURFACE_SELECTOR, type StageRect } from "./layout-model";
import { FloatingPanel } from "./shell/floating-panel";
import { BottomDrawer } from "./shell/bottom-drawer";
import { createBodyScroll, DetailsBodyContext } from "./shell/body-handover";
import type { DragTarget } from "./shell/gestures";
import { holdHostGestures } from "../ui/hold-host-gestures";
import { useReducedMotion } from "../ui/use-reduced-motion";
import { createZoomControls } from "./shell/zoom-controls";
import { PageFrame } from "./page-frame";
import { registerBlock } from "./block-registry";
import { beginDetailsOpen, detailsApi } from "./details-store";
import { getTextFile, loadTextFile, useTextFile, type TextFileReply } from "./text-file-store";
import { loadPdfFile, usePdfFile } from "./pdf-file-store";
import { hostDocumentFrame, hostHtmlFrame, isPdfFilePanelRegistered, resolveUseFileUrl, usePdfBlobUrl, wrapSvgHtml } from "./host-frames";
import type { RenderContext } from "../components/markdown/render/context";
import { fileLocation, resolveLocalLink } from "../components/markdown/render/local-path";
import { markdownHeadingLine, missingHeading } from "./markdown-heading";
import { MarkdownView } from "../components/markdown/markdown-view";
import { DetailsBodyScrolledContext, HoverPreviewBody, HoverPreviewHeader, PreviewActionsContext, PreviewChromeContext, usePanelWrap, type PreviewActions } from "../ui/hover-preview";
import { TextZoomContext, zoomTokens, useZoomedTokens } from "../ui/text-zoom";
import { ToolbarActionButton, ToolbarCopyButton } from "../ui/toolbar-button";
import { PreviewLines, SourcePreviewLines } from "../ui/preview-lines";
import { selectionColorProps } from "../components/text-selection";
import { PathContext } from "../ui/path-text";
import { shortenHome } from "../paths/format-path";
import { useHomeDirectory } from "../state/home-directory";
import { space } from "../components/theme-tokens";
import { TYPE } from "../ui/tokens/typography";
import { getEnhancerPreferences, updateEnhancerPreferences, useEnhancerPreferences } from "../preferences";
import { clampDetailsZoom, DETAILS_ZOOM_DEFAULT } from "../../shared/preferences-settings";
import { resolveLanguage } from "../i18n/settings-strings";
import { NoComposerContext } from "../ui/chat-composer";
import { useInputCapabilities } from "../ui/use-input-capabilities";
import { KEY_OWNER } from "../ui/key-owner";

export { isMarkdownPath, previewsAsText };

const FILE_ERRORS: Record<TextFileErrorKind, { en: string; zh: string }> = {
  no_path: { en: "No path", zh: "没有路径" },
  not_local: { en: "Not a local path", zh: "不是本地路径" },
  unsupported: { en: "This file type does not open in the panel", zh: "这种文件不能在面板中打开" },
  missing: { en: "The file does not exist on the daemon host", zh: "daemon 主机上没有这个文件" },
  ambiguous: { en: "Multiple matching files in workspace; specify a fuller path", zh: "工作区内存在多个同名文件，请指定更完整的路径" },
  not_file: { en: "Not a file", zh: "不是文件" },
  too_large: { en: `The file exceeds ${TEXT_PREVIEW_MIB} MiB. Open it in the editor.`, zh: `文件超过 ${TEXT_PREVIEW_MIB} MiB，请用编辑器打开` },
  binary: { en: "Not a text file", zh: "不是文本文件" },
  read_failed: { en: "Could not read the file", zh: "无法读取文件" },
};

const STRINGS = {
  htmlTooLarge: { en: "The HTML file is larger than 20 MiB", zh: "HTML 文件超过 20 MiB" },
  loading: { en: "Loading…", zh: "正在读取…" },
};

function say(text: { en: string; zh: string }, language = getEnhancerPreferences().language): string {
  return resolveLanguage(language) === "zh" ? text.zh : text.en;
}

/** The panel's message for a failed read. */
export function fileErrorText(errorKind: TextFileErrorKind | null, error: string, language = getEnhancerPreferences().language, path = ""): string {
  if (errorKind === "too_large" && isHtmlPath(path)) return say(STRINGS.htmlTooLarge, language);
  if (!errorKind) return error;
  const message = say(FILE_ERRORS[errorKind], language);
  return errorKind === "read_failed" ? `${message}: ${error}` : message;
}

type FilePreviewContext = Pick<RenderContext, "tokens" | "onRevealPath">;

interface FileLocation { anchor?: string; lineStart?: number }
interface PreviewTarget extends FileLocation {
  agentId: string;
  at: number;
  path: string;
  context: FilePreviewContext;
  reveal: ((path: string) => void) | undefined;
}

type SidebarImageRead = () => Promise<ImageFile>;
type SidebarFile = FileLocation & Pick<PreviewTarget, "path" | "context" | "reveal"> & { bundle: boolean; remoteHostId?: string; image?: SidebarImageRead };
type SidebarOpen = (
  file: SidebarFile, load?: ReturnType<typeof loadTextFile>, onMissing?: () => void, onUnreadable?: () => void,
) => void;

function readErrorAction(errorKind: TextFileErrorKind | null, onMissing?: () => void, onUnreadable?: () => void) {
  if (errorKind === "ambiguous") return undefined;
  return errorKind === "missing" ? onMissing ?? onUnreadable : onUnreadable;
}
const SidebarFileContext = createContext<SidebarOpen | null>(null);

/**
 * A task from another host draws its timeline with that host's plugin
 * runtime, whose React contexts are separate instances from the task
 * sidebar's. Through this window-wide registry its file links reach the
 * sidebar drawer of the task showing it and read the file from that host.
 */
type RemoteTextRead = (input: { cwd: string; path: string }) => Promise<TextFileReply>;
interface TaskSidebarFileRequest extends FileLocation {
  hostId: string;
  agentId: string;
  path: string;
  cwd: string;
  tokens: FilePreviewContext["tokens"];
  /** Reads on the host that drew the link (its plugin runtime owns that RPC). */
  read: RemoteTextRead;
  /** Explicit image clicks retain the source runtime’s host-bound reader. */
  image?: SidebarImageRead;
  onMissing?: () => void;
  onUnreadable?: () => void;
}
type TaskSidebarFileOpener = (request: TaskSidebarFileRequest) => boolean;
const TASK_SIDEBAR_FILE_OPENERS = Symbol.for("better-paseo.task-sidebar-file-openers");
type TaskSidebarFileRegistry = {
  byTask: Map<string, Set<TaskSidebarFileOpener>>;
  readers: Map<string, (serverId: string, input: { cwd: string; path: string }) => Promise<TextFileReply>>;
};

function taskSidebarRegistry(): TaskSidebarFileRegistry {
  const store = globalThis as Record<symbol, TaskSidebarFileRegistry | undefined>;
  let registry = store[TASK_SIDEBAR_FILE_OPENERS];
  if (!registry) {
    registry = { byTask: new Map(), readers: new Map() };
    store[TASK_SIDEBAR_FILE_OPENERS] = registry;
  }
  return registry;
}

function openTaskSidebarFile(request: TaskSidebarFileRequest): boolean {
  const openers = taskSidebarRegistry().byTask.get(`${request.hostId}\u0000${request.agentId}`);
  if (!openers) return false;
  for (const opener of [...openers].reverse()) {
    if (opener(request)) return true;
  }
  return false;
}

/**
 * The side insets of the column around the task details (the desktop
 * sidebar's room for its resize handle and scroll bar). The file page
 * reaches over them, edge to edge with the column.
 */
type FileInsets = { left: number; right: number; inPlace?: boolean };
export const SidebarFileBleedContext = createContext<FileInsets | null>(null);

export function SidebarFileBleed({ insets, children }: { insets: FileInsets; children?: React.ReactNode }) {
  return <SidebarFileBleedContext.Provider value={insets}>{children}</SidebarFileBleedContext.Provider>;
}

/** The file preview belongs to the selected task, independently of its details. */
export function SidebarFilePanel({ taskId = null, children }: { taskId?: string | null; children?: React.ReactNode }) {
  const [selection, setSelection] = useState<{ taskId: string | null; file: SidebarFile | null }>({ taskId, file: null });
  if (selection.taskId !== taskId) setSelection({ taskId, file: null });
  const pending = useRef<SidebarFile | null>(null);
  useLayoutEffect(() => () => { pending.current = null; }, [taskId]);
  const open = useCallback<SidebarOpen>((file, load, onMissing, onUnreadable) => {
    pending.current = file;
    if (!load || (!onMissing && !onUnreadable)) {
      setSelection({ taskId, file });
      return;
    }
    void load.then((result) => {
      if (pending.current !== file) return;
      pending.current = null;
      if (!result) return;
      if (result.status === "error") {
        const action = readErrorAction(result.errorKind, onMissing, onUnreadable);
        if (action) return action();
      }
      setSelection({ taskId, file });
    });
  }, [taskId]);
  const close = useCallback(() => {
    pending.current = null;
    setSelection({ taskId, file: null });
  }, [taskId]);
  const file = selection.taskId === taskId ? selection.file : null;
  const panelRef = useRef<View>(null);
  const markerRef = useRef<View>(null);
  const bleed = useContext(SidebarFileBleedContext);
  const shown = file !== null;
  useEffect(() => shown ? bindSidebarFileEscape(panelRef.current, close) : undefined, [shown, close]);
  useEffect(() => {
    if (!taskId) return;
    const [hostId, agentId] = taskId.split("\u0000");
    if (!hostId || !agentId) return;
    const key = `${hostId}\u0000${agentId}`;
    const registry = taskSidebarRegistry();
    let openers = registry.byTask.get(key);
    if (!openers) registry.byTask.set(key, openers = new Set());
    let reader: ((serverId: string, input: { cwd: string; path: string }) => Promise<TextFileReply>) | undefined;
    const opener: TaskSidebarFileOpener = (request) => {
      if (request.hostId !== hostId || request.agentId !== agentId) return false;
      if (Platform.OS === "web") {
        const node = markerRef.current as unknown as { getClientRects?: () => { length: number } } | null;
        if (node?.getClientRects && node.getClientRects().length === 0) return false;
      }
      if (request.image) {
        open({ path: request.path, context: { tokens: request.tokens, onRevealPath: undefined }, reveal: undefined, bundle: false, remoteHostId: hostId, image: request.image });
        return true;
      }
      reader = (_serverId, input) => request.read(input);
      registry.readers.set(hostId, reader);
      const load = loadTextFile(request.path, (next) => request.read({ cwd: request.cwd, path: next }), hostId);
      open(
        { path: request.path, anchor: request.anchor, lineStart: request.lineStart, context: { tokens: request.tokens, onRevealPath: undefined }, reveal: undefined, bundle: false, remoteHostId: hostId },
        load,
        request.onMissing,
        request.onUnreadable,
      );
      return true;
    };
    openers.add(opener);
    return () => {
      openers!.delete(opener);
      if (openers!.size === 0) registry.byTask.delete(key);
      if (reader && registry.readers.get(hostId) === reader) registry.readers.delete(hostId);
    };
  }, [taskId, open]);
  return <SidebarFileContext.Provider value={open}>
    <View ref={markerRef} pointerEvents="none" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} />
    {children}
    {file && (bleed && !bleed.inPlace
      ? <SidebarFileDrawer key={file.path} file={file} close={close} bleed={bleed} panelRef={panelRef} />
      : <View ref={panelRef} testID="sidebar-file-panel" style={[StyleSheet.absoluteFill, bleed && { left: -bleed.left, right: -bleed.right }, { zIndex: 2, backgroundColor: file.context.tokens.v2.surface0 }]}>
          <SidebarFileShell key={file.path} file={file} close={close} />
        </View>)}
  </SidebarFileContext.Provider>;
}

const SIDEBAR_FILE_AGENT = "sidebar-file";
const noop = () => {};
const NO_STEP = { previous: false, next: false } as const;

function SidebarFileDrawer({ file, close, bleed, panelRef }: {
  file: SidebarFile;
  close(): void;
  bleed: { left: number; right: number };
  panelRef: React.RefObject<View | null>;
}) {
  const [stage, setStage] = useState<{ width: number; height: number; scrimFrame?: StageRect }>({ width: 0, height: 0 });
  const Panel = Platform.OS === "web" ? FloatingPanel : BottomDrawer;
  const [detent, setDetent] = useState<Detent>("fit");
  const [leaving, setLeaving] = useState(false);
  const dismiss = useCallback(() => setLeaving(true), []);
  const [body] = useState(createBodyScroll);
  const dragRef = useRef<DragTarget | null>(null);
  const reduced = useReducedMotion();
  return (
    <View
      ref={panelRef}
      testID="sidebar-file-panel"
      style={[StyleSheet.absoluteFill, { left: -bleed.left, right: -bleed.right, zIndex: 2, overflow: Platform.OS === "web" ? "visible" : "hidden" }]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        const root = Platform.OS === "web" ? panelRef.current as unknown as HTMLElement | null : null;
        const rect = root?.getBoundingClientRect?.();
        const surface = root?.closest?.(SIDEBAR_SURFACE_SELECTOR)?.getBoundingClientRect?.();
        const scrimFrame = rect && surface
          ? { left: surface.left - rect.left, top: surface.top - rect.top, width: surface.width, height: surface.height }
          : undefined;
        setStage((current) => current.width === width && current.height === height
          && current.scrimFrame?.left === scrimFrame?.left && current.scrimFrame?.top === scrimFrame?.top
          && current.scrimFrame?.width === scrimFrame?.width && current.scrimFrame?.height === scrimFrame?.height
          ? current : { width, height, scrimFrame });
      }}
    >
      {stage.width > 0 && stage.height > 0 && (
        <Panel
          inSidebar mouseDrag blockId={file.path} tokens={file.context.tokens} stage={stage} insets={{ top: 0, bottom: 0 }}
          detent={detent} onDetent={setDetent} reduced={reduced} entrance="slide"
          leaving={leaving} onExited={close} onClose={dismiss} onOutside={dismiss} onTop={noop}
          body={body} bodyAtTop={() => body.atTop()} dragRef={dragRef} hold={() => holdHostGestures(panelRef.current)}
        >
          <DetailsBodyContext.Provider value={body}>
            {/* File frames need a definite viewport even before their content loads. */}
            <View style={{ height: stage.height, flexShrink: 1, minHeight: 0 }}>
              <SidebarFileShell file={file} close={dismiss} detent={detent} />
            </View>
          </DetailsBodyContext.Provider>
        </Panel>
      )}
    </View>
  );
}

/**
 * The sidebar's file in the details panel's own chrome, as a file a work
 * step opens: its header (Back, the file's icon and path, ×) and toolbar
 * (wrap, text size, then the file's buttons, which fold into "⋯" when the
 * row is full). There is no block behind it: the shell value is the page's
 * own, with no neighbours to step to and nothing to widen.
 */
function SidebarFileShell({ file, close, detent }: { file: SidebarFile; close(): void; detent?: Detent }) {
  const tokens = zoomTokens(file.context.tokens, 0);
  const capabilities = useInputCapabilities();
  const outerPaths = useContext(PathContext);
  const paths = useMemo(
    () => (file.remoteHostId ? { ...outerPaths, foreign: true, remoteHostId: file.remoteHostId, home: undefined, reveal: undefined } : outerPaths),
    [outerPaths, file.remoteHostId],
  );
  const fallbackHome = useHomeDirectory(paths.home === undefined && !paths.foreign);
  const home = file.remoteHostId ? undefined : paths.home ?? fallbackHome;
  const read = useTextFile(file.path, file.remoteHostId);
  const shownPath = read?.status === "ready" && read.path ? read.path : file.path;
  const [wrapOn, toggleWrap] = usePanelWrap();
  const { detailsZoomPercent } = useEnhancerPreferences();
  const web = Platform.OS === "web";
  const zoom = useMemo<DetailsZoom | undefined>(() => web ? {
    base: DETAILS_ZOOM_DEFAULT,
    current: () => getEnhancerPreferences().detailsZoomPercent,
    preview: noop,
    commit(next) {
      const size = clampDetailsZoom(next);
      if (getEnhancerPreferences().detailsZoomPercent !== size) updateEnhancerPreferences({ detailsZoomPercent: size });
    },
  } : undefined, [web]);
  const textZoom = useMemo(() => ({ scale: detailsZoomPercent / 100 }), [detailsZoomPercent]);
  const title = shortenHome(shownPath, home);
  const entry = useMemo<BlockEntry>(() => ({
    id: `${SIDEBAR_FILE_AGENT}:${file.path}`, agentId: SIDEBAR_FILE_AGENT, at: 0, kind: "tool", seq: 0,
    navigable: false, hasBody: true, mounted: true, title, titleMono: true, compactTitle: true, subtitle: [],
    icon: "FileText", readsImage: false, render: () => null, copies: () => [],
  }), [file.path, title]);
  const [zoomControls] = useState(createZoomControls);
  const shell = useMemo<DetailsShellValue>(() => ({
    agentId: SIDEBAR_FILE_AGENT, entry, form: !detent ? "side" : Platform.OS === "web" ? "floating" : "drawer", detent: detent ?? "full", fullscreen: false,
    pointer: capabilities.hover, index: 0, count: 0, canStep: NO_STEP, step: noop, close, back: close, zoom, zoomControls,
  }), [entry, capabilities.hover, close, zoom, zoomControls, detent]);
  const [bodyScrolled, setBodyScrolled] = useState(false);
  const actions = useMemo<PreviewActions>(() => ({
    maximizable: false, maximized: false, maximize: noop, close, fill: true,
    wrap: { on: wrapOn, toggle: toggleWrap, tokens }, setBodyScrolled,
  }), [close, wrapOn, toggleWrap, tokens]);
  return <DetailsShellContext.Provider value={shell}>
    <PathContext.Provider value={paths}>
    <PreviewChromeContext.Provider value="details">
      <PreviewActionsContext.Provider value={actions}>
        <DetailsBodyScrolledContext.Provider value={bodyScrolled}>
          <TextZoomContext.Provider value={textZoom}>
            <NoComposerContext.Provider value>
              {file.image
                ? <SidebarImagePreview path={file.path} read={file.image} context={file.context} />
                : <FilePreview {...file} onSidebarBack={web ? close : undefined} />}
            </NoComposerContext.Provider>
          </TextZoomContext.Provider>
        </DetailsBodyScrolledContext.Provider>
      </PreviewActionsContext.Provider>
    </PreviewChromeContext.Provider>
    </PathContext.Provider>
  </DetailsShellContext.Provider>;
}

/** Mounted only after a click; the captured RPC reads on the link's host. */
function SidebarImagePreview({ path, read, context }: { path: string; read: SidebarImageRead; context: FilePreviewContext }) {
  const [file, setFile] = useState<ImageFile | null>(null);
  useEffect(() => {
    let active = true;
    setFile(null);
    void read().catch((error: unknown): ImageFile => ({
      dataUri: null, width: null, height: null, bytes: null,
      error: error instanceof Error ? error.message : String(error),
    })).then((reply) => { if (active) setFile(reply); });
    return () => { active = false; };
  }, [read]);
  return <>
    <HoverPreviewHeader tokens={context.tokens} icon="Image">
      <ToolbarCopyButton text={path} icon="Link" label="Copy path" tokens={context.tokens} />
    </HoverPreviewHeader>
    <HoverPreviewBody filePreview>
      <ImagePreview path={path} file={file} tokens={context.tokens} />
    </HoverPreviewBody>
  </>;
}

/**
 * Web: Escape or Backspace puts the sidebar's file away and returns to the task, before
 * the board's own Escape would clear the selection (the board listens on
 * the way up and skips a handled key). The key is the panel's only while it
 * is shown (Paseo keeps hidden panes mounted), focus is in its board or
 * nowhere, and nothing above it takes the key first: a hover preview, the
 * card menu, or a field the board blurs.
 */
export function bindSidebarFileEscape(node: unknown, close: () => void): () => void {
  if (Platform.OS !== "web") return () => {};
  const panel = node as HTMLElement | null;
  const doc = panel?.ownerDocument;
  if (!panel || !doc) return () => {};
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" && event.key !== "Backspace") return;
    if (event.repeat || event.isComposing || event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (typeof panel.getClientRects !== "function" || panel.getClientRects().length === 0) return;
    const scope = panel.closest?.(KEY_OWNER) ?? panel;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !scope.contains(active)) return;
    if (active?.isContentEditable || active?.closest?.('input, textarea, select, [role="textbox"]')) return;
    if (scope.querySelector?.('[data-testid="task-card-menu"]')) return;
    // The toolbar's "⋯" menu or a fullscreen image viewer takes Escape for itself.
    if (doc.querySelector?.('[data-testid="details-copy-menu"]')) return;
    if (doc.querySelector?.('[data-testid="image-viewer-layer"]')) return;
    if (hoverPreviewOpen(doc)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  doc.addEventListener("keydown", keydown, true);
  return () => doc.removeEventListener("keydown", keydown, true);
}

/** A hover preview's layer is up: its Escape closes it first. */
function hoverPreviewOpen(doc: Document): boolean {
  return Array.from(doc.querySelectorAll?.<HTMLElement>('[data-testid="hover-preview"]') ?? []).some((preview) => {
    try {
      return preview.matches(":popover-open");
    } catch {
      return preview.getClientRects().length > 0;
    }
  });
}

/** Registers the file as a details block (kept as a tombstone, which the panel can still show) and opens it. */
function openFilePreview({ agentId, at, path, anchor, lineStart, title, context, reveal, push, pdf = false }: PreviewTarget & { title: string; push: boolean; pdf?: boolean }): void {
  const id = `${agentId}:file:${path}`;
  const copies = () => {
    const file = pdf ? null : getTextFile(path);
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
    render: () => pdf
      ? <PdfFilePreview key={path} agentId={agentId} path={path} context={context} reveal={reveal} />
      : <FilePreview anchor={anchor} lineStart={lineStart} key={path} agentId={agentId} at={at} path={path} context={context} reveal={reveal} />,
    copies,
  };
  registerBlock(entry).release();
  detailsApi.open(agentId, id, { navigable: false, detent: "full", push });
}

/**
 * Opens a file in the panel; false when no text/PDF/image preview is available. A failed
 * read calls `onMissing` for a missing file and `onUnreadable` for any other
 * failure. Without a matching action the timeline shows a toast and the
 * sidebar shows the read error in its own preview.
 */
export type FilePreviewOpen = (
  absolutePath: string,
  onMissing?: () => void,
  onUnreadable?: () => void,
  options?: { surviveUnmount?: boolean; anchor?: string },
) => boolean;

// The build SDK predates Paseo 0.19. Without a selector the handle subscribes to no layout changes.
type FileLayout = {
  open(
    target: { panelId: "paseo/file"; params: { path: string; lineStart?: number; lineEnd?: number } },
    options?: { placement?: { type: "beside" | "explorer" | "focused" }; intent?: "reveal" | "new" | "background" },
  ): void;
};
export const useFileLayout = "useWorkspaceLayout" in pluginClient && typeof pluginClient.useWorkspaceLayout === "function"
  ? pluginClient.useWorkspaceLayout as (workspaceId: string) => FileLayout
  : () => null;

// Older hosts only provide installation-scoped RPCs.
type HostTextRpc = (contract: typeof textFileRpc) => (serverId: string, input: { cwd: string; path: string }) => Promise<TextFileReply>;
const useHostTextRpc = "useHostRpc" in pluginClient && typeof pluginClient.useHostRpc === "function"
  ? pluginClient.useHostRpc as HostTextRpc
  : () => null;

/**
 * Routes a file press to the enclosing task sidebar or timeline details panel.
 */
export function useFilePreview(context: FilePreviewContext, knownPath?: string): FilePreviewOpen | null {
  const placement = useContext(BlockPlacementContext);
  const sidebar = useContext(SidebarFileContext);
  // A link inside the details panel keeps the view it was pressed in, for Back.
  const inPanel = useContext(DetailsShellContext) !== null;
  const paths = useContext(PathContext);
  const bridgeHost = !sidebar && !paths.foreign ? paths.hostId : undefined;
  const bridgeAgent = bridgeHost ? paths.agentId : undefined;
  const capabilities = useInputCapabilities();
  const { blockDetails } = useEnhancerPreferences();
  const fallbackHome = useHomeDirectory((sidebar !== null || (placement !== null && blockDetails)) && paths.home === undefined);
  const home = paths.home ?? fallbackHome;
  const read = useRpc(textFileRpc);
  const readImage = useRpc(imageRpc);
  const readHostImage = useHostRpc(imageRpc);
  const readHost = useHostTextRpc(textFileRpc);
  const readPdf = useRpc(pdfFileRpc);
  const toast = useToast();
  const pending = useRef<{ claim: () => boolean; surviveUnmount: boolean } | null>(null);
  const timelineAgentId = !sidebar && blockDetails ? placement?.agentId : undefined;
  const workspace = !inPanel && !paths.foreign && timelineAgentId !== undefined && timelineAgentId === paths.agentId ? paths.workspace : undefined;
  const layout = useFileLayout(workspace?.id ?? "");
  // Touch-only devices (phones / touch tablets) have no split panes: `beside` opens
  // in the main pane and replaces the chat, so keep details previews on touch-only
  // devices unless the link asks for explicit line navigation. Workspace videos have
  // no details preview, and Paseo opens `paseo/file` as a sheet over the chat on a
  // compact layout, so let them use the workspace panel there too.
  const touchOnly = capabilities.touch && !capabilities.hover;
  // Cancel pending opens when switching to a different agent or workspace (even if surviveUnmount was set).
  const prevScope = useRef<{ agentId: string | undefined; workspaceId: string | undefined }>({
    agentId: timelineAgentId,
    workspaceId: workspace?.id,
  });
  useLayoutEffect(() => {
    const prev = prevScope.current;
    const agentChanged = prev.agentId !== timelineAgentId;
    // Do not cancel when workspaceId merely finishes hydrating from undefined -> string for the same agent.
    const workspaceChanged = prev.workspaceId !== undefined && prev.workspaceId !== workspace?.id;
    if (agentChanged || workspaceChanged) {
      pending.current?.claim();
      pending.current = null;
    }
    prevScope.current = { agentId: timelineAgentId, workspaceId: workspace?.id };
  }, [timelineAgentId, workspace?.id]);
  // Cancel pending opens on unmount, except when a caller explicitly hands off across a closing hover preview.
  useLayoutEffect(() => () => {
    if (pending.current && !pending.current.surviveUnmount) {
      pending.current.claim();
      pending.current = null;
    }
  }, []);
  if (!sidebar && (!placement || !blockDetails) && !(bridgeHost && bridgeAgent)) return null;
  if (paths.foreign) {
    const { remoteHostId, cwd = "" } = paths;
    const remoteRead = readHost ?? (remoteHostId ? taskSidebarRegistry().readers.get(remoteHostId) : undefined);
    if (!sidebar || !remoteHostId || !remoteRead) return null;
    const htmlAllowed = hostHtmlFrame() !== null;
    if (knownPath !== undefined) {
      const file = previewTarget(knownPath, cwd, false, Boolean(readHostImage) && isImagePath(knownPath));
      if (!file || (isHtmlPath(file.path) && !htmlAllowed)) return null;
    }
    return (target, onMissing, onUnreadable, options) => {
      const file = previewTarget(target, cwd, false, Boolean(readHostImage) && isImagePath(target));
      if (!file || (isHtmlPath(file.path) && !htmlAllowed)) return false;
      const path = resolveLocalLink(file.path, cwd);
      if (file.panelOnly && isImagePath(path) && readHostImage) {
        sidebar({ path, context, remoteHostId, reveal: undefined, bundle: false,
          image: () => readHostImage(remoteHostId, { cwd: folderOf(path), path }) });
        return true;
      }
      const load = loadTextFile(path, (next) => remoteRead(remoteHostId, { cwd, path: next }), remoteHostId);
      sidebar({ path, anchor: options?.anchor, lineStart: file.lines?.lineStart, context, remoteHostId, reveal: undefined, bundle: false }, load, onMissing, onUnreadable);
      return true;
    };
  }
  const reveal = context.onRevealPath ?? paths.reveal;
  const cwd = paths.cwd ?? "";
  // Only pass an explicit workspace directory (never fall back to a bare cwd root,
  // which could be a multi-repo parent folder like ~/workspace).
  const searchWorkspaceDirectory = paths.workspace?.directory;
  const canDocumentPdf = hostDocumentFrame() !== null && Platform.OS === "web";
  // Only route workspace PDFs into `paseo/file` when the host supports DocumentFrame + useFileUrl
  // (or our PDF file panel actually registered) and we're not on Android (where native DocumentFrame rejects PDFs).
  const hostCanRenderPdfPanel = isPdfFilePanelRegistered() || (hostDocumentFrame() !== null && resolveUseFileUrl() !== null);
  const canLayoutPdf = Boolean(layout && workspace && !touchOnly && Platform.OS !== "android" && hostCanRenderPdfPanel);
  const allowWorkspacePanel = Boolean(layout && workspace?.directory && !touchOnly);
  const allowTouchVideoPanel = Boolean(layout && workspace?.directory && touchOnly);
  if (knownPath !== undefined && !(sidebar && /\.xcresult[\\/]?$/i.test(knownPath)) && !previewTarget(knownPath, cwd, canDocumentPdf || canLayoutPdf,
    allowWorkspacePanel || Boolean(sidebar || (bridgeHost && bridgeAgent)) && isImagePath(knownPath), allowTouchVideoPanel)) return null;
  return (target, onMissing, onUnreadable, options) => {
    if (sidebar && /\.xcresult[\\/]?$/i.test(target)) {
      const path = resolveLocalLink(target.replace(/[\\/]$/, ""), cwd);
      sidebar({ path: home && path.startsWith("~/") ? home + path.slice(1) : path, context, reveal, bundle: true });
      return true;
    }
    const fileTarget = previewTarget(target, cwd, canDocumentPdf || canLayoutPdf,
      allowWorkspacePanel || Boolean(sidebar || (bridgeHost && bridgeAgent)) && isImagePath(target), allowTouchVideoPanel);
    if (!fileTarget) return false;
    const { path: targetPath, lines, pdf } = fileTarget;
    const anchor = options?.anchor;
    const location = { anchor, lineStart: lines?.lineStart };
    const absolutePath = home && targetPath.startsWith("~/") ? home + targetPath.slice(1) : targetPath;
    if (fileTarget.panelOnly && isImagePath(absolutePath) && (sidebar || (bridgeHost && bridgeAgent))) {
      const path = resolveLocalLink(absolutePath, cwd);
      // Only the clicked image gets a read rooted at its own directory. Automatic
      // Markdown images keep the agent's cwd and the existing confinement rules.
      const image = () => readImage({ cwd: folderOf(path), path });
      if (bridgeHost && bridgeAgent && openTaskSidebarFile({
        hostId: bridgeHost, agentId: bridgeAgent, path, cwd, tokens: context.tokens,
        read, image,
      })) return true;
      if (sidebar) {
        sidebar({ path, context, reveal, bundle: false, image });
        return true;
      }
      // Sidebar is closed and the workspace panel is unavailable (e.g. touch-only chat):
      // do not fall through to file.text, which rejects images with an unsupported toast.
      if (!allowWorkspacePanel) return false;
    }
    if (bridgeHost && bridgeAgent && !pdf && previewsAsText(absolutePath) && openTaskSidebarFile({
      ...location, hostId: bridgeHost, agentId: bridgeAgent, path: absolutePath, cwd, tokens: context.tokens,
      read: (input) => read({ ...input, ...(searchWorkspaceDirectory && { workspaceDirectory: searchWorkspaceDirectory }) }),
      onMissing, onUnreadable,
    })) return true;
    if (sidebar) {
      if (pdf) return false;
      const path = resolveLocalLink(absolutePath, cwd);
      sidebar(
        { ...location, path, context, reveal, bundle: false },
        loadTextFile(path, (next) => read({ cwd, path: next, ...(searchWorkspaceDirectory && { workspaceDirectory: searchWorkspaceDirectory }) })),
        onMissing,
        onUnreadable,
      );
      return true;
    }
    if (!placement || !blockDetails) return false;
    const { agentId, at } = placement;
    const claim = beginDetailsOpen(agentId);
    const entry = { claim, surviveUnmount: options?.surviveUnmount === true };
    pending.current = entry;
    const clearPending = () => { if (pending.current === entry) pending.current = null; };
    const canOpenInWorkspace = Boolean(layout && workspace && (!touchOnly || lines || (fileTarget.panelOnly && isVideoPath(fileTarget.path))));
    const workspaceDirectory = workspace?.directory ?? searchWorkspaceDirectory;
    const showError = (errorKind: TextFileErrorKind | null, error: string, resolvedPath?: string | null) => {
      const action = readErrorAction(errorKind, onMissing, onUnreadable);
      if (action) return action();
      const language = getEnhancerPreferences().language;
      const message = pdf && errorKind === "too_large"
        ? (resolveLanguage(language) === "zh" ? "PDF 超过 10 MB，请用外部应用打开" : "The PDF is larger than 10 MB; open it externally")
        : fileErrorText(errorKind, error, language, resolvedPath ?? absolutePath);
      const separator = resolveLanguage(language) === "zh" ? "：" : ": ";
      toast.error(errorKind === "missing" || errorKind === "ambiguous" ? message + separator + shortenHome(resolvedPath ?? absolutePath, home) : message);
    };
    const openInWorkspace = (shownPath: string, openLines?: { lineStart: number; lineEnd?: number }) => {
      if (!layout || !workspace) return false;
      try {
        layout.open(
          { panelId: "paseo/file", params: { path: shownPath, ...(openLines ?? {}) } },
          { placement: { type: "beside" } },
        );
        return true;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
        return true;
      }
    };
    // An explicit image press outside the workspace belongs directly to the
    // client file panel (file.text refuses outside-workspace images). Paths
    // inside the workspace still use `skipContentInWorkspace: true` so unique
    // workspace filename resolution (e.g. `preview.png` -> `assets/preview.png`)
    // keeps working without reading image bytes as text.
    if (canOpenInWorkspace && fileTarget.panelOnly && isImagePath(absolutePath) &&
        (!workspace?.directory || !isUnderDirectory(absolutePath, workspace.directory))) {
      clearPending();
      if (claim()) openInWorkspace(absolutePath);
      return true;
    }
    if (pdf) {
      if (canLayoutPdf && workspace?.directory) {
        void readPdf({
          cwd,
          path: absolutePath,
          workspaceDirectory: workspace.directory,
          skipContentInWorkspace: true,
          ...(!canDocumentPdf && { metadataOnly: true }),
        }).then((reply) => {
          clearPending();
          if (!claim()) return;
          if (reply.error) return showError(reply.errorKind ?? null, reply.error, reply.path);
          const shownPath = reply.path || absolutePath;
          if (reply.inWorkspace && openInWorkspace(shownPath)) return;
          if (!canDocumentPdf) {
            if (reveal) return reveal(shownPath);
            return showError("unsupported", "PDF preview unavailable", shownPath);
          }
          if (reply.base64 !== null) {
            void loadPdfFile(shownPath, async () => reply).then((loaded) => {
              if (!loaded || loaded.status === "error") return;
              openFilePreview({ agentId, at, path: shownPath, title: shortenHome(shownPath, home), context, reveal, push: inPanel, pdf: true });
            });
          }
        }).catch((error: unknown) => {
          clearPending();
          if (!claim()) return;
          showError(null, error instanceof Error ? error.message : String(error));
        });
        return true;
      }
      if (!canDocumentPdf) return false;
      void loadPdfFile(absolutePath, (path) => readPdf({ cwd, path, ...(workspaceDirectory && { workspaceDirectory }) })).then((file) => {
        clearPending();
        if (!claim() || !file) return;
        if (file.status === "error") return showError(file.errorKind, file.error, file.path);
        const shownPath = file.path || absolutePath;
        openFilePreview({ agentId, at, path: shownPath, title: shortenHome(shownPath, home), context, reveal, push: inPanel, pdf: true });
      });
      return true;
    }
    if (canOpenInWorkspace && workspace?.directory) {
      void read({ cwd, path: absolutePath, workspaceDirectory: workspace.directory, skipContentInWorkspace: !anchor }).then((reply) => {
        clearPending();
        if (!claim()) return;
        if (fileTarget.panelOnly && !reply.inWorkspace && (reply.errorKind === "unsupported" || reply.errorKind === "not_file")) {
          // Paseo's file panel opens absolute and home-relative paths outside the
          // workspace too, so videos there still reach the video panel instead of
          // the host opener or touch copy fallback.
          if ((isVideoPath(fileTarget.path) || isImagePath(fileTarget.path)) && reply.errorKind !== "not_file" && openInWorkspace(reply.path || absolutePath, lines)) return;
          if (onUnreadable) return onUnreadable();
          if (touchOnly) return onMissing?.();
          if (reveal) return reveal(absolutePath, onMissing);
        }
        if (anchor && reply.inWorkspace && reply.errorKind === "too_large") {
          toast.error(fileErrorText("too_large", reply.error ?? ""));
          openInWorkspace(reply.path || absolutePath);
          return;
        }
        if (reply.error) return showError(reply.errorKind ?? null, reply.error, reply.path);
        const shownPath = reply.path || absolutePath;
        if (reply.inWorkspace) {
          const lineStart = anchor && reply.text ? markdownHeadingLine(reply.text, anchor) : undefined;
          if (anchor && !lineStart) toast.error(missingHeading(anchor, resolveLanguage(getEnhancerPreferences().language) === "zh"));
          if (openInWorkspace(shownPath, lineStart ? { lineStart } : lines)) return;
        }
        // Outside workspace: seed text store with the returned body and open details preview.
        void loadTextFile(shownPath, async () => reply).then((loaded) => {
          if (!loaded) return;
          if (loaded.status === "error") return showError(loaded.errorKind, loaded.error, loaded.path);
          openFilePreview({ ...location, agentId, at, path: shownPath, title: shortenHome(shownPath, home), context, reveal, push: inPanel });
        });
      }).catch((error: unknown) => {
        clearPending();
        if (!claim()) return;
        showError(null, error instanceof Error ? error.message : String(error));
      });
      return true;
    }
    void loadTextFile(absolutePath, (path) => read({ cwd, path, ...(workspaceDirectory && { workspaceDirectory }) })).then((file) => {
      clearPending();
      if (!claim() || !file) return;
      if (file.status === "error") return showError(file.errorKind, file.error, file.path);
      const shownPath = file.path || absolutePath;
      openFilePreview({ ...location, agentId, at, path: shownPath, title: shortenHome(shownPath, home), context, reveal, push: inPanel });
    });
    return true;
  };
}

function previewTarget(target: string, cwd: string, allowPdf: boolean, allowWorkspacePanel = false, allowTouchVideoPanel = false) {
  const location = fileLocation(target);
  const { path } = location;
  const pdf = allowPdf && isPdfPath(path);
  const panelOnly = !pdf && !previewsAsText(path);
  const allowPanel = (allowWorkspacePanel || (allowTouchVideoPanel && isVideoPath(path))) && workspacePanelOnly(path);
  if (panelOnly && !allowPanel) return null;
  // Without the agent's directory the daemon would resolve a relative path from its own.
  if (!cwd && !/^(?:~(?:[\\/]|$)|[\\/]|[A-Za-z]:[\\/])/.test(path)) return null;
  return { ...location, pdf, panelOnly };
}

export function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (cut === 2 && /^[A-Za-z]:[\\/]/.test(path)) return path.slice(0, 3);
  return cut > 0 ? path.slice(0, cut) : cut === 0 ? path.slice(0, 1) : "";
}

function isUnderDirectory(path: string, directory: string): boolean {
  let normPath = path.replace(/\\/g, "/");
  let normDir = directory.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normDir) return false;
  if (/^[A-Za-z]:\//.test(normPath) && /^[A-Za-z]:(?:\/|$)/.test(normDir)) {
    normPath = normPath.toLowerCase();
    normDir = normDir.toLowerCase();
  }
  return normPath === normDir || normPath.startsWith(`${normDir}/`);
}

// Key events inside the sandbox do not bubble to the board. Only the sidebar
// listens for this message, and the page can only dismiss its own preview.
const SIDEBAR_BACK = "better-paseo:sidebar-file-back";
const sidebarBackScript = `<script>
window.addEventListener("keydown", function (event) {
  if (event.key !== "Escape" && event.key !== "Backspace") return;
  if (event.defaultPrevented || event.repeat || event.isComposing) return;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const active = document.activeElement;
  if (active && (active.isContentEditable || active.closest('input, textarea, select, [role="textbox"]'))) return;
  if (document.querySelector("dialog[open]")) return;
  event.preventDefault();
  window.parent.postMessage("${SIDEBAR_BACK}", "*");
});
</script>`;

// The top inset belongs to the document so it scrolls under the toolbar.
const filePageInset = `<script>
{
  const root = document.documentElement;
  root.style.paddingTop = "calc(" + getComputedStyle(root).paddingTop + " + ${space.sm}px)";
}
</script>`;

const FilePreview = memo(function FilePreview({ anchor, lineStart, agentId, at = 0, path, context, reveal, bundle, remoteHostId, onSidebarBack }: FileLocation & { onSidebarBack?: () => void; remoteHostId?: string; agentId?: string; at?: number; bundle?: boolean; path: string; context: FilePreviewContext; reveal: ((path: string) => void) | undefined }) {
  const tokens = zoomTokens(context.tokens, 0);
  const bodyTokens = useZoomedTokens(tokens);
  const { language } = useEnhancerPreferences();
  // Opening reveals the file on the daemon's machine, which a phone cannot see: as the image viewer, no button there.
  const capabilities = useInputCapabilities();
  const touchFirst = capabilities.touch && !capabilities.hover;
  // A relative link inside the file names a file beside it.
  const outer = useContext(PathContext);
  const file = useTextFile(path, remoteHostId);
  const shownPath = file?.status === "ready" && file.path ? file.path : path;
  const folder = folderOf(shownPath);
  const toast = useToast();
  const { reveal: revealPath } = useRevealPath(toast);
  const openFolder = useCallback(() => {
    if (!folder) return;
    void revealPath({ cwd: folder, path: shownPath, reveal: true })
      .then((result) => {
        if (result.error && !copyOpenerFallback(result, folder, shownPath, toast)) toast.error(fileOpenError(result));
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
  }, [folder, revealPath, shownPath, toast]);
  const paths = useMemo(() => ({ ...outer, cwd: folder || outer.cwd, reveal: reveal ?? outer.reveal }), [outer, folder, reveal]);
  const placement = useMemo(() => agentId ? { agentId, at, kind: "tool" as const } : null, [agentId, at]);
  const openInBrowser = useCallback(() => {
    if (!folder) return;
    void revealPath({ cwd: folder, path: shownPath, browser: true })
      .then((result) => {
        if (result.error && !copyOpenerFallback(result, folder, shownPath, toast)) toast.error(fileOpenError(result));
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
  }, [folder, revealPath, shownPath, toast]);
  const markdown = isMarkdownPath(shownPath);
  const HtmlFrame = hostHtmlFrame();
  const html = HtmlFrame !== null && isHtmlPath(shownPath);
  const svg = HtmlFrame !== null && isSvgPath(shownPath);
  const renderable = markdown || html || svg;
  const [raw, setRaw] = useState(false);
  const text = file?.text ?? null;
  const scroll = useRef<((y?: number) => void) | null>(null);
  const heading = useMemo(() => anchor && text ? markdownHeadingLine(text, anchor) : undefined, [anchor, text]);
  const lines = useMemo(() => text?.split("\n") ?? [], [text]);
  const mono = useMemo(() => ({
    color: bodyTokens.foreground,
    fontFamily: bodyTokens.fontMono,
    fontSize: bodyTokens.typography.mono.size,
    lineHeight: bodyTokens.typography.mono.lineHeight,
  }), [bodyTokens.foreground, bodyTokens.fontMono, bodyTokens.typography.mono.size, bodyTokens.typography.mono.lineHeight]);
  const shell = useContext(DetailsShellContext);
  const actions = useContext(PreviewActionsContext);
  const htmlShown = !bundle && text !== null && !markdown && (html || svg) && !raw;
  let body: React.ReactNode;
  if (bundle) {
    body = <Text selectable {...selectionColorProps()} style={mono}>{path}</Text>;
  } else if (text !== null && markdown && !raw) {
    body = <>
      {anchor && !heading && <Text style={{ color: bodyTokens.foregroundMuted }}>{missingHeading(anchor, resolveLanguage(language) === "zh")}</Text>}
      <MarkdownView lineStart={heading ?? lineStart} onLocation={(y) => scroll.current?.(y)}
        text={text} tokens={tokens} variant="document" onRevealPath={reveal} />
    </>;
  } else if (htmlShown && HtmlFrame) {
    const htmlSource = svg ? wrapSvgHtml(text, tokens.isDark) : text;
    body = (
      <View testID="file-html-preview" style={{ flex: 1, minHeight: shell ? 0 : 360 }}>
        <PageFrame Frame={HtmlFrame} tokens={tokens}
          html={htmlSource + (shell && html ? filePageInset : "") + (onSidebarBack && html ? sidebarBackScript : "")}
          onScrolledChange={shell ? actions?.setBodyScrolled : undefined}
          onMessage={onSidebarBack && html ? (value) => { if (value === SIDEBAR_BACK) onSidebarBack(); } : undefined}
          frameId="file-html-frame"
        />
      </View>
    );
  } else if (text !== null) {
    // An installation-scoped highlighter must never receive another host's file.
    const source = { text, lines, tokens: bodyTokens, style: mono };
    body = remoteHostId ? <PreviewLines {...source} /> : <SourcePreviewLines {...source} filename={shownPath} />;
  } else {
    const message = file?.status === "error" ? fileErrorText(file.errorKind, file.error, language, file.path ?? shownPath) : say(STRINGS.loading, language);
    body = <View style={{ paddingVertical: space.md }}>
      <Text style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi,
        fontSize: TYPE.label.size, lineHeight: TYPE.label.lineHeight }}>{message}</Text>
    </View>;
  }
  const toggleLabel = raw
    ? (markdown ? "Render Markdown" : "View rendered")
    : (markdown ? "Show raw text" : "View source");
  const toggle = renderable && text !== null ? { icon: raw ? "Eye" : "Code", label: toggleLabel, onPress: () => setRaw((value) => !value) } : null;
  return <>
    <HoverPreviewHeader tokens={tokens} icon="FileText" iconLabel={agentId ? undefined : shownPath.split(/[\\/]/).pop()}
      textSize={!htmlShown}>
      {/* One child: the header takes only its first child as the toolbar's right-hand group. */}
      <>
        {toggle ? <ToolbarActionButton {...toggle} tokens={tokens} /> : null}
        {reveal && !touchFirst ? (
          bundle
            ? <ToolbarActionButton icon="FolderOpen" label="Open containing folder" onPress={() => reveal(folderOf(path))} tokens={tokens} />
            : <>
                {isHtmlPath(shownPath) && Platform.OS === "web" && folder ? (
                  <ToolbarActionButton icon="Globe" label="Open in browser" onPress={openInBrowser} tokens={tokens} />
                ) : null}
                {folder ? <ToolbarActionButton icon="FolderOpen" label="Open containing folder" onPress={openFolder} tokens={tokens} /> : null}
                <ToolbarActionButton icon="ExternalLink" label="Open file" onPress={() => reveal(shownPath)} tokens={tokens} />
              </>
        ) : null}
        {/* The details panel copies the path from its own menu (`copies`); the sidebar's page has only this bar. */}
        {agentId ? null : <ToolbarCopyButton text={shownPath} icon="Link" label="Copy path" tokens={tokens} />}
        {file?.status === "ready" ? <ToolbarCopyButton text={file.text} label="Copy file content" tokens={tokens} /> : null}
      </>
    </HoverPreviewHeader>
    <HoverPreviewBody filePreview scrollToTopRef={scroll} key={raw ? "raw" : "rendered"} fullBleed={htmlShown && html} fillContent={htmlShown}><BlockPlacementContext.Provider value={placement}><PathContext.Provider value={paths}>{body}</PathContext.Provider></BlockPlacementContext.Provider></HoverPreviewBody>
  </>;
});

const PdfFilePreview = memo(function PdfFilePreview({ agentId, path, context, reveal }: {
  agentId?: string;
  path: string;
  context: FilePreviewContext;
  reveal: ((path: string) => void) | undefined;
}) {
  const { tokens } = context;
  const { language } = useEnhancerPreferences();
  const capabilities = useInputCapabilities();
  const touchFirst = capabilities.touch && !capabilities.hover;
  const file = usePdfFile(path);
  const shownPath = file?.status === "ready" && file.path ? file.path : path;
  const folder = folderOf(shownPath);
  const toast = useToast();
  const { reveal: revealPath } = useRevealPath(toast);
  const openFolder = useCallback(() => {
    if (!folder) return;
    void revealPath({ cwd: folder, path: shownPath, reveal: true })
      .then((result) => {
        if (result.error && !copyOpenerFallback(result, folder, shownPath, toast)) toast.error(fileOpenError(result));
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
  }, [folder, revealPath, shownPath, toast]);
  const DocumentFrame = hostDocumentFrame();
  const blobUrl = usePdfBlobUrl(file?.status === "ready" ? file.base64 : null);
  let body: React.ReactNode;
  if (file?.status === "ready" && DocumentFrame && blobUrl) {
    body = (
      <View testID="file-pdf-preview" style={{ flex: 1, minHeight: 480 }}>
        <DocumentFrame url={blobUrl} testID="file-pdf-frame" />
      </View>
    );
  } else {
    const message = file?.status === "error" ? fileErrorText(file.errorKind, file.error, language) : say(STRINGS.loading, language);
    body = (
      <View style={{ paddingVertical: space.md }}>
        <Text style={{ color: tokens.foregroundMuted, fontFamily: tokens.fontUi, fontSize: TYPE.label.size, lineHeight: TYPE.label.lineHeight }}>{message}</Text>
      </View>
    );
  }
  return <>
    <HoverPreviewHeader tokens={tokens} icon="FileText" iconLabel={agentId ? undefined : shownPath.split(/[\\/]/).pop()}>
      <>
        {reveal && !touchFirst ? (
          <>
            {folder ? <ToolbarActionButton icon="FolderOpen" label="Open containing folder" onPress={openFolder} tokens={tokens} /> : null}
            <ToolbarActionButton icon="ExternalLink" label="Open file" onPress={() => reveal(shownPath)} tokens={tokens} />
          </>
        ) : null}
        {agentId ? null : <ToolbarCopyButton text={shownPath} icon="Link" label="Copy path" tokens={tokens} />}
      </>
    </HoverPreviewHeader>
    <HoverPreviewBody filePreview>{body}</HoverPreviewBody>
  </>;
});
