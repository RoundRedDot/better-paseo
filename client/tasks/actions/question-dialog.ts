import type { PaseoApi } from "@getpaseo/client";
import { remoteCard, type TaskCard, type TaskHost, type TaskPermission } from "../model";
import { EMPTY_QUESTION_DRAFT, type QuestionDraft } from "../question-form";

/**
 * One question of one agent. Another host's agent names its host too: on the
 * all-hosts board an agent id is only unique per daemon, and an answer must
 * not reach a same-id agent on another host.
 */
export function questionRequestKey(card: TaskCard): string {
  const subParent = card.subagent ? (card.parent?.id ?? "") : null;
  const request = [card.id, card.permission?.requestId, card.permission?.questions];
  const withSub = subParent !== null ? [...request, `sub:${subParent}`] : request;
  return JSON.stringify(remoteCard(card) ? [...withSub, card.host!.id] : withSub);
}

export interface QuestionDialogState {
  agentId: string;
  /** `null` for a real Paseo agent task; parent agent ID (`""` if unknown) for a provider subagent card. */
  subagentParentId?: string | null;
  /** The host running the agent, when it is another host (the all-hosts board): the answer goes there. */
  host?: TaskHost;
  /**
   * Another host's agent's directory, taken when opened: its note's relative
   * paths resolve against it (for copying) after its card leaves. The board's
   * own host's dialog keeps none, as before: an HTML link there opens on this
   * machine, and a resolved one may find a same-named file beside it.
   */
  cwd?: string;
  key: string;
  permission: TaskPermission;
  draft: QuestionDraft;
  pending: boolean;
  submitted: boolean;
  error: string | null;
}

type SharedQuestions = {
  drafts: Map<string, QuestionDraft>;
  submitted: Set<string>;
  pending: Set<string>;
  peers: Set<(key: string, patch: Partial<QuestionDialogState> | null) => void>;
};

/** Shared across board locations and virtualised card remounts, scoped to one client. */
export function createQuestionDialogStore(shared: SharedQuestions = { drafts: new Map(), submitted: new Set(), pending: new Set(), peers: new Set() }) {
  let state: QuestionDialogState | null = null;
  const drafts = shared.drafts;
  const submitted = shared.submitted;
  const listeners = new Set<() => void>();
  const publish = (next: QuestionDialogState | null) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const receive = (key: string, patch: Partial<QuestionDialogState> | null) => {
    if (state?.key !== key) return;
    publish(patch ? { ...state, ...patch } : null);
  };
  const broadcast = (key: string, patch: Partial<QuestionDialogState> | null) => {
    receive(key, patch);
    for (const peer of [...shared.peers]) if (peer !== receive) peer(key, patch);
  };
  return {
    fork: () => createQuestionDialogStore(shared),
    get: () => state,
    isSubmitted(card: TaskCard) { return submitted.has(questionRequestKey(card)); },
    subscribe(listener: () => void) { listeners.add(listener); shared.peers.add(receive); return () => { listeners.delete(listener); if (!listeners.size) shared.peers.delete(receive); }; },
    open(card: TaskCard) {
      if (!card.permission || state?.pending) return;
      const key = questionRequestKey(card);
      if (state?.key === key || submitted.has(key)) return;
      publish({ agentId: card.id, ...placeOf(card), key, permission: card.permission, draft: drafts.get(key) ?? EMPTY_QUESTION_DRAFT,
        pending: shared.pending.has(key), submitted: submitted.has(key), error: null });
    },
    close() { if (!state?.pending) publish(null); },
    reset() {
      if (!state || state.pending) return;
      drafts.delete(state.key);
      broadcast(state.key, { draft: EMPTY_QUESTION_DRAFT, error: null });
    },
    change(draft: QuestionDraft) {
      if (!state || state.pending || state.submitted) return;
      drafts.set(state.key, draft);
      broadcast(state.key, { draft, error: null });
    },
    async submit(send: (state: QuestionDialogState) => Promise<void>, cards?: TaskCard[] | (() => readonly TaskCard[] | undefined)) {
      if (!state || state.pending || state.submitted || shared.pending.has(state.key) || submitted.has(state.key)) return;
      const current = state;
      const initialList = typeof cards === "function" ? cards() : cards;
      const initialIndex = initialList?.findIndex((card) => questionRequestKey(card) === current.key) ?? -1;
      const initialAfterKeys = initialIndex >= 0 ? new Set(initialList!.slice(initialIndex + 1).map(questionRequestKey)) : null;
      shared.pending.add(current.key);
      broadcast(current.key, { pending: true, error: null });
      try {
        await send(current);
        shared.pending.delete(current.key);
        submitted.add(current.key);
        drafts.delete(current.key);
        for (const peer of [...shared.peers]) if (peer !== receive) peer(current.key, null);
        if (state?.key === current.key) {
          const latestList = typeof cards === "function" ? cards() : cards;
          const available = latestList?.filter((card) => questionRequestKey(card) !== current.key && !submitted.has(questionRequestKey(card))) ?? [];
          const currentIndex = latestList?.findIndex((card) => questionRequestKey(card) === current.key) ?? -1;
          const next = currentIndex >= 0
            ? (latestList!.slice(currentIndex + 1).find((card) => available.includes(card)) ?? available.at(-1))
            : initialAfterKeys
              ? (available.find((card) => initialAfterKeys.has(questionRequestKey(card))) ?? available.at(-1))
              : available.at(-1);
          if (next?.permission) {
            const key = questionRequestKey(next);
            publish({ agentId: next.id, ...placeOf(next), key, permission: next.permission, draft: drafts.get(key) ?? EMPTY_QUESTION_DRAFT, pending: shared.pending.has(key), submitted: submitted.has(key), error: null });
          } else publish(null);
        }
      } catch (error) {
        shared.pending.delete(current.key);
        broadcast(current.key, { pending: false, error: error instanceof Error ? error.message : String(error) });
      }
    },
  };
}

/** Where a question's agent runs, for the dialog: its exact real/subagent identity + another host's directory if remote. */
function placeOf(card: TaskCard): { subagentParentId: string | null; host?: TaskHost; cwd?: string } {
  const subagentParentId = card.subagent ? (card.parent?.id ?? "") : null;
  if (!remoteCard(card)) return { subagentParentId };
  return card.location?.cwd ? { subagentParentId, host: card.host, cwd: card.location.cwd } : { subagentParentId, host: card.host };
}

const stores = new WeakMap<PaseoApi, ReturnType<typeof createQuestionDialogStore>>();
export function questionDialogStore(paseo: PaseoApi) {
  let store = stores.get(paseo);
  if (!store) stores.set(paseo, store = createQuestionDialogStore());
  return store;
}

export type QuestionDialogStore = ReturnType<typeof createQuestionDialogStore>;
