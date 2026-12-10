import type { TaskCard } from "../model";

export interface SelectionSource {
  cardOn(id: string, host: string | null): TaskCard | undefined;
}

/**
 * The card a selection shows (the desktop sidebar, the phone details sheet):
 * its task on its host (`SidebarSelection.host`). A same-id card of another
 * host is not that task. A card that left the board ends the selection,
 * whatever the reason, a host reconnecting included: the details close, and
 * open again only when the card is chosen again.
 */
export function selectedCard(board: SelectionSource, selection: { id: string | null; host?: string }): TaskCard | undefined {
  return selection.id === null ? undefined : board.cardOn(selection.id, selection.host ?? null);
}
