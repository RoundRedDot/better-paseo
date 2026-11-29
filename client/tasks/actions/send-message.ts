import type { PaseoApi } from "@getpaseo/client";
import type { TaskIssue } from "../../../shared/task-availability";
import { turnRunning, type TaskCard } from "../model";

export type TaskActiveTurnBehavior = "interrupt" | "steer";

/**
 * Built-in providers whose running turns accept a steered message mid-turn.
 * Other providers replace the running turn, so sending mid-turn requires confirmation.
 */
export const STEERING_PROVIDERS: readonly string[] = ["claude", "codex", "pi", "opencode", "omp"];

export type TaskSendOptions = { activeTurnBehavior?: TaskActiveTurnBehavior };

export type TaskSendNote = "steer" | "closed" | "failed" | null;

export type TaskSendConfirmReason =
  | "interrupt"
  | "pendingPermissionSteer"
  | "pendingPermissionInterrupt";

export type TaskSendPlan =
  | { kind: "send"; note: TaskSendNote; options: undefined }
  | { kind: "steer"; note: "steer"; options: { activeTurnBehavior: "steer" } }
  | { kind: "confirm"; reason: TaskSendConfirmReason; options: TaskSendOptions | undefined }
  | { kind: "unavailable"; reason: "archived" | "subagent" };

/** Whether a card can receive a direct follow-up message from the Tasks board. */
export function canReplyToCard(card: Pick<TaskCard, "archived" | "subagent">): boolean {
  return !card.archived && !card.subagent;
}

/** Only block upfront when the host or agent itself is known to be unreachable. */
export function sendBlockingIssue(card: Pick<TaskCard, "availability">): TaskIssue | null {
  const issue = card.availability?.issue ?? null;
  if (issue?.code === "host_unavailable" || issue?.code === "agent_missing") return issue;
  return null;
}

/**
 * Decide how a follow-up message to `card` should be delivered so the UI hint,
 * confirmation dialog, and `paseo.agents.ref(id).send` call always agree.
 */
export function planTaskSend(
  card: Pick<TaskCard, "provider" | "lane" | "status" | "waitingOnSubtasks" | "permission" | "closed" | "archived" | "subagent">,
): TaskSendPlan {
  if (card.archived) return { kind: "unavailable", reason: "archived" };
  if (card.subagent) return { kind: "unavailable", reason: "subagent" };

  const steerable = STEERING_PROVIDERS.includes(card.provider);
  const waiting = card.lane === "needs_input" || card.permission !== null;

  if (waiting) {
    return {
      kind: "confirm",
      reason: steerable ? "pendingPermissionSteer" : "pendingPermissionInterrupt",
      options: steerable ? { activeTurnBehavior: "steer" } : undefined,
    };
  }

  if (turnRunning(card)) {
    return steerable
      ? { kind: "steer", note: "steer", options: { activeTurnBehavior: "steer" } }
      : { kind: "confirm", reason: "interrupt", options: undefined };
  }

  const note: TaskSendNote = card.closed ? "closed" : card.status === "failed" ? "failed" : null;
  return { kind: "send", note, options: undefined };
}

/** Generate a deduplication messageId for `send`. */
export function newSendMessageId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoObj?.randomUUID === "function") return cryptoObj.randomUUID();
  const hex = (count: number) => Array.from({ length: count }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/** Send a follow-up message to a task's agent using the computed delivery options. */
export async function sendTaskMessage(
  paseo: PaseoApi,
  agentId: string,
  text: string,
  options?: { activeTurnBehavior?: TaskActiveTurnBehavior; messageId?: string },
): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  const messageId = options?.messageId ?? newSendMessageId();
  await paseo.agents.ref(agentId).send(trimmed, {
    messageId,
    ...(options?.activeTurnBehavior ? { activeTurnBehavior: options.activeTurnBehavior } : null),
  });
}

export interface ReplyDialogState {
  agentId: string;
}

export interface ReplyDialogStore {
  get(): ReplyDialogState | null;
  subscribe(listener: () => void): () => void;
  open(agentId: string): void;
  close(): void;
  draft(agentId: string): string;
  setDraft(agentId: string, text: string): void;
  clearDraft(agentId: string): void;
  isPending(agentId: string): boolean;
  setPending(agentId: string, pending: boolean): void;
}

/** Shared reply dialog, draft, and in-flight pending state for one client. */
export function createReplyDialogStore(): ReplyDialogStore {
  let state: ReplyDialogState | null = null;
  const drafts = new Map<string, string>();
  const pending = new Set<string>();
  const listeners = new Set<() => void>();
  const publish = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open(agentId: string) {
      if (state?.agentId === agentId) return;
      if (state && pending.has(state.agentId)) return;
      state = { agentId };
      publish();
    },
    close() {
      if (state === null || pending.has(state.agentId)) return;
      state = null;
      publish();
    },
    draft(agentId: string) {
      return drafts.get(agentId) ?? "";
    },
    setDraft(agentId: string, text: string) {
      if ((drafts.get(agentId) ?? "") === text) return;
      if (text) drafts.set(agentId, text);
      else drafts.delete(agentId);
      publish();
    },
    clearDraft(agentId: string) {
      if (!drafts.has(agentId)) return;
      drafts.delete(agentId);
      publish();
    },
    isPending(agentId: string) {
      return pending.has(agentId);
    },
    setPending(agentId: string, on: boolean) {
      if (pending.has(agentId) === on) return;
      if (on) pending.add(agentId);
      else pending.delete(agentId);
      publish();
    },
  };
}

const replyStores = new WeakMap<PaseoApi, ReplyDialogStore>();

export function replyDialogStore(paseo: PaseoApi): ReplyDialogStore {
  let store = replyStores.get(paseo);
  if (!store) replyStores.set(paseo, (store = createReplyDialogStore()));
  return store;
}
