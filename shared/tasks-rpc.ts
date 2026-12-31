import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { tasksSettingsSchema } from "./tasks-settings";

// 0.23 checks these on the daemon. Older SDKs predate contract permissions.
const boardRead = { permissions: ["workspace.read"] as const };
const boardCode = { permissions: ["workspace.read", "daemon.manage"] as const };
export const tasksAccessWatch = {
  ...boardRead,
  name: "tasks.access.watch",
  input: z.object({}),
  event: z.object({}),
};
export const tasksAccessRpc = defineRpc({
  ...boardRead,
  name: "tasks.access",
  input: z.object({}),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("invalid") }),
    z.object({ status: z.literal("ready"), access: z.enum(["owner", "write", "read"]), scoped: z.boolean(), values: tasksSettingsSchema, archiveOwner: z.string().optional() }),
  ]),
});

// Stricter than board management. Paseo classifies human accounts with
// access.manage as owners. Never infer permissions on a legacy host.
export const archivePermissions = ["daemon.manage", "access.manage", "workspace.read", "workspace.write", "workspace.manage"] as const;
export const archiveAccount = z.object({
  id: z.string().min(1).refine((id) => id.trim() === id),
  service: z.literal(false),
  permissions: z.array(z.string()).refine((permissions) => archivePermissions.every((permission) => permissions.includes(permission))),
});
export const archiveInspection = z.object({
  serverId: z.string().min(1), workspaceId: z.string().regex(/^wks_[a-zA-Z0-9_-]{1,128}$/),
  owner: z.string().regex(/^[a-f0-9]{64}$/), accountId: z.string().min(1),
});
export type ArchiveInspection = z.infer<typeof archiveInspection>;
export const tasksInspectWorkspaceArchiveRpc = defineRpc({
  name: "tasks.inspect-workspace-archive",
  input: archiveInspection,
  output: z.strictObject({ status: z.enum(["clear", "blocked"]) }),
});

const errorDismissalSchema = z.object({ agentId: z.string(), error: z.string(), dismissedAt: z.number() });
export const tasksErrorDismissalsRpc = defineRpc({
  name: "tasks.error-dismissals",
  input: z.object({}),
  output: z.object({ entries: z.array(errorDismissalSchema) }),
});
export const tasksDismissErrorRpc = defineRpc({
  name: "tasks.dismiss-error",
  input: z.object({ agentId: z.string().min(1).max(256), error: z.string().min(1) }),
  output: errorDismissalSchema,
});

/**
 * The Tasks board's server RPCs.
 *
 * `PaseoApi` has no way to stop an agent (docs/plugin-sdk-limitations.md §15),
 * so the plugin server runs `paseo agent stop <id>` with the CLI the host hands
 * its process (`PASEO_CLI`, else `paseo` on PATH). The server runs on the
 * daemon's machine, so a remote host stops its own agent.
 */

/**
 * Whether this host can stop agents at all, and mark them read; the board
 * hides Stop or Mark read when not. An older server leaves `read` out.
 */
export const tasksCapabilitiesRpc = defineRpc({
  name: "tasks.capabilities",
  input: z.object({}),
  output: z.object({ stop: z.boolean(), read: z.boolean().optional() }),
});

export const tasksStopResultSchema = z.object({
  agentId: z.string(),
  ok: z.boolean(),
  /** Why the stop failed, for a toast; null on success. */
  error: z.string().nullable(),
});
export type TasksStopResult = z.output<typeof tasksStopResultSchema>;

/**
 * Interrupts the current turn of each agent, in order: the agent goes idle and
 * keeps its session. Stopping a parent with its children passes them all.
 * Never rejects for a single agent; each result says how it went.
 */
export const tasksStopRpc = defineRpc({
  name: "tasks.stop",
  input: z.object({ agentIds: z.array(z.string().min(1)).min(1).max(50) }),
  output: z.object({ results: z.array(tasksStopResultSchema) }),
});

const providerFailure = z.object({
  id: z.string().min(1).max(256),
  updatedAt: z.string().min(1).max(64).refine((value) => Number.isFinite(Date.parse(value)), "Invalid timestamp"),
});

const subagentRef = providerFailure.extend({ parentAgentId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/) });

/** A provider task has no daemon attention of its own. Only acknowledge this occurrence. */
export const tasksReadSubagentRpc = defineRpc({
  name: "tasks.read-subagent",
  input: subagentRef,
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/** Marks one finished provider subagent occurrence unread: moves its card back to review. */
export const tasksUnreadSubagentRpc = defineRpc({
  name: "tasks.unread-subagent",
  input: subagentRef,
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/** Archives one finished provider subagent occurrence in the plugin's own mark store. */
export const tasksArchiveSubagentRpc = defineRpc({
  name: "tasks.archive-subagent",
  input: subagentRef,
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/** Unarchives a provider subagent occurrence archived through `tasks.archive-subagent`. */
export const tasksUnarchiveSubagentRpc = defineRpc({
  name: "tasks.unarchive-subagent",
  input: subagentRef,
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/** Provider subagent occurrences archived through `tasks.archive-subagent`, with when. */
export const tasksSubagentArchivesRpc = defineRpc({
  name: "tasks.subagent-archives",
  input: z.object({}),
  output: z.object({ archives: z.array(z.object({ agentId: z.string(), archivedAt: z.string() })) }),
});

/**
 * Atomic snapshot of all provider subagent marks (read / unread / archive),
 * stored in one record so mutually exclusive transitions never split across
 * RPCs or crash boundaries.
 */
export const tasksSubagentMarksRpc = defineRpc({
  name: "tasks.subagent-marks",
  input: z.object({}),
  output: z.object({
    reads: z.array(z.object({ agentId: z.string(), readAt: z.string() })),
    unreads: z.array(z.object({ agentId: z.string(), unreadAt: z.string() })),
    archives: z.array(z.object({ agentId: z.string(), archivedAt: z.string() })),
  }),
});

/**
 * Clears the agents' attention, as opening one in Paseo does, and records
 * the read (`tasks.reads`): an unread or failed card leaves the review lane
 * for done. `PaseoApi` cannot, so the
 * server asks the daemon over its own connection (`connectHostDaemon`).
 * The daemon answers all or nothing.
 */
export const tasksReadRpc = defineRpc({
  name: "tasks.read",
  input: z.object({
    agentIds: z.array(z.string().min(1)).min(1).max(50),
    failures: z.array(providerFailure).optional(),
  }).refine(input => !input.failures || input.agentIds.length === 1),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/**
 * The agents marked read through `tasks.read`, with when. A failure the board
 * reads from elsewhere (a turn that ended on an error, a failed provider
 * subagent, a kept `lastError`, an `error` status) survives clearing the
 * daemon's attention, so the board moves a card it marked read to done
 * until the next prompt, unless something failed after the mark. Kept like
 * the stops: in a file, until the agent's next turn or archive, 30 days at most.
 */
export const tasksReadsRpc = defineRpc({
  name: "tasks.reads",
  input: z.object({ agentOnly: z.boolean().optional() }),
  output: z.object({ reads: z.array(z.object({ agentId: z.string(), readAt: z.string(), failureKeys: z.array(z.string()).optional() })) }),
});

/**
 * Marks done agents unread: clears their read mark and records an unread
 * mark (`tasks.unreads`), so the board moves that card from done to review.
 * When the connected daemon client can mark one agent unread, the server
 * also asks it to; a host without that call still moves the card. Never
 * rejects for a missing daemon method.
 */
export const tasksUnreadRpc = defineRpc({
  name: "tasks.unread",
  input: z.object({ agentIds: z.array(z.string().min(1)).min(1).max(50) }),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/**
 * The board opened these agents in Paseo: their unread marks go, as Mark read
 * would drop them, but the daemon is not asked to clear anything (opening the
 * agent already does). Only the unread marks: a failure the board reads stays
 * for Mark read. Clearing an agent without a mark is a no-op.
 */
export const tasksUnreadClearRpc = defineRpc({
  name: "tasks.unread-clear",
  input: z.object({ agentIds: z.array(z.string().min(1)).min(1).max(50) }),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/**
 * The agents marked unread through `tasks.unread`, with when. Kept like the
 * reads: in a file, until Mark read, the agent's next turn, or archive, 30
 * days at most, or until the board opens the agent (`tasks.unread-clear`). A
 * mark older than the latest prompt does not move the card.
 */
export const tasksUnreadsRpc = defineRpc({
  name: "tasks.unreads",
  input: z.object({ agentOnly: z.boolean().optional() }),
  output: z.object({ unreads: z.array(z.object({ agentId: z.string(), unreadAt: z.string() })) }),
});

/**
 * The agents stopped through `tasks.stop`, with when, newest last, so a board
 * opened later (another client, the app after a restart) can still say
 * "Stopped manually". The server keeps them in a file under its data
 * directory, so a daemon restart or a plugin reload keeps them; a mark goes
 * when the agent starts a new turn or is archived, or after 30 days. Older
 * servers lack it (or lose the marks on a restart); the board then keeps
 * only its own stops.
 */
export const tasksStoppedRpc = defineRpc({
  name: "tasks.stopped",
  input: z.object({}),
  output: z.object({ stops: z.array(z.object({ agentId: z.string(), stoppedAt: z.string() })) }),
});

/**
 * A subagent the provider runs inside its parent's session (Claude's Agent
 * tool, Codex's and Pi's own), as the daemon describes it
 * (`ProviderSubagentDescriptorPayload`). Not a Paseo agent: no tab,
 * no `paseo.parent-agent-id` label.
 */
export const providerSubagentSchema = z.object({
  id: z.string(),
  parentAgentId: z.string(),
  provider: z.string(),
  /** The subagent type ("general-purpose"). */
  title: z.string().nullable(),
  /** The task it was given ("RRD-10161 desktop native fatal"); names a fan-out's siblings. */
  description: z.string().nullable(),
  status: z.enum(["running", "completed", "failed", "canceled"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** The provider's own facts line: the subagent type, model, effort and tokens, dot-separated. */
  subtitle: z.string().nullable(),
});
export type ProviderSubagent = z.output<typeof providerSubagentSchema>;

/**
 * The running and recent finished provider subagents, as the plugin
 * server last heard of them. `PaseoApi` cannot list them, so the server
 * reads the daemon once over its own connection and follows its updates
 * after that. `version` changes with the list: asked with the version it
 * last had, the board gets `subagents: null` while nothing changed.
 */
export const tasksSubagentsRpc = defineRpc({
  name: "tasks.subagents",
  input: z.object({ since: z.string().optional() }),
  output: z.object({ version: z.string(), subagents: z.array(providerSubagentSchema).nullable() }),
});

/** An agent detached when its parent was archived, and that parent. */
export const parentOriginSchema = z.object({ agentId: z.string(), parentAgentId: z.string() });
export type ParentOrigin = z.output<typeof parentOriginSchema>;

/**
 * The parents whose archive is inferred to have detached a surviving child.
 * Paseo clears the child's `paseo.parent-agent-id` then, exactly as a detach
 * by hand does, so the server infers the cause from what it saw happen and
 * when (`server/tasks/parent-origins.ts`, which lists the cases it gets
 * wrong). History only: the child is a task of its own. Kept in a file, so a
 * restart keeps them; a file it cannot read fails the call. `version` works
 * as `tasks.subagents`'s; an older server lacks the RPC.
 */
export const tasksParentOriginsRpc = defineRpc({
  name: "tasks.parent-origins",
  input: z.object({ since: z.string().optional() }),
  output: z.object({ version: z.string(), origins: z.array(parentOriginSchema).nullable() }),
});

/** Ordinary agent polling only. A failed field keeps its last snapshot on the client. */
export const tasksSyncRpc = defineRpc({
  name: "tasks.sync",
  input: z.object({ originsSince: z.string().optional() }),
  output: z.object({
    reads: tasksReadsRpc.output.shape.reads.nullable(),
    unreads: tasksUnreadsRpc.output.shape.unreads.nullable(),
    origins: tasksParentOriginsRpc.output.nullable(),
  }),
});

/** One row of a provider subagent's timeline, as far as the details read it: its kind, text and time. */
export const subagentTimelineRowSchema = z.object({ type: z.string(), text: z.string().optional(), timestamp: z.string().optional() });

/**
 * A provider subagent's own timeline, for its details: the head (`after`),
 * where the task it was given is the first user message, or the tail, where
 * its latest reply is. The server reads it off the daemon
 * (`agent.provider_subagents.timeline.get`); `error` says why it could not.
 */
export const tasksSubagentTimelineRpc = defineRpc({
  name: "tasks.subagent-timeline",
  input: z.object({
    parentAgentId: z.string().min(1),
    subagentId: z.string().min(1),
    direction: z.enum(["after", "tail"]),
    limit: z.number().int().positive().max(100),
  }),
  output: z.object({ rows: z.array(subagentTimelineRowSchema), error: z.string().nullable() }),
});

/**
 * Brings an archived agent back, as Paseo's own "Unarchive" does
 * (`refreshAgent`): the server runs `paseo agent reload <id>`, but only
 * after `paseo agent inspect` says the agent is archived, since a reload
 * interrupts a live agent. One that is no longer archived is a success.
 */
export const tasksUnarchiveRpc = defineRpc({
  name: "tasks.unarchive",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

/** Updates the agent's persisted title through the host daemon; PaseoApi has no agent metadata setter. */
export const tasksRenameRpc = defineRpc({
  name: "tasks.rename",
  input: z.object({ agentId: z.string().min(1), title: z.string().trim().min(1) }),
  output: z.object({ ok: z.boolean(), error: z.string().nullable() }),
});

export const sessionTokensSchema = z.object({
  /** Every token the session used: input, cache writes and reads, output. */
  total: z.number(),
  /** The part read from the provider's prompt cache. */
  cached: z.number(),
});
export type SessionTokens = z.output<typeof sessionTokensSchema>;

/**
 * The tokens an agent's whole session has used so far, read from the
 * provider's own session files (Claude and Codex); null for another provider
 * or before the session has any usage.
 */
export const tasksSessionTokensRpc = defineRpc({
  name: "tasks.session-tokens",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ tokens: sessionTokensSchema.nullable() }),
});

const sessionTokensWatchInput = z.object({ agentId: z.string().min(1) });
const sessionTokensWatchEvent = z.object({ tokens: sessionTokensSchema.nullable() });

export const tasksSessionTokensWatch = defineSubscription({
  name: "tasks.session-tokens.watch",
  input: sessionTokensWatchInput,
  event: sessionTokensWatchEvent,
});

/**
 * The Tasks chunk an install built (`scripts/build-client.mjs`): the code the
 * board, its sidebar entry and its settings draw with, kept out of the client
 * bundle. The client asks for the build its own bundle was made with; `code`
 * is null when this server holds another (or none: a checkout has none).
 */
export const tasksChunkRpc = defineRpc({
  // The settings screen also lives in this code-only chunk.
  ...boardCode,
  name: "tasks.chunk",
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ code: z.string().nullable() }),
});

/**
 * The workspace labels the daemon defines, each with its color name ("red",
 * "emerald", ...), as Paseo's sidebar draws them. `PaseoApi` lists no label
 * definitions on hosts up to 0.12, so the server reads them over its own
 * connection to the daemon. Null when it cannot; the board then gives each
 * label a stand-in color.
 */
export const tasksLabelsRpc = defineRpc({
  name: "tasks.labels",
  input: z.object({}),
  output: z.object({ labels: z.array(z.object({ name: z.string(), color: z.string() })).nullable() }),
});

/**
 * Projects' icons as Paseo's sidebar draws them: the uploaded image, or the
 * one the daemon found in the repository. `PaseoApi` has no icon call on
 * hosts up to 0.12, so the server reads them over its own connection to the
 * daemon, several projects per call. A project without an icon has `icon:
 * null`; the whole answer is null when the server cannot reach the daemon.
 */
export const tasksProjectIconsRpc = defineRpc({
  name: "tasks.project-icons",
  input: z.object({ projectIds: z.array(z.string().min(1)).min(1).max(200) }),
  output: z.object({
    icons: z
      .array(
        z.object({
          projectId: z.string(),
          // `color`: the icon's theme colour (`#rrggbb`) for the subtask mark, null when it cannot be read.
          icon: z.object({ data: z.string(), mimeType: z.string(), color: z.string().nullable().optional() }).nullable(),
        }),
      )
      .nullable(),
  }),
});
