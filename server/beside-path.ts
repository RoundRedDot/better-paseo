import { readdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { PaseoApi } from "./paseo-types";

/** How many directories above the agent's working directory are searched. */
const LEVELS = 2;

/** Page size cap enforced by the Paseo daemon for workspace listing. */
const WORKSPACE_PAGE_LIMIT = 200;

/** Reuse registered project roots briefly so repeated clicks avoid re-listing. */
const ROOTS_CACHE_TTL_MS = 10_000;

export type ProjectRootsProvider = () => Promise<readonly string[]>;

/** Extracts a relative path strictly inside `cwd`, or null when outside/equal. */
function relativeUnderCwd(target: string, cwd: string): string | null {
  if (!cwd || !isAbsolute(cwd)) return null;
  const rel = relative(cwd, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel;
}

/** Returns the unique existing match among `candidates` (excluding `target`), or null. */
async function uniqueExisting(candidates: readonly string[], target: string): Promise<string | null> {
  const unique = Array.from(new Set(candidates)).filter((path) => path !== target);
  if (unique.length === 0) return null;
  const found = (await Promise.all(unique.map((path) =>
    stat(path).then(() => path, () => null)))).filter((path): path is string => path !== null);
  return found.length === 1 ? found[0]! : null;
}

/**
 * Reads all registered Paseo project root paths (preferred: `projects.list`,
 * with paginated `workspaces.list` as fallback for older hosts).
 */
export async function listRegisteredProjectRoots(paseo: PaseoApi | null | undefined): Promise<string[]> {
  if (!paseo) return [];
  const roots = new Set<string>();
  if (typeof paseo.projects?.list === "function") {
    try {
      const result = await paseo.projects.list();
      for (const project of result.projects ?? []) {
        if (project.projectRootPath && isAbsolute(project.projectRootPath)) {
          roots.add(project.projectRootPath);
        }
      }
      if (Array.isArray(result.projects)) return Array.from(roots);
    } catch {
      // Fall back to workspace listing when `projects.list` is unsupported or fails.
    }
  }
  if (typeof paseo.workspaces?.list !== "function") return [];
  try {
    let cursor: string | undefined;
    while (true) {
      const page = await paseo.workspaces.list({
        filter: { includeBackground: true },
        page: { limit: WORKSPACE_PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
      });
      for (const entry of page.entries ?? []) {
        if (entry.projectRootPath && isAbsolute(entry.projectRootPath)) {
          roots.add(entry.projectRootPath);
        }
      }
      cursor = page.pageInfo?.nextCursor ?? undefined;
      if (!cursor) break;
    }
  } catch {
    return Array.from(roots);
  }
  return Array.from(roots);
}

/** Caches `listRegisteredProjectRoots` per daemon connection for a short TTL. */
export function createProjectRootsCache(ttlMs = ROOTS_CACHE_TTL_MS): (paseo: PaseoApi | null | undefined) => Promise<readonly string[]> {
  const cache = new WeakMap<object, { expiresAt: number; roots: readonly string[]; pending?: Promise<readonly string[]> }>();
  return async (paseo) => {
    if (!paseo || typeof paseo !== "object") return [];
    const now = Date.now();
    const entry = cache.get(paseo);
    if (entry && entry.expiresAt > now) return entry.roots;
    if (entry?.pending) return entry.pending;
    const pending = listRegisteredProjectRoots(paseo).then(
      (roots) => {
        cache.set(paseo, { expiresAt: Date.now() + ttlMs, roots });
        return roots;
      },
      () => {
        cache.delete(paseo);
        return [] as readonly string[];
      },
    );
    cache.set(paseo, { expiresAt: 0, roots: entry?.roots ?? [], pending });
    return pending;
  };
}

/**
 * Looks for a missing relative path under `cwd` in Paseo's registered project
 * roots. Returns the sole match; returns null when multiple projects match or
 * when no root is strictly below `home`.
 */
export async function findInProjectRoots(
  target: string,
  cwd: string,
  home: string,
  getRoots?: ProjectRootsProvider,
): Promise<string | null> {
  if (!getRoots) return null;
  const rel = relativeUnderCwd(target, cwd);
  if (!rel) return null;
  const roots = await getRoots();
  if (roots.length === 0) return null;
  const candidates: string[] = [];
  for (const root of roots) {
    if (!root || !isAbsolute(root)) continue;
    // Exclude filesystem root, home, and ancestors of home to keep the search bounded.
    if (dirname(root) === root || root === home || home.startsWith(root + sep)) continue;
    candidates.push(join(root, rel));
  }
  return uniqueExisting(candidates, target);
}

/**
 * Where a missing path under the agent's working directory most likely is: an
 * agent that works in a neighbouring checkout (`../other-repo`) names its
 * files relative to that checkout, and the client resolves them against the
 * agent's own directory. Looks for the same relative path in the directories
 * above `cwd` and in their visible subdirectories, nearest level first, then
 * falls back to Paseo's registered project roots when provided.
 *
 * Returns the one match of the nearest level that has any; nothing when that
 * level has several (the press would be a guess), when the path is not under
 * `cwd`, or when the search would reach `home`, a directory above it, or the
 * filesystem root.
 */
export async function findBesideCwd(
  target: string,
  cwd: string,
  home: string,
  getProjectRoots?: ProjectRootsProvider,
): Promise<string | null> {
  const rel = relativeUnderCwd(target, cwd);
  if (!rel) return null;
  let level = cwd;
  for (let step = 0; step < LEVELS; step += 1) {
    const above = dirname(level);
    // Not home or above it: its subdirectories are everything the user has, or other users.
    if (above === level || dirname(above) === above || above === home || home.startsWith(above + sep)) break;
    level = above;
    // A hidden folder (`.worktrees`) holds copies of the same checkout, not neighbours.
    if (basename(above).startsWith(".")) continue;
    const candidates = [join(above, rel)];
    try {
      for (const entry of await readdir(above, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith(".")) candidates.push(join(above, entry.name, rel));
      }
    } catch {
      continue;
    }
    const found = (await Promise.all(candidates.map((path) =>
      path === target ? null : stat(path).then(() => path, () => null)))).filter((path): path is string => path !== null);
    if (found.length === 1) return found[0]!;
    if (found.length > 1) return null;
  }
  return findInProjectRoots(target, cwd, home, getProjectRoots);
}
