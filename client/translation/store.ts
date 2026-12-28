import { useCallback, useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import type { SupportedLocale } from "../../shared/i18n";
import { useRpc } from "../debug/use-rpc";
import {
  translateTimelineItemRpc,
  translationConfigSignature,
  type TimelineTranslationSettings,
  type TranslateTimelineItemInput,
  type TranslationJobState,
} from "../../shared/timeline-translation";
import { FREE_SERVICE_INFO, translateFree, translateWithFreeService } from "../../shared/free-translation";
import { resolveTranslationTarget } from "../../shared/translation-languages";

export type TranslationSourceKind = "assistant_message" | "user_message" | "reasoning" | "tool_output";

export interface TranslationEntry {
  jobId: string;
  sourceKey: string;
  sourceKind: TranslationSourceKind;
  sourceHash: string;
  configSignature: string;
  visible: boolean;
  state: TranslationJobState;
}

export interface TranslationRequestInput {
  sourceKey: string;
  sourceKind: TranslationSourceKind;
  agentId: string;
  text: string;
  interfaceLanguage: SupportedLocale;
  settings: TimelineTranslationSettings;
}

type CallTranslate = (input: TranslateTimelineItemInput) => Promise<TranslationJobState>;

const POLL_RETRY_MS = 1000;
const POLL_FALLBACK_MS = 80;
const MAX_ENTRIES = 500;

export function hashTranslationText(text: string): string {
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2, 33) ^ ch;
  }
  return `${text.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

export function isEntryCurrent(
  entry: TranslationEntry | undefined,
  sourceText: string,
  settings: TimelineTranslationSettings,
  interfaceLanguage: SupportedLocale,
): entry is TranslationEntry {
  if (!entry) return false;
  return (
    entry.sourceHash === hashTranslationText(sourceText) &&
    entry.configSignature === translationConfigSignature(settings, interfaceLanguage)
  );
}

let jobSequence = 0;

type TranslateFree = typeof translateFree;

/** Free mode: the client asks the service itself; there is no daemon job to poll. */
async function translateLocally(input: TranslationRequestInput, free: TranslateFree): Promise<TranslationJobState> {
  const target = resolveTranslationTarget(input.settings.targetLanguage, input.interfaceLanguage);
  const { translation, service } = await translateWithFreeService({
    service: input.settings.freeService,
    text: input.text,
    targetCode: target.code,
    yandexAvailable: Platform.OS !== "web",
  }, free);
  return {
    state: "done",
    translation,
    targetLanguageCode: target.code,
    origin: FREE_SERVICE_INFO[service].origin,
    model: FREE_SERVICE_INFO[service].name,
  };
}

export function createTranslationStore(deps: { translateFree?: TranslateFree } = {}) {
  const free = deps.translateFree ?? translateFree;
  const entries = new Map<string, TranslationEntry>();
  const listeners = new Set<() => void>();
  const keyListeners = new Map<string, Set<() => void>>();

  const notify = (sourceKey?: string) => {
    for (const listener of listeners) listener();
    if (sourceKey !== undefined) {
      const scoped = keyListeners.get(sourceKey);
      if (scoped) for (const listener of scoped) listener();
      return;
    }
    for (const scoped of keyListeners.values()) {
      for (const listener of scoped) listener();
    }
  };

  const setEntry = (entry: TranslationEntry) => {
    if (entries.has(entry.sourceKey)) entries.delete(entry.sourceKey);
    entries.set(entry.sourceKey, entry);
    let evicted: string[] | undefined;
    while (entries.size > MAX_ENTRIES) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
      (evicted ??= []).push(oldest);
    }
    notify(entry.sourceKey);
    if (evicted) for (const key of evicted) notify(key);
  };
  const isLatestJob = (entry: TranslationEntry): boolean => {
    const current = entries.get(entry.sourceKey);
    return (
      current !== undefined &&
      current.jobId === entry.jobId &&
      current.sourceHash === entry.sourceHash &&
      current.configSignature === entry.configSignature
    );
  };
  const store = {

    subscribe(listener: () => void, sourceKey?: string): () => void {
      if (sourceKey === undefined) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }
      let scoped = keyListeners.get(sourceKey);
      if (!scoped) {
        scoped = new Set();
        keyListeners.set(sourceKey, scoped);
      }
      scoped.add(listener);
      return () => {
        scoped.delete(listener);
        if (scoped.size === 0) keyListeners.delete(sourceKey);
      };
    },

    read(sourceKey: string): TranslationEntry | undefined {
      return entries.get(sourceKey);
    },

    readValid(
      sourceKey: string,
      sourceText: string,
      settings: TimelineTranslationSettings,
      interfaceLanguage: SupportedLocale,
    ): TranslationEntry | undefined {
      const entry = entries.get(sourceKey);
      return isEntryCurrent(entry, sourceText, settings, interfaceLanguage) ? entry : undefined;
    },

    setVisible(sourceKey: string, visible: boolean): void {
      const current = entries.get(sourceKey);
      if (!current || current.visible === visible) return;
      setEntry({ ...current, visible });
    },

    clearAll(): void {
      if (entries.size === 0) return;
      entries.clear();
      notify();
    },

    startTranslation(
      input: TranslationRequestInput,
      call: CallTranslate,
    ): void {
      const sourceHash = hashTranslationText(input.text);
      const configSig = translationConfigSignature(input.settings, input.interfaceLanguage);
      const jobId = `tl-${++jobSequence}-${Date.now().toString(36)}`;
      const seed: TranslationEntry = {
        jobId,
        sourceKey: input.sourceKey,
        sourceKind: input.sourceKind,
        sourceHash,
        configSignature: configSig,
        visible: true,
        state: { state: "running" },
      };
      setEntry(seed);

      void (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;

        const pause = (ms: number) =>
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              timer = undefined;
              resolve();
            }, ms);
          });
        try {
          let result = input.settings.mode === "free" ? await translateLocally(input, free) : await call({
            action: "start",
            jobId,
            agentId: input.agentId,
            text: input.text,
            sourceKind: input.sourceKind,
            interfaceLanguage: input.interfaceLanguage,
            configSignature: configSig,
          });
          let failures = 0;
          let statusRounds = 0;

          while (result.state === "running") {
            if (!isLatestJob(seed)) return;
            const current = entries.get(seed.sourceKey);
            if (current && (current.state.state !== "running" || current.state.text !== result.text)) {
              setEntry({ ...current, state: result });
            }
            const prevLength = result.text?.length ?? 0;
            const waitStarted = Date.now();
            if (statusRounds === 0 && prevLength > 0) {
              // Yield one timer turn before the first status call so immediate start results
              // render first, then wait on the server for streaming updates.
              await pause(0);
            }
            if (!isLatestJob(seed)) return;
            try {
              result = await call({ action: "status", jobId, afterLength: prevLength });
              failures = 0;
              statusRounds += 1;
            } catch (error) {
              failures += 1;
              if (failures >= 3) throw error;
              await pause(POLL_RETRY_MS);
              continue;
            }
            if (result.state === "running") {
              if (!isLatestJob(seed)) return;
              const latest = entries.get(seed.sourceKey);
              if (latest && (latest.state.state !== "running" || latest.state.text !== result.text)) {
                setEntry({ ...latest, state: result });
              }
              const elapsed = Date.now() - waitStarted;
              if (elapsed < POLL_FALLBACK_MS) {
                await pause(POLL_FALLBACK_MS - elapsed);
              }
            }
          }
          if (!isLatestJob(seed)) return;
          const current = entries.get(seed.sourceKey);
          if (!current) return;
          // Preserve the user's current expand/collapse choice (`current.visible`) across settlement.
          if (result.state === "idle") {
            setEntry({
              ...current,
              state: { state: "error", error: "The translation task was lost. Please retry." },
            });
          } else {
            setEntry({ ...current, state: result });
          }
        } catch (error) {
          if (!isLatestJob(seed)) return;
          const current = entries.get(seed.sourceKey);
          if (!current) return;
          setEntry({
            ...current,
            state: {
              state: "error",
              error: error instanceof Error ? error.message : String(error),
            },
          });
        } finally {
          clearTimeout(timer);
        }
      })();
    },
  };

  return store;
}

export const translationStore = createTranslationStore();

export function resetTranslationStoreForTests(): void {
  translationStore.clearAll();
}

export function useTranslationEntry(
  sourceKey: string,
  sourceText: string,
  settings: TimelineTranslationSettings,
  interfaceLanguage: SupportedLocale,
): TranslationEntry | undefined {
  const subscribe = useCallback((listener: () => void) => translationStore.subscribe(listener, sourceKey), [sourceKey]);
  const snapshot = useCallback(
    () => translationStore.readValid(sourceKey, sourceText, settings, interfaceLanguage),
    [sourceKey, sourceText, settings, interfaceLanguage],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useTranslateCaller() {
  const call = useRpc(translateTimelineItemRpc);
  return useMemo(() => ({
    call: (input: TranslateTimelineItemInput) => call(input),
  }), [call]);
}
