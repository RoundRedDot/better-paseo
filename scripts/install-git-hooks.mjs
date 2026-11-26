#!/usr/bin/env node
/**
 * `npm run hooks:install`: runs scripts/check-privacy.mjs before each commit,
 * on each commit message and before each push, in this clone and all of its
 * worktrees. Safe to run again: it replaces its own block and keeps whatever
 * else a hook does (Git LFS, for one). A checkout without the script skips the
 * check with a warning instead of blocking.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const START = "# >>> better-paseo privacy guard";
const END = "# <<< better-paseo privacy guard";

const locate = [
  'bp_root=$(git rev-parse --show-toplevel)',
  'bp_check="$bp_root/scripts/check-privacy.mjs"',
  'if [ ! -f "$bp_check" ] || ! command -v node >/dev/null 2>&1; then',
  '  echo "better-paseo privacy guard: skipped (no scripts/check-privacy.mjs in this checkout, or no node)" >&2',
  '  bp_check=',
  'fi',
];

const BLOCKS = {
  "pre-commit": [...locate, 'if [ -n "$bp_check" ]; then node "$bp_check" --staged || exit 1; fi'],
  "commit-msg": [...locate, 'if [ -n "$bp_check" ]; then node "$bp_check" --message "$1" || exit 1; fi'],
  // The refs arrive on stdin, which the rest of the hook still needs.
  "pre-push": [
    ...locate,
    'bp_stdin=$(mktemp "${TMPDIR:-/tmp}/bp-pre-push.XXXXXX") || exit 1',
    'cat > "$bp_stdin"',
    'if [ -n "$bp_check" ] && ! node "$bp_check" --push "$@" < "$bp_stdin"; then rm -f "$bp_stdin"; exit 1; fi',
    'exec < "$bp_stdin"',
    'rm -f "$bp_stdin"',
  ],
};

function git(args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function hooksDir() {
  const configured = spawnSync("git", ["config", "--get", "core.hooksPath"], { encoding: "utf8" }).stdout.trim();
  if (configured) return path.resolve(git(["rev-parse", "--show-toplevel"]), configured);
  return path.join(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]), "hooks");
}

/** The hook with this script's block placed right after the shebang. */
function withBlock(existing, lines) {
  const block = [START, ...lines, END].join("\n");
  if (existing === null) return `#!/bin/sh\n${block}\n`;
  const start = existing.indexOf(START);
  const end = existing.indexOf(END);
  if (start !== -1 && end > start) return existing.slice(0, start) + block + existing.slice(end + END.length);
  const newline = existing.indexOf("\n");
  if (existing.startsWith("#!") && newline !== -1) return `${existing.slice(0, newline + 1)}${block}\n${existing.slice(newline + 1)}`;
  return `#!/bin/sh\n${block}\n${existing}`;
}

const dir = hooksDir();
mkdirSync(dir, { recursive: true });
for (const [name, lines] of Object.entries(BLOCKS)) {
  const file = path.join(dir, name);
  const existing = existsSync(file) ? readFileSync(file, "utf8") : null;
  writeFileSync(file, withBlock(existing, lines));
  chmodSync(file, 0o755);
  console.log(`${existing === null ? "created" : "updated"} ${file}`);
}
const terms = path.join(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]), "info", "private-terms");
if (!existsSync(terms)) console.log(`No ${terms} yet: add this machine's private names there, one per line.`);
