import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Lexer } from "../../client/vendor/marked";

vi.mock("../../client/ui/use-copy", () => ({ useCopy: () => ({ copy: async () => true }) }));
vi.mock("../../client/ui/use-input-capabilities", () => ({
  useInputCapabilities: () => ({ hover: true, touch: false, compact: false, native: false }),
}));
vi.mock("react-native", async () => ({ ...await import("./helpers/rn-mock"), UIManager: { hasViewManagerConfig: () => true } }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: (props: object) => React.createElement("Icon", props), ScrollView: rn.ScrollView,
    Modal: rn.View, TextInput: rn.TextInput, useToast: () => ({ error() {} }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ data: undefined }), useRpc: () => async () => null, usePaseo: () => null,
  openExternalUrl: vi.fn(async () => {}),
}));
await import("./helpers/quiet-renderer");
const { default: TestRenderer, act } = await import("react-test-renderer");
const { PathContext } = await import("../../client/ui/path-text");
const { inlineWidth } = await import("../../client/components/markdown/render/inline");
const { MarkdownProse } = await import("../../client/components/markdown/render/prose");
const { buildStyles, variantMetrics } = await import("../../client/components/markdown/render/styles");
const { buildThemeTokens } = await import("../../client/components/theme-tokens");
const { linkHoverRule, ensureLinkHoverStyle } = await import("../../client/components/markdown/render/link-hover");
const { Linking, Image } = await import("react-native");
const { openExternalUrl } = await import("@getpaseo/plugin/client");
const cache = await import("../../client/components/favicon-cache");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const os = globalThis as { __rnMockOS?: string };
afterEach(() => { os.__rnMockOS = undefined; vi.restoreAllMocks(); cache.resetFaviconCache(); });
const colors = { surface0: "#ffffff", surface1: "#f5f5f5", surface2: "#eeeeee", border: "#dddddd",
  foreground: "#111111", foregroundMuted: "#777777", accent: "#1f8a5b", accentForeground: "#ffffff",
  statusSuccess: "#00aa00", statusWarning: "#ffaa00", statusDanger: "#ff0000" };
const tokens = buildThemeTokens(colors);
const metrics = variantMetrics("document", 16);
const context = { tokens, metrics, styles: buildStyles(tokens, "document", metrics), variant: "document" as const, collapseCode: false,
  links: { favicon: null, pane: "pane-test" } };
const inline = (source: string) => Lexer.lexInline(source, { gfm: true });

async function render(source: string, paths?: React.ContextType<typeof PathContext>, renderContext = context) {
  let renderer!: ReturnType<typeof TestRenderer.create>;
  await act(async () => {
    const prose = React.createElement(MarkdownProse, { context: renderContext, style: renderContext.styles.paragraph, tokens: inline(source) });
    renderer = TestRenderer.create(paths ? React.createElement(PathContext.Provider, { value: paths }, prose) : prose);
  });
  return renderer;
}
const links = (renderer: ReturnType<typeof TestRenderer.create>) =>
  renderer.root.findAll((node) => String(node.type) === "Text" && node.props.accessibilityRole === "link");
const flat = (style: unknown): Record<string, unknown> => Array.isArray(style)
  ? Object.assign({}, ...style.map(flat)) : (style as Record<string, unknown>) ?? {};
type Found = { type: unknown; props: Record<string, unknown> };
const favicons = (node: { findAll(test: (node: Found) => boolean): unknown[] }) =>
  node.findAll((child) => typeof child.type === "string" && child.props.testID === "inline-favicon");

describe("prose web links", () => {
  it("decorates only the destination of a linked image", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[![Play](https://cdn.example.com/poster.png)](https://example.com/video.mp4)");
    expect.soft(favicons(renderer.root)).toHaveLength(1);
    expect(links(renderer).map(node => node.props.dataSet.bclinkarrow)).toEqual([""]);
    expect(JSON.stringify(renderer.toJSON())).toContain("Play");
    const image = renderer.root.findAll(node => typeof node.type === "string" && node.props.testID === "inline-favicon-image");
    expect(image.map(node => node.props.source.uri)).toEqual(["https://example.com/favicon.ico"]);
    await act(async () => renderer.unmount());
  });

  it("marks every markdown link for the arrow without changing their text", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[查看前后对比](file:///tmp/page.html) · [Better Design 设计稿](http://127.0.0.1:8080/d/demo/) [preview](https://localhost:3000/) [notes](./notes.md) [site](https://example.com/page.html)");
    expect(links(renderer).map(node => node.props.dataSet.bclinkarrow)).toEqual(["", "", "", "", ""]);
    expect(favicons(links(renderer)[1]!)).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("↗");
    await act(async () => renderer.unmount());
  });

  it("opens a desktop chat link beside its source and keeps explicit external opens separate", async () => {
    os.__rnMockOS = "web";
    const openUrl = vi.fn();
    const openBrowserBeside = vi.fn();
    vi.stubGlobal("paseoDesktop", { opener: { openUrl } });
    const url = "https://github.com/example/project/pull/42#discussion";
    const desktop = { ...context, links: { ...context.links, openBrowserBeside } };
    const renderer = await render(`[Review](${url}) [Mail](mailto:name@example.com)`, undefined, desktop);
    try {
      const { openLink } = await import("../../client/components/open-link");
      links(renderer)[0]!.props.onPress();
      expect(openBrowserBeside).toHaveBeenCalledExactlyOnceWith(url);
      expect(openUrl).not.toHaveBeenCalled();
      links(renderer)[1]!.props.onPress();
      openLink(url);
      openLink("javascript:void(0)", openBrowserBeside);
      expect(openUrl.mock.calls).toEqual([["mailto:name@example.com"], [url]]);
      expect(openBrowserBeside).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      await act(async () => renderer.unmount());
    }
  });

  for (const platform of ["web", "android"]) {
    it(`leads a web link with its site's favicon on ${platform}, not a mail or file link`, async () => {
      os.__rnMockOS = platform;
      const renderer = await render("已将 [RRD-16851 容器 OOM](https://tracker.example.org/rrd/issue/RRD-16851) 和 [mail](mailto:a@example.com) [file](file:///tmp/a.md)");
      const [web, mail, file] = links(renderer);
      expect(favicons(web!)).toHaveLength(1);
      expect(web!.findAll((node) => typeof node.type === "string" && node.props.testID === "inline-favicon-image")[0]!.props.source)
        .toEqual({ uri: "https://tracker.example.org/favicon.ico" });
      expect(favicons(mail!)).toHaveLength(0);
      expect(favicons(file!)).toHaveLength(0);
      const placeholder = web!.findAllByType("Icon" as React.ElementType);
      expect(placeholder.map(({ props }) => props)).toEqual([expect.objectContaining({
        color: tokens.link,
        size: 14,
        icon: { svg: expect.stringContaining('stroke-width="2.5"') },
      })]);
      // The favicon comes first, then the label, in the link blue without an underline.
      expect(flat(web!.props.style)).toMatchObject({ color: tokens.link });
      expect(flat(web!.props.style).textDecorationLine).toBeUndefined();
      expect(flat(web!.props.style).fontWeight).toBe("600");
      // The gap to the label is in the favicon's own width (Android drops an inline view's margins).
      const frame = flat((favicons(web!)[0] as Found).props.style);
      expect(frame.width).toBe(19);
      expect(frame.marginRight).toBeUndefined();
      expect(tokens.link).toBe("#2F5FB3");
      await act(async () => renderer.unmount());
    });
  }

  it("spaces web links beside prose without inserting selectable characters", async () => {
    os.__rnMockOS = "web";
    for (const [source, left, right] of [
      ["打开[插件首页预览](./preview.html)，", 4, 4],
      ["切换[中文 README](./README-zh.md)和", 4, 4],
      ["和[英文 README](http://localhost:3000/README)。", 4, 4],
      ["在 [本地文件](./README.md) 查看", 0, 0],
      ["在[我的工单](https://example.com)查看", 4, 4],
      ["在 [我的工单](https://example.com) 查看", 0, 0],
      ["[我的工单](https://example.com)查看", 0, 4],
      ["在[我的工单](https://example.com)", 4, 0],
    ] as const) {
      const renderer = await render(source);
      const style = flat(links(renderer)[0]!.props.style);
      expect([style.marginLeft ?? 0, style.marginRight ?? 0]).toEqual([left, right]);
      await act(async () => renderer.unmount());
    }
  });

  it("opens the address when pressed, and dims while held on native", async () => {
    os.__rnMockOS = "android";
    const open = vi.spyOn(Linking, "openURL").mockResolvedValue(true);
    const renderer = await render("[docs](https://example.com/docs)");
    await act(async () => { links(renderer)[0]!.props.onPressIn(); });
    expect(flat(links(renderer)[0]!.props.style)).toMatchObject({ color: tokens.link, opacity: 0.6 });
    await act(async () => { links(renderer)[0]!.props.onPressOut(); links(renderer)[0]!.props.onPress(); });
    expect(flat(links(renderer)[0]!.props.style).opacity).toBeUndefined();
    expect(open).toHaveBeenCalledWith("https://example.com/docs");
    await act(async () => renderer.unmount());
  });

  it("hands a reply's Paseo deep link to the host opener without falling through", async () => {
    os.__rnMockOS = "web";
    const open = vi.spyOn(Linking, "openURL").mockResolvedValue(true);
    vi.mocked(openExternalUrl).mockClear();
    const url = "paseo://h/example-host/agent/example-agent";
    const renderer = await render(`[Open agent](${url})`);
    try {
      await act(async () => { links(renderer)[0]!.props.onPress(); });
      expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(url);
      expect(open).not.toHaveBeenCalled();
    } finally {
      await act(async () => renderer.unmount());
    }
  });

  it("marks web links for the page's hover rule instead of holding hover state", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[docs](https://example.com/docs)");
    const link = links(renderer)[0]!;
    // The link names its pane, so the card asks this pane's daemon.
    expect(link.props.dataSet).toEqual({ bclink: "", bcdash: "2f5fb3", bclinkarrow: "", bclinkhref: "https://example.com/docs", bclinkpane: "pane-test" });
    const label = link.findAll((node) => typeof node.type === "string" && (node.props.dataSet as { bclinklabel?: string } | undefined)?.bclinklabel === "");
    expect(label).toHaveLength(1);
    expect(favicons(label[0]!)).toHaveLength(0);
    expect(favicons(link)).toHaveLength(1);
    expect(link.props.onPressIn).toBeUndefined();
    // The task card divider's dashes, in the link's own colour, on the label's span only.
    const rule = linkHoverRule("#2F5FB3");
    // One rule per link colour, chosen by the link's data-bcdash.
    expect(rule).toContain(`[data-bclink][data-bcdash="2f5fb3"]:hover [data-bclinklabel] { background-image: linear-gradient(to right, #2F5FB3 0px, #2F5FB3 3px, transparent 3px, transparent 5px);`);
    expect(rule).toContain("background-size: 5px 0.5px;");
    expect(rule).toContain("background-position: 0 100%; padding-bottom: 1px;");
    expect(rule).not.toContain("[data-bclinklabel] *");
    expect(rule).not.toContain("text-decoration");
    await act(async () => renderer.unmount());
  });

  it("draws one hover underline for a commit link with an inline code chip", async () => {
    os.__rnMockOS = "web";
    const webTokens = buildThemeTokens(colors, undefined, { platform: "web" });
    const webContext = { ...context, tokens: webTokens, styles: buildStyles(webTokens, "document", metrics) };
    const renderer = await render("[提交 `abcdef0`](https://github.com/example/project/commit/abcdef0)", undefined, webContext);
    const label = links(renderer)[0]!.find((node) => String(node.type) === "Text" && node.props.dataSet?.bclinklabel === "");
    const chip = label.find((node) => String(node.type) === "Text" && node.props.dataSet?.pmono === "");
    expect(flat(chip.props.style).backgroundColor).toBe(webTokens.v2.surface2);
    const rule = linkHoverRule(webTokens.link);
    expect(rule.match(/background-image:/g)).toHaveLength(1);
    expect(rule).toContain("[data-bclinklabel]:has([data-pmono]) { padding-bottom: 3px; }");
    await act(async () => renderer.unmount());
  });

  it("anchors file cards on inline code paths while retaining their code styling and click target", async () => {
    os.__rnMockOS = "web";
    const reveal = vi.fn();
    const renderer = await render("已配置 `~/.config/app/settings.conf` 和 `~/.config/app/config`，见 `src/main.ts:12` 与 `.worktrees/review-row-gaps`，模型 `google/gemini-4-neon`，运行 `app --help`。", {
      roots: [], cwd: "/tmp/project", home: "/home/alice", mode: "relative", reveal,
    });
    const paths = links(renderer);
    expect(paths.map(({ props }) => props.dataSet)).toEqual([
      { pmono: "", bcfilehome: "/home/alice", bclinkhref: "file:/home/alice/.config/app/settings.conf", bclinkpane: "pane-test" },
      { pmono: "", bcfilehome: "/home/alice", bclinkhref: "file:/home/alice/.config/app/config", bclinkpane: "pane-test" },
      { pmono: "", bcfilehome: "/home/alice", bclinkhref: "file:/tmp/project/src/main.ts", bclinkpane: "pane-test" },
      { pmono: "", bcfilehome: "/home/alice", bclinkhref: "file:/tmp/project/.worktrees/review-row-gaps", bclinkpane: "pane-test" },
    ]);
    expect(paths.map(({ props }) => props.children)).toEqual([
      "~/.config/app/settings.conf",
      "~/.config/app/config",
      "src/main.ts:12",
      ".worktrees/review-row-gaps",
    ]);
    paths[1]!.props.onPress();
    expect(reveal).toHaveBeenCalledWith("~/.config/app/config", expect.any(Function));
    await act(async () => renderer.unmount());

    const labelledLink = await render("[`src/main.ts`](https://example.com/source)", {
      roots: [], cwd: "/tmp/project", mode: "relative",
    });
    expect(links(labelledLink).map(({ props }) => props.dataSet.bclinkhref)).toEqual(["https://example.com/source", undefined]);
    await act(async () => labelledLink.unmount());
  });

  it("keeps preview arrows and both theme rules when an older host rewrites its stylesheet", () => {
    const legacyId = "better-paseo-link-hover-v10";
    const legacy = { id: legacyId, textContent: "" };
    const styles = new Map<string, { id: string; textContent: string }>([[legacyId, legacy]]);
    vi.stubGlobal("document", {
      head: { appendChild: (style: typeof legacy) => styles.set(style.id, style) },
      getElementById: (id: string) => styles.get(id),
      createElement: () => ({ ...legacy, id: "" }),
    });
    try {
      ensureLinkHoverStyle("#2F5FB3");
      ensureLinkHoverStyle("#7AA7F5");
      legacy.textContent = "[data-bclink] { cursor: pointer; }";
      ensureLinkHoverStyle("#2F5FB3");
      const css = [...styles.values()].map(style => style.textContent).join(" ");
      expect(css).toContain("[data-bclink][data-bclinkarrow]::after");
      expect(css).toContain("viewBox='0 0.4 8 8'");
      expect(css).toContain("d='M1 7 7 1M1 1H7V7' stroke='black' stroke-width='0.85'");
      expect(css).toContain("calc(100% - 0.035em) calc(50% - 0.18em) / 0.46em 0.46em");
      expect(css).toContain("[data-bcpathhover] { background-image: linear-gradient(to right, currentColor 0px, currentColor 3px, transparent 3px, transparent 5px); background-size: 5px 0.5px;");
      for (const color of ["#2F5FB3", "#7AA7F5"]) expect(css.split(linkHoverRule(color))).toHaveLength(2);
      expect(styles.size).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the iOS plain-text fallback free of views inside the run", async () => {
    os.__rnMockOS = "ios";
    const renderer = await render("[docs](https://example.com/docs)");
    expect(favicons(renderer.root)).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

describe("favicon cache", () => {
  const hostNodes = (renderer: ReturnType<typeof TestRenderer.create>, id: string) =>
    renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === id);

  for (const platform of ["web", "android"]) {
    it(`backs only loaded dark-mode favicons without moving the label on ${platform}`, async () => {
      os.__rnMockOS = platform;
      for (const isDark of [true, false]) {
        cache.resetFaviconCache();
        const renderer = await render("[site](https://example.com)", undefined, { ...context, tokens: { ...tokens, isDark } });
        const plates = () => hostNodes(renderer, "favicon-plate");
        expect(plates()).toHaveLength(0);
        const image = hostNodes(renderer, "inline-favicon-image")[0]!;
        await act(async () => image.props.onLoad());
        expect(plates()).toHaveLength(isDark ? 1 : 0);
        if (isDark) expect(flat(plates()[0]!.props.style)).toMatchObject({
          backgroundColor: "#B4B8BD", borderRadius: 8, position: "absolute", left: platform === "android" ? 1 : -1, top: -1, width: 16, height: 16,
        });
        expect(flat(image.props.style)).toMatchObject({ width: 14, height: 14, borderRadius: 7, opacity: 1 });
        expect(flat(hostNodes(renderer, "inline-favicon")[0]!.props.style)).toMatchObject({ width: 19, height: 14 });
        await act(async () => renderer.unmount());
      }
    });
  }

  it("keeps Android link attachments on the measured pixel grid when the pane resizes", async () => {
    os.__rnMockOS = "android";
    const renderer = await render("当前版本 `v1.2.3`，未改动生产环境。 [发版工单 ACME-123](https://linear.app/acme)");
    const frame = renderer.root.find(node => String(node.type) === "View" && !!node.props.onLayout);
    for (const width of [396.66666, 301.32, 396.66666]) {
      await act(async () => frame.props.onLayout({ nativeEvent: { layout: { width } } }));
      const paragraph = frame.findAll(node => String(node.type) === "Text")[0]!;
      expect(flat(paragraph.props.style).width).toBe(Math.round(width * 3) / 3);
      expect(favicons(links(renderer)[0]!)).toHaveLength(1);
    }
    await act(async () => renderer.unmount());
  });

  it.each([["android", "普通正文"], ["android", "[本地](http://localhost:3000)"], ["web", "[文档](https://example.org)"]])(
    "skips attachment measurement on %s for %s", async (platform, source) => {
      os.__rnMockOS = platform;
      const renderer = await render(source);
      expect(renderer.root.findAll(node => String(node.type) === "View" && !!node.props.onLayout)).toHaveLength(0);
      await act(async () => renderer.unmount());
    },
  );

  it("balances Android favicons after a space and directly after prose without moving on load", async () => {
    os.__rnMockOS = "android";
    const source = "参考 [文档](https://a.example.org)和[价格](https://b.example.org)";
    const renderer = await render(source, undefined, { ...context, tokens: { ...tokens, isDark: true } });
    const styles = (id: string) => hostNodes(renderer, id).map(node => flat(node.props.style));
    const widths = styles("inline-favicon").map(frame => frame.width);
    expect(widths).toEqual([19, 23]);
    expect(styles("inline-favicon-placeholder").map(style => style.left)).toEqual([2, 6]);
    await act(async () => hostNodes(renderer, "inline-favicon-image").forEach(node => node.props.onLoad()));
    const images = styles("inline-favicon-image");
    expect(images.map(style => style.left)).toEqual([2, 6]);
    expect(styles("favicon-plate").map(style => style.left)).toEqual([1, 5]);
    expect(styles("inline-favicon").map((frame, i) =>
      Number(frame.width) - Number(images[i]!.left) - Number(images[i]!.width))).toEqual([3, 3]);
    expect(inlineWidth(inline(source), 16, 0.5)).toBe(inlineWidth(inline("参考 文档和价格"), 16, 0.5) + 19 + 23);
    await act(async () => renderer.unmount());
  });

  it("asks a failed host no more: later links show the link placeholder without an image", async () => {
    os.__rnMockOS = "web";
    const first = await render("[a](https://gone.example.com/a)");
    await act(async () => { hostNodes(first, "inline-favicon-image")[0]!.props.onError(); });
    expect(hostNodes(first, "inline-favicon-image")).toHaveLength(0);
    expect(hostNodes(first, "inline-favicon-placeholder")).toHaveLength(1);
    const later = await render("[b](https://gone.example.com/b) [c](https://gone.example.com/c)");
    expect(hostNodes(later, "inline-favicon-image")).toHaveLength(0);
    expect(hostNodes(later, "inline-favicon-placeholder")).toHaveLength(2);
    await act(async () => { first.unmount(); later.unmount(); });
  });

  for (const platform of ["web", "android"]) {
    it(`draws a shipped favicon at once on ${platform}, asking the site nothing`, async () => {
      os.__rnMockOS = platform;
      const prefetch = vi.spyOn(Image as unknown as { prefetch(uri: string): Promise<boolean> }, "prefetch");
      const lookup = vi.fn(async () => ({ dataUri: null, retry: false }));
      // app.notion.com/favicon.ico is a 404: before, this link kept the placeholder.
      const renderer = await render("[Notion 发帖流程](https://app.notion.com/p/abc)", undefined,
        { ...context, links: { favicon: lookup, pane: "pane-test" } } as unknown as typeof context);
      const [image] = hostNodes(renderer, "inline-favicon-image");
      expect(image!.props.source.uri).toMatch(/^data:image\/png;base64,/);
      expect(flat(image!.props.style).opacity).toBe(1);
      expect(hostNodes(renderer, "inline-favicon-placeholder")).toHaveLength(0);
      // A load error of the shipped icon changes nothing and asks nobody.
      await act(async () => { image!.props.onError(); });
      expect(hostNodes(renderer, "inline-favicon-image")[0]!.props.source.uri).toBe(image!.props.source.uri);
      cache.prefetchFavicon("https://app.notion.com");
      expect(prefetch).not.toHaveBeenCalled();
      expect(lookup).not.toHaveBeenCalled();
      await act(async () => renderer.unmount());
    });
  }

  it("draws a loaded host's favicon at once, without the link placeholder", async () => {
    os.__rnMockOS = "android";
    const first = await render("[a](https://tracker.example.org/a)");
    expect(hostNodes(first, "inline-favicon-placeholder")).toHaveLength(1);
    await act(async () => { hostNodes(first, "inline-favicon-image")[0]!.props.onLoad(); });
    const later = await render("[b](https://tracker.example.org/b)");
    expect(hostNodes(later, "inline-favicon-placeholder")).toHaveLength(0);
    expect(flat(hostNodes(later, "inline-favicon-image")[0]!.props.style).opacity).toBe(1);
    await act(async () => { first.unmount(); later.unmount(); });
  });

  it("sends one prefetch per host, and none once its outcome is known", async () => {
    let finish!: (ok: boolean) => void;
    const prefetch = vi.spyOn(Image as unknown as { prefetch(uri: string): Promise<boolean> }, "prefetch")
      .mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    cache.prefetchFavicon("code.example.org");
    cache.prefetchFavicon("code.example.org");
    expect(prefetch).toHaveBeenCalledTimes(1);
    await act(async () => { finish(true); });
    expect(cache.faviconLoaded("code.example.org")).toBe(true);
    cache.prefetchFavicon("code.example.org");
    expect(prefetch).toHaveBeenCalledTimes(1);
  });
});

describe("favicon updates reach only what shows that site", () => {
  it("re-renders a component only for the sites it watches", async () => {
    const counts: Record<string, number> = { a: 0, b: 0, none: 0 };
    const sitesA = ["https://a.example.org"];
    const sitesB = ["https://b.example.org"];
    function Watch({ name, sites }: { name: string; sites?: readonly string[] }) {
      cache.useFaviconSites(sites);
      counts[name] = (counts[name] ?? 0) + 1;
      return null;
    }
    let renderer!: ReturnType<typeof TestRenderer.create>;
    await act(async () => {
      renderer = TestRenderer.create(React.createElement(React.Fragment, null,
        React.createElement(Watch, { name: "a", sites: sitesA }),
        React.createElement(Watch, { name: "b", sites: sitesB }),
        React.createElement(Watch, { name: "none" })));
    });
    const before = { ...counts };
    await act(async () => { cache.settleFavicon("https://b.example.org", true); });
    expect(counts.a).toBe(before.a);
    expect(counts.none).toBe(before.none);
    expect(counts.b).toBe(before.b! + 1);
    await act(async () => { cache.settleFavicon("https://a.example.org", false); });
    expect(counts.a).toBe(before.a! + 1);
    expect(counts.b).toBe(before.b! + 1);
    await act(async () => renderer.unmount());
  });

  it("gives a block without web links nothing to watch", async () => {
    const { webLinkSites } = await import("../../client/components/markdown/render/native-prose-source");
    const plain = Lexer.lex("Just text with `code` and **bold**.\n\n- a list\n- [file](file:///tmp/a.md)");
    expect(webLinkSites(plain)).toBe(webLinkSites(Lexer.lex("other text")));
    expect(webLinkSites(plain)).toHaveLength(0);
    expect(webLinkSites(Lexer.lex("- [x](https://www.example.org:8443/a) and [y](https://example.org/b)")))
      .toEqual(["https://www.example.org:8443", "https://example.org"]);
  });

  it("asks a failed site again after ten minutes", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    cache.settleFavicon("https://flaky.example.org", false);
    expect(cache.faviconFailed("https://flaky.example.org")).toBe(true);
    now.mockReturnValue(1_000_000 + 10 * 60 * 1000 + 1);
    expect(cache.faviconFailed("https://flaky.example.org")).toBe(false);
    expect(cache.faviconSource("https://flaky.example.org", null)).toBe("https://flaky.example.org/favicon.ico");
  });

  it("shows a Google icon in the card only while Google is allowed", async () => {
    cache.settleFavicon("https://wiki.example.org", false);
    cache.faviconSource("https://wiki.example.org", async () => ({ dataUri: "data:image/png;base64,AAAA", retry: false }));
    await Promise.resolve(); await Promise.resolve();
    expect(cache.knownFavicon("https://wiki.example.org", true)).toBe("data:image/png;base64,AAAA");
    expect(cache.knownFavicon("https://wiki.example.org", false)).toBeNull();
  });

  it("asks the favicon of the server the link names, www and port kept", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[docs](https://www.example.org:8443/docs)");
    const image = renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === "inline-favicon-image")[0]!;
    expect(image.props.source).toEqual({ uri: "https://www.example.org:8443/favicon.ico" });
    await act(async () => renderer.unmount());
  });

  it("marks file links with their resolved paths and keeps the original press action", async () => {
    os.__rnMockOS = "web";
    const reveal = vi.fn();
    const renderer = await render("[Download APK](build/app%20release.apk) [Notes](~/notes/plan.md)", {
      cwd: "/repo", home: "/home/alice", mode: "relative", roots: [], reveal,
    });
    const [apk, notes] = links(renderer);
    expect(apk!.props.dataSet).toMatchObject({ bclinkhref: "file:/repo/build/app release.apk", bclinkpane: "pane-test" });
    expect(notes!.props.dataSet.bclinkhref).toBe("file:/home/alice/notes/plan.md");
    await act(async () => apk!.props.onPress());
    expect(reveal).toHaveBeenCalledWith("/repo/build/app release.apk", expect.any(Function));
    await act(async () => renderer.unmount());
  });

  it("gives a mailto link no card", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[mail](mailto:a@example.com)");
    expect(links(renderer)[0]!.props.dataSet).toEqual({ bclink: "", bcdash: "2f5fb3", bclinkarrow: "" });
    await act(async () => renderer.unmount());
  });

  it("tells what shows a site to ask again when Google's short wait is up", async () => {
    vi.useFakeTimers();
    try {
      const seen: string[] = [];
      const sites = ["https://wait.example.org"];
      function Watch() { seen.push(cache.useFaviconSites(sites)); return null; }
      cache.settleFavicon("https://wait.example.org", false);
      cache.faviconSource("https://wait.example.org", async () => ({ dataUri: null, retry: true }));
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      let renderer!: ReturnType<typeof TestRenderer.create>;
      await act(async () => { renderer = TestRenderer.create(React.createElement(Watch)); });
      const before = seen.length;
      await act(async () => { vi.advanceTimersByTime(31_000); });
      expect(seen.length).toBe(before + 1);
      // The wait is over: showing the site asks Google again.
      const again = vi.fn(async () => ({ dataUri: null, retry: false }));
      cache.faviconSource("https://wait.example.org", again);
      expect(again).toHaveBeenCalledTimes(1);
      await act(async () => renderer.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("links to this machine or the local network", () => {
  it("draws no favicon request for them, on web or in iOS native prose", async () => {
    os.__rnMockOS = "web";
    const renderer = await render("[dev](http://localhost:3000/) [router](http://192.168.1.1/) [nas](http://nas.local/) [box](http://build-host:8080/) [ok](https://example.org/)"); // privacy:allow -- synthetic local addresses
    const images = renderer.root.findAll((node) => typeof node.type === "string" && node.props.testID === "inline-favicon-image");
    expect(images.map((image) => image.props.source.uri)).toEqual(["https://example.org/favicon.ico"]);
    await act(async () => renderer.unmount());
    const { nativeProseSource, webLinkSites } = await import("../../client/components/markdown/render/native-prose-source");
    const tokens = Lexer.lexInline("[dev](http://localhost:3000/) [ok](https://example.org/)", { gfm: true });
    expect(webLinkSites(tokens)).toEqual(["https://example.org"]);
    expect(nativeProseSource(tokens, (site) => `${site}/favicon.ico`).markdown).not.toContain("localhost:3000/favicon");
  });
});
