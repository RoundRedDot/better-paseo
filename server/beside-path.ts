import { readdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/** How many directories above the agent's working directory are searched. */
const LEVELS = 2;

/**
 * Where a missing path under the agent's working directory most likely is: an
 * agent that works in a neighbouring checkout (`../other-repo`) names its
 * files relative to that checkout, and the client resolves them against the
 * agent's own directory. Looks for the same relative path in the directories
 * above `cwd` and in their visible subdirectories, nearest level first.
 *
 * Returns the one match of the nearest level that has any; nothing when that
 * level has several (the press would be a guess), when the path is not under
 * `cwd`, or when the search would reach `home`, a directory above it, or the
 * filesystem root.
 */
export async function findBesideCwd(target: string, cwd: string, home: string): Promise<string | null> {
  if (!cwd || !isAbsolute(cwd)) return null;
  const rel = relative(cwd, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  let level = cwd;
  for (let step = 0; step < LEVELS; step += 1) {
    const above = dirname(level);
    // Not home or above it: its subdirectories are everything the user has, or other users.
    if (above === level || dirname(above) === above || above === home || home.startsWith(above + sep)) return null;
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
  return null;
}
