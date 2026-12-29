import { callerAgent } from "./access";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { clearTimeout as clearNodeTimeout, setTimeout as setNodeTimeout } from "node:timers";
import type { PaseoAgentRefetchResult, PaseoApi, PaseoProviderModelsResult, PaseoWorkspace } from "../paseo-types";
import type { PluginSettings } from "@getpaseo/plugin/server";
import { type TaskAvailability, type TaskIssue, unavailableTask } from "../../shared/task-availability";
import { titleGenerationSettingsSchema } from "../../shared/title-generation";
import type { HostDaemon } from "./provider-subagents";
import { helperRestrictionsFor } from "../helper-restrictions";

export async function taskDirectoryIssue(cwd: string): Promise<TaskIssue | null> {
  try {
    if (!(await stat(cwd)).isDirectory()) return { code: "directory_not_directory", detail: cwd };
    await access(cwd, constants.R_OK | constants.X_OK);
    return null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { code: "directory_missing", detail: cwd };
    if (code === "ENOTDIR") return { code: "directory_not_directory", detail: cwd };
    if (code === "EACCES" || code === "EPERM") return { code: "directory_inaccessible", detail: cwd };
    throw error;
  }
}

export function taskIssueError(issue: TaskIssue): string {
  return `Task operation unavailable (${issue.code})${issue.detail ? `: ${issue.detail}` : "."}`;
}

type TaskUpdateState = { issue: TaskIssue | null; archivedWorkspaceId: string | null };

/** Everything but the workspace record; `workspaceId` is set when that record still has to be read. */
async function taskPlacementState(source: PaseoAgentRefetchResult | null): Promise<TaskUpdateState & { workspaceId: string | null }> {
  if (!source) return { issue: { code: "agent_missing", detail: null }, archivedWorkspaceId: null, workspaceId: null };
  const workspaceId = source.agent.workspaceId;
  const directory = await taskDirectoryIssue(source.agent.cwd);
  if (directory && (directory.code !== "directory_missing" || !workspaceId)) return { issue: directory, archivedWorkspaceId: null, workspaceId: null };
  if (!workspaceId) return { issue: { code: "workspace_unavailable", detail: null }, archivedWorkspaceId: null, workspaceId: null };
  return { issue: directory, archivedWorkspaceId: null, workspaceId };
}

function workspaceState(cwd: string, workspaceId: string, workspace: PaseoWorkspace | null, directory: TaskIssue | null): TaskUpdateState {
  if (!workspace) return { issue: directory ?? { code: "workspace_unavailable", detail: cwd }, archivedWorkspaceId: workspaceId };
  return { issue: directory ?? (workspace.archivingAt ? { code: "workspace_unavailable", detail: cwd } : null), archivedWorkspaceId: null };
}

/** Metadata and filesystem checks do not load a provider session or read its timeline. */
export async function taskUpdateState(source: PaseoAgentRefetchResult | null, paseo: PaseoApi): Promise<TaskUpdateState> {
  const { workspaceId, ...state } = await taskPlacementState(source);
  if (!workspaceId) return state;
  return workspaceState(source!.agent.cwd, workspaceId, await paseo.workspaces.ref(workspaceId).refresh(), state.issue);
}

/**
 * The workspaces of `ids`, read the way `workspaces.ref(id).refresh()` reads
 * one: pages of 200, background included, stopping once every id has turned
 * up, and to the last page while one has not. Like the SDK's null, a miss
 * can mean an archived record; recovery inspection below resolves those ids.
 * The daemon rebuilds the whole directory for each page, so one scan per
 * batch replaces one per card.
 */
async function listTaskWorkspaces(paseo: PaseoApi, ids: ReadonlySet<string>): Promise<ReadonlyMap<string, PaseoWorkspace>> {
  const workspaces = new Map<string, PaseoWorkspace>();
  const remaining = new Set(ids);
  let cursor: string | undefined;
  while (remaining.size > 0) {
    const page = await paseo.workspaces.list({ filter: { includeBackground: true }, page: { limit: 200, ...(cursor ? { cursor } : {}) } });
    for (const entry of page.entries) if (remaining.delete(entry.id)) workspaces.set(entry.id, entry);
    cursor = page.pageInfo.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return workspaces;
}

export async function taskUpdateIssue(source: PaseoAgentRefetchResult | null, paseo: PaseoApi): Promise<TaskIssue | null> {
  return (await taskUpdateState(source, paseo)).issue;
}

type RecoveryDaemon = Pick<HostDaemon, "inspectWorkspaceRecovery" | "restoreWorkspace" | "close">;

const RECOVERY_BATCH_SIZE = 4;

/** The active directory omits archived records; only the host can distinguish them from missing ones. */
async function inspectArchivedWorkspaces(ids: string[], connect: () => Promise<RecoveryDaemon | null>) {
  const states = new Map<string, "restore" | "unarchive" | "workspace_unavailable" | "host_unavailable" | "unsupported">();
  if (ids.length === 0) return states;
  const daemon = await connect();
  if (!daemon) return new Map(ids.map((id) => [id, "host_unavailable" as const]));
  try {
    if (!daemon.inspectWorkspaceRecovery || !daemon.restoreWorkspace) return new Map(ids.map((id) => [id, "unsupported" as const]));
    const inspect = daemon.inspectWorkspaceRecovery.bind(daemon);
    for (let first = 0; first < ids.length; first += RECOVERY_BATCH_SIZE) {
      const results = await Promise.allSettled(ids.slice(first, first + RECOVERY_BATCH_SIZE).map(async (id) => {
        const recovery = await inspect(id);
        states.set(id, recovery.kind === "recoverable" ? recovery.action : "workspace_unavailable");
      }));
      for (const result of results) if (result.status === "rejected") throw result.reason;
    }
    return states;
  } finally {
    await daemon.close().catch(() => {});
  }
}

export function createTaskAvailability(settings: PluginSettings<typeof titleGenerationSettingsSchema>, canRename: () => boolean, canUnarchive: () => Promise<boolean>, connect: () => Promise<RecoveryDaemon | null>) {
  type Round = { deadline: number; expires: number; read: Promise<Map<string, PaseoAgentRefetchResult> | null>; timer?: NodeJS.Timeout; users: number; failed: boolean };
  const hosts = new WeakMap<PaseoApi, Map<string, Round>>();
  // In 0.23 each call gets a disposable API. The authenticated origin
  // identifies batches from the same session without keeping its API alive.
  const sessions = new Map<string, Round>();
  const agentsForRound = async (paseo: PaseoApi, roundId: string, session?: string) => {
    let rounds = session ? sessions : hosts.get(paseo);
    if (!rounds) hosts.set(paseo, rounds = new Map());
    if (session) roundId = JSON.stringify([session, roundId]);
    const now = Date.now();
    for (const [id, round] of rounds) if (round.expires <= now) { if (round.timer) clearNodeTimeout(round.timer); rounds.delete(id); }
    const arm = (round: Round) => {
      if (round.timer) clearNodeTimeout(round.timer);
      round.expires = round.failed || round.users ? round.deadline : Math.min(round.deadline, Date.now() + 3_000);
      if (!Number.isFinite(round.expires)) return;
      round.timer = setNodeTimeout(() => { if (rounds.get(roundId) === round) rounds.delete(roundId); }, Math.max(0, round.expires - Date.now())) as unknown as NodeJS.Timeout;
      round.timer.unref();
    };
    let round = rounds.get(roundId);
    if (!round) {
      while (rounds.size >= 16) {
        const oldest = rounds.keys().next().value!;
        const timer = rounds.get(oldest)!.timer;
        if (timer) clearNodeTimeout(timer);
        rounds.delete(oldest);
      }
      const read = (async () => {
        const agents = new Map<string, PaseoAgentRefetchResult>();
        const cursors = new Set<string>();
        let cursor: string | undefined;
        for (let count = 0; count < 1000; count++) {
          const page = await paseo.agents.list({ filter: { includeBackground: true }, page: { limit: 200, ...(cursor ? { cursor } : {}) } });
          for (const entry of page.entries) agents.set(entry.agent.id, entry);
          cursor = page.pageInfo.nextCursor ?? undefined;
          if (!cursor) return agents;
          if (cursors.has(cursor)) throw new Error("Agent availability list repeated cursor");
          cursors.add(cursor);
        }
        throw new Error("Agent availability list exceeded page limit");
      })().catch((error: unknown) => {
        console.error("Task availability agent list failed; reading by id", error);
        return null;
      });
      round = { deadline: Infinity, expires: Infinity, read, users: 0, failed: false };
      rounds.set(roundId, round);
      const created = round;
      void read.then((agents) => {
        if (rounds.get(roundId) !== created) return;
        created.failed = agents === null;
        created.deadline = Date.now() + 30_000;
        arm(created);
      });
    }
    const active = round;
    active.users++;
    if (Number.isFinite(active.deadline)) arm(active);
    const release = () => {
      active.users--;
      if (active.users || rounds.get(roundId) !== active) return;
      arm(active);
    };
    return { agents: await active.read, release };
  };
  return async (paseo: PaseoApi, agentIds: string[], roundId?: string, permissions?: readonly string[], session?: string) => {
    const canReadProviders = !permissions || permissions.includes("daemon.read") || permissions.includes("hub.execute");
    const [config, providers, unarchive] = await Promise.all([settings.read(), canReadProviders ? paseo.providers.snapshot() : { entries: [] }, canUnarchive()]);
    const catalogs = new Map<string, Promise<Pick<PaseoProviderModelsResult, "error" | "models">>>();
    const entries = [];
    // Resolve every agent's workspace id before reading workspace pages. Missing
    // list entries are read by id, including agents archived during paging.
    const listed = roundId ? await agentsForRound(paseo, roundId, session) : null;
    const placements = [];
    let workspaceReader = paseo;
    try {
      for (const agentId of [...new Set(agentIds)]) {
        let source = listed?.agents?.get(agentId) ?? null;
        if (!source && permissions) {
          const result = await callerAgent(paseo, agentId);
          source = result.source;
          if (result.api !== paseo) workspaceReader = result.api;
        } else if (!source) source = await paseo.agents.ref(agentId).refresh();
        placements.push({ agentId, source, placement: await taskPlacementState(source) });
      }
    } finally {
      listed?.release();
    }
    const workspaceIds = new Set(placements.flatMap(({ placement }) => placement.workspaceId ? [placement.workspaceId] : []));
    const workspaces = await listTaskWorkspaces(workspaceReader, workspaceIds);
    const recoveries = await inspectArchivedWorkspaces([...workspaceIds].filter((id) => !workspaces.has(id)), connect);
    // Cards share provider catalogs within this batch.
    for (const { agentId, source, placement: { workspaceId, ...placed } } of placements) {
      const { issue, archivedWorkspaceId } = workspaceId ? workspaceState(source!.agent.cwd, workspaceId, workspaces.get(workspaceId) ?? null, placed.issue) : placed;
      if (issue || !source) {
        const recovery = archivedWorkspaceId ? recoveries.get(archivedWorkspaceId) : undefined;
        let code = issue!.code;
        if (recovery === "restore" || (recovery === "unarchive" && code !== "directory_missing")) code = "workspace_archived";
        else if (recovery === "host_unavailable" || recovery === "unsupported") code = recovery;
        const availability = unavailableTask({ ...issue!, code });
        if (source && availability.issue?.code === "workspace_archived") {
          if (!unarchive) availability.blocked.unarchive = { code: "unsupported", detail: null };
          else if (!providers.entries.some((entry) => entry.provider === source.agent.provider && entry.enabled && entry.status === "ready")) {
            availability.blocked.unarchive = { code: "provider_unavailable", detail: source.agent.provider };
          } else delete availability.blocked.unarchive;
          // Archiving is normal task history, not a failed workspace. Keep operation guards until unarchived.
          availability.issue = availability.blocked.unarchive ?? null;
        }
        entries.push({ agentId, availability });
        continue;
      }
      const blocked: TaskAvailability["blocked"] = {};
      if (!canRename()) blocked.rename = blocked.autoTitle = { code: "unsupported", detail: null };
      if (!unarchive) blocked.unarchive = { code: "unsupported", detail: null };
      if (!blocked.unarchive && !providers.entries.some((entry) => entry.provider === source.agent.provider && entry.enabled && entry.status === "ready")) {
        blocked.unarchive = { code: "provider_unavailable", detail: source.agent.provider };
      }
      if (!blocked.autoTitle) {
        if (config.status !== "ready" || config.values.customModel && (!config.values.provider || !config.values.model)) {
          blocked.autoTitle = { code: "title_settings_invalid", detail: null };
        } else {
          const provider = config.values.customModel ? config.values.provider : source.agent.provider;
          const model = config.values.customModel ? config.values.model : source.agent.model;
          const entry = providers.entries.find((candidate) => candidate.provider === provider && candidate.enabled && candidate.status === "ready");
          if (!entry) {
            blocked.autoTitle = { code: "provider_unavailable", detail: provider };
          } else if (config.values.customModel && entry.modes && !helperRestrictionsFor(provider, entry.modes).supported) {
            // Without listed modes the generator reads them itself and reports the same code.
            blocked.autoTitle = { code: "provider_unrestricted", detail: provider };
          } else if (permissions && !permissions.includes("daemon.read")) {
            blocked.autoTitle = { code: "unsupported", detail: null };
          } else if (!model) {
            blocked.autoTitle = { code: "model_unavailable", detail: null };
          } else {
            if (!catalogs.has(provider)) catalogs.set(provider, paseo.providers.listModels(provider).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) })));
            const catalog = await catalogs.get(provider)!;
            if (catalog.error || !catalog.models?.some((entry) => entry.id === model && entry.isSelectable !== false)) blocked.autoTitle = { code: "model_unavailable", detail: catalog.error ?? model };
          }
        }
      }
      entries.push({ agentId, availability: { issue: blocked.rename ?? blocked.autoTitle ?? blocked.unarchive ?? null, blocked } });
    }
    return { entries };
  };
}
