#!/usr/bin/env node
/**
 * Keeps credentials and private details out of this public repository.
 *
 *   node scripts/check-privacy.mjs --tree               every tracked text file
 *   node scripts/check-privacy.mjs --staged             lines staged for commit (pre-commit hook)
 *   node scripts/check-privacy.mjs --message <file>     a commit message (commit-msg hook)
 *   node scripts/check-privacy.mjs --range <base> <head>  each commit after base: its diff and message (CI)
 *   node scripts/check-privacy.mjs --push               the commits a push sends, refs on stdin (pre-push hook)
 *
 * Add `--require-gitleaks` to fail when gitleaks is not installed; without it
 * the gitleaks pass is skipped with a warning. `--tree` does not run gitleaks.
 *
 * The rules here are generic. Names only this machine knows (people, hosts,
 * local directories, work email domains) go in `.git/info/private-terms`, one
 * per line, `#` for comments; Git never pushes that file. Set
 * BETTER_PASEO_PRIVATE_TERMS to read another file instead.
 *
 * A line that contains `privacy:allow` is skipped. Use it only for values that
 * are public on purpose, and say why on the same line.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ALLOW_MARKER = "privacy:allow";

/** Placeholder account names that fixtures and docs may use in home paths. */
export const PLACEHOLDER_USERS = new Set([
  "a", "alice", "alice-other", "bob", "demo", "dev", "devs-shared", "example", "jane", "john",
  "me", "name", "other", "runner", "scheduler", "shared", "someone", "test", "user", "username", "you",
]);

/** Generated, vendored or legal files that quote third-party addresses. */
const SKIPPED_PATHS = [/^package-lock\.json$/, /(^|\/)package-lock\.json$/, /^licenses\//, /^LICENSE$/, /^THIRD-PARTY-NOTICES/];

/** Media belongs in the private media repository; only runtime assets may be committed. */
const MEDIA_FILE = /\.(png|jpe?g|gif|webp|heic|bmp|tiff?|mp4|mov|webm|m4v|mkv|gif|pdf|ips|trace|zip|tgz|gz)$/i;
const ALLOWED_MEDIA = /^assets\//;

const SECRET_RULES = [
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["openai-key", /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/],
  ["aws-access-key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}/],
  ["slack-token", /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["private-key", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY( BLOCK)?-----/],
  ["gitlab-token", /\bglpat-[A-Za-z0-9_-]{20,}/],
  ["npm-token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["huggingface-token", /\bhf_[A-Za-z0-9]{34,}\b/],
  ["linear-key", /\blin_(?:api|oauth)_[A-Za-z0-9]{32,}/],
  ["sentry-token", /\bsntr[ysu]_[A-Za-z0-9_=+/-]{30,}/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["url-credentials", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`]+:[^\s/@"'`]{8,}@/i],
];

/** `password = "..."` and the like with a literal value that does not look made up. */
const ASSIGNED_SECRET = /(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*["'`]([^"'`\s${}]{16,})["'`]/i;
const MADE_UP = /example|test|fake|dummy|synthetic|fixture|sentinel|placeholder|redacted|sample|mock|xxxx|your|changeme|not-a|\*\*\*/i;

const HOME_PATH = /(?:\/Users|\/home|[A-Za-z]:\\\\?Users)[\\/]+([A-Za-z0-9][A-Za-z0-9._-]*)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g;
const PUBLIC_EMAIL_DOMAIN = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost|users\.noreply\.github\.com|noreply\.github\.com|github\.com)$/i;
const PRIVATE_IPV4 = /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}\b/;
const TAILNET_HOST = /\b[a-z0-9-]+\.[a-z0-9-]+\.ts\.net\b/i;
/** Attribution trailers name contributors on purpose; the identity rules govern them. */
const TRAILER = /^\s*(Co-authored-by|Signed-off-by|Reviewed-by|Reported-by|Helped-by):/i;

/** Reads the machine-local term list. Blank lines and `#` comments are ignored. */
export function loadPrivateTerms(file = privateTermsPath()) {
  if (!file || !existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.toLowerCase());
}

export function privateTermsPath() {
  if (process.env.BETTER_PASEO_PRIVATE_TERMS) return process.env.BETTER_PASEO_PRIVATE_TERMS;
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFailure: true });
  return common ? path.join(common.trim(), "info", "private-terms") : null;
}

export function skippedPath(file) {
  return SKIPPED_PATHS.some((pattern) => pattern.test(file));
}

/**
 * Checks one line. Returns the names of the rules it breaks; the matched
 * values are never returned, so a report cannot repeat a secret.
 */
export function lineProblems(line, { terms = [], message = false } = {}) {
  if (line.includes(ALLOW_MARKER)) return [];
  const problems = [];
  for (const [rule, pattern] of SECRET_RULES) if (pattern.test(line)) problems.push(rule);
  const assigned = ASSIGNED_SECRET.exec(line);
  if (assigned && !MADE_UP.test(assigned[1])) problems.push("assigned-secret");
  for (const match of line.matchAll(HOME_PATH)) {
    if (!PLACEHOLDER_USERS.has(match[1].toLowerCase())) { problems.push("home-path"); break; }
  }
  if (!(message && TRAILER.test(line))) {
    for (const match of line.matchAll(EMAIL)) {
      const local = match[0].slice(0, match[0].lastIndexOf("@")).toLowerCase();
      if (local === "noreply" || local === "no-reply" || PUBLIC_EMAIL_DOMAIN.test(match[1])) continue;
      problems.push("email");
      break;
    }
  }
  if (PRIVATE_IPV4.test(line)) problems.push("private-ip");
  if (TAILNET_HOST.test(line)) problems.push("tailnet-host");
  const lower = line.toLowerCase();
  if (terms.some((term) => lower.includes(term))) problems.push("private-term");
  return problems;
}

/** Checks a block of text. `where` names it in the report; `firstLine` numbers its first line. */
export function textFindings(text, where, { terms = [], message = false, firstLine = 1 } = {}) {
  const findings = [];
  text.split("\n").forEach((line, index) => {
    for (const rule of lineProblems(line, { terms, message })) findings.push({ where, line: firstLine + index, rule });
  });
  return findings;
}

/** Added lines of a unified diff made with `-U0`, with the file and new line number of each. */
export function diffFindings(diff, where, { terms = [] } = {}) {
  const findings = [];
  let file = null;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.slice(4).replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { next = Number(hunk[1]); continue; }
    if (!file || skippedPath(file)) continue;
    if (line.startsWith("+")) {
      for (const rule of lineProblems(line.slice(1), { terms })) findings.push({ where: `${where}${file}`, line: next, rule });
      next += 1;
    }
  }
  return findings;
}

/** Media files a change adds outside `assets/`. */
export function mediaFindings(addedFiles, where) {
  return addedFiles
    .filter((file) => MEDIA_FILE.test(file) && !ALLOWED_MEDIA.test(file))
    .map((file) => ({ where: `${where}${file}`, line: 0, rule: "media-file" }));
}

function git(args, { allowFailure = false, input } = {}) {
  const result = spawnSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30, input });
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function isBinary(buffer) {
  return buffer.subarray(0, 8000).includes(0);
}

export function treeFindings({ terms = loadPrivateTerms(), root = repoRoot() } = {}) {
  const files = git(["-C", root, "ls-files", "-z"]).split("\0").filter(Boolean);
  const findings = [];
  for (const file of files) {
    if (skippedPath(file)) continue;
    const full = path.join(root, file);
    if (!existsSync(full)) continue;
    const buffer = readFileSync(full);
    if (isBinary(buffer)) continue;
    findings.push(...textFindings(buffer.toString("utf8"), file, { terms }));
  }
  return findings;
}

function addedFiles(args) {
  return (git(args) ?? "").split("\n").filter(Boolean);
}

function stagedFindings(terms) {
  const diff = git(["diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--diff-filter=ACMR"]);
  return [
    ...diffFindings(diff, "", { terms }),
    ...mediaFindings(addedFiles(["diff", "--cached", "--name-only", "--diff-filter=AR"]), ""),
  ];
}

function commitFindings(sha, terms) {
  const short = sha.slice(0, 8);
  const message = git(["log", "-1", "--format=%B", sha]);
  const findings = textFindings(message, `${short} commit message`, { terms, message: true });
  const parents = git(["rev-list", "--parents", "-n1", sha]).trim().split(" ").length - 1;
  // A merge brings lines its other parents already added; those commits are checked themselves.
  if (parents <= 1) {
    const diff = git(["show", "-U0", "--no-color", "--no-ext-diff", "--format=", "--diff-filter=ACMR", sha]);
    findings.push(...diffFindings(diff, `${short} `, { terms }));
    findings.push(...mediaFindings(addedFiles(["show", "--name-only", "--format=", "--diff-filter=AR", sha]), `${short} `));
  }
  return findings;
}

function commitsFindings(revArgs, terms) {
  const shas = git(["rev-list", "--reverse", ...revArgs]).split("\n").filter(Boolean);
  return { shas, findings: shas.flatMap((sha) => commitFindings(sha, terms)) };
}

const ZERO = /^0+$/;

/** Ranges a push sends, from the pre-push hook's stdin lines. */
export function pushRanges(stdin) {
  const ranges = [];
  for (const line of stdin.split("\n")) {
    const [, localSha, , remoteSha] = line.trim().split(/\s+/);
    if (!localSha || ZERO.test(localSha)) continue;
    ranges.push(remoteSha && !ZERO.test(remoteSha) ? [`${remoteSha}..${localSha}`] : [localSha, "--not", "--remotes"]);
  }
  return ranges;
}

function hasGitleaks() {
  return spawnSync("gitleaks", ["version"], { encoding: "utf8" }).status === 0;
}

/** Runs gitleaks with the repository's config. Returns false when it found something. */
function runGitleaks(args, required) {
  if (!hasGitleaks()) {
    const note = "gitleaks is not installed; its pass was skipped (brew install gitleaks).";
    if (required) { console.error(`privacy check: ${note}`); return false; }
    console.warn(`privacy check: ${note}`);
    return true;
  }
  const config = path.join(repoRoot(), ".gitleaks.toml");
  const result = spawnSync("gitleaks", ["git", "--redact", "--no-banner", "--log-level", "warn", ...(existsSync(config) ? ["--config", config] : []), ...args, repoRoot()], { stdio: "inherit" });
  return result.status === 0;
}

function repoRoot() {
  return (git(["rev-parse", "--show-toplevel"], { allowFailure: true }) ?? process.cwd()).trim();
}

const RULE_HELP = {
  "home-path": "a home directory of a real account; use /Users/dev, /home/alice or ~",
  email: "an email address; use name@example.com, or a GitHub noreply address",
  "private-ip": "a private or tailnet IP address; use 127.0.0.1 or a documentation address",
  "tailnet-host": "a Tailscale host name",
  "private-term": "a term from the machine-local private-terms list (a person, host, directory or work domain)",
  "media-file": "a screenshot, video or other media file; it belongs in the private media repository",
  "assigned-secret": "a literal credential value; fixtures must say they are fake (test, fixture, synthetic, ...)",
};

function report(findings, context) {
  if (findings.length === 0) return true;
  console.error(`privacy check failed (${context}): ${findings.length} problem(s). Matched values are not shown.`);
  for (const finding of findings) {
    const at = finding.line ? `${finding.where}:${finding.line}` : finding.where;
    console.error(`  ${at}  ${finding.rule}${RULE_HELP[finding.rule] ? ` (${RULE_HELP[finding.rule]})` : " (a credential)"}`);
  }
  console.error(`Fix the value, or put "${ALLOW_MARKER}" and the reason on the line if it is public on purpose.`);
  return false;
}

function main(argv) {
  const required = argv.includes("--require-gitleaks");
  const args = argv.filter((arg) => arg !== "--require-gitleaks");
  const terms = loadPrivateTerms();
  const mode = args[0];
  if (mode === "--tree") return report(treeFindings({ terms }), "tracked files");
  if (mode === "--staged") {
    const ok = report(stagedFindings(terms), "staged changes");
    return runGitleaks(["--staged"], required) && ok;
  }
  if (mode === "--message") {
    if (!args[1]) throw new Error("--message needs the message file");
    const text = readFileSync(args[1], "utf8").split("\n").filter((line) => !line.startsWith("#")).join("\n");
    return report(textFindings(text, "commit message", { terms, message: true }), "commit message");
  }
  if (mode === "--range") {
    const [base, head] = [args[1], args[2]];
    if (!head) throw new Error("--range needs <base> <head>");
    // A new branch, a manual run, or a force push whose old head is gone: check the head commit.
    const known = base && !ZERO.test(base) && git(["cat-file", "-e", `${base}^{commit}`], { allowFailure: true }) !== null;
    const revs = known ? [`${base}..${head}`] : [head, "-1"];
    const { shas, findings } = commitsFindings(revs, terms);
    const ok = report(findings, `${shas.length} commit(s)`);
    return (shas.length === 0 || runGitleaks(["--log-opts", revs.join(" ")], required)) && ok;
  }
  if (mode === "--push") {
    let ok = true;
    for (const range of pushRanges(readFileSync(0, "utf8"))) {
      const { shas, findings } = commitsFindings(range, terms);
      ok = report(findings, `${shas.length} commit(s) to push`) && ok;
      if (shas.length) ok = runGitleaks(["--log-opts", range.join(" ")], required) && ok;
    }
    return ok;
  }
  throw new Error("usage: check-privacy.mjs --tree | --staged | --message <file> | --range <base> <head> | --push [--require-gitleaks]");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2)) ? 0 : 1;
  } catch (error) {
    console.error(`privacy check: ${error.message}`);
    process.exitCode = 2;
  }
}
