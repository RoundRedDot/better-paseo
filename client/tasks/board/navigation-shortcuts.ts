import { useSyncExternalStore } from "react";
import * as plugin from "@getpaseo/plugin/client";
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

// The build SDK predates the scoped actions introduced in Paseo 0.20.
interface ActionHooks {
  useActionScope(name: string, options: { active: boolean }): object | null;
  useActionHandler(id: string, handler: () => void | { handled: false }, options: { scope: object | null }): void;
}
const hooks = "useActionScope" in plugin && typeof plugin.useActionScope === "function" &&
  "useActionHandler" in plugin && typeof plugin.useActionHandler === "function" ? plugin as unknown as ActionHooks : null;

// A carried board can mount before registration. Never run its old letters on
// a host that owns these bindings: the user may have changed or cleared them.
export function hostOwnsNavigation(): boolean {
  return hooks !== null && supportsHostShortcuts();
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

export function registerBoardNavigation(client: {
  addAction?(item: { id: string; title: string; context: "global" }): () => void;
  addKeybinding?(item: { action: string; combo: string; when: { scope: string } }): () => void;
}, language: TasksLanguage) {
  if (!hostOwnsNavigation()) return;
  const removals = Object.entries(MOVES).map(([key, move]) => {
    const title = language === "zh" ? move.zh : language === "en" ? move.en : remoteText(language, `boardNav.${key}`, move.en);
    const removeAction = client.addAction!({ id: move.id, title, context: "global" });
    const removeBinding = client.addKeybinding!({ action: move.id, combo: key.toUpperCase(), when: { scope: SCOPE } });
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
  const scope = hooks!.useActionScope(SCOPE, { active });
  const run = (key: Move) => move(key) ? undefined : { handled: false as const };
  hooks!.useActionHandler(MOVES.h.id, () => run("h"), { scope });
  hooks!.useActionHandler(MOVES.j.id, () => run("j"), { scope });
  hooks!.useActionHandler(MOVES.k.id, () => run("k"), { scope });
  hooks!.useActionHandler(MOVES.l.id, () => run("l"), { scope });
  return null;
}
