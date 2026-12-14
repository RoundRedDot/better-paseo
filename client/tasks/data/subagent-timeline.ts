import { useEffect, useState, useSyncExternalStore } from "react";
import { createFirstPromptStore, type FirstPrompt } from "./first-prompt";
import { createLastMessageStore, type LastMessage } from "./last-message";

/**
 * A provider subagent's prompt and latest reply, for its details. `PaseoApi`
 * cannot read a subagent's timeline, so the plugin server reads it off the
 * daemon (`tasks.subagent-timeline`); the stores are the agent ones, handed
 * a timeline that asks the server. The task the subagent was given is its
 * timeline's first user message, its report the last assistant message.
 */
export type SubagentTimelineLoader = (input: {
  parentAgentId: string;
  subagentId: string;
  direction: "after" | "tail";
  limit: number;
}) => Promise<{ rows: Array<{ type: string; text?: string; timestamp?: string }>; error: string | null }>;

let loader: SubagentTimelineLoader | null = null;

/** `chunk/entry` sets the loader. */
export function setSubagentTimelineLoader(next: SubagentTimelineLoader | null): void {
  loader = next;
}

/** How often a running subagent's latest reply is read again while its details show. */
const POLL_MS = 15_000;

/**
 * Composite store key for a provider subagent: a provider child ID is only
 * unique within its parent agent, so two parents with `child-1` never share
 * first-prompt or latest-reply cache slots.
 */
export function subagentPromptKey(parentAgentId: string, subagentId: string): string {
  return `${parentAgentId}\u0000${subagentId}`;
}

function parseSubagentPromptKey(storeKey: string): { parentAgentId: string; subagentId: string } | null {
  const sep = storeKey.indexOf("\u0000");
  if (sep <= 0 || sep >= storeKey.length - 1) return null;
  return {
    parentAgentId: storeKey.slice(0, sep),
    subagentId: storeKey.slice(sep + 1),
  };
}

const api = {
  agents: {
    ref: (storeKey: string) => ({
      timeline: {
        refetch(options: { direction?: string; limit?: number }) {
          const parsed = parseSubagentPromptKey(storeKey);
          const load = loader;
          if (!load || !parsed) return Promise.reject(new Error("No subagent timeline loader."));
          return load({
            parentAgentId: parsed.parentAgentId,
            subagentId: parsed.subagentId,
            direction: options.direction === "tail" ? "tail" : "after",
            limit: options.limit ?? 40,
          }).then((page) => ({
            entries: page.rows.map(({ timestamp, ...item }) => ({ timestamp, item })),
            error: page.error,
          }));
        },
      },
    }),
  },
} as unknown as Parameters<typeof createFirstPromptStore>[0];

const prompts = createFirstPromptStore(api);
const messages = createLastMessageStore(api);

export { prompts as subagentFirstPrompts };

/** Search and details share the first-message cache; a subagent always names its own parent. */
export function requestSubagentFirstPrompt(subagentId: string, parentAgentId: string, canRead?: () => boolean, owner?: object): Promise<void> {
  return prompts.request(subagentPromptKey(parentAgentId, subagentId), canRead, owner);
}

/**
 * A subagent's first prompt and latest reply, read while `auto` (its details
 * show); the reply again every 15 s while it runs, and when its status or
 * last update moves.
 */
export function useSubagentTimeline(
  subagent: { id: string; parentId: string; running: boolean; version: string },
  auto: boolean,
): { firstPrompt: { prompt: FirstPrompt; load(): void }; lastMessage: { prompt: LastMessage; load(): void } } {
  const { id, parentId, running } = subagent;
  const key = id && parentId ? subagentPromptKey(parentId, id) : "";
  const prompt = useSyncExternalStore(prompts.subscribe, () => prompts.readForDetails(key), () => prompts.readForDetails(key));
  useEffect(() => { if (auto && key) prompts.retain(key); }, [key, auto]);
  const message = useSyncExternalStore(messages.subscribe, () => messages.read(key), () => messages.read(key));
  const [tick, setTick] = useState(0);
  const version = `${subagent.version}|${tick}`;
  useEffect(() => {
    if (auto && key) void prompts.request(key);
  }, [key, auto]);
  useEffect(() => {
    if (auto && key) void messages.request(key, version);
  }, [key, auto, version]);
  useEffect(() => {
    if (!auto || !running || !id) return;
    const timer = setInterval(() => setTick((was) => was + 1), POLL_MS);
    return () => clearInterval(timer);
  }, [id, auto, running]);
  return {
    firstPrompt: { prompt, load: () => { if (key) void prompts.request(key); } },
    lastMessage: { prompt: message, load: () => { if (key) void messages.request(key, version); } },
  };

}
