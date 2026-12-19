import { HostProjectIcon } from "../../components/host-icons";
import React, { createContext, useContext, useMemo, useState } from "react";
import { Image, Text, View } from "react-native";
import { useProjects } from "@getpaseo/plugin/client";
import type { TaskCard, TaskLocation } from "../model";

/**
 * Paseo's project icon (v0.12.0 `components/project-icon-view.tsx`,
 * `styles/identity-colors.ts`, `utils/project-display-name.ts`): the
 * project's uploaded image, never rounded, or a rounded square in the
 * project's identity colour carrying a white initial.
 */

/** Paseo's identity fills, in its order: the hash indexes into this list. */
export const IDENTITY_COLORS = [
  "#7a6aa8", // violet
  "#3d7ea6", // sky
  "#388068", // emerald
  "#a4673a", // orange
  "#b05c80", // pink
  "#6a70b8", // indigo
  "#368080", // teal
  "#b06260", // red
  "#8f7838", // amber
  "#5179b0", // blue
] as const;

/** The identity colour of a key, hashed as Paseo does. */
export function identityColor(key: string): string {
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return IDENTITY_COLORS[hash % IDENTITY_COLORS.length]!;
}

/** The generated icon's corner: a quarter of the box, rounded. */
export function projectIconRadius(size: number): number {
  return Math.round(size * 0.25);
}

/** The initial: the first letter of the display name's last "/" segment. */
export function projectInitial(displayName: string): string {
  const trimmed = displayName.trim();
  const segments = trimmed.split("/").filter(Boolean);
  return (segments[segments.length - 1] || trimmed).charAt(0).toUpperCase();
}

/**
 * The project's view key, which picks its colour: the data layer's
 * `projectKey` when it has one, else Paseo's `[hostId, projectId]`, else the
 * project id alone.
 */
export function projectViewKey(location: ProjectIconLocation, hostId?: string | null): string {
  if (location.projectKey) return location.projectKey;
  if (hostId && location.projectId) return JSON.stringify([hostId, location.projectId]);
  return location.projectId ?? location.projectName ?? "";
}

/** What the icon reads: a card's location, or a filter row's project. */
export type ProjectIconLocation = Pick<TaskLocation, "projectId" | "projectKey" | "projectName" | "projectIcon"> & { projectPathForeign?: boolean };

const BoardHost = createContext<string | undefined>(undefined);
const IconProjects = createContext<ReadonlySet<string>>(new Set());

/** Share one host projection across the board. A project needs a root for Paseo to fetch its icon. */
export function BoardProjectIcons({ hostId, children }: { hostId: string; children: React.ReactNode }) {
  if (!HostProjectIcon) return children;
  return <BoardHost.Provider value={hostId}><KnownProjects>{children}</KnownProjects></BoardHost.Provider>;
}

function KnownProjects({ children }: { children: React.ReactNode }) {
  const refs = useProjects({ where: (project) => !!project.rootPath.trim() });
  const projects = useMemo(() => new Set(refs.map((ref) => JSON.stringify([ref.hostId, ref.id]))), [refs]);
  return <IconProjects.Provider value={projects}>{children}</IconProjects.Provider>;
}

/** Subtask corner marks still need the plugin's sampled image colour. */
export function useCardIconRequest(card: TaskCard, showProject: boolean): string | null {
  const boardHost = useContext(BoardHost);
  const hostId = card.host?.id ?? boardHost;
  const projects = useContext(IconProjects);
  const { projectId, projectName, projectIcon } = card.location;
  if (projectIcon !== null || !projectId) return null;
  if (!showProject || !projectName || card.parent || card.subagent || card.archived || card.host?.online === false) return projectId;
  return hostId && projects.has(JSON.stringify([hostId, projectId])) ? null : projectId;
}

export function ProjectIcon(props: { location: ProjectIconLocation; size: number; hostId?: string | null }) {
  const { location, size } = props;
  const boardHost = useContext(BoardHost);
  const hostId = props.hostId ?? boardHost;
  // Foreign filter groups carry the board host, not the project's owner.
  if (HostProjectIcon && hostId && location.projectId && !location.projectPathForeign && !location.projectIcon) {
    const id = location.projectId;
    return <HostProjectIcon project={{ kind: "project", key: JSON.stringify([hostId, id]), hostId, id }} displayName={location.projectName ?? undefined} size={size} />;
  }
  return <ProjectIconContent key={props.location.projectIcon} {...props} />;
}

function ProjectIconContent(props: { location: ProjectIconLocation; size: number; hostId?: string | null }) {
  const [failed, setFailed] = useState(false);
  const { location, size } = props;
  if (location.projectIcon && !failed) {
    return <Image source={{ uri: location.projectIcon }} onError={() => setFailed(true)} style={{ width: size, height: size }} testID="project-icon-image" />;
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: projectIconRadius(size),
        backgroundColor: identityColor(projectViewKey(location, props.hostId)),
        alignItems: "center",
        justifyContent: "center",
      }}
      testID="project-icon-generated"
    >
      <Text style={{ fontSize: Math.round(size * 0.66), lineHeight: size, fontWeight: "600", color: "#ffffff" }}>
        {projectInitial(location.projectName ?? "")}
      </Text>
    </View>
  );
}
