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
import { pressStillOnBoard, pressedTaskApi, type BoardController, type BoardLayoutHandlers } from "../../client/tasks/board/use-board";
import { setHostApi } from "../../client/tasks/data/route-owner";
import { useSelectedCard, type SelectionSource } from "../../client/tasks/board/selected-card";
import { useParentTitle } from "../../client/tasks/board/details-sidebar";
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
    expect(pressedTaskApi(base, new Map([["task-1", card(STUDIO)]]), "task-1", STUDIO)).toBe(studioApi);
    // Gone from the board, or its id names another host's task now: nothing is done.
    expect(pressedTaskApi(base, new Map(), "task-1", STUDIO)).toBeNull();
    expect(pressedTaskApi(base, new Map([["task-1", card(MINI)]]), "task-1", STUDIO)).toBeNull();
    expect(pressedTaskApi(base, new Map([["task-1", card(OWN)]]), "task-1", STUDIO)).toBeNull();
    expect(pressedTaskApi(base, new Map([["task-1", card()]]), "task-1", STUDIO)).toBeNull();
  });

  it("keeps the board's own card on the board's own daemon, whatever shows under its id now", () => {
    expect(pressedTaskApi(base, new Map([["task-1", card(STUDIO)]]), "task-1", OWN)).toBe(base);
    expect(pressedTaskApi(base, new Map(), "task-1", OWN)).toBe(base);
    // A card a one-host board drew names no host: the board's own, even once another host's same-id card shows.
    expect(pressedTaskApi(base, new Map([["task-1", card(STUDIO)]]), "task-1", undefined)).toBe(base);
    expect(pressedTaskApi(base, new Map([["task-1", card()]]), "task-1", undefined)).toBe(base);
    expect(pressedTaskApi(base, new Map(), "task-1", undefined)).toBe(base);
  });

  it("lets a press through only while the board still has the task on the host it was drawn for", () => {
    expect(pressStillOnBoard(new Map([["task-1", card(STUDIO)]]), "task-1", STUDIO)).toBe(true);
    expect(pressStillOnBoard(new Map([["task-1", card(MINI)]]), "task-1", STUDIO)).toBe(false);
    expect(pressStillOnBoard(new Map(), "task-1", STUDIO)).toBe(false);
    // The board's own host answers for its own tasks itself.
    expect(pressStillOnBoard(new Map([["task-1", card(STUDIO)]]), "task-1", undefined)).toBe(true);
    expect(pressStillOnBoard(new Map(), "task-1", OWN)).toBe(true);
  });
});

describe("the selected card", () => {
  const MINI: TaskHost = { id: "mini", label: "Mini", local: false, online: true };
  const base = { id: "task-1", title: "committed", host: STUDIO } as TaskCard;
  const source = (card: TaskCard | undefined, settling: string[] = []): SelectionSource => ({
    cardById: (id) => (card?.id === id ? card : undefined),
    tasks: { settlingHosts: new Set(settling) },
  });

  it("holds the card the screen showed, never one a render React dropped drew", async () => {
    let shown: TaskCard | undefined;
    const never = new Promise<never>(() => {});
    function Suspends(): null {
      throw never;
    }
    function Probe(props: { board: SelectionSource; suspend: boolean }) {
      shown = useSelectedCard(props.board, "task-1");
      return props.suspend ? React.createElement(Suspends) : null;
    }
    const tree = (board: SelectionSource, suspend: boolean) => React.createElement(React.Suspense, { fallback: null }, React.createElement(Probe, { board, suspend }));
    await act(async () => { renderer = TestRenderer.create(tree(source(base), false), { unstable_isConcurrent: true } as never); });
    expect(shown?.title).toBe("committed");
    // A render that reads a newer copy, then suspends: React keeps the screen as it was.
    await act(async () => { React.startTransition(() => renderer!.update(tree(source({ ...base, title: "dropped" }), true))); });
    // The card leaves while its host reads its lanes again: the screen keeps what it showed.
    await act(async () => { renderer!.update(tree(source(undefined, ["studio"]), false)); });
    expect(shown?.title).toBe("committed");
  });

  it("does not take another host's same-id card for the task it shows, and ends once its host settled without it", async () => {
    let shown: TaskCard | undefined;
    function Probe(props: { board: SelectionSource }) {
      shown = useSelectedCard(props.board, "task-1");
      return null;
    }
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { board: source(base) })); });
    expect(shown).toBe(base);
    // Its host reconnects; another host's copy under the id comes first.
    await act(async () => { renderer!.update(React.createElement(Probe, { board: source({ ...base, host: MINI, title: "other" }, ["studio"]) })); });
    expect(shown).toBe(base);
    await act(async () => { renderer!.update(React.createElement(Probe, { board: source({ ...base, host: MINI, title: "other" }) })); });
    expect(shown).toBeUndefined();
    // Over: the same id coming back later is a new selection's, not a held one.
    await act(async () => { renderer!.update(React.createElement(Probe, { board: source(undefined, ["studio"]) })); });
    expect(shown).toBeUndefined();
  });
});

describe("a parent's title in the details", () => {
  const parent = { id: "parent-1", title: null } as unknown as NonNullable<TaskCard["parent"]>;
  const child = (host?: TaskHost) => ({ id: "child-1", host, parent } as TaskCard);
  const boardWith = (merged: boolean) => ({ tasks: { resolveParent: vi.fn() }, allHosts: { merged } }) as unknown as BoardController;

  it("asks the host the card runs on, and nothing of the board's own for another host's card once that host is off the board", async () => {
    function Probe(props: { board: BoardController; card: TaskCard }) {
      useParentTitle(props.board, props.card);
      return null;
    }
    const merged = boardWith(true);
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { board: merged, card: child(STUDIO) })); });
    expect(merged.tasks.resolveParent).toHaveBeenCalledWith("parent-1", STUDIO);
    act(() => renderer!.unmount());
    const single = boardWith(false);
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { board: single, card: child(STUDIO) })); });
    expect(single.tasks.resolveParent).not.toHaveBeenCalled();
    act(() => renderer!.unmount());
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { board: single, card: child() })); });
    expect(single.tasks.resolveParent).toHaveBeenCalledWith("parent-1");
  });
});
