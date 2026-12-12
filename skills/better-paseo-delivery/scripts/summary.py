"""Summarize Better Paseo delivery evidence without running delivery actions."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys


def git(root, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0", GIT_NO_LAZY_FETCH="1")
    return subprocess.run(
        ["git", "--no-optional-locks", "-c", "core.fsmonitor=false",
         "-c", "diff.autoRefreshIndex=false", *args],
        cwd=root, env=env, capture_output=True, check=True, timeout=30,
    ).stdout


def revision(root, ref):
    if git(root, "rev-parse", "--show-prefix") != b"\n":
        raise ValueError("expected checkout root")
    return git(root, "rev-parse", "--verify", ref + "^{commit}").decode().strip()


def digest(value):
    return hashlib.sha256(value).hexdigest()


def hidden_entries(root):
    # Lowercase tags indicate assume-unchanged, S indicates skip-worktree.
    raw = git(root, "ls-files", "-v", "-z")
    return any(row[:1].islower() or row.startswith(b"S ") for row in raw.split(b"\0"))


def snapshot(root, task, check, environment):
    head = revision(root, "HEAD")
    branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").decode().strip()
    raw = git(root, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all")
    entries = [row for row in raw.split(b"\0") if row]
    untracked = [row[3:] for row in entries if row[:2] == b"??"]
    tracked = [row[:2].decode("ascii") for row in entries if row[:2] != b"??"]
    result = {
        "repo": root.name, "branch": branch, "head": head,
        "main": revision(root, "refs/heads/main"),
        "staged": sum(x != " " for x, _ in tracked),
        "unstaged": sum(y != " " for _, y in tracked),
        "untracked": len(untracked),
    }
    if hidden_entries(root):
        return {**result, "key_blocked": "hidden_index_entries"}
    if not (task and check and environment):
        return result
    if any(code in ("DD", "AU", "UD", "UA", "DU", "AA", "UU") for code in tracked):
        return {**result, "key_blocked": "conflicts"}
    for row in entries:
        name = Path(os.fsdecode(row[3:])).name.lower()
        if name.startswith(".env") or name.endswith((".pem", ".key", ".keystore")) or name == "local.properties":
            return {**result, "key_blocked": "sensitive_path"}
    extra = []
    for name in untracked:
        path = root / os.fsdecode(name)
        if path.is_symlink() or not path.is_file():
            return {**result, "key_blocked": "unsupported_file"}
        with path.open("rb") as handle:
            content = hashlib.file_digest(handle, "sha256").hexdigest()
        extra.append((os.fsdecode(name), path.stat().st_mode, content))
    options = ("--binary", "--full-index", "--no-ext-diff", "--no-textconv", "--no-renames")
    # Keep the index and worktree separate even when their net change is zero.
    state = [platform.node(), str(root), branch, head, task, check, environment,
             digest(git(root, "diff", "--cached", *options)),
             digest(git(root, "diff", *options)), extra]
    result["key"] = digest(json.dumps(state).encode())
    return result


def timestamp(value):
    stamp = datetime.fromisoformat(value)
    if stamp.tzinfo is None:
        raise ValueError("time zone required")
    return stamp


def unique_fields(items):
    data = dict(items)
    if len(data) != len(items):
        raise ValueError("duplicate evidence field")
    return data


def report_status(path, key, max_age, now):
    if not path or not key:
        return "unverified"
    try:
        report = json.loads(path.read_bytes(), object_pairs_hook=unique_fields)
        if set(report) != {"key", "finished_at", "result"} or report["key"] != key:
            return "unverified"
        age = (now - timestamp(report["finished_at"])).total_seconds()
        if 0 <= age <= max_age and report["result"] in ("passed", "failed"):
            return report["result"]
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        return "unverified"
    return "unverified"


def ready_time(entries, since, now):
    loaded = ready = None
    previous = None
    for entry in entries:
        seq = entry["sequence"]
        if type(seq) is not int or (previous is not None and seq != previous + 1):
            return None
        previous = seq
        if entry["stream"] != "stdout":
            continue
        message = entry["message"]
        if message in ("[paseo] Loading plugin", "[paseo] Stopping plugin", "[paseo] Plugin stopped"):
            ready = loaded = None
            if message == "[paseo] Loading plugin":
                loaded = timestamp(entry["timestamp"])
        if message == "[paseo] Plugin ready" and loaded is not None:
            event = timestamp(entry["timestamp"])
            if since <= loaded <= event <= now:
                ready = event.isoformat()
    return ready


def plugin_summary(path, checkout, since, main, now, max_age):
    result = {"versions": "unverified", "runtime": "unverified"}
    try:
        evidence = json.loads(path.read_bytes(), object_pairs_hook=unique_fields)
        captured = timestamp(evidence["captured_at"])
        if not 0 <= (now - captured).total_seconds() <= max_age:
            return result
        item = evidence["plugin"]
        installation = item["installation"]
        installed = Path(item["path"])
        if (item["id"] != "better-paseo" or installation["identity"]["kind"] != "git"
                or not installed.is_absolute() or installed.resolve() != checkout):
            return result
        record = installation["currentRevision"]
        if not isinstance(record, str) or not re.fullmatch("[0-9a-f]{40}", record):
            return result
        actual = revision(checkout, "HEAD")
        result.update(record=record, checkout=actual)
        if not (main == record == actual) or item.get("commit", record) != record:
            return {**result, "versions": "mismatch"}
        if hidden_entries(checkout):
            return {**result, "checkout_state": "hidden_index_entries"}
        if git(checkout, "status", "--porcelain=v1", "-z", "--untracked-files=normal"):
            return {**result, "versions": "mismatch", "checkout_state": "dirty"}
        result["versions"] = "match"
        logs = evidence["logs"]
        if (item["enabled"] is not True or item["status"] != "running"
                or logs["pluginId"] != item["id"]):
            return result
        ready = ready_time(logs["entries"], timestamp(since), captured)
        if ready:
            result.update(runtime="running", ready_at=ready)
    except (OSError, ValueError, KeyError, TypeError, RecursionError, subprocess.SubprocessError):
        return result
    return result


def main():
    if sys.version_info < (3, 11):
        print(json.dumps({"error": "python_3_11_required"}))
        return 1
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--repo", type=Path, default=Path.cwd(), help="Git checkout root")
    parser.add_argument("--task", help="current task identifier")
    parser.add_argument("--check", help="exact check command, never executed")
    parser.add_argument("--environment", help="toolchain versions and relevant configuration digest")
    parser.add_argument("--report", type=Path, help="existing JSON check result")
    parser.add_argument("--max-age", type=int, help="maximum age of report and plugin snapshot in seconds")
    parser.add_argument("--message-file", type=Path, help="check a proposed commit message")
    parser.add_argument("--plugin-snapshot", type=Path, help="saved plugin and logs JSON")
    parser.add_argument("--checkout", type=Path, help="installed Git checkout root")
    parser.add_argument("--since", help="start of this installation, ISO 8601 with time zone")
    parser.add_argument("--remote-main", action="store_true", help="query origin main using ls-remote")
    args = parser.parse_args()
    context = (args.task, args.check, args.environment)
    if any(v is not None for v in context) and not all(v and v.strip() for v in context):
        parser.error("--task, --check and --environment must be supplied together")
    if args.report and (not args.task or not args.max_age or args.max_age < 1):
        parser.error("--report requires the check context and a positive --max-age")
    plugin = (args.plugin_snapshot, args.checkout, args.since)
    if any(v is not None for v in plugin) and not all(plugin):
        parser.error("--plugin-snapshot, --checkout and --since must be supplied together")
    if args.plugin_snapshot and (args.max_age is None or args.max_age < 1):
        parser.error("--plugin-snapshot requires a positive --max-age")
    root = args.repo.resolve()
    now = datetime.now(timezone.utc)
    try:
        result = snapshot(root, *context)
        result["report"] = report_status(args.report, result.get("key"), args.max_age, now)
        if args.message_file:
            text = args.message_file.read_text(encoding="utf-8").strip()
            result["message_format"] = bool(text.isascii() and re.match(
                r"^[a-z]+(?:\([\w./-]+\))?!?: [^\s].*", text))
        if args.plugin_snapshot:
            result["plugin"] = plugin_summary(args.plugin_snapshot, args.checkout.resolve(),
                                              args.since, result["main"], now, args.max_age)
        if args.remote_main:
            ref = "refs/heads/main"
            remote = git(root, "ls-remote", "--exit-code", "--refs", "origin", ref).decode()
            match = re.fullmatch(r"([0-9a-f]{40})\trefs/heads/main\n", remote)
            if not match:
                raise ValueError("ambiguous remote")
            result["remote"] = {"ref": ref, "sha": match[1]}
    except (OSError, ValueError, subprocess.SubprocessError):
        print(json.dumps({"error": "evidence_unavailable"}))
        return 1
    print(json.dumps(result, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
