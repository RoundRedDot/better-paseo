vi.mock("../../client/state/home-directory", () => ({ useHomeDirectory: () => "/Users/dev" }));
import React from "react";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", async () => import("./helpers/rn-mock"));
const hover = vi.hoisted(() => new Map<string, () => void>());
const contextMenus = vi.hoisted(() => new Map<string, (point: { x: number; y: number }) => void>());
const actions = vi.hoisted(() => ({ copy: vi.fn(), reveal: vi.fn(async () => ({ error: null })) }));
const hosts = vi.hoisted(() => ({ current: [] as Array<{ serverId: string; label: string; status: string }> }));
const hostClients = vi.hoisted(() => ({ calls: [] as string[], byHost: new Map<string, unknown>() }));
const detailReads = vi.hoisted(() => ({ firstPrompt: vi.fn(), lastMessage: vi.fn(), human: vi.fn(), session: vi.fn(), subagent: vi.fn(), todo: vi.fn() }));
vi.mock("../../client/web", async (original) => ({
  ...await original<object>(),
  bindContextMenu: (node: { props: { testID?: string } } | null, open: (point: { x: number; y: number }) => void) => {
    const id = node?.props.testID;
    if (id) contextMenus.set(id, open);
    return () => { if (id) contextMenus.delete(id); };
  },
  bindRowHover: (node: { props: { testID?: string } } | null, enter: () => void) => {
    const id = node?.props.testID;
    if (id) hover.set(id, enter);
    return () => { if (id) hover.delete(id); };
  },
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => actions.reveal,
  usePaseo: () => ({}),
  useSettings: () => ({ status: "loading" }),
  useHosts: () => hosts.current,
  getPaseoClient: (serverId: string) => {
    hostClients.calls.push(serverId);
    const client = hostClients.byHost.get(serverId);
    if (!client) throw new Error(`Host ${serverId} is not available`);
    return client;
  },
}));
// Node has no matchMedia, which reads as touch and hides Open folder; these are mouse sidebars.
vi.mock("../../client/ui/use-input-capabilities", async (original) => ({
  ...await original<object>(),
  useInputCapabilities: () => ({ hover: true, touch: false, compact: false, native: false }),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    Icon: (props: Record<string, unknown>) => React.createElement("Icon", props),
    TextInput: rn.TextInput,
    ScrollView: rn.ScrollView,
    copyText: actions.copy,
    useToast: () => ({ show() {}, error() {} }),
  };
});
vi.mock("../../client/components/markdown/markdown-view", () => ({ MarkdownView: () => null }));
vi.mock("../../client/tasks/data/first-prompt", () => ({
  useFirstPrompt: (api: unknown, id: string, auto: boolean) => {
    detailReads.firstPrompt(api, id, auto);
    return auto ? { prompt: { state: "ready", text: "Prompt" }, load() {} } : { prompt: { state: "idle" }, load() {} };
  },
}));
vi.mock("../../client/tasks/data/last-message", () => ({
  useLastMessage: (api: unknown, id: string, version: string, auto: boolean, live: boolean) => { detailReads.lastMessage(api, id, version, auto, live); return { prompt: { state: "idle" }, load() {} }; },
  lastMessageVersion: () => "",
  useLiveReplyCount: () => 0,
}));
vi.mock("../../client/tasks/data/last-human-message", () => ({
  useLastHumanMessage: (api: unknown, id: string, version: string, auto: boolean) => { detailReads.human(api, id, version, auto); return { prompt: { state: "idle" }, load() {} }; },
  lastHumanMessageVersion: () => "",
}));
vi.mock("../../client/tasks/data/session-tokens", () => ({
  useSessionTokens: (id: string, active: boolean) => { detailReads.session(id, active); return null; },
}));
vi.mock("../../client/tasks/data/subagent-timeline", () => ({
  useSubagentTimeline: (input: unknown, auto: boolean) => { detailReads.subagent(input, auto); return { firstPrompt: { prompt: { state: "idle" }, load() {} }, lastMessage: { prompt: { state: "idle" }, load() {} } }; },
}));
vi.mock("../../client/tasks/data/todo-summary", () => ({
  useTodoSummary: (api: unknown, id: string, enabled: boolean) => { detailReads.todo(api, id, enabled); return null; },
}));
vi.mock("../../client/tasks/board/board-parts", () => ({ RollingCount: () => null, RollingTotal: () => null }));

import { StyleSheet } from "react-native";
import { DetailsSidebar, translationSession, useDetailReads } from "../../client/tasks/board/details-sidebar";
import { EMPTY_PARAMS } from "../../client/tasks/board/params";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import type { BoardController } from "../../client/tasks/board/use-board";
import { BoardTips, CardHints } from "../../client/tasks/cards/card-hints";
import { TASK_MONO } from "../../client/tasks/typography";
import { resetSectionChoices } from "../../client/tasks/cards/detail-collapse";
import { TaskDetailCards, type TaskDetailCardsProps } from "../../client/tasks/cards/detail-cards";
import { detailColors } from "../../client/tasks/cards/detail-charts";
import { cardStrings } from "../../client/tasks/cards/strings";
import { taskTokens } from "../../client/tasks/cards/tokens";
import { LANE_ORDER, type TaskCard } from "../../client/tasks/model";
import { previewSampleCards } from "../../client/tasks/sample-cards";
import { createTitleUpdateControl } from "../../client/tasks/actions/title-update";

const NOW = Date.parse("2026-10-20T09:00:00Z");
const THEME = { colors: {
  surface0: "#ffffff", surface1: "#f7f7f8", surface2: "#efeff1", border: "#e2e2e6",
  foreground: "#1b1b1f", foregroundMuted: "#6b6b75", accent: "#3b6fe0", accentForeground: "#ffffff",
  statusSuccess: "#1f8a5b", statusWarning: "#a36a00", statusDanger: "#d93636",
} };
const globals = globalThis as { __rnMockOS?: string; IS_REACT_ACT_ENVIRONMENT?: boolean };
let renderer: TestRenderer.ReactTestRenderer | undefined;

beforeEach(() => {
  globals.__rnMockOS = "web";
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  resetSectionChoices();
  vi.clearAllMocks();
  hosts.current = [];
  hostClients.calls.length = 0;
  hostClients.byHost.clear();
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  delete globals.__rnMockOS;
});

async function render(element: React.ReactElement) {
  await act(async () => {
    renderer = TestRenderer.create(element, { createNodeMock: (node) => ({ props: node.props, measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(10, 20, 30, 40) }) });
  });
  return renderer!.root;
}
function host(root: ReactTestInstance, id: string) {
  return root.find((node) => typeof node.type === "string" && node.props.testID === id);
}
function tip(node: ReactTestInstance): string | undefined {
  for (let current: ReactTestInstance | null = node; current; current = current.parent) {
    if (typeof current.type === "string" && current.props.dataSet?.bctip) return current.props.dataSet.bctip;
  }
}
function expectActionTips(root: ReactTestInstance) {
  const buttons = root.findAll((node) => typeof node.type === "string" && typeof node.props.onPress === "function" && !node.props.disabled);
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) expect(tip(button), button.props.accessibilityLabel ?? button.props.testID).toBeTruthy();
}
function details(language: "zh" | "en", id = "sample-running", overrides: Partial<TaskDetailCardsProps> = {}): TaskDetailCardsProps {
  return {
    card: previewSampleCards(NOW).find((card) => card.id === id)!, theme: THEME, now: NOW,
    language, strings: BOARD_STRINGS[language].sidebar,
    onClose() {}, onOpen() {}, onJump() {},
    back: { title: "Parent", onPress() {} },
    notice: { icon: "EyeOff", text: "Hidden", action: { label: BOARD_STRINGS[language].clearFilters, onPress() {} } },
    stop: { phase: "idle", onPress() {} },
    unarchive: { pending: () => false, press() {} }, archive: { pending: () => false, press() {} },
    permissionButtons: [{ key: "allow", label: language === "zh" ? "允许" : "Allow", variant: "primary", kind: "respond", action: { behavior: "allow", id: null } }],
    onPermission() {},
    firstPrompt: { prompt: { state: "ready", text: "Prompt\n".repeat(11) }, load() {} },
    lastMessage: { prompt: { state: "idle" }, load() {} },
    ...overrides,
  };
}

/** A board whose cards may come from several hosts, with the controls the details read. */
function detailBoard(cards: TaskCard[], overrides: { hostId?: string; callbacks?: BoardController["callbacks"]; paseo?: unknown } = {}) {
  const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id) }]));
  return {
    hostId: overrides.hostId ?? "host-local",
    language: "en",
    strings: BOARD_STRINGS.en,
    params: EMPTY_PARAMS,
    defaults: { hideSubtasks: false, doneWindow: "24h" },
    scope: {},
    lanes,
    laneOrder: LANE_ORDER,
    visible: true,
    showEmptyGroups: false,
    total: cards.length,
    tasks: { lanes, byId: new Map(cards.map((card) => [card.id, card])), ready: true, workspaces: [], providers: [], labels: [], requestProjectIcon() {}, resolveParent: vi.fn() },
    paseo: overrides.paseo ?? { name: "local" },
    cardById: (id: string, hostId?: string) => cards.find((card) => card.id === id && (hostId === undefined || card.hostId === hostId)),
    setParams: vi.fn(),
    stop: { phase: () => "idle" },
    read: { available: false },
    unread: undefined,
    unarchive: { available: false },
    archive: { pending: () => false, press: vi.fn() },
    buttonsFor: () => [],
    submitQuestions: vi.fn(),
    questionDialog: { open: vi.fn(), close: vi.fn() },
    callbacks: overrides.callbacks ?? {},
  } as unknown as BoardController;
}

function detailsAt(board: BoardController, id: string, hostId?: string) {
  return <DetailsSidebar board={board} theme={THEME} selection={{ id, hostId, tab: "info", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={() => {}} touch={false} stats={false} />;
}

/** What the details read, without drawing them: proves a disabled read never reaches another host. */
function ReadsProbe(props: { board: BoardController; card: TaskCard }) {
  const reads = useDetailReads(props.board, props.card);
  return React.createElement("reads", { testID: "reads" }, [reads.firstPrompt, reads.lastMessage, reads.humanMessage, reads.todo, reads.questionContext].map((value) => value === null ? "none" : "read").join(","));
}

describe("sidebar action tips", () => {
  it.each(["zh", "en"] as const)("shows the parent title with the parent icon and returns on press in %s", async (language) => {
    const onPress = vi.fn();
    const props = details(language, "sample-running", { back: { title: "Parent", onPress } });
    const root = await render(<TaskDetailCards {...props} />);
    const button = host(root, "detail-back");
    expect(button.find((node) => (node.type as unknown) === "Icon").props.name).toBe("CornerLeftUp");
    expect(button.findAll((node) => (node.type as unknown) === "Text")[0]!.children).toEqual(["Parent"]);
    expect(button.props.accessibilityLabel).toBe(props.strings.back("Parent"));
    await act(async () => button.props.onHoverIn());
    expect(StyleSheet.flatten(host(root, "detail-back").props.style).backgroundColor).toBe(detailColors(taskTokens(THEME)).rowHover);
    await act(async () => host(root, "detail-back").props.onHoverOut());
    expect(StyleSheet.flatten(host(root, "detail-back").props.style).backgroundColor).toBe("transparent");
    await act(async () => button.props.onPress());
    expect(onPress).toHaveBeenCalledOnce();
  });
  it("uses the shared detail row hover in a dark theme", async () => {
    const theme = { colors: { ...THEME.colors, surface0: "#17171a", surface1: "#222225", surface2: "#303033", foreground: "#f0f0f0" } };
    const root = await render(<TaskDetailCards {...details("en", "sample-running", { theme })} />);
    await act(async () => host(root, "detail-back").props.onHoverIn());
    expect(StyleSheet.flatten(host(root, "detail-back").props.style).backgroundColor).toBe(detailColors(taskTokens(theme)).rowHover);
    await act(async () => host(root, "detail-back").props.onHoverOut());
    expect(StyleSheet.flatten(host(root, "detail-back").props.style).backgroundColor).toBe("transparent");
  });
  it("uses the shared hover fill for both header buttons", async () => {
    const root = await render(<TaskDetailCards {...details("en", "sample-running", { onMenu() {} })} />);
    for (const id of ["detail-menu", "detail-close"]) {
      const button = () => host(root, id);
      expect(StyleSheet.flatten(button().props.style)).toMatchObject({ borderRadius: 6, borderColor: "transparent" });
      await act(async () => button().props.onHoverIn());
      const fill = () => host(root, `${id}-fill`);
      const icon = button().find((node) => (node.type as unknown) === "Icon");
      const diameter = 24;
      expect(fill().find((node) => (node.type as unknown) === "Icon")).toBe(icon);
      expect(StyleSheet.flatten(fill().props.style)).toMatchObject({ width: diameter, height: diameter, borderRadius: 6, backgroundColor: detailColors(taskTokens(THEME)).rowHover });
      expect(StyleSheet.flatten(button().props.style)).toMatchObject({ borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent" });
      await act(async () => button().props.onHoverOut());
      expect(StyleSheet.flatten(fill().props.style).backgroundColor).toBe("transparent");
    }
  });
  it("opens the selected card menu at the header button", async () => {
    const onMenu = vi.fn();
    const root = await render(<TaskDetailCards {...details("zh", "sample-running", { onMenu })} />);
    await act(async () => host(root, "detail-menu").props.onPress());
    expect(onMenu).toHaveBeenCalledWith({ x: 40, y: 60 });
  });
  it("clears filters and shows subtasks when clearing a hidden card notice", async () => {
    const card = previewSampleCards(NOW).find((item) => item.id === "sample-child-1")!;
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: [] }]));
    const setParams = vi.fn();
    const board = {
      language: "en", strings: BOARD_STRINGS.en, params: EMPTY_PARAMS, lanes,
      tasks: { ready: true }, cardById: () => card, setParams, callbacks: {},
      stop: { phase: () => "idle" }, read: { available: false }, unarchive: { available: false }, archive: { pending: () => false }, buttonsFor: () => [],
    } as unknown as BoardController;
    const root = await render(<DetailsSidebar board={board} theme={THEME} selection={{ id: card.id, tab: "messages", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={() => {}} touch={false} stats={false} />);
    const button = host(root, "detail-notice").find((node) => typeof node.type === "string" && node.props.accessibilityRole === "button");
    await act(async () => button.props.onPress());
    expect(setParams).toHaveBeenCalledOnce();
    expect(setParams.mock.calls[0]![0]({ ...EMPTY_PARAMS, query: "test", hideSubtasks: true })).toEqual({ ...EMPTY_PARAMS, hideSubtasks: false });
  });
  it("restarts the countdown if a hovered undo button is unmounted", async () => {
    vi.useFakeTimers();
    const child = details("en").card.children[0]!;
    const titleUpdates = createTitleUpdateControl(async () => ({ state: "done", title: child.title, previousTitle: "Previous" }), undefined, async () => ({ ok: true, error: null }));
    const root = await render(<TaskDetailCards {...details("en", "sample-running", { titleUpdates })} />);
    await act(async () => { titleUpdates.start(child.id); await vi.advanceTimersByTimeAsync(0); });
    const button = host(root, `task-title-undo-${child.id}`);
    await act(async () => button.props.onHoverIn());
    await act(async () => renderer!.unmount());
    renderer = undefined;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(titleUpdates.undoState(child.id)).toBeNull();
  });
  it("shares the undo button across detail titles and subtask rows", async () => {
    vi.useFakeTimers();
    const restore = vi.fn(async () => ({ ok: true, error: null }));
    const titleUpdates = createTitleUpdateControl(async () => ({ state: "done", title: "New title", previousTitle: "Previous title" }), undefined, restore);
    const props = details("en", "sample-running", { titleUpdates });
    const child = props.card.children[0]!;
    const subject = { ...props.card, id: child.id, title: child.title, children: [] };
    const root = await render(<><TaskDetailCards {...props} /><TaskDetailCards {...props} card={subject} /></>);
    await act(async () => { titleUpdates.start(child.id); await vi.advanceTimersByTimeAsync(0); });
    for (let i = 0; i < 40; i++) await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    const buttons = root.findAll((node) => typeof node.type === "string" && node.props.testID === `task-title-undo-${child.id}`);
    expect(buttons).toHaveLength(2);
    expect(buttons.every((node) => tip(node) === cardStrings("en").undoTitle && !node.props.disabled)).toBe(true);
    expect(buttons.map((node) => StyleSheet.flatten(node.props.style).backgroundColor)).toEqual(["transparent", "transparent"]);
    await act(async () => hover.get(`detail-subtask-${child.id}`)!());
    await act(async () => buttons[0]!.props.onHoverIn());
    expect(StyleSheet.flatten(buttons[0]!.props.style).backgroundColor).not.toBe("transparent");
    expect(StyleSheet.flatten(buttons[0]!.props.style).backgroundColor).not.toBe(StyleSheet.flatten(host(root, `detail-subtask-${child.id}`).props.style).backgroundColor);
    expect(StyleSheet.flatten(buttons[1]!.props.style).backgroundColor).toBe("transparent");
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(titleUpdates.undoState(child.id)?.ready).toBe(true);
    await act(async () => buttons[0]!.props.onHoverOut());
    expect(StyleSheet.flatten(buttons[0]!.props.style).backgroundColor).toBe("transparent");
    const stopPropagation = vi.fn();
    await act(async () => buttons[0]!.props.onPress({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledExactlyOnceWith({ agentId: child.id, title: "New title", previousTitle: "Previous title" });
    expect(titleUpdates.undoState(child.id)).toBeNull();
  });
  it("shows the subtask title shimmer while its title is generated and revealed", async () => {
    vi.useFakeTimers();
    let resolve!: (value: { state: "done"; title: string }) => void;
    const titleUpdates = createTitleUpdateControl(() => new Promise((done) => { resolve = done; }));
    const props = details("en", "sample-running", { titleUpdates });
    const child = props.card.children[0]!;
    const root = await render(<TaskDetailCards {...props} />);
    await act(async () => titleUpdates.start(child.id));
    const row = () => host(root, `detail-subtask-${child.id}`);
    expect(host(row(), "task-title-update-shimmer").props.accessibilityState.busy).toBe(true);
    await act(async () => resolve({ state: "done", title: "A newly generated title" }));
    expect(host(row(), "task-title-update-shimmer")).toBeTruthy();
    for (let i = 0; i < 40; i++) await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    expect(row().findAll((node) => node.props.testID === "task-title-update-shimmer")).toHaveLength(0);
    expect(host(row(), `detail-subtask-title-${child.id}`).findAll((node) => typeof node.type === "string" && node.children.includes("A newly generated title"))).toHaveLength(1);
  });
  it("streams the selected title under the shimmer until the final title is revealed", async () => {
    vi.useFakeTimers();
    let finish!: (value: { state: "done"; title: string }) => void;
    const titleUpdates = createTitleUpdateControl(({ action }) => action === "start"
      ? Promise.resolve({ state: "running", text: "Generated title" })
      : new Promise((resolve) => { finish = resolve; }));
    const props = details("en", "sample-running", { titleUpdates });
    const root = await render(<TaskDetailCards {...props} />);
    await act(async () => { titleUpdates.start(props.card.id); await vi.advanceTimersByTimeAsync(0); });
    expect(host(root, "task-title-update-shimmer").props.accessibilityState.busy).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    const partial = host(host(root, "task-title-update-shimmer"), "task-card-title").children.join("");
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan("Generated title".length);
    await act(async () => { await vi.advanceTimersByTimeAsync(970); finish({ state: "done", title: "Generated title extended" }); });
    expect(host(root, "task-title-update-shimmer")).toBeTruthy();
    for (let i = 0; i < 40; i++) await act(async () => { await vi.advanceTimersByTimeAsync(30); });
    expect(root.findAll((node) => node.props.testID === "task-title-update-shimmer")).toHaveLength(0);
    expect(host(root, "detail-title").children.join("")).toBe("Generated title extended");
  });
  it("opens the selected subtask's card menu without navigating", async () => {
    const cards = previewSampleCards(NOW);
    const parent = cards.find((card) => card.id === "sample-running")!;
    const child = cards.find((card) => card.id === "sample-child-1")!;
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id) }]));
    const onOpen = vi.fn();
    const onReveal = vi.fn();
    const board = {
      language: "en", strings: BOARD_STRINGS.en, params: EMPTY_PARAMS, lanes,
      tasks: { ready: true }, cardById: (id: string) => cards.find((card) => card.id === id),
      callbacks: { onOpen, onReveal }, stop: { phase: () => "idle" }, read: { available: false, pending: () => false }, unarchive: { available: false }, archive: { pending: () => false },
      buttonsFor: () => [],
    } as unknown as BoardController;
    const root = await render(<DetailsSidebar board={board} theme={THEME} selection={{ id: parent.id, tab: "messages", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={onReveal} touch={false} stats={false} />);
    await act(async () => contextMenus.get(`detail-subtask-${child.id}`)!({ x: 20, y: 30 }));
    expect(root.findAll((node) => node.props.accessibilityLabel === cardStrings("en").copyTitle).length).toBeGreaterThan(0);
    expect(onReveal).not.toHaveBeenCalled();
    const open = root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === cardStrings("en").openTab && node.props.accessibilityRole === "menuitem");
    await act(async () => open.props.onPress());
    expect(onOpen).toHaveBeenCalledWith(child.id);
  });
  it.each([false, true])("shows project paths and workspace projects on a separate line (touch=%s)", async (touch) => {
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: [] }]));
    const board = {
      language: "en", strings: BOARD_STRINGS.en, params: EMPTY_PARAMS, showEmptyGroups: true,
      tasks: {
        lanes, providers: [], labels: [],
        workspaces: [
          { id: "w1", name: "Main", projectId: "p1", projectName: "Payments", projectPath: "/Users/dev/code/payments", projectIcon: "icon" },
          { id: "w2", name: "Website", projectId: "p2", projectName: "Website", projectPath: "/home/dev/code/website", projectIcon: "icon" },
          { id: "w3", name: "Develop", projectId: "p3", projectName: "Server", projectPath: "/srv/server", projectIcon: "icon" },
          { id: "w4", name: "Other", projectId: "p4", projectName: "Other", projectIcon: "icon" },
        ],
        requestProjectIcon() {},
      },
      setParams: vi.fn(), callbacks: {}, cardById: () => undefined,
    } as unknown as BoardController;
    const root = await render(<DetailsSidebar board={board} theme={THEME} selection={{ id: null, tab: "messages", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={() => {}} touch={touch} stats={false} />);
    const rows = () => root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox");
    const expectLines = (row: ReactTestInstance, label: string, detail: string) => {
      const texts = row.findAll((node) => (node.type as unknown) === "Text");
      expect(texts.map((text) => text.children)).toEqual([[label], [detail], ["0"]]);
      const column = row.find((node) => typeof node.type === "string" && node.props.style?.flex === 1 && node.props.style?.minWidth === 0);
      expect(column.findAll((node) => (node.type as unknown) === "Text").map((text) => text.children)).toEqual([[label], [detail]]);
      expect(column.props.style.flexDirection ?? "column").toBe("column");
      expect(texts.slice(0, 2).map((text) => text.props.numberOfLines)).toEqual([1, 1]);
      expect(StyleSheet.flatten(texts[1]!.props.style).color).toBe(THEME.colors.foregroundMuted);
      expect(row.props.style.height).toBe(touch ? 56 : 48);
    };
    await act(async () => host(root, "sidebar-group-tab-FolderKanban").props.onPress());
    expectLines(rows()[0]!, "Payments", "~/code/payments");
    expectLines(rows()[1]!, "Website", "/home/dev/code/website");
    expectLines(rows()[2]!, "Server", "/srv/server");
    expect(rows()[3]!.props.style.height).toBe(touch ? 44 : 36);
    await act(async () => rows()[0]!.props.onPress());
    expect(board.setParams).toHaveBeenCalledOnce();
    await act(async () => host(root, "sidebar-group-tab-FolderGit2").props.onPress());
    expectLines(rows()[0]!, "Main", "Payments");
    expectLines(rows()[1]!, "Website", "Website");
    await act(async () => rows()[0]!.props.onPress());
    expect(board.setParams).toHaveBeenCalledTimes(2);
  });

  it("requests project icons by raw id and owning daemon from the group lists", async () => {
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: [] }]));
    const requestProjectIcon = vi.fn();
    const board = {
      hostId: "host-1",
      language: "en", strings: BOARD_STRINGS.en, params: EMPTY_PARAMS, showEmptyGroups: true,
      tasks: {
        lanes, providers: [], labels: [],
        workspaces: [
          { id: "w-local", name: "Local", projectId: "prj-local", projectName: "Local", projectIcon: null },
          { id: "w-remote", name: "Remote", projectId: "prj-remote", projectName: "Remote", projectIcon: null, hostId: "host-2" },
        ],
        requestProjectIcon,
      },
      setParams: vi.fn(), callbacks: {}, cardById: () => undefined,
    } as unknown as BoardController;
    const root = await render(<DetailsSidebar board={board} theme={THEME} selection={{ id: null, tab: "messages", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={() => {}} touch={false} stats={false} />);
    // The project tab's row id is the encoded filter key; the icon request is the daemon's raw project id.
    await act(async () => host(root, "sidebar-group-tab-FolderKanban").props.onPress());
    expect(requestProjectIcon).toHaveBeenCalledWith("prj-local", undefined);
    expect(requestProjectIcon).toHaveBeenCalledWith("prj-remote", "host-2");
    expect(requestProjectIcon).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])("searches and clears all four group lists independently (touch=%s)", async (touch) => {
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: [] }]));
    const board = {
      language: "en", strings: BOARD_STRINGS.en, params: EMPTY_PARAMS, showEmptyGroups: true,
      tasks: {
        lanes, providers: [{ id: "codex", label: "Codex" }, { id: "claude", label: "Claude" }],
        labels: [{ name: "Bug fix", color: null }, { name: "Feature", color: null }],
        workspaces: [
          { id: "w1", name: "Main", projectId: "p1", projectName: "Payments", projectIcon: "icon" },
          { id: "w2", name: "Develop", projectId: "p2", projectName: "Website", projectIcon: "icon" },
        ],
        requestProjectIcon() {},
      },
      setParams: vi.fn(), callbacks: {}, cardById: () => undefined,
    } as unknown as BoardController;
    const root = await render(<DetailsSidebar board={board} theme={THEME} selection={{ id: null, tab: "messages", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={() => {}} touch={touch} stats={false} />);
    const input = () => host(root, "sidebar-groups-search-input");
    const rows = () => root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox");
    expect(host(root, "sidebar-groups-search").props.style).toMatchObject({ borderRadius: 999, height: touch ? 36 : 28, borderColor: THEME.colors.border });
    expect(input().props.style.outlineStyle).toBe("none");
    expect(rows()[0]!.props.style).toMatchObject({ height: touch ? 44 : 36, marginVertical: 2 });
    await act(async () => input().props.onFocus());
    expect(host(root, "sidebar-groups-search").props.style.borderColor).toBe(THEME.colors.foregroundMuted);
    await act(async () => input().props.onBlur());
    expect(host(root, "sidebar-groups-search").props.style.borderColor).toBe(THEME.colors.border);
    for (const [icon, query, label] of [
      ["Bot", "  CODEX ", "Codex 0"],
      ["FolderKanban", "PAY", "Payments 0"],
      ["FolderGit2", "payments main", "Main Payments 0"],
      ["Tag", "FIX bug", "Bug fix 0"],
    ]) {
      await act(async () => host(root, `sidebar-group-tab-${icon}`).props.onPress());
      expect(input().props.value).toBe("");
      expect(rows()).toHaveLength(2);
      await act(async () => input().props.onChangeText(query));
      expect(rows().map((row) => row.props.accessibilityLabel)).toEqual([label]);
      await act(async () => input().props.onChangeText("missing"));
      expect(rows()).toHaveLength(0);
      expect(StyleSheet.flatten(host(root, "sidebar-groups-search-clear").props.style)).toMatchObject({ width: 20, height: 20, borderRadius: 10 });
      await act(async () => host(root, "sidebar-groups-search-clear").props.onPress());
      expect(input().props.value).toBe("");
      expect(rows()).toHaveLength(2);
      await act(async () => input().props.onChangeText(query));
    }
    await act(async () => host(root, "sidebar-group-tab-Bot").props.onPress());
    expect(input().props.value).toBe("  CODEX ");
    await act(async () => rows()[0]!.props.onPress());
    expect(board.setParams).toHaveBeenCalledOnce();
  });

  it.each(["zh", "en"] as const)("covers every detail action across task states in %s", async (language) => {
    for (const card of previewSampleCards(NOW)) {
      const root = await render(<TaskDetailCards {...details(language, card.id)} />);
      await act(async () => hover.get("detail-cwd")?.());
      expectActionTips(root);
      await act(async () => renderer!.unmount());
    }
  });

  it.each(["zh", "en"] as const)("keeps the directory row, open-folder button and copy button distinct in %s", async (language) => {
    const root = await render(<TaskDetailCards {...details(language)} />);
    const words = cardStrings(language).details;
    await act(async () => hover.get("detail-cwd")!());
    const row = host(root, "detail-cwd");
    expect(tip(row)).toBe(words.copyPath);
    for (const label of [words.openFolder, words.copyPath]) {
      const button = row.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === label);
      expect(button.props.dataSet.bctip).toBe(label);
      const stopPropagation = vi.fn();
      await act(async () => button.props.onPress({ stopPropagation }));
      expect(stopPropagation).toHaveBeenCalledOnce();
    }
    expect(actions.reveal).toHaveBeenCalledExactlyOnceWith({ cwd: details(language).card.location.cwd, path: details(language).card.location.cwd });
    expect(actions.copy).toHaveBeenCalledExactlyOnceWith(details(language).card.location.cwd);
    expect(tip(host(root, "detail-pr"))).toBe(words.openLink);
    expect(host(root, "detail-place").props.dataSet).toBeUndefined();
  });

  it("updates expand/collapse tips and separates subtask navigation from opening its tab", async () => {
    const props = details("zh");
    const root = await render(<TaskDetailCards {...props} />);
    const words = cardStrings("zh").details;
    const section = host(root, "detail-location");
    const heading = () => section.find((node) => typeof node.type === "string" && typeof node.props.accessibilityState?.expanded === "boolean");
    expect(tip(heading())).toBe(words.collapse(words.properties));
    await act(async () => heading().props.onPress());
    expect(tip(heading())).toBe(words.expand(words.properties));
    const child = props.card.children.find((child) => child.kind !== "provider")!;
    expect(tip(host(root, `detail-subtask-${child.id}`))).toBe(words.locate);
    await act(async () => hover.get(`detail-subtask-${child.id}`)!());
    expect(tip(host(root, `detail-subtask-open-${child.id}`))).toBe(props.strings.openTab);
    expect(tip(host(root, "detail-message-load"))).toBe(words.promptLoad);
    expect(tip(host(root, "detail-prompt-copy"))).toBe(words.copyPrompt);
  });

  it.each(["zh", "en"] as const)("names archived-parent and provider-subagent actions in %s", async (language) => {
    const props = details(language);
    const words = cardStrings(language);
    props.card = {
      ...props.card,
      parent: { id: "archived-parent", title: "Archived parent", missing: true, archived: true },
      children: [{ ...props.card.children[0]!, id: "provider-child", kind: "provider" }],
    };
    const root = await render(<TaskDetailCards {...props} />);
    // The parent row itself is inert; only its Unarchive button has a tip.
    expect(host(root, "detail-parent").props.dataSet).toBeUndefined();
    expect(tip(host(root, "detail-parent-unarchive"))).toBe(words.details.unarchive);
    expect(tip(host(root, "detail-subtask-provider-child"))).toBe(words.openParentTab);
    expect(tip(host(root, "detail-subtask-parent-tab-provider-child"))).toBe(words.openParentTab);
    expectActionTips(root);
  });

  it.each(["zh", "en"] as const)("updates tips for confirmation and expanded content in %s", async (language) => {
    const props = details(language);
    const words = cardStrings(language);
    props.card = { ...props.card, children: Array.from({ length: 12 }, (_, index) => ({ ...props.card.children[0]!, id: `child-${index}` })) };
    const root = await render(<TaskDetailCards {...props} />);
    expect(tip(host(root, "detail-subtasks-more"))).toBe(words.details.subtasksShowAll(12));
    await act(async () => host(root, "detail-subtasks-more").props.onPress());
    expect(tip(host(root, "detail-subtasks-more"))).toBe(words.showFewer);
    expect(tip(host(root, "detail-prompt-more"))).toBe(words.details.showAll(11));
    await act(async () => host(root, "detail-prompt-more").props.onPress());
    expect(tip(host(root, "detail-prompt-more"))).toBe(words.details.showLess);
    await act(async () => renderer!.update(<TaskDetailCards {...props} stop={{ phase: "confirming", onPress() {} }} />));
    expect(tip(host(root, "detail-stop"))).toBe(words.confirmStop);
  });

  it.each(["zh", "en"] as const)("covers statistics, icon-only tabs and group filters in %s", async (language) => {
    const cards = previewSampleCards(NOW);
    const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { id, cards: cards.filter((card) => card.lane === id) }]));
    const board = {
      language, strings: BOARD_STRINGS[language], params: EMPTY_PARAMS, defaults: { hideSubtasks: false, doneWindow: "24h" },
      lanes, laneOrder: LANE_ORDER, visible: false, showEmptyGroups: true,
      tasks: { lanes, ready: true, workspaces: [], providers: [{ id: "claude", label: "Claude" }], labels: [], requestProjectIcon() {} },
      setParams: vi.fn(), callbacks: {}, cardById: () => undefined,
    } as unknown as BoardController;
    const root = await render(<DetailsSidebar board={board} theme={THEME} selection={{ id: null, tab: "messages", back: [] }} dispatch={() => {}} onLane={() => {}} onReveal={() => {}} touch={false} />);
    expectActionTips(root);
    for (const id of LANE_ORDER) expect(tip(host(root, `sidebar-stat-${id}`))).toBe(BOARD_STRINGS[language].lanes[id]);
    const tabs = root.findAll((node) => typeof node.type === "string" && node.props.accessibilityRole === "tab");
    expect(tabs).toHaveLength(5);
    for (const tab of tabs) expect(tip(tab)).toBe(tab.props.accessibilityLabel);
    const iconSizes = () => tabs.map((tab) => tab.find((node) => (node.type as unknown) === "Icon").props.size);
    expect(iconSizes()).toEqual([18, 18, 18, 18, 18]);
    // The tabs share their row equally: it alone is laid out, five tabs `width` wide.
    const tabsAt = (width: number) => host(root, "sidebar-group-tabs").props.onLayout({ nativeEvent: { layout: { width: 5 * width + 2 * 10 + 4 * 6 } } });
    await act(async () => {
      tabsAt(160);
      for (const tab of tabs) host(tab, "sidebar-group-tab-measure").props.onLayout({ nativeEvent: { layout: { width: 40 } } });
    });
    expect(iconSizes()).toEqual([14, 14, 14, 14, 14]);
    await act(async () => tabsAt(30));
    expect(iconSizes()).toEqual([18, 18, 18, 18, 18]);
    const filter = root.find((node) => typeof node.type === "string" && node.props.accessibilityRole === "checkbox");
    expect(tip(filter)).toBe("Claude");
    const controlHover = detailColors(taskTokens(THEME)).rowHover;
    const tab = host(root, "sidebar-group-tab-FolderKanban");
    await act(async () => tab.props.onHoverIn());
    expect(tab.props.style).toMatchObject({ backgroundColor: controlHover });
    expect(tab.props.style.boxShadow).toBeUndefined();
    await act(async () => filter.props.onHoverIn());
    expect(filter.props.style).toMatchObject({ backgroundColor: controlHover });
    expect(filter.props.style.boxShadow).toBeUndefined();
    await act(async () => filter.props.onHoverOut());
    expect(filter.props.style.backgroundColor).toBe("transparent");
    await act(async () => filter.props.onPress());
    expect(board.setParams).toHaveBeenCalledOnce();
  });

  it.each(["ios", "android"])("leaves native actions free of DOM tip markers on %s", async (os) => {
    globals.__rnMockOS = os;
    const root = await render(<TaskDetailCards {...details("zh", "sample-running", { touch: true })} />);
    expect(root.findAll((node) => typeof node.type === "string" && node.props.dataSet?.bctip)).toHaveLength(0);
  });
});

describe("host-scoped details", () => {
  const runningSample = () => previewSampleCards(NOW).find((card) => card.id === "sample-running")!;
  const doneSample = () => previewSampleCards(NOW).find((card) => card.id === "sample-done")!;

  it("shows the chosen host's same-id card and reads that host's client", async () => {
    const alpha = { ...runningSample(), id: "shared", hostId: "host-a", hostLabel: "Alpha", title: "Alpha task" };
    const beta = { ...runningSample(), id: "shared", hostId: "host-b", hostLabel: "Beta", title: "Beta task" };
    const clientA = { name: "a" };
    const clientB = { name: "b" };
    hosts.current = [{ serverId: "host-a", label: "Alpha", status: "online" }, { serverId: "host-b", label: "Beta", status: "online" }];
    hostClients.byHost.set("host-a", clientA).set("host-b", clientB);
    const board = detailBoard([alpha, beta]);
    const root = await render(detailsAt(board, "shared", "host-a"));
    expect(host(root, "detail-title").children.join("")).toBe("Alpha task");
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(clientA, "shared", true);
    // A remote card's text is not translated on this host: no inline switch is offered.
    expect(translationSession(board, alpha)).toBeUndefined();
    expect(root.findAll((node) => node.props?.testID === "detail-prompt-translate")).toHaveLength(0);
    await act(async () => renderer!.update(detailsAt(board, "shared", "host-b")));
    expect(host(renderer!.root, "detail-title").children.join("")).toBe("Beta task");
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(clientB, "shared", true);
    const used = [...detailReads.firstPrompt.mock.calls, ...detailReads.lastMessage.mock.calls, ...detailReads.human.mock.calls].map((call) => call[0]);
    expect(used).not.toContain(board.paseo);
  });

  it("reads nothing when a remote card's host is missing, and still opens that host", async () => {
    const remote = { ...runningSample(), id: "shared", hostId: "host-remote", title: "Remote task" };
    const local = { name: "local" };
    const board = detailBoard([remote], { paseo: local });
    const root = await render(<ReadsProbe board={board} card={remote} />);
    expect(host(root, "reads").children.join("")).toBe("none,none,none,none,none");
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(undefined, "shared", false);
    expect(detailReads.lastMessage).toHaveBeenLastCalledWith(undefined, "shared", "", false, false);
    expect(detailReads.human).toHaveBeenLastCalledWith(undefined, "shared", "|", false);
    expect(detailReads.todo).toHaveBeenLastCalledWith(undefined, "shared", false);
    expect(detailReads.session).toHaveBeenLastCalledWith("shared", false);
    expect(hostClients.calls).toEqual([]);
    const onOpen = vi.fn();
    const boardWithOpen = detailBoard([remote], { paseo: local, callbacks: { onOpen, onReveal: vi.fn() } });
    const drawn = await render(detailsAt(boardWithOpen, "shared", "host-remote"));
    // No message section, so no Load button that would read something this host does not own.
    expect(drawn.findAll((node) => node.props?.testID === "detail-prompt-load")).toHaveLength(0);
    await act(async () => host(drawn, "detail-open").props.onPress());
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("shared", "host-remote");
  });

  it("does not read a remote subagent's timeline through this host", async () => {
    const client = { name: "remote" };
    hosts.current = [{ serverId: "host-remote", label: "Remote", status: "online" }];
    hostClients.byHost.set("host-remote", client);
    const remote = {
      ...runningSample(),
      id: "shared",
      hostId: "host-remote",
      subagent: { subtitle: null },
      parent: { id: "parent", title: "Parent", missing: false, archived: false },
      status: "running" as const,
    };
    const board = detailBoard([remote]);
    const root = await render(<ReadsProbe board={board} card={remote} />);
    expect(host(root, "reads").children.join("")).toBe("none,none,none,none,none");
    expect(detailReads.subagent).toHaveBeenLastCalledWith({ id: "", parentId: "", running: false, version: "" }, false);
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(client, "", false);
  });

  it("keeps daemon writes and title updates off a remote card, and keeps them local", async () => {
    const running = { ...runningSample(), id: "shared", hostId: "host-remote", title: "Remote running" };
    const done = { ...doneSample(), id: "done-shared", hostId: "host-remote", title: "Remote done" };
    const titleUpdates = createTitleUpdateControl(() => new Promise(() => {}));
    titleUpdates.start("shared");
    const onOpen = vi.fn();
    const callbacks = { onOpen, onReveal: vi.fn(), onStop: vi.fn(), onArchive: vi.fn(), onUnarchive: vi.fn(), onRead: vi.fn(), onUnread: vi.fn(), titleUpdates };
    const board = detailBoard([running, done], { callbacks });
    const root = await render(detailsAt(board, "shared", "host-remote"));
    expect(root.findAll((node) => node.props?.testID === "detail-stop")).toHaveLength(0);
    expect(root.findAll((node) => node.props?.testID === "task-title-update-shimmer")).toHaveLength(0);
    await act(async () => renderer!.unmount());
    renderer = undefined;
    const doneRoot = await render(detailsAt(board, "done-shared", "host-remote"));
    expect(doneRoot.findAll((node) => node.props?.testID === "detail-archive")).toHaveLength(0);
    expect(doneRoot.findAll((node) => node.props?.testID === "detail-unread")).toHaveLength(0);
    await act(async () => renderer!.unmount());
    renderer = undefined;
    // The same card on this host keeps its Stop and its title's pending state.
    const localTitle = createTitleUpdateControl(() => new Promise(() => {}));
    localTitle.start("shared");
    const local = { ...runningSample(), id: "shared", hostId: undefined, title: "Local running" };
    const localBoard = detailBoard([local], { callbacks: { ...callbacks, titleUpdates: localTitle } });
    const localRoot = await render(detailsAt(localBoard, "shared"));
    expect(host(localRoot, "detail-stop")).toBeTruthy();
    expect(host(localRoot, "task-title-update-shimmer")).toBeTruthy();
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(localBoard.paseo, "shared", true);
    // Local details keep their translation switch.
    expect(translationSession(localBoard, local)).toBe("shared");
    expect(host(localRoot, "detail-prompt-translate")).toBeTruthy();
  });

  it("drops a remote card's reads when its host goes offline and restores only that host's reads", async () => {
    const remote = { ...runningSample(), id: "shared", hostId: "host-remote", title: "Remote task" };
    const client = { name: "remote" };
    hosts.current = [{ serverId: "host-remote", label: "Remote", status: "online" }];
    hostClients.byHost.set("host-remote", client);
    const onOpen = vi.fn();
    const board = detailBoard([remote], { callbacks: { onOpen, onReveal: vi.fn() } });
    const root = await render(detailsAt(board, "shared", "host-remote"));
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(client, "shared", true);
    expect(host(root, "detail-prompt-copy")).toBeTruthy();
    // Offline: no read of this host's same-id card, and the old remote text is gone.
    hosts.current = [{ serverId: "host-remote", label: "Remote", status: "offline" }];
    await act(async () => renderer!.update(detailsAt(board, "shared", "host-remote")));
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(undefined, "shared", false);
    expect(renderer!.root.findAll((node) => node.props?.testID === "detail-prompt-copy")).toHaveLength(0);
    expect(renderer!.root.findAll((node) => node.props?.testID === "detail-prompt-load")).toHaveLength(0);
    // Reconnect: only the owning host's client reads again, and no action replays.
    hosts.current = [{ serverId: "host-remote", label: "Remote", status: "online" }];
    await act(async () => renderer!.update(detailsAt(board, "shared", "host-remote")));
    expect(detailReads.firstPrompt).toHaveBeenLastCalledWith(client, "shared", true);
    expect(host(renderer!.root, "detail-prompt-copy")).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("reveals a remote parent with the target host after the parent-id slot", async () => {
    const parentId = "shared-parent";
    const localParent = { ...runningSample(), id: parentId, hostId: undefined, title: "Local parent" };
    const remoteParent = { ...runningSample(), id: parentId, hostId: "host-remote", title: "Remote parent" };
    const remoteChild = {
      ...runningSample(),
      id: "remote-child",
      hostId: "host-remote",
      parent: { id: parentId, title: remoteParent.title, missing: false, archived: false },
    };
    const onReveal = vi.fn();
    const board = detailBoard([localParent, remoteParent, remoteChild], { callbacks: { onReveal } });
    const root = await render(detailsAt(board, remoteChild.id, remoteChild.hostId));
    await act(async () => host(root, "detail-menu").props.onPress());
    const revealParent = root.find((node) => typeof node.type === "string" && node.props.accessibilityLabel === cardStrings("en").revealParentCard && node.props.accessibilityRole === "menuitem");
    await act(async () => revealParent.props.onPress());
    expect(onReveal).toHaveBeenCalledExactlyOnceWith(parentId, undefined, "host-remote");
  });

  it("reads the parent again when the same parent id belongs to another host", async () => {
    const parent = { id: "shared-parent", title: null, missing: true, archived: null };
    const localChild = { ...runningSample(), id: "shared-child", hostId: undefined, parent };
    const remoteChild = { ...runningSample(), id: "shared-child", hostId: "host-remote", parent };
    const board = detailBoard([localChild, remoteChild]);
    await render(detailsAt(board, "shared-child"));
    expect(board.tasks.resolveParent).toHaveBeenNthCalledWith(1, parent.id, undefined);
    await act(async () => renderer!.update(detailsAt(board, "shared-child", "host-remote")));
    // The same id names another daemon's parent: the host is part of the lookup.
    expect(board.tasks.resolveParent).toHaveBeenNthCalledWith(2, parent.id, "host-remote");
    expect(board.tasks.resolveParent).toHaveBeenCalledTimes(2);
  });
});

describe("sidebar tips in the board layer", () => {
  it.each(["E", "S", "A", "G", ",", "]", "/", "Esc", "Space", "空格"])("keeps tooltip prose intact and renders the %s shortcut separately", async (shortcut) => {
    vi.useFakeTimers();
    const listeners = new Map<string, (event: unknown) => void>();
    const root = {
      clientLeft: 0, clientTop: 0, clientWidth: 1000, clientHeight: 600,
      contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }),
      addEventListener: (type: string, handler: (event: unknown) => void) => listeners.set(type, handler),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const label = `工具栏\nToolbar (${shortcut})`;
    const mark = {
      isConnected: true, getAttribute: () => label,
      getBoundingClientRect: () => ({ left: 20, top: 20, width: 24, height: 24 }),
      closest: () => mark,
    };
    const enter = async () => act(async () => {
      listeners.get("pointerover")!({ pointerType: "mouse", target: mark });
      vi.advanceTimersByTime(400);
    });
    await render(<BoardTips root={{ current: root as never }} theme={THEME} color={THEME.colors.foreground} />);
    await enter();
    const texts = host(renderer!.root, "board-tip").findAll((node) => (node.type as unknown) === "Text");
    expect(texts[0]!.children.filter((child) => typeof child === "string")).toEqual(["工具栏\nToolbar (", ")"]);
    expect(texts[1]!.children).toEqual([shortcut]);
    expect(StyleSheet.flatten(texts[1]!.props.style).fontFamily).toBe(TASK_MONO);
    expect(StyleSheet.flatten(texts[0]!.props.style).fontFamily).toBeUndefined();
    // A card's hint can end in the same text without describing a keyboard shortcut.
    await act(async () => renderer!.unmount());
    await render(<CardHints root={{ current: root as never }} texts={{ current: new Map([[label, () => label]]) }} theme={THEME} color={THEME.colors.foreground} />);
    await enter();
    const prose = host(renderer!.root, "task-card-hint").findAll((node) => (node.type as unknown) === "Text");
    expect(prose).toHaveLength(1);
    expect(prose[0]!.children).toEqual([label]);
  });

  it("delays a nested action's own tip, opens above the bottom edge, and closes on scroll or press", async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, (event: unknown) => void>();
    const root = {
      clientLeft: 0, clientTop: 0, clientWidth: 1000, clientHeight: 600,
      contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }),
      addEventListener: (type: string, handler: (event: unknown) => void) => listeners.set(type, handler),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    await render(<BoardTips root={{ current: root as never }} theme={THEME} color={THEME.colors.foreground} />);
    const mark = {
      isConnected: true, getAttribute: () => "打开文件夹",
      getBoundingClientRect: () => ({ left: 920, top: 570, width: 24, height: 24 }),
      closest: () => mark,
    };
    const shown = () => renderer!.root.findAll((node) => typeof node.type === "string" && node.props.testID === "board-tip");
    const enter = async (pointerType = "mouse") => act(async () => listeners.get("pointerover")!({ pointerType, target: mark }));
    await enter();
    await act(async () => { vi.advanceTimersByTime(399); });
    expect(shown()).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(StyleSheet.flatten(shown()[0]!.props.style)).toMatchObject({ bottom: 34, right: 56, zIndex: 40 });
    expect(shown()[0]!.find((node) => (node.type as unknown) === "Text").children).toEqual(["打开文件夹"]);
    for (const event of ["scroll", "pointerdown", "wheel"]) {
      await act(async () => listeners.get(event)!({}));
      expect(shown()).toHaveLength(0);
      await act(async () => listeners.get("pointerleave")!({}));
      await enter();
      await act(async () => { vi.advanceTimersByTime(400); });
      expect(shown()).toHaveLength(1);
    }
    await act(async () => listeners.get("pointerleave")!({}));
    await enter("touch");
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(shown()).toHaveLength(0);
    await act(async () => renderer!.unmount());
    renderer = undefined;
    expect(listeners.size).toBe(0);
  });
});
