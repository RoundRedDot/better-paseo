import { subagentReadKey } from "../../shared/subagent-read";
import type { TaskAvailability } from "../../shared/task-availability";

/**
 * The Tasks board's view model: what the data layer (`client/tasks/data/`)
 * produces and the cards, board and settings preview draw. Plain data, no
 * host objects, so a card renders the same from live agents and from the
 * samples in `sample-cards.ts`.
 *
 * Times are ISO strings as the daemon sends them; a card computes "12m 30s"
 * against its own clock so one tick does not rebuild the model.
 */

/**
 * The lanes, left to right: what needs a person first. `archived` can be
 * turned off (`board.showArchived`); a board without it draws `ACTIVE_LANE_ORDER`.
 */
export const PENDING_LANES = ["needs_input", "running", "waiting", "review"] as const;

/** The five lanes a board draws while the archived lane is off. */
export const ACTIVE_LANE_ORDER = [...PENDING_LANES, "done"] as const;

export const LANE_ORDER = [...ACTIVE_LANE_ORDER, "archived"] as const;
export type LaneId = typeof LANE_ORDER[number];

/** The lanes a board draws, left to right. */
export function boardLaneOrder(showArchived: boolean): readonly LaneId[] {
  return showArchived ? LANE_ORDER : ACTIVE_LANE_ORDER;
}

/** The lanes that page in history and share the done window: done, and archived when shown. */
export function isHistoryLane(lane: LaneId): boolean {
  return lane === "done" || lane === "archived";
}

/**
 * The status icon a card, lane header, phone tab, sidebar count and subtask
 * row draws. Mirrors Paseo's sidebar workspace indicator:
 * running ring, needs-input CircleAlert, unread green dot, failed red dot,
 * done grey dot at 30% opacity. `archived` is the board's own: the archived
 * lane's box icon.
 */
export type StatusKind = "needs_input" | "running" | "waiting" | "unread" | "failed" | "done" | "archived";

export function activeChild(status: StatusKind): boolean {
  return status === "running" || status === "waiting" || status === "needs_input";
}

/** The icon of a lane's header and phone tab. */
export const LANE_STATUS: Readonly<Record<LaneId, StatusKind>> = {
  needs_input: "needs_input",
  running: "running",
  waiting: "waiting",
  review: "unread",
  done: "done",
  archived: "archived",
};

/** `workspaceKind` of the workspace descriptor; picks the location row's leading icon. */
export type WorkspaceKind = "local_checkout" | "worktree" | "checkout" | "directory";

export interface TaskLabel {
  name: string;
  /** A resolved colour (hex) from the label definitions, or null for a neutral dot. */
  color: string | null;
}

export interface TaskLocation {
  projectId: string | null;
  projectKey: string | null;
  projectName: string | null;
  /** A `data:` URI of the project's icon, or null for the letter avatar. */
  projectIcon: string | null;
  /** The icon's theme colour (`#rrggbb`) when the server could read it; absent or null otherwise. */
  projectIconColor?: string | null;
  workspaceId: string | null;
  /** Null when equal to the project name or the task title (spec: 去重). */
  workspaceName: string | null;
  /** Raw display title (`title`, `name`, or placement name), before deduplication. */
  workspaceTitle: string | null;
  workspaceKind: WorkspaceKind | null;
  branch: string | null;
  /** Null when the workspace reports no git state. */
  git: { dirty: boolean | null; ahead: number | null; behind: number | null } | null;
  /** Last segment of `cwd`; null when equal to the project, workspace or branch name. */
  folder: string | null;
  /** Last segment of `cwd` before deduplication. */
  folderName: string | null;
  /** The full `cwd`, shown instead of the folder when `card.path` is on. */
  cwd: string;
  pullRequest: { number: number | null; title: string; url: string } | null;
}

export interface TaskTiming {
  createdAt: string;
  updatedAt: string;
  /** `activeTurn.startedAt`; the running timer counts from it. */
  turnStartedAt: string | null;
  /** `attentionTimestamp`; the needs-input timer counts from it. */
  attentionAt: string | null;
  lastUserMessageAt: string | null;
  /**
   * The latest turn's length in ms, drawn as "8m", from the plugin server's
   * record of each turn or a turn end the board saw. Null when neither has the
   * turn: `updatedAt` also moves when the daemon resumes the agent, so it
   * cannot time one.
   */
  lastTurnMs: number | null;
  /** When that turn ended; null with `lastTurnMs`. */
  lastTurnEndedAt: string | null;
  /**
   * When this card was archived, for the archived lane's order and window:
   * the agent's `archivedAt`, or its workspace's `archivingAt`. Null when
   * neither is known; that lane then uses `updatedAt`.
   */
  archivedAt?: string | null;
}

/**
 * When the card's work last ended, for the done lane's window and order and
 * the footer's "12m ago": its latest turn's end, else its latest prompt, else
 * its creation. Not `updatedAt`: the daemon moves it whenever it loads a
 * stored agent, so anything listing week-old agents would bring them back
 * as just done.
 */
export function settledAt(timing: Pick<TaskTiming, "createdAt" | "lastUserMessageAt" | "lastTurnEndedAt">): string {
  return timing.lastTurnEndedAt ?? timing.lastUserMessageAt ?? timing.createdAt;
}

export interface TaskContext {
  usedTokens: number;
  maxTokens: number;
}

export interface TaskUsage {
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  totalCostUsd: number | null;
}

export type PermissionKind = "tool" | "plan" | "question" | "mode" | "other";

export interface TaskPermissionAction {
  id: string;
  label: string;
  behavior: "allow" | "deny";
  variant: "primary" | "secondary" | "danger" | null;
}

/** The first pending permission request; `remaining` counts the others. */
export interface TaskPermission {
  requestId: string;
  kind: PermissionKind;
  title: string;
  /** The command or file the request is about, one line; null when none. A plan's is its title. */
  summary: string | null;
  /** A plan's whole text, in Markdown, for "View plan"; absent for every other request. */
  body?: string;
  questions?: import("./question-form").TaskQuestion[];
  name?: string;
  /**
   * A question's tool call in the timeline: Claude's `metadata.toolUseId`,
   * else the request id past Codex's `permission-` prefix. The question
   * dialog reads the text the agent wrote right before that row.
   */
  callId?: string;
  /** The request's own buttons; empty means draw Allow and Deny. */
  actions: TaskPermissionAction[];
  remaining: number;
}

export interface TaskParentRef {
  id: string;
  /** Null until resolved; an archived parent may be fetched with `agents.ref(id).refresh()`. */
  title: string | null;
  /** True when the parent is not on the board: archived, or outside the filters and done window. */
  missing: boolean;
  /**
   * Whether the parent is archived. False on the board; for a missing parent,
   * null until it is read (`resolveParent`). A missing parent that is not
   * archived only fell out of the loaded set (an old done task).
   */
  archived: boolean | null;
  /**
   * The parent is archived, itself ("agent") or with its workspace or
   * project ("workspace", which Paseo shows nowhere), whether it is off the
   * board or in the archived lane: the child's card tags its parent link.
   * Absent while it is not, or not known yet.
   */
  archivedAs?: "agent" | "workspace";
  /**
   * History only: the parent's archive detached this task, as the plugin
   * server inferred it (`tasks.parent-origins`), so it is a task of its own
   * and not among the parent's children. Absent for a live parent link.
   */
  detached?: true;
}

export interface TaskChild {
  id: string;
  title: string;
  status: StatusKind;
  /**
   * "provider": a subagent the provider runs inside the parent's session
   * (Claude's Agent tool), not a Paseo agent. It has no card or tab, so its
   * row opens the parent. Absent: a Paseo agent with its own card.
   */
  kind?: "agent" | "provider";
  /** A provider row's facts line, written by the provider: subagent type, model, effort, tokens. */
  subtitle?: string | null;
  /** A provider row's subagent type ("Explore"), the name its facts line opens with. */
  subagentType?: string | null;
  /** The child's own agent, for its row's mark and facts line (Paseo 0.12's subagent row). */
  provider?: string;
  modelLabel?: string | null;
  thinkingLabel?: string | null;
  modeLabel?: string | null;
  context?: TaskContext | null;
  /** The child's lane and timing, for its row's start and timer as the card footer draws them. */
  lane?: LaneId;
  timing?: TaskTiming;
  /** Provider subagent archived on the board (plugin mark, not a daemon archive). */
  archived?: "agent";
  /** The child is idle but its own subtasks or awaited work still run (`TaskCard.waitingOnSubtasks`). */
  waitingOnSubtasks?: boolean;
  /**
   * Running or waiting for input, yet Stop reaches no turn through it: its own
   * turn has ended and no Paseo descendant runs one (it waits on background
   * work, or only on attention). Its parent's Stop leaves it out.
   */
  stopless?: true;
}

export interface TaskCard {
  availability?: TaskAvailability;
  id: string;
  /** A new agent created by a Paseo schedule. */
  scheduled?: boolean;
  /** The agent's title, else a fallback such as the first prompt line or "Untitled". */
  title: string;
  lane: LaneId;
  status: StatusKind;
  /** Provider id as the daemon names it: "claude", "codex", ... */
  provider: string;
  /** Display name of the provider: "Claude". */
  providerLabel: string;
  /** Mark id for `useMarkBitmap`; null draws no brand mark. */
  providerMark: string | null;
  model: string | null;
  /** Display name from `providers.listModels`; falls back to the raw id. */
  modelLabel: string | null;
  thinkingLabel: string | null;
  modeLabel: string | null;
  location: TaskLocation;
  labels: TaskLabel[];
  timing: TaskTiming;
  context: TaskContext | null;
  usage: TaskUsage | null;
  /** `lastError`, or "Stopped manually" after a stop from the board; review and done lanes only. */
  error: string | null;
  errorProvider?: "claude";
  /** Latest known turn or provider-subagent failure, in epoch milliseconds. */
  errorOccurredAt?: number;
  /** Stopped from the board and not run since: drawn with the solid stop square. */
  stoppedManually?: boolean;
  permission: TaskPermission | null;
  parent: TaskParentRef | null;
  /** Direct children only; grandchildren unfold on the child's own card. */
  children: TaskChild[];
  /**
   * The agent has settled but a subtask still runs or waits for input, or the
   * daemon still counts work it waits on (`waitingOn`), so the task is not
   * done: the card sits in Waiting, without a running turn of its own.
   */
  waitingOnSubtasks?: boolean;
  /** Keep the parent failure visible even when the daemon supplied no error text. */
  failedWhileWaiting?: boolean;
  /** The daemon's count of pending work and agent notifications. It does not identify stop targets. */
  waitingOn?: number;
  /** Counted background work, not additional to waitingOn. */
  backgroundCount?: number;
  /** Some client reports an open tab for it (`paseo.open-agent-tab.*` is "true"). */
  openTab: boolean;
  /** Whether this agent itself can be stopped; active descendants have their own stop targets. */
  stoppable: boolean;
  /**
   * In the review lane, so Mark read shows: it clears the daemon's attention
   * and records a read mark, and the board moves the card to done until the
   * next prompt (`withReadMark`), unless something fails after the mark.
   */
  readable?: boolean;
  /** The daemon snapshot reports status "closed". */
  closed?: boolean;
  /** The snapshot positively identifies a session eligible for automatic timeline reads. */
  autoReadTimeline?: boolean;
  /**
   * In the archived lane: "agent" when the task itself is archived (Unarchive
   * brings it back), "workspace" when its workspace or project is.
   */
  archived?: "agent" | "workspace";
  /**
   * Workspace archival state for an archived task (`archived: "agent"`): `"archived"` when its
   * workspace is known archived (gone from the active list or archiving), `"unknown"` while the
   * workspace list has not settled it yet. Absent when the workspace is active or none is set.
   */
  workspaceArchiveState?: "archived" | "unknown";
  /**
   * A provider subagent's card (`withSubagentCards`), drawn from its parent's
   * row. It can be marked read but has no daemon record or tab, so it opens
   * its parent's tab. `subtitle` is the provider's facts line, opening with its `type`.
   */
  subagent?: { subtitle: string | null; type?: string | null };
  /**
   * On the all-hosts board, the host that runs it (`data/all-hosts.ts`).
   * Absent on a one-host board, where every card is the board's own host's.
   */
  host?: TaskHost;
}

/** The host a card runs on, for the all-hosts board's host pill and routing. */
export interface TaskHost {
  /** Paseo's server id for the host. */
  id: string;
  label: string;
  /** Whether this is the host that opened the board. */
  local: boolean;
  /** The borrowed host's workspace.write permission. Pre-account hosts omit it. */
  writable?: boolean;
  /** The target installation reports whether it can acknowledge agent attention. */
  pluginRead?: boolean;
  /** False while the host is not connected: its cards stay as last read. */
  online: boolean;
  activeConnection?: TaskHostConnection;
  /** How Paseo draws this host's badge (`board/host-badges.ts`); absent draws the defaults. */
  badge?: TaskHostBadge;
}

/** Matches the optional active transport information in Paseo's host summary. */
export interface TaskHostConnection {
  readonly type: "directTcp" | "directSocket" | "directPipe" | "remoteSsh" | "relay" | "routed";
  readonly address: string | null;
}

/** A host's badge as Paseo's host appearance sets it. */
export interface TaskHostBadge {
  /** One of Paseo's host colours (`HOST_COLORS`); "none" is neutral. */
  color: string;
  /** The Lucide icon Paseo draws for the host's icon. */
  glyph: string;
  /** The name and the icon, the icon alone, or no badge. */
  display: "name" | "icon" | "hidden";
}

/** Whether this task belongs to another host on the board. */
export function remoteCard(card: { host?: TaskHost }): boolean {
  return card.host !== undefined && !card.host.local;
}

/** A provider child ID is local to its parent and may be reused on retry. */
export function readKey(card: TaskCard): string {
  return card.subagent ? subagentReadKey(card.parent!.id, { id: card.id, updatedAt: card.timing.updatedAt }) : taskKey(card);
}

/**
 * Another host's archived task whose workspace is archived, missing, or still settling cannot be
 * unarchived from this board: restoring an archived or missing workspace runs through that host's plugin server.
 */
export function remoteUnarchiveBlocked(
  card: Pick<TaskCard, "host" | "archived" | "workspaceArchiveState" | "location">,
): "archived" | "missing_workspace" | "unknown" | null {
  if (!remoteCard(card) || card.archived !== "agent") return null;
  if (!card.location.workspaceId) return "missing_workspace";
  return card.workspaceArchiveState ?? null;
}

/**
 * The host part of a task's identity on the all-hosts board: another host's
 * id, or null for the board's own (and for any card of a board with one
 * host). An agent id is unique per daemon only: a task is its id on its host.
 */
export function hostKeyOf(card: { host?: TaskHost }): string | null {
  return remoteCard(card) ? card.host!.id : null;
}

/** A React key for a task's card: its host and id, so a card of another host under the same id is drawn anew (its menu and state do not carry over). */
export function taskKey(card: { id: string; host?: TaskHost }): string {
  return taskKeyOn(card.id, hostKeyOf(card));
}

/** `taskKey` of the task `agentId` on `host` (`hostKeyOf`: null for the board's own). */
export function taskKeyOn(agentId: string, host: string | null): string {
  return host === null ? agentId : `${host}\u0000${agentId}`;
}

/**
 * Search-message and search-queue identity of a card across hosts, task kinds,
 * and provider subagent parents (`parent.id` scopes a provider child ID, which
 * is only unique per parent agent).
 */
export function searchMessageKey(card: { id: string; host?: TaskHost; subagent?: unknown; parent?: { id: string } | null }): string {
  return searchMessageKeyOn(card.id, hostKeyOf(card), card.subagent ? card.parent?.id ?? "" : null);
}

/** The same card identity when a selection outlives the card object. */
export function searchMessageKeyOn(id: string, host: string | null, subagentParentId?: string | null): string {
  const base = taskKeyOn(id, host);
  return subagentParentId == null ? base : `${base}\u0000sub\u0000${subagentParentId}`;
}

/** Whether two cards (or a card and a question opened on one) are on the same host: the board's own, or the same other one. */
export function sameHost(a: { host?: TaskHost }, b: { host?: TaskHost }): boolean {
  return (remoteCard(a) ? a.host!.id : null) === (remoteCard(b) ? b.host!.id : null);
}

/** Open a card's parent through `open`, with the host of the card it is opened from on the all-hosts board: the parent runs there. */
export function openParent(card: Pick<TaskCard, "parent" | "host">, open: ((agentId: string, via?: TaskHost) => void) | undefined): void {
  if (card.parent) openOnHost(card.parent.id, card, open);
}

/**
 * Open `agentId` through `open` on the host of `card` (itself, or the card it
 * was opened from) on the all-hosts board. A provider subagent has no tab:
 * its own card opens its parent's, where Paseo lists it, judged on the card
 * pressed (the board may no longer have it by the time it opens).
 */
export function openOnHost(agentId: string, card: Pick<TaskCard, "host"> & Partial<Pick<TaskCard, "id" | "subagent" | "parent">>, open: ((agentId: string, via?: TaskHost) => void) | undefined): void {
  pressOnHost(card.subagent && card.parent && agentId === card.id ? card.parent.id : agentId, card, open);
}

/** Press `run` for `agentId` (unarchive, archive from the details), naming the host of `card` on the all-hosts board: the board judges the press by that host. */
export function pressOnHost(agentId: string, card: Pick<TaskCard, "host">, run: ((agentId: string, via?: TaskHost) => void) | undefined): void {
  if (!run) return;
  if (card.host) run(agentId, card.host);
  else run(agentId);
}

/** Reveal `agentId` (a parent, a subtask) through `reveal`, naming the host of `card`, the card it was pressed on, on the all-hosts board. */
export function revealOnHost(
  agentId: string,
  card: Pick<TaskCard, "host">,
  reveal: (agentId: string, parentId?: string, via?: TaskHost, subagentParentId?: string | null) => void,
  parentId?: string,
  subagentParentId?: string | null,
): void {
  if (subagentParentId !== undefined) reveal(agentId, parentId, card.host, subagentParentId);
  else if (card.host) reveal(agentId, parentId, card.host);
  else if (parentId !== undefined) reveal(agentId, parentId);
  else reveal(agentId);
}

/** Archive `card` through `archive`, naming its host on the all-hosts board: the press stays with the task it was drawn for. */
export function archiveOnHost(card: Pick<TaskCard, "id" | "host">, archive: ((agentId: string, scope?: "self" | "tree", via?: TaskHost) => void) | undefined, scope?: "self" | "tree"): void {
  if (!archive) return;
  if (card.host) archive(card.id, scope, card.host);
  else if (scope) archive(card.id, scope);
  else archive(card.id);
}

/**
 * Its tab opens in Paseo. An archived task does not: a plugin's `openAgent`
 * cannot pin the tab (Paseo 0.12), so the workspace drops it as soon as it
 * opens and shows another of its tabs instead. Unarchive first.
 * A provider subagent has no tab of its own: it always opens its live parent's tab.
 */
export function opensInPaseo(card: { archived?: "agent" | "workspace"; subagent?: unknown }): boolean {
  return card.archived !== "agent" || Boolean(card.subagent);
}

/** A finished task (or local provider subagent) can be archived from review or done. */
export function archivable(card: Pick<TaskCard, "lane" | "archived" | "subagent" | "host">): boolean {
  if (card.subagent && remoteCard(card)) return false;
  return !card.archived && (card.lane === "review" || card.lane === "done");
}


/** Its parent's tab opens in Paseo: an archived parent's would not, for the same reason. */
export function parentOpensInPaseo(card: { parent: TaskParentRef | null }): boolean {
  return card.parent !== null && !card.parent.archivedAs && card.parent.archived !== true;
}

/** The agent's own turn runs: in the running lane, and not only for its subtasks. */
export function turnRunning(card: { lane?: LaneId; waitingOnSubtasks?: boolean }): boolean {
  return card.lane === "running" && card.waitingOnSubtasks !== true;
}

/** One lane's cards in display order, with what the done and archived lanes still have to load. */
export interface LaneModel {
  id: LaneId;
  cards: TaskCard[];
  /** Done and archived lanes only: another page is available. */
  hasMore: boolean;
  /** The first history list is pending; later pages never set this. */
  initialLoading?: boolean;
  loading: boolean;
}

export interface BoardCounts {
  needsInput: number;
  running: number;
  waiting: number;
  review: number;
  done: number;
  archived: number;
}

/** Board filters; travel in the screen's params (string → string). */
export interface BoardFilters {
  query: string;
  workspaceIds: string[];
  providers: string[];
  labels: string[];
  hideSubtasks: boolean;
  /** The hosts picked in the host filter; absent or null shows every host on the board (`hostScope`). */
  hosts?: HostScope | null;
}

/** The hosts the host filter leaves on the board: the board's own or not, and which others by id. */
export interface HostScope {
  own: boolean;
  remote: readonly string[];
}

/** Whether a card's host is in the host filter's scope; every card is with no scope. */
export function inHostScope(card: { host?: TaskHost }, scope: HostScope | null | undefined): boolean {
  if (!scope) return true;
  const key = hostKeyOf(card);
  return key === null ? scope.own : scope.remote.includes(key);
}

export const EMPTY_FILTERS: BoardFilters = {
  query: "",
  workspaceIds: [],
  providers: [],
  labels: [],
  hideSubtasks: false,
};
