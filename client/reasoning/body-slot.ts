import { useCallback, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import type { PluginTheme } from "@getpaseo/plugin";

export const REASONING_BODY_SLOT_SYMBOL = Symbol.for("paseo.reasoningBodySlot.v1");

export interface ReasoningBodyRenderOverride {
  readonly text?: string;
  readonly phase?: "streaming" | "complete";
}

export interface ReasoningBodySlotProps {
  readonly agentId: string;
  readonly text: string;
  readonly phase: "streaming" | "complete";
  readonly theme: PluginTheme;
  readonly host?: {
    readonly id: string;
    readonly label: string;
  };
  readonly layout: {
    readonly compact: boolean;
    readonly platform: "ios" | "android" | "web";
  };
  readonly timestamp: Date;
  readonly surface?: "reasoning" | "intent";
  readonly renderDefault: (override?: ReasoningBodyRenderOverride) => ReactNode;
}

export interface ReasoningBodySlotProvider {
  readonly id: string;
  readonly priority?: number;
  readonly hostId?: string;
  readonly instanceId?: string;
  readonly Component: ComponentType<ReasoningBodySlotProps>;
}

export interface ReasoningBodySlotRegistry {
  readonly version: 1;
  registerHost(hostId: string, scopeHostId?: string): () => void;
  hasActiveHost(scopeHostId?: string): boolean;
  registerProvider(provider: ReasoningBodySlotProvider): () => void;
  getActiveProvider(scopeHostId?: string): ReasoningBodySlotProvider | null;
  subscribe(listener: () => void): () => void;
  canUseSlotForInstance?(input: {
    readonly providerId: string;
    readonly hostId?: string;
    readonly instanceId?: string;
  }): boolean;
}

interface RegisteredProvider {
  readonly provider: ReasoningBodySlotProvider;
  readonly scope: string;
  readonly order: number;
}

const GLOBAL_SCOPE = "";

function normalizeId(value?: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeScope(scopeHostId?: string): string {
  return normalizeId(scopeHostId) ?? GLOBAL_SCOPE;
}

function compareRegisteredProviders(a: RegisteredProvider, b: RegisteredProvider): number {
  const priorityDiff = (b.provider.priority ?? 0) - (a.provider.priority ?? 0);
  if (priorityDiff !== 0) return priorityDiff;
  if (a.provider.id !== b.provider.id) {
    return a.provider.id < b.provider.id ? -1 : 1;
  }
  return b.order - a.order;
}

function pickBestProvider(candidates: RegisteredProvider[]): ReasoningBodySlotProvider | null {
  if (candidates.length === 0) return null;
  candidates.sort(compareRegisteredProviders);
  return candidates[0]!.provider;
}

export function createReasoningBodySlotRegistry(): ReasoningBodySlotRegistry {
  const hostsByScope = new Map<string, Map<string, number>>();
  const providers = new Map<symbol, RegisteredProvider>();
  const listeners = new Set<() => void>();
  let nextOrder = 0;

  const notify = () => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const hasScopeHost = (scope: string): boolean => {
    const scopeMap = hostsByScope.get(scope);
    return scopeMap !== undefined && scopeMap.size > 0;
  };

  const hasActiveHost = (scopeHostId?: string): boolean => {
    const scope = normalizeScope(scopeHostId);
    if (scope !== GLOBAL_SCOPE) {
      return hasScopeHost(scope) || hasScopeHost(GLOBAL_SCOPE);
    }
    return hasScopeHost(GLOBAL_SCOPE);
  };

  const countDistinctInstances = (providerId: string, scopeFilter?: string): Set<string> => {
    const instances = new Set<string>();
    for (const entry of providers.values()) {
      if (entry.provider.id !== providerId) continue;
      if (scopeFilter !== undefined && entry.scope !== scopeFilter) continue;
      const instanceId = normalizeId(entry.provider.instanceId);
      if (instanceId) instances.add(instanceId);
    }
    return instances;
  };

  return {
    version: 1,

    registerHost(hostId: string, scopeHostId?: string): () => void {
      const normalizedHostId = normalizeId(hostId) ?? hostId;
      const scope = normalizeScope(scopeHostId);
      let scopeMap = hostsByScope.get(scope);
      const wasActive = scopeMap !== undefined && scopeMap.size > 0;
      if (!scopeMap) {
        scopeMap = new Map<string, number>();
        hostsByScope.set(scope, scopeMap);
      }
      scopeMap.set(normalizedHostId, (scopeMap.get(normalizedHostId) ?? 0) + 1);
      if (!wasActive) {
        notify();
      }

      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        const currentScope = hostsByScope.get(scope);
        if (!currentScope) return;
        const count = currentScope.get(normalizedHostId) ?? 0;
        if (count <= 1) {
          currentScope.delete(normalizedHostId);
        } else {
          currentScope.set(normalizedHostId, count - 1);
        }
        if (currentScope.size === 0) {
          hostsByScope.delete(scope);
          notify();
        }
      };
    },

    hasActiveHost,

    registerProvider(provider: ReasoningBodySlotProvider): () => void {
      const token = Symbol("reasoningBodySlotProvider");
      providers.set(token, {
        provider,
        scope: normalizeScope(provider.hostId),
        order: ++nextOrder,
      });
      notify();

      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        if (providers.delete(token)) {
          notify();
        }
      };
    },

    getActiveProvider(scopeHostId?: string): ReasoningBodySlotProvider | null {
      const scope = normalizeScope(scopeHostId);
      if (scope !== GLOBAL_SCOPE) {
        const scopedCandidates: RegisteredProvider[] = [];
        for (const entry of providers.values()) {
          if (entry.scope === scope) {
            scopedCandidates.push(entry);
          }
        }
        const scopedMatch = pickBestProvider(scopedCandidates);
        if (scopedMatch) return scopedMatch;
      }

      const unscopedCandidates: RegisteredProvider[] = [];
      for (const entry of providers.values()) {
        if (entry.scope !== GLOBAL_SCOPE) continue;
        if (countDistinctInstances(entry.provider.id).size >= 2) continue;
        unscopedCandidates.push(entry);
      }
      return pickBestProvider(unscopedCandidates);
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    canUseSlotForInstance(input: {
      readonly providerId: string;
      readonly hostId?: string;
      readonly instanceId?: string;
    }): boolean {
      const scope = normalizeScope(input.hostId);
      if (!hasActiveHost(scope || undefined)) {
        return false;
      }
      const instances = countDistinctInstances(input.providerId, scope !== GLOBAL_SCOPE ? scope : undefined);
      const ownInstance = normalizeId(input.instanceId);
      if (ownInstance) {
        instances.add(ownInstance);
      }
      return instances.size < 2;
    },
  };
}

function isReasoningBodySlotRegistry(value: unknown): value is ReasoningBodySlotRegistry {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ReasoningBodySlotRegistry>;
  return (
    candidate.version === 1 &&
    typeof candidate.registerHost === "function" &&
    typeof candidate.hasActiveHost === "function" &&
    typeof candidate.registerProvider === "function" &&
    typeof candidate.getActiveProvider === "function" &&
    typeof candidate.subscribe === "function"
  );
}

export function getReasoningBodySlotRegistry(): ReasoningBodySlotRegistry {
  const globalRecord = globalThis as Record<PropertyKey, unknown>;
  const existing = globalRecord[REASONING_BODY_SLOT_SYMBOL];
  if (isReasoningBodySlotRegistry(existing)) {
    return existing;
  }
  const created = createReasoningBodySlotRegistry();
  globalRecord[REASONING_BODY_SLOT_SYMBOL] = created;
  return created;
}

export function useActiveReasoningBodySlotProvider(scopeHostId?: string): ReasoningBodySlotProvider | null {
  const registry = getReasoningBodySlotRegistry();
  const getSnapshot = useCallback(
    () => registry.getActiveProvider(scopeHostId) ?? registry.getActiveProvider(),
    [registry, scopeHostId],
  );
  return useSyncExternalStore(registry.subscribe, getSnapshot, getSnapshot);
}
