import type { PaseoApi } from "@getpaseo/client";
import { usePaseo } from "@getpaseo/plugin/client";
import { useRpc } from "../../debug/use-rpc";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useInsertionEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Platform } from "react-native";
import { remotePlugin } from "./card-actions";
import { boardArchiveOwner, ownsBoard } from "../board/access";
import { tasksInspectWorkspaceArchiveRpc } from "../../../shared/tasks-rpc";
import { joinWorkspaceOffer, matchesHost, prepareWorkspaceOffer, type WorkspaceOffer } from "./archive-workspace";
import { tasksArchiveSubagentRpc, tasksCapabilitiesRpc, tasksReadRpc, tasksReadSubagentRpc, tasksStopRpc, tasksStoppedRpc, tasksUnarchiveRpc, tasksUnarchiveSubagentRpc, tasksUnreadRpc, tasksUnreadSubagentRpc } from "../../../shared/tasks-rpc";
import { readKey, remoteCard, taskKey, taskKeyOn, type TaskCard, type TaskPermission, type TaskPermissionAction } from "../model";
import { useTasksLanguage, type TasksLanguage } from "../i18n";
import { remoteText } from "../../i18n/overlay";
import { confirmDialog } from "../../components/confirm-dialog";
import { activeStopChildren, stopTargets } from "./stop-targets";
import { archiveScope, type ArchiveScope } from "./archive-scope";
import { ownerApi, remoteCancel } from "../data/route-owner";

/** One permission button the card draws. `open` jumps to the tab instead of answering. */
export interface PermissionButton {
  key: string;
  label: string;
  variant: "primary" | "secondary" | "danger";
  kind: "respond" | "open" | "question";
  /** The action to send for `respond`; the deny placeholder is ignored for `open`. */
  action: TaskPermissionAction | { behavior: "allow" | "deny"; id: null };
  /**
   * A question option answered as written: the host form's submission, keyed by
   * the request's own header. Its label is the option's text, never a meaning.
   */
  answers?: Record<string, string>;
}

/** Paseo sends a plan's buttons in English; these are the labels it uses. */
const ACTION_ZH: Record<string, string> = { Reject: "拒绝", Dismiss: "拒绝", Implement: "实施" };

/**
 * The widest option a card answers inline, in columns: a CJK, full-width or
 * astral character counts two. Options never fold or cut: Stop and Open fold
 * first, then a label wraps, so this only keeps a short answer short; longer
 * options read better in the agent tab (test/unit/tasks-card-action-layout).
 */
export const QUICK_ANSWER_COLUMNS = 24;

function columns(label: string): number {
  let width = 0;
  for (const char of label) {
    width += char.length > 1 || /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(char) ? 2 : 1;
  }
  return width;
}

/**
 * A question the card can answer with its options as they are written, by its
 * shape alone: one single-choice question with a header to key the answer, two
 * distinct short one-line options and nothing the card cannot show (an
 * option's description or preview). Wording is never read, so any language
 * or phrasing qualifies, and so does an ordinary two-way choice; free text
 * still goes through the agent tab.
 */
function quickAnswers(permission: TaskPermission): PermissionButton[] | null {
  if (permission.kind !== "question" || permission.questions?.length !== 1) return null;
  const question = permission.questions[0]!;
  const header = question.header;
  const labels = question.options.map((option) => option.label);
  if (!header || question.multiSelect || labels.length !== 2 || labels[0] === labels[1]) return null;
  if (question.options.some((option) => option.description || option.preview)) return null;
  if (labels.some((label) => /[\r\n]/.test(label) || columns(label) > QUICK_ANSWER_COLUMNS)) return null;
  return labels.map((label, index) => ({
    key: `answer-${index}`,
    label,
    variant: "secondary",
    kind: "respond",
    action: { behavior: "allow", id: null },
    answers: { [header]: label },
  }));
}

/** Buttons for the first pending request. Only a simple single-choice question is answered inline. */
export function permissionButtons(permission: TaskPermission, language: TasksLanguage = "en", dialog = false): PermissionButton[] {
  const answers = quickAnswers(permission);
  if (dialog && permission.kind === "question") return [...(answers ?? []), {
    key: "question", label: language === "zh" ? "查看问题" : remoteText(language, "actions.viewQuestions", "View questions"), variant: "secondary", kind: "question",
    action: { behavior: "allow", id: null },
  }];
  if (answers) return answers;

  if (permission.kind === "question" || permission.kind === "other") {
    return [{
      key: "open",
      label: language === "zh" ? "去回答" : remoteText(language, "actions.answer", "Answer"),
      variant: "primary",
      kind: "open",
      action: { behavior: "deny", id: null },
    }];
  }

  if (permission.actions.length > 0) {
    return permission.actions.map((action) => ({
      key: action.id,
      label: language === "zh"
        ? ACTION_ZH[action.label] ?? action.label
        : language === "en"
          ? action.label
          : remoteText(language, `actions.hostAction.${action.label}`, action.label),
      variant: action.variant ?? (action.behavior === "allow" ? "primary" : "secondary"),
      kind: "respond",
      action,
    }));
  }

  return [
    {
      key: "allow",
      label: language === "zh" ? "允许" : remoteText(language, "actions.allow", "Allow"),
      variant: "primary",
      kind: "respond",
      action: { behavior: "allow", id: null },
    },
    {
      key: "deny",
      label: language === "zh" ? "拒绝" : remoteText(language, "actions.deny", "Deny"),
      variant: "secondary",
      kind: "respond",
      action: { behavior: "deny", id: null },
    },
  ];
}

// The same request may be pressed from its card and details before the daemon answers.
const pendingQuestionAnswers = new WeakMap<PaseoApi, Set<string>>();

export function questionAnswerPending(paseo: PaseoApi, agentId: string, requestId: string): boolean {
  return pendingQuestionAnswers.get(paseo)?.has(JSON.stringify([agentId, requestId])) === true;
}

/** Answer the card's first request. Resolves when the daemon accepted it. */
export async function respondToPermission(
  paseo: PaseoApi,
  agentId: string,
  button: PermissionButton,
  requestId: string,
): Promise<void> {
  if (button.kind !== "respond") {
    throw new Error("This permission request must be answered in the agent tab.");
  }

  if (button.answers) {
    let pending = pendingQuestionAnswers.get(paseo);
    if (!pending) pendingQuestionAnswers.set(paseo, pending = new Set());
    const key = JSON.stringify([agentId, requestId]);
    if (pending.has(key)) return;
    pending.add(key);
    // Both options submit an answer. behavior: "deny" would dismiss the question instead.
    await paseo.agents.ref(agentId).respondToPermission({
      requestId, response: { behavior: "allow", updatedInput: { answers: button.answers } },
    }).finally(() => pending.delete(key));
    return;
  }

  const { action } = button;
  const selectedActionId = action.id === null ? undefined : action.id;
  const response = action.behavior === "allow"
    ? selectedActionId === undefined
      ? { behavior: "allow" as const }
      : { behavior: "allow" as const, selectedActionId }
    : selectedActionId === undefined
      ? { behavior: "deny" as const, message: "Denied by user" }
      : { behavior: "deny" as const, selectedActionId, message: "Denied by user" };

  await paseo.agents.ref(agentId).respondToPermission({ requestId, response });
}

/**
 * Stop's two-step state for one card: idle → confirming (3 s) → stopping → idle.
 * On iOS and Android the confirmation is a system dialog instead, and the
 * card goes from idle straight to stopping.
 */
export type StopPhase = "idle" | "confirming" | "stopping";

export interface StopControl {
  /** False until `tasks.capabilities` reports that this host has the Paseo CLI. */
  available: boolean;
  phase(agentId: string): StopPhase;
  /**
   * First press arms confirmation; the second press within 3 s stops.
   * On iOS and Android the first press asks in a system dialog instead: a quick double tap would
   * land both presses inside the 3 s, and Stop is always drawn on a touch card.
   * `dialog`: ask in a dialog on web too (a context menu's Stop, which has no button to arm).
   */
  press(card: TaskCard, options?: { withChildren?: boolean; dialog?: boolean }): void;
  /** Esc, pointer leave or timeout. */
  cancel(agentId: string): void;
  /** Esc anywhere on the board: disarms every armed stop. True when one was armed. */
  cancelAll(): boolean;
  /**
   * The board's cards changed: a stop whose agents all left running and
   * needs-input is done. Called by the board with every agent update.
   */
  reconcile(): void;
  /** Clear the manual-stop marker when a later run starts. */
  noteRunning(agentId: string): void;
  /** Ids stopped from the board, so their card can say "Stopped manually" until the next run. */
  stoppedManually: ReadonlySet<string>;
  /**
   * Stops made earlier through this host's plugin server (another client,
   * before an app restart): agent id -> ISO time. The board decides which
   * still apply (`restoredStops`).
   */
  restored: ReadonlyMap<string, string>;
}

type Capabilities = { stop: boolean; read?: boolean };
const NO_STOPS: ReadonlyMap<string, string> = new Map();

/**
 * What the plugin server says about Stop and Mark read, per client: its
 * capabilities and its record of earlier stops. Each board that mounts asks
 * again, and boards mounting together share the request; until an answer, the
 * last one stands. A failed read means no capability and no earlier stops.
 */
function createServerActionStore() {
  let capabilities: Capabilities | null = null;
  let restored = NO_STOPS;
  let capabilitiesRead: Promise<void> | null = null;
  let restoredRead: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const publish = () => { for (const listener of listeners) listener(); };
  return {
    capabilities: () => capabilities,
    restored: () => restored,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    readCapabilities(load: () => Promise<Capabilities>) {
      capabilitiesRead ??= Promise.resolve().then(load).catch(() => null).then((next) => {
        capabilitiesRead = null;
        if (JSON.stringify(next) === JSON.stringify(capabilities)) return;
        capabilities = next;
        publish();
      });
    },
    // A server without the RPC (an older plugin) or a failed read leaves only the board's own.
    readRestored(load: () => Promise<{ stops?: unknown } | null | undefined>) {
      restoredRead ??= Promise.resolve().then(load).then((result) => {
        const stops = Array.isArray(result?.stops) ? result.stops as Array<{ agentId?: unknown; stoppedAt?: unknown } | null> : [];
        return new Map(stops.filter((stop): stop is { agentId: string; stoppedAt: string } =>
          typeof stop?.agentId === "string" && typeof stop.stoppedAt === "string").map((stop) => [stop.agentId, stop.stoppedAt]));
      }, () => new Map<string, string>()).then((next) => {
        restoredRead = null;
        if (next.size === restored.size && [...next].every(([id, at]) => restored.get(id) === at)) return;
        restored = next.size ? next : NO_STOPS;
        publish();
      });
    },
  };
}

const serverActionStores = new WeakMap<PaseoApi, ReturnType<typeof createServerActionStore>>();

function useServerActions() {
  const paseo = usePaseo();
  let store = serverActionStores.get(paseo);
  if (!store) serverActionStores.set(paseo, store = createServerActionStore());
  return store;
}

const CONFIRMATION_MS = 3_000;
/** A stop the daemon accepted must show in the agent's state within this long, or it did not take. */
export const STOP_VERIFY_MS = 10_000;
/** A stop RPC with no answer by then has failed. */
export const STOP_RPC_TIMEOUT_MS = 30_000;
/** The server waits up to 60 s for the reload; past this the unarchive has failed. */
const UNARCHIVE_RPC_TIMEOUT_MS = 75_000;

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().slice(0, 180) || "Unknown error.";
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Longest task name the dialog's message carries before it is cut. */
const DIALOG_NAME_MAX = 120;

/** The dialog names the actual targets, including a children-only stop from an idle parent. */
export function stopDialogText(card: TaskCard, targets: { self: boolean; children: number }, language: TasksLanguage) {
  const { self, children } = targets;
  const trimmed = card.title.trim();
  const message = trimmed.length > DIALOG_NAME_MAX ? `${trimmed.slice(0, DIALOG_NAME_MAX - 1).trimEnd()}…` : trimmed;
  if (language === "zh") {
    return {
      title: !self ? `停止 ${children} 个子任务？` : children > 0 ? `停止任务和 ${children} 个子任务？` : "停止任务？",
      message,
      cancel: "取消",
      confirm: children > 0 ? "全部停止" : "停止",
    };
  }
  return {
    title: !self ? `Stop ${children} ${children === 1 ? "subtask" : "subtasks"}?` : children > 0 ? `Stop this task and ${children} ${children === 1 ? "subtask" : "subtasks"}?` : "Stop this task?",
    message,
    cancel: "Cancel",
    confirm: children > 0 ? "Stop all" : "Stop",
  };
}

function stillRunningMessage(count: number, language: TasksLanguage): string {
  if (language === "zh") return count === 1 ? "已发送停止，但任务仍在运行" : `已发送停止，但 ${count} 个任务仍在运行`;
  return count === 1 ? "Stop was sent, but the task is still running" : `Stop was sent, but ${count} tasks are still running`;
}

/**
 * One stop controller for the whole board.
 *
 * A stop is checked twice: the RPC's answer (a failure or no answer within
 * STOP_RPC_TIMEOUT_MS is an error toast), and then the agents themselves.
 * The daemon can accept a stop for an agent that keeps running (a stale
 * "running" record with no process behind it), so the pill stays
 * "Stopping" until every stopped agent has left running and needs-input,
 * per `isActive`; one still there after STOP_VERIFY_MS gets an error toast
 * and loses its "Stopped manually" marker.
 */
export function useStopControl(options: {
  cardById(agentId: string, hostId?: string): TaskCard | undefined;
  isActive?: (agentId: string) => boolean;
  /** Where the failures are said; the host's toast unless given (the phone board says them at its bottom). */
  toast?: Pick<ReturnType<typeof useToast>, "error">;
}): StopControl {
  const capabilitiesRpc = useRpc(tasksCapabilitiesRpc);
  const stopRpc = useRpc(tasksStopRpc);
  const stoppedRpc = useRpc(tasksStoppedRpc);
  const hostToast = useToast();
  const toast = options.toast ?? hostToast;
  const language = useTasksLanguage();

  const server = useServerActions();
  const available = useSyncExternalStore(server.subscribe, () => ownsBoard() && server.capabilities()?.stop === true);
  const restored = useSyncExternalStore(server.subscribe, () => ownsBoard() ? server.restored() : NO_STOPS);
  const [phases, setPhases] = useState<Record<string, StopPhase>>({});
  const [stoppedManually, setStoppedManually] = useState<ReadonlySet<string>>(() => new Set());
  const stoppedRpcRef = useRef(stoppedRpc);
  stoppedRpcRef.current = stoppedRpc;
  const phasesRef = useRef<Record<string, StopPhase>>({});
  const timersRef = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; withChildren: boolean; self: boolean }>());
  const stoppedRef = useRef(new Set<string>());
  const mountedRef = useRef(false);
  const capabilitiesRef = useRef(capabilitiesRpc);
  const stopRpcRef = useRef(stopRpc);
  const toastRef = useRef(toast);
  const languageRef = useRef(language);
  const isActiveRef = useRef(options.isActive);
  isActiveRef.current = options.isActive;
  const cardByIdRef = useRef(options.cardById);
  cardByIdRef.current = options.cardById;
  /** A system stop dialog is open: presses until it closes are ignored. */
  const askingRef = useRef(false);
  /** Stops the daemon accepted, by the pressed card, until their agents settle. */
  const verifyingRef = useRef(new Map<string, { ids: string[]; timer: ReturnType<typeof setTimeout> }>());
  capabilitiesRef.current = capabilitiesRpc;
  stopRpcRef.current = stopRpc;
  toastRef.current = toast;
  languageRef.current = language;

  const updatePhase = useCallback((agentId: string, phase: StopPhase) => {
    const next = { ...phasesRef.current };
    if (phase === "idle") delete next[agentId];
    else next[agentId] = phase;
    phasesRef.current = next;
    setPhases(next);
  }, []);

  const clearTimer = useCallback((agentId: string) => {
    const timer = timersRef.current.get(agentId);
    if (timer !== undefined) clearTimeout(timer.timer);
    timersRef.current.delete(agentId);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const entry of timersRef.current.values()) clearTimeout(entry.timer);
      timersRef.current.clear();
      for (const entry of verifyingRef.current.values()) clearTimeout(entry.timer);
      verifyingRef.current.clear();
    };
  }, []);

  // Asked once per board; the server's record of earlier stops too.
  useEffect(() => {
    if (!ownsBoard()) return;
    server.readCapabilities(() => capabilitiesRef.current({}));
    server.readRestored(() => stoppedRpcRef.current({}));
  }, [server]);

  const addStoppedIds = useCallback((agentIds: string[]) => {
    if (agentIds.length === 0) return;
    const next = new Set(stoppedRef.current);
    for (const agentId of agentIds) next.add(agentId);
    stoppedRef.current = next;
    setStoppedManually(next);
  }, []);

  const phase = useCallback((agentId: string): StopPhase => phases[agentId] ?? "idle", [phases]);

  const cancel = useCallback((agentId: string) => {
    clearTimer(agentId);
    if (phasesRef.current[agentId] === "confirming") updatePhase(agentId, "idle");
  }, [clearTimer, updatePhase]);

  const cancelAll = useCallback((): boolean => {
    const armed = Object.keys(phasesRef.current).filter((agentId) => phasesRef.current[agentId] === "confirming");
    for (const agentId of armed) cancel(agentId);
    return armed.length > 0;
  }, [cancel]);

  const verifying = (agentId: string) => [...verifyingRef.current.values()].some((entry) => entry.ids.includes(agentId));

  const noteRunning = useCallback((agentId: string) => {
    // Still running right after the stop: that is the check's to judge.
    if (verifying(agentId)) return;
    cancel(agentId);
    if (!stoppedRef.current.has(agentId)) return;
    const next = new Set(stoppedRef.current);
    next.delete(agentId);
    stoppedRef.current = next;
    setStoppedManually(next);
  }, [cancel]);

  const activeOf = (ids: readonly string[]) => ids.filter((agentId) => isActiveRef.current?.(agentId) === true);

  /** Ends the check of one press: agents still active did not stop. */
  const settle = useCallback((pressed: string) => {
    const entry = verifyingRef.current.get(pressed);
    if (!entry) return;
    clearTimeout(entry.timer);
    verifyingRef.current.delete(pressed);
    if (!mountedRef.current) return;
    const stuck = activeOf(entry.ids);
    if (stuck.length > 0) {
      const next = new Set(stoppedRef.current);
      for (const agentId of stuck) next.delete(agentId);
      stoppedRef.current = next;
      setStoppedManually(next);
      toastRef.current.error(stillRunningMessage(stuck.length, languageRef.current));
    }
    updatePhase(pressed, "idle");
  }, [updatePhase]);

  const reconcile = useCallback(() => {
    for (const [pressed, entry] of [...verifyingRef.current]) {
      if (activeOf(entry.ids).length === 0) settle(pressed);
    }
  }, [settle]);

  /** Sends the stop and checks it took. */
  const run = useCallback((agentId: string, agentIds: string[]) => {
    if ((phasesRef.current[agentId] ?? "idle") === "stopping") return;
    clearTimer(agentId);
    updatePhase(agentId, "stopping");
    const timeoutMessage = languageRef.current === "zh" ? "停止请求没有响应。" : "The stop request did not answer.";
    // The RPC accepts at most 50 IDs. Keep each batch's successes even if another request fails.
    const batches = Array.from({ length: Math.ceil(agentIds.length / 50) }, (_, index) => agentIds.slice(index * 50, (index + 1) * 50));
    void Promise.all(batches.map((ids) =>
      withTimeout(Promise.resolve().then(() => stopRpcRef.current({ agentIds: ids })), STOP_RPC_TIMEOUT_MS, timeoutMessage)
        .then((result) => result.results)
        .catch((error: unknown) => ids.map((id) => ({ agentId: id, ok: false, error: shortError(error) }))),
    )).then((batches) => {
      if (!mountedRef.current) return;
      const results = batches.flat();
      const accepted = results.filter((item) => item.ok).map((item) => item.agentId);
      addStoppedIds(accepted);
      const failures = results.filter((item) => !item.ok);
      if (failures.length > 0) {
        const detail = failures[0]?.error ?? (languageRef.current === "zh" ? "未知错误。" : "Unknown error.");
        const message = languageRef.current === "zh"
          ? failures.length === 1 ? `停止任务失败：${detail}` : `${failures.length} 个任务停止失败：${detail}`
          : failures.length === 1 ? `Could not stop task: ${detail}` : `Could not stop ${failures.length} tasks: ${detail}`;
        toastRef.current.error(message);
      }
      if (activeOf(accepted).length === 0) {
        updatePhase(agentId, "idle");
        return;
      }
      // Accepted, but the agents still show as running: wait for them.
      const timer = setTimeout(() => settle(agentId), STOP_VERIFY_MS);
      verifyingRef.current.set(agentId, { ids: accepted, timer });
    }).catch((error: unknown) => {
      if (!mountedRef.current) return;
      const detail = shortError(error);
      toastRef.current.error(languageRef.current === "zh" ? `停止任务失败：${detail}` : `Could not stop task: ${detail}`);
      updatePhase(agentId, "idle");
    });
  }, [addStoppedIds, clearTimer, settle, updatePhase]);

  const press = useCallback((given: TaskCard, stopOptions?: { withChildren?: boolean; dialog?: boolean }) => {
    const host = remoteCard(given) ? given.host : undefined;
    if (!host && !available) return;
    const card = cardByIdRef.current(given.id, host?.id);
    if (!card || taskKey(card) !== taskKey(given)) return;
    const key = taskKey(card);
    const currentPhase = phasesRef.current[key] ?? "idle";
    if (currentPhase === "stopping" || askingRef.current) return;
    // A second press confirms the original scope, even if the card's own turn ended meanwhile.
    const confirmation = currentPhase === "confirming" && stopOptions?.dialog !== true ? timersRef.current.get(key) : undefined;
    const withChildren = !host && (confirmation ? confirmation.withChildren : stopOptions?.withChildren === true);
    const agentIds = stopTargets(card, withChildren, cardByIdRef.current).filter((id) => confirmation?.self !== false || id !== card.id);
    if (agentIds.length === 0) {
      cancel(key);
      if (withChildren && activeStopChildren(card).length > 0) {
        toastRef.current.error(languageRef.current === "zh" ? "没有可停止的任务或子任务" : "No stoppable tasks or subtasks");
      }
      return;
    }

    const submit = () => {
      if (!host) return run(card.id, agentIds);
      clearTimer(key);
      const current = cardByIdRef.current(card.id, host.id);
      const cancelTurn = current?.host === host && current.stoppable && current.lane === "running"
        ? remoteCancel(host, card.id) : undefined;
      if (!cancelTurn) {
        updatePhase(key, "idle");
        toastRef.current.error(languageRef.current === "zh" ? "远程任务已无法停止" : "Remote task is no longer stoppable");
        return;
      }
      updatePhase(key, "stopping");
      void cancelTurn().catch((error: unknown) => {
        if (!mountedRef.current) return;
        const detail = shortError(error);
        toastRef.current.error(languageRef.current === "zh" ? `停止任务失败：${detail}` : `Could not stop task: ${detail}`);
      }).finally(() => {
        if (mountedRef.current) updatePhase(key, "idle");
      });
    };

    if (Platform.OS !== "web" || stopOptions?.dialog === true) {
      askingRef.current = true;
      const close = () => {
        askingRef.current = false;
      };
      const self = agentIds.includes(card.id);
      const text = stopDialogText(card, { self, children: agentIds.length - Number(self) }, languageRef.current);
      if (Platform.OS === "web") {
        // Electron's native dialog, else the browser's confirm: as Paseo asks before it archives.
        void confirmDialog({ title: text.title, message: text.message, confirmLabel: text.confirm, cancelLabel: text.cancel, destructive: true })
          .catch(() => false)
          .then((yes) => {
            close();
            if (yes && mountedRef.current) submit();
          });
        return;
      }
      Alert.alert(text.title, text.message, [
        { text: text.cancel, style: "cancel", onPress: close },
        { text: text.confirm, style: "destructive", onPress: () => {
          close();
          if (mountedRef.current) submit();
        } },
      ], { cancelable: true, onDismiss: close });
      return;
    }

    if (currentPhase !== "confirming") {
      clearTimer(key);
      updatePhase(key, "confirming");
      const timer = setTimeout(() => {
        timersRef.current.delete(key);
        if (phasesRef.current[key] === "confirming") updatePhase(key, "idle");
      }, CONFIRMATION_MS);
      timersRef.current.set(key, { timer, withChildren, self: card.stoppable });
      return;
    }

    submit();
  }, [available, cancel, clearTimer, run, updatePhase]);

  // One object until something in it changes: the lanes' lists take it as `extraData`.
  return useMemo(
    () => ({ available, phase, press, cancel, cancelAll, reconcile, noteRunning, stoppedManually, restored }),
    [available, phase, press, cancel, cancelAll, reconcile, noteRunning, stoppedManually, restored],
  );
}

/** Mark read for an unread or failed card, in Stop's place. */
export interface ReadControl {
  /** False until `tasks.capabilities` reports that the server reaches this host's daemon. */
  available: boolean;
  /** The request is out, or the daemon took it and the card has not left review yet. */
  pending(agentId: string): boolean;
  press(card: TaskCard): void;
  /** The board's cards changed: a mark whose card left review is done. */
  reconcile(): void;
}

/** A read the daemon accepted must take the card out of review within this long, or it did not take. */
export const READ_VERIFY_MS = 10_000;
/** The server gives the daemon 10 s; past this the request has failed. */
const READ_RPC_TIMEOUT_MS = 15_000;

/**
 * One mark-read controller for the whole board. Like a stop, a read is
 * checked twice: the RPC's answer, then the card, which must leave review
 * (per `isReadable`) within READ_VERIFY_MS. Either failure is an error toast.
 */
export function useReadControl(options: {
  isReadable?: (card: TaskCard) => boolean;
  /** The server took the read: the board reads its marks again, so a failed card moves too. */
  onRead?: (agentId: string) => void | Promise<boolean | void>;
  /** Optional provider-subagent-aware refresh; preferred when provided so regular agent reads stay isolated from subagent mark failures. */
  onReadCard?: (card: TaskCard) => void | Promise<boolean | void>;

  /** Shared occurrence busy predicate: prevents concurrent conflicting subagent transitions. */
  isBusy?: (key: string) => boolean;
  toast?: Pick<ReturnType<typeof useToast>, "error">;
}): ReadControl {
  const capabilitiesRpc = useRpc(tasksCapabilitiesRpc);
  const readRpc = useRpc(tasksReadRpc);
  const readSubagent = useRpc(tasksReadSubagentRpc);
  const hostToast = useToast();
  const toast = options.toast ?? hostToast;
  const language = useTasksLanguage();

  const server = useServerActions();
  const available = useSyncExternalStore(server.subscribe, () => ownsBoard() && server.capabilities()?.read === true);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const pendingRef = useRef<ReadonlySet<string>>(pendingIds);
  /** Reads the daemon accepted, until their card leaves review. */
  const verifyingRef = useRef(new Map<string, { card: TaskCard; timer: ReturnType<typeof setTimeout> }>());
  const mountedRef = useRef(false);
  const latest = useRef({ capabilitiesRpc, readRpc, readSubagent, toast, language, isReadable: options.isReadable, onRead: options.onRead, onReadCard: options.onReadCard, isBusy: options.isBusy });
  latest.current = { capabilitiesRpc, readRpc, readSubagent, toast, language, isReadable: options.isReadable, onRead: options.onRead, onReadCard: options.onReadCard, isBusy: options.isBusy };

  const setPending = useCallback((agentId: string, pending: boolean) => {
    if (pendingRef.current.has(agentId) === pending) return;
    const next = new Set(pendingRef.current);
    if (pending) next.add(agentId);
    else next.delete(agentId);
    pendingRef.current = next;
    setPendingIds(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const verifying = verifyingRef.current;
    return () => {
      mountedRef.current = false;
      for (const { timer } of verifying.values()) clearTimeout(timer);
      verifying.clear();
    };
  }, []);

  useEffect(() => {
    if (!ownsBoard()) return;
    server.readCapabilities(() => latest.current.capabilitiesRpc({}));
  }, [server]);

  const failed = useCallback((detail: string) => {
    const zh = latest.current.language === "zh";
    latest.current.toast.error(zh ? `标为已读失败：${detail}` : `Could not mark as read: ${detail}`);
  }, []);

  const settle = useCallback((key: string) => {
    const check = verifyingRef.current.get(key);
    if (!check) return;
    clearTimeout(check.timer);
    verifyingRef.current.delete(key);
    if (!mountedRef.current) return;
    if (latest.current.isReadable?.(check.card) === true) {
      failed(latest.current.language === "zh" ? "任务仍在待查看。" : "the task is still to review.");
    }
    setPending(key, false);
  }, [failed, setPending]);

  const reconcile = useCallback(() => {
    for (const [key, check] of verifyingRef.current) {
      if (latest.current.isReadable?.(check.card) !== true) settle(key);
    }
  }, [settle]);

  const press = useCallback((card: TaskCard) => {
    const remote = remoteCard(card);
    const plugin = remotePlugin(card.host);
    if (card.readable !== true || (remote ? !plugin || !card.host?.pluginRead || card.subagent : !available)) return;
    const key = readKey(card);
    if (pendingRef.current.has(key) || latest.current.isBusy?.(key)) return;
    const agentId = card.id;
    setPending(key, true);
    const timeoutMessage = latest.current.language === "zh" ? "请求没有响应。" : "The request did not answer.";
    const send = () => {
      if (plugin) return plugin.read(agentId);
      if (card.subagent) {
        return latest.current.readSubagent({ parentAgentId: card.parent!.id, id: agentId, updatedAt: card.timing.updatedAt });
      }
      const failures = card.children.flatMap(child => child.kind === "provider" && child.status === "failed" && child.timing
        ? [{ id: child.id, updatedAt: child.timing.updatedAt }] : []);
      return latest.current.readRpc({ agentIds: [agentId], failures });
    };
    void withTimeout(Promise.resolve().then(send), READ_RPC_TIMEOUT_MS, timeoutMessage)
      .then(async (result) => {
        if (!mountedRef.current) return;
        if (!result.ok) {
          failed(result.error ?? (latest.current.language === "zh" ? "未知错误。" : "Unknown error."));
          setPending(key, false);
          return;
        }
        const refreshed = await withTimeout(
          Promise.resolve().then(() => (latest.current.onReadCard ? latest.current.onReadCard(card) : latest.current.onRead?.(agentId))),
          READ_RPC_TIMEOUT_MS,
          timeoutMessage,
        );

        if (!mountedRef.current) return;
        if (refreshed === false) {
          failed(latest.current.language === "zh" ? "刷新状态失败。" : "Could not refresh marks.");
          setPending(key, false);
          return;
        }
        if (latest.current.isReadable?.(card) !== true) {
          setPending(key, false);
          return;
        }
        // Accepted, but the card is still in review: wait for its update.
        verifyingRef.current.set(key, { card, timer: setTimeout(() => settle(key), READ_VERIFY_MS) });
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        failed(shortError(error));
        setPending(key, false);
      });
  }, [available, failed, setPending, settle]);

  const pending = useCallback((agentId: string) => pendingRef.current.has(agentId), [pendingIds]);

  return useMemo(() => ({ available, pending, press, reconcile }), [available, pending, press, reconcile]);
}

/** Mark unread for a done card, to the left of Archive. */
export interface UnreadControl {
  /** The request is out; the button waits and takes no second press. */
  pending(agentId: string): boolean;
  press(card: TaskCard): void;
}

/**
 * One mark-unread controller for the whole board. The mark is a file the
 * plugin keeps, so the button does not wait on the daemon: the RPC records
 * it and the card leaves done. A failure is an error toast. There is no
 * second check of the card.
 */
export function useUnreadControl(options: {
  /** The server took the unread mark: the board reads its marks again. */
  onUnread?: (agentId: string) => void | Promise<boolean | void>;
  /** Optional card-aware refresh; preferred when provided so regular agent unreads stay isolated from subagent mark failures. */
  onUnreadCard?: (card: TaskCard) => void | Promise<boolean | void>;

  /** Shared occurrence busy predicate: prevents concurrent conflicting subagent transitions. */
  isBusy?: (key: string) => boolean;
  toast?: Pick<ReturnType<typeof useToast>, "error">;
}): UnreadControl {
  const unreadRpc = useRpc(tasksUnreadRpc);
  const unreadSubagentRpc = useRpc(tasksUnreadSubagentRpc);
  const hostToast = useToast();
  const toast = options.toast ?? hostToast;
  const language = useTasksLanguage();
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const pendingRef = useRef<ReadonlySet<string>>(pendingIds);
  const mountedRef = useRef(false);
  const latest = useRef({ unreadRpc, unreadSubagentRpc, toast, language, onUnread: options.onUnread, onUnreadCard: options.onUnreadCard, isBusy: options.isBusy });
  latest.current = { unreadRpc, unreadSubagentRpc, toast, language, onUnread: options.onUnread, onUnreadCard: options.onUnreadCard, isBusy: options.isBusy };

  const setPending = useCallback((agentId: string, pending: boolean) => {
    if (pendingRef.current.has(agentId) === pending) return;
    const next = new Set(pendingRef.current);
    if (pending) next.add(agentId);
    else next.delete(agentId);
    pendingRef.current = next;
    setPendingIds(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const failed = useCallback((detail: string) => {
    const zh = latest.current.language === "zh";
    latest.current.toast.error(zh ? `保持未读失败：${detail}` : `Could not keep unread: ${detail}`);
  }, []);

  const press = useCallback((card: TaskCard) => {
    if (card.lane !== "done" || card.archived) return;
    const plugin = remotePlugin(card.host);
    if (remoteCard(card) && (!plugin || card.subagent)) return;
    const key = readKey(card);
    if (pendingRef.current.has(key) || latest.current.isBusy?.(key)) return;
    const agentId = card.id;
    setPending(key, true);
    const timeoutMessage = latest.current.language === "zh" ? "请求没有响应。" : "The request did not answer.";
    const send = () => plugin ? plugin.unread(agentId) : card.subagent
      ? latest.current.unreadSubagentRpc({ parentAgentId: card.parent!.id, id: agentId, updatedAt: card.timing.updatedAt })
      : latest.current.unreadRpc({ agentIds: [agentId] });
    void withTimeout(Promise.resolve().then(send), READ_RPC_TIMEOUT_MS, timeoutMessage)
      .then(async (result) => {
        if (!mountedRef.current) return;
        if (!result.ok) {
          failed(result.error ?? (latest.current.language === "zh" ? "未知错误。" : "Unknown error."));
          return;
        }
        const refreshed = await withTimeout(
          Promise.resolve().then(() => (latest.current.onUnreadCard ? latest.current.onUnreadCard(card) : latest.current.onUnread?.(agentId))),
          READ_RPC_TIMEOUT_MS,
          timeoutMessage,
        );

        if (mountedRef.current && refreshed === false) {
          failed(latest.current.language === "zh" ? "刷新状态失败。" : "Could not refresh marks.");
        }
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        failed(shortError(error));
      })
      .finally(() => {
        if (mountedRef.current) setPending(key, false);
      });
  }, [failed, setPending]);

  const pending = useCallback((agentId: string) => pendingRef.current.has(agentId), [pendingIds]);

  return useMemo(() => ({ pending, press }), [pending, press]);
}

/** Archive / unarchive for a provider subagent card (plugin-side mark, no daemon record). */
export interface SubagentArchiveControl {
  pending(key: string): boolean;
  archive(card: TaskCard): void;
  unarchive(card: TaskCard): void;
}

export function useSubagentArchiveControl(options: {
  onChange?: () => void | Promise<boolean | void>;
  /** Shared occurrence busy predicate: prevents concurrent conflicting subagent transitions. */
  isBusy?: (key: string) => boolean;
  toast?: Pick<ReturnType<typeof useToast>, "error">;
}): SubagentArchiveControl {
  const archiveRpc = useRpc(tasksArchiveSubagentRpc);
  const unarchiveRpc = useRpc(tasksUnarchiveSubagentRpc);
  const hostToast = useToast();
  const toast = options.toast ?? hostToast;
  const language = useTasksLanguage();
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const pendingRef = useRef<ReadonlySet<string>>(pendingIds);
  const mountedRef = useRef(false);
  const latest = useRef({ archiveRpc, unarchiveRpc, toast, language, onChange: options.onChange, isBusy: options.isBusy });
  latest.current = { archiveRpc, unarchiveRpc, toast, language, onChange: options.onChange, isBusy: options.isBusy };

  const setPending = useCallback((key: string, pending: boolean) => {
    if (pendingRef.current.has(key) === pending) return;
    const next = new Set(pendingRef.current);
    if (pending) next.add(key);
    else next.delete(key);
    pendingRef.current = next;
    setPendingIds(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback((card: TaskCard, action: "archive" | "unarchive") => {
    if (!card.subagent || !card.parent) return;
    if (action === "archive" && (card.archived || (card.lane !== "review" && card.lane !== "done"))) return;
    if (action === "unarchive" && card.archived !== "agent") return;
    const key = readKey(card);
    if (pendingRef.current.has(key) || latest.current.isBusy?.(key)) return;
    setPending(key, true);
    const zh = latest.current.language === "zh";
    const fail = (detail: string) => latest.current.toast.error(
      action === "archive"
        ? (zh ? `归档失败：${detail}` : `Could not archive: ${detail}`)
        : (zh ? `取消归档失败：${detail}` : `Could not unarchive: ${detail}`),
    );
    const timeoutMessage = action === "archive"
      ? (zh ? "归档请求没有响应。" : "The archive request did not answer.")
      : (zh ? "取消归档请求没有响应。" : "The unarchive request did not answer.");
    const input = { parentAgentId: card.parent.id, id: card.id, updatedAt: card.timing.updatedAt };
    const rpc = action === "archive" ? latest.current.archiveRpc : latest.current.unarchiveRpc;
    void withTimeout(Promise.resolve().then(() => rpc(input)), READ_RPC_TIMEOUT_MS, timeoutMessage)
      .then(async (result) => {
        if (!mountedRef.current) return;
        if (!result.ok) {
          fail(result.error ?? (zh ? "未知错误。" : "Unknown error."));
          return;
        }
        const refreshed = await withTimeout(
          Promise.resolve().then(() => latest.current.onChange?.()),
          READ_RPC_TIMEOUT_MS,
          timeoutMessage,
        );

        if (mountedRef.current && refreshed === false) {
          fail(zh ? "刷新状态失败。" : "Could not refresh marks.");
        }
      })
      .catch((error: unknown) => {
        if (mountedRef.current) fail(shortError(error));
      })
      .finally(() => {
        if (mountedRef.current) setPending(key, false);
      });
  }, [setPending]);

  const archive = useCallback((card: TaskCard) => run(card, "archive"), [run]);
  const unarchive = useCallback((card: TaskCard) => run(card, "unarchive"), [run]);
  const pending = useCallback((key: string) => pendingRef.current.has(key), [pendingIds]);

  return useMemo(() => ({ pending, archive, unarchive }), [pending, archive, unarchive]);
}

interface RemoteUnarchiveTarget {
  hostId: string;
  paseo: PaseoApi;
  workspaceId: string | null;
  stillOn(): boolean;
}

/** Unarchive for an archived task or the board's own archived parent. */
export interface UnarchiveControl {
  /** False without the Paseo CLI on the daemon's machine, as for Stop. */
  available: boolean;
  /** The request is out; the row says so and takes no second press. */
  pending(agentId: string, hostId?: string | null): boolean;
  press(agentId: string, remote?: RemoteUnarchiveTarget): void;
}

/**
 * One unarchive controller for the whole board, with pending state per host
 * and agent. The local RPC is verified through its store for the parent row.
 * Another host's SDK reload returns the refreshed agent itself.
 */
export function useUnarchiveControl(options: {
  available: boolean;
  /** Read the agent again: whether it is still archived, or null when it is gone. */
  verify(agentId: string): Promise<boolean | null>;
  toast?: Pick<ReturnType<typeof useToast>, "error">;
}): UnarchiveControl {
  const unarchiveRpc = useRpc(tasksUnarchiveRpc);
  const hostToast = useToast();
  const language = useTasksLanguage();
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef({ unarchiveRpc, verify: options.verify, toast: options.toast ?? hostToast, language });
  latest.current = { unarchiveRpc, verify: options.verify, toast: options.toast ?? hostToast, language };
  const pendingRef = useRef(new Set<string>());
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setPending = useCallback((agentId: string, on: boolean) => {
    const next = new Set(pendingRef.current);
    if (on) next.add(agentId);
    else next.delete(agentId);
    pendingRef.current = next;
    setPendingIds(next);
  }, []);

  const press = useCallback((agentId: string, remote?: RemoteUnarchiveTarget) => {
    const key = taskKeyOn(agentId, remote?.hostId ?? null);
    if ((!options.available && !remote) || pendingRef.current.has(key)) return;
    setPending(key, true);
    const zh = latest.current.language === "zh";
    const fail = (detail: string) => latest.current.toast.error(zh ? `取消归档失败：${detail}` : `Could not unarchive: ${detail}`);
    const timeoutMessage = zh ? "取消归档请求没有响应。" : "The unarchive request did not answer.";
    const restoreRemote = async (target: RemoteUnarchiveTarget) => {
      if (!target.stillOn()) return;
      const workspace = target.workspaceId ? await target.paseo.workspaces.ref(target.workspaceId).refresh() : null;
      const agent = target.paseo.agents.ref(agentId);
      // Reload can interrupt an active agent, so read its state last.
      const current = await agent.refresh();
      if (!target.stillOn()) return;
      if (!current) return null;
      if (!current.agent.archivedAt) return false;
      if (!workspace || workspace.archivingAt || workspace.id !== current.agent.workspaceId) {
        throw new Error(zh
          ? "请切换到任务所属主机的看板，以恢复工作区后取消归档。"
          : "Switch to the task's host on the board to restore its workspace and unarchive.");
      }
      const restored = await withTimeout(agent.reload(), UNARCHIVE_RPC_TIMEOUT_MS, timeoutMessage);
      return restored ? Boolean(restored.agent.archivedAt) : null;
    };
    const restore = async () => {
      if (remote) return await restoreRemote(remote);
      const result = await withTimeout(latest.current.unarchiveRpc({ agentId }), UNARCHIVE_RPC_TIMEOUT_MS, timeoutMessage);
      if (!result.ok) throw new Error(result.error ?? (zh ? "未知错误。" : "Unknown error."));
      return await latest.current.verify(agentId);
    };
    void Promise.resolve().then(restore)
      .then((archived) => {
        if (!mountedRef.current) return;
        if (archived === null) fail(zh ? "找不到这个任务。" : "The agent no longer exists.");
        else if (archived) fail(zh ? "任务仍是归档状态。" : "The agent is still archived.");
      })
      .catch((error: unknown) => {
        if (mountedRef.current) fail(shortError(error));
      })
      .finally(() => {
        if (mountedRef.current) setPending(key, false);
      });
  }, [options.available, setPending]);

  const pending = useCallback((agentId: string, hostId: string | null = null) => pendingIds.has(taskKeyOn(agentId, hostId)), [pendingIds]);
  return useMemo(() => ({ available: options.available, pending, press }), [options.available, pending, press]);
}

/** Archive for a done task: on its card, in its menu and in the details. */
export interface ArchiveControl {
  /** The request is out; the button spins and takes no second press. `owner`: only an archive on that daemon counts (another host's task under the id has its own). */
  pending(agentId: string, owner?: PaseoApi): boolean;
  /** `owner`: the daemon that runs the task, taken when it was pressed (the all-hosts board); else the control's API decides now. */
  /** `stillOn`: whether the task pressed is still the one to archive, asked again once a confirmation is given. */
  press(agentId: string, scope?: ArchiveScope, owner?: PaseoApi, stillOn?: () => boolean, access?: ReturnType<typeof boardArchiveOwner> | null): void;
}

/** The daemon archives at once; past this the request has failed. */
const ARCHIVE_TIMEOUT_MS = 15_000;

/**
 * One archive controller for the whole board, through the host's own client
 * (`agents.ref(id).archive()`, Paseo's "Archive"). The card leaves the done
 * lane with the agent's update; a failure is an error toast.
 */
export function useArchiveControl(options: {
  paseo: PaseoApi;
  workspace?: WorkspaceOffer;
  toast?: Pick<ReturnType<typeof useToast>, "error">;
}): ArchiveControl {
  const hostToast = useToast();
  const language = useTasksLanguage();
  const [pendingIds, setPendingIds] = useState<ReadonlyMap<string, ReadonlySet<PaseoApi>>>(() => new Map());
  const inspect = useRpc(tasksInspectWorkspaceArchiveRpc);
  const generation = useRef(0);
  // Taken at commit: a press reaches the board on screen, not a render React has yet to commit.
  const next = { paseo: options.paseo, toast: options.toast ?? hostToast, language, workspace: options.workspace, inspect };
  const latest = useRef(next);
  useInsertionEffect(() => {
    const previous = latest.current;
    if (previous.paseo !== next.paseo || previous.workspace?.serverId !== next.workspace?.serverId ||
      previous.workspace?.local !== next.workspace?.local) generation.current++;
    latest.current = next;
  });
  // Each archive under way, by id and the daemon it goes to: one host's archive does not hold up another host's task under that id.
  const pendingRef = useRef(new Map<string, ReadonlySet<PaseoApi>>());
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setPending = useCallback((agentId: string, paseo: PaseoApi, on: boolean) => {
    const apis = new Set(pendingRef.current.get(agentId));
    if (on) apis.add(paseo);
    else apis.delete(paseo);
    const next = new Map(pendingRef.current);
    if (apis.size > 0) next.set(agentId, apis);
    else next.delete(agentId);
    pendingRef.current = next;
    setPendingIds(next);
  }, []);

  const press = useCallback((agentId: string, scope?: ArchiveScope, owner?: PaseoApi, stillOn?: () => boolean, access: ReturnType<typeof boardArchiveOwner> | null = boardArchiveOwner()) => {
    const zh = latest.current.language === "zh";
    // The daemon that runs the task, taken now: on the all-hosts board the
    // list of its children and every archive go to that host, even if the
    // board changes while the confirmation is open.
    const paseo = owner ?? ownerApi(latest.current.paseo, agentId);
    const start = generation.current;
    const { workspace, inspect, language } = latest.current;
    const current = () => mountedRef.current && generation.current === start && access === boardArchiveOwner() &&
      ownerApi(latest.current.paseo, agentId) === paseo && stillOn?.() === true;
    const busy = () => pendingRef.current.get(agentId)?.has(paseo) === true;
    if (busy()) return;
    const run = () => {
      // Once confirmed: another host's task may show under the id by now, and this one is no longer the task pressed.
      if (busy() || (stillOn && !stillOn())) return;
      setPending(agentId, paseo, true);
      const timeoutMessage = zh ? "归档请求没有响应。" : "The archive request did not answer.";
      const progress = { detached: 0, archived: 0 };
      const local = workspace?.local === paseo && access;
      const optedIn = local && current();
      const deadline = Date.now() + 120_000;
      const eligible = () => current() && Date.now() < deadline;
      const group = optedIn ? joinWorkspaceOffer(workspace, agentId) : undefined;
      let after: Awaited<ReturnType<typeof prepareWorkspaceOffer>>;
      let receipt: unknown;
      // The confirmed task operation belongs to the captured daemon. Board
      // lifetime, owner continuity and offer expiry govern only the extra offer.
      const checkedHandle = (id: string) => {
        const handle = paseo.agents.ref(id);
        if (workspace && !matchesHost(handle, id, workspace.serverId)) throw new Error();
        return handle;
      };
      const archive = async (id: string) => {
        const handle = checkedHandle(id);
        if (optedIn && group && id === agentId && eligible()) {
          after = await prepareWorkspaceOffer(workspace, group, handle, id, access.token, eligible, inspect, language,
            (message) => { if (mountedRef.current) latest.current.toast.error(message); }).catch(() => undefined);
          checkedHandle(id);
        }
        const result = await withTimeout(handle.archive(), ARCHIVE_TIMEOUT_MS, timeoutMessage);
        if (optedIn && !result?.archivedAt) throw new Error();
        if (id === agentId) receipt = result;
        return result;
      };
      const request = scope
        ? archiveScope(paseo, agentId, scope, progress, local ? archive : undefined, local ? checkedHandle : undefined)
        : local ? Promise.resolve().then(() => archive(agentId))
        : withTimeout(Promise.resolve().then(() => paseo.agents.ref(agentId).archive()), ARCHIVE_TIMEOUT_MS, timeoutMessage);
      void request
        .then(() => after?.(receipt).catch(() => {}))
        .catch((error: unknown) => {
          if (!mountedRef.current) return;
          const detail = local ? (zh ? "请在 Paseo 中检查任务状态。" : "Check the task in Paseo.") : shortError(error);
          const partial = progress.detached || progress.archived
            ? zh ? `已解除 ${progress.detached} 个关联，已归档 ${progress.archived} 个任务；请检查其余任务。` : `Detached ${progress.detached} and archived ${progress.archived}; check the remaining tasks.`
            : "";
          latest.current.toast.error(zh ? `归档失败：${detail}${partial}` : `Could not archive: ${detail}${partial ? ` ${partial}` : ""}`);
        })
        .finally(() => {
          group?.leave();
          if (mountedRef.current) setPending(agentId, paseo, false);
        });
    };
    if (scope !== "tree") {
      run();
      return;
    }
    const title = zh ? "归档所有子任务？" : "Archive all subtasks?";
    const message = zh ? "当前卡片和所有子任务都会归档。运行中的子任务将被中断。" : "This task and all subtasks will be archived. Running subtasks will be interrupted.";
    const confirmLabel = zh ? "归档全部" : "Archive all";
    const cancelLabel = zh ? "取消" : "Cancel";
    if (Platform.OS === "web") {
      void confirmDialog({ title, message, confirmLabel, cancelLabel, destructive: true }).then((yes) => {
        if (yes && mountedRef.current) run();
      });
      return;
    }
    Alert.alert(title, message, [{ text: cancelLabel, style: "cancel" }, { text: confirmLabel, style: "destructive", onPress: run }]);
  }, [setPending]);

  const pending = useCallback((agentId: string, owner?: PaseoApi) => (owner ? pendingIds.get(agentId)?.has(owner) === true : pendingIds.has(agentId)), [pendingIds]);
  return useMemo(() => ({ pending, press }), [pending, press]);
}
