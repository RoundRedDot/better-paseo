import { useEffect, useSyncExternalStore } from "react";
import { useWorkspace } from "@getpaseo/plugin/client";

/**
 * Whether the host draws its own turn footer under a reply this plugin renders.
 *
 * Paseo 0.17.5 (getpaseo/paseo#10795) keeps the replaced reply on a plugin
 * timeline row, so the host footer — Copy, Fork, stats, time — hangs under the
 * plugin's reply as it does under its own. Older hosts drew nothing there,
 * which is why the plugin draws a footer of its own.
 *
 * The renderer gets no host version. The same release added `parentWorkspace`
 * to every workspace snapshot (null when there is no parent, but always
 * present), so its presence marks a host with the footer. The answer is the
 * app's, the same for every chat, so the first workspace that shows the field
 * settles it for the life of the app.
 */
let drawn = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = () => drawn;

/** Records that the host draws the footer; ignored once known. */
export function noteHostTurnFooter(): void {
  if (drawn) return;
  drawn = true;
  for (const listener of listeners) listener();
}

/** False until a workspace snapshot shows the 0.17.5 field. */
export function useHostDrawsTurnFooter(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

/** Reads the agent's workspace snapshot once to settle `useHostDrawsTurnFooter`. */
export function useDetectHostTurnFooter(workspaceId: string | null): boolean {
  const known = useHostDrawsTurnFooter();
  const marked = useWorkspace(known || !workspaceId ? "" : workspaceId, (workspace) => "parentWorkspace" in workspace);
  useEffect(() => {
    if (marked === true) noteHostTurnFooter();
  }, [marked]);
  return known || marked === true;
}

export function resetHostTurnFooterForTests(): void {
  drawn = false;
}
