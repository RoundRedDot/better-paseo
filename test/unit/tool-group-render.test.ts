import { describe, expect, it, vi } from "vitest";

// Tool rows sit one step behind the prose at rest and come back to full
// contrast on hover, press or when opened (https://github.com/RoundRedDot/better-paseo/blob/f2ab453297c4ccb88a08e2129af0cb3528c4e628/docs/prototypes/quiet-tool-rows.md).

vi.mock("react-native", async () => import("./helpers/rn-mock"));
const paging = vi.hoisted(() => ({ maximized: false, bind: vi.fn(), release: vi.fn() }));
vi.mock("../../client/web", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../client/web")>(),
  bindPreviewPaging: paging.bind,
}));
vi.mock("../../client/ui/hover-preview", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../client/ui/hover-preview")>(),
  usePreviewPanel: () => ({ maximized: paging.maximized, close() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null), usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput, copyText: async () => {}, useToast: () => ({ show() {}, error() {} }) };
});

const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { DisclosureHeader } = await import("../../client/ui/disclosure-header");
const React = await import("react");
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { StyleSheet } = await import("./helpers/rn-mock");
const { ToolCallout, ToolPreviewContent, previewCopyActions } = await import("../../client/components/tool-callouts");
const { ToolbarButton, ToolbarMetricsContext, TOOLBAR_TOOLTIP_MS } = await import("../../client/ui/toolbar-button");
const { HoverPreviewHeader, HoverPreviewBody } = await import("../../client/ui/hover-preview");
const { updateEnhancerPreferences } = await import("../../client/preferences");
const { classifyTool } = await import("../../client/tools/classify");
const { SelectionTranslationContext, selectionScopeForElement } = await import("../../client/translation/selection");
const { PreviewLines } = await import("../../client/ui/preview-lines");
const { UserMessage } = await import("../../client/components/user-message");
const { DetailsShellContext } = await import("../../client/details/contracts");
const { StickyStepContext } = await import("../../client/details/sticky-step");
const { FadeIn } = await import("../../client/ui/fade-in");
const { CommandBand } = await import("../../client/ui/command-band");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;


const tokens = buildThemeTokens({
  surface0: "#fff", surface1: "#f6f6f7", surface2: "#ededef", border: "#e2e2e6",
  foreground: "#18181b", foregroundMuted: "#62626b", accent: "#2563eb", accentForeground: "#fff",
  statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d92d20",
});
const calls = ["first", "second"].map((callId, index) => classifyTool({
  callId, name: "Edit", status: index ? "failed" : "completed", error: index ? "Permission denied" : null,
  detail: { type: "edit", filePath: "src/a.ts", unifiedDiff: "@@ -1 +1 @@\n-old\n+" + callId },
}));

describe("grouped tool card presentation", () => {
  it.each(["side", "drawer"] as const)("aligns expanded work output for %s", (form) => {
    const shell = { form } as React.ComponentProps<typeof DetailsShellContext.Provider>["value"];
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(DetailsShellContext.Provider, { value: shell },
      React.createElement(StickyStepContext.Provider, { value: {} }, React.createElement(ToolCallout, {
        data: calls[0]!, tokens, expanded: true, onExpandedChange: () => {}, leading: { width: 32, content: null },
      })))); });
    const body = renderer.root.findByType(FadeIn);
    const outer = StyleSheet.flatten(body.props.style);
    const inner = body.findByType("View" as never);
    expect(outer.marginLeft ?? 0).toBe(form === "side" ? 0 : 32);
    expect(StyleSheet.flatten(inner.props.style).paddingHorizontal).toBe(form === "side" ? 0 : 12);
    act(() => renderer.unmount());
  });
  it("insets an expanded question in the side work panel", () => {
    const data = classifyTool({ name: "request_user_input", status: "completed", detail: { type: "unknown" },
      questionData: { questions: [{ question: "Choose?", options: [{ label: "Yes" }] }] } });
    const shell = { form: "side" } as React.ComponentProps<typeof DetailsShellContext.Provider>["value"];
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(DetailsShellContext.Provider, { value: shell },
      React.createElement(StickyStepContext.Provider, { value: {} }, React.createElement(ToolCallout, { data, tokens, expanded: true })))); });
    const inner = renderer.root.findByType(FadeIn).findByType("View" as never);
    expect(inner.findByProps({ testID: "user-question" })).toBeTruthy();
    expect(StyleSheet.flatten(inner.props.style).paddingHorizontal).toBe(12);
    act(() => renderer.unmount());
  });
  it("starts an expanded shell command at the top with a smaller right inset inside the quote", () => {
    const data = classifyTool({
      name: "Bash", status: "completed",
      detail: { type: "shell", command: "echo hello", output: "hello" },
    });
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data, tokens, expanded: true })); });
    const inner = renderer.root.findByType(FadeIn).findAllByType("View" as never)[0]!;
    const style = StyleSheet.flatten(inner.props.style);
    const band = StyleSheet.flatten(inner.findByType(CommandBand).findByType("View" as never).props.style);
    act(() => renderer.unmount());
    expect(style.paddingTop ?? style.paddingVertical).toBe(0);
    expect(style.paddingBottom ?? style.paddingVertical).toBe(8);
    expect(band.paddingLeft ?? band.paddingHorizontal).toBe(8);
    expect(band.paddingRight ?? band.paddingHorizontal).toBe(4);
  });
  it("binds other selectable preview text to the conversation", () => {
    vi.stubGlobal("__rnMockOS", "web");
    const scope = { agentId: "agent-1", kind: "tool_output" as const, streaming: false };
    const elements: object[] = [];
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      act(() => { renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, { value: scope },
        React.createElement(HoverPreviewBody, null, React.createElement("Text", { selectable: true }, "Tool error"))),
      { createNodeMock: (element) => {
        if (!(element.props as { dataSet?: { bctlagent?: string } }).dataSet?.bctlagent) return null;
        const node = {}; elements.push(node); return node;
      } }); });
      expect(elements.some((element) => selectionScopeForElement(element) === scope)).toBe(true);
      act(() => renderer.unmount());
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([
    ["shell output", { type: "shell", command: "echo hello", output: "hello", exitCode: 0 }, "Bash"],
    ["file", { type: "read", filePath: "readme.txt", content: "hello" }, "Read"],
    ["diff", { type: "edit", filePath: "a.ts", unifiedDiff: "@@ -1 +1 @@\n-old\n+new" }, "Edit"],
  ])("binds a %s preview to its tool scope", (_label, detail, name) => {
    vi.stubGlobal("__rnMockOS", "web");
    const scope = { agentId: "agent-1", kind: "tool_output" as const, streaming: false };
    const elements: object[] = [];
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      act(() => { renderer = TestRenderer.create(React.createElement(SelectionTranslationContext.Provider, { value: scope },
        React.createElement(ToolPreviewContent, { data: classifyTool({ name, status: "completed", detail }), tokens, compact: false, resolvePath: (path) => path })),
      { createNodeMock: (element) => {
        if (!(element.props as { dataSet?: { bctlagent?: string } }).dataSet?.bctlagent) return null;
        const node = {}; elements.push(node); return node;
      } }); });
      expect(renderer.root.findAllByType(PreviewLines).length).toBeGreaterThan(0);
      expect(elements.some((element) => selectionScopeForElement(element) === scope)).toBe(true);
      act(() => renderer.unmount());
    } finally { vi.unstubAllGlobals(); }
  });
  it.each(["lines", "user"] as const)("binds %s text to its conversation for selection translation", (kind) => {
    vi.stubGlobal("__rnMockOS", "web");
    const scope = { agentId: "agent-1", kind: kind === "user" ? "user_message" as const : "tool_output" as const, streaming: false };
    const elements: object[] = [];
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      act(() => { renderer = TestRenderer.create(
        React.createElement(SelectionTranslationContext.Provider, { value: scope }, kind === "lines"
          ? React.createElement(PreviewLines, { text: "Selected output", lines: ["Selected output"], style: {}, tokens })
          : React.createElement(UserMessage, { text: "Selected prompt", tokens })),
        { createNodeMock: (element) => {
          if (!(element.props as { dataSet?: { bctlagent?: string } }).dataSet?.bctlagent) return null;
          const node = {}; elements.push(node); return node;
        } },
      ); });
      expect(elements.some((element) => selectionScopeForElement(element) === scope)).toBe(true);
      act(() => renderer.unmount());
      expect(elements.every((element) => !selectionScopeForElement(element))).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([false, true])("binds the %s expanded tool surface to its own translation scope", (expanded) => {
    vi.stubGlobal("__rnMockOS", "web");
    const scope = { agentId: "tool-agent", kind: "tool_output" as const, streaming: false };
    const elements: object[] = [];
    let renderer!: ReturnType<typeof TestRenderer.create>;
    try {
      act(() => { renderer = TestRenderer.create(
        React.createElement(SelectionTranslationContext.Provider, { value: scope },
          React.createElement(ToolCallout, { data: calls[1]!, tokens, expanded, onExpandedChange: () => {} })),
        { createNodeMock: (element) => {
          const props = element.props as { dataSet?: { bctlkind?: string } };
          if (props.dataSet?.bctlkind !== "tool_output") return null;
          const node = {};
          elements.push(node);
          return node;
        } },
      ); });
      expect(elements).toHaveLength(1);
      expect(selectionScopeForElement(elements[0]!)).toBe(scope);
      act(() => renderer.unmount());
      expect(selectionScopeForElement(elements[0]!)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("enables arrow paging only when maximized, keeps pages in range, and releases the binding", () => {
    paging.maximized = false;
    paging.bind.mockReset().mockReturnValue(paging.release);
    paging.release.mockClear();
    let renderer!: ReturnType<typeof TestRenderer.create>;
    let preview!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, {
      data: calls[0]!, groupCalls: calls, tokens,
    })); });
    const content = renderer.root.findByType(DisclosureHeader).props.previewContent as () => React.ReactElement;
    act(() => { preview = TestRenderer.create(content()); });
    expect(paging.bind).not.toHaveBeenCalled();
    paging.maximized = true;
    act(() => preview.update(content()));
    const step = (direction: -1 | 1) => {
      act(() => paging.bind.mock.calls.at(-1)![1](direction));
    };
    step(-1);
    expect(shown(preview.root)).toEqual(["first"]);
    step(1);
    expect(texts(preview.root)).toContain("2 / 2");
    expect(shown(preview.root)).toEqual(["second"]);
    step(1);
    expect(shown(preview.root)).toEqual(["second"]);
    step(-1);
    expect(shown(preview.root)).toEqual(["first"]);
    const releases = paging.release.mock.calls.length;
    act(() => { preview.unmount(); renderer.unmount(); });
    expect(paging.release).toHaveBeenCalledTimes(releases + 1);
    paging.maximized = false;
  });

  it("shows a circular count, exposes it to accessibility, and pages through the calls", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, {
      data: calls[0]!, groupCalls: calls, tokens,
    })); });
    const header = renderer.root.findByType(DisclosureHeader);
    expect(header.props.count).toBe(2);
    const badge = renderer.root.findAll((node) => (node.type as unknown) === "Text" && node.props.children === 2)[0]!;
    let parent = badge.parent;
    while (parent && StyleSheet.flatten(parent.props.style).width !== 22) parent = parent.parent;
    expect(parent).not.toBeNull();
    const circle = StyleSheet.flatten(parent!.props.style);
    expect(circle.width).toBe(circle.height);
    expect(circle.borderRadius).toBe(circle.width as number / 2);
    const button = renderer.root.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel?.includes("2 operations"))[0]!;
    expect(button).toBeDefined();
    expect(renderer.root.findAllByType(ToolCallout)).toHaveLength(1);
    act(() => button.props.onPress());
    // One call at a time, stepped left and right, not stacked.
    expect(renderer.root.findAllByType(ToolCallout)).toHaveLength(1);
    expect(texts(renderer.root)).toContain("1 / 2");
    expect(shown(renderer.root)).toEqual(["first"]);
    const prev = pagerButton(renderer.root, "Previous operation");
    const next = pagerButton(renderer.root, "Next operation");
    expect(prev.props.disabled).toBe(true);
    expect(next.props.disabled).toBe(false);
    act(() => next.props.onPress());
    expect(texts(renderer.root)).toContain("2 / 2");
    expect(shown(renderer.root)).toEqual(["second"]);
    expect(texts(renderer.root)).toContain("Permission denied");
    expect(pagerButton(renderer.root, "Next operation").props.disabled).toBe(true);
    act(() => pagerButton(renderer.root, "Previous operation").props.onPress());
    expect(shown(renderer.root)).toEqual(["first"]);
    act(() => renderer.unmount());
  });

  it("puts the pager in the preview panel's toolbar", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, {
      data: calls[0]!, groupCalls: calls, tokens,
    })); });
    const previewContent = renderer.root.findByType(DisclosureHeader).props.previewContent as () => React.ReactElement;
    let preview!: ReturnType<typeof TestRenderer.create>;
    act(() => { preview = TestRenderer.create(previewContent()); });
    const toolbar = preview.root.findByProps({ testID: "hover-preview-header" });
    const center = preview.root.findByProps({ testID: "hover-preview-center" });
    const start = preview.root.findByProps({ testID: "hover-preview-start" });
    expect(pagerButton(start, "Previous operation").props.disabled).toBe(true);
    expect(texts(center)).toEqual(["Edit"]);
    expect(center.findByProps({ testID: "hover-preview-icon" })).toBeDefined();
    // The copies of the call on view, once each: no `⋯`, no per-call numbering.
    const copies = () => toolbar.findAll((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel?.startsWith("Copy"))
      .map((node) => node.props.accessibilityLabel);
    expect(copies()).toEqual(["Copy path", "Copy patch", "Copy new content"]);
    expect(toolbar.findAll((node) => node.props.accessibilityLabel === "More actions")).toHaveLength(0);
    expect(texts(toolbar)).toContain("1 / 2");
    expect(shown(preview.root)).toEqual(["first"]);
    act(() => pagerButton(toolbar, "Next operation").props.onPress());
    expect(texts(toolbar)).toContain("2 / 2");
    expect(shown(preview.root)).toEqual(["second"]);
    expect(copies()).toEqual(["Copy path", "Copy patch", "Copy new content"]);
    act(() => { preview.unmount(); renderer.unmount(); });
  });

  it.each([[24, 14], [28, 16], [36, 18]])("scales the icon feedback inside the unchanged %i target", (target, icon) => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    const onPress = vi.fn();
    act(() => { renderer = TestRenderer.create(React.createElement(ToolbarMetricsContext.Provider, { value: { button: target, icon } },
      React.createElement(ToolbarButton, { icon: "Copy", label: "Copy", onPress, tokens }))); });
    const button = renderer.root.find((node) => (node.type as unknown) === "Pressable");
    const fill = () => renderer.root.findByProps({ testID: "toolbar-icon-fill" });
    const diameter = Math.round(icon * 1.7);
    expect(StyleSheet.flatten(button.props.style)).toMatchObject({ width: target, height: target });
    const iconFill = fill();
    expect(iconFill.props.pointerEvents).toBe("none");
    expect(StyleSheet.flatten(iconFill.props.style).backgroundColor).toBe("transparent");
    act(() => button.props.onHoverIn());
    expect(fill()).toBe(iconFill);
    expect(StyleSheet.flatten(fill().props.style)).toMatchObject({ width: diameter, height: diameter, borderRadius: diameter / 2, backgroundColor: tokens.v2.surface2 });
    expect(fill().findByProps({ name: "Copy" })).toBeDefined();
    act(() => button.props.onPress());
    expect(onPress).toHaveBeenCalledOnce();
    act(() => button.props.onHoverOut());
    expect(fill()).toBe(iconFill);
    expect(StyleSheet.flatten(iconFill.props.style).backgroundColor).toBe("transparent");
    act(() => renderer.unmount());
  });

  it("names a toolbar button once a pointer rests on it", () => {
    vi.useFakeTimers();
    try {
      let renderer!: ReturnType<typeof TestRenderer.create>;
      act(() => { renderer = TestRenderer.create(React.createElement(ToolbarButton, {
        icon: "Link", label: "Copy path", onPress() {}, tokens,
      })); });
      const button = renderer.root.find((node) => (node.type as unknown) === "Pressable");
      expect(texts(renderer.root)).not.toContain("Copy path");
      const buttonStyle = StyleSheet.flatten(typeof button.props.style === "function" ? button.props.style({ pressed: false }) : button.props.style);
      expect(buttonStyle).toMatchObject({ width: 24, height: 24, borderRadius: 12 });
      act(() => button.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(texts(renderer.root)).toContain("Copy path");
      // Web Views are each a stacking context: the name rises with its button,
      // and sits on an opaque surface so the code under it does not show through.
      const anchor = renderer.root.findAll((node) => (node.type as unknown) === "View")[0]!;
      expect(StyleSheet.flatten(anchor.props.style).zIndex).toBe(1);
      const bubble = renderer.root.findAll((node) => (node.type as unknown) === "View" && StyleSheet.flatten(node.props.style).borderRadius !== undefined
        && StyleSheet.flatten(node.props.style).backgroundColor !== undefined).pop()!;
      expect(StyleSheet.flatten(bubble.props.style).backgroundColor).toBe(tokens.surface0);
      act(() => button.props.onHoverOut());
      expect(texts(renderer.root)).not.toContain("Copy path");
      act(() => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["Read", "Edit", "Write"])("names the %s preview icon only while hovered", (name) => {
    vi.useFakeTimers();
    try {
      const call = classifyTool({ name, status: "completed", detail: { type: name.toLowerCase(), filePath: "/a.ts" } });
      let renderer!: ReturnType<typeof TestRenderer.create>;
      let preview!: ReturnType<typeof TestRenderer.create>;
      act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: call, tokens })); });
      const content = renderer.root.findByType(DisclosureHeader).props.previewContent as () => React.ReactElement;
      act(() => { preview = TestRenderer.create(content()); });
      const icon = preview.root.findByProps({ testID: "hover-preview-icon" });
      const trigger = icon.find((node) => (node.type as unknown) === "Pressable");
      expect(trigger.props.accessibilityLabel).toBe(name);
      expect(trigger.props.accessibilityRole).toBe("image");
      expect(trigger.props.onPress).toBeUndefined();
      expect(texts(icon)).not.toContain(name);
      act(() => trigger.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS - 1); });
      expect(texts(icon)).not.toContain(name);
      act(() => { vi.advanceTimersByTime(1); });
      expect(texts(icon)).toContain(name);
      const slot = icon.find((node) => (node.type as unknown) === "View" && node.props.pointerEvents === "none");
      expect(StyleSheet.flatten(slot.props.style).alignItems).toBe("center");
      act(() => trigger.props.onHoverOut());
      expect(texts(icon)).not.toContain(name);
      // A pointer that leaves before the delay must not show a stale name.
      act(() => trigger.props.onHoverIn());
      act(() => trigger.props.onHoverOut());
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(texts(icon)).not.toContain(name);
      act(() => { preview.unmount(); renderer.unmount(); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("updates the preview icon's hovered type when paging through different operations", () => {
    vi.useFakeTimers();
    try {
      const operations = ["Read", "Write"].map((name) => classifyTool({
        name, status: "completed", detail: { type: name.toLowerCase(), filePath: "/a.ts" },
      }));
      let renderer!: ReturnType<typeof TestRenderer.create>;
      let preview!: ReturnType<typeof TestRenderer.create>;
      act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, {
        data: operations[0]!, groupCalls: operations, tokens,
      })); });
      const content = renderer.root.findByType(DisclosureHeader).props.previewContent as () => React.ReactElement;
      act(() => { preview = TestRenderer.create(content()); });
      const icon = preview.root.findByProps({ testID: "hover-preview-icon" });
      act(() => icon.find((node) => (node.type as unknown) === "Pressable").props.onHoverIn());
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(texts(icon)).toContain("Read");
      act(() => pagerButton(preview.root, "Next operation").props.onPress());
      expect(texts(icon)).toContain("Write");
      expect(texts(icon)).not.toContain("Read");
      expect(icon.find((node) => (node.type as unknown) === "Pressable").props.accessibilityLabel).toBe("Write");
      act(() => { preview.unmount(); renderer.unmount(); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a button's name in the settings page's language, keeping the English label for assistive tech", () => {
    vi.useFakeTimers();
    updateEnhancerPreferences({ language: "zh" });
    try {
      let renderer!: ReturnType<typeof TestRenderer.create>;
      act(() => { renderer = TestRenderer.create(React.createElement(ToolbarButton, {
        icon: "Link", label: "Copy path", onPress() {}, tokens,
      })); });
      const button = renderer.root.find((node) => (node.type as unknown) === "Pressable");
      act(() => button.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      expect(texts(renderer.root)).toContain("复制路径");
      expect(button.props.accessibilityLabel).toBe("Copy path");
      act(() => renderer.unmount());
    } finally {
      updateEnhancerPreferences({ language: "system" });
      vi.useRealTimers();
    }
  });

  it("opens the names of the toolbar's right-hand buttons leftwards, inside the panel", () => {
    vi.useFakeTimers();
    try {
      let renderer!: ReturnType<typeof TestRenderer.create>;
      act(() => { renderer = TestRenderer.create(React.createElement(HoverPreviewHeader, { tokens },
        React.createElement(ToolbarButton, { icon: "Copy", label: "Copy new content", onPress() {}, tokens }))); });
      const button = renderer.root.find((node) => (node.type as unknown) === "Pressable");
      act(() => button.props.onHoverIn());
      act(() => { vi.advanceTimersByTime(TOOLBAR_TOOLTIP_MS); });
      const slot = renderer.root.find((node) => (node.type as unknown) === "View" && node.props.pointerEvents === "none" && node.props.testID !== "toolbar-icon-fill");
      const style = StyleSheet.flatten(slot.props.style);
      expect(style.right).toBe(0);
      expect(style.left).toBeUndefined();
      act(() => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a copy that repeats an earlier one", () => {
    expect(previewCopyActions({
      primary: { id: "path", label: "Copy path", text: "/a" },
      menu: [{ id: "content", label: "Copy file content", text: "/a" }, { id: "patch", label: "Copy patch", text: "p" }],
    }).map((action) => action.id)).toEqual(["path", "patch"]);
  });
});

type Node = ReturnType<typeof TestRenderer.create>["root"];

function texts(root: Node): string[] {
  return root.findAll((node) => (node.type as unknown) === "Text")
    .flatMap((node) => [node.props.children].flat(Infinity))
    .filter((child): child is string => typeof child === "string");
}

/** Which calls have a body on screen (the header row's own `data` aside). */
function shown(root: Node): string[] {
  return root.findAll((node) => typeof node.type === "function" && node.type.name === "ToolBody")
    .map((node) => node.props.data.callId);
}

function pagerButton(root: Node, label: string) {
  return root.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label);
}

describe("Codex app presentation", () => {
  const data = classifyTool({
    callId: "app-diff", name: "codex_apps.github_get_pr_diff", status: "completed", error: null,
    detail: { type: "unknown", input: { repo_full_name: "acme/mobile-accessibility-components", pr_number: 1703 },
      durationMs: 2300, output: { content: [{ type: "text", text: "Changed files" }] } },
  });

  it("keeps the number before the duration and hides the service in narrow columns", async () => {
    const { settleHostLayout, estimateTextWidth } = await import("./helpers/yoga-host-layout");
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data, tokens, compact: false })); });
    const header = () => renderer.root.findByType(DisclosureHeader);
    const row = () => header().findAllByType("Pressable" as never).find(node => node.props.accessibilityLabel?.includes("#1703"))!;
    expect(header().props.verb).toBe("View diff");
    expect(row().props.accessibilityLabel).toContain("GitHub");
    for (const width of [580, 320, 390, 580]) {
      const frames = await settleHostLayout(row, { width, textScale: 1.2 });
      const text = (value: string) => row().findAllByType("Text" as never).find(node => node.children.join("") === value);
      expect(Boolean(text("GitHub"))).toBe(width > 450);
      const number = frames.get(text("#1703")!)!;
      const duration = frames.get(text("2.3s")!)!;
      expect(number.width).toBeGreaterThanOrEqual(estimateTextWidth("#1703", tokens.typography.block.target.size));
      expect(number.left + number.width).toBeLessThanOrEqual(duration.left + 0.5);
      expect(duration.left + duration.width).toBeLessThanOrEqual(width + 0.5);
    }
    act(() => renderer.unmount());
  });

  it("shows the failure once above the original name on a compact row", () => {
    const failed = { ...data, status: "failed" as const, error: "Missing pull request" };
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data: failed, tokens, compact: true, expanded: true })); });
    const labels = renderer.root.findAllByType("Text" as never).map(node => node.children.join(""));
    expect(labels).not.toContain("GitHub");
    expect(labels.filter(label => label === "Missing pull request")).toHaveLength(1);
    expect(labels.indexOf("codex_apps / github_get_pr_diff")).toBeGreaterThan(labels.indexOf("Missing pull request"));
    act(() => renderer.unmount());
  });

  it("puts the original MCP name after the result", () => {
    let renderer!: ReturnType<typeof TestRenderer.create>;
    act(() => { renderer = TestRenderer.create(React.createElement(ToolCallout, { data, tokens, expanded: true })); });
    const labels = renderer.root.findAllByType("Text" as never).map(node => node.children.join(""));
    expect(labels.indexOf("Parameters")).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf("Result")).toBeGreaterThan(labels.indexOf("Parameters"));
    expect(labels.indexOf("codex_apps / github_get_pr_diff")).toBeGreaterThan(labels.indexOf("Result"));
    act(() => renderer.unmount());
  });
});
