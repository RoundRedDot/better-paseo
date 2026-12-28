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
vi.mock("../../client/tasks/board/update-indicator", () => ({ useUpdateIndicator: () => false, desktopUpdateSurface: () => false, usePendingRelease: () => undefined }));
vi.mock("../../client/tasks/cards/card-hints", () => ({ BoardTips: () => null, tipProps: () => ({}) }));

import { DEFAULT_TASKS_SETTINGS } from "../../shared/tasks-settings";
import { DesktopBoard } from "../../client/tasks/board/desktop-board";
import { PhoneBoard } from "../../client/tasks/board/phone-board";
import { EMPTY_PARAMS, resetBoardSessions } from "../../client/tasks/board/params";
import { BOARD_STRINGS } from "../../client/tasks/board/strings";
import { pressStillOnBoard, pressedTaskApi, type BoardController, type BoardLayoutHandlers } from "../../client/tasks/board/use-board";
import { setHostApi } from "../../client/tasks/data/route-owner";
import { selectedCard, selectionReady, useSelectionGone, type SelectionSource } from "../../client/tasks/board/selected-card";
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
const MINI: TaskHost = { id: "mini", label: "Mini", local: false, online: true };
const OWN: TaskHost = { id: "own", label: "This Mac", local: true, online: true };

/**
 * What the board shows under the selected card's id: "shown" has the card;
 * "reconnecting" has lost it while its host reads its lanes again; "gone" has
 * lost it; "other" shows another host's task under the id instead.
 */
type Phase = "shown" | "reconnecting" | "gone" | "other" | "unready";

function boardFor(tasks: TasksHandle, card: TaskCard, phase: Phase): BoardController {
  const onBoard = phase === "shown" ? card : phase === "other" ? { ...card, host: MINI, title: "other" } : undefined;
  const hostKey = (each: TaskCard) => (each.host && !each.host.local ? each.host.id : null);
  const shown: TasksHandle = {
    ...tasks,
    // "unready": the board reads a host's lanes again (one just back online with nothing read yet).
    ready: phase !== "unready",
    byId: onBoard ? new Map([[card.id, onBoard]]) : new Map(),
    cardOn: (id, host) => (onBoard?.id === id && hostKey(onBoard) === host ? onBoard : undefined),
    // What a board once said while a host read its lanes again, and held the selection for.
    ...({ settlingHosts: new Set(phase === "reconnecting" && card.host && !card.host.local ? [card.host.id] : []) } as object),
  };
  const lanes = Object.fromEntries(LANE_ORDER.map((id) => [id, { ...tasks.lanes[id], cards: onBoard && id === onBoard.lane ? [onBoard] : [] }])) as BoardController["lanes"];
  const board: Partial<BoardController> = {
    hostId: "own", language: "en", strings: BOARD_STRINGS.en,
    settings: DEFAULT_TASKS_SETTINGS, laneWidth: DEFAULT_TASKS_SETTINGS.board.laneWidth,
    laneOrder: LANE_ORDER, params: EMPTY_PARAMS,
    defaults: { hideSubtasks: false, doneWindow: "all" },
    hosts: { options: [], merged: false },
    tasks: shown, lanes, hidden: Object.fromEntries(LANE_ORDER.map((id) => [id, 0])) as Record<LaneId, number>,
    callbacks: { onReveal: noop }, visible: false, highlighted: null,
    cardById: (id: string) => shown.byId.get(id),
    cardOn: (id: string, host: string | null) => shown.cardOn!(id, host),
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

describe("a selected card that leaves the board", () => {
  it("ends the desktop selection, a host reconnecting included", async () => {
    const board = await mount(false, STUDIO);
    expect(sidebar.selection?.id).toBe("task-1");
    await board.phase("reconnecting");
    expect(sidebar.selection?.id).toBeNull();
    // Back on the board: the selection stays ended until the card is chosen again.
    await board.phase("shown");
    expect(sidebar.selection?.id).toBeNull();
  });

  it("draws the selected task as current on its host, by host and id", async () => {
    await mount(false, STUDIO);
    // The lane lists draw no rows here: ask each for the row it would draw for the card.
    const rows = renderer!.root.findAll((node) => (node.type as unknown) === "FlatList" && Array.isArray(node.props.data))
      .flatMap((list) => (list.props.data as TaskCard[]).map((item, index) => list.props.renderItem({ item, index }) as React.ReactElement<{ card: TaskCard; current?: boolean }>))
      .filter((row) => row.props.card?.id === "task-1");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.props.current === true)).toBe(true);
  });

  it("ends the desktop selection when another host's task shows under its id", async () => {
    const board = await mount(false, STUDIO);
    await board.phase("other");
    expect(sidebar.selection?.id).toBeNull();
  });

  it("ends a shown selection whose card left the board while the board is not ready, and does not bring it back", async () => {
    const desktop = await mount(false, STUDIO);
    await desktop.phase("unready");
    expect(sidebar.selection?.id).toBeNull();
    await desktop.phase("shown");
    expect(sidebar.selection?.id).toBeNull();
    act(() => renderer!.unmount());
    const phone = await mount(true, STUDIO);
    expect(sheetOpen()).toBe(true);
    await phone.phase("unready");
    expect(sheetOpen()).toBe(false);
    await phone.phase("shown");
    expect(sheetOpen()).toBe(false);
  });

  it("closes the phone details sheet, and does not open it again by itself", async () => {
    const board = await mount(true, STUDIO);
    expect(sheetOpen()).toBe(true);
    await board.phase("gone");
    expect(sheetOpen()).toBe(false);
    await board.phase("shown");
    expect(sheetOpen()).toBe(false);
  });

  it("closes the phone details sheet when another host's task shows under its id, and for the board's own card too", async () => {
    const studio = await mount(true, STUDIO);
    await studio.phase("other");
    expect(sheetOpen()).toBe(false);
    await studio.phase("shown");
    expect(sheetOpen()).toBe(false);
    act(() => renderer!.unmount());
    const own = await mount(true, OWN);
    expect(sheetOpen()).toBe(true);
    await own.phase("reconnecting");
    await own.phase("gone");
    await own.phase("shown");
    expect(sheetOpen()).toBe(false);
  });
});

describe("the daemon a press acts on", () => {
  const base = { name: "base" } as unknown as PaseoApi;
  const studioApi = { name: "studio" } as unknown as PaseoApi;
  setHostApi(STUDIO, studioApi);
  setHostApi(MINI, { name: "mini" } as unknown as PaseoApi);
  const card = (host?: TaskHost) => ({ id: "task-1", host } as TaskCard);
  // A merged board: one task per id, the first host's (`byId`); another host's copy under the id is not on it.
  const board = (...cards: TaskCard[]) => {
    const byId = new Map(cards.slice(0, 1).map((each) => [each.id, each]));
    return {
      byId,
      cardOn: (id: string, host: string | null) => {
        const shown = byId.get(id);
        return shown && (shown.host && !shown.host.local ? shown.host.id : null) === host ? shown : undefined;
      },
    };
  };

  it("acts on another host's card only while the board on screen still has it on that host", () => {
    expect(pressedTaskApi(base, board(card(STUDIO)), "task-1", STUDIO)).toBe(studioApi);
    // Gone from the board, or only another host's task under the id: nothing is done.
    expect(pressedTaskApi(base, board(), "task-1", STUDIO)).toBeNull();
    expect(pressedTaskApi(base, board(card(MINI)), "task-1", STUDIO)).toBeNull();
    expect(pressedTaskApi(base, board(card(OWN)), "task-1", STUDIO)).toBeNull();
    expect(pressedTaskApi(base, board(card()), "task-1", STUDIO)).toBeNull();
    // Hidden behind this host's task under the id: not on the board, so nothing is done.
    expect(pressedTaskApi(base, board(card(OWN), card(STUDIO)), "task-1", STUDIO)).toBeNull();
  });

  it("keeps the board's own card on the board's own daemon, whatever shows under its id now", () => {
    expect(pressedTaskApi(base, board(card(STUDIO)), "task-1", OWN)).toBe(base);
    expect(pressedTaskApi(base, board(), "task-1", OWN)).toBe(base);
    // A card a one-host board drew names no host: the board's own, even once another host's same-id card shows.
    expect(pressedTaskApi(base, board(card(STUDIO)), "task-1", undefined)).toBe(base);
    expect(pressedTaskApi(base, board(card()), "task-1", undefined)).toBe(base);
    expect(pressedTaskApi(base, board(), "task-1", undefined)).toBe(base);
  });

  it("lets a press through only while the board still has the task on the host it was drawn for", () => {
    expect(pressStillOnBoard(board(card(STUDIO)), "task-1", STUDIO)).toBe(true);
    expect(pressStillOnBoard(board(card(MINI)), "task-1", STUDIO)).toBe(false);
    expect(pressStillOnBoard(board(), "task-1", STUDIO)).toBe(false);
    expect(pressStillOnBoard(board(card(MINI), card(STUDIO)), "task-1", STUDIO)).toBe(false);
    // The board's own task, on the board or off it: still this host's to act on.
    expect(pressStillOnBoard(board(card(OWN)), "task-1", undefined)).toBe(true);
    expect(pressStillOnBoard(board(card()), "task-1", OWN)).toBe(true);
    expect(pressStillOnBoard(board(), "task-1", OWN)).toBe(true);
    // Unless another host's task shows under its id now: this host's copy is hidden.
    expect(pressStillOnBoard(board(card(STUDIO)), "task-1", undefined)).toBe(false);
    expect(pressStillOnBoard(board(card(STUDIO)), "task-1", OWN)).toBe(false);
  });
});

describe("the selected card", () => {
  const studio = { id: "task-1", title: "studio", host: STUDIO } as TaskCard;
  const mini = { id: "task-1", title: "mini", host: MINI } as TaskCard;
  const own = { id: "task-1", title: "own", host: OWN } as TaskCard;
  const source = (...cards: TaskCard[]): SelectionSource => ({
    cardOn: (id, host) => cards.find((each) => each.id === id && (each.host && !each.host.local ? each.host.id : null) === host),
  });

  it("is the task on the selection's host, never another host's under the same id", () => {
    expect(selectedCard(source(mini, studio), { id: "task-1", host: "studio" })).toBe(studio);
    expect(selectedCard(source(mini), { id: "task-1", host: "studio" })).toBeUndefined();
    expect(selectedCard(source(mini, own), { id: "task-1" })).toBe(own);
    expect(selectedCard(source(mini), { id: "task-1" })).toBeUndefined();
    expect(selectedCard(source(studio), { id: null })).toBeUndefined();
  });

  it("waits for a board that is not ready before ending a selection the screen has not shown yet", async () => {
    let gone = false;
    function Probe(props: { card?: TaskCard; ready: boolean; host?: string }) {
      gone = useSelectionGone(props.card, { id: "task-1", host: props.host }, props.ready);
      return null;
    }
    // Opened by a link before the board read its cards.
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { ready: false, host: "studio" })); });
    expect(gone).toBe(false);
    await act(async () => { renderer!.update(React.createElement(Probe, { ready: true, host: "studio" })); });
    expect(gone).toBe(true);
    // Shown once, then missing while the board is not ready: ended.
    await act(async () => { renderer!.update(React.createElement(Probe, { card: studio, ready: true, host: "studio" })); });
    await act(async () => { renderer!.update(React.createElement(Probe, { ready: false, host: "studio" })); });
    expect(gone).toBe(true);
    // Another task under the id (another host) was never shown: it waits for the board.
    await act(async () => { renderer!.update(React.createElement(Probe, { ready: false, host: "mini" })); });
    expect(gone).toBe(false);
  });

  it("waits for the selection's own host, not the board's first, on the all-hosts board", () => {
    const tasks = { ready: true, readyOn: (host: string | null) => host !== "studio" };
    expect(selectionReady(tasks, { id: "task-1", host: "studio" })).toBe(false);
    expect(selectionReady(tasks, { id: "task-1", host: "mini" })).toBe(true);
    expect(selectionReady(tasks, { id: "task-1" })).toBe(true);
    // A board of one host: its own readiness.
    expect(selectionReady({ ready: false }, { id: "task-1", host: "studio" })).toBe(false);
  });

  it("forgets a shown task once the selection ends, so choosing it again waits for its card", async () => {
    let gone = false;
    function Probe(props: { card?: TaskCard; id: string | null; ready: boolean }) {
      gone = useSelectionGone(props.card, { id: props.id, host: "studio" }, props.ready);
      return null;
    }
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe, { card: studio, id: "task-1", ready: true })); });
    await act(async () => { renderer!.update(React.createElement(Probe, { id: null, ready: true })); });
    // Chosen again (by a link) while the board reads its lanes again.
    await act(async () => { renderer!.update(React.createElement(Probe, { id: "task-1", ready: false })); });
    expect(gone).toBe(false);
  });
});

describe("a parent's title in the details", () => {
  const parent = { id: "parent-1", title: null } as unknown as NonNullable<TaskCard["parent"]>;
  const child = (host?: TaskHost) => ({ id: "child-1", host, parent } as TaskCard);
  const boardWith = (merged: boolean) => ({ tasks: { resolveParent: vi.fn() }, hosts: { merged, options: [] } }) as unknown as BoardController;

  it("does not restart a rejected parent lookup on each details snapshot", async () => {
    const fake = createFakePaseo({ agents: [] });
    const reject = fake.holdRefreshes();
    function Probe() {
      const tasks = useTasks(fake.paseo, { doneWindow: "all", includeDone: true });
      useParentTitle({ ...boardWith(false), tasks }, child());
      return null;
    }
    await act(async () => { renderer = TestRenderer.create(React.createElement(Probe)); });
    const next = fake.holdRefreshes();
    try {
      await act(async () => { reject(new Error("parent read failed")); });
      await act(async () => { fake.upsertAgent(makeAgent({ id: "another", status: "running" })); });
      const reads = fake.calls.filter((call) => call.method === "agents.ref.refresh" && (call.input as { agentId: string }).agentId === parent.id);
      expect(reads).toHaveLength(1);
    } finally {
      await act(async () => { next(); });
    }
  });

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
