import { useLayoutEffect, useRef } from "react";
import type { TaskCard } from "../model";

export interface SelectionSource {
  cardOn(id: string, host: string | null, subagentParentId?: string | null): TaskCard | undefined;
}

/** Whether the selection's host has read its cards: on the all-hosts board, that host's, not the board's first. */
export function selectionReady(tasks: { ready: boolean; readyOn?(host: string | null): boolean }, selection: SelectionKey): boolean {
  return tasks.readyOn ? tasks.readyOn(selection.host ?? null) : tasks.ready;
}

export interface SelectionKey {
  id: string | null;
  host?: string;
  subagentParentId?: string | null;
}

/**
 * The card a selection shows (the desktop sidebar, the phone details sheet):
 * its task on its host (`SidebarSelection.host`, plus `subagentParentId` for a
 * provider subagent). A same-id card of another host or parent is not that task.
 */
export function selectedCard(board: SelectionSource, selection: SelectionKey): TaskCard | undefined {
  // Selections without an explicit `subagentParentId` (e.g. parent/subtask jumps or legacy back entries)
  // always name real Paseo agents (`null`), never provider subagents!
  return selection.id === null ? undefined : board.cardOn(selection.id, selection.host ?? null, selection.subagentParentId ?? null);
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
  const subKey = selection.subagentParentId != null ? `sub:${selection.subagentParentId}` : "real";
  const key = selection.id === null ? null : `${selection.host ?? ""}\u0000${selection.id}\u0000${subKey}`;

  // The selection the screen last showed a card for, recorded at commit.
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    // A selection ended forgets it: choosing the task again starts a new selection, which waits for its card like any.
    if (card !== undefined || key === null) shown.current = card !== undefined ? key : null;
  }, [card, key]);
  return key !== null && card === undefined && (ready || shown.current === key);
}
