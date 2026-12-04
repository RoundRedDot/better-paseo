import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { PluginTurnOutcome } from "@getpaseo/plugin/server";
import { isSystemErrorReply } from "../shared/error-reply";
import { TITLE_HELPER_LABEL } from "../shared/title-generation";
import { TRANSLATION_HELPER_LABEL } from "../shared/timeline-translation";
import { pluginDataDir } from "./plugin-data";
import { turnError, type TurnItem } from "./turn-error";

/**
 * Turn reference IDs: `Ref: <PREFIX>-<base36>`, one per finished reply of a
 * user-facing agent. The durable record is the turn ledger; the counter and
 * the issue log are shared with any other writer through an OS-level lock.
 */

/** The agent fields the opt-out reads: the hook's agent plus the daemon snapshot's labels. */
export interface TurnRefAgent {
  provider?: string;
  title?: string | null;
  background?: boolean;
  parentAgentId?: string | null;
  labels?: Readonly<Record<string, string>> | null;
}

const EXEMPT_TITLES = new Set([
  "Herald summary",
  "Title generator",
  "Title generation",
  "Timeline translator",
  "Timeline translation",
]);
const PARENT_LABEL = "paseo.parent-agent-id";

function hasLabel(labels: Readonly<Record<string, string>> | null | undefined, match: (key: string) => boolean): boolean {
  return labels ? Object.keys(labels).some(match) : false;
}

/** True for a reply that carries words: not blank, not the "." placeholder, not a system wrapper or error. */
function isPrimaryReplyText(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed === ".") return false;
  if (/^<paseo-system[\s>]/i.test(trimmed) || /^<system[_-]envelope[\s>]/i.test(trimmed)) return false;
  return !isSystemErrorReply(trimmed);
}

/** The text of the turn's last reply that carries words, or undefined when it has none. */
export function lastPrimaryReplyText(items: readonly TurnItem[]): string | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.type === "assistant_message" && isPrimaryReplyText(item.text)) return item.text;
  }
  return undefined;
}

/**
 * True when the turn never gets a reference: a helper, a background or child
 * agent, a Herald agent, an errored turn, or a turn with no reply of its own.
 */
export function isTurnRefExempt(agent: TurnRefAgent, outcome: PluginTurnOutcome, items: readonly TurnItem[]): boolean {
  if (agent.background === true) return true;
  if (agent.parentAgentId != null) return true;
  const labels = agent.labels;
  if (labels && labels[PARENT_LABEL]) return true;
  if (hasLabel(labels, (key) => key === "herald.role" || key.toLowerCase().startsWith("herald."))) return true;
  if (hasLabel(labels, (key) => key === TITLE_HELPER_LABEL || key === TRANSLATION_HELPER_LABEL || key.toLowerCase().startsWith("better-paseo."))) return true;
  if (EXEMPT_TITLES.has((agent.title ?? "").trim())) return true;
  if (turnError(agent.provider ?? "", outcome, items) !== undefined) return true;
  // A turn that ends on a blank, placeholder or error reply has no reply of its own, whatever it said earlier.
  const lastReply = items.findLast((item) => item.type === "assistant_message");
  if (lastReply && !isPrimaryReplyText(lastReply.text)) return true;
  return lastPrimaryReplyText(items) === undefined;
}

const KNOWN_PREFIXES: Readonly<Record<string, string>> = {
  claude: "CLAUDE",
  codex: "CODEX",
  antigravity: "ANTIGRAVITY",
  pi: "PI",
  opencode: "OPENCODE",
  hermes: "HERMES",
  grok: "GROK",
  copilot: "COPILOT",
  muse: "MUSE",
};

export function turnRefPrefix(provider: string): string {
  const known = KNOWN_PREFIXES[provider];
  if (known) return known;
  const cleaned = provider.replace(/[^A-Za-z0-9]/g, "_").toUpperCase().slice(0, 32);
  return cleaned || "AGENT";
}

const TRAILING_REF = /^Ref:\s*([A-Z0-9_]{1,32})-([0-9a-z]{1,13})\s*$/;

/** The `Ref: PREFIX-id` line that ends the text, if it does. */
export function extractTrailingRef(text: string): { full: string; prefix: string; id: string } | null {
  const lines = text.split(/\r?\n/);
  let end = lines.length - 1;
  while (end >= 0 && lines[end]!.trim() === "") end -= 1;
  if (end < 0) return null;
  const match = TRAILING_REF.exec(lines[end]!);
  return match ? { full: `${match[1]}-${match[2]}`, prefix: match[1]!, id: match[2]! } : null;
}

/** Where the counter and issue log live: the configured folder, else the plugin's own. */
export function resolveTurnRefsDir(configuredDir?: string): string {
  const configured = (configuredDir ?? "").trim();
  if (configured.includes("\0")) throw new Error("The turn reference folder contains a NUL byte");
  if (!configured) return join(pluginDataDir(), "turn-refs");
  const expanded = configured === "~" ? homedir() : configured.startsWith("~/") ? join(homedir(), configured.slice(2)) : configured;
  if (!isAbsolute(expanded)) throw new Error("The turn reference folder must be an absolute path");
  return expanded;
}

/**
 * Runs under `fcntl.flock(LOCK_EX)` so a second writer of the same folder (a
 * script, another daemon) never reuses a number. Arguments arrive as argv, never
 * through a shell: refsDir, prefix, agentId, turnId, candidate, existing JSON.
 */
const LOCKED_ISSUER = String.raw`
import datetime, fcntl, json, os, re, stat, sys, tempfile

refs_dir, prefix, agent_id, turn_id, candidate, existing_json = sys.argv[1:7]
existing = set(json.loads(existing_json))
for value in (agent_id, turn_id):
    if re.search(r"[\t\r\n\0]", value):
        raise SystemExit("unsafe id")
DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"

def b36(number):
    out = ""
    while True:
        number, digit = divmod(number, 36)
        out = DIGITS[digit] + out
        if number == 0:
            return out

def open_regular(path, flags):
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise SystemExit("not a regular file: " + os.path.basename(path))
    return fd

def read_all(fd):
    os.lseek(fd, 0, os.SEEK_SET)
    chunks = []
    while True:
        chunk = os.read(fd, 1 << 20)
        if not chunk:
            return b"".join(chunks).decode("utf-8", "replace")
        chunks.append(chunk)

def issue(count_fd, log_fd):
    # Column 0 of issued.log is the bare base-36 id; the counter is shared by every prefix.
    rows = {}
    known = set()
    log_text = read_all(log_fd)
    for line in log_text.split("\n"):
        if not line.strip():
            continue
        cols = line.split("\t")
        if "-" in cols[0]:
            id_prefix, bare = cols[0].rsplit("-", 1)
        else:
            id_prefix, bare = "", cols[0]
        row_prefix = cols[1] if len(cols) > 1 and cols[1] else id_prefix
        row = {
            "agent": cols[3] if len(cols) > 3 else "",
            "turn": cols[4] if len(cols) > 4 else "",
        }
        known.add(bare)
        rows.setdefault((row_prefix, bare), []).append(row)
        if turn_id and row["agent"] == agent_id and row["turn"] == turn_id:
            return row_prefix + "-" + bare

    if candidate and candidate.startswith(prefix + "-"):
        cand_id = candidate[len(prefix) + 1:]
        bound = rows.get((prefix, cand_id))
        # Every row counts: a later row may have bound the ref to another agent or turn.
        if (
            bound
            and candidate not in existing
            and all(r["agent"] in ("", agent_id) and r["turn"] in ("", turn_id) for r in bound)
        ):
            if not any(r["agent"] == agent_id and r["turn"] == turn_id for r in bound):
                # Bind it under the lock so no other agent or turn can adopt it again.
                stamp = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
                line = "\t".join([cand_id, prefix, stamp, agent_id, turn_id]) + "\n"
                if log_text and not log_text.endswith("\n"):
                    line = "\n" + line
                os.write(log_fd, line.encode("utf-8"))
                os.fsync(log_fd)
            return candidate

    count_text = read_all(count_fd).strip()
    if count_text == "":
        current = 0
    elif re.fullmatch(r"[0-9]+", count_text):
        current = int(count_text)
    else:
        raise SystemExit("GLOBAL.count is not an integer")
    # An empty or reset counter never starts below ids the log already holds.
    logged = [int(k, 36) for k in known if re.fullmatch(r"[0-9a-z]{1,13}", k)]
    number = max(current, max(logged, default=0)) + 1
    while b36(number) in known:
        number += 1
    bare_id = b36(number)

    tmp = tempfile.NamedTemporaryFile("w", dir=refs_dir, prefix=".GLOBAL.count.", delete=False)
    try:
        tmp.write(str(number) + "\n")
        tmp.flush()
        os.fsync(tmp.fileno())
        tmp.close()
        os.replace(tmp.name, os.path.join(refs_dir, "GLOBAL.count"))
    except BaseException:
        tmp.close()
        if os.path.exists(tmp.name):
            os.unlink(tmp.name)
        raise
    dir_fd = os.open(refs_dir, os.O_RDONLY)
    try:
        os.fsync(dir_fd)
    finally:
        os.close(dir_fd)

    stamp = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    line = "\t".join([bare_id, prefix, stamp, agent_id, turn_id]) + "\n"
    if log_text and not log_text.endswith("\n"):
        line = "\n" + line
    os.write(log_fd, line.encode("utf-8"))
    os.fsync(log_fd)
    return prefix + "-" + bare_id

os.makedirs(refs_dir, mode=0o700, exist_ok=True)
if not os.path.isdir(refs_dir):
    raise SystemExit("not a directory")
# The lock comes first: os.replace swaps GLOBAL.count's inode, so a file opened
# before the lock could be the stale one by the time the lock is won.
fds = []
try:
    lock_fd = open_regular(os.path.join(refs_dir, ".lock"), os.O_RDWR | os.O_CREAT)
    fds.append(lock_fd)
    fcntl.flock(lock_fd, fcntl.LOCK_EX)
    count_fd = open_regular(os.path.join(refs_dir, "GLOBAL.count"), os.O_RDWR | os.O_CREAT)
    fds.append(count_fd)
    log_fd = open_regular(os.path.join(refs_dir, "issued.log"), os.O_RDWR | os.O_CREAT | os.O_APPEND)
    fds.append(log_fd)
    ident = issue(count_fd, log_fd)
finally:
    for fd in reversed(fds):
        os.close(fd)
print(ident)
`;

export interface EnsureTurnRefInput {
  refsDir: string;
  provider: string;
  agentId: string;
  turnId: string;
  assistantText: string;
  /** Refs already on this agent's earlier turns. */
  existingAgentRefs: readonly string[];
}

const ISSUE_TIMEOUT_MS = 15_000;

/** The turn's reference: the one already issued for it, the reply's own genuine one, or a new one. */
export function ensureTurnRef(input: EnsureTurnRefInput): Promise<string> {
  const prefix = turnRefPrefix(input.provider);
  const candidate = extractTrailingRef(input.assistantText);
  const adoptable = candidate && candidate.prefix === prefix ? candidate.full : "";
  const args = [
    "-I", "-c", LOCKED_ISSUER,
    input.refsDir, prefix, input.agentId, input.turnId, adoptable, JSON.stringify([...input.existingAgentRefs]),
  ];
  return new Promise((resolve, reject) => {
    execFile("python3", args, { timeout: ISSUE_TIMEOUT_MS, maxBuffer: 1 << 16 }, (error, stdout, stderr) => {
      const ident = stdout.trim();
      if (error || !/^[A-Z0-9_]{1,32}-[0-9a-z]{1,13}$/.test(ident)) {
        reject(new Error(`turn reference not issued: ${(stderr || error?.message || "no output").trim().slice(0, 200)}`));
      } else {
        resolve(ident);
      }
    });
  });
}
