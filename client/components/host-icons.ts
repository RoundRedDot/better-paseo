import type { ComponentType } from "react";
import type { ProjectRef } from "@getpaseo/plugin/client";
import * as ui from "@getpaseo/plugin/client/ui";

// The build SDK predates ProjectIcon (0.21).
const icons = ui as typeof ui & {
  ProjectIcon?: ComponentType<{ project: ProjectRef; displayName?: string; size?: number }>;
};

export const HostProjectIcon = "ProjectIcon" in icons ? icons.ProjectIcon : undefined;
