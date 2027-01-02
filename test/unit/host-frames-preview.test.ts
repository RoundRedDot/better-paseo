import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));

const uiState = vi.hoisted(() => ({
  fileUrlState: { status: "ready" as const, url: "blob:workspace-pdf" } as
    | { status: "loading" }
    | { status: "ready"; url: string }
    | { status: "error"; error: Error },
  copy: vi.fn(async () => {}),
}));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  const HtmlFrame = (props: Record<string, unknown>) => React.createElement("HostHtmlFrame", props);
  const DocumentFrame = (props: Record<string, unknown>) => React.createElement("HostDocumentFrame", props);
  const Markdown = ({ children }: { children?: React.ReactNode }) => React.createElement("HostMarkdown", null, children);
  return {
    Icon: "Icon",
    ScrollView: rn.ScrollView,
    TextInput: rn.TextInput,
    Markdown,
    HtmlFrame,
    DocumentFrame,
    copyText: uiState.copy,
    useToast: () => ({ show() {}, error() {}, success() {} }),
  };
});

vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined,
  useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null),
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
  useFileUrl: () => uiState.fileUrlState,
}));

import { MarkdownView } from "../../client/components/markdown/markdown-view";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { BlockPlacementContext } from "../../client/details/contracts";
import { detailsApi, readDetails } from "../../client/details/details-store";
import { HoverPreviewBody } from "../../client/ui/hover-preview";
import { getBlock, getBlockList } from "../../client/details/block-registry";
import { PdfFilePanel, registerPdfFilePanel } from "../../client/details/host-frames";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const platform = globalThis as { __rnMockOS?: string };
const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#eee", surface2: "#ddd", border: "#ccc",
  foreground: "#111", foregroundMuted: "#666", accent: "#00f", accentForeground: "#fff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20",
});

let renderer: ReturnType<typeof TestRenderer.create> | null = null;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  detailsApi.close("frame-agent");
  delete platform.__rnMockOS;
  uiState.fileUrlState = { status: "ready", url: "blob:workspace-pdf" };
  uiState.copy.mockClear();
  resetEnhancerPreferences();
});

describe("HtmlFrame code fences (html / svg)", () => {
  it.each(["web", "ios", "android"])("previews only complete standalone Codex apps on %s", (os) => {
    platform.__rnMockOS = os;
    const content = "<section>【A】</section>\n<script>void 0</script>";
    const payload = JSON.stringify({ app_block: { content } });
    const view = (text: string, codexDirectives = true) =>
      React.createElement(MarkdownView, { text, tokens, variant: "document", streaming: true, codexDirectives });
    act(() => { renderer = TestRenderer.create(view("Hello")); });
    const frames = () => renderer!.root.findAll(n => String(n.type) === "HostHtmlFrame");
    for (const marker of ["【genui|" + payload + "】", "\uE200genui\uE202" + payload + "\uE201"]) {
      act(() => renderer!.update(view(marker, false)));
      expect(frames()).toHaveLength(0);
      for (const sample of ["> " + marker, "~~~\n" + marker + "\n~~~", marker + " text", marker.slice(0, -1)]) {
        act(() => renderer!.update(view(sample)));
        expect(frames()).toHaveLength(0);
      }
      act(() => renderer!.update(view("Hello\n" + marker + "\nAfter")));
      expect(frames()).toHaveLength(1);
      const props = frames()[0]!.props;
      expect(props.html).toContain("script-src-attr 'none'");
      expect(props.html.endsWith(content)).toBe(true);
      expect(props.csp).toBeUndefined();
      expect(props.onMessage).toBeUndefined();
      act(() => props.onError({ type: "script", message: "fixture" }));
      expect(frames()).toHaveLength(0);
      expect(JSON.stringify(renderer!.toJSON())).toMatch(/Preview failed|预览失败/);
      const press = (testID: string) => act(() => renderer!.root.findByProps({ testID }).props.onPress());
      press("codex-app-retry");
      expect(frames()).toHaveLength(1);
      press("codex-app-source");
      expect(frames()).toHaveLength(0);
      expect(renderer!.root.findByProps({ testID: "codex-app-source" }).props.accessibilityState.selected).toBe(true);
      press("codex-app-preview");
      expect(frames()).toHaveLength(1);
    }
  });

  it.each(["html", "svg"])("only renders HTML edge to edge in the %s panel", (lang) => {
    platform.__rnMockOS = "web";
    updateEnhancerPreferences({ blockDetails: true });
    act(() => {
      renderer = TestRenderer.create(React.createElement(BlockPlacementContext.Provider, { value: { agentId: "frame-agent", at: 1, kind: "activity" } },
        React.createElement(MarkdownView, { text: "```" + lang + "\n<svg/>\n```", tokens, variant: "document" })));
    });
    const entry = getBlockList("frame-agent").find((block) => block.kind === "code" && block.mounted)!;
    act(() => { renderer!.update(React.createElement(React.Fragment, null, entry.render())); });
    expect(renderer!.root.findByType(HoverPreviewBody).props.fullBleed).toBe(lang === "html");
  });

  it("toggles ```html fences between source and live HtmlFrame preview", () => {
    platform.__rnMockOS = "web";
    const md = "```html\n<div id=\"app\">Hello</div>\n```";
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "frame-agent", at: 1, kind: "activity" } },
          React.createElement(MarkdownView, { text: md, tokens, variant: "document" })),
      );
    });
    expect(renderer!.root.findAll((n) => String(n.type) === "HostHtmlFrame")).toHaveLength(0);
    const previewBtn = renderer!.root.findAll((n) => String(n.type) === "Pressable" && n.props.accessibilityLabel === "View rendered")[0]!;
    act(() => previewBtn.props.onPress());
    const frames = renderer!.root.findAll((n) => String(n.type) === "HostHtmlFrame");
    expect(frames).toHaveLength(1);
    expect(frames[0]!.props.html).toContain("<div id=\"app\">Hello</div>");

    const sourceBtn = renderer!.root.findAll((n) => String(n.type) === "Pressable" && n.props.accessibilityLabel === "View source")[0]!;
    act(() => sourceBtn.props.onPress());
    expect(renderer!.root.findAll((n) => String(n.type) === "HostHtmlFrame")).toHaveLength(0);
  });

  it("wraps ```svg fences into a centered HTML document for HtmlFrame", () => {
    platform.__rnMockOS = "web";
    const md = "```svg\n<svg viewBox=\"0 0 10 10\"><circle cx=\"5\" cy=\"5\" r=\"4\"/></svg>\n```";
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "frame-agent", at: 1, kind: "activity" } },
          React.createElement(MarkdownView, { text: md, tokens, variant: "document" })),
      );
    });
    const previewBtn = renderer!.root.findAll((n) => String(n.type) === "Pressable" && n.props.accessibilityLabel === "View rendered")[0]!;
    act(() => previewBtn.props.onPress());
    const frames = renderer!.root.findAll((n) => String(n.type) === "HostHtmlFrame");
    expect(frames).toHaveLength(1);
    expect(String(frames[0]!.props.html)).toContain("<!doctype html>");
    expect(String(frames[0]!.props.html)).toContain("<circle cx=\"5\" cy=\"5\" r=\"4\"/>");
  });

  it("offers a details window for Mermaid diagrams when blockDetails is enabled", () => {
    platform.__rnMockOS = "ios";
    updateEnhancerPreferences({ blockDetails: true });
    const md = "```mermaid\nflowchart TD\n  A --> B\n```";
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(BlockPlacementContext.Provider, { value: { agentId: "frame-agent", at: 2, kind: "activity" } },
          React.createElement(MarkdownView, { text: md, tokens, variant: "document" })),
      );
    });
    const expand = renderer!.root.findAll((n) => String(n.type) === "Pressable" && n.props.accessibilityLabel === "Open preview in a window")[0]!;
    act(() => expand.props.onPress());
    const openId = readDetails("frame-agent").openId;
    expect(openId).toMatch(/^frame-agent:2:mermaid:/);
    const entry = getBlock("frame-agent", openId!)!;
    expect(entry.title).toBe("Mermaid");
    act(() => { renderer!.update(React.createElement(React.Fragment, null, entry.render())); });
    const start = renderer!.root.findByProps({ testID: "hover-preview-start" });
    const end = renderer!.root.findByProps({ testID: "hover-preview-end" });
    expect(start.findAll((n) => String(n.type) === "Pressable").map((n) => n.props.accessibilityLabel)).toEqual([]);
    expect(end.findAll((n) => String(n.type) === "Pressable").map((n) => n.props.accessibilityLabel))
      .toEqual(["View source", "Copy code"]);
  });

});

describe("DocumentFrame PDF file panel registration", () => {
  it("registers the pdf-preview file panel when addFilePanel and DocumentFrame are available", () => {
    const cleanup = vi.fn();
    const addFilePanel = vi.fn(() => cleanup);
    const unregister = registerPdfFilePanel({ addFilePanel });
    expect(addFilePanel).toHaveBeenCalledWith(expect.objectContaining({
      id: "pdf-preview",
      title: "PDF",
      files: { extensions: ["pdf"] },
      Component: PdfFilePanel,
    }));
    unregister?.();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("renders DocumentFrame inside PdfFilePanel once useFileUrl resolves", () => {
    act(() => {
      renderer = TestRenderer.create(React.createElement(PdfFilePanel, { file: { path: "docs/spec.pdf" } } as React.ComponentProps<typeof PdfFilePanel>));
    });
    const frames = renderer!.root.findAll((n) => String(n.type) === "HostDocumentFrame");
    expect(frames).toHaveLength(1);
    expect(frames[0]!.props.url).toBe("blob:workspace-pdf");
  });
});
