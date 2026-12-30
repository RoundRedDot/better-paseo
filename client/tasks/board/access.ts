import type { TaskHost } from "../model";
import type { TasksSettings } from "../../../shared/tasks-settings";

// Only pre-account hosts can safely reuse a snapshot by host ID alone.
type BoardAccess = "owner" | "write" | "read";
let access: BoardAccess | "pending" = "owner";
let scoped = false;
let sharedSettings: TasksSettings | null = null;
type AccessListener = (phase: "invalidated" | "resolved") => void;
const accessListeners = new Set<AccessListener>();

export function subscribeBoardAccess(listener: AccessListener) {
  accessListeners.add(listener);
  return () => accessListeners.delete(listener);
}

export function invalidateBoardAccess() {
  for (const listener of accessListeners) listener("invalidated");
}

export function setBoardAccess(next: BoardAccess | "pending", settings: TasksSettings | null = null, accountScoped = false): void {
  scoped = accountScoped;
  access = next;
  sharedSettings = next === "owner" ? null : settings;
  // daemon.manage may change without changing the board role.
  for (const listener of accessListeners) listener("resolved");
}

export const boardRole = () => access;
export const canCarryAcrossConnections = () => !scoped && access === "owner";
export const ownsBoard = () => access === "owner";
export const canWriteBoard = (host?: TaskHost) => host && !host.local
  ? host.online && host.writable !== false
  : access === "owner" || access === "write";
export const collaboratorSettings = () => sharedSettings;
