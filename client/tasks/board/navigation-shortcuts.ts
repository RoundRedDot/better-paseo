import { useSyncExternalStore } from "react";
import { useActionHandler, useActionScope, type PluginClientContext } from "@getpaseo/plugin/client";
import type { TasksLanguage } from "../i18n";
import { remoteText } from "../../i18n/overlay";
import { supportsHostShortcuts } from "../open-shortcut";

const SCOPE = "tasks.board";
const MOVES = {
  h: { id: "tasks.previous-lane", en: "Move to previous lane", zh: "移到上一泳道" },
  j: { id: "tasks.next-card", en: "Move to next card", zh: "移到下一张卡片" },
  k: { id: "tasks.previous-card", en: "Move to previous card", zh: "移到上一张卡片" },
  l: { id: "tasks.next-lane", en: "Move to next lane", zh: "移到下一泳道" },
} as const;
type Move = keyof typeof MOVES;

// A carried board can mount before registration. Never run its old letters on
// a host that owns these bindings: the user may have changed or cleared them.
export function hostOwnsNavigation(): boolean {
  return supportsHostShortcuts();
}

export function isBoardMoveKey(key: string): boolean {
  return Object.hasOwn(MOVES, key);
}

let registered = false;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setRegistered(value: boolean) {
  registered = value;
  for (const listener of listeners) listener();
}

export function useBoardNavigationReady(): boolean {
  return useSyncExternalStore(subscribe, () => registered);
}

export function registerBoardNavigation(client: Pick<PluginClientContext, "addAction" | "addKeybinding">, language: TasksLanguage) {
  if (!hostOwnsNavigation()) return;
  const removals = Object.entries(MOVES).map(([key, move]) => {
    const title = language === "zh" ? move.zh : language === "en" ? move.en : remoteText(language, `boardNav.${key}`, move.en);
    const removeAction = client.addAction({ id: move.id, title, context: "global" });
    const removeBinding = client.addKeybinding({ action: move.id, combo: key.toUpperCase(), when: { scope: SCOPE } });
    return () => { removeBinding(); removeAction(); };
  });
  // useActionHandler checks the registered id during render, even for an inactive scope.
  setRegistered(true);
  return () => {
    setRegistered(false);
    removals.forEach((remove) => remove());
  };
}

export function BoardNavigationHandlers({ active, move }: { active: boolean; move(key: Move): boolean }) {
  const scope = useActionScope(SCOPE, { active });
  const run = (key: Move) => move(key) ? undefined : { handled: false as const };
  useActionHandler(MOVES.h.id, () => run("h"), { scope });
  useActionHandler(MOVES.j.id, () => run("j"), { scope });
  useActionHandler(MOVES.k.id, () => run("k"), { scope });
  useActionHandler(MOVES.l.id, () => run("l"), { scope });
  return null;
}
