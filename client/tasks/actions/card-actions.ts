import type { CardCallbacks } from "../cards";
import { canWriteBoard, ownsBoard } from "../board/access";
import { hostApi } from "../data/route-owner";
import { remoteCard, type TaskCard, type TaskHost } from "../model";
import type { RemoteActions } from "./remote-plugin";

const services = new WeakMap<TaskHost, RemoteActions>();

export function registerRemotePlugin(host: TaskHost, actions: RemoteActions) {
  services.set(host, actions);
}

export function remotePlugin(host?: TaskHost) {
  return host && !host.local && canWriteBoard(host) ? services.get(host) : undefined;
}

export function cardPermissions(card: TaskCard) {
  const remote = remoteCard(card);
  const writable = canWriteBoard(card.host);
  const plugin = remote ? !card.subagent && !!remotePlugin(card.host) : ownsBoard();
  return {
    writable,
    stop: remote ? writable && !!card.stoppable && !card.subagent : ownsBoard(),
    read: plugin && (!remote || !!card.host?.pluginRead),
    unread: plugin,
    autoTitle: plugin && !card.subagent,
  };
}

export function remoteRename(card: TaskCard) {
  const host = card.host;
  if (!host || host.local || !canWriteBoard(host) || card.subagent) return;
  const agent = hostApi(host)?.agents.ref(card.id);
  if (agent && "update" in agent && typeof agent.update === "function") {
    const update = agent.update.bind(agent);
    return async (title: string) => {
      await update({ title });
      return { ok: true, error: null };
    };
  }
  const plugin = remotePlugin(host);
  if (plugin) return (title: string) => plugin.rename(card.id, title);
}

/** Only expose callbacks bound to the card's installation. */
export function cardActions(card: TaskCard, callbacks: CardCallbacks) {
  const { onStop, onRead, onUnread, titleUpdates } = callbacks;
  if (!remoteCard(card)) return { onStop, onRead, onUnread, titleUpdates: card.subagent ? undefined : titleUpdates };
  const allowed = cardPermissions(card);
  return {
    onStop: allowed.stop ? callbacks.onRemoteStop : undefined,
    onRead: allowed.read ? callbacks.onRemoteRead : undefined,
    onUnread: allowed.unread ? callbacks.onRemoteUnread : undefined,
    titleUpdates: allowed.autoTitle ? remotePlugin(card.host)?.titles : undefined,
  };
}

export function canRename(card: TaskCard) {
  return !card.subagent && (remoteCard(card) ? !!remoteRename(card) : ownsBoard());
}
