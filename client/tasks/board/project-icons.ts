import { useEffect } from "react";
import type { FilterOptions } from "./filter-options";

type ProjectGroup = Pick<FilterOptions["workspaceGroups"][number], "projectId" | "projectIcon" | "hostId">;

/** A project to fetch: its daemon's raw id, and the daemon that owns it (absent on a single-host board). */
export interface ProjectIconRequest {
  projectId: string;
  hostId?: string;
}

/** The projects among `groups` whose icon has not loaded, each daemon-and-id once; the group of gone workspaces has none. */
export function iconlessProjects(groups: readonly ProjectGroup[]): ProjectIconRequest[] {
  const seen = new Set<string>();
  const requests: ProjectIconRequest[] = [];
  for (const group of groups) {
    if (!group.projectId || group.projectIcon !== null) continue;
    const key = `${group.hostId ?? ""}\u0000${group.projectId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    requests.push(group.hostId ? { projectId: group.projectId, hostId: group.hostId } : { projectId: group.projectId });
  }
  return requests;
}

/**
 * Asks the data layer for each project's icon while a list shows it. Only
 * cards on screen fetch their own, so a project with no card would keep its
 * initial in a filter menu though it has an image. The data layer caches by
 * icon revision and dedupes requests in flight.
 *
 * The request names the daemon that owns the project: the same project id on
 * two hosts is two projects, and each icon is read from its owner.
 */
export function useRequestProjectIcons(requests: readonly ProjectIconRequest[], request: (projectId: string, hostId?: string) => void): void {
  const key = requests.map((entry) => `${entry.hostId ?? ""}\u0000${entry.projectId}`).join("\n");
  useEffect(() => {
    if (key) for (const entry of requests) request(entry.projectId, entry.hostId);
  }, [key, request]);
}
