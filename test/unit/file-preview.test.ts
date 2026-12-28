import React from "react";
import { runInNewContext } from "node:vm";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import TestRenderer, { act } from "react-test-renderer";
import { Animated, Image, StyleSheet } from "react-native";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const state = vi.hoisted(() => ({
  read: vi.fn(async (input: { cwd: string; path: string; workspaceDirectory?: string; skipContentInWorkspace?: boolean }): Promise<TextFileReply & { path: string; bytes: number }> =>
    ({ path: input.path, text: input.skipContentInWorkspace && input.workspaceDirectory ? null : "# Plan\n\nBody text", bytes: 18, error: null, inWorkspace: Boolean(input.workspaceDirectory) })),
  readImage: vi.fn(),
  remoteImage: vi.fn(),
  hostRpc: true,
  remote: vi.fn(),
  readPdf: vi.fn(async (input: { cwd: string; path: string; workspaceDirectory?: string; skipContentInWorkspace?: boolean }) =>
    ({ path: input.path, base64: input.skipContentInWorkspace && input.workspaceDirectory ? null : "JVBERi0xLjQK", bytes: 9, error: null, inWorkspace: Boolean(input.workspaceDirectory) })),
  local: false,
  show: vi.fn(),
  highlight: vi.fn(async () => ({ language: "rust", lines: [[{ text: "fn main() {}", color: "#123abc" }]] })),
  browser: vi.fn(async () => ({ error: null })),
  open: vi.fn(),
  error: vi.fn(),
  workspaceId: "",
  layout: false,
  hover: false,
  htmlFrame: true,
  post: vi.fn(),
  documentFrame: true,
  copy: vi.fn(async (_text: string) => {}),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const HtmlFrame = React.forwardRef((props: Record<string, unknown>, ref) => {
    React.useImperativeHandle(ref, () => ({ postMessage: state.post }));
    return React.createElement("HostHtmlFrame", props);
  });
  const DocumentFrame = (props: Record<string, unknown>) => React.createElement("HostDocumentFrame", props);
  return {
    Icon: "Icon", TextInput: rn.TextInput, ScrollView: rn.ScrollView,
    get HtmlFrame() { return state.htmlFrame ? HtmlFrame : undefined; },
    get DocumentFrame() { return state.documentFrame ? DocumentFrame : undefined; },
    copyText: state.copy, useToast: () => ({ show: state.show, error: state.error, success() {} }),
  };
});
vi.mock("../../client/ui/use-input-capabilities", async (actual) => ({
  ...(await actual<typeof import("../../client/ui/use-input-capabilities")>()),
  useInputCapabilities: () => ({ hover: state.hover, touch: !state.hover, compact: false, native: false }),
}));
const paseoHost = {};
const readHome = vi.fn(async () => ({ home: "/home/alice" }));
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: (_id: string, select: (agent: { workspaceId: string; cwd: string }) => unknown) =>
    state.workspaceId ? select({ workspaceId: state.workspaceId, cwd: "/repo" }) : undefined,
  useWorkspace: (id: string, select: (workspace: { directory: string }) => unknown) => id ? select({ directory: "/repo" }) : undefined,
  useWorkspaceLayout: (id: string) => state.layout ? { open: (target: unknown, options?: unknown) => state.open(id, target, options) } : null,
  get useFileUrl() { return state.documentFrame ? () => ({ status: "ready", url: "blob:test" }) : undefined; },
  useIsLocalDaemon: () => state.local,
  useHostRpc: (rpc: { name: string }) => state.hostRpc ? rpc.name === "file.text" ? state.remote : rpc.name === "file.image" ? state.remoteImage : undefined : undefined,
  useRpc: (rpc?: { name?: string }) => {
    if (rpc?.name === "highlight.tokens") return state.highlight;
    if (rpc?.name === "file.reveal") return state.browser;
    if (rpc?.name === "file.home") return readHome;
    if (rpc?.name === "file.text") return state.read;
    if (rpc?.name === "file.image") return state.readImage;
    if (rpc?.name === "file.pdf") return state.readPdf;
    return async () => ({});
  },
  usePaseo: () => paseoHost, useSettings: () => ({ status: "loading" }),
}));
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { ToolCallout, ToolPreviewContent } from "../../client/components/tool-callouts";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { getEnhancerPreferences, resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { BlockPlacementContext, DetailsShellContext, type DetailsShellValue } from "../../client/details/contracts";
import { getBlock } from "../../client/details/block-registry";
import { detailsApi, readDetails } from "../../client/details/details-store";
import { SidebarFileBleedContext, SidebarFilePanel, folderOf, previewsAsText, useFilePreview } from "../../client/details/file-preview";
import { getTextFile, loadTextFile, resetTextFiles, useTextFile, type TextFileReply } from "../../client/details/text-file-store";
import { MAX_TEXT_BYTES, previewTextFile, readTextFile } from "../../server/text-file";
import { PathContext, PathProvider, PathText } from "../../client/ui/path-text";
import { PreviewActionsContext } from "../../client/ui/hover-preview";
import { classifyTool } from "../../client/tools/classify";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const platform = globalThis as { __rnMockOS?: string };
const tokens = buildThemeTokens({ surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });

describe("readTextFile", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "bp-text-file-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string, content: string | Buffer) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };

  it("reads UTF-8 text and drops a byte order mark", async () => {
    expect(await readTextFile(file("plan.md", "# 计划\n"))).toEqual({ text: "# 计划\n", bytes: Buffer.byteLength("# 计划\n") });
    expect(await readTextFile(file("bom.txt", "﻿hello"))).toMatchObject({ text: "hello" });
  });
  it("says why a path cannot be shown", async () => {
    expect(await readTextFile(join(dir, "missing.md"))).toMatchObject({ errorKind: "missing" });
    mkdirSync(join(dir, "folder.md"));
    expect(await readTextFile(join(dir, "folder.md"))).toMatchObject({ errorKind: "not_file" });
    expect(await readTextFile(file("nul.txt", Buffer.from([0x61, 0x00, 0x62])))).toMatchObject({ errorKind: "binary" });
    expect(await readTextFile(file("latin1.txt", Buffer.from([0x61, 0xe9, 0x62])))).toMatchObject({ errorKind: "binary" });
    expect(await readTextFile(file("big.log", "x".repeat(65)), 64)).toMatchObject({ errorKind: "too_large", bytes: 65 });
    expect(MAX_TEXT_BYTES).toBe(2 * 1024 * 1024);
  });
  it("allows HTML up to 20 MiB and other text up to 2 MiB", async () => {
    const limit = 20 * 1024 * 1024;
    const html = "x".repeat(limit);
    expect(await previewTextFile(file("page.html", html))).toMatchObject({ bytes: limit, text: html });
    expect(await previewTextFile(file("large.HTM", html + "x"))).toMatchObject({ errorKind: "too_large", bytes: limit + 1 });
    const exact = "é".repeat(1024 * 1024);
    expect(await previewTextFile(file("exact.txt", exact))).toMatchObject({ bytes: MAX_TEXT_BYTES, text: exact });
    const medium = "x".repeat(MAX_TEXT_BYTES + 1);
    expect(await previewTextFile(file("page.HTM", medium))).toMatchObject({ text: medium });
    expect(await previewTextFile(file("notes.txt", medium))).toMatchObject({ errorKind: "too_large" });
  });
  it("refuses types outside the list, judged by the link and by what it resolves to", async () => {
    const key = file("id_ed25519", "-----BEGIN KEY-----");
    expect(await previewTextFile(key)).toMatchObject({ errorKind: "unsupported" });
    symlinkSync(key, join(dir, "notes.md"));
    expect(await previewTextFile(join(dir, "notes.md"))).toMatchObject({ errorKind: "unsupported" });
    symlinkSync(file("real.md", "# Real"), join(dir, "alias.md"));
    expect(await previewTextFile(join(dir, "alias.md"))).toMatchObject({ text: "# Real" });
    expect(await previewTextFile(join(dir, "gone.md"))).toMatchObject({ errorKind: "missing" });
  });
});

describe("previewsAsText", () => {
  it("opens text and code files, and leaves everything else to the path press", () => {
    for (const path of ["/tmp/pr-action.md", "~/notes/plan.markdown", "/repo/a.json", "/repo/src/x.tsx", "/repo/run.sh", "/repo/README", "/repo/Dockerfile"]) {
      expect(previewsAsText(path), path).toBe(true);
    }
    for (const path of ["/repo/shot.png", "/repo/doc.pdf", "/repo/app.zip", "/repo/src/", "/repo/src", "//server/share/a.md", "/repo/.env"]) {
      expect(previewsAsText(path), path).toBe(false);
    }
  });
});

it.each([
  ["/image.png", "/"], ["/tmp/image.png", "/tmp"],
  ["C:\\image.png", "C:\\"], ["C:/image.png", "C:/"],
  ["C:\\shots\\image.png", "C:\\shots"],
])("keeps the image parent directory absolute (%s)", (path, directory) => {
  expect(folderOf(path)).toBe(directory);
});

describe("text file store", () => {
  afterEach(resetTextFiles);
  it("drops a reply a later read has overtaken, and keeps the old text while reloading", async () => {
    const replies: Array<(reply: TextFileReply) => void> = [];
    const read = () => new Promise<TextFileReply>((resolve) => replies.push(resolve));
    loadTextFile("/a.md", read);
    loadTextFile("/a.md", read);
    replies[1]!({ text: "new", bytes: 3, error: null });
    await Promise.resolve(); await Promise.resolve();
    replies[0]!({ text: "old", bytes: 3, error: null });
    await Promise.resolve(); await Promise.resolve();
    expect(getTextFile("/a.md")).toEqual({ status: "ready", text: "new", bytes: 3 });
    loadTextFile("/a.md", read);
    expect(getTextFile("/a.md")).toEqual({ status: "loading", text: "new" });
    replies[2]!({ text: null, bytes: null, error: "ENOENT", errorKind: "missing" });
    await Promise.resolve(); await Promise.resolve();
    expect(getTextFile("/a.md")).toMatchObject({ status: "error", errorKind: "missing" });
  });
  it("keeps a file an open panel shows, however many others were opened since", async () => {
    const read = async (path: string): Promise<TextFileReply> => ({ text: path, bytes: path.length, error: null });
    let shown: ReturnType<typeof TestRenderer.create>;
    const Watch = () => { useTextFile("/shown.md"); return null; };
    act(() => { shown = TestRenderer.create(React.createElement(Watch)); });
    loadTextFile("/shown.md", read);
    for (let index = 0; index < 20; index += 1) loadTextFile(`/other-${index}.md`, read);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(getTextFile("/shown.md")).toMatchObject({ status: "ready", text: "/shown.md" });
    expect(getTextFile("/other-0.md")).toBeNull();
    expect(getTextFile("/other-19.md")).toMatchObject({ status: "ready" });
    act(() => shown.unmount());
  });
});

describe("file links in the timeline", () => {
  let renderer: ReturnType<typeof TestRenderer.create> | null = null;
  const reveal = vi.fn();
  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
    detailsApi.close("file-agent");
    delete platform.__rnMockOS;
    reveal.mockClear();
    state.read.mockReset().mockImplementation(async (input) =>
      ({ path: input.path, text: input.skipContentInWorkspace && input.workspaceDirectory ? null : "# Plan\n\nBody text", bytes: 18, error: null, inWorkspace: Boolean(input.workspaceDirectory) }));
    state.readPdf.mockReset().mockImplementation(async (input) =>
      ({ path: input.path, base64: input.skipContentInWorkspace && input.workspaceDirectory ? null : "JVBERi0xLjQK", bytes: 9, error: null, inWorkspace: Boolean(input.workspaceDirectory) }));
    state.local = false;
    state.hostRpc = true;
    state.remote.mockReset();
    state.readImage.mockReset();
    state.remoteImage.mockReset();
    state.copy.mockClear();
    state.show.mockClear();
    state.highlight.mockClear();
    state.browser.mockClear();
    state.open.mockClear();
    state.error.mockClear();
    state.workspaceId = "";
    state.layout = false;
    state.hover = false;
    state.htmlFrame = true;
    state.documentFrame = true;
    resetTextFiles();
    resetEnhancerPreferences();
  });
  const render = (text: string) => {
    platform.__rnMockOS = "web";
    act(() => {
      renderer = TestRenderer.create(React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text, tokens, variant: "document", onRevealPath: reveal })));
    });
  };
  const pressLink = async (path: string) => {
    const link = renderer!.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.accessibilityLabel === path)[0]!;
    await act(async () => { link.props.onPress(); });
  };
  const texts = (node: TestRenderer.ReactTestInstance): string => node.children.map((child) => typeof child === "string" ? child : texts(child)).join("");

  const remoteSidebar = (host: string) => React.createElement(SidebarFilePanel, { taskId: host },
    React.createElement(PathContext.Provider, { value: { roots: [], cwd: "/repo", mode: "relative", foreign: true, remoteHostId: host } },
      React.createElement(MarkdownView, { text: "[Page](file:///repo/page.html) `internal/bridge/config.go` [Archive](/repo/app.zip)", tokens, variant: "document" })));

  it("opens another host's task link in the task sidebar drawer through the bridge", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    state.read.mockResolvedValueOnce({ path: "/remote/report.md", text: "# Remote report\n\nBridge body", bytes: 28, error: null });
    let taskPanel!: ReturnType<typeof TestRenderer.create>;
    let remoteRow!: ReturnType<typeof TestRenderer.create>;
    act(() => { taskPanel = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: "secondary\u0000remote-agent" }, React.createElement("SidebarChildren"))); });
    try {
      act(() => {
        remoteRow = TestRenderer.create(
          React.createElement(PathContext.Provider, { value: { roots: [], cwd: "/remote", mode: "relative", hostId: "secondary", agentId: "remote-agent" } },
            React.createElement(BlockPlacementContext.Provider, { value: { agentId: "remote-agent", at: 1, kind: "activity" } },
              React.createElement(MarkdownView, { text: "[报告](report.md)", tokens, variant: "document" }))));
      });
      const link = remoteRow.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.accessibilityLabel === "/remote/report.md")[0]!;
      await act(async () => { link.props.onPress(); });
      expect(state.read).toHaveBeenCalledWith({ cwd: "/remote", path: "/remote/report.md" });
      const panel = taskPanel.root.findAllByProps({ testID: "sidebar-file-panel" })[0]!;
      expect(texts(panel)).toContain("Remote report");
      expect(texts(panel)).toContain("Bridge body");
    } finally {
      act(() => remoteRow?.unmount());
      act(() => taskPanel.unmount());
    }
  });

  it.each(["web", "ios", "android"])("previews HTML and code files on its task host on %s", async (os) => {
    platform.__rnMockOS = os;
    state.hover = os === "web";
    const htmlPath = "/repo/page.html";
    const goPath = "/repo/internal/bridge/config.go";
    await loadTextFile(htmlPath, async () => ({ path: htmlPath, text: "local", bytes: 5, error: null }));
    state.remote
      .mockResolvedValueOnce({ path: "/resolved/internal/bridge/config.go", text: "package bridge\n", error: null })
      .mockResolvedValueOnce({ path: "/resolved/page.html", text: "<h1>Remote</h1>", error: null });
    act(() => { renderer = TestRenderer.create(remoteSidebar("secondary")); });
    const press = async (path: string, index: number) => {
      if (os !== "ios") return pressLink(path);
      const native = renderer!.root.findAll((node) => typeof node.props.onLinkPress === "function")[0]!;
      await act(async () => native.props.onLinkPress({ nativeEvent: { url: `bc-prose://${index}` } }));
    };
    await press("/repo/app.zip", 2);
    expect(state.copy).toHaveBeenCalledWith("/repo/app.zip");
    expect(state.remote).not.toHaveBeenCalled();

    await press(goPath, 1);
    expect(state.remote).toHaveBeenCalledWith("secondary", { cwd: "/repo", path: goPath });
    expect(texts(renderer!.root.findByProps({ testID: "sidebar-file-panel" }))).toContain("package bridge");
    expect(state.read).not.toHaveBeenCalled();
    expect(state.highlight).not.toHaveBeenCalled();

    if (os === "web") {
      act(() => renderer!.root.findAll((node) => node.props.accessibilityLabel === "Back" && typeof node.props.onPress === "function")[0]!.props.onPress());
      expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
    }

    await press(htmlPath, 0);
    expect(state.remote).toHaveBeenCalledWith("secondary", { cwd: "/repo", path: htmlPath });
    const frame = renderer!.root.findByProps({ testID: "file-html-frame" });
    if (os === "web") {
      expect(frame.props.html).toMatch(/^<h1>Remote<\/h1><script>/);
      act(() => frame.props.onMessage("unrelated"));
      expect(renderer!.root.findByProps({ testID: "file-html-frame" })).toBe(frame);
    } else {
      expect(frame.props.html).toMatch(/^<h1>Remote<\/h1><script>/);
      expect(frame.props.html).not.toContain("Backspace");
    }
    expect(getTextFile(htmlPath)?.text).toBe("local");
    expect(getTextFile("/resolved/page.html")).toBeNull();
    expect(renderer!.root.findAllByProps({ accessibilityLabel: "Open in browser" })).toHaveLength(0);
    expect(state.read).not.toHaveBeenCalled();
    if (os === "web") {
      const pressBtn = (label: string) => act(() => renderer!.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === "function")[0]!.props.onPress());
      pressBtn("View source");
      expect(renderer!.root.findAllByProps({ testID: "file-html-frame" })).toHaveLength(0);
      pressBtn("Back");
      expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
    }
  });

  it("keeps copying remote file paths on hosts without targeted RPCs", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    state.hostRpc = false;
    act(() => { renderer = TestRenderer.create(remoteSidebar("secondary")); });
    await pressLink("/repo/page.html");
    expect(state.copy).toHaveBeenCalledWith("/repo/page.html");
    await pressLink("/repo/internal/bridge/config.go");
    expect(state.copy).toHaveBeenCalledWith("/repo/internal/bridge/config.go");
    expect(state.read).not.toHaveBeenCalled();
    expect(state.browser).not.toHaveBeenCalled();
  });

  it("shows remote errors without opening a local file or retaining another host's page, and falls back to copy on missing inline paths", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    state.remote.mockResolvedValueOnce({ text: "first", error: null })
      .mockRejectedValueOnce(new Error("Host disconnected"))
      .mockResolvedValueOnce({ text: null, error: "missing", errorKind: "missing" });
    act(() => { renderer = TestRenderer.create(remoteSidebar("first")); });
    await pressLink("/repo/page.html");
    act(() => renderer!.update(remoteSidebar("second")));
    await pressLink("/repo/page.html");
    expect(texts(renderer!.root)).toContain("Host disconnected");
    expect(renderer!.root.findAllByProps({ testID: "file-html-frame" })).toHaveLength(0);
    await pressLink("/repo/internal/bridge/config.go");
    expect(state.copy).toHaveBeenCalledWith("internal/bridge/config.go");
    expect(state.read).not.toHaveBeenCalled();
    expect(state.browser).not.toHaveBeenCalled();
  });

  it("still previews remote code files when HtmlFrame is unavailable, while keeping HTML fallback to copy", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    state.htmlFrame = false;
    state.remote.mockResolvedValueOnce({ path: "/resolved/internal/bridge/config.go", text: "package bridge\n", error: null });
    act(() => { renderer = TestRenderer.create(remoteSidebar("secondary")); });
    await pressLink("/repo/page.html");
    expect(state.copy).toHaveBeenCalledWith("/repo/page.html");
    expect(state.remote).not.toHaveBeenCalled();
    await pressLink("/repo/internal/bridge/config.go");
    expect(state.remote).toHaveBeenCalledWith("secondary", { cwd: "/repo", path: "/repo/internal/bridge/config.go" });
    expect(texts(renderer!.root.findByProps({ testID: "sidebar-file-panel" }))).toContain("package bridge");
  });

  it.each(["plan", "absent"])("opens the sidebar at a Markdown heading or reports a missing one (%s)", async (anchor) => {
    platform.__rnMockOS = "web";
    state.hover = true;
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: "first" },
      React.createElement(MarkdownView, { text: `[Notes](/repo/notes.md#${anchor})`, tokens, variant: "document" }))); });
    await pressLink("/repo/notes.md");
    const panel = renderer!.root.findByProps({ testID: "sidebar-file-panel" });
    expect(texts(panel)).toContain("Body text");
    if (anchor === "plan") expect(panel.findByProps({ testID: "markdown-location" })).toBeTruthy();
    else expect(texts(panel)).toContain("#absent");
  });

  it("opens sidebar files in place and discards the preview on a task switch", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    const sidebar = (task: string) => React.createElement(SidebarFilePanel, { taskId: task },
      React.createElement(MarkdownView, { text: "[Results](/repo/run.xcresult) [Notes](/repo/notes.md)", tokens, variant: "document", onRevealPath: reveal }));
    act(() => { renderer = TestRenderer.create(sidebar("first")); });
    await pressLink("/repo/run.xcresult");
    const panel = () => renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })[0]!;
    expect(texts(panel())).toContain("/repo/run.xcresult");
    expect(state.read).not.toHaveBeenCalled();
    const button = (label: string) => panel().findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === "function")[0]!;
    act(() => button("Open containing folder").props.onPress());
    expect(reveal).toHaveBeenCalledWith("/repo");
    // The details panel's chrome: Back, the path and × in its header; wrap and the text size in its toolbar.
    const header = panel().findAllByProps({ testID: "details-header" })[0]!;
    expect(header.findAllByProps({ testID: "details-header-back" })).not.toHaveLength(0);
    expect(texts(panel().findAllByProps({ testID: "details-header-title" })[0]!)).toBe("/repo/run.xcresult");
    const toolbarStart = panel().findAllByProps({ testID: "details-toolbar-start" })[0]!;
    for (const label of ["Do not wrap lines", "Decrease text size", "Reset zoom", "Increase text size"]) {
      expect(toolbarStart.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === "function")).not.toHaveLength(0);
    }
    act(() => button("Back").props.onPress());
    expect(panel()).toBeUndefined();
    await pressLink("/repo/notes.md");
    expect(texts(panel())).toContain("Body text");
    act(() => button("Close details").props.onPress());
    expect(panel()).toBeUndefined();
    await pressLink("/repo/notes.md");
    // A narrow row folds the file's buttons into "⋯"; a wide one draws them again.
    const layOutToolbar = (width: number) => act(() => panel().findAll((node) => node.props.testID === "details-toolbar" && typeof node.props.onLayout === "function")[0]!
      .props.onLayout({ nativeEvent: { layout: { width, height: 36 } } }));
    layOutToolbar(180);
    expect(button("More")).toBeDefined();
    for (const label of ["Open containing folder", "Open file", "Copy path", "Copy file content"]) expect(button(label)).toBeUndefined();
    layOutToolbar(900);
    expect(button("More")).toBeUndefined();
    for (const label of ["Open containing folder", "Open file", "Copy path", "Copy file content"]) expect(button(label)).toBeDefined();
    // The toolbar sets the details text size.
    const size = getEnhancerPreferences().detailsZoomPercent;
    expect(texts(button("Reset zoom"))).toBe("100%");
    act(() => button("Increase text size").props.onPress());
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(size + 10);
    expect(texts(button("Reset zoom"))).toBe("110%");
    act(() => button("Reset zoom").props.onPress());
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(100);
    act(() => button("Open containing folder").props.onPress());
    expect(state.browser).toHaveBeenCalledWith({ cwd: "/repo", path: "/repo/notes.md", reveal: true });
    // Without a column around it the page fills its own box.
    expect(StyleSheet.flatten(panel().props.style)).toMatchObject({ left: 0, right: 0 });
    act(() => button("Copy path").props.onPress());
    await act(async () => {});
    expect(state.copy).toHaveBeenLastCalledWith("/repo/notes.md");
    act(() => renderer!.update(sidebar("next")));
    expect(panel()).toBeUndefined();
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("floats a file sized to the sidebar including its column insets", async () => {
    platform.__rnMockOS = "web";
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFileBleedContext.Provider, { value: { left: 12, right: 16 } },
      React.createElement(SidebarFilePanel, { taskId: "task" },
        React.createElement(MarkdownView, { text: "[Notes](/repo/notes.md)", tokens, variant: "document", onRevealPath: reveal })))); });
    await pressLink("/repo/notes.md");
    const panel = renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })[0]!;
    expect(StyleSheet.flatten(panel.props.style)).toMatchObject({ top: 0, bottom: 0, left: -12, right: -16 });
    act(() => panel.props.onLayout({ nativeEvent: { layout: { width: 380, height: 800 } } }));
    const drawer = () => panel.findAll((node) => typeof node.type === "string" && node.props.testID === "details-floating")[0]!;
    expect(StyleSheet.flatten(drawer().props.style).maxHeight).toBe(400);
    const timing = vi.spyOn(Animated, "timing");
    act(() => drawer().props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    const frame = panel.findAll((node) => typeof node.type === "string" && node.props.testID === "details-floating-frame")[0]!;
    expect(timing).toHaveBeenCalledWith(StyleSheet.flatten(frame.props.style).transform[0].translateY, expect.objectContaining({ toValue: 0, duration: 280 }));
    timing.mockRestore();
    act(() => panel.props.onLayout({ nativeEvent: { layout: { width: 480, height: 600 } } }));
    expect(StyleSheet.flatten(drawer().props.style).maxHeight).toBe(300);
    expect(panel.findAllByProps({ testID: "details-handle" }).length).toBeGreaterThan(0);
    act(() => renderer!.update(React.createElement(SidebarFileBleedContext.Provider, { value: { left: 12, right: 16 } },
      React.createElement(SidebarFilePanel, { taskId: "next" }))));
    expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
  });

  it.each(["ios", "android", "web"])("extends the in-place file chrome across the card gutters on %s", async (os) => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: true });
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFileBleedContext.Provider, { value: { left: 12, right: 10, inPlace: true } },
      React.createElement(SidebarFilePanel, { taskId: os },
        React.createElement(MarkdownView, { text: "[Notes](/repo/notes.md)", tokens, variant: "document", onRevealPath: reveal })))); });
    platform.__rnMockOS = os;
    await pressLink("/repo/notes.md");
    const panel = renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })[0]!;
    expect(StyleSheet.flatten(panel.props.style)).toMatchObject({ left: -12, right: -10 });
    for (const testID of ["details-header", "details-toolbar"]) expect(panel.findAllByProps({ testID }).length).toBeGreaterThan(0);
  });

  it("starts the sidebar file a little under its toolbar, which casts an edge once the body scrolls", async () => {
    for (const os of ["web", "ios", "android"]) {
      // The link renders as on the web; the panel it opens draws for `os`.
      platform.__rnMockOS = "web";
      act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: os },
        React.createElement(MarkdownView, { text: "[Notes](/repo/notes.md)", tokens, variant: "document", onRevealPath: reveal }))); });
      platform.__rnMockOS = os;
      await pressLink("/repo/notes.md");
      const host = (id: string) => renderer!.root.findAll((node) => typeof node.type === "string" && node.props.testID === id)[0]!;
      const edge = () => StyleSheet.flatten(host("details-toolbar").props.style).boxShadow;
      expect(edge()).toBeUndefined();
      if (os === "web") {
        expect(StyleSheet.flatten(host("hover-preview-body").props.style)).toMatchObject({ marginTop: 0, paddingTop: 8 });
      } else {
        expect(StyleSheet.flatten(host("hover-preview-body").props.contentContainerStyle).paddingTop).toBe(8);
        const scroll = (y: number) => act(() => host("hover-preview-body").props.onScroll({ nativeEvent: { contentOffset: { x: 0, y },
          contentSize: { width: 400, height: 2000 }, layoutMeasurement: { width: 400, height: 600 } } }));
        scroll(40);
        expect(edge()).toBe("0px 5px 8px -4px rgba(0, 0, 0, 0.14)");
        scroll(0);
        expect(edge()).toBeUndefined();
      }
      act(() => renderer!.unmount());
      renderer = null;
    }
  });

  it.each(["web", "ios", "android"])("scrolls file padding inside the page and clears the toolbar shadow in source view on %s", async (os) => {
    platform.__rnMockOS = "web";
    state.hover = true;
    state.read.mockResolvedValueOnce({ path: "/repo/page.html", text: "<p>Page</p>", bytes: 11, error: null });
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFileBleedContext.Provider, { value: { left: 12, right: 16 } },
      React.createElement(SidebarFilePanel, { taskId: "scroll" },
        React.createElement(MarkdownView, { text: "[Page](/repo/page.html)", tokens, variant: "document", onRevealPath: reveal })))); });
    platform.__rnMockOS = os;
    await pressLink("/repo/page.html");
    const host = (id: string) => renderer!.root.find((node) => typeof node.type === "string" && node.props.testID === id);
    act(() => host("sidebar-file-panel").props.onLayout({ nativeEvent: { layout: { width: 380, height: 800 } } }));
    const edge = () => StyleSheet.flatten(host("details-toolbar").props.style).boxShadow;
    const body = () => StyleSheet.flatten(host("hover-preview-body").props[os === "web" ? "style" : "contentContainerStyle"]);
    const scroll = (top: boolean) => act(() => host("file-html-frame").props.onMessage({ type: "bp-page-scrolled", scrolled: !top }));
    expect(body().marginTop ?? 0).toBe(0);
    expect(body().paddingTop).toBe(0);
    expect(host("file-html-frame").props.html).toContain("root.style.paddingTop");
    expect(edge()).toBeUndefined();
    scroll(false);
    expect(edge()).toBeTruthy();
    scroll(true);
    expect(edge()).toBeUndefined();
    scroll(false);
    act(() => host("file-html-frame").props.onLoad());
    expect(edge()).toBeUndefined();
    scroll(false);
    act(() => host("details-toolbar").find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "View source").props.onPress());
    expect(edge()).toBeUndefined();
    expect(body().paddingTop).toBe(8);
    expect(body().marginTop ?? 0).toBe(0);
  });

  it("lets an HTML page reach the foot of the phone body, while text keeps its own height", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    for (const [link, fills] of [["/repo/page.html", true], ["/repo/notes.md", false]] as const) {
      if (fills) state.read.mockResolvedValueOnce({ path: link, text: "<h1>Page</h1>", bytes: 13, error: null });
      platform.__rnMockOS = "web";
      act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: link },
        React.createElement(MarkdownView, { text: `[Page](${link})`, tokens, variant: "document", onRevealPath: reveal }))); });
      platform.__rnMockOS = "ios";
      await pressLink(link);
      const host = (id: string) => renderer!.root.findAll((node) => typeof node.type === "string" && node.props.testID === id)[0];
      // A scroller's content keeps its own height unless it grows; the frame's flex then had only its 360 minimum.
      expect(StyleSheet.flatten(host("hover-preview-body")!.props.contentContainerStyle).flexGrow).toBe(fills ? 1 : undefined);
      expect(StyleSheet.flatten(host("hover-preview-body")!.props.contentContainerStyle).paddingHorizontal).toBe(fills ? 0 : 16);
      if (fills) expect(StyleSheet.flatten(host("file-html-preview")!.props.style)).toMatchObject({ flex: 1 });
      act(() => renderer!.unmount());
      renderer = null;
    }
  });

  it.each(["ios", "android", "web"])("shares page zoom between pinch and buttons without changing text on %s", async (os) => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: true, detailsZoomPercent: 140 });
    state.read.mockResolvedValueOnce({ path: "/repo/page.html", text: "<p>Page</p>", bytes: 11, error: null });
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: "zoom" },
      React.createElement(MarkdownView, { text: "[Page](/repo/page.html)", tokens, variant: "document", onRevealPath: reveal }))); });
    platform.__rnMockOS = os;
    await pressLink("/repo/page.html");
    const root = renderer!.root;
    const button = (label: string) => root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === label)[0]!;
    const frame = root.find((node) => String(node.type) === "HostHtmlFrame");
    const html = frame.props.html;
    expect(button("Zoom in")).toBeDefined();
    const listeners: Record<string, (event: unknown) => void> = {};
    const parent = { postMessage: (data: unknown) => frame.props.onMessage(data) };
    // Like the DOM, one event may have several listeners (the pinch's and the top report's).
    const listen = (name: string, fn: (event: unknown) => void) => {
      const before = listeners[name];
      listeners[name] = before ? (event) => { before(event); fn(event); } : fn;
    };
    const window = { parent, addEventListener: listen, scrollTo() {}, scrollX: 0, scrollY: 0, innerWidth: 360, innerHeight: 640 };
    const style = { textContent: "" };
    runInNewContext(html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>")), {
      window, document: { createElement: () => style, head: { appendChild() {} }, addEventListener() {},
        body: { nodeType: 1, scrollTop: 0, parentElement: null } },
    });
    state.post.mockImplementation((data) => listeners.message!({ source: parent, data }));
    const tap = (label: string) => act(() => button(label).props.onPress());
    const touch = (name: string, width: number) => act(() => listeners[name]!({ preventDefault() {}, touches: width ? [
      { clientX: 0, clientY: 0 }, { clientX: width, clientY: 0 },
    ] : [] }));
    tap("Zoom in");
    expect(style.textContent).toContain("scale(1.1)");
    touch("touchstart", 100);
    touch("touchmove", 200);
    touch("touchend", 0);
    expect(root.findByProps({ testID: "details-zoom-badge" }).findAllByProps({ children: "220%" }).length).toBeGreaterThan(0);
    act(() => root.findByProps({ testID: "details-zoom-decrease" }).props.onPress());
    expect(style.textContent).toContain("scale(2.1)");
    touch("touchstart", 100);
    touch("touchmove", 250);
    expect(button("Zoom in").props.disabled).toBe(true);
    touch("touchmove", 10);
    touch("touchend", 0);
    expect(button("Zoom out").props.disabled).toBe(true);
    tap("Reset zoom");
    expect(style.textContent).toBe("");
    expect(frame.props.html).toBe(html);
    tap("View source");
    expect(button("Zoom in")).toBeUndefined();
    expect(getEnhancerPreferences().detailsZoomPercent).toBe(140);
    state.post.mockReset();
  });

  it("puts HTML and Markdown source toggles on the right and drops the text size while the page is rendered", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    state.read.mockResolvedValueOnce({ path: "/repo/page.html", text: "<h1>Page</h1>", bytes: 13, error: null });
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: "html" },
      React.createElement(MarkdownView, { text: "[Page](/repo/page.html) [Notes](/repo/notes.md)", tokens, variant: "document", onRevealPath: reveal }))); });
    await pressLink("/repo/page.html");
    const group = (id: string) => renderer!.root.findAllByProps({ testID: id })[0]!;
    const labels = (id: string) => group(id).findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel);
    const sizes = ["Decrease text size", "Reset zoom", "Increase text size"];
    expect(renderer!.root.findAll((node) => String(node.type) === "HostHtmlFrame")).toHaveLength(1);
    expect(labels("details-toolbar-end")[0]).toBe("View source");
    expect(labels("details-toolbar-start")).toEqual(["Do not wrap lines", "Zoom out", "Reset zoom", "Zoom in"]);
    const reset = group("details-toolbar-start").find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Reset zoom");
    expect(StyleSheet.flatten(reset.props.style).width).toBe(48);
    const fill = reset.findByProps({ testID: "toolbar-icon-fill" });
    act(() => reset.props.onHoverIn());
    expect(fill.props.style).toMatchObject({ width: 48, height: 24 });
    expect(fill.props.style.backgroundColor).not.toBe("transparent");
    const pressed = reset.parent!.props.children({ pressed: true });
    expect(pressed.props.style).toMatchObject({ width: 48, height: 24 });
    expect(pressed.props.style.backgroundColor).not.toBe(fill.props.style.backgroundColor);
    act(() => reset.props.onHoverOut());
    // The source is text: the size controls come back, the toggle stays where it was.
    const toggle = group("details-toolbar-end").findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "View source")[0]!;
    act(() => toggle.props.onPress());
    expect(labels("details-toolbar-end")[0]).toBe("View rendered");
    expect(labels("details-toolbar-start")).toEqual(expect.arrayContaining(sizes));
    expect(labels("details-toolbar-start")).not.toContain("View rendered");
    const back = renderer!.root.findAll((node) => node.props.accessibilityLabel === "Back" && typeof node.props.onPress === "function")[0]!;
    act(() => back.props.onPress());
    await pressLink("/repo/notes.md");
    expect(labels("details-toolbar-start")).toEqual(expect.arrayContaining(sizes));
    expect(labels("details-toolbar-end")[0]).toBe("Show raw text");
    const source = group("details-toolbar-end").find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Show raw text");
    act(() => source.props.onPress());
    expect(labels("details-toolbar-end")[0]).toBe("Render Markdown");
  });

  it("copies a missing sidebar link even when timeline block details are off", async () => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: false });
    let missing!: (reply: TextFileReply & { path: string; bytes: number }) => void;
    state.read.mockImplementationOnce(() => new Promise((resolve) => { missing = resolve; }));
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, null,
      React.createElement(MarkdownView, { text: "[Results](/repo/run.xcresult) [Notes](/repo/gone.md)", tokens, variant: "document", onRevealPath: reveal }))); });
    await pressLink("/repo/gone.md");
    expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
    expect(state.copy).not.toHaveBeenCalled();
    await act(async () => missing({ path: "/repo/gone.md", text: null, bytes: 0, error: "ENOENT", errorKind: "missing" }));
    expect(state.copy).toHaveBeenCalledExactlyOnceWith("Notes");
    expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
  });

  it("routes an unreadable sidebar file to the caller without opening the panel", async () => {
    const onMissing = vi.fn();
    const onUnreadable = vi.fn();
    const reply: TextFileReply & { path: string; bytes: number } = {
      path: "/repo/binary.md", text: null, bytes: 0, error: "Not text", errorKind: "binary",
    };
    state.read.mockResolvedValueOnce(reply);
    function FileLink() {
      const open = useFilePreview({ tokens });
      return React.createElement("button", { onPress: () => open?.(reply.path, onMissing, onUnreadable) });
    }
    act(() => {
      renderer = TestRenderer.create(React.createElement(SidebarFilePanel, null, React.createElement(FileLink)));
    });
    await act(async () => renderer!.root.findByType("button").props.onPress());
    expect(onMissing).not.toHaveBeenCalled();
    expect(onUnreadable).toHaveBeenCalledOnce();
    expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
  });

  it("ignores a missing file response after switching the selected task", async () => {
    platform.__rnMockOS = "web";
    let missing!: (reply: TextFileReply & { path: string; bytes: number }) => void;
    state.read.mockImplementationOnce(() => new Promise((resolve) => { missing = resolve; }));
    const sheet = (taskId: string) => React.createElement(SidebarFilePanel, { taskId },
      React.createElement(MarkdownView, { text: "[Notes](/repo/gone.md)", tokens, variant: "document" }));
    act(() => { renderer = TestRenderer.create(sheet("old")); });
    await pressLink("/repo/gone.md");
    act(() => renderer!.update(sheet("new")));
    await act(async () => missing({ path: "/repo/gone.md", text: null, bytes: 0, error: "ENOENT", errorKind: "missing" }));
    expect(state.copy).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" })).toHaveLength(0);
  });

  it("copies the entire inline code path on touch, including its line number", async () => {
    const path = "/repo/" + "folder/".repeat(15) + "image.png:42";
    platform.__rnMockOS = "android";
    act(() => { renderer = TestRenderer.create(React.createElement(PathText, { path, tokens, inline: true, verbatim: true })); });
    const link = renderer!.root.findAll((node) => node.props.accessibilityRole === "link")[0]!;
    await act(async () => link.props.onPress());
    expect(state.copy).toHaveBeenCalledExactlyOnceWith(path);
  });

  it.each(["web", "ios"])("opens a Markdown file in the details panel and renders it (%s)", async (os) => {
    updateEnhancerPreferences({ blockDetails: true });
    render("正文文件：[pr-action.md](/tmp/pr-action.md)");
    platform.__rnMockOS = os;
    await pressLink("/tmp/pr-action.md");
    expect(state.read).toHaveBeenCalledWith({ cwd: "", path: "/tmp/pr-action.md" });
    expect(reveal).not.toHaveBeenCalled();
    const id = "file-agent:file:/tmp/pr-action.md";
    expect(readDetails("file-agent").openId).toBe(id);
    const entry = getBlock("file-agent", id)!;
    expect(entry).toMatchObject({ title: "/tmp/pr-action.md", navigable: false });
    expect(entry.copies().map((copy) => copy.label)).toEqual(["Copy path", "Copy file content"]);
    platform.__rnMockOS = "web";
    let panel!: ReturnType<typeof TestRenderer.create>;
    // On touch "Open file" would open it on the daemon's machine, out of sight: only the copy stays.
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    const labels = () => panel.root.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel);
    expect(labels()).toContain("Copy file content");
    expect(labels()).not.toContain("Open file");
    expect(labels()).not.toContain("Open containing folder");
    act(() => panel.unmount());
    state.hover = true;
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    expect(texts(panel.root)).toContain("Plan");
    expect(texts(panel.root)).toContain("Body text");
    expect(texts(panel.root)).not.toContain("# Plan");
    // Both buttons sit in the header's first row, not the copy under it.
    const toolbar = panel.root.findAll((node) => node.props.testID === "hover-preview-toolbar")[0]!;
    const buttons = toolbar.findAll((node) => String(node.type) === "Pressable").map((node) => node.props.accessibilityLabel);
    expect(buttons).toEqual(expect.arrayContaining(["Open containing folder", "Open file", "Copy file content"]));
    const folder = panel.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Open containing folder")[0]!;
    await act(async () => folder.props.onPress());
    expect(state.show).toHaveBeenCalledExactlyOnceWith("Open request sent to the current host");
    expect(state.browser).toHaveBeenCalledWith({ cwd: "/tmp", path: "/tmp/pr-action.md", reveal: true });
    const open = panel.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Open file")[0]!;
    act(() => open.props.onPress());
    expect(reveal).toHaveBeenCalledWith("/tmp/pr-action.md");
    act(() => panel.unmount());
  });

  it.each(["android", "ios", "web"])("opens an absolute HTML link with invisible prefixes from the timeline on %s", async (os) => {
    platform.__rnMockOS = os;
    state.hover = os === "web";
    updateEnhancerPreferences({ blockDetails: true });
    const path = "/tmp/preview/index.html";
    const text = "[Preview](\u200B\u200C\u2060/tmp/preview/index.html)";
    state.read.mockResolvedValueOnce({ path, text: "<h1>Report</h1>", bytes: 15, error: null });
    act(() => {
      renderer = TestRenderer.create(React.createElement(PathContext.Provider, { value: { roots: [], cwd: "/repo", mode: "relative" } },
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
          React.createElement(MarkdownView, { text, tokens, variant: "document", onRevealPath: reveal }))));
    });
    if (os === "ios") {
      const native = renderer!.root.findAll((node) => typeof node.props.onLinkPress === "function")[0]!;
      await act(async () => native.props.onLinkPress({ nativeEvent: { url: "bc-prose://0" } }));
    } else {
      const link = renderer!.root.findByProps({ accessibilityRole: "link" });
      await act(async () => link.props.onPress());
    }
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path });
    expect(state.browser).not.toHaveBeenCalled();
    expect(state.copy).not.toHaveBeenCalled();
    const id = "file-agent:file:/tmp/preview/index.html";
    expect(readDetails("file-agent").openId).toBe(id);
    const entry = getBlock("file-agent", id)!;
    let panel!: ReturnType<typeof TestRenderer.create>;
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    expect(panel.root.findByProps({ testID: "file-html-frame" }).props.html).toContain("<h1>Report</h1>");
    act(() => panel.unmount());
  });

  it.each([true, false])("opens an HTML link inside Paseo via HtmlFrame (hover=%s) and offers Open in browser", async (hover) => {
    state.hover = hover;
    updateEnhancerPreferences({ blockDetails: true, fileOpenApp: "zed" });
    state.read.mockResolvedValueOnce({ path: "/tmp/report.HTM", text: "<h1>Report</h1>", bytes: 15, error: null });
    render("[Preview](/tmp/report.HTM)");
    await pressLink("/tmp/report.HTM");
    expect(state.read).toHaveBeenCalledWith({ cwd: "", path: "/tmp/report.HTM" });
    expect(state.browser).not.toHaveBeenCalled();
    const id = "file-agent:file:/tmp/report.HTM";
    expect(readDetails("file-agent").openId).toBe(id);
    const entry = getBlock("file-agent", id)!;
    let panel!: ReturnType<typeof TestRenderer.create>;
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    const frames = panel.root.findAll((node) => String(node.type) === "HostHtmlFrame");
    expect(frames).toHaveLength(1);
    expect(frames[0]!.props.html).toContain("<h1>Report</h1>");
    // Toggle between rendered HtmlFrame and raw source.
    const toggle = panel.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "View source")[0]!;
    act(() => toggle.props.onPress());
    expect(panel.root.findAll((node) => String(node.type) === "HostHtmlFrame")).toHaveLength(0);
    if (hover) {
      const openBrowser = panel.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Open in browser")[0]!;
      act(() => openBrowser.props.onPress());
      expect(state.browser).toHaveBeenCalledWith({ cwd: "/tmp", path: "/tmp/report.HTM", browser: true });
    }
    act(() => panel.unmount());
  });

  it.each([["huge.html", "HTML 文件超过 20 MiB"], ["huge.md", "文件超过 2 MiB"]] as const)(
    "shows the applicable size limit for %s on touch", async (name, message) => {
      updateEnhancerPreferences({ blockDetails: true, language: "zh" });
      const path = `/tmp/${name}`;
      state.read.mockResolvedValueOnce({ path, text: null, bytes: 21 * 1024 * 1024, error: "Too large to preview", errorKind: "too_large" });
      render(`[Preview](${path})`);
      await pressLink(path);
      expect(state.error).toHaveBeenCalledWith(expect.stringContaining(message));
      expect(state.browser).not.toHaveBeenCalled();
    },
  );

  it("falls back to desktop file handlers when chat has a host and agent but no sidebar or block details", async () => {
    platform.__rnMockOS = "web";
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: false });
    const text = "[Plan](/repo/plan.md) [Page](/repo/page.html) [Report](/repo/report.htm)";
    act(() => {
      renderer = TestRenderer.create(React.createElement(PathContext.Provider, { value: { roots: [], cwd: "/repo", mode: "relative", hostId: "primary", agentId: "file-agent" } },
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
          React.createElement(MarkdownView, { text, tokens, variant: "document", onRevealPath: reveal }))));
    });
    await pressLink("/repo/plan.md");
    expect(reveal).toHaveBeenCalledWith("/repo/plan.md", expect.any(Function));
    for (const path of ["/repo/page.html", "/repo/report.htm"]) {
      await pressLink(path);
      expect(state.browser).toHaveBeenCalledWith({ cwd: "/repo", path, browser: true });
    }
    expect(state.read).not.toHaveBeenCalled();
  });

  it("keeps a confirmed local browser launch quiet", async () => {
    state.hover = true;
    state.local = true;
    updateEnhancerPreferences({ blockDetails: false });
    render("[Preview](/tmp/local.html)");
    await pressLink("/tmp/local.html");
    expect(state.browser).toHaveBeenCalledOnce();
    expect(state.show).not.toHaveBeenCalled();
  });

  it("keeps oversized source lines plain without a token request", async () => {
    const text = "x".repeat(1001);
    state.read.mockResolvedValueOnce({ path: "/repo/long.ts", text, bytes: text.length, error: null });
    renderChat("/repo/long.ts", false);
    await pressLink("/repo/long.ts");
    const entry = getBlock("file-agent", "file-agent:file:/repo/long.ts")!;
    let panel!: ReturnType<typeof TestRenderer.create>;
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    expect(texts(panel.root)).toContain(text);
    expect(state.highlight).not.toHaveBeenCalled();
    act(() => panel.unmount());
  });

  it("falls back to opening HTML in the host browser when blockDetails is off or HtmlFrame is unavailable on desktop", async () => {
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: false });
    render("[Preview](/tmp/report.HTM)");
    await pressLink("/tmp/report.HTM");
    expect(state.browser).toHaveBeenCalledWith({ cwd: "", path: "/tmp/report.HTM", browser: true });
    expect(state.read).not.toHaveBeenCalled();

    act(() => renderer?.unmount());
    state.browser.mockClear();
    state.htmlFrame = false;
    updateEnhancerPreferences({ blockDetails: true });
    render("[Preview](/tmp/report.HTM)");
    await pressLink("/tmp/report.HTM");
    expect(state.browser).toHaveBeenCalledWith({ cwd: "", path: "/tmp/report.HTM", browser: true });
    expect(state.read).not.toHaveBeenCalled();

    // Large (>20 MiB) desktop HTML falls back to opening in the default browser instead of erroring.
    act(() => renderer?.unmount());
    state.browser.mockClear();
    state.htmlFrame = true;
    state.read.mockResolvedValueOnce({ path: "/tmp/huge.html", text: null, bytes: 21 * 1024 * 1024, error: "Too large to preview", errorKind: "too_large" });
    render("[Huge](/tmp/huge.html)");
    await pressLink("/tmp/huge.html");
    expect(state.show).toHaveBeenCalledTimes(3);
    expect(state.browser).toHaveBeenCalledWith({ cwd: "", path: "/tmp/huge.html", browser: true });
  });

  it("waits for the latest clicked file, even when the older read finishes first", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    const replies: Array<(reply: Awaited<ReturnType<typeof state.read>>) => void> = [];
    state.read.mockImplementationOnce(() => new Promise((resolve) => replies.push(resolve)));
    state.read.mockImplementationOnce(() => new Promise((resolve) => replies.push(resolve)));
    render("[first](/tmp/first.md) [second](/tmp/second.md)");
    await pressLink("/tmp/first.md");
    await pressLink("/tmp/second.md");
    expect(readDetails("file-agent").openId).toBeNull();

    await act(async () => replies[0]!({ path: "/tmp/first.md", text: "first", bytes: 5, error: null }));
    expect(readDetails("file-agent").openId).toBeNull();
    await act(async () => replies[1]!({ path: "/tmp/second.md", text: "second", bytes: 6, error: null }));
    expect(readDetails("file-agent").openId).toBe("file-agent:file:/tmp/second.md");
  });

  it("reads a relative link against the agent's directory, and not before it is known", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const tree = (cwd: string | undefined) => React.createElement(PathContext.Provider, { value: { roots: [], mode: "relative", cwd, reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text: "[plan](docs/plan.md)", tokens, variant: "document", onRevealPath: reveal })));
    act(() => { renderer = TestRenderer.create(tree(undefined)); });
    await pressLink("docs/plan.md");
    expect(state.read).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBeNull();
    act(() => renderer!.update(tree("/repo")));
    await pressLink("/repo/docs/plan.md");
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: "/repo/docs/plan.md" });
    expect(readDetails("file-agent").openId).toBe("file-agent:file:/repo/docs/plan.md");
  });

  it("shortens the daemon home directory in the details panel title while keeping copy path absolute", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text: "[plan](/home/alice/notes/plan.md)", tokens, variant: "document", onRevealPath: reveal })));
    });
    await pressLink("/home/alice/notes/plan.md");
    const entry = getBlock("file-agent", "file-agent:file:/home/alice/notes/plan.md")!;
    expect(entry.title).toBe("~/notes/plan.md");
    expect(entry.copies().find((item) => item.id === "path")?.text).toBe("/home/alice/notes/plan.md");
  });

  it("opens a text file named in inline code, as a link does", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const tree = React.createElement(PathContext.Provider, { value: { roots: [], mode: "relative", cwd: "/repo", reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text: "改了 `claude-code/settings.json:12` 和 `docs/shot.png`", tokens, variant: "document", onRevealPath: reveal })));
    act(() => { renderer = TestRenderer.create(tree); });
    await pressLink("/repo/claude-code/settings.json");
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: "/repo/claude-code/settings.json" });
    expect(readDetails("file-agent").openId).toBe("file-agent:file:/repo/claude-code/settings.json");
    expect(reveal).not.toHaveBeenCalled();
    expect(state.copy).not.toHaveBeenCalled();
    // An image keeps the path press.
    await pressLink("/repo/docs/shot.png");
    expect(state.read).toHaveBeenCalledTimes(1);
    expect(state.copy).toHaveBeenCalledExactlyOnceWith("docs/shot.png");
    expect(reveal).not.toHaveBeenCalled();
  });

  const renderChat = (href: string, layout = true, hover = true, text = `[Source](${href})`) => {
    state.workspaceId = "chat-workspace";
    state.layout = layout;
    state.hover = hover;
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    act(() => {
      const children = React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text, tokens, variant: "document" }));
      renderer = TestRenderer.create(React.createElement(PathProvider, { agentId: "file-agent", reveal, children }));
    });
  };

  it.each(["macos/Resources/AppIcon.icns", "macos/Resources/Model.usdz", "renders/demo.mp4", "renders/demo.webm"])("opens an inline workspace path beside the chat (%s)", async (relative) => {
    const path = "/repo/" + relative;
    renderChat(relative, true, true, "See `" + relative + "`");
    await pressLink(path);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path, workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(reveal).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it.each(["shot.JPG", "a.jpeg", "art.webp", "demo.gif", "clip.mp4", "clip.m4v", "clip.webm", "clip.mov", "clip.ogv", "app.jsonc", "main.zig", ".gitignore"])(
    "opens workspace-only links beside the chat (%s)", async (name) => {
      renderChat("docs/" + name);
      await pressLink("/repo/docs/" + name);
      expect(state.open).toHaveBeenCalledExactlyOnceWith(
        "chat-workspace", { panelId: "paseo/file", params: { path: "/repo/docs/" + name } }, { placement: { type: "beside" } },
      );
    },
  );

  it.each(["renders/demo.mp4", "renders/demo.MOV"])("opens workspace video links in the file panel on touch-only devices (%s)", async (relative) => {
    const path = "/repo/" + relative;
    renderChat(relative, true, false);
    await pressLink(path);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path, workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(reveal).not.toHaveBeenCalled();
    expect(state.copy).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("opens an inline workspace video path in the file panel on touch-only devices", async () => {
    const relative = "renders/demo.mp4";
    const path = "/repo/" + relative;
    renderChat(relative, true, false, "See `" + relative + "`");
    await pressLink(path);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path, workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(reveal).not.toHaveBeenCalled();
    expect(state.copy).not.toHaveBeenCalled();
  });

  it("opens an outside-workspace video link in the file panel on touch-only devices", async () => {
    const path = "/tmp/output.mp4";
    state.read.mockResolvedValueOnce({ path, text: null, bytes: 0, error: "Not a text file type", errorKind: "unsupported", inWorkspace: false });
    renderChat(path, true, false, `[Clip](${path})`);
    await pressLink(path);
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(state.copy).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
  });

  it.each([
    ["link", "~/.gemini/antigravity-cli/brain/session/scratch/videos/run.mp4"],
    ["inline code", "~/.gemini/antigravity-cli/brain/session/scratch/videos/run.mp4"],
  ] as const)("opens a home-relative video in the file panel from %s", async (kind, target) => {
    const path = "/home/alice/.gemini/antigravity-cli/brain/session/scratch/videos/run.mp4";
    state.read.mockResolvedValueOnce({ path, text: null, bytes: 42, error: "Not a text file type", errorKind: "unsupported", inWorkspace: false });
    renderChat(target, true, true, kind === "inline code" ? "See `" + target + "`" : "[Video](" + target + ")");
    await pressLink(target);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path, workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(reveal).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
  });

  it.each(["png", "JPG", "jpeg", "gif", "webp"])("opens an explicitly clicked outside-workspace image in the client without a text gate (%s)", async (extension) => {
    const path = "/tmp/output." + extension;
    // The old route asks file.text, which rejects images outside the workspace.
    state.read.mockResolvedValueOnce({ path, text: null, bytes: 0, error: "Not a text file type", errorKind: "unsupported", inWorkspace: false });
    renderChat(path);
    expect(state.open).not.toHaveBeenCalled();
    expect(state.read).not.toHaveBeenCalled();
    await pressLink(path);
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(state.read).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
  });

  it("opens an inline workspace image using skipContentInWorkspace so unique workspace paths still resolve (M2)", async () => {
    const path = "/repo/docs/assets/avatar.png";
    renderChat("docs/assets/avatar.png", true, true, "See `docs/assets/avatar.png`");
    await pressLink(path);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({
      cwd: "/repo", path, workspaceDirectory: "/repo", skipContentInWorkspace: true,
    });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(reveal).not.toHaveBeenCalled();
  });

  it("resolves a bare workspace image filename to its unique match in the workspace (M2)", async () => {
    state.read.mockResolvedValueOnce({
      path: "/repo/assets/preview.png", text: null, bytes: 0, error: null, inWorkspace: true,
    });
    renderChat("preview.png", true, true, "[Preview](preview.png)");
    await pressLink("/repo/preview.png");
    expect(state.read).toHaveBeenCalledExactlyOnceWith({
      cwd: "/repo", path: "/repo/preview.png", workspaceDirectory: "/repo", skipContentInWorkspace: true,
    });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path: "/repo/assets/preview.png" } }, { placement: { type: "beside" } },
    );
  });

  it("surfaces ambiguous workspace image matches instead of opening a wrong path (M2)", async () => {
    state.read.mockResolvedValueOnce({
      path: "/repo/preview.png", text: null, bytes: 0, error: "Multiple matching files in workspace", errorKind: "ambiguous", inWorkspace: false,
    });
    renderChat("preview.png", true, true, "[Preview](preview.png)");
    await pressLink("/repo/preview.png");
    expect(state.open).not.toHaveBeenCalled();
    expect(state.error).toHaveBeenCalledTimes(1);
  });

  it.each(["avif", "bmp", "ico"])("allows %s images in the workspace file panel (N2)", async (ext) => {
    const path = `/tmp/sample.${ext}`;
    renderChat(path);
    await pressLink(path);
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
  });

  it.each([
    ["/home/alice/projects/other/docs/preview.png", "/home/alice/projects/other/docs/preview.png"],
    ["file:///tmp/My%20Shots/output.png", "/tmp/My Shots/output.png"],
    ["~/shots/output.png", "/home/alice/shots/output.png"],
  ])("opens the image path resolved in the chat's host context (%s)", async (href, path) => {
    renderChat(href);
    await act(async () => { await Promise.resolve(); });
    await pressLink(href.startsWith("~/") ? href : path);
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace", { panelId: "paseo/file", params: { path } }, { placement: { type: "beside" } },
    );
    expect(state.read).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
  });

  it("shows a layout open error without launching the image on the daemon", async () => {
    state.open.mockImplementationOnce(() => { throw new Error("Host workspace unavailable"); });
    renderChat("/tmp/output.png");
    await pressLink("/tmp/output.png");
    expect(state.error).toHaveBeenCalledExactlyOnceWith("Host workspace unavailable");
    expect(state.read).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
  });

  it.each(["foreign", "other-agent", "details"])("does not route a %s image into this chat's workspace", async (scope) => {
    state.workspaceId = "chat-workspace";
    state.layout = true;
    state.hover = true;
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: true });
    let child: React.ReactElement = React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
      React.createElement(MarkdownView, { text: "[Image](/tmp/output.png)", tokens, variant: "document" }));
    if (scope === "details") child = React.createElement(DetailsShellContext.Provider, { value: {} as DetailsShellValue }, child);
    act(() => {
      renderer = TestRenderer.create(React.createElement(PathContext.Provider, { value: {
        roots: [], cwd: "/repo", mode: "relative", reveal,
        agentId: scope === "other-agent" ? "other-agent" : "file-agent",
        workspace: { id: "chat-workspace", directory: "/repo" },
        ...(scope === "foreign" && { foreign: true, remoteHostId: "other-host" }),
      } }, child));
    });
    await pressLink("/tmp/output.png");
    expect(state.open).not.toHaveBeenCalled();
    expect(state.read).not.toHaveBeenCalled();
    expect(state.remote).not.toHaveBeenCalled();
  });

  it.each([false, true])("previews an explicit Tasks sidebar image on its own host (foreign=%s)", async (foreign) => {
    platform.__rnMockOS = "web";
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: false });
    const path = "/tmp/output.png";
    const reply = { dataUri: "data:image/png;base64,aGVsbG8=", width: 1120, height: 760, bytes: 5, error: null };
    state.readImage.mockResolvedValue(reply);
    state.remoteImage.mockResolvedValue(reply);
    act(() => {
      renderer = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: "task" },
        React.createElement(PathContext.Provider, { value: {
          roots: [], cwd: "/repo", mode: "relative", reveal: foreign ? undefined : reveal,
          ...(foreign && { foreign: true, remoteHostId: "other-host" }),
        } }, React.createElement(MarkdownView, { text: "[Image](/tmp/output.png)", tokens, variant: "document" }))));
    });
    expect(state.readImage).not.toHaveBeenCalled();
    expect(state.remoteImage).not.toHaveBeenCalled();
    await pressLink(path);
    expect(renderer!.root.findAllByProps({ testID: "sidebar-file-panel" }).length).toBeGreaterThan(0);
    if (foreign) {
      expect(state.remoteImage).toHaveBeenCalledExactlyOnceWith("other-host", { cwd: "/tmp", path });
      expect(state.readImage).not.toHaveBeenCalled();
    } else {
      expect(state.readImage).toHaveBeenCalledExactlyOnceWith({ cwd: "/tmp", path });
      expect(state.remoteImage).not.toHaveBeenCalled();
    }
    expect(renderer!.root.findAllByType(Image).some((node) => node.props.source?.uri === reply.dataUri)).toBe(true);
    expect(state.read).not.toHaveBeenCalled();
    expect(state.open).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
  });

  it.each(["C:\\image.png", "C:/image.png"])("roots an explicit sidebar image read at the Windows drive root (%s)", async (path) => {
    let open: ReturnType<typeof useFilePreview>;
    const Link = () => { open = useFilePreview({ tokens, onRevealPath: reveal }, path); return null; };
    state.readImage.mockResolvedValue({ dataUri: null, width: null, height: null, bytes: null, error: "missing" });
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, {}, React.createElement(Link))); });
    await act(async () => { expect(open!(path)).toBe(true); });
    expect(state.readImage).toHaveBeenCalledExactlyOnceWith({ cwd: "C:/", path: "C:/image.png" });
    expect(reveal).not.toHaveBeenCalled();
  });

  it("clears the previously shown image while a repeated sidebar click is reading", async () => {
    const path = "/tmp/image.png";
    const reply = { dataUri: "data:image/png;base64,aGVsbG8=", width: 12, height: 12, bytes: 5, error: null };
    let finish!: (value: typeof reply) => void;
    state.readImage.mockResolvedValueOnce(reply).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let open: ReturnType<typeof useFilePreview>;
    const Link = () => { open = useFilePreview({ tokens, onRevealPath: reveal }, path); return null; };
    act(() => { renderer = TestRenderer.create(React.createElement(SidebarFilePanel, {}, React.createElement(Link))); });
    await act(async () => { open!(path); });
    const shown = () => renderer!.root.findAllByType(Image).filter((node) => node.props.source?.uri === reply.dataUri);
    expect(shown().length).toBeGreaterThan(0);
    await act(async () => { open!(path); });
    expect(shown()).toHaveLength(0);
    await act(async () => finish(reply));
    expect(shown().length).toBeGreaterThan(0);
  });

  it("bridges an explicit image from an embedded chat to its task sidebar using the source host reader", async () => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: false });
    const path = "/tmp/output.png";
    state.readImage.mockResolvedValue({ dataUri: null, width: null, height: null, bytes: null, error: "No such file" });
    let taskPanel!: ReturnType<typeof TestRenderer.create>;
    act(() => { taskPanel = TestRenderer.create(React.createElement(SidebarFilePanel, { taskId: "secondary\u0000remote-agent" }, React.createElement("SidebarChildren"))); });
    try {
      act(() => {
        renderer = TestRenderer.create(React.createElement(PathContext.Provider, { value: {
          roots: [], cwd: "/remote", mode: "relative", hostId: "secondary", agentId: "remote-agent",
        } }, React.createElement(MarkdownView, { text: "[Image](/tmp/output.png)", tokens, variant: "document" })));
      });
      expect(state.readImage).not.toHaveBeenCalled();
      await pressLink(path);
      expect(taskPanel.root.findAllByProps({ testID: "sidebar-file-panel" }).length).toBeGreaterThan(0);
      expect(state.readImage).toHaveBeenCalledExactlyOnceWith({ cwd: "/tmp", path });
      expect(texts(taskPanel.root)).toContain("No such file");
      expect(state.remoteImage).not.toHaveBeenCalled();
      expect(state.read).not.toHaveBeenCalled();
      expect(reveal).not.toHaveBeenCalled();
    } finally { act(() => taskPanel.unmount()); }
  });

  it("does not fall through to file.text for an image on a touch-only chat when the task sidebar is closed", async () => {
    state.hover = false;
    state.layout = true;
    updateEnhancerPreferences({ blockDetails: true });
    const path = "/repo/out/preview.png";
    let open: ReturnType<typeof useFilePreview>;
    const Probe = () => { open = useFilePreview({ tokens, onRevealPath: reveal }, path); return null; };
    act(() => {
      renderer = TestRenderer.create(React.createElement(PathContext.Provider, { value: {
        roots: [], cwd: "/repo", mode: "relative", hostId: "primary", agentId: "file-agent",
        workspace: { id: "chat-workspace", directory: "/repo" },
      } }, React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(Probe))));
    });
    expect(open!(path)).toBe(false);
    expect(state.read).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
  });

  it.each(["icns", "usdz"])("keeps the path action outside the workspace (%s)", async (extension) => {
    const path = "/tmp/output." + extension;
    state.read.mockResolvedValueOnce({ path, text: null, bytes: 0, error: "Not a text file type", errorKind: "unsupported", inWorkspace: false });
    renderChat(path);
    await pressLink(path);
    expect(reveal).toHaveBeenCalledWith(path, expect.any(Function));
    expect(state.open).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
  });

  it.each([
    [true, false, "docs/avatar.png", "/repo/docs/avatar.png"],
    [false, true, "docs/avatar.png", "/repo/docs/avatar.png"],
    [true, false, "/tmp/output.png", "/tmp/output.png"],
    [false, true, "/tmp/output.png", "/tmp/output.png"],
  ] as const)("keeps image path actions with layout=%s hover=%s (%s)", async (layout, hover, href, path) => {
    renderChat(href, layout, hover);
    await pressLink(path);
    expect(state.read).not.toHaveBeenCalled();
    expect(state.open).not.toHaveBeenCalled();
    if (hover) expect(reveal).toHaveBeenCalled();
    else expect(state.copy).toHaveBeenCalledWith("Source");
  });

  it.each([
    ["index.ts", ":12", "/repo/index.ts", { lineStart: 12 }],
    ["src/index.ts", ":12:3", "/repo/src/index.ts", { lineStart: 12 }],
    ["/repo/index.ts", ":12-20", "/repo/index.ts", { lineStart: 12, lineEnd: 20 }],
    ["file:///repo/a%20b.ts", "#L12C3-L20C5", "/repo/a b.ts", { lineStart: 12, lineEnd: 20 }],
    ["index.ts", "#L12-L20", "/repo/index.ts", { lineStart: 12, lineEnd: 20 }],
  ] as const)("opens %s%s at the requested lines in this chat's workspace beside pane", async (href, suffix, path, lines) => {
    renderChat(href + suffix);
    await pressLink(path + suffix);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path, workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace",
      { panelId: "paseo/file", params: { path, ...lines } },
      { placement: { type: "beside" } },
    );
    expect(readDetails("file-agent").openId).toBeNull();
    expect(reveal).not.toHaveBeenCalled();
  });

  it("opens a Markdown section beside the chat by its real heading line", async () => {
    state.read.mockResolvedValueOnce({ path: "/repo/guide.md", text: "```md\n# WS 通知\n```\n\n### WS 通知\n", bytes: 48, error: null, inWorkspace: true });
    renderChat("guide.md#ws-通知");
    await pressLink("/repo/guide.md");
    expect(state.open).toHaveBeenCalledWith("chat-workspace",
      { panelId: "paseo/file", params: { path: "/repo/guide.md", lineStart: 5 } }, { placement: { type: "beside" } });
  });

  it.each(["", ":0", "#L20-L12"])("opens a workspace file without valid lines in the beside pane without line params (%s)", async (suffix) => {
    renderChat(`/repo/index.ts${suffix}`);
    await pressLink(`/repo/index.ts${suffix}`);
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path: "/repo/index.ts", workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace",
      { panelId: "paseo/file", params: { path: "/repo/index.ts" } },
      { placement: { type: "beside" } },
    );
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("keeps touch-only workspace files without line numbers in the details panel instead of replacing chat", async () => {
    renderChat("/repo/index.ts", true, false);
    await pressLink("/repo/index.ts");
    expect(state.open).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBe("file-agent:file:/repo/index.ts");
  });

  it("opens a bare inline-code filename resolved by the daemon inside the workspace beside pane", async () => {
    state.workspaceId = "chat-workspace";
    state.layout = true;
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const resolved = "/repo/client/components/markdown/blocks.ts";
    state.read.mockResolvedValueOnce({ path: resolved, text: null, bytes: 11, error: null, inWorkspace: true });
    act(() => {
      const children = React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text: "Markdown 分块器（`blocks.ts`）", tokens, variant: "document" }));
      renderer = TestRenderer.create(React.createElement(PathProvider, { agentId: "file-agent", reveal, children }));
    });
    await pressLink("/repo/blocks.ts");
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path: "/repo/blocks.ts", workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace",
      { panelId: "paseo/file", params: { path: resolved } },
      { placement: { type: "beside" } },
    );
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("opens a tool row's workspace file in the beside pane when workspace layouts are available", async () => {
    state.workspaceId = "chat-workspace";
    state.layout = true;
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const path = "client/ui/prose-text.tsx";
    const absolute = `/repo/${path}`;
    const data = classifyTool({
      name: "Read", status: "completed",
      detail: { type: "read", filePath: path, content: "import React from 'react';\n" },
    });
    act(() => {
      const children = React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "tool" } },
        React.createElement(ToolCallout, { data, tokens, previewKey: "tool-row" }));
      renderer = TestRenderer.create(React.createElement(PathProvider, { agentId: "file-agent", reveal, children }));
    });
    const title = renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === absolute)[0]!;
    await act(async () => title.props.onPress({ stopPropagation() {} }));
    expect(state.read).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path: absolute, workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace",
      { panelId: "paseo/file", params: { path: absolute } },
      { placement: { type: "beside" } },
    );
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("still opens the file after a hover preview closes and unmounts ToolPreviewPath", async () => {
    state.workspaceId = "chat-workspace";
    state.layout = true;
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    let resolveRead!: (reply: TextFileReply & { path: string; bytes: number }) => void;
    state.read.mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }));
    const path = "/repo/client/ui/prose-text.tsx";
    const data = classifyTool({ name: "Read", status: "completed", detail: { type: "read", filePath: "client/ui/prose-text.tsx", content: "ok" } });
    const Wrapper = ({ open }: { open: boolean }) => open
      ? React.createElement(PathProvider, { agentId: "file-agent", reveal, children:
          React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "tool" } },
            React.createElement(PreviewActionsContext.Provider, { value: { close: () => { renderer!.update(React.createElement(Wrapper, { open: false })); }, fill: false, maximizable: false, maximized: false, maximize() {} } },
              React.createElement(ToolPreviewContent, { data, tokens, compact: false, resolvePath: (file: string) => `/repo/${file}` }))) })
      : null;
    act(() => { renderer = TestRenderer.create(React.createElement(Wrapper, { open: true })); });
    const link = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === path);
    await act(async () => { link.props.onPress(); });
    await act(async () => { resolveRead({ path, text: null, bytes: 2, error: null, inWorkspace: true }); });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace",
      { panelId: "paseo/file", params: { path } },
      { placement: { type: "beside" } },
    );
  });

  it("cancels a regular in-flight open when the link component unmounts", async () => {
    let resolveRead!: (reply: TextFileReply & { path: string; bytes: number }) => void;
    state.read.mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }));
    renderChat("/repo/index.ts");
    await pressLink("/repo/index.ts");
    act(() => renderer?.unmount());
    renderer = null;
    await act(async () => { resolveRead({ path: "/repo/index.ts", text: null, bytes: 10, error: null, inWorkspace: true }); });
    expect(state.open).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("uses metadataOnly for PDF on native iPad with trackpad and reveals outside-workspace PDFs instead of transferring base64", async () => {
    state.workspaceId = "chat-workspace";
    state.layout = true;
    state.hover = true;
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "ios";
    state.readPdf.mockResolvedValueOnce({ path: "/tmp/outside.pdf", base64: null, bytes: 1024, error: null, inWorkspace: false });
    function Trigger() {
      const open = useFilePreview({ tokens });
      return React.createElement("button", { onPress: () => open?.("/tmp/outside.pdf") });
    }
    act(() => {
      const children = React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(Trigger));
      renderer = TestRenderer.create(React.createElement(PathProvider, { agentId: "file-agent", reveal, children }));
    });
    await act(async () => { renderer!.root.findByType("button").props.onPress(); });
    expect(state.readPdf).toHaveBeenCalledExactlyOnceWith({
      cwd: "/repo", path: "/tmp/outside.pdf", workspaceDirectory: "/repo", skipContentInWorkspace: true, metadataOnly: true,
    });
    expect(reveal).toHaveBeenCalledWith("/tmp/outside.pdf");
    expect(state.open).not.toHaveBeenCalled();
  });

  it("opens workspace PDF files in Paseo beside pane and outside-workspace PDFs in DocumentFrame", async () => {
    renderChat("/repo/docs/spec.pdf");
    await pressLink("/repo/docs/spec.pdf");
    expect(state.readPdf).toHaveBeenCalledExactlyOnceWith({ cwd: "/repo", path: "/repo/docs/spec.pdf", workspaceDirectory: "/repo", skipContentInWorkspace: true });
    expect(state.open).toHaveBeenCalledExactlyOnceWith(
      "chat-workspace",
      { panelId: "paseo/file", params: { path: "/repo/docs/spec.pdf" } },
      { placement: { type: "beside" } },
    );
    act(() => renderer?.unmount());

    // On a host with useWorkspaceLayout but without DocumentFrame/useFileUrl, workspace PDFs do not open in paseo/file.
    state.open.mockClear();
    state.readPdf.mockClear();
    state.documentFrame = false;
    renderChat("/repo/docs/spec.pdf");
    await pressLink("/repo/docs/spec.pdf");
    expect(state.open).not.toHaveBeenCalled();
    expect(state.readPdf).not.toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledWith("/repo/docs/spec.pdf", expect.any(Function));
    act(() => renderer?.unmount());
    state.documentFrame = true;
    reveal.mockClear();

    state.open.mockClear();
    state.readPdf.mockResolvedValueOnce({ path: "/tmp/report.pdf", base64: "JVBERi0xLjQK", bytes: 9, error: null, inWorkspace: false });
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf-1");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    try {
      render("[Report](/tmp/report.pdf)");
      await pressLink("/tmp/report.pdf");
      expect(readDetails("file-agent").openId).toBe("file-agent:file:/tmp/report.pdf");
      const entry = getBlock("file-agent", "file-agent:file:/tmp/report.pdf")!;
      let panel!: ReturnType<typeof TestRenderer.create>;
      act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
      const frames = panel.root.findAll((node) => String(node.type) === "HostDocumentFrame");
      expect(frames).toHaveLength(1);
      expect(frames[0]!.props.url).toBe("blob:pdf-1");
      act(() => panel.unmount());
      expect(revokeUrl).toHaveBeenCalledWith("blob:pdf-1");
    } finally {
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });

  it("keeps a workspace file in the details panel on a host without workspace layouts", async () => {
    renderChat("/repo/index.ts#L12", false);
    await pressLink("/repo/index.ts#L12");
    expect(state.open).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBe("file-agent:file:/repo/index.ts");
  });

  it.each([
    ["/repo-main/index.ts", false],
    ["/repo/index.ts", false],
    ["/repo/index.ts", undefined],
  ] as const)("keeps the preview when the server cannot confirm %s is inside the workspace (%s)", async (path, inWorkspace) => {
    state.read.mockResolvedValueOnce({ path, text: "return;", bytes: 7, error: null, inWorkspace });
    renderChat("/repo/index.ts#L12");
    await pressLink("/repo/index.ts#L12");
    expect(state.open).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${path}`);
  });

  it("reports a failed workspace open without opening a second view", async () => {
    state.open.mockImplementationOnce(() => { throw new Error("Panel unavailable"); });
    renderChat("/repo/index.ts#L12");
    await pressLink("/repo/index.ts#L12");
    expect(state.error).toHaveBeenCalledExactlyOnceWith("Panel unavailable");
    expect(readDetails("file-agent").openId).toBeNull();
  });

  it("strips line range and hash selectors when opening file links in the details panel", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const file = "/repo/crates/ring-core/src/file_download.rs";
    const tree = React.createElement(PathContext.Provider, { value: { roots: [], mode: "relative", cwd: "/repo", reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, {
          text: `[range](file://${file}#L966-L1026) [single](file://${file}#L42) [colon](${file}:10-20)`,
          tokens, variant: "document", onRevealPath: reveal,
        })));
    act(() => { renderer = TestRenderer.create(tree); });
    await pressLink(`${file}#L966-L1026`);
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: file });
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${file}`);
    expect(reveal).not.toHaveBeenCalled();
    state.read.mockClear();
    detailsApi.close("file-agent");
    await pressLink(`${file}#L42`);
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: file });
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${file}`);
    state.read.mockClear();
    detailsApi.close("file-agent");
    await pressLink(`${file}:10-20`);
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: file });
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${file}`);
  });

  it("uses the daemon-resolved beside path for title, open, and relative links inside the preview", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const worktreeFile = "/home/alice/repo/.worktrees/topic/crates/ring-core/src/file_download.rs";
    const mainFile = "/home/alice/repo/crates/ring-core/src/file_download.rs";
    state.read.mockResolvedValueOnce({ path: mainFile, text: "fn main() {}", bytes: 12, error: null });
    const tree = React.createElement(PathContext.Provider, { value: { roots: [], mode: "relative", cwd: "/home/alice/repo/.worktrees/topic", home: "/home/alice", reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "activity" } },
        React.createElement(MarkdownView, { text: `[file_download.rs](file://${worktreeFile})`, tokens, variant: "document", onRevealPath: reveal })));
    act(() => { renderer = TestRenderer.create(tree); });
    await pressLink(worktreeFile);
    const id = `file-agent:file:${mainFile}`;
    expect(readDetails("file-agent").openId).toBe(id);
    const entry = getBlock("file-agent", id)!;
    expect(entry.title).toBe("~/repo/crates/ring-core/src/file_download.rs");
    expect(entry.copies().find((item) => item.id === "path")?.text).toBe(mainFile);
    expect(entry.copies().find((item) => item.id === "content")?.text).toBe("fn main() {}");
    let panel!: ReturnType<typeof TestRenderer.create>;
    state.hover = true;
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, entry.render())); });
    await act(async () => {});
    expect(state.highlight).toHaveBeenCalledWith(expect.objectContaining({ filename: mainFile, code: "fn main() {}" }));
    expect(panel.root.findAll((node) => node.props.style?.color === "#123abc").length).toBeGreaterThan(0);
    expect(texts(panel.root)).toContain("fn main() {}");
    const open = panel.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === "Open file")[0]!;
    act(() => open.props.onPress());
    expect(reveal).toHaveBeenCalledWith(mainFile);
    act(() => panel.unmount());
  });

  describe.each(["web", "ios"])("file row presses on %s", (os) => {
    it.each(["read", "write", "edit"] as const)("opens the %s path and toggles the row independently", async (tool) => {
      updateEnhancerPreferences({ blockDetails: true });
      platform.__rnMockOS = os;
      state.hover = os === "web";
      const path = ".agents/references/工作手法.md";
      const absolute = `/repo/${path}`;
      const data = classifyTool({ name: tool, status: "completed",
        detail: tool === "edit" ? { type: tool, filePath: path, unifiedDiff: "@@ -1 +1 @@\n-old\n+new" } : { type: tool, filePath: path, content: "# Guide" } });
      const tree = React.createElement(PathContext.Provider, { value: { roots: [], mode: "relative", cwd: "/repo", reveal } },
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "tool" } },
          React.createElement(ToolCallout, { data, tokens, previewKey: "file-row" })));
      act(() => { renderer = TestRenderer.create(tree); });
      const row = () => renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props["aria-expanded"] !== undefined)[0]!;
      const toggle = () => act(() => renderer!.root.findByProps({ testID: "details-chevron" }).props.onPress({ stopPropagation() {} }));
      for (const expanded of [false, true]) {
        const title = renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === absolute)[0]!;
        await act(async () => title.props.onPress({ stopPropagation() {} }));
        expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: absolute });
        expect(readDetails("file-agent").openId).toBe(`file-agent:file:${absolute}`);
        expect(row().props["aria-expanded"]).toBe(expanded);
        expect(reveal).not.toHaveBeenCalled();
        act(() => detailsApi.close("file-agent"));
        state.read.mockClear();
        act(() => row().props.onPress());
        expect(readDetails("file-agent").openId).toBeNull();
        expect(state.read).not.toHaveBeenCalled();
        expect(row().props["aria-expanded"]).toBe(!expanded);
      }
      toggle();
      expect(row().props["aria-expanded"]).toBe(true);
    });
  });

  it("opens the file in the details panel when pressing CodeHeaderPath inside an expanded tool call", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const file = "/repo/client/ui/prose-text.tsx";
    const data = classifyTool({
      name: "Read", status: "completed",
      detail: { type: "read", filePath: "client/ui/prose-text.tsx", content: "import React from 'react';\n" },
    });
    const tree = React.createElement(PathContext.Provider, { value: { roots: [{ path: "/repo" }], mode: "relative", cwd: "/repo", reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "tool" } },
        React.createElement(ToolCallout, { data, tokens, expanded: true, onRevealPath: reveal })));
    act(() => { renderer = TestRenderer.create(tree); });
    const headerButtons = renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === file);
    // The second Pressable with the file path is CodeHeaderPath inside the expanded code header (first is the row title).
    const codeHeaderButton = headerButtons[headerButtons.length - 1]!;
    await act(async () => { codeHeaderButton.props.onPress(); });
    expect(state.read).toHaveBeenCalledWith({ cwd: "/repo", path: file });
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${file}`);
    expect(reveal).not.toHaveBeenCalled();
  });

  it.each([true, false])("keeps the panel's view to go back to only for a link pressed inside it (inside: %s)", async (inside) => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    const file = "/repo/client/ui/prose-text.tsx";
    detailsApi.open("file-agent", "file-agent:work", { independent: true, navigable: false });
    const data = classifyTool({
      name: "Read", status: "completed",
      detail: { type: "read", filePath: "client/ui/prose-text.tsx", content: "import React from 'react';\n" },
    });
    const callout = React.createElement(PathContext.Provider, { value: { roots: [{ path: "/repo" }], mode: "relative", cwd: "/repo", reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "tool" } },
        React.createElement(ToolCallout, { data, tokens, expanded: true, onRevealPath: reveal })));
    const tree = inside ? React.createElement(DetailsShellContext.Provider, { value: {} as DetailsShellValue }, callout) : callout;
    act(() => { renderer = TestRenderer.create(tree); });
    const headerButtons = renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === file);
    await act(async () => { headerButtons[headerButtons.length - 1]!.props.onPress(); });
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${file}`);
    expect(readDetails("file-agent").back?.map((frame) => frame.id)).toEqual(inside ? ["file-agent:work"] : []);
    expect(readDetails("file-agent").independent).toBe(inside);
    detailsApi.close("file-agent");
  });

  it("opens relative links inside a Markdown file preview in the same details panel", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    platform.__rnMockOS = "web";
    state.read.mockResolvedValueOnce({ path: "/repo/docs/guide.md", text: "See [sibling](sibling.rs)", bytes: 25, error: null });
    state.read.mockResolvedValueOnce({ path: "/repo/docs/sibling.rs", text: "pub fn ok() {}", bytes: 14, error: null });
    render("[guide](/repo/docs/guide.md)");
    await pressLink("/repo/docs/guide.md");
    const guideEntry = getBlock("file-agent", "file-agent:file:/repo/docs/guide.md")!;
    let panel!: ReturnType<typeof TestRenderer.create>;
    act(() => { panel = TestRenderer.create(React.createElement(React.Fragment, null, guideEntry.render())); });
    const siblingLink = panel.root.findAll((node) => node.props.accessibilityRole === "link" && node.props.accessibilityLabel === "/repo/docs/sibling.rs")[0]!;
    await act(async () => { siblingLink.props.onPress(); });
    expect(state.read).toHaveBeenLastCalledWith({ cwd: "/repo/docs", path: "/repo/docs/sibling.rs" });
    expect(readDetails("file-agent").openId).toBe("file-agent:file:/repo/docs/sibling.rs");
    expect(reveal).not.toHaveBeenCalled();
    act(() => panel.unmount());
  });

  it.each(["web", "ios"])("underlines the tool preview path on hover and opens it in details on press (%s)", async (os) => {
    platform.__rnMockOS = os;
    updateEnhancerPreferences({ blockDetails: true });
    const close = vi.fn();
    const path = "/home/alice/project/.worktrees/topic/src/view.tsx";
    const data = classifyTool({ name: "Edit", status: "completed", detail: {
      type: "edit", filePath: ".worktrees/topic/src/view.tsx", unifiedDiff: "@@ -1 +1 @@\n-old\n+new",
    } });
    const tree = React.createElement(PathContext.Provider, { value: { roots: [], mode: "relative", cwd: "/home/alice/project", home: "/home/alice", reveal } },
      React.createElement(BlockPlacementContext.Provider, { value: { agentId: "file-agent", at: 5, kind: "tool" } },
        React.createElement(PreviewActionsContext.Provider, { value: { close, fill: false, maximizable: false, maximized: false, maximize() {} } },
          React.createElement(ToolPreviewContent, { data,
            tokens, compact: os === "ios", resolvePath: (file: string) => `/home/alice/project/${file}` }))));
    act(() => { renderer = TestRenderer.create(tree); });
    const shownPath = "~/project/.worktrees/topic/src/view.tsx";
    const link = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityLabel === path);
    const label = () => link.find((node) => String(node.type) === "Text" && node.props.children === shownPath);
    const decoration = () => StyleSheet.flatten(label().props.style).textDecorationLine;
    expect(decoration()).toBeUndefined();
    expect(label().props.dataSet?.bcpathhover).toBeUndefined();
    act(() => link.props.onHoverIn());
    if (os === "web") {
      expect(label().props.dataSet?.bcpathhover).toBe("");
      expect(decoration()).toBeUndefined();
    } else {
      expect(decoration()).toBe("underline");
      expect(StyleSheet.flatten(label().props.style).textDecorationStyle).toBe("dashed");
    }
    act(() => link.props.onHoverOut());
    expect(decoration()).toBeUndefined();
    expect(label().props.dataSet?.bcpathhover).toBeUndefined();
    expect(state.read).not.toHaveBeenCalled();
    await pressLink(path);
    expect(state.read).toHaveBeenCalledWith({ cwd: "/home/alice/project", path });
    expect(readDetails("file-agent").openId).toBe(`file-agent:file:${path}`);
    expect(close).toHaveBeenCalledOnce();
    expect(reveal).not.toHaveBeenCalled();
  });

  it("keeps plain-text file preview styles stable when the details host re-renders", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    state.read.mockResolvedValueOnce({ path: "/tmp/sample.conf", text: "a=1\nb=2\nc=3", bytes: 11, error: null });
    render("[sample.conf](/tmp/sample.conf)");
    platform.__rnMockOS = "ios";
    await pressLink("/tmp/sample.conf");
    const entry = getBlock("file-agent", "file-agent:file:/tmp/sample.conf")!;
    let panel!: ReturnType<typeof TestRenderer.create>;
    const Host = ({ tick }: { tick: number }) => React.createElement(React.Fragment, { key: "host" }, tick >= 0 ? entry.render() : null);
    act(() => { panel = TestRenderer.create(React.createElement(Host, { tick: 0 })); });
    const textNode = () => panel.root.find((node) => String(node.type) === "Text" && node.props.onTextLayout);
    const firstStyle = textNode().props.style;
    act(() => { panel.update(React.createElement(Host, { tick: 1 })); });
    expect(textNode().props.style).toBe(firstStyle);
    act(() => panel.unmount());
  });

  it("copies the link label on touch for unsupported files and when block details are off", async () => {
    updateEnhancerPreferences({ blockDetails: true });
    render("[archive](/tmp/report.zip)");
    await pressLink("/tmp/report.zip");
    expect(state.copy).toHaveBeenCalledExactlyOnceWith("archive");
    expect(state.read).not.toHaveBeenCalled();
    act(() => renderer?.unmount());
    updateEnhancerPreferences({ blockDetails: false });
    render("[plan](/tmp/plan.md)");
    await pressLink("/tmp/plan.md");
    expect(state.copy).toHaveBeenNthCalledWith(2, "plan");
    expect(reveal).not.toHaveBeenCalled();
    expect(state.read).not.toHaveBeenCalled();
    expect(readDetails("file-agent").openId).toBeNull();
  });
});
