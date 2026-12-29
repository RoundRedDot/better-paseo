import type { PluginClientContext } from "@getpaseo/plugin/client";
import { lastTurnsRpc } from "../../../shared/turn-usage-rpc";
import { tasksLabelsRpc, tasksParentOriginsRpc, tasksProjectIconsRpc, tasksReadsRpc, tasksSessionTokensRpc, tasksSubagentArchivesRpc, tasksSubagentMarksRpc, tasksSubagentTimelineRpc, tasksSubagentsRpc, tasksSyncRpc, tasksUnreadClearRpc, tasksUnreadsRpc } from "../../../shared/tasks-rpc";
import { resetTaskStores, setLabelDefinitionsLoader, setLastTurnLoader, setParentOriginsLoader, setProjectIconsLoader, setReadMarksLoader, setSubagentArchiveMarksLoader, setSubagentLoader, setTasksSyncLoader, setSubagentMarksLoader, setUnreadClearer, setUnreadMarksLoader } from "../data";

import { sessionTokensWatcher, setSessionTokensLoader, setSessionTokensWatcher } from "../data/session-tokens";
import { setSubagentTimelineLoader } from "../data/subagent-timeline";
import { conversationSearchRpc } from "../../../shared/conversation-search";
import { setConversationSearchLoader } from "../data/search-conversations";
import { startErrorDismissals } from "../data/error-dismissals";
import { startHostAppearanceSync } from "../board/host-appearance-sync";

/**
 * The Tasks code the board, its sidebar entry and its settings draw with:
 * everything `chunk/load.ts` hands out. In a checkout (and in tests) the
 * main bundle imports this file directly; an install builds it apart
 * (`scripts/build-client.mjs`), the plugin server sends it on request and
 * the client evaluates it (`chunk/remote.ts`), so the board's code stays out
 * of the catalog the app downloads on every reconnect.
 */
export { TasksBoardScreen } from "../board/board-screen";
export { TasksSidebarEntry } from "../board/sidebar-entry";
export { prefetchBoardFromCommand, releaseBoardPrefetch } from "../board/prefetch";
export { TasksSettingsPanel } from "../settings/tasks-panel";
// Better Paseo's settings page (chat options and the board's), opened from the host's settings.
export { BetterPaseoSettingsPage } from "../../settings-page";

/** Points the data layer at this host's plugin server; returns the cleanup. */
export function startTasksData(client: PluginClientContext): () => void {
  resetTaskStores();
  const stopErrorDismissals = startErrorDismissals(client);
  // Host colours and icons set on one device show on the others (`host-appearance-sync.ts`).
  const stopHostAppearanceSync = startHostAppearanceSync(client);
  // Cards time the last turn from the server's record of it.
  setLastTurnLoader((agentIds) => client.rpc(lastTurnsRpc, { agentIds }).then((result) => result.turns));
  setTasksSyncLoader((input) => client.rpc(tasksSyncRpc, input));
  // Provider subagents (Claude's Agent tool) come from the server, which reads them off the daemon.
  setSubagentLoader((since) => client.rpc(tasksSubagentsRpc, since === undefined ? {} : { since }));
  // Cards marked read from a board, failures included: the server keeps the marks.
  // Modern clients read provider subagent marks via `tasks.subagent-marks`, so pass `agentOnly: true`
  // to keep regular task mark reads completely independent of provider mark storage.
  setReadMarksLoader(() => client.rpc(tasksReadsRpc, { agentOnly: true }).then((result) => result.reads));
  // Cards marked unread from a board: the server keeps the marks, and a done card moves back to review.
  setUnreadMarksLoader(() => client.rpc(tasksUnreadsRpc, { agentOnly: true }).then((result) => result.unreads));

  // Provider subagents archived from a board: the server keeps the marks, and their cards move to archived.
  setSubagentArchiveMarksLoader(() => client.rpc(tasksSubagentArchivesRpc, {}).then((result) => result.archives));
  // Unified atomic snapshot of provider subagent marks (read / unread / archive).
  setSubagentMarksLoader(() => client.rpc(tasksSubagentMarksRpc, {}));

  // A task opened from the board was seen: its unread mark goes.
  setUnreadClearer((agentIds) => client.rpc(tasksUnreadClearRpc, { agentIds }).then((result) => {
    if (!result.ok) throw new Error(result.error ?? "tasks.unread-clear failed");
  }));
  // The parent whose archive detached a task, which the server infers as it follows the agents.
  setParentOriginsLoader((since) => client.rpc(tasksParentOriginsRpc, since === undefined ? {} : { since }));
  // Label colors as Paseo's sidebar draws them, for a host whose API lists no label definitions.
  setLabelDefinitionsLoader(() => client.rpc(tasksLabelsRpc, {}).then((result) => result.labels));
  // Project icons as Paseo's sidebar draws them, for a host whose API has no icon call.
  setProjectIconsLoader((projectIds) => client.rpc(tasksProjectIconsRpc, { projectIds }).then((result) => result.icons));
  // A running task's session tokens, read by the server from the provider's session files.
  setSessionTokensLoader((agentId) => client.rpc(tasksSessionTokensRpc, { agentId }).then((result) => result.tokens));
  // Pushed as it changes where the host takes plugin subscriptions (Paseo 0.16+).
  setSessionTokensWatcher(sessionTokensWatcher(client));
  // A provider subagent's prompt and reply for its details, which the server reads off the daemon.
  setSubagentTimelineLoader((input) => client.rpc(tasksSubagentTimelineRpc, input));
  setConversationSearchLoader((input) => client.rpc(conversationSearchRpc, input));
  return () => {
    resetTaskStores();
    stopErrorDismissals();
    stopHostAppearanceSync();
    setLastTurnLoader(null);
    setTasksSyncLoader(null);
    setSubagentLoader(null);
    setReadMarksLoader(null);
    setUnreadMarksLoader(null);
    setSubagentArchiveMarksLoader(null);
    setSubagentMarksLoader(null);

    setUnreadClearer(null);
    setParentOriginsLoader(null);
    setLabelDefinitionsLoader(null);
    setProjectIconsLoader(null);
    setSessionTokensLoader(null);
    setSessionTokensWatcher(null);
    setSubagentTimelineLoader(null);
    setConversationSearchLoader(null);
  };
}
