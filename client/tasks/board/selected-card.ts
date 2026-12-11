import { useLayoutEffect, useRef } from "react";
import type { TaskCard } from "../model";

export interface SelectionSource {
  cardOn(id: string, host: string | null): TaskCard | undefined;
}

/** Whether the selection's host has read its cards: on the all-hosts board, that host's, not the board's first. */
export function selectionReady(tasks: { ready: boolean; readyOn?(host: string | null): boolean }, selection: SelectionKey): boolean {
  return tasks.readyOn ? tasks.readyOn(selection.host ?? null) : tasks.ready;
}

export interface SelectionKey {
  id: string | null;
  host?: string;
}

/**
 * The card a selection shows (the desktop sidebar, the phone details sheet):
 * its task on its host (`SidebarSelection.host`). A same-id card of another
 * host is not that task. A card that left the board ends the selection,
 * whatever the reason, a host reconnecting included: the details close, and
 * open again only when the card is chosen again.
 */
export function selectedCard(board: SelectionSource, selection: SelectionKey): TaskCard | undefined {
  return selection.id === null ? undefined : board.cardOn(selection.id, selection.host ?? null);
}

/**
 * Whether the selection has lost its card, and so ends. Once the screen has
 * shown the card, its absence ends the selection at once, the board ready
 * or not (a host reading its lanes again leaves the board not ready). A
 * selection the screen has not shown yet (one opened by a link before the
 * board read its cards) ends only once its host has read its cards without
 * it (`selectionReady`).
 */
export function useSelectionGone(card: TaskCard | undefined, selection: SelectionKey, ready: boolean): boolean {
  const key = selection.id === null ? null : `${selection.host ?? ""}\u0000${selection.id}`;
  // The selection the screen last showed a card for, recorded at commit.
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    // A selection ended forgets it: choosing the task again starts a new selection, which waits for its card like any.
    if (card !== undefined || key === null) shown.current = card !== undefined ? key : null;
  }, [card, key]);
  return key !== null && card === undefined && (ready || shown.current === key);
}
