import type { TaskHost } from "../model";
import type { TasksSettings } from "../../../shared/tasks-settings";

// Only pre-account hosts can safely reuse a snapshot by host ID alone.
type BoardAccess = "owner" | "write" | "read";
let access: BoardAccess | "pending" = "owner";
let scoped = false;
let sharedSettings: TasksSettings | null = null;
const roleListeners = new Set<() => void>();

export function subscribeBoardRole(listener: () => void) {
  roleListeners.add(listener);
  return () => roleListeners.delete(listener);
}

export function setBoardAccess(next: BoardAccess | "pending", settings: TasksSettings | null = null, accountScoped = false): void {
  const changed = access !== next;
  scoped = accountScoped;
  access = next;
  sharedSettings = next === "owner" ? null : settings;
  if (changed) for (const listener of roleListeners) listener();
}

export const boardRole = () => access;
export const canCarryAcrossConnections = () => !scoped && access === "owner";
export const ownsBoard = () => access === "owner";
export const canWriteBoard = (host?: TaskHost) => host && !host.local
  ? host.online && host.writable !== false
  : access === "owner" || access === "write";
export const collaboratorSettings = () => sharedSettings;
