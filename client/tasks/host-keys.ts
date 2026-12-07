/**
 * Host scope and cross-host entity key helpers for the Tasks board.
 *
 * Single-host boards keep raw daemon ids everywhere. When the board aggregates
 * multiple hosts ("all" scope), ids are host-qualified with `::` so agents,
 * workspaces and projects from different daemons never collide, while `rawId`
 * and `splitHostKey` recover the daemon-local id for SDK calls, navigation and
 * copying.
 */

export type HostScope = "current" | "all";

export const HOST_SCOPES: readonly HostScope[] = ["current", "all"];

export const DEFAULT_HOST_SCOPE: HostScope = "current";

/** Session / carry key shared by the board when aggregating every online host. */
export const ALL_HOSTS_SCOPE_KEY = "__all_hosts__";

const SEPARATOR = "::";

/** Encodes a host-qualified id; `encodeURIComponent` guarantees `hostId` never holds `::`. */
export function qualifyHostKey(hostId: string, rawId: string): string {
  return `${encodeURIComponent(hostId)}${SEPARATOR}${rawId}`;
}

/** Decodes a host-qualified id produced by `qualifyHostKey`, or null for a plain id. */
export function splitHostKey(value: string): { hostId: string; rawId: string } | null {
  const at = value.indexOf(SEPARATOR);
  if (at <= 0) return null;
  try {
    return { hostId: decodeURIComponent(value.slice(0, at)), rawId: value.slice(at + SEPARATOR.length) };
  } catch {
    return null;
  }
}

/** The daemon-local agent id of a card, stripped of any multi-host prefix. */
export function cardAgentId(card: { id: string; rawId?: string }): string {
  return card.rawId ?? splitHostKey(card.id)?.rawId ?? card.id;
}

/** The host id a card belongs to, falling back to the board's active host. */
export function cardHostId(card: { hostId?: string } | null | undefined, fallbackHostId: string): string {
  return card?.hostId ?? fallbackHostId;
}

/** True when a card belongs to the plugin installation's own host daemon. */
export function isOwnHostCard(card: { hostId?: string } | null | undefined, ownHostId: string): boolean {
  return !card?.hostId || card.hostId === ownHostId;
}

/** Recovers the daemon-local id from an optionally host-qualified id. */
export function unqualifyHostKey(value: string): string {
  return splitHostKey(value)?.rawId ?? value;
}
