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
  readDetails: () => ({ openId: state.current, lingerId: state.linger, form: state.form }),
  useDetails: () => ({ openId: state.current, lingerId: state.linger, form: state.form }),
  useMarkerPhase: (_agentId: string, id: string) =>
    id && state.current === id ? "on" : id && state.linger === id ? "linger" : state.marker,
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
  useWorkspaceLayout: () => ({ open: vi.fn() }),
  useAgent: () => undefined, useWorkspace: () => undefined,
  useRpc: () => () => Promise.resolve(null), usePaseo: () => ({}), useSettings: () => ({ status: "loading" }),
}));
vi.mock("../../client/components/image-viewer", () => ({ ImageViewer: (props: { open: boolean }) => props.open ? React.createElement("ImageViewer", props) : null }));
vi.mock("../../client/web", async (original) => ({
  ...await original<typeof import("../../client/web")>(),
  openPreviewLayer: () => () => {},
}));
import { DisclosureHeader, type DisclosureHeaderProps } from "../../client/ui/disclosure-header";
import { PathText } from "../../client/ui/path-text";
import { CurrentMarker } from "../../client/details/current-marker";
import { useReducedMotion } from "../../client/ui/use-reduced-motion";
import { StickyStepContext, StickyStripeContext } from "../../client/details/sticky-step";
import { BlockPlacementContext, type BlockEntry } from "../../client/details/contracts";
import { buildThemeTokens, radiusV2 } from "../../client/components/theme-tokens";
import { ToolCallout, toolRowCopyItems } from "../../client/components/tool-callouts";
import { ReasoningCard } from "../../client/components/reasoning-trace";
import { TaskActivityRow } from "../../client/components/task-activity-row";
import { TaskList } from "../../client/components/task-list";
import { MarkdownView } from "../../client/components/markdown/markdown-view";
import * as toolCopy from "../../client/tools/copy";
import { classifyTool, type ToolCallView } from "../../client/tools/classify";
import { resetEnhancerPreferences, updateEnhancerPreferences } from "../../client/preferences";
import { Animated, StyleSheet } from "./helpers/rn-mock";
import { MENU } from "../../client/ui/menu/menu-model";
import { ToolbarButton, ToolbarCopyButton } from "../../client/ui/toolbar-button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tokens = buildThemeTokens({ surface0: "#ffffff", surface1: "#eeeeee", surface2: "#dddddd", border: "#cccccc",
  foreground: "#111111", foregroundMuted: "#666666", accent: "#0000ff", accentForeground: "#ffffff",
  statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
let renderer: ReturnType<typeof TestRenderer.create> | undefined;
const placement = { agentId: "agent", at: 100, kind: "tool" as const };
const wrap = (element: React.ReactElement, placed = true) => placed
  ? <BlockPlacementContext.Provider value={placement}>{element}</BlockPlacementContext.Provider> : element;
function render(element: React.ReactElement, placed = true) {
  act(() => { renderer = TestRenderer.create(wrap(element, placed), { createNodeMock: () => ({
    measureInWindow: (done: (...box: number[]) => void) => done(20, 200, 350, 28),
    addEventListener: (key: string, fn: (event: unknown) => void) => {
      if (!state.handlers.has(key)) state.handlers.set(key, new Set()); state.handlers.get(key)!.add(fn);
    },
    removeEventListener: (key: string, fn: (event: unknown) => void) => state.handlers.get(key)?.delete(fn),
    setAttribute() {}, showPopover: state.showPopover, hidePopover: state.hidePopover, style: {}, matches: () => true,
    contains: () => false,
    ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: { addEventListener() {}, removeEventListener() {}, getSelection: () => null } },
  }) }); });
  return renderer!;
}
function row() { return renderer!.root.find((node) => String(node.type) === "Pressable" && "aria-expanded" in node.props); }
function buttons(label?: string) { return renderer!.root.findAll((node) => String(node.type) === "Pressable" && (!label || node.props.accessibilityLabel === label)); }
function menuLabels() { return renderer!.root.findAll((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "menuitem").map((node) => node.props.accessibilityLabel); }
const body = () => <React.Fragment>Full output</React.Fragment>;
function header(props: Partial<DisclosureHeaderProps> = {}) {
  return <DisclosureHeader expanded={false} onToggle={vi.fn()} tokens={tokens} verb="Bash" target="npm test"
    previewKey="call:preview" previewContent={body} detailsIcon="SquareTerminal"
    copyItems={() => [{ id: "command", label: "Copy command", icon: "SquareTerminal", text: "npm test" }]} {...props} />;
}
function textOf(node: ReactTestInstance | string): string { return typeof node === "string" ? node : node.children.map(textOf).join(""); }

beforeEach(() => {
  vi.clearAllMocks(); state.handlers.clear(); state.current = null; state.linger = null; state.form = "side"; state.marker = "off"; state.reduced = false;
  (globalThis as { __rnMockOS?: string }).__rnMockOS = "ios";
  resetEnhancerPreferences(); updateEnhancerPreferences({ blockDetails: true, language: "en" });
});
afterEach(() => {
  act(() => renderer?.unmount()); renderer = undefined;
  vi.useRealTimers(); resetEnhancerPreferences(); delete (globalThis as { __rnMockOS?: string }).__rnMockOS;
});

describe("details row press zones and registration", () => {
  it.each([
    { surface: "#ffffff", foreground: "#111111", alpha: 0.06, stripeAlpha: 0.04 },
    { surface: "#181818", foreground: "#eeeeee", alpha: 0.08, stripeAlpha: 0.045 },
  ])("uses a translucent highlight over plain and striped $surface backgrounds", ({ surface, foreground, alpha, stripeAlpha }) => {
    const themed = buildThemeTokens({ surface0: surface, surface1: surface, surface2: surface, border: surface,
      foreground, foregroundMuted: foreground, accent: "#0000ff", accentForeground: "#ffffff",
      statusSuccess: "#198754", statusWarning: "#a36a00", statusDanger: "#d92d20" });
    render(header({ tokens: themed }));
    act(() => row().props.onHoverIn());
    const fill = StyleSheet.flatten(row().props.style).backgroundColor as string;
    const match = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(fill);
    expect(match).not.toBeNull();
    expect(Number(match![4])).toBe(alpha);
    const background = parseInt(surface.slice(1, 3), 16);
    const ink = Number(match![1]);
    expect(themed.row.stripe).toBe(`rgba(${ink}, ${ink}, ${ink}, ${stripeAlpha})`);
    const stripe = background * (1 - stripeAlpha) + ink * stripeAlpha;
    const composite = (base: number) => base * (1 - alpha) + ink * alpha;
    expect(Math.abs(composite(background) - background)).toBeGreaterThan(5);
    expect(Math.abs(composite(stripe) - stripe)).toBeGreaterThan(5);
    expect(composite(stripe)).not.toBe(composite(background));
  });
  it.each([false, true])("uses the footer button radius for row highlights (compact=%s)", (compact) => {
    const toggle = vi.fn();
    render(header({ compact, onToggle: toggle }));
    const expectedHeight = compact ? tokens.typography.block.rowHeight.compact : tokens.typography.block.rowHeight.desktop;
    expect(StyleSheet.flatten(row().props.style)).toMatchObject({ height: expectedHeight, borderRadius: radiusV2.block });
    act(() => row().props.onHoverIn());
    expect(StyleSheet.flatten(row().props.style)).toMatchObject({ borderRadius: radiusV2.block, backgroundColor: tokens.row.hover });
    act(() => row().props.onPressIn());
    expect(StyleSheet.flatten(row().props.style)).toMatchObject({ borderRadius: radiusV2.block, backgroundColor: tokens.row.hover });
    act(() => row().props.onPressOut());
  });
  it("registers, updates the render thunk and releases only on unmount", () => {
    render(header());
    expect(state.register).toHaveBeenCalledTimes(1);
    expect(state.register.mock.calls[0]![0]).toMatchObject({ id: "call:preview", agentId: "agent", at: 100, hasBody: true, navigable: true, mounted: true });
    act(() => renderer!.update(wrap(header({ detailsTitle: { text: "new command", mono: true }, previewContent: () => <>new output</> }))));
    const entry = state.update.mock.calls.at(-1)![0] as BlockEntry;
    expect(entry.title).toBe("new command"); expect(entry.titleMono).toBe(true);
    expect((entry.render() as React.ReactElement<{ children: string }>).props.children).toBe("new output");
    expect(state.release).not.toHaveBeenCalled();
    act(() => renderer!.unmount()); renderer = undefined;
    expect(state.release).toHaveBeenCalledTimes(1);
  });
  it.each([true, false])("opens details from the body on touch, and expands from a %s touch zone", (touch) => {
    if (!touch) (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const toggle = vi.fn(); render(header({ onToggle: toggle }));
    act(() => row().props.onPress());
    if (touch) {
      expect(state.open).toHaveBeenCalledWith("agent", "call:preview"); expect(toggle).not.toHaveBeenCalled();
    } else {
      // A pointer click expands in place; the panel opens from the menu or the hover preview.
      expect(state.open).not.toHaveBeenCalled(); expect(toggle).toHaveBeenCalledOnce(); toggle.mockClear();
    }
    const chevron = renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.testID === "details-chevron");
    expect(StyleSheet.flatten(chevron.props.style)).toMatchObject({ width: touch ? 44 : 28, top: 0, bottom: 0 });
    const event = { stopPropagation: vi.fn() };
    act(() => chevron.props.onPress(event)); expect(event.stopPropagation).toHaveBeenCalled(); expect(toggle).toHaveBeenCalledOnce();
  });
  it("routes a PathText body press and long press to its row", () => {
    render(header({ verb: "Read", target: <PathText path="/w/a.ts" tokens={tokens} /> }));
    const path = () => buttons("/w/a.ts")[0]!;
    act(() => path().props.onPress()); expect(state.open).toHaveBeenCalledWith("agent", "call:preview");
    act(() => path().props.onLongPress()); expect(menuLabels()).toEqual(["Copy command", "Open details", "Expand in timeline"]);
    expect(state.copy).not.toHaveBeenCalled();
  });
  it("marks only the path label for the web hover dashes while a pointer is over it", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    render(<PathText path="/w/a.ts" tokens={tokens} />);
    const label = () => renderer!.root.find((node) => String(node.type) === "Text" && textOf(node) === "/w/a.ts");
    const move = (event: "pointerenter" | "pointerleave", pointerType: "mouse" | "touch") => {
      act(() => state.handlers.get(event)!.forEach((fn) => fn({ pointerType, clientX: 20, clientY: 200 })));
    };
    expect(label().props.dataSet.bcpathhover).toBeUndefined();
    move("pointerenter", "touch");
    expect(label().props.dataSet.bcpathhover).toBeUndefined();
    move("pointerenter", "mouse");
    expect(label().props.dataSet).toMatchObject({ pmono: "", bcpathhover: "" });
    expect(StyleSheet.flatten(label().props.style).textDecorationLine).toBeUndefined();
    move("pointerleave", "mouse");
    expect(label().props.dataSet.bcpathhover).toBeUndefined();
  });
  it("gives an inert row only a 120 ms press and Copy title", () => {
    vi.useFakeTimers(); const toggle = vi.fn(); render(header({ inert: true, onToggle: toggle, detailsTitle: "No output" }));
    expect(buttons().some((node) => node.props.testID === "details-chevron")).toBe(false);
    act(() => row().props.onPress());
    expect(state.open).not.toHaveBeenCalled(); expect(toggle).not.toHaveBeenCalled();
    expect(StyleSheet.flatten(row().props.style).backgroundColor).toBe(tokens.row.hover);
    act(() => { vi.advanceTimersByTime(120); }); expect(StyleSheet.flatten(row().props.style).backgroundColor).toBeUndefined();
    expect(state.register.mock.calls[0]![0]).toMatchObject({ hasBody: false, navigable: false });
    act(() => row().props.onLongPress()); expect(menuLabels()).toEqual(["Copy title"]);
  });
  it("expands on every pointer click, Cmd/Ctrl and the panel's current row included", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const toggle = vi.fn(); render(header({ onToggle: toggle }));
    expect(row().props.dataSet).toEqual({ bcworkdetails: "call:preview" });
    act(() => row().props.onPress({ nativeEvent: { metaKey: true } })); expect(toggle).toHaveBeenCalledOnce();
    act(() => row().props.onPress({ nativeEvent: { ctrlKey: true } })); expect(toggle).toHaveBeenCalledTimes(2);
    // Opened on purpose from the menu, the panel marks this row; a click on it expands, the panel stays.
    act(() => row().props.onLongPress()); act(() => buttons("Open details")[0]!.props.onPress());
    // Under a pointer the menu docks the panel at the side, as the hover's "Open in panel" does.
    expect(state.open).toHaveBeenCalledWith("agent", "call:preview", { form: "side" });
    act(() => { state.current = "call:preview"; renderer!.update(wrap(header({ onToggle: toggle }))); });
    act(() => row().props.onPress()); expect(toggle).toHaveBeenCalledTimes(3);
    expect(state.close).not.toHaveBeenCalled(); expect(state.open).toHaveBeenCalledOnce();
  });
  it.each(["flag off", "no placement"])("preserves the legacy toggle for %s", (mode) => {
    if (mode === "flag off") updateEnhancerPreferences({ blockDetails: false });
    const toggle = vi.fn(); render(header({ onToggle: toggle }), mode !== "no placement");
    act(() => row().props.onPress()); expect(toggle).toHaveBeenCalledOnce();
    expect(state.register).not.toHaveBeenCalled(); expect(state.open).not.toHaveBeenCalled();
    expect(buttons().some((node) => node.props.testID === "details-chevron")).toBe(false);
  });
  it("cancels a long press at 10 px and keeps the row pressed while its menu is open", () => {
    render(header()); expect(row().props.delayLongPress).toBe(500);
    act(() => row().props.onTouchStart({ nativeEvent: { pageX: 50, pageY: 200 } }));
    act(() => row().props.onTouchMove({ nativeEvent: { pageX: 50, pageY: 210 } }));
    act(() => row().props.onLongPress()); expect(menuLabels()).toEqual([]);
    act(() => row().props.onTouchStart({ nativeEvent: { pageX: 50, pageY: 200 } }));
    act(() => row().props.onLongPress()); expect(menuLabels()).toHaveLength(3);
    // The plugin's one menu (the task board's): 6 pt rounded rows, a fill under the hovered one.
    const item = buttons("Copy command")[0]!;
    expect(StyleSheet.flatten(item.props.style).borderRadius).toBe(MENU.rowRadius);
    act(() => item.props.onHoverIn());
    expect(StyleSheet.flatten(buttons("Copy command")[0]!.props.style).backgroundColor).not.toBe("transparent");
    expect(StyleSheet.flatten(row().props.style).backgroundColor).toBe(tokens.row.hover);
    expect(renderer!.root.findByType("Modal" as never).props.animationType).toBe("none");
    act(() => buttons("Close menu")[0]!.props.onPress());
    expect(menuLabels()).toEqual([]);
  });
  it("opens the same top-layer menu on right click and releases its listener", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web"; render(header());
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    act(() => state.handlers.get("contextmenu")!.forEach((fn) => fn(event)));
    expect(event.preventDefault).toHaveBeenCalled(); expect(state.showPopover).toHaveBeenCalledOnce();
    expect(menuLabels()).toEqual(["Copy command", "Open details", "Expand in timeline"]);
    act(() => renderer!.unmount()); renderer = undefined;
    expect(state.hidePopover).toHaveBeenCalledOnce();
    expect(state.handlers.get("contextmenu")!.size).toBe(0);
  });
  it("copies the requested item and expands a folded row or collapses an opened one", async () => {
    const toggle = vi.fn(); render(header({ onToggle: toggle }));
    act(() => row().props.onLongPress());
    await act(async () => buttons("Copy command")[0]!.props.onPress()); expect(state.copy).toHaveBeenCalledWith("npm test");
    act(() => row().props.onLongPress()); act(() => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "menuitem" && node.props.accessibilityLabel === "Expand in timeline").props.onPress()); expect(toggle).toHaveBeenCalledOnce();
    act(() => renderer!.update(wrap(header({ expanded: true, onToggle: toggle }))));
    act(() => row().props.onLongPress()); expect(buttons("Expand in timeline")).toHaveLength(0);
    act(() => renderer!.root.find((node) => String(node.type) === "Pressable" && node.props.accessibilityRole === "menuitem" && node.props.accessibilityLabel === "Collapse in timeline").props.onPress()); expect(toggle).toHaveBeenCalledTimes(2);
  });
});

const call = (name: string, detail: Record<string, unknown>) => classifyTool({ name, status: "completed", detail });
const fixtures: Array<[string, ToolCallView, string[]]> = [
  ["Bash", call("Bash", { type: "shell", command: "npm test", output: "done" }), ["Copy command", "Copy output", "Copy command and output"]],
  ["Read", call("Read", { type: "read", filePath: "/w/a.ts", content: "const x = 1;" }), ["Copy path", "Copy file content"]],
  ["Edit", call("Edit", { type: "edit", filePath: "/w/a.ts", oldString: "old", newString: "new", diff: "@@ -1 +1 @@\n-old\n+new" }), ["Copy path", "Copy patch", "Copy new content"]],
  ["Search", call("Grep", { type: "search", query: "needle", annotations: ["found it"], filePaths: ["/w/a.ts"] }), ["Copy query", "Copy summary", "Copy file list"]],
  ["Fetch", call("Fetch", { type: "fetch", url: "https://example.com", result: "result text" }), ["Copy URL", "Copy result"]],
  ["MCP", call("mcp__server__tool", { type: "mcp", server: "server", tool: "tool", arguments: { x: 1 }, result: "result text" }), ["Copy result", "Copy arguments"]],
  ["worktree", call("worktree_setup", { type: "worktree_setup", worktreePath: "/w/tree", commands: [], log: "setup log" }), ["Copy path", "Copy log"]],
  ["sub-agent", call("Task", { type: "sub_agent", description: "Explore", prompt: "Find the target", log: "found target", subAgentType: "explore" }), ["Copy description", "Copy prompt", "Copy log"]],
  ["thought tool", call("Thinking", { type: "thinking", content: "A sufficiently long thought to explain what this operation is about and how we should proceed." }), ["Copy"]],
  ["plan", call("plan", { type: "plan", text: "A plan with several steps to carry out in the new implementation.\nSecond step in this plan." }), ["Copy"]],
  ["plain text", call("message", { type: "plain_text", text: "A sufficiently long message to explain what this operation is about and how we should proceed." }), ["Copy"]],
  ["question", classifyTool({ name: "ask_user_question", status: "completed", detail: { type: "plain_text", text: "Selected A" }, questionData: {
    questions: [{ question: "Choose?", options: ["A", "B"] }], answers: { "0": ["A"] },
  } }), ["Copy result", "Copy arguments"]],
];
describe("tool menu copy order", () => {
  it("uses the copy icon for a search query", () => {
    expect(toolRowCopyItems(fixtures[3]![1], (path) => path)[0]).toMatchObject({ id: "query", icon: "Copy" });
  });
  it("keeps a step number in the same hover and press area as the tool row", () => {
    const data = fixtures[0]![1];
    render(<ToolCallout data={data} tokens={tokens} leading={{ width: 24, content: <React.Fragment>12</React.Fragment> }} />, false);
    expect(textOf(row())).toContain("12");
    expect(StyleSheet.flatten(row().props.style)).toMatchObject({ marginHorizontal: -12, paddingHorizontal: 12 });
    act(() => row().props.onHoverIn());
    expect(StyleSheet.flatten(row().props.style).backgroundColor).toBe(tokens.row.hover);
    act(() => row().props.onPress());
    expect(row().props.accessibilityState).toEqual({ expanded: true });
    expect(textOf(row())).toContain("12");
    act(() => row().props.onPress());
    expect(row().props.accessibilityState).toEqual({ expanded: false });
  });
  it.each([["sidebar", { left: 16, right: 12 }], ["floating", undefined]] as const)(
    "overlays desktop %s step actions at the cell edge and reveals them on hover or focus", (_form, cellInsets) => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    const copy = vi.fn();
    const stripe = "rgba(17, 17, 17, 0.04)";
    const leading = { width: 24, content: <React.Fragment>12</React.Fragment> };
    render(<StickyStepContext.Provider value={{ cellInsets }}>
      <StickyStripeContext.Provider value={stripe}>
        {header({ leading, actions: <ToolbarButton icon="Copy" tokens={tokens} label="Copy command" onPress={copy} /> })}
      </StickyStripeContext.Provider>
    </StickyStepContext.Provider>, false);
    const actions = () => row().find((node) => String(node.type) === "View" && node.props.testID === "timeline-row-actions");
    const backdrop = () => actions().findAll((node) => String(node.type) === "View" && node.props.testID === "row-action-fade");
    expect(StyleSheet.flatten(actions().props.style)).toMatchObject({ position: "absolute", right: 0, opacity: 0 });
    expect(StyleSheet.flatten(actions().props.style).backgroundColor).toBeUndefined();
    expect(actions().props.pointerEvents).toBe("none");
    expect(backdrop()).toHaveLength(0);
    act(() => state.handlers.get("pointerenter")?.forEach((handler) => handler({ pointerType: "mouse" })));
    expect(actions().props.pointerEvents).toBe("auto");
    expect(backdrop()[0]!.props.pointerEvents).toBe("none");
    expect(StyleSheet.flatten(backdrop()[0]!.props.style)).toMatchObject({
      maskImage: "linear-gradient(to right, transparent, black 20px)",
      backgroundImage: `linear-gradient(${tokens.row.hover}, ${tokens.row.hover}), linear-gradient(${stripe}, ${stripe})`,
    });
    act(() => buttons("Copy command")[0]!.props.onPress({ stopPropagation() {} }));
    expect(copy).toHaveBeenCalledOnce();
    act(() => state.handlers.get("pointerleave")?.forEach((handler) => handler({ pointerType: "mouse" })));
    expect(actions().props.pointerEvents).toBe("none");
    act(() => actions().props.onFocus({ target: { matches: () => true } }));
    expect(actions().props.pointerEvents).toBe("auto");
    act(() => actions().props.onBlur());
    expect(actions().props.pointerEvents).toBe("none");
  });
  it("prepares hidden touch copies only on demand, retaining expanded actions", () => {
    const data = fixtures[0]![1];
    const plan = vi.spyOn(toolCopy, "toolCopyPlan");
    try {
      render(<ToolCallout timelineCard data={data} tokens={tokens} previewKey="lazy:preview" />);
      expect(plan).not.toHaveBeenCalled();
      act(() => row().props.onLongPress());
      expect(menuLabels()).toContain("Copy command and output");
      expect(plan).toHaveBeenCalled();
      act(() => renderer!.update(wrap(<ToolCallout expanded timelineCard data={data} tokens={tokens} previewKey="lazy:preview" />)));
      expect(renderer!.root.findAllByType(ToolbarCopyButton).length).toBeGreaterThan(0);
    } finally { plan.mockRestore(); }
  });
  it.each(fixtures)("renders %s copies in design order", (_name, data, expected) => {
    render(<ToolCallout data={data} tokens={tokens} previewKey="tool:preview" />);
    act(() => row().props.onLongPress());
    expect(menuLabels()).toEqual([...expected, "Open details", "Expand in timeline"]);
  });
  it("adds send-agent prompt first and gives create-agent only its prompt", () => {
    const base = fixtures[5]![1];
    const send = { ...base, tool: "paseo", paseo: { tool: "send_agent_prompt", sendAgentPrompt: {
      prompt: "Fix the bug", result: { sent: true }, arguments: { agentId: "target" },
    } } } as unknown as ToolCallView;
    const create = { ...base, tool: "paseo", paseo: { tool: "create_agent", createAgent: { initialPrompt: "Build the feature" } } } as unknown as ToolCallView;
    expect(toolRowCopyItems(send, (path) => path).map((item) => item.label)).toEqual(["Copy prompt", "Copy result", "Copy arguments"]);
    expect(toolRowCopyItems(create, (path) => path)).toEqual([{ id: "prompt", label: "Copy prompt", icon: "FileText", text: "Build the feature" }]);
  });
  it.each([
    ["send_agent_prompt", { agentId: "target", prompt: "Fix the bug" }, { success: true, disposition: "turn_started", status: "running" }, ["Copy prompt", "Copy result", "Copy arguments"]],
    ["create_agent", { title: "Reviewer", provider: "codex", initialPrompt: "Review this feature" }, { agentId: "target" }, ["Copy prompt"]],
  ] as const)("renders Paseo %s menu", (name, input, output, labels) => {
    const data = classifyTool({ name: `paseo.${name}`, status: "completed", detail: { type: "unknown", input, output } });
    render(<ToolCallout data={data} tokens={tokens} previewKey="paseo:preview" />);
    act(() => row().props.onLongPress());
    expect(menuLabels()).toEqual([...labels, "Open details", "Expand in timeline"]);
  });
  it("opens an image viewer from its path and puts View image first after the copies", () => {
    const data = call("Read", { type: "read", filePath: "/w/screen.png" });
    render(<ToolCallout data={data} tokens={tokens} previewKey="image:preview" imageFile={{ dataUri: "data:image/png;base64,AA", width: 1440, height: 900, bytes: 219136, error: null }} />);
    act(() => buttons("/w/screen.png")[0]!.props.onPress());
    expect(state.open).not.toHaveBeenCalled();
    expect(row().props["aria-expanded"]).toBe(false);
    expect(renderer!.root.findAllByType("ImageViewer" as never)).toHaveLength(1);
    act(() => row().props.onLongPress()); expect(menuLabels().slice(-3)).toEqual(["View image", "Open details", "Expand in timeline"]);
    expect(textOf(renderer!.root)).toContain("1440 × 900 · PNG · 214 KB");
  });
  it("opens grouped file details from the row body on touch", () => {
    const read = call("Read", { type: "read", filePath: "/w/log.txt", content: "content" });
    render(<ToolCallout data={read} groupCalls={[read, read]} tokens={tokens} previewKey="file:group" />);
    act(() => row().props.onPress());
    expect(state.open).toHaveBeenCalledWith("agent", "file:group");
  });

  it("opens the image viewer from the row body on touch", () => {
    const read = call("Read", { type: "read", filePath: "/w/screen.png" });
    render(<ToolCallout data={read} tokens={tokens} previewKey="image:row" imageFile={{ dataUri: "data:image/png;base64,AA", width: 10, height: 10, bytes: 50, error: null }} />);
    act(() => row().props.onPress());
    expect(renderer!.root.findAllByType("ImageViewer" as never)).toHaveLength(1);
  });

  it("registers only the merged head and copies the head's command", () => {
    const head = fixtures[0]![1]; render(<ToolCallout data={head} groupCalls={[head, head]} tokens={tokens} previewKey="merged:preview" />);
    expect(state.register).toHaveBeenCalledTimes(1);
    act(() => row().props.onLongPress()); expect(menuLabels()).toEqual(["Copy command", "Copy output", "Copy command and output", "Open details", "Expand in timeline"]);
  });
});

const todo = { id: "todo", phaseName: "Checklist Progress", tasks: [{ id: "t", title: "Fix the bug", status: "pending" as const, phase: "" }] };
describe("other detail callers", () => {
  it.each([
    { exitCode: 0, timelineCard: false, codeText: null },
    { exitCode: 2, timelineCard: false, codeText: "2" },
    { exitCode: 0, timelineCard: true, codeText: null },
    { exitCode: 2, timelineCard: true, codeText: "2" },
  ])("renders exit $exitCode on the row (timelineCard=$timelineCard)", ({ exitCode, timelineCard, codeText }) => {
    const data = call("Bash", { type: "shell", command: "npm test", output: "done", exitCode, durationMs: 1200 });
    const leading = timelineCard ? undefined : { width: 24, content: <>12</> };
    render(<ToolCallout data={data} tokens={tokens} leading={leading} timelineCard={timelineCard} />, false);
    const rendered = textOf(row());
    expect(rendered).toContain("1.2s");
    expect(rendered).not.toMatch(/[✓✗]/);
    const xIcons = row().findAll((node) => typeof node.type === "string" && node.props.name === "X" && node.props.color === tokens.danger);
    if (codeText) {
      expect(xIcons).toHaveLength(1);
      expect(rendered.endsWith(codeText)).toBe(true);
    } else {
      expect(xIcons).toHaveLength(0);
    }
    expect(row().props.accessibilityLabel).toContain(`exit ${exitCode}`);
  });

  it.each([false, true])("marks errors without an exit code (timelineCard=%s)", (timelineCard) => {
    const data = classifyTool({
      name: "Read", status: "failed", error: "File not found",
      detail: { type: "read", filePath: "/w/missing.txt" },
    });
    const leading = timelineCard ? undefined : { width: 24, content: <>12</> };
    render(<ToolCallout data={data} tokens={tokens} leading={leading} timelineCard={timelineCard} />, false);
    expect(textOf(row())).not.toContain("✗");
    expect(row().findAll((node) => typeof node.type === "string" && node.props.name === "X" && node.props.color === tokens.danger)).toHaveLength(1);
  });

  it.each([
    ["completed", "Background command \"Build project\" completed (exit code 0)", "命令已完成"],
    ["failed", "Agent \"Review project\" failed: error", "子任务失败"],
    ["canceled", "Background task \"Run checks\" stopped", "任务已停止"],
  ])("localizes task notification %s while keeping its subject", (status, label, translated) => {
    const data = classifyTool({ name: "task_notification", status, detail: { type: "plain_text", label, text: label } });
    const original = data.activity!.target;
    render(<ToolCallout data={data} tokens={tokens} />);
    const header = () => renderer!.root.findByType(DisclosureHeader).props;
    expect(header().verb).toBe(data.activity!.verb);
    act(() => updateEnhancerPreferences({ language: "zh" }));
    expect(header().verb).toBe(translated);
    expect(header().target).toBe(original);
    act(() => updateEnhancerPreferences({ language: "en" }));
    expect(header().verb).toBe(data.activity!.verb);
  });
  it("localizes an artifact row without interpreting its title", () => {
    const data = classifyTool({ name: "Artifact", status: "completed", detail: { type: "unknown", input: { title: "Demo" } } });
    render(<ToolCallout data={data} tokens={tokens} />);
    act(() => updateEnhancerPreferences({ language: "zh" }));
    expect(renderer!.root.findByType(DisclosureHeader).props).toMatchObject({ verb: "作品", target: "Demo" });
    act(() => updateEnhancerPreferences({ language: "en" }));
  });
  it("localizes a plugin-generated tool activity without translating its target", () => {
    const data = classifyTool({ name: "ToolSearch", status: "running", detail: { type: "unknown", input: { query: "Search tools" } } });
    updateEnhancerPreferences({ language: "zh" });
    render(<ToolCallout data={data} tokens={tokens} />);
    const header = renderer!.root.findByType(DisclosureHeader).props;
    expect(header.verb).toBe("搜索工具");
    expect(header.target).toBe("Search tools");
  });
  it.each([false, true])("localizes compaction on the row and reacts to language changes (compact=%s)", (compact) => {
    const data = classifyTool({ name: "compaction", status: "completed", detail: { type: "compaction", trigger: "manual", preTokens: 972610 } });
    render(<ToolCallout data={data} tokens={tokens} compact={compact} />);
    const header = () => renderer!.root.findByType(DisclosureHeader).props;
    expect(header().verb).toBe("Compacted context");
    expect(header().meta).toEqual(["manual", "from 973K tokens"]);
    act(() => updateEnhancerPreferences({ language: "zh" }));
    expect(header().verb).toBe("已压缩上下文");
    expect(header().meta).toEqual(["手动", "压缩前 973K tokens"]);
    expect(header().accessibilityLabel).toBe("已压缩上下文 手动 压缩前 973K tokens");
    expect(header().detailsTitle.text).toBe("已压缩上下文");
    act(() => renderer!.update(wrap(<ToolCallout data={classifyTool({ name: "compaction", status: "running", detail: { type: "compaction" } })} tokens={tokens} compact={compact} />)));
    expect(header().verb).toBe("正在压缩上下文");
    act(() => updateEnhancerPreferences({ language: "en" }));
    expect(header().verb).toBe("Compacting context");
  });
  it("draws a compaction row as a bare indicator with no card surface or hover actions", () => {
    const data = classifyTool({ name: "compaction", status: "completed", detail: { type: "compaction", preTokens: 972610 } });
    render(<ToolCallout timelineCard data={data} tokens={tokens} />);
    const header = renderer!.root.findByType(DisclosureHeader).props;
    expect(header).toMatchObject({ card: false, indicator: true, inert: true, actions: undefined });
    expect(renderer!.root.findAllByProps({ testID: "timeline-row-actions" })).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "View" &&
      StyleSheet.flatten(node.props.style)?.backgroundColor === tokens.v2.surfaceCode)).toHaveLength(0);
  });
  it("registers a thought and its Copy item", () => {
    render(<ReasoningCard segmentation={{ kind: "prose", body: "Long thought ".repeat(20) }} streaming={false} durationMs={2000}
      expanded={false} onToggle={() => {}} tokens={tokens} storeKey="thought" copyText="Full thought" />);
    act(() => row().props.onLongPress()); expect(menuLabels()).toEqual(["Copy", "Open details", "Expand in timeline"]);
    expect(state.register.mock.calls[0]![0].copies()[0].text).toBe("Full thought");
  });
  it("draws a finished thought's verb and step count in the reader's language", () => {
    updateEnhancerPreferences({ language: "zh" });
    render(<ReasoningCard segmentation={{ kind: "sections", steps: 3, sections: [{ title: "Look", body: "a" }, { title: "Fix", body: "b" }, { title: "Test", body: "c" }] } as never}
      streaming={false} durationMs={12_000} expanded={false} onToggle={() => {}} tokens={tokens} storeKey="thought-zh" copyText="Full thought" />);
    const drawn = renderer!.root.findAll((node) => String(node.type) === "Text").map(textOf);
    expect(drawn).toContain("思考");
    expect(drawn.some((text) => text.startsWith("3 步"))).toBe(true);
    expect(drawn).not.toContain("Thought");
    expect(state.register.mock.calls[0]![0].subtitle).toEqual(["已完成", "3 步", "12s"]);
    expect(state.register.mock.calls[0]![0].title).toBe("思考");
  });
  it.each(["simple", "standard"] as const)("folds Tasks at %s and wraps every title on switching to detailed", (timelineLevel) => {
    updateEnhancerPreferences({ timelineLevel });
    const tasks = [...todo.tasks, { ...todo.tasks[0]!, id: "other", title: "Verify the change" }];
    render(<TaskList data={{ ...todo, tasks }} tokens={tokens} />);
    const titles = () => renderer!.root.findAll((node) => String(node.type) === "Text" && /^\d+\. /.test(textOf(node)));
    expect(titles()).toHaveLength(0);
    act(() => renderer!.root.findByProps({ testID: "details-chevron" }).props.onPress({ stopPropagation() {} }));
    expect(titles().map((title) => title.props.numberOfLines)).toEqual([1, 1]);
    act(() => titles()[0]!.props.onPress());
    act(() => updateEnhancerPreferences({ timelineLevel: "detailed" }));
    expect(titles().map((title) => title.props.numberOfLines)).toEqual([0, 0]);
    act(() => titles()[0]!.props.onPress());
    expect(titles().map((title) => title.props.numberOfLines)).toEqual([1, 0]);
    act(() => updateEnhancerPreferences({ timelineLevel }));
    expect(titles()).toHaveLength(0);
  });
  it("lets a folded checklist open without the details panel", () => {
    updateEnhancerPreferences({ blockDetails: false, timelineLevel: "standard" });
    render(<TaskList data={todo} tokens={tokens} />);
    const titles = () => renderer!.root.findAll((node) => String(node.type) === "Text" && textOf(node) === "1. Fix the bug");
    expect(titles()).toHaveLength(0);
    act(() => buttons().find((node) => node.props.accessibilityState?.expanded === false)!.props.onPress());
    expect(titles()).toHaveLength(1);
  });
  it("registers a todo checklist and copies its plain checklist", () => {
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    render(<TaskList data={todo} tokens={tokens} />);
    const entry = state.register.mock.calls[0]![0] as BlockEntry;
    expect(entry.kind).toBe("todo"); expect(entry.copies()[0]!.text).toBe("- [ ] Fix the bug");
    act(() => row().props.onLongPress()); expect(menuLabels()).toEqual(["Copy", "Open details", "Collapse in timeline"]);
  });
  it.each([false, true])("shows checklist progress when details are enabled (compact=%s)", (compact) => {
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    const tasks = ["Read", "Build", "Check", "Report"].map((title, index) => ({
      id: String(index), title, phase: "", status: index === 0 ? "completed" as const : "pending" as const,
    }));
    render(<TaskList data={{ ...todo, tasks }} tokens={tokens} compact={compact} />);
    const progress = () => renderer!.root.findAll((node) => node.props.accessibilityRole === "progressbar");
    const headerOrder = () => row().findAll((node) =>
      (String(node.type) === "Text" && ["Tasks", "1/4", "4/4", "All done"].includes(textOf(node))) ||
      (String(node.type) === "View" && (
        node.props.accessibilityRole === "progressbar" || node.props.name === "CircleCheck" ||
        (node.children.length === 0 && StyleSheet.flatten(node.props.style)?.flex === 1)
      ))
    ).map((node) => textOf(node) || node.props.accessibilityRole || node.props.name || "spacer");
    expect(progress()[0]!.props.accessibilityValue).toEqual({ min: 0, max: 4, now: 1 });
    expect(headerOrder()).toEqual(["Tasks", "spacer", "1/4", "progressbar"]);
    const chevron = renderer!.root.find((node) => node.props.testID === "details-chevron");
    act(() => chevron.props.onPress({ stopPropagation() {} }));
    expect(progress()[0]!.props.accessibilityValue.now).toBe(1);
    act(() => renderer!.update(wrap(<TaskList data={{ ...todo, tasks: tasks.map((task) => ({ ...task, status: "completed" })) }} tokens={tokens} compact={compact} />)));
    expect(progress()).toHaveLength(0);
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.name === "CircleCheck" && node.props.color === tokens.success)).toHaveLength(1);
    expect(headerOrder()).toEqual(["Tasks", "spacer", "4/4", "CircleCheck"]);
  });
  it("opens the checklist row menu from a task title instead of the old press preview", () => {
    updateEnhancerPreferences({ timelineLevel: "detailed" });
    render(<TaskList data={todo} tokens={tokens} />);
    const title = renderer!.root.find((node) => String(node.type) === "Text" && node.props.onLongPress && textOf(node) === "1. Fix the bug");
    expect(title.props.delayLongPress).toBe(500);
    act(() => title.props.onLongPress());
    expect(menuLabels()).toEqual(["Copy", "Open details", "Collapse in timeline"]);
    expect(StyleSheet.flatten(row().props.style).backgroundColor).toBe(tokens.row.hover);
    expect(renderer!.root.findAll((node) => node.props.testID === "hover-preview")).toHaveLength(0);
  });
  it("keeps a task activity key stable across data updates", () => {
    render(<TaskActivityRow activities={[{ type: "added", task: "Fix the bug" }]} data={todo} tokens={tokens} />);
    const id = state.register.mock.calls[0]![0].id;
    act(() => renderer!.update(wrap(<TaskActivityRow activities={[{ type: "completed", task: "Fix the bug" }]} data={todo} tokens={tokens} />)));
    expect(state.register).toHaveBeenCalledOnce(); expect(state.update.mock.calls.at(-1)![0].id).toBe(id);
    act(() => row().props.onLongPress()); expect(menuLabels()).toEqual(["Copy", "Open details", "Expand in timeline"]);
  });
  it("opens a touch Markdown block at full detent, outside navigation", () => {
    render(<MarkdownView text={'```markdown\n# Title\n```'} tokens={tokens} variant="document" />);
    const entry = state.register.mock.calls[0]![0] as BlockEntry;
    expect(entry.kind).toBe("code"); expect(entry.navigable).toBe(false); expect(entry.copies()).toEqual([{ id: "code", label: "Copy code", icon: "Code", text: "# Title" }]);
    act(() => buttons("Open Markdown in a window")[0]!.props.onPress());
    expect(state.open).toHaveBeenCalledWith("agent", entry.id, { detent: "full", navigable: false });
  });
  it("keeps pop and maximize for a desktop code block with details enabled", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    render(<MarkdownView text={'```markdown\n# Desktop\n```'} tokens={tokens} variant="document" />);
    act(() => buttons("Open Markdown in a window")[0]!.props.onPress());
    expect(state.open).not.toHaveBeenCalled();
    expect(renderer!.root.findAll((node) => String(node.type) === "View" && node.props.testID === "hover-preview")).toHaveLength(1);
    expect(buttons("Close preview")).toHaveLength(1);
  });

});

describe("current marker", () => {
  it("keeps a highlighted row's action centered on a translucent hover fill", () => {
    (globalThis as { __rnMockOS?: string }).__rnMockOS = "web";
    state.current = "call:preview"; state.marker = "on";
    render(header({ actionsActive: true, actions: <ToolbarCopyButton text="npm test" label="Copy command" tokens={tokens} /> }));
    const button = buttons("Copy command")[0]!;
    let overlay = button.parent;
    while (overlay && StyleSheet.flatten(overlay.props.style).flexDirection !== "row") overlay = overlay.parent;
    expect(overlay).not.toBeNull();
    expect(StyleSheet.flatten(overlay!.props.style)).toMatchObject({ flexDirection: "row", alignItems: "center" });
    expect(StyleSheet.flatten(overlay!.props.style).backgroundColor).toBeUndefined();
    act(() => button.props.onHoverIn());
    const look = StyleSheet.flatten(button.props.style);
    expect(look).toMatchObject({ width: 24, height: 24, alignItems: "center", justifyContent: "center" });
    expect(look.borderRadius).toBe(6);
    expect(look.backgroundColor).toMatch(/^rgba\(/);
  });
  it.each([[false, 200], [true, 120]] as const)("mounts only on selection and preserves close, fade and reopening (reduced=%s)", (reduced, duration) => {
    vi.useFakeTimers(); state.reduced = reduced;
    const timing = vi.spyOn(Animated, "timing");
    render(header());
    const instances = () => renderer!.root.findAllByType(CurrentMarker);
    const painted = () => renderer!.root.findAll((node) => String(node.type) === "Animated.View" && node.props.testID === "details-current-marker");
    expect(instances()).toHaveLength(0);
    act(() => { state.current = "call:preview"; state.marker = "on"; renderer!.update(wrap(header())); });
    expect(instances()).toHaveLength(1);
    const instance = instances()[0];
    expect(painted()).toHaveLength(1);
    expect(StyleSheet.flatten(painted()[0]!.props.style).borderRadius).toBe(radiusV2.block);
    act(() => { state.current = null; state.linger = "call:preview"; state.marker = "linger"; renderer!.update(wrap(header())); });
    expect(painted()).toHaveLength(1);
    expect(timing).not.toHaveBeenCalled();
    act(() => { state.linger = null; state.marker = "off"; renderer!.update(wrap(header())); });
    expect(instances()[0]).toBe(instance);
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 0, duration }));
    act(() => { vi.advanceTimersByTime(duration - 1); });
    expect(painted()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(painted()).toHaveLength(0);
    expect(instances()[0]).toBe(instance);
    act(() => { state.current = "call:preview"; state.marker = "on"; renderer!.update(wrap(header())); });
    expect(instances()[0]).toBe(instance);
    expect(painted()).toHaveLength(1);
    act(() => renderer!.unmount()); renderer = undefined;
    expect(state.release).toHaveBeenCalledOnce();
    timing.mockRestore();
  });

  it("does not initialize animation preferences until the row is selected", () => {
    render(<CurrentMarker agentId="agent" id="row" tokens={tokens} radius={14} />);
    expect(renderer!.toJSON()).toBeNull();
    expect(useReducedMotion).not.toHaveBeenCalled();
    act(() => { state.marker = "on"; renderer!.update(wrap(<CurrentMarker agentId="agent" id="row" tokens={tokens} radius={14} />)); });
    expect(renderer!.root.findAllByProps({ testID: "details-current-marker" })).not.toHaveLength(0);
    expect(useReducedMotion).toHaveBeenCalled();
  });

  it("keeps on and linger, then fades for 200 ms on off", () => {
    vi.useFakeTimers(); state.marker = "on";
    const timing = vi.spyOn(Animated, "timing");
    render(<CurrentMarker agentId="agent" id="row" tokens={tokens} radius={14} />);
    const marker = () => renderer!.root.findAll((node) => String(node.type) === "Animated.View" && node.props.testID === "details-current-marker");
    expect(marker()).toHaveLength(1); expect(StyleSheet.flatten(marker()[0]!.props.style)).toMatchObject({ backgroundColor: "#e6e6ff", borderRadius: 14 });
    act(() => { state.marker = "linger"; renderer!.update(wrap(<CurrentMarker agentId="agent" id="row" tokens={tokens} radius={14} />)); });
    expect(marker()).toHaveLength(1); expect(timing).not.toHaveBeenCalled();
    act(() => { state.marker = "off"; renderer!.update(wrap(<CurrentMarker agentId="agent" id="row" tokens={tokens} radius={14} />)); });
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: 200, toValue: 0 }));
    act(() => { vi.advanceTimersByTime(199); }); expect(marker()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); }); expect(marker()).toHaveLength(0); timing.mockRestore();
  });
});
