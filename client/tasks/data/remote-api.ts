import type { PaseoAgentHandle, PaseoAgentTimelineSubscription, PaseoApi } from "@getpaseo/client";

/**
 * Another host's API, as the all-hosts board uses it.
 *
 * Paseo lends a plugin another host's API (`getPaseoClient`) over a client
 * that throws as soon as one of its methods is called on a host that went
 * offline, after Paseo replaced the connection, or once the loan is released
 * ("Paseo host is disconnected"). The SDK calls the client synchronously in a
 * few places: `agents.ref` (it reads the server id), a timeline or background
 * work subscription, and the non-async requests (`projects.list`,
 * `providers.*`). The board's own API never throws there, and the code that
 * reads an agent (a card's todo, its details, a permission answer) does not
 * expect it: thrown in an effect, it takes the whole board down.
 *
 * So the board reads another host through this facade, which catches exactly
 * those synchronous throws and answers in the type the SDK promises: an agent
 * handle that has nothing to say, a timeline subscription whose `ready`
 * rejects, a background work subscription that reports to its `onError`, an
 * unsubscribe that does nothing, and a rejection for every request. What the
 * SDK returns is passed on untouched, so a list's snapshot is the object its
 * subscription replays (the store relies on that identity).
 */
const facades = new WeakMap<PaseoApi, PaseoApi>();

/** A rejection nobody has to handle: a caller that waits on it still sees it. */
function rejected(error: unknown): Promise<never> {
  const failed = Promise.reject(error);
  failed.catch(() => {});
  return failed;
}

function idleTimelineSubscription(error: unknown): PaseoAgentTimelineSubscription {
  const unsubscribe = () => {};
  return Object.assign(unsubscribe, { ready: rejected(error) as Promise<void>, subscriptionId: null, release: async () => {} });
}

/** What a handle mirrors of the agent's last snapshot (`PaseoAgentHandle`): read through, never called. */
const SNAPSHOT_FIELDS = [
  "workspaceId",
  "cwd",
  "status",
  "capabilities",
  "availableModes",
  "pendingPermissions",
  "activeTurn",
  "lastUsage",
  "lastError",
  "features",
  "options",
  "controls",
  "metadata",
  "runtimeInfo",
  "archivedAt",
] as const satisfies readonly (keyof PaseoAgentHandle)[];

/** The handle of an agent on a host that cannot be reached: no snapshot, no subscription, every request rejected. */
function unreachableAgent(id: string, error: unknown): PaseoAgentHandle {
  const fail = () => rejected(error);
  const handle = {
    id,
    get address(): never {
      throw error;
    },
    timeline: { append: fail, refetch: fail, subscribe: () => idleTimelineSubscription(error) },
    backgroundWork: {
      stop: fail,
      list: fail,
      subscribe: (_listener: unknown, options?: { onError?: (error: unknown) => void }) => {
        options?.onError?.(error);
        return () => {};
      },
    },
    current: () => null,
    refresh: fail,
    reload: fail,
    send: fail,
    respondToPermission: fail,
    setOptions: fail,
    setMetadata: fail,
    run: fail,
    waitForFinish: fail,
    commands: fail,
    archive: fail,
    detach: fail,
    subscribe: () => () => {},
  };
  for (const field of SNAPSHOT_FIELDS) Object.defineProperty(handle, field, { value: null, enumerable: true });
  return handle as unknown as PaseoAgentHandle;
}

/**
 * `field` read through to the live handle. A function per field, not a
 * closure made in a `for ... of` loop: Hermes gives every such closure the
 * loop's last value.
 */
function mirror(target: object, handle: PaseoAgentHandle, field: (typeof SNAPSHOT_FIELDS)[number]): void {
  Object.defineProperty(target, field, {
    enumerable: true,
    get() {
      return handle[field];
    },
  });
}

/** A live handle whose calls may still meet a host that dropped: each answers as `unreachableAgent` would then. */
function guardedAgent(handle: PaseoAgentHandle & { cancel?(): Promise<void>; update?(patch: { title: string }): Promise<void> }): PaseoAgentHandle {
  const cancel = handle.cancel?.bind(handle);
  const update = handle.update?.bind(handle);
  const timeline = handle.timeline;
  const work = handle.backgroundWork;
  function call<T>(run: () => T, fallback: (error: unknown) => T): T {
    try {
      return run();
    } catch (error) {
      return fallback(error);
    }
  }
  const guarded = {
    id: handle.id,
    get address() {
      return handle.address;
    },
    timeline: {
      append: (...args: Parameters<typeof timeline.append>) => call(() => timeline.append(...args), rejected),
      refetch: (...args: Parameters<typeof timeline.refetch>) => call(() => timeline.refetch(...args), rejected),
      subscribe: (...args: Parameters<typeof timeline.subscribe>) => call(() => timeline.subscribe(...args), idleTimelineSubscription),
    },
    backgroundWork: {
      stop: (...args: Parameters<typeof work.stop>) => call(() => work.stop(...args), rejected),
      list: (...args: Parameters<typeof work.list>) => call(() => work.list(...args), rejected),
      subscribe: (...args: Parameters<typeof work.subscribe>) =>
        call(() => work.subscribe(...args), (error) => {
          args[1]?.onError?.(error);
          return () => {};
        }),
    },
    // The host supplies the SDK at runtime. Older versions have no cancel.
    ...(cancel && { cancel: () => call(cancel, rejected) }),
    ...(update && { update: (patch: { title: string }) => call(() => update(patch), rejected) }),
    current: () => call(() => handle.current(), () => null),
    refresh: (...args: Parameters<typeof handle.refresh>) => call(() => handle.refresh(...args), rejected),
    reload: (...args: Parameters<typeof handle.reload>) => call(() => handle.reload(...args), rejected),
    send: (...args: Parameters<typeof handle.send>) => call(() => handle.send(...args), rejected),
    respondToPermission: (...args: Parameters<typeof handle.respondToPermission>) => call(() => handle.respondToPermission(...args), rejected),
    setOptions: (...args: Parameters<typeof handle.setOptions>) => call(() => handle.setOptions(...args), rejected),
    setMetadata: (...args: Parameters<typeof handle.setMetadata>) => call(() => handle.setMetadata(...args), rejected),
    run: (...args: Parameters<typeof handle.run>) => call(() => handle.run(...args), rejected),
    waitForFinish: (...args: Parameters<typeof handle.waitForFinish>) => call(() => handle.waitForFinish(...args), rejected),
    commands: (...args: Parameters<typeof handle.commands>) => call(() => handle.commands(...args), rejected),
    archive: () => call(() => handle.archive(), rejected),
    detach: () => call(() => handle.detach(), rejected),
    subscribe: (...args: Parameters<typeof handle.subscribe>) => call(() => handle.subscribe(...args), () => () => {}),
  };
  SNAPSHOT_FIELDS.forEach((field) => mirror(guarded, handle, field));
  return guarded as unknown as PaseoAgentHandle;
}

/** The namespaces the plugin reads another host through. */
const GUARDED = new Set(["agents", "workspaces", "projects", "providers"]);

/** `agents` hands out agent handles through `ref`; a workspace's `ref` is not guarded: the plugin does not use it on another host. */
function guardedNamespace(namespace: object, agents: boolean): object {
  const members = new Map<PropertyKey, unknown>();
  return new Proxy(namespace, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== "function") return member;
      const hit = members.get(key);
      if (hit) return hit;
      const call = member as (...args: unknown[]) => unknown;
      let wrapped: (...args: unknown[]) => unknown;
      if (key === "ref" && agents) {
        wrapped = (agent: unknown) => {
          try {
            return guardedAgent(call.call(target, agent) as PaseoAgentHandle);
          } catch (error) {
            const id = typeof agent === "string" ? agent : String((agent as { id?: unknown } | null)?.id ?? "");
            return unreachableAgent(id, error);
          }
        };
      } else if (key === "subscribe") {
        wrapped = (...args: unknown[]) => {
          try {
            return call.apply(target, args);
          } catch {
            return () => {};
          }
        };
      } else {
        // Every other member is a request: its synchronous throw becomes the rejection an async one would give.
        wrapped = (...args: unknown[]) => {
          try {
            return call.apply(target, args);
          } catch (error) {
            return rejected(error);
          }
        };
      }
      members.set(key, wrapped);
      return wrapped;
    },
  });
}

/** Another host's API behind the facade. One facade per API, so a store keyed on it stays one store. */
export function remoteApi(raw: PaseoApi): PaseoApi {
  const hit = facades.get(raw);
  if (hit) return hit;
  const facade = freshRemoteApi(raw);
  facades.set(raw, facade);
  return facade;
}

/**
 * A new facade over the same API, for a host that came back on the same
 * connection: a store keyed on it is a new store, so what a card subscribed
 * while the host was away (and got an idle subscription) subscribes again.
 */
export function freshRemoteApi(raw: PaseoApi): PaseoApi {
  const namespaces = new Map<PropertyKey, object>();
  const facade = new Proxy(raw, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof key === "string" && GUARDED.has(key) && typeof value === "object" && value !== null) {
        let namespace = namespaces.get(key);
        if (!namespace) {
          namespace = guardedNamespace(value, key === "agents");
          namespaces.set(key, namespace);
        }
        return namespace;
      }
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  return facade;
}
