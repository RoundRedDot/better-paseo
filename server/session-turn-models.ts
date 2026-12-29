import { sessionHome, type SessionHomes } from "./session-home";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, isAbsolute } from "node:path";
import type { SessionTurnModel } from "../shared/turn-usage-rpc";
import { claudeProjectName } from "./tasks/session-tokens";

/**
 * Per-turn / per-reply model and thinking level read from a provider's own
 * session file on disk, so historical turns recorded before this plugin
 * captured model snapshots (or while the plugin was not running) still show
 * the exact model and thinking level used when each reply was generated.
 *
 * - Claude: `<config>/projects/<cwd>/<session>.jsonl` — every assistant line
 *   carries `message.id`, `message.model`, `timestamp`, and `effort`.
 * - Codex: `<codex>/sessions/YYYY/MM/DD/*-<session>.jsonl` — `turn_context`
 *   carries `payload.model` and `payload.effort`; assistant messages and
 *   `task_complete` carry `timestamp` (and assistant messages carry `payload.id`).
 * - OMP / Pi: `persistence.nativeHandle` (a `.jsonl` path) — `model_change`
 *   and `thinking_level_change` set the active model/level; assistant `message`
 *   entries carry `timestamp`, `message.provider`, and `message.model`.
 */

export interface SessionModelAgent {
  provider: string;
  cwd: string;
  createdAt: string;
  persistence?: {
    sessionId?: string | null;
    nativeHandle?: string | null;
  } | null;
}

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/;
const CHUNK = 4 * 1024 * 1024;
const NEWLINE = 0x0a;
const MISS_RETRY_MS = 30_000;

interface Tail<S> {
  offset: number;
  state: S;
}

async function readTail<S>(
  path: string,
  tails: Map<string, Tail<S>>,
  fresh: () => S,
  fold: (state: S, line: string) => void,
): Promise<S | null> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    tails.delete(path);
    return null;
  }
  let tail = tails.get(path);
  if (!tail || size < tail.offset) {
    tail = { offset: 0, state: fresh() };
    tails.set(path, tail);
  }
  if (size === tail.offset) return tail.state;
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(Math.min(CHUNK, size - tail.offset));
    while (tail.offset < size) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - tail.offset), tail.offset);
      if (bytesRead === 0) break;
      const end = buffer.lastIndexOf(NEWLINE, bytesRead - 1);
      if (end < 0) {
        if (bytesRead < CHUNK) break;
        tail.offset += bytesRead;
        continue;
      }
      for (const line of buffer.toString("utf8", 0, end).split("\n")) fold(tail.state, line);
      tail.offset += end + 1;
    }
  } finally {
    await handle.close();
  }
  return tail.state;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

interface ClaudeState {
  byMessageId: Map<string, SessionTurnModel>;
  ordered: SessionTurnModel[];
}

function foldClaude(state: ClaudeState, line: string): void {
  if (!line.includes('"assistant"') || !line.includes('"model"')) return;
  try {
    const entry = JSON.parse(line) as {
      type?: string;
      timestamp?: unknown;
      effort?: unknown;
      message?: { id?: unknown; model?: unknown };
    };
    if (entry.type !== "assistant") return;
    const model = nonEmptyString(entry.message?.model);
    if (!model || model === "<synthetic>") return;
    const at = parseTimestamp(entry.timestamp);
    if (at === null) return;
    const messageId = nonEmptyString(entry.message?.id);
    const effort = nonEmptyString(entry.effort);
    const record: SessionTurnModel = {
      ...(messageId ? { messageId } : {}),
      at,
      model,
      ...(effort ? { thinkingOptionId: effort } : {}),
    };
    if (messageId) {
      const existing = state.byMessageId.get(messageId);
      if (existing) {
        existing.at = at;
        existing.model = model;
        if (effort) existing.thinkingOptionId = effort;
        return;
      }
      state.byMessageId.set(messageId, record);
    }
    state.ordered.push(record);
  } catch {
    // Skip malformed or partial lines.
  }
}

interface CodexState {
  currentModel: string | null;
  currentEffort: string | null;
  records: SessionTurnModel[];
}

function foldCodex(state: CodexState, line: string): void {
  if (!line.includes('"turn_context"') && !line.includes('"assistant"') && !line.includes('"task_complete"')) return;
  try {
    const entry = JSON.parse(line) as {
      type?: string;
      timestamp?: unknown;
      payload?: {
        type?: string;
        role?: string;
        id?: unknown;
        model?: unknown;
        effort?: unknown;
      };
    };
    const payload = entry.payload;
    if (!payload) return;
    if (entry.type === "turn_context") {
      const model = nonEmptyString(payload.model);
      if (model) state.currentModel = model;
      const effort = nonEmptyString(payload.effort);
      if (effort) state.currentEffort = effort;
      else if (payload.effort === null) state.currentEffort = null;
      return;
    }
    if (!state.currentModel) return;
    const at = parseTimestamp(entry.timestamp);
    if (at === null) return;
    if (entry.type === "response_item" && payload.type === "message" && payload.role === "assistant") {
      const messageId = nonEmptyString(payload.id);
      state.records.push({
        ...(messageId ? { messageId } : {}),
        at,
        model: state.currentModel,
        ...(state.currentEffort !== null ? { thinkingOptionId: state.currentEffort } : {}),
      });
    } else if (entry.type === "event_msg" && payload.type === "task_complete") {
      state.records.push({
        at,
        model: state.currentModel,
        ...(state.currentEffort !== null ? { thinkingOptionId: state.currentEffort } : {}),
      });
    }
  } catch {
    // Skip malformed or partial lines.
  }
}

interface OmpPiState {
  currentModel: string | null;
  currentThinking: string | null;
  records: SessionTurnModel[];
}

function formatProviderModel(provider: string | null, model: string | null): string | null {
  if (!model) return null;
  if (!provider || model.includes("/")) return model;
  return `${provider}/${model}`;
}

function foldOmpPi(state: OmpPiState, line: string): void {
  if (!line.includes('"model_change"') && !line.includes('"thinking_level_change"') && !line.includes('"assistant"')) return;
  try {
    const entry = JSON.parse(line) as {
      type?: string;
      timestamp?: unknown;
      model?: unknown;
      modelId?: unknown;
      provider?: unknown;
      thinkingLevel?: unknown;
      message?: {
        role?: string;
        provider?: unknown;
        model?: unknown;
      };
    };
    if (entry.type === "model_change") {
      const direct = nonEmptyString(entry.model);
      const composed = formatProviderModel(nonEmptyString(entry.provider), nonEmptyString(entry.modelId));
      const next = direct ?? composed;
      if (next) state.currentModel = next;
      return;
    }
    if (entry.type === "thinking_level_change") {
      const level = nonEmptyString(entry.thinkingLevel);
      state.currentThinking = level;
      return;
    }
    if (entry.type === "message" && entry.message?.role === "assistant") {
      const at = parseTimestamp(entry.timestamp);
      if (at === null) return;
      const msgModel = formatProviderModel(nonEmptyString(entry.message.provider), nonEmptyString(entry.message.model));
      const model = msgModel ?? state.currentModel;
      if (!model) return;
      state.records.push({
        at,
        model,
        ...(state.currentThinking !== null ? { thinkingOptionId: state.currentThinking } : {}),
      });
    }
  } catch {
    // Skip malformed or partial lines.
  }
}

function localDay(ms: number, shiftDays: number): string[] {
  const day = new Date(ms + shiftDays * 24 * 60 * 60 * 1000);
  return [
    String(day.getFullYear()),
    String(day.getMonth() + 1).padStart(2, "0"),
    String(day.getDate()).padStart(2, "0"),
  ];
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

function isSafeSessionPath(nativeHandle: string, roots: readonly string[]): boolean {
  if (!isAbsolute(nativeHandle) || !nativeHandle.endsWith(".jsonl") || nativeHandle.includes("..")) return false;
  return roots.some((root) => nativeHandle.startsWith(root.endsWith("/") ? root : `${root}/`));
}

export interface SessionModelReader {
  read(agent: SessionModelAgent, since?: number): Promise<SessionTurnModel[]>;
}

export function createSessionModelReader(options: SessionHomes & {
  ompDir?: string;
  piDir?: string;
  now?: () => number;
} = {}): SessionModelReader {
  const now = options.now ?? Date.now;
  const home = homedir();
  const ompDir = options.ompDir ?? join(home, ".omp");
  const piDir = options.piDir ?? join(home, ".pi");

  const claudeTails = new Map<string, Tail<ClaudeState>>();
  const codexTails = new Map<string, Tail<CodexState>>();
  const ompPiTails = new Map<string, Tail<OmpPiState>>();
  const found = new Map<string, string>();
  const missed = new Map<string, number>();

  async function locate(key: string, search: () => Promise<string | null>): Promise<string | null> {
    const known = found.get(key);
    if (known) return known;
    const missedAt = missed.get(key);
    if (missedAt !== undefined && now() - missedAt < MISS_RETRY_MS) return null;
    const path = await search();
    if (path) {
      found.set(key, path);
      missed.delete(key);
    } else {
      missed.set(key, now());
    }
    return path;
  }

  const exists = (path: string) => stat(path).then(() => true, () => false);

  function claudeFile(claudeDir: string, cwd: string, sessionId: string): Promise<string | null> {
    return locate(`claude:${claudeDir}:${sessionId}`, async () => {
      const projects = join(claudeDir, "projects");
      const file = `${sessionId}.jsonl`;
      const guess = join(projects, claudeProjectName(cwd), file);
      if (await exists(guess)) return guess;
      for (const name of await names(projects)) {
        const path = join(projects, name, file);
        if (await exists(path)) return path;
      }
      return null;
    });
  }

  function codexFile(codexDir: string, createdAt: string, sessionId: string): Promise<string | null> {
    return locate(`codex:${codexDir}:${sessionId}`, async () => {
      const sessions = join(codexDir, "sessions");
      const suffix = `-${sessionId}.jsonl`;
      const pick = async (dir: string) => {
        const name = (await names(dir)).find((entry) => entry.endsWith(suffix));
        return name ? join(dir, name) : null;
      };
      const created = Date.parse(createdAt);
      for (const shift of Number.isFinite(created) ? [0, -1, 1] : []) {
        const path = await pick(join(sessions, ...localDay(created, shift)));
        if (path) return path;
      }
      for (const year of (await names(sessions)).sort().reverse()) {
        for (const month of (await names(join(sessions, year))).sort().reverse()) {
          for (const day of (await names(join(sessions, year, month))).sort().reverse()) {
            const path = await pick(join(sessions, year, month, day));
            if (path) return path;
          }
        }
      }
      return null;
    });
  }

  function ompPiFile(provider: string, sessionId: string, nativeHandle: string | null | undefined): Promise<string | null> {
    const allowedRoots = provider === "omp" ? [ompDir] : [piDir];
    if (nativeHandle && isSafeSessionPath(nativeHandle, allowedRoots)) {
      return Promise.resolve(nativeHandle);
    }
    return locate(`${provider}:${sessionId}`, async () => {
      const base = provider === "omp" ? join(ompDir, "agent", "sessions") : join(piDir, "agent", "sessions");
      const suffix = `_${sessionId}.jsonl`;
      for (const dir of await names(base)) {
        const match = (await names(join(base, dir))).find((entry) => entry.endsWith(suffix));
        if (match) return join(base, dir, match);
      }
      return null;
    });
  }

  return {
    async read(agent: SessionModelAgent, since?: number): Promise<SessionTurnModel[]> {
      const sessionId = agent.persistence?.sessionId;
      if (!sessionId || !SESSION_ID.test(sessionId)) return [];
      const filter = (records: readonly SessionTurnModel[]) =>
        since === undefined ? [...records] : records.filter((record) => record.at >= since);
      try {
        const location = agent.provider === "omp" || agent.provider === "pi" ? null : await sessionHome(agent.provider, options);
        if (location?.family === "claude") {
          const path = await claudeFile(location.dir, agent.cwd, sessionId);
          if (!path) return [];
          const state = await readTail(path, claudeTails, () => ({ byMessageId: new Map(), ordered: [] }), foldClaude);
          if (!state) { found.delete(`claude:${location.dir}:${sessionId}`); return []; }
          return filter(state.ordered);
        }
        if (location?.family === "codex") {
          const path = await codexFile(location.dir, agent.createdAt, sessionId);
          if (!path) return [];
          const state = await readTail(path, codexTails, () => ({ currentModel: null, currentEffort: null, records: [] }), foldCodex);
          if (!state) { found.delete(`codex:${location.dir}:${sessionId}`); return []; }
          return filter(state.records);
        }
        if (agent.provider === "omp" || agent.provider === "pi") {
          const path = await ompPiFile(agent.provider, sessionId, agent.persistence?.nativeHandle);
          if (!path) return [];
          const state = await readTail(path, ompPiTails, () => ({ currentModel: null, currentThinking: null, records: [] }), foldOmpPi);
          if (!state) { found.delete(`${agent.provider}:${sessionId}`); return []; }
          return filter(state.records);
        }
      } catch {
        // An unreadable session file never blocks turn timing or usage.
      }
      return [];
    },
  };
}
