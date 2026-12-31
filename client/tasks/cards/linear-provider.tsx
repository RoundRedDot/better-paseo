import React, { createContext, useMemo, type ReactNode } from "react";
import type { TasksSettings } from "../../../shared/tasks-settings";
import { linearConfig } from "../linear";

export const LinearContext = createContext<ReturnType<typeof linearConfig>>(undefined);

/** Reuse the board's host settings read and reach memoized cards when it changes. */
export function LinearProvider({ hostId, settings, children }: {
  hostId: string; settings: TasksSettings["linear"]; children: ReactNode;
}) {
  const config = useMemo(() => linearConfig(hostId, settings), [hostId, settings]);
  return <LinearContext.Provider value={config}>{children}</LinearContext.Provider>;
}
