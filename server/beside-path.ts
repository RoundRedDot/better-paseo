import { execFile } from "node:child_process";
import { opendir, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { PaseoApi } from "./paseo-types";

/** How many directories above the agent's working directory are searched. */
const LEVELS = 2;
/** Cap subdirectories read across sibling groups when searching `workspace/<group>/<repo>/<rel>`. */
const BESIDE_MAX_GROUP_ENTRIES = 2_000;

/** Page size cap enforced by the Paseo daemon for workspace listing. */
const WORKSPACE_PAGE_LIMIT = 200;

/** Reuse registered project roots briefly so repeated clicks avoid re-listing. */
const ROOTS_CACHE_TTL_MS = 10_000;

/** Bounds for recursive suffix lookup inside the active workspace. */
const WORKSPACE_SEARCH_MAX_DEPTH = 12;
const WORKSPACE_SEARCH_MAX_DIRS = 1_500;
const WORKSPACE_SEARCH_MAX_ENTRIES = 50_000;

export interface WorkspaceSearchLimits {
  maxDepth?: number;
  maxDirs?: number;
  maxEntries?: number;
  /** Set to false to skip the `git ls-files` lookup and only walk the directory tree. */
  git?: boolean;
}

/** How deep below the workspace root nested repositories are looked for. */
const GIT_REPO_SEARCH_DEPTH = 2;
const GIT_REPO_MAX = 200;
const GIT_LS_TIMEOUT_MS = 5_000;
const GIT_LS_MAX_BUFFER = 16 * 1024 * 1024;

function runGitLsFiles(dir: string, pathspec: string): Promise<string[] | null> {
  return new Promise((done) => {
    execFile(
      "git",
      // fsmonitor off: a stuck fsmonitor daemon (seen with core.fsmonitor=true set globally)
      // blocks ls-files until the timeout; the index alone answers this query.
      ["-C", dir, "-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "ls-files", "-z", "--recurse-submodules", "--", pathspec],
      { timeout: GIT_LS_TIMEOUT_MS, maxBuffer: GIT_LS_MAX_BUFFER, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
      (error, stdout) => done(error ? null : stdout.split("\0").filter(Boolean)),
    );
  });
}

/** Repositories nested below `root` (not hidden, not dependency trees), up to `GIT_REPO_SEARCH_DEPTH` levels. */
async function nestedRepos(root: string): Promise<string[]> {
  const repos: string[] = [];
  let level = [root];
  for (let depth = 1; depth <= GIT_REPO_SEARCH_DEPTH && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const dir of level) {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || WORKSPACE_SEARCH_SKIP_ANY_DEPTH[entry.name]) continue;
        const full = join(dir, entry.name);
        const isRepo = await stat(join(full, ".git")).then(() => true, () => false);
        if (isRepo) {
          repos.push(full);
          if (repos.length >= GIT_REPO_MAX) return repos;
        } else next.push(full);
      }
    }
    level = next;
  }
  return repos;
}

function escapeGlob(segment: string): string {
  return segment.replace(/[\\*?[\]]/g, "\\$&");
}

/**
 * Tracked files (in the repository holding `searchRoot` and in repositories
 * nested below it) whose path ends with the requested segments. Returns null
 * when no tracked file matches, so the caller can still walk for untracked ones.
 */
async function findTrackedInRepos(
  searchRoot: string,
  realSearchRoot: string,
  matchSegments: readonly string[],
  requestedDirSegments: ReadonlySet<string>,
): Promise<WorkspaceSearchResult | null> {
  const icase = process.platform === "darwin" || process.platform === "win32";
  // Only the file name goes to git: leading segments may name the repository's own folder,
  // which is outside its index; the full suffix is checked against the workspace path below.
  const pathspec = `:(glob${icase ? ",icase" : ""})**/${escapeGlob(matchSegments[matchSegments.length - 1]!)}`;
  const repos = [searchRoot, ...(await nestedRepos(searchRoot))];
  const listings = await Promise.all(repos.map(async (repo) => ({ repo, files: await runGitLsFiles(repo, pathspec) })));
  const suffix = `/${matchSegments.join("/")}`;
  const matches = new Set<string>();
  for (const { repo, files } of listings) {
    for (const file of files ?? []) {
      const full = join(repo, file);
      const rel = relative(searchRoot, full).replace(/\\/g, "/");
      if (!rel || rel.startsWith("../") || isAbsolute(rel)) continue;
      const parts = rel.split("/");
      // The same exclusions as the walk: dependency/VCS trees, unnamed hidden folders, top-level build output.
      const excluded = parts.slice(0, -1).some((part, index) => {
        const named = requestedDirSegments.has(normalizeSegmentForMatch(part));
        if (named) return false;
        return Boolean(WORKSPACE_SEARCH_SKIP_ANY_DEPTH[part]) || part.startsWith(".") || (index === 0 && Boolean(WORKSPACE_SEARCH_SKIP_TOP_LEVEL[part]));
      });
      if (excluded) continue;
      const candidateRel = normalizeSegmentForMatch(rel);
      if (candidateRel !== matchSegments.join("/") && !`/${candidateRel}`.endsWith(suffix)) continue;
      // A tracked path may be deleted in the working tree, or a symlink leaving the workspace.
      const real = await realpath(full).catch(() => null);
      if (!real || !isWithinNormalizedDir(realSearchRoot, real)) continue;
      if (!(await stat(real).then((info) => info.isFile(), () => false))) continue;
      matches.add(full);
    }
  }
  if (matches.size === 0) return null;
  if (matches.size > 1) return { kind: "ambiguous" };
  return { kind: "found", path: [...matches][0]! };
}
const WORKSPACE_SEARCH_SKIP_ANY_DEPTH: Record<string, true> = {
  ".git": true, ".hg": true, ".svn": true, ".worktrees": true, ".next": true, ".nuxt": true,
  ".turbo": true, ".cache": true, ".parcel-cache": true, ".venv": true, venv: true,
  __pycache__: true, node_modules: true, Pods: true, DerivedData: true,
};
const WORKSPACE_SEARCH_SKIP_TOP_LEVEL: Record<string, true> = {
  dist: true, build: true, out: true, target: true, vendor: true,
};

export type WorkspaceSearchResult =
  | { kind: "found"; path: string }
  | { kind: "ambiguous" }
  | { kind: "none" };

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

function normalizePathForCompare(value: string): string {
  const normalized = resolve(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function normalizeSegmentForMatch(value: string): string {
  const nfc = value.normalize("NFC");
  return process.platform === "darwin" || process.platform === "win32" ? nfc.toLowerCase() : nfc;
}

function isWithinNormalizedDir(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

/**
 * Looks inside `workspaceRoot` for a unique file whose relative path ends with
 * the missing path under `cwd` (or under `workspaceRoot`), e.g. `blocks.ts` ->
 * `client/components/markdown/blocks.ts`.
 *
 * Requires an explicit `workspaceRoot` (never falls back to `cwd` alone so
 * multi-repo parent folders are never walked). Uses a bounded breadth-first
 * walk via `opendir` with directory and entry caps, skips dependency/VCS trees
 * at any depth and build output directories at depth 0 unless explicitly named
 * in the requested segments, only enters hidden directories explicitly named in
 * the requested path, never follows symlinked directories, and confines
 * symlinked files via `realpath` to `workspaceRoot`.
 */
export async function findInWorkspace(
  target: string,
  cwd: string,
  home: string,
  workspaceRoot?: string,
  limits?: WorkspaceSearchLimits,
): Promise<WorkspaceSearchResult> {
  const maxDepth = limits?.maxDepth ?? WORKSPACE_SEARCH_MAX_DEPTH;
  const maxDirs = limits?.maxDirs ?? WORKSPACE_SEARCH_MAX_DIRS;
  const maxEntries = limits?.maxEntries ?? WORKSPACE_SEARCH_MAX_ENTRIES;
  if (!workspaceRoot || !isAbsolute(workspaceRoot)) return { kind: "none" };
  const searchRoot = resolve(workspaceRoot);
  const normalizedHome = home ? normalizePathForCompare(home) : "";
  const normalizedRoot = normalizePathForCompare(searchRoot);
  if (
    dirname(searchRoot) === searchRoot ||
    (normalizedHome && (normalizedRoot === normalizedHome || normalizedHome.startsWith(normalizedRoot + sep)))
  ) {
    return { kind: "none" };
  }
  const rel = relativeUnderCwd(target, cwd) ?? relativeUnderCwd(target, searchRoot);
  if (!rel) return { kind: "none" };
  const normalizedRel = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalizedRel) return { kind: "none" };
  const segments = normalizedRel.split("/").filter(Boolean);
  if (segments.length === 0) return { kind: "none" };
  const matchSegments = segments.map(normalizeSegmentForMatch);
  const targetName = matchSegments[matchSegments.length - 1]!;
  const suffix = `/${matchSegments.join("/")}`;
  const requestedDirSegments = new Set(matchSegments.slice(0, -1));

  let realSearchRoot: string | null = null;
  try {
    realSearchRoot = await realpath(searchRoot);
  } catch {
    return { kind: "none" };
  }

  // Tracked files first: a multi-repo parent folder is far beyond the walk's caps,
  // while each repository's index answers in milliseconds.
  if (limits?.git !== false) {
    const tracked = await findTrackedInRepos(searchRoot, realSearchRoot, matchSegments, requestedDirSegments);
    if (tracked) return tracked;
  }

  let match: string | null = null;
  let truncated = false;
  let visitedDirs = 0;
  let visitedEntries = 0;
  let level: string[] = [searchRoot];

  for (let depth = 0; depth <= maxDepth && level.length > 0; depth += 1) {
    const nextLevel: string[] = [];
    for (const dir of level) {
      if (visitedDirs >= maxDirs || visitedEntries >= maxEntries) {
        // Truncated before exhausting the workspace: cannot prove uniqueness, so refuse to guess.
        return { kind: "none" };
      }
      visitedDirs += 1;
      let handle;
      try {
        handle = await opendir(dir);
      } catch {
        continue;
      }
      let closed = false;
      try {
        for await (const entry of handle) {
          visitedEntries += 1;
          if (visitedEntries > maxEntries) {
            closed = true;
            return { kind: "none" };
          }
          const name = entry.name;
          const matchName = normalizeSegmentForMatch(name);
          const full = join(dir, name);
          if (entry.isDirectory()) {
            if (WORKSPACE_SEARCH_SKIP_ANY_DEPTH[name] && !requestedDirSegments.has(matchName)) continue;
            if (depth === 0 && WORKSPACE_SEARCH_SKIP_TOP_LEVEL[name] && !requestedDirSegments.has(matchName)) continue;
            if (name.startsWith(".") && !requestedDirSegments.has(matchName)) continue;
            if (depth >= maxDepth) {
              truncated = true;
              continue;
            }
            nextLevel.push(full);
            continue;
          }
          if (matchName !== targetName) continue;
          if (!entry.isFile()) {
            if (!entry.isSymbolicLink()) continue;
            const confined = await realpath(full)
              .then((real) => isWithinNormalizedDir(realSearchRoot!, real) ? stat(real).then((info) => info.isFile(), () => false) : false)
              .catch(() => false);
            if (!confined) continue;
          }
          const candidateRel = normalizeSegmentForMatch(relative(searchRoot, full).replace(/\\/g, "/"));
          if (candidateRel === matchSegments.join("/") || `/${candidateRel}`.endsWith(suffix)) {
            if (match !== null) {
              closed = true;
              return { kind: "ambiguous" };
            }
            match = full;
          }
        }
        closed = true;
      } catch {
        // Directory read error: continue scanning sibling directories.
      } finally {
        if (!closed) await handle.close().catch(() => {});
      }
    }
    level = nextLevel;
  }
  if (truncated) return { kind: "none" };
  return match !== null ? { kind: "found", path: match } : { kind: "none" };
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
    const childDirs: string[] = [];
    try {
      for (const entry of await readdir(above, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith(".")) {
          const child = join(above, entry.name);
          candidates.push(join(child, rel));
          childDirs.push(child);
        }
      }
    } catch {
      continue;
    }
    const found = (await Promise.all(candidates.map((path) =>
      path === target ? null : stat(path).then(() => path, () => null)))).filter((path): path is string => path !== null);
    if (found.length === 1) return found[0]!;
    if (found.length > 1) return null;
    // On the second level above `cwd` (e.g. `~/workspace` above `~/workspace/org-a/repo-a`),
    // check one more grouping level (`~/workspace/org-b/repo-b/<rel>`), refusing if ambiguous or capped.
    if (step === 1 && rel.includes(sep) && childDirs.length > 0) {
      const groupCandidates: string[] = [];
      let truncated = false;
      const childListings = await Promise.all(childDirs.map(async (dir) => {
        if (WORKSPACE_SEARCH_SKIP_ANY_DEPTH[basename(dir)]) return null;
        try {
          return { dir, entries: await readdir(dir, { withFileTypes: true }) };
        } catch {
          return null;
        }
      }));
      for (const listing of childListings) {
        if (!listing) continue;
        for (const sub of listing.entries) {
          if (!sub.isDirectory() || sub.name.startsWith(".") || WORKSPACE_SEARCH_SKIP_ANY_DEPTH[sub.name]) continue;
          if (groupCandidates.length >= BESIDE_MAX_GROUP_ENTRIES) {
            truncated = true;
            break;
          }
          groupCandidates.push(join(listing.dir, sub.name, rel));
        }
        if (truncated) break;
      }
      if (!truncated && groupCandidates.length > 0) {
        const groupFound = (await Promise.all(groupCandidates.map((path) =>
          path === target ? null : stat(path).then(() => path, () => null)))).filter((path): path is string => path !== null);
        if (groupFound.length === 1) return groupFound[0]!;
        if (groupFound.length > 1) return null;
      }
    }
  }
  return findInProjectRoots(target, cwd, home, getProjectRoots);
}
