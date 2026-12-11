import React, { useEffect, useSyncExternalStore } from "react";
import { usePaseo } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { translationSettingsSync, type TranslationSettingsSnapshot } from "./settings-store";
import { InlineTranslation, InlineTranslateButton, InlineTranslationNotice, type InlineTranslationState } from "./inline";

const hosts = new WeakMap<object, Map<string, { state: InlineTranslationState; settings: TranslationSettingsSnapshot }>>();
const keyListeners = new Map<string, Set<() => void>>();
const subscribeKey = (key: string, listener: () => void) => {
  let scoped = keyListeners.get(key);
  if (!scoped) {
    scoped = new Set();
    keyListeners.set(key, scoped);
  }
  scoped.add(listener);
  const release = translationSettingsSync.subscribe(listener);
  return () => {
    scoped.delete(listener);
    if (scoped.size === 0) keyListeners.delete(key);
    release();
  };
};
const emitKey = (key: string) => {
  const scoped = keyListeners.get(key);
  if (scoped) for (const listener of scoped) listener();
};

export function useWholeReplyTranslation(key: string): InlineTranslationState | undefined {
  const host = usePaseo();
  const subscribe = React.useCallback((listener: () => void) => subscribeKey(key, listener), [key]);
  return useSyncExternalStore(subscribe, () => {
    const entry = host ? hosts.get(host)?.get(key) : undefined;
    return entry?.settings === translationSettingsSync.snapshot() ? entry.state : undefined;
  }, () => undefined);
}

export function useWholeReplyTranslationVisible(key: string): boolean {
  const host = usePaseo();
  const subscribe = React.useCallback((listener: () => void) => subscribeKey(key, listener), [key]);
  return useSyncExternalStore(subscribe, () => {
    const entry = host ? hosts.get(host)?.get(key) : undefined;
    if (entry?.settings !== translationSettingsSync.snapshot()) return false;
    const { active, view } = entry.state;
    if (!active || !view) return false;
    return view.status === "done" || (view.status === "running" && Boolean(view.text));
  }, () => false);
}

export function useWholeReplyTranslationPending(key: string): boolean {
  const host = usePaseo();
  const subscribe = React.useCallback((listener: () => void) => subscribeKey(key, listener), [key]);
  return useSyncExternalStore(subscribe, () => {
    const entry = host ? hosts.get(host)?.get(key) : undefined;
    if (entry?.settings !== translationSettingsSync.snapshot()) return false;
    const { active, view } = entry.state;
    return Boolean(active && view?.status === "running" && !view.text);
  }, () => false);
}
export function WholeReplyTranslateButton({ agentId, replyKey, text, theme }: {
  agentId: string; replyKey: string; text: string; theme: PluginTheme;
}) {
  const previous = useWholeReplyTranslation(replyKey);
  return <InlineTranslation agentId={agentId} kind="assistant_message" text={text} streaming={false} initialActive={previous?.active === true && (previous.view?.status === "done" || previous.view?.status === "running")}>
    {(state) => <PublishedReply state={state} replyKey={replyKey} theme={theme} />}
  </InlineTranslation>;
}

function PublishedReply({ state, replyKey, theme }: { state: InlineTranslationState; replyKey: string; theme: PluginTheme }) {
  const host = usePaseo();
  useEffect(() => {
    if (!host) return;
    let entries = hosts.get(host);
    if (!entries) hosts.set(host, entries = new Map());
    if (state.active) entries.set(replyKey, { state, settings: translationSettingsSync.snapshot() });
    else if (!entries.delete(replyKey)) return;
    emitKey(replyKey);
  }, [host, replyKey, state.active, state.view]);
  return <><InlineTranslateButton state={state} theme={theme} testID="footer-translate" timeline size={24} action="Translate reply" />
    <InlineTranslationNotice state={state} theme={theme} /></>;
}
