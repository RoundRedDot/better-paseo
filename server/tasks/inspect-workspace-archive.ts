import { createHash } from "node:crypto";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { archiveAccount, archiveInspection, type ArchiveInspection } from "../../shared/tasks-rpc";
import type { HostDaemon } from "./provider-subagents";
import type { HostDaemonAccess } from "./register";

const noWarnings = z.strictObject({
  requestId: z.string().min(1), error: z.null(),
  results: z.tuple([z.strictObject({ workspaceId: z.string(), error: z.null(), warnings: z.tuple([]) })]),
});
const noAgents = z.strictObject({
  requestId: z.string().min(1), entries: z.tuple([]),
  pageInfo: z.strictObject({
    hasMore: z.literal(false), nextCursor: z.null(), prevCursor: z.null(), totalCount: z.literal(0).optional(),
  }),
  subscriptionId: z.null().optional(), searchTruncated: z.literal(false).optional(),
});
const visibleHistory = noAgents.extend({
  entries: z.tuple([z.object({
    agent: z.object({ id: z.string().trim().min(1), workspaceId: z.string(), archivedAt: z.iso.datetime() }),
    project: z.object({ projectKey: z.string() }),
  })]),
  pageInfo: z.strictObject({
    prevCursor: z.null(), hasMore: z.boolean(), nextCursor: z.string().min(1).nullable(),
  }).refine((page) => page.hasMore === (page.nextCursor !== null)),
});

// A continuity check, not a credential. Do not send session IDs to the board.
export function archiveOwner(server: PluginServerContext, context: PluginHandlerContext) {
  const serverId = (server as { host?: { id?: string } }).host?.id;
  const caller = context as { account?: unknown; origin?: { sessionId?: string } };
  const session = caller?.origin?.sessionId;
  const account = archiveAccount.safeParse(caller?.account);
  if (!account.success || typeof session !== "string" || !session.trim() || typeof serverId !== "string" || !serverId.trim()) return;
  const { id, permissions } = account.data;
  const owner = createHash("sha256").update(JSON.stringify([serverId, session, id, permissions.sort()])).digest("hex");
  return { owner, accountId: id, serverId };
}

/** Never disclose warnings, paths, other agents or diagnostic details. */
export async function inspectWorkspaceArchive(server: PluginServerContext, host: HostDaemonAccess, context: PluginHandlerContext, input: ArchiveInspection) {
  const blocked = { status: "blocked" } as const;
  let daemon: HostDaemon | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = Date.now() + 15_000;
  let expired = false;
  const current = () => {
    const caller = archiveOwner(server, context);
    return !expired && Date.now() < deadline && caller?.owner === input.owner &&
      caller.accountId === input.accountId && caller.serverId === input.serverId;
  };
  const verified = () => {
    const info = daemon?.getLastServerInfoMessage?.();
    return current() && info?.serverId === input.serverId && info.features?.workspaceArchiveWarnings === true &&
      info.features.backgroundAgents === true && info.features.backgroundWorkspaces === true && info.features.projectlessWorkspaces === true;
  };
  const close = async () => {
    const client = daemon;
    daemon = null;
    await client?.close();
  };
  const check = async () => {
    if (!archiveInspection.safeParse(input).success || !current() || !host.available()) return blocked;
    const { workspaceId } = input;
    // Require caller-scoped access before consulting a host-wide directory.
    const workspace = await context.paseo.workspaces.ref(workspaceId).refresh();
    if (!current() || workspace?.id !== workspaceId || workspace.archivingAt !== null ||
      typeof workspace.projectId !== "string" || !workspace.projectId.trim()) return blocked;
    daemon = await host.connect();
    try {
      if (!verified() || !daemon?.inspectWorkspaceArchive || !daemon.fetchAgentHistory) return blocked;
      const result = noWarnings.safeParse(await daemon.inspectWorkspaceArchive([workspaceId]));
      if (!verified() || !result.success || result.data.results[0].workspaceId !== workspaceId) return blocked;
      const query = { filter: { workspaceId, includeBackground: true, includeArchived: false }, page: { limit: 1 } } as const;
      // An orphaned project can hide every agent from both lists. Prove the
      // workspace is visible in history before trusting the two empty reads.
      const history = visibleHistory.safeParse(await daemon.fetchAgentHistory({
        ...query, filter: { ...query.filter, includeArchived: true },
      }));
      if (!verified() || !history.success) return blocked;
      const [entry] = history.data.entries;
      if (entry.agent.workspaceId !== workspaceId || entry.project.projectKey !== workspace.projectId) return blocked;
      // History also sees persisted agents with unavailable providers.
      if (!noAgents.safeParse(await daemon.fetchAgents(query)).success || !verified()) return blocked;
      if (!noAgents.safeParse(await daemon.fetchAgentHistory(query)).success || !verified()) return blocked;
    } finally {
      await close();
    }
    return current() ? { status: "clear" } as const : blocked;
  };
  const timeout = new Promise<typeof blocked>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      void close().catch(() => {});
      resolve(blocked);
    }, 15_000);
  });
  try { return await Promise.race([check(), timeout]); }
  catch { return blocked; }
  finally { clearTimeout(timer); }
}
