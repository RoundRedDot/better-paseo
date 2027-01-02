import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
const state = vi.hoisted(() => ({
  open: vi.fn(), close: vi.fn(), register: vi.fn(), update: vi.fn(), release: vi.fn(), copy: vi.fn(async (_text: string) => {}),
  current: null as string | null, linger: null as string | null, form: "side", marker: "off", reduced: false,
  handlers: new Map<string, Set<(event: unknown) => void>>(), showPopover: vi.fn(), hidePopover: vi.fn(),
}));
vi.mock("../../client/details/block-registry", () => ({ registerBlock: (entry: unknown) => {
  state.register(entry); return { update: state.update, release: state.release };
} }));
vi.mock("../../client/details/details-store", () => ({
  detailsApi: { open: state.open, close: state.close },
  useDetails: () => ({ openId: state.current, lingerId: state.linger, form: state.form }),
  useMarkerPhase: () => state.marker,
}));
vi.mock("../../client/ui/use-reduced-motion", () => ({ useReducedMotion: vi.fn(() => state.reduced) }));
vi.mock("../../client/ui/use-input-capabilities", () => ({ noteHover: () => {}, useInputCapabilities: () => {
  const native = (globalThis as { __rnMockOS?: string }).__rnMockOS !== "web";
  return { native, hover: !native, touch: native, compact: native };
} }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return { Icon: rn.View, ScrollView: rn.ScrollView, TextInput: rn.TextInput,
    copyText: state.copy, useToast: () => ({ show() {}, error() {} }) };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null), usePaseo: () => ({}), useSettings: () => ({ status: "loading" }),
}));
vi.mock("../../client/components/image-viewer", () => ({ ImageViewer: (props: { open: boolean }) => props.open ? React.createElement("ImageViewer", props) : null }));
vi.mock("../../client/web", async (original) => ({
  ...await original<typeof import("../../client/web")>(),
  openPreviewLayer: () => () => {},
}));
import { BlockPlacementContext } from "../../client/details/contracts";
import { buildThemeTokens } from "../../client/components/theme-tokens";
import { ToolCallout, ToolPreviewContent } from "../../client/components/tool-callouts";
import { toolCopyPlan } from "../../client/tools/copy";
import { Favicon, FaviconStack } from "../../client/components/web-favicon";
import { builtinFavicon } from "../../client/components/favicon-builtin";
import { classifyTool } from "../../client/tools/classify";
import { toolHasDetail } from "../../client/tools/detail";
import { measureHostTree } from "./helpers/yoga-host-layout";
import { nativeProseText } from "./helpers/native-prose-text";
import { Linking, StyleSheet, View } from "./helpers/rn-mock";
import { DISCLOSURE_HEADER } from "../../client/ui/disclosure-header";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tokens = buildThemeTokens({ surface0: "#ffffff", surface1: "#eeeeee", surface2: "#dddddd", border: "#cccccc",
  foreground: "#111111", foregroundMuted: "#666666", accent: "#0000ff", accentForeground: "#ffffff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
let renderer: ReturnType<typeof TestRenderer.create> | undefined;
const placement = { agentId: "agent", at: 100, kind: "tool" as const };
function render(element: React.ReactElement) {
  act(() => { renderer = TestRenderer.create(<BlockPlacementContext.Provider value={placement}>{element}</BlockPlacementContext.Provider>, {
    createNodeMock: () => ({ measureInWindow: (done: (...box: number[]) => void) => done(0, 0, 350, 28), addEventListener() {}, removeEventListener() {} }),
  }); });
  return renderer!;
}
const byTest = (id: string) => renderer!.root.findAll((node) => node.props.testID === id && typeof node.type === "string");
const textOf = (node: ReactTestInstance): string => nativeProseText(node) ?? node.children.map((child) => typeof child === "string" ? child : textOf(child)).join("");

function webSearch(detail: Record<string, unknown>) {
  return classifyTool({ name: "web_search", status: "completed", callId: "ws_1", error: null,
    detail: { type: "search", toolName: "web_search", ...detail } });
}

beforeEach(() => { (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios"; });
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; vi.restoreAllMocks(); });

describe("web search rows", () => {
  const results = Array.from({ length: 7 }, (_, index) => ({
    title: `Guide ${index + 1}`, url: `https://docs.example.com/guide/${index + 1}`,
  }));

  it("keeps the site and the matched title visible on a narrow screen and opens the original URL", () => {
    const open = vi.spyOn(Linking, "openURL");
    const url = "https://docs.example.com/guide/long-section-name";
    const title = "原生布局指南 · Layout and measurement in narrow windows";
    render(<ToolCallout data={webSearch({ query: url, webResults: [{ title, url }] })} tokens={tokens} compact expanded onExpandedChange={() => {}} />);
    const target = byTest("web-link-target")[0]!;
    expect(textOf(target)).toBe(`${title}docs.example.com`);
    const frames = measureHostTree(target, { width: 160, textScale: 1.25, wrapText: true });
    const labels = target.findAll((node) => typeof node.type === "string" && node.props.numberOfLines === 1);
    expect(labels).toHaveLength(2);
    for (const child of labels) {
      const frame = frames.get(child)!;
      expect(frame.width).toBeGreaterThan(0);
      expect(frame.left + frame.width).toBeLessThanOrEqual(160);
    }
    const row = byTest("web-result-row")[0]!;
    expect(row.findAll((node) => typeof node.type === "string" && node.props.numberOfLines === 2 && textOf(node) === title)).toHaveLength(1);
    const arrow = byTest("web-result-open")[0]!;
    const layout = measureHostTree(row, { width: 240, textScale: 1.25, wrapText: true });
    expect(layout.get(arrow)!.left + layout.get(arrow)!.width).toBeLessThanOrEqual(240);
    act(() => byTest("web-link-open")[0]!.props.onPress({ stopPropagation() {} }));
    expect(open).toHaveBeenCalledWith(url);
  });

  it("shows the host only once for a placeholder title and no query", () => {
    const url = "https://docs.example.com/start";
    render(<ToolCallout data={webSearch({ query: "", webResults: [{ title: url, url }] })} tokens={tokens} compact expanded onExpandedChange={() => {}} />);
    expect(textOf(byTest("web-link-target")[0]!)).toBe("docs.example.com/start");
    expect(textOf(byTest("web-result-row")[0]!)).toBe("docs.example.com/start");
  });

  it("folds after five results without truncating copies, annotations or the links themselves", () => {
    const open = vi.spyOn(Linking, "openURL");
    const data = webSearch({ query: "guides", webResults: results, annotations: ["Summary"] });
    render(<ToolCallout data={data} tokens={tokens} compact expanded onExpandedChange={() => {}} />);
    const rows = () => byTest("web-result-row");
    const toggle = () => byTest("web-results-toggle")[0]!;
    expect(rows()).toHaveLength(5);
    expect(textOf(toggle())).toContain("2");
    expect(textOf(renderer!.root)).toContain("Summary");
    expect(toolCopyPlan(data, (path) => path).menu).toContainEqual(expect.objectContaining({
      id: "files", text: results.map((result) => result.url).join("\n"),
    }));
    act(() => toggle().props.onPress());
    expect(toggle().props.accessibilityState.expanded).toBe(true);
    expect(rows()).toHaveLength(7);
    act(() => rows()[6]!.props.onPress());
    expect(open).toHaveBeenCalledWith(results[6]!.url);
    act(() => toggle().props.onPress());
    expect(rows()).toHaveLength(5);
  });

  it("needs no toggle at five results", () => {
    render(<ToolCallout data={webSearch({ query: "guides", webResults: results.slice(0, 5) })} tokens={tokens} compact expanded onExpandedChange={() => {}} />);
    expect(byTest("web-result-row")).toHaveLength(5);
    expect(byTest("web-results-toggle")).toHaveLength(0);
  });

  it("keeps all hits in the scrollable preview", () => {
    render(<ToolPreviewContent data={webSearch({ query: "guides", webResults: results })} tokens={tokens} compact={false} resolvePath={(path) => path} />);
    expect(byTest("web-result-row")).toHaveLength(7);
    expect(byTest("web-results-toggle")).toHaveLength(0);
  });

  it("names an opened address by its site, then the rest of the address", () => {
    render(<ToolCallout data={webSearch({ query: "https://chatgpt.com/s/t_6b06f0de15fc819184d679e4b324c5c3" })} tokens={tokens} compact />);
    const [target] = byTest("web-link-target");
    expect(target).toBeDefined();
    const text = textOf(target!);
    expect(text.startsWith("chatgpt.com")).toBe(true);
    expect(text.endsWith("e4b324c5c3")).toBe(true);
    // The favicon stands in the icon slot, outside the target; no magnifier.
    expect(target!.findAll((node) => node.props.testID === "web-favicon-image")).toHaveLength(0);
    // chatgpt.com's favicon ships with the plugin: drawn at once, nothing asked.
    expect(byTest("web-favicon-image").map((node) => node.props.source.uri)).toEqual([expect.stringMatching(/^data:image\/png;base64,/)]);
    expect(byTest("web-favicon-globe")).toHaveLength(0);
    expect(renderer!.root.findAll((node) => node.props.name === "Search")).toHaveLength(0);
  });

  it("opens an address in the system browser from its arrow, without toggling the row", () => {
    const open = vi.spyOn(Linking, "openURL");
    const toggled = vi.fn();
    const href = "https://developer.apple.com/documentation/uikit/uisheetpresentationcontroller";
    render(<ToolCallout data={webSearch({ query: href })} tokens={tokens} compact expanded={false} onExpandedChange={toggled} />);
    const [arrow] = renderer!.root.findAll((node) => node.props.testID === "web-link-open" && typeof node.props.onPress === "function");
    expect(arrow!.props.accessibilityRole).toBe("link");
    expect(StyleSheet.flatten(arrow!.props.style({ pressed: false })).marginLeft).toBe(-DISCLOSURE_HEADER.gap);
    expect(renderer!.root.findAll((node) => node.props.name === "ArrowUpRight").length).toBeGreaterThan(0);
    const stop = vi.fn();
    act(() => arrow!.props.onPress({ stopPropagation: stop }));
    expect(stop).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(href);
    expect(toggled).not.toHaveBeenCalled();
  });

  it("opens an address row to that page, drawn as its one result", () => {
    const open = vi.spyOn(Linking, "openURL");
    const href = "https://chatgpt.com/s/t_6b06f0de15fc819184d679e4b324c5c3";
    const view = webSearch({ query: href });
    expect(toolHasDetail(view, 40)).toBe(true);
    render(<ToolCallout data={view} tokens={tokens} compact expanded onExpandedChange={() => {}} />);
    const [row] = renderer!.root.findAll((node) => node.props.testID === "web-result-row" && typeof node.props.onPress === "function");
    expect(textOf(row!)).toContain("chatgpt.com/s/t_6b06f0de15fc819184d679e4b324c5c3");
    expect(renderer!.root.findAll((node) => typeof node.type === "string" && textOf(node) === "No results.")).toHaveLength(0);
    act(() => row!.props.onPress());
    expect(open).toHaveBeenCalledWith(href);
  });

  it("does not open a plain query that brought nothing back", () => {
    expect(toolHasDetail(webSearch({ query: "expo sheet detents" }), 40)).toBe(false);
  });

  it("keeps the magnifier and no arrow for a plain query", () => {
    render(<ToolCallout data={webSearch({ query: "expo sheet detents" })} tokens={tokens} compact />);
    expect(byTest("web-link-open")).toHaveLength(0);
    expect(renderer!.root.findAll((node) => node.props.name === "Search").length).toBeGreaterThan(0);
  });

  it("keeps a plain query as quoted text and shows the result sites beside it", () => {
    render(<ToolCallout data={webSearch({ query: "expo sheet detents", webResults: [
      { title: "Modals", url: "https://docs.expo.dev/router/advanced/modals/" },
      { title: "Sheet", url: "https://developer.apple.com/documentation/uikit" },
      { title: "Repo", url: "https://github.com/expo/expo" },
      { title: "Other page, same site", url: "https://github.com/expo/router" },
      { title: "npm", url: "https://www.npmjs.com/package/expo-router" },
    ] })} tokens={tokens} compact />);
    expect(byTest("web-link-target")).toHaveLength(0);
    const [stack] = byTest("web-favicon-stack");
    expect(stack!.findAll((node) => node.props.testID === "web-favicon-image" && typeof node.type === "string")
      .map((node) => node.props.source.uri)).toEqual([
      "https://docs.expo.dev", "https://developer.apple.com", "https://github.com",
    ].map(builtinFavicon));
  });

  for (const count of [1, 2, 3]) {
    it(`overlaps only adjacent sites in a stack of ${count}, including placeholders`, () => {
      const hosts = ["a.example.com", "b.example.com", "c.example.com"].slice(0, count);
      render(<View testID="row" style={{ flexDirection: "row" }}><FaviconStack hosts={hosts} tokens={tokens} /></View>);
      const checkLayout = () => {
        const frames = measureHostTree(byTest("row")[0]!, { width: 120 });
        expect(frames.get(byTest("web-favicon-stack")[0]!)).toMatchObject({ width: 14 + 9 * (count - 1), height: 14 });
        const icons = byTest("web-favicon-image");
        expect(icons).toHaveLength(count);
        icons.forEach((icon, index) => {
          expect(frames.get(icon)).toMatchObject({ left: 9 * index, width: 14, height: 14 });
        });
      };
      checkLayout();
      act(() => byTest("web-favicon-image").forEach((icon) => icon.props.onLoad()));
      checkLayout();
    });
  }

  it("lists each result with its site and opens it on press", () => {
    const open = vi.spyOn(Linking, "openURL");
    render(<ToolCallout data={webSearch({ query: "expo", webResults: [
      { title: "Modals – Expo Router", url: "https://docs.expo.dev/router/advanced/modals/" },
    ] })} tokens={tokens} compact expanded onExpandedChange={() => {}} />);
    const [row] = renderer!.root.findAll((node) => node.props.testID === "web-result-row" && typeof node.props.onPress === "function");
    expect(textOf(row!)).toContain("Modals – Expo Router");
    expect(textOf(row!)).toContain("docs.expo.dev/router/advanced/modals/");
    expect(row!.findAll((node) => node.props.testID === "web-result-open").length).toBeGreaterThan(0);
    expect(row!.findAll((node) => node.props.name === "ArrowUpRight").length).toBeGreaterThan(0);
    act(() => row!.props.onPress());
    expect(open).toHaveBeenCalledWith("https://docs.expo.dev/router/advanced/modals/");
  });

  for (const size of [14, 16]) {
    it(`shows a backdrop only for loaded dark tool favicons at ${size}px`, () => {
      for (const isDark of [false, true]) {
        render(<Favicon host={`site-${size}-${isDark}.example.com`} size={size} tokens={{ ...tokens, isDark }} />);
        expect(byTest("favicon-plate")).toHaveLength(0);
        act(() => byTest("web-favicon-image")[0]!.props.onLoad());
        expect(byTest("favicon-plate")).toHaveLength(isDark ? 1 : 0);
        if (isDark) expect(StyleSheet.flatten(byTest("favicon-plate")[0]!.props.style)).toMatchObject({
          backgroundColor: "#B4B8BD", borderRadius: (size + 2) / 2, width: size + 2, height: size + 2,
        });
        expect(byTest("web-favicon-image")[0]!.props.style).toMatchObject({ width: size, height: size, borderRadius: size / 2 });
        act(() => renderer!.unmount());
      }
    });
  }

  it("shows a globe while the favicon loads, the favicon once drawn, and a globe for a site without one", () => {
    render(<Favicon host="loads.example.dev" size={16} tokens={tokens} />);
    expect(byTest("web-favicon-globe")).toHaveLength(1);
    expect(byTest("web-favicon-image")[0]!.props.style).toMatchObject({ opacity: 0 });
    act(() => byTest("web-favicon-image")[0]!.props.onLoad());
    expect(byTest("web-favicon-globe")).toHaveLength(0);
    expect(byTest("web-favicon-image")[0]!.props.style).toMatchObject({ opacity: 1 });
    act(() => renderer?.unmount());

    render(<Favicon host="no-icon.example.dev" size={16} tokens={tokens} />);
    act(() => byTest("web-favicon-image")[0]!.props.onError());
    expect(byTest("web-favicon-image")).toHaveLength(0);
    const [globe] = byTest("web-favicon-globe");
    expect(globe!.findAll((node) => node.props.name === "Globe").length).toBeGreaterThan(0);
    act(() => renderer?.unmount());
    // Later rows for the same site draw the globe at once, without asking again.
    render(<Favicon host="no-icon.example.dev" size={16} tokens={tokens} />);
    expect(byTest("web-favicon-image")).toHaveLength(0);
    expect(byTest("web-favicon-globe")).toHaveLength(1);
  });

  // A search result's address is untrusted text, so a row must not ask this
  // machine or the local network for a favicon. The prose renderers already
  // hold this rule; search rows take the same `publicHost` check.
  it("draws no favicon request for a result naming this machine or the local network", () => {
    render(<ToolCallout data={webSearch({ query: "expo sheet detents", webResults: [
      { title: "Dev server", url: "http://localhost:3000/docs" }, // privacy:allow -- synthetic local address
      { title: "Router", url: "http://192.168.1.1/admin" }, // privacy:allow -- synthetic local address
      { title: "Public site", url: "https://docs.router-example.dev/router/" },
    ] })} tokens={tokens} compact />);
    // The stack names three sites, but only the public one is asked. The two
    // refused hosts keep the globe; the public one still shows it underneath
    // until its own icon draws.
    const [stack] = byTest("web-favicon-stack");
    expect(stack!.findAll((node) => node.props.testID === "web-favicon-globe" && typeof node.type === "string"))
      .toHaveLength(3);
    expect(byTest("web-favicon-image").map((node) => node.props.source.uri))
      .toEqual(["https://docs.router-example.dev/favicon.ico"]);
  });

  it("draws no favicon request for an opened address naming the local network", () => {
    render(<ToolCallout data={webSearch({ query: "http://192.168.1.1/admin" })} tokens={tokens} compact />); // privacy:allow -- synthetic local address
    // The address still opens, but its icon slot keeps the globe.
    expect(byTest("web-link-open")).toHaveLength(1);
    expect(byTest("web-favicon-image")).toHaveLength(0);
    const [globe] = byTest("web-favicon-globe");
    expect(globe!.findAll((node) => node.props.name === "Globe").length).toBeGreaterThan(0);
  });

  it("keeps the globe in the row's own flow for a host it never asks", () => {
    for (const host of ["localhost", "192.168.1.1", "nas.local", "build-host", "wiki.corp"]) { // privacy:allow -- synthetic local addresses
      render(<Favicon host={host} size={16} tokens={tokens} />);
      expect(byTest("web-favicon-image")).toHaveLength(0);
      const [globe] = byTest("web-favicon-globe");
      expect(globe!.findAll((node) => node.props.name === "Globe").length).toBeGreaterThan(0);
      // A refused host draws the globe in place, not behind an absent icon.
      expect(StyleSheet.flatten(globe!.props.style).position).toBeUndefined();
      act(() => renderer?.unmount());
    }
  });

});
