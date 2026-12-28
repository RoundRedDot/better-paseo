import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { toolDescriptionsRpc } from "../shared/tool-description-rpc";
import { sessionHome, sessionHomes, type SessionHomes } from "./session-home";
import { requireTaskRead } from "./tasks/access";
import { claudeProjectName } from "./tasks/session-tokens";

/**
 * Shell tool descriptions read from the provider's own session file.
 *
 * Claude Code's Bash calls carry a `description` in their input, written by
 * the model next to the command ("Run the plugin tests"). Paseo's `shell`
 * detail keeps the command and drops the rest of the input, so the timeline a
 * plugin receives has no description to show. The session JSONL on the
 * daemon host still holds every `tool_use` block with its full input, keyed
 * by the same call ID the timeline carries. Each file is read once and then
 * only what was appended since.
 *
 * Subagent files under `<session>/subagents/` use the same shape and are
 * read too, so a subagent's own commands keep their descriptions.
 */

export interface ToolDescriptionAgent {
  provider: string;
  cwd: string;
  persistence?: { sessionId?: string | null } | null;
}

/** A session ID safe to put in a file name. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/;
/** A session file not found is looked for again after this long. */
const MISS_RETRY_MS = 2_000;
/** Longer descriptions than this are cut; a row shows a line anyway. */
const DESCRIPTION_MAX = 500;
/** Session files kept in the read caches; the oldest go first. */
const MAX_SESSIONS = 100;
/** Only Claude's Bash calls write a step description this plugin shows. */
const SHELL_TOOL = /^(bash|shell)$/i;

function remember<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value!);
}

function rememberNumber(map: Map<string, number>, key: string, value: number, max: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value!);
}

type Descriptions = Map<string, string>;

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Fold one JSONL line into the session's call ID → description map.
 *
 * Claude writes an assistant message whose `content` holds `tool_use` blocks
 * (`{ id, name, input: { command, description } }`); only a Bash block with a
 * readable description is kept. Lines that are not assistant messages, or
 * that mention neither `tool_use` nor `description`, are skipped without
 * parsing.
 */
export function foldToolDescriptions(descriptions: Descriptions, line: string): void {
  if (!line.includes('"tool_use"') || !line.includes('"description"')) return;
  try {
    const entry = JSON.parse(line) as { type?: unknown; message?: { content?: unknown } };
    if (entry.type !== "assistant" || !Array.isArray(entry.message?.content)) return;
    for (const block of entry.message.content) {
      if (!block || typeof block !== "object") continue;
      const { type, id, name, input } = block as { type?: unknown; id?: unknown; name?: unknown; input?: unknown };
      if (type !== "tool_use" || typeof id !== "string" || id.length === 0) continue;
      if (typeof name !== "string" || !SHELL_TOOL.test(name)) continue;
      if (!input || typeof input !== "object") continue;
      const description = nonEmptyString((input as Record<string, unknown>).description);
      if (description) descriptions.set(id, description.slice(0, DESCRIPTION_MAX));
    }
  } catch {
    // A line cut short or not JSON: skip it.
  }
}

/** Bytes read per step, so a large first read never holds a whole file. */
const CHUNK = 4 * 1024 * 1024;
const NEWLINE = 0x0a;

/** A session file read up to `offset`, the last complete line; `fold` takes each new line. */
interface Tail<S> {
  offset: number;
  state: S;
}

async function readNewLines<S>(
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
  // Shorter than read: the file was replaced. Read it again.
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
      // The file shrank and was replaced since `stat`: start over next call.
      if (bytesRead === 0) break;
      const end = buffer.lastIndexOf(NEWLINE, bytesRead - 1);
      // No whole line yet: wait for the rest, unless one line outgrows a chunk (skipped).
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

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

const exists = (path: string) => stat(path).then(() => true, () => false);

export interface ToolDescriptionReader {
  /** The descriptions of `callIds` that the agent's session file holds. */
  read(agent: ToolDescriptionAgent, callIds: readonly string[]): Promise<Record<string, string>>;
}

export function createToolDescriptionReader(options: SessionHomes & { now?: () => number } = {}): ToolDescriptionReader {
  const now = options.now ?? Date.now;
  const tails = new Map<string, Tail<Descriptions>>();
  /** One read per file at a time: two concurrent reads would advance one offset twice. */
  const queues = new Map<string, Promise<unknown>>();
  /** Session files found, by session ID. */
  const found = new Map<string, string>();
  /** When a session's file was last looked for in vain. */
  const missed = new Map<string, number>();

  function readTail(path: string): Promise<Descriptions | null> {
    const prior = queues.get(path) ?? Promise.resolve();
    const run = prior.catch(() => {}).then(() => readNewLines(path, tails, () => new Map(), foldToolDescriptions));
    queues.set(path, run);
    return run.finally(() => { if (queues.get(path) === run) queues.delete(path); });
  }

  async function claudeFile(claudeDir: string, cwd: string, sessionId: string): Promise<string | null> {
    const key = `${claudeDir}\n${sessionId}`;
    const known = found.get(key);
    if (known) return known;
    const missedAt = missed.get(key);
    if (missedAt !== undefined && now() - missedAt < MISS_RETRY_MS) return null;
    const projects = join(claudeDir, "projects");
    const file = `${sessionId}.jsonl`;
    // The folder is named after the working directory; a symlinked one (/tmp) is named after its real path.
    let path: string | null = null;
    const guess = join(projects, claudeProjectName(cwd), file);
    if (await exists(guess)) path = guess;
    else {
      for (const name of await names(projects)) {
        const candidate = join(projects, name, file);
        if (await exists(candidate)) { path = candidate; break; }
      }
    }
    if (path) {
      remember(found, key, path, MAX_SESSIONS);
      missed.delete(key);
    } else {
      rememberNumber(missed, key, now(), MAX_SESSIONS);
    }
    return path;
  }

  return {
    async read(agent, callIds) {
      const wanted = [...new Set(callIds)];
      if (wanted.length === 0) return {};
      const sessionId = agent.persistence?.sessionId;
      if (!sessionId || !SESSION_ID.test(sessionId)) return {};
      try {
        const location = await sessionHome(agent.provider, options);
        if (location?.family !== "claude") return {};
        const main = await claudeFile(location.dir, agent.cwd, sessionId);
        if (!main) return {};
        if (!(await exists(main))) {
          found.delete(`${location.dir}\n${sessionId}`);
          return {};
        }
        while (tails.size > MAX_SESSIONS) tails.delete(tails.keys().next().value!);
        const remaining = new Set(wanted);
        const descriptions: Record<string, string> = {};
        const absorb = (state: Descriptions) => {
          for (const id of remaining) {
            const value = state.get(id);
            if (value) {
              descriptions[id] = value;
              remaining.delete(id);
            }
          }
        };
        const readFile = async (file: string): Promise<void> => {
          let state: Descriptions | null;
          try {
            state = await readTail(file);
          } catch {
            // One unreadable subagent file does not hide the main session's descriptions.
            return;
          }
          if (state) absorb(state);
        };
        await readFile(main);
        if (remaining.size > 0) {
          const subagentDir = join(main.slice(0, -".jsonl".length), "subagents");
          const subagents = (await names(subagentDir)).filter((name) => name.endsWith(".jsonl")).map((name) => join(subagentDir, name));
          for (const file of subagents) {
            if (remaining.size === 0) break;
            await readFile(file);
          }
        }
        return descriptions;
      } catch {
        // An unreadable session file leaves the row with its command.
        return {};
      }
    },
  };
}

/**
 * Serves `tools.descriptions`. The agent's provider, working directory and
 * session ID come from the caller's own scoped snapshot on the daemon, so
 * access checks run on every request; the description comes from the
 * provider's session file on this host.
 */
export function registerToolDescriptionsServer(
  server: PluginServerContext,
  reader: ToolDescriptionReader = createToolDescriptionReader(sessionHomes(server)),
): void {
  server.handle(toolDescriptionsRpc, async ({ agentId, callIds }, context) => {
    requireTaskRead(context);
    const source = await context.paseo.agents.ref(agentId).refresh();
    const agent = source?.agent;
    if (!agent) return { descriptions: {} };
    return { descriptions: await reader.read(agent, callIds) };
  });
}
