import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./helpers/quiet-renderer";

vi.mock("react-native", () => import("./helpers/rn-mock"));
// A sheet draws as an element naming its title while it is open: its content is outside this regression.
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const rn = await import("./helpers/rn-mock");
  return {
    ...rn,
    Icon: (props: object) => React.createElement("Icon", props),
    Modal: Object.assign((props: { open?: boolean; title?: string }) => (props.open ? React.createElement("OpenSheet", { title: props.title }) : null), { Content: () => null }),
    FlatList: (props: Record<string, unknown>) => React.createElement("FlatList", props, props.ListEmptyComponent as React.ReactNode, props.ListFooterComponent as React.ReactNode),
    ScrollView: (props: Record<string, unknown>) => React.createElement("ScrollView", props, props.children as React.ReactNode),
  };
});
vi.mock("../../client/tasks/board/filter-bar", async (importOriginal) => ({ ...await importOriginal<object>(), DesktopToolbar: () => null, DesktopFilterBar: () => null }));
vi.mock("../../client/tasks/board/tablet-toolbar", () => ({ TabletToolbar: () => null }));
// The sidebar shows what it is given: the selection the board keeps.
const sidebar = vi.hoisted(() => ({ selection: null as { id: string | null } | null }));
vi.mock("../../client/tasks/board/details-sidebar", async (importOriginal) => ({
  ...await importOriginal<object>(),
  DetailsSidebar: (props: { selection: { id: string | null } }) => {
    sidebar.selection = props.selection;
    return null;
  },
}));
vi.mock("../../client/tasks/board/update-indicator", () => ({ useUpdateIndicator: () => false }));
vi.mock("../../client/tasks/cards/card-hints", () => ({ BoardTips: () => null, tipProps: () => ({}) }));

import { DEFAULT_TASKS_SETTINGS } from "../../shared/tasks-settings";
import { DesktopBoard } from "../../client/tasks/board/desktop-board";
import { PhoneBoard } from "../../client/tasks/board/phone-board";
import { EMPTY_PARAMS, resetBoardSessions } from "../../client/tasks/board/params";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { pressedTaskApi, type BoardController, type BoardLayoutHandlers } from "../../client/tasks/board/use-board";
import { setHostApi } from "../../client/tasks/data/route-owner";
import type { PaseoApi } from "@getpaseo/client";
import { useTasks, type TasksHandle } from "../../client/tasks/data";
import { LANE_ORDER, type LaneId, type TaskCard, type TaskHost } from "../../client/tasks/model";
import { createFakePaseo, makeAgent } from "./helpers/fake-paseo";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const theme = { colors: { surface0: "#fff", surface1: "#fafafa", surface2: "#eee", border: "#ddd", foreground: "#111", foregroundMuted: "#777", accent: "#36f" } } as never;
const noop = () => {};
let renderer: ReturnType<typeof TestRenderer.create> | undefined;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  sidebar.selection = null;
  vi.restoreAllMocks();
  resetBoardSessions();
});

const STUDIO: TaskHost = { id: "studio", label: "Studio", local: false, online: true };
const OWN: TaskHost = { id: "own", label: "This Mac", local: true, online: true };

/**
 * What the board shows of the selected card's host: "shown" has the card;
 * "settling" has lost it while its own host reads its lanes again; "gone" has
 * lost it with every host settled; "other" has lost it while another host
 * settles.
 */
type Phase = "shown" | "settling" | "gone" | "other";

function boardFor(tasks: TasksHandle, card: TaskCard, phase: Phase): BoardController {
  const settlingHost = phase === "settling" ? card.host!.id : phase === "other" ? (card.host!.local ? STUDIO.id : "mini") : null;
  const shown: TasksHandle = {
    ...tasks,
    ready: true,
    byId: phase === "shown" ? new Map([[card.id, card]]) : new Map(),
    settlingHosts: new Set(settlingHost ? [settlingHost] : []),
    // What the board said before it named the hosts that settle: one flag for all of them.
    ...({ settling: settlingHost !== null } as object),
  };
  const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { ...tasks.lanes[id], cards: phase === "shown" && id === card.lane ? [card] : [] }])) as BoardController["lanes"];
  const board: Partial<BoardController> = {
    hostId: "own", language: "en", strings: BOARD_STRINGS.en,
    settings: DEFAULT_TASKS_SETTINGS, laneWidth: DEFAULT_TASKS_SETTINGS.board.laneWidth,
    laneOrder: LANE_ORDER, params: EMPTY_PARAMS,
    defaults: { hideSubtasks: false, doneWindow: "all" },
    tasks: shown, lanes, hidden: Object.fromEntries(LANE_ORDER.map((id) => [id, 0])) as Record<LaneId, number>,
    callbacks: { onReveal: noop }, visible: false, highlighted: null,
    cardById: (id: string) => shown.byId.get(id),
    buttonsFor: () => [],
    stop: { phase: () => "idle" } as never,
    toastMessage: noop,
  };
  return board as BoardController;
}

async function mount(compact: boolean, host: TaskHost) {
  const fake = createFakePaseo({ agents: [makeAgent({ id: "task-1", updatedAt: new Date().toISOString() })] });
  let setPhase!: (phase: Phase) => void;
  let current!: TasksHandle;
  const handlers = { current: null } as React.MutableRefObject<BoardLayoutHandlers | null>;
  function Harness() {
    const [phase, set] = React.useState<Phase>("shown");
    setPhase = set;
    current = useTasks(fake.paseo, { doneWindow: "all", includeDone: true });
    const source = current.byId.get("task-1");
    const rootRef = React.useRef(null);
    if (!source) return null;
    const card = { ...source, host };
    const board = boardFor(current, card, phase);
    const screen = { theme, host: { id: "own", label: "This Mac" }, layout: { compact, platform: "web" }, params: {} } as never;
    return compact
      ? <PhoneBoard screen={screen} board={board} rootRef={rootRef} handlers={handlers} />
      : <DesktopBoard screen={screen} board={board} rootRef={rootRef} handlers={handlers} />;
  }
  await act(async () => { renderer = TestRenderer.create(<Harness />); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  if (!compact) {
    act(() => {
      renderer!.root.findAll((node) => (node.type as unknown) === "View" && typeof node.props.onLayout === "function")
        .forEach((node) => node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 3000, height: 800 } } }));
    });
  }
  const card = { ...current.byId.get("task-1")!, host };
  act(() => handlers.current!.details(card));
  return {
    phase: async (phase: Phase) => {
      await act(async () => setPhase(phase));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    },
  };
}

const sheetOpen = () => renderer!.root.findAll((node) => (node.type as unknown) === "OpenSheet" && node.props.title === BOARD_STRINGS.en.details).length > 0;

describe("a selected card while hosts settle", () => {
  it("keeps the desktop selection while the card's own host reads its lanes again, and only then", async () => {
    const board = await mount(false, STUDIO);
    expect(sidebar.selection?.id).toBe("task-1");
    await board.phase("settling");
    expect(sidebar.selection?.id).toBe("task-1");
    await board.phase("gone");
    expect(sidebar.selection?.id).toBeNull();
  });

  it("clears the desktop selection of a card gone from a host that settled, while another host still reads", async () => {
    const board = await mount(false, OWN);
    expect(sidebar.selection?.id).toBe("task-1");
    await board.phase("other");
    expect(sidebar.selection?.id).toBeNull();
  });

  it("keeps the phone details sheet open while the card's own host reads its lanes again", async () => {
    const board = await mount(true, STUDIO);
    expect(sheetOpen()).toBe(true);
    await board.phase("settling");
    expect(sheetOpen()).toBe(true);
    await board.phase("gone");
    expect(sheetOpen()).toBe(false);
  });
});

describe("the daemon a press acts on", () => {
  const base = { name: "base" } as unknown as PaseoApi;
  const studioApi = { name: "studio" } as unknown as PaseoApi;
  const MINI: TaskHost = { id: "mini", label: "Mini", local: false, online: true };
  setHostApi(STUDIO, studioApi);
  setHostApi(MINI, { name: "mini" } as unknown as PaseoApi);
  const card = (host?: TaskHost) => ({ id: "task-1", host } as TaskCard);

  it("acts on another host's card only while the board on screen still has it on that host", () => {
    expect(pressedTaskApi(base, new Map([["task-1", card(STUDIO)]]), "task-1", { host: STUDIO })).toBe(studioApi);
    // Gone from the board, or its id names another host's task now: nothing is done.
    expect(pressedTaskApi(base, new Map(), "task-1", { host: STUDIO })).toBeNull();
    expect(pressedTaskApi(base, new Map([["task-1", card(MINI)]]), "task-1", { host: STUDIO })).toBeNull();
    expect(pressedTaskApi(base, new Map([["task-1", card(OWN)]]), "task-1", { host: STUDIO })).toBeNull();
  });

  it("keeps the board's own card on the board's own daemon, whatever shows under its id now", () => {
    expect(pressedTaskApi(base, new Map([["task-1", card(STUDIO)]]), "task-1", { host: OWN })).toBe(base);
    expect(pressedTaskApi(base, new Map(), "task-1", { host: OWN })).toBe(base);
    // A one-host board names no host: its card, or the board's API.
    expect(pressedTaskApi(base, new Map([["task-1", card()]]), "task-1")).toBe(base);
    expect(pressedTaskApi(base, new Map(), "task-1")).toBe(base);
  });
});
