import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { PaseoApi } from "../paseo-types";
import type { ProviderSubagent } from "../../shared/tasks-rpc";
import { createCodexSubagentFacts, type SubagentFactsSource } from "./codex-subagent-facts";

/** A provider subagent as the daemon sends it (`ProviderSubagentDescriptorPayload`). */
export interface SubagentDescriptor {
  id: string;
  parentAgentId: string;
  provider: string;
  title: string | null;
  description: string | null;
  status: "running" | "completed" | "failed" | "canceled";
  createdAt: string;
  updatedAt: string;
  subtitle?: string | null;
}

interface SeedAgent {
  id: string;
  archivedAt?: string | null;
  internal?: boolean;
  background?: boolean;
  labels?: Record<string, string>;
  capabilities?: { supportsStreaming?: boolean } | null;
}

type ArchiveFilter = { workspaceId: string; includeBackground: true; includeArchived: boolean };
type SeedFilter = { includeBackground: true; labels: Record<string, string> };

/** The part of the daemon's own client the seed uses. */
export interface SeedDaemon {
  supportsBackgroundWorkspaces?(): boolean;
  fetchAgents(options: { page: { limit: number; cursor?: string }; filter?: SeedFilter }): Promise<{
    entries: Array<{ agent: SeedAgent }>;
    pageInfo?: { nextCursor?: string | null } | null;
  }>;
  /** Metadata for a live or stored agent, without opening its session. */
  fetchAgent(agentId: string): Promise<{ agent: Omit<SeedAgent, "id"> } | null>;
  listProviderSubagents(parentAgentId: string): Promise<{ subagents: SubagentDescriptor[] }>;
  close(): Promise<void>;
}

/** The daemon's own client as the board's server uses it: the seed, metadata updates and attention. */
export interface HostDaemon extends SeedDaemon {
  fetchAgents(options: { page: { limit: number; cursor?: string }; filter?: SeedFilter | ArchiveFilter }): ReturnType<SeedDaemon["fetchAgents"]>;
  getLastServerInfoMessage?(): { serverId: string; features?: { workspaceArchiveWarnings?: boolean; backgroundAgents?: boolean; backgroundWorkspaces?: boolean; projectlessWorkspaces?: boolean } } | null;
  inspectWorkspaceArchive?(workspaceIds: string[]): Promise<unknown>;
  fetchAgentHistory?(options: { filter: ArchiveFilter; page: { limit: 1 } }): Promise<unknown>;
  deleteAgent?(agentId: string): Promise<void>;
  updateAgent(agentId: string, updates: { name: string }): Promise<void>;
  inspectWorkspaceRecovery?(workspaceId: string): Promise<{ kind: "recoverable"; action: "unarchive" | "restore" } | { kind: "unavailable"; message: string }>;
  restoreWorkspace?(workspaceId: string): Promise<void>;
  /** The agent as the daemon lists it, live or from storage; null for an unknown one. */
  fetchAgent(agentId: string): Promise<{ agent: Omit<SeedAgent, "id"> & { cwd: string; status: string } } | null>;
  /** Resolves when the daemon cleared every agent's; it never answers a request naming an unknown agent. */
  clearAgentAttention(agentId: string | string[]): Promise<void>;
  /**
   * Marks one finished agent unread. The installed daemon can, but the client
   * the plugin loads may not expose it yet; callers feature-detect it.
   */
  markAgentUnread?(agentId: string): Promise<void>;
  /** The label definitions; a daemon from before workspace labels lacks it. */
  listWorkspaceLabels?(): Promise<{ labels: Array<{ name: string; color: string }> }>;
  /** A project's icon, uploaded or found in its repository; a daemon from before project icons lacks it. */
  getProjectIcon?(projectId: string): Promise<{ icon: { data: string; mimeType: string } | null; error?: string | null }>;
  /** A provider subagent's own timeline; a daemon from before subagent timelines lacks it, and an older host throws. */
  fetchProviderSubagentTimeline?(
    parentAgentId: string,
    subagentId: string,
    options: { direction: "after" | "tail"; limit: number; cursor?: { epoch: string; seq: number } },
  ): Promise<{ rows: Array<{ timestamp?: string; item: { type: string; text?: unknown } }>; error?: string | null; reset?: boolean; gap?: boolean; staleCursor?: boolean; hasNewer?: boolean; startCursor?: { epoch: string; seq: number } | null; endCursor?: { epoch: string; seq: number } | null }>;
}

/** Finished subagents remain visible for seven days. */
export const FINISHED_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const SEED_PAGE = 200;
const LIST_CONCURRENCY = 2;
const LIST_BATCH_SIZE = 16;
/** Stop dispatching a slow batch, and let the requests already sent settle. */
const LIST_BATCH_BUDGET_MS = 10_000;
const REFRESH_INTERVAL_MS = 4_000;
const DAEMON_IDLE_MS = 60_000;
const RESEED_WITHOUT_FEED_MS = 30_000;
const MAX_RESEED_WITHOUT_FEED_MS = 5 * 60_000;
const MAX_REPLAY_HINTS = 200;
const DISPATCH_ROLE_LABEL = "paseo-bots.session-role";
const DISPATCH_WORKER = "dispatched-worker";
const BACKGROUND_DISPATCH_FILTER: SeedFilter = { includeBackground: true, labels: { [DISPATCH_ROLE_LABEL]: DISPATCH_WORKER } };
/** An agent loaded from storage replays its subagents meanwhile; its list is read this long after. */
const LOADED_READ_DELAY_MS = 4_000;

function time(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toWire(descriptor: SubagentDescriptor & { status: ProviderSubagent["status"] }): ProviderSubagent {
  return {
    id: descriptor.id,
    parentAgentId: descriptor.parentAgentId,
    provider: descriptor.provider,
    title: descriptor.title ?? null,
    description: descriptor.description ?? null,
    status: descriptor.status,
    createdAt: descriptor.createdAt,
    updatedAt: descriptor.updatedAt,
    subtitle: descriptor.subtitle ?? null,
  };
}

/** How long a board's first request waits for facts lines still being read. */
const FIRST_READ_FACTS_MS = 1_500;

/**
 * Provider subagents by parent. The newer `updatedAt` wins so an older
 * seed cannot overwrite a live update. `facts` fills in a facts line the host
 * did not send, on the way out only: the host's own line, status and times
 * are never touched, and a line the host sends later replaces it.
 */
export function createSubagentRegistry(now = () => Date.now(), facts?: SubagentFactsSource) {
  const byParent = new Map<string, Map<string, ProviderSubagent>>();
  /** Newest `updatedAt` seen per subagent, kept after it leaves, so an older copy cannot return. */
  const seen = new Map<string, number>();
  const epoch = randomUUID().slice(0, 8);
  let revision = 0;
  const key = (parentAgentId: string, id: string) => `${parentAgentId}\n${id}`;

  function upsert(descriptor: SubagentDescriptor): void {
    const at = time(descriptor.updatedAt);
    const id = key(descriptor.parentAgentId, descriptor.id);
    if ((seen.get(id) ?? -1) > at) return;
    seen.set(id, at);
    let parent = byParent.get(descriptor.parentAgentId);
    const next = toWire(descriptor);
    const previous = parent?.get(descriptor.id);
    if (previous && JSON.stringify(previous) === JSON.stringify(next)) return;
    if (!parent) byParent.set(descriptor.parentAgentId, parent = new Map());
    parent.set(descriptor.id, next);
    revision += 1;
    facts?.observe(next);
  }

  function remove(parentAgentId: string, id: string): void {
    const parent = byParent.get(parentAgentId);
    if (!parent?.delete(id)) return;
    if (parent.size === 0) byParent.delete(parentAgentId);
    revision += 1;
    facts?.forget(parentAgentId, id);
  }

  /** A seed's whole list for one parent: what it lacks went before the seed began. */
  function replaceParent(parentAgentId: string, descriptors: SubagentDescriptor[], seedStartedAt: number): void {
    const listed = new Set(descriptors.map((descriptor) => descriptor.id));
    for (const descriptor of descriptors) upsert(descriptor);
    for (const [id, subagent] of byParent.get(parentAgentId) ?? []) {
      if (!listed.has(id) && time(subagent.updatedAt) <= seedStartedAt) remove(parentAgentId, id);
    }
  }

  function dropParent(parentAgentId: string): void {
    if (byParent.delete(parentAgentId)) revision += 1;
    facts?.forget(parentAgentId);
  }

  function clear(): void {
    if (byParent.size > 0) revision += 1;
    for (const parentAgentId of [...byParent.keys()]) facts?.forget(parentAgentId);
    byParent.clear();
    seen.clear();
  }

  facts?.onChange(() => {
    revision += 1;
  });

  function withFacts(subagent: ProviderSubagent): ProviderSubagent {
    if (!facts || subagent.subtitle?.trim()) return subagent;
    const subtitle = facts.subtitle(subagent);
    return subtitle ? { ...subagent, subtitle } : subagent;
  }

  function read(since?: string): { version: string; subagents: ProviderSubagent[] | null } {
    const cutoff = now() - FINISHED_KEPT_MS;
    for (const [parentAgentId, parent] of byParent) {
      for (const [id, subagent] of parent) if (subagent.status !== "running" && time(subagent.updatedAt) < cutoff) remove(parentAgentId, id);
    }
    const version = `${epoch}:${revision}`;
    if (since === version) return { version, subagents: null };
    return { version, subagents: [...byParent.values()].flatMap((parent) => [...parent.values()].map(withFacts)) };
  }

  return { upsert, remove, replaceParent, dropParent, clear, read, facts };
}

export type SubagentRegistry = ReturnType<typeof createSubagentRegistry>;

const HOST_MODULES = ["@getpaseo/client/internal/daemon-client", "@getpaseo/server/daemon-control", "ws"] as const;

/** Whether `connectHostDaemon` can build a client here: the host's packages resolve from the plugin process. */
export function hasHostDaemon(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const require = createRequire(entry);
    for (const id of HOST_MODULES) require.resolve(id);
    return true;
  } catch {
    return false;
  }
}

/** Use the host's own SDK so the transport and protocol match its daemon. */
async function openHostClient(clientId: string, forWorkspaceApi = false) {
  const require = createRequire(process.argv[1]!);
  const load = (id: string) => import(pathToFileURL(require.resolve(id)).href);
  const control = await load("@getpaseo/server/daemon-control");
  const home: string = process.env.PASEO_HOME || control.resolvePaseoHome(process.env);
  const instance = await control.readDaemonInstance(home);
  const config = { clientId, clientType: "cli", connectTimeoutMs: 10_000, reconnect: { enabled: forWorkspaceApi } };
  const create = async () => {
    if (instance?.ownerEndpoint) {
      const { createHostClient } = await load("@getpaseo/client/node");
      return createHostClient(instance.ownerEndpoint, {
        ...config, capabilities: { projectless_workspaces: true, workspace_archive_warnings: true, background_agents: true },
      });
    }
    if (forWorkspaceApi) return null;
    // Before 0.22 the CLI connected to the public listener with a local credential.
    const listen = instance?.listen;
    const target = typeof listen === "string" && socketTarget(listen.trim());
    if (!target) return null;
    const [clientModule, ws] = await Promise.all([load(HOST_MODULES[0]), load("ws")]);
    const WebSocket = ws.default ?? ws.WebSocket;
    return new clientModule.DaemonClient({
      ...config, url: target.url,
      localCredential: () => control.readLocalCredentialForTarget(home, listen) ?? undefined,
      webSocketFactory: (url: string, options?: { headers?: Record<string, string>; protocols?: string | string[] }) =>
        new WebSocket(url, options?.protocols, {
          headers: options?.headers,
          ...(target.socketPath ? { socketPath: target.socketPath } : {}),
        }),
    });
  };
  const client = await create();
  if (!client) return null;
  try {
    await client.connect();
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
}

export async function connectHostDaemon(clientId = "cid_better_paseo_tasks"): Promise<HostDaemon | null> {
  if (!process.argv[1]) return null;
  try {
    return await openHostClient(clientId);
  } catch (error) {
    console.error(`[better-paseo] daemon connection failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

// The embedded plugin session does not opt in to projectless workspaces in 0.22.
// Share one opted-in API for reads, watches and helper lifetimes. Older hosts use
// their embedded API and never open a second session.
async function openWorkspaceSession() {
  const client = await openHostClient("cid_better_paseo_workspaces", true);
  if (!client) return null;
  try {
    const require = createRequire(process.argv[1]!);
    const { createPaseoApi } = await import(pathToFileURL(require.resolve("@getpaseo/client")).href);
    const api: PaseoApi = createPaseoApi(client);
    return { api, async close() { try { await api.dispose(); } finally { await client.close(); } } };
  } catch (error) {
    await client.close();
    throw error;
  }
}

let session: ReturnType<typeof openWorkspaceSession> | undefined;

export async function withWorkspaceApi<T>(paseo: PaseoApi, run: (api: PaseoApi) => T | Promise<T>): Promise<T> {
  if (!session) {
    if (!hasHostDaemon()) return run(paseo);
    session = openWorkspaceSession().catch((error) => {
      session = undefined;
      throw error;
    });
  }
  return run((await session)?.api ?? paseo);
}

export function workspaceApi(paseo: PaseoApi) {
  return withWorkspaceApi(paseo, (api) => api);
}

export function closeWorkspaceSession() {
  const pending = session;
  session = undefined;
  void pending?.then((value) => value?.close()).catch((error) => console.error("[better-paseo] workspace session close failed", error));
}

/** The daemon's `listen` as a WebSocket URL: "127.0.0.1:6767" or a unix socket path. */
function socketTarget(listen: string): { url: string; socketPath?: string } | null {
  if (listen.startsWith("unix://") || listen.startsWith("/")) {
    const socketPath = listen.replace(/^unix:\/\//, "");
    return { url: `ws+unix://${socketPath}:/ws`, socketPath };
  }
  if (/^[^/\s]+:\d+$/.test(listen)) return { url: `ws://${listen}/ws` };
  return null;
}

/**
 * Candidates for a list request. Stored agents normally report the default
 * capabilities. The streaming flag is a filter, so list work must still be bounded.
 */
async function fetchSeedParents(daemon: SeedDaemon): Promise<Map<string, SeedScope>> {
  const parents = new Map<string, SeedScope>();
  async function discover(scope: SeedScope, filter?: SeedFilter) {
    let cursor: string | null | undefined;
    do {
      const page = await daemon.fetchAgents({ ...(filter ? { filter } : {}), page: { limit: SEED_PAGE, ...(cursor ? { cursor } : {}) } });
      for (const { agent } of page.entries) {
        if (!parents.has(agent.id) && canListParent(agent, scope)) parents.set(agent.id, scope);
      }
      cursor = page.pageInfo?.nextCursor;
    } while (cursor);
  }
  await discover("foreground");
  // The default directory excludes both background agents and background workspaces.
  if (daemon.supportsBackgroundWorkspaces?.()) await discover("dispatch", BACKGROUND_DISPATCH_FILTER);
  return parents;
}

function canListParent(agent: Omit<SeedAgent, "id"> | undefined, scope?: SeedScope): boolean {
  if (agent?.capabilities?.supportsStreaming !== true || agent.archivedAt || agent.internal) return false;
  if (!agent.background && scope !== "dispatch") return true;
  return agent.labels?.[DISPATCH_ROLE_LABEL] === DISPATCH_WORKER && !agent.labels["paseo.parent-agent-id"];
}

async function listParents(parents: Set<string>, read: (id: string) => Promise<boolean>, now: () => number, deadline: number) {
  const queue = parents.values();
  const completed: string[] = [];
  const failed: string[] = [];
  const worker = async () => {
    while (now() < deadline) {
      const { value: id, done } = queue.next();
      if (done) return;
      try {
        if (await read(id)) completed.push(id);
      } catch {
        // The SDK throws both transport and daemon errors. Keep the parent pending
        // and recheck its eligibility on the next attempt.
        failed.push(id);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIST_CONCURRENCY, parents.size) }, worker));
  return { completed, failed };
}

type SeedScope = "foreground" | "dispatch";
type SeedScan = { pending: Map<string, SeedScope> | null };
type ReplayHint = { readyAt: number };

interface UpdateEnvelope {
  type?: string;
  payload?: { kind?: string; subagent?: SubagentDescriptor; parentAgentId?: string; subagentId?: string };
}

/** One `agent.provider_subagents.update` into the registry; timeline items carry no status. */
export function applySubagentUpdate(registry: SubagentRegistry, message: unknown): void {
  const envelope = message as UpdateEnvelope;
  if (envelope?.type !== "agent.provider_subagents.update" || !envelope.payload) return;
  const payload = envelope.payload;
  if (payload.kind === "upsert" && payload.subagent) registry.upsert(payload.subagent);
  else if (payload.kind === "remove" && payload.parentAgentId && payload.subagentId) registry.remove(payload.parentAgentId, payload.subagentId);
}

/**
 * Hooks can start the passive feed and record replays. Only a board read
 * drives list requests, including after reconnects and while the feed is down.
 */
export function createSubagentWatch(
  registry = createSubagentRegistry(undefined, createCodexSubagentFacts()),
  connect: () => Promise<SeedDaemon | null> = connectHostDaemon,
  now = () => Date.now(),
) {
  let generation = 0;
  let starting: Promise<void> | null = null;
  let stopFeed: (() => void) | null = null;
  let activeDaemon: SeedDaemon | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let seedTimer: ReturnType<typeof setTimeout> | undefined;
  let feed = false;
  let refreshing: Promise<void> | null = null;
  let seedScan: SeedScan | null = { pending: null };
  let nextRefreshAt = Number.NEGATIVE_INFINITY;
  let retryDelay = RESEED_WITHOUT_FEED_MS;
  let hasListedParent = false;
  /** True once at least one full seed scan has discovered parents and drained `pending` to empty. */
  let initialScanComplete = false;
  /** Parents whose subagent list has been fetched cleanly during the current generation. */
  const scannedParents = new Set<string>();
  const loadedQueue = new Map<string, ReplayHint>();

  function closeDaemon() {
    clearTimeout(idleTimer);
    const daemon = activeDaemon;
    activeDaemon = null;
    if (daemon) void daemon.close().catch(() => {});
  }

  async function refreshBatch(loaded: Map<string, ReplayHint>, expected: number): Promise<boolean> {
    const startedAt = now();
    const scan = seedScan ?? (feed ? null : (seedScan = { pending: null }));
    clearTimeout(idleTimer);
    try {
      const client = activeDaemon ?? await connect();
      if (!client) return false;
      if (expected !== generation) {
        await client.close().catch(() => {});
        return false;
      }
      activeDaemon = client;
      const fresh = scan?.pending === null ? await fetchSeedParents(client) : null;
      if (expected !== generation) return false;
      if (scan && scan !== seedScan) return true;
      if (scan && fresh) scan.pending = fresh;
      const pending = scan?.pending;
      const parents = new Set<string>();
      for (const [id, hint] of loaded) {
        if (loadedQueue.get(id) !== hint) continue;
        if (fresh && !fresh.has(id)) {
          loadedQueue.delete(id);
          continue;
        }
        parents.add(id);
        if (parents.size === LIST_BATCH_SIZE) break;
      }
      for (const id of pending?.keys() ?? []) {
        if (parents.size === LIST_BATCH_SIZE) break;
        if (!loadedQueue.has(id)) parents.add(id);
      }

      const deadline = now() + LIST_BATCH_BUDGET_MS;
      const { completed, failed } = await listParents(parents, async (id) => {
        const hint = loaded.get(id);
        const current = () => expected === generation && loadedQueue.get(id) === hint && (hint !== undefined || (seedScan === scan && pending?.has(id) === true));
        if (!current()) return false;
        // A saved discovery page can be older than the next sidebar poll.
        if (!fresh?.has(id)) {
          const agent = await client.fetchAgent(id);
          if (!current()) return false;
          if (!canListParent(agent?.agent, pending?.get(id))) return true;
        }
        if (now() >= deadline) return false;
        const { subagents } = await client.listProviderSubagents(id);
        if (!current()) return false;
        registry.replaceParent(id, subagents, startedAt);
        hasListedParent = true;
        scannedParents.add(id);
        return true;
      }, now, deadline);
      if (expected !== generation) return false;
      for (const id of completed) {
        if (loadedQueue.get(id) === loaded.get(id)) loadedQueue.delete(id);
        pending?.delete(id);
        scannedParents.add(id);
      }

      // A list failure may be a dead transport. Retry pending work on a new connection.
      if (failed.length) closeDaemon();
      for (const id of failed) {
        // Let the rest of the scan advance before retrying a failed parent.
        const scope = pending?.get(id);
        if (scope && pending) {
          pending.delete(id);
          pending.set(id, scope);
        }
        const hint = loaded.get(id);
        if (hint && loadedQueue.get(id) === hint) {
          loadedQueue.delete(id);
          loadedQueue.set(id, hint);
        }
      }
      if (scan && seedScan === scan && pending?.size === 0) {
        seedScan = null;
        initialScanComplete = true;
      }
      return now() < deadline && (failed.length === 0 || completed.length > 0);

    } catch {
      if (expected === generation) closeDaemon();
      return false;
    } finally {
      if (expected === generation && activeDaemon) idleTimer = setTimeout(closeDaemon, DAEMON_IDLE_MS);
    }
  }

  function hasReadyParent(pending: Map<string, SeedScope>) {
    for (const id of pending.keys()) if (!loadedQueue.has(id)) return true;
    return false;
  }

  function runRefresh(loaded: Map<string, ReplayHint>, expected: number) {
    clearTimeout(seedTimer);
    const firstScan = hasListedParent ? null : seedScan;
    const run = refreshBatch(loaded, expected).then((ok) => {
      if (expected !== generation) return;
      const finishedAt = now();
      if (!ok) {
        nextRefreshAt = finishedAt + retryDelay;
        retryDelay = Math.min(retryDelay * 2, MAX_RESEED_WITHOUT_FEED_MS);
        return;
      }
      retryDelay = RESEED_WITHOUT_FEED_MS;
      nextRefreshAt = finishedAt + (feed || seedScan ? REFRESH_INTERVAL_MS : RESEED_WITHOUT_FEED_MS);
      // Prepare one more healthy seed batch so the next poll can already
      // show it. Later batches still need a board request.
      const pending = firstScan?.pending;
      if (activeDaemon && hasListedParent && pending?.size) {
        seedTimer = setTimeout(() => {
          if (seedScan?.pending === pending && hasReadyParent(pending)) void runRefresh(new Map(), expected);
        }, REFRESH_INTERVAL_MS);
      }
    }).finally(() => {
      if (refreshing === run) refreshing = null;
    });
    refreshing = run;
    return run;
  }

  async function start(paseo: PaseoApi, expected: number): Promise<void> {
    let ready = false;
    try {
      const subscription = paseo.observeEvents(["agent.provider_subagents.update"]);
      if (expected !== generation) {
        await subscription.release().catch(() => {});
        return;
      }
      const unobserve = subscription.subscribe({
        // A snapshot after the first is a resubscription: what the feed missed meanwhile is read again.
        snapshot: () => {
          if (!ready || expected !== generation) return;
          feed = true;
          retryDelay = RESEED_WITHOUT_FEED_MS;
          nextRefreshAt = Math.min(nextRefreshAt, now() + RESEED_WITHOUT_FEED_MS);
          seedScan = { pending: null };
        },
        update: (message) => {
          if (expected === generation) applySubagentUpdate(registry, message);
        },
        error: () => {
          if (expected === generation) feed = false;
        },
      });
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        unobserve();
        void subscription.release().catch(() => {});
      };
      stopFeed = release;
      await subscription.ready;
      if (expected !== generation) {
        release();
        if (stopFeed === release) stopFeed = null;
        return;
      }
      ready = true;
      feed = true;
    } catch {
      // The SDK releases the subscription if its initial ready promise rejects.
      if (expected === generation) {
        stopFeed = null;
        feed = false;
      }
    }
  }
  return {
    registry,
    /** Starts the update feed with the first `PaseoApi` the server is handed. */
    ensure(paseo: PaseoApi | undefined): Promise<void> {
      if (!starting && paseo) {
        const expected = generation;
        registry.facts?.attach(paseo);
        starting = start(paseo, expected);
      }
      return starting ?? Promise.resolve();
    },
    /**
     * An agent's session opened from storage: the daemon replays its
     * subagents from the transcript without telling the update feed, so its
     * list is eligible on the next board read after the replay delay.
     */
    loaded(paseo: PaseoApi | undefined, agentId: string): void {
      void this.ensure(paseo);
      loadedQueue.delete(agentId);
      loadedQueue.set(agentId, { readyAt: now() + LOADED_READ_DELAY_MS });
      if (loadedQueue.size > MAX_REPLAY_HINTS) {
        loadedQueue.delete(loadedQueue.keys().next().value!);
        seedScan = { pending: null };
      }
    },
    /**
     * Whether `parentAgentId` is known to have been fully covered by the registry:
     * true when an initial full seed scan has finished (even with 0 parents) or when that
     * specific parent was already listed and is not queued for reload/retry.
     */
    parentSeeded(parentAgentId: string): boolean {
      if (loadedQueue.has(parentAgentId)) return false;
      if (seedScan?.pending?.has(parentAgentId)) return false;
      if (scannedParents.has(parentAgentId)) return true;
      return initialScanComplete && seedScan === null;
    },

    /** The registry for a board; the first request waits for the first seed. */
    async read(paseo: PaseoApi | undefined, since?: string) {
      const expected = generation;
      await this.ensure(paseo);
      if (!starting || expected !== generation) return registry.read(since);
      const at = now();
      if (!refreshing && at >= nextRefreshAt) {
        const loaded = new Map([...loadedQueue].filter(([, hint]) => hint.readyAt <= at));
        const scanDue = seedScan?.pending
          ? hasReadyParent(seedScan.pending)
          : seedScan !== null || !feed;
        if (scanDue || loaded.size > 0) {
          const first = !hasListedParent;
          const run = runRefresh(loaded, expected);
          if (!first) return registry.read(since);
          await run;
          if (expected !== generation) return registry.read(since);
          // Metadata discovery alone does not consume the first list's facts wait.
          if (!hasListedParent) return registry.read(since);
          await registry.facts?.settle(FIRST_READ_FACTS_MS);
        }
      }
      return registry.read(since);
    },
    /** Releases the event feed, closes any active seed connection, and clears cached state until started again. */
    stop(): void {
      generation += 1;
      stopFeed?.();
      stopFeed = null;
      clearTimeout(seedTimer);
      closeDaemon();
      starting = null;
      feed = false;
      refreshing = null;
      seedScan = { pending: null };
      nextRefreshAt = Number.NEGATIVE_INFINITY;
      retryDelay = RESEED_WITHOUT_FEED_MS;
      hasListedParent = false;
      initialScanComplete = false;
      scannedParents.clear();
      loadedQueue.clear();
      registry.clear?.();
    },
    dropParent(parentAgentId: string): void {
      loadedQueue.delete(parentAgentId);
      scannedParents.delete(parentAgentId);
      const pending = seedScan?.pending;
      if (pending?.delete(parentAgentId) && pending.size === 0) {
        seedScan = null;
        initialScanComplete = true;
      }
      registry.dropParent(parentAgentId);
    },

  };
}

export type SubagentWatch = Omit<ReturnType<typeof createSubagentWatch>, "parentSeeded"> & { parentSeeded?: (parentAgentId: string) => boolean };
