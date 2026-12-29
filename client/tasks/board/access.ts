import type { TaskHost } from "../model";
import type { TasksSettings } from "../../../shared/tasks-settings";

// A bundle belongs to one host connection. Only an owner can use its global
// reconnect snapshot or the RPCs that read files and control the daemon.
type BoardAccess = "owner" | "write" | "read";
let access: BoardAccess | "pending" = "owner";
let sharedSettings: TasksSettings | null = null;

export function setBoardAccess(next: BoardAccess | "pending", settings: TasksSettings | null = null): void {
  access = next;
  sharedSettings = next === "owner" ? null : settings;
}

export const ownsBoard = () => access === "owner";
export const canWriteBoard = (host?: TaskHost) => host && !host.local
  ? host.writable !== false
  : access === "owner" || access === "write";
export const collaboratorSettings = () => sharedSettings;
