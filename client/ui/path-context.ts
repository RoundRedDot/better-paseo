import { createContext } from "react";
import type { PathDisplayMode, PathRoot } from "../paths/format-path";

/** Where paths are made relative to, for one renderer (plan §3.9 item 3). */
export interface PathContextValue {
  roots: readonly PathRoot[];
  agentId?: string;
  workspace?: { id: string; directory: string };
  imageReplyAt?: number;
  imageBatch?: readonly string[];
  cwd?: string;
  home?: string;
  mode: PathDisplayMode;
  /** `file.reveal` with an absolute path; absent where the renderer has none. */
  reveal?(absolutePath: string, onMissing?: () => void): void;
  /**
   * The paths are another machine's (another host's task on the all-hosts
   * board): this plugin's server would read, open or reveal the same path on
   * its own machine, so nothing does. Links copy the path; images show it.
   */
  foreign?: boolean;
}

const NO_ROOTS: PathContextValue = { roots: [], mode: "relative" };

export const PathContext = createContext<PathContextValue>(NO_ROOTS);
