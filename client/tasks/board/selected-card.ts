import { useRef } from "react";
import type { TasksHandle } from "../data";
import { remoteCard, type TaskCard } from "../model";

export interface SelectionSource {
  cardById(id: string): TaskCard | undefined;
  tasks: Pick<TasksHandle, "settlingHosts">;
}

/**
 * The card a selection shows (the desktop sidebar, the phone details sheet).
 *
 * On the all-hosts board, another host's store reads its lanes afresh once
 * Paseo replaced its connection: its cards leave the board until it has
 * (`settlingHosts`). A selected card of that host stays, as last drawn, while
 * its own host settles, so the details do not close and open again; a card
 * of any other host that left the board is gone at once.
 */
export function useSelectedCard(board: SelectionSource, id: string | null): TaskCard | undefined {
  const held = useRef<TaskCard | undefined>(undefined);
  const found = id === null ? undefined : board.cardById(id);
  if (found) {
    held.current = found;
    return found;
  }
  const last = held.current;
  return id !== null && last?.id === id && remoteCard(last) && board.tasks.settlingHosts?.has(last.host!.id) ? last : undefined;
}
