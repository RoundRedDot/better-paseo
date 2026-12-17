/**
 * A stand-in for the host's `PaseoApi`, for the Tasks board's tests.
 *
 * It keeps a table of agents, workspaces, projects and label definitions and
 * answers the calls the board makes: `agents.list` (filter, sort, page, and a
 * subscription), `agents.ref(id)` (`respondToPermission`, `refresh`),
 * `workspaces.list` (with a subscription), `projects.list`,
 * `providers.listModels` (with `providerEntries`, also `providers.snapshot`
 * and its subscription), and, when the host is new enough
 * (`withLabelsAndIcons`), `workspaces.listLabels` and `projects.icon` from
 * getpaseo/paseo#7482.
 *
 * Changing the table (`upsertAgent`, `removeAgent`, `upsertWorkspace`) pushes
 * the same `agent_update` / `workspace_update` messages a daemon does to every
 * open subscription. Every changed agent produces an upsert for matching
 * subscriptions and a remove for non-matching subscriptions, even if that
 * subscription never included the agent in its current snapshot.
 *
 * `calls` records every request, so a test can assert how many lists the board
 * opened and with what options.
 */
import type {
  PaseoAgent,
  PaseoAgentListOptions,
  PaseoAgentRespondToPermissionOptions,
  PaseoApi,
  PaseoProject,
  PaseoProviderModelsResult,
  PaseoWorkspace,
  PaseoWorkspaceListOptions,
} from "@getpaseo/client";

type Agent = PaseoAgent;
type Placement = {
  projectKey: string;
  projectName: string;
  workspaceName?: string | null;
  checkout: {
    cwd: string;
    isGit: boolean;
    currentBranch: string | null;
    remoteUrl: string | null;
    worktreeRoot: string | null;
    isPaseoOwnedWorktree: boolean;
    mainRepoRoot: string | null;
  };
};

export interface FakeLabelDefinition {
  name: string;
  color: string;
}

export interface FakeCall {
  method: string;
  input: unknown;
}

interface Observer {
  snapshot(snapshot: unknown): void;
  update(message: unknown): void;
  error?(error: unknown): void;
}

interface ListSubscription {
  id: string;
  /** A reconnect answers the pending list on the new connection, or rejects it. */
  reconnect?: (error?: Error) => void;
  observers: Set<Observer>;
  released: boolean;
  /** Messages sent before anyone subscribed, replayed to the first observer as the SDK does. */
  buffered?: unknown[];
  /** Each agent's last update since its snapshot was taken, until the daemon answers (`holdSnapshotAnswers`). */
  bootstrapping?: Map<string, unknown>;
  /** False until the daemon answered the list (`ready`). */
  answered?: boolean;
}

interface AgentSubscription extends ListSubscription {
  options: PaseoAgentListOptions;
  members: Set<string>;
  /**
   * As the daemon's `includedAgentIds`: the agents this subscription told the
   * client of (its snapshot, then each upsert). A remove goes only to a
   * subscription that holds the agent here; null (a snapshot with more pages)
   * sends every remove.
   */
  included?: Set<string> | null;
}

interface PlainSubscription extends ListSubscription {
  workspaceFilter?: PaseoWorkspaceListOptions["filter"];
}

/**
 * Send an update to a subscription's observers, or keep it for the first one
 * (`OwnedSubscriptions.observe` buffers what arrives before `subscribe`).
 */
function deliverUpdate(sub: ListSubscription, message: unknown) {
  if (sub.released) return;
  // Its snapshot already taken, the daemon keeps each agent's last update until it answers (`bufferOrEmit`).
  if (sub.bootstrapping) {
    const payload = (message as { payload?: { agent?: { id: string }; agentId?: string } }).payload;
    sub.bootstrapping.set(payload?.agent?.id ?? payload?.agentId ?? String(sub.bootstrapping.size), message);
    return;
  }
  // Before the daemon answers, its snapshot (taken when it answers) already holds this.
  if (sub.answered === false) return;
  if (sub.observers.size === 0) {
    (sub.buffered ??= []).push(message);
    return;
  }
  for (const observer of sub.observers) observer.update(message);
}

const BASE_TIME = Date.parse("2026-10-20T08:00:00.000Z");

/** An ISO time `minutes` after a fixed base, so fixtures sort predictably. */
export function at(minutes: number): string {
  return new Date(BASE_TIME + minutes * 60_000).toISOString();
}

/** An agent snapshot with sensible defaults; override anything. */
export function makeAgent(overrides: Partial<Agent> & { id: string }): Agent {
  const base = {
    provider: "claude",
    cwd: `/Users/dev/code/project-${overrides.id}`,
    workspaceId: `ws-${overrides.id}`,
    model: "claude-opus-5-5",
    thinkingOptionId: null,
    effectiveThinkingOptionId: "high",
    createdAt: at(0),
    updatedAt: at(10),
    lastUserMessageAt: at(1),
    status: "idle",
    activeTurn: null,
    capabilities: {},
    currentModeId: "default",
    availableModes: [{ id: "default", label: "Default" }],
    pendingPermissions: [],
    persistence: null,
    title: `Task ${overrides.id}`,
    labels: {},
    requiresAttention: false,
    attentionReason: null,
    attentionTimestamp: null,
    archivedAt: null,
  };
  return { ...base, ...overrides } as unknown as Agent;
}

/** A placement matching `makeAgent`'s defaults. */
export function makePlacement(agent: Agent, overrides: Partial<Placement> = {}): Placement {
  return {
    projectKey: `project-${agent.id}`,
    projectName: `project-${agent.id}`,
    workspaceName: null,
    checkout: {
      cwd: agent.cwd,
      isGit: true,
      currentBranch: "main",
      remoteUrl: null,
      worktreeRoot: agent.cwd,
      isPaseoOwnedWorktree: false,
      mainRepoRoot: null,
    },
    ...overrides,
  };
}

/** A workspace descriptor; override anything. */
export function makeWorkspace(overrides: Partial<PaseoWorkspace> & { id: string }): PaseoWorkspace {
  const base = {
    projectId: `prj-${overrides.id}`,
    projectDisplayName: `project-${overrides.id}`,
    projectRootPath: `/Users/dev/code/project-${overrides.id}`,
    workspaceDirectory: `/Users/dev/code/project-${overrides.id}`,
    projectKind: "git",
    workspaceKind: "local_checkout",
    name: "main",
    title: null,
    labels: [],
    archivingAt: null,
    status: "done",
    statusEnteredAt: null,
    activityAt: null,
    diffStat: null,
    scripts: [],
    gitRuntime: { currentBranch: "main", isDirty: false, aheadBehind: { ahead: 0, behind: 0 } },
    githubRuntime: null,
  };
  return { ...base, ...overrides } as unknown as PaseoWorkspace;
}

export interface FakeProviderEntry {
  provider: string;
  enabled?: boolean;
  label?: string;
  status?: "ready" | "loading" | "error" | "unavailable";
}

export interface FakePaseoOptions {
  agents?: Agent[];
  placements?: Record<string, Placement>;
  workspaces?: PaseoWorkspace[];
  projects?: PaseoProject[];
  /** Models per provider id. */
  models?: Record<string, PaseoProviderModelsResult["models"]>;
  /** Expose `workspaces.listLabels` and `projects.icon` (getpaseo/paseo#7482). */
  withLabelsAndIcons?: boolean;
  labels?: FakeLabelDefinition[];
  /** `data` (base64) and `mimeType` per project id. */
  projectIcons?: Record<string, { data: string; mimeType: string } | null>;
  /** The providers snapshot's entries; without them the host has no `providers.snapshot`. */
  providerEntries?: FakeProviderEntry[];
  /** Subscriptions never answer, as on a host that has not caught up after a reconnect. */
  stalled?: boolean;
  /** Workspaces archived before the test: not listed, but their agents are (the daemon keeps archived records). */
  archivedWorkspaceIds?: string[];
  /**
   * A smaller workspace page than the daemon's 200, so a test pages a short
   * list: a list, and a subscription's snapshot, hold this many, with a
   * cursor to the rest.
   */
  workspacePageSize?: number;
}

/**
 * Paseo's list page (0.15 `session.ts`): 200 when a list names no limit, the
 * protocol's maximum, and a subscription's snapshot is only its first page.
 * The fake pages the same way, so a board that reads one page as the whole
 * list fails here as it does on a busy daemon (2026-11-15: 232 workspaces).
 */
export const DAEMON_PAGE_LIMIT = 200;

function pageLimit(limit: number | undefined): number {
  if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0 || limit > DAEMON_PAGE_LIMIT)) {
    throw new Error(`page.limit must be an integer in 1..${DAEMON_PAGE_LIMIT}, got ${limit}`);
  }
  return limit ?? DAEMON_PAGE_LIMIT;
}

/** What an agent waits on, as the daemon counts it (`getAgentWaitingOn`). */
function waitingOnOf(agent: Agent): number {
  const described = agent as Agent & { waitingOn?: number; backgroundWork?: { count: number; runningCount?: number } | null };
  return described.waitingOn ?? described.backgroundWork?.runningCount ?? described.backgroundWork?.count ?? 0;
}

/**
 * The daemon's `status_priority` (`getAgentStatusPriority`, Paseo 0.21): a
 * request, an unread failure, a busy agent (a turn, or work it waits on), one
 * starting, then the rest.
 */
function statusPriority(agent: Agent): number {
  if ((agent.pendingPermissions?.length ?? 0) > 0 || agent.attentionReason === "permission") return 0;
  if (agent.requiresAttention && agent.attentionReason === "error") return 1;
  if (agent.status === "running" || waitingOnOf(agent) > 0) return 2;
  if (agent.status === "initializing") return 3;
  return 4;
}

function matches(agent: Agent, options: PaseoAgentListOptions): boolean {
  const filter = options.filter;
  if (!filter?.includeArchived && agent.archivedAt) return false;
  if (filter?.statuses && !filter.statuses.includes(agent.status)) return false;
  if (filter?.requiresAttention !== undefined && Boolean(agent.requiresAttention) !== filter.requiresAttention) {
    return false;
  }
  if (filter?.labels) {
    for (const [key, value] of Object.entries(filter.labels)) {
      if (agent.labels?.[key] !== value) return false;
    }
  }
  return true;
}

/** The daemon's workspace order: newest activity first, none last, then id. */
function compareWorkspaces(left: Pick<PaseoWorkspace, "activityAt" | "id">, right: Pick<PaseoWorkspace, "activityAt" | "id">): number {
  const leftAt = left.activityAt ? Date.parse(left.activityAt) : Number.NEGATIVE_INFINITY;
  const rightAt = right.activityAt ? Date.parse(right.activityAt) : Number.NEGATIVE_INFINITY;
  if (leftAt !== rightAt) return rightAt > leftAt ? 1 : -1;
  return left.id.localeCompare(right.id);
}

/** The cursor of a page that ends on this agent: its sort key, so the next page starts after it. */
export function keysetCursor(agent: Agent): string {
  const described = agent as Agent & { waitingOn?: number; backgroundWork?: unknown };
  return `key:${JSON.stringify({
    id: agent.id, updatedAt: agent.updatedAt, createdAt: agent.createdAt, title: agent.title, status: agent.status,
    // What `status_priority` reads, so a later page starts after this key.
    pendingPermissions: agent.pendingPermissions, attentionReason: agent.attentionReason, requiresAttention: agent.requiresAttention,
    waitingOn: described.waitingOn, backgroundWork: described.backgroundWork,
  })}`;
}

function compare(left: Agent, right: Agent, options: PaseoAgentListOptions): number {
  for (const { key, direction } of options.sort ?? [{ key: "updated_at", direction: "desc" }]) {
    const sign = direction === "asc" ? 1 : -1;
    let delta = 0;
    if (key === "updated_at") delta = Date.parse(left.updatedAt) - Date.parse(right.updatedAt);
    else if (key === "created_at") delta = Date.parse(left.createdAt) - Date.parse(right.createdAt);
    else if (key === "title") delta = (left.title ?? "").localeCompare(right.title ?? "");
    else if (key === "status_priority") delta = statusPriority(left) - statusPriority(right);
    if (delta !== 0) return sign * delta;
  }
  return left.id.localeCompare(right.id);
}

export function createFakePaseo(options: FakePaseoOptions = {}) {
  const agents = new Map<string, Agent>((options.agents ?? []).map((agent) => [agent.id, agent]));
  const placements = new Map<string, Placement>(Object.entries(options.placements ?? {}));
  const workspaces = new Map<string, PaseoWorkspace>((options.workspaces ?? []).map((ws) => [ws.id, ws]));
  /** Set by `failWorkspacePages`: every workspace list call throws it. */
  let workspacePageFailure: Error | null = null;
  /** Set by `failNextReady`: the next matching subscription's `ready` rejects. */
  const readyFailures: Array<{ match: (options: PaseoAgentListOptions) => boolean; message: string }> = [];
  /** Set by `holdPageAnswers`: a later page is read when asked but answered only once it resolves. */
  let answerGate: Promise<void> | null = null;
  /** Set by `holdWorkspaceLists`: a workspace list's first page answers only once it resolves. */
  let workspaceListGate: Promise<void> | null = null;
  /** Set by `failRefreshes`: every read by id throws it. */
  let refreshFailure: Error | null = null;
  /** Set by `holdRefreshes`: reads by id answer only once it resolves. */
  let refreshGate: Promise<void> | null = null;
  /** Set by `holdPages`: list calls past the first page wait for it. */
  let pageGate: Promise<void> | null = null;
  /** Every list call past the first page, as `<method>:<cursor>`, for tests that count them. */
  const pageCalls: string[] = [];
  async function pastFirstPage(method: string, cursor: string | undefined) {
    if (!cursor) return;
    pageCalls.push(`${method}:${cursor}`);
    if (pageGate) await pageGate;
  }
  // Without workspaces of its own, a fixture still has each agent's: Paseo
  // lists every workspace that is not archived, and an agent outside the list
  // belongs to an archived one.
  const autoWorkspaces = options.workspaces === undefined;
  const ensureWorkspace = (agent: Agent) => {
    if (!autoWorkspaces || !agent.workspaceId || workspaces.has(agent.workspaceId)) return null;
    const workspace = makeWorkspace({ id: agent.workspaceId });
    workspaces.set(workspace.id, workspace);
    return workspace;
  };
  for (const agent of agents.values()) ensureWorkspace(agent);
  /**
   * The daemon's workspace `waitingOn`: the sum over its agents that are not
   * background or archived (Paseo 0.21). Absent until one of them waits, as
   * a fixture's workspace leaves it out.
   */
  const workspaceWaiting = (workspaceId: string): number => {
    let sum = 0;
    for (const agent of agents.values()) {
      if (agent.workspaceId !== workspaceId || agent.background || agent.archivedAt) continue;
      sum += waitingOnOf(agent);
    }
    return sum;
  };
  /** The workspace with its count brought up to date; null when it did not change. */
  const withWaiting = (workspaceId: string | undefined): PaseoWorkspace | null => {
    const workspace = workspaceId ? workspaces.get(workspaceId) : undefined;
    if (!workspace) return null;
    const current = (workspace as PaseoWorkspace & { waitingOn?: number }).waitingOn;
    const next = workspaceWaiting(workspace.id);
    if ((current ?? 0) === next) return null;
    return { ...workspace, waitingOn: next } as PaseoWorkspace;
  };
  for (const workspace of [...workspaces.values()]) {
    const counted = withWaiting(workspace.id);
    if (counted) workspaces.set(counted.id, counted);
  }
  /** Archived workspaces: their records are kept, so their agents are still listed, but the workspace list leaves them out. */
  const archivedWorkspaceIds = new Set<string>(options.archivedWorkspaceIds ?? []);
  let projects = [...(options.projects ?? [])];
  const normalizeLabelName = (name: string) => name.replace(/\s+/g, " ").trim();
  const labelKey = (name: string) => normalizeLabelName(name).toLowerCase();
  const validateLabelList = (entries: readonly FakeLabelDefinition[]): FakeLabelDefinition[] => {
    const seen = new Set<string>();
    const out: FakeLabelDefinition[] = [];
    for (const entry of entries) {
      const name = normalizeLabelName(entry.name);
      if (!name) throw new Error("label_name_empty");
      const key = name.toLowerCase();
      if (seen.has(key)) throw new Error("label_name_taken");
      seen.add(key);
      out.push({ name, color: entry.color });
    }
    return out;
  };
  let labels = validateLabelList(options.labels ?? []);
  const labelGeneration = "labels-gen-1";
  let labelSeq = 0;
  let labelListFailure: Error | null = null;
  const labelSync = () => ({ mode: "snapshot" as const, generation: labelGeneration, headSeq: labelSeq, removals: [] as Array<{ name: string; seq: number }> });
  const emitWorkspaceUpsert = (workspace: PaseoWorkspace) => {
    for (const sub of workspaceSubs) {
      const payload = workspace.background && !sub.workspaceFilter?.includeBackground
        ? { subscriptionId: sub.id, kind: "remove", id: workspace.id }
        : { subscriptionId: sub.id, kind: "upsert", workspace };
      deliverUpdate(sub, { type: "workspace_update", payload });
    }
  };
  const rewriteWorkspaceLabels = (fromKey: string, to?: string) => {
    for (const workspace of [...workspaces.values()]) {
      const current = workspace.labels ?? [];
      if (!current.some((entry) => labelKey(entry) === fromKey)) continue;
      const next = current.flatMap((entry) => {
        if (labelKey(entry) !== fromKey) return [entry];
        return to ? [to] : [];
      });
      const updated: PaseoWorkspace = {
        ...workspace,
        labels: next.length > 0 ? next : undefined,
      };
      workspaces.set(updated.id, updated);
      emitWorkspaceUpsert(updated);
    }
  };
  const pushLabelChange = (
    change:
      | { kind: "upsert"; label: FakeLabelDefinition; previousName?: string }
      | { kind: "remove"; name: string },
  ) => {
    const seq = ++labelSeq;
    for (const sub of labelSubs) {
      deliverUpdate(sub, {
        type: "workspace.label.update",
        payload: { subscriptionId: sub.id, ...change, generation: labelGeneration, seq },
      });
    }
  };
  const calls: FakeCall[] = [];
  const permissionResponses: Array<{ agentId: string } & PaseoAgentRespondToPermissionOptions> = [];
  const agentSubs = new Set<AgentSubscription>();
  const workspaceSubs = new Set<PlainSubscription>();
  const labelSubs = new Set<PlainSubscription>();
  const projectSubs = new Set<(update: unknown) => void>();
  let nextId = 1;
  /** Holds the ready of subscriptions opened while it is set (`holdReady`); their snapshot is still taken when asked. */
  let readyGate: Promise<void> | null = null;
  /** `holdSnapshotAnswers`: agent lists take their snapshot at once and answer when this opens. */
  let answerGate_: { gate: Promise<void>; match: (options: PaseoAgentListOptions) => boolean } | null = null;
  /** `agents.list` calls to reject, first match first (`failNextAgentList`). */
  const listFailures: Array<{ match: (options: PaseoAgentListOptions) => boolean; message: string }> = [];

  const placementOf = (agent: Agent) => placements.get(agent.id) ?? makePlacement(agent);

  function matchesAgent(agent: Agent, listOptions: PaseoAgentListOptions): boolean {
    // As the daemon (0.16) for a client with background agents: a background agent, or one of a
    // background workspace, is listed only when the list includes background.
    if (!listOptions.filter?.includeBackground && agent.background) return false;
    if (!listOptions.filter?.includeBackground && agent.workspaceId && workspaces.get(agent.workspaceId)?.background) return false;
    // As the daemon: an agent whose workspace record is gone is not listed; one
    // of an archived workspace (its record kept, left out of the workspace list) is.
    if (!autoWorkspaces && agent.workspaceId && !workspaces.has(agent.workspaceId) && !archivedWorkspaceIds.has(agent.workspaceId)) return false;
    return matches(agent, listOptions);
  }

  /**
   * A page as the daemon answers it: a keyset cursor (the sort key of the
   * page's last entry), so a later page starts after that key in the list
   * as it is now. An offset cursor would hide what happens when the list
   * shifts between pages (an agent added at the top).
   */
  function page(listOptions: PaseoAgentListOptions) {
    const sorted = [...agents.values()].filter((agent) => matchesAgent(agent, listOptions)).sort((a, b) => compare(a, b, listOptions));
    const after = listOptions.page?.cursor ? JSON.parse(listOptions.page.cursor.slice("key:".length)) as Agent : null;
    const rest = after ? sorted.filter((agent) => compare(agent, after, listOptions) > 0) : sorted;
    const limit = pageLimit(listOptions.page?.limit);
    const slice = rest.slice(0, limit);
    const last = slice.at(-1);
    const next = rest.length > limit && last ? keysetCursor(last) : null;
    return {
      entries: slice.map((agent) => ({ agent, project: placementOf(agent) })),
      pageInfo: { nextCursor: next, prevCursor: null, hasMore: next !== null },
    };
  }

  function matchingAgentIds(options: PaseoAgentListOptions) {
    return new Set([...agents.values()].filter((agent) => matchesAgent(agent, options)).map((agent) => agent.id));
  }

  function makeSubscription<T>(sub: PlainSubscription | AgentSubscription, snapshot: () => T, onRelease: () => void) {
    // As the SDK (`OwnedSubscriptions.observe`): the snapshot is the daemon's
    // answer, taken when it answers (one socket, so it comes after everything
    // the daemon sent before it and before everything after); messages sent
    // before it are dropped, as it already holds them. Each observer gets it
    // as it subscribes (or when it comes, if it subscribed first): the very
    // object `ready` resolves with.
    let answered: (T & { subscriptionId: string }) | null = null;
    sub.answered = false;
    // Under `holdSnapshotAnswers`, an agent list's snapshot is taken now and answered later, as the daemon does.
    const bootstrap = "members" in sub && answerGate_?.match(sub.options) ? answerGate_.gate : null;
    const taken = bootstrap ? snapshot() : null;
    if (bootstrap) sub.bootstrapping = new Map();
    const ready = new Promise<T & { subscriptionId: string }>((resolve, reject) => {
      const answer = (list: T) => {
        sub.answered = true;
        sub.buffered = [];
        answered = { ...list, subscriptionId: sub.id };
        if ("members" in sub) sub.included = includedOf(answered);
        for (const observer of sub.observers) observer.snapshot(answered);
        const pending = sub.bootstrapping;
        sub.bootstrapping = undefined;
        if (pending) flushBootstrapped(sub as AgentSubscription, answered, pending);
        resolve(answered);
      };
      sub.reconnect = (error) => {
        // OwnedSubscriptions drops the old connection's snapshot and updates.
        sub.bootstrapping = undefined;
        if (error) return reject(error);
        if ("members" in sub) sub.members = matchingAgentIds(sub.options);
        answer(snapshot());
      };
      if (options.stalled) return;
      void (bootstrap ?? readyGate ?? Promise.resolve()).then(() => {
        if (!sub.answered && !sub.released) answer(taken ?? snapshot());
      }).catch(reject);
    });
    return {
      get subscriptionId() {
        return sub.released ? null : sub.id;
      },
      ready,
      subscribe(observer: Observer) {
        sub.observers.add(observer);
        if (answered) observer.snapshot(answered);
        const buffered = sub.buffered ?? [];
        sub.buffered = [];
        for (const message of buffered) observer.update(message);
        return () => sub.observers.delete(observer);
      },
      async release() {
        sub.released = true;
        sub.observers.clear();
        onRelease();
      },
    };
  }

  function failResubscribe(sub: ListSubscription, message: string, drop: () => void) {
    const error = new Error(message);
    sub.reconnect!(error);
    for (const observer of [...sub.observers]) observer.error?.(error);
    sub.released = true;
    sub.observers.clear();
    drop();
  }

  /**
   * The updates kept while a snapshot waited for its answer, sent after it as
   * the daemon's `flushBootstrapped` does: an upsert older than the
   * snapshot's copy is dropped, and a remove goes only for an agent the
   * snapshot told of (unless it had more pages).
   */
  function flushBootstrapped(sub: AgentSubscription, snapshot: unknown, pending: Map<string, unknown>) {
    const copies = new Map(((snapshot as { entries?: Array<{ agent: Agent }> }).entries ?? []).map((entry) => [entry.agent.id, entry.agent]));
    for (const message of pending.values()) {
      const payload = (message as { payload: { kind: string; agent?: Agent; agentId?: string } }).payload;
      if (payload.kind === "upsert" && payload.agent) {
        const copy = copies.get(payload.agent.id);
        if (copy && Date.parse(payload.agent.updatedAt) < Date.parse(copy.updatedAt)) continue;
        sub.included?.add(payload.agent.id);
      } else if (payload.agentId && sub.included && !sub.included.delete(payload.agentId)) {
        continue;
      }
      deliverUpdate(sub, message);
    }
  }

  /** What a subscription's snapshot tells the client of, as the daemon reads it (`resolveAgentSubscriptionSnapshotIds`). */
  function includedOf(snapshot: unknown): Set<string> | null {
    const list = snapshot as { entries?: Array<{ agent: { id: string } }>; pageInfo?: { hasMore?: boolean } };
    if (list.pageInfo?.hasMore) return null;
    return new Set((list.entries ?? []).map((entry) => entry.agent.id));
  }

  function sendUpsert(sub: AgentSubscription, agent: Agent) {
    sub.members.add(agent.id);
    sub.included?.add(agent.id);
    deliverUpdate(sub, { type: "agent_update", payload: { subscriptionId: sub.id, kind: "upsert", agent, project: placementOf(agent) } });
  }

  function pushAgent(agent: Agent | null, removedId: string | null) {
    for (const sub of agentSubs) {
      const id = agent?.id ?? removedId!;
      if (agent && matchesAgent(agent, sub.options)) {
        sendUpsert(sub, agent);
      } else {
        sub.members.delete(id);
        // The daemon never sends a remove for an agent it did not tell this subscription of (`emitLiveUpdate`).
        if (sub.included && !sub.included.delete(id)) continue;
        const message = { type: "agent_update", payload: { subscriptionId: sub.id, kind: "remove", agentId: id } };
        deliverUpdate(sub, message);
      }
    }
  }

  const agentActions = {
    async list(listOptions: PaseoAgentListOptions = {}) {
      calls.push({ method: "agents.list", input: listOptions });
      await pastFirstPage("agents.list", listOptions.page?.cursor);
      const failure = listFailures.findIndex((entry) => entry.match(listOptions));
      if (failure >= 0) throw new Error(listFailures.splice(failure, 1)[0]!.message);
      const result = { requestId: `req-${nextId++}`, ...page(listOptions) };
      // Read now, answered later: a held page carries the state of when it was asked.
      if (listOptions.page?.cursor && answerGate) await answerGate;
      if (!listOptions.subscribe) return result;
      const sub: AgentSubscription = {
        id: `sub-${nextId++}`,
        options: listOptions,
        observers: new Set(),
        members: matchingAgentIds(listOptions),
        released: false,
      };
      agentSubs.add(sub);
      const subscription = makeSubscription(sub, () => ({ requestId: result.requestId, ...page(listOptions) }), () => agentSubs.delete(sub));
      const readyFailure = readyFailures.findIndex((entry) => entry.match(listOptions));
      if (readyFailure >= 0) {
        // The host took the request, then failed it. As the SDK's `list`
        // awaits the subscription's ready before it answers, the list itself
        // rejects: no caller ever holds a list whose ready failed.
        const { message } = readyFailures.splice(readyFailure, 1)[0]!;
        agentSubs.delete(sub);
        throw new Error(message);
      }
      // As the SDK: the list answers with the subscription's snapshot, once it is ready.
      return { ...(await subscription.ready), subscription };
    },
    ref(agent: string | Agent) {
      const id = typeof agent === "string" ? agent : agent.id;
      return {
        id,
        current: () => agents.get(id) ?? null,
        async refresh() {
          calls.push({ method: "agents.ref.refresh", input: { agentId: id } });
          // Read when asked, as the daemon answers: a held reply carries the state of then.
          if (refreshFailure) throw refreshFailure;
          const found = agents.get(id);
          const gate = refreshGate;
          if (gate) await gate;
          return found ? { agent: found, project: placementOf(found) } : null;
        },
        async respondToPermission(input: PaseoAgentRespondToPermissionOptions) {
          calls.push({ method: "agents.ref.respondToPermission", input: { agentId: id, ...input } });
          permissionResponses.push({ agentId: id, ...input });
        },
      };
    },
    subscribe() {
      return () => {};
    },
  };

  const workspaceActions: Record<string, unknown> = {
    async list(listOptions: PaseoWorkspaceListOptions = {}) {
      calls.push({ method: "workspaces.list", input: listOptions });
      await pastFirstPage("workspaces.list", listOptions.page?.cursor);
      if (!listOptions.page?.cursor && workspaceListGate) await workspaceListGate;
      if (workspacePageFailure) throw workspacePageFailure;
      // As the daemon: newest activity first (none last), then id; a keyset cursor
      // (the last entry's activityAt and id), so a later page starts after that
      // key in the list as it is now, even if an earlier workspace left it.
      const after = listOptions.page?.cursor ? JSON.parse(listOptions.page.cursor.slice("ws-key:".length)) as { activityAt: string | null; id: string } : null;
      const pageSize = Math.min(options.workspacePageSize ?? DAEMON_PAGE_LIMIT, pageLimit(listOptions.page?.limit));
      const page = () => {
        const all = [...workspaces.values()]
          .filter((workspace) => listOptions.filter?.includeBackground || !workspace.background)
          .sort(compareWorkspaces);
        const rest = after ? all.filter((workspace) => compareWorkspaces(workspace, after as PaseoWorkspace) > 0) : all;
        const slice = rest.slice(0, pageSize);
        const last = slice.at(-1);
        const hasMore = rest.length > pageSize && last !== undefined;
        return { entries: slice, pageInfo: { nextCursor: hasMore ? `ws-key:${JSON.stringify({ activityAt: last.activityAt ?? null, id: last.id })}` : null, prevCursor: null, hasMore } };
      };
      const requestId = `req-${nextId++}`;
      const result = { requestId, ...page() };
      if (!listOptions.subscribe) return result;
      const sub: PlainSubscription = {
        id: `sub-${nextId++}`,
        workspaceFilter: listOptions.filter,
        observers: new Set(),
        released: false,
      };
      workspaceSubs.add(sub);
      const subscription = makeSubscription(sub, () => ({ requestId, ...page() }), () => workspaceSubs.delete(sub));
      // As the SDK: the list answers with the subscription's snapshot, once it is ready.
      return { ...(await subscription.ready), subscription };
    },
    subscribe() {
      return () => {};
    },
  };

  const projectActions: Record<string, unknown> = {
    async list() {
      calls.push({ method: "projects.list", input: {} });
      return { requestId: `req-${nextId++}`, projects };
    },
    subscribe(handler: (update: unknown) => void) {
      projectSubs.add(handler);
      return () => projectSubs.delete(handler);
    },
  };

  if (options.withLabelsAndIcons) {
    workspaceActions.listLabels = async (listOptions: { subscribe?: {} } = {}) => {
      calls.push({ method: "workspaces.listLabels", input: listOptions });
      if (labelListFailure) throw labelListFailure;
      const requestId = `req-${nextId++}`;
      const snapshot = () => ({ requestId, labels: labels.map((label) => ({ ...label })), sync: labelSync() });
      if (!listOptions.subscribe) return snapshot();
      const sub: PlainSubscription = {
        id: `sub-${nextId++}`,
        observers: new Set(),
        released: false,
      };
      labelSubs.add(sub);
      const subscription = makeSubscription(sub, snapshot, () => labelSubs.delete(sub));
      return { ...(await subscription.ready), subscription };
    };
    projectActions.icon = async (projectId: string) => {
      calls.push({ method: "projects.icon", input: { projectId } });
      return { projectId, icon: options.projectIcons?.[projectId] ?? null, error: null, requestId: `req-${nextId++}` };
    };
  }

  const providerSubs = new Set<(update: { entries: FakeProviderEntry[] }) => void>();
  let providerEntries = options.providerEntries;
  const providerActions: Record<string, unknown> = {
    async listModels(provider: string, listOptions?: { cwd?: string }) {
      calls.push({ method: "providers.listModels", input: { provider, ...listOptions } });
      return { provider, models: options.models?.[provider] ?? [], error: null, fetchedAt: at(0) } as unknown as PaseoProviderModelsResult;
    },
  };
  if (providerEntries) {
    providerActions.snapshot = async () => {
      calls.push({ method: "providers.snapshot", input: {} });
      return { entries: providerEntries!.map((entry) => ({ status: "ready", ...entry })), generatedAt: at(0), requestId: `req-${nextId++}` };
    };
    providerActions.subscribe = (handler: (update: { entries: FakeProviderEntry[] }) => void) => {
      providerSubs.add(handler);
      return () => providerSubs.delete(handler);
    };
  }

  const paseo = {
    agents: agentActions,
    workspaces: workspaceActions,
    projects: projectActions,
    providers: providerActions,
    async dispose() {},
  } as unknown as PaseoApi;

  return {
    paseo,
    calls,
    permissionResponses,
    /** Open subscriptions, so a test can check that the board released them. */
    openSubscriptions: () => agentSubs.size + workspaceSubs.size + labelSubs.size + projectSubs.size + providerSubs.size,
    /** Change the providers snapshot and push it as a `providers_snapshot_update`. */
    updateProviders(entries: FakeProviderEntry[]) {
      providerEntries = entries;
      for (const handler of providerSubs) handler({ entries: entries.map((entry) => ({ status: "ready", ...entry })) });
    },
    upsertAgent(agent: Agent, placement?: Placement) {
      const workspace = ensureWorkspace(agent);
      if (workspace) this.upsertWorkspace(workspace);
      const before = agents.get(agent.id)?.workspaceId;
      agents.set(agent.id, agent);
      if (placement) placements.set(agent.id, placement);
      pushAgent(agent, null);
      // As the daemon: the agent's update, then its workspace's, whose count changed.
      for (const id of new Set([before, agent.workspaceId])) {
        const counted = withWaiting(id);
        if (counted) this.upsertWorkspace(counted);
      }
    },
    removeAgent(agentId: string) {
      const before = agents.get(agentId)?.workspaceId;
      agents.delete(agentId);
      pushAgent(null, agentId);
      const counted = withWaiting(before);
      if (counted) this.upsertWorkspace(counted);
    },
    /** Drop an agent without telling any subscription, as a delete made by another client looks to this one. */
    forgetAgent(agentId: string) {
      agents.delete(agentId);
    },
    /** Hold the ready of every subscription opened from now on until the returned function runs, as a slow daemon answers. */
    holdReady(): () => void {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => { open = resolve; });
      readyGate = gate;
      return () => {
        if (readyGate === gate) readyGate = null;
        open();
      };
    },
    /**
     * Take the snapshot of each matching agent list subscribed to from now on at once,
     * and answer it when the returned function runs, as the daemon does
     * between reading a list and sending it: each agent's last update
     * meanwhile follows the answer (`flushBootstrapped`).
     */
    holdSnapshotAnswers(match: (options: PaseoAgentListOptions) => boolean = () => true): () => void {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => { open = resolve; });
      answerGate_ = { gate, match };
      return () => {
        if (answerGate_?.gate === gate) answerGate_ = null;
        open();
      };
    },
    /** Open subscriptions without the hold again; those opened under it stay held until its release. */
    stopHolding() {
      readyGate = null;
    },
    /** The workspace as the fake holds it now (with its derived `waitingOn`). */
    workspace(id: string): PaseoWorkspace | undefined {
      return workspaces.get(id);
    },
    /** Reject the next `agents.list` whose options match. */
    failNextAgentList(match: (options: PaseoAgentListOptions) => boolean = () => true, message = "agents.list failed") {
      listFailures.push({ match, message });
    },
    /** Push an agent's updates without changing the table, as a daemon sends a snapshot it took earlier. */
    pushAgentSnapshot(agent: Agent) {
      pushAgent(agent, null);
    },
    removeFromStatusSubscription(agentId: string) {
      for (const sub of agentSubs) {
        if (!sub.options.filter?.statuses?.includes("running")) continue;
        sub.members.delete(agentId);
        sub.included?.delete(agentId);
        const message = { type: "agent_update", payload: { subscriptionId: sub.id, kind: "remove", agentId } };
        deliverUpdate(sub, message);
      }
    },
    removeFromAgentSubscriptions(agentId: string) {
      for (const sub of agentSubs) {
        if (!sub.members.delete(agentId)) continue;
        sub.included?.delete(agentId);
        const message = { type: "agent_update", payload: { subscriptionId: sub.id, kind: "remove", agentId } };
        deliverUpdate(sub, message);
      }
    },
    setAgentSilently(agent: Agent, placement?: Placement) {
      ensureWorkspace(agent);
      agents.set(agent.id, agent);
      if (placement) placements.set(agent.id, placement);
      const counted = withWaiting(agent.workspaceId);
      if (counted) workspaces.set(counted.id, counted);
    },
    upsertWorkspace(workspace: PaseoWorkspace) {
      workspaces.set(workspace.id, workspace);
      emitWorkspaceUpsert(workspace);
    },
    /** Hold every list call past the first page until the returned release is called. */
    holdPages(): () => void {
      let release!: () => void;
      pageGate = new Promise<void>((resolve) => { release = resolve; });
      const gate = pageGate;
      return () => {
        if (pageGate === gate) pageGate = null;
        release();
      };
    },
    /** Make the next agent subscription whose options match fail after it was taken: its `ready` rejects. */
    failNextReady(match: (options: PaseoAgentListOptions) => boolean, message = "subscription failed") {
      readyFailures.push({ match, message });
    },
    /** Send an upsert of this agent to the agent subscriptions whose options match, without changing the table. */
    pushUpsertTo(agent: Agent, match: (options: PaseoAgentListOptions) => boolean) {
      for (const sub of agentSubs) {
        if (match(sub.options)) sendUpsert(sub, agent);
      }
    },
    /** Delete an agent from the table without telling any subscription: a read by id then finds nothing. */
    deleteAgentSilently(agentId: string) {
      agents.delete(agentId);
    },
    /**
     * Send a remove for an agent to the agent subscriptions whose options match, whether or not they
     * hold it: a buffered remove the SDK replays to a new observer, from a list that never had it.
     */
    pushRemoveTo(agentId: string, match: (options: PaseoAgentListOptions) => boolean) {
      for (const sub of agentSubs) {
        if (!match(sub.options)) continue;
        deliverUpdate(sub, { type: "agent_update", payload: { subscriptionId: sub.id, kind: "remove", agentId } });
      }
    },
    /** Answer every later agent page asked for from now on with the state of when it was asked, once released. */
    holdPageAnswers(): () => void {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      answerGate = gate;
      return () => {
        if (answerGate === gate) answerGate = null;
        release();
      };
    },
    /** Let later page answers through while an earlier answer remains held. */
    passNewPageAnswers() {
      answerGate = null;
    },
    /** Hold the first page of every workspace list asked for until the returned release is called. */
    holdWorkspaceLists(): () => void {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      workspaceListGate = gate;
      return () => {
        if (workspaceListGate === gate) workspaceListGate = null;
        release();
      };
    },
    /** Hold every read by id (`agents.ref(id).refresh()`) until the returned release is called (with an error, they fail). */
    holdRefreshes(): (error?: Error) => void {
      let release!: () => void;
      let fail!: (error: Error) => void;
      const gate = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
      void gate.catch(() => {});
      refreshGate = gate;
      // Released with an error, the held reads fail (a timeout) instead of answering.
      return (error?: Error) => {
        if (refreshGate === gate) refreshGate = null;
        if (error) fail(error);
        else release();
      };
    },
    /** Make every later read by id fail (null: answer again). */
    failRefreshes(error: Error | null) {
      refreshFailure = error;
    },
    /** Let later reads by id through at once; the reads already held stay held until their release. */
    passNewRefreshes() {
      refreshGate = null;
    },
    /** Send a fresh snapshot to the oldest workspace subscription, as its own reconnect would. */
    reconnectOldestWorkspaceSubscription() {
      const sub = [...workspaceSubs][0];
      if (!sub) throw new Error("no workspace subscription");
      sub.reconnect!();
    },
    /** Let later list calls through at once; the calls already held stay held until their release. */
    passNewPages() {
      pageGate = null;
    },
    /** List calls past the first page so far, as `<method>:<cursor>`. */
    pageCalls(): string[] {
      return [...pageCalls];
    },
    /** Put a workspace in the list without telling any subscription. */
    setWorkspaceSilently(workspace: PaseoWorkspace) {
      workspaces.set(workspace.id, workspace);
    },
    /** Make every later workspace list call fail (null: answer again). */
    failWorkspacePages(error: Error | null) {
      workspacePageFailure = error;
    },
    /** Archive a workspace: the list leaves it out, and its agents stay unarchived (and listed). */
    removeWorkspace(id: string) {
      workspaces.delete(id);
      archivedWorkspaceIds.add(id);
      for (const sub of workspaceSubs) {
        const message = { type: "workspace_update", payload: { subscriptionId: sub.id, kind: "remove", id } };
        deliverUpdate(sub, message);
      }
    },
    /**
     * Add a new label or recolor an existing one (preserving the existing catalog name casing,
     * as the real daemon's `update` without `newName` does) and push an incremental upsert.
     */
    upsertLabel(label: FakeLabelDefinition) {
      const name = normalizeLabelName(label.name);
      if (!name) throw new Error("label_name_empty");
      const key = name.toLowerCase();
      const index = labels.findIndex((entry) => labelKey(entry.name) === key);
      if (index >= 0) {
        const existing = labels[index]!;
        if (existing.color === label.color) return;
        const updated = { name: existing.name, color: label.color };
        labels = labels.map((entry, idx) => (idx === index ? updated : entry));
        pushLabelChange({ kind: "upsert", label: updated });
        return;
      }
      const added = { name, color: label.color };
      labels = [...labels, added];
      pushLabelChange({ kind: "upsert", label: added });
    },
    /**
     * Rename (and optionally recolor) an existing label, matching the real daemon:
     * rejects colliding onto another existing key (`label_name_taken`), rewrites affected
     * workspaces and emits `workspace_update` before publishing `workspace.label.update`
     * (unless `rewriteWorkspaces: false` is passed to test out-of-order / pre-workspace arrival).
     */
    renameLabel(previousName: string, next: FakeLabelDefinition, options: { rewriteWorkspaces?: boolean } = {}) {
      const fromKey = labelKey(previousName);
      const newName = normalizeLabelName(next.name);
      if (!fromKey || !newName) throw new Error("label_name_empty");
      const existingIndex = labels.findIndex((entry) => labelKey(entry.name) === fromKey);
      if (existingIndex < 0) throw new Error("label_not_found");
      const existing = labels[existingIndex]!;
      const toKey = newName.toLowerCase();
      if (toKey !== fromKey && labels.some((entry) => labelKey(entry.name) === toKey)) {
        throw new Error("label_name_taken");
      }
      const nameChanged = newName !== existing.name;
      const colorChanged = next.color !== existing.color;
      if (!nameChanged && !colorChanged) return;
      const updated = { name: newName, color: next.color };
      labels = labels.map((entry, idx) => (idx === existingIndex ? updated : entry));
      if (nameChanged && options.rewriteWorkspaces !== false) rewriteWorkspaceLabels(fromKey, updated.name);
      pushLabelChange({
        kind: "upsert",
        label: updated,
        ...(nameChanged ? { previousName: existing.name } : {}),
      });
    },
    /**
     * Delete a label definition, matching the real daemon: rewrites affected workspaces and
     * emits `workspace_update` before publishing `workspace.label.update` (unless
     * `rewriteWorkspaces: false` is passed to test a label removed before its workspace update).
     */
    removeLabel(name: string, options: { rewriteWorkspaces?: boolean } = {}) {
      const key = labelKey(name);
      if (!key) throw new Error("label_name_empty");
      const existing = labels.find((entry) => labelKey(entry.name) === key);
      if (!existing) return;
      labels = labels.filter((entry) => entry !== existing);
      if (options.rewriteWorkspaces !== false) rewriteWorkspaceLabels(key);
      pushLabelChange({ kind: "remove", name: existing.name });
    },
    /**
     * Replace the label table via daemon-valid incremental removes and upserts:
     * normalizes names, rejects empty names (`label_name_empty`) and duplicate keys
     * (`label_name_taken`), rewrites affected workspaces (`workspace_update`) before
     * each `workspace.label.update` remove, and emits upserts only for added/recolored labels.
     */
    setLabels(next: FakeLabelDefinition[]) {
      const normalized = validateLabelList(next);
      const nextByKey = new Map(normalized.map((entry) => [labelKey(entry.name), entry]));
      const prevByKey = new Map(labels.map((entry) => [labelKey(entry.name), entry]));
      const removed = labels.filter((entry) => !nextByKey.has(labelKey(entry.name)));
      const upserted: Array<{ label: FakeLabelDefinition; previousName?: string }> = [];
      for (const entry of normalized) {
        const key = labelKey(entry.name);
        const existing = prevByKey.get(key);
        if (!existing) {
          upserted.push({ label: entry });
        } else if (existing.name !== entry.name) {
          upserted.push({ label: entry, previousName: existing.name });
        } else if (existing.color !== entry.color) {
          upserted.push({ label: entry });
        }
      }
      labels = normalized;
      for (const entry of removed) {
        rewriteWorkspaceLabels(labelKey(entry.name));
        pushLabelChange({ kind: "remove", name: entry.name });
      }
      for (const change of upserted) {
        if (change.previousName) rewriteWorkspaceLabels(labelKey(change.previousName), change.label.name);
        pushLabelChange({ kind: "upsert", label: change.label, ...(change.previousName ? { previousName: change.previousName } : {}) });
      }
    },
    /** Make every later `workspaces.listLabels` call fail (null: answer again). */
    failLabelLists(error: Error | null) {
      labelListFailure = error;
    },
    upsertProject(project: PaseoProject) {
      projects = [...projects.filter((entry) => entry.projectId !== project.projectId), project];
      const update = { kind: "upsert", project };
      for (const observer of projectSubs) observer(update);
    },
    removeProject(projectId: string) {
      projects = projects.filter((project) => project.projectId !== projectId);
      const update = { kind: "remove", projectId };
      for (const observer of projectSubs) observer(update);
    },
    reconnectAgentSubscription(index = 0) {
      const sub = [...agentSubs][index];
      if (!sub) return;
      sub.reconnect!();
    },
    /** Send a fresh snapshot to the oldest agent subscription whose options match, as its own reconnect would. */
    reconnectAgentSubscriptionWhere(match: (options: PaseoAgentListOptions) => boolean) {
      const sub = [...agentSubs].find((candidate) => match(candidate.options));
      if (!sub) throw new Error("no matching agent subscription");
      sub.reconnect!();
    },
    /**
     * The reconnect's re-subscribe of the oldest agent subscription whose
     * options match fails, as the SDK (`OwnedSubscriptions`) reports it: each
     * observer's `error`, then the subscription is let go (no more messages).
     */
    failAgentResubscribeWhere(match: (options: PaseoAgentListOptions) => boolean, message = "resubscribe failed") {
      const sub = [...agentSubs].find((candidate) => match(candidate.options));
      if (!sub) throw new Error("no matching agent subscription");
      failResubscribe(sub, message, () => agentSubs.delete(sub));
    },
    /** As `failAgentResubscribeWhere`, for the oldest workspace subscription. */
    failWorkspaceResubscribe(message = "resubscribe failed") {
      const sub = [...workspaceSubs][0];
      if (!sub) throw new Error("no workspace subscription");
      failResubscribe(sub, message, () => workspaceSubs.delete(sub));
    },
    /** As `failAgentResubscribeWhere`, for the oldest label subscription. */
    failLabelResubscribe(message = "resubscribe failed") {
      const sub = [...labelSubs][0];
      if (!sub) throw new Error("no label subscription");
      failResubscribe(sub, message, () => labelSubs.delete(sub));
    },
    /** Send a fresh snapshot to the oldest label subscription, as its own reconnect would. */
    reconnectOldestLabelSubscription() {
      const sub = [...labelSubs][0];
      if (!sub) throw new Error("no label subscription");
      sub.reconnect!();
    },
    reconnectSubscriptions() {
      for (const sub of [...agentSubs, ...workspaceSubs, ...labelSubs]) sub.reconnect!();
    },
  };
}

export type FakePaseo = ReturnType<typeof createFakePaseo>;
