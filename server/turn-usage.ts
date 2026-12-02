import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PaseoAgentTimelineHandle } from "./paseo-types";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { pluginDataDir } from "./plugin-data";
import { onHookEvent } from "./hooks";
import { canAutoReadTimeline } from "../shared/auto-read-timeline";
import { turnError, type TurnItem } from "./turn-error";
import { ensureTurnRef, isTurnRefExempt, lastPrimaryReplyText, resolveTurnRefsDir, type TurnRefAgent } from "./turn-refs";
import { lastTurnsRpc, recordedTurnSchema, turnUsageRpc, turnUsageSchema, type LastTurn, type RecordedTurn } from "../shared/turn-usage-rpc";

/** A file-name safe agent ID; anything else is neither read nor written. */
const AGENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
/** The turns kept per agent; the oldest go first. */
const TURNS_KEPT = 500;

const ledgerSchema = z.array(recordedTurnSchema);

export function turnUsageDir(): string {
  return join(pluginDataDir(), "turn-usage");
}

/** One JSON file per agent. Writes to an agent run one at a time. */
export function createTurnUsageLedger(dir: string) {
  const queues = new Map<string, Promise<unknown>>();

  async function load(agentId: string): Promise<RecordedTurn[]> {
    try {
      return ledgerSchema.parse(JSON.parse(await readFile(join(dir, `${agentId}.json`), "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  function queued<T>(agentId: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(agentId) ?? Promise.resolve()).catch(() => {}).then(task);
    queues.set(agentId, run);
    void run.finally(() => { if (queues.get(agentId) === run) queues.delete(agentId); }).catch(() => {});
    return run;
  }

  return {
    read(agentId: string): Promise<RecordedTurn[]> {
      if (!AGENT_ID_PATTERN.test(agentId)) return Promise.resolve([]);
      return queued(agentId, () => load(agentId)).catch(() => []);
    },
    record(agentId: string, turn: RecordedTurn): Promise<void> {
      if (!AGENT_ID_PATTERN.test(agentId)) return Promise.resolve();
      return queued(agentId, async () => {
        const turns = await load(agentId);
        // A completion without usage leaves the agent's previous figure in
        // place. The same figure again is that stale reading, not this turn's.
        let entry = turn;
        if (turn.usage) {
          const counted = turns.findLast((recorded) => recorded.usage);
          if (counted && JSON.stringify(counted.usage) === JSON.stringify(turn.usage)) {
            const { usage: _stale, ...timing } = turn;
            entry = timing;
          }
        }
        // Keep every known end, including one without usage, so it supersedes the previous turn.
        turns.push(entry);
        await mkdir(dir, { recursive: true });
        const path = join(dir, `${agentId}.json`);
        const temp = `${path}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify(turns.slice(-TURNS_KEPT)));
        await rename(temp, path);
      });
    },
  };
}

export { turnError };

/** The host may omit hook timeline items; match the tail to the recorded turn. */
async function readTurnTail(timeline: PaseoAgentTimelineHandle, turnId: string): Promise<TurnItem[]> {
  const page = await timeline.refetch({ direction: "tail", projection: "projected", limit: 1 });
  const last = page.entries.at(-1);
  return !page.error && last?.turnId === turnId ? [last.item] : [];
}

/** The turn's own items from the timeline's tail, so a trailing tool call or card does not hide its reply. */
export async function readTurnItems(timeline: PaseoAgentTimelineHandle, turnId: string, limit = 20): Promise<TurnItem[]> {
  const page = await timeline.refetch({ direction: "tail", projection: "projected", limit });
  if (page.error) return [];
  return page.entries.filter((entry) => entry.turnId === turnId).map((entry) => entry.item as TurnItem);
}

/** Turn starts kept in memory until their end; more than this means ends were missed. */
const STARTS_KEPT = 1_000;

/** The turn-reference preferences; null when they cannot be read. */
export interface TurnRefSettings {
  turnReferences: boolean;
  turnReferencesDir: string;
}

export interface TurnUsageServerOptions {
  readSettings?: () => Promise<TurnRefSettings | null>;
  ensureRef?: typeof ensureTurnRef;
}

/**
 * Records each turn's start and end as the daemon announces them, the usage of
 * each completed turn, and answers `turns.usage`. The daemon updates the
 * agent's `lastUsage` before it announces the end, so the refreshed agent
 * carries this turn's figure.
 */
export function registerTurnUsageServer(
  server: PluginServerContext,
  ledger = createTurnUsageLedger(turnUsageDir()),
  now = () => Date.now(),
  { readSettings, ensureRef = ensureTurnRef }: TurnUsageServerOptions = {},
): void {
  const starts = new Map<string, number>();
  /** Each agent's turn ends still being recorded, so `turns.usage` and `turns.last` answer with them. */
  const ending = new Map<string, Set<Promise<void>>>();
  const key = (agentId: string, turnId: string) => `${agentId}\n${turnId}`;
  const pending = (agentId: string) => Promise.allSettled([...(ending.get(agentId) ?? [])]);

  onHookEvent(server, "agent.turn.before", ({ agent, turnId }) => {
    if (!turnId) return;
    starts.set(key(agent.id, turnId), now());
    if (starts.size > STARTS_KEPT) starts.delete(starts.keys().next().value!);
  });

  onHookEvent(server, "agent.turn.after", (event, context) => {
    const { agent, turnId, outcome } = event;
    // Paseo 0.14 and 0.15 send the turn's items; 0.16 sends none.
    const timeline = (event as { timeline?: readonly TurnItem[] }).timeline;
    const paseo = context?.paseo;
    if (!turnId) return;
    const endedAt = now();
    const startedAt = starts.get(key(agent.id, turnId));
    starts.delete(key(agent.id, turnId));
    const done = (async () => {
      let items: readonly TurnItem[] = timeline ?? [];
      let refSettings: TurnRefSettings | null = null;
      if (readSettings && outcome.kind === "completed") {
        try { refSettings = await readSettings(); }
        catch { /* Unreadable settings leave references off for this turn. */ }
      }
      const refsOn = refSettings?.turnReferences === true;
      if ((agent.provider === "claude" || refsOn) && outcome.kind === "completed" && items.length === 0) {
        try {
          if (paseo) items = await readTurnItems(paseo.agents.ref(agent.id).timeline, turnId);
        } catch {
          // A failed timeline read costs error detection, never the turn record.
        }
      }
      const error = turnError(agent.provider, outcome, items);
      const timing = {
        turnId,
        ...(startedAt !== undefined && startedAt <= endedAt ? { startedAt } : {}),
        endedAt,
        ...(error !== undefined ? { error } : {}),
      };
      let usage: RecordedTurn["usage"];
      let snapshotAgent: { lastUsage?: unknown; labels?: Readonly<Record<string, string>>; background?: boolean; parentAgentId?: string | null; title?: string | null } | undefined;
      if (outcome.kind === "completed") {
        try {
          snapshotAgent = (await paseo?.agents.ref(agent.id).refresh())?.agent;
          const parsed = turnUsageSchema.safeParse(snapshotAgent?.lastUsage);
          if (parsed.success && Object.keys(parsed.data).length) usage = parsed.data;
        } catch {
          // A missed reading costs one turn's figures, never its timing.
        }
      }
      let ref: string | undefined;
      // The hook's agent has no labels; without the snapshot's, a helper cannot be ruled out.
      if (refsOn && outcome.kind === "completed" && snapshotAgent?.labels) {
        try {
          const exempt: TurnRefAgent = {
            provider: agent.provider,
            title: agent.title ?? snapshotAgent.title ?? null,
            background: agent.background === true || snapshotAgent.background === true,
            parentAgentId: agent.parentAgentId ?? snapshotAgent.parentAgentId ?? null,
            labels: snapshotAgent.labels,
          };
          if (!isTurnRefExempt(exempt, outcome, items)) {
            const earlier = await ledger.read(agent.id);
            ref = earlier.find((turn) => turn.turnId === turnId)?.ref
              ?? await ensureRef({
                refsDir: resolveTurnRefsDir(refSettings?.turnReferencesDir),
                provider: agent.provider,
                agentId: agent.id,
                turnId,
                assistantText: lastPrimaryReplyText(items) ?? "",
                existingAgentRefs: earlier.flatMap((turn) => (turn.ref ? [turn.ref] : [])),
              });
          }
        } catch (failure) {
          console.warn("[better-paseo] turn reference not assigned", failure instanceof Error ? failure.message : failure);
        }
      }
      const entry = { ...timing, ...(usage ? { usage } : {}), ...(ref ? { ref } : {}) };
      try { await ledger.record(agent.id, entry); }
      catch { /* A full disk costs the record, never the turn. */ }
    })();
    const inFlight = ending.get(agent.id) ?? new Set<Promise<void>>();
    inFlight.add(done);
    ending.set(agent.id, inFlight);
    void done.finally(() => {
      inFlight.delete(done);
      if (inFlight.size === 0 && ending.get(agent.id) === inFlight) ending.delete(agent.id);
    }).catch(() => {});
    return done;
  });

  server.handle(turnUsageRpc, async ({ agentId, since }) => {
    await pending(agentId);
    return { turns: (await ledger.read(agentId)).filter((turn) => since === undefined || turn.endedAt >= since) };
  });

  server.handle(lastTurnsRpc, async ({ agentIds }, { paseo }) => {
    const turns = await Promise.all([...new Set(agentIds)].map(async (agentId): Promise<LastTurn | null> => {
      await pending(agentId);
      const turns = await ledger.read(agentId);
      // Hook reads for an older turn can finish after the newest turn is written.
      let last: RecordedTurn | undefined;
      let lastCosted: RecordedTurn | undefined;
      for (const turn of turns) {
        if (!last || turn.endedAt >= last.endedAt) last = turn;
        if (turn.usage?.totalCostUsd !== undefined && (!lastCosted || turn.endedAt >= lastCosted.endedAt)) lastCosted = turn;
      }
      let error = last?.error;
      if (last && !error && last.usage?.inputTokens === 0 && last.usage.outputTokens === 0) {
        try {
          const source = paseo.agents.ref(agentId);
          const snapshot = await source.refresh();
          if (snapshot?.agent.provider === "claude" && canAutoReadTimeline(snapshot.agent)) {
            error = turnError("claude", { kind: "completed" }, await readTurnTail(source.timeline, last.turnId));
          }
        } catch {
          // The recorded timing remains available if the timeline cannot be read.
        }
      }
      const { inputTokens, cachedInputTokens, outputTokens } = last?.usage ?? {};
      const tokens = inputTokens !== undefined || cachedInputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, cachedInputTokens, outputTokens } : undefined;
      const cost = lastCosted?.usage?.totalCostUsd;
      return last
        ? {
            agentId,
            ...(last.startedAt !== undefined ? { startedAt: last.startedAt } : {}),
            endedAt: last.endedAt,
            ...(tokens && !error ? { tokens } : {}),
            ...(error !== undefined ? { error } : {}),
            ...(cost !== undefined ? { totalCostUsd: cost } : {}),
            ...(last.ref ? { ref: last.ref } : {}),
          }
        : null;
    }));
    return { turns: turns.filter((turn): turn is LastTurn => turn !== null) };
  });
}
