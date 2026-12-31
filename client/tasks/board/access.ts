import type { TaskHost } from "../model";
import type { TasksSettings } from "../../../shared/tasks-settings";

// Only pre-account hosts can safely reuse a snapshot by host ID alone.
type BoardAccess = "owner" | "write" | "read";
let access: BoardAccess | "pending" = "owner";
let scoped = false;
let archiveOwner: { token: string } | undefined;
export const boardArchiveOwner = () => archiveOwner;
let sharedSettings: TasksSettings | null = null;
type AccessListener = (phase: "invalidated" | "resolved") => void;
const accessListeners = new Set<AccessListener>();

export function subscribeBoardAccess(listener: AccessListener) {
  accessListeners.add(listener);
  return () => accessListeners.delete(listener);
}

export function invalidateBoardAccess() {
  archiveOwner = undefined;
  for (const listener of accessListeners) listener("invalidated");
}

export function setBoardAccess(next: BoardAccess | "pending", settings: TasksSettings | null = null, accountScoped = false, token?: string): void {
  // Object identity also invalidates work when the same owner is granted again.
  archiveOwner = next === "owner" && accountScoped === true && token ? { token } : undefined;
  const changed = access !== next;
  scoped = accountScoped;
  access = next;
  sharedSettings = next === "owner" ? null : settings;
  if (changed) for (const listener of accessListeners) listener("resolved");
}

export const boardRole = () => access;
export const canCarryAcrossConnections = () => !scoped && access === "owner";
export const ownsBoard = () => access === "owner";
export const canWriteBoard = (host?: TaskHost) => host && !host.local
  ? host.online && host.writable !== false
  : access === "owner" || access === "write";
export const collaboratorSettings = () => sharedSettings;
