import { useCallback, useSyncExternalStore } from "react";
import type { DetailsApi, DetailsForm, DetailsFrame, DetailsState, Detent } from "./contracts";
import type { PreviewMemory } from "../ui/preview-memory";
import { getBlock, getBlockList } from "./block-registry";
import { orderBlocks } from "./navigation";

export const MARKER_LINGER_MS = 1200;

const NO_FRAMES: readonly DetailsFrame[] = [];
const CLOSED: DetailsState = { openId: null, independent: false, form: "drawer", detent: "fit", fullscreen: false, lingerId: null, docked: false, back: NO_FRAMES, restored: null };

interface AgentDetailsStore {
  state: DetailsState;
  pendingOpen: object | null;
  lingerUntil: number;
  lingerTimer: ReturnType<typeof setTimeout> | null;
  navigableOverrides: Map<string, boolean>;
  listeners: Set<() => void>;
  markerListeners: Map<string, Set<() => void>>;
}

const stores = new Map<string, AgentDetailsStore>();

function storeFor(agentId: string): AgentDetailsStore {
  let store = stores.get(agentId);
  if (!store) {
    store = {
      state: CLOSED,
      pendingOpen: null,
      lingerUntil: 0,
      lingerTimer: null,
      navigableOverrides: new Map(),
      listeners: new Set(),
      markerListeners: new Map(),
    };
    stores.set(agentId, store);
  }
  return store;
}

function markerFrom(state: DetailsState, id: string, now: number, lingerUntil: number): "off" | "on" | "linger" {
  if (state.openId === id) return "on";
  return state.lingerId === id && now < lingerUntil ? "linger" : "off";
}

function notifyMarker(store: AgentDetailsStore, id: string): void {
  store.markerListeners.get(id)?.forEach((listener) => listener());
}

function updateState(agentId: string, next: DetailsState, nextLingerUntil: number): void {
  const store = storeFor(agentId);
  const previous = store.state;
  const previousUntil = store.lingerUntil;
  if (
    previous.openId === next.openId && previous.form === next.form && previous.detent === next.detent &&
    previous.fullscreen === next.fullscreen && previous.pinned === next.pinned &&
    previous.lingerId === next.lingerId && previous.independent === next.independent && previous.docked === next.docked &&
    previous.back === next.back && previous.restored === next.restored && previousUntil === nextLingerUntil
  ) return;

  store.state = next;
  store.lingerUntil = nextLingerUntil;
  store.listeners.forEach((listener) => listener());

  const changedIds = new Set<string>();
  [previous.openId, next.openId, previous.lingerId, next.lingerId].forEach((id) => {
    if (id !== null) changedIds.add(id);
  });
  changedIds.forEach((id) => {
    const openChanged = previous.openId !== next.openId && (previous.openId === id || next.openId === id);
    const lingerChanged = previous.lingerId !== next.lingerId && (previous.lingerId === id || next.lingerId === id);
    const lingerDeadlineChanged = previous.lingerId === id && next.lingerId === id && previousUntil !== nextLingerUntil;
    if (openChanged || lingerChanged || lingerDeadlineChanged) notifyMarker(store, id);
  });
}

function clearLingerTimer(store: AgentDetailsStore): void {
  if (store.lingerTimer !== null) clearTimeout(store.lingerTimer);
  store.lingerTimer = null;
}

function scheduleLinger(agentId: string, id: string, until: number): void {
  const store = storeFor(agentId);
  clearLingerTimer(store);
  store.lingerTimer = setTimeout(() => {
    store.lingerTimer = null;
    if (store.state.lingerId !== id) return;
    updateState(agentId, { ...store.state, lingerId: null, independent: store.state.openId !== null && store.state.independent }, 0);
  }, Math.max(0, until - Date.now()));
}

function setNavigationOverride(agentId: string, id: string, value: boolean | undefined): void {
  if (value === undefined) return;
  storeFor(agentId).navigableOverrides.set(id, value);
}

function step(agentId: string, direction: -1 | 1): void {
  const store = storeFor(agentId);
  const currentId = store.state.openId;
  if (currentId === null) return;
  const entries = orderBlocks(getBlockList(agentId)).filter((entry) => {
    if (!entry.hasBody) return false;
    return store.navigableOverrides.get(entry.id) ?? entry.navigable;
  });
  const currentIndex = entries.findIndex((entry) => entry.id === currentId);
  if (currentIndex < 0) return;
  const target = entries[currentIndex + direction];
  if (target) detailsApi.open(agentId, target.id);
}

function frameOf(state: DetailsState, id: string): DetailsFrame {
  return { id, independent: state.independent, detent: state.detent, fullscreen: state.fullscreen, docked: state.docked === true, memory: null };
}

/**
 * The shell records a stacked view's scroll and wrap as it lets go of it
 * (the scroll reaches its memory only while it is drawn).
 */
export function keepFrameMemory(agentId: string, id: string, memory: PreviewMemory | null): boolean {
  const frame = stores.get(agentId)?.state.back?.find((candidate) => candidate.id === id);
  if (!frame) return false;
  // A view never scrolled reports "on the newest output" at offset 0: it comes back at its top.
  frame.memory = memory && { ...memory, tail: memory.tail && memory.offset > 0 };
  return true;
}

/** A block read may open the panel only while it is the latest open or close action. */
export function beginDetailsOpen(agentId: string): () => boolean {
  const store = storeFor(agentId);
  const request = {};
  store.pendingOpen = request;
  return () => {
    if (store.pendingOpen !== request) return false;
    store.pendingOpen = null;
    return true;
  };
}

export const detailsApi: DetailsApi = {
  open(agentId, id, options) {
    // A retained tab can stop receiving layout events while it still owns the shell.
    const lease = hostLeases.get(agentId);
    if (lease) electHost(lease, true);
    const store = storeFor(agentId);
    store.pendingOpen = null;
    const previous = store.state;
    setNavigationOverride(agentId, id, options?.navigable);
    // A docked panel stays docked while it steps to other blocks; a fresh open without a form does not dock.
    const docked = options?.form !== undefined ? options.form === "side" : previous.openId !== null && previous.docked === true;

    if (previous.openId === id) {
      updateState(agentId, {
        ...previous,
        independent: options?.independent ?? previous.independent,
        form: options?.form ?? previous.form,
        docked,
        detent: options?.detent ?? previous.detent,
      }, store.lingerUntil);
      return;
    }

    let lingerId = previous.lingerId;
    let lingerUntil = store.lingerUntil;
    let replaceLinger = false;
    if (previous.openId !== null) {
      lingerId = previous.openId;
      lingerUntil = Date.now() + MARKER_LINGER_MS;
      replaceLinger = true;
    } else if (previous.lingerId === id) {
      lingerId = null;
      lingerUntil = 0;
      clearLingerTimer(store);
    }

    // A link inside the panel keeps the view it opened over; any other open starts afresh.
    // Opening a view already on the stack returns to it rather than stacking it twice.
    const frames = previous.back ?? NO_FRAMES;
    const stacked = frames.findIndex((frame) => frame.id === id);
    const push = options?.push === true && previous.openId !== null;
    const back = stacked >= 0 ? frames.slice(0, stacked)
      : push ? [...frames, frameOf(previous, previous.openId!)] : NO_FRAMES;

    updateState(agentId, {
      ...previous,
      openId: id,
      independent: options?.independent ?? (push ? previous.independent : false),
      form: options?.form ?? previous.form,
      docked,
      detent: options?.detent ?? (previous.openId === null ? "fit" : previous.detent),
      fullscreen: previous.openId === null ? false : previous.fullscreen,
      pinned: previous.openId !== null && previous.pinned === true,
      lingerId,
      back,
      restored: null,
    }, lingerUntil);
    if (replaceLinger && lingerId !== null) scheduleLinger(agentId, lingerId, lingerUntil);
    if (previous.openId !== id) getBlock(agentId, id)?.onOpen?.();
  },

  close(agentId, options) {
    const store = storeFor(agentId);
    store.pendingOpen = null;
    const previous = store.state;
    if (previous.openId === null) return;
    if (options?.clearMarker) {
      clearLingerTimer(store);
      updateState(agentId, { ...previous, openId: null, lingerId: null, back: NO_FRAMES, restored: null }, 0);
      if (previous.independent) {
        store.lingerTimer = setTimeout(() => {
          store.lingerTimer = null;
          if (store.state.openId === null) updateState(agentId, { ...store.state, independent: false }, 0);
        }, MARKER_LINGER_MS);
      }
      return;
    }
    const lingerUntil = Date.now() + MARKER_LINGER_MS;
    updateState(agentId, { ...previous, openId: null, lingerId: previous.openId, back: NO_FRAMES, restored: null }, lingerUntil);
    scheduleLinger(agentId, previous.openId, lingerUntil);
  },

  back(agentId) {
    const store = storeFor(agentId);
    const previous = store.state;
    // A view whose block has gone since cannot be drawn: return past it.
    const frames = (previous.back ?? NO_FRAMES).filter((candidate) => getBlock(agentId, candidate.id) !== null);
    const frame = frames[frames.length - 1];
    if (previous.openId === null || !frame) return false;
    store.pendingOpen = null;
    const lingerUntil = Date.now() + MARKER_LINGER_MS;
    updateState(agentId, {
      ...previous,
      openId: frame.id,
      independent: frame.independent,
      detent: frame.detent,
      fullscreen: frame.fullscreen,
      docked: frame.docked,
      lingerId: previous.openId,
      back: frames.slice(0, -1),
      restored: { id: frame.id, memory: frame.memory },
    }, lingerUntil);
    scheduleLinger(agentId, previous.openId, lingerUntil);
    getBlock(agentId, frame.id)?.onOpen?.();
    return true;
  },

  step,

  setDetent(agentId, detent: Detent) {
    const store = storeFor(agentId);
    updateState(agentId, { ...store.state, detent }, store.lingerUntil);
  },

  setFullscreen(agentId, on) {
    const store = storeFor(agentId);
    updateState(agentId, { ...store.state, fullscreen: on }, store.lingerUntil);
  },

  togglePin(agentId) {
    const store = storeFor(agentId);
    updateState(agentId, { ...store.state, pinned: !store.state.pinned }, store.lingerUntil);
  },

  setForm(agentId, form: DetailsForm) {
    const store = storeFor(agentId);
    updateState(agentId, { ...store.state, form }, store.lingerUntil);
  },
};

/** The agent's details state, read once without subscribing (a press handler's). */
export function readDetails(agentId: string): DetailsState {
  return stores.get(agentId)?.state ?? CLOSED;
}

/** Do not close a different block opened by the same outside click. */
export function closeDetailsIfCurrent(agentId: string, id: string): void {
  if (stores.get(agentId)?.state.openId === id) detailsApi.close(agentId, { clearMarker: true });
}

function subscribeDetails(agentId: string, listener: () => void): () => void {
  const listeners = storeFor(agentId).listeners;
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function subscribeMarker(agentId: string, id: string, listener: () => void): () => void {
  const store = storeFor(agentId);
  let listeners = store.markerListeners.get(id);
  if (!listeners) {
    listeners = new Set();
    store.markerListeners.set(id, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
    if (listeners?.size === 0) store.markerListeners.delete(id);
  };
}

export function useDetails(agentId: string): DetailsState {
  const subscribe = useCallback((listener: () => void) => subscribeDetails(agentId, listener), [agentId]);
  const snapshot = useCallback(() => stores.get(agentId)?.state ?? CLOSED, [agentId]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Subscribe only to whether an explicitly opened panel needs a host. */
export function useIndependentDetails(agentId: string): boolean {
  const subscribe = useCallback((listener: () => void) => subscribeDetails(agentId, listener), [agentId]);
  const snapshot = useCallback(() => stores.get(agentId)?.state.independent ?? false, [agentId]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Subscribe only to whether any panel is open. */
export function useDetailsOpen(agentId: string): boolean {
  const subscribe = useCallback((listener: () => void) => subscribeDetails(agentId, listener), [agentId]);
  const snapshot = useCallback(() => (stores.get(agentId)?.state.openId ?? null) !== null, [agentId]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The current row stays on; the last row lingers for 1.2 seconds after close or switch. */
export function useMarkerPhase(agentId: string, id: string): "off" | "on" | "linger" {
  const subscribe = useCallback((listener: () => void) => subscribeMarker(agentId, id, listener), [agentId, id]);
  const snapshot = useCallback(() => {
    const store = stores.get(agentId);
    return store ? markerFrom(store.state, id, Date.now(), store.lingerUntil) : "off";
  }, [agentId, id]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

interface LeaseClaim {
  slotKey: string;
  active: boolean;
  eligible: boolean;
  visible?: () => boolean;
}

interface HostLease {
  claims: LeaseClaim[];
  holder: LeaseClaim | null;
  listeners: Set<() => void>;
}

const hostLeases = new Map<string, HostLease>();

function leaseFor(agentId: string): HostLease {
  let lease = hostLeases.get(agentId);
  if (!lease) {
    lease = { claims: [], holder: null, listeners: new Set() };
    hostLeases.set(agentId, lease);
  }
  return lease;
}

function electHost(lease: HostLease, recheck = false): void {
  const available = (claim: LeaseClaim) => recheck && claim.visible ? claim.visible() : claim.eligible;
  if (lease.holder?.active && available(lease.holder)) return;
  const next = lease.claims.find(available) ?? null;
  if (next === lease.holder) return;
  lease.holder = next;
  lease.listeners.forEach((listener) => listener());
}

/** The first eligible host slot owns the shell until it hides or unmounts. */
export function claimHostLease(
  agentId: string,
  slotKey: string,
  eligible = true,
  visible?: () => boolean,
): { held(): boolean; setEligible(eligible: boolean): void; release(): void; subscribe(listener: () => void): () => void } {
  const lease = leaseFor(agentId);
  const claim: LeaseClaim = { slotKey, active: true, eligible, visible };
  lease.claims.push(claim);
  if (eligible) electHost(lease);

  return {
    held: () => lease.holder === claim,
    setEligible(next) {
      if (!claim.active || claim.eligible === next) return;
      claim.eligible = next;
      electHost(lease);
    },
    release() {
      if (!claim.active) return;
      claim.active = false;
      const index = lease.claims.indexOf(claim);
      if (index >= 0) lease.claims.splice(index, 1);
      if (lease.holder === claim) electHost(lease);
    },
    subscribe(listener) {
      lease.listeners.add(listener);
      return () => lease.listeners.delete(listener);
    },
  };
}
