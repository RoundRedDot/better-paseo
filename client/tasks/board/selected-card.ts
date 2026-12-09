import { useLayoutEffect, useRef } from "react";
import type { TasksHandle } from "../data";
import { remoteCard, sameHost, type TaskCard } from "../model";

export interface SelectionSource {
  cardById(id: string): TaskCard | undefined;
  tasks: Pick<TasksHandle, "settlingHosts">;
}

/**
 * The card a selection shows (the desktop sidebar, the phone details sheet).
 *
 * The selection is the task the screen showed last, on its host: what a
 * render React drops never counts (it is recorded once a render commits).
 * Another host's card under the same id is not that task, and ends the
 * selection.
 *
 * On the all-hosts board, another host's store reads its lanes afresh once
 * Paseo replaced its connection: its cards leave the board until it has
 * (`settlingHosts`). A selected card of that host stays, as last shown, while
 * its own host settles, so the details do not close and open again. The board
 * acts on no card it does not have (`pressStillOnBoard`), so what a held card
 * offers does nothing until it is back. Once its host has settled without it,
 * or goes offline, the selection ends.
 */
export function useSelectedCard(board: SelectionSource, id: string | null): TaskCard | undefined {
  const shown = useRef<TaskCard | undefined>(undefined);
  const last = id !== null && shown.current?.id === id ? shown.current : undefined;
  const found = id === null ? undefined : board.cardById(id);
  let card: TaskCard | undefined;
  if (found && (!last || sameHost(found, last))) card = found;
  else if (last && remoteCard(last) && board.tasks.settlingHosts?.has(last.host!.id)) card = last;
  useLayoutEffect(() => {
    shown.current = card;
  });
  return card;
}
