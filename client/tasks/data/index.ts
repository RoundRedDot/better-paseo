import type { agentListReads } from "../../../shared/performance-log";
import { performanceLog } from "../../debug/metrics";
import { subagentReadKey } from "../../../shared/subagent-read";
import { mcpLabel } from "../../tools/mcp-identity";
import { TITLE_HELPER_LABEL, TITLE_HELPER_PURPOSE } from "../../../shared/title-generation";
import { canAutoReadTimeline } from "../../../shared/auto-read-timeline";
import { TRANSLATION_HELPER_LABEL, TRANSLATION_HELPER_PURPOSE } from "../../../shared/timeline-translation";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type {
  PaseoAgent,
  PaseoAgentListOptions,
  PaseoAgentListResult,
  PaseoApi,
  PaseoProject,
  PaseoProjectUpdate,
  PaseoProviderModelsResult,
  PaseoProviderSnapshotResult,
  PaseoWorkspace,
  PaseoWorkspaceListResult,
} from "@getpaseo/client";
import { doneWindowMs, type DoneWindow } from "../../../shared/tasks-settings";
import type { LastTurn } from "../../../shared/turn-usage-rpc";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { ParentOrigin, ProviderSubagent, tasksSyncRpc } from "../../../shared/tasks-rpc";
import { footerModel } from "../../state/footer-model";
import { MARK_IDS } from "../../components/marks";
import { normalizeProvider } from "../../components/provider-logo";
import { parseTaskQuestions } from "../question-form";
import { classifyAgent } from "../agent-state-bucket";
import { resolveTasksLanguage } from "../i18n";
import { fallbackLabelColor, labelKey, normalizeLabelName } from "../label-colors";
import { subagentModel, subagentType } from "../subagent-type";
import { reachesStop } from "../actions/stop-targets";
import { matchesTaskSearch } from "./search";
import { setRouteOwner } from "./route-owner";
export { ownerApi } from "./route-owner";
import { LANE_ORDER, PENDING_LANES, activeChild, hostKeyOf, inHostScope, isHistoryLane, remoteCard, searchMessageKey, settledAt, taskKey, taskKeyOn, type BoardCounts, type BoardFilters, type LaneId, type LaneModel, type StatusKind, type TaskCard, type TaskChild, type TaskHost, type TaskLabel, type TaskTiming, type TaskUsage } from "../model";

export interface WorkspaceOption {
  id: string;
  name: string;
  projectId: string | null;
  projectName: string;
  /** The project's key and loaded icon, so a filter row draws the same icon as the project's cards. */
  projectKey?: string | null;
  projectIcon?: string | null;
  /** The last segment of the workspace's directory, to tell same-named workspaces apart. */
  folder?: string | null;
  /** The project's root directory, the project filter's second line. */
  projectPath?: string | null;
  /** Listed by another host (the all-hosts board): its path is that machine's, not shortened with this one's home. */
  foreign?: boolean;
}

export interface TasksOptions {
  /** The done lane's time window. */
  doneWindow: DoneWindow;
  /** Page the done lane in; false keeps only the active lanes. */
  includeDone: boolean;
  /**
   * The archived lane (`board.showArchived`): the done lane's list then
   * includes archived agents, so both lanes page together in one window.
   * Needs `includeDone`.
   */
  includeArchived?: boolean;
}

/**
 * What the sidebar's numbers count: the board's filters, so each matches its
 * lane's header. A search also reads the first prompts already loaded; the
 * row never loads one. Kept by identity: a new scope counts again.
 */
export interface CountScope {
  filters: BoardFilters;
  firstMessage?: (card: TaskCard) => string | undefined;
  home?: string;
  /** Done window of the board this scope mirrors (used for cross-host id ownership when history is loaded). */
  doneWindow?: DoneWindow;
  /** Whether the board's archived lane is shown (used for cross-host id ownership when history is loaded). */
  showArchived?: boolean;
}

/** Options controlling which history cards belong to a host's board `byId` for cross-host ownership. */
export interface CountLanesOptions {
  doneWindow?: DoneWindow;
  showArchived?: boolean;
}
/** The sidebar row's numbers. */
export interface SidebarCounts {
  needsInput: number;
  running: number;
  waiting: number;
  review: number;
  /** False until the first active snapshot arrives. */
  ready: boolean;
  hidden?: TaskCard[];
  questions?: TaskCard[];
}

/** One host's unfiltered active agent cards for the sidebar counts, before merging with other hosts. */
export interface CountLanesSnapshot {
  /** Real agent cards in pending lanes (`review` when ready), before provider subagent expansion. */
  lanes: Record<LaneId, LaneModel>;
  /** Non-hidden agent ids (plus all transitive hidden background descendants) matching this host's board `byId`; history cards enter only while `doneConsumers > 0` so the sidebar stays lightweight when the board is closed. */
  knownIds: ReadonlySet<string>;
  /** Non-archived cards with provider subagents outside the pending lanes (e.g. `done`), so expansion matches `withSubagentCards`. */
  providerParents: readonly TaskCard[];
  /** Whether the review lane is known (`attentionReady && workspacesReady`). */
  reviewKnown: boolean;
  ready: boolean;
}

export interface TasksSnapshot {
  /** Every lane in `LANE_ORDER`, each sorted as the spec's lane table says. Unfiltered. */
  lanes: Record<LaneId, LaneModel>;
  counts: BoardCounts;
  byId: ReadonlyMap<string, TaskCard>;
  /** Non-archived parents outside the history window that still carry visible provider subagents (running, review, or archived within window). */
  extraProviderParents?: readonly TaskCard[];
  /** Effective history cutoff (ms) for this snapshot, or null for all history. */
  historyWindowMs?: number | null;
  /** Whether this snapshot includes the archived lane. */
  showArchived?: boolean;
  /** Filter options: workspaces grouped by project, the providers enabled in Paseo (and any other on a card), and the labels Paseo has (and any other on a card). */
  workspaces: WorkspaceOption[];
  providers: { id: string; label: string }[];
  labels: TaskLabel[];
  /** False until the first active snapshot arrives. */
  ready: boolean;
  error: string | null;
}

/** How a refresh ended: every list read again, one failing, or the board closed or another read took over. */
export type TasksRefreshResult = "done" | "failed" | "superseded";

/** One host's store as a history search sees it. */
export interface SearchStore {
  tasks: TasksHandle;
  /** An offline host holds the search but reads no page until it is back. */
  online: boolean;
}

export interface TasksHandle extends TasksSnapshot {
  /**
   * The all-hosts board: the card of `agentId` on one host (`hostKeyOf`: null
   * for the board's own), whichever host's card `byId` shows for the id.
   * A store of one host has none: its `byId` is its own host's.
   */
  cardOn?(agentId: string, host: string | null): TaskCard | undefined;
  /**
   * The all-hosts board: whether one host's cards have been read (or none
   * are coming from it), for a selection on that host. A store of one host
   * has none: its `ready` is its host's.
   */
  readyOn?(host: string | null): boolean;
  /**
   * The all-hosts board: whether every shown host online has read its lists
   * and first history pages, not only the one the board shows first (`ready`,
   * the lanes' `initialLoading`). A store of one host has none: its `ready`
   * and lanes say.
   */
  settled?: boolean;
  /**
   * The all-hosts board: each shown host's store, which a history search
   * holds and pages on its own (`useSearchHistory`). A store of one host has
   * none: it is its own.
   */
  searchStores?: readonly SearchStore[];
  historyBlocked?: boolean;
  historyError?: string | null;
  clearHistoryError?(): void;
  loadMoreSearch?(current: (failed?: boolean) => boolean): void;
  beginHistorySearch?(owner: object): void;
  endHistorySearch?(owner: object): void;
  /**
   * Read the board's lists again (`TaskStore.refresh`): the cards stay and
   * change in place, the done pages already loaded are read again, and the
   * old lists stay live until the new ones land.
   */
  refresh(): Promise<TasksRefreshResult>;
  /** Fetch the done lane's next page (50), which the archived lane shares. */
  loadMoreDone(): void;
  /**
   * Resolve a parent that is not on the board (archived, or an old done task): `agents.ref(id).refresh()`.
   * `via`: on the all-hosts board, the host of the card naming it, which runs it; a store reads its own daemon.
   */
  resolveParent(agentId: string, via?: TaskHost): void;
  /** Read the parent again, as after an unarchive: whether it is archived, or null when it is gone. */
  refreshParent(agentId: string): Promise<boolean | null>;
  /** Read the server's read marks again, as after a Mark read. */
  refreshReads(): void;
  /** Read the server's unread marks again, as after a Mark unread. */
  refreshUnreads(): void;
  /** Read the server's provider subagent archive marks again, as after Archive or Unarchive. */
  refreshSubagentArchives?(): void;
  /** Read marks from the server; `scope` isolates regular agent marks from provider subagent marks. */
  refreshMarks?(scope?: "all" | "agent" | "subagent"): Promise<boolean>;

  /**
   * Fetch the icon for a project. `card`: the visible card it is drawn for,
   * whose host owns the project (absent for a filter menu's project, asked
   * of the hosts that list it).
   */
  requestProjectIcon(projectId: string, card?: { host?: TaskHost }): void;
}

type AgentPlacement = PaseoAgentListResult["entries"][number]["project"] | null;

interface AgentEntry {
  previouslySettled?: boolean;
  agent: PaseoAgent;
  placement: AgentPlacement;
}

interface AgentUpdateEnvelope {
  type?: string;
  payload?: {
    subscriptionId?: string;
    kind?: "upsert" | "remove";
    agent?: PaseoAgent;
    project?: AgentPlacement;
    agentId?: string;
  };
}

interface WorkspaceUpdateEnvelope {
  type?: string;
  payload?: { kind?: string; workspace?: PaseoWorkspace; id?: string };
}

type LabelDefinition = { name: string; color: string };

interface LabelUpdateEnvelope {
  type?: string;
  payload?: {
    subscriptionId?: string;
    kind?: "upsert" | "remove";
    label?: LabelDefinition;
    previousName?: string;
    name?: string;
    generation?: string;
    seq?: number;
  };
}

interface LabelListResult {
  labels: LabelDefinition[];
  subscription?: OwnedSubscriptionLike;
}

interface OptionalLabelsApi {
  listLabels?: (options?: { subscribe?: {} }) => Promise<LabelListResult>;
}

/** A project's icon as read; `color` is its theme colour, which only the server's loader works out. */
type ProjectIconData = { data: string; mimeType: string; color?: string | null };

interface OptionalProjectIconsApi {
  icon?: (projectId: string) => Promise<{
    icon: ProjectIconData | null;
    error?: string | null;
  }>;
}

interface OwnedSubscriptionLike {
  ready: Promise<unknown>;
  subscribe(observer: {
    snapshot(snapshot: unknown): void;
    update(message: unknown): void;
    error?(error: unknown): void;
  }): () => void;
  release(): Promise<void>;
}

interface StoreSubscription {
  stopObserver: () => void;
  release: () => void;
  /** Called once it is stopped or let go, so a wait on its pages ends at once. */
  stopped?: () => void;
}

interface ProjectIconValue {
  revision: string | null;
  uri: string | null;
  color: string | null;
}

/**
 * The agents in flight; the sidebar's running and needs-input counts: an
 * agent that waits for a permission is mid-turn, so it is running. Both
 * daemons (0.11, 0.12) store attention only for "finished" and "error"; a
 * "permission" reason survives only on records from older daemons, and the
 * board's attention subscription still lists those.
 */
const STATUS_KEY = "active-status";
const STATUS_FILTER: PaseoAgentListOptions["filter"] = { statuses: ["running", "initializing", "error"], includeBackground: true };
/**
 * The unread and failed agents, opened only while a board is open or the
 * sidebar shows its review count. Unread agents are most of a busy daemon's
 * active records, and each one is a full snapshot.
 */
const ATTENTION_KEY = "active-attention";
const ATTENTION_FILTER: PaseoAgentListOptions["filter"] = { requiresAttention: true, includeBackground: true };
/**
 * The settled agents that wait on work (`waitsOnWork`), open with the status
 * list. Read or not, they are on neither the status nor the attention list,
 * and the done list pages by time. In Paseo's status order (`WAITING_SORT`)
 * they come ahead of every settled agent that does not wait, so the list is
 * read only as far as the first of those; its live updates (the daemon sends
 * one, an upsert or a remove, to every list on each agent change) say
 * exactly when one starts or stops waiting.
 */
const WAITING_KEY = "waiting-work";
const WAITING_FILTER: PaseoAgentListOptions["filter"] = { statuses: ["idle", "closed"], includeBackground: true };
/** Thrown by the client when a list asks for background workspaces before the host has advertised them. */
const BACKGROUND_WORKSPACES_GATE = "Update the host to use background workspaces.";

function isBackgroundWorkspacesGate(caught: unknown): boolean {
  return (caught instanceof Error ? caught.message : String(caught)) === BACKGROUND_WORKSPACES_GATE;
}

/**
 * Transient transport disconnect while the daemon client reconnects: the
 * host already shows connection state, and the board's subscriptions and
 * retries recover automatically once the socket is back.
 */
function isTransientConnectionLoss(caught: unknown): boolean {
  if (caught && typeof caught === "object") {
    const record = caught as { code?: unknown; name?: unknown };
    if (record.code === "DAEMON_CONNECTION_LOST" || record.name === "DaemonConnectionError") {
      return record.code !== "DAEMON_REQUEST_TIMEOUT";
    }
  }
  const message = caught instanceof Error ? caught.message : String(caught);
  return (
    /^Transport closed(?:\s*\(code \d+\))?$/.test(message) ||
    /^Transport not connected(?:\s*\([^)]+\))?$/.test(message) ||
    message === "Connection lost" ||
    message === "Connection lost before message could be sent" ||
    message === "Daemon client closed" ||
    message === "Subscription released"
  );
}
function withoutBackground<T extends { includeBackground?: boolean }>(filter: T): Omit<T, "includeBackground"> {
  const { includeBackground: _includeBackground, ...rest } = filter;
  return rest;
}

const DONE_SUBSCRIPTION = "done-first";
const PAGE_SIZE = 50;
/**
 * How many reads by id in a row a list's remove may set aside, for an agent
 * the board holds nothing of; the next one lands, an update older at most.
 */
const READ_CHASES = 2;
/** The old first page's members a refreshed one pushed out, held as a done page until the rereads land (`done-page-` so they replace it). */
const DONE_PAGE_CARRY = "done-page-carry";
/** Whether a snapshot whose pages were read may land: now, or once a newer one on the other subscription lands or goes. */
interface LandingGate {
  landable(): boolean;
  whenLandable(): Promise<boolean>;
}

/** A list's later pages: all of them, a failure, or a read a newer one replaced. */
type PageRead<T> = { kind: "read"; entries: T[] } | { kind: "failed"; error: unknown } | { kind: "stale" };

/**
 * A list's pages after the first, from its cursor, until it has no more.
 * `alive` is checked before every request and after every answer, so a read
 * a newer snapshot or a closed board replaced stops at once.
 */
async function readPages<T>(
  cursor: string | null | undefined,
  alive: () => boolean,
  read: (cursor: string) => Promise<{ entries: T[]; pageInfo?: { hasMore?: boolean; nextCursor?: string | null } | null }>,
): Promise<PageRead<T>> {
  const entries: T[] = [];
  let next = cursor ?? null;
  for (let page = 0; next; page++) {
    if (page >= LIST_PAGE_LIMIT) return { kind: "failed", error: new Error(`The list has more than ${LIST_PAGE_LIMIT} pages`) };
    if (!alive()) return { kind: "stale" };
    try {
      const result = await read(next);
      if (!alive()) return { kind: "stale" };
      entries.push(...result.entries);
      next = result.pageInfo?.hasMore ? result.pageInfo.nextCursor ?? null : null;
    } catch (error) {
      return alive() ? { kind: "failed", error } : { kind: "stale" };
    }
  }
  return { kind: "read", entries };
}

/** The daemon's largest list page; a subscription's snapshot is one such page. */
const LIST_PAGE_SIZE = 200;
/** Pages read after the first before a list counts as unread (40 000 entries). */
const LIST_PAGE_LIMIT = 200;
const DONE_SORT: PaseoAgentListOptions["sort"] = [{ key: "updated_at", direction: "desc" }];
/**
 * Paseo's own status order (`getAgentStatusPriority`): a request first, an
 * unread failure, then busy agents (a turn, or work they wait on), then the
 * rest. Among settled agents, those that wait on work come ahead of every
 * one that does not.
 */
const WAITING_SORT: PaseoAgentListOptions["sort"] = [{ key: "status_priority", direction: "asc" }, { key: "updated_at", direction: "desc" }];
/** A refresh still waiting this long (a dropped connection holds a list's ready) ends as failed, so it can be asked again. */
const REFRESH_TIMEOUT_MS = 30_000;
/**
 * A label color name as Paseo draws its label dots, in either theme: the
 * light set its identity colors keep for dark surfaces, which Paseo's label
 * list and sidebar use on light ones too.
 */
const LABEL_COLORS: Readonly<Record<string, string>> = {
  violet: "#a392d5",
  sky: "#6aa6ce",
  emerald: "#6cae96",
  orange: "#cc8f64",
  pink: "#d87da3",
  indigo: "#9299d5",
  teal: "#6cacab",
  red: "#d88381",
  amber: "#b29d64",
  blue: "#7ba1d5",
};
const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  paseo: "Paseo",
  claude: "Claude",
  codex: "Codex",
  omp: "Oh My Pi",
  pi: "Pi",
  gemini: "Gemini",
  antigravity: "Antigravity",
  copilot: "Copilot",
  opencode: "OpenCode",
  minimax: "MiniMax",
  deepseek: "DeepSeek",
  kiro: "Kiro",
  grok: "Grok",
  cursor: "Cursor",
  ollama: "Ollama",
  generic: "Agent",
};

function oneLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const line = value.split(/\r?\n/, 1)[0]?.trim();
  return line || null;
}

function markFor(provider: string): string | null {
  const normalized = normalizeProvider(provider);
  for (const id of [`provider:${normalized}`, `lobe:${normalized}`]) {
    if (MARK_IDS.has(id)) return id;
  }
  return null;
}

function providerLabel(provider: string): string {
  const normalized = normalizeProvider(provider);
  if (normalized === "generic") {
    return provider.trim().toLowerCase() === "generic" ? PROVIDER_LABELS.generic ?? "Agent" : provider;
  }
  return PROVIDER_LABELS[normalized] ?? normalized;
}

function isDone(agent: PaseoAgent): boolean {
  return agent.status === "idle" || agent.status === "closed";
}

function isArchived(agent: PaseoAgent): boolean {
  return Boolean(agent.archivedAt);
}

function projectFor(entry: AgentEntry, workspace: PaseoWorkspace | undefined, projects: Map<string, PaseoProject>): PaseoProject | undefined {
  const project = workspace?.projectId ? projects.get(workspace.projectId) : undefined;
  if (project) return project;
  const key = entry.placement?.projectKey;
  return key ? [...projects.values()].find((project) => project.projectKey === key || project.projectId === key) : undefined;
}

function parentIdOf(agent: PaseoAgent): string | null {
  const value = agent.labels?.["paseo.parent-agent-id"];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** What the board reads of a workspace besides its cards: the filter's option, labels, and whether its cards show. */
function boardShapeOf(workspace: PaseoWorkspace): string {
  return JSON.stringify([
    workspace.title ?? null,
    workspace.name,
    workspace.projectId,
    workspace.projectCustomName ?? null,
    workspace.projectDisplayName ?? null,
    workspace.workspaceDirectory ?? null,
    workspace.projectRootPath ?? null,
    workspace.labels ?? null,
    Boolean(workspace.background),
    workspace.archivingAt ?? null,
  ]);
}

function sameWorkspaceOptions(sorted: readonly WorkspaceOption[], next: readonly WorkspaceOption[]): boolean {
  if (sorted.length !== next.length) return false;
  const byId = new Map(sorted.map((option) => [option.id, option]));
  return next.every((option) => {
    const known = byId.get(option.id);
    return known !== undefined &&
      known.name === option.name &&
      known.projectId === option.projectId &&
      known.projectName === option.projectName &&
      known.projectKey === option.projectKey &&
      known.projectIcon === option.projectIcon &&
      known.folder === option.folder &&
      known.projectPath === option.projectPath;
  });
}

/**
 * Text order for the store's lists: one `Intl.Collator` for every comparison.
 * On Android, Hermes answers each `localeCompare` from the platform's collator
 * anew: sorting some 160 workspaces that way took 50-86 ms of a low-end
 * phone's JS thread on every board update. Same order as `localeCompare`.
 */
const compareText: (left: string, right: string) => number = (() => {
  const Collator = (globalThis as { Intl?: { Collator?: new () => { compare(left: string, right: string): number } } }).Intl?.Collator;
  if (typeof Collator === "function") {
    try {
      return new Collator().compare;
    } catch {
      // No usable collator: fall through.
    }
  }
  return (left, right) => left.localeCompare(right);
})();

function taskLabels(workspace: PaseoWorkspace | undefined, colorNames: ReadonlyMap<string, TaskLabel>): TaskLabel[] {
  const seen = new Map<string, TaskLabel>();
  for (const rawName of workspace?.labels ?? []) {
    const name = normalizeLabelName(rawName);
    const key = name.toLowerCase();
    if (!key || seen.has(key)) continue;
    const defined = colorNames.get(key);
    seen.set(key, defined ?? { name, color: fallbackLabelColor(name) });
  }
  return [...seen.values()].sort((a, b) => compareText(a.name, b.name));
}

/**
 * A plan's text, as the request carries it: Claude's ExitPlanMode and Codex's
 * plan approval both put the Markdown in `input.plan` (and `metadata.planText`).
 */
function planText(permission: PaseoAgent["pendingPermissions"][number]): string | null {
  if (permission.kind !== "plan") return null;
  const input = permission.input as Record<string, unknown> | undefined;
  const metadata = (permission as { metadata?: Record<string, unknown> }).metadata;
  for (const text of [input?.plan, metadata?.planText]) if (typeof text === "string" && text.trim()) return text;
  return null;
}

/**
 * A plan's title: its first line, without the heading's "#", a list item's
 * marker or emphasis. "# Ship it" reads "Ship it".
 */
export function planTitle(text: string): string | null {
  const line = text.split(/\r?\n/).find((value) => value.trim())?.trim();
  if (!line) return null;
  const title = line
    .replace(/^#{1,6}\s+/, "")
    .replace(/\s+#+\s*$/, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return title || null;
}

/** The question's tool call id: Claude names it in the metadata, Codex builds the request id from it. */
function questionCallId(permission: PaseoAgent["pendingPermissions"][number]): string | undefined {
  const toolUseId = permission.metadata?.toolUseId;
  if (typeof toolUseId === "string" && toolUseId) return toolUseId;
  return permission.id.startsWith("permission-") ? permission.id.slice("permission-".length) : undefined;
}

function firstPermissionSummary(permission: PaseoAgent["pendingPermissions"][number]): string | null {
  const input = permission.input as Record<string, unknown> | undefined;
  const detail = permission.detail as Record<string, unknown> | undefined;
  const plan = planText(permission);
  if (plan) return planTitle(plan);
  if (permission.kind === "question" && Array.isArray(input?.questions)) {
    const questions = input.questions.flatMap((value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const question = (value as Record<string, unknown>).question;
      return typeof question === "string" && question.trim() ? [question.replace(/\s+/g, " ").trim()] : [];
    });
    return questions.join(" · ") || null;
  }
  return oneLine(input?.command) ?? oneLine(input?.filePath) ?? oneLine(input?.path) ??
    oneLine(detail?.command) ?? oneLine(detail?.filePath) ?? oneLine(permission.description);
}

function providerCatalog(api: PaseoApi, provider: string): Promise<PaseoProviderModelsResult> {
  return api.providers.listModels(provider);
}

/** Each agent's latest turn the plugin server recorded; agents without one are left out. */
export type LastTurnLoader = (agentIds: string[]) => Promise<LastTurn[]>;

let lastTurnLoader: LastTurnLoader | null = null;
/** The most agents one `turns.last` call asks about. */
const LAST_TURN_BATCH = 200;
/** How long after a turn the board saw end it asks the plugin server how the turn ended. */
const TURN_END_ASK_DELAY_MS = 1_500;
/** When a closed agent is looked up for a delete: soon after it closed, then once more for a slow delete. */
const GONE_CHECK_DELAYS_MS = [1_000, 3_000];
/** A read by id that failed is tried again after each of these. */
const CONFIRM_RETRY_DELAYS_MS = [2_000, 5_000, 15_000];
/**
 * A list whose subscription could not be made (its first request failed) has
 * no live updates: the board refreshes itself after these waits (the last
 * repeating) until every list is live again.
 */
export const LIST_RECOVERY_DELAYS_MS = [2_000, 5_000, 15_000, 60_000];

/** `contribute` sets the loader, since only the plugin context can call RPCs outside a component. */
export function setLastTurnLoader(next: LastTurnLoader | null): void {
  lastTurnLoader = next;
}

interface TurnSpan {
  startedAt: number | null;
  endedAt: number;
}

interface TurnTokenLookup {
  updatedAt: string;
  turn?: LastTurn;
  failed?: boolean;
}

interface ColdTurn {
  endedAt: number;
  attempted: boolean;
  unconfirmedResponses: number;
  retryAfter?: number;
}

interface TurnError {
  claudeInstance?: boolean;
  endedAt: number;
  message: string;
}

/** `tasks.subagents`: the provider subagents, or null while `since` is still the server's version. */
export type SubagentLoader = (since?: string) => Promise<{ version: string; subagents: ProviderSubagent[] | null }>;

let subagentLoader: SubagentLoader | null = null;
type TasksSyncLoader = (input: RpcInput<typeof tasksSyncRpc>) => Promise<RpcOutput<typeof tasksSyncRpc>>;
let tasksSyncLoader: TasksSyncLoader | null = null;

export function setTasksSyncLoader(next: TasksSyncLoader | null): void {
  tasksSyncLoader = next;
}

/** The sidebar also drives paged seeding and follows completions without agent updates. */
const SUBAGENT_POLL_MS = 15_000;
/** Agent updates often travel together; one read follows a burst. */
const SUBAGENT_SETTLE_MS = 1_500;
/**
 * A new agent given a prompt reports itself idle for a moment between
 * starting up and its first turn: Paseo 0.15 sends `initializing`, then
 * `idle` (newer, never prompted), then `running` some 10 ms later. Applied,
 * that idle took the card out of the running lane and back within a frame or
 * two, the board flew it there and back as it came in, and its entrance and
 * the lane's cover ran twice. Such an idle waits this long for the turn; an
 * agent made without a prompt shows idle after it.
 */
export const START_IDLE_HOLD_MS = 1_000;
/**
 * Archiving an unread agent, Paseo 0.15 first clears its attention, with the
 * same `updatedAt`, and sends the archived snapshot about a millisecond
 * later. Applied, the clear took the card from review to done for a render
 * and flew it on to archived. A clear that only drops the attention waits
 * this long for an archive; a read on another device looks the same and
 * lands after it.
 */
export const ATTENTION_CLEAR_HOLD_MS = 150;
/**
 * A new agent's first snapshot, `initializing`, waits this long for the next:
 * its turn starts some 10 ms later, and the card drawn as starting up was
 * drawn again whole as running as it came in (a second commit and text layout
 * of the card, ~80 ms on a low-end phone, mid-entrance). A provider slow to
 * start shows its card as starting up after the wait.
 */
export const START_INIT_HOLD_MS = 300;
/** Limit reads of off-board parents of retained failures. */
const FAILED_SUBAGENT_PARENTS_FETCHED = 20;
const SUBAGENT_KEY = "provider-subagents";

/** `contribute` sets the loader, as the last turn's. */
export function setSubagentLoader(next: SubagentLoader | null): void {
  subagentLoader = next;
}

/** `tasks.reads`: the agents marked read from a board, with when. */
export type ReadMarksLoader = () => Promise<Array<{ agentId: string; readAt: string; failureKeys?: string[] }>>;

let readMarksLoader: ReadMarksLoader | null = null;

/** `contribute` sets the loader; the marks are read with the subagents and after a Mark read. */
export function setReadMarksLoader(next: ReadMarksLoader | null): void {
  readMarksLoader = next;
}

/** `tasks.unreads`: the agents marked unread from a board, with when. */
export type UnreadMarksLoader = () => Promise<Array<{ agentId: string; unreadAt: string }>>;

let unreadMarksLoader: UnreadMarksLoader | null = null;

/** `contribute` sets the loader; the marks are read with the subagents and after a Mark unread. */
export function setUnreadMarksLoader(next: UnreadMarksLoader | null): void {
  unreadMarksLoader = next;
}

/** `tasks.subagent-archives`: the provider subagents archived from a board, with when. */
export type SubagentArchiveMarksLoader = () => Promise<Array<{ agentId: string; archivedAt: string }>>;

let subagentArchiveMarksLoader: SubagentArchiveMarksLoader | null = null;

/** `contribute` sets the loader; the marks are read with the subagents and after Archive / Unarchive. */
export function setSubagentArchiveMarksLoader(next: SubagentArchiveMarksLoader | null): void {
  subagentArchiveMarksLoader = next;
}

/** `tasks.subagent-marks`: atomic snapshot of all provider subagent marks (read / unread / archive). */
export type SubagentMarksLoader = () => Promise<{
  reads: Array<{ agentId: string; readAt: string }>;
  unreads: Array<{ agentId: string; unreadAt: string }>;
  archives: Array<{ agentId: string; archivedAt: string }>;
}>;

let subagentMarksLoader: SubagentMarksLoader | null = null;

/** `contribute` sets the unified atomic provider subagent marks loader. */
export function setSubagentMarksLoader(next: SubagentMarksLoader | null): void {
  subagentMarksLoader = next;
}


/** `tasks.unread-clear`: drop these agents' unread marks, as the board opened them. Rejects on failure. */
export type UnreadClearer = (agentIds: string[]) => Promise<void>;

let unreadClearer: UnreadClearer | null = null;

/** `contribute` sets the clearer; `openedTask` calls it each time the board opens an agent. */
export function setUnreadClearer(next: UnreadClearer | null): void {
  unreadClearer = next;
}

/** `tasks.parent-origins`: the parents whose archive detached a child, or null while `since` is still the server's version. */
export type ParentOriginsLoader = (since?: string) => Promise<{ version: string; origins: ParentOrigin[] | null }>;

let parentOriginsLoader: ParentOriginsLoader | null = null;

/** `contribute` sets the loader; the origins are read with the subagents. */
export function setParentOriginsLoader(next: ParentOriginsLoader | null): void {
  parentOriginsLoader = next;
}

/** `tasks.labels`: the daemon's label definitions, for a host whose API lists none; null when the server cannot read them. */
export type LabelDefinitionsLoader = () => Promise<Array<{ name: string; color: string }> | null>;

let labelDefinitionsLoader: LabelDefinitionsLoader | null = null;

/** `contribute` sets the loader; a board reads the definitions when it opens. */
export function setLabelDefinitionsLoader(next: LabelDefinitionsLoader | null): void {
  labelDefinitionsLoader = next;
}

/** `tasks.project-icons`: the projects' icons, for a host whose API has no icon call; null when the server cannot read them. */
export type ProjectIconsLoader = (projectIds: string[]) => Promise<Array<{ projectId: string; icon: ProjectIconData | null }> | null>;

let projectIconsLoader: ProjectIconsLoader | null = null;

/** `contribute` sets the loader; icons are read when a card or a filter row first draws a project. */
export function setProjectIconsLoader(next: ProjectIconsLoader | null): void {
  projectIconsLoader = next;
}

function epoch(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * A parent's retained provider subagents, ordered by creation time.
 */
export function shownSubagents(subagents: readonly ProviderSubagent[] | undefined): ProviderSubagent[] {
  if (!subagents?.length) return [];
  return [...subagents]
    .sort((left, right) => epoch(left.createdAt) - epoch(right.createdAt));
}

function subagentError(count: number): string {
  if (resolveTasksLanguage() === "zh") return `${count} 个 subagent 失败`;
  return count === 1 ? "1 subagent failed" : `${count} subagents failed`;
}

/** A provider subagent as a subtask row: no card or tab of its own, so the row opens its parent. */
function subagentChild(
  subagent: ProviderSubagent,
  parent: TaskCard,
  seen: boolean,
  unreadAt?: number,
  archivedAt?: string,
): TaskChild {
  const running = subagent.status === "running";
  const startedAt = epoch(subagent.createdAt);
  const endedAt = epoch(subagent.updatedAt);
  const archived = !running && archivedAt !== undefined;
  const unread = !running && !archived && unreadAt !== undefined;
  const status: StatusKind = running
    ? "running"
    : archived
      ? "archived"
      : subagent.status === "failed"
        ? "failed"
        : unread
          ? "unread"
          : "done";
  const lane: LaneId = running
    ? "running"
    : archived
      ? "archived"
      : (subagent.status === "failed" && !seen) || unread
        ? "review"
        : "done";
  return {
    id: subagent.id,
    title: subagent.description?.trim() || subagent.title?.trim() || "Subagent",
    status,
    kind: "provider",
    subtitle: subagent.subtitle,
    subagentType: subagentType(subagent.title, subagent.subtitle),
    provider: parent.provider,
    lane,
    ...(archived ? { archived: "agent" as const } : null),
    timing: {
      createdAt: subagent.createdAt,
      updatedAt: subagent.updatedAt,
      turnStartedAt: running ? subagent.createdAt : null,
      attentionAt: null,
      lastUserMessageAt: null,
      lastTurnMs: !running && Number.isFinite(startedAt) && Number.isFinite(endedAt) && endedAt >= startedAt ? endedAt - startedAt : null,
      lastTurnEndedAt: running ? null : subagent.updatedAt,
      ...(archivedAt ? { archivedAt } : null),
    },
  };
}

type ReadMark = { at: number; failureKeys?: string[] };

/** Old reads only have a timestamp. An explicit empty list acknowledges no provider failures. */
function parentReadCovers(mark: ReadMark | undefined, child: ProviderSubagent, key: string): boolean {
  return mark !== undefined && epoch(child.updatedAt) <= mark.at && (mark.failureKeys === undefined || mark.failureKeys.includes(key));
}

/**
 * The card with its provider subagents: their rows after the Paseo
 * children, and a failure since the latest prompt marks a finished parent
 * failed and moves it to review. A parent still at work keeps its lane;
 * its rows say what failed.
 */
export function withSubagents(
  card: TaskCard,
  subagents: readonly ProviderSubagent[] | undefined,
  reads?: ReadonlyMap<string, ReadMark>,
  unreads?: ReadonlyMap<string, number>,
  archives?: ReadonlyMap<string, string>,
): TaskCard {
  const shown = shownSubagents(subagents);
  if (shown.length === 0) return card;
  const failed = shown.filter((subagent) => subagent.status === "failed" && !archives?.has(subagentReadKey(card.id, subagent)) && epoch(subagent.updatedAt) > epoch(card.timing.lastUserMessageAt)).length;
  const finished = card.lane === "review" || card.lane === "done";
  return {
    ...card,
    ...(failed > 0 && finished
      ? { lane: "review" as const, status: "failed" as const, error: card.error ?? subagentError(failed) }
      : null),
    children: [...card.children, ...shown.map(subagent => {
      const key = subagentReadKey(card.id, subagent);
      const seen = reads?.has(key) === true || parentReadCovers(reads?.get(card.id), subagent, key);
      const unreadAt = unreads?.get(key);
      const archivedAt = archives?.get(key);
      return subagentChild(subagent, card, seen, unreadAt, archivedAt);
    })],
  };
}

function timestamp(value: string | null, missing: number): number {
  if (!value) return missing;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : missing;
}

/**
 * When an archived card was archived. The agent's own time, else its
 * workspace's; a workspace already absent from the list has neither, and
 * `updatedAt` stands in (archiving sets it, and a later touch must not
 * outrank a newer archive).
 */
/**
 * The time the archived lane's window counts from. A task archived with its
 * workspace keeps its own `updatedAt`, the key the done list pages by: a
 * workspace's archive time can be newer than every page the board read, so
 * windowing by it showed such a task or not depending on how far the lane
 * had paged and whether this board saw the workspace while it archived.
 */
function archivedWindowAt(card: TaskCard): string {
  return card.archived === "workspace" ? card.timing.updatedAt : archivedOrderAt(card);
}

function archivedOrderAt(card: TaskCard): string {
  return card.timing.archivedAt ?? card.timing.updatedAt;
}

/** A lane's default order: waiting and running oldest first, the rest newest first. Archived is by archive time. */
export function laneCompare(lane: LaneId): (left: TaskCard, right: TaskCard) => number {
  if (lane === "needs_input") return (left, right) => timestamp(left.timing.attentionAt, Number.POSITIVE_INFINITY) - timestamp(right.timing.attentionAt, Number.POSITIVE_INFINITY);
  if (lane === "running") return (left, right) => timestamp(left.timing.turnStartedAt, Number.POSITIVE_INFINITY) - timestamp(right.timing.turnStartedAt, Number.POSITIVE_INFINITY);
  if (lane === "waiting") return (left, right) => timestamp(left.timing.updatedAt, Number.POSITIVE_INFINITY) - timestamp(right.timing.updatedAt, Number.POSITIVE_INFINITY);
  if (lane === "review") return (left, right) => timestamp(right.timing.attentionAt ?? right.timing.updatedAt, Number.NEGATIVE_INFINITY) - timestamp(left.timing.attentionAt ?? left.timing.updatedAt, Number.NEGATIVE_INFINITY);
  if (lane === "done") return (left, right) => timestamp(settledAt(right.timing), Number.NEGATIVE_INFINITY) - timestamp(settledAt(left.timing), Number.NEGATIVE_INFINITY);
  return (left, right) => timestamp(archivedOrderAt(right), Number.NEGATIVE_INFINITY) - timestamp(archivedOrderAt(left), Number.NEGATIVE_INFINITY);
}

// One list per parent card, so a subagent's card keeps its identity while its parent's does.
const subagentCardCache = new WeakMap<TaskCard, TaskCard[]>();

/**
 * What the sidebar's hidden-task dialog draws, besides the live timer and context ring.
 * A running turn's clock must not rebuild the sidebar row.
 */
function hiddenListChanged(previous: TaskCard, card: TaskCard): boolean {
  const location = card.location;
  const was = previous.location;
  return searchMessageKey(previous) !== searchMessageKey(card) || previous.host !== card.host || previous.title !== card.title || previous.lane !== card.lane || previous.status !== card.status
    || previous.parent?.id !== card.parent?.id || previous.parent?.title !== card.parent?.title
    || previous.provider !== card.provider || previous.providerLabel !== card.providerLabel || previous.providerMark !== card.providerMark
    || previous.modelLabel !== card.modelLabel || previous.thinkingLabel !== card.thinkingLabel
    || previous.subagent?.subtitle !== card.subagent?.subtitle || previous.subagent?.type !== card.subagent?.type
    || was.projectName !== location.projectName || was.workspaceName !== location.workspaceName || was.workspaceTitle !== location.workspaceTitle
    || was.branch !== location.branch || was.folder !== location.folder
    || previous.error !== card.error || previous.errorProvider !== card.errorProvider || previous.children.length !== card.children.length
    || previous.waitingOn !== card.waitingOn || previous.backgroundCount !== card.backgroundCount
    || (card.lane === "waiting" && (previous.timing.updatedAt !== card.timing.updatedAt
      || (previous.children !== card.children && card.children.some((child, index) => child.status !== previous.children[index]?.status))))
    || previous.labels.length !== card.labels.length
    || previous.labels.some((label, index) => label.name !== card.labels[index]?.name || label.color !== card.labels[index]?.color);
}

/** A parent's provider subagents as cards, in the workspace, labels and agent of the parent. */
export function subagentCardsOf(parent: TaskCard): TaskCard[] {
  const cached = subagentCardCache.get(parent);
  if (cached) return cached;
  const out = parent.children
    .filter((child) => child.kind === "provider" && child.lane && child.timing)
    .map((child): TaskCard => {
      const facts = subagentModel(child.subtitle, child.subagentType);
      return {
        id: child.id,
        title: child.title,
        lane: child.lane!,
        readable: child.lane === "review",
        status: child.status,
        provider: parent.provider,
        providerLabel: parent.providerLabel,
        providerMark: parent.providerMark,
        model: null,
        // The model and effort its facts line names, drawn as an agent's are; an inherited model is not named.
        modelLabel: facts?.model ?? null,
        thinkingLabel: facts?.thinking ?? null,
        modeLabel: null,
        location: parent.location,
        labels: parent.labels,
        timing: child.timing!,
        context: null,
        usage: null,
        error: null,
        permission: null,
        parent: { id: parent.id, title: parent.title, missing: false, archived: false },
        children: [],
        openTab: false,
        stoppable: false,
        autoReadTimeline: parent.autoReadTimeline,
        ...(child.archived ? { archived: child.archived } : null),
        subagent: { subtitle: child.subtitle ?? null, type: child.subagentType ?? null },
        // On the all-hosts board, its parent's host pill.
        ...(parent.host ? { host: parent.host } : null),
      };
    });
  subagentCardCache.set(parent, out);
  return out;
}

/**
 * The lanes with a card for each provider subagent a card lists,
 * merged into its lane in the lane's order. An archived parent's are left
 * out. `filterLanes` then treats them as any subtask: hidden subtasks keep
 * them on their parent's card while it shares their lane. Returns `lanes`
 * itself while no card has one.
 */
export function withSubagentCards(
  lanes: Record<LaneId, LaneModel>,
  options?: {
    showArchived?: boolean;
    extraParents?: readonly TaskCard[];
    historyWindowMs?: number | null;
    now?: number;
  },
): Record<LaneId, LaneModel> {
  const showArchived = options?.showArchived;
  const cutoff = options?.historyWindowMs;
  const now = options?.now ?? Date.now();
  const added = new Map<LaneId, TaskCard[]>();
  const seenParents = new Set<string>();
  const addFrom = (card: TaskCard, parentOffBoard: boolean) => {
    if (card.lane === "archived" || !card.children.some((child) => child.kind === "provider")) return;
    const key = taskKey(card);
    if (seenParents.has(key)) return;
    seenParents.add(key);
    for (const sub of subagentCardsOf(card)) {
      if (sub.lane === "archived") {
        if (showArchived === false) continue;
        if (cutoff != null) {
          const at = Date.parse(archivedOrderAt(sub));
          if (!Number.isFinite(at) || now - at > cutoff) continue;
        }
      } else if (parentOffBoard && sub.lane === "done") {
        continue;
      }
      const cardToAdd = parentOffBoard && sub.parent && !sub.parent.missing
        ? { ...sub, parent: { ...sub.parent, missing: true } }
        : sub;
      const list = added.get(cardToAdd.lane);
      if (list) list.push(cardToAdd);
      else added.set(cardToAdd.lane, [cardToAdd]);
    }
  };
  for (const id of LANE_ORDER) {
    if (id === "archived") continue;
    for (const card of lanes[id].cards) addFrom(card, false);
  }
  if (options?.extraParents) {
    for (const card of options.extraParents) addFrom(card, true);
  }
  if (added.size === 0) return lanes;
  const out = { ...lanes };
  for (const [id, cards] of added) out[id] = { ...lanes[id], cards: [...lanes[id].cards, ...cards].sort(laneCompare(id)) };
  return out;
}

/**
 * The card's timing with its latest turn. A turn that ended before the latest
 * prompt is an earlier one: while the agent works that is its last turn, after
 * it the prompt's own turn is not known. A turn without a recorded start is
 * timed from the prompt it followed.
 */
export function withLastTurn(timing: TaskTiming, turn: TurnSpan | undefined, working: boolean): TaskTiming {
  if (!turn) return timing;
  const prompted = timing.lastUserMessageAt ? Date.parse(timing.lastUserMessageAt) : Number.NaN;
  if (!working && turn.endedAt < prompted) return timing;
  const startedAt = turn.startedAt ?? (prompted <= turn.endedAt ? prompted : null);
  if (startedAt === null || startedAt > turn.endedAt) return timing;
  return { ...timing, lastTurnMs: turn.endedAt - startedAt, lastTurnEndedAt: new Date(turn.endedAt).toISOString() };
}

function hasTokenCounts(usage: TaskUsage | PaseoAgent["lastUsage"] | null): boolean {
  return usage?.inputTokens != null || usage?.cachedInputTokens != null || usage?.outputTokens != null;
}

/** Restore the last finished turn's tokens when the daemon has no live counts. */
function withRecordedTokens(
  card: TaskCard,
  recorded: LastTurn | undefined,
  turn: TurnSpan | undefined,
): TaskUsage | null {
  const usage = card.usage;
  if (!recorded?.tokens || card.timing.turnStartedAt || card.status === "running" || card.status === "needs_input") return usage;
  if (hasTokenCounts(usage) || recorded.endedAt < Date.parse(card.timing.lastUserMessageAt ?? "")) return usage;
  if (turn?.startedAt != null && (recorded.startedAt ?? recorded.endedAt) < turn.startedAt) return usage;
  if (turn?.startedAt === null && recorded.endedAt < turn.endedAt) return usage;
  return {
    inputTokens: recorded.tokens.inputTokens ?? null,
    cachedInputTokens: recorded.tokens.cachedInputTokens ?? null,
    outputTokens: recorded.tokens.outputTokens ?? null,
    totalCostUsd: usage?.totalCostUsd ?? null,
  };
}

/**
 * The card's usage with the cost the plugin server recorded when its latest
 * costed turn ended, when the agent reports none of its own: Claude's context
 * updates while it works replace the daemon's usage and drop the cost.
 */
export function withRecordedCost(usage: TaskUsage | null, cost: number | undefined): TaskUsage | null {
  if (cost === undefined || usage?.totalCostUsd != null) return usage;
  return { inputTokens: usage?.inputTokens ?? null, cachedInputTokens: usage?.cachedInputTokens ?? null, outputTokens: usage?.outputTokens ?? null, totalCostUsd: cost };
}

/**
 * A card whose latest turn stopped on an error (Claude's session limit, which
 * the daemon passes off as a finished turn) is a failed task, not a done one:
 * the review lane's red dot with the error as its reason. A prompt since that
 * turn, or the agent working again, drops it.
 */
export function withTurnError(card: TaskCard, turnError: TurnError | undefined): TaskCard {
  if (!turnError || (card.lane !== "done" && card.lane !== "review")) return card;
  const prompted = card.timing.lastUserMessageAt ? Date.parse(card.timing.lastUserMessageAt) : Number.NaN;
  if (turnError.endedAt < prompted) return card;
  if (card.status === "failed") return turnError.claudeInstance ? { ...card, errorProvider: "claude" } : card;
  return { ...card, lane: "review", status: "failed", error: turnError.message,
    ...(turnError.claudeInstance ? { errorProvider: "claude" } : {}) };
}

/**
 * The card with its read mark. A mark taken since the latest prompt moves a
 * review card to done, its reason kept in grey, unless a turn or a provider
 * subagent failed after the mark (`failedAt`, the latest failure the board
 * knows the time of). Every review card can be marked read; no other can.
 */
export function withReadMark(card: TaskCard, readAt: number | undefined, failedAt: number): TaskCard {
  if (card.lane !== "review") return card.readable ? { ...card, readable: false } : card;
  if (readAt !== undefined && readAt >= epoch(card.timing.lastUserMessageAt) && failedAt <= readAt) {
    return { ...card, lane: "done", status: "done", readable: false };
  }
  return card.readable ? card : { ...card, readable: true };
}

/**
 * The card with its unread mark. A mark taken since the latest prompt, and
 * since any read mark, moves a done card back to review. Archive and a
 * running child still win, because they are applied after this. A review
 * card is left as it is: clearing its read mark already put a failure back.
 */
export function withUnreadMark(card: TaskCard, unreadAt: number | undefined, readAt: number | undefined): TaskCard {
  if (unreadAt === undefined || card.lane !== "done" || card.archived) return card;
  if (unreadAt < epoch(card.timing.lastUserMessageAt)) return card;
  if (readAt !== undefined && readAt >= unreadAt) return card;
  return { ...card, lane: "review", status: "unread", readable: true };
}

/**
 * A finished parent whose subtasks still run or wait for input is not done:
 * it moves to Waiting. Its own turn has ended
 * (`waitingOnSubtasks`), so Stop targets its active Paseo descendants, and its
 * timer shows the last update, not a turn clock. A failed parent moves only for a
 * running or waiting child. An input request or wait count alone leaves it in review.
 *
 * The daemon's `waitingOn` counts the same way, as Paseo's own `waiting`
 * bucket does: background work the agent started (a background shell, a
 * provider fork) or agents it awaits, which wake it again when they end. A
 * task that handed its work to another agent and waits on it is not done
 * either, though none of that work is a subtask listed on its card.
 */
export function withActiveSubtasks(card: TaskCard): TaskCard {
  if (card.lane !== "review" && card.lane !== "done") return card;
  const failed = card.status === "failed";
  // A waiting count alone does not override a failure, even after it is marked read.
  const waiting = !failed && !card.error && (card.waitingOn ?? 0) > 0;
  if (!waiting && !card.children.some((child) => activeChild(child.status) && (!failed || child.status !== "needs_input"))) return card;
  return { ...card, lane: "waiting", status: "waiting", readable: false, waitingOnSubtasks: true, ...(failed ? { failedWhileWaiting: true } : null) };
}

/**
 * An archived task, or one of an archived workspace, in the archived lane:
 * the box icon, and no Mark read. It keeps its Stop while its agent still
 * runs (an archived workspace's agent can).
 */
export function withArchived(card: TaskCard, archived: "agent" | "workspace" | null, workspaceArchiveState?: "archived" | "unknown"): TaskCard {
  if (!archived) return card;
  const { waitingOnSubtasks: _waiting, failedWhileWaiting: _failed, ...rest } = card;
  return { ...rest, lane: "archived", status: "archived", readable: false, archived, ...(workspaceArchiveState ? { workspaceArchiveState } : null) };
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) if (!deepEqual(left[i], right[i])) return false;
    return true;
  }
  if (Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  let countA = 0;
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i]!;
    const valA = a[key];
    if (valA === undefined) continue;
    countA++;
    if (!Object.prototype.hasOwnProperty.call(b, key) || b[key] === undefined || !deepEqual(valA, b[key])) return false;
  }
  let countB = 0;
  for (let i = 0; i < keysB.length; i++) if (b[keysB[i]!] !== undefined) countB++;
  return countA === countB;
}

function shallowCardEqual(left: TaskCard | undefined, right: TaskCard): boolean {
  if (left === right) return true;
  if (!left) return false;
  return (
    left.id === right.id &&
    left.title === right.title &&
    left.lane === right.lane &&
    left.status === right.status &&
    left.provider === right.provider &&
    left.providerLabel === right.providerLabel &&
    left.providerMark === right.providerMark &&
    left.model === right.model &&
    left.modelLabel === right.modelLabel &&
    left.thinkingLabel === right.thinkingLabel &&
    left.modeLabel === right.modeLabel &&
    left.scheduled === right.scheduled &&
    left.error === right.error &&
    left.errorProvider === right.errorProvider &&
    left.errorOccurredAt === right.errorOccurredAt &&
    left.stoppedManually === right.stoppedManually &&
    left.waitingOnSubtasks === right.waitingOnSubtasks &&
    left.failedWhileWaiting === right.failedWhileWaiting &&
    left.waitingOn === right.waitingOn &&
    left.backgroundCount === right.backgroundCount &&
    left.openTab === right.openTab &&
    left.stoppable === right.stoppable &&
    left.readable === right.readable &&
    left.closed === right.closed &&
    left.autoReadTimeline === right.autoReadTimeline &&
    left.archived === right.archived &&
    left.workspaceArchiveState === right.workspaceArchiveState &&
    deepEqual(left.host, right.host) &&
    deepEqual(left.location, right.location) &&
    deepEqual(left.timing, right.timing) &&
    deepEqual(left.context, right.context) &&
    deepEqual(left.usage, right.usage) &&
    deepEqual(left.permission, right.permission) &&
    deepEqual(left.parent, right.parent) &&
    deepEqual(left.children, right.children) &&
    deepEqual(left.labels, right.labels) &&
    deepEqual(left.subagent, right.subagent) &&
    deepEqual(left.availability, right.availability)
  );
}

function pathTail(path: string): string | null {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.at(-1)?.replace(/\//g, "-") ?? null;
}

/** Paseo's getAgentWaitingOn. The 0.16 SDK only knows the total background count. */
function waitingCount(agent: { waitingOn?: number; backgroundWork?: { count: number; runningCount?: number } }): number {
  return agent.waitingOn ?? agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0;
}

/** Settled, yet the daemon counts work it waits on (`withActiveSubtasks`). */
function waitsOnWork(agent: PaseoAgent): boolean {
  return isDone(agent) && !agent.activeTurn && waitingCount(agent) > 0;
}

function buildBaseCard(
  entry: AgentEntry,
  workspace: PaseoWorkspace | undefined,
  project: PaseoProject | undefined,
  colorNames: ReadonlyMap<string, TaskLabel>,
  modelCatalog: PaseoProviderModelsResult | undefined,
  icon: ProjectIconValue | undefined,
): TaskCard {
  const { agent, placement } = entry;
  const pendingPermissions = agent.pendingPermissions ?? [];
  const classification = classifyAgent({
    status: agent.status,
    pendingPermissionCount: pendingPermissions.length,
    requiresAttention: agent.requiresAttention,
    attentionReason: agent.attentionReason,
    lastError: agent.lastError,
    lastUserMessageAt: agent.lastUserMessageAt,
    hasActiveTurn: agent.activeTurn != null,
    previouslySettled: entry.previouslySettled,
  });
  const workspaceTitle = workspace?.title?.trim() || workspace?.name || placement?.workspaceName || null;
  const projectName = workspace?.projectCustomName?.trim() || workspace?.projectDisplayName ||
    project?.projectCustomName?.trim() || project?.projectDisplayName || placement?.projectName || null;
  const branch = workspace?.gitRuntime?.currentBranch ?? placement?.checkout.currentBranch ?? null;
  const folderCandidate = pathTail(agent.cwd);
  const branchFolder = branch?.replace(/\//g, "-") ?? null;
  const folder = folderCandidate && folderCandidate !== projectName && folderCandidate !== workspaceTitle && folderCandidate !== branch && folderCandidate !== branchFolder
    ? folderCandidate
    : null;
  const contextUsed = agent.lastUsage?.contextWindowUsedTokens;
  const contextMax = agent.lastUsage?.contextWindowMaxTokens;
  const context = typeof contextUsed === "number" && Number.isFinite(contextUsed) &&
    typeof contextMax === "number" && Number.isFinite(contextMax)
    ? { usedTokens: contextUsed, maxTokens: contextMax }
    : null;
  const effectiveThinkingId = agent.effectiveThinkingOptionId ?? agent.thinkingOptionId ?? null;
  const modelLabels = agent.model && modelCatalog
    ? footerModel(modelCatalog, agent.model, effectiveThinkingId)
    : { modelName: null, thinkingLabel: null };
  const modeLabel = agent.availableModes?.find((mode) => mode.id === agent.currentModeId)?.label ?? null;
  const projectId = workspace?.projectId ?? project?.projectId ?? null;
  // Paseo's sidebar hashes the project descriptor's projectKey; the placement's projectKey can hold the
  // project id (Paseo 0.14), so it is only the fallback when the project isn't listed.
  const projectKey = project?.projectKey || placement?.projectKey || null;
  const revision = project?.projectIconRevision ?? null;
  const projectIcon = icon?.revision === revision ? icon.uri : null;
  const projectIconColor = projectIcon ? icon?.color ?? null : null;
  const hasGitState = workspace ? workspace.gitRuntime != null : placement?.checkout.isGit === true;
  const pullRequest = workspace?.githubRuntime?.pullRequest;
  const permission = pendingPermissions[0];
  const plan = permission ? planText(permission) : null;
  const waitingOn = waitsOnWork(agent) ? waitingCount(agent) : 0;
  const backgroundCount = agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0;

  return {
    id: agent.id,
    scheduled: !!agent.labels?.["paseo.schedule-id"],
    title: agent.title?.trim() || (resolveTasksLanguage() === "zh" ? "未命名" : "Untitled"),
    lane: classification.lane,
    status: classification.status,
    ...(waitingOn ? { waitingOn } : null),
    ...(waitingOn && backgroundCount > 0 ? { backgroundCount } : null),
    provider: agent.provider,
    providerLabel: providerLabel(agent.provider),
    providerMark: markFor(agent.provider),
    model: agent.model,
    modelLabel: modelLabels.modelName ?? agent.model,
    thinkingLabel: modelLabels.thinkingLabel,
    modeLabel,
    location: {
      projectId,
      projectKey,
      projectName,
      projectIcon,
      projectIconColor,
      workspaceId: agent.workspaceId ?? workspace?.id ?? null,
      workspaceName: workspaceTitle && workspaceTitle !== projectName && workspaceTitle !== agent.title &&
        workspaceTitle !== branch && workspaceTitle !== branchFolder ? workspaceTitle : null,
      workspaceTitle,
      workspaceKind: workspace?.workspaceKind ?? null,
      branch,
      git: hasGitState
        ? {
            dirty: workspace?.gitRuntime?.isDirty ?? null,
            ahead: workspace?.gitRuntime?.aheadBehind?.ahead ?? null,
            behind: workspace?.gitRuntime?.aheadBehind?.behind ?? null,
          }
        : null,
      folder: folder && folder !== agent.title ? folder : null,
      folderName: folderCandidate,
      cwd: agent.cwd,
      pullRequest: pullRequest
        ? { number: pullRequest.number ?? null, title: pullRequest.title, url: pullRequest.url }
        : null,
    },
    labels: taskLabels(workspace, colorNames),
    timing: {
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
      turnStartedAt: agent.activeTurn?.startedAt ?? null,
      attentionAt: agent.attentionTimestamp ?? null,
      lastUserMessageAt: agent.lastUserMessageAt,
      lastTurnMs: null,
      lastTurnEndedAt: null,
    },
    context,
    usage: agent.lastUsage
      ? {
          inputTokens: agent.lastUsage.inputTokens ?? null,
          cachedInputTokens: agent.lastUsage.cachedInputTokens ?? null,
          outputTokens: agent.lastUsage.outputTokens ?? null,
          totalCostUsd: agent.lastUsage.totalCostUsd ?? null,
        }
      : null,
    error: classification.status === "failed" ? agent.lastError ?? null : null,
    permission: permission
      ? {
          requestId: permission.id,
          kind: permission.kind === "tool" || permission.kind === "plan" || permission.kind === "question" || permission.kind === "mode"
            ? permission.kind
            : "other",
          title: permission.title ?? mcpLabel(permission) ?? permission.name,
          summary: firstPermissionSummary(permission),
          ...(plan ? { body: plan } : {}),
          ...(permission.kind === "question" ? { name: permission.name, callId: questionCallId(permission), questions: parseTaskQuestions(permission.input) } : {}),
          actions: (permission.actions ?? []).map((action) => ({
            id: action.id,
            label: action.label,
            behavior: action.behavior,
            variant: action.variant ?? null,
          })),
          remaining: Math.max(0, pendingPermissions.length - 1),
        }
      : null,
    parent: null,
    children: [],
    openTab: Object.entries(agent.labels ?? {}).some(([key, value]) => key.startsWith("paseo.open-agent-tab.") && value === "true"),
    // A closed agent with attention that Mark read (or a tab) resumes is
    // initializing for a moment while it stays in review: it is loading, not
    // working, so it gets no Stop to flash in Mark read's place.
    stoppable: agent.status === "running" || (agent.status === "initializing" && classification.lane === "running") || pendingPermissions.length > 0,
    closed: agent.status === "closed",
    autoReadTimeline: canAutoReadTimeline(agent),
  };
}

interface SnapshotCache {
  key: string;
  snapshot: TasksSnapshot;
}

/**
 * What a consumer needs: the counts alone (the sidebar), the counts with the
 * review lane's, the board, the board with its done lane.
 */
interface TasksDemand {
  board: boolean;
  done: boolean;
  /** A mounted board or a hold inheriting its data needs a history scan. */
  historyScan?: "board" | "hold";
  /** The unread and failed agents without a board; a board always has them. */
  attention?: boolean;
}

/**
 * Subscriptions belong to a tier: `base` while anything is mounted,
 * `attention` while a board or the sidebar's review count is, `board` while
 * a board is, `done` while a board shows its done lane. A run is the tier's
 * generation when a request left, so a late answer for a closed tier is
 * released instead of applied.
 */
interface Run {
  generation: number;
  tier: "base" | "waiting" | "workspaces" | "attention" | "board" | "labels" | "done";
  tierRun: number;
  /** A refresh's request: cancelled with it, so an answer after a timeout or a close applies nothing. */
  refresh?: RefreshToken;
}

interface RefreshToken {
  cancelled: boolean;
  cancelledSignal: Promise<void>;
  signalCancellation: () => void;
  listsReady?: Promise<Landing[]>;
}

/** How a list's open ended: applied, failed, or overtaken by a close or a newer open of its tier. */
type Landing = "landed" | "failed" | "stale";

/** Everything a board subscribes to; a warm hold asks for the same, so a board opened meanwhile sends nothing. */
const BOARD_DEMAND: TasksDemand = { board: true, done: true };

/** Why the board's data is kept without a board: the user is about to open one, or just closed one. */
export type TasksHoldReason = "intent" | "linger";

interface WarmHold {
  release: () => void;
  timer: ReturnType<typeof setTimeout> | null;
  historyScan: boolean;
}

interface TaskStore {
  subscribe(listener: () => void, demand: TasksDemand): () => void;
  setHistoryWindow(owner: object, window: DoneWindow | undefined): void;
  /** Keep the board's subscriptions open for `reason`: until `ms` from now, or with no deadline when null. */
  hold(reason: TasksHoldReason, ms: number | null): void;
  hasHold(reason: TasksHoldReason): boolean;
  dropHolds(): void;
  getSnapshot(options: TasksOptions): TasksHandle;
  getCounts(scope?: CountScope): SidebarCounts;
  getQuestionCounts(scope?: CountScope): SidebarCounts;
  getCountLanes(options?: CountLanesOptions): CountLanesSnapshot;
  refresh(): Promise<TasksRefreshResult>;
  setArchivedLane(on: boolean): void;
  loadMoreDone(window: DoneWindow): void;
  resolveParent(id: string): void;
  refreshParent(id: string): Promise<boolean | null>;
  refreshReads(): void;
  refreshUnreads(): void;
  refreshSubagentArchives(): void;
  refreshMarks(): Promise<boolean>;
  beginRemoteMarks(): (snapshot: RpcOutput<typeof tasksSyncRpc>) => boolean;
  openedAgent(id: string): void;
  requestProjectIcon(projectId: string): void;
}

let stores = new WeakMap<PaseoApi, TaskStore>();

// The same client can outlive its permissions. Retire the entire store:
// in-flight work still addresses the old one, never a new role's snapshot.
export function resetTaskStores(): void {
  releaseTasksHolds();
  stores = new WeakMap();
}
/** Daemons of other hosts (`getPaseoClient`), read for the all-hosts board without this plugin's server. */
const remoteApis = new WeakSet<PaseoApi>();
const revokedApis = new WeakSet<PaseoApi>();

// Re-grants always get a fresh API. An old board's cleanup must not keep
// the revoked one warm, including a hold taken before revocation.
export function revokeRemoteTasksApi(api: PaseoApi): void {
  revokedApis.add(api);
  stores.get(api)?.dropHolds();
}
/** An API that routes agent handles by host (`routeAgentsApi`), to the board's own API whose store it shares. */
const routeBase = new WeakMap<PaseoApi, PaseoApi>();

/** Mark another host's API before its first store: the store then skips this plugin's server reads. */
export function markRemoteTasksApi(api: PaseoApi): void {
  remoteApis.add(api);
}

function baseApi(api: PaseoApi): PaseoApi {
  return routeBase.get(api) ?? api;
}


/**
 * The board's API with `agents.ref` sent to the host that owns the agent, so
 * an action on another host's card (archive, permission, a read of its
 * timeline) reaches that daemon. Everything else is the board's own API, and
 * it shares the board's store.
 */
export function routeAgentsApi(local: PaseoApi, hostOf: (agentId: string) => PaseoApi | undefined): PaseoApi {
  const agents = new Proxy(local.agents, {
    get(target, key) {
      if (key === "ref") {
        return (agent: Parameters<PaseoApi["agents"]["ref"]>[0]) => {
          const id = typeof agent === "string" ? agent : (agent as { id?: unknown } | null)?.id;
          const owner = typeof id === "string" ? hostOf(id) : undefined;
          return owner ? owner.agents.ref(id as string) : target.ref(agent);
        };
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  const routed = new Proxy(local, {
    get(target, key) {
      if (key === "agents") return agents;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  routeBase.set(routed, baseApi(local));
  setRouteOwner(routed, hostOf, baseApi(local));
  return routed;
}
/** Stores with a warm hold, so turning the board off can drop them all. */
const heldStores = new Set<TaskStore>();

function createStore(api: PaseoApi): TaskStore {
  // Another host's daemon, borrowed for the all-hosts board: this plugin's server
  // knows nothing of its agents, so none of the server reads apply to it.
  const local = !remoteApis.has(api);
  const listeners = new Set<() => void>();
  const entries = new Map<string, AgentEntry>();
  const sourceMembers = new Map<string, Set<string>>();
  const historyScanKey = "history-scan";
  const historyPendingKey = "history-scan-pending";
  const historyWindows = new Map<object, DoneWindow>();
  let retainedHistoryWindows: DoneWindow[] = ["7d"];
  /** Done-list removes must not be undone from a retained, unconfirmed record. */
  const pendingHistoryRemovals = new Set<string>();
  let historyScanSequence = 0;
  let pendingHistoryScan: number | null = null;
  let currentHistoryScan: Promise<Landing> | null = null;
  /** How `currentHistoryScan` ended, set in the same step as its last state change; null while it runs. */
  let historyScanResult: Landing | null = null;
  let historyScanOwner: RefreshToken | undefined;
  const historyScanWaiters = new Set<() => void>();
  const workspaces = new Map<string, PaseoWorkspace>();
  /**
   * Archive time of a workspace that has since left the list. The list drops
   * an archived workspace, and its agents have no `archivedAt` of their own.
   */
  const workspaceArchiveTimes = new Map<string, string>();
  const projects = new Map<string, PaseoProject>();
  /** Label definitions by normalized daemon key (`labelKey`), carrying display name and resolved hex color. */
  const colorNames = new Map<string, TaskLabel>();
  const modelCatalogs = new Map<string, PaseoProviderModelsResult>();
  const modelRequests = new Set<string>();
  const baseCards = new Map<string, TaskCard>();
  const cards = new Map<string, TaskCard>();
  const childrenByParent = new Map<string, Set<string>>();
  /** Cards whose parent is being refreshed for them, so a parent loop cannot recurse. */
  const refreshingParents = new Set<string>();
  const parentByChild = new Map<string, string>();
  /**
   * The parent whose archive detached each agent, as the server inferred it
   * (`tasks.parent-origins`). History only, and only for an agent without a
   * live parent: kept apart from the live links above, so it names the parent
   * on the child's card and nothing else. No children rows, stop targets,
   * subtask waiting, folding or background retention.
   */
  const serverOrigins = new Map<string, string>();
  let originsVersion: string | undefined;
  const originByChild = new Map<string, string>();
  const originChildrenByParent = new Map<string, Set<string>>();
  /** Parents read by id because they are not on the board: their title and whether they are archived. */
  const resolvedParents = new Map<string, { title: string | null; archived: boolean | null }>();
  const parentReads = new Set<string>();
  const queuedParents = new Set<string>();
  const requestedParents = new Set<string>();
  const urgentParents = new Set<string>();
  const parentFollowUps = new Map<string, number>();
  let activeParents = 0;
  const projectIcons = new Map<string, ProjectIconValue>();
  const iconRequests = new Set<string>();
  /** Icons asked of the server's loader in this task, sent together as one `tasks.project-icons` call. */
  let iconBatch: Map<string, Array<(icon: ProjectIconData | null) => void>> | null = null;
  const lastTurns = new Map<string, TurnSpan>();
  const turnTokenLookups = new Map<string, TurnTokenLookup>();
  /** A cold ledger entry can get one error backfill when its session loads. */
  const coldTurns = new Map<string, ColdTurn>();
  /** The plugin server's error for each agent's latest recorded turn, when it had one. */
  const turnErrors = new Map<string, TurnError>();
  /** The cost each agent's latest costed turn ended on, as the plugin server recorded it. */
  const turnCosts = new Map<string, number>();
  /** The prompt (and whether the agent worked) each agent's turn was last asked for, so it is asked once. */
  const lastTurnAsked = new Map<string, string>();
  let lastTurnQueue = new Set<string>();
  /** The running turns' starts, by agent, so the update that ends one can time it. */
  const workingSince = new Map<string, number | null>();
  /** Agents whose closing is being checked for a delete (`checkGone`). */
  type GoneCheck = { timer?: ReturnType<typeof setTimeout>; again?: boolean };
  const goneChecks = new Map<string, GoneCheck>();
  /** The newest `updatedAt` applied for each agent, kept after its record goes, so a late update is known stale. */
  const latestUpdates = new Map<string, number>();
  // A list remove can precede the initializing snapshot of an already idle session.
  const settledWithoutPrompt = new Set<string>();
  /** Agents being read again by id after a stale update (`confirmAgent`). */
  const confirmChecks = new Map<string, number>();
  /** Reads by id asked for while one was out: each runs once that one answers. */
  const confirmAgain = new Set<string>();
  /**
   * The older copy each read by id was asked for (its updatedAt): the daemon
   * sends one snapshot to every list it matches, and the same older copy
   * from another list needs no second read.
   */
  const staleChecked = new Map<string, number>();
  /**
   * Reads by id a list's landing asked for in place of its copy (`liveIds`):
   * with no record yet, the read alone decides whether the agent shows, so
   * its failure is reported and retried as one of a shown card's.
   */
  const requiredConfirms = new Set<string>();
  /**
   * A settled copy the waiting list set aside (its `updatedAt`): a list whose
   * snapshot was taken after it may still send the remove that copy caused
   * (removes carry no time, so the daemon's bootstrap flush keeps them).
   */
  const settledAside = new Map<string, number>();
  /** Retry timers use the same distinct keys as their read errors. */
  const readRetries = new Map<string, ReturnType<typeof setTimeout>>();
  /** A starting agent's snapshot held for its first turn (`START_INIT_HOLD_MS`, `START_IDLE_HOLD_MS`). */
  const startIdles = new Map<string, {
    sourceKey: string;
    update: AgentUpdateEnvelope;
    status: string;
    updatedAt: number;
    timer: ReturnType<typeof setTimeout>;
    kind: "start" | "clear";
    /** A list that held the agent removed it after it was held: an archive or a delete may have followed it. */
    removedFromSource?: boolean;
  }>();
  /** Provider subagents by parent, as `tasks.subagents` last answered. */
  const subagentsByParent = new Map<string, ProviderSubagent[]>();
  let subagentVersion: string | undefined;
  let subagentTimer: ReturnType<typeof setTimeout> | null = null;
  let subagentReadingRun: number | null = null;
  let agentMarksTimer: ReturnType<typeof setTimeout> | null = null;
  let agentMarksReadingRun: number | null = null;

  /** True once the initial provider subagent marks snapshot succeeded (or no subagent marks loader is configured). */
  let subagentMarksInitialized = false;
  /** The server's read marks (`tasks.reads`), as epoch ms by agent. */
  const readMarks = new Map<string, ReadMark>();
  /** The server's unread marks (`tasks.unreads`), as epoch ms by agent. */
  const unreadMarks = new Map<string, number>();
  /** The server's provider subagent archive marks (`tasks.subagent-archives`), as ISO timestamps by key. */
  const subagentArchiveMarks = new Map<string, string>();

  /** Agents the board opened whose unread clear is still out (`openedAgent`). */
  const clearingUnreads = new Map<string, number>();
  /** Provider subagent parents asked for by id, once per version of the list. */
  const subagentParentsAsked = new Set<string>();
  /** One read per parent, with a follow-up if a list removes it meanwhile. */
  const subagentParentReads = new Map<string, { asked: number; again: boolean }>();
  /** Identity supersedes older answers and retries even after the latest read finishes. */
  const latestParentReads = new Map<string, { asked: number; pending: boolean; childUpdated: boolean }>();
  /**
   * A read by id of this agent is out: what it answers was taken before any
   * update the board hears meanwhile, and lands unless its record changed.
   */
  const readOut = (id: string) => confirmChecks.has(id) || latestParentReads.get(id)?.pending || subagentParentReads.has(id);
  /** Per agent, reads invalidated by removes and whether a final check is owed. */
  const chases = new Map<string, { count: number; owed: boolean }>();
  const subscriptions = new Map<string, StoreSubscription>();
  /** A refresh's lists, by key, until they land and take the place of `subscriptions`' (`observeOwned`). */
  const replacements = new Map<string, StoreSubscription>();
  /** The refresh in flight, which a second ask joins, and how to end it. */
  let refreshing: { promise: Promise<TasksRefreshResult>; token: RefreshToken; end(result: TasksRefreshResult): void } | null = null;
  /** The refresh queued to bring back a list whose subscription failed, and how many have failed in a row. */
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let recoveryAttempts = 0;
  /** Lists still waiting for a live, complete subscription. */
  const listsToRecover = new Set<string>();
  /** A live subscription still owes its missing pages. */
  const incompleteLists = new Set<string>();
  /**
   * Lists served without background workspaces because the host gate refused
   * the inclusive one. The board keeps this subscription, and still owes the
   * inclusive list: a host that has the feature advertises it again after hello.
   */
  const backgroundFallbacks = new Set<string>();
  /**
   * An inclusive list (agents or workspaces) has landed since the board
   * opened: the host has the feature, and the store holds background records.
   * A later gate refusal is the client's hello flag going away for a moment,
   * not a host without the feature, so no list without the flag replaces them.
   */
  let backgroundProven = false;
  /** Set while a recovery refresh is reading, so its own fallback does not arm a second timer. */
  let recoveryRunning = false;
  /** Bumped when recovery is cancelled, so an older refresh cannot clear a newer one's flag. */
  let recoveryEpoch = 0;
  const projectUnsubscribes: Array<() => void> = [];
  /** The providers enabled in Paseo, by id, with their names: the Agent filter lists them all, cards or not. */
  const enabledProviders = new Map<string, string>();
  const providerUnsubscribes: Array<() => void> = [];
  let consumers = 0;
  let attentionConsumers = 0;
  let boardConsumers = 0;
  let doneConsumers = 0;
  let historyConsumers = 0;
  let generation = 0;
  let baseRun = 0;
  /**
   * The workspace list's own run, apart from the status list's: a refresh
   * moves it only when it reads the workspaces again, so a first workspace
   * list still loading when a refresh starts is not dropped as stale.
   */
  let workspaceRun = 0;
  let attentionRun = 0;
  let waitingRun = 0;
  let boardRun = 0;
  /**
   * The labels subscription's own run, apart from `boardRun`: a refresh moves
   * it without invalidating `startProjects` or `startProviders`.
   */
  let labelsRun = 0;
  let doneRun = 0;
  let statusReady = false;
  /** The waiting list landed (or failed) once: a refresh reads it again. */
  let waitingReady = false;
  let attentionReady = false;
  let workspacesReady = false;
  let labelsReady = false;
  /**
   * The whole workspace list arrived, every page of it (the subscription's,
   * or a full read to place an agent's workspace), not a failed read: only
   * then does the board hide a task of a workspace it has not placed while
   * it reads the list again.
   */
  let workspacesListed = false;
  /**
   * Workspaces known to be archived (or deleted): the daemon removed them, or
   * a complete list that answered after the board knew an agent of theirs
   * left them out. Only these, and those listed with archivingAt, archive a
   * task by its workspace.
   */
  const knownGoneWorkspaces = new Set<string>();
  /** When the board learned each agent's workspace, on the record clock: a list asked later knew of that workspace. */
  const agentSeenAt = new Map<string, number>();
  /** When the board last learned whether each workspace exists, on the record clock: a list asked earlier cannot overrule it. */
  const workspaceStamps = new Map<string, number>();
  /** The generation whose full read of the workspace list is queued or running, to settle agents whose workspace the board has not placed. */
  let workspaceCheckRun: number | null = null;
  /**
   * Live workspace updates, for each workspace snapshot whose later pages are
   * still loading: those pages are older, so they neither replace an upsert
   * nor bring back a removed workspace.
   */
  const workspaceListUpdates = new Set<Map<string, "upsert" | "remove">>();
  /** Agents a live update moved, by list, for each snapshot of it whose later pages are still loading. */
  const agentListUpdates = new Map<string, Set<Set<string>>>();
  /** The lists whose last snapshot could not read every page, with the error the board shows for it. */
  const pageErrors = new Map<string, string>();
  /**
   * A clock that ticks whenever a record is applied or removed, and each
   * agent's tick. A read that started (a read by id, a page) before an
   * agent's record changed answers with an older state of it: that agent is
   * left as it is, not set back (`confirmed` skips the time check, and a
   * removed record has nothing left to compare against).
   */
  let recordClock = 0;
  const recordStamps = new Map<string, number>();
  /** How many times the done list started over from its first page: a later page belongs to one of them. */
  let doneSnapshots = 0;
  /**
   * A list's copy of an agent whose snapshot is held (a new agent starting up,
   * an attention clear): the same state waits with the hold (true), anything
   * else (a turn, a permission request, an error, an archive) lets the hold
   * go and applies.
   */
  function waitsForHeldClear(agent: PaseoAgent): boolean {
    // Either kind: a new agent's start-up hold, or an attention clear.
    const held = startIdles.get(agent.id);
    if (!held) return false;
    // The same state, not just the same time: a permission request or an
    // error can come with an unchanged updatedAt, and must show at once.
    const heldAgent = held.update.payload?.agent;
    if (heldAgent && laneStateOf(heldAgent) === laneStateOf(agent)) return true;
    if (epoch(agent.updatedAt) < held.updatedAt) return true;
    dropHeldSnapshot(agent.id);
    return false;
  }

  /** What decides an agent's lane, as one comparable string; a list snapshot and a live update may differ elsewhere. */
  function laneStateOf(agent: PaseoAgent): string {
    return JSON.stringify([
      agent.status,
      Boolean(agent.requiresAttention),
      agent.attentionReason ?? null,
      (agent.pendingPermissions ?? []).map((permission) => permission.id),
      agent.lastError ?? null,
      agent.archivedAt ?? null,
      agent.activeTurn ? agent.activeTurn.turnId : null,
      // Both the aggregate and the source of a wait can change without updatedAt.
      waitingCount(agent),
      agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0,
      agent.updatedAt,
    ]);
  }

  /** An agent confirmed archived or gone: what a hold kept of it must not land later. */
  function dropHeldSnapshot(id: string) {
    const held = startIdles.get(id);
    if (!held) return;
    clearTimeout(held.timer);
    startIdles.delete(id);
  }

  /** The agent's record changed since `asked` (a `recordClock` reading). */
  function changedSince(id: string, asked: number): boolean {
    return (recordStamps.get(id) ?? 0) > asked;
  }
  /**
   * When the done list last removed each agent, on the same clock. A done
   * page read before it may still carry the agent (archived, or running
   * again) though the board never held it, so no record changed: such a page
   * leaves it out. Only the done list's removes count (the daemon removes an
   * agent from every list that held it and it stops matching, so a status or
   * attention remove says nothing about done), and only the done pages ask.
   */
  const removeStamps = new Map<string, number>();
  function removedSince(id: string, asked: number): boolean {
    return (removeStamps.get(id) ?? 0) > asked;
  }
  /** Snapshots of each list by arrival, from any of its subscriptions, and the latest of them that landed. */
  const snapshotArrivals = new Map<string, number>();
  const snapshotLandings = new Map<string, number>();
  /** Whether that latest landing read every page: a snapshot it superseded did not land in full either. */
  const snapshotOutcomes = new Map<string, "landed" | "failed">();
  /** Each subscription's latest snapshot arrival, by list: only subscriptions still serving it. */
  const arrivalOwners = new Map<string, Map<StoreSubscription, number>>();
  /** Waits on a list's later pages, woken by any landing of that list, from either of its subscriptions. */
  const landingWaiters = new Map<string, Set<() => void>>();
  let countsCache: SidebarCounts | null = null;
  let questionCountsCache: SidebarCounts | null = null;
  let countQuestions: TaskCard[] = [];
  let countLanesCaches: { key: string; snapshot: CountLanesSnapshot }[] = [];
  let countsDirty = true;
  let countsScope: CountScope | undefined;
  let loadingDone: object | null = null;
  let historyError: string | null = null;
  let searchPages: { cursor: string | null; tail: string | null; keys: Set<string> } | null = null;
  const historySearchOwners = new Set<object>();
  /** The done run a refresh is reading again; no next page is fetched while it is the current one. */
  let doneRefreshRun = -1;
  let doneReady = false;
  /** The archived lane's first history scan has either completed or reported an error. */
  let archivedHistoryReady = false;
  /**
   * The archived lane is asked for: the done list includes archived agents,
   * whose records stay. Kept while the board closes, so a warm hold reads
   * the same list as the board it stands in for.
   */
  let archivedAsked = false;
  /**
   * The archived lane is drawn: archived agents, and an archived workspace's,
   * get cards in it instead of none. Off as soon as it is turned off; on once
   * the done list with archived agents lands, so the lane fills in one step.
   */
  let archivedLane = false;
  /** The done list is read again with another filter: its cards stay until the new list replaces them. */
  let doneReloading = false;
  let doneCursor: string | null = null;
  let doneTailAt: string | null = null;
  let error: string | null = null;
  let snapshotCaches: SnapshotCache[] = [];
  let notificationBatchDepth = 0;
  let notificationPending = false;

  const emitNotification = () => {
    performanceLog.count("board.notify");
    snapshotCaches = [];
    countsDirty = true;
    countLanesCaches = [];
    for (const listener of listeners) listener();
  };

  const notify = () => {
    if (notificationBatchDepth > 0) {
      notificationPending = true;
      return;
    }
    emitNotification();
  };

  function batchUpdates<T>(update: () => T): T {
    notificationBatchDepth += 1;
    try {
      return update();
    } finally {
      notificationBatchDepth -= 1;
      if (notificationBatchDepth === 0 && notificationPending) {
        notificationPending = false;
        emitNotification();
      }
    }
  }

  const memberSetsContaining = (id: string) => [...sourceMembers.entries()].filter(([, members]) => members.has(id));

  function hasActiveBackgroundChildren(id: string): boolean {
    return [...childrenByParent.get(id) ?? []].some((childId) => {
      const child = cards.get(childId) ?? baseCards.get(childId);
      return child !== undefined && isBackground(child) && activeChild(child.status);
    });
  }

  /** Cards that name `id` as their parent: its live children and those its archive detached. */
  function linkedChildrenOf(id: string): string[] {
    return [...childrenByParent.get(id) ?? [], ...originChildrenByParent.get(id) ?? []];
  }

  function dropIfUnreferenced(id: string) {
    // A held snapshot's wait decides (a read by id once it is over): the card
    // stays as it is until then rather than leave and come back.
    if (memberSetsContaining(id).length > 0 || hasActiveBackgroundChildren(id) || startIdles.has(id)) return;
    removeRecord(id);
  }

  /**
   * An agent of an archived workspace, or of an archived project's, is not
   * archived itself when Paseo leaves it be, and the agent lists keep it
   * (Paseo 0.12, `AgentDirectory.list`), but Paseo shows it nowhere. The
   * workspace list leaves those workspaces out, so this is known only while
   * the board's workspace subscription is open.
   */
  function inArchivedWorkspace(id: string): boolean {
    const workspaceId = entries.get(id)?.agent.workspaceId;
    if (!workspaceId) return false;
    // Only what says so: a workspace listed as archiving, or one known gone.
    const workspace = workspaces.get(workspaceId);
    if (workspace) return Boolean(workspace.archivingAt);
    return knownGoneWorkspaces.has(workspaceId);
  }

  /**
   * An agent whose workspace the board has neither listed nor knows gone:
   * new (made while disconnected, its workspace on a page or an update still
   * to come) or of a workspace archived out of the board's sight. Which one
   * is not guessed from a list that may predate it: the card waits off the
   * board while a full read of the workspace list settles it.
   */
  function awaitsWorkspace(id: string): boolean {
    const workspaceId = entries.get(id)?.agent.workspaceId;
    if (!workspaceId || workspaces.has(workspaceId) || knownGoneWorkspaces.has(workspaceId)) return false;
    if (!workspacesListed) {
      // The first list is still loading: the card shows as it is meanwhile.
      // If that list failed, nothing will place the card: read it again.
      if (workspacesReady) queueWorkspaceCheck();
      return false;
    }
    queueWorkspaceCheck();
    return true;
  }

  function queueWorkspaceCheck(delay = 0) {
    if (workspaceCheckRun === generation) return;
    const run = generation;
    workspaceCheckRun = run;
    setTimeout(() => {
      if (run !== generation) { endWorkspaceCheck(run); return; }
      void checkWorkspaces(run);
    }, delay);
  }

  /** Whether any agent's workspace is one the board has neither placed nor knows gone. */
  function hasUnplacedWorkspace(): boolean {
    for (const entry of entries.values()) {
      const workspaceId = entry.agent.workspaceId;
      if (workspaceId && !workspaces.has(workspaceId) && !knownGoneWorkspaces.has(workspaceId)) return true;
    }
    return false;
  }

  /** Queue a full read of the workspace list if any agent's workspace is unplaced. */
  function checkUnplacedWorkspaces() {
    if (hasUnplacedWorkspace()) queueWorkspaceCheck();
  }

  function endWorkspaceCheck(run: number) {
    if (workspaceCheckRun === run) workspaceCheckRun = null;
  }

  /** One pass of the workspace list. `includeBackground` is false after the host gate refused it. */
  async function readWorkspaceList(includeBackground: boolean, alive: () => boolean): Promise<PaseoWorkspace[] | "stale"> {
    const first = await performanceLog.measure("workspaces.list", () => api.workspaces.list({ filter: includeBackground ? { includeBackground: true } : {}, page: { limit: LIST_PAGE_SIZE } }));
    if (!alive()) return "stale";
    const rest = first.pageInfo?.hasMore ? await readWorkspacePages(first.pageInfo.nextCursor, alive, includeBackground) : { kind: "read" as const, entries: [] as PaseoWorkspace[] };
    if (rest.kind === "stale" || !alive()) return "stale";
    if (rest.kind === "failed") throw rest.error;
    return [...first.entries, ...rest.entries];
  }

  /** Read the whole workspace list now: place the workspaces it has, and know gone those of agents seen before it answered. */
  async function checkWorkspaces(run: number) {
    // Settled while it waited (a reconnect's snapshot or a live update placed
    // the workspace, or a complete list knew it gone): nothing is left to read
    // for. A list not yet read whole still needs it, and only a whole read
    // clears the error a failed one left.
    if (workspacesListed && !hasUnplacedWorkspace() && !pageErrors.has("workspaces") && !pageErrors.has("workspaces-check")) {
      endWorkspaceCheck(run);
      return;
    }
    const asked = recordClock;
    const alive = () => run === generation && consumers > 0;
    let all: PaseoWorkspace[];
    try {
      const read = await readWorkspaceList(true, alive);
      if (read === "stale") { endWorkspaceCheck(run); return; }
      backgroundProven = true;
      all = read;
    } catch (caught) {
      if (!alive()) { endWorkspaceCheck(run); return; }
      // A host that has not advertised the feature still has a complete list without it.
      // Asking again with the flag would toast, and would never place an archived workspace.
      if (!isBackgroundWorkspacesGate(caught)) {
        endWorkspaceCheck(run);
        pageError("workspaces-check", caught);
        queueWorkspaceCheck(5_000);
        return;
      }
      // The host had the feature: a list without it would know the background workspaces gone. Ask again later.
      if (backgroundProven) {
        endWorkspaceCheck(run);
        queueWorkspaceCheck(5_000);
        return;
      }
      try {
        const read = await readWorkspaceList(false, alive);
        if (read === "stale") { endWorkspaceCheck(run); return; }
        all = read;
      } catch (again) {
        endWorkspaceCheck(run);
        if (!alive()) return;
        pageError("workspaces-check", again);
        queueWorkspaceCheck(5_000);
        return;
      }
    }
    endWorkspaceCheck(run);
    clearPageError("workspaces-check");
    // This check fills gaps. The subscription must still retry to update existing workspaces.
    clearPageError("workspaces");
    const listed = new Map(all.map((workspace) => [workspace.id, workspace]));
    batchUpdates(() => {
      // A complete list: from now on a workspace the board has not placed is settled the same way.
      workspacesListed = true;
      for (const workspace of listed.values()) {
        if (!workspaces.has(workspace.id) && !knownGoneWorkspaces.has(workspace.id)) updateWorkspace(workspace);
      }
      const gone = new Set<string>();
      for (const [id, entry] of entries) {
        const workspaceId = entry.agent.workspaceId;
        if (!workspaceId || workspaces.has(workspaceId) || listed.has(workspaceId) || knownGoneWorkspaces.has(workspaceId)) continue;
        // Seen only after the list was asked for: its workspace may be newer than the list.
        if ((agentSeenAt.get(id) ?? Number.POSITIVE_INFINITY) > asked) continue;
        gone.add(workspaceId);
      }
      for (const workspaceId of gone) {
        knownGoneWorkspaces.add(workspaceId);
        workspaceStamps.set(workspaceId, ++recordClock);
      }
      for (const [id, entry] of entries) if (entry.agent.workspaceId && gone.has(entry.agent.workspaceId)) refreshWithKin(id);
      notify();
    });
    // Agents seen while it read wait for the next check (every earlier one is settled now).
    for (const id of entries.keys()) {
      if ((agentSeenAt.get(id) ?? 0) > asked && awaitsWorkspace(id)) break;
    }
  }

  /** An agent is background when it was created so or its workspace is. */
  function isBackground(card: TaskCard): boolean {
    if (entries.get(card.id)?.agent.background === true) return true;
    return Boolean(card.location.workspaceId && workspaces.get(card.location.workspaceId)?.background);
  }

  function hiddenFromLanes(card: TaskCard): boolean {
    const labels = entries.get(card.id)?.agent.labels;
    if (labels?.[TITLE_HELPER_LABEL] === TITLE_HELPER_PURPOSE || labels?.[TRANSLATION_HELPER_LABEL] === TRANSLATION_HELPER_PURPOSE) return true;
    if (!isBackground(card)) return false;
    // A dispatch's requester label does not establish a Paseo parent link.
    return parentByChild.has(card.id) || labels?.["paseo-bots.session-role"] !== "dispatched-worker";
  }

  /** Archived itself, or of an archived workspace: the archived lane's, and no card while it is off. */
  function archivedRecord(id: string): boolean {
    const entry = entries.get(id);
    return entry !== undefined && (isArchived(entry.agent) || inArchivedWorkspace(id));
  }

  /** Has a card on the board: a record, not archived unless the archived lane is on. */
  function onBoard(id: string): boolean {
    if (!baseCards.has(id)) return false;
    const entry = entries.get(id);
    // Archived itself: its workspace does not matter.
    if (entry && isArchived(entry.agent)) return archivedLane;
    return !awaitsWorkspace(id) && (archivedLane || !inArchivedWorkspace(id));
  }

  /** A card, its parent's list of children, and its children's parent row. */
  /** Whether any of the cards changed. */
  function refreshWithKin(id: string): boolean {
    let changed = refreshFinalCard(id);
    const parentId = parentByChild.get(id);
    if (parentId && refreshFinalCard(parentId)) changed = true;
    for (const childId of linkedChildrenOf(id)) if (refreshFinalCard(childId)) changed = true;
    return changed;
  }

  function refreshFinalCard(id: string): boolean {
    const base = baseCards.get(id);
    if (!base || !onBoard(id)) {
      return cards.delete(id);
    }
    const archived = archivedRecord(id);
    const entryForArchive = entries.get(id);
    let workspaceArchiveState: "archived" | "unknown" | undefined;
    if (archived && isArchived(entryForArchive!.agent)) {
      const workspaceId = entryForArchive!.agent.workspaceId;
      if (inArchivedWorkspace(id)) workspaceArchiveState = "archived";
      else if (workspaceId && !workspaces.has(workspaceId)) {
        awaitsWorkspace(id);
        workspaceArchiveState = "unknown";
      }
    }
    const archivedKind = archived ? (isArchived(entryForArchive!.agent) ? "agent" : "workspace") : null;
    const workspaceId = entryForArchive?.agent.workspaceId;
    const archivedAt = entryForArchive?.agent.archivedAt
      ?? (archivedKind === "workspace" && workspaceId ? workspaces.get(workspaceId)?.archivingAt ?? workspaceArchiveTimes.get(workspaceId) ?? null : null);
    const liveParentId = parentByChild.get(id);
    const originId = liveParentId ? undefined : originByChild.get(id);
    const parentAgentId = liveParentId ?? originId;
    const parentEntry = parentAgentId ? entries.get(parentAgentId) : undefined;
    const parentTitle = parentAgentId
      ? parentEntry?.agent.title?.trim() || resolvedParents.get(parentAgentId)?.title || null
      : null;
    const parentMissing = parentAgentId ? !onBoard(parentAgentId) : false;
    if (parentAgentId && parentMissing && !parentEntry) queueParentRead(parentAgentId);
    const parentArchivedAs = !parentAgentId
      ? null
      : parentEntry
        ? isArchived(parentEntry.agent) ? "agent" : inArchivedWorkspace(parentAgentId) ? "workspace" : null
        : resolvedParents.get(parentAgentId)?.archived ? "agent" : null;
    const childIds = childrenByParent.get(id);
    // Clearing attention can finish after another failure. Only the occurrences
    // included in the read may leave review, even if its timestamp is later.
    const readAt = failsBySubagent(id, base.timing.lastUserMessageAt) ? undefined : readMarks.get(id)?.at;
    const turn = lastTurns.get(id);
    const lookup = turnTokenLookups.get(id);
    const usage = withRecordedTokens(base, lookup?.updatedAt === base.timing.updatedAt ? lookup.turn : undefined, turn);
    const next: TaskCard = withArchived(withActiveSubtasks(withUnreadMark(withReadMark(withSubagents({
      ...withTurnError(base, turnErrors.get(id)),
      usage: withRecordedCost(usage, turnCosts.get(id)),
      timing: withLastTurn({ ...base.timing, archivedAt }, turn, base.lane === "running" || base.lane === "needs_input"),
      parent: parentAgentId
        ? {
            id: parentAgentId,
            title: parentTitle,
            missing: parentMissing,
            archived: !parentMissing ? false : parentEntry ? isArchived(parentEntry.agent) : (resolvedParents.get(parentAgentId)?.archived ?? null),
            ...(parentArchivedAs ? { archivedAs: parentArchivedAs } : null),
            ...(originId ? { detached: true as const } : null),
          }
        : null,
      children: childIds
        ? [...childIds]
            .map((childId): TaskChild | null => {
              // An archived child stays off a live parent's card, as it was before the lane.
              const child = !onBoard(childId) || (archivedRecord(childId) && !archived) ? undefined : cards.get(childId) ?? baseCards.get(childId);
              return child
                ? {
                    id: child.id,
                    title: child.title,
                    status: child.status,
                    provider: child.provider,
                    modelLabel: child.modelLabel,
                    thinkingLabel: child.thinkingLabel,
                    modeLabel: child.modeLabel,
                    context: child.context,
                    lane: child.lane,
                    timing: child.timing,
                    ...(child.waitingOnSubtasks ? { waitingOnSubtasks: true } : null),
                    ...(activeChild(child.status) && !reachesStop(child) ? { stopless: true as const } : null),
                  }
                : null;
            })
            .filter((child): child is TaskChild => child !== null)
            .sort((left, right) => compareText(left.title, right.title))
        : [],
    }, subagentsByParent.get(id), readMarks, unreadMarks, subagentArchiveMarks), readAt, latestFailure(id)), unreadMarks.get(id), readAt)), archivedKind, workspaceArchiveState);
    const failureAt = latestFailure(id);
    if (Number.isFinite(failureAt)) next.errorOccurredAt = failureAt;
    const previous = cards.get(id);
    if (shallowCardEqual(previous, next)) return false;
    cards.set(id, next);
    // A parent's row and lane follow its children's status: a child that
    // starts or stops waiting on its own subtasks reaches up the chain.
    if (liveParentId && (previous?.status !== next.status || previous?.lane !== next.lane || (previous !== undefined && reachesStop(previous) !== reachesStop(next))) && !refreshingParents.has(liveParentId)) {
      refreshingParents.add(id);
      try {
        refreshFinalCard(liveParentId);
      } finally {
        refreshingParents.delete(id);
      }
    }
    return true;
  }

  function replaceParentLink(id: string, nextParent: string | null) {
    const previousParent = parentByChild.get(id) ?? null;
    if (previousParent === nextParent) return previousParent;
    if (previousParent) {
      const children = childrenByParent.get(previousParent);
      children?.delete(id);
      if (children?.size === 0) childrenByParent.delete(previousParent);
      parentByChild.delete(id);
    }
    if (nextParent) {
      let children = childrenByParent.get(nextParent);
      if (!children) childrenByParent.set(nextParent, children = new Set());
      children.add(id);
      parentByChild.set(id, nextParent);
    }
    return previousParent;
  }

  function replaceOriginLink(id: string, nextOrigin: string | null) {
    const previousOrigin = originByChild.get(id) ?? null;
    if (previousOrigin === nextOrigin) return;
    if (previousOrigin) {
      const children = originChildrenByParent.get(previousOrigin);
      children?.delete(id);
      if (children?.size === 0) originChildrenByParent.delete(previousOrigin);
      originByChild.delete(id);
    }
    if (nextOrigin) {
      let children = originChildrenByParent.get(nextOrigin);
      if (!children) originChildrenByParent.set(nextOrigin, children = new Set());
      children.add(id);
      originByChild.set(id, nextOrigin);
    }
  }

  function isStaleAgent(agent: PaseoAgent): boolean {
    const current = entries.get(agent.id)?.agent;
    return current !== undefined && Date.parse(agent.updatedAt) < Date.parse(current.updatedAt);
  }

  function updateRecord(agent: PaseoAgent, placement: AgentPlacement, confirmed = false) {
    // Independently bootstrapped lists and pages can arrive after a newer live update.
    if (!confirmed && isStaleAgent(agent)) return;
    pendingHistoryRemovals.delete(agent.id);
    // A daemon snapshot is positive evidence: retain a history candidate before
    // a later first-page replacement can discard its only list membership.
    if (historyConsumers > 0 && historyCandidate(agent, historyWindowSet(), archivedAsked)) {
      const members = sourceMembers.get(historyScanKey) ?? new Set<string>();
      members.add(agent.id);
      sourceMembers.set(historyScanKey, members);
    } else {
      sourceMembers.get(historyScanKey)?.delete(agent.id);
    }
    // Whatever list brought it, its own state says whether the waiting list holds it, as for the status list.
    reconcileMember(WAITING_KEY, agent);
    if (pendingHistoryScan !== null && isDone(agent) && (!isArchived(agent) || archivedAsked)) {
      const pending = sourceMembers.get(historyPendingKey) ?? new Set<string>();
      pending.add(agent.id);
      sourceMembers.set(historyPendingKey, pending);
    }
    const updatedAt = epoch(agent.updatedAt);
    latestUpdates.set(agent.id, confirmed ? updatedAt : Math.max(updatedAt, latestUpdates.get(agent.id) ?? updatedAt));
    if (isArchived(agent) && !keepsArchived(agent)) {
      dropHeldSnapshot(agent.id);
      for (const members of sourceMembers.values()) members.delete(agent.id);
      removeRecord(agent.id);
      return;
    }
    // The daemon sends one snapshot on every list it matches (a running agent
    // that needs attention is on two), each in its own message. A resent one
    // still goes through below, but tells the board only if a card changed:
    // the board reads cards, and a base card reaches it only through the
    // cards refreshed here (this agent's, its parent's row, its children's).
    const previous = entries.get(agent.id);
    const resent = previous !== undefined
      && deepEqual(previous.agent, agent)
      && deepEqual(previous.placement, placement);
    // Only a change ticks the clock: the same snapshot again, from another list, changes nothing a read could set back.
    if (!resent) {
      recordStamps.set(agent.id, ++recordClock);
      if (!agentSeenAt.has(agent.id) || previous?.agent.workspaceId !== agent.workspaceId) agentSeenAt.set(agent.id, recordClock);
      // A newer state stands in for what the failed reads were to find out.
      clearPageError(`read:${agent.id}`);
      clearPageError(`gone:${agent.id}`);
    }
    const oldParent = parentByChild.get(agent.id) ?? null;
    const previousCard = cards.get(agent.id);
    const wasActive = previousCard && activeChild(previousCard.status);
    // A turn seen ending: the update that ends it carries its end. The agent
    // can leave the running subscription before it joins another, so its
    // start outlives its entry.
    if (agent.status === "running") {
      const startedAt = agent.activeTurn?.startedAt ? Date.parse(agent.activeTurn.startedAt) : Number.NaN;
      workingSince.set(agent.id, Number.isFinite(startedAt) ? startedAt : null);
    } else if (workingSince.has(agent.id)) {
      const startedAt = workingSince.get(agent.id)!;
      workingSince.delete(agent.id);
      const endedAt = Date.parse(agent.updatedAt);
      if (Number.isFinite(endedAt)) lastTurns.set(agent.id, { startedAt, endedAt });
      askAfterTurnEnd(agent.id);
    }
    if (agent.lastUserMessageAt) settledWithoutPrompt.delete(agent.id);
    else if (agent.status === "idle" || agent.status === "closed") settledWithoutPrompt.add(agent.id);
    const entry = { agent, placement, previouslySettled: settledWithoutPrompt.has(agent.id) };
    entries.set(agent.id, entry);
    const newParent = parentIdOf(agent);
    replaceParentLink(agent.id, newParent);
    replaceOriginLink(agent.id, newParent ? null : serverOrigins.get(agent.id) ?? null);
    const workspace = agent.workspaceId ? workspaces.get(agent.workspaceId) : undefined;
    const project = projectFor({ agent, placement }, workspace, projects);
    const projectId = workspace?.projectId ?? project?.projectId ?? null;
    const catalog = modelCatalogs.get(agent.provider);
    const icon = projectId ? projectIcons.get(projectId) : undefined;
    const base = buildBaseCard(entry, workspace, project, colorNames, catalog, icon);
    const oldBase = baseCards.get(agent.id);
    if (!shallowCardEqual(oldBase, base)) baseCards.set(agent.id, base);
    else if (!oldBase) baseCards.set(agent.id, base);
    requestModelCatalogFor(agent);
    requestLastTurnFor(agent);
    const affected = new Set<string>([agent.id]);
    if (oldParent) affected.add(oldParent);
    if (newParent) affected.add(newParent);
    for (const childId of linkedChildrenOf(agent.id)) affected.add(childId);
    let cardsChanged = false;
    for (const affectedId of affected) if (refreshFinalCard(affectedId)) cardsChanged = true;
    if (wasActive && oldParent) dropIfUnreferenced(oldParent);
    // A prompt after the failure can release a parent held for that failure.
    const subagentMembers = sourceMembers.get(SUBAGENT_KEY);
    if (subagentsByParent.has(agent.id) && subagentMembers) {
      if (holdsSubagentParent(agent)) subagentMembers.add(agent.id);
      else if (subagentMembers.delete(agent.id)) {
        // A landing list may still be publishing its members.
        const run = generation;
        queueMicrotask(() => { if (run === generation) dropIfUnreferenced(agent.id); });
      }
    }
    if (!resent || cardsChanged) notify();
  }

  function removeRecord(id: string) {
    // A read that started before this removal answers with an older state.
    recordStamps.set(id, ++recordClock);
    // Its gone check and reads by id have nothing left to report.
    clearPageError(`gone:${id}`);
    clearPageError(`read:${id}`);
    const existed = entries.has(id);
    if (!existed) return;
    settledAside.delete(id);
    endChasesIfIdle(id);
    entries.delete(id);
    turnTokenLookups.delete(id);
    const oldParent = replaceParentLink(id, null);
    replaceOriginLink(id, null);
    const affected = new Set<string>([id]);
    if (oldParent) affected.add(oldParent);
    for (const childId of linkedChildrenOf(id)) affected.add(childId);
    baseCards.delete(id);
    cards.delete(id);
    for (const affectedId of affected) refreshFinalCard(affectedId);
    if (oldParent) dropIfUnreferenced(oldParent);
    notify();
  }

  /** An archived agent the archived lane holds: settled, as the done list it came in reads them. */
  function keepsArchived(agent: PaseoAgent): boolean {
    return archivedAsked && doneConsumers > 0 && isDone(agent);
  }

  /** Whether an active list (status, attention, waiting) holds this record; undefined for any other list. */
  function belongsToActiveList(key: string, agent: PaseoAgent): boolean | undefined {
    if (key === STATUS_KEY) return !isArchived(agent) && ["running", "initializing", "error"].includes(agent.status);
    if (key === ATTENTION_KEY) return !isArchived(agent) && Boolean(agent.requiresAttention);
    // Only a running or waiting child can move a failed task to Waiting, not the waiting list.
    if (key === WAITING_KEY) return !isArchived(agent) && !agent.lastError && isDone(agent) && waitingCount(agent) > 0;
    return undefined;
  }

  /**
   * A waiting-list update of a settled agent that does not wait is the
   * board's to apply when it holds the agent (a record, a list, a read by id
   * out): an open done list carries the same update, but may not have landed
   * yet, or may fail or close before it does.
   */
  function waitingSpeaksOf(id: string): boolean {
    return readOut(id) || entries.has(id) || memberSetsContaining(id).length > 0;
  }

  /** The board counts the agent as active (its record waits, or the status or attention list holds it), or reads it by id. */
  function heldActive(id: string): boolean {
    if (readOut(id) || sourceMembers.get(STATUS_KEY)?.has(id) || sourceMembers.get(ATTENTION_KEY)?.has(id)) return true;
    const shown = entries.get(id)?.agent;
    return shown !== undefined && Boolean(belongsToActiveList(WAITING_KEY, shown));
  }

  // By-id reads can restore local membership without restoring the daemon's.
  // Only a live upsert for this exact entry proves its subscription holds it.
  const liveSources = new WeakMap<AgentEntry, string>();
  function heldByLiveList(id: string): boolean {
    const entry = entries.get(id);
    const key = entry && liveSources.get(entry);
    return key !== undefined && subscriptions.has(key) && Boolean(sourceMembers.get(key)?.has(id));
  }

  function hasDonePageMember(id: string): boolean {
    for (const [key, members] of sourceMembers) {
      if (key.startsWith("done-page-") && members.has(id)) return true;
    }
    return false;
  }

  function reconcileMember(key: string, agent: PaseoAgent) {
    const members = sourceMembers.get(key);
    if (!members) return;
    if (belongsToActiveList(key, agent)) members.add(agent.id);
    else members.delete(agent.id);
  }

  function reconcileStatusAndAttention(agent: PaseoAgent) {
    reconcileMember(STATUS_KEY, agent);
    reconcileMember(ATTENTION_KEY, agent);
  }

  /**
   * The shown record unread, and this snapshot the same but read: an
   * archive's first step, or a read elsewhere. Anything else that changed
   * (a permission request, an error, a turn) is applied at once.
   */
  function clearsOnlyAttention(agent: PaseoAgent): boolean {
    const shown = entries.get(agent.id)?.agent;
    if (!shown?.requiresAttention || agent.requiresAttention || agent.attentionReason || agent.archivedAt || shown.archivedAt) return false;
    if ((agent.pendingPermissions ?? []).length > 0 || (shown.pendingPermissions ?? []).length > 0) return false;
    if (agent.activeTurn || (agent.lastError ?? null) !== (shown.lastError ?? null)) return false;
    // Work it waits on that started or ended can move its lane: not only a read.
    if (waitingCount(agent) !== waitingCount(shown)) return false;
    return epoch(agent.updatedAt) === epoch(shown.updatedAt) && agent.status === shown.status;
  }

  /**
   * A snapshot held back for the one that usually follows within moments:
   * one that only says the agent has not started its first turn yet (a new
   * agent's `initializing`, or the idle after it, with nothing that asks for
   * the user), or one that only clears its attention, ahead of an archive.
   * How long it waits, or null when it does not.
   */
  function startingHold(agent: PaseoAgent): number | null {
    if (clearsOnlyAttention(agent)) return ATTENTION_CLEAR_HOLD_MS;
    if (settledWithoutPrompt.has(agent.id) || agent.lastUserMessageAt || agent.activeTurn || agent.requiresAttention || agent.lastError) return null;
    if ((agent.pendingPermissions ?? []).length > 0) return null;
    const shown = entries.get(agent.id)?.agent.status;
    const held = startIdles.get(agent.id)?.status;
    if (agent.status === "initializing") return shown === undefined ? START_INIT_HOLD_MS : null;
    if (agent.status === "idle" && (shown ?? held) === "initializing") return START_IDLE_HOLD_MS;
    return null;
  }

  function applyAgentUpdate(sourceKey: string, update: AgentUpdateEnvelope, released = false) {
    if (update.type !== "agent_update" || !update.payload) return;
    const touchedId = update.payload.agent?.id ?? update.payload.agentId;
    if (touchedId) for (const touched of agentListUpdates.get(sourceKey) ?? []) touched.add(touchedId);
    // A subagent's start or end usually moves its parent too.
    scheduleSubagents(SUBAGENT_SETTLE_MS);
    const payload = update.payload;
    if (payload.kind === "upsert" && payload.agent) {
      const agent = payload.agent;
      const seen = epoch(agent.updatedAt);
      const latest = latestUpdates.get(agent.id) ?? Number.NEGATIVE_INFINITY;
      if (seen < latest) {
        // The same older copy from another list (the waiting and done lists
        // both carry a settled one) is checked by the read already out.
        if (confirmChecks.has(agent.id) && staleChecked.get(agent.id) === seen) return;
        staleChecked.set(agent.id, seen);
        // It sets right what the older copy's removes took (a status list that
        // let a running task go, and no done list to read it back): its
        // failure is said and retried even with no record left.
        requireConfirm(agent.id);
        return;
      }
      // The waiting list carries every settled agent: past the check above (an
      // older copy of an agent the board applied), it speaks of one that
      // waits, or that it held as waiting (its wait ended). Of the rest it
      // speaks only of what the board holds: with no done list serving it is
      // the one list that hears a task settle, and the daemon sends no
      // remove from a list it never told of the task (a status list that
      // removed it for an older copy, which a read by id then set right, says
      // nothing when the turn really ends). One with a read by id out is
      // applied too, so that read (asked before this) does not set an older
      // state back. One set aside still counts as seen, so an older copy that
      // waits is caught above.
      if (sourceKey === WAITING_KEY && !belongsToActiveList(WAITING_KEY, agent) && !waitingSpeaksOf(agent.id)) {
        settledAside.set(agent.id, seen);
        if (seen > latest) latestUpdates.set(agent.id, seen);
        return;
      }
      // News of the agent, newer than any it had: what a read by id asked
      // for an older copy had to set right, this sets, and a failed one's
      // error no longer says anything of what is shown.
      resetChases(agent.id);
      settledAside.delete(agent.id);
      cancelReadRetry(`read:${agent.id}`);
      clearParentRetry(`parent:${agent.id}`);
      clearParentRetry(`provider-parent:${agent.id}`);
      // A remove also scheduled a deletion check. A new turn or wait settles it.
      if (agent.status === "running" || belongsToActiveList(WAITING_KEY, agent)) {
        clearGoneCheck(agent.id);
        clearPageError(`gone:${agent.id}`);
      }
      requiredConfirms.delete(agent.id);
      clearPageError(`read:${agent.id}`);
      // A read elsewhere waits for the archive that may follow it only where a
      // settled task shows: with the done list closed, it is applied at once.
      const clearUnseen = sourceKey === WAITING_KEY && doneConsumers === 0 && clearsOnlyAttention(agent);
      const hold = released || clearUnseen ? null : startingHold(agent);
      const held = startIdles.get(agent.id);
      if (held && (!released || epoch(agent.updatedAt) > held.updatedAt)) {
        // A newer update (its first turn, or the idle after its start) replaces the held one.
        clearTimeout(held.timer);
        startIdles.delete(agent.id);
      }
      if (hold !== null) {
        const run = generation;
        // Not applied yet, but news: a read by id asked before it answers with an older state.
        recordStamps.set(agent.id, ++recordClock);
        startIdles.set(agent.id, {
          kind: clearsOnlyAttention(agent) ? "clear" : "start",
          sourceKey,
          update,
          status: agent.status,
          updatedAt: epoch(agent.updatedAt),
          timer: setTimeout(() => {
            const held = startIdles.get(agent.id);
            if (run !== generation || held?.update !== update) return;
            startIdles.delete(agent.id);
            // Its list let it go since: what it held may be stale (archived,
            // deleted), so read the agent rather than apply it.
            if (held.removedFromSource) {
              confirmAgent(agent.id);
              return;
            }
            batchUpdates(() => applyAgentUpdate(sourceKey, update, true));
          }, hold),
        });
        return;
      }
      if (agent.status !== "closed" && !isArchived(agent)) {
        clearGoneCheck(agent.id);
        clearPageError(`gone:${agent.id}`);
      }
      if (sourceKey === DONE_SUBSCRIPTION) {
        if (isDone(agent) && (!isArchived(agent) || keepsArchived(agent))) {
          sourceMembers.get(DONE_SUBSCRIPTION)?.add(agent.id);
          reconcileStatusAndAttention(agent);
        } else {
          sourceMembers.get(DONE_SUBSCRIPTION)?.delete(agent.id);
        }
      } else {
        reconcileStatusAndAttention(agent);
        if (!isDone(agent)) {
          for (const key of sourceMembers.keys()) if (key.startsWith("done-page-") || key === DONE_SUBSCRIPTION) sourceMembers.get(key)?.delete(agent.id);
        }
      }
      updateRecord(agent, payload.project ?? null);
      const entry = entries.get(agent.id);
      if (entry?.agent === agent) liveSources.set(entry, sourceKey);
      // Held by no other list, it goes; a done list that serves (landed or
      // still to answer) carries the same update and takes the task (it goes
      // there, not off the board and back). One that fails or is lost lets
      // such records go (`dropDoneOrphans`).
      if (sourceKey === WAITING_KEY && !servingList(DONE_SUBSCRIPTION)) dropIfUnreferenced(agent.id);
      if (agent.status === "closed" && (sourceKey !== WAITING_KEY || entries.has(agent.id))) checkGone(agent.id);
      return;
    }
    if (payload.kind === "remove" && payload.agentId) {
      chaseUnheldRead(payload.agentId);
      // Only one it held as waiting is news; but with the done list lost (its
      // loaded pages kept), it is the one list left to hear that a settled
      // task the board shows went (archived, deleted): read it by id.
      if (sourceKey === WAITING_KEY && !sourceMembers.get(WAITING_KEY)?.has(payload.agentId)) {
        const shown = entries.get(payload.agentId)?.agent;
        if (shown && doneConsumers > 0 && !servingList(DONE_SUBSCRIPTION) && shown.status !== "running" && shown.status !== "initializing"
          && !sourceMembers.get(STATUS_KEY)?.has(payload.agentId) && !sourceMembers.get(ATTENTION_KEY)?.has(payload.agentId)) {
          confirmAgent(payload.agentId);
          return;
        }
        checkRemovedCard(payload.agentId, sourceKey, false);
        return;
      }
      // The daemon sends a remove to every list that told of the agent and no
      // longer matches it; only the done list's means it left done (archived,
      // running, deleted).
      if (sourceKey === DONE_SUBSCRIPTION) {
        removeStamps.set(payload.agentId, ++recordClock);
        pendingHistoryRemovals.add(payload.agentId);
      }
      // A held read can be the first step of an archive the board hears of only
      // as removes (its archived lane off): applied after them, it brought the
      // archived task back as done. Let it go and read the agent instead.
      // A held snapshot sits out its wait: the archive it may precede comes
      // within moments, and a read now would only see the same ambiguous
      // state. A remove from a list that held the agent (for a start-up hold,
      // its own list; the SDK also replays removes from lists that never had
      // it) only marks it, and once the wait is over the agent is read by id
      // instead of applying what was held.
      const held = startIdles.get(payload.agentId);
      // A clear hold's own list has not registered the agent yet (what it sent is held), so its remove counts too.
      if (held && (held.sourceKey === sourceKey || (held.kind === "clear" && sourceMembers.get(sourceKey)?.has(payload.agentId)))) {
        held.removedFromSource = true;
      }
      const wasHistory = sourceKey === DONE_SUBSCRIPTION && sourceMembers.get(historyScanKey)?.delete(payload.agentId);
      const wasPending = sourceKey === DONE_SUBSCRIPTION && sourceMembers.get(historyPendingKey)?.delete(payload.agentId);
      const wasMember = sourceMembers.get(sourceKey)?.delete(payload.agentId) || wasHistory || wasPending;
      // A list that held the agent let it go (archived, read, running): a read
      // by id asked before this would set its memberships back.
      if (wasMember) recordStamps.set(payload.agentId, ++recordClock);
      // A read by id already out (an older snapshot's check) would now be set
      // aside for this remove, which says nothing of the agent's state: read it once more.
      if (wasMember && confirmChecks.has(payload.agentId)) confirmAgain.add(payload.agentId);
      // Held for provider subagents, it stays; read it again after the list lets it go.
      if (sourceMembers.get(SUBAGENT_KEY)?.has(payload.agentId)) fetchSubagentParent(payload.agentId, generation);
      if (wasMember && memberSetsContaining(payload.agentId).length === 0 && doneConsumers > 0) {
        confirmRemovedAgent(payload.agentId);
      } else if (wasMember) {
        const id = payload.agentId;
        const settled = settledAside.get(id);
        const shown = entries.get(id)?.agent;
        dropIfUnreferenced(id);
        // A buffered remove survived the daemon's bootstrap timestamp check.
        // Ask after the drop so the drop itself cannot invalidate the read.
        if (settled !== undefined && shown && epoch(shown.updatedAt) > settled && !entries.has(id)) {
          requireConfirm(id);
        }
      }
      checkRemovedCard(payload.agentId, sourceKey, Boolean(wasMember));
    }
  }

  function checkRemovedCard(id: string, sourceKey: string, wasMember: boolean) {
    if (!entries.has(id) || heldByLiveList(id)) return;
    // A paged-in card still gets its own done-list remove. Without that
    // subscription, another list's remove may be the only archive signal.
    if (!wasMember && sourceKey !== DONE_SUBSCRIPTION && subscriptions.has(DONE_SUBSCRIPTION)
      && !staleChecked.has(id) && hasDonePageMember(id)) return;
    checkGone(id);
  }

  // An agent can leave one subscription before another sends its new state.
  // Confirm it before discarding the card.
  function confirmRemovedAgent(id: string) {
    const run = generation;
    const asked = recordClock;
    void performanceLog.measure("agents.refresh.removed", () => api.agents.ref(id).refresh()).then((result) => {
      if (run !== generation || memberSetsContaining(id).length > 0) return;
      // A newer state landed while the read was out; a later remove reads again.
      if (changedSince(id, asked)) return;
      // Still starting: the held idle decides, after its wait.
      if (result && startIdles.has(id) && startingHold(result.agent) !== null) return;
      // Newer than what any read asked before it took: it sets the agent right.
      cancelReadRetry(`read:${id}`);
      requiredConfirms.delete(id);
      if (!result || (isArchived(result.agent) && !keepsArchived(result.agent))) {
        dropHeldSnapshot(id);
        dropIfUnreferenced(id);
        return;
      }
      batchUpdates(() => {
        reconcileStatusAndAttention(result.agent);
        if (isDone(result.agent)) sourceMembers.get(DONE_SUBSCRIPTION)?.add(id);
        updateRecord(result.agent, result.project ?? null);
        dropIfUnreferenced(id);
      });
    }).catch((caught: unknown) => {
      if (run !== generation || memberSetsContaining(id).length > 0 || changedSince(id, asked) || !entries.has(id)) return;
      // Unconfirmed, the card stays as it was: say so, and read it again
      // (with the board's other reads by id, which retry and settle it).
      pageError(`read:${id}`, caught);
      retryConfirm(id, asked, 0);
    });
  }

  function clearGoneCheck(id: string) {
    const check = goneChecks.get(id);
    if (check?.timer !== undefined) clearTimeout(check.timer);
    goneChecks.delete(id);
  }

  /**
   * A delete reaches only the client that made it: every other client sees
   * the agent close and hears nothing more (Paseo 0.12, `deleteAgent` in the
   * daemon's session), so its card would stay until a reload. A closed agent
   * that stays on the board is looked up once its delete has had time to
   * land, and again a little later in case the delete was slow; one that is
   * gone leaves every lane. A daemon restart closes agents too, and those
   * are found and kept. An archive reaches the lists only as a remove, so a
   * card a done page read still holds is let go when the look finds it
   * archived.
   */
  function checkGone(id: string, attempt = 0, failures = 0) {
    const pending = goneChecks.get(id);
    if (pending) {
      // A timer will read the new state. An in-flight read already took its
      // snapshot, so coalesce later notifications into one more lookup.
      if (pending.timer === undefined) pending.again = true;
      return;
    }
    const check: GoneCheck = {};
    goneChecks.set(id, check);
    check.timer = setTimeout(() => {
      if (goneChecks.get(id) !== check) return;
      const current = entries.get(id)?.agent;
      if (!current || (current.status !== "closed" && !isArchived(current) && heldByLiveList(id))) {
        goneChecks.delete(id);
        // Already taken off or held live in a non-closed state: nothing is left to check.
        clearPageError(`gone:${id}`);
        return;
      }
      check.timer = undefined;
      const asked = recordClock;
      void performanceLog.measure("agents.refresh.gone", () => api.agents.ref(id).refresh()).then((result) => {
        if (goneChecks.get(id) !== check) return;
        goneChecks.delete(id);
        clearPageError(`gone:${id}`);
        // Restored, prompted or archived again meanwhile: the newer state
        // stands; still closed, it is checked again from that state.
        if (changedSince(id, asked)) {
          if (check.again || entries.get(id)?.agent.status === "closed") checkGone(id, attempt);
          return;
        }
        if (result && !isArchived(result.agent)) {
          if (result.agent.status === "closed" && attempt + 1 < GONE_CHECK_DELAYS_MS.length) checkGone(id, attempt + 1);
          else if (check.again) checkGone(id, attempt);
          return;
        }
        // Archived while the archived lane is on: the card moves there, held by the list that read it.
        if (result && keepsArchived(result.agent) && memberSetsContaining(id).length > 0) {
          updateRecord(result.agent, result.project ?? null);
          return;
        }
        dropHeldSnapshot(id);
        removeStamps.set(id, ++recordClock);
        for (const members of sourceMembers.values()) members.delete(id);
        removeRecord(id);
      }).catch((caught: unknown) => {
        if (goneChecks.get(id) !== check) return;
        goneChecks.delete(id);
        // Taken off meanwhile: nothing is left to report.
        if (!entries.has(id)) return;
        // Its record changed since (running again, archived): this read no
        // longer decides anything; still closed, check again from that state.
        if (changedSince(id, asked)) {
          if (check.again || entries.get(id)?.agent.status === "closed") checkGone(id, attempt);
          return;
        }
        // The card stays as it was (an archive may be waiting on this read):
        // say so, and check again a little later.
        pageError(`gone:${id}`, caught);
        const delay = CONFIRM_RETRY_DELAYS_MS[failures];
        if (delay !== undefined) {
          goneChecks.set(id, check);
          check.timer = setTimeout(() => {
            if (goneChecks.get(id) !== check) return;
            goneChecks.delete(id);
            checkGone(id, attempt, failures + 1);
          }, delay);
        } else if (check.again) {
          // Check the new notification without resetting the retry budget.
          checkGone(id, attempt, failures);
        }
      });
    }, GONE_CHECK_DELAYS_MS[attempt]);
  }

  /**
   * A live update older than one already applied is a snapshot the daemon
   * took earlier and sent late: Paseo 0.13 forwards the idle agent
   * `createAgent` returned after its first prompt has set it running. The
   * removes sent with it have already let go of the newer record, and an
   * agent whose provider reports nothing until its turn ends would sit in
   * the done lane meanwhile. The agent is read again by id, and its record
   * and lists follow what it is now.
   */
  function applyConfirmedAgent(id: string, agent: PaseoAgent | null, placement: AgentPlacement) {
    settledAside.delete(id);
    cancelReadRetry(`read:${id}`);
    requiredConfirms.delete(id);
    if (!agent || (isArchived(agent) && !keepsArchived(agent))) {
      dropHeldSnapshot(id);
      if (!agent) {
        removeStamps.set(id, ++recordClock);
        if (!entries.has(id)) recordStamps.set(id, recordClock);
      }
      if (entries.has(id)) {
        batchUpdates(() => {
          for (const members of sourceMembers.values()) members.delete(id);
          removeRecord(id);
        });
      }
      return;
    }
    if (isArchived(agent)) dropHeldSnapshot(id);
    else if (waitsForHeldClear(agent)) return;
    batchUpdates(() => {
      reconcileStatusAndAttention(agent);
      for (const [key, members] of sourceMembers) {
        if (key === DONE_SUBSCRIPTION && isDone(agent)) members.add(agent.id);
        else if (key.startsWith("done-page-") || key === DONE_SUBSCRIPTION) members.delete(agent.id);
      }
      updateRecord(agent, placement, true);
      dropIfUnreferenced(agent.id);
    });
  }

  // With no record or list holding this agent, a remove may be the only
  // news of an archive or deletion since the outstanding read was taken.
  function chaseUnheldRead(id: string) {
    if (!readOut(id) || entries.has(id) || memberSetsContaining(id).length > 0) return;
    const parent = latestParentReads.get(id);
    const asked = Math.max(
      confirmChecks.get(id) ?? 0,
      parent?.pending ? parent.asked : 0,
      subagentParentReads.get(id)?.asked ?? 0,
    );
    // Several paged lists can remove the same agent on each streaming update.
    // Only the first invalidation of a read spends its budget.
    const firstRemove = !changedSince(id, asked);
    if (firstRemove) {
      const chase = chases.get(id) ?? { count: 0, owed: false };
      chases.set(id, chase);
      if (chase.count >= READ_CHASES) {
        // Let this read land, then check for a final archive or deletion.
        chase.owed = true;
        return;
      }
      chase.count++;
    }
    recordStamps.set(id, ++recordClock);
    if (firstRemove && confirmChecks.has(id)) confirmAgain.add(id);
  }

  /** Start fresh. A landing reader takes on any follow-up owed by the old chain. */
  function resetChases(id: string): boolean {
    const chase = chases.get(id);
    chases.delete(id);
    return chase?.owed ?? false;
  }

  /** A read abandoned without a successor must not spend the next chain's budget. */
  function endChasesIfIdle(id: string) {
    if (!chases.has(id) || readOut(id) || confirmAgain.has(id) || readRetries.has(`read:${id}`)) return;
    if (readRetries.has(`parent:${id}`) || readRetries.has(`provider-parent:${id}`)) return;
    resetChases(id);
  }

  function cancelReadRetry(key: string) {
    const timer = readRetries.get(key);
    if (timer !== undefined) clearTimeout(timer);
    readRetries.delete(key);
  }

  function retryConfirm(id: string, asked: number, attempt: number) {
    const key = `read:${id}`;
    cancelReadRetry(key);
    const delay = CONFIRM_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      if (!confirmAgain.has(id)) requiredConfirms.delete(id);
      return;
    }
    // Even a resend settles the failure without ticking the record clock.
    const timer = setTimeout(() => {
      if (readRetries.get(key) !== timer) return;
      readRetries.delete(key);
      if (!requiredConfirms.has(id) && (changedSince(id, asked) || !entries.has(id))) return endChasesIfIdle(id);
      confirmAgent(id, attempt + 1);
    }, delay);
    readRetries.set(key, timer);
  }

  function requireConfirm(id: string) {
    requiredConfirms.add(id);
    confirmAgent(id);
  }

  function confirmAgent(id: string, attempt = 0) {
    // One read at a time; one asked for meanwhile runs once that answers, so
    // it sees the state of after it was asked, not the earlier read's.
    if (confirmChecks.has(id)) {
      confirmAgain.add(id);
      return;
    }
    const run = generation;
    const asked = recordClock;
    confirmChecks.set(id, asked);
    const again = () => {
      if (run !== generation) return;
      if (confirmAgain.delete(id)) confirmAgent(id);
      else endChasesIfIdle(id);
    };
    void performanceLog.measure("agents.refresh.confirm", () => api.agents.ref(id).refresh()).then((result) => {
      if (run !== generation) return;
      confirmChecks.delete(id);
      clearPageError(`read:${id}`);
      // A newer state landed while the read was out: it is the one to keep.
      // A read asked again meanwhile (a remove set this one aside) takes on
      // what this one had to set right.
      if (changedSince(id, asked)) {
        if (!confirmAgain.has(id)) requiredConfirms.delete(id);
        return;
      }
      const owed = resetChases(id);
      applyConfirmedAgent(id, result?.agent ?? null, result?.project ?? null);
      if (owed) requireConfirm(id);
    }).catch((caught: unknown) => {
      if (run !== generation) return;
      confirmChecks.delete(id);
      // Its record changed since (archived and taken off, a newer update), or
      // the board holds no card for it (and no list's landing waits on it):
      // this read no longer decides anything shown, so its failure says nothing.
      if (changedSince(id, asked) || (!entries.has(id) && !requiredConfirms.has(id))) {
        if (!confirmAgain.has(id)) requiredConfirms.delete(id);
        return;
      }
      // The card may be left as it was (a hold's wait ended on this read):
      // say so, and read it again a little later.
      pageError(`read:${id}`, caught);
      retryConfirm(id, asked, attempt);
    }).finally(again);
  }

  async function confirmHistoryAgent(id: string, alive: () => boolean): Promise<Landing> {
    const asked = recordClock;
    try {
      const result = await performanceLog.measure("agents.refresh.history", () => api.agents.ref(id).refresh());
      if (!alive()) return "stale";
      clearPageError(`read:${id}`);
      if (!changedSince(id, asked)) applyConfirmedAgent(id, result?.agent ?? null, result?.project ?? null);
      return "landed";
    } catch (caught) {
      if (!alive()) return "stale";
      if (changedSince(id, asked) || !entries.has(id)) return "landed";
      pageError(`read:${id}`, caught);
      const delay = CONFIRM_RETRY_DELAYS_MS[0];
      if (delay !== undefined) setTimeout(() => { if (alive()) confirmAgent(id, 1); }, delay);
      return "failed";
    }
  }

  function matchingEntries(result: PaseoAgentListResult | { entries: PaseoAgentListResult["entries"] }) {
    return result.entries.filter(({ agent }) => !isArchived(agent) || keepsArchived(agent));
  }

  /**
   * `keepPages`: a refresh's first page, whose later pages are read again (`rereadDonePages`) instead of dropped.
   * `liveIds`: agents a live update moved while the list's later pages loaded; the
   * list's copies of them are older, so they keep the membership they have.
   */
  /**
   * Land an agent a list (or one of its pages) carries. An attention clear
   * it brings first (a reconnect's snapshot, or a page, read between an
   * archive's two steps) waits as a live one does: the archive, or the
   * remove it comes as, follows within moments. A done page's agent is held
   * as the done list's, the list whose remove the archive sends.
   */
  function landListed(sourceKey: string, entry: PaseoAgentListResult["entries"][number]) {
    if (clearsOnlyAttention(entry.agent)) {
      applyAgentUpdate(sourceKey, { type: "agent_update", payload: { kind: "upsert", agent: entry.agent, project: entry.project ?? undefined } });
      return;
    }
    updateRecord(entry.agent, entry.project ?? null);
  }

  function replaceAgentSnapshot(sourceKey: string, snapshot: PaseoAgentListResult, keepPages = false, liveIds?: ReadonlySet<string>) {
    batchUpdates(() => {
      const nextMembers = new Set<string>();
      const current = sourceMembers.get(sourceKey);
      // Its record is newer than the list's copy: whether the list holds it
      // follows that record (the status list may have landed it first), not
      // the members this list had before.
      for (const id of liveIds ?? []) {
        const shown = entries.get(id)?.agent;
        if (shown ? belongsToActiveList(sourceKey, shown) ?? current?.has(id) : current?.has(id)) nextMembers.add(id);
      }
      const listed = new Set<string>();
      for (const entry of matchingEntries(snapshot)) {
        // The waiting list's snapshot runs on past its waiting agents (to the first that does not wait).
        const waits = sourceKey !== WAITING_KEY || belongsToActiveList(WAITING_KEY, entry.agent);
        if (waits) listed.add(entry.agent.id);
        if (liveIds?.has(entry.agent.id)) {
          // What came live while the pages loaded was older than this copy
          // (a snapshot sent late), or a remove: neither says what the agent
          // is now, and the waiting list sets an older settled copy aside.
          // The agent is read by id; the read decides whether a list holds it.
          if (epoch(entry.agent.updatedAt) > (latestUpdates.get(entry.agent.id) ?? Number.NEGATIVE_INFINITY) && !confirmChecks.has(entry.agent.id)) {
            requireConfirm(entry.agent.id);
          }
          continue;
        }
        if (!waits) {
          // A copy that does not wait is seen, so an older copy later is
          // checked; and it is applied where the board's record of the agent
          // still counts as active (waiting, or held by the status or
          // attention list: its wait or turn ended while the list was away,
          // and no list that holds it may say so) or a read by id of it is
          // out. A settled record of the done lane is the done list's: its
          // pages swap in at once.
          const seen = epoch(entry.agent.updatedAt);
          if (seen > (latestUpdates.get(entry.agent.id) ?? Number.NEGATIVE_INFINITY)) latestUpdates.set(entry.agent.id, seen);
          if (heldActive(entry.agent.id)) landListed(sourceKey, entry);
          continue;
        }
        // A held attention clear decides when the read lands.
        if (waitsForHeldClear(entry.agent)) {
          nextMembers.add(entry.agent.id);
          continue;
        }
        nextMembers.add(entry.agent.id);
        landListed(sourceKey, entry);
      }
      // A held snapshot whose list no longer carries the agent (an archive
      // whose removes were lost, then a reconnect): once its wait is over it
      // reads the agent rather than apply what it held.
      for (const [id, held] of startIdles) {
        if (listed.has(id)) continue;
        if (held.sourceKey === sourceKey || current?.has(id)) held.removedFromSource = true;
      }
      sourceMembers.set(sourceKey, nextMembers);
      const pagesKept = keepPages && [...sourceMembers.keys()].some((key) => key.startsWith("done-page-"));
      // The done lane starts over from its first page, as `doneCursor` below
      // does: a page read once hears of no archive made while disconnected.
      // A page asked for after the old first page belongs to it: it must not land on the new one.
      if (sourceKey === DONE_SUBSCRIPTION) {
        doneSnapshots += 1;
        loadingDone = null;
      }
      // A refresh's first page, its later pages to be read again: what the old
      // first page held and the new one does not (pushed onto the second page
      // by a task added at the top) stays until those pages land and replace
      // it, so the card at the page boundary does not leave and come back.
      if (sourceKey === DONE_SUBSCRIPTION && pagesKept) {
        const carried = new Set([...(current ?? [])].filter((id) => !nextMembers.has(id)));
        if (carried.size > 0) sourceMembers.set(DONE_PAGE_CARRY, carried);
      }
      if (sourceKey === DONE_SUBSCRIPTION && !pagesKept) {
        for (const key of [...sourceMembers.keys()]) if (key.startsWith("done-page-")) sourceMembers.delete(key);
      }
      for (const id of [...entries.keys()]) if (!nextMembers.has(id) && memberSetsContaining(id).length === 0) dropIfUnreferenced(id);
      // A task it held as waiting that its new snapshot no longer reaches (its
      // wait ended or it was archived while the list was away, and it ranks
      // past the pages read), kept by another list (a loaded done page whose
      // list could not come back): its record still waits, and no list may
      // say otherwise. It is read by id.
      if (sourceKey === WAITING_KEY) {
        for (const id of current ?? []) {
          if (nextMembers.has(id) || liveIds?.has(id)) continue;
          const shown = entries.get(id)?.agent;
          if (!shown || !belongsToActiveList(WAITING_KEY, shown)) continue;
          requireConfirm(id);
        }
      }
      markActiveListReady(sourceKey);
      if (sourceKey === DONE_SUBSCRIPTION) {
        if (!pagesKept) {
          doneCursor = snapshot.pageInfo.nextCursor;
          doneTailAt = snapshot.entries.at(-1)?.agent.updatedAt ?? null;
          if (searchPages) { searchPages.cursor = doneCursor; searchPages.tail = doneTailAt; searchPages.keys.clear(); }
        }
        doneListLanded();
      }
      notify();
    });
  }

  /**
   * A refresh reads the done pages the lane had loaded again, from the new
   * first page's cursor (a keyset, so the pages do not shift), and swaps them
   * in at once: the lane neither shrinks while they load nor keeps an agent
   * archived or deleted since. A failed read keeps the old pages.
   */
  async function rereadDonePages(run: Run, first: PaseoAgentListResult, snapshotAsked: number, pages: number, session: typeof searchPages, regularPages: number): Promise<Landing> {
    const asked = recordClock;
    // A newer first page landed before the pages were asked for: they would follow the old one.
    if (doneSnapshots !== snapshotAsked) return "stale";
    const read: Array<{ key: string; result: PaseoAgentListResult }> = [];
    let cursor = first.pageInfo.nextCursor;
    try {
      while (read.length < (session && searchPages !== session ? regularPages : pages) && cursor) {
        // A newer first page landed: this chain of pages follows the old one, so stop asking.
        if (doneSnapshots !== snapshotAsked) return "stale";
        const result = await listAgents("agents.list.rereadDone", { filter: doneFilter(), sort: DONE_SORT, page: { limit: PAGE_SIZE, cursor } });
        if (!isCurrent(run) || doneSnapshots !== snapshotAsked) return "stale";
        read.push({ key: `done-page-${cursor}`, result });
        cursor = result.pageInfo.nextCursor;
      }
    } catch (caught) {
      // A page of an old chain failing says nothing about the list now.
      if (!isCurrent(run) || doneSnapshots !== snapshotAsked) return "stale";
      if (!session || searchPages === session || read.length < regularPages) {
        subscriptionError(caught);
        return "failed";
      }
    }
    // The done list started over from a newer first page since: these pages follow the old one.
    if (doneSnapshots !== snapshotAsked) return "stale";
    if (session && searchPages !== session) {
      read.splice(regularPages);
      cursor = read.length ? read.at(-1)!.result.pageInfo.nextCursor : first.pageInfo.nextCursor;
    }
    batchUpdates(() => {
      const before = new Set<string>();
      for (const [key, members] of [...sourceMembers]) {
        if (!key.startsWith("done-page-")) continue;
        for (const id of members) before.add(id);
        sourceMembers.delete(key);
      }
      for (const { key, result } of read) {
        const members = new Set<string>();
        for (const entry of matchingEntries(result)) {
          // Changed or removed while the pages were read (archived, prompted): its live state stands.
          if (changedSince(entry.agent.id, asked) || removedSince(entry.agent.id, asked)) continue;
          members.add(entry.agent.id);
          if (waitsForHeldClear(entry.agent)) continue;
          landListed(DONE_SUBSCRIPTION, entry);
        }
        sourceMembers.set(key, members);
      }
      for (const id of before) dropIfUnreferenced(id);
      doneCursor = cursor;
      doneTailAt = read.length ? read.at(-1)!.result.entries.at(-1)?.agent.updatedAt ?? doneTailAt : first.entries.at(-1)?.agent.updatedAt ?? null;
      if (session && searchPages === session) {
        const lastRegular = regularPages > 0 ? read[Math.min(regularPages, read.length) - 1]?.result : first;
        session.cursor = lastRegular?.pageInfo.nextCursor ?? null;
        session.tail = lastRegular?.entries.at(-1)?.agent.updatedAt ?? null;
        session.keys = new Set(read.slice(regularPages).map((page) => page.key));
      }
      if (searchPages && searchPages !== session && searchPages.keys.size === 0) {
        searchPages.cursor = doneCursor;
        searchPages.tail = doneTailAt;
      }
      notify();
    });
    return "landed";
  }

  function subscriptionError(caught: unknown) {
    // The gate and transient socket disconnects are recovered automatically; reporting them toasts on every reconnect.
    if (isBackgroundWorkspacesGate(caught) || isTransientConnectionLoss(caught)) return;
    error = caught instanceof Error ? caught.message : String(caught);
    notify();
  }

  /** A list that failed: no longer loading, so the board shows what it has and a refresh reads it again. */
  /**
   * A list's subscription could not be made: nothing will tell the board of
   * its changes (an archive, a new task) until it is made again. Refresh,
   * which makes it again (a refresh reads loaded lists, and a failed first
   * list counts as loaded), and again after a longer wait while it fails.
   */
  /** A list is being read, or a refresh is about to take its place. */
  function servingList(key: string): boolean {
    return subscriptions.has(key) || replacements.has(key);
  }

  /**
   * The list under `key` is the one opened without background workspaces.
   * Keep asking for the inclusive list. A recovery already in flight will
   * ask; arming another timer here would retry twice.
   */
  function rememberBackgroundFallback(key: string) {
    backgroundFallbacks.add(key);
    oweList(key);
  }

  /**
   * The list under `key` is owed to recovery. A recovery refresh in flight
   * reads `listsToRecover` when it ends and schedules the next one, so only
   * the key is added; otherwise a timer is armed.
   */
  function oweList(key: string) {
    if (recoveryRunning) listsToRecover.add(key);
    else scheduleListRecovery(key);
  }

  function listPageFailed(key: string, caught: unknown) {
    incompleteLists.add(key);
    oweList(key);
    pageError(key, caught);
  }

  function listComplete(key: string) {
    if (incompleteLists.delete(key) && !backgroundFallbacks.has(key) && subscriptions.has(key)) {
      listsToRecover.delete(key);
    }
    clearPageError(key);
  }

  function pruneRecoveredLists() {
    // A refresh can end "done" without a list it skipped (one still
    // loading, as the workspaces wait for the status list's pages): only
    // a list live again, or no longer wanted, is recovered. A fallback
    // is live, and still owes the inclusive list, so it stays owed.
    for (const listKey of [...listsToRecover]) {
      if (!listWanted(listKey)) {
        listsToRecover.delete(listKey);
        backgroundFallbacks.delete(listKey);
        continue;
      }
      if (subscriptions.has(listKey) && !backgroundFallbacks.has(listKey) && !incompleteLists.has(listKey)) listsToRecover.delete(listKey);
    }
  }

  function scheduleListRecovery(key?: string) {
    if (key !== undefined) listsToRecover.add(key);
    if (recoveryTimer !== null) return;
    const run = generation;
    const delay = LIST_RECOVERY_DELAYS_MS[Math.min(recoveryAttempts, LIST_RECOVERY_DELAYS_MS.length - 1)]!;
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      if (run !== generation || consumers === 0) return;
      if (listsToRecover.size === 0) {
        recoveryAttempts = 0;
        return;
      }
      const epoch = ++recoveryEpoch;
      recoveryRunning = true;
      const runRecovery = async () => {
        // Wait for any unrelated in-flight refresh (e.g. a manual refresh started before the list
        // failed) before starting recovery's own refresh so the joined refresh is never counted as
        // a failed recovery attempt for a list it never asked for.
        while (refreshing) {
          await refreshing.promise;
          if (run !== generation || epoch !== recoveryEpoch || consumers === 0) return;
          pruneRecoveredLists();
          if (listsToRecover.size === 0) {
            recoveryAttempts = 0;
            return;
          }
        }
        await refresh();
        if (run !== generation || epoch !== recoveryEpoch) return;
        pruneRecoveredLists();
        if (listsToRecover.size === 0) {
          recoveryAttempts = 0;
          return;
        }
        recoveryAttempts += 1;
        // Clear `recoveryRunning` before arming the next backoff timer in the same synchronous block.
        recoveryRunning = false;
        scheduleListRecovery();
      };
      void runRecovery().finally(() => {
        if (epoch === recoveryEpoch) recoveryRunning = false;
      });
    }, delay);
  }

  /** Whether the board still wants this list (its tier has consumers). */
  function listWanted(key: string): boolean {
    if (consumers === 0) return false;
    if (key === STATUS_KEY || key === WAITING_KEY || key === "workspaces") return true;
    if (key === ATTENTION_KEY) return attentionConsumers > 0;
    if (key === "labels") return boardConsumers > 0 && typeof (api.workspaces as unknown as OptionalLabelsApi).listLabels === "function";
    if (key === DONE_SUBSCRIPTION) return doneConsumers > 0;
    return false;
  }

  /**
   * Drop a live subscription that errored or failed `ready`, clean up done
   * orphans, and owe recovery. A refresh's list not yet serving just goes;
   * the one it was to replace stays.
   */
  function dropLostSubscription(key: string, own: StoreSubscription, release: boolean) {
    if (subscriptions.get(key) === own) {
      subscriptions.delete(key);
      own.stopObserver();
      if (release) own.release();
      own.stopped?.();
      forgetArrivals(key, own);
      if (key === DONE_SUBSCRIPTION) dropDoneOrphans();
      oweList(key);
    } else if (replacements.get(key) === own) {
      dropReplacement(key, own);
    }
  }

  /**
   * The SDK re-subscribes a list after a reconnect; if that fails it reports
   * the error and lets the subscription go. A list it served is left with no
   * live updates: let it go here too, and recover it.
   */
  function subscriptionLost(key: string, own: StoreSubscription, caught: unknown) {
    subscriptionError(caught);
    dropLostSubscription(key, own, false);
  }

  function markActiveListReady(key: string): boolean {
    if (key === STATUS_KEY && !statusReady) statusReady = true;
    else if (key === WAITING_KEY && !waitingReady) waitingReady = true;
    else if (key === ATTENTION_KEY && !attentionReady) attentionReady = true;
    else return false;
    return true;
  }

  function firstListFailed(key: string) {
    if (key === DONE_SUBSCRIPTION) doneListLanded();
    else if (key === "workspaces" && !workspacesReady) workspacesReady = true;
    else if (key === "labels") { labelsReady = true; return; }
    else if (!markActiveListReady(key)) return;
    notify();
  }

  /** A list whose later pages could not be read: the board says so until a later snapshot of it reads them all. */
  function pageError(key: string, caught: unknown) {
    if (isTransientConnectionLoss(caught)) return;
    if (key !== historyScanKey && isBackgroundWorkspacesGate(caught)) return;
    const message = caught instanceof Error ? caught.message : String(caught);
    pageErrors.set(key, message);
    error = message;
    notify();
  }

  function clearPageError(key: string) {
    const message = pageErrors.get(key);
    if (message === undefined) return;
    pageErrors.delete(key);
    if (error !== message || [...pageErrors.values()].includes(message)) return;
    // Another list may still be incomplete: say so until it reads every page too.
    error = pageErrors.values().next().value ?? null;
    notify();
  }

  function isCurrent(run: Run): boolean {
    if (run.generation !== generation || consumers === 0 || run.refresh?.cancelled) return false;
    if (run.tier === "base") return run.tierRun === baseRun;
    if (run.tier === "waiting") return run.tierRun === waitingRun;
    if (run.tier === "workspaces") return run.tierRun === workspaceRun;
    if (run.tier === "attention") return attentionConsumers > 0 && run.tierRun === attentionRun;
    if (run.tier === "board") return boardConsumers > 0 && run.tierRun === boardRun;
    if (run.tier === "labels") return boardConsumers > 0 && run.tierRun === labelsRun;
    if (run.tier === "done") return doneConsumers > 0 && run.tierRun === doneRun;
    return true;
  }

  /** Stop a refresh's list that will not land: failed, or overtaken. */
  function dropReplacement(key: string, own: StoreSubscription) {
    if (replacements.get(key) === own) replacements.delete(key);
    own.stopObserver();
    own.release();
    own.stopped?.();
    forgetArrivals(key, own);
  }

  /** A subscription that stopped serving: its snapshots no longer outrank the other one's; wake the list's waits. */
  function forgetArrivals(key: string, own: StoreSubscription) {
    if (arrivalOwners.get(key)?.delete(own)) for (const waiter of [...(landingWaiters.get(key) ?? [])]) waiter();
  }

  /** The newest snapshot of a list that arrived on a subscription still serving it. */
  function newestServingArrival(key: string): number {
    let newest = 0;
    for (const arrived of arrivalOwners.get(key)?.values() ?? []) newest = Math.max(newest, arrived);
    return newest;
  }

  /**
   * `replace`: a refresh's list. The list under `key` stays live until this
   * one is ready, then gives way to it; failing, this one goes and that stays.
   */
  async function observeOwned<T extends { subscription?: OwnedSubscriptionLike }>(
    key: string,
    result: T,
    run: Run,
    /**
     * Applies a snapshot. A paged one returns the landing of its later pages:
     * the list lands (and a refresh ends) only once every page has. `live`
     * says whether they are still wanted: this is the subscription's latest
     * snapshot, and the subscription still serves (or is about to serve) its
     * list. Not `isCurrent(run)`: a refresh moves the run, and a refresh that
     * fails leaves this subscription serving, so its later snapshots must
     * still page.
     */
    initial: (snapshot: T, live: () => boolean, landed: (outcome?: "landed" | "failed") => void, gate: LandingGate) => void | Promise<Landing>,
    update: (message: unknown) => void,
    replace = false,
  ): Promise<Landing> {
    const owned = result.subscription;
    if (!owned) {
      if (!isCurrent(run)) return "stale";
      return (await initial(result, () => isCurrent(run), () => {}, { landable: () => isCurrent(run), whenLandable: async () => isCurrent(run) })) ?? "landed";
    }
    if (!isCurrent(run)) {
      await owned.release();
      return "stale";
    }
    const pending: Array<{ kind: "snapshot"; value: T } | { kind: "update"; value: unknown }> = [];
    let initialApplied = false;
    // The landing of the latest snapshot's later pages; a newer snapshot replaces it and wakes the wait.
    let latest: Promise<Landing> | void = undefined;
    let latestArrived = 0;
    let snapshots = 0;
    let wake = () => {};
    let own!: StoreSubscription;
    const serving = () => run.generation === generation && consumers > 0 && (subscriptions.get(key) === own || replacements.get(key) === own);
    const apply = (snapshot: T) => {
      const mine = ++snapshots;
      // Two subscriptions of one list (a refresh's and the one it replaces)
      // both land snapshots on its members: one that arrived before another
      // already landed is older, and must not undo it.
      const arrived = (snapshotArrivals.get(key) ?? 0) + 1;
      snapshotArrivals.set(key, arrived);
      const owners = arrivalOwners.get(key) ?? new Map<StoreSubscription, number>();
      arrivalOwners.set(key, owners);
      owners.set(own, arrived);
      // Worth reading its pages: its subscription's latest, still serving,
      // and no newer snapshot of the list landed.
      const live = () => mine === snapshots && serving() && (snapshotLandings.get(key) ?? 0) < arrived;
      // May land now: also the newest snapshot of the list among the
      // subscriptions still serving it, so an older one that finishes first
      // does not land over a newer one still reading its pages. A newer one
      // whose subscription was let go (a refresh that timed out) no longer counts.
      const landable = () => live() && newestServingArrival(key) === arrived;
      const waitForLanding = (waiters: Set<() => void>) => new Promise<void>((resolve) => {
        const done = () => { waiters.delete(done); resolve(); };
        waiters.add(done);
      });
      const gate: LandingGate = {
        landable,
        // Wait until it may land, or can no longer: woken by any landing of
        // the list and by its subscriptions stopping.
        async whenLandable() {
          for (;;) {
            if (landable()) return true;
            if (!live()) return false;
            const waiters = landingWaiters.get(key) ?? new Set<() => void>();
            landingWaiters.set(key, waiters);
            await waitForLanding(waiters);
          }
        },
      };
      const landed = (outcome: "landed" | "failed" = "landed") => {
        if ((snapshotLandings.get(key) ?? 0) >= arrived) return;
        snapshotLandings.set(key, arrived);
        snapshotOutcomes.set(key, outcome);
        // The other subscription of the list may be waiting on pages this landing just made stale.
        for (const waiter of [...(landingWaiters.get(key) ?? [])]) waiter();
      };
      // A paged snapshot calls `landed` in the very step that lands it, after
      // checking `live`: an older snapshot whose pages finish in the same turn
      // must already see it landed.
      const result = initial(snapshot, live, landed, gate);
      if (result === undefined) landed();
      latest = result;
      latestArrived = arrived;
      wake();
    };
    const observer = {
      snapshot(snapshot: unknown) {
        if (!serving()) return;
        if (initialApplied) apply(snapshot as T);
        else pending.push({ kind: "snapshot", value: snapshot as T });
      },
      update(message: unknown) {
        if (!serving()) return;
        if (initialApplied) update(message);
        else pending.push({ kind: "update", value: message });
      },
      error: (caught: unknown) => subscriptionLost(key, own, caught),
    };
    // Register `own` before subscribing so a synchronous replay or error sees it serving.
    let unsubscribe = () => {};
    own = { stopObserver: () => unsubscribe(), release: () => { void owned.release(); }, stopped: () => wake() };
    if (replace) {
      const earlier = replacements.get(key);
      if (earlier) dropReplacement(key, earlier);
      replacements.set(key, own);
    } else {
      subscriptions.set(key, own);
    }
    unsubscribe = owned.subscribe(observer);
    try {
      const ready = await owned.ready as T;
      if (!isCurrent(run) || !serving()) {
        if (replace) dropReplacement(key, own);
        else if (subscriptions.get(key) === own) stopSubscription(key);
        return "stale";
      }
      apply(ready);
      initialApplied = true;
      for (const event of pending) {
        if (!serving()) break;
        // The SDK replays its snapshot to each new observer, the very one `ready` gives.
        if (event.kind === "snapshot") { if (event.value !== ready) apply(event.value); }
        else update(event.value);
      }
      // Wait for the pages of whichever snapshot is the latest: a newer one
      // wakes the wait, so a page that hangs for an older one holds nothing.
      let landing: Landing;
      const waiters = landingWaiters.get(key) ?? new Set<() => void>();
      landingWaiters.set(key, waiters);
      const wakeOnLanding = () => wake();
      waiters.add(wakeOnLanding);
      try {
        for (;;) {
          if (!serving()) { landing = "stale"; break; }
          // A newer snapshot of the list arrived on the other subscription:
          // this one's pages can only be stale. Once that one lands, take its
          // outcome; until then wait for it (it may still fail, and stopping
          // its subscription before it lands would lose it).
          const newest = newestServingArrival(key);
          if (newest > latestArrived) {
            if ((snapshotLandings.get(key) ?? 0) >= newest) { landing = snapshotOutcomes.get(key) ?? "landed"; break; }
            await new Promise<null>((resolve) => { wake = () => resolve(null); });
            continue;
          }
          const waiting: Promise<Landing> | undefined = latest ?? undefined;
          if (waiting === undefined) { landing = "landed"; break; }
          const woken = new Promise<null>((resolve) => { wake = () => resolve(null); });
          const settled = await Promise.race([waiting, woken]);
          if (settled === null || waiting !== latest) continue;
          // Stale because it was superseded or stopped: look again.
          if (settled === "stale" && (!serving() || newestServingArrival(key) > latestArrived)) continue;
          landing = settled === "stale" ? "landed" : settled;
          break;
        }
      } finally {
        waiters.delete(wakeOnLanding);
      }
      // A refresh's list takes over only once every page of it landed;
      // failing, timed out or superseded, it goes and the old list stays.
      if (replace) {
        if (landing !== "landed" || !isCurrent(run)) {
          dropReplacement(key, own);
          return landing === "landed" ? "stale" : landing;
        }
        replacements.delete(key);
        stopSubscription(key);
        subscriptions.set(key, own);
      }
      return landing;
    } catch (caught) {
      if (!isCurrent(run)) {
        if (replace) dropReplacement(key, own);
        else if (subscriptions.get(key) === own) stopSubscription(key);
        return "stale";
      }
      if (key === DONE_SUBSCRIPTION) doneListLanded();
      subscriptionError(caught);
      dropLostSubscription(key, own, true);
      return "failed";
    }
  }

  /**
   * Model names show on cards only, so a catalog is read while a board is
   * open, once per provider; it is kept when the board closes.
   */
  function requestModelCatalogFor(agent: PaseoAgent) {
    if (boardConsumers === 0 || !agent.model || modelCatalogs.has(agent.provider) || modelRequests.has(agent.provider)) return;
    requestModelCatalog(agent.provider, generation);
  }

  /**
   * The last turn shows on cards only, so it is read while a board is open:
   * once per agent and prompt, unless the board saw the turn end. Asks wait
   * a tick so one snapshot's agents go together.
   */
  function requestLastTurnFor(agent: PaseoAgent) {
    if (!(local ? lastTurnLoader : null) || boardConsumers === 0) return;
    const prompt = agent.lastUserMessageAt ?? "";
    const working = agent.status === "running";
    const known = lastTurns.get(agent.id);
    // A changed settled snapshot can follow an autonomous turn the board missed.
    // Request its ledger entry even if the prompt and the last observed turn stayed the same.
    // Antigravity ACP maps all three token fields on the completion event.
    // Other adapters can leave earlier fields in the daemon's merged lastUsage.
    const needsTokens = agent.provider === "antigravity" && isDone(agent) && !hasTokenCounts(agent.lastUsage);
    const lookup = turnTokenLookups.get(agent.id);
    const newLookup = needsTokens && lookup?.updatedAt !== agent.updatedAt;
    const retryLookup = needsTokens && lookup?.failed === true;
    if (newLookup) turnTokenLookups.set(agent.id, { updatedAt: agent.updatedAt });
    if (!needsTokens) turnTokenLookups.delete(agent.id);
    else if (retryLookup) lookup.failed = false;
    const needsLookup = newLookup || retryLookup;
    const coldTurn = coldTurns.get(agent.id);
    const canBackfill = coldTurn !== undefined && !coldTurn.attempted && known?.endedAt === coldTurn.endedAt &&
      turnErrors.get(agent.id)?.endedAt !== coldTurn.endedAt &&
      coldTurn.retryAfter !== (recordStamps.get(agent.id) ?? 0) &&
      !(Date.parse(prompt) > coldTurn.endedAt) && canAutoReadTimeline(agent);
    if (!needsLookup && !canBackfill && known && (working || !(known.endedAt < Date.parse(prompt)))) return;
    // Asked while the agent worked, the answer was the turn before: ask again once it is done.
    const ask = `${prompt}${working ? " running" : ""}${canBackfill ? ` backfill ${coldTurn.endedAt}` : ""}`;
    if (!needsLookup && !canBackfill && lastTurnAsked.get(agent.id) === ask) return;
    lastTurnAsked.set(agent.id, ask);
    if (lastTurnQueue.size === 0) {
      const run = generation;
      setTimeout(() => { if (run === generation) flushLastTurns(run); }, 0);
    }
    lastTurnQueue.add(agent.id);
  }

  /**
   * A turn the board saw end is timed already, but only the plugin server knows
   * whether it ended on an error. Ask once it has had a moment to record it;
   * `turns.last` waits for a record still being written.
   */
  function askAfterTurnEnd(agentId: string) {
    if (!(local ? lastTurnLoader : null) || boardConsumers === 0) return;
    const run = generation;
    setTimeout(() => {
      if (run !== generation || !entries.has(agentId)) return;
      if (lastTurnQueue.size === 0) setTimeout(() => { if (run === generation) flushLastTurns(run); }, 0);
      lastTurnQueue.add(agentId);
    }, TURN_END_ASK_DELAY_MS);
  }

  function flushLastTurns(run: number) {
    const loader = (local ? lastTurnLoader : null);
    const ids = [...lastTurnQueue];
    lastTurnQueue = new Set();
    if (!loader) return;
    const loadBatch = (batch: string[]) => {
      const lookups = new Map(batch.map((id) => [id, turnTokenLookups.get(id)]));
      const backfills = new Map<string, ColdTurn>();
      const coldAgents = new Set(batch.filter((id) => {
        const agent = entries.get(id)?.agent;
        if (!agent) return false;
        if (!canAutoReadTimeline(agent)) return true;
        const coldTurn = coldTurns.get(id);
        if (coldTurn && !coldTurn.attempted) {
          coldTurn.attempted = true;
          backfills.set(id, coldTurn);
        }
        return false;
      }));
      const retryBackfill = (id: string, backfill: ColdTurn, unconfirmed = false) => {
        if (coldTurns.get(id) !== backfill) return;
        // The server may still see a cold session. Retry once on a later snapshot.
        if (unconfirmed && ++backfill.unconfirmedResponses > 1) return;
        backfill.attempted = false;
        // Require another accepted snapshot, including when the daemon read the agent as cold.
        backfill.retryAfter = recordStamps.get(id) ?? 0;
      };
      void loader(batch).then((turns) => {
        if (run !== generation) return;
        batchUpdates(() => {
          let changed = false;
          for (const turn of turns) {
            const agent = entries.get(turn.agentId)?.agent;
            const known = lastTurns.get(turn.agentId);
            const newer = !known || known.endedAt < turn.endedAt;
            const lookup = lookups.get(turn.agentId);
            let tokensChanged = false;
            if (lookup && turnTokenLookups.get(turn.agentId) === lookup &&
                (!lookup.turn || lookup.turn.endedAt < turn.endedAt)) {
              tokensChanged = turn.tokens !== undefined || lookup.turn?.tokens !== undefined;
              lookup.turn = turn;
              lookup.failed = false;
            }
            const knownError = turnErrors.get(turn.agentId);
            // Antigravity can stop at the limit with any usage, including none.
            const mayNeedTail = !turn.error && (agent?.provider === "antigravity" ||
              (turn.tokens?.inputTokens === 0 && turn.tokens.outputTokens === 0));
            const readsTail = agent?.provider === "claude" || agent?.provider === "antigravity" || turn.claudeInstance;
            const coldRead = readsTail && coldAgents.has(turn.agentId) && mayNeedTail;
            const backfill = backfills.get(turn.agentId);
            const unconfirmed = mayNeedTail && backfill?.endedAt === turn.endedAt;
            if (unconfirmed) retryBackfill(turn.agentId, backfill, true);
            const errorChanged = turn.error
              ? knownError?.message !== turn.error || knownError.endedAt !== turn.endedAt || knownError.claudeInstance !== turn.claudeInstance
              : knownError !== undefined && (knownError.endedAt < turn.endedAt || !coldRead && !unconfirmed && knownError.endedAt === turn.endedAt);
            if (errorChanged) {
              if (turn.error) turnErrors.set(turn.agentId, { endedAt: turn.endedAt, message: turn.error, claudeInstance: turn.claudeInstance });
              else turnErrors.delete(turn.agentId);
            }
            const costChanged = turn.totalCostUsd !== undefined && turnCosts.get(turn.agentId) !== turn.totalCostUsd;
            if (costChanged) turnCosts.set(turn.agentId, turn.totalCostUsd!);
            if (newer) lastTurns.set(turn.agentId, { startedAt: turn.startedAt ?? null, endedAt: turn.endedAt });
            if (agent && coldRead && (newer || known.endedAt === turn.endedAt) && knownError?.endedAt !== turn.endedAt &&
                coldTurns.get(turn.agentId)?.endedAt !== turn.endedAt) {
              coldTurns.set(turn.agentId, { endedAt: turn.endedAt, attempted: false, unconfirmedResponses: 0 });
              // The positive snapshot may have arrived while the cold lookup was pending.
              if (canAutoReadTimeline(agent)) requestLastTurnFor(agent);
            }
            if (!newer && !errorChanged && !costChanged && !tokensChanged) continue;
            if (refreshFinalCard(turn.agentId)) changed = true;
            const parent = parentByChild.get(turn.agentId);
            if (parent && refreshFinalCard(parent)) changed = true;
          }
          // A reply that changes no card (the turns the board already drew) redraws nothing.
          if (changed) notify();
        });
      }).catch(() => {
        if (run !== generation) return;
        for (const [id, backfill] of backfills) retryBackfill(id, backfill);
        for (const [id, lookup] of lookups) {
          if (lookup && turnTokenLookups.get(id) === lookup) lookup.failed = true;
        }
        // An older server without `turns.last`, or a failed read: the cards say "—".
      });
    };
    for (let start = 0; start < ids.length; start += LAST_TURN_BATCH) {
      loadBatch(ids.slice(start, start + LAST_TURN_BATCH));
    }
  }

  /**
   * Reads the provider subagents again in `delay`, unless a read is due
   * sooner. A burst of agent updates moves it up to `SUBAGENT_SETTLE_MS`;
   * a read schedules the next poll.
   */
  let unsupportedSync: TasksSyncLoader | null = null;
  let syncDisconnected = false;
  let agentMarksDueAt = Number.POSITIVE_INFINITY;
  function scheduleAgentMarks(delay: number) {
    if (!local || consumers === 0 || !(tasksSyncLoader || readMarksLoader || unreadMarksLoader || parentOriginsLoader)) return;
    const due = Date.now() + delay;
    if (agentMarksTimer !== null && agentMarksDueAt <= due) return;
    if (agentMarksTimer !== null) clearTimeout(agentMarksTimer);
    agentMarksDueAt = due;
    const run = generation;
    agentMarksTimer = setTimeout(() => {
      agentMarksTimer = null;
      agentMarksDueAt = Number.POSITIVE_INFINITY;
      if (run === generation) void pollAgentMarks(run);
    }, delay);
  }

  async function pollAgentMarks(run: number) {
    if (agentMarksReadingRun === run) return;
    agentMarksReadingRun = run;
    try {
      const sync = tasksSyncLoader;
      if (sync && sync !== unsupportedSync) {
        const read = ++readRequest;
        const unread = ++unreadRequest;
        let result: RpcOutput<typeof tasksSyncRpc>;
        try {
          result = await sync({ originsSince: originsVersion });
        } catch (error) {
          if (run !== generation || sync !== tasksSyncLoader) return;
          if (isTransientConnectionLoss(error) || /^Connection timed out\b/.test(error instanceof Error ? error.message : String(error))) {
            if (!syncDisconnected) console.warn("[better-paseo] tasks.sync disconnected");
            syncDisconnected = true;
            return;
          }
          // Only an absent method identifies a legacy server. Retry other failures next poll.
          if (!/does not contribute RPC tasks\.sync\b|unknown RPC (?:method: )?tasks\.sync\b/i.test(String(error))) {
            console.error("[better-paseo] tasks.sync", error);
            return;
          }
          unsupportedSync = sync;
          await Promise.all([readAgentMarks(run), readOrigins(run)]);
          return;
        }
        if (run !== generation || sync !== tasksSyncLoader) return;
        syncDisconnected = false;
        batchUpdates(() => {
          applyAgentMarks(read, result.reads, unread, result.unreads, "agent");
          if (result.origins) applyOrigins(result.origins);
        });
        return;
      }
      await Promise.all([readAgentMarks(run), readOrigins(run)]);
    } finally {
      if (agentMarksReadingRun === run) agentMarksReadingRun = null;
      if (run === generation) scheduleAgentMarks(SUBAGENT_POLL_MS);
    }
  }

  let subagentDueAt = Number.POSITIVE_INFINITY;
  function scheduleSubagents(delay: number) {
    scheduleAgentMarks(delay);
    if (!(local ? subagentLoader : null) || consumers === 0) return;
    const due = Date.now() + delay;
    if (subagentTimer !== null && subagentDueAt <= due) return;
    if (subagentTimer !== null) clearTimeout(subagentTimer);
    subagentDueAt = due;
    const run = generation;
    subagentTimer = setTimeout(() => {
      subagentTimer = null;
      subagentDueAt = Number.POSITIVE_INFINITY;
      if (run === generation) void readSubagents(run);
    }, delay);
  }

  async function readSubagents(run: number) {
    const loader = (local ? subagentLoader : null);
    if (!loader || subagentReadingRun === run) return;
    subagentReadingRun = run;
    try {
      // Provider subagent polling runs independently of `pollAgentMarks`, so a hanging
      // `tasks.subagent-marks` call never stalls regular agent mark polling or refreshes.
      const subMarksOk = await readSubagentMarks(run);
      if (run !== generation) return;
      // On cold start, wait until provider subagent marks have loaded at least once so
      // archived subagents are never flashed into active lanes with an empty mark set.
      if (!subMarksOk && !subagentMarksInitialized) return;

      const result = await loader(subagentVersion);
      if (run !== generation) return;
      if (result.subagents) applySubagents(result.version, result.subagents);
      else {
        subagentVersion = result.version;
        syncSubagentParents();
      }
    } catch {
      // An older server without `tasks.subagents`, or a failed read: no rows until the next one.
    } finally {
      if (subagentReadingRun === run) subagentReadingRun = null;
      if (run === generation) scheduleSubagents(SUBAGENT_POLL_MS);
    }
  }



  function applySubagents(version: string, subagents: ProviderSubagent[]) {
    subagentVersion = version;
    subagentParentsAsked.clear();
    const affected = new Set(subagentsByParent.keys());
    subagentsByParent.clear();
    for (const subagent of subagents) {
      let list = subagentsByParent.get(subagent.parentAgentId);
      if (!list) subagentsByParent.set(subagent.parentAgentId, list = []);
      list.push(subagent);
      affected.add(subagent.parentAgentId);
    }
    batchUpdates(() => {
      for (const id of affected) {
        refreshFinalCard(id);
        const parent = parentByChild.get(id);
        if (parent) refreshFinalCard(parent);
      }
      syncSubagentParents();
      notify();
    });
  }

  /** Keep the same failed parents for sidebar counts and the full board. */
  function failsBySubagent(id: string, lastUserMessageAt: string | null): boolean {
    const mark = readMarks.get(id);
    return subagentsByParent.get(id)?.some(subagent => {
      if (subagent.status !== "failed") return false;
      const key = subagentReadKey(id, subagent);
      return epoch(subagent.updatedAt) > epoch(lastUserMessageAt)
        && !subagentArchiveMarks.has(key)
        && !parentReadCovers(mark, subagent, key);
    }) ?? false;
  }

  /** The latest failure the board knows the time of: the last turn's error, or a provider subagent's. */
  function latestFailure(id: string): number {
    let at = turnErrors.get(id)?.endedAt ?? Number.NEGATIVE_INFINITY;
    for (const subagent of subagentsByParent.get(id) ?? []) {
      if (subagent.status === "failed" && !subagentArchiveMarks.has(subagentReadKey(id, subagent))) at = Math.max(at, epoch(subagent.updatedAt));
    }
    return at;
  }


  /** The server's inferred origins; a changed one relinks its card to the parent it names. */
  async function readOrigins(run: number) {
    const loader = (local ? parentOriginsLoader : null);
    if (!loader) return;
    try {
      const result = await loader(originsVersion);
      if (run === generation) applyOrigins(result);
    } catch {
      // An older server without `tasks.parent-origins`, or a failed read: the cards name no former parent.
    }
  }

  function applyOrigins(result: Awaited<ReturnType<ParentOriginsLoader>>) {
    originsVersion = result.version;
    if (!result.origins) return;
    const next = new Map(result.origins.map((origin) => [origin.agentId, origin.parentAgentId] as const));
    const changed = new Set<string>();
    for (const [id, parentId] of next) if (serverOrigins.get(id) !== parentId) changed.add(id);
    for (const id of serverOrigins.keys()) if (!next.has(id)) changed.add(id);
    serverOrigins.clear();
    for (const [id, parentId] of next) serverOrigins.set(id, parentId);
    if (changed.size === 0) return;
    batchUpdates(() => {
      for (const id of changed) {
        const entry = entries.get(id);
        if (!entry) continue;
        replaceOriginLink(id, parentIdOf(entry.agent) ? null : serverOrigins.get(id) ?? null);
        refreshFinalCard(id);
      }
      notify();
    });
  }

  let readRequest = 0;
  let appliedReadRequest = 0;
  let unreadRequest = 0;
  let appliedUnreadRequest = 0;
  let subagentArchiveRequest = 0;
  let appliedSubagentArchiveRequest = 0;
  let subagentMarksRequest = 0;
  let appliedSubagentMarksRequest = 0;

  const isSubagentMarkKey = (id: string) => id.includes("/");

  function applyMarkDelta(changed: ReadonlySet<string>) {
    if (changed.size === 0) return;
    batchUpdates(() => {
      for (const id of changed) {
        // A mark change can re-qualify a parent that was previously dropped from the store.
        if (!entries.has(id)) subagentParentsAsked.delete(id);
        refreshFinalCard(id);
        const parent = parentByChild.get(id);
        if (parent) refreshFinalCard(parent);
      }
      syncSubagentParents();
      notify();
    });
  }

  /** Replace entries in `readMarks` matching `scope` (`"all"`, `"agent"`, or `"subagent"`). */
  function mergeReadMarks(
    marks: Array<{ agentId: string; readAt: string; failureKeys?: string[] }>,
    changed: Set<string>,
    scope: "all" | "agent" | "subagent" = "all",
  ) {
    const match = (id: string) => scope === "all" || (scope === "subagent" ? isSubagentMarkKey(id) : !isSubagentMarkKey(id));
    const next = new Map<string, ReadMark>();
    for (const mark of marks) {
      if (!match(mark.agentId)) continue;
      const at = Date.parse(mark.readAt);
      if (Number.isFinite(at)) next.set(mark.agentId, { at, failureKeys: mark.failureKeys });
    }
    let diff = false;
    for (const [id, mark] of next) {
      const previous = readMarks.get(id);
      if (previous?.at !== mark.at || JSON.stringify(previous.failureKeys) !== JSON.stringify(mark.failureKeys)) {
        changed.add(id.split("/", 1)[0]!);
        diff = true;
      }
    }
    for (const id of readMarks.keys()) {
      if (match(id) && !next.has(id)) {
        changed.add(id.split("/", 1)[0]!);
        diff = true;
      }
    }
    if (!diff) return;
    for (const id of [...readMarks.keys()]) if (match(id)) readMarks.delete(id);
    for (const [id, mark] of next) readMarks.set(id, mark);
  }

  /** Replace entries in `unreadMarks` matching `scope` (`"all"`, `"agent"`, or `"subagent"`). */
  function mergeUnreadMarks(
    marks: Array<{ agentId: string; unreadAt: string }>,
    changed: Set<string>,
    scope: "all" | "agent" | "subagent" = "all",
  ) {
    const match = (id: string) => scope === "all" || (scope === "subagent" ? isSubagentMarkKey(id) : !isSubagentMarkKey(id));
    const next = new Map<string, number>();
    for (const mark of marks) {
      if (!match(mark.agentId)) continue;
      const at = Date.parse(mark.unreadAt);
      // A read that left before an open's clear landed still lists the mark.
      if (Number.isFinite(at) && !clearingUnreads.has(mark.agentId)) next.set(mark.agentId, at);
    }
    let diff = false;
    for (const [id, at] of next) {
      if (unreadMarks.get(id) !== at) {
        changed.add(id.split("/", 1)[0]!);
        diff = true;
      }
    }
    for (const id of unreadMarks.keys()) {
      if (match(id) && !next.has(id)) {
        changed.add(id.split("/", 1)[0]!);
        diff = true;
      }
    }
    if (!diff) return;
    for (const id of [...unreadMarks.keys()]) if (match(id)) unreadMarks.delete(id);
    for (const [id, at] of next) unreadMarks.set(id, at);
  }

  function mergeSubagentArchiveMarks(marks: Array<{ agentId: string; archivedAt: string }>, changed: Set<string>) {
    const next = new Map<string, string>();
    for (const mark of marks) {
      if (Number.isFinite(Date.parse(mark.archivedAt))) next.set(mark.agentId, mark.archivedAt);
    }
    let diff = false;
    for (const [id, at] of next) {
      if (subagentArchiveMarks.get(id) !== at) {
        changed.add(id.split("/", 1)[0]!);
        diff = true;
      }
    }
    for (const id of subagentArchiveMarks.keys()) {
      if (!next.has(id)) {
        changed.add(id.split("/", 1)[0]!);
        diff = true;
      }
    }
    if (!diff) return;
    subagentArchiveMarks.clear();
    for (const [id, at] of next) subagentArchiveMarks.set(id, at);
  }

  /**
   * Read provider subagent marks atomically. Prefers the unified `tasks.subagent-marks`
   * single-RPC snapshot so read / unread / archive never tear across concurrent transitions;
   * falls back to the three individual loaders when only those are configured.
   */
  async function readSubagentMarks(run: number): Promise<boolean> {
    const unified = local ? subagentMarksLoader : null;
    if (unified) {
      const request = ++subagentMarksRequest;
      try {
        const snapshot = await unified();
        if (run !== generation) return false;
        if (request >= appliedSubagentMarksRequest) {
          appliedSubagentMarksRequest = request;
          subagentMarksInitialized = true;
          const changed = new Set<string>();
          mergeReadMarks(snapshot.reads, changed, "subagent");
          mergeUnreadMarks(snapshot.unreads, changed, "subagent");
          mergeSubagentArchiveMarks(snapshot.archives, changed);
          applyMarkDelta(changed);
        }
        return true;
      } catch {
        // Do not overwrite existing subagent marks on failure; caller decides whether to report.
        return false;
      }
    }
    const rLoader = local ? readMarksLoader : null;
    const uLoader = local ? unreadMarksLoader : null;
    const aLoader = local ? subagentArchiveMarksLoader : null;
    if (!rLoader && !uLoader && !aLoader) {
      subagentMarksInitialized = true;
      return true;
    }
    const rReq = rLoader ? ++readRequest : 0;
    const uReq = uLoader ? ++unreadRequest : 0;
    const aReq = aLoader ? ++subagentArchiveRequest : 0;
    const [rRes, uRes, aRes] = await Promise.allSettled([
      rLoader ? rLoader() : Promise.resolve(null),
      uLoader ? uLoader() : Promise.resolve(null),
      aLoader ? aLoader() : Promise.resolve(null),
    ]);
    if (run !== generation) return false;
    if ((rLoader && (rRes.status !== "fulfilled" || rRes.value === null))
      || (uLoader && (uRes.status !== "fulfilled" || uRes.value === null))
      || (aLoader && (aRes.status !== "fulfilled" || aRes.value === null))) {
      return false;
    }
    subagentMarksInitialized = true;
    const changed = new Set<string>();
    if (rLoader && rRes.status === "fulfilled" && rRes.value !== null && rReq >= appliedReadRequest) {
      appliedReadRequest = rReq;
      mergeReadMarks(rRes.value, changed, "subagent");
    }
    if (uLoader && uRes.status === "fulfilled" && uRes.value !== null && uReq >= appliedUnreadRequest) {
      appliedUnreadRequest = uReq;
      mergeUnreadMarks(uRes.value, changed, "subagent");
    }
    if (aLoader && aRes.status === "fulfilled" && aRes.value !== null && aReq >= appliedSubagentArchiveRequest) {
      appliedSubagentArchiveRequest = aReq;
      mergeSubagentArchiveMarks(aRes.value, changed);
    }
    applyMarkDelta(changed);
    return true;
  }

  /**
   * Read regular agent read/unread marks independently of provider subagent archive marks,
   * so an archive RPC failure never blocks normal task read/unread synchronization.
   */
  async function readAgentMarks(run: number): Promise<boolean> {
    const rLoader = local ? readMarksLoader : null;
    const uLoader = local ? unreadMarksLoader : null;
    if (!rLoader && !uLoader) return true;
    // When unified `subagentMarksLoader` is active, subagent keys come exclusively from it
    // so regular refreshes cannot split or overwrite provider subagent state.
    const scope: "all" | "agent" = subagentMarksLoader ? "agent" : (subagentArchiveMarksLoader ? "agent" : "all");
    const rReq = rLoader ? ++readRequest : 0;
    const uReq = uLoader ? ++unreadRequest : 0;
    const [rRes, uRes] = await Promise.allSettled([
      rLoader ? rLoader() : Promise.resolve(null),
      uLoader ? uLoader() : Promise.resolve(null),
    ]);
    if (run !== generation) return false;
    const reads = rRes.status === "fulfilled" ? rRes.value : null;
    const unreads = uRes.status === "fulfilled" ? uRes.value : null;
    applyAgentMarks(rReq, reads, uReq, unreads, scope);
    return (!rLoader || reads !== null) && (!uLoader || unreads !== null);
  }

  function applyAgentMarks(
    read: number, reads: Awaited<ReturnType<ReadMarksLoader>> | null,
    unread: number, unreads: Awaited<ReturnType<UnreadMarksLoader>> | null,
    scope: "agent" | "all",
  ) {
    const changed = new Set<string>();
    if (reads && read >= appliedReadRequest) {
      appliedReadRequest = read;
      mergeReadMarks(reads, changed, scope);
    }
    if (unreads && unread >= appliedUnreadRequest) {
      appliedUnreadRequest = unread;
      mergeUnreadMarks(unreads, changed, scope);
    }
    applyMarkDelta(changed);
  }

  /** Read marks for the requested scope (`"all"`, `"agent"`, or `"subagent"`). */
  async function readAllMarks(run: number, scope: "all" | "agent" | "subagent" = "all"): Promise<boolean> {
    if (scope === "agent") return readAgentMarks(run);
    if (scope === "subagent") return readSubagentMarks(run);
    const [agentOk, subOk] = await Promise.all([readAgentMarks(run), readSubagentMarks(run)]);
    return agentOk && subOk;
  }

  /** The server's read marks; a changed one moves its card (and lets a failed parent go). */
  async function readReads(run: number) {
    const loader = (local ? readMarksLoader : null);
    if (!loader) return;
    const request = ++readRequest;
    try {
      const marks = await loader();
      if (run !== generation || request < appliedReadRequest) return;
      appliedReadRequest = request;
      const changed = new Set<string>();
      mergeReadMarks(marks, changed, subagentMarksLoader ? "agent" : "all");
      applyMarkDelta(changed);
    } catch {
      // An older server without `tasks.reads`, or a failed read: the marks stay as they were.
    }
  }

  /** The server's unread marks; a changed one moves a done card back to review. */
  async function readUnreads(run: number) {
    const loader = (local ? unreadMarksLoader : null);
    if (!loader) return;
    const request = ++unreadRequest;
    try {
      const marks = await loader();
      if (run !== generation || request < appliedUnreadRequest) return;
      appliedUnreadRequest = request;
      const changed = new Set<string>();
      mergeUnreadMarks(marks, changed, subagentMarksLoader ? "agent" : "all");
      applyMarkDelta(changed);
    } catch {
      // An older server without `tasks.unreads`, or a failed read: the marks stay as they were.
    }
  }

  /** The server's provider subagent archive marks; a changed one moves a provider subagent card to/from archived. */
  async function readSubagentArchives(run: number) {
    const loader = (local ? subagentArchiveMarksLoader : null);
    if (!loader) return;
    const request = ++subagentArchiveRequest;
    try {
      const marks = await loader();
      if (run !== generation || request < appliedSubagentArchiveRequest) return;
      appliedSubagentArchiveRequest = request;
      const changed = new Set<string>();
      mergeSubagentArchiveMarks(marks, changed);
      applyMarkDelta(changed);
    } catch {
      // An older server without `tasks.subagent-archives`, or a failed read: the marks stay as they were.
    }
  }


  function hasRunningProviderSubagent(id: string): boolean {
    return subagentsByParent.get(id)?.some(({ status }) => status === "running") ?? false;
  }

  function hasUnreadProviderSubagent(id: string): boolean {
    return subagentsByParent.get(id)?.some((subagent) => {
      if (subagent.status === "running") return false;
      const key = subagentReadKey(id, subagent);
      return !subagentArchiveMarks.has(key) && unreadMarks.has(key);
    }) ?? false;
  }

  function hasArchivedProviderSubagent(id: string): boolean {
    if (!archivedLane) return false;
    return subagentsByParent.get(id)?.some((subagent) => {
      if (subagent.status === "running") return false;
      return subagentArchiveMarks.has(subagentReadKey(id, subagent));
    }) ?? false;
  }

  function holdsSubagentParent(agent: PaseoAgent): boolean {
    return !isArchived(agent) && (hasRunningProviderSubagent(agent.id) || failsBySubagent(agent.id, agent.lastUserMessageAt) || hasUnreadProviderSubagent(agent.id) || hasArchivedProviderSubagent(agent.id));
  }

  /** Provider subagent cards need their parent even when no agent list holds it. */
  function syncSubagentParents() {
    let members = sourceMembers.get(SUBAGENT_KEY);
    if (!members) sourceMembers.set(SUBAGENT_KEY, members = new Set());
    for (const id of [...members]) {
      const entry = entries.get(id);
      if (entry && holdsSubagentParent(entry.agent)) continue;
      members.delete(id);
      dropIfUnreferenced(id);
    }
    let failureBudget = FAILED_SUBAGENT_PARENTS_FETCHED;
    for (const [id, subagents] of subagentsByParent) {
      const running = hasRunningProviderSubagent(id);
      const unread = hasUnreadProviderSubagent(id);
      const archivedSub = hasArchivedProviderSubagent(id);
      if (!running && !unread && !archivedSub && !subagents.some(({ status }) => status === "failed")) continue;

      const entry = entries.get(id);
      if (entry) {
        if (holdsSubagentParent(entry.agent)) members.add(id);
        continue;
      }
      if (subagentParentsAsked.has(id) || subagentParentReads.has(id)) continue;
      if (!running) {
        if (failureBudget <= 0) continue;
        failureBudget -= 1;
      }
      subagentParentsAsked.add(id);
      fetchSubagentParent(id, generation);
    }
  }

  /** Keep the refreshed parent only while its current subagents need it. */
  function fetchSubagentParent(id: string, run: number, owedAttempt?: number) {
    const pending = subagentParentReads.get(id);
    if (pending) {
      pending.again = true;
      return;
    }
    const asked = recordClock;
    subagentParentReads.set(id, { asked, again: false });
    void performanceLog.measure("agents.refresh.subagentParent", () => api.agents.ref(id).refresh()).then((result) => {
      if (run !== generation) return;
      // Its record changed (archived and taken off, prompted) while the read was out: that state stands.
      // With no record left (news of it came, and nothing kept it), the next poll asks again.
      if (changedSince(id, asked)) {
        finish();
        if (!entries.has(id) && subagentsByParent.has(id)) subagentParentsAsked.delete(id);
        else endChasesIfIdle(id);
        return;
      }
      clearParentRetry(`provider-parent:${id}`);
      const members = sourceMembers.get(SUBAGENT_KEY);
      if (!result || !holdsSubagentParent(result.agent)) {
        if (members?.delete(id)) dropIfUnreferenced(id);
      } else {
        members?.add(id);
        updateRecord(result.agent, result.project ?? null);
      }
      if (resetChases(id)) {
        subagentParentReads.delete(id);
        fetchSubagentParent(id, run, 0);
        return;
      }
      finish();
    }, (caught: unknown) => {
      if (run !== generation) return;
      // A poll skips a parent the previous read already put on the board.
      finish();
      if (owedAttempt !== undefined && !changedSince(id, asked)) {
        retryParentRead(id, `provider-parent:${id}`, caught, owedAttempt, () => {
          if (!changedSince(id, asked) && subagentsByParent.has(id)) fetchSubagentParent(id, run, owedAttempt + 1);
        });
        return;
      }
      subagentParentsAsked.delete(id);
      endChasesIfIdle(id);
    });

    function finish() {
      const reread = subagentParentReads.get(id)?.again;
      subagentParentReads.delete(id);
      if (reread && changedSince(id, asked) && sourceMembers.get(SUBAGENT_KEY)?.has(id)) fetchSubagentParent(id, run);
    }
  }

  function requestModelCatalog(provider: string, run: number) {
    modelRequests.add(provider);
    void providerCatalog(api, provider).then((catalog) => {
      if (run !== generation) return;
      batchUpdates(() => {
        modelCatalogs.set(provider, catalog);
        for (const [id, entry] of entries) {
          if (entry.agent.provider !== provider) continue;
          const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
          const project = projectFor(entry, workspace, projects);
          const projectId = workspace?.projectId ?? project?.projectId ?? null;
          const base = buildBaseCard(entry, workspace, project, colorNames, catalog, projectId ? projectIcons.get(projectId) : undefined);
          baseCards.set(id, base);
          refreshFinalCard(id);
          for (const child of childrenByParent.get(id) ?? []) refreshFinalCard(child);
        }
        notify();
      });
    }).catch((caught: unknown) => {
      if (run === generation) subscriptionError(caught);
    });
  }

  function activeOptions(filter: PaseoAgentListOptions["filter"]): PaseoAgentListOptions {
    return { filter, subscribe: {} };
  }

  function waitingOptions(): PaseoAgentListOptions {
    return { filter: WAITING_FILTER, sort: WAITING_SORT, subscribe: {} };
  }

  /**
   * A one-shot agent read. A subscribe is opened by `openAgentSubscription`,
   * which keeps the inclusive list owed. Here the host gate is asked once
   * more without the flag, so a later page still lands.
   */
  async function listAgents(metric: typeof agentListReads[number], options: PaseoAgentListOptions): Promise<PaseoAgentListResult> {
    const asked = generation;
    try {
      const result = await performanceLog.measure(metric, () => api.agents.list(options));
      if (options.filter?.includeBackground && asked === generation) backgroundProven = true;
      return result;
    } catch (caught) {
      if (options.subscribe || !options.filter?.includeBackground || !isBackgroundWorkspacesGate(caught)) throw caught;
      // Once an inclusive list landed, a page without the flag would follow an inclusive cursor with fewer records.
      if (backgroundProven) throw caught;
      const filter = withoutBackground(options.filter);
      return await performanceLog.measure("agents.list.retry", () => api.agents.list({ ...options, filter }));
    }
  }

  /** A list's pages after the first, from its cursor. Stops once `alive` is false. */
  /** `until`: the list is read only as far as the first page holding an agent it matches (the waiting list's end). */
  function readAgentPages(metric: "agents.list.historyPage" | "agents.list.subscriptionPage", options: PaseoAgentListOptions, cursor: string | null | undefined, alive: () => boolean, until?: (agent: PaseoAgent) => boolean): Promise<PageRead<PaseoAgentListResult["entries"][number]>> {
    return readPages(cursor, alive, async (next) => {
      const result = await listAgents(metric, { filter: options.filter, ...(options.sort ? { sort: options.sort } : null), page: { limit: LIST_PAGE_SIZE, cursor: next } });
      const ended = until !== undefined && result.entries.some(({ agent }) => until(agent));
      return { entries: result.entries, pageInfo: ended ? { hasMore: false, nextCursor: null } : result.pageInfo };
    });
  }

  /**
   * Past the waiting agents in Paseo's status order: a settled agent the
   * daemon counts no work for, and that asks nothing ahead of them (a
   * request, an unread failure: `getAgentStatusPriority`).
   */
  function pastWaiting(agent: PaseoAgent): boolean {
    if (waitingCount(agent) > 0) return false;
    const asks = (agent.pendingPermissions?.length ?? 0) > 0 || agent.attentionReason === "permission" || (Boolean(agent.requiresAttention) && agent.attentionReason === "error");
    return !asks;
  }

  /** `refreshed`: a refresh's list (`observeOwned`'s `replace`), told of its first snapshot, which keeps the done pages. */
  async function openAgentSubscription(key: string, options: PaseoAgentListOptions, run: Run, refreshed?: (snapshot: PaseoAgentListResult) => void): Promise<Landing> {
    try {
      const result = await performanceLog.measure(refreshed ? "agents.list.resubscribe" : "agents.list.subscribe", () => api.agents.list(options));
      if (!isCurrent(run)) {
        await result.subscription?.release();
        return "stale";
      }
      // The host answered the inclusive list: it has the feature, whether or not a later page reads.
      if (options.filter?.includeBackground) backgroundProven = true;
      let first = refreshed !== undefined;
      let receivedSnapshot = false;
      const land = (list: PaseoAgentListResult, liveIds?: ReadonlySet<string>) => {
        if (options.filter?.includeBackground) backgroundProven = true;
        replaceAgentSnapshot(key, list, first, liveIds);
        if (key === DONE_SUBSCRIPTION && receivedSnapshot && historyConsumers > 0) startHistoryScan(undefined, true);
        receivedSnapshot = true;
        if (!first) return;
        first = false;
        refreshed?.(list);
      };
      const landing = await observeOwned(key, result, run,
        (snapshot, live, landed, gate) => {
          const list = snapshot as PaseoAgentListResult;
          // The done list pages on its own (`loadMoreDone`); every other list is
          // the whole of what it filters, and its snapshot only the first page
          // (200 at most). Its members land once every page has, so an agent on
          // a later page is not dropped for a moment.
          if (key === DONE_SUBSCRIPTION || !list.pageInfo?.hasMore || (key === WAITING_KEY && list.entries.some(({ agent }) => pastWaiting(agent)))) {
            land(list);
            listComplete(key);
            return;
          }
          const liveIds = new Set<string>();
          const asked = recordClock;
          const watching = agentListUpdates.get(key) ?? new Set<Set<string>>();
          agentListUpdates.set(key, watching);
          watching.add(liveIds);
          const until = key === WAITING_KEY ? pastWaiting : undefined;
          return readAgentPages("agents.list.subscriptionPage", options, list.pageInfo.nextCursor, live, until).then(async (read): Promise<Landing> => {
            if (read.kind === "stale" || !(await gate.whenLandable()) || !gate.landable()) {
              watching.delete(liveIds);
              return "stale";
            }
            watching.delete(liveIds);
            // A page that cannot be read keeps the members the list had, lands the
            // first page, and says the list is incomplete.
            const entries = read.kind === "failed" ? list.entries : [...list.entries, ...read.entries];
            if (read.kind === "failed") for (const id of sourceMembers.get(key) ?? []) liveIds.add(id);
            // Changed anywhere while the pages were read (archived and removed, a read by id, another
            // list adding it to this one): its current record decides, not the list's older copy.
            for (const entry of entries) if (changedSince(entry.agent.id, asked)) liveIds.add(entry.agent.id);
            for (const id of sourceMembers.get(key) ?? []) if (changedSince(id, asked)) liveIds.add(id);
            land({ ...list, entries, pageInfo: { ...list.pageInfo, nextCursor: null, hasMore: false } }, liveIds);
            landed(read.kind === "failed" ? "failed" : "landed");
            if (read.kind === "failed") {
              listPageFailed(key, read.error);
              return "failed";
            }
            listComplete(key);
            return "landed";
          });
        },
        (message) => {
          performanceLog.count("agents.update");
          applyAgentUpdate(key, message as AgentUpdateEnvelope);
        },
        refreshed !== undefined);
      // The inclusive list is serving: the fallback, if this replaced one, is paid.
      if (options.filter?.includeBackground && landing === "landed") backgroundFallbacks.delete(key);
      // A first list whose subscription failed (its ready rejected) is not
      // still loading: mark it loaded, so the board leaves its skeleton and a
      // refresh, which reads only loaded lists again, retries it.
      if (landing === "failed") firstListFailed(key);
      return landing;
    } catch (caught) {
      if (!isCurrent(run)) return "stale";
      if (isBackgroundWorkspacesGate(caught) && options.filter?.includeBackground) {
        // A list already serving stays, including one opened without the flag.
        // Replacing it on every retry would redraw the board on a host that never advertises the feature.
        if (servingList(key)) return "failed";
        if (backgroundProven) {
          // The store keeps the last inclusive list until one lands again: a
          // list without the flag would drop the background children and move
          // their parents. Not loading any more, and owed to recovery.
          markActiveListReady(key);
          if (key === DONE_SUBSCRIPTION) doneListLanded();
          notify();
          oweList(key);
          return "failed";
        }
        const landing = await openAgentSubscription(key, { ...options, filter: withoutBackground(options.filter) }, run, refreshed);
        if (landing !== "stale" && isCurrent(run) && servingList(key)) rememberBackgroundFallback(key);
        return landing;
      }
      // A failed list must not hold the board on its skeleton.
      markActiveListReady(key);
      if (key === DONE_SUBSCRIPTION) doneListLanded();
      subscriptionError(caught);
      // A refresh's failure leaves the old list live; a first list's leaves none.
      if (refreshed === undefined || !subscriptions.has(key)) oweList(key);
      return "failed";
    }
  }

  /**
   * A workspace's new state. The daemon sends one whenever a workspace's
   * activity changes (an agent in it starts or stops), mostly with nothing a
   * card or the board's lists show: the board hears of it only when a card or
   * what the board reads of a workspace changed.
   */
  function updateWorkspace(workspace: PaseoWorkspace) {
    performanceLog.count("workspaces.update");
    const previous = workspaces.get(workspace.id);
    workspaces.set(workspace.id, workspace);
    knownGoneWorkspaces.delete(workspace.id);
    workspaceStamps.set(workspace.id, ++recordClock);
    if (workspace.archivingAt) workspaceArchiveTimes.set(workspace.id, workspace.archivingAt);
    else workspaceArchiveTimes.delete(workspace.id);
    let changed = !previous || boardShapeOf(previous) !== boardShapeOf(workspace);
    for (const [id, entry] of entries) {
      if (entry.agent.workspaceId !== workspace.id) continue;
      const project = workspace.projectId ? projects.get(workspace.projectId) : undefined;
      const base = buildBaseCard(entry, workspace, project, colorNames, modelCatalogs.get(entry.agent.provider), workspace.projectId ? projectIcons.get(workspace.projectId) : undefined);
      baseCards.set(id, base);
      if (refreshWithKin(id)) changed = true;
    }
    if (changed) notify();
  }

  /**
   * The board's own workspace subscription. It repeats the host's: the
   * daemon sends `workspace_update` once per subscription, and a plugin
   * cannot reach the host's. `workspace_update` is no session event
   * (`observeEvents`), `workspaces.subscribe` relays only this API's own
   * lists, and `useWorkspace` reads one id with no git, pull request or
   * labels, outside screens and sidebar items at that. It runs with the
   * status list to distinguish background tasks and archived workspaces.
   */
  /**
   * The whole workspace list in place of the board's: what is not on it was
   * archived, and its cards leave. A live update that landed since the
   * snapshot began wins over the list's copy of its workspace.
   */
  function applyWorkspaceList(list: readonly PaseoWorkspace[], listUpdates: ReadonlyMap<string, "upsert" | "remove">, asked: number) {
    // What the board learned of a workspace after the list was asked for
    // (its own updates, a full read to place an agent's workspace) stands.
    const liveUpdates = new Map(listUpdates);
    for (const [id, stamp] of workspaceStamps) {
      if (stamp > asked && !liveUpdates.has(id)) liveUpdates.set(id, workspaces.has(id) ? "upsert" : "remove");
    }
    batchUpdates(() => {
      workspacesReady = true;
      const next = new Set<string>();
      for (const workspace of list) {
        const live = liveUpdates.get(workspace.id);
        if (live === "remove") continue;
        next.add(workspace.id);
        if (live !== "upsert") updateWorkspace(workspace);
      }
      for (const [id, live] of liveUpdates) if (live === "upsert") next.add(id);
      workspacesListed = true;
      // Gone, per this complete list: the workspaces the board held that it
      // leaves out, and those of agents the board knew before it answered (a
      // workspace of an agent seen later may be newer than the list).
      for (const id of workspaces.keys()) if (!next.has(id)) knownGoneWorkspaces.add(id);
      for (const [id, entry] of entries) {
        const workspaceId = entry.agent.workspaceId;
        if (workspaceId && !next.has(workspaceId) && (agentSeenAt.get(id) ?? Number.POSITIVE_INFINITY) <= asked) knownGoneWorkspaces.add(workspaceId);
      }
      for (const id of next) knownGoneWorkspaces.delete(id);
      const removedIds = new Set([...workspaces.keys()].filter((id) => !next.has(id)));
      for (const id of removedIds) workspaces.delete(id);
      // Gone from the list, or never in it: archived, and its cards leave.
      for (const [id, entry] of entries) {
        if (!entry.agent.workspaceId || next.has(entry.agent.workspaceId)) continue;
        if (removedIds.has(entry.agent.workspaceId)) {
          const project = projectFor(entry, undefined, projects);
          baseCards.set(id, buildBaseCard(entry, undefined, project, colorNames, modelCatalogs.get(entry.agent.provider), project ? projectIcons.get(project.projectId) : undefined));
        }
        refreshWithKin(id);
      }
      notify();
    });
  }

  /** The workspace list's pages after the first, from its cursor. Stops once `alive` is false. */
  function readWorkspacePages(cursor: string | null | undefined, alive: () => boolean, includeBackground = true): Promise<PageRead<PaseoWorkspace>> {
    return readPages(cursor, alive, async (next) => {
      const result = await performanceLog.measure("workspaces.list", () => api.workspaces.list({ filter: includeBackground ? { includeBackground: true } : {}, page: { limit: LIST_PAGE_SIZE, cursor: next } }));
      return { entries: result.entries, pageInfo: result.pageInfo };
    });
  }

  async function startWorkspaceSubscription(run: Run, replace = false, includeBackground = true): Promise<Landing> {
    try {
      const result = await performanceLog.measure("workspaces.list", () => api.workspaces.list({ filter: includeBackground ? { includeBackground: true } : {}, subscribe: {} }));
      if (!isCurrent(run)) {
        await result.subscription?.release();
        return "stale";
      }
      // The host answered the inclusive list: a later page refused by the gate must not
      // let a list without background workspaces know them gone (`checkWorkspaces`).
      if (includeBackground) backgroundProven = true;
      const landing = await observeOwned("workspaces", result, run, (snapshot, live, landed, gate) => {
        const firstPage = snapshot as PaseoWorkspaceListResult;
        // What the board knew when the daemon answered: agents seen after may be newer than this list.
        const asked = recordClock;
        if (!firstPage.pageInfo?.hasMore) {
          if (includeBackground) backgroundProven = true;
          applyWorkspaceList(firstPage.entries, new Map(), asked);
          listComplete("workspaces");
          return;
        }
        // The daemon pages its list (200 at most), and a subscription's
        // snapshot is only the first page. Show that page now, but read a
        // workspace that is not on it as archived only once every page landed.
        // The board stays unready on a first list until then, so tasks of an
        // archived workspace never show for a moment.
        batchUpdates(() => {
          for (const workspace of firstPage.entries) updateWorkspace(workspace);
          notify();
        });
        const liveUpdates = new Map<string, "upsert" | "remove">();
        workspaceListUpdates.add(liveUpdates);
        return readWorkspacePages(firstPage.pageInfo.nextCursor, live, includeBackground).then(async (read): Promise<Landing> => {
          if (read.kind === "stale" || !(await gate.whenLandable()) || !gate.landable()) {
            workspaceListUpdates.delete(liveUpdates);
            return "stale";
          }
          workspaceListUpdates.delete(liveUpdates);
          if (read.kind === "failed") {
            // A failed read keeps what the board had: no workspace leaves on a
            // partial list. It still counts as this list's newest landing, so
            // an older snapshot cannot land over it and its waits end.
            landed("failed");
            if (!workspacesReady) {
              workspacesReady = true;
              notify();
            }
            listPageFailed("workspaces", read.error);
            checkUnplacedWorkspaces();
            return "failed";
          }
          if (includeBackground) backgroundProven = true;
          applyWorkspaceList([...firstPage.entries, ...read.entries], liveUpdates, asked);
          landed();
          listComplete("workspaces");
          return "landed";
        });
      }, (message) => {
        const envelope = message as WorkspaceUpdateEnvelope;
        if (envelope.type !== "workspace_update" || !envelope.payload) return;
        if (envelope.payload.kind === "upsert" && envelope.payload.workspace) {
          for (const liveUpdates of workspaceListUpdates) liveUpdates.set(envelope.payload.workspace.id, "upsert");
          updateWorkspace(envelope.payload.workspace);
        } else if (envelope.payload.kind === "remove" && envelope.payload.id) {
          for (const liveUpdates of workspaceListUpdates) liveUpdates.set(envelope.payload.id, "remove");
          workspaces.delete(envelope.payload.id);
          knownGoneWorkspaces.add(envelope.payload.id);
          workspaceStamps.set(envelope.payload.id, ++recordClock);
          for (const [id, entry] of entries) {
            if (entry.agent.workspaceId !== envelope.payload.id) continue;
            const base = buildBaseCard(entry, undefined, projectFor(entry, undefined, projects), colorNames, modelCatalogs.get(entry.agent.provider), undefined);
            baseCards.set(id, base);
            refreshWithKin(id);
          }
          notify();
        }
      }, replace);
      if (includeBackground && landing === "landed") backgroundFallbacks.delete("workspaces");
      if (landing === "failed") firstListFailed("workspaces");
      return landing;
    } catch (caught) {
      if (!isCurrent(run)) return "stale";
      if (includeBackground && isBackgroundWorkspacesGate(caught)) {
        // Keep a healthy plain list on older hosts, but retry it if a page is missing.
        if (servingList("workspaces") && (backgroundProven || !incompleteLists.has("workspaces"))) return "failed";
        if (backgroundProven) {
          // A list without the flag would know the background workspaces gone: keep what the board has.
          if (!workspacesReady) {
            workspacesReady = true;
            notify();
          }
          checkUnplacedWorkspaces();
          oweList("workspaces");
          return "failed";
        }
        const landing = await startWorkspaceSubscription(run, replace, false);
        if (landing !== "stale" && isCurrent(run) && servingList("workspaces")) rememberBackgroundFallback("workspaces");
        return landing;
      }
      workspacesReady = true;
      subscriptionError(caught);
      checkUnplacedWorkspaces();
      if (!replace || !subscriptions.has("workspaces")) oweList("workspaces");
      return "failed";
    }
  }

  function refreshLabelCards() {
    batchUpdates(() => {
      for (const [id, entry] of entries) {
        const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
        const project = projectFor(entry, workspace, projects);
        const projectId = workspace?.projectId ?? project?.projectId ?? null;
        baseCards.set(id, buildBaseCard(entry, workspace, project, colorNames, modelCatalogs.get(entry.agent.provider), projectId ? projectIcons.get(projectId) : undefined));
        refreshFinalCard(id);
      }
      notify();
    });
  }

  function labelEntryFor(label: LabelDefinition): [string, TaskLabel] | null {
    const name = normalizeLabelName(label.name);
    const key = name.toLowerCase();
    if (!key) return null;
    return [key, { name, color: LABEL_COLORS[label.color] ?? fallbackLabelColor(name) }];
  }

  function applyLabelDefinitions(labels: LabelDefinition[]) {
    const next = new Map<string, TaskLabel>();
    for (const label of labels) {
      const pair = labelEntryFor(label);
      if (pair) next.set(pair[0], pair[1]);
    }
    let changed = next.size !== colorNames.size;
    if (!changed) {
      for (const [key, entry] of next) {
        const existing = colorNames.get(key);
        if (!existing || existing.name !== entry.name || existing.color !== entry.color) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    colorNames.clear();
    for (const [key, entry] of next) colorNames.set(key, entry);
    refreshLabelCards();
  }

  async function startLabelSubscription(run: Run, replace = false): Promise<Landing> {
    const labelApi = api.workspaces as unknown as OptionalLabelsApi;
    if (typeof labelApi.listLabels !== "function") {
      if (!replace) await readLabelDefinitions(run);
      return "landed";
    }
    try {
      const result = await labelApi.listLabels({ subscribe: {} });
      if (!isCurrent(run)) {
        await result.subscription?.release();
        return "stale";
      }
      const landing = await observeOwned("labels", result, run, (snapshot, live) => {
        if (!live()) return;
        labelsReady = true;
        applyLabelDefinitions(snapshot.labels);
      }, applyLabelUpdate, replace);
      if (landing === "failed") firstListFailed("labels");
      return landing;
    } catch (caught) {
      if (!isCurrent(run)) return "stale";
      labelsReady = true;
      subscriptionError(caught);
      if (!replace || !subscriptions.has("labels")) oweList("labels");
      return "failed";
    }
  }

  /**
   * Without the host's label list, the plugin server reads the definitions
   * off the daemon, once per board; a label added or recolored meanwhile
   * shows on the next board. Without either, labels keep stand-in colors.
   */
  async function readLabelDefinitions(run: Run) {
    const loader = (local ? labelDefinitionsLoader : null);
    if (!loader) return;
    try {
      const labels = await loader();
      if (labels && isCurrent(run)) applyLabelDefinitions(labels);
    } catch {
      // The stand-in colors stay.
    }
  }

  function applyLabelUpdate(message: unknown) {
    const envelope = message as LabelUpdateEnvelope;
    if (envelope.type !== "workspace.label.update" || !envelope.payload) return;
    const { payload } = envelope;
    if (payload.kind === "upsert" && payload.label) {
      const pair = labelEntryFor(payload.label);
      if (!pair) return;
      const [key, next] = pair;
      let changed = false;
      if (payload.previousName) {
        const previousKey = labelKey(payload.previousName);
        if (previousKey && previousKey !== key && colorNames.delete(previousKey)) changed = true;
      }
      const existing = colorNames.get(key);
      if (!existing || existing.name !== next.name || existing.color !== next.color) {
        colorNames.set(key, next);
        changed = true;
      }
      if (changed) refreshLabelCards();
    } else if (payload.kind === "remove" && payload.name) {
      const key = labelKey(payload.name);
      if (key && colorNames.delete(key)) refreshLabelCards();
    }
  }

  function applyProject(project: PaseoProject) {
    const previous = projects.get(project.projectId);
    projects.set(project.projectId, project);
    if (previous?.projectIconRevision !== project.projectIconRevision) {
      const icon = projectIcons.get(project.projectId);
      // A drawn project's icon changed (or loaded before its project did): fetch the new one.
      if (icon && icon.revision !== (project.projectIconRevision ?? null)) {
        projectIcons.delete(project.projectId);
        requestProjectIcon(project.projectId);
      }
    }
    for (const [id, entry] of entries) {
      const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
      const projectId = workspace?.projectId ?? projectFor(entry, workspace, projects)?.projectId ?? null;
      if (projectId !== project.projectId) continue;
      baseCards.set(id, buildBaseCard(entry, workspace, project, colorNames, modelCatalogs.get(entry.agent.provider), projectIcons.get(project.projectId)));
      refreshFinalCard(id);
      for (const childId of childrenByParent.get(id) ?? []) refreshFinalCard(childId);
    }
    notify();
  }

  function applyProjectUpdate(update: PaseoProjectUpdate) {
    const payload = update as { kind?: string; project?: PaseoProject; projectId?: string };
    if (payload.kind === "upsert" && payload.project) applyProject(payload.project);
    else if (payload.kind === "remove" && payload.projectId) {
      const removed = projects.get(payload.projectId);
      projects.delete(payload.projectId);
      projectIcons.delete(payload.projectId);
      for (const [id, entry] of entries) {
        const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
        const matchesProject = workspace?.projectId === payload.projectId || Boolean(removed?.projectKey && entry.placement?.projectKey === removed.projectKey);
        if (!matchesProject) continue;
        baseCards.set(id, buildBaseCard(entry, workspace, undefined, colorNames, modelCatalogs.get(entry.agent.provider), undefined));
        refreshFinalCard(id);
      }
      notify();
    }
  }

  async function startProjects(run: Run) {
    const queued: Array<unknown> = [];
    let initialApplied = false;
    projectUnsubscribes.push(api.projects.subscribe((update) => {
      if (!isCurrent(run)) return;
      if (initialApplied) applyProjectUpdate(update);
      else queued.push(update);
    }));
    try {
      const result = await performanceLog.measure("projects.list", () => api.projects.list());
      if (!isCurrent(run)) return;
      batchUpdates(() => {
        for (const project of result.projects) applyProject(project);
        initialApplied = true;
        for (const update of queued) applyProjectUpdate(update as PaseoProjectUpdate);
      });
    } catch (caught) {
      if (isCurrent(run)) subscriptionError(caught);
    }
  }

  function applyProviderEntries(entries: PaseoProviderSnapshotResult["entries"]) {
    enabledProviders.clear();
    for (const entry of entries) {
      if (entry.enabled === false) continue;
      enabledProviders.set(entry.provider, entry.label ?? providerLabel(entry.provider));
    }
    notify();
  }

  /** The enabled providers, kept current; a host without the snapshot leaves the filter to the cards' providers. */
  async function startProviders(run: Run) {
    if (typeof api.providers?.snapshot !== "function") return;
    let initialApplied = false;
    if (typeof api.providers.subscribe === "function") {
      providerUnsubscribes.push(api.providers.subscribe((update) => {
        if (isCurrent(run) && initialApplied && update.entries.length > 0) applyProviderEntries(update.entries);
      }));
    }
    try {
      const result = await performanceLog.measure("providers.snapshot", () => api.providers.snapshot());
      if (!isCurrent(run)) return;
      initialApplied = true;
      applyProviderEntries(result.entries);
    } catch {
      // The cards' providers still fill the filter.
    }
  }

  function startBase() {
    const run: Run = { generation, tier: "base", tierRun: baseRun };
    statusReady = false;
    workspacesReady = false;
    workspacesListed = false;
    workspaceCheckRun = null;
    sourceMembers.set(STATUS_KEY, new Set());
    void openAgentSubscription(STATUS_KEY, activeOptions(STATUS_FILTER), run);
    waitingReady = false;
    sourceMembers.set(WAITING_KEY, new Set());
    void openAgentSubscription(WAITING_KEY, waitingOptions(), { generation, tier: "waiting", tierRun: ++waitingRun });
    void startWorkspaceSubscription({ generation, tier: "workspaces", tierRun: ++workspaceRun });
    scheduleSubagents(0);
  }

  function startAttention() {
    const run: Run = { generation, tier: "attention", tierRun: ++attentionRun };
    attentionReady = false;
    sourceMembers.set(ATTENTION_KEY, new Set());
    void openAgentSubscription(ATTENTION_KEY, activeOptions(ATTENTION_FILTER), run);
  }

  function startBoard() {
    const run: Run = { generation, tier: "board", tierRun: ++boardRun };
    labelsReady = false;
    void startLabelSubscription({ generation, tier: "labels", tierRun: ++labelsRun });
    void startProjects(run);
    void startProviders(run);
    for (const entry of entries.values()) {
      requestModelCatalogFor(entry.agent);
      requestLastTurnFor(entry.agent);
    }
    scheduleSubagents(0);
  }

  /** The done lane's list; with the archived lane it includes archived agents, which sort among the rest. */
  function doneFilter(): PaseoAgentListOptions["filter"] {
    return { statuses: ["idle", "closed"], includeBackground: true, ...(archivedAsked ? { includeArchived: true } : null) };
  }

  function historyWindowSet(): DoneWindow[] {
    const windows = [...new Set(historyWindows.values())].sort();
    return windows.length ? windows : retainedHistoryWindows;
  }

  function historyCandidate(agent: PaseoAgent, windows: readonly DoneWindow[], archived: boolean): boolean {
    if (!isDone(agent)) return false;
    // Outside the done window and on no live list, a settled failure still asks
    // for review: the scan keeps it. A task still waiting on work is the waiting list's.
    if (!isArchived(agent)) return Boolean(agent.lastError);
    if (!archived) return false;
    const now = Date.now();
    const archiveAge = now - Date.parse(agent.archivedAt!);
    const updateAge = now - Date.parse(agent.updatedAt);
    const inWindow = windows.some((window) => {
      const cutoff = doneWindowMs(window);
      return cutoff === null || archiveAge <= cutoff;
    });
    if (!inWindow) return false;
    // A loaded candidate stays owned while any view still includes it.
    if (sourceMembers.get(historyScanKey)?.has(agent.id)) return true;
    return windows.some((window) => {
      const cutoff = doneWindowMs(window);
      return cutoff !== null && archiveAge <= cutoff && updateAge > cutoff;
    });
  }

  function canSkipWindowRescan(): boolean {
    return !archivedAsked
      && currentHistoryScan !== null
      && historyScanResult === "landed"
      && refreshing === null
      && (sourceMembers.get(historyScanKey)?.size ?? 0) === 0
      && !pageErrors.has(historyScanKey);
  }

  function setHistoryWindow(owner: object, window: DoneWindow | undefined) {
    const before = historyWindowSet().join(",");
    if (window === undefined) historyWindows.delete(owner);
    else historyWindows.set(owner, window);
    if (historyWindows.size > 0) retainedHistoryWindows = [...new Set(historyWindows.values())].sort();
    retainKnownHistory();
    if (before !== historyWindowSet().join(",") && doneConsumers > 0 && !canSkipWindowRescan()) {
      const sequence = ++historyScanSequence;
      queueMicrotask(() => {
        if (sequence === historyScanSequence && historyConsumers > 0) startHistoryScan(undefined, true);
      });
    }
  }

  /** A retained record is evidence unless a later done-list remove awaits confirmation. */
  function retainKnownHistory() {
    if (historyConsumers === 0) return;
    const members = sourceMembers.get(historyScanKey) ?? new Set<string>();
    const windows = historyWindowSet();
    for (const [id, entry] of entries) {
      if (!pendingHistoryRemovals.has(id) && historyCandidate(entry.agent, windows, archivedAsked)) members.add(id);
    }
    if (members.size > 0) sourceMembers.set(historyScanKey, members);
  }

  /** Read the old tail too: archive time and a settled failure are independent of updatedAt. */
  async function scanHistory(refresh?: RefreshToken, verifyAttention = false): Promise<Landing> {
    const sequence = ++historyScanSequence;
    pendingHistoryScan = sequence;
    const pending = sourceMembers.get(historyPendingKey) ?? new Set<string>();
    for (const [id, entry] of entries) {
      if (!pendingHistoryRemovals.has(id) && isDone(entry.agent) && (!isArchived(entry.agent) || archivedAsked)) pending.add(id);
    }
    if (pending.size > 0) sourceMembers.set(historyPendingKey, pending);
    const scanGeneration = generation;
    const windows = historyWindowSet();
    const archived = archivedAsked;
    const asked = recordClock;
    const attentionAsked = snapshotArrivals.get(ATTENTION_KEY) ?? 0;
    const alive = () => sequence === historyScanSequence && scanGeneration === generation && historyConsumers > 0 && !refresh?.cancelled && archived === archivedAsked;
    // Called right after `alive()` held, so this scan is still the current one.
    const settle = (result: "landed" | "failed") => (historyScanResult = result);
    const options = { filter: { ...doneFilter(), ...(!archived ? { requiresAttention: false } : null) }, sort: DONE_SORT, page: { limit: LIST_PAGE_SIZE } };
    try {
      const first = await listAgents("agents.list.history", options);
      if (!alive()) return "stale";
      const rest = await readAgentPages("agents.list.historyPage", options, first.pageInfo?.nextCursor, alive);
      if (!alive() || rest.kind === "stale") return "stale";
      if (rest.kind === "failed") {
        pendingHistoryScan = null;
        if (archived) archivedHistoryReady = true;
        pageError(historyScanKey, rest.error);
        return settle("failed");
      }
      const previous = sourceMembers.get(historyScanKey) ?? new Set<string>();
      const held = sourceMembers.get(historyPendingKey) ?? new Set<string>();
      const next = new Set<string>();
      const apply: PaseoAgentListResult["entries"] = [];
      const scanned = [...first.entries, ...rest.entries];
      const seen = new Set(scanned.map((entry) => entry.agent.id));
      for (const entry of scanned) {
        const id = entry.agent.id;
        if (removedSince(id, asked)) {
          const current = entries.get(id)?.agent;
          // A later accepted snapshot is stronger evidence than the earlier remove.
          if (!pendingHistoryRemovals.has(id) && current && historyCandidate(current, windows, archived)) next.add(id);
          continue;
        }
        if (changedSince(id, asked)) {
          const current = entries.get(id)?.agent;
          if (current && historyCandidate(current, windows, archived)) next.add(id);
          continue;
        }
        if (!historyCandidate(entry.agent, windows, archived)) continue;
        next.add(id);
        apply.push(entry);
      }
      // Updates may move an old scan member ahead of the cursor while pages are read.
      for (const id of previous) {
        const current = entries.get(id)?.agent;
        if ((!removedSince(id, asked) || !pendingHistoryRemovals.has(id)) && changedSince(id, asked) && current && historyCandidate(current, windows, archived)) next.add(id);
      }
      const excludedAttention = new Set<string>();
      const missing = new Set([...previous].filter((id) => {
        const current = entries.get(id)?.agent;
        if (current && !archived && current.requiresAttention) {
          next.add(id);
          excludedAttention.add(id);
          return false;
        }
        return !next.has(id) && !changedSince(id, asked) && current && historyCandidate(current, windows, archived);
      }));
      for (const id of held) {
        const current = entries.get(id)?.agent;
        if (seen.has(id) || changedSince(id, asked) || !current || !isDone(current)) continue;
        if (!archived && (isArchived(current) || current.requiresAttention)) continue;
        missing.add(id);
      }
      for (const id of missing) next.add(id);
      batchUpdates(() => {
        pendingHistoryScan = null;
        sourceMembers.delete(historyPendingKey);
        if (archived) archivedHistoryReady = true;
        sourceMembers.set(historyScanKey, next);
        for (const entry of apply) landListed(DONE_SUBSCRIPTION, entry);
        for (const id of new Set([...previous, ...held])) if (!next.has(id)) dropIfUnreferenced(id);
        clearPageError(historyScanKey);
        notify();
      });
      if (missing.size === 0 && excludedAttention.size === 0) return settle("landed");
      const listOwner = refresh ?? refreshing?.token;
      const lists = listOwner?.listsReady
        ? await Promise.race([listOwner.listsReady, listOwner.cancelledSignal.then(() => null)])
        : undefined;
      if (!alive()) return "stale";
      const freshAttention = (snapshotLandings.get(ATTENTION_KEY) ?? 0) > attentionAsked && snapshotOutcomes.get(ATTENTION_KEY) === "landed";
      const attentionUncertain = !attentionReady || lists === null || lists?.some((landing) => landing !== "landed") === true || (verifyAttention && !freshAttention);
      for (const id of excludedAttention) if (attentionUncertain || !sourceMembers.get(ATTENTION_KEY)?.has(id)) missing.add(id);
      const confirmations = await Promise.all([...missing].filter((id) => entries.has(id) && !changedSince(id, asked)).map((id) => confirmHistoryAgent(id, alive)));
      if (!alive()) return "stale";
      return settle(confirmations.includes("failed") ? "failed" : "landed");
    } catch (caught) {
      if (!alive()) return "stale";
      pendingHistoryScan = null;
      if (archived) archivedHistoryReady = true;
      pageError(historyScanKey, caught);
      return settle("failed");
    }
  }

  function startHistoryScan(refresh?: RefreshToken, verifyAttention = false) {
    historyScanOwner = refresh;
    historyScanResult = null;
    currentHistoryScan = scanHistory(refresh, verifyAttention);
    for (const wake of [...historyScanWaiters]) wake();
  }

  /**
   * A scan whose result a board opening now can share: one that landed, or
   * one still running that no refresh owns (a refresh's scan ends with it
   * when it times out). Live updates and reconnects keep a landed scan
   * current while a hold keeps the lists open.
   */
  function historyScanShared(): boolean {
    if (currentHistoryScan === null) return false;
    return historyScanResult === "landed" || (historyScanResult === null && historyScanOwner === undefined);
  }

  async function waitForHistoryScan(token: RefreshToken): Promise<Landing> {
    const watchScanChange = () => {
      let wake!: () => void;
      const changed = new Promise<null>((resolve) => { wake = () => resolve(null); });
      historyScanWaiters.add(wake);
      return { changed, wake };
    };
    while (!token.cancelled && currentHistoryScan) {
      const current = currentHistoryScan;
      const { changed, wake } = watchScanChange();
      const result = await Promise.race([current, changed]);
      historyScanWaiters.delete(wake);
      if (current !== currentHistoryScan || result === null) continue;
      return result;
    }
    return "stale";
  }

  /**
   * Turn the archived lane on or off: the done list is read again with or
   * without archived agents. The cards on the board stay until it lands, so
   * the count moves once: off, the archived cards leave at once; on, they
   * come with the new list.
   */
  function setArchivedLane(on: boolean) {
    if (archivedAsked === on) return;
    archivedAsked = on;
    if (on) archivedHistoryReady = false;
    batchUpdates(() => {
      if (doneConsumers > 0 && consumers > 0) {
        doneRun += 1;
        stopSubscription(DONE_SUBSCRIPTION);
        // A page in flight belongs to the old list, and the old cursor to its filter.
        loadingDone = null;
        doneReloading = true;
        openDoneList();
      }
      if (!on || !doneReloading) showArchivedLane(on);
      if (historyConsumers > 0) startHistoryScan(undefined, true);
      notify();
    });
  }

  /** The done list arrived, or could not: the archived lane follows what was asked. */
  function doneListLanded() {
    doneReady = true;
    doneReloading = false;
    dropDoneOrphans();
    showArchivedLane(archivedAsked);
  }

  /**
   * With no done list serving, records no list holds go: one the waiting
   * list left for the done list to take (its wait ended) would stay with no
   * list to say it was archived or deleted.
   */
  function dropDoneOrphans() {
    if (servingList(DONE_SUBSCRIPTION)) return;
    for (const id of [...entries.keys()]) if (memberSetsContaining(id).length === 0) dropIfUnreferenced(id);
  }

  /** Draw the archived lane or not: the cards of archived agents and archived workspaces come or go. */
  function showArchivedLane(on: boolean) {
    if (archivedLane === on) return;
    archivedLane = on;
    for (const id of entries.keys()) refreshFinalCard(id);
    if (on) {
      for (const key of subagentArchiveMarks.keys()) {
        const parentId = key.split("/", 1)[0]!;
        if (!entries.has(parentId)) subagentParentsAsked.delete(parentId);
      }
    }
    syncSubagentParents();
    notify();
  }


  function startDone() {
    doneReady = false;
    archivedHistoryReady = false;
    sourceMembers.set(DONE_SUBSCRIPTION, new Set());
    openDoneList();
  }

  function doneListOptions(): PaseoAgentListOptions {
    return { filter: doneFilter(), sort: DONE_SORT, page: { limit: PAGE_SIZE }, subscribe: {} };
  }

  function openDoneList() {
    const run: Run = { generation, tier: "done", tierRun: ++doneRun };
    void openAgentSubscription(DONE_SUBSCRIPTION, doneListOptions(), run);
  }

  /** Stop a list, and a refresh's list that was to replace it: neither may land after this. */
  function stopSubscription(key: string) {
    const replacement = replacements.get(key);
    if (replacement) dropReplacement(key, replacement);
    const subscription = subscriptions.get(key);
    if (!subscription) return;
    subscriptions.delete(key);
    subscription.stopObserver();
    subscription.release();
    subscription.stopped?.();
    forgetArrivals(key, subscription);
  }

  function stopDone() {
    historyScanSequence += 1;
    pendingHistoryScan = null;
    currentHistoryScan = null;
    historyScanOwner = undefined;
    for (const wake of [...historyScanWaiters]) wake();
    sourceMembers.delete(historyScanKey);
    sourceMembers.delete(historyPendingKey);
    clearPageError(historyScanKey);
    doneRun += 1;
    stopSubscription(DONE_SUBSCRIPTION);
    for (const key of [...sourceMembers.keys()]) if (key === DONE_SUBSCRIPTION || key.startsWith("done-page-")) sourceMembers.delete(key);
    for (const id of [...entries.keys()]) if (memberSetsContaining(id).length === 0) dropIfUnreferenced(id);
    doneCursor = null;
    doneTailAt = null;
    loadingDone = null;
    doneListLanded();
    doneReady = false;
    notify();
  }

  /**
   * Neither a board nor the review count left: the records only the
   * attention list held go. Workspaces stay so the running count can still
   * distinguish hidden background tasks.
   */
  function stopAttention() {
    attentionRun += 1;
    stopSubscription(ATTENTION_KEY);
    listsToRecover.delete(ATTENTION_KEY);
    incompleteLists.delete(ATTENTION_KEY);
    clearPageError(ATTENTION_KEY);
    sourceMembers.delete(ATTENTION_KEY);
    attentionReady = false;
    batchUpdates(() => {
      for (const id of [...entries.keys()]) dropIfUnreferenced(id);
      for (const [id, entry] of entries) {
        const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
        baseCards.set(id, buildBaseCard(entry, workspace, undefined, colorNames, modelCatalogs.get(entry.agent.provider), undefined));
      }
      for (const id of entries.keys()) refreshFinalCard(id);
      notify();
    });
  }

  /**
   * The last board closed: back to the counts' subscriptions. Records only
   * the board listed go, and the rest lose the project details that would go
   * stale; a board opened later reads them again. The workspaces stay with
   * the status list.
   */
  function stopBoard() {
    boardRun += 1;
    labelsRun += 1;
    labelsReady = false;
    listsToRecover.delete("labels");
    turnTokenLookups.clear();
    stopSubscription("labels");
    for (const unsubscribe of projectUnsubscribes.splice(0)) unsubscribe();
    for (const unsubscribe of providerUnsubscribes.splice(0)) unsubscribe();
    enabledProviders.clear();
    projects.clear();
    colorNames.clear();
    projectIcons.clear();
    iconRequests.clear();
    batchUpdates(() => {
      for (const id of [...entries.keys()]) dropIfUnreferenced(id);
      for (const [id, entry] of entries) {
        const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
        baseCards.set(id, buildBaseCard(entry, workspace, undefined, colorNames, modelCatalogs.get(entry.agent.provider), undefined));
      }
      for (const id of entries.keys()) refreshFinalCard(id);
      notify();
    });
  }

  function stopAll() {
    cancelRefresh("superseded");
    if (recoveryTimer !== null) clearTimeout(recoveryTimer);
    recoveryTimer = null;
    recoveryAttempts = 0;
    recoveryRunning = false;
    recoveryEpoch += 1;
    incompleteLists.clear();
    listsToRecover.clear();
    backgroundFallbacks.clear();
    backgroundProven = false;
    generation += 1;
    for (const key of [...subscriptions.keys()]) stopSubscription(key);
    for (const [key, own] of [...replacements]) dropReplacement(key, own);
    for (const unsubscribe of projectUnsubscribes.splice(0)) unsubscribe();
    for (const unsubscribe of providerUnsubscribes.splice(0)) unsubscribe();
    enabledProviders.clear();
    for (const key of [...sourceMembers.keys()]) sourceMembers.delete(key);
    pendingHistoryRemovals.clear();
    entries.clear();
    agentSeenAt.clear();
    baseCards.clear();
    cards.clear();
    childrenByParent.clear();
    parentByChild.clear();
    originChildrenByParent.clear();
    originByChild.clear();
    resolvedParents.clear();
    parentReads.clear();
    queuedParents.clear();
    requestedParents.clear();
    urgentParents.clear();
    parentFollowUps.clear();
    // SDK reads outlive a board. Their slots are released only when they settle.
    workspaces.clear();
    workspaceArchiveTimes.clear();
    // What the board knew of the workspaces is of the closed board: a
    // workspace restored meanwhile must be read again, not known gone.
    knownGoneWorkspaces.clear();
    workspaceStamps.clear();
    projects.clear();
    colorNames.clear();
    modelCatalogs.clear();
    modelRequests.clear();
    projectIcons.clear();
    iconRequests.clear();
    lastTurns.clear();
    turnTokenLookups.clear();
    coldTurns.clear();
    turnErrors.clear();
    turnCosts.clear();
    lastTurnAsked.clear();
    lastTurnQueue = new Set();
    workingSince.clear();
    for (const id of goneChecks.keys()) clearGoneCheck(id);
    latestUpdates.clear();
    settledWithoutPrompt.clear();
    confirmChecks.clear();
    confirmAgain.clear();
    staleChecked.clear();
    settledAside.clear();
    for (const timer of readRetries.values()) clearTimeout(timer);
    readRetries.clear();
    requiredConfirms.clear();
    for (const held of startIdles.values()) clearTimeout(held.timer);
    startIdles.clear();
    if (subagentTimer !== null) clearTimeout(subagentTimer);
    subagentTimer = null;
    subagentDueAt = Number.POSITIVE_INFINITY;
    subagentReadingRun = null;
    if (agentMarksTimer !== null) clearTimeout(agentMarksTimer);
    agentMarksTimer = null;
    agentMarksDueAt = Number.POSITIVE_INFINITY;
    agentMarksReadingRun = null;
    syncDisconnected = false;
    subagentMarksInitialized = false;

    subagentsByParent.clear();

    subagentParentsAsked.clear();
    subagentParentReads.clear();
    latestParentReads.clear();
    chases.clear();
    subagentVersion = undefined;
    serverOrigins.clear();
    originsVersion = undefined;
    readMarks.clear();
    unreadMarks.clear();
    subagentArchiveMarks.clear();
    statusReady = false;
    waitingReady = false;
    attentionReady = false;
    workspacesReady = false;
    labelsReady = false;
    workspacesListed = false;
    workspaceCheckRun = null;
    doneCursor = null;
    doneTailAt = null;
    loadingDone = null;
    doneReady = false;
    doneReloading = false;
    archivedHistoryReady = false;
    historyError = null;
    archivedLane = archivedAsked;
    error = null;
    pageErrors.clear();
    notify();
  }

  /**
   * The workspace filter's options, the same array while none of them
   * changed: an agent update leaves the workspaces as they were, and sorting
   * them again on every snapshot was most of a snapshot's cost on a phone.
   */
  const workspaceOptionsByView = new Map<string, WorkspaceOption[]>();
  function upsertWorkspacesOptions(key: string, visibleWorkspaceIds: ReadonlySet<string>): WorkspaceOption[] {
    const next = buildWorkspaceOptions(visibleWorkspaceIds);
    const previous = workspaceOptionsByView.get(key);
    if (previous && sameWorkspaceOptions(previous, next)) return previous;
    next.sort((a, b) => compareText(a.projectName, b.projectName) || compareText(a.name, b.name));
    workspaceOptionsByView.set(key, next);
    return next;
  }

  function buildWorkspaceOptions(visibleWorkspaceIds: ReadonlySet<string>): WorkspaceOption[] {
    return [...workspaces.values()]
      .filter((workspace) => !workspace.archivingAt && (!workspace.background || visibleWorkspaceIds.has(workspace.id)))
      .map((workspace) => {
        const project = workspace.projectId ? projects.get(workspace.projectId) : undefined;
        const icon = workspace.projectId ? projectIcons.get(workspace.projectId) : undefined;
        return {
          id: workspace.id,
          name: workspace.title?.trim() || workspace.name,
          projectId: workspace.projectId,
          projectName: workspace.projectCustomName?.trim() || workspace.projectDisplayName || (resolveTasksLanguage() === "zh" ? "无项目" : "No project"),
          projectKey: project?.projectKey || null,
          projectIcon: icon && icon.revision === (project?.projectIconRevision ?? null) ? icon.uri : null,
          folder: typeof workspace.workspaceDirectory === "string" ? pathTail(workspace.workspaceDirectory) : null,
          projectPath: project?.projectRootPath || workspace.projectRootPath || null,
        };
      });
  }

  /**
   * One `loadMoreDone` per board's options, kept across snapshots: a lane
   * compares it (`sameLaneBoard` in the desktop board), so a new one on every
   * update drew each lane's rows again.
   */
  const loadMoreFns = new Map<string, () => void>();
  function loadMoreFor(options: TasksOptions): () => void {
    const key = `${options.includeDone ? "done" : "active"}:${options.doneWindow}`;
    let load = loadMoreFns.get(key);
    if (!load) {
      load = () => { if (options.includeDone) loadMoreDone(options.doneWindow); };
      loadMoreFns.set(key, load);
    }
    return load;
  }

  function getSnapshot(options: TasksOptions): TasksHandle {
    const showArchived = options.includeDone && options.includeArchived === true && archivedAsked;
    const cacheKey = `${options.includeDone ? "done" : "active"}:${options.doneWindow}:${showArchived ? "archived" : ""}`;
    const cached = snapshotCaches.find((entry) => entry.key === cacheKey)?.snapshot;
    if (cached) return cached as TasksHandle;
    const finishSnapshot = performanceLog.begin("board.snapshot");
    const cutoff = doneWindowMs(options.doneWindow);
    const now = Date.now();
    const filteredCards: TaskCard[] = [];
    const extraProviderParents: TaskCard[] = [];
    for (const card of cards.values()) {
      if (hiddenFromLanes(card)) continue;
      if (!isHistoryLane(card.lane)) {
        filteredCards.push(card);
        continue;
      }
      let visible = options.includeDone && (card.lane !== "archived" || showArchived);
      if (visible && cutoff !== null) {
        // Done uses the card's own end: the daemon moves `updatedAt` whenever it loads the agent.
        // Archived uses the archive time, so a later touch does not count as just archived.
        const at = Date.parse(card.lane === "done" ? settledAt(card.timing) : archivedWindowAt(card));
        visible = Number.isFinite(at) && now - at <= cutoff;
      }
      if (visible) {
        filteredCards.push(card);
      } else if (card.lane !== "archived" && card.children.some((child) => {
        if (child.kind !== "provider" || !child.lane) return false;
        if (!isHistoryLane(child.lane)) return true;
        if (child.lane === "archived" && showArchived) {
          if (cutoff === null) return true;
          const at = Date.parse(child.timing?.archivedAt ?? child.timing?.updatedAt ?? "");
          return Number.isFinite(at) && now - at <= cutoff;
        }
        return false;
      })) {
        extraProviderParents.push(card);
      }
    }
    const visibleWorkspaceIds = new Set<string>();
    for (const { location } of filteredCards) if (location.workspaceId) visibleWorkspaceIds.add(location.workspaceId);
    for (const { location } of extraProviderParents) if (location.workspaceId) visibleWorkspaceIds.add(location.workspaceId);
    const workspaceOptions = upsertWorkspacesOptions(cacheKey, visibleWorkspaceIds);
    const byId = new Map(filteredCards.map((card) => [card.id, card]));
    // Hidden descendants still need their actual cards for Stop and nested task details.
    for (const card of byId.values()) {
      for (const child of card.children) {
        if (byId.has(child.id)) continue;
        const hidden = cards.get(child.id);
        if (hidden && isBackground(hidden)) byId.set(hidden.id, hidden);
      }
    }
    const lanes = {} as Record<LaneId, LaneModel>;
    LANE_ORDER.forEach((lane) => {
      const laneCards = filteredCards.filter((card) => card.lane === lane);
      laneCards.sort(laneCompare(lane));
      const tailOld = cutoff !== null && doneTailAt !== null && Number.isFinite(Date.parse(doneTailAt)) && now - Date.parse(doneTailAt) > cutoff;
      const paged = lane === "done" ? options.includeDone : lane === "archived" && showArchived;
      const initialLoading = paged && (!doneReady || (lane === "archived" && (doneReloading || !archivedHistoryReady)));
      lanes[lane] = {
        id: lane,
        cards: laneCards,
        hasMore: paged && Boolean(doneCursor) && !tailOld,
        // Search can hide every loaded card; paging must not replace that empty list with skeletons.
        initialLoading,
        loading: initialLoading || (paged && loadingDone !== null),
      };
    });
    // Every enabled provider, then any other a card was run with (one disabled since).
    const providersById = new Map<string, string>(enabledProviders);
    // Every label Paseo defines or a live workspace carries, then any other on a card (deduped by daemon key).
    const labelsByKey = new Map<string, TaskLabel>(colorNames);
    for (const { id } of workspaceOptions) {
      for (const rawName of workspaces.get(id)?.labels ?? []) {
        const name = normalizeLabelName(rawName);
        const key = name.toLowerCase();
        if (key && !labelsByKey.has(key)) labelsByKey.set(key, { name, color: fallbackLabelColor(name) });
      }
    }
    for (const card of [...filteredCards, ...extraProviderParents]) {
      if (!providersById.has(card.provider)) providersById.set(card.provider, card.providerLabel);
      for (const label of card.labels) {
        const key = labelKey(label.name);
        if (key && !labelsByKey.has(key)) labelsByKey.set(key, label);
      }
    }
    const counts: BoardCounts = {
      needsInput: lanes.needs_input.cards.length,
      running: lanes.running.cards.length,
      waiting: lanes.waiting.cards.length,
      review: lanes.review.cards.length,
      done: lanes.done.cards.length,
      archived: lanes.archived.cards.length,
    };
    const snapshot: TasksHandle = {
      lanes,
      counts,
      byId,
      ...(extraProviderParents.length > 0 ? { extraProviderParents } : null),
      historyWindowMs: cutoff,
      showArchived,
      workspaces: workspaceOptions,
      providers: [...providersById].map(([id, label]) => ({ id, label })).sort((a, b) => compareText(a.label, b.label)),
      labels: [...labelsByKey.values()].sort((a, b) => compareText(a.name, b.name)),
      ready: statusReady && waitingReady && attentionReady && workspacesReady,
      error,
      historyBlocked: doneReloading || doneRefreshRun === doneRun,
      historyError,
      clearHistoryError,
      loadMoreSearch,
      beginHistorySearch,
      endHistorySearch,
      refresh,
      loadMoreDone: loadMoreFor(options),
      // One host's store reads its own daemon: a parent another host's card names is not its to read.
      resolveParent: (id: string, via?: TaskHost) => {
        if (!via || via.local) resolveParent(id);
      },
      refreshParent,
      refreshReads,
      refreshUnreads,
      refreshSubagentArchives,
      refreshMarks,
      requestProjectIcon,
    };
    snapshotCaches.push({ key: cacheKey, snapshot });
    finishSnapshot?.();
    return snapshot;
  }

  function getQuestionCounts(scope?: CountScope): SidebarCounts {
    const counts = getCounts(scope);
    if (!questionCountsCache || questionCountsCache.questions !== countQuestions ||
      questionCountsCache.needsInput !== counts.needsInput || questionCountsCache.running !== counts.running || questionCountsCache.waiting !== counts.waiting ||
      questionCountsCache.review !== counts.review || questionCountsCache.ready !== counts.ready || questionCountsCache.hidden !== counts.hidden) {
      questionCountsCache = { ...counts, questions: countQuestions };
    }
    return questionCountsCache;
  }

  function getCountLanes(options?: CountLanesOptions): CountLanesSnapshot {
    const showArchived = options?.showArchived === true && archivedAsked && doneConsumers > 0;
    const doneWindow = options?.doneWindow ?? "all";
    const cacheKey = `${doneConsumers > 0 ? doneWindow : "active"}:${showArchived ? "archived" : ""}`;
    const cached = countLanesCaches.find((entry) => entry.key === cacheKey)?.snapshot;
    if (cached) return cached;
    // Until both lists land the review count is unknown, not the unread
    // agents of archived workspaces: it stays hidden instead of jumping down.
    const reviewKnown = attentionReady && workspacesReady;
    const lanes = {} as Record<LaneId, LaneModel>;
    for (const id of LANE_ORDER) lanes[id] = { id, cards: [], hasMore: false, loading: false };
    const cutoff = doneWindowMs(doneWindow);
    const now = Date.now();
    const knownById = new Map<string, TaskCard>();
    const providerParents: TaskCard[] = [];
    for (const card of cards.values()) {
      if (hiddenFromLanes(card)) continue;
      if (!isHistoryLane(card.lane)) {
        knownById.set(card.id, card);
      } else if (doneConsumers > 0 && (card.lane !== "archived" || showArchived)) {
        if (cutoff === null) {
          knownById.set(card.id, card);
        } else {
          const at = Date.parse(card.lane === "done" ? settledAt(card.timing) : archivedWindowAt(card));
          if (Number.isFinite(at) && now - at <= cutoff) knownById.set(card.id, card);
        }
      }
      const inActiveLane = !isHistoryLane(card.lane) && (card.lane !== "review" || reviewKnown);
      if (inActiveLane) {
        lanes[card.lane].cards.push(card);
      } else if (card.lane !== "archived" && card.children.some((child) => child.kind === "provider")) {
        providerParents.push(card);
      }
    }
    // Match `getSnapshot`'s `byId`: traverse `knownById.values()` as it grows so
    // transitive hidden background descendants (child, grandchild, ...) are all included.
    for (const card of knownById.values()) {
      for (const child of card.children) {
        if (knownById.has(child.id)) continue;
        const hidden = cards.get(child.id);
        if (hidden && isBackground(hidden)) knownById.set(hidden.id, hidden);
      }
    }
    const snapshot: CountLanesSnapshot = { lanes, knownIds: new Set(knownById.keys()), providerParents, reviewKnown, ready: statusReady && waitingReady && workspacesReady };
    countLanesCaches.push({ key: cacheKey, snapshot });
    return snapshot;
  }

  function getCounts(scope?: CountScope): SidebarCounts {
    if (countsDirty || !countsCache || scope !== countsScope) {
      countsDirty = false;
      countsScope = scope;
      const snapshot = getCountLanes();
      const expanded = expandCountLanes(snapshot.lanes, snapshot.providerParents, snapshot.reviewKnown);
      const { counts, questions } = summarizeCountLanes(expanded, snapshot.ready, scope, countsCache);
      if (countQuestions.length !== questions.length || questions.some((card, index) => countQuestions[index] !== card)) countQuestions = questions;
      countsCache = counts;
    }
    return countsCache;
  }

  function clearHistoryError() {
    if (historyError === null) return;
    historyError = null;
    notify();
  }

  function beginHistorySearch(owner: object) {
    historySearchOwners.add(owner);
    if (!searchPages) searchPages = { cursor: doneCursor, tail: doneTailAt, keys: new Set() };
  }

  function endHistorySearch(owner: object) {
    historySearchOwners.delete(owner);
    if (historySearchOwners.size) return;
    const session = searchPages;
    if (!session) return;
    searchPages = null;
    batchUpdates(() => {
      const ids = new Set<string>();
      for (const key of session.keys) {
        for (const id of sourceMembers.get(key) ?? []) ids.add(id);
        sourceMembers.delete(key);
      }
      for (const id of ids) dropIfUnreferenced(id);
      if (session.keys.size) { doneCursor = session.cursor; doneTailAt = session.tail; }
      historyError = null;
      notify();
    });
  }

  function loadMoreSearch(current: (failed?: boolean) => boolean) {
    loadMoreDone("all", current);
  }

  function loadMoreDone(window: DoneWindow, current?: (failed?: boolean) => boolean) {
    if (loadingDone || !doneReady || doneReloading || doneRefreshRun === doneRun || !doneCursor || doneConsumers === 0) return;
    const cutoff = doneWindowMs(window);
    const tailTime = doneTailAt ? Date.parse(doneTailAt) : Number.NaN;
    if (cutoff !== null && Number.isFinite(tailTime) && Date.now() - tailTime > cutoff) return;
    const cursor = doneCursor;
    const run: Run = { generation, tier: "done", tierRun: doneRun };
    const asked = recordClock;
    const snapshotAsked = doneSnapshots;
    const request = {};
    loadingDone = request;
    notify();
    void listAgents("agents.list.loadMore", {
      filter: doneFilter(),
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: PAGE_SIZE, cursor },
    }).then((result) => {
      if (loadingDone !== request || !isCurrent(run) || (current && !current())) return;
      // The done list was read again from its first page since: this page follows the old one.
      if (doneSnapshots !== snapshotAsked) return;
      const key = `done-page-${cursor}`;
      batchUpdates(() => {
        const pageMembers = new Set<string>();
        for (const entry of matchingEntries(result)) {
          // Changed or removed while the page was read: its live state stands.
          if (changedSince(entry.agent.id, asked) || removedSince(entry.agent.id, asked)) continue;
          pageMembers.add(entry.agent.id);
          if (waitsForHeldClear(entry.agent)) continue;
          landListed(DONE_SUBSCRIPTION, entry);
        }
        sourceMembers.set(key, pageMembers);
        doneCursor = result.pageInfo.nextCursor;
        doneTailAt = result.entries.at(-1)?.agent.updatedAt ?? doneTailAt;
        if (searchPages) {
          if (current) searchPages.keys.add(key);
          else { searchPages.keys.clear(); searchPages.cursor = doneCursor; searchPages.tail = doneTailAt; }
        }
        // The page and the end of its loading in one board update: each update draws every lane again.
        loadingDone = null;
        notify();
      });
    }).catch((caught: unknown) => {
      if (loadingDone !== request) return;
      // A page of the old first page's chain failing says nothing about the list now.
      if (!isCurrent(run) || doneSnapshots !== snapshotAsked) return;
      // The client's hello flag or socket went away for a moment: the page is asked again on the next scroll, no notice.
      if (isBackgroundWorkspacesGate(caught) || isTransientConnectionLoss(caught)) return;
      if (!current) { subscriptionError(caught); return; }
      if (!current(true)) return;
      historyError = caught instanceof Error ? caught.message : String(caught);
      notify();
    }).finally(() => {
      // A subscriber may already have requested the next page during notify().
      if (loadingDone !== request || !isCurrent(run)) return;
      loadingDone = null;
      notify();
    });
  }

  /**
   * A parent off the board is read once, so its children's cards can say
   * whether it is archived. Read after the current batch: a list can bring a
   * child before its parent.
   */
  function queueParentRead(id: string) {
    // Read once; a parent with active background children is read again for
    // its record, unless it was found archived (it gets none: reading it
    // again, which refreshes the children, which queue it again, would loop).
    // An explicit refreshParent still reads it.
    const known = resolvedParents.get(id);
    if ((known && (known.archived === true || !hasActiveBackgroundChildren(id))) || parentReads.has(id)) return;
    parentReads.add(id);
    if (parentReads.size > 1) return;
    const run = generation;
    void Promise.resolve().then(() => {
      if (run !== generation) return;
      for (const parentId of parentReads) {
        if (entries.has(parentId)) continue;
        const read = latestParentReads.get(parentId);
        if (read?.pending) {
          read.childUpdated = true;
          continue;
        }
        queuedParents.add(parentId);
        // The running worker itself is hidden until its parent reaches the board.
        if (hasActiveBackgroundChildren(parentId)) urgentParents.add(parentId);
      }
      parentReads.clear();
      drainParents();
    });
  }

  function resolveParent(id: string) {
    if (resolvedParents.has(id)) return;
    queuedParents.add(id);
    requestedParents.add(id);
    drainParents();
  }

  // A remove can require a final check even after the parent has landed on the board.
  function queueParentFollowUp(id: string, attempt: number) {
    parentFollowUps.set(id, attempt);
    queuedParents.add(id);
    if (hasActiveBackgroundChildren(id)) urgentParents.add(id);
    drainParents();
  }

  /** Keep one of four slots free for running workers. Details precede history. */
  function drainParents() {
    const run = generation;
    while (activeParents < 4 && queuedParents.size) {
      const followUp = parentFollowUps.keys().next().value;
      const urgent = followUp && hasActiveBackgroundChildren(followUp) ? followUp : urgentParents.values().next().value;
      if (urgent && !hasActiveBackgroundChildren(urgent)) {
        urgentParents.delete(urgent);
        continue;
      }
      if (!urgent && activeParents >= 3) return;
      const id = urgent ?? followUp ?? requestedParents.values().next().value ?? queuedParents.values().next().value!;
      const attempt = parentFollowUps.get(id);
      const fromChild = !requestedParents.has(id) && attempt === undefined;
      // A search page may have been released while the read waited for a slot.
      const released = fromChild && !childrenByParent.has(id) && !originChildrenByParent.has(id);
      if (released || (attempt === undefined && entries.has(id)) || latestParentReads.get(id)?.pending) {
        clearQueuedParent(id);
        continue;
      }
      activeParents++;
      void refreshParent(id, attempt, fromChild ? "child" : "requested").catch((error) => {
        if (run === generation) subscriptionError(error);
      }).finally(() => {
        activeParents--;
        drainParents();
      });
    }
  }

  function refreshReads(): void {
    void readReads(generation);
  }

  function refreshUnreads(): void {
    void readUnreads(generation);
  }

  function refreshSubagentArchives(): void {
    void readSubagentArchives(generation);
  }

  function refreshMarks(scope: "all" | "agent" | "subagent" = "all"): Promise<boolean> {
    return readAllMarks(generation, scope);
  }


  /**
   * The board opened this agent in Paseo: it was seen, so its unread mark
   * goes now and on the server. The server is asked every time, as the marks
   * may not have been read yet; its marks are read again after, so a failed
   * or older server puts the mark back.
   */
  function openedAgent(id: string): void {
    const clearer = (local ? unreadClearer : null);
    if (!clearer) return;
    if (unreadMarks.delete(id)) {
      batchUpdates(() => {
        refreshFinalCard(id);
        const parent = parentByChild.get(id);
        if (parent) refreshFinalCard(parent);
        syncSubagentParents();
        notify();
      });
    }
    const run = generation;
    clearingUnreads.set(id, (clearingUnreads.get(id) ?? 0) + 1);
    const settle = () => {
      const left = (clearingUnreads.get(id) ?? 1) - 1;
      if (left > 0) clearingUnreads.set(id, left);
      else clearingUnreads.delete(id);
      if (run === generation) void readAgentMarks(run);

    };

    void Promise.resolve().then(() => clearer([id])).then(settle, settle);
  }

  function clearParentRetry(key: string) {
    cancelReadRetry(key);
    clearPageError(key);
  }

  /** A failed follow-up may be the only news of a parent no list holds. */
  function retryParentRead(id: string, key: string, caught: unknown, attempt: number, retry: () => void) {
    pageError(key, caught);
    const delay = CONFIRM_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) return endChasesIfIdle(id);
    cancelReadRetry(key);
    readRetries.set(key, setTimeout(() => {
      readRetries.delete(key);
      retry();
      endChasesIfIdle(id);
    }, delay));
  }

  function clearQueuedParent(id: string) {
    parentReads.delete(id);
    queuedParents.delete(id);
    requestedParents.delete(id);
    urgentParents.delete(id);
    parentFollowUps.delete(id);
  }

  function refreshParent(id: string, owedAttempt?: number, source: "explicit" | "child" | "requested" = "explicit"): Promise<boolean | null> {
    const fromChild = source === "child";
    clearQueuedParent(id);
    if (!resolvedParents.has(id)) resolvedParents.set(id, { title: null, archived: null });
    const run = generation;
    const asked = recordClock;
    const read = { asked, pending: true, childUpdated: false };
    latestParentReads.set(id, read);

    function rereadChangedParent() {
      // An explicit refresh needs its answer. A finished worker must give up the reserved slot.
      if (source === "explicit" || hasActiveBackgroundChildren(id)) return refreshParent(id, owedAttempt, source);
      queuedParents.add(id);
      if (owedAttempt !== undefined) parentFollowUps.set(id, owedAttempt);
      else if (fromChild) resolvedParents.delete(id);
      else requestedParents.add(id);
      return null;
    }

    return performanceLog.measure("agents.refresh.parent", () => api.agents.ref(id).refresh()).then((result) => {
      read.pending = false;
      const archived = result ? isArchived(result.agent) : null;
      if (run !== generation) return archived;
      // A later read of the parent outranks this answer.
      if (latestParentReads.get(id) !== read) return archived;
      // So does a change since: to its record (archived and taken off by a
      // gone check), or news of it the board kept no record of (an update or
      // a remove while this read was out). With no record, what it is now is
      // read again.
      if (changedSince(id, asked)) {
        if (!entries.has(id) && (!fromChild || childrenByParent.has(id) || originChildrenByParent.has(id))) {
          return rereadChangedParent();
        }
        // Releasing the last child invalidated this read. A later search must read it again.
        if (!entries.has(id)) resolvedParents.delete(id);
        endChasesIfIdle(id);
        return archived;
      }
      clearParentRetry(`parent:${id}`);
      const owed = resetChases(id);
      if (result || owedAttempt !== undefined) {
        resolvedParents.set(id, { title: result?.agent.title?.trim() || null, archived });
        if (result && !archived && hasActiveBackgroundChildren(id)) updateRecord(result.agent, result.project ?? null);
        // An active background child may have kept the previous read's record.
        if (owedAttempt !== undefined && (!result || archived) && entries.has(id)) {
          applyConfirmedAgent(id, result?.agent ?? null, result?.project ?? null);
        }
        for (const childId of linkedChildrenOf(id)) refreshFinalCard(childId);
        // Refreshing an active child queued its missing parent. This read just found it gone.
        if (!result) parentReads.delete(id);
        notify();
      }
      if (owed && run === generation && latestParentReads.get(id) === read) queueParentFollowUp(id, 0);
      return archived;
    }, (caught: unknown) => {
      read.pending = false;
      if (owedAttempt === undefined) {
        if (run === generation) {
          endChasesIfIdle(id);
          // A running child asked again while this read was in flight.
          if (latestParentReads.get(id) === read) {
            // Details ask again on every notification. Keep the failed lookup while shown.
            if (fromChild && !childrenByParent.has(id) && !originChildrenByParent.has(id)) resolvedParents.delete(id);
            if (read.childUpdated && hasActiveBackgroundChildren(id)) queueParentRead(id);
          }
        }
        throw caught;
      }
      if (run !== generation || latestParentReads.get(id) !== read) return null;
      if (changedSince(id, asked)) {
        if (!entries.has(id)) return rereadChangedParent();
        endChasesIfIdle(id);
        return null;
      }
      retryParentRead(id, `parent:${id}`, caught, owedAttempt, () => {
        if (latestParentReads.get(id) === read && !changedSince(id, asked)) queueParentFollowUp(id, owedAttempt + 1);
      });
      return null;
    });
  }

  /**
   * One project's icon: from the host's API where it has the call, else from
   * the plugin server, batched with the other projects asked for in the same
   * task (opening a filter menu asks for every project at once).
   */
  function fetchProjectIcon(projectId: string): Promise<ProjectIconData | null> {
    const iconApi = api.projects as PaseoApi["projects"] & OptionalProjectIconsApi;
    if (typeof iconApi.icon === "function") return iconApi.icon(projectId).then((result) => result.icon);
    return new Promise((resolve) => {
      if (!iconBatch) {
        const batch = new Map<string, Array<(icon: ProjectIconData | null) => void>>();
        iconBatch = batch;
        setTimeout(() => {
          if (iconBatch === batch) iconBatch = null;
          const settle = (icons: Map<string, ProjectIconData | null>) => {
            for (const [id, waiting] of batch) for (const done of waiting) done(icons.get(id) ?? null);
          };
          const loader = (local ? projectIconsLoader : null);
          if (!loader) return settle(new Map());
          // A server that cannot read the icons leaves the generated ones: an icon is not worth a board error.
          loader([...batch.keys()]).then(
            (icons) => settle(new Map((icons ?? []).map((entry) => [entry.projectId, entry.icon]))),
            () => settle(new Map()),
          );
        }, 0);
      }
      iconBatch.set(projectId, [...(iconBatch.get(projectId) ?? []), resolve]);
    });
  }

  function requestProjectIcon(projectId: string, card?: { host?: TaskHost }) {
    // Another host's card (one leaving after the host filter dropped its host): its project is that host's, unknown here.
    if (card && remoteCard(card)) return;
    const iconApi = api.projects as PaseoApi["projects"] & OptionalProjectIconsApi;
    if (typeof iconApi.icon !== "function" && !(local ? projectIconsLoader : null)) return;
    const revision = projects.get(projectId)?.projectIconRevision ?? null;
    const cached = projectIcons.get(projectId);
    if (cached?.revision === revision) return;
    const requestKey = `${projectId}:${revision ?? ""}`;
    if (iconRequests.has(requestKey)) return;
    iconRequests.add(requestKey);
    const run = generation;
    void fetchProjectIcon(projectId).then((data) => {
      iconRequests.delete(requestKey);
      if (run !== generation) return;
      // The project arrived or changed its icon meanwhile; the card asks only once, so ask again for the new revision.
      if ((projects.get(projectId)?.projectIconRevision ?? null) !== revision) {
        requestProjectIcon(projectId);
        return;
      }
      const uri = data ? `data:${data.mimeType};base64,${data.data}` : null;
      const value: ProjectIconValue = { revision, uri, color: data?.color ?? null };
      projectIcons.set(projectId, value);
      for (const [id, entry] of entries) {
        const workspace = entry.agent.workspaceId ? workspaces.get(entry.agent.workspaceId) : undefined;
        const entryProjectId = workspace?.projectId ?? projectFor(entry, workspace, projects)?.projectId ?? null;
        if (entryProjectId !== projectId) continue;
        baseCards.set(id, buildBaseCard(entry, workspace, projects.get(projectId), colorNames, modelCatalogs.get(entry.agent.provider), value));
        refreshFinalCard(id);
      }
      notify();
    }).catch((caught: unknown) => {
      iconRequests.delete(requestKey);
      if (run === generation) subscriptionError(caught);
    });
  }

  function subscribe(listener: () => void, demand: TasksDemand): () => void {
    const done = demand.board && demand.done;
    const history = done && demand.historyScan !== undefined;
    const attention = demand.board || demand.attention === true;
    listeners.add(listener);
    consumers += 1;
    if (consumers === 1) {
      generation += 1;
      startBase();
    }
    if (attention) {
      attentionConsumers += 1;
      if (attentionConsumers === 1) startAttention();
    }
    if (demand.board) {
      boardConsumers += 1;
      if (boardConsumers === 1) startBoard();
    }
    if (done) {
      doneConsumers += 1;
      if (doneConsumers === 1) startDone();
    }
    if (history) {
      historyConsumers += 1;
      if (historyConsumers === 1) {
        retainKnownHistory();
        startHistoryScan();
      } else if (demand.historyScan === "board" && !historyScanShared()) startHistoryScan(undefined, true);
    }
    return () => {
      listeners.delete(listener);
      consumers = Math.max(0, consumers - 1);
      if (history) {
        historyConsumers = Math.max(0, historyConsumers - 1);
        if (historyConsumers === 0) {
          historyScanSequence += 1;
          pendingHistoryScan = null;
          currentHistoryScan = null;
          historyScanOwner = undefined;
          for (const wake of [...historyScanWaiters]) wake();
        }
      }
      if (done) {
        doneConsumers = Math.max(0, doneConsumers - 1);
        if (doneConsumers === 0 && consumers > 0) stopDone();
      }
      if (demand.board) {
        boardConsumers = Math.max(0, boardConsumers - 1);
        if (boardConsumers === 0 && consumers > 0) stopBoard();
      }
      if (attention) {
        attentionConsumers = Math.max(0, attentionConsumers - 1);
        if (attentionConsumers === 0 && consumers > 0) stopAttention();
      }
      if (consumers === 0) stopAll();
    };
  }

  /**
   * Read the board's agent and workspace lists again, as a reconnect would,
   * without letting go of anything: each list stays live until its new one
   * lands (`observeOwned`'s `replace`), the records and the newest update
   * applied to each (`latestUpdates`) stay, so a stale snapshot is still
   * caught, and the done pages are read again (`rereadDonePages`). A tier
   * still loading its first list is left to it. Asked again meanwhile, the
   * same refresh answers.
   */
  function refresh(): Promise<TasksRefreshResult> {
    if (consumers === 0) return Promise.resolve("superseded");
    if (refreshing) return refreshing.promise;
    const finishRefresh = performanceLog.begin("board.refresh");
    let timedOut = false;
    if (error !== null) {
      // Starting a refresh does not yet complete a list whose later page failed.
      for (const key of pageErrors.keys()) if (!incompleteLists.has(key)) pageErrors.delete(key);
      error = pageErrors.values().next().value ?? null;
      notify();
    }
    let signalCancellation!: () => void;
    const cancelledSignal = new Promise<void>((resolve) => { signalCancellation = resolve; });
    const token: RefreshToken = { cancelled: false, cancelledSignal, signalCancellation };
    let timer: ReturnType<typeof setTimeout> | null = null;
    let resolve!: (result: TasksRefreshResult) => void;
    const promise = new Promise<TasksRefreshResult>((settle) => { resolve = settle; });
    const active = {
      promise,
      token,
      end(result: TasksRefreshResult) {
        if (refreshing !== active) return;
        refreshing = null;
        if (timer !== null) clearTimeout(timer);
        finishRefresh?.(result === "failed", timedOut);
        resolve(result);
      },
    };
    refreshing = active;
    const landings: Array<Promise<Landing>> = [];
    // A list lost before its first landing (a reconnect's re-subscribe failed
    // while its first pages were out) has nothing loading it any more: read it too.
    const lost = (key: string) => listsToRecover.has(key) && !subscriptions.has(key);
    if (statusReady || lost(STATUS_KEY)) {
      const run: Run = { generation, tier: "base", tierRun: ++baseRun, refresh: token };
      landings.push(openAgentSubscription(STATUS_KEY, activeOptions(STATUS_FILTER), run, () => {}));
    }
    if (waitingReady || lost(WAITING_KEY)) {
      const run: Run = { generation, tier: "waiting", tierRun: ++waitingRun, refresh: token };
      landings.push(openAgentSubscription(WAITING_KEY, waitingOptions(), run, () => {}));
    }
    // Only a workspace list that landed is read again; one still loading carries on.
    if ((statusReady && workspacesReady) || lost("workspaces")) {
      landings.push(startWorkspaceSubscription({ generation, tier: "workspaces", tierRun: ++workspaceRun, refresh: token }, true));
    }
    if (attentionConsumers > 0 && (attentionReady || lost(ATTENTION_KEY))) {
      const run: Run = { generation, tier: "attention", tierRun: ++attentionRun, refresh: token };
      landings.push(openAgentSubscription(ATTENTION_KEY, activeOptions(ATTENTION_FILTER), run, () => {}));
    }
    if (boardConsumers > 0 && typeof (api.workspaces as unknown as OptionalLabelsApi).listLabels === "function" && (labelsReady || lost("labels"))) {
      landings.push(startLabelSubscription({ generation, tier: "labels", tierRun: ++labelsRun, refresh: token }, true));
    }
    if (doneConsumers > 0 && (lost(DONE_SUBSCRIPTION) || (doneReady && !doneReloading))) {
      const run: Run = { generation, tier: "done", tierRun: ++doneRun, refresh: token };
      const pages = [...sourceMembers.keys()].filter((key) => key.startsWith("done-page-")).length;
      const session = searchPages;
      const regularPages = pages - (session?.keys.size ?? 0);
      // A page in flight belongs to the old run; the pages are read again below.
      loadingDone = null;
      doneRefreshRun = doneRun;
      notify();
      let first: PaseoAgentListResult | null = null;
      // The first page and the done generation it set, taken together as it lands: the pages after it
      // are read from its cursor and belong to it, even if a newer first page lands before they start.
      let firstGeneration = -1;
      landings.push(openAgentSubscription(DONE_SUBSCRIPTION, doneListOptions(), run, (list) => { first = list; firstGeneration = doneSnapshots; })
        .then((landing) => (landing === "landed" && first && pages > 0 ? rereadDonePages(run, first, firstGeneration, pages, session, regularPages) : landing))
        .finally(() => {
          if (doneRefreshRun === run.tierRun) { doneRefreshRun = -1; notify(); }
        }));
    }
    const listsReady = Promise.all(landings);
    token.listsReady = listsReady;
    if (historyConsumers > 0) {
      startHistoryScan(token);
    }
    scheduleSubagents(0);
    timer = setTimeout(() => {
      timer = null;
      timedOut = true;
      subscriptionError(new Error(resolveTasksLanguage() === "zh" ? "刷新任务超时" : "Refreshing tasks timed out"));
      cancelRefresh("failed");
    }, REFRESH_TIMEOUT_MS);
    // A list that lands keeps its place; one that fails leaves the old list live.
    void listsReady.then(async (results) => {
      while (!token.cancelled && historyConsumers > 0) {
        const current = currentHistoryScan;
        const result = await waitForHistoryScan(token);
        if (current !== currentHistoryScan) continue;
        results.push(result);
        break;
      }
      if (token.cancelled) return;
      active.end(results.includes("failed") ? "failed" : results.length > 0 && results.every((result) => result === "stale") ? "superseded" : "done");
    });
    return promise;
  }

  /**
   * End the refresh in flight now (timed out, or the board closed): its
   * requests are cancelled (`Run.refresh`), so nothing they hear later is
   * applied, its lists not yet landed are let go and the old ones stay, and
   * the done lane may page again. The lists that have landed stay.
   */
  function cancelRefresh(result: TasksRefreshResult) {
    const active = refreshing;
    if (!active) return;
    active.token.cancelled = true;
    active.token.signalCancellation();
    // Its scan, unless it already ended: a landed one stays shareable.
    if (historyScanOwner === active.token && historyScanResult === null) {
      historyScanSequence += 1;
      pendingHistoryScan = null;
      currentHistoryScan = null;
      historyScanOwner = undefined;
      if (archivedAsked) archivedHistoryReady = true;
    }
    for (const wake of [...historyScanWaiters]) wake();
    for (const [key, own] of [...replacements]) dropReplacement(key, own);
    doneRefreshRun = -1;
    notify();
    active.end(result);
  }

  /**
   * A warm hold is one more board consumer without a listener: the tiers'
   * ref counts do the rest, so a board mounted while a hold is up, or a hold
   * taken while a board is open, starts nothing, and the last of them to go
   * closes the board's subscriptions. One hold per reason; taking it again
   * only moves its deadline.
   */
  const holds = new Map<TasksHoldReason, WarmHold>();

  function hold(reason: TasksHoldReason, ms: number | null) {
    let held = holds.get(reason);
    if (!held) {
      const demand: TasksDemand = historyConsumers > 0 ? { ...BOARD_DEMAND, historyScan: "hold" } : BOARD_DEMAND;
      held = { release: subscribe(() => {}, demand), timer: null, historyScan: demand.historyScan !== undefined };
      holds.set(reason, held);
      heldStores.add(store);
    }
    if (historyConsumers > 0) {
      for (const existing of holds.values()) {
        if (existing.historyScan) continue;
        const release = subscribe(() => {}, { ...BOARD_DEMAND, historyScan: "hold" });
        existing.release();
        existing.release = release;
        existing.historyScan = true;
      }
    }
    if (held.timer !== null) clearTimeout(held.timer);
    held.timer = ms === null ? null : setTimeout(() => dropHold(reason), ms);
  }

  function dropHold(reason: TasksHoldReason) {
    const held = holds.get(reason);
    if (!held) return;
    holds.delete(reason);
    if (held.timer !== null) clearTimeout(held.timer);
    if (holds.size === 0) heldStores.delete(store);
    held.release();
  }

  const store: TaskStore = {
    subscribe,
    setHistoryWindow,
    hold,
    hasHold: (reason) => holds.has(reason),
    dropHolds() {
      for (const reason of [...holds.keys()]) dropHold(reason);
    },
    getSnapshot,
    getCounts,
    getQuestionCounts,
    getCountLanes,
    refresh,
    setArchivedLane,
    loadMoreDone,
    resolveParent,
    refreshParent,
    refreshReads,
    refreshUnreads,
    refreshSubagentArchives,
    refreshMarks,
    beginRemoteMarks() {
      const run = generation;
      const read = ++readRequest;
      const unread = ++unreadRequest;
      return (snapshot) => {
        if (local || run !== generation || revokedApis.has(api) || stores.get(api) !== store) return false;
        if (!snapshot.reads || !snapshot.unreads) return false;
        applyAgentMarks(read, snapshot.reads, unread, snapshot.unreads, "agent");
        return true;
      };
    },
    openedAgent,
    requestProjectIcon,
  };
  return store;
}

export function beginRemoteMarks(api: PaseoApi) {
  return getStore(api).beginRemoteMarks();
}

function getStore(given: PaseoApi): TaskStore {
  const api = baseApi(given);
  let store = stores.get(api);
  if (!store) {
    store = createStore(api);
    stores.set(api, store);
  }
  return store;
}

/**
 * All lanes, all subscriptions. The board screen calls this once.
 * `beforeRelease` runs as the board lets go, before its subscriptions could
 * close: a warm hold taken there keeps them open.
 */
export function useTasks(paseo: PaseoApi, options: TasksOptions, beforeRelease?: (paseo: PaseoApi) => void): TasksHandle {
  const store = getStore(paseo);
  const archived = options.includeDone && options.includeArchived === true;
  const windowOwner = useMemo(() => ({}), [store]);
  useLayoutEffect(() => {
    store.setHistoryWindow(windowOwner, options.includeDone ? options.doneWindow : undefined);
    return () => store.setHistoryWindow(windowOwner, undefined);
  }, [store, windowOwner, options.doneWindow, options.includeDone]);
  // Before the subscription (a layout effect runs ahead of it), so a first
  // board reads the done list once, with archived agents or without; after,
  // a switch reads it again without letting go of the board.
  useLayoutEffect(() => store.setArchivedLane(archived), [store, archived]);
  const subscribe = useMemo(() => (listener: () => void) => {
    const release = store.subscribe(listener, { board: true, done: options.includeDone, historyScan: "board" });
    return () => {
      if (stores.get(baseApi(paseo)) === store) beforeRelease?.(paseo);
      release();
    };
  }, [store, paseo, options.includeDone, beforeRelease]);
  const getSnapshot = useMemo(() => () => store.getSnapshot(options), [store, options.doneWindow, options.includeDone, options.includeArchived]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const NO_HANDLES: readonly TasksHandle[] = [];

/**
 * The same board for each of the other hosts' daemons (`markRemoteTasksApi`
 * first), one store each, as `useTasks` reads the board's own. The handles
 * come in `apis` order and keep their array while none changed.
 */
export function useHostsTasks(
  apis: readonly PaseoApi[],
  options: TasksOptions,
  beforeRelease?: (paseo: PaseoApi) => void,
  quiet?: { apis: readonly PaseoApi[]; options: TasksOptions },
): readonly TasksHandle[] {
  const stores = useMemo(() => apis.map(getStore), [apis]);
  const archived = options.includeDone && options.includeArchived === true;
  // One owner and one subscription per store for as long as the store stays:
  // a store that comes or goes (a host added, removed or reconnected)
  // touches none of the others, whose reads and scans go on.
  const [windowOwner] = useState(() => ({}));
  // The hosts in `quiet` keep their own window: a search widens only the others'.
  const quietApis = quiet?.apis ?? NO_APIS;
  const quietWindow = quiet?.options.doneWindow;
  const windowOf = useMemo(() => {
    const quietSet = new Set(quietApis);
    return (index: number) => (quietWindow !== undefined && quietSet.has(apis[index]!) ? quietWindow : options.doneWindow);
  }, [apis, quietApis, quietWindow, options.doneWindow]);
  // Each store's window is set over the last, never dropped and set again: a
  // search on the other stores leaves a quiet one's untouched, and another
  // board on the same store reads nothing anew.
  const windowed = useRef<readonly TaskStore[]>(NO_STORES);
  useLayoutEffect(() => {
    const kept = new Set(stores);
    for (const store of windowed.current) if (!kept.has(store)) store.setHistoryWindow(windowOwner, undefined);
    windowed.current = stores;
  }, [stores, windowOwner]);
  useLayoutEffect(() => () => {
    for (const store of windowed.current) store.setHistoryWindow(windowOwner, undefined);
    windowed.current = NO_STORES;
  }, [windowOwner]);
  useLayoutEffect(() => {
    stores.forEach((store, index) => store.setHistoryWindow(windowOwner, options.includeDone ? windowOf(index) : undefined));
  }, [stores, windowOwner, windowOf, options.includeDone]);
  useLayoutEffect(() => { for (const store of stores) store.setArchivedLane(archived); }, [stores, archived]);
  const hub = useState(() => ({ listener: null as (() => void) | null, owner: null as object | null, stores: NO_STORES, apis: NO_APIS, subs: new Map<TaskStore, { api: PaseoApi; release: () => void }>() }))[0];
  const subscribe = useMemo(() => {
    const sync = () => {
      if (!hub.listener) return;
      const next = new Set(hub.stores);
      for (const [store, sub] of hub.subs) {
        if (next.has(store)) continue;
        hub.subs.delete(store);
        beforeRelease?.(sub.api);
        sub.release();
      }
      hub.stores.forEach((store, index) => {
        if (!hub.subs.has(store)) hub.subs.set(store, { api: hub.apis[index]!, release: store.subscribe(() => hub.listener?.(), { board: true, done: options.includeDone, historyScan: "board" }) });
      });
    };
    const subscribe = (listener: () => void) => {
      hub.listener = listener;
      hub.owner = subscribe;
      sync();
      return () => {
        hub.listener = null;
        hub.owner = null;
        for (const [store, sub] of [...hub.subs]) {
          hub.subs.delete(store);
          beforeRelease?.(sub.api);
          sub.release();
        }
      };
    };
    return Object.assign(subscribe, { sync });
  }, [hub, options.includeDone, beforeRelease]);
  // Ahead of the subscription's own effect: a store that came is read from the
  // commit it shows in. With `includeDone` or `beforeRelease` changed too, the
  // subscription is about to be taken anew, and lets go of what it took itself.
  useLayoutEffect(() => {
    hub.stores = stores;
    hub.apis = apis;
    if (hub.owner === subscribe) subscribe.sync();
  }, [hub, stores, apis, subscribe]);
  const getSnapshot = useMemo(() => {
    let last: readonly TasksHandle[] = NO_HANDLES;
    const optionsOf = (index: number) => {
      const doneWindow = windowOf(index);
      return doneWindow === options.doneWindow ? options : { ...options, doneWindow };
    };
    return () => {
      const next = stores.map((store, index) => store.getSnapshot(optionsOf(index)));
      if (next.length === last.length && next.every((handle, index) => handle === last[index])) return last;
      last = next;
      return next;
    };
  }, [stores, windowOf, options.doneWindow, options.includeDone, options.includeArchived]); // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const NO_APIS: readonly PaseoApi[] = [];
const NO_STORES: readonly TaskStore[] = [];

/**
 * Turn the archived lane on or off from the switch itself, ahead of the
 * setting it saves: the store's change and the switch's then draw in one
 * render, where the board's layout effect (`useTasks`) would draw the board
 * a second time in the same frame.
 */
export function setTasksArchivedLane(paseo: PaseoApi, on: boolean): void {
  getStore(paseo).setArchivedLane(on);
}

/**
 * Open the board's subscriptions ahead of a board, or keep them after one:
 * a warm hold for `reason`, released `ms` from now (null: no deadline until
 * the next call). Taking a held reason again moves its deadline and sends
 * nothing.
 */
export function holdTasks(paseo: PaseoApi, reason: TasksHoldReason, ms: number | null): void {
  if (!revokedApis.has(baseApi(paseo))) getStore(paseo).hold(reason, ms);
}

/**
 * Keep an already-open store's active count subscriptions (`board: false, done: false, attention: review`)
 * alive across an in-component mode handoff (`overview` <-> compact count) without
 * upgrading a count-only store to full board subscriptions or dropping `attentionConsumers` to 0.
 */
export function holdTasksHandoff(paseo: PaseoApi, review = false): () => void {
  const store = getStore(paseo);
  return store.subscribe(() => {}, { board: false, done: false, attention: review });
}



/**
 * The board opened an agent in Paseo: drop its unread mark, so a task marked
 * unread and then looked at does not come back to review. Without a store
 * for this host the server is still told.
 */
export function openedTask(paseo: PaseoApi, agentId: string): void {
  const store = stores.get(baseApi(paseo));
  if (store) store.openedAgent(agentId);
  else void unreadClearer?.([agentId]).catch(() => {});
}

export function hasTasksHold(paseo: PaseoApi, reason: TasksHoldReason): boolean {
  return stores.get(baseApi(paseo))?.hasHold(reason) ?? false;
}

/** Drop every warm hold now (the board was turned off). Open boards keep their own subscriptions. */
export function releaseTasksHolds(): void {
  for (const store of [...heldStores]) store.dropHolds();
}

/**
 * The sidebar's counts. Alone it opens the agents in flight (running,
 * initializing, error), their workspace visibility, and with `review` the
 * unread and failed ones too; no projects, labels or model names. It counts
 * the cards an unfiltered board draws, a provider subagent's included.
 * Re-renders only when a number changes.
 */
export function useTaskCounts(
  paseo: PaseoApi,
  review: boolean,
  scope?: CountScope,
  questions = false,
  readSnapshot = true,
  beforeRelease?: (paseo: PaseoApi) => void,
): SidebarCounts {
  const store = getStore(paseo);
  const hub = useState(() => ({
    listener: null as (() => void) | null,
    paseo,
    store,
    review,
    beforeRelease,
    sub: null as { paseo: PaseoApi; store: TaskStore; review: boolean; release: () => void } | null,
  }))[0];
  const sync = useMemo(() => () => {
    if (!hub.listener) return;
    const existing = hub.sub;
    if (existing && existing.store === hub.store && existing.review === hub.review) {
      existing.paseo = hub.paseo;
      return;
    }
    // Acquire the new subscription before releasing the old one so consumers
    // never hits 0 when toggling `review` (preserving cached offline state).
    const nextRelease = hub.store.subscribe(() => hub.listener?.(), { board: false, done: false, attention: hub.review });
    hub.sub = { paseo: hub.paseo, store: hub.store, review: hub.review, release: nextRelease };
    if (existing) {
      if (existing.store !== hub.store) hub.beforeRelease?.(existing.paseo);
      existing.release();
    }
  }, [hub]);
  const subscribe = useMemo(() => (listener: () => void) => {
    hub.listener = listener;
    sync();
    return () => {
      hub.listener = null;
      if (hub.sub) {
        const prev = hub.sub;
        hub.sub = null;
        hub.beforeRelease?.(prev.paseo);
        prev.release();
      }
    };
  }, [hub, sync]);
  useLayoutEffect(() => {
    hub.paseo = paseo;
    hub.store = store;
    hub.review = review;
    hub.beforeRelease = beforeRelease;
    sync();
  }, [hub, paseo, store, review, beforeRelease, sync]);
  const getCounts = useMemo(
    () => (readSnapshot ? () => (questions ? store.getQuestionCounts(scope) : store.getCounts(scope)) : () => EMPTY_COUNTS),
    [store, scope, questions, readSnapshot],
  );
  return useSyncExternalStore(subscribe, getCounts, getCounts);
}

const EMPTY_COUNTS: SidebarCounts = { needsInput: 0, running: 0, waiting: 0, review: 0, ready: false };

/**
 * Subscribe to the active count lanes of each host in `apis` with lightweight
 * sidebar demand (`board: false, done: false, attention: review`), and project
 * them through `project` inside the external store snapshot so pure streaming
 * updates that leave the visible counts, hidden tasks and questions unchanged
 * do not re-render the caller.
 *
 * Changing `review` upgrades/downgrades each store's subscription in place by
 * acquiring the new demand before releasing the previous one, so `consumers`
 * never drops to zero and an offline host's cached cards are preserved.
 */
export function useHostsCountSummary<T>(
  apis: readonly PaseoApi[],
  review: boolean,
  project: (snapshots: readonly CountLanesSnapshot[], previous: T | null) => T,
  laneOptions?: CountLanesOptions,
  beforeRelease?: (paseo: PaseoApi) => void,
): T {
  const stores = useMemo(() => apis.map(getStore), [apis]);
  const hub = useState(() => ({
    listener: null as (() => void) | null,
    apis,
    stores,
    review,
    beforeRelease,
    subs: new Map<TaskStore, { api: PaseoApi; review: boolean; release: () => void }>(),
  }))[0];
  const sync = useMemo(() => () => {
    if (!hub.listener) return;
    const next = new Set(hub.stores);
    for (const [store, sub] of [...hub.subs]) {
      if (next.has(store)) continue;
      hub.subs.delete(store);
      hub.beforeRelease?.(sub.api);
      sub.release();
    }
    hub.stores.forEach((store, index) => {
      const api = hub.apis[index]!;
      const existing = hub.subs.get(store);
      if (existing && existing.review === hub.review) {
        existing.api = api;
        return;
      }
      // Acquire the new subscription before releasing the old one so consumers
      // never hits 0 (preserving cached state for offline hosts).
      const nextRelease = store.subscribe(() => hub.listener?.(), { board: false, done: false, attention: hub.review });
      hub.subs.set(store, { api, review: hub.review, release: nextRelease });
      existing?.release();
    });
  }, [hub]);
  const subscribe = useMemo(() => (listener: () => void) => {
    hub.listener = listener;
    sync();
    return () => {
      hub.listener = null;
      for (const [store, sub] of [...hub.subs]) {
        hub.subs.delete(store);
        hub.beforeRelease?.(sub.api);
        sub.release();
      }
    };
  }, [hub, sync]);
  useLayoutEffect(() => {
    hub.apis = apis;
    hub.stores = stores;
    hub.review = review;
    hub.beforeRelease = beforeRelease;
    sync();
  }, [hub, apis, stores, review, beforeRelease, sync]);
  const committedRef = useRef<{ value: T; hasValue: boolean }>({ value: undefined as unknown as T, hasValue: false });
  const doneWindow = laneOptions?.doneWindow;
  const showArchived = laneOptions?.showArchived;
  // Capture matching `stores` and `project` together in this closure, with
  // local memoization inside the closure, so a suspended/uncommitted render
  // never leaks its `project` into an already-committed snapshot read.
  const getSnapshot = useMemo(() => {
    const opts: CountLanesOptions | undefined = doneWindow !== undefined || showArchived !== undefined ? { doneWindow, showArchived } : undefined;
    let hasLast = false;
    let lastInputs: readonly CountLanesSnapshot[] | null = null;
    let lastValue: T = undefined as unknown as T;
    return () => {
      const snapshots = stores.map((store) => store.getCountLanes(opts));
      if (hasLast && lastInputs && lastInputs.length === snapshots.length && snapshots.every((snap, index) => snap === lastInputs![index])) {
        return lastValue;
      }
      const prev = hasLast ? lastValue : committedRef.current.hasValue ? committedRef.current.value : null;
      const next = project(snapshots, prev);
      lastInputs = snapshots;
      if (hasLast && Object.is(next, lastValue)) return lastValue;
      hasLast = true;
      lastValue = next;
      return next;
    };
  }, [stores, project, doneWindow, showArchived]);
  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useLayoutEffect(() => {
    committedRef.current = { value, hasValue: true };
  }, [value]);
  return value;
}

/** Expand active lanes with provider subagent cards from active parents and non-archived extra parents, matching `withSubagentCards`. */
export function expandCountLanes(
  lanes: Record<LaneId, LaneModel>,
  extraParents: readonly TaskCard[],
  reviewKnown: boolean,
): Record<LaneId, LaneModel> {
  const out = {} as Record<LaneId, LaneModel>;
  for (const id of LANE_ORDER) out[id] = { ...lanes[id], cards: [...lanes[id].cards] };
  const addSub = (sub: TaskCard) => {
    if (!isHistoryLane(sub.lane) && (sub.lane !== "review" || reviewKnown)) out[sub.lane].cards.push(sub);
  };
  const expand = (parent: TaskCard) => {
    if (parent.lane === "archived" || !parent.children.some((child) => child.kind === "provider")) return;
    for (const sub of subagentCardsOf(parent)) addSub(sub);
  };
  for (const id of PENDING_LANES) {
    for (const card of lanes[id].cards) expand(card);
  }
  for (const card of extraParents) expand(card);
  return out;
}

/** Clearing the filter bar leaves the subtask switch alone. */
function hasBoardFilters(filters: BoardFilters): boolean {
  return !!filters.hosts || !!filters.query.trim() || filters.workspaceIds.length > 0 || filters.providers.length > 0 || filters.labels.length > 0;
}

/**
 * Keep `previous` while visible counts and hidden cards hold. `hidden` compares
 * against clearing all filters including hosts. Treat `shown` as a shared,
 * read-only snapshot, just like the result of `filterLanes`.
 */
export function summarizeCountLanes(
  lanes: Record<LaneId, LaneModel>,
  ready: boolean,
  scope?: CountScope,
  previous?: SidebarCounts | null,
  baselineLanes: Record<LaneId, LaneModel> = lanes,
): {
  counts: SidebarCounts;
  questions: TaskCard[];
  shown: Record<LaneId, LaneModel>;
  messages: ReadonlyMap<string, string> | undefined;
} {
  const messages = scope?.firstMessage && scope.filters.query.trim() ? firstMessagesOf(lanes, scope.firstMessage) : undefined;
  const shown = scope ? filterLanes(lanes, scope.filters, messages, scope.home) : lanes;
  const questions = shown.needs_input.cards.filter((card) => card.permission?.kind === "question" || card.permission?.kind === "other").sort(laneCompare("needs_input"));
  const needsInput = shown.needs_input.cards.length;
  const running = shown.running.cards.length;
  const waiting = shown.waiting.cards.length;
  const review = shown.review.cards.length;
  let hidden: TaskCard[] | undefined = scope ? [] : undefined;
  if (scope && (baselineLanes !== lanes || hasBoardFilters(scope.filters))) {
    const baseline = filterLanes(baselineLanes, { ...scope.filters, query: "", workspaceIds: [], providers: [], labels: [], hosts: null });
    hidden = PENDING_LANES.flatMap((id) => {
      const visible = new Set(shown[id].cards.map(searchMessageKey));
      return baseline[id].cards.filter((card) => !visible.has(searchMessageKey(card)));
    });
  }
  if (
    previous &&
    previous.needsInput === needsInput &&
    previous.running === running &&
    previous.waiting === waiting &&
    previous.review === review &&
    previous.ready === ready &&
    previous.hidden?.length === hidden?.length &&
    !hidden?.some((card, index) => {
      const prior = previous.hidden?.[index];
      return !prior || hiddenListChanged(prior, card);
    })
  ) {
    return { counts: previous, questions, shown, messages };
  }
  return { counts: { needsInput, running, waiting, review, ready, ...(hidden ? { hidden } : {}) }, questions, shown, messages };
}

function firstMessagesOf(lanes: Record<LaneId, LaneModel>, read: (card: TaskCard) => string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of LANE_ORDER) {
    for (const card of lanes[id].cards) {
      const text = read(card);
      if (text !== undefined) out.set(searchMessageKey(card), text);
    }
  }
  return out;
}

/**
 * With no filters and subtasks visible, this returns the input snapshot.
 * Never mutate the returned lanes or sort their card arrays in place.
 *
 * Hidden subtasks stay on their parent's card. A running or waiting subtask keeps its
 * own card only when no visible parent lists it, even across lanes. A needs-input
 * or failed subtask keeps its card unless a parent in the same lane lists it.
 */
export function filterLanes(lanes: Record<LaneId, LaneModel>, filters: BoardFilters, firstMessages?: ReadonlyMap<string, string>, home?: string): Record<LaneId, LaneModel> {
  if (!filters.hideSubtasks && !hasBoardFilters(filters)) return lanes;
  const query = filters.query.trim().toLowerCase();
  const parentSlotKey = (card: TaskCard, parentId: string) => taskKeyOn(parentId, hostKeyOf(card));
  let mapHasScopedSubKeys: boolean | undefined;
  let collidingTaskKeys: Set<string> | undefined;
  const firstMessageFor = (card: TaskCard) => {
    if (!firstMessages) return undefined;
    const exact = firstMessages.get(searchMessageKey(card));
    if (exact !== undefined || !card.subagent) return exact;
    if (mapHasScopedSubKeys === undefined) {
      mapHasScopedSubKeys = false;
      for (const k of firstMessages.keys()) {
        if (k.includes("\u0000sub\u0000")) {
          mapHasScopedSubKeys = true;
          break;
        }
      }
    }
    if (mapHasScopedSubKeys) return undefined;
    // A legacy key can stand for a provider child only if unique across all lanes.
    if (!collidingTaskKeys) {
      const seen = new Set<string>();
      collidingTaskKeys = new Set<string>();
      for (const laneId of LANE_ORDER) {
        for (const entry of lanes[laneId].cards) {
          const key = taskKey(entry);
          if (seen.has(key)) collidingTaskKeys.add(key);
          else seen.add(key);
        }
      }
    }
    const key = taskKey(card);
    return collidingTaskKeys.has(key) ? undefined : firstMessages.get(key);
  };

  const filterLabelKeys = (() => {
    const keys = new Set(filters.labels.map(labelKey).filter(Boolean));
    return keys.size > 0 ? keys : null;
  })();
  const matches = (card: TaskCard) => {
    return inHostScope(card, filters.hosts) &&
      (!query || matchesTaskSearch(card, query, firstMessageFor(card), home)) &&
      (filters.workspaceIds.length === 0 || (card.location.workspaceId !== null && filters.workspaceIds.includes(card.location.workspaceId))) &&
      (filters.providers.length === 0 || filters.providers.includes(card.provider)) &&
      (filterLabelKeys === null || card.labels.some((label) => filterLabelKeys.has(labelKey(label.name))));
  };
  const out = {} as Record<LaneId, LaneModel>;
  if (!filters.hideSubtasks) {
    for (const id of LANE_ORDER) out[id] = { ...lanes[id], cards: lanes[id].cards.filter(matches) };
    return out;
  }
  // A provider subagent cannot be a parent, so it never shadows a real agent.
  const byHostAndId = new Map<string, TaskCard>();
  for (const id of LANE_ORDER) {
    for (const card of lanes[id].cards) if (!card.subagent) byHostAndId.set(taskKey(card), card);
  }
  const hasChild = (parent: TaskCard, id: string) => parent.children.some((child) => child.id === id);
  // A card's parent on the board: on its own host (an id is unique per daemon only).
  const parentOnBoard = (card: TaskCard, parentId: string) => byHostAndId.get(parentSlotKey(card, parentId));
  // Whether the card has a place of its own, before history folds into it.
  const shown = (card: TaskCard) => {
    if (!matches(card)) return false;
    // A detached card's former parent is history: it is a task of its own.
    if (card.parent === null || card.parent.detached) return true;
    if (!activeChild(card.status) && card.status !== "failed") return false;
    // A parent left on the board shows it as a row, or its own parent does.
    const parent = parentOnBoard(card, card.parent.id);
    if (!parent || !matches(parent) || !hasChild(parent, card.id)) return true;
    return (card.status === "needs_input" || card.status === "failed") && parent.lane !== card.lane;
  };
  // Historical links are used only for display when both cards are archived,
  // and only onto a parent card that is itself on the board: one folded into
  // its own parent's row would hide the child with it.
  const historicalRows = new Map<string, TaskChild[]>();
  const foldedHistory = new Set<string>();
  // Archived cards with a detached link, and how many of them name each card as parent.
  const linked = new Map<string, TaskCard>();
  const undecided = new Map<string, number>();
  for (const card of lanes.archived.cards) {
    if (!card.parent?.detached || card.subagent) continue;
    const key = taskKey(card);
    const parentKey = parentSlotKey(card, card.parent.id);
    linked.set(key, card);
    undecided.set(parentKey, (undecided.get(parentKey) ?? 0) + 1);
  }
  // From the leaves up, without recursion: a card is decided once all its
  // history is, and one that matching history folds into keeps its own place.
  // Cards on a cycle of links, filtered or not, are never decided and fold nowhere.
  const hosts = new Set<string>();
  const queue = [...linked.entries()].filter(([key]) => !undecided.has(key)).map(([, card]) => card);
  for (let index = 0; index < queue.length; index++) {
    const card = queue[index]!;
    const key = taskKey(card);
    const parentId = card.parent!.id;
    const parentKey = parentSlotKey(card, parentId);
    const parent = parentOnBoard(card, parentId);
    if (matches(card) && !hosts.has(key) && card.children.length === 0 && parent?.lane === "archived" && shown(parent)) {
      foldedHistory.add(key);
      hosts.add(parentKey);
      if (!hasChild(parent, card.id)) {
        const rows = historicalRows.get(parentKey) ?? [];
        rows.push({ id: card.id, title: card.title, status: card.status, provider: card.provider, modelLabel: card.modelLabel, thinkingLabel: card.thinkingLabel, modeLabel: card.modeLabel, context: card.context, lane: card.lane, timing: card.timing });
        historicalRows.set(parentKey, rows);
      }
    }
    const left = (undecided.get(parentKey) ?? 1) - 1;
    undecided.set(parentKey, left);
    const next = linked.get(parentKey);
    if (left === 0 && next) queue.push(next);
  }
  const keep = (card: TaskCard) => (card.subagent || !foldedHistory.has(taskKey(card))) && shown(card);
  for (const id of LANE_ORDER) out[id] = { ...lanes[id], cards: lanes[id].cards.filter(keep).map((card) => {
    if (card.subagent) return card;
    const rows = historicalRows.get(taskKey(card));
    return rows ? { ...card, children: [...card.children, ...rows].sort((left, right) => compareText(left.title, right.title)) } : card;
  }) };
  return out;
}
