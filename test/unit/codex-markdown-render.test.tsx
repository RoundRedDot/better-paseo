import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => import("./helpers/rn-mock"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: (props: object) => React.createElement("Icon", props),
  copyText: vi.fn(async () => {}),
  useToast: () => ({ show() {}, error() {} }),
}));
vi.mock("@getpaseo/plugin/client", () => ({ useWorkspaceLayout: () => ({ open: vi.fn() }), useSettings: () => ({ data: undefined }), useRpc: () => async () => null, usePaseo: () => null }));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { MarkdownView } = await import("../../client/components/markdown/markdown-view");
const { lexBlock } = await import("../../client/components/markdown/lex");
const { blockSelectionText } = await import("../../client/components/markdown/render/block-selection");
const { rangeText } = await import("../../client/components/markdown/render/table-range");
const { firstLineCenter, firstLineSource } = await import("../../client/components/markdown/render/first-line");
const { variantMetrics } = await import("../../client/components/markdown/render/styles");
const { BROWSER_ROW_PADDING } = await import("../../client/components/markdown/render/codex-metrics");
const { StyleSheet } = await import("./helpers/rn-mock");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { (globalThis as { __rnMockOS?: string }).__rnMockOS = undefined; });
const colors = { surface0: "#ffffff", surface1: "#f6f6f7", surface2: "#ececee", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#888891", accent: "#3b6fe0", accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d23c3c" };
const source = [
  '::browser-complete{title="Checked translation"}',
  'See :codex-file-citation{path="/repo/report.pdf" purpose="source" page_number="4"} now.',
  ':codex-file-citation{path="/repo/result.pdf" purpose="output"}',
  '::code-comment{title="[P1] Fix cache" body="Stale value" file="/repo/file.ts" start=10 end=12 priority=1}',
  '::artifact-template{skill_name="artifact-template-report" display_name="Report" artifact_kind="document"}',
  '<oai-mem-citation>\n<citation_entries>\nMEMORY.md:10-12|note=[Previous decision]\n</citation_entries>\n<rollout_ids>\nid\n</rollout_ids>\n</oai-mem-citation>',
].join("\n\n");

describe("Codex messages", () => {
  it.each(["web", "ios", "android"])("shows only the Git operation and directory on %s", platform => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const text = '::git-stage{cwd="/repo/acme-web/"}\n::git-commit{cwd="C:\\repo\\acme-app"}';
    const tokens = buildThemeTokens(colors);
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(<MarkdownView codexDirectives text={text} tokens={tokens} variant="document" />); });
    try {
      const rendered = JSON.stringify(tree.toJSON());
      for (const label of ["codex-git-stage", "codex-git-commit", "acme-web", "acme-app"]) expect(rendered).toContain(label);
      expect(rendered).not.toMatch(/repo|::git-|cwd=/);
    } finally { act(() => tree.unmount()); }
  });
  it("keeps quoted directives literal and preserves ordinary surrounding text", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tokens = buildThemeTokens(colors);
    const quote = '> ::browser-complete{title="Example"}\n>\n> :codex-file-citation{path="/repo/a.pdf" purpose="source"}';
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(<MarkdownView codexDirectives text={quote} tokens={tokens} variant="document" />); });
    try {
      const rendered = JSON.stringify(tree.toJSON());
      expect(rendered).toContain("::browser-complete");
      expect(rendered).toContain(":codex-file-citation");
      const copied = blockSelectionText(lexBlock(quote));
      expect(copied).toContain("::browser-complete");
      expect(copied).toContain(":codex-file-citation");
      expect(tree.root.findAll((node) => node.props.testID === "codex-browser")).toHaveLength(0);
    } finally { act(() => tree.unmount()); }
  });
  it("shows the pie total and updates the share when selecting a long legend entry", () => {
    const content = { chartType: "pie", meta: { title: "Channels" }, nameKey: "channel", valueKey: "count",
      series: [{ dataKey: "count" }], data: [{ channel: "A", count: 10 }, { channel: "Long channel name", count: 30 }] };
    const text = "【genui|" + JSON.stringify({ charts_widget_v2: { content } }) + "】";
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(<MarkdownView codexDirectives text={text} tokens={buildThemeTokens(colors)} variant="document" />); });
    try {
      expect(JSON.stringify(tree.toJSON())).toContain("25.0%");
      expect(tree.root.findAll(n => n.props.children === "40").length).toBeGreaterThan(0);
      act(() => tree.root.findByProps({ testID: "codex-chart-slice-1" }).props.onPress());
      expect(JSON.stringify(tree.toJSON())).toContain("75.0%");
    } finally { act(() => tree.unmount()); }
  });

  it.each(["web", "ios", "android"])("streams a multi-series chart with selectable rows on %s", platform => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const tokens = buildThemeTokens(colors);
    const content = { chartType: "line", meta: { title: "Traffic", footer: "Sample" }, xKey: "day",
      series: [{ dataKey: "visits", valueFormat: "compact", valuePrefix: "$" }, { dataKey: "change", valueSuffix: "%" }],
      data: [{ day: "Mon", visits: 1250, change: 42 }, { day: "Tue", visits: 90, change: -12 }] };
    const text = "Before\n\n\uE200genui\uE202" + JSON.stringify({ charts_widget_v2: { content } }) + "\uE201";
    const view = (value: string) => <MarkdownView codexDirectives text={value} tokens={tokens} variant="document" streaming />;
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(view(text.slice(0, -1))); });
    try {
      act(() => tree.update(view(text)));
      const plot = () => tree.root.findByProps({ testID: "codex-chart-plot" });
      act(() => plot().parent!.props.onLayout({ nativeEvent: { layout: { width: 240 } } }));
      const rendered = () => JSON.stringify(tree.toJSON());
      expect(rendered()).not.toContain("charts_widget_v2");
      for (const label of ["Before", "Traffic", "Sample", "$90", "-12%", "<svg"]) expect(rendered()).toContain(label);
      const nativeEvent = platform === "web" ? { offsetX: 8, offsetY: 60 } : { locationX: 8, locationY: 60 };
      act(() => plot().props.onPress({ nativeEvent }));
      expect(rendered()).toContain("$1.3K");
      expect(rendered()).toContain("42%");
      expect(rendered()).not.toContain("-12%");
      act(() => tree.root.findByProps({ testID: "codex-chart-data" }).props.onPress());
      const selected = () => tree.root.findByProps({ testID: "codex-chart-selected-row" }).findAll(n => n.props.children === "Tue");
      expect(selected()).toHaveLength(0);
      act(() => plot().props.onPress({ nativeEvent: { offsetX: 232, offsetY: 60, locationX: 232, locationY: 60 } }));
      expect(selected().length).toBeGreaterThan(0);
      expect(rendered()).toContain("$1250");
      expect(rendered()).toContain("42%");
      expect(rendered()).toContain("-12%");
    } finally { act(() => tree.unmount()); }
  });

  it.each(["web", "ios", "android"])("reveals the automation ID on demand and labels the list on %s", (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const tokens = buildThemeTokens(colors);
    const text = 'Before\n\n\uE200genui\uE202{"automation":{"id":"Automation_test"}}\uE201\n\n\uE200genui\uE202{"list_automations":{}}\uE201\n\nAfter';
    const view = (value: string) => <MarkdownView codexDirectives text={value} tokens={tokens} variant="document" streaming />;
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(view(text.slice(0, text.indexOf("\uE201")))); });
    try {
      act(() => tree.update(view(text)));
      const rendered = () => JSON.stringify(tree.toJSON());
      for (const label of ["Before", "ChatGPT", "After"]) expect(rendered()).toContain(label);
      expect(rendered()).not.toMatch(/genui|list_automations|Automation_test/);
      const toggle = () => act(() => tree.root.findByProps({ testID: "codex-automation" }).props.onPress());
      toggle();
      expect(rendered()).toContain("Automation_test");
      toggle();
      expect(rendered()).not.toContain("Automation_test");
    } finally { act(() => tree.unmount()); }
  });

  it.each(["web", "ios", "android"])("renders a streamed wide visualization as one file card on %s", (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const tokens = buildThemeTokens(colors);
    const text = 'Before\n\n\uE200visualize\uE202{"path":"/repo/flow.html","mode":"wide"}\uE201\n\nAfter';
    const view = (value: string) => <MarkdownView codexDirectives text={value} tokens={tokens} variant="document" streaming />;
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(view(text.slice(0, text.indexOf("\uE201")))); });
    try {
      act(() => tree.update(view(text)));
      expect(tree.root.findAllByProps({ testID: "codex-file-name" }).filter(node => typeof node.type === "string")).toHaveLength(1);
      const rendered = JSON.stringify(tree.toJSON());
      for (const label of ["Before", "flow.html", "HTML", "After"]) expect(rendered).toContain(label);
      expect(rendered).not.toContain("visualize");
    } finally { act(() => tree.unmount()); }
  });

  it("matches a fresh render across a streamed directive", () => {
    const tokens = buildThemeTokens(colors);
    const text = 'Before\n\n::browser-complete{title="Finished"}\n\nAfter';
    let current!: ReturnType<typeof TestRenderer.create>;
    act(() => { current = TestRenderer.create(<MarkdownView codexDirectives text="" tokens={tokens} variant="document" streaming />); });
    try {
      for (let end = 1; end <= text.length; end++) {
        let fresh!: ReturnType<typeof TestRenderer.create>;
        const view = <MarkdownView codexDirectives text={text.slice(0, end)} tokens={tokens} variant="document" streaming />;
        act(() => { current.update(view); fresh = TestRenderer.create(view); });
        expect(JSON.stringify(current.toJSON()), `prefix ${end}`).toBe(JSON.stringify(fresh.toJSON()));
        act(() => fresh.unmount());
      }
    } finally { act(() => current.unmount()); }
  });

  it("leaves directives in ordinary Markdown previews as source", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tokens = buildThemeTokens(colors);
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(<MarkdownView text={source} tokens={tokens} variant="document" />); });
    try {
      expect(tree.root.findAll((node) => node.props.testID === "codex-browser")).toHaveLength(0);
      expect(JSON.stringify(tree.toJSON())).toContain("::browser-complete");
      expect(JSON.stringify(tree.toJSON())).toContain(":codex-file-citation");
    } finally { act(() => tree.unmount()); }
  });

  it.each(["web", "ios", "android"])("renders Markdown inside a review body on %s", (platform) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
    const tokens = buildThemeTokens(colors);
    const text = '::code-comment{title="Fix" body="Use `safe` value." file="/repo/a.ts"}';
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(<MarkdownView codexDirectives text={text} tokens={tokens} variant="document" />); });
    try {
      const rendered = JSON.stringify(tree.toJSON());
      expect(rendered).toContain("safe");
      if (platform === "ios") expect(rendered).toContain("`safe`"); // Passed to the native Markdown view.
      else expect(rendered).not.toContain("`safe`");
    } finally { act(() => tree.unmount()); }
  });

  it("copies directive source from a quoted table", () => {
    const citation = ':codex-file-citation{path="/repo/a.pdf" purpose="source"}';
    const quote = `> | Header |\n> | --- |\n> | ${citation} |`;
    const tokens = lexBlock(quote);
    expect(blockSelectionText(tokens)).toContain(citation);
    const table = (tokens[0] as import("../../client/vendor/marked").Tokens.Blockquote).tokens[0] as import("../../client/vendor/marked").Tokens.Table;
    expect(rangeText(table, [{ top: 1, left: 0, bottom: 1, right: 0 }], true)).toBe(citation);
  });

  it("aligns a translation control with a review card's first line", () => {
    const tokens = buildThemeTokens(colors);
    const metrics = variantMetrics("document", tokens.typography.content.size);
    const review = '::code-comment{title="Fix" body="Details" file="/repo/a.ts"}';
    expect(firstLineCenter(review, { metrics, ruleHeight: 1, monoLineHeight: 20 })).toBe(13 + metrics.bodyLineHeight / 2);
    expect(firstLineCenter(`${review}\r\nAfter`, { metrics, ruleHeight: 1, monoLineHeight: 20 })).toBe(13 + metrics.bodyLineHeight / 2);
    const longReview = `::code-comment{title="Fix" body="${'long '.repeat(300)}" file="/repo/a.ts"}`;
    expect(firstLineCenter(longReview, { metrics, ruleHeight: 1, monoLineHeight: 20 })).toBe(13 + metrics.bodyLineHeight / 2);
    const quote = `> ${review}`;
    const plainQuote = '> Ordinary text';
    expect(firstLineCenter(quote, { metrics, ruleHeight: 1, monoLineHeight: 20 })).toBe(firstLineCenter(plainQuote, { metrics, ruleHeight: 1, monoLineHeight: 20 }));
    const longTail = `${review}\n\n${'text '.repeat(10000)}`;
    expect(firstLineSource(longTail).length).toBeLessThan(1024);
    expect(firstLineSource(longTail, false).length).toBe(1024);
    const memory = `<oai-mem-citation>\n<citation_entries>\nMEMORY.md:1-2|note=[${'note '.repeat(300)}]\n</citation_entries>\n</oai-mem-citation>`;
    expect(firstLineCenter(memory, { metrics, ruleHeight: 1, monoLineHeight: 20 })).toBe(Math.max(32, metrics.bodyLineHeight) / 2);
  });

  for (const platform of ["web", "ios", "android"] as const) {
    it(`renders structured content and expands memory on ${platform}`, () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
      const tokens = buildThemeTokens(colors);
      let tree!: ReturnType<typeof TestRenderer.create>;
      act(() => { tree = TestRenderer.create(<MarkdownView codexDirectives text={source} tokens={tokens} variant="document" />); });
      try {
        for (const id of ["codex-browser", "codex-file-group", "codex-review", "codex-template", "codex-memory"]) {
          expect(tree.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === id)).toHaveLength(1);
        }
        expect(JSON.stringify(tree.toJSON())).toContain("report.pdf");
        expect(JSON.stringify(tree.toJSON())).not.toContain(":codex-file-citation");
        const memory = tree.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "codex-memory");
        const button = memory.find((node) => (node.type as unknown) === "Pressable" && node.props.accessibilityRole === "button");
        expect(button.props.accessibilityState.expanded).toBe(false);
        act(() => button.props.onPress());
        expect(JSON.stringify(tree.toJSON())).toContain("Previous decision");
        expect(button.props.accessibilityState.expanded).toBe(true);
      } finally { act(() => tree.unmount()); }
    });
  }

  for (const platform of ["web", "ios", "android"] as const) {
    it(`renders browser-complete in a non-Codex assistant reply on ${platform}`, () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
      const tokens = buildThemeTokens(colors);
      const text = '::browser-complete{title="Captured seven Alipay VPS screenshots"}\n\n::code-comment{title="Fix" file="/repo/a.ts"}';
      let tree!: ReturnType<typeof TestRenderer.create>;
      act(() => { tree = TestRenderer.create(<MarkdownView assistantReply text={text} tokens={tokens} variant="document" />); });
      try {
        expect(tree.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "codex-browser")).toHaveLength(1);
        expect(tree.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "codex-review")).toHaveLength(0);
        const rendered = JSON.stringify(tree.toJSON());
        expect(rendered).toContain("Captured seven Alipay VPS screenshots");
        if (platform !== "ios") expect(rendered).toContain("::code-comment");
        expect(rendered).not.toContain("::browser-complete");
      } finally { act(() => tree.unmount()); }
    });

    it(`draws a browser-complete marker appended after prose inline on ${platform}`, () => {
      (globalThis as { __rnMockOS?: string }).__rnMockOS = platform;
      const tokens = buildThemeTokens(colors);
      const text = 'Final reconciliation balances the records. ::browser-complete{title="Reconciled all eleven paid invoices"}';
      let tree!: ReturnType<typeof TestRenderer.create>;
      act(() => { tree = TestRenderer.create(<MarkdownView assistantReply text={text} tokens={tokens} variant="document" />); });
      try {
        expect(tree.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "codex-browser")).toHaveLength(0);
        const rendered = JSON.stringify(tree.toJSON());
        expect(rendered).toContain("Final reconciliation balances the records.");
        expect(rendered).toContain("Reconciled all eleven paid invoices");
        expect(rendered).not.toContain("::browser-complete");
      } finally { act(() => tree.unmount()); }
    });
  }

  it("styles the browser-complete marker as a single-line muted row", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tokens = buildThemeTokens(colors);
    let tree!: ReturnType<typeof TestRenderer.create>;
    act(() => { tree = TestRenderer.create(<MarkdownView assistantReply text={'::browser-complete{title="Captured seven Alipay VPS screenshots"}'} tokens={tokens} variant="document" />); });
    try {
      const row = tree.root.find((node) => (node.type as unknown) === "View" && node.props.testID === "codex-browser");
      const style = StyleSheet.flatten(row.props.style);
      expect(style).toMatchObject({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: BROWSER_ROW_PADDING });
      expect(style.backgroundColor).toBeUndefined();
      expect(style.borderWidth).toBeUndefined();
      expect(style.borderRadius).toBeUndefined();
      expect(style.paddingHorizontal).toBeUndefined();
      expect(row.findAll((node) => node.props.testID === "codex-browser-icon")).toHaveLength(0);
      expect(row.findAll((node) => (node.type as unknown) === "Icon")[0]!.props).toMatchObject({ name: "AppWindow", size: 15 });
      expect(JSON.stringify(tree.toJSON())).toContain("Captured seven Alipay VPS screenshots");
    } finally { act(() => tree.unmount()); }
  });

  it("keeps quoted, inline-code and unfinished browser-complete text literal in an assistant reply", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const tokens = buildThemeTokens(colors);
    for (const text of ['> ::browser-complete{title="Example"}', '`::browser-complete{title="Example"}`', '::browser-complete{title="unfinished']) {
      let tree!: ReturnType<typeof TestRenderer.create>;
      act(() => { tree = TestRenderer.create(<MarkdownView assistantReply text={text} tokens={tokens} variant="document" />); });
      try {
        expect(tree.root.findAll((node) => (node.type as unknown) === "View" && node.props.testID === "codex-browser")).toHaveLength(0);
        expect(JSON.stringify(tree.toJSON())).toContain("::browser-complete");
      } finally { act(() => tree.unmount()); }
    }
  });

  it("centers a reply's translation control on the browser-complete row", () => {
    const tokens = buildThemeTokens(colors);
    const metrics = variantMetrics("document", tokens.typography.content.size);
    expect(firstLineCenter('::browser-complete{title="Done"}', { metrics, ruleHeight: 1, monoLineHeight: 20 }))
      .toBe(BROWSER_ROW_PADDING + metrics.bodyLineHeight / 2);
  });

  it("matches a fresh render across a streamed browser-complete reply from any provider", () => {
    const tokens = buildThemeTokens(colors);
    const text = 'Before\n\n::browser-complete{title="Finished"}\n\nAfter. ::browser-complete{title="Done"}';
    let current!: ReturnType<typeof TestRenderer.create>;
    act(() => { current = TestRenderer.create(<MarkdownView assistantReply text="" tokens={tokens} variant="document" streaming />); });
    try {
      for (let end = 1; end <= text.length; end++) {
        let fresh!: ReturnType<typeof TestRenderer.create>;
        const view = <MarkdownView assistantReply text={text.slice(0, end)} tokens={tokens} variant="document" streaming />;
        act(() => { current.update(view); fresh = TestRenderer.create(view); });
        expect(JSON.stringify(current.toJSON()), `prefix ${end}`).toBe(JSON.stringify(fresh.toJSON()));
        act(() => fresh.unmount());
      }
    } finally { act(() => current.unmount()); }
  });
});
