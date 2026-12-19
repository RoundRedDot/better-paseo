import type { ComponentType } from "react";
import type { ProjectRef } from "@getpaseo/plugin/client";
import * as ui from "@getpaseo/plugin/client/ui";

// The build SDK predates ProviderIcon (0.19) and ProjectIcon (0.21).
const icons = ui as typeof ui & {
  ProviderIcon?: ComponentType<{ provider: string; hostId?: string; size: number; color: string }>;
  ProjectIcon?: ComponentType<{ project: ProjectRef; displayName?: string; size?: number }>;
};

export const HostProviderIcon = "ProviderIcon" in icons ? icons.ProviderIcon : undefined;
export const HostProjectIcon = "ProjectIcon" in icons ? icons.ProjectIcon : undefined;
