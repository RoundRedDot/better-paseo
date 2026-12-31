import { callerAgent, requireTaskRead, requireTaskWrite } from "./access";
import { sessionHomes } from "../session-home";
import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import { execCommand, type PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "../paseo-types";
import { TASKS_SETTINGS } from "../../shared/tasks-settings";
import { subagentReadKey } from "../../shared/subagent-read";
import { createStopMarks, createSubagentMarks, readMarksPath, stopMarksPath, unreadMarksPath, type SubagentMarksStore } from "./stop-marks";
import { withWorkspaceApi, workspaceApi, closeWorkspaceSession, connectHostDaemon, createSubagentWatch, hasHostDaemon, type HostDaemon, type SubagentWatch } from "./provider-subagents";
import { iconThemeColor } from "./icon-color";
import { createSessionTokenReader, createSessionTokenWatch, type SessionTokenReader } from "./session-tokens";
import { createParentOriginWatch, type ParentOriginWatch } from "./parent-origins";
import { tasksArchiveSubagentRpc, tasksCapabilitiesRpc, tasksChunkRpc, tasksLabelsRpc, tasksParentOriginsRpc, tasksProjectIconsRpc, tasksReadRpc, tasksReadSubagentRpc, tasksReadsRpc, tasksRenameRpc, tasksStopRpc, tasksStoppedRpc, tasksSessionTokensRpc, tasksSessionTokensWatch, tasksSubagentArchivesRpc, tasksSubagentMarksRpc, tasksSubagentTimelineRpc, tasksSubagentsRpc, tasksSyncRpc, tasksUnarchiveRpc, tasksUnarchiveSubagentRpc, tasksUnreadClearRpc, tasksUnreadRpc, tasksUnreadSubagentRpc, tasksUnreadsRpc } from "../../shared/tasks-rpc";

import { TASKS_CHUNK } from "../tasks-chunk";
import { registerTitleGeneration } from "./title-generation";
import { tasksAvailabilityRpc } from "../../shared/task-availability";
import { createTaskAvailability, taskDirectoryIssue, taskIssueError, taskUpdateIssue, taskUpdateState } from "./availability";
import { conversationSearchRpc } from "../../shared/conversation-search";
import { searchConversationPage } from "./conversation-search";
import { createErrorDismissals } from "./error-dismissals";
import { createHostAppearances } from "./host-appearances";
import { hostAppearancesRpc, publishHostAppearancesRpc } from "../../shared/host-appearance-rpc";
import { tasksAccessRpc, tasksAccessWatch, tasksDismissErrorRpc, tasksErrorDismissalsRpc, tasksInspectWorkspaceArchiveRpc } from "../../shared/tasks-rpc";
import { archiveOwner, inspectWorkspaceArchive } from "./inspect-workspace-archive";

const AGENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const STOP_TIMEOUT_MS = 10_000;
/** A reload resumes the provider's session, which can take a while (a Codex rollout). */
const UNARCHIVE_TIMEOUT_MS = 60_000;
/** The daemon loads an agent from storage before clearing it; one it cannot find gets no answer at all. */
const READ_TIMEOUT_MS = 10_000;
const POLL_FIELD_TIMEOUT_MS = 1_500;
const LABELS_TIMEOUT_MS = 10_000;
const LABELS_TTL_MS = 30_000;
const RENAME_TIMEOUT_MS = 10_000;

type CliStopOutput = { stoppedCount: number; agentIds: string[] };

/** How to run the Paseo CLI: an executable, or this process's Node with the CLI's script. */
interface CliCommand {
  command: string;
  args: string[];
}

let cliPromise: Promise<CliCommand | null> | null = null;

async function isExecutableFile(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function packageVersion(path: string): Promise<string | null> {
  try {
    const version = (JSON.parse(await readFile(path, "utf8")) as { version?: unknown }).version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/** The version of the `@getpaseo/server` package holding `file`, read from the nearest such package.json above it. */
async function serverVersion(file: string): Promise<string | null> {
  let directory = dirname(await realpath(file).catch(() => file));
  for (;;) {
    try {
      const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as { name?: unknown; version?: unknown };
      if (manifest.name === "@getpaseo/server") return typeof manifest.version === "string" ? manifest.version : null;
    } catch {
      // No package.json here, or not one we can read: keep climbing.
    }
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

/**
 * The CLI installed with the daemon running this plugin, found as the daemon
 * finds its own (`resolvePaseoCliExecutablePath` in `@getpaseo/server`'s
 * terminal.js): the plugin process runs from `@getpaseo/server`'s
 * `plugin-process.js` (`process.argv[1]`), so `@getpaseo/cli` resolves from
 * there in an npm prefix or global install. A daemon started from such a CLI
 * sets no `PASEO_CLI`, and its bin is often not on `PATH`. A CLI of another
 * version than the daemon's belongs to some other install and is left alone.
 * The bin is a Node script: it runs with this process's Node, as its shebang
 * would run it with whichever `node` is first on `PATH`.
 */
async function hostCli(entry: string | undefined): Promise<CliCommand | null> {
  if (!entry) return null;
  let bin: string;
  try {
    bin = createRequire(entry).resolve("@getpaseo/cli/bin/paseo");
  } catch {
    return null;
  }
  try {
    if (!(await stat(bin)).isFile()) return null;
  } catch {
    return null;
  }
  const cli = await packageVersion(join(dirname(bin), "..", "package.json"));
  const daemon = await serverVersion(entry);
  if (!cli || !daemon || cli !== daemon) return null;
  // The bin's own shebang flag, where this Node knows it.
  const quiet = process.allowedNodeEnvironmentFlags.has("--disable-warning") ? ["--disable-warning=DEP0040"] : [];
  return { command: process.execPath, args: [...quiet, bin] };
}

/** `PASEO_CLI` (Paseo desktop sets it), then `paseo` on `PATH`, then the CLI installed with this daemon. */
async function findCli(): Promise<CliCommand | null> {
  const configured = process.env.PASEO_CLI;
  if (configured && (await isExecutableFile(configured))) return { command: configured, args: [] };

  for (const entry of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(entry || process.cwd(), "paseo");
    if (await isExecutableFile(candidate)) return { command: candidate, args: [] };
  }

  return await hostCli(process.argv[1]);
}

function resolveCli(): Promise<CliCommand | null> {
  if (!cliPromise) cliPromise = findCli().catch(() => null);
  return cliPromise;
}

function runCli(cli: CliCommand, args: string[], timeout: number) {
  return execCommand(cli.command, [...cli.args, ...args], { timeout, env: process.env });
}

function isCliStopOutput(value: unknown): value is CliStopOutput {
  if (typeof value !== "object" || value === null) return false;
  const output = value as { stoppedCount?: unknown; agentIds?: unknown };
  return (
    typeof output.stoppedCount === "number" &&
    Array.isArray(output.agentIds) &&
    output.agentIds.every((agentId) => typeof agentId === "string")
  );
}

function cliErrorMessage(error: unknown, doing = "stopping", verb = "stop"): string {
  if (typeof error === "object" && error !== null) {
    const failure = error as { code?: unknown; message?: unknown };
    if (failure.code === "ETIMEDOUT" || /timed? out/i.test(String(failure.message ?? ""))) {
      return `Paseo CLI timed out while ${doing} the agent.`;
    }
    if (typeof failure.code === "number") return `Paseo CLI exited with code ${failure.code}.`;
    if (failure.code === "ENOENT") return "Paseo CLI could not be started.";
  }
  return `Paseo CLI failed to ${verb} the agent.`;
}

async function stopAgent(cli: CliCommand, agentId: string, paseo: PaseoApi): Promise<{ ok: boolean; error: string | null }> {
  if (!AGENT_ID_PATTERN.test(agentId)) return { ok: false, error: "Invalid agent ID." };

  const agent = paseo.agents.ref(agentId);
  try {
    const snapshot = await agent.refresh();
    if (!snapshot) return { ok: false, error: "Agent not found." };
    if (snapshot.agent.status === "idle") {
      const questions = snapshot.agent.pendingPermissions.filter((request) =>
        request.provider === "codex" && request.name === "request_user_input_async");
      if (questions.length === 0) return { ok: false, error: "Agent is not running and has no pending async questions." };
      for (const question of questions) {
        await agent.respondToPermission({ requestId: question.id, response: { behavior: "deny", message: "Interrupted" } });
      }
      return { ok: true, error: null };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  try {
    const { stdout } = await runCli(cli, ["agent", "stop", agentId, "--json"], STOP_TIMEOUT_MS);

    let output: unknown;
    try {
      output = JSON.parse(stdout);
    } catch {
      return { ok: false, error: "Paseo CLI returned invalid JSON." };
    }
    if (!isCliStopOutput(output)) return { ok: false, error: "Paseo CLI returned an unexpected response." };
    if (output.stoppedCount !== 1 || !output.agentIds.includes(agentId)) return { ok: false, error: "Paseo CLI did not stop the agent." };
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: cliErrorMessage(error) };
  }
}

async function unarchiveAgent(cli: CliCommand, agentId: string): Promise<{ ok: boolean; error: string | null }> {
  if (!AGENT_ID_PATTERN.test(agentId)) return { ok: false, error: "Invalid agent ID." };

  try {
    // A reload interrupts a live agent: only an archived one is reloaded.
    const { stdout } = await runCli(cli, ["agent", "inspect", agentId, "--json"], STOP_TIMEOUT_MS);
    let inspected: unknown;
    try {
      inspected = JSON.parse(stdout);
    } catch {
      return { ok: false, error: "Paseo CLI returned invalid JSON." };
    }
    const archived = (inspected as { Archived?: unknown } | null)?.Archived;
    if (typeof archived !== "boolean") return { ok: false, error: "Paseo CLI returned an unexpected response." };
    if (!archived) return { ok: true, error: null };

    await runCli(cli, ["agent", "reload", agentId, "--json"], UNARCHIVE_TIMEOUT_MS);
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: cliErrorMessage(error, "unarchiving", "unarchive") };
  }
}

/** How the server reaches this host's daemon for `tasks.read`; tests pass their own. */
export interface HostDaemonAccess {
  available(): boolean;
  connect(): Promise<HostDaemon | null>;
}

const hostDaemon: HostDaemonAccess = { available: hasHostDaemon, connect: connectHostDaemon };

async function renameAgent(host: HostDaemonAccess, agentId: string, title: string): Promise<{ ok: boolean; error: string | null }> {
  const daemon = await host.connect();
  if (!daemon) return { ok: false, error: "Could not reach the Paseo daemon." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The Paseo daemon did not answer.")), RENAME_TIMEOUT_MS);
    });
    await Promise.race([daemon.updateAgent(agentId, { name: title }), timeout]);
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
    await daemon.close().catch(() => {});
  }
}

type ProjectIconEntry = { projectId: string; icon: { data: string; mimeType: string; color: string | null } | null };

/**
 * The projects' icons over one daemon connection; null when it cannot be
 * reached, has no icon API or does not answer in time. A project the daemon
 * fails to read gets no icon, so the others still draw theirs.
 */
async function readProjectIcons(host: HostDaemonAccess, projectIds: readonly string[]): Promise<ProjectIconEntry[] | null> {
  const daemon = await host.connect();
  if (!daemon) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const getProjectIcon = daemon.getProjectIcon?.bind(daemon);
    if (!getProjectIcon) return null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), LABELS_TIMEOUT_MS);
    });
    const read = Promise.all(
      [...new Set(projectIds)].map(async (projectId): Promise<ProjectIconEntry> => {
        const result = await getProjectIcon(projectId).catch(() => null);
        const icon = result?.icon;
        return { projectId, icon: icon ? { data: icon.data, mimeType: icon.mimeType, color: iconThemeColor(icon.data, icon.mimeType) } : null };
      }),
    );
    return await Promise.race([read, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    await daemon.close().catch(() => {});
  }
}

/** A provider subagent's timeline rows with their message times; the error says why there are none. */
export async function readSubagentTimeline(
  host: HostDaemonAccess,
  input: { parentAgentId: string; subagentId: string; direction: "after" | "tail"; limit: number },
): Promise<{ rows: Array<{ type: string; text?: string; timestamp?: string }>; error: string | null }> {
  const daemon = await host.connect();
  if (!daemon) return { rows: [], error: "Could not reach the Paseo daemon." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const fetchTimeline = daemon.fetchProviderSubagentTimeline?.bind(daemon);
    if (!fetchTimeline) return { rows: [], error: "This Paseo cannot read subagent timelines." };
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The Paseo daemon did not answer.")), LABELS_TIMEOUT_MS);
    });
    const page = await Promise.race([fetchTimeline(input.parentAgentId, input.subagentId, { direction: input.direction, limit: input.limit }), timeout]);
    return {
      rows: page.rows.map(({ item, timestamp }) => ({ type: item.type, timestamp, ...(typeof item.text === "string" ? { text: item.text } : {}) })),
      error: null,
    };
  } catch (error) {
    return { rows: [], error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
    await daemon.close().catch(() => {});
  }
}

type WorkspaceLabels = Array<{ name: string; color: string }>;

/** The daemon's label definitions; null when it cannot be reached, has no labels API or does not answer in time. */
async function readLabels(host: HostDaemonAccess): Promise<WorkspaceLabels | null> {
  const daemon = await host.connect();
  if (!daemon) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (typeof daemon.listWorkspaceLabels !== "function") return null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), LABELS_TIMEOUT_MS);
    });
    const { labels } = await Promise.race([daemon.listWorkspaceLabels(), timeout]);
    return labels.map(({ name, color }) => ({ name, color }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    await daemon.close().catch(() => {});
  }
}

async function markRead(host: HostDaemonAccess, agentIds: string[]): Promise<{ ok: boolean; error: string | null }> {
  if (!agentIds.every((agentId) => AGENT_ID_PATTERN.test(agentId))) return { ok: false, error: "Invalid agent ID." };
  const daemon = await host.connect();
  if (!daemon) return { ok: false, error: "Could not reach the Paseo daemon." };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), READ_TIMEOUT_MS);
    });
    const clear = async () => {
      for (const agentId of agentIds) {
        const source = await daemon.fetchAgent(agentId);
        const issue = source ? await taskDirectoryIssue(source.agent.cwd) : { code: "agent_missing" as const, detail: null };
        if (issue) return { ok: false, error: taskIssueError(issue) };
      }
      await daemon.clearAgentAttention(agentIds);
      return { ok: true, error: null };
    };
    return await Promise.race([clear(), timeout]);
  } catch {
    return { ok: false, error: "The Paseo daemon did not mark the agent read." };
  } finally {
    clearTimeout(timer);
    await daemon.close().catch(() => {});
  }
}

/**
 * Asks the daemon to mark these agents unread when its client exposes
 * `markAgentUnread`. The board's own mark already moved the card, so a
 * missing method, a refused agent, or a daemon that cannot be reached
 * changes nothing the caller sees. Not awaited by the RPC.
 */
async function markDaemonUnread(host: HostDaemonAccess, agentIds: string[]): Promise<void> {
  if (!host.available()) return;
  const daemon = await host.connect();
  if (!daemon || typeof daemon.markAgentUnread !== "function") {
    await daemon?.close().catch(() => {});
    return;
  }
  try {
    for (const agentId of agentIds) {
      try {
        await daemon.markAgentUnread(agentId);
      } catch {
        // One agent can refuse (still running, already unread). The card has moved.
      }
    }
  } finally {
    await daemon.close().catch(() => {});
  }
}

/**
 * The Tasks board's settings record, stop, read, subagent and unarchive RPCs. The
 * stops `tasks.stopped` answers with, and the reads `tasks.reads` answers
 * with, live in files under the plugin's data directory, so they outlive a
 * daemon restart; a mark goes when the agent starts a new turn or is
 * archived, and when it is 30 days old. The provider
 * subagents `tasks.subagents` answers with live in memory, as the daemon's do.
 * The parents whose archive detached a child (`tasks.parent-origins`) are
 * inferred from the agents the server follows, and kept in a file.
 */
export function registerTasksServer(
  server: PluginServerContext,
  stops = createStopMarks(stopMarksPath()),
  subagents: SubagentWatch = createSubagentWatch(),
  host: HostDaemonAccess = hostDaemon,
  reads = createStopMarks(readMarksPath()),
  tokens: SessionTokenReader = createSessionTokenReader(sessionHomes(server, 5_000)),
  parentOrigins: ParentOriginWatch = createParentOriginWatch(),
  unreads = createStopMarks(unreadMarksPath()),
  subagentMarksOrLegacyReads?: SubagentMarksStore | ReturnType<typeof createStopMarks>,
): () => void {
  const isMarksStore = (value: unknown): value is SubagentMarksStore => (
    typeof value === "object" && value !== null && typeof (value as SubagentMarksStore).snapshot === "function"
  );
  const subagentMarks: SubagentMarksStore = isMarksStore(subagentMarksOrLegacyReads)
    ? subagentMarksOrLegacyReads
    : subagentMarksOrLegacyReads
      ? {
          revision: () => 0,
          async snapshot() {
            const list = await subagentMarksOrLegacyReads.list();
            return { reads: list.map(({ agentId, stoppedAt }) => ({ agentId, readAt: stoppedAt })), unreads: [], archives: [] };
          },
          markRead: (key) => subagentMarksOrLegacyReads.mark(key),
          markReadMany: (keys) => subagentMarksOrLegacyReads.mark([...keys]),
          markUnread: async () => {},
          archive: async () => {},
          unarchive: async () => {},
        }

      : createSubagentMarks();

  const errorDismissals = createErrorDismissals();
  server.handle(tasksErrorDismissalsRpc, async (_input, context) => {
    requireTaskRead(context);
    return { entries: await errorDismissals.list() };
  });
  server.handle(tasksDismissErrorRpc, async ({ agentId, error }, context) => {
    requireTaskWrite(context);
    return errorDismissals.dismiss(agentId, error);
  });
  // Host colours and icons the user's devices set, shared between them (`host-appearance-rpc.ts`).
  const hostAppearances = createHostAppearances();
  server.handle(hostAppearancesRpc, async () => ({ records: await hostAppearances.list() }));
  server.handle(publishHostAppearancesRpc, async (record) => ({ records: await hostAppearances.publish(record) }));
  const tasksSettings = server.registerSettings(TASKS_SETTINGS);
  server.handle(tasksAccessRpc, async (_input, context) => {
    const state = await tasksSettings.read();
    if (state.status !== "ready") return { status: "invalid" as const };
    // Before 0.23 every RPC was owner-only and there was no account on the context.
    const { account } = context as { account?: { permissions: readonly string[] } };
    if (account && !account.permissions.includes("workspace.read")) return { status: "invalid" as const };
    const write = !account || account.permissions.includes("workspace.write");
    const access = !write ? "read" as const : !account || account.permissions.includes("daemon.manage")
      ? "owner" as const : "write" as const;
    const identity = archiveOwner(server, context);
    return { status: "ready" as const, access, scoped: !!account, values: state.values, ...(identity && { archiveOwner: identity.owner }) };
  });
  server.handle(tasksInspectWorkspaceArchiveRpc, (input, context) => inspectWorkspaceArchive(server, host, context, input));
  // Events are invalidations only. The next RPC uses the caller's current permissions.
  const watchers = new Map<() => void, string>();
  server.handle(tasksAccessWatch, (_input, context) => {
    const { account } = context as typeof context & { account?: { id: string } };
    if (!account) throw new Error("Board access notifications require account support");
    const notify = () => {
      void context.push({}).catch(() => watchers.delete(notify));
    };
    watchers.set(notify, account.id);
    // A channel reattaches the subscription on reconnect without resolving ready again.
    notify();
    context.signal.addEventListener("abort", () => watchers.delete(notify), { once: true });
  });
  if ("paseo" in server) {
    type Change = { accountId: string; permissionsChanged?: boolean };
    const hooks = server as unknown as { addHook(name: "access.account.change.after", run: (event: Change) => void): void };
    hooks.addHook("access.account.change.after", (event) => {
      if (event.permissionsChanged) {
        for (const [notify, id] of watchers) if (event.accountId === id) notify();
      }
    });
  }
  let disposed = false;
  let tasksEnabled: boolean | null = null;
  let tasksEnabledRead: Promise<boolean> | null = null;
  let enabledVersion = 0;
  const applyTasksEnabled = (state: { status: string; values?: { enabled?: boolean } } | undefined) => {
    if (disposed) return false;
    enabledVersion += 1;
    const next = state?.status === "ready" ? state.values?.enabled !== false : false;
    tasksEnabled = next;
    if (!next) {
      subagents.stop?.();
      parentOrigins.stop?.();
    }
    return next;
  };
  const hasSettingsSubscribe = typeof tasksSettings?.subscribe === "function";
  const stopSettingsWatch = hasSettingsSubscribe
    ? tasksSettings.subscribe((state) => {
      applyTasksEnabled(state);
      for (const notify of watchers.keys()) notify();
    })
    : () => {};
  const isTasksEnabled = (): Promise<boolean> => {
    if (disposed) return Promise.resolve(false);
    if (typeof tasksSettings?.read !== "function") return Promise.resolve(true);
    if (hasSettingsSubscribe && tasksEnabled !== null) return Promise.resolve(tasksEnabled);
    if (!tasksEnabledRead) {
      const version = enabledVersion;
      const pending = tasksSettings.read().then(
        (state) => {
          if (disposed) return false;
          if (version !== enabledVersion) return tasksEnabled ?? false;
          if (!hasSettingsSubscribe) {
            const next = state?.status === "ready" ? state.values?.enabled !== false : false;
            if (!next) {
              subagents.stop?.();
              parentOrigins.stop?.();
            }
            return next;
          }
          return applyTasksEnabled(state);
        },
        () => {
          if (disposed) return false;
          if (version !== enabledVersion) return tasksEnabled ?? false;
          // Keep the last known state (or default enabled before any read succeeded) on transient settings read failures.
          return tasksEnabled ?? true;
        },
      ).finally(() => {
        if (tasksEnabledRead === pending) tasksEnabledRead = null;
      });
      tasksEnabledRead = pending;
    }
    return tasksEnabledRead;
  };
  const stillEnabledNow = () => !disposed && (!hasSettingsSubscribe || tasksEnabled !== false);
  const whenTasksEnabled = (paseo: PaseoApi | undefined, run: (api: PaseoApi | undefined) => unknown) => {
    void isTasksEnabled().then((enabled) => {
      if (!enabled || !stillEnabledNow()) return;
      if (!paseo) return run(undefined);
      return withWorkspaceApi(paseo, (api) => stillEnabledNow() && run(api));
    }).catch((error: unknown) => {
      console.error(`[better-paseo] tasks watch failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  const titleSettings = registerTitleGeneration(server, (agentId, title) => renameAgent(host, agentId, title), host.available, async (agentId) => {
    const daemon = await host.connect();
    if (!daemon) throw new Error("Could not reach the Paseo daemon.");
    try {
      if (!daemon.deleteAgent) throw new Error("This Paseo cannot delete agents.");
      await daemon.deleteAgent(agentId);
    } finally {
      await daemon.close();
    }
  });
  const availability = createTaskAvailability(titleSettings, host.available, async () => (await resolveCli()) !== null, host.connect);
  server.handle(tasksAvailabilityRpc, async (input, context) => {
    const account = requireTaskRead(context);
    const session = (context as { origin?: { sessionId?: string } }).origin?.sessionId;
    return availability(account ? context.paseo : await workspaceApi(context.paseo), input.agentIds, input.roundId,
      account?.permissions, account && session ? JSON.stringify([account.id, session]) : undefined);
  });
  server.handle(conversationSearchRpc, async (input, context) => {
    const api = requireTaskRead(context) ? (await callerAgent(context.paseo, input.parentAgentId ?? input.agentId)).api : await workspaceApi(context.paseo);
    return searchConversationPage(api, host, input);
  });
  // A new turn means a new prompt: the agent is no longer "stopped manually", nor read.
  server.addHook("agent.turn.before", async ({ agent }, context) => {
    whenTasksEnabled(context?.paseo, (api) => {
      void subagents.ensure(api);
      void parentOrigins.ensure(api);
    });
    await Promise.all([stops.clear(agent.id), reads.clear(agent.id), unreads.clear(agent.id)]);
  });
  // A session opened from storage replays its subagents without an update; read its list after.
  server.addHook("agent.open.before", async ({ request }, context) => {
    if (request.purpose === "interactive" && request.reason !== "create") {
      whenTasksEnabled(context?.paseo, (api) => subagents.loaded(api, request.agentId));
    }
  });
  // A child created now is followed from its first snapshot, before its parent can be archived.
  server.addHook("agent.create.after", async (_event, context) => {
    whenTasksEnabled(context?.paseo, (api) => parentOrigins.ensure(api));
  });
  server.addHook("agent.archive.after", async ({ agent, archivedAt }, context) => {
    subagents.dropParent(agent.id);
    // Its survivors are detached after this hook, and read again for a while: not awaited.
    whenTasksEnabled(context?.paseo, (api) => parentOrigins.archived(api, agent.id, archivedAt).catch((error: unknown) => {
      console.error(`[better-paseo] parent origins after archiving ${agent.id}: ${error instanceof Error ? error.message : String(error)}`);
    }));
    await Promise.all([stops.clear(agent.id), reads.clear(agent.id), unreads.clear(agent.id)]);
  });
  const listAgentReads = async () => (await reads.list()).map(({ stoppedAt, ...mark }) => ({ ...mark, readAt: stoppedAt }));
  const listAgentUnreads = async () => (await unreads.list()).map(({ agentId, stoppedAt }) => ({ agentId, unreadAt: stoppedAt }));
  const readOrigins = async (paseo: PaseoApi | undefined, since?: string) => {
    const disabled = () => ({ version: "disabled", origins: since === "disabled" ? null : [] });
    if (disposed || !(await isTasksEnabled()) || !stillEnabledNow()) return disabled();
    const api = paseo && await workspaceApi(paseo);
    if (!stillEnabledNow()) return disabled();
    return parentOrigins.read(api, since);
  };
  server.handle(tasksParentOriginsRpc, ({ since }, context) => {
    requireTaskRead(context);
    return readOrigins(context?.paseo, since);
  });
  // A slow or failed field keeps its previous value without blocking the other fields.
  async function pollField<T>(field: string, read: Promise<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Task poll timed out")), POLL_FIELD_TIMEOUT_MS);
      });
      return await Promise.race([read, timeout]);
    } catch (error) {
      console.error("[better-paseo] tasks.sync", field, error);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  server.handle(tasksSyncRpc, async ({ originsSince }, context) => {
    requireTaskRead(context);
    // Use the persisted snapshot now. Starting the workspace subscription may involve a cold connection.
    if (context?.paseo) whenTasksEnabled(context.paseo, (api) => parentOrigins.ensure(api));
    const [reads, unreads, origins] = await Promise.all([
      pollField("reads", listAgentReads()),
      pollField("unreads", listAgentUnreads()),
      pollField("origins", readOrigins(undefined, originsSince)),
    ]);
    return { reads, unreads, origins };
  });
  server.handle(tasksStoppedRpc, async (_input, context) => {
    requireTaskRead(context);
    return { stops: await stops.list() };
  });
  server.handle(tasksSessionTokensRpc, async ({ agentId }, context) => {
    const scoped = requireTaskRead(context);
    const refresh = (api: PaseoApi) => api.agents.ref(agentId).refresh();
    const agent = scoped ? (await callerAgent(context.paseo, agentId)).source?.agent :
      context?.paseo ? (await withWorkspaceApi(context.paseo, refresh).catch(() => null))?.agent : null;
    return { tokens: agent ? await tokens.read(agent) : null };
  });
  const tokenWatch = createSessionTokenWatch(tokens);
  server.handle(tasksSessionTokensWatch, ({ agentId }, context) => {
    const account = requireTaskRead(context);
    const { paseo, push, signal } = context;
    // Returning a promise would close the subscription as soon as setup finishes.
    const start = (api: PaseoApi | undefined) => {
      if (disposed || signal.aborted) return;
      // A shared watch can replay a figure read by another subscriber.
      // Check the caller's live workspace access before sending each change.
      let version = 0;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const release = tokenWatch.watch(agentId, api, (next) => {
        clearTimeout(retry);
        const ticket = ++version;
        const send = async () => {
          if (account && next && !(await callerAgent(paseo, agentId)).source) return;
          if (!signal.aborted && ticket === version) await push({ tokens: next });
        };
        // The shared reader only emits changes. Retry an undelivered value
        // for this subscriber, superseding it on a newer figure or release.
        const deliver = () => {
          void send().catch((error) => {
            if (signal.aborted || ticket !== version) return;
            console.warn("[better-paseo] token update unavailable", error);
            retry = setTimeout(deliver, 5_000);
          });
        };
        deliver();
      });
      signal.addEventListener("abort", () => {
        clearTimeout(retry);
        release();
      }, { once: true });
    };
    // A caller API expires when that subscriber leaves. Only the stable
    // workspace connection can drive a loop shared with later subscribers.
    if (!paseo) return start(undefined);
    void withWorkspaceApi(paseo, start).catch((error) => console.error("[better-paseo] token watch failed", error));
  });
  server.handle(tasksSubagentsRpc, async ({ since }, context) => {
    requireTaskRead(context);
    if (disposed || !(await isTasksEnabled()) || !stillEnabledNow()) return { version: "disabled", subagents: since === "disabled" ? null : [] };
    return subagents.read(context?.paseo && await workspaceApi(context.paseo), since);
  });
  server.handle(tasksSubagentTimelineRpc, async (input, context) => {
    if (requireTaskRead(context) && !(await callerAgent(context.paseo, input.parentAgentId)).source) {
      throw new Error("Parent agent unavailable");
    }
    return readSubagentTimeline(host, input);
  });
  server.handle(tasksChunkRpc, ({ id }) => ({ code: TASKS_CHUNK?.id === id ? TASKS_CHUNK.code : null }));
  server.handle(tasksCapabilitiesRpc, async () => ({ stop: (await resolveCli()) !== null, read: host.available() }));
  // Serialize mutually exclusive transitions (read / unread / archive / unarchive) per provider subagent occurrence key.
  // The lock map stores a settled cleanup promise so rejecting `run` never leaves an unhandled rejection behind.
  const subagentLocks = new Map<string, Promise<void>>();
  const withSubagentLock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const previous = subagentLocks.get(key) ?? Promise.resolve();
    const run = previous.then(fn);
    const cleanup = () => {
      if (subagentLocks.get(key) === tail) subagentLocks.delete(key);
    };
    const tail = run.then(cleanup, cleanup);
    subagentLocks.set(key, tail);
    return run;
  };
  const subagentMarkError = (error: unknown): { ok: false; error: string } => ({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
  /**
   * Check registry when populated: reject running subagents, superseded occurrences,
   * or occurrences missing once the registry has completed its initial seed.
   */
  const subagentOccurrenceIssue = (
    input: { parentAgentId: string; id: string; updatedAt: string },
    allowMissing = false,
  ): string | null => {
    const known = subagents.registry?.read().subagents?.find(
      (item) => item.parentAgentId === input.parentAgentId && item.id === input.id,
    );
    if (!known) {
      if (!allowMissing && subagents.parentSeeded?.(input.parentAgentId)) return "Subagent occurrence not found.";
      return null;
    }
    if (known.status === "running") return "Subagent is still running.";
    if (known.updatedAt !== input.updatedAt) return "Subagent occurrence is stale.";
    return null;
  };

  server.handle(tasksReadSubagentRpc, async (input, context) => {
    requireTaskWrite(context);
    const key = subagentReadKey(input.parentAgentId, input);
    return withSubagentLock(key, async () => {
      const issue = subagentOccurrenceIssue(input);
      if (issue) return { ok: false, error: issue };
      try {
        await subagentMarks.markRead(key);
        return { ok: true, error: null };
      } catch (error) {
        return subagentMarkError(error);
      }
    });
  });
  server.handle(tasksUnreadSubagentRpc, async (input, context) => {
    requireTaskWrite(context);
    const key = subagentReadKey(input.parentAgentId, input);
    return withSubagentLock(key, async () => {
      const issue = subagentOccurrenceIssue(input);
      if (issue) return { ok: false, error: issue };
      try {
        await subagentMarks.markUnread(key);
        return { ok: true, error: null };
      } catch (error) {
        return subagentMarkError(error);
      }
    });
  });
  server.handle(tasksArchiveSubagentRpc, async (input, context) => {
    requireTaskWrite(context);
    const key = subagentReadKey(input.parentAgentId, input);
    return withSubagentLock(key, async () => {
      const issue = subagentOccurrenceIssue(input);
      if (issue) return { ok: false, error: issue };
      try {
        await subagentMarks.archive(key);
        return { ok: true, error: null };
      } catch (error) {
        return subagentMarkError(error);
      }
    });
  });
  server.handle(tasksUnarchiveSubagentRpc, async (input, context) => {
    requireTaskWrite(context);
    const key = subagentReadKey(input.parentAgentId, input);
    return withSubagentLock(key, async () => {
      const issue = subagentOccurrenceIssue(input, true);
      if (issue) return { ok: false, error: issue };
      try {
        await subagentMarks.unarchive(key);
        return { ok: true, error: null };
      } catch (error) {
        return subagentMarkError(error);
      }
    });
  });
  server.handle(tasksSubagentMarksRpc, async (_input, context) => {
    requireTaskRead(context);
    return subagentMarks.snapshot();
  });
  server.handle(tasksSubagentArchivesRpc, async (_input, context) => {
    requireTaskRead(context);
    return { archives: (await subagentMarks.snapshot()).archives };
  });
  server.handle(tasksReadRpc, async ({ agentIds, failures }, context) => {
    requireTaskWrite(context);
    const startedRevision = subagentMarks.revision();
    const result = await markRead(host, agentIds);
    if (result.ok) {
      const failureKeys = failures?.map(failure => subagentReadKey(agentIds[0]!, failure));
      if (failureKeys?.length) {
        // Acquire per-occurrence locks in deterministic order, then commit all failures in one atomic write.
        // Preserve any newer manual subagent unread committed after this parent read began.
        const sortedKeys = [...new Set(failureKeys)].sort();
        const runLocked = (index: number): Promise<void> => (
          index >= sortedKeys.length
            ? subagentMarks.markReadMany(sortedKeys, { preserveUnreadAfterRevision: startedRevision })
            : withSubagentLock(sortedKeys[index]!, () => runLocked(index + 1))
        );
        try {
          await runLocked(0);
        } catch (error) {
          return subagentMarkError(error);
        }
      }
      for (const agentId of agentIds) {
        await reads.mark(agentId, failureKeys);
        await unreads.clear(agentId);
      }
    }
    return result;
  });

  server.handle(tasksUnreadRpc, async ({ agentIds }, context) => {
    requireTaskWrite(context);
    if (!agentIds.every((agentId) => AGENT_ID_PATTERN.test(agentId))) return { ok: false, error: "Invalid agent ID." };
    for (const agentId of agentIds) {
      await reads.clear(agentId);
      await unreads.mark(agentId);
    }
    void markDaemonUnread(host, agentIds).catch(() => {});
    return { ok: true, error: null };
  });
  // Opened from the board: the agent was seen, so its unread mark goes. Opening it elsewhere in Paseo reaches no hook.
  server.handle(tasksUnreadClearRpc, async ({ agentIds }, context) => {
    requireTaskWrite(context);
    if (!agentIds.every((agentId) => AGENT_ID_PATTERN.test(agentId))) return { ok: false, error: "Invalid agent ID." };
    for (const agentId of agentIds) await unreads.clear(agentId);
    return { ok: true, error: null };
  });
  server.handle(tasksUnreadsRpc, async (input, context) => {
    requireTaskRead(context);
    // Modern clients pass `agentOnly: true` and read provider marks from `tasks.subagent-marks`,
    // so a slow or hung provider store never stalls regular agent mark reads.
    if (input?.agentOnly) return { unreads: await listAgentUnreads() };
    const [agentUnreads, subSnapshot] = await Promise.all([
      unreads.list(),
      subagentMarks.snapshot().catch(() => null),
    ]);
    return {
      unreads: [
        ...agentUnreads.map(({ agentId, stoppedAt }) => ({ agentId, unreadAt: stoppedAt })),
        ...(subSnapshot?.unreads ?? []),
      ],
    };
  });
  let labelsCache: { labels: WorkspaceLabels; expires: number } | undefined;
  let labelsPending: ReturnType<typeof readLabels> | undefined;
  server.handle(tasksLabelsRpc, async (_input, context) => {
    requireTaskRead(context);
    if (labelsCache && Date.now() < labelsCache.expires) return { labels: labelsCache.labels };
    labelsPending ??= readLabels(host).then((labels) => {
      if (labels !== null) labelsCache = { labels, expires: Date.now() + LABELS_TTL_MS };
      return labels;
    }).finally(() => { labelsPending = undefined; });
    return { labels: await labelsPending };
  });
  server.handle(tasksRenameRpc, async ({ agentId, title }, context) => {
    const account = requireTaskWrite(context);
    const scoped = account && await callerAgent(context.paseo, agentId);
    const paseo = scoped?.api ?? await workspaceApi(context.paseo);
    const issue = await taskUpdateIssue(scoped ? scoped.source : await paseo.agents.ref(agentId).refresh(), paseo);
    if (issue) return { ok: false, error: taskIssueError(issue) };
    return renameAgent(host, agentId, title);
  });
  server.handle(tasksProjectIconsRpc, async ({ projectIds }, context) => {
    requireTaskRead(context);
    return { icons: await readProjectIcons(host, projectIds) };
  });
  server.handle(tasksReadsRpc, async (input, context) => {
    requireTaskRead(context);
    if (input?.agentOnly) return { reads: await listAgentReads() };
    const [agentReads, subSnapshot] = await Promise.all([
      reads.list(),
      subagentMarks.snapshot().catch(() => null),
    ]);
    return {
      reads: [
        ...agentReads.map(({ stoppedAt, ...mark }) => ({ ...mark, readAt: stoppedAt })),
        ...(subSnapshot?.reads ?? []),
      ],
    };
  });

  server.handle(tasksStopRpc, async ({ agentIds }, context) => {
    const account = requireTaskWrite(context);
    const cli = await resolveCli();
    const results: Array<{ agentId: string; ok: boolean; error: string | null }> = [];

    for (const agentId of agentIds) {
      if (!cli) {
        results.push({ agentId, ok: false, error: "Paseo CLI is unavailable." });
        continue;
      }

      const paseo = account ? (await callerAgent(context.paseo, agentId)).api : await workspaceApi(context.paseo);
      const result = await stopAgent(cli, agentId, paseo);
      if (result.ok) await stops.mark(agentId);
      results.push({ agentId, ...result });
    }

    return { results };
  });
  server.handle(tasksUnarchiveRpc, async ({ agentId }, context) => {
    const account = requireTaskWrite(context);
    const cli = await resolveCli();
    if (!cli) return { ok: false, error: "Paseo CLI is unavailable." };
    if (!AGENT_ID_PATTERN.test(agentId)) return { ok: false, error: "Invalid agent ID." };
    const readState = async () => {
      if (account) {
        const { api, source } = await callerAgent(context.paseo, agentId);
        return taskUpdateState(source, api);
      }
      const api = await workspaceApi(context.paseo);
      return taskUpdateState(await api.agents.ref(agentId).refresh(), api);
    };
    const { issue, archivedWorkspaceId } = await readState();
    if (issue) {
      if (!archivedWorkspaceId) return { ok: false, error: taskIssueError(issue) };
      if (account && !account.permissions.includes("workspace.manage") && !account.permissions.includes("hub.execute")) {
        throw new Error("Restoring the workspace requires workspace.manage or hub.execute");
      }
      // Account-aware hosts expose recovery on the caller-scoped workspace.
      const workspace = account ? context.paseo.workspaces.ref(archivedWorkspaceId) as unknown as {
        inspectRecovery(): ReturnType<NonNullable<HostDaemon["inspectWorkspaceRecovery"]>>;
        restore(): Promise<void>;
      } : null;
      const daemon = workspace ? null : await host.connect();
      let recoveryError: string | null = null;
      try {
        if (!workspace && !daemon) return { ok: false, error: "Could not reach the Paseo daemon." };
        if (!workspace && (!daemon?.inspectWorkspaceRecovery || !daemon.restoreWorkspace)) return { ok: false, error: "This Paseo cannot restore workspaces." };
        const recovery = workspace ? await workspace.inspectRecovery() : await daemon!.inspectWorkspaceRecovery!(archivedWorkspaceId);
        if (recovery.kind === "unavailable") {
          recoveryError = recovery.message;
        } else {
          if (issue.code === "directory_missing" && recovery.action !== "restore") return { ok: false, error: taskIssueError(issue) };
          try {
            if (workspace) await workspace.restore();
            else await daemon!.restoreWorkspace!(archivedWorkspaceId);
          } catch (error) {
            recoveryError = error instanceof Error ? error.message : String(error);
          }
        }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        await daemon?.close().catch(() => {});
      }
      if (recoveryError !== null) {
        // Another Unarchive may have restored the same workspace.
        const current = await readState().catch(() => null);
        if (!current || current.issue) return { ok: false, error: recoveryError };
      }
    }
    return await unarchiveAgent(cli, agentId);
  });
  return () => {
    disposed = true;
    watchers.clear();
    enabledVersion += 1;
    tasksEnabled = false;
    void Promise.resolve(stopSettingsWatch()).catch(() => {});
    subagents.stop?.();
    parentOrigins.stop?.();
    tokenWatch.stopAll();
    closeWorkspaceSession();
  };
}
